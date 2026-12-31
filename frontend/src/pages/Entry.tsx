import { useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import { Navigate, useLocation } from 'react-router';
import bannerArt from '../assets/banner-lit.webp';
import coinsArt from '../assets/coins.webp';
import hubArt from '../assets/hub.webp';
import logoArt from '../assets/logo.webp';
import tableArt from '../assets/table.webp';
import wheelArt from '../assets/wheel.webp';
import { errorMessage, getPublic } from '../lib/api';
import { ACCOUNT_PREFIX, accountOf } from '../lib/format';
import { useLanguage, useT } from '../lib/i18n';
import { landing, useSession } from '../lib/session';
import type { RoomSummary } from '../lib/types';
import { goLandscape, OpeningTable, Stage } from '../ui/Stage';
import { menuPictures } from './Menu';

const loginFiles = import.meta.glob<string>('../assets/login/*.webp', { eager: true, import: 'default' });
/** Login picture parts by file name. */
const part = (name: string) => loginFiles[`../assets/login/${name}.webp`]!;

/** Where CLOSE goes when the browser will not let a page close its own tab. */
const OUTSIDE = 'https://www.google.com/';
const SPLASH_MS = 3000;

/** The way in: logo, then login on the same page, then the menu. */
export function Entry() {
  const [splash, setSplash] = useState(true);
  const status = useSession((s) => s.status);
  useEffect(() => {
    // Fetched behind the logo so the next screens appear at once.
    for (const src of [...Object.values(loginFiles), tableArt, wheelArt, hubArt, coinsArt, bannerArt]) new Image().src = src;
    const t = setTimeout(() => setSplash(false), SPLASH_MS);
    return () => clearTimeout(t);
  }, []);
  if (splash || status === 'loading')
    return (
      <Stage onClick={() => setSplash(false)}>
        <img className="splash" src={logoArt} alt="Funrep" />
      </Stage>
    );
  return <LoginScreen />;
}

function leaveWebsite() {
  window.close(); // works for the installed app and for tabs opened by a link
  location.replace(OUTSIDE);
}

const GREETING = 'Please Now Login';
const GOODBYE = 'Logged out successfully!';

/** Position on the 1600x738 login design. */
const box = (x: number, y: number, w: number, h: number): CSSProperties => ({ left: `${x / 16}%`, top: `${y / 7.38}%`, width: `${w / 16}%`, height: `${h / 7.38}%` });

const Art = ({ name, at, fill, glow }: { name: string; at: CSSProperties; fill?: boolean; glow?: boolean }) => <img src={part(name)} alt="" draggable={false} style={at} className={`${fill ? '' : 'object-contain'} ${glow ? 'glow' : ''}`} />;

export function LoginScreen() {
  const { status, me, loggedOut, start } = useSession();
  const t = useT();
  const english = useLanguage((s) => s.language === 'en');
  const from = (useLocation().state as { from?: string } | null)?.from;
  const [response, setResponse] = useState({ text: loggedOut ? GOODBYE : GREETING, error: false });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    // Fetched while the player types, so the next pages open at once.
    for (const src of [...menuPictures, tableArt]) new Image().src = src;
    void import('../game/GamePage').catch(() => {});
  }, []);
  if (status === 'signedIn') return <Navigate to={landing(from, !!me?.admin)} replace />;

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const d = new FormData(e.currentTarget);
    void goLandscape();
    setBusy(true);
    setResponse({ text: 'Please Wait...', error: false });
    try {
      await start('/auth/login', { email: accountOf(String(d.get('account'))), password: String(d.get('password')) });
    } catch (err) {
      setResponse({ text: errorMessage(err), error: true });
      setBusy(false);
    }
  };
  return (
    <Stage>
      <h1 className="sr-only">Login</h1>
      <form className="login" onSubmit={(e) => void submit(e)}>
        <Art name="background" at={box(0, 0, 1600, 738)} fill />
        <Art name="bar" at={box(0, 151, 1600, 142)} fill glow />
        <Art name="shield" at={box(385, 40, 590, 404)} glow />
        <Art name="mascot" at={box(60, 298, 400, 262)} glow />
        <Art name="tagline-1" at={box(870, 300, 516, 56)} />
        <Art name="tagline-2" at={box(1234, 380, 368, 56)} />
        <Art name="response" at={box(6, 4, 232, 40)} />
        <p role={response.error ? 'alert' : 'status'} className="response" style={box(250, 4, 1300, 40)}>
          {english && response.text === GREETING ? <img src={part('please-now-login')} alt={GREETING} draggable={false} /> : t(response.text)}
        </p>
        <Art name="account" at={box(60, 570, 302, 60)} />
        <Art name="password" at={box(60, 640, 348, 64)} />
        <Art name="field" at={box(410, 580, 280, 46)} fill />
        <Art name="field" at={box(410, 654, 280, 46)} fill />
        <input className="account" style={box(418, 585, 264, 36)} name="account" aria-label="Account" title="Account number" placeholder="00000000" autoComplete="off" autoCapitalize="none" spellCheck={false} required maxLength={254} />
        <span className="prefix" style={box(418, 585, 48, 36)} aria-hidden="true">{ACCOUNT_PREFIX}</span>
        <input style={box(418, 659, 264, 36)} name="password" type="password" aria-label="Password" autoComplete="current-password" required maxLength={128} />
        <button className="enter" style={box(742, 652, 198, 88)} aria-label="Enter" disabled={busy}>
          <img src={part('enter')} alt="" draggable={false} />
        </button>
        <button type="button" className="leave" style={box(1158, 472, 220, 266)} aria-label="Close" onClick={leaveWebsite}>
          <img className="emblem" src={part('emblem')} alt="" draggable={false} />
          <img className="sign" src={part('close')} alt="" draggable={false} />
          <img className="sign red" src={part('close-red')} alt="" draggable={false} />
        </button>
      </form>
    </Stage>
  );
}

const TABLE_CHIPS = [1, 5, 10, 50, 100, 500, 1000, 5000];

/** Seats a player who chose the game: back at their table, or at the open one that uses most of the pictured chips. */
export function PickTable() {
  const current = useSession((s) => s.me?.currentRoomId);
  const [to, setTo] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    getPublic<RoomSummary[]>('/rooms').then(
      (rooms) => {
        const match = (r: RoomSummary) => TABLE_CHIPS.filter((c) => r.chips.includes(c)).length;
        const open = rooms.filter((r) => r.status === 'OPEN' && (r.id === current || (!r.requiresCode && r.seatsTaken < r.capacity)));
        const best = open.find((r) => r.id === current) ?? open.sort((a, b) => match(b) - match(a))[0];
        if (!best) setProblem('No table is free right now');
        setTo(best ? `/play/${best.id}` : '/menu');
      },
      (err) => {
        setProblem(errorMessage(err));
        setTo('/menu');
      },
    );
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return to ? <Navigate to={to} replace state={problem ? { message: problem } : null} /> : <OpeningTable />;
}
