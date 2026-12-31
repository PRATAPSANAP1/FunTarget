import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import authenticArt from '../assets/menu/authentic.webp';
import gameArt from '../assets/menu/fun-target.webp';
import glowArt from '../assets/menu/glow.webp';
import menuArt from '../assets/menu/background.webp';
import transferArt from '../assets/menu/transfer.webp';
import { errorMessage, get, post } from '../lib/api';
import { ACCOUNT_PREFIX, accountOf, coins, shownAccount, when } from '../lib/format';
import { LANGUAGES, useLanguage, useT, type Language } from '../lib/i18n';
import { useSession } from '../lib/session';
import { goLandscape, leaveFullScreen, Stage } from '../ui/Stage';

export const menuPictures = [menuArt, glowArt, transferArt, gameArt, authenticArt];

/** Position on the 1600x738 picture. */
const box = (x: number, y: number, w: number, h: number): CSSProperties => ({ left: `${x / 16}%`, top: `${y / 7.38}%`, width: `${w / 16}%`, height: `${h / 7.38}%` });

/** A button whose picture is part of the page's own picture. */
const Hot = ({ label, at, onClick, className = '' }: { label: string; at: CSSProperties; onClick: () => void; className?: string }) => <button type="button" className={`hot ${className}`} style={at} aria-label={label} onClick={onClick} />;

function Popup({ label, className, onClose, children }: { label: string; className: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className={`popup ${className}`} role="dialog" aria-modal="true" aria-label={label}>
      {children}
    </div>
  );
}

interface Transfer {
  id: string;
  account: string;
  amount: number;
  createdAt: string;
}
interface Waiting {
  balance: number;
  receivables: Transfer[];
  transferables: Transfer[];
}
const REFRESH_MS = 5000;
/** Please Wait shows at least this long, so a quick answer does not look like nothing happened. */
const WAIT_MS = 400;

function PointTransfer({ onClose, onSent }: { onClose: () => void; onSent: (now: Waiting) => void }) {
  const t = useT();
  const [response, setResponse] = useState('');
  const [busy, setBusy] = useState(false);
  // Kept until the server has answered, so pressing again after a lost connection cannot send twice.
  const attempt = useRef<{ what: string; key: string } | null>(null);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const d = new FormData(form);
    const [to, amount] = [accountOf(String(d.get('to'))), Number(d.get('amount'))];
    const what = `${to} ${amount}`;
    if (attempt.current?.what !== what) attempt.current = { what, key: crypto.randomUUID() };
    setBusy(true);
    setResponse('Please Wait...');
    try {
      onSent(await post<Waiting>('/transfers', { to, amount, pin: String(d.get('pin')), idempotencyKey: attempt.current.key }));
      attempt.current = null;
      form.reset();
      setResponse(`${coins(amount)} points sent to ${shownAccount(to)}`);
    } catch (err) {
      setResponse(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Popup label="Point transfer" className="dark" onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} autoComplete="off">
        <img src={transferArt} alt="" draggable={false} style={box(518, 212, 564, 313)} />
        <span className="prefix" style={box(741, 252, 36, 29)} aria-hidden="true">
          {ACCOUNT_PREFIX}
        </span>
        <input className="account" style={box(741, 252, 151, 29)} name="to" aria-label="To account number" autoCapitalize="none" spellCheck={false} maxLength={20} required autoFocus />
        <input style={box(741, 303, 151, 29)} name="pin" aria-label="PIN" type="password" inputMode="numeric" autoComplete="off" pattern="\d{4}" title="4 digits" maxLength={4} required />
        <input style={box(741, 354, 151, 29)} name="amount" aria-label="Amount" inputMode="numeric" pattern="[1-9]\d*" title="A whole number" maxLength={9} required />
        <button className="hot" style={box(613, 411, 110, 40)} aria-label="Transfer" disabled={busy} />
        <Hot label="Close" at={box(874, 414, 111, 41)} onClick={onClose} />
        <p role="status" className="reply" style={box(676, 477, 396, 24)}>
          {t(response)}
        </p>
      </form>
    </Popup>
  );
}

