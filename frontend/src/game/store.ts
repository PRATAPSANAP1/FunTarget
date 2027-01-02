import { io, type Socket } from 'socket.io-client';
import { create } from 'zustand';
import { ApiError, getToken, onToken } from '../lib/api';
import { useSession } from '../lib/session';
import { ServerClock } from './clock';
import { IdleSpins } from './idle';
import type { Bet, PlayerSummary, RecentResult, RoomState, Round } from '../lib/types';

export interface Toast {
  id: number;
  tone: 'win' | 'info' | 'error';
  text: string;
}

interface GameStore {
  connection: 'connecting' | 'online' | 'offline';
  fatal: { code: string; message: string } | null;
  room: RoomState['room'] | null;
  round: Round | null;
  recent: RecentResult[];
  wheelOrder: number[];
  balance: number;
  /** Won but not taken yet: the newest such round, and the coins of all of them. Paid only by the Take button. */
  pendingReward: RoomState['pendingReward'];
  lastOutcome: { roundId: string; winningNumber: number; totalBet: number; reward: number } | null;
  /** The player bet in the round before this one and won nothing. */
  lostLast: boolean;
  bets: Bet[];
  /** Chips on the table that have not been sent to the server yet. */
  draft: Record<number, number>;
  /** What this player had on the table in the last round they played, for Prev Bet. */
  previous: Record<number, number>;
  chip: number;
  players: PlayerSummary[];
  playerCount: number;
  /** serverTime - Date.now(), so countdowns ignore a wrong device clock. */
  clockOffset: number;
  busy: boolean;
  toast: Toast | null;
}

const initial: GameStore = {
  connection: 'connecting',
  fatal: null,
  room: null,
  round: null,
  recent: [],
  wheelOrder: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  balance: 0,
  pendingReward: null,
  lastOutcome: null,
  lostLast: false,
  bets: [],
  draft: {},
  previous: {},
  chip: 0,
  players: [],
  playerCount: 0,
  clockOffset: 0,
  busy: false,
  toast: null,
};

export const useGame = create<GameStore>(() => initial);
const { setState: set, getState: read } = useGame;

let socket: Socket | null = null;
const clock = new ServerClock();
let toastId = 0;
export const notify = (tone: Toast['tone'], text: string) => set({ toast: { id: ++toastId, tone, text } });

export const serverNow = () => Date.now() + read().clockOffset;
export const sum = (o: Record<number, number>) => Object.values(o).reduce((a, b) => a + b, 0);

/** Confirmed coins per number for the current round. */
export function confirmedByNumber(bets: Bet[]): Record<number, number> {
  const out: Record<number, number> = {};
  for (const b of bets) if (b.status !== 'PENDING' && b.status !== 'CANCELLED') for (const s of b.selections) out[s.number] = (out[s.number] ?? 0) + s.amount;
  return out;
}

async function emit<T>(event: string, body: object = {}): Promise<T> {
  if (!socket?.connected) throw new ApiError(0, 'OFFLINE', 'You are offline. Reconnecting.');
  let reply;
  try {
    reply = await socket.timeout(8000).emitWithAck(event, body);
  } catch {
    throw new ApiError(0, 'TIMEOUT', 'The server took too long to answer.');
  }
  if (!reply.ok) throw new ApiError(400, reply.error.code, reply.error.message);
  return reply.data;
}

const setBalance = (balance: number) => {
  set({ balance });
  useSession.getState().setBalance(balance);
};

function applyState(s: RoomState) {
  const same = read().round?.id === s.round?.id && s.round?.status === 'BETTING_OPEN';
  const chips = s.round?.chips ?? [];
  set({
    room: s.room,
    round: s.round,
    recent: s.recentResults,
    wheelOrder: s.wheelOrder,
    pendingReward: s.pendingReward,
    bets: s.myBets,
    clockOffset: clock.hear(s.serverTime, Date.now()),
    draft: same ? read().draft : {},
    chip: chips.includes(read().chip) ? read().chip : (chips[0] ?? 0),
  });
  setBalance(s.balance);
}

let resyncing = false;
async function resync() {
  if (resyncing) return;
  resyncing = true;
  try {
    await emit('game:request-state');
  } catch (err) {
    // The seat was freed while this device slept: sit down again.
    if (err instanceof ApiError && (err.code === 'FORBIDDEN' || err.code === 'NOT_IN_ROOM')) socket?.disconnect().connect();
  } finally {
    setTimeout(() => (resyncing = false), 1000);
  }
}

