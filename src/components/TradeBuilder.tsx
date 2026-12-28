import { fitIndex } from '../../server/services/standings.js';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeftRight, ArrowRight, Check, CirclePlus, Send, X } from 'lucide-react';
import { MAX_PENDING_TRADES, projectTrade, tradeError } from '../../server/services/trading.js';
import { emitProposeTrade } from '../hooks/useAuctionSocket';
import { filterPlayers, roleName } from '../lib/auction';
import { useAuctionStore } from '../store/auctionStore';
import type { Player, Team } from '../types/auction';
import { Portrait } from './shared';

export function TradeDialog({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog className="card trade-dialog" aria-label={title} ref={modal} onCancel={close}>
      <div className="row spread">
        <h2>{title}</h2>
        <button className="icon-btn" aria-label="Close" onClick={close}>
          <X size={18} />
        </button>
      </div>
      {children}
    </dialog>
  );
}

export function ScoreChange({ team, give, get }: { team: Team; give: Player; get: Player }) {
  const xi = useAuctionStore((s) => s.auctionSettings.rankingMode === 'lineup');
  const key = xi ? 'lineupPoints' : 'totalPoints';
  const before = team[key] ?? 0;
  const after = projectTrade(team, give.id, get)[key];
  const delta = Math.round((after - before) * 100) / 100;
  const position = team.lineup?.indexOf(give.id) ?? -1;
  return (
    <span className="swap-score">
      {xi ? 'Your lineup score' : 'Your points'} <b>{before}</b>
      <ArrowRight size={15} />
      <b>{after}</b>
      {delta !== 0 && (
        <b className={delta > 0 ? 'lime' : 'warn'}>
          ({delta > 0 ? '+' : ''}
          {delta})
        </b>
      )}
      {xi && (
        <small className="full">
          {position < 0
            ? get.name + ' joins your reserves.'
            : get.name +
              ' at No. ' +
              (position + 1) +
              (get.fit ? ' · ' + get.fit[fitIndex(position, team.lineup!.length)] + '% fit' : '')}
        </small>
      )}
    </span>
  );
}

function PickSlot({
  label,
  team,
  player,
  open,
}: {
  label: string;
  team: Team;
  player?: Player;
  open: () => void;
}) {
  return (
    <button
      className="trade-slot"
      aria-label={label + ' · ' + (player?.name ?? 'Choose player')}
      onClick={open}
    >
      <span className="kicker">{label}</span>
      {player ? (
        <>
          <Portrait player={player} />
          <b>{player.name}</b>
          <small>
            {roleName(player.role)} · {player.points} pts
          </small>
        </>
      ) : (
        <>
          <span className="squad-faces" aria-hidden="true">
            {team.players.slice(0, 3).map((p) => (
              <Portrait key={p.id} player={p} />
            ))}
          </span>
          <b className="lime">
            <CirclePlus size={17} />
            Choose player
          </b>
          <small>{team.name}</small>
        </>
      )}
    </button>
  );
}

function PlayerPicker({
  team,
  check,
  choose,
  selected,
  close,
}: {
  team: Team;
  check: (p: Player) => string | null;
  choose: (id: string) => void;
  selected?: Player;
  close: () => void;
}) {
  const [search, setSearch] = useState('');
  const choices = filterPlayers(team.players, '', search, false)
    .map((player) => ({ player, reason: check(player) }))
    .sort((a, b) => Number(!!a.reason) - Number(!!b.reason));
  return (
    <TradeDialog title={team.name} close={close}>
      <label className="field">
        <span>Choose a player</span>
        <input
          type="search"
          placeholder="Search this squad"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      <div className="swap-choices">
        {!choices.length && <p className="empty">No players match this search.</p>}
        {choices.map(({ player, reason }) => (
          <button
            key={player.id}
            className="row"
            onClick={() => choose(player.id)}
            disabled={!!reason}
            aria-pressed={selected?.id === player.id}
          >
            <Portrait player={player} />
            <span className="player-name">
              <b>{player.name}</b>
              <small>
                {roleName(player.role)} · {player.isForeign ? 'Overseas' : 'India'}
              </small>
              {reason && <small className="warn">{reason}</small>}
            </span>
            {selected?.id === player.id && <Check className="lime" size={18} />}
            <b>{player.points} pts</b>
          </button>
        ))}
      </div>
    </TradeDialog>
  );
}

