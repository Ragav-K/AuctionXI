import assert from 'node:assert/strict';
import test from 'node:test';
import { filterPlayers, orderedTeams, playerBlock, raise, standingsFor } from '../src/lib/auction';
import { bestXI, fitValue, place } from '../src/lib/lineup';
import { playerHint, suggestPlayer } from '../src/lib/scouting';
import { teamReport } from '../src/lib/report';
import type { AuctionSettings, Player, ServerState, Team } from '../src/types/auction';

const player = (id: string, overrides: Partial<Player> = {}): Player => ({
  id,
  name: id,
  role: 'Batsman',
  isForeign: false,
  basePrice: 1,
  image: '',
  points: 80,
  stats: { matches: 1, strikeRate: 150 },
  status: 'available',
  ...overrides,
});

const team = (id: string, overrides: Partial<Team> = {}): Team => ({
  id,
  name: id,
  owner: id,
  color: '#aabbcc',
  budget: 100,
  players: [],
  ...overrides,
});

const settings: AuctionSettings = {
  serverName: 'Cup',
  totalBudget: 100,
  maxTeams: 0,
  noTeamLimit: true,
  rankingMode: 'lineup',
  maxPlayers: 11,
  playersPerTeam: 11,
  maxForeign: 4,
  maxForeignPlayers: 4,
  rosterRequirements: { batsmen: 4, bowlers: 4, allRounders: 2, wicketkeepers: 1 },
  autoUnsoldTimer: true,
  publicServer: false,
};

test('role filter returns every matching player in peak order without changing the catalogue', () => {
  const pool = Array.from({ length: 300 }, (_, i) => player(String(i), { points: i % 100 }));
  pool.push(player('Keeper', { role: 'Wicketkeeper-Batsman' }));
  const result = filterPlayers(pool, 'Batsman', '', false);
  assert.equal(result.length, 300);
  assert.ok(result.every((p, i) => i === 0 || result[i - 1].points! >= p.points!));
  assert.equal(pool[0].id, '0');
});

test('search composes with role and availability, ignoring case, spaces and punctuation', () => {
  const available = player('A. B. de Villiers', { role: 'Wicketkeeper-Batsman' });
  const sold = player('AB de Villiers', { status: 'sold' });
  const pool = [sold, available, player('Another')];
  assert.equal(filterPlayers(pool, '', 'ab de-villiers', false).length, 2);
  assert.deepEqual(filterPlayers(pool, '', 'ABDE', true), [available]);
  assert.deepEqual(filterPlayers(pool, 'Batsman', 'ABDE', false), [sold]);
  assert.deepEqual(filterPlayers(pool, 'Bowler', 'ABDE', false), []);
});

test('the first keeper fills a dedicated slot and additional keepers use batting slots', () => {
  const keeper = player('K', { role: 'Wicketkeeper-Batsman' });
  const fullBatting = team('A', { batsmenCount: 4 });
  assert.equal(playerBlock(keeper, fullBatting, settings), null);
  assert.ok(playerBlock(keeper, { ...fullBatting, wicketkeepersCount: 1 }, settings));
  assert.equal(
    playerBlock(keeper, team('B', { wicketkeepersCount: 1, batsmenCount: 3 }), settings),
    null
  );
});

test('bid controls respect the overseas cap, role caps and the last keeper vacancy', () => {
  const bowler = player('B', { role: 'Bowler' });
  assert.ok(playerBlock(bowler, team('A', { bowlersCount: 4 }), settings));
  assert.ok(playerBlock({ ...bowler, isForeign: true }, team('A', { foreignCount: 4 }), settings));
  assert.ok(playerBlock(bowler, team('A', { players: Array(10).fill(bowler) }), settings));
  assert.equal(playerBlock(bowler, team('A', { foreignCount: 4 }), settings), null);
});

test('bid increments use whole lakhs', () => {
  assert.equal(raise(0.1, 20), 0.3);
  assert.equal(raise(raise(1.05, 10), 25), 1.4);
});

