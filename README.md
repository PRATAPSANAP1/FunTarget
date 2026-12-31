# FUN TARGET

A multiplayer number wheel game played with virtual coins. Players in a room share one countdown, one spin and one winning number from 0 to 9. There are no deposits, withdrawals, prizes or any other route between coins and money.

## Run it

You need Node 22.12 or newer.

```sh
npm install
npm run dev
```

Open http://localhost:5173. The first run creates `backend/.env` with random local secrets, starts PostgreSQL (port 55432) and Redis (port 56379) from `.dev/`, migrates, and seeds one room, Gold Wheel. The admin logins are `ADMIN_EMAIL` / `ADMIN_PASSWORD` and `ADMIN_ACCOUNT` / `ADMIN_ACCOUNT_PASSWORD` in `backend/.env`.

PostgreSQL comes from the `embedded-postgres` package. Redis must be available as `redis-server` on the PATH, through `REDIS_SERVER=/path/to/redis-server`, or on Windows unpacked in `.dev/redis/` ([redis-windows 8.12.2, msys2 build](https://github.com/redis-windows/redis-windows/releases/tag/8.12.2)). If `npm install` on Windows says `'node' is not recognized`, your PATH is too long for cmd: run it from a shell with a shorter PATH.

The site opens on the logo, then login (username or email), then straight to a table. These screens are always landscape. Chips are placed automatically half a second after the last tap; Bet Ok sends them at once. Betting closes when the clock shows 10. The centre ball stops on one of four pictures: Double Bonus pays 18 for each coin on the winning number, the others 9. An admin can choose the number and the picture, or leave them random (10% Double Bonus, changed under Settings). The marketing page is at `/home` and sign-up at `/register`; the login screen links to neither. Its CLOSE button leaves the site (`OUTSIDE` in `pages/Entry.tsx`).

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Everything, with reload |
| `npm run services` | Only PostgreSQL and Redis |
| `npm run build` | Production builds of both apps |
| `npm test` | Unit and integration tests. Needs `npm run services` or `npm run dev` running |
| `npm run test:e2e` | Browser tests against the running app. `CHANNEL=chrome` uses installed Chrome; set `ADMIN_EMAIL` and `ADMIN_PASSWORD` to include the admin test |
| `npm run loadtest` | 100 simulated players on two backend processes. `CLIENTS`, `ROOMS` and `ROUNDS` change the size |

Tests and the load simulation create and drop databases named `funtarget_test_*` and use Redis databases 1 to 4 and 9. They never touch the development data.

## Layout

```
backend/src/game       rules, fairness, engine, bets, wallet, settlement, rooms, presence
backend/src/modules    REST routes: auth, players, play, admin
backend/src/realtime   Socket.IO server
backend/prisma         schema and migrations
frontend/src/game      table screen, wheels, live game store
frontend/src/assets    logo, login and table pictures, cut into layers
frontend/src/pages     entry (logo, login), home, lobby, dashboard, leaderboard, fairness, sign-in, policies
frontend/src/admin     admin panel
e2e/ deploy/ docs/     browser tests, Docker and nginx, documentation
```

Read next: [architecture](docs/ARCHITECTURE.md), [API and socket events](docs/API.md), [database diagram](docs/DATABASE.md), [deployment](docs/DEPLOYMENT.md).

## Versions

React 19, Vite 8, Tailwind 4, Three.js 0.188 with React Three Fiber 9, Zustand 5, Framer Motion 15, React Router 7 (8 needs a newer Node), Express 5, Socket.IO 4.8, Prisma 6.19, TypeScript 5.9, Vitest 5, Playwright 1.66. Exact versions are in `package-lock.json`.

## Before launch

- Set `SMTP_URL`. Without it, production answers password reset with 503.
- Have the terms and privacy pages reviewed for your country. They describe the software, not legal advice.
- Replace or remove the sample quotes on the home page. They are labelled as demo content.
- Run the load test against the real infrastructure. Results so far are from one laptop: see [deployment](docs/DEPLOYMENT.md#load-testing).
