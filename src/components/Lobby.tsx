import React, { useEffect } from 'react';
import { motion } from 'motion/react';
import { Users, Shield, Zap, Play, LogOut, Copy } from 'lucide-react';
import { Button, Card } from './shared';
import type { Screen } from '../types/auction';
import { useAuctionStore } from '../store/auctionStore';
import { useNavigate } from 'react-router-dom';
import { RemoveTeamButton } from './RemoveTeamButton';

export const Lobby = ({ onNavigate }: { onNavigate: (screen: Screen) => void }) => {
  const navigate = useNavigate();
  const { teams, auctionSettings, status, user, serverId } = useAuctionStore((state) => ({
    teams: state.teams,
    auctionSettings: state.auctionSettings,
    status: state.status,
    user: state.user,
    serverId: state.serverId,
  }));

  // A team count of 0 means the room has no limit.
  const maxTeamSlots = auctionSettings.teamCount ?? auctionSettings.maxTeams ?? 8;
  const emptySlots = maxTeamSlots ? Math.max(maxTeamSlots - teams.length, 0) : 1;
  const connected = useAuctionStore((state) => state.socketConnected);
  const canStart = connected && user?.role === 'host' && status === 'waiting' && teams.length > 0;

  useEffect(() => {
    if (status === 'live' || status === 'finished') {
      navigate('/auction/live', { replace: true });
    }
  }, [status, navigate]);

  const handleStartAuction = () => {
    if (!canStart) return;
    navigate('/auctioneer/setup');
  };

  return (
    <div className="min-h-screen py-20 px-4 flex flex-col items-center max-w-6xl mx-auto">
      <div className="w-full flex justify-between items-end mb-12">
        <div>
          <div className="flex items-center gap-2 text-neon-green mb-2">
            <Zap className="w-4 h-4 fill-neon-green" />
            <span className="text-xs font-black uppercase tracking-[0.3em]">Live Server</span>
          </div>
          <h2 className="text-4xl font-black tracking-tight">
            {auctionSettings.serverName || 'Auction Lobby'}
          </h2>
          <p className="text-white/60" role="status">
            {!connected ? 'Connecting to the room…' : !teams.length ? 'Waiting for the first team to join…' : 'Waiting for the auctioneer to start.'}
          </p>
          {serverId && (
            <button
              className="mt-2 flex items-center gap-2 text-xs uppercase tracking-widest text-white/40 hover:text-white transition"
              onClick={() => {
                if (navigator?.clipboard?.writeText) {
                  navigator.clipboard.writeText(serverId).catch(() => {});
                }
              }}
            >
              <Copy className="w-3 h-3" /> Share Code: {serverId}
            </button>
          )}
        </div>
        
        <div className="flex gap-4">
          <Button variant="outline" className="px-6 py-3 text-sm" onClick={() => {
            useAuctionStore.getState().clearState(true);
            onNavigate('home');
          }}>
            <LogOut className="w-4 h-4" />
            Leave
          </Button>
          <Button
            variant="primary"
            glow
            className="px-8 py-3 text-sm"
            onClick={handleStartAuction}
            disabled={!canStart}
          >
            <Play className="w-4 h-4 fill-navy-deep" />
            Open Setup
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 w-full mb-12">
        {teams.map((team, index) => (
          <motion.div
            key={team.id}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: index * 0.1 }}
          >
            <Card className="relative overflow-hidden group hover:border-white/20 transition-colors">
              <div 
                className="absolute top-0 left-0 w-1 h-full" 
                style={{ backgroundColor: team.color }} 
              />
              
              <div className="flex justify-between items-start mb-6">
                <div className="p-2 bg-white/5 rounded-lg">
                  <Shield className="w-6 h-6" style={{ color: team.color }} />
                </div>
                {team.isHost && (
                  <span className="text-[10px] font-black bg-white/10 px-2 py-1 rounded uppercase tracking-widest">Host</span>
                )}
              </div>

              <h3 className="text-xl font-bold mb-1">{team.name}</h3>
              <p className="text-white/40 text-xs uppercase tracking-widest mb-6">
                Owner: {team.owner}
              </p>

              <div className="space-y-3">
                <div className="flex justify-between text-sm">
                  <span className="text-white/40">Budget</span>
                  <span className="font-bold text-gold">{team.budget} Cr</span>
                </div>
                <div className="w-full h-1 bg-white/5 rounded-full overflow-hidden">
                  <div 
                    className="h-full bg-gold" 
                    style={{ width: (auctionSettings.budget || auctionSettings.totalBudget) ? `${Math.min((team.budget / (auctionSettings.budget || auctionSettings.totalBudget || 1)) * 100, 100)}%` : '100%' }} 
                  />
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-white/40">Players</span>
                  <span className="font-bold">
                    {team.players?.length ?? 0} / {auctionSettings.playersPerTeam || auctionSettings.maxPlayers || 18}
                  </span>
                </div>
                <RemoveTeamButton teamId={team.id!} teamName={team.name} />
              </div>
            </Card>
          </motion.div>
        ))}

        {/* Empty Slots */}
        {[...Array(emptySlots)].map((_, i) => (
          <div key={i} className="border-2 border-dashed border-white/5 rounded-2xl flex flex-col items-center justify-center p-8 text-white/10">
            <Users className="w-8 h-8 mb-2 opacity-20" />
            <span className="text-xs font-bold uppercase tracking-widest">Waiting...</span>
          </div>
        ))}
      </div>

      <Card className="w-full flex flex-wrap gap-3 items-center justify-between text-sm text-white/70">
        <span>{maxTeamSlots ? `${teams.length} / ${maxTeamSlots} teams joined` : `${teams.length} teams joined · no limit`}</span>
        <span>{auctionSettings.autoTimer ? '30-second rounds' : 'Manual rounds'}</span>
        <span>Overseas limit per team · {auctionSettings.maxForeignPlayers}</span>
      </Card>
    </div>
  );
};
