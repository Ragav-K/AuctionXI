import { playerHint } from '../lib/scouting';
import { useAuctionStore } from '../store/auctionStore';
import { useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { ArrowLeft, ArrowUpRight, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { initials, roleName } from '../lib/auction';
import type { Player, PeakMatch } from '../types/auction';

export function Brand({ room = false }: { room?: boolean }) {
  const content = (
    <>
      <img src="/mark.svg" width="44" height="35" alt="" />
      Auction<span>XI</span>
    </>
  );
  return room ? (
    <span className="brand">{content}</span>
  ) : (
    <Link to="/" className="brand" aria-label="AuctionXI home">
      {content}
    </Link>
  );
}

export function PublicHeader() {
  return (
    <header className="mast">
      <div className="wrap mast-inner">
        <Brand />
        <nav className="public-links" aria-label="Explore">
          <Link to="/players">Players</Link>
          <Link to="/rules" className="desktop-link">
            How to play
          </Link>
          <Link to="/join" className="secondary">
            Join room <ArrowUpRight size={17} />
          </Link>
        </nav>
      </div>
    </header>
  );
}

export function FormPage({
  title,
  subtitle,
  children,
  back,
  wide,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  back?: () => void;
  wide?: boolean;
}) {
  return (
    <main className="entry">
      <div className={'entry-inner' + (wide ? ' wide' : '')}>
        <div className="row spread">
          <Brand />
          {back ? (
            <button className="back" onClick={back}>
              <ArrowLeft /> Back
            </button>
          ) : (
            <Link className="back" to="/">
              <ArrowLeft />
              Home
            </Link>
          )}
        </div>
        <section className="card form-card">
          <div className="form-intro">
            <h1 className="display">{title}</h1>
            <p className="muted">{subtitle}</p>
          </div>
          {children}
        </section>
      </div>
    </main>
  );
}

export function Field({ label, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input {...props} />
    </label>
  );
}

// Optional local replacements work in the directory, live auction and older squads.
const localPortraits = import.meta.glob<string>('../portraits/*.{webp,jpg,jpeg,png}', {
  eager: true,
  query: '?url',
  import: 'default',
});
const portraitById = new Map(
  Object.entries(localPortraits).map(([path, url]) => [path.split('/').pop()!.split('.')[0], url])
);

export function Portrait({ player, large = false }: { player: Player; large?: boolean }) {
  const [broken, setBroken] = useState('');
  const src = portraitById.get(player.id) || player.image;
  return (
    <span className={large ? 'portrait large' : 'portrait'}>
      {src && broken !== src ? (
        <img
          key={src}
          src={src}
          alt={player.name}
          onError={() => setBroken(src)}
          loading={large ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
        />
      ) : (
        <span className="initials" aria-label={player.name}>
          {initials(player.name)}
        </span>
      )}
    </span>
  );
}

export function PeakBadge({ player }: { player: Player }) {
  const overall = useAuctionStore((s) => s.auctionSettings.pointsMode === 'overall');
  return (
    <div className="score">
      <span>
        <Sparkles size={16} strokeWidth={2.5} /> {overall ? 'Overall IPL' : 'AI Peak'} <strong>{player.points ?? '–'}</strong>
      </span>
    </div>
  );
}

export function peakLine(peak: PeakMatch) {
  const parts = [];
  if (peak.balls || peak.runs) parts.push(peak.runs + ' runs (' + peak.balls + ')');
  if (peak.ballsBowled || peak.wickets) parts.push(peak.wickets + '/' + peak.runsConceded + ' bowling');
  if (peak.catches) parts.push(peak.catches + (peak.catches === 1 ? ' catch' : ' catches'));
  if (peak.stumpings) parts.push(peak.stumpings + (peak.stumpings === 1 ? ' stumping' : ' stumpings'));
  if (peak.runOuts) parts.push(peak.runOuts + (peak.runOuts === 1 ? ' run out' : ' run outs'));
  return parts.join(' · ') || 'No individual figures recorded';
}

export function PlayerEvidence({ player }: { player: Player }) {
  const overall = useAuctionStore((s) => s.auctionSettings.pointsMode === 'overall');
  const { peak, stats } = player;
  return (
    <div className="evidence">
      {peak && (
        <div>
          <div className="row spread">
            <span className="kicker">Peak performance</span>
            <span className="date">
              {new Date(peak.date + 'T00:00:00Z').toLocaleDateString('en-GB', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
                timeZone: 'UTC',
              })}
            </span>
          </div>
          <strong>{peakLine(peak)}</strong>
          <p className="muted">
            {peak.team} vs {peak.opponent}
          </p>
          {peak.playerOfMatch && <span className="award">Player of the Match</span>}
        </div>
      )}
      {stats && (
        <div className="metrics">
          {[
            ['Matches', stats.matches],
            ['Runs', stats.runs],
            ['Wickets', stats.wickets],
          ].map(([label, value]) => (
            <div key={label}>
              <small>{label}</small>
              <b>{value ?? '–'}</b>
            </div>
          ))}
        </div>
      )}
      <details>
        <summary>{overall ? 'How overall points work' : 'How AI Peak works'}</summary>
        {overall ? (
          <p>AI scores each match using batting, economy, wickets and fielding. Within each role, 55% comes from total impact rank and 45% from impact per match rank. Ten extra matches in the denominator temper small samples.</p>
        ) : (
        <p>
          Our model learns from IPL Player of the Match awards. It scores each appearance using batting,
          bowling and fielding figures. The highest match rating sets the player’s points out of 100.
        </p>)}
      </details>
    </div>
  );
}

export function PlayerHint({ player }: { player: Player }) {
  const enabled = useAuctionStore(s => s.auctionSettings.playerHints !== false);
  const hint = enabled && playerHint(player);
  return hint ? <div className="scout-hint">{hint}</div> : null;
}

export function PlayerHeader({ player }: { player: Player }) {
  return (
    <div className="profile-head">
      <Portrait player={player} large />
      <div>
        <PeakBadge player={player} />
        <h2 className="display">{player.name}</h2>
        <PlayerHint player={player} />
        <span>
          {roleName(player.role)} · {player.country || (player.isForeign ? 'Overseas' : 'India')}
        </span>
      </div>
    </div>
  );
}

export function Attribution() {
  return (
    <footer className="credit">
      Match data from{' '}
      <a href="https://cricsheet.org/" target="_blank" rel="noreferrer">
        Cricsheet
      </a>{' '}
      ·{' '}
      <a href="https://opendatacommons.org/licenses/by/1-0/" target="_blank" rel="noreferrer">
        ODC-By 1.0
      </a>
    </footer>
  );
}
