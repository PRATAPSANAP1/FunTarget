# API

Base path `/api/v1`. Send `Authorization: Bearer <accessToken>`. Success is `{ "data": ..., "meta"?: { page, pageSize, total, pages } }`. Errors are `{ "error": { code, message, details? } }`. Lists accept `page` and `pageSize` (up to 100). Amounts are whole coins.

| Method and path | Notes |
|---|---|
| POST `/auth/register` | `email, username, password`. Returns `accessToken`, sets the refresh cookie, which the browser drops when it closes. The website also asks for a login in every new tab |
| POST `/auth/login` | `email, password`. `email` can also be the username |
| POST `/auth/refresh`, `/auth/logout` | Cookie. Needs header `X-Requested-With: fun-target` |
| POST `/auth/forgot-password`, `/auth/reset-password` | `email`; `token, password` |
| GET, PATCH `/users/me` | `displayName, avatar, bio` |
| POST `/users/me/password` | `currentPassword, newPassword` |
| GET `/users/me/achievements`, `/activity`, `/notifications` | POST `/users/me/notifications/read` marks all read |
| GET `/wallet`, `/wallet/transactions` | Filters `type`, `roundId` |
| GET `/transfers` | Own waiting transfers: `receivables`, `transferables`, and the balance |
| POST `/transfers` | `to` (account), `pin, amount, idempotencyKey`. The points leave the sender at once. Five wrong PINs lock sending for 15 minutes |
| POST `/transfers/receive`, `/transfers/reject`, `/transfers/cancel` | `ids`. The receiver takes or refuses; the sender cancels. Refused and cancelled points go back |
| GET `/rooms`, `/rooms/:id` | Public |
| POST `/rooms/:id/join`, `/rooms/:id/leave` | Join takes `accessCode` for private rooms |
| GET `/game/current`, `/game/history` | History filters `outcome=won\|lost`, `roomId` |
| GET `/game/results`, `/game/rounds/:id` | Public. The seed appears once the round completes |
| POST `/game/collect` | Take: pays every reward not taken yet |
| POST `/bets` | `roundId, selections[{number, amount}], idempotencyKey`. Places and confirms |
| DELETE `/bets/:id` | Add `?number=7` to cancel one number |
| GET `/bets/my-bets` | Filters `roundId`, `status` |
| GET `/leaderboard` | Public. `period=daily\|weekly\|monthly\|all`, `limit` |

## Admin

Each route needs a role permission.

| Method and path | Permission |
|---|---|
| GET `/admin/dashboard`, `/admin/rooms`, `/admin/games`, `/admin/settings` | `dashboard.read` |
| GET `/admin/users`, `/admin/users/:id`, `/admin/users/:id/transactions`, `/admin/transactions` | `users.read` |
| POST `/admin/control/:roundId/start`: betting opens, or its countdown starts again with the bets kept, and the table's clock goes to 59. Once per round, only while waiting or betting; otherwise 409 `CANNOT_START`. Rounds also start without it | `rounds.control` |
| GET `/admin/control` (players and coins on each number), PATCH `/admin/control/:roundId` with `number` 0-9 and/or `picture` 1-4 (3 is the double bonus), or null for random. The number can be changed until halfway through the spin, the picture until it starts | `rounds.control` |
| POST `/admin/users` (returns a new `account`, `password` and `pin` once), POST `/admin/users/:id/pin` (returns a new `pin` once), PATCH `/admin/users/:id/status` | `users.write` |
| POST `/admin/users/:id/coins` | `wallet.grant` |
| POST `/admin/rooms`, PATCH `/admin/rooms/:id` | `rooms.write` |
| PATCH `/admin/settings` | `settings.write` |
| GET `/admin/reports`, `/admin/reports/players`, `/admin/reports/logs` | `reports.read` |

A result cannot be changed once the wheel spins.

## Socket.IO

Connect with `auth: { token }`. Every client event answers through its acknowledgement: `{ ok: true, data }` or `{ ok: false, error }`.

| Client sends | Body |
|---|---|
| `room:join`, `room:leave` | `roomId, accessCode?` |
| `game:request-state` | |
| `bet:place` | Same as POST `/bets`. Returns a quote, charges nothing. `WIN_NOT_TAKEN` while a win waits for Take |
| `bet:confirm` | `betId`. Charges the coins |
| `bet:cancel` | `roundId, betId?, number?`. With neither option, cancels everything |
| `reward:collect` | nothing; pays every reward not taken yet |
| `player:heartbeat` | Every 10 seconds. A seat is freed after 60 seconds without one |
| `auth:refresh` | `token`. The socket closes when its token expires |

| Server sends | To |
|---|---|
| `room:state` | The joining player: round, own bets, own balance |
| `room:players` | Room: names and avatars only |
| `game:round-start`, `game:timer`, `game:betting-closed`, `game:spin`, `game:result`, `game:round-completed` | Room |
| `wallet:update`, `player:notification` | That player's own connections only |
