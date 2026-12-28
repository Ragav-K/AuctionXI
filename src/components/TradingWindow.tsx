import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeftRight, Check, CheckCheck, Inbox, LockKeyhole } from 'lucide-react';
import { emitCloseTrading, emitFinishTrading, emitRespondTrade } from '../hooks/useAuctionSocket';
import { roleName } from '../lib/auction';
import { useAuctionStore } from '../store/auctionStore';
import type { Player, Team, TradeOffer } from '../types/auction';
import { Portrait } from './shared';
import { TradeBuilder, ScoreChange, TradeDialog } from './TradeBuilder';

function OfferPlayer({ label, player }: { label: string; player: Player }) {
  return (
    <div className="offer-player">
      <span className="kicker">{label}</span>
      <Portrait player={player} />
      <b>{player.name}</b>
      <small>
        {roleName(player.role)} · {player.points} pts
      </small>
    </div>
  );
}

function OfferRow({ offer, mine }: { offer: TradeOffer; mine: Team }) {
  const { teams, socketConnected } = useAuctionStore();
  const [confirm, setConfirm] = useState(false);
  const incoming = offer.toTeamId === mine.id;
  const other = teams.find((t) => t.id === (incoming ? offer.fromTeamId : offer.toTeamId));
  const give = mine.players.find(
    (p) => p.id === (incoming ? offer.requestedPlayerId : offer.offeredPlayerId)
  );
  const get = other?.players.find(
    (p) => p.id === (incoming ? offer.offeredPlayerId : offer.requestedPlayerId)
  );
  if (!other || !give || !get) return null;
  const pair = (
    <div className="offer-pair">
      <OfferPlayer label="You give" player={give} />
      <ArrowLeftRight className="lime" size={20} />
      <OfferPlayer label="You get" player={get} />
    </div>
  );
  return (
    <article className="offer-row">
      <p>
        <i className="team-color" style={{ backgroundColor: other.color }} />
        {incoming ? 'From' : 'Sent to'} <b>{other.name}</b>
      </p>
      {pair}
      <ScoreChange team={mine} give={give} get={get} />
      {incoming ? (
        <div className="row offer-actions">
          <button
            className="secondary"
            disabled={!socketConnected}
            onClick={() => emitRespondTrade(offer.id, 'decline')}
          >
            Decline
          </button>
          <button className="primary" disabled={!socketConnected} onClick={() => setConfirm(true)}>
            <Check size={17} />
            Accept
          </button>
        </div>
      ) : (
        <div className="row spread offer-actions">
          <small>Awaiting reply</small>
          <button
            className="secondary"
            disabled={!socketConnected}
            onClick={() => emitRespondTrade(offer.id, 'withdraw')}
          >
            Withdraw
          </button>
        </div>
      )}
      {confirm && (
        <TradeDialog title="Accept this trade?" close={() => setConfirm(false)}>
          {pair}
          <ScoreChange team={mine} give={give} get={get} />
          <p className="note">
            Both players switch teams immediately. Your purse stays the same. Other offers for either
            player will expire.
          </p>
          <div className="row offer-actions">
            <button className="secondary" onClick={() => setConfirm(false)}>
              Cancel
            </button>
            <button
              className="primary"
              disabled={!socketConnected}
              onClick={() => {
                emitRespondTrade(offer.id, 'accept');
                setConfirm(false);
              }}
            >
              Confirm trade
            </button>
          </div>
        </TradeDialog>
      )}
    </article>
  );
}

function InboxPanel({ mine }: { mine: Team }) {
  const { tradeOffers, teams } = useAuctionStore();
  const pending = tradeOffers.filter((o) => o.status === 'pending').reverse();
  const incoming = pending.filter((o) => o.toTeamId === mine.id);
  const sent = pending.filter((o) => o.fromTeamId === mine.id);
  const recent = tradeOffers
    .filter((o) => o.status !== 'pending')
    .reverse()
    .slice(0, 5);
  const names = new Map(teams.flatMap((t) => t.players.map((p) => [p.id, p.name] as const)));
  return (
    <section className="card trade-inbox" aria-label="Your offers">
      <h2 aria-live="polite">
        Received <span>{incoming.length}</span>
      </h2>
      {incoming.map((o) => (
        <OfferRow key={o.id} offer={o} mine={mine} />
      ))}
      {!incoming.length && (
        <p className="empty">
          <Inbox size={26} />
          No incoming offers
        </p>
      )}
      <h2 id="sent-offers">
        Sent <span>{sent.length}</span>
      </h2>
      {sent.map((o) => (
        <OfferRow key={o.id} offer={o} mine={mine} />
      ))}
      {!sent.length && <p className="note">No offers awaiting a reply.</p>}
      {recent.length > 0 && (
        <details open>
          <summary>Recent responses</summary>
          {recent.map((o) => (
            <p key={o.id}>
              {names.get(o.offeredPlayerId)} ↔ {names.get(o.requestedPlayerId)} · <b>{o.status}</b>
            </p>
          ))}
        </details>
      )}
    </section>
  );
}