function Settings({ onClose }: { onClose: () => void }) {
  const t = useT();
  const { language, choose } = useLanguage();
  return (
    <Popup label="Settings" className="light" onClose={onClose}>
      <div className="plate" style={box(613, 231, 374, 277)} />
      <h2 style={box(613, 244, 374, 32)}>{t('Settings')}</h2>
      <label htmlFor="language" style={box(585, 348, 180, 30)}>
        {t('Language:')}
      </label>
      <select id="language" style={box(776, 350, 182, 28)} value={language} onChange={(e) => choose(e.target.value as Language)} autoFocus>
        {Object.entries(LANGUAGES).map(([code, name]) => (
          <option key={code} value={code}>
            {name}
          </option>
        ))}
      </select>
      <button type="button" className="ok" style={box(729, 427, 142, 28)} onClick={onClose}>
        {t('Ok')}
      </button>
    </Popup>
  );
}

/** One of the two lists, with a tick box on every row. */
function TransferList({ label, at, rows, picked, onPick }: { label: string; at: CSSProperties; rows: Transfer[]; picked: Set<string>; onPick: (next: Set<string>) => void }) {
  return (
    <ul className="transfers" style={at} aria-label={label}>
      {rows.map((t) => (
        <li key={t.id}>
          <label>
            <input
              type="checkbox"
              checked={picked.has(t.id)}
              onChange={() => {
                const next = new Set(picked);
                if (!next.delete(t.id)) next.add(t.id);
                onPick(next);
              }}
            />
            <span>{shownAccount(t.account)}</span>
            <b>{coins(t.amount)}</b>
            <time>{when(t.createdAt)}</time>
          </label>
        </li>
      ))}
    </ul>
  );
}
const NONE: Transfer[] = [];
const all = (rows: Transfer[]) => new Set(rows.map((t) => t.id));

