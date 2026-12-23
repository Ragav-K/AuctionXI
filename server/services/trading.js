import { updateTeamMetrics } from './standings.js';

export const MAX_PENDING_TRADES = 10;

// Incoming players inherit the outgoing player's batting position or bench
// place. Preview the exact scores without mutating either team's lineup.
export const projectTrade = (team, outgoingPlayerId, incomingPlayer) => updateTeamMetrics({
  players: team.players.map((player) => player.id === outgoingPlayerId ? incomingPlayer : player),
  lineup: team.lineup?.map((id) => id === outgoingPlayerId ? incomingPlayer.id : id),
});

const projectedError = (team, outgoing, incoming, rules) => {
  const projected = projectTrade(team, outgoing.id, incoming);
  const { players } = projected;
  if (players.length !== (rules.playersPerTeam ?? rules.maxPlayers)) {
    return 'Both teams need full squads to trade';
  }
  if (new Set(players.map((player) => player.id)).size !== players.length) {
    return 'A player cannot appear twice in a squad';
  }
  const slots = rules.roleRules ?? rules.rosterRequirements;
  if (!projected.wicketkeepersCount) return `${team.name} must keep a wicketkeeper`;
  if (!slots || ['batsmen', 'bowlers', 'allRounders'].some((key) => projected[`${key}Count`] !== slots[key])) {
    return `This trade would change the required roles for ${team.name}`;
  }
  if (projected.foreignCount > (rules.maxForeignPlayers ?? rules.maxForeign)) {
    return `This trade would exceed the overseas limit for ${team.name}`;
  }
  return null;
};

export const tradeError = (fromTeam, toTeam, offeredPlayerId, requestedPlayerId, rules) => {
  if (!fromTeam || !toTeam || fromTeam.id === toTeam.id) return 'Choose another team to trade with';
  if (fromTeam.isEliminated || toTeam.isEliminated) return 'Eliminated teams cannot trade';
  const offered = fromTeam.players.find((player) => player.id === offeredPlayerId);
  const requested = toTeam.players.find((player) => player.id === requestedPlayerId);
  if (!offered || !requested || offered.id === requested.id) {
    return 'Choose one player from each team’s current squad';
  }
  return projectedError(fromTeam, offered, requested, rules)
    ?? projectedError(toTeam, requested, offered, rules);
};
