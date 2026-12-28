# Sourced by every service: where things live and how the app reaches Postgres.
export PGDATA=/config/postgres
export PGHOST=/run/postgresql PGPORT=5432 PGUSER=opennutrition PGDATABASE=opennutrition
export PGPASSWORD="$(cat /config/.db-password 2>/dev/null || true)"
export DATABASE_URL="postgres://opennutrition:${PGPASSWORD}@127.0.0.1:5432/opennutrition"