test('server ranks take precedence over total peak points, with a points fallback for old rooms', () => {
  const a = team('A', { totalPoints: 500, lineupPoints: 310 });
  const b = team('B', { totalPoints: 400, lineupPoints: 380 });
  const ranked = [
    { ...a, rank: 2 },
    { ...b, rank: 1 },
  ];
  assert.deepEqual(
    orderedTeams(ranked).map((t) => t.id),
    ['B', 'A']
  );
  assert.equal(ranked[0].id, 'A');
  assert.deepEqual(orderedTeams([b, a]), [a, b]);
});

test('a 396–396 finish shows both winners even in a snapshot with old sequential ranks', () => {
  const a = team('A', { rank: 1, totalPoints: 396, budget: 95.6, players: [player('one')] });
  const b = team('B', { rank: 2, totalPoints: 396, budget: 95.5, players: [player('two')] });
  const c = team('C', { rank: 3, totalPoints: 395, players: [player('three')] });
  const { ranked, winners } = standingsFor([b, c, a], 'points');
  assert.deepEqual(
    ranked.map((t) => t.rank),
    [1, 1, 3]
  );
  assert.deepEqual(
    winners.map((t) => t.name),
    ['A', 'B']
  );
  assert.equal(b.rank, 2);
});

test('XI scores decide shared places independently of total points', () => {
  const teams = [
    team('A', { lineupPoints: 88.75, totalPoints: 100, players: [player('one')] }),
    team('B', { lineupPoints: 88.75, totalPoints: 94, players: [player('two')] }),
    team('C', { lineupPoints: 88.75, totalPoints: 99, players: [player('three')] }),
    team('D', { lineupPoints: 88.75, totalPoints: 100, players: [player('out')], isEliminated: true }),
  ];
  assert.deepEqual(
    standingsFor(teams, 'lineup').winners.map((t) => t.id),
    ['A', 'B', 'C']
  );
  assert.deepEqual(
    standingsFor(teams, 'points').winners.map((t) => t.id),
    ['A']
  );
  assert.equal(standingsFor([team('A'), team('B')], 'points').winners.length, 0);
  assert.equal(standingsFor([teams[3]], 'lineup').winners.length, 0);
});

test('a partial XI supports moving directly to number eleven, swapping and replacing from reserves', () => {
  const empty = bestXI([]);
  assert.deepEqual(empty, Array(11).fill(null));
  const purchased = place(empty, 'bowler', 0);
  const moved = place(purchased, 'bowler', 10);
  assert.equal(purchased[0], 'bowler');
  assert.equal(moved[0], null);
  assert.equal(moved[10], 'bowler');
  const swapped = place(place(moved, 'opener', 0), 'bowler', 0);
  assert.equal(swapped[0], 'bowler');
  assert.equal(swapped[10], 'opener');
  assert.deepEqual(place(swapped, 'reserve', 10).filter(Boolean), ['bowler', 'reserve']);
});

test('auto-pick matches exhaustive search when multiple players prefer the same position', () => {
  const squad = [
    player('flexible', { points: 95, fit: [100, 98, ...Array(9).fill(0)] }),
    player('specialist', { points: 90, fit: [100, ...Array(10).fill(0)] }),
    player('bowler', { points: 76, fit: [...Array(10).fill(0), 100] }),
    player('legacy'),
  ];
  function search(index: number, free: number[]): number {
    if (index === squad.length) return 0;
    const current = squad[index];
    return Math.max(
      ...free.map(
        (slot) =>
          current.points! * (100 + (current.fit?.[slot] ?? 100)) +
          search(
            index + 1,
            free.filter((s) => s !== slot)
          )
      )
    );
  }
  const lineup = bestXI(squad);
  assert.equal(lineup[0], 'specialist');
  assert.equal(lineup[1], 'flexible');
  assert.equal(lineup[10], 'bowler');
  const score = squad.reduce((sum, p) => sum + fitValue(p, lineup.indexOf(p.id)), 0);
  assert.equal(
    score,
    search(
      0,
      Array.from({ length: 11 }, (_, i) => i)
    )
  );
});

test('auto-pick fills zero-point vacancies and benches the weakest player when there are twelve', () => {
  const bench = player('bench', { points: 0 });
  assert.deepEqual(bestXI([bench]).filter(Boolean), ['bench']);
  const starters = Array.from({ length: 11 }, (_, i) => player('starter-' + i));
  const lineup = bestXI([bench, ...starters]);
  assert.equal(lineup.length, 11);
  assert.deepEqual(new Set(lineup), new Set(starters.map((p) => p.id)));
});

