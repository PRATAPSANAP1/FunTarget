export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

// The access token lives only in memory; the refresh token is an httpOnly cookie scripts cannot read.
let accessToken: string | null = null;
let expiresAt = 0;
let refreshing: Promise<string | null> | null = null;
// Lasts through a reload but not past closing the tab, so opening the website again always asks for a login.
const OPEN_KEY = 'ft_open';
const signedInHere = () => {
  try {
    return sessionStorage.getItem(OPEN_KEY) !== null;
  } catch {
    return accessToken !== null; // storage is blocked: signed in until the page is left
  }
};
const listeners = new Set<(token: string | null) => void>();

export function setSession(session: { accessToken: string; expiresInSec: number } | null) {
  accessToken = session?.accessToken ?? null;
  expiresAt = session ? Date.now() + session.expiresInSec * 1000 : 0;
  try {
    if (session) sessionStorage.setItem(OPEN_KEY, '1');
    else sessionStorage.removeItem(OPEN_KEY);
  } catch {
    /* storage is blocked */
  }
  listeners.forEach((fn) => fn(accessToken));
}

export const onToken = (fn: (token: string | null) => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

async function send(path: string, init: RequestInit = {}) {
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      credentials: 'same-origin',
      ...init,
      headers: {
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        'X-Requested-With': 'fun-target',
        ...init.headers,
      },
    });
  } catch {
    throw new ApiError(0, 'OFFLINE', 'We cannot reach the server. Check your connection and try again.');
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, body?.error?.code ?? 'ERROR', body?.error?.message ?? 'The server is not responding. Please try again.');
  return body;
}

/** One refresh at a time, shared by every caller. Resolves to null when signed out. */
export function refreshSession(): Promise<string | null> {
  if (!signedInHere()) {
    setSession(null);
    return Promise.resolve(null);
  }
  refreshing ??= send('/auth/refresh', { method: 'POST' })
    .then((body) => {
      setSession(body.data);
      return accessToken;
    })
    .catch((err) => {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setSession(null);
        return null;
      }
      throw err;
    })
    .finally(() => (refreshing = null));
  return refreshing;
}

export async function getToken(): Promise<string | null> {
  return accessToken && expiresAt - Date.now() > 30_000 ? accessToken : refreshSession();
}

type Query = Record<string, string | number | undefined | null>;
const withQuery = (path: string, query?: Query) => {
  const entries = Object.entries(query ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== '');
  return entries.length ? `${path}?${new URLSearchParams(entries.map(([k, v]) => [k, String(v)]))}` : path;
};

/** Returns the full `{ data, meta }` body. `anonymous` skips the token for public endpoints. */
export async function request<T>(method: string, path: string, opts: { body?: unknown; query?: Query; anonymous?: boolean } = {}): Promise<T> {
  const run = (token: string | null) =>
    send(withQuery(path, opts.query), {
      method,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  if (opts.anonymous) return run(null);
  try {
    return await run(await getToken());
  } catch (err) {
    if (!(err instanceof ApiError) || err.status !== 401) throw err;
    const token = await refreshSession();
    if (!token) throw err;
    return run(token);
  }
}

export const get = <T>(path: string, query?: Query) => request<{ data: T }>('GET', path, { query }).then((b) => b.data);
export const getPublic = <T>(path: string, query?: Query) => request<{ data: T }>('GET', path, { query, anonymous: true }).then((b) => b.data);
export const post = <T>(path: string, body?: unknown) => request<{ data: T }>('POST', path, { body }).then((b) => b.data);
export const patch = <T>(path: string, body: unknown) => request<{ data: T }>('PATCH', path, { body }).then((b) => b.data);
export const errorMessage = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong. Please try again.');
