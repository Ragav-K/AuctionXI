export const LINEUP_SIZE = 11;

// Preserve the two openers and distribute the other slots over the IPL batting order.
export const fitIndex = (index, size) => index < 2 ? index :
  size === 3 ? 10 : 2 + Math.round((index - 2) * 8 / (size - 3));

export const lineupError = (players, lineup, size = LINEUP_SIZE) => {
  if (!Array.isArray(lineup) || lineup.length !== size) {
    return 'Choose exactly ' + size + ' positions';
  }
  const remaining = new Set(players.map((player) => player.id));
  for (const id of lineup) {
    if (id !== null && !remaining.delete(id)) {
      return 'Use each player from your own squad at most once';
    }
  }
  if (players.length - remaining.size !== Math.min(players.length, size)) {
    return 'Fill all available positions before saving the lineup';
  }
  return null;
};

// Preserve manual positions across sales and reconnects. A purchase takes
// the first vacancy, then joins the reserves once the XI is full.
const updateLineup = (team, size) => {
  const unassigned = new Map(team.players.map((player) => [player.id, player]));
  const starters = Array.from({ length: size }, (_, index) => {
    const id = team.lineup?.[index];
    const player = unassigned.get(id);
    unassigned.delete(id);
    return player;
  });
  const reserves = unassigned.values();
  let weighted = 0;
  const lineup = starters.map((starter, index) => {
    const player = starter ?? reserves.next().value;
    if (!player) return null;
    // Earn half the peak plus the other half scaled by fit. Older profiles
    // have no fit data, so their peak counts in full in any position.
    weighted += (player.points ?? 0) * (100 + (player.fit?.[fitIndex(index, size)] ?? 100));
    return player.id;
  });
  if (team.lineup?.length !== size || lineup.some((id, index) => id !== team.lineup[index])) {
    team.lineup = lineup;
  }
  // Round once for the entire XI. One weighted unit is half a hundredth.
  team.lineupPoints = Math.round(weighted / 2) / 100;
};

// The first wicketkeeper has its own squad slot; extra keepers count as batsmen.
export const isWicketkeeper = (player) =>
  player.role === 'Wicketkeeper-Batsman' || player.role === 'Wicketkeeper';

export const roleKey = (player) => {
  if (player.role === 'Batsman' || isWicketkeeper(player)) return 'batsmen';
  if (player.role === 'Bowler') return 'bowlers';
  if (player.role === 'All-rounder') return 'allRounders';
  return null;
};

export const updateTeamMetrics = (team, rules = {}, size = team.lineup?.length || LINEUP_SIZE) => {
  const totals = {
    batsmenCount: 0,
    bowlersCount: 0,
    allRoundersCount: 0,
    wicketkeepersCount: 0,
    foreignCount: 0,
    totalPoints: 0,
  };
  for (const player of team.players) {
    const role = roleKey(player);
    if (role) totals[`${role}Count`] += 1;
    if (player.isForeign) totals.foreignCount += 1;
    if (isWicketkeeper(player)) totals.wicketkeepersCount += 1;
    totals.totalPoints += player.points ?? 0;
  }
  totals.batsmenCount -= Math.min(totals.wicketkeepersCount, 1);
  updateLineup(team, size);
  // Preserve eliminations in older rooms. New bids cannot exceed a role cap.
  team.isEliminated = Boolean(team.isEliminated) ||
    totals.batsmenCount > rules.batsmen ||
    totals.bowlersCount > rules.bowlers ||
    totals.allRoundersCount > rules.allRounders;
  return Object.assign(team, totals);
};

export const updateAllTeamMetrics = (server) => {
  const rules = server.auctionRules?.roleRules ?? server.auctionSettings?.roleRules;
  server.teams.forEach((team) => updateTeamMetrics(team, rules, server.auctionSettings?.lineupSize));
  return server;
};

// Apply competition ranks (1, 1, 3) to ordered scores, including older room snapshots.
export const assignPlaces = (ordered, score) => {
  let rank = 0;
  return ordered.map((team, index) => {
    const previous = ordered[index - 1];
    if (!previous || Boolean(previous.isEliminated) !== Boolean(team.isEliminated) ||
        (previous[score] ?? 0) !== (team[score] ?? 0)) {
      rank = index + 1;
    }
    return { ...team, rank };
  });
};

export const rankedTeams = (server) => {
  const { teams } = updateAllTeamMetrics(server);
  const score = server.auctionSettings?.rankingMode === 'lineup' ? 'lineupPoints' : 'totalPoints';
  const ordered = [...teams].sort((left, right) =>
    Number(left.isEliminated) - Number(right.isEliminated) ||
    right[score] - left[score] ||
    left.name.localeCompare(right.name, 'en', { sensitivity: 'base' }) ||
    left.id.localeCompare(right.id, 'en'));
  return assignPlaces(ordered, score);
};
