import { bestXI, fitValue } from './lineup';
import type { AuctionSettings, LeaderboardEntry, Player } from '../types/auction';

const round = (n: number) => Math.round(n * 100) / 100;

export function teamReport(team: LeaderboardEntry, ranked: LeaderboardEntry[], settings: AuctionSettings) {
  const lineup = settings.rankingMode === 'lineup';
  const key = lineup ? 'lineupPoints' : 'totalPoints';
  const score = team[key] ?? 0;
  const eligible = ranked.filter(t => !t.isEliminated && t.players.length);
  const tied = eligible.filter(t => t.rank === team.rank).length > 1;
  const next = eligible.filter(t => t.rank < team.rank).at(-1);
  const gap = next ? round((next[key] ?? 0) - score) : 0;
  const result = team.isEliminated ? 'Eliminated from the rankings.'
    : !team.players.length ? 'No players acquired. No points earned.'
    : team.rank === 1 ? (tied ? 'Joint winner' : 'Winner') +
      (eligible.some(t => t.rank > 1)
        ? ' · ' + round(score - (eligible.find(t => t.rank > 1)![key] ?? 0)) + ' clear of the next rank'
        : '')
    : (tied ? 'Shared rank' : 'Rank') + ' ' + team.rank + ' · ' + gap + ' points behind the next rank';

  const order = team.lineup ?? [];
  const contribution = (player: Player, slots = order) => {
    if (!lineup) return player.points ?? 0;
    const index = slots.indexOf(player.id);
    return index < 0 ? 0 : fitValue(player, index, slots.length) / 200;
  };
  const sorted = team.players.map(player => ({ player, value: contribution(player) }))
    .sort((a, b) => b.value - a.value);
  const roles = [...new Set(team.players.map(p => p.role))].map(role => {
    const group = sorted.filter(entry => entry.player.role === role);
    return { role, count: group.length, points: round(group.reduce((sum, e) => sum + e.value, 0)) };
  }).sort((a, b) => b.points - a.points);

  const missing = settings.playersPerTeam - team.players.length;
  let review = missing > 0 ? missing + (missing === 1 ? ' squad slot went' : ' squad slots went') +
    ' unfilled.' : '';
  if (lineup && order.length && sorted.length) {
    const optimal = bestXI(team.players, order.length);
    const best = round(team.players.reduce((sum, p) => sum + contribution(p, optimal), 0));
    const gain = round(best - score);
    const move = sorted.find(({ player }) => contribution(player, optimal) > contribution(player));
    const advice = gain > 0 && move
      ? 'The best order would add ' + gain + ' points, with ' + move.player.name +
        ' at No. ' + (optimal.indexOf(move.player.id) + 1) + '.'
      : 'This order earned the maximum possible score for these players.';
    review = [review, advice].filter(Boolean).join(' ');
  } else if (!review && sorted.length) {
    const low = sorted[sorted.length - 1];
    review = low.value === sorted[0].value ? 'Every player contributed equally.'
      : low.player.name + ' contributed the fewest points (' + low.value + '). Changing the order would not affect this score.';
  }
  return { result, score, roles, review, top: sorted[0], lineup };
}
