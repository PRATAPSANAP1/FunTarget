import { Crown, Flame, Gem, Ghost, Loader2, Rocket, Star, Trophy, X, Zap, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from 'react';
import { errorMessage } from '../lib/api';
import type { Page } from '../lib/types';

export const AVATARS: Record<string, LucideIcon> = { crown: Crown, gem: Gem, flame: Flame, star: Star, rocket: Rocket, zap: Zap, ghost: Ghost, trophy: Trophy };

export function Avatar({ name, size = 36 }: { name: string; size?: number }) {
  const Icon = AVATARS[name] ?? Crown;
  return (
    <span className="grid flex-none place-items-center rounded-full bg-red text-bright ring-1 ring-gold" style={{ width: size, height: size }}>
      <Icon size={size * 0.52} aria-hidden />
    </span>
  );
}

/** Winning numbers use the same colour as their wheel segment. */
export function Ball({ n, className = '' }: { n: number; className?: string }) {
  return <span className={`ball text-bright ring-1 ring-gold ${n % 2 ? 'bg-ink' : 'bg-red'} ${className}`}>{n}</span>;
}

export function Logo({ className = 'text-3xl' }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-[.3em] font-display font-black leading-none text-bright ${className}`}>
      <img src="/favicon.svg" alt="" className="h-[1em] w-[1em]" />
      FUN TARGET
    </span>
  );
}

export function Field({ label, hint, error, ...input }: { label: string; hint?: string; error?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-semibold">
        {label}
      </label>
      <input id={id} className="input" aria-invalid={!!error} aria-describedby={hint || error ? `${id}-d` : undefined} {...input} />
      {(error || hint) && (
        <p id={`${id}-d`} className={`mt-1 text-sm ${error ? 'text-ember' : 'text-mute'}`}>
          {error || hint}
        </p>
      )}
    </div>
  );
}

export function Notice({ tone = 'error', children }: { tone?: 'error' | 'ok'; children: ReactNode }) {
  return (
    <p role={tone === 'error' ? 'alert' : 'status'} className={`rounded-lg px-3 py-2 text-sm ring-1 ${tone === 'error' ? 'bg-red/25 ring-ember/60' : 'bg-gold/15 ring-gold/60'}`}>
      {children}
    </p>
  );
}

export function Loading({ label = 'Loading' }: { label?: string }) {
  return (
    <p className="flex items-center justify-center gap-2 py-10 text-mute" role="status">
      <Loader2 className="animate-spin" size={18} aria-hidden /> {label}
    </p>
  );
}

/** Renders loading and error states once, so every screen handles them the same way. */
export function Loaded<T>({ state, children }: { state: { data: T | null; error: string | null; reload: () => void }; children: (data: T) => ReactNode }) {
  if (state.data !== null) return <>{children(state.data)}</>;
  if (state.error)
    return (
      <div className="grid justify-items-start gap-3 py-6">
        <Notice>{state.error}</Notice>
        <button className="btn btn-dark" onClick={state.reload}>
          Try again
        </button>
      </div>
    );
  return <Loading />;
}

/** Form with pending and error handling. `onSubmit` returns an optional success message. */
export function ActionForm({ onSubmit, submit, children, className = 'grid gap-4', buttonClass = 'btn-gold' }: { onSubmit: (data: FormData) => Promise<string | void>; submit: string; children: ReactNode; className?: string; buttonClass?: string }) {
  const [state, setState] = useState<{ busy: boolean; error?: string; ok?: string }>({ busy: false });
  const handle = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (state.busy) return;
    const data = new FormData(e.currentTarget);
    setState({ busy: true });
    try {
      setState({ busy: false, ok: (await onSubmit(data)) || undefined });
    } catch (err) {
      setState({ busy: false, error: errorMessage(err) });
    }
  };
  return (
    <form onSubmit={handle} className={className}>
      {children}
      {state.error && <Notice>{state.error}</Notice>}
      {state.ok && <Notice tone="ok">{state.ok}</Notice>}
      <button className={`btn ${buttonClass}`} disabled={state.busy}>
        {state.busy && <Loader2 className="animate-spin" size={18} aria-hidden />}
        {submit}
      </button>
    </form>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
  }, []);
  return (
    <dialog ref={ref} onClose={onClose} onClick={(e) => e.target === ref.current && ref.current.close()} className="panel m-auto max-h-[90dvh] w-[min(560px,calc(100vw-2rem))] overflow-y-auto p-0 text-white backdrop:bg-black/75">
      <div className="p-4 sm:p-5">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-2xl">{title}</h2>
          <button className="grid h-11 w-11 place-items-center rounded-lg text-mute hover:text-white" onClick={() => ref.current!.close()} aria-label="Close">
            <X size={22} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export interface Column<T> {
  head: string;
  cell: (row: T) => ReactNode;
  right?: boolean;
  /** Takes the full width of a stacked card. */
  wide?: boolean;
}

/** `stack` turns each row into a card on phones and tablets, headed by the first column. The roles keep it a table for screen readers. */
export function Table<T>({ rows, columns, keyOf, empty, stack }: { rows: T[]; columns: Column<T>[]; keyOf: (row: T) => string; empty: string; stack?: boolean }) {
  if (rows.length === 0) return <p className="py-8 text-center text-mute">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table role="table" className={`w-full text-left text-[15px] ${stack ? 'stack lg:min-w-max' : 'min-w-max'}`}>
        <thead role="rowgroup">
          <tr role="row" className="text-sm text-mute">
            {columns.map((c) => (
              <th key={c.head} role="columnheader" className={`px-3 py-2 font-semibold ${c.right ? 'text-right' : ''}`}>
                {c.head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((r) => (
            <tr key={keyOf(r)} role="row" className="border-t border-line">
              {columns.map((c) => (
                <td key={c.head} role="cell" data-label={c.head} className={`px-3 py-2.5 ${c.right ? 'text-right tabular-nums' : ''} ${c.wide ? 'wide' : ''}`}>
                  {c.cell(r)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Pager({ meta, onPage }: { meta: Page<unknown>['meta']; onPage: (page: number) => void }) {
  if (meta.pages <= 1) return null;
  return (
    <nav className="mt-3 flex items-center justify-between gap-3" aria-label="Pages">
      <button className="btn btn-dark" disabled={meta.page <= 1} onClick={() => onPage(meta.page - 1)}>
        Previous
      </button>
      <span className="text-sm text-mute">
        Page {meta.page} of {meta.pages}
      </span>
      <button className="btn btn-dark" disabled={meta.page >= meta.pages} onClick={() => onPage(meta.page + 1)}>
        Next
      </button>
    </nav>
  );
}

export function Stat({ label, value, note }: { label: string; value: ReactNode; note?: string }) {
  return (
    <div className="panel min-w-0 p-4">
      <p className="text-sm text-mute">{label}</p>
      <p className="mt-1 font-display text-4xl font-extrabold leading-none">{value}</p>
      {note && <p className="mt-1.5 text-sm text-mute">{note}</p>}
    </div>
  );
}

export function Tabs<K extends string>({ tabs, value, onChange, label }: { tabs: readonly (readonly [K, string])[]; value: K; onChange: (k: K) => void; label: string }) {
  return (
    <div className="flex gap-1 overflow-x-auto" role="group" aria-label={label}>
      {tabs.map(([k, name]) => (
        <button key={k} aria-pressed={k === value} onClick={() => onChange(k)} className={`min-h-11 flex-none rounded-lg px-4 font-semibold ${k === value ? 'bg-gold text-ink' : 'text-mute hover:bg-coal-2 hover:text-white'}`}>
          {name}
        </button>
      ))}
    </div>
  );
}
