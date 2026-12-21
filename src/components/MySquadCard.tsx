import React from 'react';
import { Shield, Users } from 'lucide-react';
import { Card } from './shared';
import type { RoleRules, Team } from '../types/auction';

const formatRoleLimit = (current = 0, limit = 0) => `${current} / ${limit}`;

export const MySquadCard = ({
  team,
  roleRules,
  maxPlayers,
  maxForeign,
}: {
  team: Team | null;
  roleRules: RoleRules;
  maxPlayers: number;
  maxForeign: number;
}) => {
  return (
    <Card className="bg-white/5 border-white/10 flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Shield className="w-4 h-4 text-gold" />
          <h4 className="text-xs font-black uppercase tracking-widest">My Squad</h4>
        </div>
        <span className="text-[10px] uppercase tracking-widest text-white/40">
          {team?.name ?? 'Spectator'}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-3 text-xs text-white/60">
        <div>
          <p className="uppercase tracking-widest mb-1">Batsmen</p>
          <p className="text-base font-black text-white">
            {formatRoleLimit(team?.batsmenCount, roleRules.batsmen)}
          </p>
        </div>
        <div>
          <p className="uppercase tracking-widest mb-1">Bowlers</p>
          <p className="text-base font-black text-white">
            {formatRoleLimit(team?.bowlersCount, roleRules.bowlers)}
          </p>
        </div>
        <div>
          <p className="uppercase tracking-widest mb-1">All-rounders</p>
          <p className="text-base font-black text-white">
            {formatRoleLimit(team?.allRoundersCount, roleRules.allRounders)}
          </p>
        </div>
        <div>
          <p className="uppercase tracking-widest mb-1">Wicketkeepers</p>
          <p className="text-base font-black text-white">
            {(team?.wicketkeepersCount ?? 0)} / min {roleRules.wicketkeepers ?? 1}
          </p>
        </div>
        <div>
          <p className="uppercase tracking-widest mb-1">Overseas</p>
          <p className="text-base font-black text-white">
            {formatRoleLimit(team?.foreignCount, maxForeign)}
          </p>
        </div>
        <div>
          <p className="uppercase tracking-widest mb-1">Total</p>
          <p className="text-base font-black text-white">
            {(team?.players?.length ?? 0)} / {maxPlayers}
          </p>
        </div>
      </div>

      <div className="rounded-2xl border border-white/10 overflow-hidden">
        <div className="grid grid-cols-[minmax(0,1fr)_32px_48px] gap-2 px-3 py-3 text-[10px] uppercase tracking-widest text-white/40 bg-white/5">
          <span>Player</span>
          <span>Pts</span>
          <span>Price</span>
        </div>
        <div className="max-h-64 overflow-y-auto divide-y divide-white/5">
          {(team?.players ?? []).map((player) => (
            <div
              key={`${player.id}-${player.soldPrice ?? 0}`}
              className="grid grid-cols-[minmax(0,1fr)_32px_48px] gap-2 px-3 py-3 text-sm"
            >
              <span className="font-bold [overflow-wrap:anywhere]">
                {player.name}
                <span className="block text-xs font-normal text-white/60">{player.role}</span>
                {player.isForeign && <span className="block text-[10px] text-gold">Overseas</span>}
              </span>
              <span>{player.points ?? 0}</span>
              <span className="text-gold font-bold">{(player.soldPrice ?? 0).toFixed(2)}</span>
            </div>
          ))}
          {!team?.players?.length && (
            <div className="px-4 py-8 text-center text-sm text-white/40">
              <Users className="w-5 h-5 mx-auto mb-2 opacity-50" />
              Your squad will populate here after purchases.
            </div>
          )}
        </div>
      </div>
    </Card>
  );
};
