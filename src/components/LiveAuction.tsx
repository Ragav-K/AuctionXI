import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Gavel, TimerOff, ArrowRight } from 'lucide-react';
import { emitBid, emitSellPlayer, emitUnsoldPlayer } from '../hooks/useAuctionSocket';
import { useAuctionStore } from '../store/auctionStore';
import { money, roleName, raise, playerBlock } from '../lib/auction';
import { Portrait, PeakBadge, PlayerEvidence } from './shared';

function Countdown() {
  const { timer, auctionSettings } = useAuctionStore();
  if (!auctionSettings.autoTimer)
    return (
      <span className="manual">
        <TimerOff size={16} /> Manual
      </span>
    );
  return (
    <div
      className={'clock' + (timer <= 5 ? ' urgent' : '')}
      style={{ background: 'conic-gradient(currentColor ' + timer * 12 + 'deg, #273447 0)' }}
    >
      <span>
        {timer}
        <small>sec</small>
      </span>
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
  const { currentPlayer, highestBidder, currentBid, timer, auctionSettings } = useAuctionStore();
  if (!currentPlayer) return null;
  return (
    <div className="dock row">
      <Portrait player={currentPlayer} />
      <Link to="/auction/live" className="player-name">
        <b>{currentPlayer.name}</b>
        <small>
          {money(currentBid)} · {highestBidder?.name || 'Base price'}
        </small>
      </Link>
      {auctionSettings.autoTimer && <b className="lime">{timer}s</b>}
      <BidButtons small />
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
  } = useAuctionStore();
  const mine = teams.find((t) => t.id === user?.teamId);
  if (!player) return null;
  return (
    <>
      <section className="live-stage card">
        <div className="spotlight">
          <Portrait player={player} large />
          <div className="live-name">
            <PeakBadge player={player} />
            <h1 className="display">{player.name}</h1>
            <span>
              {roleName(player.role)} · {player.country || (player.isForeign ? 'Overseas' : 'India')}
            </span>
          </div>
        </div>
        <div className="bidding">
          <Countdown />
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
        <span className="kicker">Recent bids</span>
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
