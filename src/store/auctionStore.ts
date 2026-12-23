import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type {
  AuctionResolution,
  AuctionSettings,
  AuctionStatus,
  AuctionBid,
  CurrentAuction,
  Player,
  ServerState,
  Team,
  UserProfile,
  AuctionRules,
  RoleRules,
  RoomAdmission,
  TradeOffer,
  TradingState,
} from '../types/auction';

const defaultSettings: AuctionSettings = {
  serverName: '',
  totalBudget: 0,
  maxTeams: 0,
  maxPlayers: 0,
  playersPerTeam: 0,
  maxForeign: 0,
  maxForeignPlayers: 0,
  rosterRequirements: {
    batsmen: 0,
    bowlers: 0,
    allRounders: 0,
  },
  roleRules: {
    batsmen: 0,
    bowlers: 0,
    allRounders: 0,
  },
  autoUnsoldTimer: true,
  publicServer: false,
  teamCount: 0,
  budget: 0,
};

const DEFAULT_TIMER = 30;

const defaultAuctionFields = {
  secretBid: null,
  secretResponse: null,
  currentPlayer: null as Player | null,
  basePrice: 0,
  currentBid: 0,
  highestBidder: null as Team | null,
  timer: DEFAULT_TIMER,
  bidHistory: [] as AuctionBid[],
  auctionStatus: 'idle' as AuctionStatus,
};

const fallbackId = () => {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return Math.random().toString(36).slice(2);
};

const normalizeTeam = (team: Team | (Team & { _id?: string })) => ({
  ...team,
  id: team.id || (team as any)._id || fallbackId(),
  owner: team.owner || 'Host',
  players: team.players ?? [],
  batsmenCount: team.batsmenCount ?? 0,
  bowlersCount: team.bowlersCount ?? 0,
  allRoundersCount: team.allRoundersCount ?? 0,
  wicketkeepersCount: team.wicketkeepersCount ?? 0,
  foreignCount: team.foreignCount ?? 0,
  totalPoints: team.totalPoints ?? 0,
  isEliminated: team.isEliminated ?? false,
});

const normalizePlayer = (player: Player | (Player & { _id?: string })) => ({
  ...player,
  id: player.id || (player as any)._id || fallbackId(),
  name: player.name || 'No player selected',
  image: player.image || '',
  role: player.role || 'Batsman',
  basePrice: player.basePrice ?? 0,
  stats: {
    ...player.stats,
    matches: player.stats?.matches ?? 0,
    runs: player.stats?.runs ?? 0,
    wickets: player.stats?.wickets ?? 0,
    strikeRate: player.stats?.strikeRate ?? 0,
    average: player.stats?.average ?? 0,
  },
});

const mapAuctionFields = (auction?: CurrentAuction | null) => ({
  secretBid: auction?.secretBid ?? null,
  currentPlayer: auction?.currentPlayer ? normalizePlayer(auction.currentPlayer) : null,
  basePrice: auction?.basePrice ?? auction?.currentPlayer?.basePrice ?? 0,
  currentBid: auction?.currentBid ?? 0,
  highestBidder: auction?.highestBidder ? normalizeTeam(auction.highestBidder) : null,
  timer: auction?.timer ?? DEFAULT_TIMER,
  bidHistory: auction?.bidHistory ?? [],
  auctionStatus: auction?.auctionStatus ?? 'idle',
});

const mergeRoleRules = (primary?: Partial<RoleRules>, fallback?: Partial<RoleRules>): RoleRules => ({
  batsmen: primary?.batsmen ?? fallback?.batsmen ?? 0,
  bowlers: primary?.bowlers ?? fallback?.bowlers ?? 0,
  allRounders: primary?.allRounders ?? fallback?.allRounders ?? 0,
  wicketkeepers: 1,
});

