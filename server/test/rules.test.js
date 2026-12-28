import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyBid, closeTrading, createServer, finalizeLineups, finishAuction, finishTrading,
  previewAuctionPlayerPool, removeTeam,
  resolveCurrentPlayer, selectAuctionPlayer, setLineup, settleCurrentPlayer,
} from '../controllers/serverController.js';
import { ServerModel } from '../models/Server.js';
import { loadPlayers, playerRoles, roomPlayers } from '../services/playerCatalog.js';
import { publicServer } from '../services/roomAuth.js';

const serverId = 'AABBCC';
const player = (id, role = 'Batsman', isForeign = false) => ({
  id, name: id, role, isForeign, points: 80,
});

// Use Mongoose hydration on every read so tests also catch missing schema paths.
function room(t, {
  batsmen = 0, bowlers = 0, maxForeignPlayers = 0, budget = 10,
  teams = ['red', 'blue'], autoTimer = false, rankingMode = 'points',
  pool = [player('keeper', 'Wicketkeeper-Batsman'), player('bat'), player('bowl', 'Bowler')],
} = {}) {
  let state = new ServerModel({
    serverId, hostId: 'host',
    auctionSettings: { autoTimer, rankingMode },
    auctionRules: {
      teams: teams.length, playersPerTeam: batsmen + bowlers + 1, maxForeignPlayers,
      roleRules: { batsmen, bowlers, allRounders: 0 },
    },
    teams: teams.map((id) => ({ id, name: id, color: id, owner: id, budget })),
    playerPool: pool,
  }).toObject();
  t.mock.method(ServerModel, 'findOne', async () => ServerModel.hydrate(state));
  t.mock.method(ServerModel.prototype, 'save', async function () {
    await this.validate();
    state = this.toObject();
    return this;
  });
  return {
    state: () => state,
    start: (playerId, basePrice = 1) => selectAuctionPlayer({ serverId, playerId, basePrice }),
    bid: (teamId, amount = 2) => applyBid({ serverId, teamId, amount }),
    sell: () => resolveCurrentPlayer({ serverId, outcome: 'sold' }),
  };
}

test('the last full squad opens trading even with ten extra players, and teams can skip trading', async (t) => {
  const pool = [player('keeper', 'Wicketkeeper-Batsman'), player('bat', 'Wicketkeeper-Batsman')];
  for (let i = 0; i < 10; i++) pool.push(player('extra' + i));
  const { start, bid, sell, state } = room(t, { pool });
  await start('keeper');
  await bid('red');
  await sell();
  assert.equal(state().status, 'live');
  assert.equal(state().teams[0].batsmenCount, 0);
  assert.equal(state().teams[0].totalPoints, 80);
  await start('bat');
  await assert.rejects(bid('red'), /squad is full/);
  await bid('blue');
  await sell();
  assert.equal(state().status, 'trading');
  assert.deepEqual(state().trading, { finishedTeamIds: [], offers: [] });
  assert.equal((await roomPlayers(state())).filter((p) => p.status === 'available').length, 10);
  await assert.rejects(start('extra0'), /ended/);
  await assert.rejects(bid('red'), /No active player/);
  await assert.rejects(finishAuction(serverId), /not live/);
  await assert.rejects(removeTeam(serverId, 'blue'), /after bidding/);
  await setLineup({ serverId, teamId: 'red', lineup: [...Array(10).fill(null), 'keeper'] });
  assert.equal(state().teams[0].lineup[10], 'keeper');
  await assert.rejects(finalizeLineups(serverId), /review is not active/);
  await finishTrading({ serverId, teamId: 'red' });
  assert.equal(state().status, 'finished');
  await assert.rejects(closeTrading(serverId), /not open/);
});

test('a second keeper needs a batsman slot and an over-limit bid cannot eliminate a team', async (t) => {
  const { start, bid, sell, state } = room(t, {
    bowlers: 1,
    pool: [player('keeper', 'Wicketkeeper-Batsman'), player('second', 'Wicketkeeper-Batsman'), player('bowl', 'Bowler')],
  });
  await start('keeper');
  await bid('red');
  await sell();
  await start('second');
  await assert.rejects(bid('red'), /limit for this role/);
  assert.equal(state().teams[0].isEliminated, false);
  assert.equal(state().teams[0].batsmenCount, 0);
  await bid('blue');
  await sell();
  await start('bowl');
  await bid('red');
  await sell();
  assert.equal(state().status, 'finished');
});

