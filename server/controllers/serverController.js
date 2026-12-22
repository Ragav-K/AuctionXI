import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { v4 as uuidv4 } from 'uuid';
import { ServerModel } from '../models/Server.js';
import { publicServer, hashRoomPassword, verifyRoomPassword, issueSession } from '../services/roomAuth.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const playerDatasetCandidates = [
  path.join(__dirname, '..', 'data', 'players.json'),
];

const DEFAULT_TIMER_DURATION = 30;
const MIN_BASE_LAKHS = 1;
const MIN_RAISE_LAKHS = 10;

export class RuleError extends Error {}

// Prices are displayed in crores. Compare and subtract in whole lakhs to avoid
// rejecting an exact-budget bid after a series of fractional raises.
const toLakhs = (crores) => {
  if (!Number.isFinite(crores)) return NaN;
  const lakhs = Math.round(crores * 100);
  return Number.isSafeInteger(lakhs) && Math.abs(lakhs - crores * 100) < 1e-7 ? lakhs : NaN;
};

// Every squad must include at least this many wicketkeepers. Fixed, not host-editable.
const MIN_WICKETKEEPERS = 1;

const isWicketkeeper = (player) =>
  (player?.role ?? '').trim().toLowerCase().startsWith('wicketkeeper');

const ROLE_LABEL_MAP = {
  batsmen: 'Batsman',
  bowlers: 'Bowler',
  allRounders: 'All-rounder',
};

let cachedPlayers = null;

const loadPlayers = async () => {
  if (cachedPlayers) return cachedPlayers;
  for (const datasetPath of playerDatasetCandidates) {
    try {
      const file = await fs.readFile(datasetPath, 'utf-8');
      const players = JSON.parse(file);
      if (players.some((player) => typeof player.isForeign !== 'boolean')) {
        throw new Error('Every player in the dataset must have a domestic or overseas designation');
      }
      cachedPlayers = players;
      return cachedPlayers;
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        throw error;
      }
    }
  }

  throw new Error('Player dataset file not found');
};

export const warmServerResources = async () => {
  await loadPlayers();
};

const shuffle = (arr) => {
  const clone = [...arr];
  for (let i = clone.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [clone[i], clone[j]] = [clone[j], clone[i]];
  }
  return clone;
};

const categorizePlayer = (points = 0) => {
  if (points >= 90) return 'Platinum';
  if (points >= 80) return 'Gold';
  if (points >= 70) return 'Silver';
  return 'Bronze';
};

const buildPlayerPool = (rawPlayers = []) =>
  rawPlayers.map((player) => ({
    ...player,
    id: player.id ?? uuidv4(),
    category: player.category ?? categorizePlayer(player.points ?? 0),
    status: 'available',
  }));

const buildEmptyAuctionState = () => ({
  currentPlayer: null,
  currentBid: 0,
  basePrice: 0,
  highestBidder: null,
  timer: 0,
  endsAt: null,
  bidHistory: [],
  auctionStatus: 'idle',
});

const isAutoTimerEnabled = (settings = {}) =>
  settings.autoTimer ?? settings.autoUnsoldTimer ?? true;

const roundTimer = (enabled) => ({
  timer: enabled ? DEFAULT_TIMER_DURATION : 0,
  endsAt: enabled ? new Date(Date.now() + DEFAULT_TIMER_DURATION * 1000) : null,
});

const buildAuctionStateForPlayer = (player, basePrice, autoTimerEnabled) => ({
  currentPlayer: { ...(player.toObject?.() ?? player), basePrice },
  currentBid: basePrice,
  basePrice,
  highestBidder: null,
  ...roundTimer(autoTimerEnabled),
  bidHistory: [],
  auctionStatus: 'running',
});

const normalizeNumber = (value) =>
  typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;

const normalizeRoleRules = (roleRules = {}) => ({
  batsmen: normalizeNumber(roleRules.batsmen ?? roleRules.Batsmen ?? 0),
  bowlers: normalizeNumber(roleRules.bowlers ?? roleRules.Bowlers ?? 0),
  allRounders: normalizeNumber(
    roleRules.allRounders ?? roleRules.allrounders ?? roleRules.AllRounders ?? 0
  ),
  wicketkeepers: MIN_WICKETKEEPERS,
});