const mapServerToState = (server: ServerState) => {
  const settings = server.auctionSettings ?? defaultSettings;
  const auctionRules = server.auctionRules;
  const normalizedRoleRules = mergeRoleRules(
    auctionRules?.roleRules ?? settings.roleRules,
    settings.rosterRequirements
  );
  const playersPerTeam =
    auctionRules?.playersPerTeam ??
    settings.playersPerTeam ??
    settings.maxPlayers ??
    defaultSettings.playersPerTeam;
  const maxPlayers = settings.maxPlayers || playersPerTeam || defaultSettings.maxPlayers;
  const maxForeignPlayers =
    auctionRules?.maxForeignPlayers ??
    settings.maxForeignPlayers ??
    settings.maxForeign ??
    defaultSettings.maxForeignPlayers;

  const normalizedSettings: AuctionSettings = {
    ...defaultSettings,
    ...settings,
    maxPlayers,
    playersPerTeam,
    maxForeignPlayers,
    rosterRequirements: normalizedRoleRules,
    roleRules: normalizedRoleRules,
    maxForeign: settings.maxForeign ?? maxForeignPlayers,
    autoTimer: settings.autoTimer ?? settings.autoUnsoldTimer ?? true,
    autoUnsoldTimer: settings.autoUnsoldTimer ?? settings.autoTimer ?? true,
    teamCount:
      settings.teamCount ?? settings.maxTeams ?? auctionRules?.teams ?? defaultSettings.teamCount,
    budget: settings.budget ?? settings.totalBudget ?? defaultSettings.budget,
  };

  return {
    serverId: server.serverId,
    status: server.status,
    trading: server.trading ?? null,
    auctionSettings: normalizedSettings,
    auctionRules: auctionRules ?? null,
    teams: (server.teams ?? []).map(normalizeTeam),
    ...mapAuctionFields(server.currentAuction),
  };
};

interface RoomSession {
  serverId: string;
  token: string;
  hostCode: string | null;
  teamCode: string | null;
  user: UserProfile;
}

interface AuctionStore {
  serverId: string | null;
  roomId: string | null;
  status: 'idle' | ServerState['status'];
  trading: TradingState | null;
  tradeOffers: TradeOffer[];
  secretBid: CurrentAuction['secretBid'] | null;
  secretResponse: { amount: number | null } | null;
  setTradeOffers: (offers: TradeOffer[]) => void;
  auctionSettings: AuctionSettings;
  auctionRules: AuctionRules | null;
  teams: Team[];
  playerPool: Player[];
  currentPlayer: Player | null;
  basePrice: number;
  currentBid: number;
  highestBidder: Team | null;
  timer: number;
  bidHistory: AuctionBid[];
  auctionStatus: AuctionStatus;
  lastResolution: AuctionResolution | null;
  user: UserProfile | null;
  token: string | null;
  hostCode: string | null;
  teamCode: string | null;
  recentRoom: RoomSession | null;
  roomError: string | null;
  setRoomError: (message: string | null) => void;
  socketConnected: boolean;
  enterRoom: (server: RoomAdmission, user: UserProfile) => void;
  resumeRoom: () => void;
  handleServerUpdate: (server: ServerState) => void;
  handleTimerUpdate: (timer: number) => void;
  handleAuctionEnded: (payload: {
    currentAuction: CurrentAuction | null;
    resolution?: AuctionResolution | null;
  }) => void;
  setSocketConnected: (connected: boolean) => void;
  clearState: (remember?: boolean) => void;
}

