import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import { ServerModel } from '../models/Server.js';
import serverRoutes from '../routes/serverRoutes.js';
import { applyBid, removeTeam, resolveCurrentPlayer, selectAuctionPlayer } from '../controllers/serverController.js';
import { loadPlayers, playerRoles } from '../services/playerCatalog.js';
import {
  authenticateRoom,
  hashRoomPassword,
  issueSession,
  publicServer,
  verifyRoomPassword,
} from '../services/roomAuth.js';

const password = 'test-room-password';

test('password hashes use independent salts and reject incorrect or missing passwords', async () => {
  const hash = await hashRoomPassword(password);
  assert.notEqual(hash, password);
  assert.notEqual(hash, await hashRoomPassword(password));
  assert.equal(await verifyRoomPassword(hash, password), true);
  assert.equal(await verifyRoomPassword(hash, 'incorrect'), false);
  assert.equal(await verifyRoomPassword(hash, undefined), false);
  assert.equal(await verifyRoomPassword(password, password), false);
  assert.equal(await verifyRoomPassword(await hashRoomPassword(''), undefined), true);
  await assert.rejects(hashRoomPassword('x'.repeat(257)));
});

test('public snapshots omit credentials and calculate the timer from the deadline', () => {
  const room = new ServerModel({
    serverId: '123ABC',
    hostId: 'private-host-id',
    auctionSettings: { serverPassword: password },
    currentAuction: { auctionStatus: 'running', timer: 30, endsAt: new Date(Date.now() - 1000) },
  });
  const token = issueSession(room, 'host');
  const snapshot = publicServer(room);
  assert.equal(snapshot.currentAuction.timer, 0);
  assert.equal(room.currentAuction.timer, 30);
  assert.equal(room.auctionSettings.serverPassword, password);
  assert.equal(room.roomSessions.length, 1);
  assert.ok(!JSON.stringify(room).includes(token));
  assert.doesNotMatch(JSON.stringify(snapshot), /roomSessions|tokenHash|serverPassword|hostId/);
});

async function createTestApi(t) {
  // Exercise the real schema and serialization without connecting to MongoDB.
  const rooms = new Map();
  t.mock.method(ServerModel.prototype, 'save', async function () {
    await this.validate();
    rooms.set(this.serverId, this.toObject());
    return this;
  });
  t.mock.method(ServerModel, 'findOne', async ({ serverId }) =>
    rooms.has(serverId) ? ServerModel.hydrate(rooms.get(serverId)) : null
  );

  const app = express();
  app.use(express.json());
  app.use('/api/server', serverRoutes);
  const listener = app.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  t.after(() => new Promise((resolve) => listener.close(resolve)));
  const base = `http://127.0.0.1:${listener.address().port}/api/server`;

  const request = async (path, status, { body, token } = {}) => {
    const response = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        'Content-Type': 'application/json',
        Connection: 'close',
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    assert.equal(response.status, status, `${path} returned ${response.status} instead of ${status}`);
    assert.match(response.headers.get('cache-control') ?? '', /no-store/);
    assert.doesNotMatch(text, /roomSessions|tokenHash|hostId|serverPassword|scrypt\$|test-room-password/);
    if (status === 404) return;
    const result = JSON.parse(text);
    if (!['/join', '/create', '/continue'].includes(path) || status >= 400) {
      assert.equal(result.token, undefined);
    }
    if (!['/join', '/continue'].includes(path) || status >= 400) assert.equal(result.teamCode, undefined);
    if (!['/create', '/continue'].includes(path) || status >= 400) assert.equal(result.hostCode, undefined);
    return result;
  };
  return { rooms, request };
}

const auctionSettings = {
  serverName: 'Private room',
  serverPassword: password,
  teamCount: 2,
  playersPerTeam: 4,
  roleRules: { batsmen: 1, bowlers: 1, allRounders: 1 },
  maxForeignPlayers: 1,
  budget: 100,
};

