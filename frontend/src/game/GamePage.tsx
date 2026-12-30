import { useCallback, useEffect, useMemo, useState, type CSSProperties, type MouseEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import greenArt from '../assets/numbers-green.webp';
import tableArt from '../assets/table.webp';
import { coins } from '../lib/format';
import { useSession } from '../lib/session';
import type { Round, RoundStatus } from '../lib/types';
import { Loading } from '../ui/kit';
import { goLandscape, leaveFullScreen, Stage } from '../ui/Stage';
import { PictureWheel } from './PictureWheel';
import type { Spin } from './spin';
import { addChip, cancelBet, collect, confirmedByNumber, enterRoom, exitRoom, placeBet, repeatBet, serverNow, sum, useGame } from './store';

const STATUS: Record<RoundStatus, string> = {
  WAITING: 'Waiting for players',
  BETTING_OPEN: 'Place your chips. Admin may choose the number.',
  BETTING_LOCKED: 'Betting closed',
  SPINNING: 'Wheel spinning',
  RESULT_DECLARED: 'Result',
  COMPLETED: 'Next round starting',
};
/** Chips are sent this long after the last tap, or at once when betting is about to close. */
const SEND_AFTER_MS = 500;
const LAST_CALL_MS = 1500;

/** Position in the 960x540 table picture. `s` is the text size. */
const at = (x: number, y: number, w: number, h: number, s?: number) => ({ '--x': x, '--y': y, '--w': w, '--h': h, ...(s && { '--s': s }) }) as CSSProperties;
const CHIPS = [
  [1, 29],
  [5, 84],
  [10, 139],
  [50, 194],
  [100, 765],
  [500, 820],
  [1000, 875],
  [5000, 930],
] as const;
const NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0];
const padX = (i: number) => 63.3 + 92.55 * i;

function deadline(r: Round | null) {
  if (!r) return null;
  return { WAITING: null, BETTING_OPEN: r.bettingClosesAt, BETTING_LOCKED: r.spinStartsAt, SPINNING: r.spinEndsAt, RESULT_DECLARED: r.completesAt, COMPLETED: null }[r.status];
}

function Countdown() {
  const end = deadline(useGame((s) => s.round));
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (end === null) return setLeft(0);
    const tick = () => setLeft(Math.max(0, Math.ceil((end - serverNow()) / 1000)));
    tick();
    const t = setInterval(tick, 200);
    return () => clearInterval(t);
  }, [end]);
  return (
    <span className="at text font-led whitespace-pre [word-spacing:.35em]" style={at(28, 180, 165, 26, 18)} role="timer" aria-label={`${left} seconds left`}>
      {Math.floor(left / 60)} : {String(left % 60).padStart(2, '0')}
    </span>
  );
}

/** Notices replace the message bar's text for a moment. */
function useNotice() {
  const toast = useGame((s) => s.toast);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => useGame.setState((s) => (s.toast?.id === toast.id ? { toast: null } : s)), 3500);
    return () => clearTimeout(t);
  }, [toast]);
  return toast?.text;
}

