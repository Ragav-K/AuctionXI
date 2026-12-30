import { randomInt } from 'node:crypto';
import { v4 as uuidv4 } from 'uuid';
import { ServerModel } from '../models/Server.js';
import { publicServer, hashRoomPassword, verifyRoomPassword, issueAccess } from '../services/roomAuth.js';

import { loadPlayers, groupByRole, playerRoles, roomPlayers } from '../services/playerCatalog.js';
import {
  isWicketkeeper, lineupError, roleKey, updateTeamMetrics, updateAllTeamMetrics,
} from '../services/standings.js';
import { MAX_PENDING_TRADES, projectTrade, tradeError } from '../services/trading.js';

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

export const warmServerResources = async () => {
  await loadPlayers();
};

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

  const players = await loadPlayers();
  if (players.length < teams * playersPerTeam) {
    throw new RuleError('Not enough players in dataset. Reduce the team count or squad size.');
  }

  // Validate the minimum overseas slots needed, without sampling or hiding
  // anyone from the directory. Keepers are included in the batsman supply.
  const grouped = groupByRole(players);
  const keepers = grouped['Wicketkeeper-Batsman'];
  const supply = {
    batsmen: [...grouped.Batsman, ...keepers],
    bowlers: grouped.Bowler,
    allRounders: grouped['All-rounder'],
  };
  const keeperSlots = teams * MIN_WICKETKEEPERS;
  if (keepers.length < keeperSlots) {
    throw new RuleError(`Not enough wicketkeepers. Required ${keeperSlots}, found ${keepers.length}.`);
  }
  const domesticCount = (pool) => pool.filter((player) => !player.isForeign).length;
  let requiredForeign = 0;
  for (const [key, pool] of Object.entries(supply)) {
    // Keepers share the batsman supply, so it must also cover the keeper slots.
    const needed = teams * (roleRules[key] + (key === 'batsmen' ? MIN_WICKETKEEPERS : 0));
    if (pool.length < needed) {
      throw new RuleError(`Not enough ${key}. Required ${needed}, found ${pool.length}.`);
    }
    const overseasKeepers = key === 'batsmen' ? keeperSlots - domesticCount(keepers) : 0;
    requiredForeign += Math.max(0, needed - domesticCount(pool), overseasKeepers);
  }
  if (requiredForeign > teams * maxForeignPlayers) {
    throw new RuleError(
      `Not enough domestic players for these roles. Set Max Foreign to at least ${Math.ceil(requiredForeign / teams)} or reduce team count or squad size.`
    );
  }

  return {
    requiredPlayers: teams * playersPerTeam,
    pool: players,
    grouped,
    roleAvailability: {
      batsmen: supply.batsmen.length,
      bowlers: supply.bowlers.length,
      allRounders: supply.allRounders.length,
      wicketkeepers: keepers.length,
    },
  };
};

const findTeamById = (server, teamId) =>
  server.teams.find((team) => (team.id || team._id?.toString()) === teamId);

const buildResolution = ({ player, winner, amount, status }) => ({
  player,
  winner: winner ? { id: winner.id, name: winner.name, color: winner.color } : null,
  amount: amount ?? null,
  status,
});

// These limits apply both when a bid arrives and when a sale is committed.
const purchaseError = (server, team, player, priceLakhs) => {
  const rules = server.auctionRules ?? server.auctionSettings;
  if (team.isEliminated) return 'Eliminated teams can only spectate';
  if (team.players.length >= (rules.playersPerTeam ?? rules.maxPlayers)) return 'Your squad is full';
  if (player.isForeign && team.foreignCount >= (rules.maxForeignPlayers ?? rules.maxForeign)) {
    return 'Your team has reached its foreign player limit';
  }
  const role = roleKey(player);
  const limit = rules.roleRules?.[role];
  const fillsKeeperSlot = isWicketkeeper(player) && !team.wicketkeepersCount;
  if (!role || (!fillsKeeperSlot && team[`${role}Count`] >= limit)) {
    return 'Your squad has reached its limit for this role';
  }
  // The last squad slot is kept for the required wicketkeeper.
  if (!team.wicketkeepersCount && !isWicketkeeper(player)
    && team.players.length + 1 >= (rules.playersPerTeam ?? rules.maxPlayers)) {
    return 'Reserve a slot for your required wicketkeeper';
  }
  if (!(toLakhs(team.budget) >= priceLakhs)) return 'Insufficient budget';
  return null;
};

