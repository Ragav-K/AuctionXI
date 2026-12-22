import { useAuctionStore } from '../store/auctionStore';

export function RoomNotice() {
  const { roomError, socketConnected, setRoomError } = useAuctionStore();
  if (roomError)
    return (
      <div role="alert" className="row spread">
        {roomError}
        <button onClick={() => setRoomError(null)}>Dismiss</button>
      </div>
    );
  return !socketConnected ? (
    <p role="status" className="note">
      Connecting to the room… Controls will resume automatically.
    </p>
  ) : null;
}
