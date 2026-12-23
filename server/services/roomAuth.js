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

// The browser receives the opaque token once, in its own create or join response.
export const issueSession = (server, role, teamId) => {
  const token = randomBytes(32).toString('hex');
  server.roomSessions.push({ tokenHash: digest(token), role, teamId });
  return token;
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
    const { id, eligibleTeamIds, responses } = currentAuction.secretBid;
    currentAuction.secretBid = { id, eligibleTeamIds, responseCount: responses.length };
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