test('the second keeper uses a batting slot and lineup changes during bidding preserve the round', async (t) => {
  const { start, bid, sell, state } = room(t, {
    teams: ['red'], batsmen: 1, autoTimer: true,
    pool: [player('first', 'Wicketkeeper-Batsman'), player('second', 'Wicketkeeper-Batsman')],
  });
  await start('first');
  await bid('red');
  await sell();
  await start('second');
  await bid('red');
  const round = state().currentAuction;
  await setLineup({ serverId, teamId: 'red', lineup: [...Array(10).fill(null), 'first'] });
  assert.deepEqual(state().currentAuction, round);
  await sell();
  const [team] = state().teams;
  assert.equal(team.wicketkeepersCount, 2);
  assert.equal(team.batsmenCount, 1);
  assert.equal(team.lineup[0], 'second');
  assert.equal(team.lineup[10], 'first');
  assert.equal(state().status, 'finished');
});

test('the overseas cap applies on both bid and sale, and a domestic purchase remains legal', async (t) => {
  const { start, bid, sell, state } = room(t, {
    bowlers: 1, maxForeignPlayers: 1,
    pool: [player('first', 'Wicketkeeper-Batsman', true), player('second', 'Bowler', true),
      player('local', 'Bowler'), player('keeper', 'Wicketkeeper-Batsman')],
  });
  await start('first');
  await bid('red');
  await sell();
  assert.equal(state().teams[0].foreignCount, 1);
  await start('second');
  await assert.rejects(bid('red'), /foreign player limit/);
  await bid('blue');
  // Simulate an inconsistent old round where a capped team held the winning bid.
  state().currentAuction.highestBidder = state().teams[0];
  await assert.rejects(sell(), /foreign player limit/);
  assert.equal(state().teams[0].players.length, 1);
  assert.equal(state().teams[0].budget, 8);
  state().currentAuction.highestBidder = state().teams[1];
  await sell();
  await start('local');
  await bid('red');
  await sell();
  assert.equal(state().teams[0].players.length, 2);
  assert.equal(state().teams[0].foreignCount, 1);
  assert.equal(state().status, 'live');
});

test('when only overseas players remain and every team is capped, play ends', async (t) => {
  const { start, bid, sell, state } = room(t, {
    teams: ['red'], bowlers: 1, maxForeignPlayers: 1,
    pool: [player('first', 'Wicketkeeper-Batsman', true), player('second', 'Bowler', true)],
  });
  await start('first');
  await bid('red');
  await sell();
  assert.equal(state().status, 'finished');
});

test('prices use whole lakhs and a budget below the cheapest next bid closes play', async (t) => {
  const { start, bid, sell, state } = room(t, { teams: ['red'], budget: 0.40, batsmen: 2 });
  await assert.rejects(start('bat', 0.001), /base price/);
  await assert.rejects(start('bat', 0.31), /eligible team/);
  await start('bat', 0.20);
  for (const invalid of [NaN, Infinity, '0.30', 0.301, 0.29, 0.41]) {
    await assert.rejects(bid('red', invalid));
  }
  await bid('red', 0.20 + 0.10);
  await sell();
  assert.equal(state().teams[0].budget, 0.10);
  assert.equal(state().status, 'finished');
});

test('the host can only finish between rounds, and a manual round has no deadline', async (t) => {
  const { start, state } = room(t);
  await assert.rejects(finishAuction(serverId), /not live/);
  await start('keeper');
  assert.equal(state().currentAuction.endsAt, null);
  await assert.rejects(finishAuction(serverId), /active player/);
  await resolveCurrentPlayer({ serverId, outcome: 'unsold' });
  assert.equal(state().playerPool.find((p) => p.id === 'keeper').status, 'available');
  assert.equal(state().status, 'live');
  await finishAuction(serverId);
  assert.equal(state().status, 'finished');
});

test('expired bids fail and an unsold round clears the deadline', async (t) => {
  const { start, bid, state } = room(t, { autoTimer: true });
  await start('keeper');
  assert.ok(state().currentAuction.endsAt > Date.now());
  state().currentAuction.endsAt = new Date(Date.now() - 1);
  await assert.rejects(bid('red'), /expired/);
  await settleCurrentPlayer(serverId);
  assert.equal(state().teams[0].players.length, 0);
  assert.equal(state().currentAuction.endsAt, null);
});

