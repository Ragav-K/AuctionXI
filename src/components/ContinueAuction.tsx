import { useState, type FormEvent } from 'react';
import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { continueAuctionApi } from '../services/api';
import { useAuctionStore } from '../store/auctionStore';
import { Field, FormPage } from './shared';

export function ContinueAuction() {
  const [code, setCode] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    const privateCode = code.replace(/[\s-]/g, '').toUpperCase();
    if (!/^(?:HOST)?[A-F0-9]{6}[2-9A-HJ-NP-Z]{16}$/.test(privateCode)) {
      setError('Enter the full private host or team code you saved from the key icon.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const server = await continueAuctionApi(privateCode);
      const { enterRoom } = useAuctionStore.getState();
      if (server.role === 'host') {
        enterRoom(server, {
          role: 'host',
          name: server.auctionSettings.serverName || 'Auctioneer',
          teamName: '',
          color: '#ffffff',
        });
        return;
      }
      const team = server.teams.find((t) => t.id === server.teamId);
      if (!team) throw new Error('This team is no longer in the room.');
      enterRoom(server, {
        role: 'participant',
        name: team.owner,
        teamName: team.name,
        color: team.color,
        teamId: team.id,
      });
    } catch (err) {
      setError(
        err instanceof Error && !(err instanceof TypeError)
          ? err.message
          : 'Unable to reach the auction. Check your connection and try again.'
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <FormPage
      title="Continue auction"
      subtitle="Enter your private code to resume hosting or return to your team on this device."
    >
      <form onSubmit={submit}>
        <Field
          label="Private host or team code"
          type={show ? 'text' : 'password'}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="Type or paste your private code"
          value={code}
          onChange={(e) => {
            setCode(e.target.value);
            setError('');
          }}
          required
          readOnly={loading}
          maxLength={64}
        />
        <label className="row note">
          <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />
          Show code
        </label>
        {error && <p role="alert">{error}</p>}
        <button className="primary full" disabled={loading}>
          {loading ? 'Restoring auction…' : 'Continue auction'} <ArrowRight />
        </button>
        <p className="note">
          Only have a six-character room code?{' '}
          <Link className="lime" to="/join">
            Join auction
          </Link>
        </p>
      </form>
    </FormPage>
  );
}
