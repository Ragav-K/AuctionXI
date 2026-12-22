import test from 'node:test';
import assert from 'node:assert/strict';
import { ServerModel } from '../models/Server.js';
import { issueSession } from '../services/roomAuth.js';
import { initAuctionSocket } from '../sockets/auctionSocket.js';

const serverId = 'AABBCC';
const round = { serverId, playerId: 'p1' };

// Exercise the real auth, controller and schema with in-memory database and sockets.
function fixture(t, autoTimer = true) {
  const rooms = new Map();
  const createRoom = (id) => {
    const server = new ServerModel({
      serverId: id,
      hostId: 'host',
      auctionSettings: { autoTimer, serverPassword: 'private' },
      auctionRules: {
        teams: 2, playersPerTeam: 2, maxForeignPlayers: 0,
        roleRules: { batsmen: 1, bowlers: 0, allRounders: 0 },
      },
      teams: ['red', 'blue'].map((name) => ({ id: name, name, owner: name, color: name, budget: 10 })),
      playerPool: ['p1', 'p2', 'p3', 'p4'].map((name) => ({
        id: name, name, role: 'Wicketkeeper-Batsman', isForeign: false, points: 80,
      })),
    });
    const host = { serverId: id, token: issueSession(server, 'host') };
    const team = { serverId: id, token: issueSession(server, 'participant', 'red') };
    rooms.set(id, server.toObject());
    return { host, team };
  };
  t.mock.method(ServerModel, 'findOne', async ({ serverId: id }) =>
    rooms.has(id) ? ServerModel.hydrate(rooms.get(id)) : null);
  t.mock.method(ServerModel.prototype, 'save', async function () {
    await this.validate();
    rooms.set(this.serverId, this.toObject());
    return this;
  });

  let connect;
  const events = [];
  const sockets = [];
  initAuctionSocket({
    on: (_, callback) => { connect = callback; },
    to: (id) => ({ emit(event, payload) {
      events.push({ id, event, payload });
      sockets.filter((socket) => socket.rooms.has(id)).forEach((socket) => socket.emit(event, payload));
    } }),
    in: (id) => ({ socketsLeave(channels) {
      for (const socket of sockets) {
        if (socket.rooms.has(id)) channels.forEach(socket.leave);
      }
    } }),
  });
  const client = () => {
    const handlers = new Map();
    const joined = new Set();
    const received = [];
    const socket = {
      rooms: joined,
      on: (event, handler) => handlers.set(event, handler),
      join: (channels) => channels.forEach((id) => joined.add(id)),
      leave: (id) => joined.delete(id),
      emit: (event, payload) => received.push({ event, payload }),
    };
    sockets.push(socket);
    connect(socket);
    return { send: (event, payload) => handlers.get(event)(payload), joined, received };
  };
  return { client, events, createRoom, ...createRoom(serverId), server: () => rooms.get(serverId) };
}

function fakeClock(t) {
  let now = Date.now();
  const scheduled = new Set();
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'setTimeout', (callback, delay) => {
    const task = { callback, due: now + delay };
    scheduled.add(task);
    return task;
  });
  t.mock.method(globalThis, 'clearTimeout', (task) => scheduled.delete(task));
  return async (ms) => {
    now += ms;
    for (const task of [...scheduled]) {
      if (task.due <= now && scheduled.delete(task)) await task.callback();
    }
  };
}