const normalizeAuctionRules = (input = {}) => ({
  teams: normalizeNumber(input.teams ?? input.teamCount ?? input.maxTeams ?? 0),
  playersPerTeam: normalizeNumber(input.playersPerTeam ?? input.maxPlayers ?? 0),
  maxForeignPlayers: normalizeNumber(input.maxForeignPlayers ?? input.maxForeign ?? 0),
  roleRules: normalizeRoleRules(input.roleRules ?? input.rosterRequirements ?? {}),
});

const validateRoleDistribution = (roleRules, playersPerTeam) => {
  ['batsmen', 'bowlers', 'allRounders'].forEach((key) => {
    if (!Number.isSafeInteger(roleRules[key]) || roleRules[key] < 0) {
      throw new RuleError('Role counts must be non-negative whole numbers');
    }
  });
  const totalRoleSlots =
    (roleRules.batsmen ?? 0) + (roleRules.bowlers ?? 0) + (roleRules.allRounders ?? 0)
    + MIN_WICKETKEEPERS;
  if (totalRoleSlots !== playersPerTeam) {
    throw new RuleError('Batsmen, bowlers, all-rounders and the 1 wicketkeeper must add up to players per team');
  }
};

const validateForeignLimit = (foreignPlayers, playersPerTeam) => {
  if (!Number.isSafeInteger(foreignPlayers) || foreignPlayers < 0 || foreignPlayers >= playersPerTeam) {
    throw new RuleError('Max foreign players must be a whole number from 0 to ' + (playersPerTeam - 1));
  }
};

const normalizeRoleLabel = (role = '') => {
  const label = role.trim().toLowerCase();
  return label === 'wicketkeeper-batsman' || label === 'wicketkeeper' ? 'batsman' : label;
};

const groupPlayersByCategory = (players) => {
  const grouped = {
    Platinum: [],
    Gold: [],
    Silver: [],
    Bronze: [],
  };
  players.forEach((player) => {
    const bucket = grouped[player.category] ?? grouped.Bronze;
    bucket.push(player);
  });
  return grouped;
};

const buildAuctionPool = async (rules) => {
  const { teams, playersPerTeam, roleRules, maxForeignPlayers } = rules;
  if (!Number.isSafeInteger(teams) || teams <= 0) {
    throw new RuleError('Number of teams must be a positive whole number');
  }
  if (!Number.isSafeInteger(playersPerTeam) || playersPerTeam <= 0) {
    throw new RuleError('Players per team must be a positive whole number');
  }
  validateRoleDistribution(roleRules, playersPerTeam);
  validateForeignLimit(maxForeignPlayers, playersPerTeam);

  const allPlayers = buildPlayerPool(await loadPlayers());
  if (allPlayers.length < teams * playersPerTeam) {
    throw new RuleError('Not enough players in dataset. Reduce the team count or squad size.');
  }

  // Reserve the unavoidable overseas slots for each role before drawing any
  // extras. Otherwise a random draw can make a valid set of squads impossible.
  const roles = Object.entries(ROLE_LABEL_MAP).map(([key, label]) => {
    // Keepers share the batsman pool, so it must also cover the keeper slots.
    const needed = teams * (roleRules[key] + (key === 'batsmen' ? MIN_WICKETKEEPERS : 0));
    const pool = allPlayers.filter((player) => normalizeRoleLabel(player.role) === label.toLowerCase());
    if (pool.length < needed) {
      throw new RuleError(`Not enough ${label} players. Required ${needed}, found ${pool.length}.`);
    }
    const domestic = pool.filter((player) => !player.isForeign).length;
    let minimumForeign = Math.max(0, needed - domestic);
    if (key === 'batsmen') {
      const keepers = pool.filter(isWicketkeeper);
      const wkNeeded = teams * MIN_WICKETKEEPERS;
      if (keepers.length < wkNeeded) {
        throw new RuleError(`Not enough wicketkeepers. Required ${wkNeeded}, found ${keepers.length}.`);
      }
      const domesticKeepers = keepers.filter((player) => !player.isForeign).length;
      minimumForeign = Math.max(minimumForeign, wkNeeded - domesticKeepers);
    }
    return { key, pool, needed, minimumForeign };
  });

  const requiredForeign = roles.reduce((total, role) => total + role.minimumForeign, 0);
  if (requiredForeign > teams * maxForeignPlayers) {
    throw new RuleError(
      `Not enough domestic players for these roles. Set Max Foreign to at least ${Math.ceil(requiredForeign / teams)} or reduce team count or squad size.`
    );
  }

  const pool = allPlayers;
  return {
    requiredPlayers: pool.length,
    pool,
    grouped: groupPlayersByCategory(pool),
    roleAvailability: Object.fromEntries(roles.map((role) => [role.key, role.pool.length])),
  };
};