test('lookup and join validate credentials before revealing team names and colors or issuing a session', async (t) => {
  const { rooms, request } = await createTestApi(t);
  const { serverId, token } = await request('/create', 201, { body: { auctionSettings } });
  const stored = rooms.get(serverId);
  assert.equal(await verifyRoomPassword(stored.auctionSettings.serverPassword, password), true);
  assert.notEqual(stored.auctionSettings.serverPassword, password);
  assert.equal((await authenticateRoom(serverId, token)).role, 'host');

  const credentials = { serverId, serverPassword: password };
  const team = { ...credentials, ownerName: 'Alice', teamName: 'Kings', color: '#001122' };
  await request('/join', 400, { body: { ...team, color: 'invalid' } });
  await request('/join', 400, { body: { ...team, teamName: 'a'.repeat(37) } });
  await request('/lookup', 403, { body: { serverId } });
  await request('/join', 403, { body: { ...team, serverPassword: 'incorrect' } });
  assert.equal(rooms.get(serverId).roomSessions.length, 1);
  assert.deepEqual(await request('/lookup', 200, { body: credentials }), { colors: [], teamNames: [] });

  const joined = await request('/join', 200, {
    body: { ...team, role: 'host', isHost: true, teamId: 'client-provided-id' },
  });
  assert.notEqual(joined.token, token);
  assert.ok(!JSON.stringify(joined).includes(token));
  const participant = await authenticateRoom(serverId, joined.token);
  assert.equal(participant.role, 'participant');
  assert.ok(participant.teamId);
  assert.notEqual(participant.teamId, 'client-provided-id');
  assert.equal(participant.teamId, joined.teamId);
  assert.equal(participant.teamId, joined.teams[0].id);
  assert.equal(joined.teams[0].isHost, false);
  assert.deepEqual(await request('/lookup', 200, { body: credentials }), {
    colors: [team.color], teamNames: [team.teamName],
  });
  await request('/join', 409, { body: { ...team, teamName: ' kings ', color: '#112233' } });
  const snapshot = await request('/' + serverId, 200, { token: joined.token });
  assert.equal(snapshot.teams[0].id, joined.teamId);
  assert.ok(!JSON.stringify(snapshot).includes(joined.token));
  assert.ok(!JSON.stringify(rooms.get(serverId)).includes(joined.token));
});

test('a private host code restores the auctioneer without granting host access to team codes', async (t) => {
  const { rooms, request } = await createTestApi(t);
  const { serverId, hostCode, token } = await request('/create', 201, { body: { auctionSettings } });
  assert.match(hostCode, /^HOST-[A-F0-9]{6}(-[A-Z0-9]{4}){4}$/);
  const team = await request('/join', 200, {
    body: { serverId, serverPassword: password, ownerName: 'Alice', teamName: 'Kings', color: '#001122' },
  });
  const snapshot = await request('/' + serverId, 200, { token: team.token });
  const resume = (code, status = 200) => request('/continue', status, { body: { code, role: 'host' } });
  await resume('HOST-' + serverId, 401);
  await resume('HOST-' + team.teamCode, 401);
  await resume(hostCode.slice(5), 401);
  const participant = await resume(team.teamCode);
  assert.equal(participant.role, 'participant');
  assert.equal(participant.hostCode, undefined);
  for (const data of [team, snapshot, participant, rooms.get(serverId)]) {
    assert.ok(!JSON.stringify(data).includes(hostCode));
    assert.ok(!JSON.stringify(data).includes(token));
  }
  const restored = await resume(hostCode.toLowerCase().replaceAll('-', ' '));
  assert.equal(restored.serverId, serverId);
  assert.equal(restored.hostCode, hostCode);
  assert.equal(restored.role, 'host');
  assert.equal(restored.token, token);
  assert.equal((await authenticateRoom(serverId, restored.token)).role, 'host');
  assert.equal(restored.teams[0].id, team.teamId);
  assert.equal(rooms.get(serverId).roomSessions.length, 2);
});

