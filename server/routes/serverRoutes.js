import { Router } from 'express';
import {
  createServer,
  joinServer,
  getServerState,
  getPlayersByRole,
} from '../controllers/serverController.js';
import { ServerModel } from '../models/Server.js';
import { authenticateRoom, publicServer, readAccessCode, verifyRoomPassword } from '../services/roomAuth.js';
import { inRoom } from '../services/roomQueue.js';

const router = Router();

router.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

const requireSession = async (req, res, next) => {
  const token = req.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  try {
    res.locals.room = (await authenticateRoom(req.params.serverId, token)).server;
    next();
  } catch (error) {
    if (error.code !== 'INVALID_SESSION') return next(error);
    res.status(401).json({ message: 'Please rejoin the room.' });
  }
};

// Team setup only needs the names and colours, never owner or session details.
router.post('/lookup', async (req, res, next) => {
  try {
    const { serverId, serverPassword } = req.body ?? {};
    if (typeof serverId !== 'string' || !/^[A-F0-9]{6}$/.test(serverId)) {
      return res.status(400).json({ message: 'Enter a valid six-character room code.' });
    }
    const server = await ServerModel.findOne({ serverId });
    if (!server) return res.status(404).json({ message: 'Room not found.' });
    if (!server.roomSessions.length) {
      return res.status(409).json({ message: 'This room predates secure sessions. Please create a new room.' });
    }
    if (!(await verifyRoomPassword(server.auctionSettings.serverPassword, serverPassword))) {
      return res.status(403).json({ message: 'Invalid server password.' });
    }
    if (server.status !== 'waiting') {
      return res.status(409).json({ message: 'The auction has already started.' });
    }
    return res.json({
      colors: server.teams.map((team) => team.color),
      teamNames: server.teams.map((team) => team.name),
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/create', createServer);
router.post('/continue', async (req, res, next) => {
  const access = readAccessCode(req.body?.code ?? req.body?.teamCode);
  const denied = () => res.status(401).json({ message: 'Invalid code or auction access is no longer available.' });
  if (!access) return denied();
  try {
    const { server, role, teamId } = await authenticateRoom(access.serverId, access.token);
    if (role !== (access.hostCode ? 'host' : 'participant')) return denied();
    if (role === 'participant' && !server.teams.some((team) => team.id === teamId)) return denied();
    return res.json({ ...publicServer(server), ...access, role, teamId });
  } catch (error) {
    if (error.code === 'INVALID_SESSION') return denied();
    return next(error);
  }
});
router.post('/join', (req, res, next) =>
  inRoom(req.body?.serverId, () => joinServer(req, res, next)).catch(next)
);
router.get('/:serverId/players', requireSession, getPlayersByRole);
router.get('/:serverId', requireSession, getServerState);

export default router;
