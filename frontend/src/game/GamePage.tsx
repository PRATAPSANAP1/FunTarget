import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { useShallow } from 'zustand/react/shallow';
import betOkArt from '../assets/bet-ok.webp';
import betOkLitArt from '../assets/bet-ok-lit.webp';
import prevBetLitArt from '../assets/prev-bet-lit.webp';
import stoneLitArt from '../assets/stone-lit.webp';
import takeLitArt from '../assets/take-lit.webp';
import greenArt from '../assets/numbers-green.webp';
import bannerArt from '../assets/banner-lit.webp';
import tableArt from '../assets/table.webp';
import { coins } from '../lib/format';
import type { Round, RoundStatus } from '../lib/types';
import { Field, goLandscape, Stage, TablePicture } from '../ui/Stage';
import { PictureWheel } from './PictureWheel';
import { clickSound, increaseSound, moneySound, TAKE_BEATS, takeSound, tickSound, winSound } from './sound';
import { useT } from '../lib/i18n';
import { pictureAngle, type Spin } from './spin';
import { addChip, betOk, cancelBet, collect, confirmedByNumber, enterRoom, exitRoom, placeBet, repeatBet, serverNow, sum, TAKE_FIRST, useGame } from './store';

const STATUS: Record<RoundStatus, string> = {
  WAITING: 'Waiting for players',
  BETTING_OPEN: 'Please Bet to Start Game.',
  BETTING_LOCKED: 'Betting closed',
  SPINNING: 'For amusement only no cash value.',
  RESULT_DECLARED: 'Result',
  COMPLETED: 'Next round starting',
};
/** Chips are sent this long after the last tap, or at once when betting is about to close. */
const SEND_AFTER_MS = 500;
/** A number held down for HOLD_MS takes one more chip every REPEAT_MS until it is let go. */
const HOLD_MS = 300;
const REPEAT_MS = 80;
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
/** The middles of the sparkling stars drawn in the table picture. */
const STARS = [[393, 250], [306, 300], [421, 286], [502, 303], [557, 270], [551, 322], [341, 338], [397, 338], [600, 343], [683, 344], [253, 352], [82, 350], [161, 357], [235, 378], [426, 366], [533, 368], [402, 417], [532, 420], [607, 413], [690, 367], [785, 345], [864, 359]] as const;
const padX = (i: number) => 63.3 + 92.55 * i;

/** The time field flashes while the clock shows these seconds. */
const HURRY = { from: 14, to: 10 };

/** When the wheel starts next. The clock counts down to this through every phase, so it never stops or jumps. */
function nextSpin(r: Round | null) {
  if (!r) return null;
  const { bettingMs, lockMs, resultMs } = r.timings;
  const [end, rest] = {
    WAITING: [null, 0],
    BETTING_OPEN: [r.bettingClosesAt, lockMs],
    BETTING_LOCKED: [r.spinStartsAt, 0],
    SPINNING: [r.spinEndsAt, resultMs + bettingMs + lockMs],
    RESULT_DECLARED: [r.completesAt, bettingMs + lockMs],
    COMPLETED: [r.completesAt, bettingMs + lockMs],
  }[r.status] as [number | null, number];
  return end === null ? null : end + rest;
}