test('session controls the role and bidder, and broadcasts exclude credentials', async (t) => {
  const { client, host, team, events, server } = fixture(t, false);
  const participant = client();
  await participant.send('joinServer', { serverId, token: '0'.repeat(64), user: { role: 'host' } });
  assert.equal(participant.received.at(-1).payload.code, 'JOIN_FAILED');
  assert.equal(events.length, 0);
  await participant.send('joinServer', { ...team, user: { role: 'host' } });
  assert.equal(participant.received.at(-1).event, 'roomJoined');
  assert.equal(participant.received.find((entry) => entry.event === 'serverUpdate').payload.playerPool.length, 4);
  await participant.send('initAuction', { ...round, basePrice: 1 });
  assert.match(participant.received.at(-1).payload.message, /auctioneer/);
  assert.equal(server().status, 'waiting');

  const auctioneer = client();
  await auctioneer.send('joinServer', host);
  await auctioneer.send('initAuction', { ...round, basePrice: 1 });
  await participant.send('placeBid', { ...round, amount: 2, teamId: 'blue' });
  assert.equal(server().currentAuction.highestBidder.id, 'red');
  await participant.send('placeBid', { ...round, amount: 4 });
  assert.match(participant.received.at(-1).payload.message, /highest bidder/i);
  assert.equal(server().currentAuction.currentBid, 2);
  for (const event of ['sellPlayer', 'unsoldPlayer', 'finishAuction', 'removeTeam', 'finalizeLineups']) {
    await participant.send(event, round);
    assert.match(participant.received.at(-1).payload.message, /auctioneer/);
  }
  const expectedBidId = server().currentAuction.bidHistory[0].id;
  await auctioneer.send('sellPlayer', { ...round, expectedBidId: 'outdated' });
  assert.match(auctioneer.received.at(-1).payload.message, /leading bid changed/);
  assert.equal(server().teams[0].players.length, 0);
  await auctioneer.send('sellPlayer', { ...round, expectedBidId });
  assert.equal(server().teams[0].budget, 8);
  assert.equal(server().teams[1].budget, 10);
  await auctioneer.send('finishAuction', { serverId });
  assert.equal(server().status, 'finished');
  assert.ok(events.every(({ id, payload }) => id === serverId && payload.serverId === id));
  assert.doesNotMatch(JSON.stringify(events), /private|serverPassword|roomSessions|tokenHash|playerPool/);
  await participant.send('rejoinRoom', team);
  const reconnect = participant.received.filter((entry) => entry.event === 'serverUpdate').at(-1).payload;
  assert.equal(reconnect.playerPool[0].status, 'sold');
  assert.equal(reconnect.playerPool[0].soldTo.id, 'red');
  assert.equal(reconnect.teams[0].totalPoints, 80);
  assert.equal(reconnect.teams[0].rank, 1);
});

test('switching rooms revokes previous access, even on delayed join and leave', async (t) => {
  const { client, host, createRoom, server } = fixture(t);
  const other = createRoom('FFFFFF');
  const viewer = client();
  await viewer.send('joinServer', host);
  await viewer.send('joinServer', other.team);
  await viewer.send('leaveRoom', { serverId });
  assert.deepEqual([...viewer.joined], [other.team.serverId, `${other.team.serverId}:red`]);
  await viewer.send('initAuction', { ...round, basePrice: 1 });
  assert.equal(server().status, 'waiting');
  const late = viewer.send('rejoinRoom', host);
  await viewer.send('leaveRoom', { serverId });
  await late;
  assert.equal(viewer.joined.size, 0);
});

test('a temporary database failure keeps credentials usable and hides internal errors', async (t) => {
  const { client, host } = fixture(t, false);
  const auctioneer = client();
  const failOnce = () => ServerModel.findOne.mock.mockImplementationOnce(async () => {
    throw new Error('private database error');
  });
  failOnce();
  await auctioneer.send('rejoinRoom', host);
  assert.equal(auctioneer.received.at(-1).payload.code, 'RETRY_JOIN');
  assert.equal(auctioneer.joined.size, 0);
  await auctioneer.send('rejoinRoom', host);
  assert.equal(auctioneer.received.at(-1).event, 'roomJoined');
  failOnce();
  await auctioneer.send('initAuction', { ...round, basePrice: 1 });
  assert.equal(auctioneer.received.at(-1).event, 'serverError');
  assert.doesNotMatch(JSON.stringify(auctioneer.received), /private/);
});

test('a reconnected team can reset the deadline and the sale completes in an empty room', async (t) => {
  const { client, host, team, server, events } = fixture(t);
  const advance = fakeClock(t);
  const auctioneer = client();
  await auctioneer.send('joinServer', host);
  await auctioneer.send('initAuction', { ...round, basePrice: 1 });
  await auctioneer.send('disconnect');
  await advance(10000);
  const bidder = client();
  await bidder.send('rejoinRoom', team);
  const last = events.filter(({ event }) => event === 'serverUpdate').at(-1);
  assert.equal(last.payload.currentAuction.timer, 20);
  await bidder.send('placeBid', { ...round, amount: 2 });
  await bidder.send('disconnect');
  await advance(20000);
  assert.equal(server().currentAuction.auctionStatus, 'running');
  await advance(10000);
  assert.equal(server().teams[0].players.length, 1);
  assert.equal(server().teams[0].budget, 8);
  assert.equal(events.filter(({ event }) => event === 'auctionEnded').length, 1);
});

test('a saved deadline restarts on join and a rejected sale does not cancel it', async (t) => {
  const { client, host, server, events } = fixture(t);
  const advance = fakeClock(t);
  server().status = 'live';
  server().currentAuction = {
    auctionStatus: 'running', currentPlayer: server().playerPool[0],
    basePrice: 1, currentBid: 1, endsAt: new Date(Date.now() + 3500),
  };
  const auctioneer = client();
  await auctioneer.send('rejoinRoom', host);
  await auctioneer.send('sellPlayer', round);
  assert.equal(auctioneer.received.at(-1).event, 'serverError');
  await advance(3500);
  assert.equal(server().currentAuction.auctionStatus, 'ended');
  assert.equal(events.filter(({ event }) => event === 'playerUnsold').length, 1);
});

