# Deployment

The files in `deploy/` and the AWS workflow have not been run: this project was built on a machine without Docker or AWS access. Try them in staging first.

## One machine

```sh
cp backend/.env.example deploy/.env    # fill in the secrets and add POSTGRES_PASSWORD
docker compose -f deploy/docker-compose.yml up --build
```

The site is on port 8080. The sign-in cookie is `Secure` in production, so put HTTPS in front of it.

## Cloudflare, Render and Neon

The site runs on Cloudflare Pages. A small script (`frontend/public/_worker.js`) passes `/api` and `/socket.io` to the game server on Render (`render.yaml`), which uses Render Key Value for Redis and Neon for PostgreSQL.

1. **Neon**: create a project in Singapore. Copy both connection strings, pooled and direct, or run `neon env pull` to write them to `.env.local`. `npm run neon:migrate` creates the tables and rooms. Never point a local game server at the production branch: rounds it leaves behind are encrypted with the wrong key. Use a separate Neon branch.
2. **Render**: New > Blueprint, choose this repository, and fill in:
   - `DATABASE_URL`: the pooled Neon string, with `&connection_limit=10` added.
   - `DATABASE_URL_UNPOOLED`: the direct Neon string.
   - `SEED_ENCRYPTION_KEY`: 64 hex characters, made with the command in `backend/.env.example`. Keep a copy.
   - `APP_URL` and `CORS_ORIGINS`: the Cloudflare address, such as `https://funtarget.pages.dev`, without a trailing slash.
   - `ADMIN_EMAIL` and `ADMIN_PASSWORD`: the first administrator, password of 10 characters or more.
3. **Cloudflare Pages**: Workers & Pages > Create > Pages > Connect to Git, choose this repository and fill in:

   | Setting | Value |
   |---|---|
   | Production branch | `main` |
   | Framework preset | None |
   | Build command | `npm run build -w frontend` |
   | Build output directory | `frontend/dist` |
   | Root directory | leave empty |

   Under Environment variables add `BACKEND_URL` (the Render address, such as `https://funtarget.onrender.com`) and `PROXY_SECRET` (the value Render generated: service > Environment), the second one encrypted. Both are read at deploy time, so after changing one, deploy again. The Node version comes from `.node-version`.
4. Set `APP_URL` and `CORS_ORIGINS` on Render to the address Pages gave the site.

To try the Pages build on your computer: `npm run build -w frontend`, then `npx wrangler pages dev frontend/dist --binding BACKEND_URL=http://localhost:4000 PROXY_SECRET=any`.

`PROXY_SECRET` makes the server refuse callers who skip Cloudflare, and lets it trust the visitor address Cloudflare sends.

Free plans: Render sleeps after a quiet period, so the first visit is slow, rounds pause, and Redis data may be lost (balances are safe in PostgreSQL). Neon's free compute hours are limited and the game loop keeps the database awake while the server runs. Use paid plans for steady traffic.

## AWS

1. **RDS PostgreSQL**, private subnets, Multi-AZ. Turn on automated backups and point-in-time recovery, and practise a restore.
2. **ElastiCache** (Redis or Valkey, cluster mode off), private, TLS on (`rediss://`).
3. **ECR** repository for the backend image, **S3** bucket for the frontend.
4. **EC2** Auto Scaling group with at least 2 instances, Docker and the SSM agent. At boot write `/opt/funtarget/.env` from Secrets Manager and install `deploy/release.sh`.
5. **ALB** to port 4000. Health check `/readyz`. Idle timeout 120 seconds. Deregistration delay 20 seconds. Clients use WebSocket only, so sticky sessions are not needed.
6. **Cloudflare**: one hostname, WebSockets on, `/api/*` and `/socket.io/*` to the ALB uncached, everything else to S3 with a fallback to `/index.html`. Set the headers from `deploy/nginx.conf` there. Let the ALB accept traffic only from Cloudflare.
7. Set the repository variables named at the top of `.github/workflows/deploy.yml`, then run it by hand.

Environment for production: `NODE_ENV=production`, `TRUST_PROXY=2` (Cloudflare and the ALB), `RATE_LIMIT_SCALE=1`, and your real `APP_URL` and `CORS_ORIGINS`. If `TRUST_PROXY` is wrong, all players share one rate limit or can dodge it.

Keep server clocks synced (Amazon Time Sync is on by default). Round deadlines are compared with the server clock.

**Never change `SEED_ENCRYPTION_KEY` while rounds are unfinished.** Disable the rooms, wait for the rounds to end, then rotate. Rounds in `WAITING` also hold a seed under the old key.

## Monitoring

Logs are JSON on stdout. Alert on `/readyz` failures, level 50 log lines, and `engine.tick_failed` or `engine.round_recovered` in the admin system log. Watch RDS connections: each backend uses up to `connection_limit`.

## Load testing

`npm run loadtest`, 22 December 2026: one laptop (Ryzen 5 5500U) running the clients, two backends, PostgreSQL and Redis together. 100 players, 4 rooms, 3 rounds, no failed requests, and every balance matched its ledger.

| | p50 | p95 | p99 |
|---|---|---|---|
| Place | 12 ms | 16 ms | 22 ms |
| Confirm | 16 ms | 20 ms | 29 ms |
| 100 players joining at the same instant | 1006 ms | 1054 ms | 1114 ms |

An earlier run, while the laptop was also busy with other work, reached a p95 of 1.8 seconds for Place, so leave spare CPU. Nothing above 100 players has been measured. Before advertising more, run `CLIENTS=1000` from a separate machine against staging.
