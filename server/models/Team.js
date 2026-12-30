import mongoose from 'mongoose';
import { v4 as uuidv4 } from 'uuid';

const playerSchema = new mongoose.Schema(
  {
    id: {
      type: String,
      default: () => uuidv4(),
    },
    name: String,
    role: String,
    isForeign: Boolean,
    country: String,
    image: String,
    basePrice: {
      type: Number,
      default: 1,
    },
    points: Number,
    bowlingStyle: String,
    fit: { type: [Number], default: undefined },
    description: String,
    stats: {
      matches: Number,
      battingInnings: Number,
      runs: Number,
      wickets: Number,
      strikeRate: Number,
      average: Number,
      firstYear: Number,
      lastYear: Number,
    },
    peak: {
      matchId: String,
      year: Number,
      date: String,
      team: String,
      opponent: String,
      runs: Number,
      balls: Number,
      wickets: Number,
      runsConceded: Number,
      ballsBowled: Number,
      catches: Number,
      stumpings: Number,
      runOuts: Number,
      playerOfMatch: Boolean,
    },
    currentTeam: String,
    soldPrice: Number,
    soldTo: {
      id: String,
      name: String,
      color: String,
    },
    status: {
      type: String,
      enum: ['available', 'sold', 'unsold'],
      default: 'available',
    },
  },
  { _id: false }
);

const teamSchema = new mongoose.Schema(
  {
    id: {
      type: String,
      default: () => uuidv4(),
    },
    name: { type: String, required: true },
    owner: { type: String, required: true },
    color: { type: String, required: true },
    budget: { type: Number, required: true },
    isHost: { type: Boolean, default: false },
    players: { type: [playerSchema], default: [] },
    lineup: { type: [String], default: undefined },
    lineupPoints: { type: Number, default: 0 },
    batsmenCount: { type: Number, default: 0 },
    bowlersCount: { type: Number, default: 0 },
    allRoundersCount: { type: Number, default: 0 },
    foreignCount: { type: Number, default: 0 },
    wicketkeepersCount: { type: Number, default: 0 },
    totalPoints: { type: Number, default: 0 },
    isEliminated: { type: Boolean, default: false },
  },
  { _id: false }
);

export { teamSchema, playerSchema };
