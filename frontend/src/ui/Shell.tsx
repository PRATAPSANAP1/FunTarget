import { motion } from 'framer-motion';
import { LogOut, Menu, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { coins } from '../lib/format';
import { useSession } from '../lib/session';
import { Avatar, Loading, Logo } from './kit';
import { OpeningTable, Stage } from './Stage';

export function Shell() {
  const { status, me, logout } = useSession();
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    setOpen(false);
    window.scrollTo(0, 0);
  }, [pathname]);

  const links = [
    ['/lobby', 'Lobby'],
    ['/leaderboard', 'Leaderboard'],
    ['/fairness', 'Fairness'],
    ...(me ? [['/dashboard', 'Dashboard']] : []),
    ...(me?.admin ? [['/admin', 'Admin']] : []),
  ] as [string, string][];
  const linkClass = ({ isActive }: { isActive: boolean }) => `flex min-h-11 items-center rounded-lg px-3 font-semibold hover:text-bright ${isActive ? 'text-bright' : 'text-white'}`;

  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-gold focus:p-3 focus:text-ink">
        Skip to content
      </a>
      <header className="sticky top-0 z-30 border-b border-line bg-ink/95">
        <div className="mx-auto flex h-16 max-w-[1240px] items-center gap-3 px-4">
          <Link to="/home" aria-label="FUN TARGET home">
            <Logo className="text-2xl sm:text-3xl" />
          </Link>
          <nav className="ml-4 hidden gap-1 md:flex" aria-label="Main">
            {links.map(([to, name]) => (
              <NavLink key={to} to={to} className={linkClass}>
                {name}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            {status === 'signedIn' && me && (
              <Link to="/dashboard" className="flex items-center gap-2 rounded-full bg-coal py-1 pl-1 pr-3 ring-1 ring-line" aria-label={`${me.displayName}, ${coins(me.balance)} coins`}>
                <Avatar name={me.avatar} size={34} />
                <span className="font-display text-xl font-extrabold leading-none text-bright">{coins(me.balance)}</span>
              </Link>
            )}
            {status === 'signedIn' && (
              <button className="hidden h-11 w-11 place-items-center rounded-lg text-mute hover:text-white md:grid" onClick={() => void logout().then(() => navigate('/'))} aria-label="Sign out">
                <LogOut size={20} />
              </button>
            )}
            {status === 'signedOut' && (
              <>
                <Link to="/login" className="hidden min-h-11 items-center px-3 font-semibold hover:text-bright sm:flex">
                  Sign in
                </Link>
                <Link to="/register" className="btn btn-gold whitespace-nowrap">
                  Play free
                </Link>
              </>
            )}
            <button className="grid h-11 w-11 place-items-center md:hidden" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Menu">
              {open ? <X /> : <Menu />}
            </button>
          </div>
        </div>
        {open && (
          <nav className="border-t border-line px-3 py-2 md:hidden" aria-label="Mobile">
            {links.map(([to, name]) => (
              <NavLink key={to} to={to} className={linkClass}>
                {name}
              </NavLink>
            ))}
            {status === 'signedIn' ? (
              <button className="flex min-h-11 items-center px-3 font-semibold" onClick={() => void logout().then(() => navigate('/'))}>
                Sign out
              </button>
            ) : (
              <NavLink to="/login" className={linkClass}>
                Sign in
              </NavLink>
            )}
          </nav>
        )}
      </header>
      <motion.main id="main" key={pathname.split('/')[1]} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="flex-1">
        <Outlet />
      </motion.main>
      <footer className="border-t border-line bg-coal">
        <div className="mx-auto grid max-w-[1240px] gap-6 px-4 py-10 md:grid-cols-[1.6fr_1fr_1fr]">
          <div>
            <Logo className="text-2xl" />
            <p className="mt-3 max-w-[48ch] text-mute">A free game played with virtual coins. Coins cannot be bought, sold, withdrawn or exchanged for money or prizes.</p>
          </div>
          <nav className="grid content-start" aria-label="Game">
            {links.slice(0, 3).map(([to, name]) => (
              <Link key={to} to={to} className="flex min-h-9 items-center text-mute hover:text-white">
                {name}
              </Link>
            ))}
          </nav>
          <nav className="grid content-start" aria-label="Policies and support">
            {[
              ['/terms', 'Terms of use'],
              ['/privacy', 'Privacy'],
              ['/support', 'Support and healthy play'],
            ].map(([to, name]) => (
              <Link key={to} to={to!} className="flex min-h-9 items-center text-mute hover:text-white">
                {name}
              </Link>
            ))}
          </nav>
        </div>
      </footer>
    </div>
  );
}

export function RequireAuth({ admin }: { admin?: boolean }) {
  const { status, me } = useSession();
  const location = useLocation();
  if (status === 'loading' && location.pathname === '/menu') return <Stage>{null}</Stage>;
  if (status === 'loading') return location.pathname.startsWith('/play') ? <OpeningTable /> : <Loading label="Signing you in" />;
  if (status === 'signedOut') return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (admin && !me?.admin) return <Navigate to="/lobby" replace />;
  return <Outlet />;
}

export const Wrap = ({ children, className = '' }: { children: React.ReactNode; className?: string }) => <div className={`mx-auto w-full max-w-[1240px] px-4 py-8 md:py-12 ${className}`}>{children}</div>;