function Table() {
  const g = useGame();
  const { round, draft, bets, busy } = g;
  const navigate = useNavigate();
  const [picking, setPicking] = useState(false);
  const notice = useNotice();

  const open = round?.status === 'BETTING_OPEN';
  const online = g.connection === 'online';
  const placed = useMemo(() => confirmedByNumber(bets), [bets]);
  const draftTotal = sum(draft);
  const total = sum(placed) + draftTotal;
  const winner = round?.status === 'RESULT_DECLARED' || round?.status === 'COMPLETED' ? (round.result?.winningNumber ?? null) : null;
  const by = winner !== null && round?.result?.chosenByAdmin ? ' Chosen by admin.' : '';
  const spin = useMemo<Spin | null>(
    () => (round?.result && round.spinStartsAt && round.spinEndsAt ? { key: round.id, finalAngle: round.result.finalAngle, startsAt: round.spinStartsAt, endsAt: round.spinEndsAt } : null),
    [round?.id, round?.result?.finalAngle, round?.spinStartsAt, round?.spinEndsAt], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const outcome = g.lastOutcome?.roundId === round?.id ? g.lastOutcome : null;
  const reward = g.pendingReward?.amount ?? outcome?.reward ?? 0;

  useEffect(() => {
    if (!open) setPicking(false);
  }, [open]);

  // The picture has no Place Bet button: chips go to the server on their own.
  useEffect(() => {
    if (!draftTotal || !open || !online || busy) return;
    const left = (round.bettingClosesAt ?? Infinity) - serverNow();
    const t = setTimeout(() => void placeBet(), left < LAST_CALL_MS ? 0 : SEND_AFTER_MS);
    return () => clearTimeout(t);
  }, [draft, draftTotal, open, online, busy, round?.bettingClosesAt]);

  const tap = useCallback(
    (n: number) => {
      if (!picking) return addChip(n);
      setPicking(false);
      void cancelBet(n);
    },
    [picking],
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (/^[0-9]$/.test(e.key)) tap(Number(e.key));
      else if (e.key === 'Escape') setPicking(false);
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [tap]);

  const message = !online
    ? 'Reconnecting'
    : notice
      ? notice
      : picking
        ? 'Tap a number to cancel it'
        : winner !== null
          ? outcome && outcome.reward > 0
            ? `Congratulations!!! You Win.${by}`
            : outcome
              ? `Number ${winner}. No win this time.${by}`
              : `Number ${winner}${by && `.${by}`}`
          : round?.status === 'WAITING' && round.minPlayers > 1
            ? `Waiting for ${round.minPlayers} players`
            : round
              ? STATUS[round.status]
              : 'Room paused';
  const canCancel = open && online && total > 0;
  const leave = (e: MouseEvent) => {
    e.stopPropagation(); // the stage would go full screen again
    void leaveFullScreen();
    // Signed out as well: the login page sends signed-in players straight back to a table.
    void exitRoom()
      .then(() => useSession.getState().logout())
      .then(() => navigate('/login', { replace: true, state: null }));
  };
  const score = g.balance - draftTotal;

  return (
    <div className="table art" style={{ backgroundImage: `url(${tableArt})` }}>
      <PictureWheel key={g.room!.id} spin={spin} resting={(g.recent[0]?.winningNumber ?? 0) * 36} now={serverNow} />

      <output className="at text fat" style={at(28, 64, 165, 23, 21)} aria-label={`Score ${coins(score)}`}>
        {score.toFixed(2)}
      </output>
      <Countdown />
      <output className="at text fat" style={at(772, 66, 163, 23, 21)} aria-label={`Winner ${coins(reward)}`}>
        {reward}
      </output>
      <ol className="at fat grid grid-cols-10" style={at(769, 185, 168, 25)} aria-label="Last ten winning numbers, newest last">
        {Array.from({ length: 10 }, (_, i) => g.recent[9 - i]).map((r, i) => (
          <li key={r?.roundId ?? i} className="text" style={{ '--s': 17 } as CSSProperties}>
            {r?.winningNumber}
          </li>
        ))}
      </ol>

      <div role="radiogroup" aria-label="Chip value">
        {CHIPS.map(([v, x]) => (
          <button key={v} role="radio" aria-checked={v === g.chip} aria-label={`${coins(v)} coin chip`} disabled={!round?.chips.includes(v)} onClick={() => useGame.setState({ chip: v })} className="coin at" style={at(x - 26, 266, 52, 31)} />
        ))}
      </div>

      <button className={`hit at ${g.pendingReward ? 'lit' : ''}`} style={at(0, 386, 108, 34)} aria-label="Take" disabled={!g.pendingReward || !online} onClick={() => void collect()} />
      <button className="hit at" style={at(172, 396, 144, 34)} aria-label="Cancel Bet" disabled={!canCancel} onClick={() => void cancelBet()} />
      <button className={`hit at ${picking ? 'lit' : ''}`} style={at(645, 396, 146, 34)} aria-label="Cancel Specific Bet" aria-pressed={picking} disabled={!canCancel} onClick={() => setPicking(!picking)} />
      <button className="hit at" style={at(854, 386, 106, 34)} aria-label="Prev Bet" disabled={!open || !online} onClick={repeatBet} />

      <div role="group" aria-label="Numbers">
        {NUMBERS.map((n, i) => {
          const amount = (placed[n] ?? 0) + (draft[n] ?? 0);
          return (
            <div key={n}>
              {amount > 0 && (
                <>
                  <span className="at text serif" style={at(padX(i) - 24, 446, 48, 19, 17)}>
                    {amount}
                  </span>
                  <span className="at" style={{ ...at(padX(i) - 24, 465.5, 48, 38), backgroundImage: `url(${greenArt})`, backgroundSize: '1000% 100%', backgroundPosition: `${(i / 9) * 100}% 0` }} />
                </>
              )}
              {winner === n && <span className="won at" style={at(padX(i) - 23, 467, 46, 35)} />}
              <button
                className="hit at"
                style={at(padX(i) - 44, 440, 88, 68)}
                disabled={!open || !online || (picking && !amount)}
                onClick={() => tap(n)}
                aria-label={`Number ${n}, pays ${round?.multipliers[n] ?? 0} times.${amount ? ` ${coins(amount)} on it.` : ''}`}
              />
            </div>
          );
        })}
      </div>

      <output className="at text !text-white" style={{ ...at(4, 516, 54, 20, 14), fontFamily: 'Arial, sans-serif' }} aria-label={`Total bet ${coins(total)}`}>
        {total}
      </output>
      <p className="at text serif overflow-hidden" style={at(163, 516, 634, 20, 19)} role="status">
        {message}
      </p>
      <button className="hit at" style={at(890, 509, 70, 31)} aria-label="Exit" onClick={leave} />
    </div>
  );
}

export default function GamePage() {
  const { roomId } = useParams();
  const code = (useLocation().state as { accessCode?: string } | null)?.accessCode;
  const { room, fatal, connection } = useGame();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => enterRoom(roomId!, code), [roomId, code, attempt]);

  return (
    <Stage className="table-bg" onClick={() => void goLandscape()}>
      <h1 className="sr-only">{room?.name ?? 'Game table'}</h1>
      {fatal ? (
        <div className="grid justify-items-center gap-4 p-4 text-center">
          <h2 className="text-3xl">You are not at the table</h2>
          <p>{fatal.message}</p>
          <div className="flex gap-3">
            <Link className="btn btn-gold" to="/lobby">
              Back to lobby
            </Link>
            <button className="btn btn-dark" onClick={() => setAttempt(attempt + 1)}>
              Try again
            </button>
          </div>
        </div>
      ) : room ? (
        <Table />
      ) : (
        <div className="grid gap-3 text-center">
          <Loading label={connection === 'offline' ? 'Cannot reach the server. Retrying' : 'Taking your seat'} />
          <Link className="btn btn-dark" to="/lobby">
            Back to lobby
          </Link>
        </div>
      )}
    </Stage>
  );
}
