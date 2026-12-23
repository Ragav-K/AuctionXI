import { useEffect, useRef, useState } from 'react';
import { Check, Copy, KeyRound, X } from 'lucide-react';
import { useAuctionStore } from '../store/auctionStore';

export function AccessCode({ code, name, host }: { code: string; name: string; host: boolean }) {
  const label = host ? 'host code' : 'team code';
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(() => useAuctionStore.getState().status === 'waiting');
  const [revealed, setRevealed] = useState(false);
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    const modal = dialog.current;
    if (!open || !modal) return;
    modal.showModal();
    return () => modal.close();
  }, [open]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setFeedback('Copied');
    } catch {
      setFeedback(host ? 'Show the host code and copy it manually.' : 'Select the code above to copy it manually.');
    }
  }

  return (
    <>
      <button
        className="icon-btn team-key"
        title={`Private ${label}`}
        aria-label={`Show private ${label}`}
        aria-haspopup="dialog"
        onClick={() => {
          setFeedback('');
          setRevealed(false);
          setOpen(true);
        }}
      >
        <KeyRound size={18} />
      </button>
      {open && (
        <dialog
          className="card team-pass"
          aria-labelledby="access-code-title"
          ref={dialog}
          onCancel={() => setOpen(false)}
        >
          <div className="row spread">
            <span className="eyebrow" id="access-code-title">
              <KeyRound size={18} /> Private {label}
            </span>
            <button className="icon-btn" aria-label="Close" onClick={() => setOpen(false)}>
              <X size={18} />
            </button>
          </div>
          <h2>{name}</h2>
          <p>
            Save this code. On another device, choose <b>Continue auction</b> on the homepage and enter it
            to {host ? 'resume hosting' : 'return to your team'}.
          </p>
          <code dir="ltr" className={host ? 'host-code' : undefined}>
            {host && !revealed ? 'HOST-••••••-••••-••••-••••-••••' : code}
          </code>
          {host && (
            <label className="row note">
              <input type="checkbox" checked={revealed} onChange={(e) => setRevealed(e.target.checked)} />
              Show host code
            </label>
          )}
          <p className="note warn">
            {host
              ? 'Anyone with this code can host the auction. Share only the six-character room code.'
              : 'Keep it private. Anyone with this code can control your team.'}
          </p>
          <button className="primary full" onClick={copy}>
            {feedback === 'Copied' ? (
              <>
                <Check size={18} /> Copied
              </>
            ) : (
              <>
                <Copy size={18} /> Copy {label}
              </>
            )}
          </button>
          {feedback && feedback !== 'Copied' && (
            <p role="status" className="note">
              {feedback}
            </p>
          )}
          <button className="secondary full" onClick={() => setOpen(false)}>
            Back to auction
          </button>
          <p className="note">Use the key icon in the room header to see this code again.</p>
        </dialog>
      )}
    </>
  );
}
