import { create } from 'zustand';
import { ApiError, get, onToken, refreshSession, request, setSession } from './api';
import type { Me } from './types';

interface SessionStore {
  status: 'loading' | 'signedOut' | 'signedIn';
  me: Me | null;
  /** The player has just logged out, or was logged out for not betting: the login page says so. */
  loggedOut: boolean;
  restore: () => Promise<void>;
  reload: () => Promise<void>;
  start: (path: '/auth/login' | '/auth/register', body: object) => Promise<void>;
  logout: () => Promise<void>;
  setBalance: (balance: number) => void;
}

/** Where a player goes after signing in: the page they asked for, but always the menu before a table. */
export const landing = (from?: string, admin = false) => (from && !from.startsWith('/play') ? from : admin ? '/admin' : '/menu');

export const useSession = create<SessionStore>((set, state) => ({
  status: 'loading',
  me: null,
  loggedOut: false,
  async restore() {
    try {
      if (await refreshSession()) await state().reload();
      else set({ status: 'signedOut', me: null });
    } catch {
      set({ status: 'signedOut', me: null });
    }
  },
  async reload() {
    set({ me: await get<Me>('/users/me'), status: 'signedIn' });
  },
  async start(path, body) {
    const res = await request<{ data: { accessToken: string; expiresInSec: number } }>('POST', path, { body, anonymous: true });
    setSession(res.data);
    set({ loggedOut: false });
    await state().reload();
  },
  async logout() {
    try {
      await request('POST', '/auth/logout', { anonymous: true });
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
    }
    set({ loggedOut: true });
    setSession(null);
  },
  setBalance: (balance) => set((s) => (s.me ? { me: { ...s.me, balance } } : s)),
}));

onToken((token) => {
  if (!token) useSession.setState({ status: 'signedOut', me: null });
});