export function TradeHistory() {
  const { trading, teams } = useAuctionStore();
  if (!trading?.offers.length) return null;
  const names = new Map(teams.map((t) => [t.id, t.name]));
  const players = new Map(teams.flatMap((t) => t.players.map((p) => [p.id, p.name] as const)));
  return (
    <section className="card trade-log" aria-live="polite">
      <h2>Completed trades</h2>
      {[...trading.offers].reverse().map((o) => (
        <div key={o.id}>
          <span>
            <small>{names.get(o.fromTeamId)} received</small>
            <b>{players.get(o.requestedPlayerId)}</b>
          </span>
          <ArrowLeftRight className="lime" size={18} />
          <span>
            <small>{names.get(o.toTeamId)} received</small>
            <b>{players.get(o.offeredPlayerId)}</b>
          </span>
        </div>
      ))}
    </section>
  );
}

function FinishButton({ host, remaining }: { host: boolean; remaining: number }) {
  const { socketConnected, auctionSettings } = useAuctionStore();
  const [confirm, setConfirm] = useState(false);
  const next = auctionSettings.rankingMode === 'lineup' ? 'lineup review' : 'the final rankings';
  const label = host ? 'Close trading' : 'Finish trading';
  return (
    <>
      <button className="secondary" disabled={!socketConnected} onClick={() => setConfirm(true)}>
        {host ? <LockKeyhole size={17} /> : <CheckCheck size={19} />} {label}
      </button>
      {confirm && (
        <TradeDialog
          title={host ? 'Close trading for everyone?' : 'Finish trading?'}
          close={() => setConfirm(false)}
        >
          <p>
            {host
              ? 'All pending offers will expire.'
              : 'Your pending offers will expire and you won’t be able to trade again.'}{' '}
            {host || remaining <= 2
              ? 'Everyone will move to ' + next + '.'
              : 'Other teams can continue trading.'}
          </p>
          <div className="row offer-actions">
            <button className="secondary" onClick={() => setConfirm(false)}>
              Cancel
            </button>
            <button
              className="primary"
              disabled={!socketConnected}
              onClick={() => {
                setConfirm(false);
                if (host) emitCloseTrading();
                else emitFinishTrading();
              }}
            >
              {label}
            </button>
          </div>
        </TradeDialog>
      )}
    </>
  );
}

export function TradingWindow() {
  const { user, teams, trading, auctionSettings } = useAuctionStore();
  if (!trading) return null;
  const host = user?.role === 'host';
  const eligible = teams.filter((t) => !t.isEliminated);
  const active = eligible.filter((t) => !trading.finishedTeamIds.includes(t.id));
  const mine = active.find((t) => t.id === user?.teamId);
  const partners = active.filter((t) => t.id !== mine?.id);
  const canTrade = mine && partners.length > 0;
  return (
    <section className="trading">
      <div className="row spread trading-head">
        <div>
          <h1 className="display">Trading window</h1>
          <p className="muted" role="status">
            {active.length} of {eligible.length} teams trading ·{' '}
            {auctionSettings.rankingMode === 'lineup' ? 'Lineup review' : 'Final rankings'} next
          </p>
        </div>
        <div className="row actions">
          {!host && (
            <Link className="text-link" to="/auction/squad">
              Edit lineup
            </Link>
          )}
          {(host || canTrade) && <FinishButton host={host} remaining={active.length} />}
        </div>
      </div>
      <div className="trade-columns">
        <div>
          {canTrade ? (
            <>
              <TradeBuilder mine={mine} partners={partners} />
              <p className="note">
                The other owner must accept. Players take each other’s positions and both teams keep
                their remaining purse.
              </p>
            </>
          ) : (
            <section className="card banner trade-wait">
              <span className="eyebrow">
                <i />
                Trading open
              </span>
              <h2 className="display">
                {host
                  ? 'Teams are trading'
                  : trading.finishedTeamIds.includes(user?.teamId ?? '')
                    ? 'You’re done trading'
                    : 'Watching trades'}
              </h2>
              <p className="muted">
                Trading ends automatically when fewer than two teams are still open to offers.{' '}
                {host && 'You can also close the window for everyone.'}
              </p>
            </section>
          )}
          <TradeHistory />
        </div>
        {canTrade ? (
          <InboxPanel mine={mine} />
        ) : (
          <section className="card trade-log team-progress">
            <h2>Team status</h2>
            {eligible.map((t) => (
              <div key={t.id}>
                <i className="team-color" style={{ backgroundColor: t.color }} />
                <b>{t.name}</b>
                {trading.finishedTeamIds.includes(t.id) ? (
                  <small>Finished</small>
                ) : (
                  <small className="lime">Trading</small>
                )}
              </div>
            ))}
          </section>
        )}
      </div>
    </section>
  );
}
