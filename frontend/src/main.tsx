import { MotionConfig } from 'framer-motion';
import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Link, RouterProvider, useRouteError } from 'react-router';
import './index.css';
import { useSession } from './lib/session';
import { ForgotPage, RegisterPage, ResetPage } from './pages/Auth';
import { Entry, LoginScreen, PickTable } from './pages/Entry';
import { Fairness } from './pages/Fairness';
import { Home } from './pages/Home';
import { Leaderboard } from './pages/Leaderboard';
import { Lobby } from './pages/Lobby';
import { Menu } from './pages/Menu';
import { Privacy, Support, Terms } from './pages/Policies';
import { Loading } from './ui/kit';
import { RequireAuth, Shell, Wrap } from './ui/Shell';
import { OpeningTable } from './ui/Stage';

const GamePage = lazy(() => import('./game/GamePage'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Admin = lazy(() => import('./admin/Admin'));
const wait = (el: React.ReactNode, meanwhile = <Loading />) => <Suspense fallback={meanwhile}>{el}</Suspense>;

function NotFound() {
  const error = useRouteError();
  return (
    <Wrap>
      <h1 className="text-5xl">{error ? 'This page stopped working' : 'Page not found'}</h1>
      <p className="mt-3 text-mute">{error ? 'Reload the page to try again.' : 'The link may be old or mistyped.'}</p>
      <Link to="/home" className="btn btn-gold mt-6" reloadDocument={!!error}>
        Go to the home page
      </Link>
    </Wrap>
  );
}

const router = createBrowserRouter([
  {
    errorElement: <NotFound />,
    children: [
      {
        element: <Shell />,
        children: [
          { path: '/home', element: <Home /> },
          { path: '/register', element: <RegisterPage /> },
          { path: '/forgot-password', element: <ForgotPage /> },
          { path: '/reset-password', element: <ResetPage /> },
          { path: '/lobby', element: <Lobby /> },
          { path: '/leaderboard', element: <Leaderboard /> },
          { path: '/fairness/:roundId?', element: <Fairness /> },
          { path: '/terms', element: <Terms /> },
          { path: '/privacy', element: <Privacy /> },
          { path: '/support', element: <Support /> },
          { element: <RequireAuth />, children: [{ path: '/dashboard/:tab?', element: wait(<Dashboard />) }] },
          { element: <RequireAuth admin />, children: [{ path: '/admin/:tab?', element: wait(<Admin />) }] },
          { path: '*', element: <NotFound /> },
        ],
      },
      { path: '/', element: <Entry /> },
      { path: '/login', element: <LoginScreen /> },
      { element: <RequireAuth />, children: [{ path: '/menu', element: <Menu /> }] },
      { element: <RequireAuth />, children: [{ path: '/play', element: <PickTable /> }] },
      { element: <RequireAuth />, children: [{ path: '/play/:roomId', element: wait(<GamePage />, <OpeningTable />) }] },
    ],
  },
]);

void useSession.getState().restore();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <RouterProvider router={router} />
    </MotionConfig>
  </StrictMode>,
);