test('equal opening positions fill from number one with a partial squad', () => {
  const opener = player('opener', { points: 98, fit: [100, 100, ...Array(9).fill(30)] });
  assert.equal(bestXI([opener])[0], 'opener');
});

// Give Zustand isolated tab storage before the store module initializes.
const storage = new Map<string, string>();
Object.defineProperty(globalThis, 'sessionStorage', {
  value: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  },
});
const { useAuctionStore } = await import('../src/store/auctionStore');
const state = useAuctionStore.getState;
const a = team('A');
const b = team('B');
const first = player('first');
const next = player('next');
const room: ServerState = {
  serverId: 'ABC123',
  status: 'live',
  auctionSettings: settings,
  teams: [a, b],
  currentAuction: {
    currentPlayer: null,
    currentBid: 0,
    basePrice: 0,
    highestBidder: null,
    timer: 30,
    bidHistory: [],
    auctionStatus: 'idle',
  },
};
function enterRoom() {
  state().enterRoom(
    { ...room, token: 'local-test', playerPool: [first, next] },
    { role: 'host', name: 'Host', teamName: '', color: '#ffffff' }
  );
}

test('compact bid snapshots retain the pool and ignore events for other rooms', () => {
  enterRoom();
  const pool = state().playerPool;
  const bid: ServerState = {
    ...room,
    currentAuction: {
      ...room.currentAuction,
      currentPlayer: first,
      currentBid: 1.25,
      highestBidder: a,
      auctionStatus: 'running',
    },
  };
  state().handleServerUpdate(bid);
  assert.equal(state().currentBid, 1.25);
  assert.equal(state().playerPool, pool);
  state().handleServerUpdate({ ...room, serverId: '999999', teams: [] });
  assert.equal(state().teams.length, 2);
  assert.equal(state().currentBid, 1.25);
});

test('removing the previous winner clears the result and returns only its players to the pool', () => {
  enterRoom();
  const sold = player(first.id, { status: 'sold', soldTo: a, soldPrice: 2, currentTeam: a.name });
  const other = player(next.id, { status: 'sold', soldTo: b, soldPrice: 1.25, currentTeam: b.name });
  const retained = { ...b, players: [other] };
  state().handleServerUpdate({ ...room, teams: [{ ...a, players: [sold] }, retained] });
  state().handleAuctionEnded({
    currentAuction: null,
    resolution: { player: sold, winner: a, status: 'sold', amount: 2 },
  });
  assert.equal(state().playerPool[0].status, 'sold');
  assert.equal(state().lastResolution?.winner?.id, a.id);
  state().handleServerUpdate({ ...room, teams: [retained] });
  const [returned, stillSold] = state().playerPool;
  assert.equal(returned.status, 'available');
  assert.equal(returned.soldTo, null);
  assert.equal(returned.soldPrice, null);
  assert.equal(returned.currentTeam, undefined);
  assert.equal(stillSold.soldTo?.id, b.id);
  assert.equal(state().lastResolution, null);
});

test('a trade updates the directory even though both squads are still full', () => {
  enterRoom();
  const owned = (p: Player, owner: Team) => ({
    ...p,
    status: 'sold' as const,
    soldTo: owner,
    currentTeam: owner.name,
  });
  const snapshot: ServerState = {
    ...room,
    status: 'trading',
    trading: { finishedTeamIds: [], offers: [] },
    teams: [
      { ...a, players: [owned(first, a)] },
      { ...b, players: [owned(next, b)] },
    ],
  };
  const offer = {
    id: 'swap',
    fromTeamId: a.id,
    toTeamId: b.id,
    offeredPlayerId: first.id,
    requestedPlayerId: next.id,
  };
  state().handleServerUpdate(snapshot);
  state().setTradeOffers([{ ...offer, status: 'pending' }]);
  state().handleServerUpdate(snapshot);
  assert.equal(state().tradeOffers.length, 1);
  assert.deepEqual(
    state().playerPool.map((p) => p.soldTo?.id),
    [a.id, b.id]
  );
  state().handleServerUpdate({
    ...snapshot,
    teams: [
      { ...b, players: [owned(first, b)] },
      { ...a, players: [owned(next, a)] },
    ],
    trading: { finishedTeamIds: [], offers: [{ ...offer, status: 'accepted' }] },
  });
  assert.deepEqual(
    state().playerPool.map((p) => p.soldTo?.id),
    [b.id, a.id]
  );
  assert.equal(state().trading.offers[0].status, 'accepted');
  assert.doesNotMatch(storage.get('auctionxi-store') ?? '', /offeredPlayerId/);
  state().handleServerUpdate({ ...snapshot, status: 'lineup' });
  assert.deepEqual(state().tradeOffers, []);
  state().clearState();
  assert.equal(state().trading, null);
});