test('a private team code resumes the same live team and stops working after removal', async (t) => {
  const { rooms, request } = await createTestApi(t);
  const host = await request('/create', 201, { body: { auctionSettings: { ...auctionSettings, autoTimer: false } } });
  const { serverId } = host;
  const join = (teamName, color) => request('/join', 200, {
    body: { serverId, serverPassword: password, ownerName: 'Owner', teamName, color },
  });
  const first = await join('Kings', '#123456');
  const second = await join('Stars', '#abcdef');
  assert.match(first.teamCode, /^[A-F0-9]{6}(-[A-Z0-9]{4}){4}$/);
  assert.notEqual(first.teamCode, second.teamCode);
  assert.ok(!JSON.stringify(second).includes(first.teamCode));
  assert.ok(!JSON.stringify(rooms.get(serverId)).includes(first.teamCode));
  const resume = (teamCode, status = 200) => request('/continue', status, {
    body: { teamCode, role: 'host', teamId: second.teamId },
  });
  await resume(serverId, 401);
  await resume(serverId + '-2222-2222-2222-2222', 401);
  const playerId = (await loadPlayers()).find(p => !p.isForeign && p.role === 'Bowler').id;
  await selectAuctionPlayer({ serverId, playerId, basePrice: 1 });
  await applyBid({ serverId, teamId: first.teamId, playerId, amount: 2 });
  await resolveCurrentPlayer({ serverId, playerId });
  const restored = await resume(first.teamCode.toLowerCase().replaceAll('-', ' '));
  const session = await authenticateRoom(serverId, restored.token);
  assert.equal(session.role, 'participant');
  assert.equal(session.teamId, first.teamId);
  assert.equal(restored.status, 'live');
  assert.equal(restored.teamId, first.teamId);
  assert.equal(restored.teamCode, first.teamCode);
  const mine = restored.teams.find(t => t.id === first.teamId);
  assert.equal(mine.budget, 98);
  assert.equal(mine.lineup[0], playerId);
  assert.equal(rooms.get(serverId).roomSessions.length, 3);
  assert.equal((await resume(first.teamCode)).teams.length, 2);
  await removeTeam(serverId, first.teamId);
  await resume(first.teamCode, 401);
  assert.equal((await resume(second.teamCode)).teamId, second.teamId);
});

test('reads require a token scoped to this room and HTTP cannot start auctions or bid', async (t) => {
  const { request } = await createTestApi(t);
  const body = { auctionSettings: { ...auctionSettings, serverPassword: '' } };
  const { serverId, token } = await request('/create', 201, { body });
  const other = await request('/create', 201, { body });
  await assert.rejects(authenticateRoom(serverId, other.token));
  await assert.rejects(authenticateRoom(serverId, 'invalid'));
  assert.deepEqual(await request('/lookup', 200, { body: { serverId } }), { colors: [], teamNames: [] });

  for (const path of ['/' + serverId, '/' + serverId + '/players']) {
    await request(path, 401);
    await request(path, 401, { token: 'invalid' });
    await request(path, 401, { token: other.token });
    const result = await request(path, 200, { token });
    assert.ok(!JSON.stringify(result).includes(token));
  }
  await request('/start', 404, { body: { serverId }, token });
  await request('/bid', 404, { body: { serverId, amount: 2 }, token });
});

test('the directory includes every player; a sale persists the AI peak and only affects its room', async (t) => {
  const { rooms, request } = await createTestApi(t);
  const body = { auctionSettings: { ...auctionSettings, serverPassword: '', autoTimer: false } };
  const room = await request('/create', 201, { body });
  const other = await request('/create', 201, { body });
  const { serverId, token } = room;
  const { teamId } = await request('/join', 200, {
    body: { serverId, ownerName: 'Test', teamName: 'Blue', color: '#123456' },
  });
  const players = await loadPlayers();
  assert.ok(players.length > 800);
  const url = '/' + serverId + '/players';
  assert.equal(room.playerPool, undefined);
  assert.equal(rooms.get(serverId).playerPool, undefined);
  const directory = await request(url, 200, { token });
  assert.equal(directory.length, players.length);
  for (const role of playerRoles) {
    const filtered = await request(url + '?role=' + role, 200, { token });
    assert.deepEqual(filtered, directory.filter((player) => player.role === role));
  }
  await request(url + '?role=unknown', 400, { token });
  const keeper = directory.find((entry) => entry.role === 'Wicketkeeper-Batsman' && !entry.isForeign);
  assert.ok(keeper.peak?.matchId);
  const playerId = keeper.id;
  await selectAuctionPlayer({ serverId, playerId, basePrice: 2 });
  await applyBid({ serverId, teamId, playerId, amount: 2.10 });
  await resolveCurrentPlayer({ serverId, playerId });
  const sold = await request(url + '?status=sold', 200, { token });
  assert.equal(sold.length, 1);
  assert.equal(sold[0].id, keeper.id);
  assert.equal(keeper.fit.length, 11);
  assert.deepEqual(sold[0].fit, keeper.fit);
  assert.deepEqual(sold[0].peak, keeper.peak);
  assert.deepEqual(sold[0].stats, keeper.stats);
  assert.equal(sold[0].country, keeper.country);
  assert.equal(sold[0].image, keeper.image);
  assert.equal(sold[0].soldTo.id, teamId);
  assert.equal(rooms.get(serverId).teams[0].totalPoints, keeper.points);
  assert.equal((await request(url + '?status=available', 200, { token })).length, players.length - 1);
  assert.equal((await request(url, 200, { token })).length, players.length);
  assert.equal((await request('/' + other.serverId + '/players?status=sold', 200, { token: other.token })).length, 0);
  await assert.rejects(selectAuctionPlayer({ serverId, playerId, basePrice: 2 }), /processed/);
  await removeTeam(serverId, teamId);
  assert.equal(rooms.get(serverId).playerPool, undefined);
  assert.deepEqual(await request(url, 200, { token }), directory);
});

