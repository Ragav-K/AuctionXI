import { useEffect, useRef, useState } from 'react';
import { Check, Copy, KeyRound, X } from 'lucide-react';
import { useAuctionStore } from '../store/auctionStore';

export function TeamCode({ code, name }: { code: string; name: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(() => useAuctionStore.getState().status === 'waiting');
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
      setFeedback('Select the code above to copy it manually.');
    }
  }

  return (
    <>
      <button
        className="icon-btn team-key"
        title="Private team code"
        aria-label="Show private team code"
        aria-haspopup="dialog"
        onClick={() => {
          setFeedback('');
          setOpen(true);
        }}
      >
        <KeyRound size={18} />
      </button>
      {open && (
        <dialog
          className="card team-pass"
          aria-labelledby="team-code-title"
          ref={dialog}
          onCancel={() => setOpen(false)}
        >
          <div className="row spread">
            <span className="eyebrow">
              <KeyRound size={18} /> Private team code
            </span>
            <button className="icon-btn" aria-label="Close" onClick={() => setOpen(false)}>
              <X size={18} />
            </button>
          </div>
          <h2 id="team-code-title">{name}</h2>
          <p>
            Save this code. On another device, choose <b>Continue auction</b> on the homepage and enter
            it to return to your team.
          </p>
          <code dir="ltr">{code}</code>
          <p className="note warn">Keep it private. Anyone with this code can control your team.</p>
          <button className="primary full" onClick={copy}>
            {feedback === 'Copied' ? (
              <>
                <Check size={18} /> Copied
              </>
            ) : (
              <>
                <Copy size={18} /> Copy team code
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
