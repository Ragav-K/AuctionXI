import type { Player, PlayerRole, Team, AuctionSettings, LeaderboardEntry } from '../types/auction';
import { assignPlaces } from '../../server/services/standings.js';

export const roles: Record<PlayerRole, string> = {
  Batsman: 'Batsmen',
  'Wicketkeeper-Batsman': 'Wicketkeepers',
  Bowler: 'Bowlers',
  'All-rounder': 'All-rounders',
};
export const roleName = (role: PlayerRole) => (role === 'Wicketkeeper-Batsman' ? 'Wicketkeeper' : role);
export const money = (n: number) => '₹' + n.toFixed(2) + ' Cr';
export const raise = (n: number, lakhs: number) => (Math.round(n * 100) + lakhs) / 100;
export const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase();

export function playerBlock(player: Player, team: Team, rules: AuctionSettings): string | null {
  const limits = rules.roleRules ?? rules.rosterRequirements;
  if (team.isEliminated) return 'Your team is out of the auction.';
  if (team.players.length >= rules.playersPerTeam) return 'Your squad is full.';
  if (player.isForeign && (team.foreignCount ?? 0) >= rules.maxForeignPlayers)
    return 'Your overseas slots are full.';
  const needsKeeper = !team.wicketkeepersCount;
  const batSlots = limits.batsmen - (team.batsmenCount ?? 0);
  const isKeeper = player.role === 'Wicketkeeper-Batsman';
  if (needsKeeper && !isKeeper && team.players.length === rules.playersPerTeam - 1) {
    return 'Reserve your last slot for a wicketkeeper.';
  }
  if (player.role === 'Bowler' && (team.bowlersCount ?? 0) >= limits.bowlers)
    return 'Your bowling slots are full.';
  if (player.role === 'All-rounder' && (team.allRoundersCount ?? 0) >= limits.allRounders)
    return 'Your all-rounder slots are full.';
  if ((player.role === 'Batsman' || (isKeeper && !needsKeeper)) && batSlots <= 0)
    return 'Your batting slots are full.';
  return null;
}

const fold = (value: string) =>
  value
    .normalize('NFKD')
    .replace(/[\u0300-\u036F]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
export function filterPlayers(pool: Player[], role: PlayerRole | '', query: string, available: boolean) {
  const search = fold(query);
  return pool
    .filter(
      (p) =>
        (!role || p.role === role) &&
        (!available || p.status !== 'sold') &&
        (!search || fold(p.name).includes(search))
    )
    .sort((a, b) => (b.points ?? 0) - (a.points ?? 0) || a.name.localeCompare(b.name));
}

export function orderedTeams(teams: Team[], score: 'totalPoints' | 'lineupPoints' = 'totalPoints') {
  return [...teams].sort((a, b) => {
    if (a.rank && b.rank) return a.rank - b.rank;
    return (
      Number(Boolean(a.isEliminated)) - Number(Boolean(b.isEliminated)) ||
      (b[score] ?? 0) - (a[score] ?? 0) ||
      a.name.localeCompare(b.name)
    );
  });
}

export function standingsFor(teams: Team[], mode: AuctionSettings['rankingMode']) {
  const score = mode === 'lineup' ? 'lineupPoints' : 'totalPoints';
  const ranked: LeaderboardEntry[] = assignPlaces(orderedTeams(teams, score), score);
  const winners = ranked.filter(
    (team) => team.rank === 1 && team.players.length > 0 && !team.isEliminated
  );
  return { ranked, winners };
}
