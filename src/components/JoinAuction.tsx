import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { Field, FormPage } from './shared';
import { useAuctionStore } from '../store/auctionStore';
import { lookupRoomApi, joinServerApi } from '../services/api';

const colors = ['#2879ff', '#ff4659', '#ffb71b', '#925cff', '#29d4ae', '#fd79c6', '#bddf20', '#ee6c2c'];
export function JoinAuction() {
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [taken, setTaken] = useState<Awaited<ReturnType<typeof lookupRoomApi>> | null>(null);
  const [teamName, setTeamName] = useState('');
  const [color, setColor] = useState(colors[0]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const choosing = !!taken;
  const names = taken?.teamNames ?? [];
  const occupied = new Set(taken?.colors.map((c) => c.toLowerCase()));
  const duplicate = names.some((name) => name.toLowerCase() === teamName.trim().toLowerCase());
  const colorTaken = occupied.has(color);

  useEffect(() => {
    if (!choosing) return;
    let active = true;
    let refreshing = false;
    async function refresh() {
      if (document.hidden || refreshing) return;
      refreshing = true;
      try {
        const room = await lookupRoomApi(code, password);
        if (active) setTaken(room);
      } catch {
        // Keep the last list on a missed refresh. Join checks availability again.
      } finally {
        refreshing = false;
      }
    }
    const timer = window.setInterval(refresh, 4000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [choosing, code, password]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (loading) return;
    const form = new FormData(e.currentTarget);
    setLoading(true);
    setError('');
    try {
      if (!taken) {
        const room = await lookupRoomApi(code, password);
        const occupied = new Set(room.colors.map((c) => c.toLowerCase()));
        // Also offer an unused default once the eight preset colours run out.
        let next = colors.find((c) => !occupied.has(c));
        for (let i = 0; !next && i < 0x1000000; i++) {
          const candidate = '#' + ((0x508bab + 0x9e3779 * i) % 0x1000000).toString(16).padStart(6, '0');
          if (!occupied.has(candidate)) next = candidate;
        }
        setTaken(room);
        setColor(next ?? colors[0]);
        return;
      }
      const ownerName = String(form.get('owner')).trim();
      if (!ownerName || !teamName.trim()) throw new Error('Enter both names.');
      if (duplicate || colorTaken) return;
      const server = await joinServerApi({
        serverId: code,
        serverPassword: password,
        ownerName,
        teamName: teamName.trim(),
        color,
      });
      useAuctionStore.getState().enterRoom(server, {
        role: 'participant',
        name: ownerName,
        teamName: teamName.trim(),
        color,
        teamId: server.teamId,
      });
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to join.');
    } finally {
      setLoading(false);
    }
  }
  return (
    <FormPage
      title={taken ? 'Your team' : 'Join auction'}
      subtitle={taken ? 'Playing in room ' + code : 'Use the code shared by your auctioneer.'}
      back={
        taken
          ? () => {
              setTaken(null);
              setTeamName('');
              setError('');
            }
          : undefined
      }
    >
      <form key={taken ? 'team' : 'code'} onChange={() => setError('')} onSubmit={submit}>
        {taken ? (
          <div className="fields">
            <Field label="Your name" name="owner" required maxLength={36} placeholder="Team owner" />
            <div>
              <Field
                label="Team name"
                name="team"
                required
                maxLength={36}
                placeholder="Your franchise"
                value={teamName}
                onChange={(e) => setTeamName(e.target.value)}
                aria-invalid={duplicate}
              />
              {duplicate && (
                <p className="note warn" role="status">
                  Team name taken. Choose another name.
                </p>
              )}
              <p className="note">
                {names.length ? 'Team names already taken' : 'No team names taken yet.'}
              </p>
              {names.length > 0 && (
                <ul className="taken-teams" aria-label="Team names already taken">
                  {names.map((name, i) => (
                    <li key={name}>
                      <i className="team-color" style={{ backgroundColor: taken.colors[i] }} />
                      {name}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <fieldset>
              <legend>Team colour</legend>
              <div className="palette">
                {colors.map((c) => (
                  <button
                    key={c}
                    type="button"
                    style={{ background: c }}
                    aria-label={'Select ' + c}
                    aria-pressed={c === color}
                    disabled={occupied.has(c)}
                    onClick={() => {
                      setColor(c);
                      setError('');
                    }}
                  >
                    {c === color && <Check size={18} />}
                  </button>
                ))}
              </div>
              <label className="custom-color">
                <input type="color" value={color} onChange={(e) => setColor(e.target.value)} /> Custom
                colour <b>{color.toUpperCase()}</b>
              </label>
              {colorTaken && (
                <p className="note warn" role="status">
                  This colour is taken. Choose another.
                </p>
              )}
            </fieldset>
          </div>
        ) : (
          <div className="fields">
            <Field
              label="Room code"
              className="code"
              required
              autoComplete="off"
              value={code}
              onChange={(e) => setCode(e.target.value.trim().toUpperCase())}
              placeholder="ABC123"
              maxLength={6}
              minLength={6}
            />
            <Field
              label="Password (if required)"
              type="password"
              autoComplete="off"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Room password"
            />
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        <button className="primary full" disabled={loading || duplicate || colorTaken}>
          {loading ? 'Connecting…' : taken ? 'Enter lobby' : 'Find room'} <ArrowRight />
        </button>
      </form>
    </FormPage>
  );
}
