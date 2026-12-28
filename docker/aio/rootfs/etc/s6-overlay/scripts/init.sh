#!/command/with-contenv bash
# Runs as root once per container start: map the app user to PUID/PGID, lay out /config,
# create the cluster on first run, fix ownership.
set -euo pipefail
PUID=${PUID:-99}; PGID=${PGID:-100}
groupmod -o -g "$PGID" app
usermod -o -u "$PUID" -g "$PGID" app
mkdir -p /config/uploads /config/backups /config/imports /run/postgresql
# A first start that was stopped half way leaves postgres.new behind; it never held data.
rm -rf /config/postgres.new
if [ -d /config/postgres ] && [ -z "$(ls -A /config/postgres)" ]; then rmdir /config/postgres; fi
if [ ! -s /config/.db-password ]; then
  if [ -e /config/postgres ]; then
    # The cluster keeps the password from its first start; a new one would lock the app out.
    echo "[init] /config/.db-password is missing but /config/postgres exists. Put the old file back," >&2
    echo "[init] or move /config/postgres away and restore a backup into a new cluster." >&2
    exit 1
  fi
  head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' > /config/.db-password
  chmod 600 /config/.db-password
fi
chown -R app:app /config /run/postgresql
# /app belongs to the build-time app user; re-own it once when PUID is different
[ "$(stat -c %u /app/server.js)" = "$PUID" ] || chown -R app:app /app
if [ ! -e /config/postgres ]; then
  echo "[init] creating PostgreSQL ${PG_MAJOR} cluster in /config/postgres"
  # Built next to the real folder and moved into place only when complete, so an interrupted
  # first start is simply redone.
  pw=$(mktemp); cat /config/.db-password > "$pw"; chown app "$pw"
  s6-setuidgid app initdb -D /config/postgres.new -U opennutrition --pwfile="$pw" \
    --auth-local=scram-sha-256 --auth-host=scram-sha-256 -E UTF8 --locale=C.UTF-8 >/dev/null
  rm -f "$pw"
  cat >> /config/postgres.new/postgresql.conf <<CONF
# openNutrition AIO
listen_addresses = '127.0.0.1'
unix_socket_directories = '/run/postgresql'
max_connections = 40
shared_buffers = 128MB
CONF
  sync
  mv /config/postgres.new /config/postgres
elif [ ! -s /config/postgres/PG_VERSION ]; then
  echo "[init] /config/postgres is not empty but holds no PostgreSQL cluster. Move it away and start again." >&2
  exit 1
elif [ "$(cat /config/postgres/PG_VERSION)" != "${PG_MAJOR}" ]; then
  echo "[init] /config/postgres is PostgreSQL $(cat /config/postgres/PG_VERSION), this image runs ${PG_MAJOR}." >&2
  echo "[init] Restore a dump from /config/backups into an empty /config/postgres instead (docs/SELF_HOSTING.md, All in one)." >&2
  exit 1
fi
chmod 700 /config/postgres
rm -f /config/.needs-createdb   # older builds used a marker; postgres/run now checks the database itself
