import { User } from 'lucide-react';
import { useState } from 'react';
import { errorMessage, get, patch } from '../lib/api';
import { coins, short, useLoad } from '../lib/format';
import type { RoundStatus } from '../lib/types';
import { Loaded, Notice } from '../ui/kit';

interface ControlRoom {
  id: string;
  name: string;
  activePlayers: number;
  round?: { id: string; roundNumber: number; status: RoundStatus; closesInMs: number | null; adminNumber: number | null; winningNumber: number | null; numbers: { number: number; players: number; coins: number }[] };
}

const STAGE: Record<RoundStatus, string> = {
  WAITING: 'Waiting for players',
  BETTING_OPEN: 'Betting open',
  BETTING_LOCKED: 'Betting closed',
  SPINNING: 'Wheel spinning',
  RESULT_DECLARED: 'Result shown',
  COMPLETED: 'Next round starting',
};

/** Live count of players on each number, and the choice of where the wheel stops. */
export function Control() {
  const state = useLoad(() => get<ControlRoom[]>('/admin/control'), [], 1000);
  const [error, setError] = useState<string | null>(null);
  const choose = async (roundId: string, number: number | null) => {
    setError(null);
    try {
      await patch(`/admin/control/${roundId}`, { number });
    } catch (err) {
      setError(errorMessage(err));
    }
    await state.reload();
  };
  return (
    <div className="grid gap-4">
      <p className="text-mute">Press a number and the wheel stops there. Choose nothing and it is random. A choice lasts for one round, and players see "chosen by admin" with the result.</p>
      {error && <Notice>{error}</Notice>}
      <Loaded state={state}>
        {(rooms) => (
          <>
            {rooms.map(({ round, ...room }) => {
              const canChoose = !!round && ['WAITING', 'BETTING_OPEN', 'BETTING_LOCKED'].includes(round.status);
              return (
                <section key={room.id} className="panel p-3 sm:p-5" aria-label={room.name}>
                  <div className="mb-4 flex flex-wrap items-baseline gap-x-5 gap-y-1">
                    <h2 className="text-3xl">{room.name}</h2>
                    <span>{coins(room.activePlayers)} online</span>
                    {round && <span className="text-mute">Round {round.roundNumber}</span>}
                    {round && (
                      <span className="text-bright">
                        {STAGE[round.status]}
                        {round.closesInMs !== null && `, ${Math.ceil(round.closesInMs / 1000)} s left`}
                      </span>
                    )}
                  </div>
                  {round && (
                    <>
                      <div className="grid grid-cols-5 gap-1.5 sm:gap-2 lg:grid-cols-10">
                        {round.numbers.map((n) => {
                          const on = (round.winningNumber ?? round.adminNumber) === n.number;
                          return (
                            <button
                              key={n.number}
                              aria-pressed={on}
                              aria-label={`Stop on ${n.number}. ${n.players} players, ${coins(n.coins)} coins`}
                              disabled={!canChoose}
                              onClick={() => void choose(round.id, n.number)}
                              className={`grid justify-items-center rounded-lg px-1 py-2.5 ring-1 sm:p-3 ${on ? 'bg-gold text-ink ring-gold' : 'bg-coal-2 ring-white/10 enabled:hover:ring-gold'}`}
                            >
                              <span className="font-display text-4xl font-extrabold leading-none">{n.number}</span>
                              <span className="mt-2 flex items-center gap-1 font-semibold">
                                {n.players} <User size={14} className="sm:hidden" aria-hidden /><span className="hidden sm:inline">{n.players === 1 ? 'player' : 'players'}</span>
                              </span>
                              <span className={`text-sm ${on ? '' : 'text-mute'}`}>
                                <span className="sm:hidden">{short(n.coins)}</span><span className="hidden sm:inline">{coins(n.coins)} coins</span>
                              </span>
                            </button>
                          );
                        })}
                      </div>
                      <div className="mt-4 flex flex-wrap items-center gap-4">
                        <button className="btn btn-dark" disabled={!canChoose || round.adminNumber === null} onClick={() => void choose(round.id, null)}>
                          Random
                        </button>
                        <p role="status">
                          {round.winningNumber !== null
                            ? `Number ${round.winningNumber}, ${round.adminNumber === null ? 'random' : 'chosen by admin'}.`
                            : round.adminNumber === null
                              ? 'This round is random.'
                              : `The wheel will stop on ${round.adminNumber}.`}
                        </p>
                      </div>
                    </>
                  )}
                </section>
              );
            })}
          </>
        )}
      </Loaded>
    </div>
  );
}