test('a team cannot fill its squad without a wicketkeeper', async (t) => {
  const { start, bid, sell, state } = room(t, {
    teams: ['red'], bowlers: 1,
    pool: [player('bat'), player('bowl', 'Bowler'), player('keeper', 'Wicketkeeper-Batsman')],
  });
  await start('bowl');
  await bid('red');
  await sell();
  await assert.rejects(start('bat'), /eligible team/);
  await start('keeper');
  await bid('red');
  await sell();
  assert.equal(state().teams[0].wicketkeepersCount, 1);
  assert.equal(state().status, 'finished');
});

const response = {
  status(status) { return { json: (body) => ({ status, body }) }; },
};

test('the full catalogue is grouped by role for every format, including domestic-only rooms', async () => {
  const query = { teams: 10, playersPerTeam: 18, batsmen: 6, bowlers: 7, allRounders: 4, maxForeignPlayers: 6 };
  const { status, body } = await previewAuctionPlayerPool({ query }, response);
  assert.equal(status, 200);
  const players = Object.values(body.grouped).flat();
  assert.deepEqual(Object.keys(body.grouped), playerRoles);
  assert.equal(body.requiredPlayers, 180);
  assert.equal(new Set(players.map((p) => p.id)).size, (await loadPlayers()).length);
  for (const [role, group] of Object.entries(body.grouped)) {
    assert.ok(group.length > 0 && group.every((p) => p.role === role && !p.category && !p.tier));
  }
  const domestic = await previewAuctionPlayerPool({
    query: { teams: 2, playersPerTeam: 3, batsmen: 2, maxForeignPlayers: 0 },
  }, response);
  assert.equal(domestic.status, 200);
  assert.deepEqual(domestic.body.grouped, body.grouped);
  const keepers = body.grouped['Wicketkeeper-Batsman'];
  const domesticCount = keepers.filter((p) => !p.isForeign).length;
  const failed = await previewAuctionPlayerPool({
    query: { teams: domesticCount + 1, playersPerTeam: 1, batsmen: 0, maxForeignPlayers: 0 },
  }, response);
  assert.equal(failed.status, 400);
  assert.match(failed.body.message, /domestic/);
});

test('the last squad slot is reserved for a wicketkeeper', async (t) => {
  const { start, bid, sell, state } = room(t, { batsmen: 2,
    pool: [player('first'), player('second'), player('third'), player('keeper', 'Wicketkeeper-Batsman')],
  });
  for (const id of ['first', 'second']) {
    await start(id);
    await bid('red');
    await sell();
  }
  await start('third');
  await assert.rejects(bid('red'), /wicketkeeper|limit for this role/);
  await bid('blue');
  await sell();
  await start('keeper');
  await bid('red');
  await sell();
  assert.equal(state().teams[0].batsmenCount, 2);
  assert.equal(state().teams[0].wicketkeepersCount, 1);
});

test('a winning bid cannot be raised by its owner or discarded by the host', async (t) => {
  const { start, bid, sell, state } = room(t);
  await start('keeper');
  await bid('red');
  await assert.rejects(bid('red', 3), /already the highest bidder/);
  await assert.rejects(resolveCurrentPlayer({ serverId, outcome: 'unsold' }), /winning bid/);
  await bid('blue', 4);
  await sell();
  assert.equal(state().teams[0].budget, 10);
  assert.equal(state().teams[1].budget, 6);
});

test('two teams finishing on 396 points share first place regardless of purse and keep it on rejoin', async (t) => {
  const { state } = room(t, { batsmen: 3, budget: 100, teams: ['B', 'A', 'C'] });
  const scores = [[100, 100, 99, 97], [100, 99, 99, 98], [100, 99, 98, 98]];
  state().teams.forEach((team, i) => {
    team.budget = [95.5, 95.6, 95.7][i];
    team.players = scores[i].map((points, j) => ({
      ...player(i + '-' + j, j === 0 ? 'Wicketkeeper-Batsman' : 'Batsman'), points,
    }));
  });
  state().status = 'live';
  await finishAuction(serverId);
  assert.equal(state().status, 'trading');
  const { teams } = publicServer(await closeTrading(serverId));
  assert.deepEqual(teams.map(({ name, rank, totalPoints }) => [name, rank, totalPoints]), [
    ['A', 1, 396], ['B', 1, 396], ['C', 3, 395],
  ]);
  assert.deepEqual(publicServer(ServerModel.hydrate(state())).teams, teams);
});

