import React, { useState } from 'react';
import { emitRemoveTeam } from '../hooks/useAuctionSocket';
import { useAuctionStore } from '../store/auctionStore';

// Two clicks, so a team is never removed by accident.
export const RemoveTeamButton = ({ teamId, teamName }: { teamId: string; teamName: string }) => {
  const canRemove = useAuctionStore((state) => state.user?.role === 'host' && state.status !== 'finished');
  const connected = useAuctionStore((state) => state.socketConnected);
  const [confirming, setConfirming] = useState(false);
  if (!canRemove) return null;
  return (
    <button
      type="button"
      disabled={!connected}
      aria-label={`${confirming ? 'Confirm removing' : 'Remove'} ${teamName}`}
      onClick={() => {
        if (confirming) emitRemoveTeam(teamId);
        setConfirming(!confirming);
      }}
      onBlur={() => setConfirming(false)}
      className="mt-2 rounded-lg border border-red-400/40 px-3 py-1 text-xs font-bold uppercase tracking-widest text-red-300 hover:bg-red-500/10 disabled:opacity-40"
    >
      {confirming ? 'Confirm remove?' : 'Remove'}
    </button>
  );
};
