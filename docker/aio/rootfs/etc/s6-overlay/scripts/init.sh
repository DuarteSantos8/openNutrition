#!/command/with-contenv bash
# Runs as root once per container start: map the app user to PUID/PGID, lay out /config,
# create the cluster on first run, fix ownership.
set -euo pipefail
PUID=${PUID:-99}; PGID=${PGID:-100}
groupmod -o -g "$PGID" app
usermod -o -u "$PUID" -g "$PGID" app
mkdir -p /config/postgres /config/uploads /config/backups /config/imports /run/postgresql
chmod 700 /config/postgres
if [ ! -s /config/.db-password ]; then
  head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' > /config/.db-password
  chmod 600 /config/.db-password
fi
chown -R app:app /config /run/postgresql
# /app belongs to the build-time app user; re-own it once when PUID is different
[ "$(stat -c %u /app/server.js)" = "$PUID" ] || chown -R app:app /app
if [ ! -s /config/postgres/PG_VERSION ]; then
  echo "[init] creating PostgreSQL ${PG_MAJOR} cluster in /config/postgres"
  pw=$(mktemp); cat /config/.db-password > "$pw"; chown app "$pw"
  s6-setuidgid app initdb -D /config/postgres -U opennutrition --pwfile="$pw" \
    --auth-local=scram-sha-256 --auth-host=scram-sha-256 -E UTF8 --locale=C.UTF-8 >/dev/null
  rm -f "$pw"
  cat >> /config/postgres/postgresql.conf <<CONF
# openNutrition AIO
listen_addresses = '127.0.0.1'
unix_socket_directories = '/run/postgresql'
max_connections = 40
shared_buffers = 128MB
CONF
  touch /config/.needs-createdb
elif [ "$(cat /config/postgres/PG_VERSION)" != "${PG_MAJOR}" ]; then
  echo "[init] /config/postgres is PostgreSQL $(cat /config/postgres/PG_VERSION), this image runs ${PG_MAJOR}." >&2
  echo "[init] Restore a dump from /config/backups into an empty /config/postgres instead (docs/SELF_HOSTING.md, All in one)." >&2
  exit 1
fi