const getRoleKey = (role = '') => {
  const normalized = normalizeRoleLabel(role);
  if (normalized === 'batsman') return 'batsmen';
  if (normalized === 'bowler') return 'bowlers';
  if (normalized === 'all-rounder') return 'allRounders';
  return null;
};

const updateTeamMetrics = (team, roleRules = {}) => {
  const counters = {
    batsmenCount: 0,
    bowlersCount: 0,
    allRoundersCount: 0,
    foreignCount: 0,
    wicketkeepersCount: 0,
  };

  (team.players ?? []).forEach((player) => {
    if (player.isForeign) counters.foreignCount += 1;
    if (isWicketkeeper(player)) counters.wicketkeepersCount += 1;
    const role = getRoleKey(player.role);
    if (role) {
      counters[`${role}Count`] += 1;
    }
  });

  // The first keeper has its own slot; extra keepers count as batsmen.
  counters.batsmenCount -= Math.min(counters.wicketkeepersCount, MIN_WICKETKEEPERS);

  team.batsmenCount = counters.batsmenCount;
  team.bowlersCount = counters.bowlersCount;
  team.allRoundersCount = counters.allRoundersCount;
  team.foreignCount = counters.foreignCount;
  team.wicketkeepersCount = counters.wicketkeepersCount;
  team.totalPoints = (team.players ?? []).reduce((sum, player) => sum + (player.points ?? 0), 0);
  team.isEliminated =
    team.isEliminated ||
    counters.batsmenCount > (roleRules.batsmen ?? Number.MAX_SAFE_INTEGER) ||
    counters.bowlersCount > (roleRules.bowlers ?? Number.MAX_SAFE_INTEGER) ||
    counters.allRoundersCount > (roleRules.allRounders ?? Number.MAX_SAFE_INTEGER);

  return team;
};

const updateAllTeamMetrics = (server) => {
  const roleRules = server.auctionRules?.roleRules ?? server.auctionSettings?.roleRules ?? {};
  server.teams.forEach((team) => updateTeamMetrics(team, roleRules));
  return server;
};

const buildLeaderboard = (teams = []) =>
  [...teams]
    .sort((left, right) => {
      if (Boolean(left.isEliminated) !== Boolean(right.isEliminated)) {
        return left.isEliminated ? 1 : -1;
      }
      const pointDiff = (right.totalPoints ?? 0) - (left.totalPoints ?? 0);
      if (pointDiff !== 0) return pointDiff;
      const countDiff = (right.players?.length ?? 0) - (left.players?.length ?? 0);
      if (countDiff !== 0) return countDiff;
      return (left.name ?? '').localeCompare(right.name ?? '');
    })
    .map((team, index) => ({
      ...team,
      rank: index + 1,
    }));

export const getLeaderboard = (server) => buildLeaderboard(publicServer(server).teams ?? []);

const findTeamById = (server, teamId) =>
  server.teams.find((team) => (team.id || team._id?.toString()) === teamId);

const buildResolution = ({ player, winner, amount, status }) => ({
  player,
  winner: winner ? { id: winner.id, name: winner.name, color: winner.color } : null,
  amount: amount ?? null,
  status,
});

// These limits apply both when a bid arrives and when a sale is committed.
// Role overages keep the existing elimination rule after a purchase.
const purchaseError = (server, team, player, priceLakhs) => {
  const rules = server.auctionRules ?? server.auctionSettings;
  if (team.isEliminated) return 'Eliminated teams can only spectate';
  if (team.players.length >= (rules.playersPerTeam ?? rules.maxPlayers)) return 'Your squad is full';
  if (player.isForeign && team.foreignCount >= (rules.maxForeignPlayers ?? rules.maxForeign)) {
    return 'Your team has reached its foreign player limit';
  }
  // Keep one slot open until the team has its required wicketkeeper.
  const keepers = team.players.filter(isWicketkeeper).length;
  const slotsAfter = (rules.playersPerTeam ?? rules.maxPlayers) - team.players.length - 1;
  if (!isWicketkeeper(player) && keepers < MIN_WICKETKEEPERS && slotsAfter < MIN_WICKETKEEPERS - keepers) {
    return 'Your squad needs at least 1 wicketkeeper';
  }
  if (!(toLakhs(team.budget) >= priceLakhs)) return 'Insufficient budget';
  return null;
};

