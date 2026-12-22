import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyBid, createServer, finishAuction, removeTeam, previewAuctionPlayerPool, resolveCurrentPlayer,
  selectAuctionPlayer, settleCurrentPlayer,
} from '../controllers/serverController.js';
import { ServerModel } from '../models/Server.js';

const serverId = 'AABBCC';
const player = (id, role = 'Batsman', isForeign = false) => ({
  id, name: id, role, isForeign, points: 80,
});

// Use Mongoose hydration on every read so tests also catch missing schema paths.
function room(t, {
  batsmen = 0, bowlers = 0, maxForeignPlayers = 0, budget = 10,
  teams = ['red', 'blue'], autoTimer = false,
  pool = [player('keeper', 'Wicketkeeper-Batsman'), player('bat'), player('bowl', 'Bowler')],
} = {}) {
  let state = new ServerModel({
    serverId, hostId: 'host',
    auctionSettings: { autoTimer },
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

test('the final legal squad closes the auction even with ten extra players', async (t) => {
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
  assert.equal(state().status, 'finished');
  assert.equal(state().playerPool.filter((p) => p.status === 'available').length, 10);
  await assert.rejects(start('extra0'), /ended/);
});

test('a second keeper counts against the batsman limit and the last elimination ends play', async (t) => {
  const { start, bid, sell, state } = room(t, { teams: ['red'], bowlers: 1 });
  for (const id of ['keeper', 'bat']) {
    await start(id);
    await bid('red');
    await sell();
  }
  assert.equal(state().teams[0].isEliminated, true);
  assert.equal(state().teams[0].batsmenCount, 1);
  assert.equal(state().status, 'finished');
});

test('the overseas cap applies on both bid and sale, and a domestic purchase remains legal', async (t) => {
  const { start, bid, sell, state } = room(t, {
    bowlers: 1, maxForeignPlayers: 1,
    pool: [player('first', 'Wicketkeeper-Batsman', true), player('second', 'Bowler', true), player('local', 'Bowler')],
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
  assert.equal(state().soldPlayers.length, 1);
  assert.equal(state().teams[0].budget, 8);
  await resolveCurrentPlayer({ serverId, outcome: 'unsold' });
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
    pool: [player('first', 'Batsman', true), player('second', 'Bowler', true)],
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
  assert.equal(state().soldPlayers.length, 0);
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

test('the pool offers every player and rejects a squad total that omits the keeper', async () => {
  const query = { teams: 10, playersPerTeam: 18, batsmen: 6, bowlers: 7, allRounders: 4, maxForeignPlayers: 6 };
  const { status, body } = await previewAuctionPlayerPool({ query }, response);
  assert.equal(status, 200);
  const players = Object.values(body.grouped).flat();
  assert.ok(players.length > 800);
  assert.equal(new Set(players.map((p) => p.id)).size, players.length);
  const failed = await previewAuctionPlayerPool({ query: { ...query, batsmen: 7 } }, response);
  assert.equal(failed.status, 400);
});

test('invalid team count, foreign limit or budget fails creation before saving', async () => {
  const base = { teams: 2, playersPerTeam: 2, roleRules: { batsmen: 2 } };
  for (const invalid of [{ teams: 2.5 }, { maxForeignPlayers: -1 }, { budget: 0 }, { budget: 0.005 }]) {
    const body = { auctionSettings: { ...base, ...invalid } };
    const result = await createServer({ body }, response, (error) => { throw error; });
    assert.equal(result.status, 400);
  }
});

test('removing a team returns its players and reopens a bid it was winning', async (t) => {
  const { start, bid, sell, state } = room(t, { bowlers: 1, teams: ['red', 'blue', 'green'] });
  await start('keeper');
  await bid('red');
  await sell();
  await start('bowl');
  await bid('red');
  await removeTeam(serverId, 'red');
  assert.deepEqual(state().teams.map((team) => team.id), ['blue', 'green']);
  assert.equal(state().playerPool.find((p) => p.id === 'keeper').status, 'available');
  assert.equal(state().soldPlayers.length, 0);
  assert.equal(state().currentAuction.highestBidder, null);
  assert.equal(state().currentAuction.currentBid, 1);
  await assert.rejects(bid('red'), /Team not found/);
  await bid('blue');
});

test('a room with no team limit accepts creation without a team count', async (t) => {
  let saved;
  t.mock.method(ServerModel.prototype, 'save', async function () { saved = this.toObject(); return this; });
  const result = await createServer({ body: { auctionSettings: {
    noTeamLimit: true, playersPerTeam: 2, roleRules: { batsmen: 1 },
  } } }, response, (error) => { throw error; });
  assert.equal(result.status, 201);
  assert.equal(saved.auctionRules.teams, 0);
});
