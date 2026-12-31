import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router';
import { getPublic } from '../lib/api';
import { verifyRound } from '../lib/fairness';
import { PICTURES, useLoad } from '../lib/format';
import { useSession } from '../lib/session';
import type { Round } from '../lib/types';
import { ActionForm, Ball, Field, Loaded } from '../ui/kit';
import { Wrap } from '../ui/Shell';

const Code = ({ label, children }: { label: string; children: string }) => (
  <div>
    <dt className="text-sm text-mute">{label}</dt>
    <dd className="break-all font-mono text-[15px]">{children}</dd>
  </div>
);

function Proof({ roundId }: { roundId: string }) {
  const state = useLoad(
    async () => {
      const round = await getPublic<Round & { roomName: string }>(`/game/rounds/${roundId}`);
      return { round, check: round.revealedSeed ? await verifyRound(round.id, round.revealedSeed, round.commitment, round.bonusChance) : null };
    },
    [roundId],
    5000,
  );
  return (
    <Loaded state={state}>
      {({ round, check }) => {
        const chosen = round.result?.chosenByAdmin;
        // Rounds from before the pictures counted have none to check.
        const pictureIsRandom = round.result?.picture != null && !round.result.pictureByAdmin;
        const valid = check?.commitmentMatches && check.number === round.result?.winningNumber && (!pictureIsRandom || check.picture === round.result?.picture);
        return (
          <section className="panel grid gap-5 p-6">
            <h2 className="flex items-center gap-3 text-3xl">
              {round.roomName}, round {round.roundNumber}
              {round.result && round.status !== 'SPINNING' && <Ball n={round.result.winningNumber} />}
            </h2>
            {chosen ? (
              <p className="flex gap-3 text-lg"><ShieldAlert className="mt-0.5 flex-none text-ember" />An administrator chose this number. It was not random, so the seed does not match it.</p>
            ) : check ? (
              <p className={`flex gap-3 text-lg ${valid ? '' : 'text-ember'}`}>
                {valid ? <ShieldCheck className="mt-0.5 flex-none text-bright" /> : <ShieldAlert className="mt-0.5 flex-none" />}
                {valid ? `Verified in your browser. The seed matches the seal and gives ${check.number}.` : 'This round does not verify. Please report it to support.'}
              </p>
            ) : (
              <p className="text-lg">This round is still running. The seed is revealed when it finishes, and this page will check it.</p>
            )}
            {round.result?.picture != null && round.status !== 'SPINNING' && (
              <p>
                Picture: {PICTURES[round.result.picture - 1]}. {round.result.pictureByAdmin ? 'An administrator chose it, so it was not random.' : `Random, with a ${round.bonusChance}% chance of the double bonus.`}
              </p>
            )}
            <dl className="grid gap-4">
              <Code label="Round ID">{round.id}</Code>
              <Code label="Seal, published before betting opened">{round.commitment}</Code>
              {round.revealedSeed && <Code label="Seed, revealed after the round">{round.revealedSeed}</Code>}
            </dl>
          </section>
        );
      }}
    </Loaded>
  );
}

export function Fairness() {
  const { roundId } = useParams();
  const navigate = useNavigate();
  const signedIn = useSession((s) => s.status === 'signedIn');
  return (
    <Wrap className="grid max-w-[860px] gap-8">
      {signedIn && (
        <Link className="btn btn-dark justify-self-start" to="/menu">
          Back to games
        </Link>
      )}
      <div>
        <h1 className="text-5xl">Check any result</h1>
        <p className="mt-3 text-lg">Random numbers are fixed before anyone can bet, and you can prove it afterwards. An administrator can instead choose the number or the centre picture of a round before the wheel spins. Those rounds are marked.</p>
      </div>
      <ActionForm className="flex flex-wrap items-end gap-3 [&>div]:min-w-[240px] [&>div]:flex-1" submit="Check round" onSubmit={async (d) => navigate(`/fairness/${String(d.get('id')).trim()}`)}>
        <Field key={roundId} label="Round ID" name="id" defaultValue={roundId} required placeholder="Copy it from your game history" />
      </ActionForm>
      {roundId && <Proof roundId={roundId} />}
      <section>
        <h2 className="text-3xl">How it works</h2>
        <ol className="mt-4 grid list-decimal gap-3 pl-5 text-mute marker:text-bright">
          <li>Before betting opens, the server draws a random secret seed and publishes its SHA-256 fingerprint. That is the seal.</li>
          <li>Unless an administrator chooses them, the number and the picture are calculated from the seed and the round ID, using the room's double bonus chance.</li>
          <li>When the round ends, the seed is revealed. A different seed would not match the seal, so a random result cannot have been changed.</li>
        </ol>
        <pre className="mt-5 overflow-x-auto rounded-lg bg-coal p-4 text-sm">
          {`seal   = SHA256(seed + ":" + roundId)
value  = first 4 bytes of HMAC_SHA256(key = seed, roundId + ":" + n)   n = 0, 1, 2...
number = value mod 10     (values of 4294967290 or more are skipped, using the next n)

percent = first 4 bytes of HMAC_SHA256(key = seed, roundId + ":picture") / 2^32 * 100
picture = double bonus if percent < chance, otherwise the rest split equally: coins, wooden chest, silver chest`}
        </pre>
      </section>
    </Wrap>
  );
}