const canContinue = (server) => {
  const roles = server.auctionRules?.roleRules ?? server.auctionSettings?.roleRules;
  // The host chooses a new base price each round, even for previously unsold players.
  const minimumPrice = MIN_BASE_LAKHS + MIN_RAISE_LAKHS;
  return server.teams.some((team) => server.playerPool.some((player) => {
    if (player.status !== 'available' || purchaseError(server, team, player, minimumPrice)) return false;
    const role = getRoleKey(player.role);
    const fillsKeeperSlot = isWicketkeeper(player)
      && team.players.filter(isWicketkeeper).length < MIN_WICKETKEEPERS;
    return !roles || fillsKeeperSlot || team[`${role}Count`] < roles[role];
  }));
};

const finalizeAuctionRound = (server, resolution) => {
  const finished = !canContinue(server);
  if (finished) server.status = 'finished';

  server.currentAuction = {
    ...buildEmptyAuctionState(),
    auctionStatus: finished ? 'idle' : 'ended',
  };

  const leaderboard = getLeaderboard(server);
  return {
    server,
    resolution,
    leaderboard,
    eliminatedTeams: leaderboard.filter((team) => team.isEliminated),
  };
};

export const createServer = async (req, res, next) => {
  try {
    const { auctionSettings } = req.body ?? {};
    if (!auctionSettings || typeof auctionSettings !== 'object' || Array.isArray(auctionSettings)) {
      return res.status(400).json({ message: 'Missing auction settings' });
    }
    const { serverPassword = '', serverName = '' } = auctionSettings;
    if (typeof serverPassword !== 'string' || serverPassword.length > 256) {
      throw new RuleError('Use a room password of at most 256 characters');
    }
    if (typeof serverName !== 'string') throw new RuleError('Enter a valid server name');
    const budget = toLakhs(auctionSettings.budget ?? auctionSettings.totalBudget ?? 100);
    if (!(budget >= MIN_BASE_LAKHS + MIN_RAISE_LAKHS)) {
      throw new RuleError('Enter a budget of at least 0.11 Cr with at most two decimal places');
    }

    const normalizedRules = normalizeAuctionRules({
      ...auctionSettings,
      ...(req.body.auctionRules ?? {}),
    });
    // 0 teams means the host chose "no team limit".
    const noTeamLimit = auctionSettings.noTeamLimit === true;
    if (noTeamLimit) normalizedRules.teams = 0;

    // Without a limit the team count is unknown, so check that one squad is possible.
    const poolSummary = await buildAuctionPool(
      noTeamLimit ? { ...normalizedRules, teams: 1 } : normalizedRules
    );
    const autoTimerEnabled = isAutoTimerEnabled(auctionSettings);
    if (typeof autoTimerEnabled !== 'boolean') throw new RuleError('Choose a valid timer setting');

    const normalizedSettings = {
      serverName,
      serverPassword: await hashRoomPassword(serverPassword),
      publicServer: auctionSettings.publicServer === true,
      teamCount: normalizedRules.teams,
      maxTeams: normalizedRules.teams,
      budget: budget / 100,
      totalBudget: budget / 100,
      maxPlayers: normalizedRules.playersPerTeam,
      playersPerTeam: normalizedRules.playersPerTeam,
      maxForeign: normalizedRules.maxForeignPlayers,
      maxForeignPlayers: normalizedRules.maxForeignPlayers,
      rosterRequirements: normalizedRules.roleRules,
      roleRules: normalizedRules.roleRules,
      autoUnsoldTimer: autoTimerEnabled,
      autoTimer: autoTimerEnabled,
    };

    const server = new ServerModel({
      serverId: uuidv4().slice(0, 6).toUpperCase(),
      hostId: uuidv4(),
      auctionSettings: normalizedSettings,
      auctionRules: normalizedRules,
      teams: [],
      playerPool: poolSummary.pool,
      auctionPool: poolSummary.pool,
      soldPlayers: [],
      status: 'waiting',
      currentAuction: buildEmptyAuctionState(),
    });

    const token = issueSession(server, 'host');
    await server.save();
    return res.status(201).json({ ...publicServer(server), token });
  } catch (error) {
    if (error instanceof RuleError) return res.status(400).json({ message: error.message });
    return next(error);
  }
};