test('concurrent joins in a room cannot overwrite a team or exceed capacity', async (t) => {
  const { rooms, request } = await createTestApi(t);
  const body = { auctionSettings: { ...auctionSettings, serverPassword: '' } };
  const { serverId } = await request('/create', 201, { body });
  const join = (name, color, status) => request('/join', status, {
    body: { serverId, ownerName: name, teamName: name, color },
  });
  await Promise.all([join('A', '#111111', 200), join('B', '#222222', 200)]);
  await join('C', '#333333', 400);
  assert.equal(rooms.get(serverId).teams.length, 2);
  assert.equal(rooms.get(serverId).roomSessions.length, 3);
});

test('unlimited rooms accept more teams, and lobby removal revokes access and frees the name and color', async (t) => {
  const { rooms, request } = await createTestApi(t);
  const body = { auctionSettings: { ...auctionSettings, serverPassword: '', noTeamLimit: true } };
  const room = await request('/create', 201, { body });
  const { serverId } = room;
  assert.equal(room.auctionSettings.noTeamLimit, true);
  assert.equal(room.auctionRules.teams, 0);
  assert.equal(room.auctionSettings.teamCount, 0);
  assert.equal(room.auctionSettings.maxTeams, 0);
  const join = (name, color) => request('/join', 200, {
    body: { serverId, ownerName: name, teamName: name, color },
  });
  const a = await join('A', '#111111');
  const b = await join('B', '#222222');
  await join('C', '#333333');
  assert.equal(rooms.get(serverId).teams.length, 3);
  await removeTeam(serverId, a.teamId);
  assert.equal(rooms.get(serverId).status, 'waiting');
  await request('/' + serverId, 401, { token: a.token });
  await request('/' + serverId, 200, { token: b.token });
  const replacement = await join('A', '#111111');
  assert.notEqual(replacement.teamId, a.teamId);
  assert.notEqual(replacement.token, a.token);
  await request('/' + serverId, 401, { token: a.token });
});

test('custom lineup rooms use career scores and can disable secret bidding', async (t) => {
  const { request, rooms } = await createTestApi(t);
  for (const size of [7, 15]) {
    const { serverId } = await request('/create', 201, { body: { auctionSettings: {
      ...auctionSettings, rankingMode: 'lineup', playersPerTeam: size, secretBidding: false,
      pointsMode: 'overall', roleRules: { batsmen: size - 3, bowlers: 1, allRounders: 1 },
    } } });
    const join = (teamName, color) => request('/join', 200, {
      body: { serverId, serverPassword: password, ownerName: teamName, teamName, color },
    });
    const team = await join('Red', '#123456');
    await join('Blue', '#abcdef');
    assert.equal(team.teams[0].lineup.length, size);
    const { playerPool } = await request('/' + serverId, 200, { token: team.token });
    const peaks = new Map((await loadPlayers()).map(p => [p.id, p.points]));
    const player = playerPool.find(p => !p.isForeign && p.role === 'Bowler' && p.points !== peaks.get(p.id));
    const playerId = player.id;
    await selectAuctionPlayer({ serverId, playerId, basePrice: 1 });
    await applyBid({ serverId, teamId: team.teamId, playerId, amount: 10 });
    const current = rooms.get(serverId).currentAuction;
    assert.equal(current.secretBid, undefined);
    assert.equal(current.currentPlayer.points, player.points);
  }
});
