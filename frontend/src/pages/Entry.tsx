import { useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import { Navigate, useLocation } from 'react-router';
import bannerArt from '../assets/banner-lit.webp';
import coinsArt from '../assets/coins.webp';
import loginArt from '../assets/login/background.webp';
import closeRedArt from '../assets/login/close-red.webp';
import emblemGlow from '../assets/login/emblem-glow.webp';
import enterGlow from '../assets/login/enter-glow.webp';
import hubArt from '../assets/hub.webp';
import logoArt from '../assets/logo.webp';
import wheelArt from '../assets/wheel.webp';
import { errorMessage, getPublic } from '../lib/api';
import { ACCOUNT_PREFIX, accountOf } from '../lib/format';
import { useT } from '../lib/i18n';
import { landing, useSession } from '../lib/session';
import type { RoomSummary } from '../lib/types';
import { goLandscape, OpeningTable, Stage, tablePictures } from '../ui/Stage';
import { menuPictures } from './Menu';

/** Where CLOSE goes when the browser will not let a page close its own tab. */
const OUTSIDE = 'https://www.google.com/';
const SPLASH_MS = 500;

/** The way in: logo, then login on the same page, then the menu. */
export function Entry() {
  const [splash, setSplash] = useState(true);
  const status = useSession((s) => s.status);
  useEffect(() => {
    // Fetched behind the logo so the next screens appear at once.
    for (const src of [loginArt, closeRedArt, emblemGlow, enterGlow, ...tablePictures, wheelArt, hubArt, coinsArt, bannerArt]) new Image().src = src;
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

export function LoginScreen() {
  const { status, me, loggedOut, start } = useSession();
  const t = useT();
  const from = (useLocation().state as { from?: string } | null)?.from;
  const [response, setResponse] = useState({ text: loggedOut ? GOODBYE : GREETING, error: false });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    // Fetched while the player types, so the next pages open at once.
    for (const src of [...menuPictures, ...tablePictures]) new Image().src = src;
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
        <img src={loginArt} alt="" draggable={false} style={box(0, 0, 1600, 738)} />
        <p role={response.error ? 'alert' : 'status'} className="response" style={box(256, 4, 1300, 34)}>
          {t(response.text)}
        </p>
        <input className="account" style={box(456, 584, 194, 34)} name="account" aria-label="Account" title="Account number" autoComplete="off" autoCapitalize="none" spellCheck={false} required maxLength={254} />
        <span className="prefix" style={box(456, 584, 46, 34)} aria-hidden="true">{ACCOUNT_PREFIX}</span>
        <input style={box(456, 653, 193, 34)} name="password" type="password" aria-label="Password" autoComplete="current-password" required maxLength={128} />
        <button className="enter" style={box(752, 662, 178, 70)} aria-label="Enter" disabled={busy}>
          <img className="light" src={enterGlow} alt="" draggable={false} />
        </button>
        <button type="button" className="leave" style={box(1158, 472, 220, 262)} aria-label="Close" onClick={leaveWebsite}>
          <img className="light" src={emblemGlow} alt="" draggable={false} />
          <img className="red" src={closeRedArt} alt="" draggable={false} />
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
