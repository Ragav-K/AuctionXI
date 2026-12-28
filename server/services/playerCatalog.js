import { readFile } from 'node:fs/promises';
import { LINEUP_SIZE } from './standings.js';

export const playerRoles = ['Batsman', 'Wicketkeeper-Batsman', 'Bowler', 'All-rounder'];

let catalog;
let overallCatalog;

// Compare output within each role and discount tiny samples in the rate component.
const careerRatings = (players) => {
  const scores = new Map();
  for (const group of Object.values(groupByRole(players))) {
    const totals = group.map(({ stats }) => stats.runs + 22 * stats.wickets);
    const rates = totals.map((total, i) => total / (group[i].stats.matches + 10));
    const percentile = (values, value) =>
      values.filter((x) => x < value).length / Math.max(1, values.length - 1);
    group.forEach((p, i) => scores.set(p.id, Math.round(
      60 * percentile(totals, totals[i]) + 40 * percentile(rates, rates[i])
    )));
  }
  return players.map((p) => ({ ...p, points: scores.get(p.id) }))
    .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, 'en'));
};

// Keep one read-only catalogue per process. The auction document only stores
// the current player and completed purchases, never a copy of every profile.
export const loadPlayers = async () => {
  if (catalog) return catalog;
  const players = JSON.parse(await readFile(new URL('../data/players.json', import.meta.url), 'utf8'));
  if (!Array.isArray(players) || !players.length) throw new Error('No IPL players found');
  const ids = new Set();
  for (const player of players) {
    if (!player.id || ids.has(player.id) || !player.name || !playerRoles.includes(player.role) ||
        typeof player.isForeign !== 'boolean' || !Number.isInteger(player.points) ||
        player.points < 0 || player.points > 100 ||
        !Array.isArray(player.fit) || player.fit.length !== LINEUP_SIZE ||
        player.fit.some((fit) => !Number.isInteger(fit) || fit < 0 || fit > 100)) {
      throw new Error(`Invalid or duplicate IPL player: ${player.name ?? player.id}`);
    }
    ids.add(player.id);
    player.status = 'available';
    player.basePrice ??= 1;
  }
  catalog = players.sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, 'en'));
  return catalog;
};

export const roomPlayers = async (server) => {
  // Existing rooms have room-specific UUIDs, ratings and a frozen draw.
  // Preserve those identities so the same player cannot be bought twice.
  const players = server.playerPool?.length ? server.playerPool :
    server.auctionSettings?.pointsMode === 'overall'
      ? (overallCatalog ??= careerRatings(await loadPlayers()))
      : await loadPlayers();
  const sold = new Map();
  for (const team of server.teams) {
    for (const player of team.players) sold.set(player.id, player);
  }
  return players.map((player) => sold.get(player.id) ?? player);
};

export const groupByRole = (players) => {
  const grouped = Object.fromEntries(playerRoles.map((role) => [role, []]));
  for (const player of players) grouped[player.role].push(player);
  return grouped;
};
