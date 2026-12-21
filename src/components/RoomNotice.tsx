import { useAuctionStore } from '../store/auctionStore';

export function RoomNotice() {
  const message = useAuctionStore((state) => state.roomError);
  const connected = useAuctionStore((state) => state.socketConnected);
  if (!connected) {
    return <p role="status" className="text-sm text-gold">Connecting to the room… Controls will resume automatically.</p>;
  }
  if (!message) return null;
  return (
    <div role="alert" className="flex items-center justify-between gap-4 rounded-xl border border-red-400/30 bg-red-500/10 p-3 text-sm text-red-200">
      {message}
      <button type="button" className="underline" onClick={() => useAuctionStore.getState().setRoomError(null)}>
        Dismiss
      </button>
    </div>
  );
}
