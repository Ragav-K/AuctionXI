import type { AuctionSettings, Player, Team } from '../types/auction';
import { playerBlock } from './auction';
import { fitIndex } from '../../server/services/standings.js';

export function playerHint(player: Player) {
  const hints: string[] = [];
  if (player.bowlingStyle) hints.push(player.bowlingStyle);
  if (player.role !== 'Bowler' && player.fit?.length) {
    const fit = player.fit;
    const best = fit.indexOf(Math.max(...fit));
    let label = 'Lower order';
    if (best < 2) label = 'Opener';
    else if (best <= 4) {
      let start = best, end = best;
      while (start > 2 && fit[start - 1] >= 85) start--;
      while (end < 4 && fit[end + 1] >= 85) end++;
      const down = ['First', 'Second', 'Third'];
      label = start === end ? down[start - 2] + ' down' : down[start - 2] + ' to ' + down[end - 2].toLowerCase() + ' down';
      if (best >= 3) label = 'Middle order · ' + label;
    } else if (best <= 6) label = 'Finisher';
    hints.push(label + (player.stats?.battingInnings ? '' : ' (role estimate)'));
  }
  return hints.join(' · ');
}

// Compare legal demand first, then use the room's trained rating and the
// best remaining batting position on each interested team to break close calls.
export function suggestPlayer(pool: Player[], teams: Team[], settings: AuctionSettings) {
  let pick: { player: Player; count: number; score: number; base: number } | undefined;
  const available = teams.filter(t => !t.isEliminated && t.budget >= 0.11 && t.players.length < settings.playersPerTeam);
  if (!available.length) return;
  for (const player of pool) {
    if (player.status === 'sold') continue;
    let count = 0, demand = 0, fit = 0, base = 100;
    for (const team of available) {
      if (playerBlock(player, team, settings)) continue;
      count++;
      base = Math.min(base, Math.round(team.budget * 100) - 10);
      const remaining = settings.playersPerTeam - team.players.length;
      const keeper = player.role === 'Wicketkeeper-Batsman' && !team.wicketkeepersCount;
      demand += 1 + (keeper ? 1 : 0.5) / remaining;
      const slots = team.lineup;
      let best = 0;
      slots?.forEach((id, i) => {
        if (!id) best = Math.max(best, player.fit?.[fitIndex(i, slots.length)] ?? 0);
      });
      fit += best;
    }
    if (!count) continue;
    const score = demand * (0.6 + 0.3 * (player.points ?? 0) / 100 + 0.1 * fit / count / 100);
    if (!pick || score > pick.score) pick = { player, count, score, base: base / 100 };
  }
  return pick;
}
