import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { ServerModel } from '../models/Server.js';
import { rankedTeams } from './standings.js';

const deriveKey = promisify(scrypt);
const digest = (token) => createHash('sha256').update(token).digest('hex');

export const hashRoomPassword = async (password = '') => {
  if (typeof password !== 'string' || password.length > 256) {
    throw new Error('Use a room password of at most 256 characters');
  }
  if (!password) return '';
  const salt = randomBytes(16).toString('hex');
  const key = await deriveKey(password, salt, 64);
  return `scrypt$${salt}$${key.toString('hex')}`;
};

export const verifyRoomPassword = async (stored, password) => {
  if (!stored) return true;
  if (typeof password !== 'string' || password.length > 256) return false;
  const [scheme, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'hex');
  const actual = await deriveKey(password, salt, 64);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
};

export const issueSession = (server, role, teamId, token = randomBytes(32).toString('hex')) => {
  server.roomSessions.push({ tokenHash: digest(token), role, teamId });
  return token;
};

// The room ID locates the auction. The 16 private symbols add 80 random bits.
// Keep the original team format and bind host codes to a separate token domain.
const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const readAccessCode = (value) => {
  if (typeof value !== 'string' || value.length > 64) return null;
  const compact = value.replace(/[\s-]/g, '').toUpperCase();
  const host = compact.startsWith('HOST');
  const code = host ? compact.slice(4) : compact;
  if (!/^[A-F0-9]{6}[2-9A-HJ-NP-Z]{16}$/.test(code)) return null;
  const serverId = code.slice(0, 6);
  const formatted = [serverId, ...code.slice(6).match(/.{4}/g)].join('-');
  return host
    ? { serverId, hostCode: 'HOST-' + formatted, token: digest('auctionxi:host:' + code) }
    : { serverId, teamCode: formatted, token: digest('auctionxi:team:' + code) };
};

export const issueAccess = (server, role, teamId) => {
  const prefix = role === 'host' ? 'HOST-' : '';
  let access;
  do {
    const secret = Array.from(randomBytes(16), (byte) => alphabet[byte % 32]).join('');
    access = readAccessCode(prefix + server.serverId + secret);
  } while (server.roomSessions.some((session) => session.tokenHash === digest(access.token)));
  issueSession(server, role, teamId, access.token);
  return access;
};

export const authenticateRoom = async (serverId, token) => {
  const denied = new Error('Room session is invalid. Please rejoin the room.');
  denied.code = 'INVALID_SESSION';
  if (typeof serverId !== 'string' || !/^[A-F0-9]{6}$/.test(serverId) ||
      typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw denied;
  const server = await ServerModel.findOne({ serverId });
  const tokenHash = digest(token);
  const session = server?.roomSessions.find((entry) => entry.tokenHash === tokenHash);
  if (!session) throw denied;
  return { server, role: session.role, teamId: session.teamId };
};

export const publicServer = (server) => {
  const snapshot = server.toObject({ getters: true, virtuals: true });
  const { serverId, status, auctionSettings, auctionRules, currentAuction } = snapshot;
  delete auctionSettings.serverPassword;
  // Never send sealed amounts or individual passes in public HTTP/socket snapshots.
  if (currentAuction?.secretBid) {
    const { id, tieBreak, eligibleTeamIds, responses } = currentAuction.secretBid;
    currentAuction.secretBid = { id, tieBreak, eligibleTeamIds, responseCount: responses.length };
  }
  auctionSettings.noTeamLimit ??= (auctionRules?.teams ?? auctionSettings.teamCount ?? auctionSettings.maxTeams) === 0;
  if (currentAuction?.auctionStatus === 'running' && currentAuction.endsAt) {
    currentAuction.timer = Math.max(0, Math.ceil((new Date(currentAuction.endsAt).getTime() - Date.now()) / 1000));
  }
  const state = { serverId, status, auctionSettings, auctionRules, teams: rankedTeams(snapshot), currentAuction };
  // Open and unsuccessful offers belong only to the two negotiating teams.
  if (snapshot.trading) {
    state.trading = {
      finishedTeamIds: snapshot.trading.finishedTeamIds,
      offers: snapshot.trading.offers.filter((offer) => offer.status === 'accepted'),
    };
  }
  return state;
};
