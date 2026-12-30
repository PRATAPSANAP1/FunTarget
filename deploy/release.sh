#!/bin/sh
# Installed on each EC2 host as /opt/funtarget/release.sh. Usage: release.sh <image>
# Configuration comes from /opt/funtarget/.env, written from AWS Secrets Manager at boot.
set -eu
IMAGE="$1"
REGISTRY="${IMAGE%%/*}"
aws ecr get-login-password | docker login --username AWS --password-stdin "$REGISTRY"
docker pull "$IMAGE"
# Migrations take a database lock, so running this on every host is safe.
docker run --rm --env-file /opt/funtarget/.env "$IMAGE" sh -c "npx prisma migrate deploy && node dist/seed.js"
docker stop -t 15 funtarget 2>/dev/null || true
docker rm funtarget 2>/dev/null || true
docker run -d --name funtarget --restart unless-stopped --env-file /opt/funtarget/.env -p 4000:4000 "$IMAGE"
for _ in $(seq 30); do
  curl -fsS http://127.0.0.1:4000/readyz >/dev/null && exit 0
  sleep 1
done
echo "backend did not become ready" >&2
exit 1
