import {
  applyBid,
  finishAuction,
  getLeaderboard,
  removeTeam,
  resolveCurrentPlayer,
  RuleError,
  selectAuctionPlayer,
  settleCurrentPlayer,
} from '../controllers/serverController.js';
import { authenticateRoom, publicServer } from '../services/roomAuth.js';

const roomIdFrom = (payload) =>
  typeof payload?.serverId === 'string' ? payload.serverId : null;

const requirePlayer = (payload) => {
  if (typeof payload.playerId !== 'string' || !payload.playerId) {
    throw new RuleError('Select a player first');
  }
  return payload.playerId;
};

export const initAuctionSocket = (io) => {
  const queues = new Map();
  const clocks = new Map();

  // A bid, the host's decision and a timeout can arrive on the same turn.
  // Serialize room reads and writes so only one can resolve a round.
  const inRoom = (serverId, operation) => {
    const previous = queues.get(serverId) ?? Promise.resolve();
    const current = previous.then(operation, operation);
    queues.set(serverId, current);
    return current.finally(() => {
      if (queues.get(serverId) === current) queues.delete(serverId);
    });
  };

  const stopClock = (serverId) => {
    const clock = clocks.get(serverId);
    if (clock) clearTimeout(clock.timeout);
    clocks.delete(serverId);
  };

  const broadcast = (server, { teamsChanged = true, leaderboard } = {}) => {
    const snapshot = publicServer(server);
    const { serverId, teams } = snapshot;
    const room = io.to(serverId);
    room.emit('serverUpdate', snapshot);
    if (teamsChanged) {
      room.emit('teamUpdate', { serverId, teams });
      room.emit('leaderboardUpdate', { serverId, teams, leaderboard: leaderboard ?? getLeaderboard(server) });
    }
    return snapshot.currentAuction;
  };

  const publishResult = ({ server, resolution, leaderboard }) => {
    const { serverId } = server;
    stopClock(serverId);
    const currentAuction = broadcast(server, { leaderboard });
    const room = io.to(serverId);
    const result = { serverId, resolution, currentAuction };
    room.emit(resolution?.status === 'sold' ? 'playerSold' : 'playerUnsold', {
      ...result,
      leaderboard,
    });
    room.emit('auctionEnded', result);
    for (const team of leaderboard) {
      if (team.isEliminated) room.emit('eliminationUpdate', { serverId, team });
    }
  };

  // A round belongs to the server. Its persisted deadline survives an empty room,
  // a reconnect, throttled callbacks and a process restart.
  const syncClock = ({ serverId, currentAuction }) => {
    if (currentAuction?.auctionStatus !== 'running' || !currentAuction.endsAt) {
      stopClock(serverId);
      return;
    }
    const endsAt = new Date(currentAuction.endsAt).getTime();
    if (clocks.get(serverId)?.endsAt === endsAt) return;
    stopClock(serverId);
    const clock = { endsAt, timeout: null };
    clocks.set(serverId, clock);

    const tick = () => {
      if (clocks.get(serverId) !== clock) return;
      const remaining = Math.max(0, endsAt - Date.now());
      const timer = Math.ceil(remaining / 1000);
      io.to(serverId).emit('timerUpdate', { serverId, timer });
      if (timer > 0) {
        clock.timeout = setTimeout(tick, remaining - (timer - 1) * 1000);
        return;
      }

      return inRoom(serverId, async () => {
        // A successful bid can replace this deadline while the tick is queued.
        if (clocks.get(serverId) !== clock) return;
        publishResult(await settleCurrentPlayer(serverId));
      }).catch(() => {
        if (clocks.get(serverId) !== clock) return;
        io.to(serverId).emit('serverError', {
          serverId,
          message: 'Could not close the round. Retrying shortly.',
        });
        clock.timeout = setTimeout(tick, 5000);
      });
    };
    tick();
  };

  io.on('connection', (socket) => {
    let membership = null;
    const leave = () => {
      if (membership?.role) {
        socket.leave(membership.serverId);
        if (membership.teamId) socket.leave(`${membership.serverId}:${membership.teamId}`);
      }
      membership = null;
    };

    const join = async (payload) => {
      const serverId = roomIdFrom(payload);
      const fail = (invalidSession) => socket.emit('serverError', {
        serverId,
        code: invalidSession ? 'JOIN_FAILED' : 'RETRY_JOIN',
        message: invalidSession
          ? 'Your room session is invalid. Please join the room again.'
          : 'Could not reconnect to the room. Retrying shortly.',
      });
      leave();
      if (!serverId || typeof payload.token !== 'string' || !payload.token) return fail(true);
      const request = { serverId };
      membership = request;
      try {
        await inRoom(serverId, async () => {
          if (membership !== request) return;
          const { server, role, teamId } = await authenticateRoom(serverId, payload.token);
          // A user may leave or switch rooms while authentication is in progress.
          if (membership !== request) return;
          await socket.join(serverId);
          if (membership !== request) return socket.leave(serverId);
          // A private channel lets the server tell one team it was removed.
          if (teamId) await socket.join(`${serverId}:${teamId}`);
          request.role = role;
          request.teamId = teamId;
          broadcast(server);
          syncClock(server);
          socket.emit('roomJoined', { serverId });
        });
      } catch (error) {
        if (membership !== request) return;
        leave();
        fail(error.code === 'INVALID_SESSION');
      }
    };

    socket.on('joinServer', join);
    socket.on('rejoinRoom', join);
    socket.on('leaveRoom', (payload) => {
      if (membership?.serverId === roomIdFrom(payload)) leave();
    });
    socket.on('disconnect', leave);

    const onAction = (event, role, action) => {
      socket.on(event, async (payload) => {
        const serverId = roomIdFrom(payload);
        const member = membership;
        try {
          if (!member?.role || member.serverId !== serverId) throw new RuleError('Join the room first');
          if (member.role !== role) {
            throw new RuleError(role === 'host' ? 'Only the auctioneer can do that' : 'Only teams can bid');
          }
          await inRoom(serverId, async () => {
            if (membership !== member) return;
            const clock = clocks.get(serverId);
            if (clock && clock.endsAt <= Date.now()) throw new RuleError('The round has expired');
            await action(payload, member.teamId);
          });
        } catch (error) {
          if (membership === member) {
            const message = error instanceof RuleError
              ? error.message
              : 'Could not save that change. Please try again.';
            socket.emit('serverError', { serverId, message });
          }
        }
      });
    };

    onAction('initAuction', 'host', async (payload) => {
      const { serverId, basePrice } = payload;
      const { server } = await selectAuctionPlayer({
        serverId,
        playerId: requirePlayer(payload),
        basePrice,
      });
      const auction = broadcast(server);
      io.to(serverId).emit('auctionStarted', { serverId, auction });
      syncClock(server);
    });

    onAction('placeBid', 'participant', async (payload, teamId) => {
      const { serverId, amount } = payload;
      const server = await applyBid({ serverId, teamId, playerId: requirePlayer(payload), amount });
      const { currentBid, highestBidder, bidHistory } = broadcast(server, { teamsChanged: false });
      io.to(serverId).emit('bidUpdate', { serverId, currentBid, highestBidder, bidHistory });
      syncClock(server);
    });

    for (const [event, outcome] of [['sellPlayer', 'sold'], ['unsoldPlayer', 'unsold']]) {
      onAction(event, 'host', async (payload) => {
        const result = await resolveCurrentPlayer({
          serverId: payload.serverId,
          playerId: requirePlayer(payload),
          outcome,
        });
        publishResult(result);
      });
    }

    onAction('removeTeam', 'host', async ({ serverId, teamId }) => {
      if (typeof teamId !== 'string' || !teamId) throw new RuleError('Select a team first');
      const server = await removeTeam(serverId, teamId);
      const channel = `${serverId}:${teamId}`;
      io.to(channel).emit('teamRemoved', { serverId });
      io.in?.(channel).socketsLeave(serverId);
      broadcast(server);
      syncClock(server);
    });

    onAction('finishAuction', 'host', async ({ serverId }) => {
      const server = await finishAuction(serverId);
      stopClock(serverId);
      broadcast(server);
    });
  });
};
