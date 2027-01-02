import { User } from 'lucide-react';
import { useState } from 'react';
import ballArt from '../assets/ball.webp';
import { errorMessage, get, patch, post } from '../lib/api';
import { coins, PICTURES, short, useLoad } from '../lib/format';
import type { RoundStatus } from '../lib/types';
import { Loaded, Notice } from '../ui/kit';

interface ControlRoom {
  id: string;
  name: string;
  activePlayers: number;
  round?: { id: string; roundNumber: number; status: RoundStatus; closesInMs: number | null; canStart: boolean; started: boolean; adminNumber: number | null; numberClosesInMs: number | null; winningNumber: number | null; adminPicture: number | null; picture: number | null; bonusChance: number; multipliers: number[]; numbers: { number: number; players: number; coins: number }[] };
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
  const run = async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    }
    await state.reload();
  };
  const choose = (roundId: string, body: { number: number | null } | { picture: number | null }) => run(() => patch(`/admin/control/${roundId}`, body));
  return (
    <div className="grid gap-4">
      <p className="text-mute">Press a number and the wheel stops there. You can change the number while the wheel spins, until it starts to slow down. Press a picture and the centre ball stops there: Double Bonus pays twice as much. Choose nothing and it is random. A choice lasts for one round, and players see "chosen by admin" with the result.</p>
      {error && <Notice>{error}</Notice>}
      <Loaded state={state}>
        {(rooms) => (
          <>
            {rooms.map(({ round, ...room }) => {
              const canChange = !!round?.numberClosesInMs; // the wheel turns, but is not slowing down yet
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
                      <div className="mb-4 flex flex-wrap items-center gap-4">
                        <button className="btn btn-gold" disabled={!round.canStart} onClick={() => void run(() => post(`/admin/control/${round.id}/start`))}>
                          Start game
                        </button>
                        <p className="text-mute">
                          {round.started ? 'Started by admin. The next rounds follow by themselves.' : 'Optional: starts the clock from 59 seconds. Without it the game runs by itself.'}
                        </p>
                      </div>
                      <div className="grid grid-cols-5 gap-1.5 sm:gap-2 lg:grid-cols-10">
                        {round.numbers.map((n) => {
                          const on = (round.winningNumber ?? round.adminNumber) === n.number;
                          return (
                            <button
                              key={n.number}
                              aria-pressed={on}
                              aria-label={`Stop on ${n.number}. ${n.players} players, ${coins(n.coins)} coins`}
                              disabled={!canChoose && !canChange}
                              onClick={() => void choose(round.id, { number: n.number })}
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
                        <button className="btn btn-dark" disabled={(!canChoose && !canChange) || round.adminNumber === null} onClick={() => void choose(round.id, { number: null })}>
                          Random
                        </button>
                        <p role="status">
                          {round.winningNumber !== null
                            ? `Number ${round.winningNumber}, ${round.adminNumber === null ? 'random' : 'chosen by admin'}.${canChange ? ` You can still change it for ${Math.ceil(round.numberClosesInMs! / 1000)} s.` : ''}`
                            : round.adminNumber === null
                              ? 'This round is random.'
                              : `The wheel will stop on ${round.adminNumber}.`}
                        </p>
                      </div>
                      <h3 className="mb-2 mt-5 text-2xl">Centre picture</h3>
                      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 sm:gap-2">
                        {PICTURES.map((name, i) => {
                          const picture = i + 1;
                          const on = (round.picture ?? round.adminPicture) === picture;
                          const pays = round.multipliers.map((m) => m * (picture === 3 ? 2 : 1));
                          const [low, high] = [Math.min(...pays), Math.max(...pays)];
                          return (
                            <button
                              key={name}
                              aria-pressed={on}
                              aria-label={`Show ${name}`}
                              disabled={!canChoose}
                              onClick={() => void choose(round.id, { picture })}
                              className={`grid justify-items-center gap-1 rounded-lg p-3 ring-1 ${on ? 'bg-gold text-ink ring-gold' : 'bg-coal-2 ring-white/10 enabled:hover:ring-gold'}`}
                            >
                              <span className="h-20 w-20 rounded-full" style={{ backgroundImage: `url(${ballArt})`, backgroundSize: '400% 100%', backgroundPosition: `${((picture % 4) / 3) * 100}% 0` }} />
                              <span className="font-semibold">{name}</span>
                              <span className={`text-sm ${on ? '' : 'text-mute'}`}>1 coin gives {low === high ? low : `${low} to ${high}`}</span>
                            </button>
                          );
                        })}
                      </div>
                      <div className="mt-4 flex flex-wrap items-center gap-4">
                        <button className="btn btn-dark" disabled={!canChoose || round.adminPicture === null} onClick={() => void choose(round.id, { picture: null })}>
                          Random picture
                        </button>
                        <p>
                          {round.picture !== null
                            ? `${PICTURES[round.picture - 1]}, ${round.adminPicture === null ? 'random' : 'chosen by admin'}.`
                            : round.adminPicture === null
                              ? `The picture is random, with a ${round.bonusChance}% chance of Double Bonus.`
                              : `The ball will stop on ${PICTURES[round.adminPicture - 1]}.`}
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