test('removing a winning team evicts all its tabs, revokes rejoin and restarts the deadline', async (t) => {
  const { client, host, team, server } = fixture(t);
  const advance = fakeClock(t);
  const auctioneer = client();
  const tabs = [client(), client()];
  await auctioneer.send('joinServer', host);
  for (const tab of tabs) await tab.send('joinServer', team);
  await auctioneer.send('initAuction', { ...round, basePrice: 1 });
  await tabs[0].send('placeBid', { ...round, amount: 2 });
  await advance(10000);
  await Promise.all([
    auctioneer.send('removeTeam', { serverId, teamId: 'red' }),
    tabs[0].send('placeBid', { ...round, amount: 4 }),
  ]);
  for (const tab of tabs) {
    assert.equal(tab.joined.size, 0);
    assert.deepEqual(tab.received.at(-1), { event: 'teamRemoved', payload: { serverId } });
  }
  assert.ok(!auctioneer.received.some(({ event }) => event === 'teamRemoved'));
  assert.deepEqual(server().teams.map(({ id }) => id), ['blue']);
  assert.equal(server().currentAuction.currentBid, 1);
  assert.equal(server().currentAuction.highestBidder, null);
  assert.deepEqual(server().currentAuction.bidHistory, []);
  await tabs[1].send('rejoinRoom', team);
  assert.equal(tabs[1].received.at(-1).payload.code, 'JOIN_FAILED');
  await advance(20000);
  assert.equal(server().currentAuction.auctionStatus, 'running');
  await advance(10000);
  assert.equal(server().currentAuction.auctionStatus, 'ended');
});

test('only the owning session can edit a lineup, and only the host can lock it after review', async (t) => {
  const { client, host, team, server } = fixture(t, false);
  server().auctionSettings.rankingMode = 'lineup';
  server().auctionRules.playersPerTeam = 11;
  server().auctionRules.roleRules.batsmen = 10;
  const auctioneer = client();
  const bidder = client();
  await auctioneer.send('joinServer', host);
  await bidder.send('joinServer', team);
  await auctioneer.send('initAuction', { ...round, basePrice: 1 });
  await bidder.send('placeBid', { ...round, amount: 2 });
  await auctioneer.send('sellPlayer', round);
  assert.equal(server().teams[0].lineup[0], round.playerId);

  const lineup = Array(11).fill(null);
  lineup[10] = round.playerId;
  await auctioneer.send('setLineup', { serverId, lineup });
  assert.equal(auctioneer.received.at(-1).event, 'serverError');
  await auctioneer.send('finishAuction', { serverId });
  assert.equal(server().status, 'lineup');
  const previous = [...server().teams[0].lineup];
  await bidder.send('setLineup', { serverId, teamId: 'blue', lineup, previous, lineupPoints: 900 });
  await bidder.send('setLineup', { serverId, previous, lineup: previous });
  assert.match(bidder.received.at(-1).payload.message, /XI changed/);
  assert.deepEqual(server().teams[0].lineup, lineup);
  assert.equal(server().teams[0].lineupPoints, 80);
  assert.deepEqual(server().teams[1].lineup, Array(11).fill(null));
  await bidder.send('finalizeLineups', { serverId });
  assert.equal(server().status, 'lineup');
  await auctioneer.send('finalizeLineups', { serverId });
  assert.equal(server().status, 'finished');
  await bidder.send('setLineup', { serverId, lineup: lineup.reverse() });
  assert.equal(bidder.received.at(-1).event, 'serverError');
  assert.equal(server().teams[0].lineup[10], round.playerId);
});

test('concurrent decisions and stale actions cannot charge a team twice or start a bid on another player', async (t) => {
  const { client, host, team, server } = fixture(t, false);
  const auctioneer = client();
  const bidder = client();
  await auctioneer.send('joinServer', host);
  await bidder.send('joinServer', team);
  await auctioneer.send('initAuction', { ...round, basePrice: 1 });
  await Promise.all([
    bidder.send('placeBid', { ...round, amount: 2 }),
    auctioneer.send('sellPlayer', round),
    auctioneer.send('sellPlayer', round),
  ]);
  assert.equal(server().teams[0].players.length, 1);
  assert.equal(server().teams[0].budget, 8);
  await auctioneer.send('initAuction', { serverId, playerId: 'p2', basePrice: 1 });
  await bidder.send('placeBid', { ...round, amount: 3 });
  assert.equal(bidder.received.at(-1).event, 'serverError');
  assert.equal(server().currentAuction.currentBid, 1);
});
