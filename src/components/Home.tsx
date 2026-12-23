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
              <strong>AI Peak ratings</strong>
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
      'The host can search the full IPL player pool, select a player and set a base price. The first wicketkeeper has a dedicated slot. Additional keepers fill batting slots.',
    ],
    [
      Radio,
      'Bid live',
      'Raise by 10, 25 or 50 lakhs. At 10% of the starting budget, each eligible team gets one private bid or can pass. The highest bid wins after everyone replies or 30 seconds pass. The first submission wins a tie. If nobody raises, the public bid stands.',
    ],
    [
      Sparkles,
      'AI Peak ratings',
      'A machine learning model trained on IPL Player of the Match awards evaluates each appearance. Every player earns points out of 100 for their strongest match. Open a profile to see the figures.',
    ],
    [
      Users,
      'Arrange your XI',
      'Use My squad to move a purchase to any position, even with an incomplete squad. Selecting an occupied slot swaps the players. New purchases take the first open slot, then join the reserves.',
    ],
    [
      ArrowLeftRight,
      'Trade players',
      'Once all squads are full, choose a team and propose a one-for-one swap. Both squads must still meet the role and overseas limits. Acceptance swaps the players instantly and keeps both purses unchanged. Choose Finish trading to opt out.',
    ],
    [
      Trophy,
      'Decide the winner',
      'Total points adds every player’s AI Peak. AI Playing XI counts only the eleven starters. Each earns half their rating plus the other half scaled by position fit. Teams with the same score share a rank. Everyone tied for first wins. You can edit your XI during trading and review. Once rankings are locked, all lineups are final.',
    ],
  ] as const;
  return (
    <>
      <PublicHeader />
      <main className="wrap pad">
        <h1 className="display">How to play</h1>
        <section className="card instructions">
          {steps.map(([Icon, title, body], i) => (
            <article key={title} id={i === 3 ? 'ratings' : undefined}>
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
