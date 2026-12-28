# syntax=docker/dockerfile:1.7
# openNutrition: multi-stage build.
#   target "app"   (default) - the Next.js standalone server, small runtime image
#   target "tools"           - full dependencies for seeding, imports and migrations
#   target "aio"             - the app plus PostgreSQL in one container, for Unraid and similar (docker/aio/)

FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM deps AS build
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM deps AS tools
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
CMD ["npm", "run", "db:migrate"]

FROM node:22-bookworm-slim AS app
WORKDIR /app
# NEXT_MANUAL_SIG_HANDLE: our own SIGTERM handler (src/instrumentation.ts) closes the database and exits 0
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 NEXT_MANUAL_SIG_HANDLE=true PORT=3000 HOSTNAME=0.0.0.0 AUTO_MIGRATE=true UPLOAD_DIR=/data/uploads
RUN groupadd -r app && useradd -r -g app -d /app app && mkdir -p /data/uploads && chown -R app:app /data
COPY --from=build --chown=app:app /app/.next/standalone ./
COPY --from=build --chown=app:app /app/.next/static ./.next/static
COPY --from=build --chown=app:app /app/public ./public
COPY --from=build --chown=app:app /app/drizzle ./drizzle
USER app
EXPOSE 3000
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]

# The seed and invite scripts as plain JavaScript, so the small image can run them without tsx.
# Everything is bundled except PGlite (wasm files), which comes from the app's own node_modules.
FROM build AS scripts
RUN npx esbuild scripts/seed.ts scripts/invite.ts --bundle --platform=node --target=node22 --format=esm \
      --external:@electric-sql/pglite --outdir=/out --out-extension:.js=.mjs \
      "--banner:js=import{createRequire as __cr}from'node:module';const require=__cr(import.meta.url);" \
 && cp -r seed /out/seed

# All in one: the app above, PostgreSQL and a nightly backup, run by s6-overlay. One volume, /config.
# Built from the same pieces as "app", not on top of it, so it does not inherit the /data volume.
FROM node:22-bookworm-slim AS aio
ARG PG_MAJOR=17
ARG S6_VERSION=3.2.3.2
ARG TARGETARCH
WORKDIR /app
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates curl gnupg xz-utils; \
    curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc | gpg --dearmor -o /usr/share/keyrings/pgdg.gpg; \
    echo "deb [signed-by=/usr/share/keyrings/pgdg.gpg] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list; \
    apt-get update; \
    apt-get install -y --no-install-recommends postgresql-${PG_MAJOR}; \
    case "${TARGETARCH:-amd64}" in amd64) S6_ARCH=x86_64;; arm64) S6_ARCH=aarch64;; *) exit 1;; esac; \
    for t in noarch ${S6_ARCH}; do \
      curl -fsSL -o /tmp/s6-$t.tar.xz https://github.com/just-containers/s6-overlay/releases/download/v${S6_VERSION}/s6-overlay-$t.tar.xz; \
      tar -C / -Jxpf /tmp/s6-$t.tar.xz; \
    done; \
    apt-get purge -y gnupg xz-utils; apt-get autoremove -y; \
    rm -rf /var/lib/apt/lists/* /tmp/*; \
    groupadd -r app && useradd -r -g app -d /app app
COPY --from=build --chown=app:app /app/.next/standalone ./
COPY --from=build --chown=app:app /app/.next/static ./.next/static
COPY --from=build --chown=app:app /app/public ./public
COPY --from=build --chown=app:app /app/drizzle ./drizzle
COPY --from=scripts /out /opt/opennutrition
RUN ln -s /app/drizzle /opt/opennutrition/drizzle && ln -s /app/node_modules /opt/opennutrition/node_modules
COPY docker/aio/rootfs/ /
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 NEXT_MANUAL_SIG_HANDLE=true PORT=3000 HOSTNAME=0.0.0.0 AUTO_MIGRATE=true \
    PG_MAJOR=${PG_MAJOR} PATH=/command:/usr/lib/postgresql/${PG_MAJOR}/bin:$PATH \
    PUID=1000 PGID=1000 TZ=Etc/UTC UPLOAD_DIR=/config/uploads \
    SEED_ON_FIRST_RUN=true BACKUP_HOUR=3 BACKUP_KEEP_DAYS=14 \
    S6_KEEP_ENV=1 S6_BEHAVIOUR_IF_STAGE2_FAILS=2 S6_CMD_WAIT_FOR_SERVICES_MAXTIME=0 S6_VERBOSITY=1
EXPOSE 3000
VOLUME ["/config"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/init"]
CMD []

# A plain `docker build .` still gives the app.
FROM app