/** Connects and joins a room. Returns the matching disconnect. */
export function enterRoom(roomId: string, accessCode?: string) {
  set({ ...initial });
  const s = io({
    path: '/socket.io',
    transports: ['websocket'],
    auth: (cb) => void getToken().then((token) => cb({ token }), () => cb({})),
  });
  socket = s;

  s.on('connect', async () => {
    try {
      await emit('room:join', { roomId, accessCode });
      set({ connection: 'online', fatal: null });
    } catch (err) {
      const e = err as ApiError;
      if (e.code === 'OFFLINE' || e.code === 'TIMEOUT') return void s.disconnect().connect();
      set({ fatal: { code: e.code, message: e.message } });
      s.disconnect();
    }
  });
  s.on('disconnect', (reason) => {
    if (read().fatal || socket !== s) return;
    set({ connection: 'offline' });
    if (reason === 'io server disconnect') setTimeout(() => socket === s && s.connect(), 1000);
  });
  s.on('connect_error', (err) => {
    const data = (err as Error & { data?: { code: string; message: string } }).data;
    if (data?.code === 'FORBIDDEN') set({ fatal: data });
    else if (data) setTimeout(() => socket === s && s.connect(), 2000); // expired token: auth() fetches a new one
    set({ connection: 'offline' });
  });

  s.on('room:state', applyState);
  s.on('room:players', (p: { count: number; players: PlayerSummary[] }) => set({ players: p.players, playerCount: p.count }));
  s.on('game:timer', (t: { roundId: string; status: string; endsAt: number | null; serverTime: number }) => {
    set({ clockOffset: clock.hear(t.serverTime, Date.now()) });
    const r = read().round;
    if (r?.id !== t.roundId || r.status !== t.status) void resync();
    // An administrator started the game: the countdown begins again, and the bets stay.
    else if (r.status === 'BETTING_OPEN' && r.bettingClosesAt !== t.endsAt) set({ round: { ...r, bettingClosesAt: t.endsAt } });
  });

  const onRound = (event: string, extra?: (round: Round) => Partial<GameStore>) =>
    s.on(event, (e: { round: Round; serverTime: number }) => set({ round: e.round, clockOffset: clock.hear(e.serverTime, Date.now()), ...extra?.(e.round) }));
  onRound('game:round-start', (round) => ({
    previous: sum(confirmedByNumber(read().bets)) ? confirmedByNumber(read().bets) : read().previous,
    bets: [],
    draft: {},
    lostLast: read().lastOutcome?.reward === 0,
    lastOutcome: null,
    chip: round.chips.includes(read().chip) ? read().chip : round.chips[0]!,
  }));
  onRound('game:betting-closed', () => {
    if (sum(read().draft) > 0) notify('info', 'Betting closed. Late chips were returned.');
    return { draft: {}, bets: read().bets.filter((b) => b.status !== 'PENDING') };
  });
  onRound('game:spin');
  onRound('game:result', (round) => ({
    recent: [{ roundId: round.id, roundNumber: round.roundNumber, winningNumber: round.result!.winningNumber, picture: round.result!.picture }, ...read().recent.filter((r) => r.roundId !== round.id)].slice(0, 10),
  }));
  onRound('game:round-completed');
  const idle = new IdleSpins();
  s.on('game:betting-closed', (e: { round: Round }) => idle.closed(e.round.id));
  s.on('game:round-completed', (e: { round: Round }) => {
    if (idle.finished(e.round.id, sum(confirmedByNumber(read().bets)))) void exitRoom().then(() => useSession.getState().logout());
  });

  s.on('wallet:update', (w: { balance: number; reason: string; amount?: number }) => {
    setBalance(w.balance);
    if (w.reason === 'REWARD') {
      const pending = read().pendingReward;
      const left = (pending?.amount ?? 0) - (w.amount ?? 0); // a win declared at this very moment stays
      set({ pendingReward: pending && left > 0 ? { ...pending, amount: left } : null });
    }
    if (w.reason === 'ADMIN' && w.amount) notify('info', w.amount > 0 ? `${w.amount.toLocaleString('en')} coins were added to your wallet.` : 'An administrator adjusted your wallet.');
  });
  s.on('player:notification', (n: { type: string; title?: string; roundId: string; winningNumber: number; totalBet: number; reward: number }) => {
    if (n.type === 'ACHIEVEMENT') return notify('win', `Achievement unlocked: ${n.title}`);
    set({
      lastOutcome: { roundId: n.roundId, winningNumber: n.winningNumber, totalBet: n.totalBet, reward: n.reward },
      pendingReward: n.reward > 0 ? { roundId: n.roundId, amount: n.reward + (read().pendingReward?.amount ?? 0) } : read().pendingReward,
    });
  });

  const stopTokens = onToken((token) => token && s.connected && s.emit('auth:refresh', { token }));
  // Refreshing before expiry keeps the socket open through long sessions.
  const keepAlive = setInterval(() => void getToken().catch(() => {}), 20_000);
  const beat = setInterval(() => s.connected && s.emit('player:heartbeat', {}), 10_000);
  const onVisible = () => document.visibilityState === 'visible' && s.connected && void resync();
  document.addEventListener('visibilitychange', onVisible);

  return () => {
    clearInterval(beat);
    clearInterval(keepAlive);
    stopTokens();
    document.removeEventListener('visibilitychange', onVisible);
    if (socket === s) socket = null;
    s.disconnect();
  };
}

let queue = Promise.resolve();
/** Runs server actions one after another, in the order they were asked for, and shows their errors. */
const act = (fn: () => Promise<void>) =>
  (queue = queue.then(async () => {
    set({ busy: true });
    try {
      await fn();
    } catch (err) {
      notify('error', (err as Error).message);
      if ((err as ApiError).code === 'TIMEOUT') void resync();
    } finally {
      set({ busy: false });
    }
  }));