const canContinue = async (server) => {
  const players = await roomPlayers(server);
  const minimumPrice = MIN_BASE_LAKHS + MIN_RAISE_LAKHS;
  return server.teams.some((team) => players.some((player) =>
    player.status === 'available' && !purchaseError(server, team, player, minimumPrice)
  ));
};

const proceedToRankings = (server) => {
  // XI rooms allow a last review before the host locks the rankings.
  server.status = server.teams.length && server.auctionSettings.rankingMode === 'lineup'
    ? 'lineup' : 'finished';
};

const closeSales = (server) => {
  server.currentAuction = buildEmptyAuctionState();
  const rules = server.auctionRules ?? server.auctionSettings;
  const size = rules.playersPerTeam ?? rules.maxPlayers;
  const teams = server.teams.filter((team) => !team.isEliminated);
  if (teams.length >= 2 && teams.every((team) => team.players.length === size)) {
    server.status = 'trading';
    server.trading = { finishedTeamIds: [], offers: [] };
  } else {
    proceedToRankings(server);
  }
};

const finalizeAuctionRound = async (server, resolution) => {
  if (await canContinue(server)) {
    server.currentAuction = { ...buildEmptyAuctionState(), auctionStatus: 'ended' };
  } else {
    closeSales(server);
  }

  const leaderboard = publicServer(server).teams;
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
    const {
      serverPassword = '', serverName = '', noTeamLimit = false, rankingMode = 'points',
    } = auctionSettings;
    if (typeof noTeamLimit !== 'boolean') throw new RuleError('Choose a valid team limit');
    if (!['points', 'lineup'].includes(rankingMode)) throw new RuleError('Choose a valid ranking mode');
    if (typeof serverPassword !== 'string' || serverPassword.length > 256) {
      throw new RuleError('Use a room password of at most 256 characters');
    }
    if (typeof serverName !== 'string' || serverName.trim().length > 52) {
      throw new RuleError('Enter a room name of at most 52 characters');
    }
    const budget = toLakhs(auctionSettings.budget ?? auctionSettings.totalBudget ?? 100);
    if (!(budget >= MIN_BASE_LAKHS + MIN_RAISE_LAKHS)) {
      throw new RuleError('Enter a budget of at least 0.11 Cr with at most two decimal places');
    }

    const normalizedRules = normalizeAuctionRules({
      ...auctionSettings,
      ...(req.body.auctionRules ?? {}),
    });

    const { playerHints = true, secretBidding = true, pointsMode = 'peak' } = auctionSettings;
    if (typeof playerHints !== 'boolean' || typeof secretBidding !== 'boolean' || !['peak', 'overall'].includes(pointsMode)) {
      throw new RuleError('Choose valid bidding and scoring options');
    }
    // Zero is the persisted no-limit marker. Check whether at least one squad
    // is feasible, since the final number of entrants is unknown.
    if (noTeamLimit) normalizedRules.teams = 0;
    await buildAuctionPool(noTeamLimit ? { ...normalizedRules, teams: 1 } : normalizedRules);
    const autoTimerEnabled = isAutoTimerEnabled(auctionSettings);
    if (typeof autoTimerEnabled !== 'boolean') throw new RuleError('Choose a valid timer setting');

    const normalizedSettings = {
      serverName: serverName.trim(),
      noTeamLimit,
      rankingMode,
      playerHints,
      secretBidding,
      pointsMode,
      lineupSize: normalizedRules.playersPerTeam,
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
      status: 'waiting',
      currentAuction: buildEmptyAuctionState(),
    });

    const { token, hostCode } = issueAccess(server, 'host');
    await server.save();
    return res.status(201).json({ ...publicServer(server), token, hostCode });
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
    if (ownerName.trim().length > 36 || teamName.trim().length > 36) {
      return res.status(400).json({ message: 'Use up to 36 characters per name.' });
    }
    if (!/^#[0-9a-f]{6}$/i.test(color.trim())) {
      return res.status(400).json({ message: 'Choose a valid team colour.' });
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
        server.auctionRules?.roleRules, server.auctionSettings.lineupSize
      )
    );
    const { token, teamCode } = issueAccess(server, 'participant', teamId);
    await server.save();
    return res.status(200).json({ ...publicServer(server), token, teamId, teamCode });
  } catch (error) {
    if (error.name === 'VersionError') {
      return res.status(409).json({ message: 'The room changed while you were joining. Please try again.' });
    }
    return next(error);
  }
};

