import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeftRight, ArrowRight, Gavel, LogOut, Search, Shirt, Trophy } from 'lucide-react';
import { useAuctionStore } from '../store/auctionStore';
import { emitFinishAuction, emitFinalizeLineups } from '../hooks/useAuctionSocket';
import { Attribution, Brand, Portrait } from './shared';
import { Lobby, RoomCode } from './Lobby';
import { AccessCode } from './AccessCode';
import { PlayerPool } from './PlayerPool';
import { MySquadCard } from './MySquadCard';
import { LeaderboardPanel } from './LeaderboardPanel';
import { TradingWindow } from './TradingWindow';
import { RoomNotice } from './RoomNotice';
import { BidDock, LiveAuction } from './LiveAuction';
import { money } from '../lib/auction';

function RoundBreak() {
  const { user, lastResolution, status, socketConnected, auctionSettings, trading } = useAuctionStore();
  const result = trading ? null : lastResolution;
  const [confirm, setConfirm] = useState(false);
  const review = status === 'lineup',
    host = user?.role === 'host',
    byXI = auctionSettings.rankingMode === 'lineup';
  const action = review ? 'Lock rankings' : byXI ? 'End bidding' : 'Finish auction';
  return (
    <section className="card banner break">
      <div>
        <div className="eyebrow">
          {trading
            ? 'Trading closed'
            : review
              ? 'Bidding closed'
              : result?.winner
                ? 'Sold'
                : result
                  ? 'Unsold'
                  : 'Between rounds'}
        </div>
        <h1 className="display">
          {review ? 'Final lineup review' : (result?.player.name ?? 'Ready for the next round')}
        </h1>
        {result && (
          <p>
            {review ? result.player.name + ' · ' : ''}
            {result.winner
              ? result.winner.name + ' · ' + money(result.amount ?? 0)
              : 'Returned to the pool'}
          </p>
        )}
        <p className="muted">
          {review
            ? host
              ? 'Locking rankings makes every playing XI and the results final.'
              : 'You can change your playing XI until the auctioneer locks the rankings.'
            : host
              ? 'Choose another player or close bidding.'
              : 'Waiting for the auctioneer to start the next round.'}
        </p>
        <div className="row actions">
          {host && !review ? (
            <Link to="/auction/players" className="primary">
              Choose player <ArrowRight />
            </Link>
          ) : (
            <Link to={host ? '/auction/standings' : '/auction/squad'} className="primary">
              {host ? 'View standings' : 'My squad'} <ArrowRight />
            </Link>
          )}
          {host && (
            <button
              disabled={!socketConnected}
              className="secondary"
              onBlur={() => setConfirm(false)}
              onClick={() => {
                if (!confirm) {
                  setConfirm(true);
                  return;
                }
                if (review) emitFinalizeLineups();
                else emitFinishAuction();
                setConfirm(false);
              }}
            >
              {confirm ? 'Confirm ' + action.toLowerCase() + '?' : action}
            </button>
          )}
        </div>
      </div>
      {result && !review && <Portrait player={result.player} large />}
    </section>
  );
}