/** The page after login: the player's points, and the way to the game. */
export function Menu() {
  const { me, reload, logout, setBalance } = useSession();
  const navigate = useNavigate();
  const t = useT();
  const language = useLanguage((s) => s.language);
  const message = (useLocation().state as { message?: string } | null)?.message;
  const [popup, setPopup] = useState<'transfer' | 'settings' | null>(null);
  const [multiplayer, setMultiplayer] = useState(false);
  const [response, setResponse] = useState(message ?? 'OK');
  const close = useCallback(() => setPopup(null), []);
  // The text that was pressed last lights up. The number makes a second press light it again.
  const [lit, setLit] = useState<{ x: number; y: number; w: number; h: number; n: number } | null>(null);
  /** A button drawn as text, which lights up when pressed. */
  const word = (label: string, [x, y, w, h]: [number, number, number, number], onClick: () => void, className = '') => (
    <Hot
      label={label}
      className={className}
      at={box(x, y, w, h)}
      onClick={() => {
        setLit((last) => ({ x, y, w, h, n: (last?.n ?? 0) + 1 }));
        onClick();
      }}
    />
  );

  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [take, setTake] = useState(new Set<string>());
  const [back, setBack] = useState(new Set<string>());
  const [receivables, transferables] = [waiting?.receivables ?? NONE, waiting?.transferables ?? NONE];

  const show = useCallback(
    (now: Waiting) => {
      setWaiting(now);
      setBalance(now.balance);
    },
    [setBalance],
  );
  // Transfers arrive while the page is open.
  useEffect(() => {
    const load = () => document.visibilityState === 'visible' && get<Waiting>('/transfers').then(show, () => {});
    void load();
    const t = setInterval(load, REFRESH_MS);
    return () => clearInterval(t);
  }, [show]);
  const end = async (path: 'receive' | 'reject' | 'cancel', rows: Transfer[], picked: Set<string>, done: string) => {
    const ids = rows.filter((t) => picked.has(t.id)).map((t) => t.id);
    if (!rows.length) return setResponse(path === 'receive' ? 'No points to receive' : 'No points to reject');
    if (!ids.length) return setResponse('Select a transfer first');
    setResponse('Please Wait...');
    try {
      const now = await post<Waiting & { settled: number }>(`/transfers/${path}`, { ids });
      show(now);
      setResponse(now.settled ? done : 'The other player was faster');
    } catch (err) {
      setResponse(errorMessage(err));
    }
  };
  const refresh = async () => {
    setResponse('Please Wait...');
    try {
      await Promise.all([reload(), new Promise((r) => setTimeout(r, WAIT_MS))]);
      show(await get<Waiting>('/transfers'));
      setResponse('OK');
    } catch (err) {
      setResponse(errorMessage(err));
    }
  };
  const leave = () => {
    setResponse('Please Wait...');
    void leaveFullScreen();
    void logout().then(() => navigate('/login', { replace: true, state: null }));
  };
  return (
    <Stage>
      <div className="login menu">
        <div className="fill" inert={popup !== null}>
          <h1 className="sr-only">Logged in</h1>
          <img src={menuArt} alt="" draggable={false} style={box(0, 0, 1600, 738)} />
          <output className="value" style={box(319, 19, 190, 30)} aria-label="Logged ID">
            {shownAccount(me?.username ?? '')}
          </output>
          <output className="value" style={box(734, 19, 260, 30)} aria-label="Points">
            {(multiplayer ? 0 : (me?.balance ?? 0)).toFixed(2)}
          </output>
          <input type="radio" name="wallet" style={box(88, 56, 124, 22)} aria-label="GK Points" checked={!multiplayer} onChange={() => setMultiplayer(false)} />
          <input type="radio" name="wallet" style={box(324, 56, 203, 22)} aria-label="Multiplayer Points" checked={multiplayer} onChange={() => setMultiplayer(true)} />

          <Hot label="Settings" at={box(228, 356, 76, 56)} onClick={() => setPopup('settings')} />
          <Hot label="Point Transfer" at={box(720, 132, 226, 146)} onClick={() => setPopup('transfer')} />
          <button type="button" className="authentic" style={box(700, 355.3, 260, 43.7)} onClick={() => navigate('/fairness')}>
            {language === 'en' ? <img src={authenticArt} alt="Check Authenticity" draggable={false} /> : <span>{t('Check Authenticity')}</span>}
          </button>
          <button
            type="button"
            className="game"
            style={box(1328, 70, 216, 42)}
            onClick={() => {
              void goLandscape();
              navigate('/play');
            }}
          >
            <img src={gameArt} alt="" draggable={false} />
            Fun Target
          </button>

          {lit && <img key={lit.n} className="glow" src={glowArt} alt="" draggable={false} style={{ ...box(0, 0, 1600, 738), clipPath: `inset(${(lit.y - 14) / 7.38}% ${(1600 - lit.x - lit.w - 16) / 16}% ${Math.max(0, 738 - lit.y - lit.h - 14) / 7.38}% ${(lit.x - 16) / 16}%)` }} />}
          {word('Update receivables', [94, 435, 162, 30], () => void refresh())}
          {word('Receive', [390, 437, 118, 28], () => void end('receive', receivables, take, 'Points received'))}
          {word('Reject receivables', [619, 437, 104, 28], () => void end('reject', receivables, take, 'Points sent back'))}
          {word('Update transferables', [834, 435, 188, 30], () => void refresh())}
          {word('Reject transferables', [1258, 437, 102, 28], () => void end('cancel', transferables, back, 'Transfer cancelled'))}
          <input type="checkbox" style={box(452, 631, 142, 21)} aria-label="Select all receivables" checked={receivables.length > 0 && receivables.every((t) => take.has(t.id))} onChange={(e) => setTake(e.target.checked ? all(receivables) : new Set())} />
          <TransferList label="Receivables" at={box(104, 482, 690, 144)} rows={receivables} picked={take} onPick={setTake} />
          <TransferList label="Transferables" at={box(834, 482, 656, 144)} rows={transferables} picked={back} onPick={setBack} />
          <input type="checkbox" style={box(981, 631, 142, 21)} aria-label="Select all transferables" checked={transferables.length > 0 && transferables.every((t) => back.has(t.id))} onChange={(e) => setBack(e.target.checked ? all(transferables) : new Set())} />
          <p role="status" className="result" style={box(300, 666, 1000, 26)}>
            {t(response)}
          </p>
          {word('Refresh', [125, 707, 108, 27], () => void refresh(), 'low')}
          {word('Logout', [1355, 705, 106, 27], leave, 'low')}
        </div>
        {popup === 'transfer' && <PointTransfer onClose={close} onSent={show} />}
        {popup === 'settings' && <Settings onClose={close} />}
      </div>
    </Stage>
  );
}