export const getServerState = async (_req, res, next) => {
  try {
    const server = res.locals.room;
    return res.status(200).json({ ...publicServer(server), playerPool: await roomPlayers(server) });
  } catch (error) {
    return next(error);
  }
};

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
  if (server.currentAuction.secretBid) throw new RuleError('Public bidding has closed. Use secret bidding.');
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
  if (server.currentAuction.highestBidder?.id === team.id) {
    throw new RuleError('Your team is already the highest bidder');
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
  updateAllTeamMetrics(server);
  const bidder = validateBid(server, teamId, playerId, amountLakhs);
  server.currentAuction.currentBid = amountLakhs / 100;
  const { id, name, owner, color, budget } = bidder;
  server.currentAuction.highestBidder = { id, name, owner, color, budget };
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
  // Use the original room budget, never a team's diminishing purse.
  const budgetLakhs = toLakhs(server.auctionSettings.budget ?? server.auctionSettings.totalBudget);
  if (server.auctionSettings.secretBidding !== false && budgetLakhs > 0 && amountLakhs >= Math.ceil(budgetLakhs / 10)) {
    const round = server.currentAuction;
    const eligibleTeamIds = server.teams
      .filter((team) => !purchaseError(server, team, round.currentPlayer, amountLakhs + 1))
      .map((team) => team.id);
    round.secretBid = { id: uuidv4(), eligibleTeamIds, responses: [] };
    // Manual auctions also get a deadline. Settle immediately if nobody can challenge.
    Object.assign(round, roundTimer(true));
    if (!eligibleTeamIds.some((id) => id !== teamId)) round.endsAt = new Date();
  }
  await server.save();
  return server;
};

export const submitSecretBid = async ({ serverId, playerId, teamId, roundId, amount }) => {
  const server = await ServerModel.findOne({ serverId });
  if (!server) throw new RuleError('Server not found');
  const player = activePlayer(server, playerId);
  const { secretBid, endsAt, currentBid } = server.currentAuction;
  if (!secretBid || secretBid.id !== roundId || !endsAt || Date.now() >= endsAt.getTime()) {
    throw new RuleError('Secret bidding is closed for this round');
  }
  if (!secretBid.eligibleTeamIds.includes(teamId)) throw new RuleError('Your team cannot bid for this player');
  if (secretBid.responses.some((r) => r.teamId === teamId)) throw new RuleError('Your response is already locked');
  if (amount !== null) {
    const lakhs = toLakhs(amount);
    if (!(lakhs > toLakhs(currentBid))) throw new RuleError('Enter a higher bid with up to two decimal places');
    const error = purchaseError(server, findTeamById(server, teamId), player, lakhs);
    if (error) throw new RuleError(error);
    amount = lakhs / 100;
  }
  secretBid.responses.push({ teamId, amount });
  if (secretBid.responses.length === secretBid.eligibleTeamIds.length) {
    return resolveRound(server, { playerId, outcome: 'auto' });
  }
  await server.save();
  return { server };
};

export const resolveCurrentPlayer = async (request) => {
  const server = await ServerModel.findOne({ serverId: request.serverId });
  if (!server) throw new RuleError('Server not found');
  return resolveRound(server, request);
};

