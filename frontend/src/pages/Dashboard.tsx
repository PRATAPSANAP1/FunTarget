import * as Icons from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { get, patch, post, request } from '../lib/api';
import { coins, useLoad, when } from '../lib/format';
import { useSession } from '../lib/session';
import type { Page, RoomState } from '../lib/types';
import { BarChart } from '../ui/BarChart';
import { ActionForm, Avatar, AVATARS, Ball, Field, Loaded, Pager, Stat, Table, Tabs } from '../ui/kit';
import { Wrap } from '../ui/Shell';

const tabs = [
  ['overview', 'Overview'],
  ['history', 'Game history'],
  ['wallet', 'Wallet'],
  ['achievements', 'Achievements'],
  ['notifications', 'Notifications'],
  ['settings', 'Settings'],
] as const;
type Tab = (typeof tabs)[number][0];

interface HistoryRow { id: string; roundId: string; roundNumber: number; roomName: string; winningNumber: number; totalBet: number; reward: number; createdAt: string }
interface TxRow { id: string; type: string; amount: number; balanceAfter: number; reference: string; note: string | null; roundNumber: number | null; roomName: string | null; createdAt: string }

export const TX_NAMES: Record<string, string> = { INITIAL_GRANT: 'Welcome coins', BET: 'Bet placed', BET_REFUND: 'Bet cancelled', REWARD: 'Reward', ADMIN_GRANT: 'Added by staff', ADMIN_DEDUCTION: 'Removed by staff', TRANSFER_OUT: 'Points sent', TRANSFER_IN: 'Points received', TRANSFER_REFUND: 'Transfer returned' };
export const signed = (n: number) => <span className={n > 0 ? 'text-bright' : ''}>{n > 0 ? '+' : ''}{coins(n)}</span>;

