import { useState, type FormEvent } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { Field, FormPage } from './shared';
import { useAuctionStore } from '../store/auctionStore';
import { lookupRoomApi, joinServerApi } from '../services/api';

const colors = ['#2879ff', '#ff4659', '#ffb71b', '#925cff', '#29d4ae', '#fd79c6', '#bddf20', '#ee6c2c'];
export function JoinAuction() {
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [taken, setTaken] = useState<string[] | null>(null);
  const [color, setColor] = useState(colors[0]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (loading) return;
    const form = new FormData(e.currentTarget);
    setLoading(true);
    setError('');
    try {
      if (!taken) {
        const room = await lookupRoomApi(code, password);
        const used = room.colors.map((c) => c.toLowerCase());
        const occupied = new Set(used);
        // Also offer an unused default once the eight preset colours run out.
        let next = colors.find((c) => !occupied.has(c));
        for (let i = 0; !next && i < 0x1000000; i++) {
          const candidate = '#' + ((0x508bab + 0x9e3779 * i) % 0x1000000).toString(16).padStart(6, '0');
          if (!occupied.has(candidate)) next = candidate;
        }
        setTaken(used);
        setColor(next ?? colors[0]);
        return;
      }
      const ownerName = String(form.get('owner')).trim(),
        teamName = String(form.get('team')).trim();
      if (!ownerName || !teamName) throw new Error('Enter both names.');
      if (taken.includes(color)) throw new Error('This colour is already in use.');
      const server = await joinServerApi({
        serverId: code,
        serverPassword: password,
        ownerName,
        teamName,
        color,
      });
      useAuctionStore
        .getState()
        .enterRoom(server, {
          role: 'participant',
          name: ownerName,
          teamName,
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
              setError('');
            }
          : undefined
      }
    >
      <form key={taken ? 'team' : 'code'} onChange={() => setError('')} onSubmit={submit}>
        {taken ? (
          <div className="fields">
            <Field label="Your name" name="owner" required maxLength={36} placeholder="Team owner" />
            <Field label="Team name" name="team" required maxLength={36} placeholder="Your franchise" />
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
                    disabled={taken.includes(c)}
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
        <button className="primary full" disabled={loading}>
          {loading ? 'Connecting…' : taken ? 'Enter lobby' : 'Find room'} <ArrowRight />
        </button>
      </form>
    </FormPage>
  );
}