function Countdown() {
  const round = useGame((s) => s.round);
  const end = nextSpin(round);
  const cycle = round ? Object.values(round.timings).reduce((a, b) => a + b, 0) / 1000 : 60;
  const [left, setLeft] = useState(0);
  const shown = useRef(-1);
  useEffect(() => {
    if (end === null) return setLeft(0);
    let t: ReturnType<typeof setTimeout>;
    const tick = () => {
      const ms = end - serverNow();
      const seconds = Math.max(0, Math.ceil(ms / 1000));
      const next = seconds >= cycle ? 0 : seconds; // the first second of a spin shows 0
      if (next !== shown.current) {
        shown.current = next;
        setLeft(next);
        tickSound();
      }
      if (ms > 0) t = setTimeout(tick, (ms % 1000) + 5); // just after the number changes
    };
    tick();
    return () => clearTimeout(t);
  }, [end, cycle]);
  return (
    <>
      {left <= HURRY.from && left >= HURRY.to && <span className="hurry" data-testid="hurry" />}
      <span className="text clock" role="timer" aria-label={`${left} seconds left`}>
        {Math.floor(left / 60)} <i>:</i> {String(left % 60).padStart(2, '0')}
      </span>
    </>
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

/** Take moves the win from Winner to Score in equal steps, one on each coin heard in the sound. `left` is what has not moved yet, or null when nothing is moving. */
function useTaking() {
  const [taking, setTaking] = useState<{ roundId: string; amount: number; beat: number; startedAt?: number } | null>(null);
  const { beat, startedAt } = taking ?? {};
  useEffect(() => {
    if (beat === undefined || startedAt === undefined) return;
    const t = setTimeout(
      () => setTaking((now) => (now && now.beat + 1 < TAKE_BEATS.length ? { ...now, beat: now.beat + 1 } : null)),
      startedAt + TAKE_BEATS[beat]! * 1000 - performance.now(),
    );
    return () => clearTimeout(t);
  }, [beat, startedAt]);
  const take = (win: { roundId: string; amount: number }) => {
    setTaking({ ...win, beat: 0 });
    void takeSound().then(() => setTaking((now) => now && { ...now, startedAt: performance.now() }));
    void collect().then((paid) => paid || setTaking(null)); // not paid: show the win as it was
  };
  const left = taking && taking.amount - Math.floor((taking.amount * taking.beat) / TAKE_BEATS.length);
  return { taking, left, take, finish: () => setTaking(null) };
}

function Table() {
  const t = useT();
  // Not the whole store: the server corrects the clock every few moments, and drawing the table again for that made the wheel stutter.
  const g = useGame(useShallow(({ clockOffset, players, playerCount, ...rest }) => rest));
  const { round, draft, bets, busy } = g;
  const navigate = useNavigate();
  const [picking, setPicking] = useState(false);
  const notice = useNotice();
  const [chosen, setChosen] = useState(false); // a chip was picked since the wheel last stopped
  const [flash, setFlash] = useState(false); // Bet Ok was just pressed
  const [accepted, setAccepted] = useState(false); // Bet Ok was pressed since the last chip went down
  const { taking, left: untaken, take, finish } = useTaking();
  const [repeating, setRepeating] = useState(false); // Prev Bet was pressed before betting opened

  const open = round?.status === 'BETTING_OPEN';
  const online = g.connection === 'online';
  const placed = useMemo(() => confirmedByNumber(bets), [bets]);
  const draftTotal = sum(draft);
  const total = sum(placed) + draftTotal;
  const winner = round?.status === 'RESULT_DECLARED' || round?.status === 'COMPLETED' ? (round.result?.winningNumber ?? null) : null;
  const by = winner !== null && (round?.result?.chosenByAdmin || round?.result?.pictureByAdmin) ? ' Chosen by admin.' : '';
  const spin = useMemo<Spin | null>(
    () => (round?.result && round.spinStartsAt && round.spinEndsAt ? { key: round.id, finalAngle: round.result.finalAngle, picture: round.result.picture ?? 4, startsAt: round.spinStartsAt, endsAt: round.spinEndsAt } : null),
    [round?.id, round?.result?.finalAngle, round?.result?.picture, round?.spinStartsAt, round?.spinEndsAt], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const outcome = g.lastOutcome?.roundId === round?.id ? g.lastOutcome : null;
  const won = winner !== null && !!outcome && outcome.reward > 0;
  useEffect(() => {
    if (won) winSound();
  }, [won]);
  // From the moment the wheel stops, the winning number, Prev Bet and the stone at the top of the wheel blink until the player bets or the wheel turns again.
  const lastWinner = winner ?? g.recent[0]?.winningNumber;
  const calling = lastWinner !== undefined && !repeating && !!round && round.status !== 'SPINNING' && (winner !== null || total === 0);
  const lost = winner !== null && outcome?.reward === 0;
  const stopped = winner !== null;
  // A win waits for Take, or is about to: the wheel is on a number of this player and the server's word is on its way. Only Take blinks then, not Prev Bet.
  const takeFirst = !!g.pendingReward || (stopped && !outcome && !!placed[winner]);
  useEffect(() => {
    if (stopped) setChosen(false);
  }, [stopped]);
  useEffect(() => {
    if (!open || !repeating) return;
    setRepeating(false);
    repeatBet();
  }, [open, repeating]);
  const reward = untaken ?? g.pendingReward?.amount ?? 0;
  useEffect(() => {
    if (!draftTotal) return;
    setAccepted(false);
    finish(); // a new bet needs the whole score on show
  }, [draftTotal]); // eslint-disable-line react-hooks/exhaustive-deps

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
      if (!picking) {
        if (addChip(n)) increaseSound();
        return;
      }
      if (open) clickSound();
      setPicking(false);
      void cancelBet(n);
    },
    [picking, open],
  );
  const holding = useRef<ReturnType<typeof setTimeout>>(undefined);
  const held = useRef(false); // chips went on while holding, so letting go must not add another
  const heldKey = useRef('');
  const letGo = () => clearTimeout(holding.current);
  const hold = (n: number) => {
    letGo();
    held.current = false;
    if (picking) return;
    const more = () => {
      if (!addChip(n)) return; // betting closed, or a limit was reached
      held.current = true;
      increaseSound();
      holding.current = setTimeout(more, REPEAT_MS);
    };
    holding.current = setTimeout(more, HOLD_MS);
  };
  useEffect(() => {
    // Anywhere, as a button that has just been disabled does not hear it.
    const stop = () => clearTimeout(holding.current);
    const events = ['pointerup', 'pointercancel', 'blur'];
    events.forEach((e) => addEventListener(e, stop));
    return () => {
      stop();
      events.forEach((e) => removeEventListener(e, stop));
    };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (/^[0-9]$/.test(e.key)) {
        tap(Number(e.key));
        hold(Number(e.key)); // more chips until the key is let go
        heldKey.current = e.code;
      } else if (e.key === 'Escape') setPicking(false);
    };
    const onKeyUp = (e: KeyboardEvent) => e.code === heldKey.current && letGo();
    addEventListener('keydown', onKey);
    addEventListener('keyup', onKeyUp);
    return () => {
      removeEventListener('keydown', onKey);
      removeEventListener('keyup', onKeyUp);
    };
  }, [tap]); // eslint-disable-line react-hooks/exhaustive-deps

  // The button says Prev Bet from the moment the wheel stops until a chip is picked or a bet is made, then Bet Ok.
  const ready = chosen || (!stopped && total > 0);
  // After a loss it also blinks, and the bar says Game Over.
  const gameOver = !ready && !repeating && (lost || (open && g.lostLast));
  const GAME_OVER = 'Game Over. Press PrevBetOK Button or Make Bet';
  const CHOOSE = 'You can either make Bet or Press BETOK Button';
  const prompt = (r: Round) => {
    if (r.status === 'BETTING_OPEN' && g.pendingReward) return TAKE_FIRST;
    if (r.status === 'BETTING_OPEN') return ready ? CHOOSE : gameOver ? GAME_OVER : `${STATUS.BETTING_OPEN} Minimum Bet=${r.chips[0] ?? 1}`;
    if (r.status === 'BETTING_LOCKED' && total > 0) return 'Your Bet Has Been Accepted.';
    return STATUS[r.status];
  };
  const message = !online
    ? 'Reconnecting'
    : won
      ? `Congratulations!!! You Win.${by}`
      : lost
        ? repeating
          ? 'Your previous bet will be placed when betting opens.'
          : `${ready ? CHOOSE : GAME_OVER}${by && `.${by}`}`
      : notice
        ? notice
        : picking
        ? 'Tap a number to cancel it'
        : winner !== null
          ? `Number ${winner}${by && `.${by}`}`
          : round?.status === 'WAITING' && round.minPlayers > 1
            ? `Waiting for ${round.minPlayers} players`
            : round
              ? prompt(round)
              : 'Room paused';
  const canCancel = open && online && total > 0;
  const leave = (e: MouseEvent) => {
    e.stopPropagation(); // the stage would go full screen again
    void exitRoom().then(() => navigate('/menu', { replace: true }));
  };
  const pickChip = (chip: number) => {
    moneySound();
    useGame.setState({ chip });
    setChosen(true);
  };
  // While a win is being counted in, the server may or may not have paid it yet; the score shows the part counted so far either way.
  const unpaid = taking && g.pendingReward?.roundId === taking.roundId ? g.pendingReward.amount : 0;
  const score = g.balance + unpaid - (untaken ?? 0) - draftTotal;

  return (
    <div className="table art" style={{ backgroundImage: `url(${tableArt})` }}>
      <PictureWheel key={g.room!.id} spin={spin} resting={(g.recent[0]?.winningNumber ?? 0) * 36} restingBall={pictureAngle(g.recent[0]?.picture ?? 4)} now={serverNow} />
      {calling && <img className="stone at" style={at(466, 28, 26, 28)} src={stoneLitArt} alt="" draggable={false} data-testid="stone" />}

      <img className="at banner" style={at(315, 350, 340, 90)} src={bannerArt} alt="" draggable={false} />
      <div aria-hidden>
        {STARS.map(([x, y], i) => (
          <span key={i} className="star at" style={{ ...at(x - 30, y - 30, 60, 60), animationDelay: `${-((i * 7) % 11) * 0.15}s` }} />
        ))}
      </div>

      <Field name="score">
        <output className="text fat" aria-label={`Score ${coins(score)}`}>
          {score.toFixed(2)}
        </output>
      </Field>
      <Field name="time">
        <Countdown />
      </Field>
      <Field name="winner">
        <output className="text fat" aria-label={`Winner ${coins(reward)}`}>
          {reward}
        </output>
      </Field>
      <Field name="last">
        <ol className="fat last" aria-label="Last ten winning numbers, newest last">
          {Array.from({ length: 10 }, (_, i) => g.recent[9 - i]).map((r, i) => (
            <li key={r?.roundId ?? i} className="text">
              {r?.winningNumber}
            </li>
          ))}
        </ol>
      </Field>

      <div role="radiogroup" aria-label="Chip value">
        {CHIPS.map(([v, x]) => (
          <button key={v} role="radio" aria-checked={v === g.chip} aria-label={`${coins(v)} coin chip`} disabled={!round?.chips.includes(v)} onClick={() => pickChip(v)} className="coin at" style={at(x - 26, 266, 52, 31)} />
        ))}
      </div>

      <button
        className={`hit at ${g.pendingReward && !taking ? 'blink' : ''}`}
        style={{ ...at(0, 386, 108, 34), '--lit': `url(${takeLitArt})` } as CSSProperties}
        aria-label="Take"
        disabled={!g.pendingReward || !online || !!taking}
        onClick={() => g.pendingReward && take(g.pendingReward)}
      />
      <button className="hit at" style={at(172, 396, 144, 34)} aria-label="Cancel Bet" disabled={!canCancel} onClick={() => void cancelBet()} />
      <button className={`hit at ${picking ? 'lit' : ''}`} style={at(645, 396, 146, 34)} aria-label="Cancel Specific Bet" aria-pressed={picking} disabled={!canCancel} onClick={() => setPicking(!picking)} />
      {ready && <img className="at pointer-events-none max-w-none" style={at(851, 391, 109, 27)} src={betOkArt} alt="" draggable={false} />}
      <button
        className={`hit at right ${flash ? 'flash' : (ready ? open && online && total > 0 && !accepted : calling && !takeFirst) ? 'blink' : ''}`}
        style={{ ...at(854, 386, 106, 34), '--lit': `url(${ready ? betOkLitArt : prevBetLitArt})` } as CSSProperties}
        onAnimationEnd={() => setFlash(false)}
        aria-label={ready ? 'Bet Ok' : 'Prev Bet'}
        disabled={!online || repeating || !(open || (stopped && !ready))}
        onClick={() => {
          clickSound();
          if (ready) {
            setFlash(true);
            setAccepted(true);
            void betOk();
          } else if (open) repeatBet();
          else setRepeating(true);
        }}
      />

      <div role="group" aria-label="Numbers">
        {NUMBERS.map((n, i) => {
          const amount = stopped && n !== winner ? 0 : (placed[n] ?? 0) + (draft[n] ?? 0); // once the wheel stops, only the winning number keeps its bet
          const win = calling && lastWinner === n;
          return (
            <div key={n}>
              {amount > 0 && (
                <span className="at text serif" style={at(padX(i) - 24, 446, 48, 19, 17)}>
                  {amount}
                </span>
              )}
              {(amount > 0 || win) && (
                <span className={`knob at ${win ? 'win' : ''}`} style={{ ...at(padX(i) - 24, 465.5, 48, 38), backgroundImage: `url(${greenArt})`, backgroundPosition: `${(i / 9) * 100}% 0` }} data-testid={`knob-${n}`} aria-hidden>
                  {n}
                </span>
              )}
              <button
                className="hit number at"
                style={at(padX(i) - 44, 440, 88, 68)}
                disabled={!open || !online || (picking && !amount)}
                onPointerDown={(e) => e.button === 0 && hold(n)}
                onPointerLeave={letGo}
                onContextMenu={(e) => e.preventDefault()}
                onClick={(e) => {
                  if (held.current && e.detail) held.current = false;
                  else tap(n);
                }}
                aria-label={`Number ${n}, pays ${round?.multipliers[n] ?? 0} times.${amount ? ` ${coins(amount)} on it.` : ''}`}
              />
            </div>
          );
        })}
      </div>

      <output className="at text !text-white" style={{ ...at(4, 516, 54, 20, 14), fontFamily: 'Arial, sans-serif' }} aria-label={`Total bet ${coins(total)}`}>
        {total}
      </output>
      <p className="at text serif [overflow-x:clip]" style={at(163, 516, 634, 20, 19)} role="status">
        {t(message)}
      </p>
      <button className="hit at" style={at(890, 509, 70, 31)} aria-label="Exit" onClick={leave} />
    </div>
  );
}

export default function GamePage() {
  const { roomId } = useParams();
  const code = (useLocation().state as { accessCode?: string } | null)?.accessCode;
  const { room, fatal, connection } = useGame(useShallow(({ room, fatal, connection }) => ({ room, fatal, connection })));
  const t = useT();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => enterRoom(roomId!, code), [roomId, code, attempt]);

  return (
    <Stage className="table-bg" onClick={() => void goLandscape()}>
      <h1 className="sr-only">{room?.name ?? 'Game table'}</h1>
      {fatal ? (
        <div className="grid justify-items-center gap-4 p-4 text-center">
          <h2 className="text-3xl">You are not at the table</h2>
          <p>{t(fatal.message)}</p>
          <div className="flex gap-3">
            <Link className="btn btn-gold" to="/menu">
              Back to games
            </Link>
            <button className="btn btn-dark" onClick={() => setAttempt(attempt + 1)}>
              Try again
            </button>
          </div>
        </div>
      ) : room ? (
        <Table />
      ) : (
        <TablePicture message={connection === 'offline' ? t('Cannot reach the server. Retrying') : undefined} />
      )}
    </Stage>
  );
}
