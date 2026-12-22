import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Trophy, ChevronLeft, X } from 'lucide-react';
import type { Team } from '../types/auction';
import { RemoveTeamButton } from './RemoveTeamButton';

const buildLeaderboard = (teams: Team[]) =>
  [...teams]
    .sort((left, right) => {
      if (Boolean(left.isEliminated) !== Boolean(right.isEliminated)) {
        return left.isEliminated ? 1 : -1;
      }
      const pointDiff = (right.totalPoints ?? 0) - (left.totalPoints ?? 0);
      if (pointDiff !== 0) return pointDiff;
      const countDiff = (right.players?.length ?? 0) - (left.players?.length ?? 0);
      if (countDiff !== 0) return countDiff;
      return left.name.localeCompare(right.name);
    })
    .map((team, index) => ({
      ...team,
      rank: index + 1,
    }));

export const StandingsTable = ({ teams }: { teams: Team[] }) => (
  <table className="w-full table-fixed text-left text-sm">
    <thead className="text-[10px] uppercase tracking-wider text-white/60">
      <tr className="border-b border-white/15">
        <th className="w-10 py-3">Rank</th>
        <th>Team</th>
        <th className="w-14 text-right">Points</th>
        <th className="w-16 text-right">Players</th>
      </tr>
    </thead>
    <tbody>
      {buildLeaderboard(teams).map((team) => (
        <tr key={team.id} className={`border-b border-white/10 ${team.isEliminated ? 'opacity-60' : ''}`}>
          <td className="py-4 font-black text-gold">#{team.rank}</td>
          <th scope="row" className="py-3 pr-1 font-black [overflow-wrap:anywhere]">
            {team.name}
            <span className="block text-xs font-normal text-white/60">
              {team.isEliminated ? 'Eliminated' : team.owner}
            </span>
            <RemoveTeamButton teamId={team.id!} teamName={team.name} />
          </th>
          <td className="text-right font-black tabular-nums">{team.totalPoints ?? 0}</td>
          <td className="text-right font-black tabular-nums">{team.players.length}</td>
        </tr>
      ))}
      {!teams.length && (
        <tr><td colSpan={4} className="py-6 text-center text-white/60">Waiting for teams to join.</td></tr>
      )}
    </tbody>
  </table>
);

export const LeaderboardPanel = ({
  teams,
  open,
  onToggle,
  title = 'Leaderboard',
}: {
  teams: Team[];
  open: boolean;
  onToggle: () => void;
  title?: string;
}) => {
  return (
    <>
      {!open && <button
        type="button"
        aria-label="Open leaderboard"
        onClick={onToggle}
        className="fixed right-4 top-1/2 -translate-y-1/2 z-40 bg-white/10 hover:bg-white/20 border border-white/10 rounded-full p-3 backdrop-blur-md transition"
      >
        <ChevronLeft className="w-5 h-5" />
      </button>}

      <AnimatePresence>
        {open && (
          <motion.aside
            initial={{ x: 360, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 360, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 260, damping: 28 }}
            className="fixed right-0 top-0 h-full w-[400px] max-w-[95vw] z-30 bg-navy-deep/95 border-l border-white/10 backdrop-blur-xl p-5 flex flex-col gap-4 pointer-events-auto"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Trophy className="w-5 h-5 text-gold" />
                <h3 className="text-sm font-black uppercase tracking-[0.25em]">{title}</h3>
              </div>
              <button type="button" aria-label="Close leaderboard" onClick={onToggle} className="p-2">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto">
              <StandingsTable teams={teams} />
            </div>
          </motion.aside>
        )}
      </AnimatePresence>
    </>
  );
};
