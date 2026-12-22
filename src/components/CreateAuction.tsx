import { useState, type FormEvent } from 'react';
import { ArrowRight, Timer } from 'lucide-react';
import { Field, FormPage } from './shared';
import { useAuctionStore } from '../store/auctionStore';
import { createServerApi } from '../services/api';

export function CreateAuction() {
  const [timed, setTimed] = useState(true);
  const [noTeamLimit, setNoTeamLimit] = useState(false);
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
    if (rankingMode === 'lineup' && playersPerTeam < 11)
      return setError('Choose at least 11 players for Playing XI rankings.');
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
              AI Playing XI
            </button>
          </div>
          <p className="note">
            {rankingMode === 'points'
              ? 'Add the AI Peak points of every player in the squad.'
              : 'Rank the starting eleven by AI Peak and batting position fit. Reserves don’t score. Choose at least 11 players per team.'}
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
        {error && <p role="alert">{error}</p>}
        <button className="primary full" disabled={loading}>
          {loading ? 'Creating room…' : 'Create room'} <ArrowRight />
        </button>
      </form>
    </FormPage>
  );
}
