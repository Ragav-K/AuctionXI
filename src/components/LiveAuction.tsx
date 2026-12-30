import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Gavel, LockKeyhole, TimerOff, ArrowRight } from 'lucide-react';
import { emitBid, emitSecretBid, emitSellPlayer, emitUnsoldPlayer } from '../hooks/useAuctionSocket';
import { useAuctionStore } from '../store/auctionStore';
import { money, roleName, raise, playerBlock } from '../lib/auction';
import { Portrait, PlayerHint, PeakBadge, PlayerEvidence } from './shared';

function Countdown() {
  const { timer, auctionSettings, secretBid } = useAuctionStore();
  if (!auctionSettings.autoTimer && !secretBid)
    return (
      <span className="manual">
        <TimerOff size={16} /> Manual
      </span>
    );
  return (
    <div
      className={'clock' + (timer <= 5 ? ' urgent' : '')}
      style={{ background: 'conic-gradient(currentColor ' + timer * (secretBid?.tieBreak ? 24 : 12) + 'deg, #273447 0)' }}
    >
      <span>
        {timer}
        <small>sec</small>
      </span>
    </div>
  );
}

function SecretBidding() {
  const {
    secretBid,
    secretResponse,
    currentPlayer,
    currentBid,
    highestBidder,
    user,
    teams,
    timer,
    socketConnected,
  } = useAuctionStore();
  const [entry, setEntry] = useState('');
  if (!secretBid || !currentPlayer) return null;
  const mine = teams.find((team) => team.id === user?.teamId);
  const leading = mine && highestBidder?.id === mine.id;
  const min = raise(currentBid, 1);
  const amount = Number(entry);
  const disabled = !socketConnected || timer <= 0;
  const canBid = mine && secretBid.eligibleTeamIds.includes(mine.id);
  const valid = /^\d+(\.\d{1,2})?$/.test(entry) && amount >= min && mine && amount <= mine.budget;
  const submit = (value: number | null) => emitSecretBid(currentPlayer.id, secretBid.id, value);
  return (
    <div className="sealed">
      <span className="eyebrow">
        <LockKeyhole size={15} /> {secretBid.tieBreak ? 'Secret tie-break · 15s' : 'Secret bidding'}
      </span>
      <p className="sealed-price">
        {secretBid.tieBreak ? 'Tied highest bid' : highestBidder ? 'Last public bid' : 'Base price'} <b>{money(currentBid)}</b>
      </p>
      {leading && <p className="note">Your public bid stands even if you pass.</p>}
      {secretResponse ? (
        <div role="status" className="bid-info">
          {secretResponse.amount === null
            ? 'You passed'
            : 'Bid locked · ' + money(secretResponse.amount)}
        </div>
      ) : canBid ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (valid && !disabled) submit(amount);
          }}
        >
          <label className="field">
            <span>Your private bid (Cr) · Min {money(min)}</span>
            <input
              type="number"
              inputMode="decimal"
              autoComplete="off"
              required
              min={min}
              max={mine.budget}
              step="0.01"
              placeholder={min.toFixed(2)}
              disabled={disabled}
              value={entry}
              onChange={(e) => setEntry(e.target.value)}
            />
          </label>
          {entry && !valid && (
            <p className="note warn">
              Enter {money(min)} to {money(mine.budget)} with up to two decimals.
            </p>
          )}
          <div className="row">
            <button className="secondary" type="button" disabled={disabled} onClick={() => submit(null)}>
              Pass
            </button>
            <button className="primary" disabled={disabled || !valid}>
              Lock bid
            </button>
          </div>
        </form>
      ) : (
        <div className="bid-info">
          {user?.role === 'host' ? 'Waiting for sealed bids' : 'Your team cannot raise this bid'}
        </div>
      )}
      <p className="note" role="status">
        {secretBid.responseCount} of {secretBid.eligibleTeamIds.length} teams responded
      </p>
      <p className="note">
        {secretBid.tieBreak
          ? 'Only tied leaders can raise. Another tie repeats the round. If nobody raises, a draw decides at the tied price.'
          : 'Highest bid wins. Tied leaders get 15 seconds to bid above the tied price.'}
      </p>
    </div>
  );
}

