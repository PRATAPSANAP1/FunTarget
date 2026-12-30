import { CircleAlert, CircleCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { get, patch, post, request } from '../lib/api';
import { coins, PICTURES, short, useLoad, when } from '../lib/format';
import { useSession } from '../lib/session';
import type { Page, RoomCategory, RoomStatus, Round } from '../lib/types';
import { signed, TX_NAMES } from '../pages/Dashboard';
import { BarChart } from '../ui/BarChart';
import { ActionForm, Ball, Field, Loaded, Modal, Pager, Stat, Table, Tabs } from '../ui/kit';
import { Wrap } from '../ui/Shell';
import { leaveFullScreen } from '../ui/Stage';
import { Control } from './Control';

interface GameConfig { bettingMs: number; lockMs: number; spinMs: number; resultMs: number; minPlayers: number; chips: number[]; multipliers: number[]; maxBetPerRound: number; maxBetPerNumber: number; bonusChance: number }
interface AdminUser { id: string; email: string; username: string; status: 'ACTIVE' | 'SUSPENDED'; createdAt: string; lastSeenAt: string | null; balance: number; adminRole: string | null }
interface AdminRoom { id: string; name: string; description: string; category: RoomCategory; status: RoomStatus; capacity: number; accessCode: string | null; config: Partial<GameConfig>; seatsTaken: number; activePlayers: number; round: Round | null }
interface Tx { id: string; type: string; amount: number; balanceAfter: number; reference: string; note: string | null; createdAt: string; user?: { username: string } }

const can = (p: string) => useSession.getState().me?.admin?.permissions.includes(p) ?? false;
const seconds = (ms: number) => ms / 1000;

/* ---------- Game configuration fields, shared by rooms (overrides) and defaults ---------- */

const TIMES = [['bettingMs', 'Betting time (seconds)'], ['lockMs', 'Pause before spin (seconds)'], ['spinMs', 'Wheel spin (seconds)'], ['resultMs', 'Result display (seconds)']] as const;

function ConfigFields({ value, optional }: { value: Partial<GameConfig>; optional?: boolean }) {
  return (
    <>
      <div className="grid grid-cols-2 items-end gap-3">
        {TIMES.map(([k, label]) => (
          <Field key={k} label={label} name={k} type="number" step="0.1" min="0.2" required={!optional} defaultValue={value[k] === undefined ? '' : seconds(value[k])} />
        ))}
        <Field label="Players needed to start" name="minPlayers" type="number" min="1" required={!optional} defaultValue={value.minPlayers ?? ''} />
        <Field label="Coin limit per round" name="maxBetPerRound" type="number" min="1" required={!optional} defaultValue={value.maxBetPerRound ?? ''} />
        <Field label="Coin limit per number" name="maxBetPerNumber" type="number" min="1" required={!optional} defaultValue={value.maxBetPerNumber ?? ''} />
        <Field label="Double Bonus chance (%)" name="bonusChance" type="number" step="1" min="0" max="100" required={!optional} defaultValue={value.bonusChance ?? ''} />
      </div>
      <Field label="Chip values" name="chips" required={!optional} defaultValue={value.chips?.join(', ') ?? ''} hint="Up to 12, separated by commas." />
      <Field label="Reward multipliers for 0 to 9" name="multipliers" required={!optional} defaultValue={value.multipliers?.join(', ') ?? ''} hint="Ten values, or one value for every number. The reward includes the original bet." />
    </>
  );
}

const list = (v: string) => v.split(',').map((s) => s.trim()).filter(Boolean).map(Number);

function readConfig(d: FormData): Partial<GameConfig> {
  const out: Partial<GameConfig> = {};
  const text = (k: string) => String(d.get(k) ?? '').trim();
  for (const [k] of TIMES) if (text(k)) out[k] = Math.round(Number(text(k)) * 1000);
  for (const k of ['minPlayers', 'maxBetPerRound', 'maxBetPerNumber', 'bonusChance'] as const) if (text(k)) out[k] = Number(text(k));
  if (text('chips')) out.chips = list(text('chips'));
  if (text('multipliers')) {
    const m = list(text('multipliers'));
    out.multipliers = m.length === 1 ? Array(10).fill(m[0]) : m;
  }
  return out;
}

/* ---------- Tabs ---------- */

function Overview() {
  const state = useLoad(() => get<{ totalUsers: number; activePlayers24h: number; onlineUsers: number; activeRooms: number; completedRounds: number; coinsDistributed: { total: number; welcome: number; grants: number; rewards: number }; health: { database: Health; redis: Health; uptimeSec: number; memoryMb: number } }>('/admin/dashboard'), [], 5000);
  type Health = { ok: boolean; latencyMs: number | null };
  const row = (name: string, h: Health) => (
    <li className="flex items-center gap-3">
      {h.ok ? <CircleCheck className="text-bright" size={20} aria-hidden /> : <CircleAlert className="text-ember" size={20} aria-hidden />}
      <span className="flex-1">{name}</span>
      <span className="text-mute">{h.ok ? `Working, ${h.latencyMs} ms` : 'Not responding'}</span>
    </li>
  );
  return (
    <Loaded state={state}>
      {(d) => (
        <div className="grid gap-3">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            <Stat label="Online now" value={coins(d.onlineUsers)} />
            <Stat label="Active players, 24 hours" value={coins(d.activePlayers24h)} />
            <Stat label="Registered users" value={coins(d.totalUsers)} />
            <Stat label="Open rooms" value={coins(d.activeRooms)} />
            <Stat label="Completed rounds" value={coins(d.completedRounds)} />
            <Stat label="Virtual coins distributed" value={short(d.coinsDistributed.total)} note={`Welcome ${short(d.coinsDistributed.welcome)}, rewards ${short(d.coinsDistributed.rewards)}, grants ${short(d.coinsDistributed.grants)}`} />
          </div>
          <section className="panel p-5">
            <h2 className="mb-3 text-2xl">System health</h2>
            <ul className="grid gap-2">
              {row('PostgreSQL', d.health.database)}
              {row('Redis', d.health.redis)}
              <li className="text-sm text-mute">This server has been up {Math.floor(d.health.uptimeSec / 3600)}h {Math.floor((d.health.uptimeSec % 3600) / 60)}m and uses {d.health.memoryMb} MB.</li>
            </ul>
          </section>
        </div>
      )}
    </Loaded>
  );
}

function CoinForm({ id, label, sign, onDone }: { id: string; label: string; sign: 1 | -1; onDone: () => Promise<unknown> }) {
  // Kept until the server has answered, so pressing again after an error cannot change the wallet twice.
  const [key, setKey] = useState(() => crypto.randomUUID());
  return (
    <ActionForm
      submit={label}
      buttonClass={sign < 0 ? 'btn-red' : undefined}
      className="grid gap-3"
      onSubmit={async (d) => {
        const amount = Number(d.get('amount'));
        await post(`/admin/users/${id}/coins`, { amount: sign * amount, idempotencyKey: key });
        setKey(crypto.randomUUID());
        await onDone();
        return `${coins(amount)} coins ${sign > 0 ? 'added' : 'deducted'}.`;
      }}
    >
      <Field label={`${label} (amount)`} name="amount" type="number" step="1" min="1" required />
    </ActionForm>
  );
}

function PlayerModal({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const user = useLoad(() => get<{ id: string; email: string; username: string; status: string; createdAt: string; profile: { displayName: string; bio: string }; wallet: { balance: number }; statistics: { roundsPlayed: number; wins: number; losses: number; totalBet: number; totalReward: number }; memberships: { room: { name: string } }[] }>(`/admin/users/${id}`), [id]);
  const [page, setPage] = useState(1);
  const tx = useLoad(() => request<Page<Tx>>('GET', `/admin/users/${id}/transactions`, { query: { page, pageSize: 8 } }), [id, page]);
  const refresh = () => Promise.all([user.reload(), tx.reload(), onChanged()]);
  return (
    <Modal title="Player" onClose={onClose}>
      <Loaded state={user}>
        {(u) => (
          <div className="grid gap-6">
            <div>
              <p className="text-xl font-bold">{u.profile.displayName} <span className="font-normal text-mute">@{u.username}</span></p>
              <p className="text-mute">{u.email}</p>
              <p className="mt-2">
                {coins(u.wallet.balance)} coins. {coins(u.statistics.roundsPlayed)} rounds, {coins(u.statistics.wins)} won. {u.memberships[0] ? `Seated in ${u.memberships[0].room.name}.` : 'Not in a room.'} {u.status === 'SUSPENDED' && 'Suspended.'}
              </p>
            </div>
            {can('wallet.grant') && (
              <div className="grid items-start gap-3 sm:grid-cols-2">
                <CoinForm id={id} label="Add coins" sign={1} onDone={refresh} />
                <CoinForm id={id} label="Deduct coins" sign={-1} onDone={refresh} />
              </div>
            )}
            {can('users.write') && (
              <ActionForm submit="New PIN" buttonClass="btn-dark" className="grid gap-3" onSubmit={async () => `PIN ${(await post<{ pin: string }>(`/admin/users/${id}/pin`)).pin}. Write it down now: it is not shown again, and the old PIN stops working.`}>
                {null}
              </ActionForm>
            )}
            {can('users.write') && id !== useSession.getState().me?.id && (
              <ActionForm
                submit={u.status === 'ACTIVE' ? 'Suspend account' : 'Reactivate account'}
                buttonClass={u.status === 'ACTIVE' ? 'btn-red' : 'btn-dark'}
                className="grid gap-3"
                onSubmit={async (d) => {
                  await patch(`/admin/users/${id}/status`, { status: u.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE', reason: String(d.get('reason')) });
                  await refresh();
                }}
              >
                <Field label={u.status === 'ACTIVE' ? 'Reason for suspending' : 'Reason for reactivating'} name="reason" required minLength={3} maxLength={300} />
              </ActionForm>
            )}
            <section>
              <h3 className="mb-2 text-2xl">Transactions</h3>
              <Loaded state={tx}>
                {({ data, meta }) => (
                  <>
                    <Table stack rows={data} keyOf={(r) => r.id} empty="No transactions." columns={[{ head: 'What', cell: (r) => TX_NAMES[r.type] }, { head: 'Coins', right: true, cell: (r) => signed(r.amount) }, { head: 'Balance', right: true, cell: (r) => coins(r.balanceAfter) }, { head: 'When', cell: (r) => when(r.createdAt) }]} />
                    <Pager meta={meta} onPage={setPage} />
                  </>
                )}
              </Loaded>
            </section>
          </div>
        )}
      </Loaded>
    </Modal>
  );
}

/** The password is shown once: the server keeps only its hash. */
function NewPlayer({ onCreated }: { onCreated: () => void }) {
  const [made, setMade] = useState<{ account: string; password: string; pin: string } | null>(null);
  return (
    <div className="panel mb-4 grid gap-4 p-4 sm:flex sm:flex-wrap sm:items-center sm:gap-5">
      <ActionForm
        submit="New player account"
        onSubmit={async () => {
          setMade(await post<{ account: string; password: string; pin: string }>('/admin/users'));
          onCreated();
        }}
      >
        {null}
      </ActionForm>
      {made ? (
        <p role="status">
          Account <b className="font-mono text-xl">{made.account}</b> Password <b className="font-mono text-xl">{made.password}</b> PIN <b className="font-mono text-xl">{made.pin}</b>
          <span className="block text-sm text-mute">Write the password and PIN down now. They are not shown again. The PIN is for sending points.</span>
        </p>
      ) : (
        <p className="text-mute">Makes an account number, password and PIN for a player.</p>
      )}
    </div>
  );
}

function Players() {
  const [q, setQ] = useState({ search: '', status: '', page: 1 });
  const [open, setOpen] = useState<string | null>(null);
  const state = useLoad(() => request<Page<AdminUser>>('GET', '/admin/users', { query: q }), [q]);
  return (
    <>
      {can('users.write') && <NewPlayer onCreated={() => void state.reload()} />}
      <div className="mb-4 grid gap-3 sm:grid-cols-[1fr_200px]">
        <Field label="Search" type="search" placeholder="Name or email" value={q.search} onChange={(e) => setQ({ ...q, search: e.target.value, page: 1 })} />
        <label className="grid gap-1 text-sm font-semibold">
          Status
          <select className="input" value={q.status} onChange={(e) => setQ({ ...q, status: e.target.value, page: 1 })}>
            <option value="">Any</option>
            <option value="ACTIVE">Active</option>
            <option value="SUSPENDED">Suspended</option>
          </select>
        </label>
      </div>
      <div className="panel p-3">
        <Loaded state={state}>
          {({ data, meta }) => (
            <>
              <Table stack
                rows={data}
                keyOf={(u) => u.id}
                empty="No players match."
                columns={[
                  { head: 'Player', cell: (u) => <button className="link" onClick={() => setOpen(u.id)}>{u.username}</button> },
                  { head: 'Email', wide: true, cell: (u) => u.email },
                  { head: 'Coins', right: true, cell: (u) => coins(u.balance) },
                  { head: 'Status', cell: (u) => (u.status === 'ACTIVE' ? 'Active' : <span className="text-ember">Suspended</span>) },
                  { head: 'Role', cell: (u) => u.adminRole ?? 'Player' },
                  { head: 'Last seen', cell: (u) => when(u.lastSeenAt) },
                  { head: 'Joined', cell: (u) => when(u.createdAt) },
                ]}
              />
              <Pager meta={meta} onPage={(page) => setQ({ ...q, page })} />
            </>
          )}
        </Loaded>
      </div>
      {open && <PlayerModal id={open} onClose={() => setOpen(null)} onChanged={() => void state.reload()} />}
    </>
  );
}

const Select = ({ label, name, value, options }: { label: string; name: string; value: string; options: string[][] }) => (
  <label className="grid gap-1 text-sm font-semibold">
    {label}
    <select className="input" name={name} defaultValue={value}>
      {options.map(([k, v]) => (
        <option key={k} value={k}>{v}</option>
      ))}
    </select>
  </label>
);
const ROOM_STATUS: Record<RoomStatus, string> = { OPEN: 'Open', DISABLED: 'Disabled', CLOSED: 'Closed' };

function Rooms() {
  const state = useLoad(() => get<AdminRoom[]>('/admin/rooms'), [], 4000);
  const [edit, setEdit] = useState<AdminRoom | 'new' | null>(null);
  const room = edit === 'new' ? null : edit;
  return (
    <>
      {can('rooms.write') && (
        <button className="btn btn-gold mb-4 w-full sm:w-auto" onClick={() => setEdit('new')}>
          Create room
        </button>
      )}
      <div className="panel p-3">
        <Loaded state={state}>
          {(rooms) => (
            <Table stack
              rows={rooms}
              keyOf={(r) => r.id}
              empty="No rooms yet."
              columns={[
                { head: 'Room', cell: (r) => (can('rooms.write') ? <button className="link" onClick={() => setEdit(r)}>{r.name}</button> : r.name) },
                { head: 'Type', cell: (r) => r.category.charAt(0) + r.category.slice(1).toLowerCase() },
                { head: 'Status', cell: (r) => ROOM_STATUS[r.status] },
                { head: 'Playing', right: true, cell: (r) => coins(r.activePlayers) },
                { head: 'Seats', right: true, cell: (r) => `${coins(r.seatsTaken)} / ${coins(r.capacity)}` },
                { head: 'Round', right: true, cell: (r) => r.round?.roundNumber ?? '-' },
                { head: 'Stage', cell: (r) => (r.round ? r.round.status.replaceAll('_', ' ').toLowerCase() : '-') },
                { head: 'Access code', cell: (r) => r.accessCode && <span className="font-mono">{r.accessCode}</span> },
              ]}
            />
          )}
        </Loaded>
      </div>
      {edit && (
        <Modal title={room ? `Edit ${room.name}` : 'Create room'} onClose={() => setEdit(null)}>
          <ActionForm
            submit={room ? 'Save room' : 'Create room'}
            onSubmit={async (d) => {
              const body = { name: String(d.get('name')), description: String(d.get('description')), category: d.get('category'), status: d.get('status'), capacity: Number(d.get('capacity')), config: readConfig(d) };
              await (room ? patch(`/admin/rooms/${room.id}`, body) : post('/admin/rooms', body));
              await state.reload();
              setEdit(null);
            }}
          >
            <Field label="Name" name="name" required minLength={3} maxLength={40} defaultValue={room?.name} />
            <Field label="Description" name="description" maxLength={200} defaultValue={room?.description} />
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Select label="Type" name="category" value={room?.category ?? 'STANDARD'} options={[['BEGINNER', 'Beginner'], ['STANDARD', 'Standard'], ['ADVANCED', 'Advanced'], ['PRIVATE', 'Private']]} />
              <Select label="Status" name="status" value={room?.status ?? 'OPEN'} options={Object.entries(ROOM_STATUS)} />
              <Field label="Capacity" name="capacity" type="number" min="1" max="5000" required defaultValue={room?.capacity ?? 100} />
            </div>
            <p className="text-sm text-mute">Leave a field below empty to use the game default. A round already in progress keeps its settings, and closing a room lets the current round finish.</p>
            <ConfigFields value={room?.config ?? {}} optional />
          </ActionForm>
        </Modal>
      )}
    </>
  );
}

function Rounds() {
  const [page, setPage] = useState(1);
  const state = useLoad(() => request<Page<Round & { roomName: string; createdAt: string; bets: number; totalBet: number; totalReward: number }>>('GET', '/admin/games', { query: { page } }), [page], 5000);
  return (
    <div className="panel p-3">
      <p className="px-3 pb-2 text-sm text-mute">A finished result cannot be changed. An administrator can choose a number or picture only before the wheel spins, and it is marked here.</p>
      <Loaded state={state}>
        {({ data, meta }) => (
          <>
            <Table stack
              rows={data}
              keyOf={(r) => r.id}
              empty="No rounds have been played yet."
              columns={[
                { head: 'Room', cell: (r) => r.roomName },
                { head: 'Round', right: true, cell: (r) => r.roundNumber },
                { head: 'Stage', cell: (r) => r.status.replaceAll('_', ' ').toLowerCase() },
                { head: 'Number', cell: (r) => (r.result ? <span className="flex items-center gap-2"><Ball n={r.result.winningNumber} />{r.result.chosenByAdmin && 'Admin'}</span> : '-') },
                { head: 'Picture', cell: (r) => (r.result?.picture ? `${PICTURES[r.result.picture - 1]}${r.result.pictureByAdmin ? ', Admin' : ''}` : '-') },
                { head: 'Bets', right: true, cell: (r) => coins(r.bets) },
                { head: 'Coins bet', right: true, cell: (r) => coins(r.totalBet) },
                { head: 'Rewards', right: true, cell: (r) => coins(r.totalReward) },
                { head: 'Started', cell: (r) => when(r.createdAt) },
                { head: 'Proof', cell: (r) => <Link className="link" to={`/fairness/${r.id}`}>Check</Link> },
              ]}
            />
            <Pager meta={meta} onPage={setPage} />
          </>
        )}
      </Loaded>
    </div>
  );
}

function WalletAudit() {
  const [q, setQ] = useState({ page: 1, type: '' });
  const state = useLoad(() => request<Page<Tx>>('GET', '/admin/transactions', { query: q }), [q]);
  return (
    <>
      <label className="mb-4 grid gap-1 sm:max-w-[240px] text-sm font-semibold">
        Show
        <select className="input" value={q.type} onChange={(e) => setQ({ page: 1, type: e.target.value })}>
          <option value="">All transactions</option>
          {Object.entries(TX_NAMES).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
      </label>
      <div className="panel p-3">
        <Loaded state={state}>
          {({ data, meta }) => (
            <>
              <Table stack rows={data} keyOf={(r) => r.id} empty="No transactions." columns={[{ head: 'Player', cell: (r) => r.user?.username }, { head: 'What', cell: (r) => TX_NAMES[r.type] }, { head: 'Coins', right: true, cell: (r) => signed(r.amount) }, { head: 'Balance after', right: true, cell: (r) => coins(r.balanceAfter) }, { head: 'Note', cell: (r) => r.note }, { head: 'When', cell: (r) => when(r.createdAt) }]} />
              <Pager meta={meta} onPage={(page) => setQ({ ...q, page })} />
            </>
          )}
        </Loaded>
      </div>
    </>
  );
}

const periods = [['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly']] as const;

function Reports() {
  const [period, setPeriod] = useState<(typeof periods)[number][0]>('daily');
  const [page, setPage] = useState(1);
  const state = useLoad(() => get<{ period: string; newUsers: number; rounds: number; players: number; totalBet: number; totalReward: number }[]>('/admin/reports', { period }), [period]);
  const activity = useLoad(() => request<Page<{ userId: string; username: string; roundsPlayed: number; wins: number; totalBet: number; totalReward: number; lastSeenAt: string | null }>>('GET', '/admin/reports/players', { query: { page } }), [page]);
  const label = (d: string) => (period === 'monthly' ? d.slice(0, 7) : `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`);
  return (
    <div className="grid gap-4">
      <Tabs tabs={periods} value={period} onChange={setPeriod} label="Period" />
      <Loaded state={state}>
        {(rows) => (
          <div className="grid gap-3 lg:grid-cols-2">
            {([['Players who bet', 'players', 'players'], ['Completed rounds', 'rounds', 'rounds'], ['New registrations', 'newUsers', 'users'], ['Coins bet', 'totalBet', 'coins'], ['Coins rewarded', 'totalReward', 'coins']] as const).map(([title, key, unit]) => (
              <BarChart key={key} title={title} unit={unit} bars={rows.map((r) => ({ label: label(r.period), value: r[key] }))} />
            ))}
          </div>
        )}
      </Loaded>
      <section className="panel p-4">
        <h2 className="mb-2 text-2xl">Player activity</h2>
        <Loaded state={activity}>
          {({ data, meta }) => (
            <>
              <Table stack rows={data} keyOf={(r) => r.userId} empty="Nobody has played yet." columns={[{ head: 'Player', cell: (r) => r.username }, { head: 'Rounds', right: true, cell: (r) => coins(r.roundsPlayed) }, { head: 'Wins', right: true, cell: (r) => coins(r.wins) }, { head: 'Coins bet', right: true, cell: (r) => coins(r.totalBet) }, { head: 'Rewards', right: true, cell: (r) => coins(r.totalReward) }, { head: 'Last seen', cell: (r) => when(r.lastSeenAt) }]} />
              <Pager meta={meta} onPage={setPage} />
            </>
          )}
        </Loaded>
      </section>
    </div>
  );
}

const logTabs = [['', 'Everything'], ['ADMIN', 'Admin actions'], ['SECURITY', 'Security'], ['SYSTEM', 'System']] as const;

function Logs() {
  const [q, setQ] = useState<{ page: number; category: (typeof logTabs)[number][0] }>({ page: 1, category: '' });
  const state = useLoad(() => request<Page<{ id: string; category: string; action: string; actor: string | null; targetType: string | null; targetId: string | null; details: object; createdAt: string }>>('GET', '/admin/reports/logs', { query: q }), [q]);
  return (
    <>
      <Tabs tabs={logTabs} value={q.category} onChange={(category) => setQ({ page: 1, category })} label="Log type" />
      <div className="panel mt-4 p-3">
        <Loaded state={state}>
          {({ data, meta }) => (
            <>
              <Table stack rows={data} keyOf={(r) => r.id} empty="Nothing logged." columns={[{ head: 'When', cell: (r) => when(r.createdAt) }, { head: 'Action', cell: (r) => r.action }, { head: 'By', cell: (r) => r.actor ?? 'System' }, { head: 'Target', cell: (r) => (r.targetType ? `${r.targetType} ${r.targetId?.slice(0, 13)}` : '') }, { head: 'Details', wide: true, cell: (r) => <code className="block text-sm lg:max-w-[420px] lg:truncate text-mute" title={JSON.stringify(r.details, null, 1)}>{JSON.stringify(r.details)}</code> }]} />
              <Pager meta={meta} onPage={(page) => setQ({ ...q, page })} />
            </>
          )}
        </Loaded>
      </div>
    </>
  );
}

function SettingsTab() {
  const state = useLoad(() => get<{ game: GameConfig; startingBalance: number }>('/admin/settings'), []);
  return (
    <Loaded state={state}>
      {(s) => (
        <section className="panel max-w-[640px] p-4 sm:p-5">
          <h2 className="mb-1 text-3xl">Game defaults</h2>
          <p className="mb-4 text-mute">Used by every room that does not set its own value. Changes apply from each room's next round.</p>
          {can('settings.write') ? (
            <ActionForm
              submit="Save settings"
              onSubmit={async (d) => {
                await patch('/admin/settings', { game: readConfig(d), startingBalance: Number(d.get('startingBalance')) });
                return 'Settings saved and recorded in the audit log.';
              }}
            >
              <ConfigFields value={s.game} />
              <Field label="Coins for new players" name="startingBalance" type="number" min="0" required defaultValue={s.startingBalance} />
            </ActionForm>
          ) : (
            <p>Your role can view this page but not change settings.</p>
          )}
        </section>
      )}
    </Loaded>
  );
}

const tabs = [['control', 'Game control'], ['overview', 'Overview'], ['players', 'Players'], ['rooms', 'Rooms'], ['rounds', 'Rounds'], ['wallet', 'Transactions'], ['reports', 'Reports'], ['logs', 'Logs'], ['settings', 'Settings']] as const;
type Tab = (typeof tabs)[number][0];
const views: Record<Tab, () => React.ReactNode> = { control: Control, overview: Overview, players: Players, rooms: Rooms, rounds: Rounds, wallet: WalletAudit, reports: Reports, logs: Logs, settings: SettingsTab };

export default function Admin() {
  const { tab } = useParams();
  const navigate = useNavigate();
  const allowed = tabs.filter(([k]) => k !== 'control' || can('rounds.control'));
  const current: Tab = allowed.find(([k]) => k === tab)?.[0] ?? allowed[0]![0];
  useEffect(() => void leaveFullScreen(), []); // the login page goes full screen
  const View = views[current];
  return (
    <Wrap>
      <h1 className="mb-3 text-4xl sm:mb-5 sm:text-5xl">Admin</h1>
      <select className="input font-semibold lg:hidden" aria-label="Admin sections" value={current} onChange={(e) => navigate(`/admin/${e.target.value}`)}>
        {allowed.map(([k, name]) => (
          <option key={k} value={k}>{name}</option>
        ))}
      </select>
      <div className="hidden lg:block">
        <Tabs tabs={allowed} value={current} onChange={(t) => navigate(`/admin/${t}`)} label="Admin sections" />
      </div>
      <div className="mt-5">
        <View />
      </div>
    </Wrap>
  );
}
