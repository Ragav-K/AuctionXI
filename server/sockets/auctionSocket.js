import {
  applyBid,
  finalizeLineups,
  finishAuction,
  removeTeam,
  resolveCurrentPlayer,
  RuleError,
  selectAuctionPlayer,
  setLineup,
  settleCurrentPlayer,
} from '../controllers/serverController.js';
import { authenticateRoom, publicServer } from '../services/roomAuth.js';
import { roomPlayers } from '../services/playerCatalog.js';
import { inRoom } from '../services/roomQueue.js';

const roomIdFrom = (payload) =>
  typeof payload?.serverId === 'string' ? payload.serverId : null;

const teamChannel = (serverId, teamId) => `${serverId}:${teamId}`;

const requirePlayer = (payload) => {
  if (typeof payload.playerId !== 'string' || !payload.playerId) {
    throw new RuleError('Select a player first');
  }
  return payload.playerId;
};

export const initAuctionSocket = (io) => {
  const clocks = new Map();

  const stopClock = (serverId) => {
    const clock = clocks.get(serverId);
    if (clock) clearTimeout(clock.timeout);
    clocks.delete(serverId);
  };

  const broadcast = (server) => {
    const snapshot = publicServer(server);
    io.to(server.serverId).emit('serverUpdate', snapshot);
    return snapshot;
  };

  const publishResult = ({ server, resolution, leaderboard }) => {
    const { serverId } = server;
    stopClock(serverId);
    const { currentAuction } = broadcast(server);
    const room = io.to(serverId);
    const result = { serverId, resolution, currentAuction };
    room.emit(resolution?.status === 'sold' ? 'playerSold' : 'playerUnsold', result);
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
      membership?.channels?.forEach((channel) => socket.leave(channel));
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
          const playerPool = await roomPlayers(server);
          // A user may leave or switch rooms while authentication is in progress.
          if (membership !== request) return;
          // Existing members only need updated standings. Send the complete
          // catalogue privately to the joining socket, never on ordinary bids.
          const snapshot = broadcast(server);
          const channels = teamId ? [serverId, teamChannel(serverId, teamId)] : [serverId];
          await socket.join(channels);
          if (membership !== request) return channels.forEach((channel) => socket.leave(channel));
          request.channels = channels;
          request.role = role;
          request.teamId = teamId;
          socket.emit('serverUpdate', { ...snapshot, playerPool });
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
            throw new RuleError(role === 'host' ? 'Only the auctioneer can do that' : 'Only teams can do that');
          }
          await inRoom(serverId, async () => {
            // A removal can evict every tab for a team while an action is queued.
            if (membership !== member || !socket.rooms.has(serverId)) return;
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
      const { currentAuction: auction } = broadcast(server);
      io.to(serverId).emit('auctionStarted', { serverId, auction });
      syncClock(server);
    });

    onAction('placeBid', 'participant', async (payload, teamId) => {
      const { serverId, amount } = payload;
      const server = await applyBid({ serverId, teamId, playerId: requirePlayer(payload), amount });
      const { currentAuction: { currentBid, highestBidder, bidHistory } } = broadcast(server);
      io.to(serverId).emit('bidUpdate', { serverId, currentBid, highestBidder, bidHistory });
      syncClock(server);
    });

    for (const [event, outcome] of [['sellPlayer', 'sold'], ['unsoldPlayer', 'unsold']]) {
      onAction(event, 'host', async (payload) => {
        const result = await resolveCurrentPlayer({
          serverId: payload.serverId,
          playerId: requirePlayer(payload),
          expectedBidId: payload.expectedBidId,
          outcome,
        });
        publishResult(result);
      });
    }

    onAction('removeTeam', 'host', async ({ serverId, teamId }) => {
      if (typeof teamId !== 'string' || !teamId) throw new RuleError('Select a team first');
      const server = await removeTeam(serverId, teamId);
      const channel = teamChannel(serverId, teamId);
      io.to(channel).emit('teamRemoved', { serverId });
      io.in(channel).socketsLeave([serverId, channel]);
      broadcast(server);
      syncClock(server);
    });

    onAction('setLineup', 'participant', async ({ serverId, lineup, previous }, teamId) => {
      broadcast(await setLineup({ serverId, teamId, lineup, previous }));
    });

    onAction('finalizeLineups', 'host', async ({ serverId }) => {
      broadcast(await finalizeLineups(serverId));
    });

    onAction('finishAuction', 'host', async ({ serverId }) => {
      const server = await finishAuction(serverId);
      stopClock(serverId);
      broadcast(server);
    });
  });
};