export const joinServer = async (req, res, next) => {
  try {
    const { serverId, ownerName, teamName, color, serverPassword } = req.body ?? {};
    if (
      typeof serverId !== 'string' || !/^[A-F0-9]{6}$/.test(serverId) ||
      ![ownerName, teamName, color].every((value) => typeof value === 'string' && value.trim())
    ) {
      return res.status(400).json({ message: 'Missing required fields' });
    }

    const server = await ServerModel.findOne({ serverId });
    if (!server) {
      return res.status(404).json({ message: 'Server not found' });
    }

    if (!server.roomSessions?.length) {
      return res.status(409).json({ message: 'This room predates secure sessions. Please create a new room.' });
    }
    if (!(await verifyRoomPassword(server.auctionSettings.serverPassword, serverPassword))) {
      return res.status(403).json({ message: 'Invalid server password' });
    }
    if (server.status !== 'waiting') {
      return res.status(409).json({ message: 'Auction already started' });
    }

    const maxTeams =
      server.auctionRules?.teams ??
      server.auctionSettings.teamCount ??
      server.auctionSettings.maxTeams ??
      8;

    if (maxTeams > 0 && server.teams.length >= maxTeams) {
      return res.status(400).json({ message: 'Team limit reached' });
    }

    const duplicateTeam = server.teams.some(
      (team) => team.name.toLowerCase() === teamName.trim().toLowerCase()
    );
    const duplicateColor = server.teams.some(
      (team) => team.color.toLowerCase() === color.trim().toLowerCase()
    );

    if (duplicateTeam) {
      return res.status(409).json({ message: 'Team name already taken' });
    }
    if (duplicateColor) {
      return res.status(409).json({ message: 'Color already taken' });
    }

    const teamId = uuidv4();
    server.teams.push(
      updateTeamMetrics(
        {
          name: teamName.trim(),
          owner: ownerName.trim(),
          color: color.trim(),
          budget: server.auctionSettings.budget,
          isHost: false,
          players: [],
          id: teamId,
        },
        server.auctionRules?.roleRules
      )
    );
    const token = issueSession(server, 'participant', teamId);
    await server.save();
    return res.status(200).json({ ...publicServer(server), token, teamId });
  } catch (error) {
    if (error.name === 'VersionError') {
      return res.status(409).json({ message: 'The room changed while you were joining. Please try again.' });
    }
    return next(error);
  }
};

export const getServerState = (_req, res) =>
  res.status(200).json(publicServer(updateAllTeamMetrics(res.locals.room)));

const activePlayer = (server, playerId) => {
  if (!server.currentAuction?.currentPlayer) {
    throw new RuleError('No active player');
  }
  if (server.status !== 'live') {
    throw new RuleError('Auction is not live');
  }
  if (server.currentAuction.auctionStatus !== 'running') {
    throw new RuleError('Auction round is not active');
  }
  const player = server.currentAuction.currentPlayer;
  if (playerId !== undefined && player.id !== playerId) {
    throw new RuleError('The active player has changed');
  }
  return player;
};

const validateBid = (server, teamId, playerId, amountLakhs) => {
  const player = activePlayer(server, playerId);
  const { endsAt, currentBid } = server.currentAuction;
  if (isAutoTimerEnabled(server.auctionSettings) && endsAt && Date.now() >= endsAt.getTime()) {
    throw new RuleError('Time has expired for this player');
  }
  const team = findTeamById(server, teamId);
  if (!team) {
    throw new RuleError('Team not found');
  }
  if (!Number.isFinite(amountLakhs)) {
    throw new RuleError('Enter a valid bid with at most two decimal places');
  }
  const minBid = toLakhs(Math.max(currentBid, player.basePrice)) + MIN_RAISE_LAKHS;
  if (amountLakhs < minBid) {
    throw new RuleError('Bid must be at least 10 lakhs higher than the current bid');
  }
  const error = purchaseError(server, team, player, amountLakhs);
  if (error) throw new RuleError(error);
  return team;
};

