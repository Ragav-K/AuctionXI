import { money, roleName } from '../lib/auction';
import { teamReport } from '../lib/report';
import type { AuctionSettings, LeaderboardEntry } from '../types/auction';
import { Portrait } from './shared';

export function TeamReport({ team, ranked, settings }: {
  team: LeaderboardEntry;
  ranked: LeaderboardEntry[];
  settings: AuctionSettings;
}) {
  const { result, score, roles, review, top, lineup } = teamReport(team, ranked, settings);
  return (
    <section className="team-report" aria-label={team.name + ' report card'}>
      <header>
        <div>
          <span className="eyebrow">Final report card · {settings.pointsMode === 'overall' ? 'Overall IPL' : 'Best match'}</span>
          <h3>{team.name}</h3>
          <p>{result}</p>
        </div>
        <div>
          <strong className="lime">{score} pts</strong>
          <p>{money(team.budget)} left</p>
        </div>
      </header>
      {top && <div className="report-body">
        <div>
          <h4>{lineup ? 'Position-adjusted points' : 'Points by role'}</h4>
          {roles.map(({ role, points, count }) => (
            <div className="report-role" key={role}>
              <span>{roleName(role)} × {count}</span>
              <meter min={0} max={score || 1} value={points} aria-label={roleName(role)} />
              <b>{points}</b>
            </div>
          ))}
        </div>
        <div>
          <div className="row">
            <Portrait player={top.player} />
            <div>
              <h4>Top contributor</h4>
              <b>{top.player.name} · {Number(top.value.toFixed(2))} pts</b>
            </div>
          </div>
          <h4>Squad review</h4>
          <p>{review}</p>
        </div>
      </div>}
    </section>
  );
}
