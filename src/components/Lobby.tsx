import { useState } from 'react';
import { Check, Copy, ArrowRight, Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuctionStore } from '../store/auctionStore';
import { money } from '../lib/auction';
import { RemoveTeamButton } from './RemoveTeamButton';

export function RoomCode() {
  const code = useAuctionStore((s) => s.serverId);
  const [msg, setMsg] = useState('');
  return (
    <button
      className="room-code"
      aria-label={'Copy room code ' + code}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(code!);
          setMsg('Copied');
        } catch {
          setMsg('Copy manually');
        }
        setTimeout(() => setMsg(''), 2200);
      }}
    >
      <span>{msg || 'Room'}</span>
      {code}
      {msg === 'Copied' ? <Check size={15} /> : <Copy size={15} />}
    </button>
  );
}

export function Lobby() {
  const { user, teams, auctionSettings: settings, serverId, socketConnected } = useAuctionStore();
  const host = user?.role === 'host';
  return (
    <div className="lobby">
      <section className="card banner">
        <div className="eyebrow">
          <i />
          Waiting for teams
        </div>
        <h1 className="display">{settings.serverName || 'Auction lobby'}</h1>
        <p className="muted">
          {host
            ? 'Share this code with team owners. Joining closes with the first round.'
            : 'The auctioneer will open bidding when everyone is ready.'}
        </p>
        <div className="row actions">
          <RoomCode />
          {host && teams.length > 0 && socketConnected ? (
            <Link className="primary" to="/auction/players">
              Choose player <ArrowRight />
            </Link>
          ) : (
            <Link className="secondary" to="/auction/players">
              Browse players <ArrowRight />
            </Link>
          )}
        </div>
      </section>
      <aside className="card squad-info">
        <div className="row">
          <Users size={20} className="lime" />
          <h2>Teams</h2>
        </div>
        <p className="muted">
          {teams.length}
          {!settings.noTeamLimit ? ' / ' + settings.teamCount : ''}{' '}
          {teams.length === 1 && settings.noTeamLimit ? 'team' : 'teams'} joined
          {settings.noTeamLimit ? ' · no limit' : ''}
        </p>
        {teams.map((t) => (
          <div key={t.id} className="lobby-team row">
            <i className="team-color" style={{ backgroundColor: t.color }} />
            <span className="player-name">
              <b>{t.name}</b>
              <small>
                {t.owner}
                {user?.teamId === t.id ? ' · You' : ''}
              </small>
            </span>
            <RemoveTeamButton teamId={t.id} teamName={t.name} />
          </div>
        ))}
        {!teams.length && <p className="empty">Join with code {serverId}</p>}
      </aside>
      <section className="card info-strip">
        <span>
          Team budget<b>{money(settings.budget ?? 0)}</b>
        </span>
        <span>
          Squad size<b>{settings.playersPerTeam} players</b>
        </span>
        <span>
          Overseas<b>Up to {settings.maxForeignPlayers}</b>
        </span>
        <span>
          Player points<b>{settings.pointsMode === 'overall' ? 'Overall IPL' : 'Best match'}</b>
        </span>
        <span>Player hints<b>{settings.playerHints === false ? 'Off' : 'On'}</b></span>
        <span>Secret bidding<b>{settings.secretBidding === false ? 'Off' : 'On'}</b></span>
        <span>Ranked by<b>{settings.rankingMode === 'lineup' ? 'Lineup fit' : 'Total points'}</b>
        </span>
      </section>
    </div>
  );
}