const resolveRound = async (server, { playerId, outcome = 'sold', expectedBidId }) => {
  const currentPlayer = activePlayer(server, playerId);
  updateAllTeamMetrics(server);

  const { secretBid, endsAt } = server.currentAuction;
  let winningBidder = server.currentAuction.highestBidder;
  let soldPrice = server.currentAuction.currentBid;
  if (secretBid) {
    if (outcome !== 'auto' || (Date.now() < endsAt.getTime() &&
        secretBid.responses.length < secretBid.eligibleTeamIds.length)) {
      throw new RuleError('Wait for secret bidding to finish');
    }
    const raises = secretBid.responses.filter((r) => r.amount !== null);
    if (raises.length) {
      soldPrice = Math.max(...raises.map((r) => r.amount));
      const leaders = raises.filter((r) => r.amount === soldPrice).map((r) => r.teamId);
      if (leaders.length > 1) {
        const seconds = DEFAULT_TIMER_DURATION / 2;
        Object.assign(server.currentAuction, {
          currentBid: soldPrice, highestBidder: null,
          secretBid: { id: uuidv4(), tieBreak: true, eligibleTeamIds: leaders, responses: [] },
          timer: seconds, endsAt: new Date(Date.now() + seconds * 1000),
        });
        await server.save();
        return { server };
      }
      winningBidder = { id: leaders[0] };
    } else if (secretBid.tieBreak) {
      // All previous top bids remain binding if nobody can or wants to raise.
      const tied = secretBid.eligibleTeamIds;
      winningBidder = { id: tied[randomInt(tied.length)] };
    }
  }
  // The leading team or price may have changed since the host pressed Sell.
  if (outcome === 'sold' && expectedBidId !== undefined &&
      expectedBidId !== server.currentAuction.bidHistory[0]?.id) {
    throw new RuleError('The leading bid changed. Check the new price and team before selling.');
  }
  if (outcome === 'sold' || (outcome === 'auto' && winningBidder)) {
    if (!winningBidder) {
      throw new RuleError('No highest bidder to sell this player to');
    }

    const winnerId = winningBidder.id || winningBidder._id?.toString();
    const winner = findTeamById(server, winnerId);
    if (!winner) {
      throw new RuleError('Winning team not found');
    }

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

    const resolution = buildResolution({
      player: soldPlayer,
      winner,
      amount: soldPrice,
      status: 'sold',
    });

    const result = await finalizeAuctionRound(server, resolution);
    await server.save();
    return result;
  }

  if (winningBidder) throw new RuleError('This player has a winning bid. Use Sell to complete the sale.');
  const resolution = buildResolution({
    player: { ...(currentPlayer.toObject?.() ?? currentPlayer), status: 'unsold' },
    winner: null,
    amount: null,
    status: 'unsold',
  });

  const result = await finalizeAuctionRound(server, resolution);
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
  closeSales(server);
  await server.save();
  return server;
};

const tradingRoom = async (serverId) => {
  const server = await ServerModel.findOne({ serverId });
  if (!server) throw new RuleError('Server not found');
  if (server.status !== 'trading' || !server.trading) throw new RuleError('Trading is not open');
  return server;
};

const activeTrader = (server, teamId) => {
  const team = findTeamById(server, teamId);
  if (!team || team.isEliminated) throw new RuleError('This team cannot trade');
  if (server.trading.finishedTeamIds.includes(teamId)) throw new RuleError('This team has finished trading');
  return team;
};

const tradePair = (server, offer) => {
  const from = activeTrader(server, offer.fromTeamId);
  const to = activeTrader(server, offer.toTeamId);
  const error = tradeError(from, to, offer.offeredPlayerId, offer.requestedPlayerId,
    server.auctionRules ?? server.auctionSettings);
  if (error) throw new RuleError(error);
  return [from, to];
};

export const proposeTrade = async ({ serverId, teamId, toTeamId, offeredPlayerId, requestedPlayerId }) => {
  const server = await tradingRoom(serverId);
  const offer = { fromTeamId: teamId, toTeamId, offeredPlayerId, requestedPlayerId };
  tradePair(server, offer);
  const { offers } = server.trading;
  const pending = offers.filter((entry) => entry.status === 'pending');
  if (pending.some((entry) =>
    (entry.offeredPlayerId === offeredPlayerId && entry.requestedPlayerId === requestedPlayerId) ||
    (entry.offeredPlayerId === requestedPlayerId && entry.requestedPlayerId === offeredPlayerId))) {
    throw new RuleError('An offer for these two players is already pending');
  }
  if (pending.filter((entry) => entry.fromTeamId === teamId).length >= MAX_PENDING_TRADES) {
    throw new RuleError(`Withdraw an offer first. You can have up to ${MAX_PENDING_TRADES} pending offers.`);
  }
  offers.push({ ...offer, id: uuidv4(), status: 'pending' });
  await server.save();
  return server;
};