export const applyBid = async ({ serverId, teamId, playerId, amount }) => {
  const server = await ServerModel.findOne({ serverId });
  if (!server) {
    throw new RuleError('Server not found');
  }

  const amountLakhs = toLakhs(amount);
  const bidder = validateBid(server, teamId, playerId, amountLakhs);
  server.currentAuction.currentBid = amountLakhs / 100;
  server.currentAuction.highestBidder = bidder;
  Object.assign(server.currentAuction, roundTimer(isAutoTimerEnabled(server.auctionSettings)));
  server.currentAuction.auctionStatus = 'running';
  server.currentAuction.bidHistory.unshift({
    id: uuidv4(),
    teamId,
    teamName: bidder.name,
    amount: amountLakhs / 100,
    timestamp: new Date(),
  });
  server.currentAuction.bidHistory = server.currentAuction.bidHistory.slice(0, 10);
  await server.save();
  return server;
};

export const resolveCurrentPlayer = async ({ serverId, playerId, outcome = 'sold' }) => {
  const server = await ServerModel.findOne({ serverId });
  if (!server) {
    throw new RuleError('Server not found');
  }

  const currentPlayer = activePlayer(server, playerId);
  updateAllTeamMetrics(server);

  const winningBidder = server.currentAuction.highestBidder;
  if (outcome === 'sold' || (outcome === 'auto' && winningBidder)) {
    if (!winningBidder) {
      throw new RuleError('No highest bidder to sell this player to');
    }

    const winnerId = winningBidder.id || winningBidder._id?.toString();
    const winner = findTeamById(server, winnerId);
    if (!winner) {
      throw new RuleError('Winning team not found');
    }

    const soldPrice = server.currentAuction.currentBid;
    const priceLakhs = toLakhs(soldPrice);
    const error = purchaseError(server, winner, currentPlayer, priceLakhs);
    if (error) throw new RuleError(error);
    const soldPlayer = {
      ...(currentPlayer.toObject?.() ?? currentPlayer),
      status: 'sold',
      soldPrice,
      currentTeam: winner.name,
      soldTo: {
        id: winner.id,
        name: winner.name,
        color: winner.color,
      },
    };

    winner.players.push(soldPlayer);
    winner.budget = (toLakhs(winner.budget) - priceLakhs) / 100;
    updateTeamMetrics(winner, server.auctionRules?.roleRules ?? server.auctionSettings?.roleRules);

    server.playerPool = server.playerPool.map((player) =>
      player.id === currentPlayer.id ? soldPlayer : player
    );
    server.soldPlayers.push(soldPlayer);

    const resolution = buildResolution({
      player: soldPlayer,
      winner,
      amount: soldPrice,
      status: 'sold',
    });

    const result = finalizeAuctionRound(server, resolution);
    await server.save();
    return result;
  }

  const resetPlayer = {
    ...(currentPlayer.toObject?.() ?? currentPlayer),
    status: 'available',
    soldPrice: null,
    currentTeam: undefined,
    soldTo: null,
  };

  server.playerPool = server.playerPool.map((player) =>
    player.id === currentPlayer.id ? resetPlayer : player
  );

  const resolution = buildResolution({
    player: { ...resetPlayer, status: 'unsold' },
    winner: null,
    amount: null,
    status: 'unsold',
  });

  const result = finalizeAuctionRound(server, resolution);
  await server.save();
  return result;
};

export const settleCurrentPlayer = (serverId) => resolveCurrentPlayer({ serverId, outcome: 'auto' });

export const finishAuction = async (serverId) => {
  const server = await ServerModel.findOne({ serverId });
  if (!server) {
    throw new RuleError('Server not found');
  }

  if (server.status !== 'live') throw new RuleError('Auction is not live');
  if (server.currentAuction?.auctionStatus === 'running' || server.currentAuction?.currentPlayer) {
    throw new RuleError('Resolve the active player before finishing the auction');
  }
  updateAllTeamMetrics(server);
  server.status = 'finished';
  server.currentAuction = buildEmptyAuctionState();
  await server.save();
  return server;
};