test('server batting order survives review, room re-entry and final rankings', () => {
  enterRoom();
  const lineup = place(bestXI([]), first.id, 10);
  const sold = player(first.id, { status: 'sold', soldTo: a });
  const ranked = { ...a, players: [sold], lineup, lineupPoints: 72.8, rank: 1 };
  const review: ServerState = { ...room, teams: [ranked, b], status: 'lineup' };
  state().handleServerUpdate(review);
  assert.deepEqual(state().teams[0].lineup, lineup);
  state().clearState(true);
  assert.equal(state().playerPool.length, 0);
  state().resumeRoom();
  state().handleServerUpdate({ ...review, status: 'finished', playerPool: [sold, next] });
  assert.equal(state().auctionSettings.noTeamLimit, true);
  assert.equal(state().auctionSettings.rankingMode, 'lineup');
  assert.equal(state().status, 'finished');
  assert.deepEqual(state().teams[0].lineup, lineup);
  assert.equal(state().teams[0].lineupPoints, 72.8);
  assert.equal(state().playerPool[0].status, 'sold');
});

test('report cards explain tied winners and possible gains without editing the final order', () => {
  const batter = player('Opener', { fit: [100, 100, ...Array(9).fill(0)] });
  const order = [...Array(10).fill(null), batter.id];
  const entry = { ...team('a'), rank: 1, players: [batter], lineup: order, lineupPoints: 40, totalPoints: 80 };
  const report = teamReport(entry, [entry, { ...entry, id: 'b' }], settings);
  assert.match(report.result, /Joint winner/);
  assert.equal(report.roles[0].points, 40);
  assert.match(report.review, /add 40 points/);
  assert.equal(order[10], batter.id);
  const total = teamReport(entry, [entry], { ...settings, rankingMode: 'points' });
  assert.equal(total.top.value, 80);
  assert.match(total.review, /10 squad slots/);
});

test('recommendations follow open slots, affordability and overseas caps', () => {
  const pool = [
    player('sold', { status: 'sold', points: 100 }),
    player('foreign', { isForeign: true, points: 99 }),
    player('bat', { points: 90 }),
    player('pace', { role: 'Bowler', bowlingStyle: 'Right-arm fast' }),
  ];
  const a = team('a', { foreignCount: 4 });
  const b = team('b', { foreignCount: 4, batsmenCount: 4, budget: 0.5 });
  const next = () => suggestPlayer(pool, [a, b], settings);
  assert.equal(next()?.player.id, 'pace');
  assert.equal(next()?.base, 0.4);
  b.bowlersCount = 4;
  assert.equal(next()?.player.id, 'bat');
  a.budget = 0.1;
  assert.equal(next(), undefined);
  assert.equal(playerHint(pool[3]), 'Right-arm fast');
  assert.match(playerHint(player('middle', { fit: [50, 50, 90, 100, 87, 50] })), /First to third down/);
});

test('lineups scale to the whole squad and preserve opener and tail fit', () => {
  for (const size of [7, 15, 32]) {
    const tail = player('tail', { points: 90, fit: [...Array(10).fill(0), 100] });
    const squad = [tail, ...Array.from({ length: size - 1 }, (_, i) => player('p' + i))];
    const lineup = bestXI(squad, size);
    assert.equal(lineup.length, size);
    assert.equal(new Set(lineup).size, size);
    assert.equal(fitValue(tail, lineup.indexOf('tail'), size), 18000);
  }
});