const transferPlayer = (server, team, outgoingId, incoming) => {
  const player = {
    ...(incoming.toObject?.() ?? incoming),
    currentTeam: team.name,
    soldTo: { id: team.id, name: team.name, color: team.color },
    status: 'sold',
  };
  // A swap moves the contract, not the auction payment. Leave both purses
  // untouched and preserve the price originally paid for each player.
  Object.assign(team, projectTrade(team, outgoingId, player));
  for (const legacy of [server.playerPool, server.soldPlayers]) {
    const index = legacy?.findIndex((entry) => entry.id === player.id);
    if (index >= 0) legacy[index] = player;
  }
};

// Recheck overlapping offers after an acceptance: even an untouched player
// can become ineligible when a keeper or overseas slot changes hands.
const saveTrading = async (server, response) => {
  const { trading } = server;
  const active = new Map(server.teams.filter((team) =>
    !team.isEliminated && !trading.finishedTeamIds.includes(team.id)
  ).map((team) => [team.id, team]));
  if (active.size < 2) proceedToRankings(server);

  const history = [];
  const expired = [];
  const pending = [];
  for (const offer of trading.offers) {
    if (offer === response) continue;
    if (offer.status !== 'pending') {
      history.push(offer);
      continue;
    }
    const from = active.get(offer.fromTeamId);
    const to = active.get(offer.toTeamId);
    if (server.status !== 'trading' || !from || !to ||
        (response?.status === 'accepted' && tradeError(from, to, offer.offeredPlayerId,
          offer.requestedPlayerId, server.auctionRules ?? server.auctionSettings))) {
      offer.status = 'expired';
      expired.push(offer);
    } else {
      pending.push(offer);
    }
  }
  history.push(...expired);
  if (response) history.push(response);
  // Bound private history independently so declines never crowd out actual swaps.
  const remaining = { accepted: 50, private: 50 };
  const recent = history.reverse().filter((offer) =>
    remaining[offer.status === 'accepted' ? 'accepted' : 'private']-- > 0
  );
  trading.offers = [...recent.reverse(), ...pending];
  await server.save();
  return server;
};

export const respondTrade = async ({ serverId, teamId, offerId, decision }) => {
  const server = await tradingRoom(serverId);
  activeTrader(server, teamId);
  const offer = server.trading.offers.find((entry) => entry.id === offerId);
  if (!offer || offer.status !== 'pending') throw new RuleError('This offer is no longer pending');
  if (decision === 'withdraw') {
    if (offer.fromTeamId !== teamId) throw new RuleError('Only the sender can withdraw this offer');
    offer.status = 'withdrawn';
  } else {
    if (offer.toTeamId !== teamId) throw new RuleError('Only the receiving team can answer this offer');
    if (decision === 'accept') {
      const [from, to] = tradePair(server, offer);
      const offered = from.players.find((player) => player.id === offer.offeredPlayerId);
      const requested = to.players.find((player) => player.id === offer.requestedPlayerId);
      transferPlayer(server, from, offered.id, requested);
      transferPlayer(server, to, requested.id, offered);
      offer.status = 'accepted';
    } else if (decision === 'decline') {
      offer.status = 'declined';
    } else {
      throw new RuleError('Choose a valid trade response');
    }
  }
  // Commit both rosters, ownership, lineups and offer states in one room save.
  return saveTrading(server, offer);
};

export const finishTrading = async ({ serverId, teamId }) => {
  const server = await tradingRoom(serverId);
  activeTrader(server, teamId);
  server.trading.finishedTeamIds.push(teamId);
  return saveTrading(server);
};

export const closeTrading = async (serverId) => {
  const server = await tradingRoom(serverId);
  proceedToRankings(server);
  return saveTrading(server);
};