function BidButtons({ small = false }: { small?: boolean }) {
  const {
    teams,
    user,
    currentPlayer,
    highestBidder,
    bidHistory,
    currentBid,
    auctionSettings,
    socketConnected,
    timer,
  } = useAuctionStore();
  const mine = teams.find((t) => t.id === user?.teamId);
  const [increment, setIncrement] = useState(10);
  if (!currentPlayer) return null;
  const disabled = !socketConnected || (auctionSettings.autoTimer && timer <= 0);
  if (user?.role === 'host')
    return small ? (
      <Link className="primary" to="/auction/live">
        Manage <ArrowRight size={16} />
      </Link>
    ) : (
      <button
        className="primary full"
        disabled={disabled}
        onClick={() =>
          highestBidder
            ? emitSellPlayer(currentPlayer.id, bidHistory[0]?.id)
            : emitUnsoldPlayer(currentPlayer.id)
        }
      >
        <Gavel />
        {highestBidder ? 'Sell for ' + money(currentBid) : 'Mark unsold'}
      </button>
    );
  if (!mine) return null;
  const reason =
    highestBidder?.id === mine.id
      ? 'You’re leading'
      : playerBlock(currentPlayer, mine, auctionSettings) ||
        (raise(currentBid, 10) > mine.budget ? 'Insufficient purse' : null);
  const amount = raise(currentBid, small || raise(currentBid, increment) > mine.budget ? 10 : increment);
  if (reason) return <div className="bid-info">{reason}</div>;
  return (
    <div className="bid-buttons">
      {!small && (
        <div className="segments">
          {[10, 25, 50].map((inc) => (
            <button
              key={inc}
              disabled={raise(currentBid, inc) > mine.budget}
              aria-pressed={amount === raise(currentBid, inc)}
              onClick={() => setIncrement(inc)}
            >
              + ₹{inc}L
            </button>
          ))}
        </div>
      )}
      <button
        className="primary full"
        disabled={disabled}
        onClick={() => emitBid(amount, currentPlayer.id)}
      >
        {!small && <Gavel />}Bid {money(amount)}
      </button>
    </div>
  );
}

export function BidDock() {
  const { currentPlayer, highestBidder, currentBid, timer, auctionSettings, secretBid } =
    useAuctionStore();
  if (!currentPlayer) return null;
  return (
    <div className="dock row">
      <Portrait player={currentPlayer} />
      <Link to="/auction/live" className="player-name">
        <b>{currentPlayer.name}</b>
        <small>
          {money(currentBid)} · {secretBid?.tieBreak ? 'Tied bid' : highestBidder?.name || 'Base price'}
        </small>
      </Link>
      {(auctionSettings.autoTimer || secretBid) && <b className="lime">{timer}s</b>}
      {secretBid ? (
        <Link className="primary" to="/auction/live">
          Secret bids <ArrowRight size={16} />
        </Link>
      ) : (
        <BidButtons small />
      )}
    </div>
  );
}

export function LiveAuction() {
  const {
    currentPlayer: player,
    basePrice,
    currentBid,
    highestBidder,
    bidHistory,
    user,
    teams,
    secretBid,
    auctionSettings,
  } = useAuctionStore();
  const mine = teams.find((t) => t.id === user?.teamId);
  const budget = auctionSettings.budget || auctionSettings.totalBudget;
  const threshold = Math.ceil(Math.round(budget * 100) / 10) / 100;
  if (!player) return null;
  return (
    <>
      <section className={'live-stage card' + (secretBid ? ' secret-round' : '')}>
        <div className="spotlight">
          <Portrait player={player} large />
          <div className="live-name">
            <PeakBadge player={player} />
            <h1 className="display">{player.name}</h1>
            <PlayerHint player={player} />
            <span>
              {roleName(player.role)} · {player.country || (player.isForeign ? 'Overseas' : 'India')}
            </span>
          </div>
        </div>
        <div className="bidding">
          <Countdown />
          {secretBid ? (
            <SecretBidding key={secretBid.id} />
          ) : (
            <>
              <span className="kicker">{highestBidder ? 'Current bid' : 'Base price'}</span>
              <div className="price" aria-live="polite">
                ₹{currentBid.toFixed(2)} <small>Cr</small>
              </div>
              <div className="leading row">
                {highestBidder ? (
                  <>
                    <i className="team-color" style={{ backgroundColor: highestBidder.color }} />
                    {highestBidder.name} leads
                  </>
                ) : (
                  'Waiting for the first bid'
                )}
              </div>
              <BidButtons key={player.id} />
              {auctionSettings.secretBidding !== false && threshold > 0 && <p className="note">Secret bidding starts at {money(threshold)}.</p>}
            </>
          )}
          <div className="bid-meta row spread">
            <span>Base {money(basePrice)}</span>
            {mine ? (
              <Link to="/auction/squad">Purse {money(mine.budget)} →</Link>
            ) : (
              <span>Auctioneer</span>
            )}
          </div>
        </div>
      </section>
      <div className="card recent">
        <span className="kicker">{secretBid ? 'Public bids' : 'Recent bids'}</span>
        {bidHistory.length ? (
          bidHistory.map((b) => (
            <span key={b.id}>
              <i
                className="team-color"
                style={{ backgroundColor: teams.find((t) => t.name === b.teamName)?.color }}
              />
              {b.teamName}
              <b>{money(b.amount)}</b>
            </span>
          ))
        ) : (
          <span>No bids yet</span>
        )}
      </div>
      <section className="card live-details">
        <PlayerEvidence player={player} />
      </section>
    </>
  );
}
