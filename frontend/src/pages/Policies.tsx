import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Wrap } from '../ui/Shell';

function Doc({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Wrap className="max-w-[760px]">
      <h1 className="text-5xl">{title}</h1>
      <div className="mt-6 grid gap-4 [&_h2]:mt-4 [&_h2]:text-2xl">{children}</div>
    </Wrap>
  );
}

// Plain descriptions of what the software does. The operator should have them reviewed before launch.
export const Terms = () => (
  <Doc title="Terms of use">
    <h2>Virtual coins</h2>
    <p>FUN TARGET is played only with virtual coins. Coins have no monetary value. They cannot be bought, sold, withdrawn, or exchanged for money, goods or prizes. Players can send coins to each other inside the game, and only for play. Coins you send leave your score at once, and come back if the other player rejects them or you cancel first.</p>
    <h2>Your account</h2>
    <p>Keep your password private and use one account per person. Accounts used to cheat, disrupt games or harass others can be suspended.</p>
    <h2>Results</h2>
    <p>
      Each round has one result, shared by everyone in the room. An administrator can see how many players chose each number and can choose the winning number and the centre picture before the wheel spins. When the ball stops on the Double Bonus picture, rewards are doubled. Results an administrator chose are marked as chosen by admin. All other results are random and can be checked on the <Link className="link" to="/fairness">fairness page</Link>. If a round is interrupted, it finishes when the service returns and its rewards can be taken then. Coins you win are added to your score when you press Take. Until then they wait for you, even if you leave.
    </p>
  </Doc>
);

export const Privacy = () => (
  <Doc title="Privacy">
    <h2>What is stored</h2>
    <p>Your email, username, profile, a one-way hash of your password, and your game and coin history. Security events are logged with the IP address they came from.</p>
    <h2>What others can see</h2>
    <p>Your display name, avatar, and leaderboard totals. Your email, balance and selections are not shown to other players.</p>
    <h2>Cookies</h2>
    <p>One strictly necessary cookie keeps you signed in. There are no advertising or tracking cookies.</p>
  </Doc>
);

export const Support = () => (
  <Doc title="Support and healthy play">
    <h2>A reward is missing</h2>
    <p>
      If you do not press Take, the reward is added when the round ends. Open <Link className="link" to="/dashboard/wallet">your wallet history</Link> to see every change.
    </p>
    <h2>I lost connection</h2>
    <p>Bets you placed stay in play. Open the room again to see them. Chips you had not placed are not charged.</p>
    <h2>Playing for fun</h2>
    <p>This game has no money in it, but wheel games can still feel compelling. Take breaks. If playing stops being fun, or it makes you want to gamble with real money, talk to someone you trust or a gambling support service in your country.</p>
  </Doc>
);
