import test from 'node:test';
import assert from 'node:assert/strict';
import {
  closeTrading, finalizeLineups, finishAuction, finishTrading, proposeTrade, respondTrade, setLineup,
} from '../controllers/serverController.js';
import { ServerModel } from '../models/Server.js';
import { roomPlayers } from '../services/playerCatalog.js';
import { rankedTeams } from '../services/standings.js';
import { MAX_PENDING_TRADES, projectTrade } from '../services/trading.js';

const serverId = 'AABBCC';
const keeper = 'Wicketkeeper-Batsman';
const player = (id, role = 'Batsman', points = 75, isForeign = false) => ({
  id, name: id, role, points, isForeign, soldPrice: points / 10, status: 'sold',
});

// Rehydrate each request, including persisted offers, as a reconnect or a
// different server process would. Never rely on a shared in-memory offer.
async function openRoom(t, { lineup = false, legacy = false } = {}) {
  const teams = ['red', 'blue', 'green', 'out'].map((id, i) => {
    const players = lineup
      ? [player(id + 'K', keeper), ...Array.from({ length: 11 }, (_, j) => player(id + j))]
      : [player(id + 'K', keeper, 70, i === 0), player(id + 'B', 'Batsman', 60 + i),
        player(id + 'F', 'Bowler', 85, i === 1)];
    return {
      id, name: id, owner: id, color: id, budget: 20 + i, isEliminated: id === 'out',
      players: players.map((p) => ({
        ...p, currentTeam: id, soldTo: { id, name: id, color: id },
      })),
    };
  });
  const pool = teams.flatMap((team) => team.players);
  let state = new ServerModel({
    serverId, hostId: 'host', status: 'live', teams,
    auctionSettings: { rankingMode: lineup ? 'lineup' : 'points', noTeamLimit: true },
    auctionRules: {
      playersPerTeam: lineup ? 12 : 3, maxForeignPlayers: 1, teams: 0,
      roleRules: { batsmen: lineup ? 11 : 1, bowlers: lineup ? 0 : 1, allRounders: 0 },
    },
    ...(legacy && { playerPool: pool, soldPlayers: pool }),
  }).toObject();
  t.mock.method(ServerModel, 'findOne', async () => ServerModel.hydrate(state));
  t.mock.method(ServerModel.prototype, 'save', async function () {
    await this.validate();
    state = this.toObject();
    return this;
  });
  await finishAuction(serverId);
  assert.equal(state.status, 'trading');
  return {
    room: () => state,
    team: (id) => state.teams.find((team) => team.id === id),
    status: (id) => state.trading.offers.find((offer) => offer.id === id)?.status,
    propose: async (teamId, toTeamId, offeredPlayerId, requestedPlayerId) => {
      await proposeTrade({ serverId, teamId, toTeamId, offeredPlayerId, requestedPlayerId });
      return state.trading.offers.at(-1).id;
    },
  };
}

const answer = (teamId, offerId, decision = 'accept') =>
  respondTrade({ serverId, teamId, offerId, decision });
const finish = (teamId) => finishTrading({ serverId, teamId });

