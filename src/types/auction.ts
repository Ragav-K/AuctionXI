export type Screen = 'home' | 'create' | 'join' | 'lobby' | 'auction';

export interface Team {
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
  isEliminated?: boolean;
}

export type PlayerRole = 'Batsman' | 'Bowler' | 'All-rounder' | 'Wicketkeeper-Batsman';
export type PlayerCategory = 'Platinum' | 'Gold' | 'Silver' | 'Bronze';
export type AuctionStatus = 'idle' | 'running' | 'ended';

export interface Player {
  id?: string;
  name: string;
  role: PlayerRole;
  isForeign: boolean;
  category: PlayerCategory;
  basePrice: number;
  currentTeam?: string;
  points?: number;
  stats: {
    matches: number;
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
  noTeamLimit?: boolean;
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
  currentPlayer: Player | null;
  currentBid: number;
  basePrice: number;
  highestBidder: Team | null;
  timer: number;
  bidHistory: AuctionBid[];
  auctionStatus: AuctionStatus;
}

export interface AuctionPoolGrouping {
  Platinum: Player[];
  Gold: Player[];
  Silver: Player[];
  Bronze: Player[];
}

export interface AuctionPoolValidation {
  requiredPlayers: number;
  grouped: AuctionPoolGrouping;
  totals: {
    requested: number;
    available: number;
    buffer: number;
  };
  roleAvailability: Record<string, number>;
}

export interface ServerState {
  serverId: string;
  status: 'waiting' | 'live' | 'finished';
  auctionSettings: AuctionSettings;
  auctionRules?: AuctionRules;
  teams: Team[];
  playerPool: Player[];
  auctionPool?: Player[];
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
  teamId?: string;
}

export interface LeaderboardEntry extends Team {
  rank: number;
}