export const setLineup = async ({ serverId, teamId, lineup, previous }) => {
  const server = await ServerModel.findOne({ serverId });
  if (!server) throw new RuleError('Server not found');
  if (server.status === 'waiting') throw new RuleError('Buy a player before editing your XI');
  if (server.status === 'finished') throw new RuleError('Rankings are locked. Your playing XI is final.');
  const team = findTeamById(server, teamId);
  if (!team) throw new RuleError('Team not found');
  updateTeamMetrics(team, server.auctionRules?.roleRules ?? server.auctionSettings.roleRules);
  if (previous !== undefined && (!Array.isArray(previous) || previous.length !== team.lineup.length ||
      team.lineup.some((id, index) => previous[index] !== id))) {
    throw new RuleError('Your XI changed before this move was saved. Check the current order and try again.');
  }
  const error = lineupError(team.players, lineup, team.lineup.length);
  if (error) throw new RuleError(error);
  team.lineup = lineup;
  updateTeamMetrics(team, server.auctionRules?.roleRules ?? server.auctionSettings.roleRules);
  await server.save();
  return server;
};

export const finalizeLineups = async (serverId) => {
  const server = await ServerModel.findOne({ serverId });
  if (!server) throw new RuleError('Server not found');
  if (server.status !== 'lineup') throw new RuleError('Lineup review is not active');
  updateAllTeamMetrics(server);
  server.status = 'finished';
  await server.save();
  return server;
};

export const removeTeam = async (serverId, teamId) => {
  const server = await ServerModel.findOne({ serverId });
  if (!server) throw new RuleError('Server not found');
  if (server.currentAuction?.secretBid) throw new RuleError('Wait for secret bidding to finish');
  if (server.status !== 'waiting' && server.status !== 'live') {
    throw new RuleError('Teams cannot be removed after bidding ends');
  }
  if (!findTeamById(server, teamId)) throw new RuleError('Team not found');

  server.teams = server.teams.filter((team) => team.id !== teamId);
  server.roomSessions = server.roomSessions.filter((session) => session.teamId !== teamId);
  // Current rooms infer availability directly from squads. Older rooms also
  // recorded sales on the embedded pool and in a separate sales list.
  for (const player of server.playerPool ?? []) {
    if (player.soldTo?.id === teamId) {
      Object.assign(player, { status: 'available', soldPrice: null, currentTeam: undefined, soldTo: null });
    }
  }
  if (server.soldPlayers) {
    server.soldPlayers = server.soldPlayers.filter((player) => player.soldTo?.id !== teamId);
  }

  const round = server.currentAuction;
  const running = round?.auctionStatus === 'running';
  if (running && round.highestBidder?.id === teamId) {
    server.currentAuction = buildAuctionStateForPlayer(
      round.currentPlayer, round.basePrice, isAutoTimerEnabled(server.auctionSettings)
    );
  } else if (running) {
    round.bidHistory = round.bidHistory.filter((bid) => bid.teamId !== teamId);
  }

  updateAllTeamMetrics(server);
  if (server.status === 'live' && (!server.teams.length || (!running && !await canContinue(server)))) {
    closeSales(server);
  }
  await server.save();
  return server;
};

export const selectAuctionPlayer = async ({ serverId, playerId, basePrice }) => {
  const server = await ServerModel.findOne({ serverId });
  if (!server) {
    throw new RuleError('Server not found');
  }
  if (server.status !== 'waiting' && server.status !== 'live') {
    throw new RuleError('Auction has ended');
  }
  if (server.currentAuction?.auctionStatus === 'running') {
    throw new RuleError('Another auction is already running');
  }
  if (!server.teams.length) throw new RuleError('Wait for a team to join before starting the auction');

  const player = (await roomPlayers(server)).find((entry) => entry.id === playerId);
  if (!player) throw new RuleError('Player not found');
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

export const getPlayersByRole = async (req, res, next) => {
  try {
    const requestedRole = String(req.query.role ?? '').trim().toLowerCase();
    const role = requestedRole === 'wicketkeeper'
      ? 'Wicketkeeper-Batsman'
      : playerRoles.find((value) => value.toLowerCase() === requestedRole);
    if (requestedRole && requestedRole !== 'all' && !role) {
      return res.status(400).json({ message: 'Unknown player role' });
    }
    const status = req.query.status ?? 'all';
    if (!['available', 'sold', 'all'].includes(status)) {
      return res.status(400).json({ message: 'Unknown player status' });
    }
    const pool = await roomPlayers(res.locals.room);
    return res.status(200).json(pool.filter((player) =>
      (!role || player.role === role) && (status === 'all' || player.status === status)
    ));
  } catch (error) {
    return next(error);
  }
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
