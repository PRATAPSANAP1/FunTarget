# Architecture

```mermaid
flowchart LR
  B[Browser] -->|HTTPS, WSS| CF[Cloudflare]
  CF -->|static files| S3[S3]
  CF -->|/api, /socket.io| ALB[Application Load Balancer]
  ALB --> A[Backend 1]
  ALB --> C[Backend 2]
  A & C --> PG[(PostgreSQL)]
  A & C <--> R[(Redis: locks, pub/sub, presence, limits, cache)]
```

PostgreSQL is the source of truth. Redis holds only things that can be rebuilt, so losing it pauses rounds but loses no coins.

## Rounds

```mermaid
stateDiagram-v2
  [*] --> WAITING: commitment published
  WAITING --> BETTING_OPEN: enough players online
  BETTING_OPEN --> BETTING_LOCKED: deadline. Unconfirmed bets dropped
  BETTING_LOCKED --> SPINNING: players' wheels told where to stop
  SPINNING --> RESULT_DECLARED: result stored and bets settled in one transaction
  RESULT_DECLARED --> COMPLETED: seed revealed
  COMPLETED --> [*]: next round created
```

A round waits while its room is empty. All durations come from the round's own frozen copy of the configuration, so an admin edit affects only later rounds.

**One result with many servers.** Each backend runs a loop per room, but only the holder of the room's Redis lock (5 second lease) acts. The lock is not what makes this correct. Every transition is `UPDATE ... WHERE status = <expected>`, `game_results.round_id` is unique, and a partial unique index allows one unfinished round per room. If two servers both believed they led, one would update nothing and reload.

**Restarts.** The next leader loads the unfinished round and continues from the stored deadlines. Bets stay valid.

## Money rules

- `changeBalance` is the only code that changes a balance. It writes a ledger row in the same transaction.
- A reward is paid only when the player presses Take (`collectRewards`). Until then it waits in `game_history` with no `collected_at`, and the player's new bets are refused with `WIN_NOT_TAKEN`.
- Points sent to another player leave the sender's wallet at once and wait in `point_transfers`. Moving the row out of `PENDING` decides who gets them, so only one of receive, reject and cancel can win.
- `wallet_transactions.reference` is unique (`bet:<id>`, `reward:<round>:<user>`), so a repeat aborts instead of paying twice.
- A bet takes a shared lock on its round. Closing the round needs an exclusive one, so it waits for bets in flight and none can slip in after.
- The database itself refuses negative balances, changes to the ledger or audit log, and changes to a result or commitment.

## Fairness

An administrator with `rounds.control` can see the bets on each number and set `game_rounds.admin_number` until the wheel starts to slow down, halfway through the spin (`admin_picture` until the spin starts). If it changes while the wheel turns, `game:spin` is sent again and every wheel glides over to the new number. The result is stored when the wheel stops, and the database refuses any change after that. That number then replaces the random one for that round. The result is stored with `chosen_by_admin`, the table and `/fairness` say so, and the choice is in the audit log. Everything below describes rounds without such a choice.

`seed` is 32 random bytes from the operating system. `SHA256(seed:roundId)` is public before betting opens. The number comes from `HMAC_SHA256(seed, roundId:n)` with rejection sampling, so it is uniform. Player input is not used. Until the round completes the seed is stored encrypted (AES-256-GCM, key in the environment). `/fairness/:roundId` repeats the calculation in the browser.

What this does not prove: someone with both the database and the encryption key could read a coming result, though not change it. Limit access to the key.

## Client

The server sends the final angle and the spin's start and end times. `frontend/src/game/spin.ts` turns those into motion and is tested to land exactly on that angle. Late joiners see the spin already in progress. One cycle is 60 seconds and each phase is timed from the end of the one before, so it does not drift. The table's clock counts down to the next spin through every phase: the wheel starts on 0 and stops on 52, betting opens on 45 and closes on 10. `game:timer` carries the round ID and status every second, so a client that missed an event asks for a fresh snapshot.

The table is always horizontal. On an upright phone the stage is rotated with CSS; in a tall desktop window it is letterboxed. Without WebGL a flat SVG wheel uses the same motion.