test('a swap needs both owners and updates squads, standings and legacy ownership in one save', async (t) => {
  const { room, team, status, propose } = await openRoom(t, { legacy: true });
  const id = await propose('red', 'blue', 'redB', 'blueB');
  await assert.rejects(propose('red', 'blue', 'redB', 'blueB'), /already pending/);
  await assert.rejects(propose('blue', 'red', 'blueB', 'redB'), /already pending/);
  await assert.rejects(answer('red', id), /receiving team/);
  await assert.rejects(answer('green', id, 'decline'), /receiving team/);
  await assert.rejects(answer('blue', id, 'withdraw'), /sender/);
  await assert.rejects(answer('blue', id, 'other'), /valid trade response/);
  assert.equal(team('red').players[1].id, 'redB');
  const conflict = await propose('green', 'blue', 'greenB', 'blueB');
  const other = await propose('blue', 'green', 'blueK', 'greenK');
  const saves = ServerModel.prototype.save.mock.callCount();
  await answer('blue', id);
  assert.equal(ServerModel.prototype.save.mock.callCount(), saves + 1);
  assert.deepEqual([status(id), status(conflict), status(other)], ['accepted', 'expired', 'pending']);
  await assert.rejects(answer('blue', id), /no longer pending/);
  await assert.rejects(answer('blue', conflict), /no longer pending/);
  for (const list of [room().soldPlayers, room().playerPool, await roomPlayers(room())]) {
    for (const [id, owner, price] of [['blueB', 'red', 6.1], ['redB', 'blue', 6]]) {
      const p = list.find((p) => p.id === id);
      assert.equal(p.currentTeam, owner);
      assert.deepEqual(p.soldTo, { id: owner, name: owner, color: owner });
      assert.equal(p.soldPrice, price);
      assert.equal(p.status, 'sold');
    }
  }
  assert.deepEqual(team('red').players.map((p) => p.id), ['redK', 'blueB', 'redF']);
  assert.deepEqual(team('blue').players.map((p) => p.id), ['blueK', 'redB', 'blueF']);
  assert.deepEqual([team('red').budget, team('blue').budget], [20, 21]);
  assert.deepEqual([team('red').totalPoints, team('blue').totalPoints], [216, 215]);
  assert.deepEqual(rankedTeams(room()).map((team) => team.id), ['green', 'red', 'blue', 'out']);
});

test('eligibility is enforced on both teams when proposing and checked again on acceptance', async (t) => {
  const { team, propose, status } = await openRoom(t);
  await assert.rejects(propose('red', 'red', 'redK', 'redB'), /another team/);
  await assert.rejects(propose('red', 'out', 'redB', 'outB'), /cannot trade/);
  await assert.rejects(propose('missing', 'red', 'missingB', 'redB'), /cannot trade/);
  await assert.rejects(propose('red', 'blue', 'greenB', 'blueB'), /current squad/);
  await assert.rejects(propose('red', 'blue', 'redB', {}), /current squad/);
  await assert.rejects(propose('red', 'blue', 'redB', 'blueF'), /required roles/);
  await assert.rejects(propose('red', 'green', 'redK', 'greenB'), /wicketkeeper/);
  await assert.rejects(propose('red', 'blue', 'redK', 'blueK'), /overseas limit for blue/);
  await assert.rejects(propose('red', 'blue', 'redF', 'blueF'), /overseas limit for red/);
  const id = await propose('red', 'green', 'redK', 'greenK');
  team('green').players[2].isForeign = true;
  await assert.rejects(answer('green', id), /overseas limit for green/);
  team('green').players[0].id = 'newKeeper';
  await assert.rejects(answer('green', id), /current squad/);
  assert.equal(status(id), 'pending');
  assert.equal(team('red').players[0].id, 'redK');
});

test('additional keepers count as batsmen and new overseas limits expire other pending offers', async (t) => {
  const { team, propose, status } = await openRoom(t);
  team('green').players[1].role = keeper;
  const extra = await propose('green', 'blue', 'greenB', 'blueB');
  await answer('blue', extra);
  assert.equal(team('blue').wicketkeepersCount, 2);
  assert.equal(team('green').wicketkeepersCount, 1);
  assert.equal(team('blue').batsmenCount, 1);
  const keeperOffer = await propose('green', 'red', 'greenK', 'redK');
  const bowlerOffer = await propose('blue', 'green', 'blueF', 'greenF');
  await answer('red', keeperOffer);
  assert.equal(team('green').foreignCount, 1);
  assert.equal(team('red').foreignCount, 0);
  assert.equal(status(bowlerOffer), 'expired');
});