export function AuctionRoom() {
  const { tab } = useParams();
  const navigate = useNavigate();
  const {
    status,
    teams,
    user,
    clearState,
    currentPlayer,
    playerPool,
    serverId,
    tradeOffers,
    secretBid,
    hostCode,
    teamCode,
  } = useAuctionStore();
  const host = user?.role === 'host';
  const privateCode = host ? hostCode : teamCode;
  const mine = teams.find((team) => team.id === user?.teamId);
  const finished = status === 'finished',
    trading = status === 'trading',
    review = status === 'lineup';
  const incoming = tradeOffers.filter((o) => o.status === 'pending' && o.toTeamId === mine?.id).length;
  const nav = [
    trading
      ? { path: 'trades', icon: ArrowLeftRight, title: 'Trades' }
      : {
          path: 'live',
          icon: Gavel,
          title: status === 'waiting' ? 'Lobby' : review ? 'Review' : 'Live auction',
        },
    { path: 'players', icon: Search, title: 'Players' },
    ...(host ? [] : [{ path: 'squad', icon: Shirt, title: 'My squad' }]),
    { path: 'standings', icon: Trophy, title: 'Standings' },
  ];
  const last = useRef<{ status: string; player?: string; secret?: string }>({ status: 'idle' });
  useEffect(() => {
    const prev = last.current;
    last.current = { status, player: currentPlayer?.id, secret: secretBid?.id };
    const changed = status !== prev.status;
    if (trading && (changed || !nav.some((n) => n.path === tab)))
      navigate('/auction/trades', { replace: true });
    else if ((finished && changed && tab !== 'squad') || !nav.some((n) => n.path === tab))
      navigate(finished ? '/auction/standings' : '/auction/live', { replace: true });
    else if (
      (secretBid &&
        secretBid.id !== prev.secret &&
        secretBid.eligibleTeamIds.includes(mine?.id ?? '')) ||
      (review && changed && tab !== 'squad') ||
      (currentPlayer && prev.player !== currentPlayer.id && prev.status !== 'idle' && tab === 'players')
    ) {
      navigate('/auction/live', { replace: true });
    }
  }, [status, currentPlayer?.id, secretBid?.id, mine?.id, tab, host, navigate]);

  const live =
    status === 'waiting' ? (
      <Lobby />
    ) : trading ? (
      <TradingWindow />
    ) : finished ? (
      <LeaderboardPanel />
    ) : currentPlayer ? (
      <LiveAuction />
    ) : status === 'idle' ? null : (
      <RoundBreak />
    );
  return (
    <div className="room">
      <header className="mast">
        <div className="wrap mast-inner">
          <Brand room />
          <nav className="tabs" aria-label="Room">
            {nav
              .filter((n) => !finished || n.path !== 'live')
              .map(({ path, title, icon: Icon }) => (
                <NavLink key={path} to={'/auction/' + path}>
                  <Icon size={19} />
                  {title}
                  {path === 'trades' && incoming > 0 && <span className="inbox-count">{incoming}</span>}
                </NavLink>
              ))}
          </nav>
          <div className="row room-tools">
            {currentPlayer ? (
              <span className="eyebrow">
                <i />
                Live
              </span>
            ) : (
              serverId && <RoomCode />
            )}
            {privateCode && user && (
              <AccessCode code={privateCode} name={host ? user.name : user.teamName} host={host} />
            )}
            <button
              className="icon-btn"
              aria-label="Exit room"
              title="Exit room"
              onClick={() => {
                clearState(true);
                navigate('/', { replace: true });
              }}
            >
              <LogOut size={19} />
            </button>
          </div>
        </div>
      </header>
      <main className="wrap room-body">
        <RoomNotice />
        {trading && tab !== 'trades' && (
          <Link to="/auction/trades" className="review-link">
            Trading window{' '}
            {incoming > 0 && '· ' + incoming + (incoming === 1 ? ' new offer' : ' new offers')}
            <ArrowRight size={16} />
          </Link>
        )}
        {tab !== 'live' && currentPlayer && <BidDock />}
        {review && tab !== 'live' && (
          <Link to="/auction/live" className="review-link">
            {host ? 'Final lineup review · Lock rankings' : 'Return to lineup review'}{' '}
            <ArrowRight size={16} />
          </Link>
        )}
        {tab === 'players' ? (
          <PlayerPool pool={playerPool} />
        ) : tab === 'standings' ? (
          <LeaderboardPanel />
        ) : tab === 'squad' ? (
          mine && (
            <>
              <div className="row spread squad-heading">
                <h1 className="display">My squad</h1>
                <b className="lime">{money(mine.budget)} left</b>
              </div>
              {finished && (
                <Link className="review-link" to="/auction/standings">
                  View results <ArrowRight size={16} />
                </Link>
              )}
              <MySquadCard team={mine} />
            </>
          )
        ) : (
          live
        )}
      </main>
      <Attribution />
    </div>
  );
}
