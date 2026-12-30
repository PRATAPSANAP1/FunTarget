import { useState } from 'react';
import { getPublic } from '../lib/api';
import { coins, useLoad } from '../lib/format';
import { useSession } from '../lib/session';
import { Avatar, Loaded, Tabs } from '../ui/kit';
import { Wrap } from '../ui/Shell';

export interface Leader {
  userId: string;
  displayName: string;
  avatar: string;
  rounds: number;
  wins: number;
  totalReward: number;
}

export function LeaderRows({ rows }: { rows: Leader[] }) {
  const me = useSession((s) => s.me?.id);
  if (!rows.length) return <p className="panel p-5 text-mute">Nobody has finished a round in this period yet.</p>;
  return (
    <ol className="panel divide-y divide-line">
      {rows.map((r, i) => (
        <li key={r.userId} className={`flex items-center gap-3 px-4 py-3 ${r.userId === me ? 'bg-gold/15' : ''}`}>
          <span className={`w-9 flex-none font-display text-3xl font-black leading-none ${i < 3 ? 'text-bright' : 'text-mute'}`}>{i + 1}</span>
          <Avatar name={r.avatar} />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold">
              {r.displayName}
              {r.userId === me && ' (you)'}
            </span>
            <span className="text-sm text-mute">
              {coins(r.wins)} wins in {coins(r.rounds)} rounds
            </span>
          </span>
          <span className="text-right font-display text-2xl font-extrabold leading-none text-bright">{coins(r.totalReward)}</span>
        </li>
      ))}
    </ol>
  );
}

const periods = [
  ['all', 'All time'],
  ['monthly', '30 days'],
  ['weekly', '7 days'],
  ['daily', '24 hours'],
] as const;

export function Leaderboard() {
  const [period, setPeriod] = useState<(typeof periods)[number][0]>('all');
  const state = useLoad(() => getPublic<Leader[]>('/leaderboard', { period, limit: 50 }), [period], 20_000);
  return (
    <Wrap className="max-w-[860px]">
      <h1 className="text-5xl">Leaderboard</h1>
      <p className="mb-5 mt-2 text-mute">Ranked by virtual coins won from the wheel.</p>
      <Tabs tabs={periods} value={period} onChange={setPeriod} label="Period" />
      <div className="mt-4">
        <Loaded state={state}>{(rows) => <LeaderRows rows={rows} />}</Loaded>
      </div>
    </Wrap>
  );
}
