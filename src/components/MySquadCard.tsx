import { fitIndex } from '../../server/services/standings.js';
import { LockKeyhole, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuctionStore } from '../store/auctionStore';
import { emitSetLineup } from '../hooks/useAuctionSocket';
import { roleName, money } from '../lib/auction';
import { positionLabels, place, bestXI, fitValue } from '../lib/lineup';
import { Portrait } from './shared';
import type { Team, Player } from '../types/auction';

export function MySquadCard({ team }: { team: Team }) {
  const { auctionSettings: settings, user, status, socketConnected } = useAuctionStore();
  const { players } = team;
  const positions = positionLabels(team.lineup?.length ?? settings.playersPerTeam);
  const lineup = team.lineup ?? positions.map((_, index) => players[index]?.id ?? null);
  const starters = lineup.map((id) => players.find((p) => p.id === id));
  const bench = players.filter((player) => !lineup.includes(player.id));
  const locked = status === 'finished';
  const canEdit = !locked && user?.role === 'participant' && user.teamId === team.id;
  const rules = settings.rosterRequirements;
  const lineupMode = settings.rankingMode === 'lineup';
  function row(player: Player | undefined, index: number) {
    const reserve = index < 0;
    const fit = player?.fit?.[fitIndex(index, lineup.length)];
    return (
      <li key={reserve ? player!.id : index} className={'slot' + (!player ? ' vacant' : '')}>
        <span className="slot-num">{reserve ? 'R' : String(index + 1).padStart(2, '0')}</span>
        {player ? <Portrait player={player} /> : <span className="portrait" />}
        <span className="player-name">
          <b>{player?.name ?? positions[index]}</b>
          <small>
            {player ? roleName(player.role) + ' · ' + money(player.soldPrice ?? 0) : 'Open slot'}
          </small>
        </span>
        {player && (
          <>
            <span className="fit">
              <b>{player.points} pts</b>
              {fit != null && (
                <small
                  className={fit >= 85 ? 'lime' : ''}
                  title={(fitValue(player, index, lineup.length) / 200).toFixed(2) + ' lineup pts'}
                >
                  {fit}% fit
                </small>
              )}
            </span>
            {canEdit && (
              <select
                aria-label={'Position for ' + player.name}
                value={index}
                disabled={!socketConnected}
                onChange={(e) => emitSetLineup(place(lineup, player.id, Number(e.target.value)), lineup)}
              >
                {reserve && (
                  <option value={-1} disabled>
                    Reserve
                  </option>
                )}
                {positions.map((label, i) => (
                  <option key={i} value={i}>
                    {i + 1} · {label} {player.fit ? '(' + player.fit[fitIndex(i, lineup.length)] + '%)' : ''}{' '}
                    {starters[i] && i !== index ? '↔ ' + starters[i]!.name : ''}
                  </option>
                ))}
              </select>
            )}
          </>
        )}
      </li>
    );
  }
  return (
    <div className="squad-layout">
      <section className="card xi">
        <div className="section-head row spread">
          <h2>Lineup · {lineup.length} positions</h2>
          {canEdit && players.length > 0 ? (
            <button
              className="text-link"
              disabled={!socketConnected}
              onClick={() => emitSetLineup(bestXI(players, lineup.length), lineup)}
            >
              <Sparkles size={16} /> Auto-pick
            </button>
          ) : locked ? (
            <span className="row muted">
              <LockKeyhole size={16} /> Lineup locked
            </span>
          ) : null}
        </div>
        {canEdit && players.length > 0 && (
          <p className="note">
            Select a position to move or swap a player. Changes save automatically. Auto-pick sets the
            highest scoring lineup.
          </p>
        )}
        {!players.length && (
          <p className="note">
            No players bought yet.{' '}
            {canEdit && (
              <Link className="lime" to="/auction/live">
                Back to auction
              </Link>
            )}
          </p>
        )}
        <ol>{starters.map(row)}</ol>
        {!!bench.length && (
          <>
            <h3 className="section-head">Reserves</h3>
            <ul>{bench.map((p) => row(p, -1))}</ul>
          </>
        )}
      </section>
      <aside className="card squad-info">
        <span className="kicker">Squad summary</span>
        <h2>{team.name}</h2>
        <div className="metrics">
          <div>
            <small>Total points</small>
            <b className={!lineupMode ? 'lime' : ''}>{team.totalPoints}</b>
          </div>
          <div>
            <small>Lineup score</small>
            <b className={lineupMode ? 'lime' : ''}>{team.lineupPoints ?? 0}</b>
          </div>
          <div>
            <small>Purse</small>
            <b>{money(team.budget)}</b>
          </div>
        </div>
        {[
          ['Players', players.length, settings.playersPerTeam],
          ['Wicketkeeper', Math.min(1, team.wicketkeepersCount ?? 0), 1],
          ['Batsmen', team.batsmenCount, rules.batsmen],
          ['Bowlers', team.bowlersCount, rules.bowlers],
          ['All-rounders', team.allRoundersCount, rules.allRounders],
          ['Overseas', team.foreignCount, settings.maxForeignPlayers],
        ].map(([label, count, max]) => (
          <div key={label} className="row spread count">
            <span>{label}</span>
            <b>
              {count} / {max}
            </b>
          </div>
        ))}
        <p className="note">
          Extra keepers fill batting slots.{' '}
          {lineupMode ? 'Ranked by Lineup score.' : 'Ranked by total points.'}
        </p>
        <details>
          <summary>How position fit works</summary>
          <p>
            Fit estimates where a player bats best using IPL batting history and role. Players without a
            batting innings use their role. A starter earns half their rating plus the other half scaled
            by fit. Positions scale to the squad size.
          </p>
        </details>
      </aside>
    </div>
  );
}
