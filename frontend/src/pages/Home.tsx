import { Coins, Dices, MonitorSmartphone, ShieldCheck, Users, Wallet } from 'lucide-react';
import { Link } from 'react-router';
import { WheelView } from '../game/WheelView';
import { getPublic } from '../lib/api';
import { coins, useLoad } from '../lib/format';
import type { RoomSummary } from '../lib/types';
import { Ball, Loaded } from '../ui/kit';
import { LeaderRows, type Leader } from './Leaderboard';

const ORDER = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
const now = () => Date.now();

const features = [
  [Users, 'Shared tables', 'Everyone in a room sees the same countdown, the same spin and the same winning number.'],
  [ShieldCheck, 'Open results', 'Random rounds are sealed before betting and can be checked. Rounds where an admin chose the number say so.'],
  [Dices, 'Four kinds of room', 'Beginner, standard, advanced and private rooms, each with its own chips and pace.'],
  [Wallet, 'A clear wallet', 'Every coin in and out is listed, round by round.'],
  [MonitorSmartphone, 'Made for a wide screen', 'The table stays horizontal on every device, even a phone held upright.'],
  [Coins, 'Free coins only', 'Nothing to buy and nothing to cash out. It is only a game.'],
] as const;

const demoQuotes = [
  ['The countdown gets the whole room holding their breath.', 'Demo player A'],
  ['I like that I can look up any finished round.', 'Demo player B'],
  ['Three rounds in and I had a favourite number.', 'Demo player C'],
];

export function Home() {
  const results = useLoad(() => getPublic<{ roundId: string; roundNumber: number; roomName: string; winningNumber: number }[]>('/game/results'), [], 5000);
  const leaders = useLoad(() => getPublic<Leader[]>('/leaderboard', { limit: 5 }), []);
  const rooms = useLoad(() => getPublic<RoomSummary[]>('/rooms'), []);
  const multiplier = rooms.data?.find((r) => r.category === 'STANDARD')?.multipliers[7];

  return (
    <>
      <section className="relative overflow-hidden bg-[radial-gradient(70%_110%_at_78%_50%,#5f110c_0%,#2a0d08_40%,#080808_80%)]">
        <div className="mx-auto grid min-h-[min(720px,calc(100dvh-64px))] max-w-[1240px] items-center px-4 md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          <div className="relative z-10 pb-10 pt-8 max-md:order-2 max-md:pt-0">
            <h1 className="font-black text-bright" style={{ fontSize: 'clamp(4.2rem, 11vw, 9.5rem)', lineHeight: 0.9 }}>
              FUN
              <br />
              TARGET
            </h1>
            <p className="mt-6 max-w-[34ch] text-xl">Pick your numbers, watch one golden wheel spin for the whole room, and take your reward.</p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link to="/lobby" className="btn btn-gold min-h-14 px-9 text-xl">
                Play Now
              </Link>
              <a href="#how" className="btn btn-dark min-h-14 px-6 text-lg">
                How to play
              </a>
            </div>
            <p className="mt-4 text-mute">Virtual coins only. No real money, ever.</p>
          </div>
          <div className="h-[340px] max-md:order-1 md:absolute md:-right-[8%] md:h-[104%] md:w-[66%]">
            <WheelView order={ORDER} spin={null} winner={null} now={now} idle />
          </div>
        </div>
      </section>

      <section className="border-y border-line bg-coal" aria-labelledby="latest">
        <div className="mx-auto flex max-w-[1240px] flex-wrap items-center gap-x-6 gap-y-3 px-4 py-5">
          <h2 id="latest" className="text-2xl">
            Latest results
          </h2>
          <Loaded state={results}>
            {(rows) =>
              rows.length ? (
                <ol className="flex min-w-0 flex-1 gap-4 overflow-x-auto py-1">
                  {rows.map((r) => (
                    <li key={r.roundId} className="flex-none">
                      <Link to={`/fairness/${r.roundId}`} className="flex items-center gap-2 text-sm text-mute hover:text-white">
                        <Ball n={r.winningNumber} />
                        <span>
                          {r.roomName}
                          <br />
                          Round {r.roundNumber}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-mute">No rounds have been played yet. Join a room and the first spin is yours.</p>
              )
            }
          </Loaded>
        </div>
      </section>

      <section id="how" className="mx-auto max-w-[1240px] scroll-mt-20 px-4 py-14 md:py-20">
        <h2 className="text-5xl">How to play</h2>
        <ol className="mt-8 grid gap-x-10 gap-y-8 md:grid-cols-3">
          {[
            ['Choose a chip', 'Join a room and pick a chip value. Then tap the numbers you like, from 0 to 9. Tap again to add more.'],
            ['Place your bet', 'Press Place Bet before the clock runs out. Until then you can cancel one number or all of them.'],
            ['Take your reward', 'If the wheel stops on your number, press Take. If you forget, the coins are added for you.'],
          ].map(([title, text], i) => (
            <li key={title} className="border-t-2 border-gold pt-4">
              <h3 className="text-3xl">
                {i + 1}. {title}
              </h3>
              <p className="mt-2 text-mute">{text}</p>
            </li>
          ))}
        </ol>
        {multiplier !== undefined && (
          <p className="panel mt-10 flex flex-wrap items-center gap-3 p-5 text-lg">
            <Ball n={7} /> Put {coins(100)} coins on 7. If 7 wins, you receive {coins(Math.floor(100 * multiplier))} coins, which includes your {coins(100)}. If not, the {coins(100)} coins are gone.
          </p>
        )}
      </section>

      <section className="bg-[#5f110c]" aria-labelledby="features">
        <div className="mx-auto max-w-[1240px] px-4 py-14 md:py-20">
          <h2 id="features" className="text-5xl">
            Built like a real table
          </h2>
          <ul className="mt-8 grid gap-x-10 gap-y-7 sm:grid-cols-2 lg:grid-cols-3">
            {features.map(([Icon, title, text]) => (
              <li key={title} className="flex gap-4">
                <Icon className="mt-1 flex-none text-bright" size={28} aria-hidden />
                <div>
                  <h3 className="text-2xl">{title}</h3>
                  <p className="mt-1 text-[#f0d9d2]">{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="mx-auto grid max-w-[1240px] gap-10 px-4 py-14 md:grid-cols-2 md:py-20">
        <div className="min-w-0">
          <h2 className="mb-5 text-4xl">Top players</h2>
          <Loaded state={leaders}>{(rows) => <LeaderRows rows={rows} />}</Loaded>
          <Link to="/leaderboard" className="link mt-4 inline-block">
            See the full leaderboard
          </Link>
        </div>
        <div className="min-w-0">
          <h2 className="mb-2 text-4xl">What players might say</h2>
          <p className="mb-5 text-mute">Demo content. These are sample quotes, not real reviews.</p>
          <ul className="grid gap-4">
            {demoQuotes.map(([quote, name]) => (
              <li key={name} className="panel p-5">
                <blockquote className="text-lg">“{quote}”</blockquote>
                <p className="mt-2 text-sm text-mute">{name} (sample)</p>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </>
  );
}
