import { useEffect, useState } from 'react';
import { emitRemoveTeam } from '../hooks/useAuctionSocket';
import { useAuctionStore } from '../store/auctionStore';

export function RemoveTeamButton({ teamId, teamName }: { teamId: string; teamName: string }) {
  const canRemove = useAuctionStore(
    (state) => !state.secretBid && state.user?.role === 'host' && (state.status === 'waiting' || state.status === 'live')
  );
  const connected = useAuctionStore((state) => state.socketConnected);
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    if (!confirming) return;
    const timeout = setTimeout(() => setConfirming(false), 6000);
    return () => clearTimeout(timeout);
  }, [confirming]);
  if (!canRemove) return null;
  return (
    <button
      type="button"
      disabled={!connected}
      aria-label={(confirming ? 'Confirm removing ' : 'Remove ') + teamName}
      title="Return this squad to the pool and sign the team out"
      className="remove"
      aria-pressed={confirming}
      onClick={() => {
        if (confirming) emitRemoveTeam(teamId);
        setConfirming(!confirming);
      }}
      onBlur={() => setConfirming(false)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setConfirming(false);
      }}
    >
      {confirming ? 'Confirm remove?' : 'Remove'}
    </button>
  );
}