function Overview() {
  const { statistics: s } = useSession((x) => x.me!);
  const current = useLoad(() => get<RoomState | null>('/game/current'), []);
  const activity = useLoad(() => get<{ day: string; rounds: number; totalReward: number }[]>('/users/me/activity', { days: 14 }), []);
  const label = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
  return (
    <div className="grid gap-5">
      <Loaded state={current}>
        {(c) => (
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-[14px] bg-[#5f110c] p-5">
            <div>
              <h2 className="text-3xl">{c ? `You are seated in ${c.room.name}` : 'You are not in a room'}</h2>
              <p className="mt-1 text-[#f0d9d2]">{c ? `Round ${c.round?.roundNumber ?? 1}. ${c.myBets.length ? 'You have a bet in play.' : 'No bet placed yet.'}` : 'Pick a table and the wheel starts turning.'}</p>
            </div>
            <Link className="btn btn-gold" to={c ? `/play/${c.room.id}` : '/lobby'}>
              {c ? 'Return to the table' : 'Go to the lobby'}
            </Link>
          </div>
        )}
      </Loaded>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Rounds played" value={coins(s.roundsPlayed)} />
        <Stat label="Wins and losses" value={`${coins(s.wins)} / ${coins(s.losses)}`} note={s.roundsPlayed ? `${Math.round((s.wins / s.roundsPlayed) * 100)}% of rounds won` : undefined} />
        <Stat label="Biggest reward" value={coins(s.biggestReward)} note={`${coins(s.totalReward)} in total`} />
        <Stat label="Best streak" value={coins(s.bestStreak)} note={`${coins(s.currentStreak)} right now`} />
      </div>
      <Loaded state={activity}>
        {(days) => (
          <div className="grid gap-3 lg:grid-cols-2">
            <BarChart title="Rounds per day, last 14 days" unit="rounds" bars={days.map((d) => ({ label: label(d.day), value: d.rounds }))} />
            <BarChart title="Coins won per day, last 14 days" unit="coins" bars={days.map((d) => ({ label: label(d.day), value: d.totalReward }))} />
          </div>
        )}
      </Loaded>
    </div>
  );
}

function History() {
  const [page, setPage] = useState(1);
  const [outcome, setOutcome] = useState<'' | 'won' | 'lost'>('');
  const state = useLoad(() => request<Page<HistoryRow>>('GET', '/game/history', { query: { page, outcome } }), [page, outcome]);
  return (
    <>
      <Tabs label="Outcome" tabs={[['', 'All'], ['won', 'Won'], ['lost', 'Lost']] as const} value={outcome} onChange={(v) => (setOutcome(v), setPage(1))} />
      <div className="panel mt-4 p-3">
        <Loaded state={state}>
          {({ data, meta }) => (
            <>
              <Table
                rows={data}
                keyOf={(r) => r.id}
                empty="No rounds here yet."
                columns={[
                  { head: 'Number', cell: (r) => <Ball n={r.winningNumber} /> },
                  { head: 'Room', cell: (r) => r.roomName },
                  { head: 'Round', cell: (r) => <Link className="link" to={`/fairness/${r.roundId}`}>{r.roundNumber}</Link> },
                  { head: 'Bet', right: true, cell: (r) => coins(r.totalBet) },
                  { head: 'Reward', right: true, cell: (r) => coins(r.reward) },
                  { head: 'Net', right: true, cell: (r) => signed(r.reward - r.totalBet) },
                  { head: 'Played', cell: (r) => when(r.createdAt) },
                ]}
              />
              <Pager meta={meta} onPage={setPage} />
            </>
          )}
        </Loaded>
      </div>
    </>
  );
}

function WalletTab() {
  const [page, setPage] = useState(1);
  const [type, setType] = useState('');
  const balance = useSession((s) => s.me!.balance);
  const state = useLoad(() => request<Page<TxRow>>('GET', '/wallet/transactions', { query: { page, type } }), [page, type]);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-mute">Virtual coin balance</p>
          <p className="font-display text-6xl font-black leading-none text-bright">{coins(balance)}</p>
        </div>
        <label className="grid gap-1 text-sm font-semibold">
          Show
          <select className="input" value={type} onChange={(e) => (setType(e.target.value), setPage(1))}>
            <option value="">All changes</option>
            {Object.entries(TX_NAMES).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="panel p-3">
        <Loaded state={state}>
          {({ data, meta }) => (
            <>
              <Table
                rows={data}
                keyOf={(r) => r.id}
                empty="No changes of this kind yet."
                columns={[
                  { head: 'What', cell: (r) => TX_NAMES[r.type] },
                  { head: 'Where', cell: (r) => (r.roomName ? `${r.roomName}, round ${r.roundNumber}` : (r.note ?? '')) },
                  { head: 'Coins', right: true, cell: (r) => signed(r.amount) },
                  { head: 'Balance', right: true, cell: (r) => coins(r.balanceAfter) },
                  { head: 'When', cell: (r) => when(r.createdAt) },
                  { head: 'Reference', cell: (r) => <span className="font-mono text-sm text-mute" title={r.reference}>{r.id.slice(0, 8)}</span> },
                ]}
              />
              <Pager meta={meta} onPage={setPage} />
            </>
          )}
        </Loaded>
      </div>
    </>
  );
}

const ACH_ICONS: Record<string, Icons.LucideIcon> = { sparkles: Icons.Sparkles, repeat: Icons.Repeat, medal: Icons.Medal, target: Icons.Target, eye: Icons.Eye, flame: Icons.Flame, gem: Icons.Gem, vault: Icons.Vault };

function Achievements() {
  const stats = useSession((s) => s.me!.statistics) as unknown as Record<string, number>;
  const state = useLoad(() => get<{ code: string; name: string; description: string; icon: string; metric: string; threshold: number; unlockedAt: string | null }[]>('/users/me/achievements'), []);
  return (
    <Loaded state={state}>
      {(list) => (
        <ul className="grid gap-3 sm:grid-cols-2">
          {list.map((a) => {
            const Icon = ACH_ICONS[a.icon] ?? Icons.Medal;
            const value = Math.min(stats[a.metric] ?? 0, a.threshold);
            return (
              <li key={a.code} className={`panel flex gap-4 p-4 ${a.unlockedAt ? 'ring-1 ring-gold' : ''}`}>
                <span className={`grid h-14 w-14 flex-none place-items-center rounded-full ${a.unlockedAt ? 'bg-gold text-ink' : 'bg-coal-2 text-mute'}`}>
                  <Icon size={28} aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="text-2xl">{a.name}</h2>
                  <p className="text-mute">{a.description}</p>
                  {a.unlockedAt ? (
                    <p className="mt-1 text-sm text-bright">Unlocked {when(a.unlockedAt)}</p>
                  ) : (
                    <>
                      <progress className="mt-2 h-2 w-full overflow-hidden rounded-full accent-gold" value={value} max={a.threshold} aria-label={a.name} />
                      <p className="text-sm">{coins(value)} of {coins(a.threshold)}</p>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Loaded>
  );
}

function Notifications() {
  const [page, setPage] = useState(1);
  const state = useLoad(() => request<Page<{ id: string; title: string; body: string; readAt: string | null; createdAt: string }>>('GET', '/users/me/notifications', { query: { page } }), [page]);
  return (
    <Loaded state={state}>
      {({ data, meta }) =>
        data.length ? (
          <>
            {data.some((n) => !n.readAt) && (
              <button className="btn btn-dark mb-3" onClick={() => void post('/users/me/notifications/read').then(state.reload)}>
                Mark all as read
              </button>
            )}
            <ul className="panel divide-y divide-line">
              {data.map((n) => (
                <li key={n.id} className="p-4">
                  <p className={n.readAt ? '' : 'font-bold text-bright'}>{n.title}</p>
                  <p className="text-mute">{n.body}</p>
                  <p className="mt-1 text-sm text-mute">{when(n.createdAt)}</p>
                </li>
              ))}
            </ul>
            <Pager meta={meta} onPage={setPage} />
          </>
        ) : (
          <p className="panel p-6 text-mute">Nothing yet. Achievements and wallet changes made by staff appear here.</p>
        )
      }
    </Loaded>
  );
}

function Settings() {
  const { me, reload } = useSession();
  const [avatar, setAvatar] = useState(me!.avatar);
  const navigate = useNavigate();
  return (
    <div className="grid items-start gap-5 md:grid-cols-2">
      <section className="panel p-5">
        <h2 className="mb-4 text-3xl">Profile</h2>
        <ActionForm
          submit="Save profile"
          onSubmit={async (d) => {
            await patch('/users/me', { displayName: String(d.get('displayName')), bio: String(d.get('bio')), avatar });
            await reload();
            return 'Profile saved.';
          }}
        >
          <Field label="Display name" name="displayName" defaultValue={me!.displayName} required minLength={2} maxLength={24} />
          <Field label="About you" name="bio" defaultValue={me!.bio} maxLength={160} />
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">Avatar</legend>
            <div className="flex flex-wrap gap-2">
              {Object.keys(AVATARS).map((a) => (
                <button type="button" key={a} onClick={() => setAvatar(a)} aria-pressed={a === avatar} aria-label={a} className={`rounded-full p-1 ${a === avatar ? 'ring-2 ring-bright' : ''}`}>
                  <Avatar name={a} size={42} />
                </button>
              ))}
            </div>
          </fieldset>
        </ActionForm>
      </section>
      <section className="panel p-5">
        <h2 className="mb-1 text-3xl">Password</h2>
        <p className="mb-4 text-mute">Changing it signs you out on every device.</p>
        <ActionForm
          submit="Change password"
          onSubmit={async (d) => {
            await post('/users/me/password', { currentPassword: String(d.get('current')), newPassword: String(d.get('next')) });
            await useSession.getState().logout();
            navigate('/login');
          }}
        >
          <Field label="Current password" name="current" type="password" autoComplete="current-password" required />
          <Field label="New password" name="next" type="password" autoComplete="new-password" required minLength={10} hint="At least 10 characters." />
        </ActionForm>
        <p className="mt-6 text-sm text-mute">Signed in as {me!.email}</p>
      </section>
    </div>
  );
}

const views: Record<Tab, () => React.ReactNode> = { overview: Overview, history: History, wallet: WalletTab, achievements: Achievements, notifications: Notifications, settings: Settings };

export default function Dashboard() {
  const { tab } = useParams();
  const navigate = useNavigate();
  const me = useSession((s) => s.me!);
  const current: Tab = tabs.some(([k]) => k === tab) ? (tab as Tab) : 'overview';
  const View = views[current];
  // Fresh numbers after playing.
  useLoad(() => useSession.getState().reload(), [current]);
  return (
    <Wrap>
      <div className="mb-6 flex items-center gap-4">
        <Avatar name={me.avatar} size={68} />
        <div className="min-w-0">
          <h1 className="truncate text-5xl">{me.displayName}</h1>
          <p className="text-mute">
            @{me.username}{me.bio && `. ${me.bio}`}
          </p>
        </div>
      </div>
      <Tabs tabs={tabs} value={current} onChange={(t) => navigate(`/dashboard/${t}`)} label="Dashboard sections" />
      <div className="mt-5">
        <View />
      </div>
    </Wrap>
  );
}
