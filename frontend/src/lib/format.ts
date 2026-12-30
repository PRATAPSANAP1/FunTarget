import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from './api';

const number = new Intl.NumberFormat('en');
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
export const coins = (n: number) => number.format(n);
/** The centre ball's pictures, in the order of Circle_image1 to Circle_image4. The third doubles every reward. */
export const PICTURES = ['Coins', 'Wooden chest', 'Double Bonus', 'Silver chest'] as const;
export const short = (n: number) => (Math.abs(n) < 10_000 ? number.format(n) : compact.format(n));
export const when = (v: string | number | null) => (v ? dateTime.format(new Date(v)) : 'Never');

/** Loads data, exposes errors, and optionally polls while the tab is visible. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[], pollMs?: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(async () => {
    const id = ++latest.current;
    try {
      const value = await load();
      if (id === latest.current) {
        setData(value);
        setError(null);
      }
    } catch (err) {
      if (id === latest.current) setError(errorMessage(err));
    }
  }, deps);
  useEffect(() => {
    void reload();
    const timer = pollMs ? setInterval(() => document.visibilityState === 'visible' && void reload(), pollMs) : undefined;
    return () => {
      latest.current++;
      clearInterval(timer);
    };
  }, [reload, pollMs]);
  return { data, error, reload };
}

/** Shown in front of an account number. It is not part of the stored account. */
export const ACCOUNT_PREFIX = 'GK';
/** A typed account without the prefix, which may or may not have been typed. */
export const accountOf = (typed: string) => typed.trim().replace(new RegExp(`^${ACCOUNT_PREFIX}\\s*(?=\\d{8}$)`, 'i'), '');
export const shownAccount = (account: string) => (/^\d{8}$/.test(account) ? ACCOUNT_PREFIX + account : account);