test('decline, withdrawal and opting out never move players, and finished teams cannot receive offers', async (t) => {
  const { room, propose, status } = await openRoom(t);
  const before = room().teams;
  const offer = () => propose('red', 'blue', 'redB', 'blueB');
  const declined = await offer();
  await answer('blue', declined, 'decline');
  const withdrawn = await offer();
  await answer('red', withdrawn, 'withdraw');
  const outgoing = await offer();
  const incoming = await propose('green', 'red', 'greenK', 'redK');
  const remaining = await propose('blue', 'green', 'blueK', 'greenK');
  await assert.rejects(finish('out'), /cannot trade/);
  await finish('red');
  assert.equal(room().status, 'trading');
  assert.deepEqual(room().trading.finishedTeamIds, ['red']);
  assert.deepEqual([declined, withdrawn, outgoing, incoming, remaining].map(status),
    ['declined', 'withdrawn', 'expired', 'expired', 'pending']);
  await assert.rejects(finish('red'), /finished trading/);
  await assert.rejects(offer(), /finished trading/);
  await assert.rejects(propose('green', 'red', 'greenK', 'redK'), /finished trading/);
  await finish('green');
  assert.equal(room().status, 'finished');
  assert.equal(status(remaining), 'expired');
  assert.deepEqual(room().teams, before);
  await assert.rejects(answer('green', remaining), /not open/);
  await assert.rejects(offer(), /not open/);
});

test('a trade uses the latest XI and owners can keep editing after opting out', async (t) => {
  const { room, team, propose, status } = await openRoom(t, { lineup: true });
  const reserve = team('red').players.at(-1);
  reserve.points = 100;
  reserve.fit = [100, 100, 100, 100, 100, 100, 100, 100, 20, 100, 100];
  const id = await propose('red', 'blue', 'red10', 'blue1');
  await setLineup({ serverId, teamId: 'blue', lineup: [...team('blue').lineup].reverse() });
  const before = structuredClone(team('blue').lineup);
  const projected = projectTrade(team('blue'), 'blue1', reserve);
  assert.deepEqual(team('blue').lineup, before);
  await answer('blue', id);
  assert.equal(team('red').lineup.includes('blue1'), false);
  assert.equal(team('red').players.at(-1).id, 'blue1');
  assert.equal(team('blue').lineup[8], 'red10');
  assert.equal(team('blue').lineupPoints, 810);
  assert.equal(projected.lineupPoints, team('blue').lineupPoints);
  await finish('green');
  const greenXI = [...team('green').lineup].reverse();
  await setLineup({ serverId, teamId: 'green', lineup: greenXI });
  assert.equal(room().status, 'trading');
  assert.deepEqual(room().trading.finishedTeamIds, ['green']);
  assert.deepEqual(team('green').lineup, greenXI);
  const pending = await propose('blue', 'red', 'red10', 'blue1');
  await closeTrading(serverId);
  assert.equal(room().status, 'lineup');
  assert.equal(status(pending), 'expired');
  await assert.rejects(answer('red', pending), /not open/);
  await setLineup({ serverId, teamId: 'blue', lineup: [...team('blue').lineup].reverse() });
  await finalizeLineups(serverId);
  assert.equal(room().status, 'finished');
  assert.equal(team('blue').lineupPoints, 850);
});

test('outgoing offers are capped and a withdrawn offer frees a slot', async (t) => {
  const { propose } = await openRoom(t, { lineup: true });
  let first;
  for (let i = 0; i < MAX_PENDING_TRADES; i++) {
    const id = await propose('red', 'blue', 'red' + i, 'blue' + i);
    first ??= id;
  }
  await assert.rejects(propose('red', 'green', 'red0', 'green0'), /pending offers/);
  await answer('red', first, 'withdraw');
  await propose('red', 'green', 'red0', 'green0');
});

test('accepted and private history have independent limits and do not displace open offers', async (t) => {
  const { room, status, propose } = await openRoom(t);
  const pending = await propose('red', 'blue', 'redB', 'blueB');
  const offer = room().trading.offers[0];
  for (let i = 0; i < 50; i++) {
    room().trading.offers.push(
      { ...offer, id: 'public' + i, status: 'accepted' },
      { ...offer, id: 'private' + i, status: 'declined' }
    );
  }
  const declined = await propose('blue', 'green', 'blueK', 'greenK');
  await answer('green', declined, 'decline');
  assert.equal(status('private0'), undefined);
  assert.equal(status('public0'), 'accepted');
  const accepted = await propose('blue', 'green', 'blueK', 'greenK');
  await answer('green', accepted);
  assert.equal(status('public0'), undefined);
  assert.equal(status('private1'), 'declined');
  assert.equal(status(pending), 'pending');
  assert.equal(status(accepted), 'accepted');
  assert.equal(room().trading.offers.length, 101);
});
