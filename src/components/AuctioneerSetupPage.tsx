import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Card } from './shared';
import { useAuctionStore } from '../store/auctionStore';
import { emitFinishAuction, emitInitAuction } from '../hooks/useAuctionSocket';
import { RoomNotice } from './RoomNotice';
import type { Player, PlayerCategory } from '../types/auction';
import { ArrowLeft, Trophy, Zap } from 'lucide-react';
import { LeaderboardPanel } from './LeaderboardPanel';

const CATEGORIES: PlayerCategory[] = ['Platinum', 'Gold', 'Silver', 'Bronze'];

export const AuctioneerSetupPage = () => {
  const navigate = useNavigate();
  const { serverId, auctionStatus, currentPlayer, teams, status, playerPool, socketConnected, setRoomError } = useAuctionStore((state) => ({
    serverId: state.serverId,
    auctionStatus: state.auctionStatus,
    currentPlayer: state.currentPlayer,
    teams: state.teams,
    status: state.status,
    playerPool: state.playerPool,
    socketConnected: state.socketConnected,
    setRoomError: state.setRoomError,
  }));

  const [leaderboardOpen, setLeaderboardOpen] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<PlayerCategory>('Platinum');
  const players = useMemo(() => playerPool
    .filter((player) => player.category === selectedCategory)
    .sort((a, b) => (b.points ?? 0) - (a.points ?? 0)), [playerPool, selectedCategory]);
  const [selectedPlayer, setSelectedPlayer] = useState<Player | null>(null);
  const [basePriceInput, setBasePriceInput] = useState('');
  const [confirmFinish, setConfirmFinish] = useState(false);

  useEffect(() => {
    if (status === 'finished' || (auctionStatus === 'running' && currentPlayer)) {
      navigate('/auction/live', { replace: true });
    }
  }, [auctionStatus, currentPlayer, navigate, status]);

  const handlePlayerClick = (player: Player) => {
    if (player.status && player.status !== 'available') return;
    setRoomError(null);
    setConfirmFinish(false);
    setSelectedPlayer(player);
    setBasePriceInput('');
  };

  const basePriceValue = Number(basePriceInput);
  const canStart = Boolean(
    socketConnected && teams.length && selectedPlayer && !confirmFinish &&
    Number.isFinite(basePriceValue) && basePriceValue >= 0.01 && Number(basePriceValue.toFixed(2)) === basePriceValue
  );

  const handleStart = () => {
    if (!selectedPlayer || !canStart) return;
    emitInitAuction(selectedPlayer.id!, basePriceValue);
  };

  return (
    <div className="min-h-screen bg-dark-bg text-white px-4 py-10">
      <LeaderboardPanel
        teams={teams}
        open={leaderboardOpen}
        onToggle={() => setLeaderboardOpen((value) => !value)}
        title={status === 'finished' ? 'Final Standings' : 'Live Leaderboard'}
      />

      <div className="max-w-6xl mx-auto space-y-8">
        <div className="flex items-center justify-between">
          <button
            onClick={() => navigate(status === 'waiting' ? '/' : '/auction/live', { replace: true })}
            className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-white/60 hover:text-white transition"
          >
            <ArrowLeft className="w-4 h-4" />
            {status === 'waiting' ? 'Lobby' : 'Back to room'}
          </button>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setLeaderboardOpen(true)}
              className="flex items-center gap-2 rounded-full border border-white/10 px-4 py-2 text-xs uppercase tracking-[0.2em] text-white/70 hover:text-white hover:border-white/30 transition"
            >
              <Trophy className="w-4 h-4 text-gold" />
              Leaderboard
            </button>
            <div className="flex items-center gap-2 text-neon-green text-sm font-black uppercase tracking-[0.2em]">
              <Zap className="w-4 h-4" />
              Auctioneer Setup
            </div>
          </div>
        </div>

        <RoomNotice />
        {status === 'live' && auctionStatus !== 'running' && (
          <div className="flex flex-wrap items-center justify-end gap-4 text-sm">
            {confirmFinish ? (
              <>
                <span>Finish now and lock the final standings?</span>
                <Button variant="outline" onClick={() => setConfirmFinish(false)}>Cancel</Button>
                <Button disabled={!socketConnected} onClick={emitFinishAuction}>Confirm finish</Button>
              </>
            ) : (
              <Button variant="outline" disabled={!socketConnected} onClick={() => setConfirmFinish(true)}>
                Finish auction
              </Button>
            )}
          </div>
        )}
        {!serverId ? (
          <Card className="text-center py-20">
            <p className="text-sm text-white/60">
              Create or join an auction server first to access the control panel.
            </p>
            <Button className="mt-6" onClick={() => navigate('/')}>
              Go to Home
            </Button>
          </Card>
        ) : status === 'finished' ? (
          <p role="status">Loading final standings…</p>
        ) : (
          <>
            <Card className="flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <h2 className="text-xl font-black">Choose a player to start the next round</h2>
                <span className="text-xs uppercase tracking-widest text-white/40">
                  Server Code: {serverId}
                </span>
              </div>
              <div className="flex flex-wrap gap-3">
                {CATEGORIES.map((category) => (
                  <button
                    key={category}
                    type="button"
                    onClick={() => {
                      setSelectedCategory(category);
                      setSelectedPlayer(null);
                      setRoomError(null);
                    }}
                    className={`px-4 py-2 rounded-full text-xs font-bold uppercase tracking-[0.2em] border ${
                      selectedCategory === category
                        ? 'bg-neon-green text-navy-deep border-neon-green'
                        : 'border-white/10 text-white/60 hover:text-white'
                    }`}
                  >
                    {category}
                  </button>
                ))}
              </div>
            </Card>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <Card className="lg:col-span-2">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-sm font-black uppercase tracking-widest text-white/60">
                    {selectedCategory} Players
                  </h3>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-h-[500px] overflow-y-auto pr-2">
                  {players.map((player) => {
                    const disabled = player.status && player.status !== 'available';
                    const isSelected = selectedPlayer?.id === player.id;
                    return (
                      <button
                        key={player.id}
                        type="button"
                        onClick={() => handlePlayerClick(player)}
                        disabled={disabled}
                        className={`text-left p-4 rounded-2xl border ${
                          isSelected
                            ? 'border-neon-green bg-neon-green/10'
                            : 'border-white/10 bg-white/5 hover:border-white/30'
                        } ${disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}`}
                      >
                        <p className="text-xs uppercase tracking-wider text-white/60">{player.role} · {player.isForeign ? 'Overseas' : 'Domestic'}</p>
                        <h4 className="text-xl font-black">{player.name}</h4>
                        <p className="text-sm text-white/60">Points: {player.points ?? '--'}</p>
                        {player.status && player.status !== 'available' && (
                          <span className="text-[10px] font-black uppercase tracking-widest text-white/60">
                            {player.status}
                          </span>
                        )}
                      </button>
                    );
                  })}
                  {!players.length && socketConnected && (
                    <p className="text-sm text-white/40 col-span-full">
                      No players found in this category.
                    </p>
                  )}
                </div>
              </Card>

              <Card className="space-y-6">
                <div>
                  <h3 className="text-sm font-black uppercase tracking-widest text-white/60">
                    Selected Player
                  </h3>
                  {selectedPlayer ? (
                    <div className="mt-4 p-4 rounded-xl border border-white/10 bg-white/5">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="text-xs uppercase tracking-[0.3em] text-white/40">
                            {selectedPlayer.role}
                          </p>
                          <p className="text-xl font-black">{selectedPlayer.name}</p>
                          <p className="text-sm text-white/60">Points: {selectedPlayer.points ?? '--'}</p>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-white/40 mt-2">Choose a player to configure the round.</p>
                  )}
                </div>

                {selectedPlayer && (
                  <div className="space-y-2">
                    <label className="text-xs font-black uppercase tracking-widest text-white/40">
                      Base Price (Cr)
                    </label>
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      value={basePriceInput}
                      onChange={(event) => setBasePriceInput(event.target.value)}
                      placeholder="Enter base price"
                      className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 focus:outline-none focus:border-neon-green/50"
                    />
                    <p className="text-[11px] text-white/40">
                      Use up to two decimals. The first bid must be at least 0.10 Cr above this price.
                    </p>
                  </div>
                )}

                <Button
                  variant="primary"
                  glow
                  disabled={!canStart}
                  className="w-full py-4"
                  onClick={handleStart}
                >
                  Start Auction
                </Button>
              </Card>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