export function TradeBuilder({ mine, partners }: { mine: Team; partners: Team[] }) {
  const { auctionSettings, socketConnected, tradeOffers } = useAuctionStore();
  const [partnerId, setPartnerId] = useState(partners[0].id);
  const [giveId, setGiveId] = useState('');
  const [getId, setGetId] = useState('');
  const [pick, setPick] = useState<'give' | 'get' | null>(null);
  const partner = partners.find((team) => team.id === partnerId);
  const give = mine.players.find((p) => p.id === giveId);
  const get = partner?.players.find((p) => p.id === getId);
  const pending = tradeOffers.filter((o) => o.status === 'pending');
  function check(a?: Player, b?: Player) {
    if (!a || !b) return null;
    return tradeError(mine, partner, a.id, b.id, auctionSettings);
  }
  const duplicate = pending.some(
    (o) =>
      (o.offeredPlayerId === giveId && o.requestedPlayerId === getId) ||
      (o.offeredPlayerId === getId && o.requestedPlayerId === giveId)
  );
  const sent = pending.filter((o) => o.fromTeamId === mine.id);
  const limit = sent.length >= MAX_PENDING_TRADES;
  const blocked = limit
    ? 'Withdraw a pending offer before sending another.'
    : duplicate
      ? 'An offer for this pair is already pending.'
      : check(give, get);
  function reset() {
    setGiveId('');
    setGetId('');
  }
  return (
    <section className="card trade-builder">
      <div className="builder-head">
        <h2>New offer</h2>
        <label>
          Trade with
          <select
            value={partner?.id ?? ''}
            onChange={(e) => {
              setPartnerId(e.target.value);
              setGetId('');
            }}
          >
            {!partner && (
              <option value="" disabled>
                Choose a team
              </option>
            )}
            {partners.map((team) => (
              <option key={team.id} value={team.id}>
                {team.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {partner ? (
        <div className="swap-stage">
          <PickSlot label="You give" team={mine} player={give} open={() => setPick('give')} />
          <span className="swap-sign">
            <ArrowLeftRight size={22} />
          </span>
          <PickSlot label="You get" team={partner} player={get} open={() => setPick('get')} />
        </div>
      ) : (
        <p className="empty">That team finished trading. Choose another team above.</p>
      )}
      <div className="builder-actions">
        <div role="status">
          {blocked ? (
            <span className="warn">{blocked}</span>
          ) : give && get ? (
            <ScoreChange team={mine} give={give} get={get} />
          ) : !give && !get && sent.some((o) => o.toTeamId === partnerId) ? (
            <a href="#sent-offers" className="text-link">
              <Check size={16} /> Offer sent to {partner?.name} <ArrowRight size={15} />
            </a>
          ) : (
            <span>Choose one player from each squad.</span>
          )}
          {(give || get) && (
            <button className="text-link" onClick={reset}>
              Reset
            </button>
          )}
        </div>
        <button
          className="primary"
          disabled={!socketConnected || !give || !get || !!blocked}
          onClick={() => {
            if (!give || !get || blocked) return;
            emitProposeTrade(partnerId, give.id, get.id);
            reset();
          }}
        >
          <Send size={17} /> Send offer
        </button>
      </div>
      {pick && partner && (
        <PlayerPicker
          team={pick === 'give' ? mine : partner}
          selected={pick === 'give' ? give : get}
          check={(player) => (pick === 'give' ? check(player, get) : check(give, player))}
          choose={(id) => {
            if (pick === 'give') setGiveId(id);
            else setGetId(id);
            setPick(null);
          }}
          close={() => setPick(null)}
        />
      )}
    </section>
  );
}
