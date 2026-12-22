import type { Player } from '../types/auction';

export const positions = [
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

export function fitValue(player: Player, index: number) {
  return (player.points ?? 0) * (100 + (player.fit?.[index] ?? 100));
}

// Keep the best assignment for each set of occupied positions. Descending masks
// prevent reusing a player. At most 2^11 states, even with a large bench.
export function bestXI(squad: Player[]): Lineup {
  const size = positions.length;
  const states = 1 << size;
  const scores = new Float64Array(states).fill(-1);
  const choices: Lineup[] = new Array(states);
  scores[0] = 0;
  choices[0] = Array(size).fill(null);
  for (const player of squad) {
    for (let mask = states - 2; mask >= 0; mask--) {
      if (scores[mask] < 0) continue;
      for (let index = 0; index < size; index++) {
        const bit = 1 << index;
        if (mask & bit) continue;
        const target = mask | bit,
          score = scores[mask] + fitValue(player, index);
        if (score > scores[target]) {
          scores[target] = score;
          choices[target] = [...choices[mask]];
          choices[target][index] = player.id;
        }
      }
    }
  }
  // Prefer earlier positions for tied scores (first opener before second).
  // A zero-point player still needs a position when the XI is incomplete.
  const best = Math.max(...scores);
  const required = Math.min(size, squad.length);
  return choices[
    scores.findIndex(
      (score, mask) => score === best && choices[mask].filter(Boolean).length === required
    )
  ];
}