// Host-only. The removed team's players go back into the pool and its session is revoked.
export const removeTeam = async (serverId, teamId) => {
  const server = await ServerModel.findOne({ serverId });
  if (!server) throw new RuleError('Server not found');
  if (server.status === 'finished') throw new RuleError('Auction has ended');
  if (!findTeamById(server, teamId)) throw new RuleError('Team not found');

  server.teams = server.teams.filter((team) => team.id !== teamId);
  server.roomSessions = server.roomSessions.filter((session) => session.teamId !== teamId);
  server.playerPool = server.playerPool.map((player) => player.soldTo?.id === teamId
    ? {
      ...(player.toObject?.() ?? player),
      status: 'available',
      soldPrice: null,
      currentTeam: undefined,
      soldTo: null,
    }
    : player);
  server.soldPlayers = server.soldPlayers.filter((player) => player.soldTo?.id !== teamId);

  const round = server.currentAuction;
  if (round?.auctionStatus === 'running') {
    round.bidHistory = round.bidHistory.filter((bid) => bid.teamId !== teamId);
    // Reopen bidding from the base price if the removed team was winning.
    if (round.highestBidder?.id === teamId) {
      round.highestBidder = null;
      round.currentBid = round.basePrice;
      round.bidHistory = [];
      Object.assign(round, roundTimer(isAutoTimerEnabled(server.auctionSettings)));
    }
  }

  const running = round?.auctionStatus === 'running';
  if (server.status === 'live' && (!server.teams.length || (!running && !canContinue(server)))) {
    server.status = 'finished';
    server.currentAuction = buildEmptyAuctionState();
  }
  await server.save();
  return server;
};

export const selectAuctionPlayer = async ({ serverId, playerId, basePrice }) => {
  const server = await ServerModel.findOne({ serverId });
  if (!server) {
    throw new RuleError('Server not found');
  }
  if (server.status === 'finished') {
    throw new RuleError('Auction has ended');
  }
  if (server.currentAuction?.auctionStatus === 'running') {
    throw new RuleError('Another auction is already running');
  }
  if (!server.teams.length) throw new RuleError('Wait for a team to join before starting the auction');

  const playerIndex = server.playerPool.findIndex((player) => player.id === playerId);
  if (playerIndex === -1) {
    throw new RuleError('Player not found');
  }
  const player = server.playerPool[playerIndex];
  if (player.status !== 'available') {
    throw new RuleError('Player already processed');
  }

  const baseLakhs = toLakhs(basePrice);
  if (!(baseLakhs >= MIN_BASE_LAKHS)) {
    throw new RuleError('Enter a base price of at least 0.01 Cr with at most two decimal places');
  }
  updateAllTeamMetrics(server);
  if (!server.teams.some((team) => !purchaseError(server, team, player, baseLakhs + MIN_RAISE_LAKHS))) {
    throw new RuleError('No eligible team can bid at this price. Lower the price or choose another player.');
  }

  const autoTimerEnabled = isAutoTimerEnabled(server.auctionSettings);
  server.status = 'live';
  server.currentAuction = buildAuctionStateForPlayer(player, baseLakhs / 100, autoTimerEnabled);
  await server.save();
  return { server, player };
};

export const getPlayersByCategory = (req, res) => {
  const category = String(req.query.category ?? '').toLowerCase();
  const players = res.locals.room.playerPool.filter((player) =>
    (!category || player.category.toLowerCase() === category) &&
    (req.query.status !== 'available' || player.status === 'available')
  );
  players.sort((a, b) => (b.points ?? 0) - (a.points ?? 0));
  return res.status(200).json(players);
};

export const previewAuctionPlayerPool = async (req, res) => {
  try {
    const rules = normalizeAuctionRules({
      teams: req.query.teams,
      playersPerTeam: req.query.playersPerTeam,
      maxForeignPlayers: req.query.maxForeignPlayers ?? req.query.maxForeign,
      roleRules: {
        batsmen: req.query.batsmen,
        bowlers: req.query.bowlers,
        allRounders: req.query.allrounders ?? req.query.allRounders,
      },
    });
    const result = await buildAuctionPool(rules);
    return res.status(200).json({
      requiredPlayers: result.requiredPlayers,
      grouped: result.grouped,
      totals: {
        requested: rules.teams * rules.playersPerTeam,
        available: result.pool.length,
        buffer: result.pool.length - rules.teams * rules.playersPerTeam,
      },
      roleAvailability: result.roleAvailability,
    });
  } catch (error) {
    if (error instanceof RuleError) return res.status(400).json({ message: error.message });
    return res.status(500).json({ message: 'Unable to validate rules' });
  }
};