/** Shown, and no bet is taken, while a win waits for the Take button. The server refuses such bets too. */
export const TAKE_FIRST = 'Please press Take to collect your win first.';

/** Puts chips on numbers if the wallet and the limits allow it. */
function addChips(chips: Record<number, number>) {
  const { round, draft, balance, bets } = read();
  if (round?.status !== 'BETTING_OPEN') return;
  if (read().pendingReward) return notify('error', TAKE_FIRST);
  const total = sum(draft) + sum(chips);
  if (total > balance) return notify('error', 'You do not have enough coins.');
  if (total + sum(confirmedByNumber(bets)) > round.maxBetPerRound) return notify('error', `The limit is ${round.maxBetPerRound.toLocaleString('en')} coins per round.`);
  const placed = confirmedByNumber(bets);
  const next = { ...draft };
  for (const [n, amount] of Object.entries(chips)) {
    next[+n] = (next[+n] ?? 0) + amount;
    if (next[+n]! + (placed[+n] ?? 0) > round.maxBetPerNumber) return notify('error', `The limit is ${round.maxBetPerNumber.toLocaleString('en')} coins on one number.`);
  }
  set({ draft: next });
}

/** True if the chip went on the number. */
export const addChip = (number: number) => {
  const before = read().draft;
  if (read().chip) addChips({ [number]: read().chip });
  return read().draft !== before;
};
export const repeatBet = () => (sum(read().previous) ? addChips(read().previous) : notify('info', 'You have no previous bet to repeat.'));

// Kept until the server has answered, so a retry after a timeout repeats the same request and cannot charge twice.
let attempt: { roundId: string; selections: { number: number; amount: number }[]; key: string } | null = null;

async function submitDraft() {
  const { round, draft } = read();
  if (!round) return;
  if (attempt?.roundId !== round.id) attempt = null;
  if (!attempt) {
    if (sum(draft) === 0) return;
    attempt = { roundId: round.id, selections: Object.entries(draft).map(([n, amount]) => ({ number: Number(n), amount })), key: crypto.randomUUID() };
  }
  const { selections, key } = attempt;
  /** Chips tapped while the request was on its way stay in the draft for the next one. */
  const settle = (bet?: Bet) => {
    attempt = null;
    const left = { ...read().draft };
    for (const s of selections) if ((left[s.number] = (left[s.number] ?? 0) - s.amount) <= 0) delete left[s.number];
    set({ draft: left, ...(bet && { bets: [...read().bets.filter((b) => b.id !== bet.id), bet] }) });
  };
  try {
    const quote = await emit<Bet>('bet:place', { roundId: round.id, selections, idempotencyKey: key });
    const { bet, balance } = await emit<{ bet: Bet; balance: number }>('bet:confirm', { betId: quote.id });
    if (read().round?.id !== round.id) return void (attempt = null);
    settle(bet);
    setBalance(balance);
  } catch (err) {
    if (!(err instanceof ApiError && err.status === 0)) settle(); // refused, not lost: give the chips back
    throw err;
  }
}

/** Sends the chips on the table. The table calls this by itself shortly after the last tap. */
export const placeBet = () => act(submitDraft);

/** The Bet Ok button: sends the chips now and says whether the server took them. */
export const betOk = () =>
  act(async () => {
    await submitDraft();
    notify('info', sum(confirmedByNumber(read().bets)) ? 'Your Bet Has Been Accepted.' : read().pendingReward ? TAKE_FIRST : 'Tap a number to bet on it.');
  });

/** Clears chips for one number, or all of them, and refunds whatever was already confirmed. */
export const cancelBet = (number?: number) =>
  act(async () => {
    const { round } = read();
    if (!round) return;
    const unanswered = attempt?.roundId === round.id;
    if (number === undefined) {
      attempt = null;
      set({ draft: {} });
    } else {
      if (unanswered) await submitDraft();
      const rest = { ...read().draft };
      delete rest[number];
      set({ draft: rest });
    }
    const confirmed = confirmedByNumber(read().bets);
    if (number === undefined ? sum(confirmed) === 0 && !unanswered : !confirmed[number]) return;
    const r = await emit<{ bets: Bet[]; balance: number; refunded: number }>('bet:cancel', { roundId: round.id, number });
    set({ bets: r.bets });
    setBalance(r.balance);
    notify('info', `${r.refunded.toLocaleString('en')} coins returned.`);
  });

/** Takes the win. True if the server paid it. */
export const collect = async () => {
  let paid = false;
  await act(async () => {
    if (!read().pendingReward) return;
    // The wallet update that comes with it clears the reward.
    const r = await emit<{ collected: number; balance: number }>('reward:collect');
    if (!r.collected) set({ pendingReward: null });
    setBalance(r.balance);
    paid = r.collected > 0;
  });
  return paid;
};

export async function exitRoom() {
  await emit('room:leave').catch(() => {});
}