test('three-way ties below first place ignore squad size and keep eliminated teams separate', async (t) => {
  const { state } = room(t, { batsmen: 2, teams: ['Zeus', 'Echo', 'Alpha', 'Lion', 'Fire'] });
  const scores = [[90, 80], [100], [100], [60, 40], [100, 100]];
  state().teams.forEach((team, i) => {
    team.totalPoints = 999;
    team.players = scores[i].map((points, j) => ({ ...player(i + '-' + j, 'Wicketkeeper-Batsman'), points }));
  });
  state().teams[4].isEliminated = true;
  state().status = 'live';
  const server = await finishAuction(serverId);
  const { teams } = publicServer(server);
  assert.deepEqual(teams.map(({ name, rank, totalPoints }) => [name, rank, totalPoints]), [
    ['Zeus', 1, 170], ['Alpha', 2, 100], ['Echo', 2, 100], ['Lion', 2, 100], ['Fire', 5, 200],
  ]);
  assert.deepEqual(publicServer(ServerModel.hydrate(state())).teams, teams);
});

test('only the selected score determines ties and eliminated teams cannot share an eligible place', (t) => {
  const { state } = room(t, { rankingMode: 'lineup', batsmen: 10, teams: ['C', 'A', 'B', 'D', 'E'] });
  const scores = [[80, 100], [100, 60], [80, 100], [80, 99], [80, 99]];
  state().teams.forEach((team, i) => {
    const [points, fit] = scores[i];
    team.players = [{ ...player(team.id), points, fit: Array(11).fill(fit) }];
  });
  state().teams[4].isEliminated = true;
  state().status = 'finished';
  const standings = () => publicServer(ServerModel.hydrate(state())).teams.map(
    ({ name, rank, totalPoints, lineupPoints }) => [name, rank, totalPoints, lineupPoints]
  );
  assert.deepEqual(standings(), [
    ['A', 1, 100, 80], ['B', 1, 80, 80], ['C', 1, 80, 80], ['D', 4, 80, 79.6], ['E', 5, 80, 79.6],
  ]);
  state().auctionSettings.rankingMode = 'points';
  assert.deepEqual(standings(), [
    ['A', 1, 100, 80], ['B', 2, 80, 80], ['C', 2, 80, 80], ['D', 2, 80, 79.6], ['E', 5, 80, 79.6],
  ]);
});

test('invalid team, squad, budget or ranking settings fail creation before saving', async () => {
  const base = { teams: 2, playersPerTeam: 2, roleRules: { batsmen: 1 } };
  for (const invalid of [
    { teams: 2.5 }, { teams: 0 }, { maxForeignPlayers: -1 }, { budget: 0 }, { budget: 0.005 },
    { roleRules: { batsmen: 2 } }, { noTeamLimit: 'true' }, { rankingMode: 'unknown' },
    { pointsMode: 'invalid' }, { secretBidding: 'true' },
  ]) {
    const body = { auctionSettings: { ...base, ...invalid } };
    const result = await createServer({ body }, response, (error) => { throw error; });
    assert.equal(result.status, 400);
  }
});

test('a lineup room can omit team count when no team limit is selected', async (t) => {
  t.mock.method(ServerModel.prototype, 'save', async function () { await this.validate(); return this; });
  const auctionSettings = {
    noTeamLimit: true, rankingMode: 'lineup', playersPerTeam: 11,
    roleRules: { batsmen: 4, bowlers: 4, allRounders: 2 },
  };
  const result = await createServer({ body: { auctionSettings } }, response, (error) => { throw error; });
  assert.equal(result.status, 201);
  assert.equal(result.body.auctionRules.teams, 0);
  assert.equal(result.body.auctionSettings.rankingMode, 'lineup');
});

