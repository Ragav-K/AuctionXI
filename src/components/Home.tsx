import { Link } from 'react-router-dom';
import {
  ArrowRight,
  ChevronRight,
  CirclePlay,
  Gavel,
  KeyRound,
  Users,
  Trophy,
  Sparkles,
  Radio,
  ArrowLeftRight,
} from 'lucide-react';
import { Attribution, PublicHeader } from './shared';
import { useAuctionStore } from '../store/auctionStore';

export function Home() {
  const { recentRoom, resumeRoom, roomError } = useAuctionStore();
  return (
    <>
      <PublicHeader />
      <main>
        <section className="cover">
          <div className="wrap cover-inner">
            <div className="eyebrow">
              <i /> Multiplayer cricket auction
            </div>
            <h1 className="display">
              Build your
              <br />
              <em>dream XI.</em>
            </h1>
            <p>
              Outbid your friends for IPL legends. Every player brings their best match to your squad.
            </p>
            <div className="row actions">
              <Link className="primary" to="/create">
                <Gavel />
                Create auction
              </Link>
              <Link className="secondary" to="/join">
                <Users />
                Join auction
              </Link>
            </div>
            <Link className="text-link resume" to="/continue">
              <KeyRound size={18} /> Continue auction <ArrowRight size={17} />
            </Link>
            {roomError && <p role="alert">{roomError}</p>}
            {recentRoom && (
              <button className="text-link resume" onClick={resumeRoom}>
                Return to room {recentRoom.serverId} <ArrowRight />
              </button>
            )}
          </div>
        </section>
        <div className="wrap feature-strip">
          <Link to="/players">
            <Users />
            <span>
              <strong>Player pool</strong>
              <small>IPL 2008–2026</small>
            </span>
            <ChevronRight />
          </Link>
          <Link to="/rules#ratings">
            <Sparkles />
            <span>
              <strong>IPL player ratings</strong>
              <small>Explore the scoring</small>
            </span>
            <ChevronRight />
          </Link>
          <Link to="/rules">
            <CirclePlay />
            <span>
              <strong>How to play</strong>
              <small>Auction rules</small>
            </span>
            <ChevronRight />
          </Link>
        </div>
      </main>
      <Attribution />
    </>
  );
}

export function Rules() {
  const steps = [
    [
      Users,
      'Create a room',
      'One person hosts. Pick a budget, team count and squad size, then share the six-character room code. Join from separate tabs or devices to manage teams.',
    ],
    [
      Gavel,
      'Choose a player',
      'The host can search or review an AI pick based on open slots, budgets and player ratings. Only the host starts bidding. Optional player hints show bowling style and estimated batting positions. The first wicketkeeper has a dedicated slot. Additional keepers fill batting slots.',
    ],
    [
      Radio,
      'Bid live',
      'Raise by 10, 25 or 50 lakhs. With secret bidding off, bids stay public. If enabled, reaching 10% of the starting purse opens a 30-second private round, even with manual timing. Each eligible team can raise or pass. If nobody raises, the public bid stands.',
    ],
    [
      Radio,
      'Secret bid ties',
      'The highest bid wins. If teams tie for the highest bid, only those teams get 15 seconds to bid at least ₹1 lakh more or pass. Each new tie repeats this step. If nobody raises, a random draw among the tied leaders decides who pays the tied price. Rounds close early when everyone responds.',
    ],
    [
      Sparkles,
      'IPL player ratings',
      'The host picks Best IPL match for the highest AI-rated performance or Overall IPL for career impact. AI considers runs, scoring pace, wickets, economy and fielding. Overall compares role peers by total impact (55%) and adjusted impact per match (45%). Both scales run to 100.',
    ],
    [
      Users,
      'Arrange your lineup',
      'Use My squad to move a purchase to any position, even with an incomplete squad. Selecting an occupied slot swaps the players. New purchases take the first open slot, with one slot per squad member, whether you have 7, 11, 15 or another size.',
    ],
    [
      ArrowLeftRight,
      'Trade players',
      'Once all squads are full, choose a team and propose a one-for-one swap. Both squads must still meet the role and overseas limits. Acceptance swaps the players instantly and keeps both purses unchanged. Choose Finish trading to opt out.',
    ],
    [
      Trophy,
      'Decide the winner',
      'Total points adds all player ratings. Lineup fit scores every position in the squad. Each player earns half their rating plus the other half scaled by position fit. Teams with the same score share a rank. Everyone tied for first wins. You can edit your lineup during trading and review. Once rankings are locked, all lineups are final.',
    ],
  ] as const;
  return (
    <>
      <PublicHeader />
      <main className="wrap pad">
        <h1 className="display">How to play</h1>
        <section className="card instructions">
          {steps.map(([Icon, title, body], i) => (
            <article key={title} id={i === 4 ? 'ratings' : undefined}>
              <Icon />
              <div>
                <h2>{title}</h2>
                <p>{body}</p>
              </div>
            </article>
          ))}
        </section>
        <Link to="/create" className="primary">
          Create auction <ArrowRight />
        </Link>
      </main>
      <Attribution />
    </>
  );
}
