import mongoose from 'mongoose';
import { teamSchema, playerSchema } from './Team.js';

const roleRuleSchema = new mongoose.Schema(
  {
    batsmen: {
      type: Number,
      default: 0,
    },
    bowlers: {
      type: Number,
      default: 0,
    },
    allRounders: {
      type: Number,
      default: 0,
    },
    wicketkeepers: {
      type: Number,
      default: 1,
    },
  },
  { _id: false }
);

const auctionRulesSchema = new mongoose.Schema(
  {
    teams: Number,
    playersPerTeam: Number,
    maxForeignPlayers: Number,
    roleRules: roleRuleSchema,
  },
  { _id: false }
);

const auctionSettingsSchema = new mongoose.Schema(
  {
    teamCount: Number,
    noTeamLimit: Boolean,
    playerHints: { type: Boolean, default: true },
    secretBidding: { type: Boolean, default: true },
    pointsMode: { type: String, enum: ['peak', 'overall'], default: 'peak' },
    lineupSize: Number,
    rankingMode: { type: String, enum: ['points', 'lineup'], default: 'points' },
    budget: Number,
    maxPlayers: Number,
    playersPerTeam: Number,
    serverName: String,
    serverPassword: String,
    totalBudget: Number,
    maxTeams: Number,
    maxForeign: Number,
    maxForeignPlayers: Number,
    roleRules: roleRuleSchema,
    rosterRequirements: roleRuleSchema,
    autoUnsoldTimer: Boolean,
    autoTimer: Boolean,
    publicServer: Boolean,
  },
  { _id: false }
);

const bidEntrySchema = new mongoose.Schema(
  {
    id: String,
    teamId: String,
    teamName: String,
    amount: Number,
    timestamp: {
      type: Date,
      default: () => new Date(),
    },
  },
  { _id: false }
);

const secretBidSchema = new mongoose.Schema({
  id: { type: String, required: true },
  tieBreak: Boolean,
  eligibleTeamIds: [String],
  responses: [{ _id: false, teamId: String, amount: { type: Number, default: null } }],
}, { _id: false });

const currentAuctionSchema = new mongoose.Schema(
  {
    currentPlayer: playerSchema,
    secretBid: secretBidSchema,
    currentBid: {
      type: Number,
      default: 0,
    },
    basePrice: {
      type: Number,
      default: 0,
    },
    highestBidder: {
      type: teamSchema,
    },
    timer: {
      type: Number,
      default: 30,
    },
    endsAt: { type: Date, default: null },
    bidHistory: {
      type: [bidEntrySchema],
      default: [],
    },
    auctionStatus: {
      type: String,
      enum: ['idle', 'running', 'ended'],
      default: 'idle',
    },
  },
  { _id: false }
);

const roomSessionSchema = new mongoose.Schema(
  {
    tokenHash: { type: String, required: true },
    role: { type: String, enum: ['host', 'participant'], required: true },
    teamId: String,
  },
  { _id: false }
);

const tradeOfferSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    fromTeamId: { type: String, required: true },
    toTeamId: { type: String, required: true },
    offeredPlayerId: { type: String, required: true },
    requestedPlayerId: { type: String, required: true },
    status: {
      type: String,
      enum: ['pending', 'accepted', 'declined', 'withdrawn', 'expired'],
      default: 'pending',
    },
  },
  { _id: false }
);

const tradingSchema = new mongoose.Schema(
  {
    finishedTeamIds: [String],
    offers: [tradeOfferSchema],
  },
  { _id: false }
);

const serverSchema = new mongoose.Schema(
  {
    serverId: { type: String, unique: true },
    hostId: { type: String, required: true },
    roomSessions: { type: [roomSessionSchema], default: [] },
    status: {
      type: String,
      enum: ['waiting', 'live', 'trading', 'lineup', 'finished'],
      default: 'waiting',
    },
    auctionSettings: auctionSettingsSchema,
    trading: tradingSchema,
    teams: { type: [teamSchema], default: [] },
    // Only populated by legacy rooms that embedded the catalogue and sale history.
    playerPool: { type: [playerSchema], default: undefined },
    soldPlayers: { type: [playerSchema], default: undefined },
    auctionRules: { type: auctionRulesSchema, default: null },
    currentAuction: currentAuctionSchema,
  },
  { timestamps: true, optimisticConcurrency: true }
);

export const ServerModel = mongoose.model('Server', serverSchema);