test('removing a losing bidder keeps the highest bid and releases prior purchases in legacy rooms', async (t) => {
  const { start, bid, sell, state } = room(t, { bowlers: 1, teams: ['red', 'blue'] });
  await start('keeper');
  await bid('red');
  await sell();
  // Older rooms wrote sales to both the catalogue and a separate sales array.
  const sold = state().teams[0].players[0];
  state().playerPool[0] = sold;
  state().soldPlayers = [sold];
  await start('bowl');
  await bid('red');
  await bid('blue', 3);
  await removeTeam(serverId, 'red');
  assert.deepEqual(state().soldPlayers, []);
  assert.equal(state().playerPool[0].status, 'available');
  assert.equal(state().playerPool[0].soldTo?.id, undefined);
  assert.equal(state().currentAuction.highestBidder.id, 'blue');
  assert.equal(state().currentAuction.currentBid, 3);
  assert.deepEqual(state().currentAuction.bidHistory.map((bid) => bid.teamId), ['blue']);
  await assert.rejects(bid('red', 4), /Team not found/);
  await sell();
  await start('keeper');
  await bid('blue');
  await sell();
  assert.equal(state().status, 'finished');
  await assert.rejects(removeTeam(serverId, 'blue'), /after bidding/);
});

test('lineup changes preserve positions through sales and reserve swaps stop when rankings lock', async (t) => {
  const pool = [
    player('keeper', 'Wicketkeeper-Batsman'),
    ...Array.from({ length: 10 }, (_, i) => player('bat' + i)),
    { ...player('reserve'), points: 99, fit: [67, 67, ...Array(9).fill(100)] },
  ];
  const { start, bid, sell, state } = room(t, {
    teams: ['red'], batsmen: 11, budget: 40, rankingMode: 'lineup', pool,
  });
  const change = (lineup) => setLineup({ serverId, teamId: 'red', lineup });
  await start('keeper');
  await bid('red');
  await sell();
  const first = [...Array(10).fill(null), 'keeper'];
  for (const invalid of [null, ['keeper'], Array(11).fill(null), Array(11).fill('keeper'),
    [...Array(10).fill(null), 'bat0'], [...Array(10).fill(null), { id: 'keeper' }]]) {
    await assert.rejects(change(invalid), /positions|own squad/);
  }
  await change(first);
  await assert.rejects(finalizeLineups(serverId), /review is not active/);
  for (const { id } of pool.slice(1)) {
    await start(id);
    await bid('red');
    await sell();
  }
  const team = state().teams[0];
  assert.equal(state().status, 'lineup');
  assert.deepEqual(team.lineup, [...pool.slice(1, 11).map((p) => p.id), 'keeper']);
  assert.equal(team.totalPoints, 979);
  assert.equal(team.lineupPoints, 880);
  await assert.rejects(start('bat0'), /ended/);
  await assert.rejects(finishAuction(serverId), /not live/);
  await assert.rejects(removeTeam(serverId, 'red'), /after bidding/);
  const selected = ['reserve', ...team.lineup.slice(1)];
  await change(selected);
  await finalizeLineups(serverId);
  assert.equal(state().status, 'finished');
  const [final] = publicServer(ServerModel.hydrate(state())).teams;
  assert.deepEqual(final.lineup, selected);
  assert.equal(final.totalPoints, 979);
  assert.equal(final.lineupPoints, 882.67);
  await assert.rejects(change(team.lineup), /rankings are locked/i);
  assert.equal(state().status, 'finished');
  assert.deepEqual(state().teams[0].lineup, selected);
  assert.equal(state().teams[0].lineupPoints, 882.67);
  assert.equal(state().teams[0].totalPoints, 979);
});

test('ranking uses the selected scoring mode and recomputes peaks and fit from the owned players', (t) => {
  const { state } = room(t, { rankingMode: 'lineup', batsmen: 10 });
  const [red, blue] = state().teams;
  red.players = [{ ...player('finisher'), points: 100, fit: [0, 0, ...Array(9).fill(100)] }];
  red.lineupPoints = 999;
  blue.players = [player('opener')];
  const standings = () => publicServer(ServerModel.hydrate(state())).teams.map(
    ({ id, rank, totalPoints, lineupPoints }) => [id, rank, totalPoints, lineupPoints]
  );
  assert.deepEqual(standings(), [['blue', 1, 80, 80], ['red', 2, 100, 50]]);
  state().auctionSettings.rankingMode = 'points';
  assert.deepEqual(standings(), [['red', 1, 100, 50], ['blue', 2, 80, 80]]);
  state().auctionSettings.rankingMode = 'lineup';
  red.lineup = [...Array(10).fill(null), 'finisher'];
  assert.deepEqual(standings(), [['red', 1, 100, 100], ['blue', 2, 80, 80]]);
});
