import { useState } from 'react';
import { ChevronDown, Trophy } from 'lucide-react';
import { useAuctionStore } from '../store/auctionStore';
import { money, standingsFor } from '../lib/auction';
import { MySquadCard } from './MySquadCard';
import { TeamReport } from './TeamReport';
import { RemoveTeamButton } from './RemoveTeamButton';
import { Portrait } from './shared';
import { TradeHistory } from './TradingWindow';

export function LeaderboardPanel() {
  const { teams, user, auctionSettings: settings, status, secretBid } = useAuctionStore();
  const [open, setOpen] = useState('');
  const final = status === 'finished',
    xi = settings.rankingMode === 'lineup';
  const { ranked, winners } = standingsFor(teams, settings.rankingMode);
  const joint = winners.length > 1;
  const canRemove = !secretBid && user?.role === 'host' && (status === 'live' || status === 'waiting');
  return (
    <section className="standings">
      <div className="row spread">
        <h1 className="display">{final ? 'Final rankings' : 'Standings'}</h1>
        <span className="tag">{xi ? 'Lineup fit' : 'Total points'}</span>
      </div>
      {final && !winners.length && (
        <p className="empty">
          {ranked.some((t) => t.players.length)
            ? 'No eligible winner.'
            : 'No players sold. No winner this time.'}
        </p>
      )}
      {final && winners.length > 0 && (
        <section className={'card banner champions' + (joint ? ' joint' : '')}>
          {joint && (
            <h2 className="eyebrow">
              <Trophy />
              Joint winners
            </h2>
          )}
          <div className="winner-grid">
            {winners.map((winner) => (
              <div key={winner.id} className="winner">
                <div>
                  {!joint && (
                    <div className="eyebrow">
                      <Trophy />
                      Auction champion
                    </div>
                  )}
                  <h2 className="display">{winner.name}</h2>
                  <p>
                    <b className="lime">{xi ? winner.lineupPoints : winner.totalPoints}</b>{' '}
                    {xi ? 'Lineup score' : 'points'} · {winner.players.length}{' '}
                    {winner.players.length === 1 ? 'player' : 'players'}
                    {winner.owner !== winner.name && ' · ' + winner.owner}
                  </p>
                </div>
                <div className="stars">
                  {winner.players
                    .filter((p) => !xi || winner.lineup?.includes(p.id))
                    .sort((a, b) => (b.points ?? 0) - (a.points ?? 0))
                    .slice(0, 3)
                    .map((p) => (
                      <div key={p.id}>
                        <Portrait player={p} large />
                        <b>{p.name}</b>
                      </div>
                    ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
      <p className="muted">
        {xi
          ? final
            ? 'Lineups and rankings are locked.'
            : 'Lineup scores and rankings update whenever owners change their lineup.'
          : 'Total points add up each player’s rating.'}{' '}
        Select a team to see its {final ? 'report card and squad' : 'squad'}.
      </p>
      <div className={'card table' + (canRemove ? ' removable' : '') + (xi ? ' by-xi' : '')}>
        <div className="team-row heading">
          <span>#</span>
          <span>Team</span>
          <span className="optional">Squad</span>
          <span className="optional">Purse left</span>
          <span>Total pts</span>
          {xi && <span>Lineup score</span>}
        </div>
        {ranked.map((team) => (
          <article
            key={team.id}
            className={
              team.rank === 1 && team.players.length > 0 && !team.isEliminated ? 'leader' : undefined
            }
          >
            <div className="team-controls">
              <button
                className="team-row"
                aria-expanded={open === team.id}
                onClick={() => setOpen(open === team.id ? '' : team.id)}
              >
                <b className="rank">{team.rank}</b>
                <span className="row">
                  <i className="team-color" style={{ backgroundColor: team.color }} />
                  <span className="player-name">
                    <b>
                      {team.name}
                      {user?.teamId === team.id ? ' (you)' : ''}
                    </b>
                    <small>
                      {team.owner}
                      {team.isEliminated ? ' · Out' : ''}
                    </small>
                  </span>
                </span>
                <span className="optional">
                  {team.players.length} / {settings.playersPerTeam}
                </span>
                <span className="optional">{money(team.budget)}</span>
                <b className={xi ? '' : 'lime'}>{team.totalPoints ?? 0}</b>
                {xi && <b className="lime">{team.lineupPoints ?? 0}</b>}
                <ChevronDown size={16} />
              </button>
              <RemoveTeamButton teamId={team.id} teamName={team.name} />
            </div>
            {open === team.id && (
              <>
                {final && <TeamReport team={team} ranked={ranked} settings={settings} />}
                <MySquadCard team={team} />
              </>
            )}
          </article>
        ))}
        {!teams.length && <p className="empty">No teams in this room.</p>}
      </div>
      <TradeHistory />
    </section>
  );
}
