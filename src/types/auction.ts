export interface Team {
  rank?: number;
  id: string;
  name: string;
  owner: string;
  color: string;
  budget: number;
  players: Player[];
  isHost?: boolean;
  batsmenCount?: number;
  bowlersCount?: number;
  allRoundersCount?: number;
  foreignCount?: number;
  wicketkeepersCount?: number;
  totalPoints?: number;
  lineup?: (string | null)[];
  lineupPoints?: number;
  isEliminated?: boolean;
}

export type PlayerRole = 'Batsman' | 'Bowler' | 'All-rounder' | 'Wicketkeeper-Batsman';
export interface PeakMatch {
  matchId: string;
  year: number;
  date: string;
  team: string;
  opponent: string;
  runs: number;
  balls: number;
  wickets: number;
  ballsBowled: number;
  runsConceded: number;
  catches: number;
  stumpings: number;
  runOuts: number;
  playerOfMatch: boolean;
}
export type AuctionStatus = 'idle' | 'running' | 'ended';

export interface Player {
  id: string;
  name: string;
  role: PlayerRole;
  isForeign: boolean;
  country?: string;
  peak?: PeakMatch;
  fit?: number[];
  basePrice: number;
  currentTeam?: string;
  points?: number;
  bowlingStyle?: string;
  stats: {
    firstYear?: number;
    lastYear?: number;
    matches: number;
    battingInnings?: number;
    runs?: number;
    wickets?: number;
    strikeRate: number;
    average?: number;
  };
  image: string;
  description?: string;
  status?: 'available' | 'sold' | 'unsold';
  soldPrice?: number | null;
  soldTo?: {
    id: string;
    name: string;
    color?: string;
  } | null;
}

export interface RoleRules {
  batsmen: number;
  bowlers: number;
  allRounders: number;
  wicketkeepers?: number;
}

export interface AuctionRules {
  teams: number;
  playersPerTeam: number;
  maxForeignPlayers: number;
  roleRules: RoleRules;
}

export interface AuctionSettings {
  noTeamLimit?: boolean;
  playerHints?: boolean;
  secretBidding?: boolean;
  pointsMode?: 'peak' | 'overall';
  rankingMode?: 'points' | 'lineup';
  serverName: string;
  totalBudget: number;
  maxTeams: number;
  maxPlayers: number;
  playersPerTeam: number;
  maxForeign: number;
  maxForeignPlayers: number;
  rosterRequirements: RoleRules;
  roleRules?: RoleRules;
  autoUnsoldTimer: boolean;
  autoTimer?: boolean;
  publicServer: boolean;
  teamCount?: number;
  budget?: number;
}

export interface UserProfile {
  name: string;
  teamName: string;
  color: string;
  teamId?: string;
  role: 'host' | 'participant';
}

export interface AuctionBid {
  id: string;
  teamName: string;
  amount: number;
  timestamp: number | string;
}

export interface CurrentAuction {
  secretBid?: { id: string; tieBreak?: boolean; eligibleTeamIds: string[]; responseCount: number };
  currentPlayer: Player | null;
  currentBid: number;
  basePrice: number;
  highestBidder: Team | null;
  timer: number;
  bidHistory: AuctionBid[];
  auctionStatus: AuctionStatus;
}

export interface TradeOffer {
  id: string;
  fromTeamId: string;
  toTeamId: string;
  offeredPlayerId: string;
  requestedPlayerId: string;
  status: 'pending' | 'accepted' | 'declined' | 'withdrawn' | 'expired';
}

export interface TradingState {
  finishedTeamIds: string[];
  offers: TradeOffer[];
}

export interface ServerState {
  serverId: string;
  status: 'waiting' | 'live' | 'trading' | 'lineup' | 'finished';
  trading?: TradingState;
  auctionSettings: AuctionSettings;
  auctionRules?: AuctionRules;
  teams: Team[];
  playerPool?: Player[];
  soldPlayers?: Player[];
  currentAuction: CurrentAuction;
}

export interface AuctionResolution {
  player: Player;
  winner: Pick<Team, 'id' | 'name' | 'color'> | null;
  amount: number | null;
  status: Player['status'];
}

export interface RoomAdmission extends ServerState {
  token: string;
  hostCode?: string;
  teamCode?: string;
  teamId?: string;
}

export interface LeaderboardEntry extends Team {
  rank: number;
}
