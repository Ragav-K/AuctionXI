import { useState, type FormEvent } from 'react';
import { ArrowRight, Lightbulb, Info, LockKeyhole, Timer } from 'lucide-react';
import { Field, FormPage } from './shared';
import { useAuctionStore } from '../store/auctionStore';
import { createServerApi } from '../services/api';

export function CreateAuction() {
  const [timed, setTimed] = useState(true);
  const [noTeamLimit, setNoTeamLimit] = useState(false);
  const [playerHints, setPlayerHints] = useState(true);
  const [secretBidding, setSecretBidding] = useState(true);
  const [showInfo, setShowInfo] = useState(false);
  const [pointsMode, setPointsMode] = useState<'peak' | 'overall'>('peak');
  const [rankingMode, setRankingMode] = useState<'points' | 'lineup'>('points');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [counts, setCounts] = useState({ batsmen: '4', bowlers: '4', allRounders: '2' });
  const [size, setSize] = useState('11');
  const total = Object.values(counts).reduce((sum, val) => sum + Number(val), 1); // 1 = the fixed wicketkeeper slot
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (loading) return;
    const form = new FormData(event.currentTarget);
    const roleRules = {
      batsmen: +counts.batsmen,
      bowlers: +counts.bowlers,
      allRounders: +counts.allRounders,
      wicketkeepers: 1,
    };
    const playersPerTeam = Number(size);
    const maxForeignPlayers = Number(form.get('overseas'));
    const teams = Number(form.get('teams'));
    const budget = Number(form.get('budget'));
    const serverName = String(form.get('room')).trim() || 'IPL auction';
    if (total !== playersPerTeam)
      return setError('Role counts plus the 1 wicketkeeper must add up to your squad size.');
    if (maxForeignPlayers >= playersPerTeam)
      return setError('The overseas limit must be below the squad size.');
    setLoading(true);
    setError('');
    try {
      const server = await createServerApi({
        auctionSettings: {
          serverName,
          serverPassword: form.get('password'),
          budget,
          autoTimer: timed,
          rankingMode,
          playerHints,
          secretBidding,
          pointsMode,
          noTeamLimit,
        },
        auctionRules: { teams, playersPerTeam, maxForeignPlayers, roleRules },
      });
      useAuctionStore
        .getState()
        .enterRoom(server, { role: 'host', name: serverName, teamName: '', color: '#ffffff' });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the room.');
    } finally {
      setLoading(false);
    }
  };
  return (
    <FormPage
      wide
      title="Create auction"
      subtitle="You’ll host the auction. Invite team owners once the room is ready."
    >
      <form onSubmit={submit} onChange={() => setError('')}>
        <div className="form-grid">
          <Field label="Room name" name="room" maxLength={52} placeholder="Friday night league" />
          <Field
            label="Password (optional)"
            name="password"
            type="password"
            autoComplete="new-password"
            maxLength={256}
            placeholder="Private room"
          />
          <div>
            <Field
              label="Teams"
              name="teams"
              type="number"
              required
              min="1"
              defaultValue="8"
              disabled={noTeamLimit}
            />
            <label className="check">
              <input
                type="checkbox"
                checked={noTeamLimit}
                onChange={(e) => setNoTeamLimit(e.target.checked)}
              />
              No team limit
            </label>
          </div>
          <Field
            label="Budget per team (Cr)"
            name="budget"
            type="number"
            required
            step="0.01"
            min="0.11"
            defaultValue="100"
          />
          <Field
            label="Players per team"
            type="number"
            required
            min="1"
            value={size}
            onChange={(e) => setSize(e.target.value)}
          />
          <Field label="Max overseas" name="overseas" type="number" required min="0" defaultValue="4" />
        </div>
        <div className="rule-title row spread">
          <b>Squad positions</b>
          <span className={total === Number(size) ? 'lime' : 'warn'}>
            {total} / {size || 0} slots
          </span>
        </div>
        <div className="form-grid four">
          <Field label="Wicketkeeper (fixed)" value="1" readOnly disabled />
          {(['batsmen', 'bowlers', 'allRounders'] as const).map((key, index) => (
            <Field
              key={key}
              label={['Batsmen', 'Bowlers', 'All-rounders'][index]}
              type="number"
              min={0}
              required
              value={counts[key]}
              onChange={(e) => setCounts({ ...counts, [key]: e.target.value })}
            />
          ))}
        </div>
        <p className="note">
          Every squad needs 1 wicketkeeper. Any extra wicketkeeper counts as a batsman.
        </p>
        <fieldset className="ranking">
          <legend>Player points</legend>
          <div className="segments">
            <button type="button" aria-pressed={pointsMode === 'peak'} onClick={() => setPointsMode('peak')}>
              Best IPL match
            </button>
            <button type="button" aria-pressed={pointsMode === 'overall'} onClick={() => setPointsMode('overall')}>
              Overall IPL
            </button>
          </div>
          <p className="note">{pointsMode === 'peak'
            ? 'AI rates each player’s strongest single match out of 100.'
            : 'AI compares career impact and per-match performance with others in the same role.'}</p>
        </fieldset>
        <fieldset className="ranking">
          <legend>Rank teams by</legend>
          <div className="segments">
            <button
              type="button"
              aria-pressed={rankingMode === 'points'}
              onClick={() => setRankingMode('points')}
            >
              Total points
            </button>
            <button
              type="button"
              aria-pressed={rankingMode === 'lineup'}
              onClick={() => setRankingMode('lineup')}
            >
              Lineup fit
            </button>
          </div>
          <p className="note">
            {rankingMode === 'points'
              ? 'Add the ratings of all players in the squad.'
              : 'Score every player by rating and batting position fit, for any squad size.'}
          </p>
        </fieldset>
        <button
          type="button"
          className="switch"
          role="switch"
          aria-checked={timed}
          onClick={() => setTimed(!timed)}
        >
          <Timer />
          <span>
            30-second timer
            <small>{timed ? 'Restarts on every bid' : 'You decide when to close bidding'}</small>
          </span>
          <i />
        </button>
        <button type="button" className="switch" role="switch" aria-checked={playerHints}
          onClick={() => setPlayerHints(!playerHints)}>
          <Lightbulb />
          <span>Player hints<small>{playerHints ? 'Show bowling styles and batting positions' : 'Hide hints from teams'}</small></span>
          <i />
        </button>
        <div className="secret-setting">
          <button type="button" className="switch" role="switch" aria-checked={secretBidding}
            onClick={() => setSecretBidding(!secretBidding)}>
            <LockKeyhole />
            <span>Secret bidding<small>{secretBidding ? 'Starts at 10% of the starting purse' : 'All bids stay public'}</small></span>
            <i />
          </button>
          <button type="button" className="icon-btn secret-info" aria-label="About secret bidding"
            aria-expanded={showInfo} aria-controls="secret-help"
            onClick={() => setShowInfo(!showInfo)} onKeyDown={(e) => { if (e.key === 'Escape') setShowInfo(false); }}>
            <Info size={18} />
          </button>
          <p className="note" id="secret-help" hidden={!showInfo}>
            At ₹10 Cr in a ₹100 Cr auction, eligible teams get 30 seconds to bid privately or pass.
            The highest bid wins. Only tied leaders can raise again in 15 seconds. Ties repeat.
            If nobody raises, the public bid stands or a draw decides between tied leaders.
          </p>
        </div>
        {error && <p role="alert">{error}</p>}
        <button className="primary full" disabled={loading}>
          {loading ? 'Creating room…' : 'Create room'} <ArrowRight />
        </button>
      </form>
    </FormPage>
  );
}
