import { fitIndex } from '../../server/services/standings.js';
import type { Player } from '../types/auction';

const labels = [
  'Opener',
  'Opener',
  'One down',
  'Two down',
  'Middle order',
  'Middle order',
  'Finisher',
  'Lower order',
  'Lower order',
  'Tail',
  'Tail',
];
export type Lineup = (string | null)[];

export function place(lineup: Lineup, playerId: string, index: number) {
  const next = [...lineup];
  const prev = next.indexOf(playerId);
  if (prev >= 0) next[prev] = next[index];
  next[index] = playerId;
  return next;
}

export function fitValue(player: Player, index: number, size = labels.length) {
  return (player.points ?? 0) * (100 + (player.fit?.[fitIndex(index, size)] ?? 100));
}


export const positionLabels = (size: number) =>
  Array.from({ length: size }, (_, i) => labels[fitIndex(i, size)]);

// Hungarian assignment with empty positions allowed. Minimize negative points
// in polynomial time so auto-pick also works for squads larger than 31.
export function bestXI(squad: Player[], size = labels.length): Lineup {
  const rows = squad.length;
  const cols = Math.max(size, rows);
  const u = Array(rows + 1).fill(0);
  const v = Array(cols + 1).fill(0);
  const assigned = Array(cols + 1).fill(0);
  const previous = Array(cols + 1).fill(0);
  for (let i = 1; i <= rows; i++) {
    assigned[0] = i;
    let j = 0;
    const slack = Array(cols + 1).fill(Infinity);
    const used = Array(cols + 1).fill(false);
    do {
      used[j] = true;
      const row = assigned[j];
      let delta = Infinity, next = 0;
      for (let k = 1; k <= cols; k++) {
        if (used[k]) continue;
        const cost = k > size ? 0 : -fitValue(squad[row - 1], k - 1, size);
        const reduced = cost - u[row] - v[k];
        if (reduced < slack[k]) {
          slack[k] = reduced;
          previous[k] = j;
        }
        if (slack[k] < delta) {
          delta = slack[k];
          next = k;
        }
      }
      for (let k = 0; k <= cols; k++) {
        if (used[k]) {
          u[assigned[k]] += delta;
          v[k] -= delta;
        } else slack[k] -= delta;
      }
      j = next;
    } while (assigned[j]);
    do {
      const prev = previous[j];
      assigned[j] = assigned[prev];
      j = prev;
    } while (j);
  }
  return assigned.slice(1, size + 1).map((row) => squad[row - 1]?.id ?? null);
}
