import { Lock, Users } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { getPublic, post } from '../lib/api';
import { coins, short, useLoad } from '../lib/format';
import { useSession } from '../lib/session';
import type { RoomCategory, RoomSummary } from '../lib/types';
import { ActionForm, Ball, Field, Loaded, Modal, Tabs } from '../ui/kit';
import { Wrap } from '../ui/Shell';

const categories = [
  ['ALL', 'All rooms'],
  ['BEGINNER', 'Beginner'],
  ['STANDARD', 'Standard'],
  ['ADVANCED', 'Advanced'],
  ['PRIVATE', 'Private'],
] as const;
const phase = { WAITING: 'Waiting for players', BETTING_OPEN: 'Betting open', BETTING_LOCKED: 'Betting closed', SPINNING: 'Spinning', RESULT_DECLARED: 'Showing result', COMPLETED: 'Between rounds' };

function RoomRow({ room, seated, onJoin, onLeave }: { room: RoomSummary; seated: boolean; onJoin: () => void; onLeave: () => void }) {
  const full = !seated && room.seatsTaken >= room.capacity;
  const open = room.status === 'OPEN';
  const [low, high] = [Math.min(...room.multipliers), Math.max(...room.multipliers)];
  return (
    <li className={`panel grid items-center gap-x-6 gap-y-4 p-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1.3fr)_auto] ${seated ? 'ring-2 ring-gold' : ''}`}>
      <div>
        <h2 className="flex items-center gap-2 text-3xl">
          {room.name} {room.requiresCode && <Lock size={18} className="text-mute" aria-label="Needs an access code" />}
        </h2>
        <p className="mt-1 text-mute">{room.description}</p>
        <p className="mt-2 text-sm">
          {categories.find(([k]) => k === room.category)![1]} room. Chips {short(room.chips[0]!)} to {short(room.chips.at(-1)!)}, pays {low === high ? `${low}×` : `${low}× to ${high}×`}.
        </p>
      </div>
      <div>
        <p className="font-semibold">{open ? (room.round ? phase[room.round.status] : 'Starting') : 'Paused by staff'}</p>
        <p className="text-sm text-mute">Round {room.round?.roundNumber ?? 1}</p>
        <p className="mt-1 flex items-center gap-1.5 text-sm">
          <Users size={16} aria-hidden /> {coins(room.activePlayers)} playing, {coins(room.seatsTaken)} of {coins(room.capacity)} seats taken
        </p>
      </div>
      <div className="min-w-0">
        <p className="mb-1.5 text-sm text-mute">Recent numbers</p>
        <div className="flex flex-wrap gap-1.5">{room.recentResults.length ? room.recentResults.map((r) => <Ball key={r.roundId} n={r.winningNumber} className="!h-8 !w-8 !text-lg" />) : <span className="text-sm">No spins yet</span>}</div>
      </div>
      <div className="flex gap-2 lg:grid">
        <button className="btn btn-gold flex-1" disabled={!open || full} onClick={onJoin}>
          {full ? 'Full' : seated ? 'Return' : 'Join room'}
        </button>
        {seated && (
          <button className="btn btn-dark" onClick={onLeave}>
            Leave
          </button>
        )}
      </div>
    </li>
  );
}

export function Lobby() {
  const [category, setCategory] = useState<'ALL' | RoomCategory>('ALL');
  const [asking, setAsking] = useState<RoomSummary | null>(null);
  const rooms = useLoad(() => getPublic<RoomSummary[]>('/rooms'), [], 3000);
  const { me, status, reload } = useSession();
  const navigate = useNavigate();

  const join = (room: RoomSummary) => {
    if (room.requiresCode && status === 'signedIn' && me?.currentRoomId !== room.id) setAsking(room);
    else navigate(`/play/${room.id}`);
  };
  return (
    <Wrap>
      <h1 className="text-5xl">Choose a room</h1>
      <p className="mb-5 mt-2 text-mute">Every room runs its own rounds. A round starts as soon as someone sits down.</p>
      <Tabs tabs={categories} value={category} onChange={setCategory} label="Room type" />
      <div className="mt-4">
        <Loaded state={rooms}>
          {(all) => {
            const list = all.filter((r) => category === 'ALL' || r.category === category);
            return list.length ? (
              <ul className="grid gap-4">
                {list.map((r) => (
                  <RoomRow key={r.id} room={r} seated={me?.currentRoomId === r.id} onJoin={() => join(r)} onLeave={() => void post(`/rooms/${r.id}/leave`).then(() => Promise.all([reload(), rooms.reload()]))} />
                ))}
              </ul>
            ) : (
              <p className="panel p-6 text-mute">There are no rooms of this type right now.</p>
            );
          }}
        </Loaded>
      </div>
      {asking && (
        <Modal title={asking.name} onClose={() => setAsking(null)}>
          <ActionForm
            submit="Join room"
            onSubmit={async (d) => {
              const accessCode = String(d.get('code'));
              await post(`/rooms/${asking.id}/join`, { accessCode });
              navigate(`/play/${asking.id}`, { state: { accessCode } });
            }}
          >
            <Field label="Access code" name="code" required maxLength={20} autoComplete="off" autoCapitalize="characters" hint="Ask the person who invited you." />
          </ActionForm>
        </Modal>
      )}
    </Wrap>
  );
}
