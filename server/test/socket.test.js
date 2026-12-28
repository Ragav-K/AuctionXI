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

test('owners can edit during review but the server rejects changes once the host locks rankings', async (t) => {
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
  await bidder.send('setLineup', { serverId, lineup: previous, previous: lineup });
  assert.equal(bidder.received.at(-1).event, 'serverError');
  assert.match(bidder.received.at(-1).payload.message, /rankings are locked/i);
  assert.equal(server().status, 'finished');
  assert.deepEqual(server().teams[0].lineup, lineup);
  const update = auctioneer.received.at(-1);
  assert.equal(update.event, 'serverUpdate');
  assert.deepEqual(update.payload.teams.find((team) => team.id === 'red').lineup, lineup);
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

const latest = (client, event) => client.received.findLast((entry) => entry.event === event)?.payload;

test('secret bidding switches at 10%, keeps bids private and resolves on responses or timeout', async (t) => {
  const advance = fakeClock(t);
  const { client, host, team, server } = fixture(t, false);
  server().auctionSettings.budget = 100;
  server().teams.forEach((entry) => { entry.budget = 100; });
  const blueSession = { serverId, token: issueSession(server(), 'participant', 'blue') };
  const [auctioneer, red, blue] = [client(), client(), client()];
  await auctioneer.send('joinServer', host);
  await red.send('joinServer', team);
  await blue.send('joinServer', blueSession);
  await auctioneer.send('initAuction', { ...round, basePrice: 1 });
  await blue.send('placeBid', { ...round, amount: 9.9 });
  assert.equal(server().currentAuction.secretBid, undefined);
  await red.send('placeBid', { ...round, amount: 10 });
  const roundId = latest(blue, 'serverUpdate').currentAuction.secretBid.id;
  await auctioneer.send('sellPlayer', round);
  assert.match(latest(auctioneer, 'serverError').message, /secret bidding/);
  await blue.send('secretBid', { ...round, roundId, amount: 12.34 });
  assert.doesNotMatch(JSON.stringify([...auctioneer.received, ...red.received]), /12\.34/);
  await blue.send('rejoinRoom', blueSession);
  assert.equal(latest(blue, 'secretReceipt').amount, 12.34);
  await blue.send('secretBid', { ...round, roundId, amount: 15 });
  assert.match(latest(blue, 'serverError').message, /locked/);
  await red.send('secretBid', { ...round, roundId, amount: 12.34 });
  const tie = server().currentAuction.secretBid;
  assert.notEqual(tie.id, roundId);
  assert.equal(server().currentAuction.timer, 15);
  await red.send('secretBid', { ...round, roundId: tie.id, amount: 12.34 });
  assert.match(latest(red, 'serverError').message, /higher/);
  await blue.send('secretBid', { ...round, roundId: tie.id, amount: 13 });
  await advance(15000);
  assert.equal(server().teams[1].players[0].soldPrice, 13);
  assert.equal(server().teams[1].budget, 87);
  const second = { serverId, playerId: 'p2' };
  await auctioneer.send('initAuction', { ...second, basePrice: 1 });
  await red.send('placeBid', { ...second, amount: 10.5 });
  await blue.send('secretBid', { ...second, roundId: server().currentAuction.secretBid.id, amount: null });
  await advance(30000);
  assert.equal(server().teams[0].players[0].soldPrice, 10.5);
});

const proposal = { serverId, toTeamId: 'blue', offeredPlayerId: 'p1', requestedPlayerId: 'p3' };

// Complete a real auction with a third, uninvolved team to check offer privacy.
async function tradingFixture(t) {
  const { client, host, team, server } = fixture(t, false);
  const room = server();
  room.auctionRules.teams = 3;
  room.teams.push({ ...room.teams[0], id: 'green', name: 'green', owner: 'green', color: 'green' });
  room.playerPool.push(...['p5', 'p6'].map((id) => ({ ...room.playerPool[0], id, name: id })));
  room.playerPool[2].points = 99;
  const session = (teamId) => ({ serverId, token: issueSession(room, 'participant', teamId) });
  const blueSession = session('blue');
  const greenSession = session('green');
  const [auctioneer, red, blue, green] = [client(), client(), client(), client()];
  await auctioneer.send('joinServer', host);
  await red.send('joinServer', team);
  await blue.send('joinServer', blueSession);
  await green.send('joinServer', greenSession);
  for (const [index, buyer] of [red, red, blue, blue, green, green].entries()) {
    const lot = { serverId, playerId: 'p' + (index + 1) };
    await auctioneer.send('initAuction', { ...lot, basePrice: 1 });
    await buyer.send('placeBid', { ...lot, amount: 2 });
    await auctioneer.send('sellPlayer', lot);
    assert.equal(server().status, index === 5 ? 'trading' : 'live');
  }
  for (const viewer of [auctioneer, red, blue, green]) {
    assert.equal(latest(viewer, 'serverUpdate').status, 'trading');
  }
  return { client, auctioneer, red, blue, green, blueSession, server };
}

test('trade requests stay private across reconnects and only the recipient can accept once', async (t) => {
  const { client, auctioneer, red, blue, green, blueSession, server } = await tradingFixture(t);
  await auctioneer.send('proposeTrade', { ...proposal, teamId: 'red' });
  assert.equal(auctioneer.received.at(-1).event, 'serverError');
  await red.send('proposeTrade', { ...proposal, teamId: 'green', fromTeamId: 'green' });
  const [offer] = latest(blue, 'tradeOffers').offers;
  assert.equal(offer.fromTeamId, 'red');
  assert.equal(offer.status, 'pending');
  assert.deepEqual(latest(red, 'tradeOffers'), { serverId, offers: [offer] });
  const secondTab = client();
  await secondTab.send('rejoinRoom', blueSession);
  assert.equal(latest(secondTab, 'tradeOffers').offers[0].id, offer.id);
  assert.deepEqual(latest(secondTab, 'serverUpdate').trading.offers, []);
  for (const viewer of [green, auctioneer]) {
    assert.ok(!JSON.stringify(viewer.received).includes(offer.id));
  }

  const accept = { serverId, offerId: offer.id, decision: 'accept' };
  for (const other of [red, green, auctioneer]) {
    await other.send('respondTrade', { ...accept, teamId: 'blue' });
    assert.equal(other.received.at(-1).event, 'serverError');
  }
  assert.equal(server().trading.offers[0].status, 'pending');
  await Promise.all([blue.send('respondTrade', accept), secondTab.send('respondTrade', accept)]);
  assert.equal(secondTab.received.at(-1).event, 'serverError');
  for (const viewer of [auctioneer, red, blue, green, secondTab]) {
    const snapshot = latest(viewer, 'serverUpdate');
    assert.deepEqual(snapshot.trading.offers.map(({ status }) => status), ['accepted']);
    assert.equal(snapshot.teams[0].id, 'red');
    assert.equal(snapshot.teams[0].totalPoints, 179);
    assert.equal(snapshot.teams[0].lineup[0], 'p3');
  }
  assert.deepEqual(latest(red, 'tradeOffers').offers, []);
  await blue.send('rejoinRoom', blueSession);
  const pool = latest(blue, 'serverUpdate').playerPool;
  assert.equal(pool.find((player) => player.id === 'p1').soldTo.id, 'blue');
  assert.equal(pool.find((player) => player.id === 'p3').soldTo.id, 'red');
});

test('teams can decline, withdraw and finish trading without granting a swap', async (t) => {
  const { red, blue, green, server } = await tradingFixture(t);
  for (const [actor, decision, status] of [[blue, 'decline', 'declined'], [red, 'withdraw', 'withdrawn']]) {
    await red.send('proposeTrade', proposal);
    const { id } = latest(blue, 'tradeOffers').offers.find((offer) => offer.status === 'pending');
    await actor.send('respondTrade', { serverId, offerId: id, decision });
    assert.equal(latest(red, 'tradeOffers').offers.find((offer) => offer.id === id).status, status);
    assert.ok(!JSON.stringify(green.received).includes(id));
  }
  await red.send('proposeTrade', proposal);
  const pending = latest(blue, 'tradeOffers').offers.find((offer) => offer.status === 'pending');
  await red.send('finishTrading', { serverId, teamId: 'green' });
  assert.deepEqual(latest(green, 'serverUpdate').trading.finishedTeamIds, ['red']);
  assert.equal(server().status, 'trading');
  await blue.send('respondTrade', { serverId, offerId: pending.id, decision: 'accept' });
  assert.equal(blue.received.at(-1).event, 'serverError');
  await green.send('finishTrading', { serverId });
  assert.equal(latest(blue, 'serverUpdate').status, 'finished');
  assert.deepEqual(server().teams[0].players.map(({ id }) => id), ['p1', 'p2']);
});

test('only the auctioneer can close the window for everyone and late accepts cannot change results', async (t) => {
  const { auctioneer, red, blue, server } = await tradingFixture(t);
  await red.send('proposeTrade', proposal);
  const [offer] = latest(blue, 'tradeOffers').offers;
  await red.send('closeTrading', { serverId });
  assert.equal(red.received.at(-1).event, 'serverError');
  assert.equal(server().status, 'trading');
  await auctioneer.send('closeTrading', { serverId });
  assert.equal(latest(red, 'serverUpdate').status, 'finished');
  await blue.send('respondTrade', { serverId, offerId: offer.id, decision: 'accept' });
  assert.equal(blue.received.at(-1).event, 'serverError');
  assert.deepEqual(server().teams[1].players.map(({ id }) => id), ['p3', 'p4']);
});
