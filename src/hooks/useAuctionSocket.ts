import { useEffect } from 'react';
import { getSocket, initSocket } from '../lib/socket';
import { useAuctionStore } from '../store/auctionStore';
import type { AuctionResolution, CurrentAuction, ServerState, TradeOffer } from '../types/auction';

type RoomEvent = { serverId: string };
type RoomError = RoomEvent & { message: string; code?: string };
type RoundResult = RoomEvent & {
  currentAuction: CurrentAuction | null;
  resolution?: AuctionResolution | null;
};

export const useAuctionSocket = () => {
  const serverId = useAuctionStore((state) => state.serverId);
  const token = useAuctionStore((state) => state.token);

  useEffect(() => {
    if (!serverId || !token) return;

    const socket = initSocket();
    const active = (event: RoomEvent) => {
      const state = useAuctionStore.getState();
      return event.serverId === serverId && state.serverId === serverId && state.token === token;
    };
    let retry: ReturnType<typeof setTimeout> | undefined;
    const join = () => {
      clearTimeout(retry);
      if (socket.connected && active({ serverId })) socket.emit('rejoinRoom', { serverId, token });
    };
    const joined = (event: RoomEvent) => {
      if (!active(event)) return;
      clearTimeout(retry);
      const state = useAuctionStore.getState();
      state.setRoomError(null);
      state.setSocketConnected(true);
    };
    const disconnect = () => {
      clearTimeout(retry);
      if (active({ serverId })) useAuctionStore.getState().setSocketConnected(false);
    };
    // Subsequent snapshots omit the catalogue. Ticks and round results arrive separately.
    const update = (event: ServerState) => {
      if (active(event)) useAuctionStore.getState().handleServerUpdate(event);
    };
    const offers = (event: RoomEvent & { offers: TradeOffer[] }) => {
      const state = useAuctionStore.getState();
      if (active(event) && state.status === 'trading') state.setTradeOffers(event.offers);
    };
    const receipt = (event: RoomEvent & { roundId: string; amount: number | null }) => {
      if (active(event) && useAuctionStore.getState().secretBid?.id === event.roundId)
        useAuctionStore.setState({ secretResponse: { amount: event.amount } });
    };
    const timer = (event: RoomEvent & { timer: number }) => {
      if (active(event)) useAuctionStore.getState().handleTimerUpdate(event.timer);
    };
    const ended = (event: RoundResult) => {
      if (active(event)) useAuctionStore.getState().handleAuctionEnded(event);
    };
    const error = (event: RoomError) => {
      if (!active(event)) return;
      const state = useAuctionStore.getState();
      if (event.code === 'JOIN_FAILED') state.clearState();
      if (event.code === 'RETRY_JOIN') {
        clearTimeout(retry);
        retry = setTimeout(join, 3000);
      }
      state.setRoomError(event.message);
    };

    const removed = (event: RoomEvent) => {
      if (!active(event)) return;
      const state = useAuctionStore.getState();
      state.clearState();
      state.setRoomError('The auctioneer removed your team from the room.');
    };

    socket.on('teamRemoved', removed);
    socket.on('connect', join);
    socket.on('disconnect', disconnect);
    socket.on('roomJoined', joined);
    socket.on('serverUpdate', update);
    socket.on('tradeOffers', offers);
    socket.on('secretReceipt', receipt);
    socket.on('timerUpdate', timer);
    socket.on('auctionEnded', ended);
    socket.on('serverError', error);
    if (socket.connected) join();
    else socket.connect();

    return () => {
      clearTimeout(retry);
      socket.off('teamRemoved', removed);
      socket.off('connect', join);
      socket.off('disconnect', disconnect);
      socket.off('roomJoined', joined);
      socket.off('serverUpdate', update);
      socket.off('tradeOffers', offers);
      socket.off('secretReceipt', receipt);
      socket.off('timerUpdate', timer);
      socket.off('auctionEnded', ended);
      socket.off('serverError', error);
      if (socket.connected) socket.emit('leaveRoom', { serverId });
      socket.disconnect();
    };
  }, [serverId, token]);
};

// Never buffer auction actions during reconnects. A later round might have started.
const sendAction = (event: string, payload: Record<string, unknown> = {}) => {
  const socket = getSocket();
  const { serverId, socketConnected, setRoomError } = useAuctionStore.getState();
  if (!serverId || !socketConnected || !socket?.connected) {
    setRoomError('Connection lost. Wait for the room to reconnect and try again.');
    return;
  }
  setRoomError(null);
  socket.emit(event, { serverId, ...payload });
};

export const emitBid = (amount: number, playerId?: string) =>
  sendAction('placeBid', { amount, playerId });

export const emitSecretBid = (playerId: string, roundId: string, amount: number | null) =>
  sendAction('secretBid', { playerId, roundId, amount });

export const emitInitAuction = (playerId: string, basePrice: number) =>
  sendAction('initAuction', { playerId, basePrice });

export const emitSellPlayer = (playerId: string, expectedBidId: string) =>
  sendAction('sellPlayer', { playerId, expectedBidId });
export const emitUnsoldPlayer = (playerId?: string) => sendAction('unsoldPlayer', { playerId });
export const emitFinishAuction = () => sendAction('finishAuction');
export const emitRemoveTeam = (teamId: string) => sendAction('removeTeam', { teamId });
export const emitSetLineup = (lineup: (string | null)[], previous: (string | null)[]) =>
  sendAction('setLineup', { lineup, previous });
export const emitFinalizeLineups = () => sendAction('finalizeLineups');
export const emitProposeTrade = (toTeamId: string, offeredPlayerId: string, requestedPlayerId: string) =>
  sendAction('proposeTrade', { toTeamId, offeredPlayerId, requestedPlayerId });
export const emitRespondTrade = (offerId: string, decision: 'accept' | 'decline' | 'withdraw') =>
  sendAction('respondTrade', { offerId, decision });
export const emitFinishTrading = () => sendAction('finishTrading');
export const emitCloseTrading = () => sendAction('closeTrading');
