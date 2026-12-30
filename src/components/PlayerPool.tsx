import { suggestPlayer } from '../lib/scouting';
import { memo, useDeferredValue, useEffect, useMemo, useRef, useState, startTransition } from 'react';
import { ArrowRight, ChevronRight, Search, Sparkles, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import catalogUrl from '../../server/data/players.json?url';
import { roles, roleName, filterPlayers, money, playerBlock, raise } from '../lib/auction';
import type { Player, PlayerRole } from '../types/auction';
import { useAuctionStore } from '../store/auctionStore';
import { emitInitAuction } from '../hooks/useAuctionSocket';
import { Attribution, PlayerEvidence, PlayerHeader, Portrait, PublicHeader } from './shared';

// The public directory is served by Vite, including when no auction server is running.
export function PublicPlayers() {
  const [pool, setPool] = useState<Player[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch(catalogUrl, { signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then(setPool)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, []);
  return (
    <>
      <PublicHeader />
      <main className="wrap pad">
        {failed ? (
          <p role="alert">
            Could not load the player pool. <button onClick={() => location.reload()}>Retry</button>
          </p>
        ) : (
          <PlayerPool pool={pool} isPublic />
        )}
      </main>
      <Attribution />
    </>
  );
}

function Offer({ player }: { player: Player }) {
  const { teams, auctionSettings, socketConnected, roomError } = useAuctionStore();
  const [base, setBase] = useState('1');
  const amount = Number(base);
  const valid = Number.isFinite(amount) && amount >= 0.01 && Number(amount.toFixed(2)) === amount;
  const legalTeams = teams.filter((t) => !playerBlock(player, t, auctionSettings));
  const eligible = legalTeams.filter((t) => t.budget >= raise(amount, 10));
  const reason = !socketConnected
    ? 'Reconnecting…'
    : !teams.length
      ? 'Wait for a team to join.'
      : !legalTeams.length
        ? 'No team has an eligible slot for this player.'
        : !valid
          ? 'Minimum 0.01 Cr, up to two decimals.'
          : !eligible.length
            ? 'Lower the price so a team can afford the first bid.'
            : null;
  return (
    <form
      className="offer"
      onSubmit={(e) => {
        e.preventDefault();
        if (!reason) emitInitAuction(player.id, amount);
      }}
    >
      <label className="field">
        <span>Base price (Cr)</span>
        <input
          type="number"
          inputMode="decimal"
          required
          min="0.01"
          step="0.01"
          value={base}
          onChange={(e) => {
            setBase(e.target.value);
            useAuctionStore.getState().setRoomError(null);
          }}
        />
      </label>
      <button className="primary" disabled={!!reason}>
        Start bidding <ArrowRight />
      </button>
      <small className={reason ? 'warn' : ''}>
        {reason ||
          'First bid from ' +
            money(raise(amount, 10)) +
            ' · ' +
            eligible.length +
            ' eligible ' +
            (eligible.length === 1 ? 'team' : 'teams')}
      </small>
      {roomError && <p role="alert">{roomError}</p>}
    </form>
  );
}

function Profile({
  player,
  isPublic,
  onClose,
}: {
  player: Player;
  isPublic: boolean;
  onClose: () => void;
}) {
  const { status, currentPlayer, user } = useAuctionStore();
  return (
    <div className="card profile">
      <button className="icon-btn close-profile" onClick={onClose} aria-label="Close player details">
        <X />
      </button>
      <PlayerHeader player={player} />
      <div className="profile-body">
        {player.status === 'sold' ? (
          <p className="sold-label">
            Current team · {player.currentTeam} · Bought for {money(player.soldPrice ?? 0)}
          </p>
        ) : isPublic ? (
          <Link className="primary full" to="/create">
            Create auction <ArrowRight />
          </Link>
        ) : currentPlayer ? (
          <Link className="primary full" to="/auction/live">
            Go to live auction <ArrowRight />
          </Link>
        ) : user?.role === 'host' && (status === 'waiting' || status === 'live') ? (
          <Offer key={player.id} player={player} />
        ) : null}
        <PlayerEvidence player={player} />
      </div>
    </div>
  );
}

const PlayerRow = memo(function PlayerRow({
  player,
  selected,
  pick,
}: {
  player: Player;
  selected: boolean;
  pick: (id: string) => void;
}) {
  return (
    <button
      className="player-row"
      aria-label={
        player.name +
        ', ' +
        roleName(player.role) +
        ', ' +
        player.points +
        ' points' +
        (player.status === 'sold' ? ', sold' : '')
      }
      aria-pressed={selected}
      onClick={() => pick(player.id)}
    >
      <Portrait player={player} />
      <span className="player-name">
        <b>{player.name}</b>
        <small>
          {roleName(player.role)} · {player.country || (player.isForeign ? 'Overseas' : 'India')}
        </small>
      </span>
      {player.status === 'sold' && <span className="sold">Sold</span>}
      <span className="pool-points">{player.points}</span>
      <ChevronRight size={16} />
    </button>
  );
});

// Render the first screen promptly on phones. Every match is mounted automatically,
// independent of scrolling, and search always covers the entire catalogue.
const PlayerRows = memo(function PlayerRows({
  players,
  selected,
  pick,
}: {
  players: Player[];
  selected?: string;
  pick: (id: string) => void;
}) {
  const [count, setCount] = useState(48);
  useEffect(() => {
    if (count >= players.length) return;
    const frame = requestAnimationFrame(() => startTransition(() => setCount((n) => n + 96)));
    return () => cancelAnimationFrame(frame);
  }, [players.length, count]);
  return players
    .slice(0, count)
    .map((p) => <PlayerRow key={p.id} player={p} selected={selected === p.id} pick={pick} />);
});

export const PlayerPool = memo(function PlayerPool({
  pool,
  isPublic = false,
}: {
  pool: Player[];
  isPublic?: boolean;
}) {
  const [role, setRole] = useState<PlayerRole | ''>('');
  const [query, setQuery] = useState('');
  const [available, setAvailable] = useState(false);
  const [id, setId] = useState('');
  const [mobile, setMobile] = useState(() => window.matchMedia('(max-width: 800px)').matches);
  const list = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useDeferredValue(query);
  const poolView = useMemo(
    () => filterPlayers(pool, role, search, available),
    [pool, role, search, available]
  );
  const teams = useAuctionStore(s => s.teams);
  const settings = useAuctionStore(s => s.auctionSettings);
  const canSuggest = useAuctionStore(s => s.user?.role === 'host' && !s.currentPlayer &&
    (s.status === 'live' || s.status === 'waiting'));
  const pick = useMemo(() => !isPublic && canSuggest ? suggestPlayer(poolView, teams, settings) : undefined,
    [isPublic, canSuggest, poolView, teams, settings]);
  const selected = poolView.find((p) => p.id === id) ?? (mobile ? undefined : poolView[0]);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 800px)');
    const sync = () => setMobile(media.matches);
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);
  useEffect(() => {
    list.current?.scrollTo({ top: 0 });
    setId('');
  }, [query, role, available]);
  useEffect(() => {
    if (mobile && selected) dialog.current?.showModal();
    else dialog.current?.close();
  }, [mobile, selected]);
  useEffect(() => {
    useAuctionStore.getState().setRoomError(null);
  }, [id]);

  const detail = selected && <Profile player={selected} onClose={() => setId('')} isPublic={isPublic} />;
  return (
    <div className="pool-layout">
      <section className="directory">
        <div className="pool-head">
          <h1 className="display">Player pool</h1>
          <label className="search">
            <Search size={19} />
            <input
              type="search"
              placeholder="Search players"
              aria-label="Search players"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </div>
        <div className="filters" role="group" aria-label="Filter by role">
          <button onClick={() => setRole('')} aria-pressed={!role}>
            All
          </button>
          {Object.entries(roles).map(([key, label]) => (
            <button key={key} onClick={() => setRole(key as PlayerRole)} aria-pressed={role === key}>
              {label}
            </button>
          ))}
        </div>
        {pick && (
          <button type="button" className="scout-pick" onClick={() => setId(pick.player.id)}>
            <Sparkles size={19} />
            <span>
              <small>AI suggestion · {roleName(pick.player.role)}</small>
              <b>{pick.player.name} · {pick.player.points} pts</b>
              <small>{pick.count} {pick.count === 1 ? 'team has a slot and can bid' : 'teams have slots and can bid'} at a {money(pick.base)} base</small>
            </span>
            <ChevronRight size={18} />
          </button>
        )}
        <div className="list-heading">
          <span aria-live="polite">
            {poolView.length} {poolView.length === 1 ? 'player' : 'players'}
          </span>
          {!isPublic && (
            <label>
              <input
                type="checkbox"
                checked={available}
                onChange={(e) => setAvailable(e.target.checked)}
              />
              Available only
            </label>
          )}
          <span>Points</span>
        </div>
        <div className="player-list" ref={list}>
          <PlayerRows players={poolView} selected={selected?.id} pick={setId} />
          {!poolView.length && (
            <p className="empty">
              {pool.length ? 'No players match these filters.' : 'Loading players…'}
            </p>
          )}
        </div>
      </section>
      {mobile ? (
        <dialog className="sheet" ref={dialog} aria-label="Player details" onClose={() => setId('')}>
          {detail}
        </dialog>
      ) : (
        <aside>{detail}</aside>
      )}
    </div>
  );
});