export const useAuctionStore = create<AuctionStore>()(
  persist(
    (set) => ({
      serverId: null,
      roomId: null,
      status: 'idle',
      trading: null,
      tradeOffers: [],
      auctionSettings: defaultSettings,
      auctionRules: null,
      teams: [],
      playerPool: [],
      ...defaultAuctionFields,
      lastResolution: null,
      user: null,
      token: null,
      hostCode: null,
      teamCode: null,
      recentRoom: null,
      roomError: null,
      socketConnected: false,

      enterRoom: (server, user) =>
        set(() => ({
          roomId: server.serverId,
          ...mapServerToState(server),
          tradeOffers: [],
          secretResponse: null,
          playerPool: (server.playerPool ?? []).map(normalizePlayer),
          token: server.token,
          hostCode: server.hostCode ?? null,
          teamCode: server.teamCode ?? null,
          user,
          recentRoom: null,
          roomError: null,
          socketConnected: false,
          lastResolution: null,
        })),

      resumeRoom: () =>
        set((state) =>
          state.recentRoom
            ? {
                ...state.recentRoom,
                roomId: state.recentRoom.serverId,
                recentRoom: null,
                roomError: null,
              }
            : state
        ),

      handleServerUpdate: (server) =>
        set((state) => {
          if (server.serverId !== state.serverId) return state;
          const mapped = mapServerToState(server);
          // Room updates send the catalogue once. Derive availability from team ownership.
          const pool = server.playerPool?.map(normalizePlayer) ?? state.playerPool;
          // A swap changes ownership without changing either squad's size.
          const previous = new Map(state.teams.map((t) => [t.id, t.players]));
          const refreshPool =
            server.playerPool ||
            previous.size !== mapped.teams.length ||
            mapped.teams.some((t) => {
              const old = previous.get(t.id);
              return old?.length !== t.players.length || t.players.some((p, i) => p.id !== old[i].id);
            });
          const sold =
            refreshPool &&
            new Map(
              mapped.teams.flatMap((team) => team.players.map((player) => [player.id, player] as const))
            );
          const winner = state.lastResolution?.winner;
          return {
            ...mapped,
            secretResponse: mapped.secretBid?.id === state.secretBid?.id ? state.secretResponse : null,
            tradeOffers: mapped.status === 'trading' ? state.tradeOffers : [],
            playerPool: sold
              ? pool.map(
                  (player) =>
                    sold.get(player.id) ??
                    (player.status === 'sold'
                      ? {
                          ...player,
                          status: 'available' as const,
                          soldTo: null,
                          soldPrice: null,
                          currentTeam: undefined,
                        }
                      : player)
                )
              : pool,
            lastResolution:
              mapped.currentPlayer || (winner && !mapped.teams.some((t) => t.id === winner.id))
                ? null
                : state.lastResolution,
            roomError:
              mapped.status !== state.status || mapped.currentPlayer?.id !== state.currentPlayer?.id
                ? null
                : state.roomError,
          };
        }),

      handleTimerUpdate: (timer) =>
        set(() => ({
          timer,
        })),

      handleAuctionEnded: ({ currentAuction, resolution }) =>
        set(() => ({
          ...mapAuctionFields(currentAuction),
          secretResponse: null,
          lastResolution: resolution ?? null,
        })),

      setRoomError: (roomError) => set({ roomError }),
      setTradeOffers: (tradeOffers) => set({ tradeOffers }),

      setSocketConnected: (connected) =>
        set(() => ({
          socketConnected: connected,
        })),

      clearState: (remember = false) =>
        set(({ serverId, token, user, hostCode, teamCode }) => ({
          recentRoom:
            remember && serverId && token && user ? { serverId, token, user, hostCode, teamCode } : null,
          token: null,
          hostCode: null,
          teamCode: null,
          roomError: null,
          serverId: null,
          roomId: null,
          status: 'idle',
          trading: null,
          tradeOffers: [],
          auctionSettings: defaultSettings,
          auctionRules: null,
          teams: [],
          playerPool: [],
          ...defaultAuctionFields,
          lastResolution: null,
          user: null,
          socketConnected: false,
        })),
    }),
    {
      name: 'auctionxi-store',
      version: 1,
      // Old snapshots contain passwords and have no session token.
      migrate: () => ({}) as AuctionStore,
      storage: createJSONStorage(() => sessionStorage),
      partialize: (state) => ({
        serverId: state.serverId,
        roomId: state.roomId,
        token: state.token,
        hostCode: state.hostCode,
        teamCode: state.teamCode,
        user: state.user,
        recentRoom: state.recentRoom,
      }),
    }
  )
);
