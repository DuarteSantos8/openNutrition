# openNutrition on NixOS — Flake & NixOS Module

openNutrition can run natively on NixOS through its **Nix flake** and **NixOS module** — no Docker, no
`docker compose`. The flake builds the Next.js server as a reproducible Nix package; the module declares
the whole stack (PostgreSQL, migrations, the server, an optional nginx vhost) as systemd services managed
by your NixOS configuration. This document covers both.

## 1. Technical introduction

### What the flake provides

`contrib/nix/flake.nix` (inputs: `nixpkgs` pinned to the `nixos-26.05` release branch, `flake-utils`) exposes,
per supported system:

| Output | What it is |
| --- | --- |
| `packages.opennutrition` | The Next.js standalone server (`output: 'standalone'`), assembled the way the project's Docker image does it: `.next/standalone` plus `.next/static`, `public/` and the `drizzle` migrations, wrapped as `bin/opennutrition`. |
| `packages.opennutrition-tools` | The one-off jobs — `opennutrition-migrate`, `-seed`, `-invite`, `-demo` and `-import-{usda,off,swiss,swiss-names,dsld}` — the equivalents of the docker-compose `tools` service. |
| `packages.default` | Alias for `opennutrition`. |
| `apps.opennutrition` | Runs the **full local stack** — the server on pglite (no PostgreSQL needed) behind a throwaway Caddy (`nix run .#opennutrition`, default `http://localhost:8080`). |
| `apps.default` | Alias for the app above. |
| `devShells.default` | Development shell: Node.js 22, coreutils, git. |
| `checks.nixos-module-eval` | Evaluates the module against a list of scenarios and asserts the resulting units/users/database state, environment, sandbox and TLS config — plus the configurations that must fail to evaluate, and a check that this document's option → environment table names every variable the module sets. |
| `checks.opennutrition-nixos-test` *(Linux)* | Boots a NixOS VM and exercises the stack end to end: local PostgreSQL, the boot-time password oneshot, the migrations, the server, the managed nginx vhost. The only VM-test output: the flake has no `nixosTests` attribute, and building one warns. |
| `nixosModules.opennutrition` | The NixOS module (`nixosModules.default` aliases it). |

### What the NixOS module does

`services.opennutrition.enable = true` manages, purely declaratively:

- a system `opennutrition` user/group and the data directory (`/var/lib/opennutrition` by default),
- `systemd.services.opennutrition` — the server unit, **hardened** (see [Systemd hardening](#systemd-hardening)),
- `systemd.services.opennutrition-migrate` — the drizzle migrations as a oneshot before the server starts,
- `systemd.services.opennutrition-db-password` — only when a database password is configured: stores the
  role's SCRAM verifier from the configured password (or the password file),
- a **local PostgreSQL** by default (`database.createLocally = true`): the role, the database and the
  `pg_trgm` extension the first migration creates — or point `database.url` at a server elsewhere,
- an optional nginx virtualHost (`nginx.enable = true`) on the single origin passkeys require,
- `environment` / `environmentFile` — escape hatches for variables the module does not know yet.

The module **does not own a web server by default**: it binds the server to loopback and hands you the
port, so your own reverse proxy (Caddy, nginx, Traefik, …) fronts it — exactly like the Docker path.
openNutrition needs everything on **one origin** (passkeys are bound to it).

### Configuration flow

```text
phone / browser ── HTTPS ──▶ your web server (Caddy / nginx / …)   everything on ONE origin
                                    │  reverse_proxy 127.0.0.1:3000
                                    ▼
                          opennutrition (systemd, hardened, :3000)
                                    │  postgres://…@127.0.0.1:5432/opennutrition
                                    ▼
                        PostgreSQL 17 (local, services.postgresql)
                                    │
                        /var/lib/opennutrition/uploads (kept photos)
```

The app itself is one Next.js server: pages, hashed static assets and `/api/v1` all come from the single
port, so the proxy config is one `reverse_proxy`.

## 2. Repository layout

```text
contrib/nix/
  flake.nix          Flake entry point — packages, app, devShell, module alias, eval-check scenarios
  flake.lock         Locked inputs
  opennutrition.nix  The NixOS module (options + systemd/postgresql/nginx wiring)
  package.nix        buildNpmPackage → the standalone tree + bin/opennutrition
  wrapper.sh         The bin/opennutrition wrapper, substituted at build time
  tools.nix          The migrate/seed/import wrappers over the same staged tree
  serving.nix        The serving contract (routes + proxy headers), rendered for nginx and Caddy
  module-check.nix   The eval-level check machinery: scenarios → one evaluated system each →
                     one check derivation reporting every failure together
  tests.nix          The VM integration test (checks.opennutrition-nixos-test)
  default.nix        package-set aggregator (used by both the flake and the module); reads the
                     release version from ../../package.json
```

Everything Nix lives under `contrib/nix/` so the flake stays out of the way of the project's own build
(Docker, CI, the Node packages). The flake reads its sources from the repository root two levels up, so it
must be evaluated *from a checkout of the whole repo*, never from a sparse copy of `contrib/nix` alone.

## 3. Building and using the packages

Requirements: Nix with flakes enabled (`nix.conf`: `experimental-features = nix-command flakes`).

```bash
# the flake lives in contrib/nix — start there (from the repo root: nix build ./contrib/nix#… )
cd contrib/nix

nix build .#opennutrition              # the server → result/bin/opennutrition
nix build .#opennutrition-tools         # migrate/seed/import wrappers
nix run .#opennutrition                 # full local stack on http://localhost:8080 (pglite, no PostgreSQL)
nix develop                             # dev shell: nodejs_22, git, coreutils
nix flake check                         # eval check + (on Linux) the VM integration test
nix build .#checks.x86_64-linux.nixos-module-eval    # just the eval check (fast)
nix build .#checks.x86_64-linux.opennutrition-nixos-test   # just the VM integration test
```

`nix flake check` is the full gate: on Linux it runs both the eval check (`nixos-module-eval`, seconds)
and the VM integration test (`opennutrition-nixos-test`, builds and boots a QEMU image — minutes). On
Darwin (macOS), neither check runs — the flake's `checks` output only defines them for
`pkgs.stdenv.hostPlatform.isLinux`. Nothing runs these checks in CI yet, so run `nix flake check` on Linux
after touching anything under `contrib/nix/`.

`nix run .#opennutrition` starts the server with an in-process pglite database behind a throwaway Caddy —
open `http://localhost:8080` and create the first account. Overrides via env vars:
`OPENNUTRITION_DATA_DIR` (default `/tmp/opennutrition-data`), `OPENNUTRITION_API_PORT` (3000),
`OPENNUTRITION_WEB_PORT` (8080). Like any local dev server, don't point it at the internet.

For development, `nix develop` drops you into a shell with everything except `node_modules`; inside it,
the standard flow applies:

```bash
npm install
npm run dev        # next dev on :3000
npm run build      # the standalone build this flake packages
```

## 4. Serving the app

The module binds the server to `127.0.0.1:3000` by default and fronts it with your proxy. Point your
existing reverse proxy — always on a **single origin** — at it:

| URL path | Served from | Notes |
| --- | --- | --- |
| everything (`/`, static assets, `/api/v1/*`) | `127.0.0.1:3000` | plain `reverse_proxy`; keep the paths as they are |

### Caddy

The idiomatic NixOS pairing (Caddy terminates TLS, gets automatic certs). Put this in a NixOS module
(where `config` is in scope) so the port resolves from the module's option:

```nix
{
  services.caddy = {
    enable = true;
    virtualHosts."nutrition.example.com" = {
      extraConfig = ''
        encode zstd gzip

        reverse_proxy 127.0.0.1:${toString config.services.opennutrition.port}
      '';
    };
  };
}
```

The routes and their headers are openNutrition's serving contract, stated once in
[`contrib/nix/serving.nix`](../contrib/nix/serving.nix) and rendered for nginx (by the module) and for
Caddy (by this config and by `nix run .#opennutrition`). Meal photos are POSTed through the proxy, so a
body-size limit of at least `services.opennutrition.uploads.maxMb` is needed where you set one (Caddy has
no default limit; the module-managed nginx vhost sets 1 MB of headroom).

### nginx

Two ways to use nginx. If you don't already run an nginx config you care about, let the module manage one:

```nix
{
  services.opennutrition = {
    enable = true;
    appUrl = "https://nutrition.example.com";
    nginx = {
      enable = true;                       # module writes the virtualHost for you
      # hostName   = "nutrition.example.com";   # defaults to the host in appUrl
      # enableACME = true;                      # Let's Encrypt + force TLS (requires security.acme.acceptTerms = true)
    };
  };
  security.acme.acceptTerms = true;       # only needed with enableACME = true
}
```

That renders a `services.nginx.virtualHosts."nutrition.example.com"` proxying everything to the server
port, with gzip/optimisation settings, the `X-Forwarded-*` headers and — when `enableACME` — TLS. It's
ordinary `services.nginx` config afterwards, so you can still extend the vhost or add your own virtualHosts
alongside it.

Note: the module declares no web server of its own, so on the Caddy-native default it leaves
`services.nginx` exactly as you configured it.

### Passkey constraint (read before choosing a hostname)

WebAuthn passkeys are bound to an exact hostname and require HTTPS. Configure the module with the name
that appears in the browser's address bar, not a container name or internal port:

```nix
services.opennutrition.appUrl = "https://nutrition.example.com";   # APP_URL
```

Changing `appUrl` later invalidates every registered passkey. On a LAN without certificates, plain
`http://<ip>` can't do passkeys. The full APP_URL / passkey troubleshooting in
[`docs/SELF_HOSTING.md`](SELF_HOSTING.md) applies word-for-word.

## 5. Using the NixOS module

### Add the flake as an input

```nix
# flake.nix
{
  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    # the flake lives in a subdirectory — ?dir= points at it
    opennutrition.url = "github:DuarteSantos8/openNutrition?dir=contrib/nix";
  };

  outputs = { self, nixpkgs, opennutrition, ... }: {
    nixosConfigurations.myhost = nixpkgs.lib.nixosSystem {
      system = "x86_64-linux";
      modules = [
        opennutrition.nixosModules.default
        ./configuration.nix
      ];
    };
  };
}
```

Then `sudo nixos-rebuild switch --flake .#myhost`.

Not using flakes in your NixOS config? You can also `imports` the module file directly from a checkout of
the repo:

```nix
{ imports = [ "/path/to/openNutrition/contrib/nix/opennutrition.nix" ]; }
```

#### Package provenance

When you load the module *through the flake* (`opennutrition.nixosModules.default`), the default
`services.opennutrition.package` set is the one built by this flake — from the flake's **locked**
`nixpkgs` input. Importing `contrib/nix/opennutrition.nix` directly instead falls back to building the
packages from *your system's* nixpkgs, which may differ slightly. If you ever need a specific set,
override `services.opennutrition.package` explicitly (e.g. `opennutrition.packages.x86_64-linux` from your
flake inputs).

### Minimal enable (works on `localhost`)

```nix
{
  services.opennutrition.enable = true;
}
```

This gives you the `opennutrition` system user, `/var/lib/opennutrition` (created via `StateDirectory` +
tmpfiles — the default `dataDir`), a **local PostgreSQL** on trust for `127.0.0.1` (single-box mode), the
migrations oneshot and the server on `127.0.0.1:3000`. Pair it with the Caddy or nginx config from §4
pointing at that port.

### A realistic production example

```nix
{
  services.opennutrition = {
    enable = true;

    appUrl = "https://nutrition.example.com";
    openFirewall = false;                # default: loopback only, behind a proxy

    registrationOpen = false;            # invite-only on the internet
    privacy.operator = "Jane Doe";       # shown on /privacy
    privacy.contact = "jane@example.com";

    ai.provider = "ollama";              # local meal-photo analysis (see docs/ai-ollama.md)
    ai.ollamaModel = "gemma3:4b";
  };

  services.caddy.enable = true;          # or nginx as in §4
}
```

### The database, three ways

`database.createLocally = true` (the default) provisions everything on this machine's PostgreSQL — role,
database and the `pg_trgm` extension the first migration creates. The app connects over TCP on
`127.0.0.1` (its driver, postgres.js, cannot express a unix socket in a URL), so one of three modes
applies:

| Mode | Option | What happens |
| --- | --- | --- |
| Single-box | *(nothing set)* | Password-free `trust` for `127.0.0.1` — zero-config, suitable for a single-user box. Never expose port 5432 beyond localhost in this mode. |
| Convenience password | `database.password = "…"` | The module stores an SCRAM verifier on the role at activation and scram-sha-256 becomes the localhost hba method. The password is visible in the Nix store and the unit file. |
| Managed secret | `database.passwordFile = "/run/agenix/opennutrition-db"` | The password lives in an env-format file (`PGPASSWORD=…` — a sops-nix template or agenix secret). The app reads it as `PGPASSWORD`; the boot-time oneshot that stores the role's verifier runs as the `postgres` user, so that user must be able to read the file. |

For a database elsewhere: `database.createLocally = false;` and a full
`database.url = "postgres://user:pass@host:5432/db";`. The migrations oneshot runs in this mode too.

Passwords and URL components are escaped for you — `database.password = "s3cret-p@ss"` reaches the URL as
`s3cret-p%40ss`.

### Extra environment variables

openNutrition's server is env-var driven, so from time to time a new variable reaches the project before
the module grows an option for it. Two options cover the gap — and they are **mutually exclusive**
(setting both is an evaluation error):

```nix
# Per-variable, declared in Nix:
services.opennutrition = {
  enable = true;
  environment = {
    NEW_FLAG = "1";          # anything the module doesn't already manage
  };
};
```

```nix
# From an existing env file (KEY=VALUE per line), e.g. generated by sops-nix or a tmpfiles rule:
services.opennutrition = {
  enable = true;
  environmentFile = "/run/opennutrition/env";
};
```

Both apply to the `opennutrition` systemd unit only; the module's own options take precedence on a name
collision (and for `environmentFile`, systemd applies the file after the declarative variables, so entries
there can still override).

### What enabling the module creates

| Piece | When | Details |
| --- | --- | --- |
| `users.users.opennutrition`, `users.groups.opennutrition` | always | system user/group |
| tmpfiles rules | always | the uploads dir (and `dataDir` when it is not the default) |
| `systemd.services.opennutrition` | always | the server, `Restart=on-failure`, runs as `opennutrition`, hardened |
| `systemd.services.opennutrition-migrate` | always (`database.runMigrations`) | oneshot, drizzle migrations, before the server |
| `systemd.services.opennutrition-db-password` | `database.password`/`passwordFile` | oneshot, stores the role's SCRAM verifier |
| `services.postgresql` role/database/extension | `database.createLocally` | plus an hba rule for the app's TCP connection |
| `services.nginx` vhost | only when `nginx.enable = true` | single reverse-proxy location, ACME optional |
| `services.nginx` | never touched otherwise | your `services.nginx` (or Caddy) stays exactly as you configured it |

<span id="systemd-hardening"></span>
The server unit runs under the module's shared sandbox: `NoNewPrivileges`, `ProtectSystem=strict`,
`ProtectHome`, `PrivateTmp`, `PrivateDevices`, the `ProtectKernel*` set (tunables, modules, logs) with
`ProtectControlGroups`, `ProtectHostname` and `ProtectClock`, `RestrictNamespaces`, `RestrictSUIDSGID`,
`RestrictRealtime`, `RemoveIPC`, `LockPersonality`, `UMask=0077`, `CapabilityBoundingSet=""` — no
capabilities at all — `SystemCallArchitectures=native`, `RestrictAddressFamilies` narrowed to `AF_INET`,
`AF_INET6`, `AF_UNIX` and `AF_NETLINK`, a system-call allowlist (`@system-service`, `~@privileged`), and
`ReadWritePaths` limited to `dataDir` — the server can only write to your data directory. The migrations
and password oneshots share the sandbox.

## 6. Module options reference

All options live under `services.opennutrition`.

### Top-level options

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `enable` | `bool` | `false` | Enable openNutrition (user, services, directories). |
| `package` | `attrsOf package` | packages built from source | The package set: `{ opennutrition, opennutrition-tools }`. Override to serve pre-built binaries (e.g. from a cache). |
| `dataDir` | `path` | `/var/lib/opennutrition` | Persistent data directory. The PostgreSQL database lives in its own dataDir when `database.createLocally` is on; this directory holds the retained meal photos (`UPLOAD_DIR`) and, in pglite mode, the database itself. With the default path, systemd's `StateDirectory` creates (and cleans up) it; a custom path is created by a tmpfiles rule and `ReadWritePaths` points at it instead. |
| `port` | `port` | `3000` | Port the server listens on (internal — reach it through your reverse proxy, or open the firewall). |
| `listenAddress` | `str` | `127.0.0.1` | Address the server binds. Loopback is the safe default behind a proxy on the same machine; `0.0.0.0` serves the network directly. |
| `openFirewall` | `bool` | `false` | Open the firewall for the server port (only useful with a non-loopback `listenAddress`). |
| `appUrl` | `str` | `http://localhost:3000` | Public URL of this server. Passkeys are bound to it; `https://` makes session cookies Secure. |
| `rpId` | `str \| null` | `null` | WebAuthn relying party ID, a bare hostname. Defaults to the host in `appUrl`; set it to the shared parent domain to reuse passkeys with openGym. |
| `sessionDays` | `ints.unsigned` | `30` | Session cookie lifetime, in days. |
| `registrationOpen` | `bool` | `true` | Allow new accounts. The first account is always allowed and becomes the admin. `false` = invite-only (codes issued in the app, or with `opennutrition-invite`). |
| `loginRequired` | `bool` | `true` | Keep sign-in on. `false` removes the sign-in screen entirely — only for a server nothing but you can reach, never with a public `appUrl`. |
| `cookieSecure` | `enum ["auto" "true" "false"]` | `"auto"` | Secure session cookies; `auto` decides from `appUrl`. |
| `trustProxy` | `bool` | `true` | Let the rate limits read the client address from the headers a proxy sets. Defaults to true because a NixOS deployment always fronts the server with a proxy; set false only if the port is directly reachable, where those headers could be spoofed. |
| `registerLimitPerHour` | `ints.unsigned` | `5` | New accounts per IP and hour. |
| `reminders` | `bool` | `true` | Run the in-process reminder loops (fasting, water, supplements, weekly summary). |
| `environment` | `attrsOf str` | `{ }` | Extra environment variables on the unit — the escape hatch for variables the module doesn't manage yet. On a conflict the module's value wins. Mutually exclusive with `environmentFile`. |
| `environmentFile` | `str` | `""` | Path to an env file (`KEY=VALUE` per line) read by the unit via systemd `EnvironmentFile=`. Mutually exclusive with `environment`. |

### `database.*` suboptions

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `database.createLocally` | `bool` | `true` | Provision the role, database and `pg_trgm` extension on this machine's PostgreSQL. Set false and provide `database.url` for a server elsewhere. |
| `database.name` | `str` | `opennutrition` | Local database name. |
| `database.user` | `str` | `opennutrition` | Local database role name (also the peer-auth identity over the socket). |
| `database.url` | `str` | `""` | Full `DATABASE_URL` for an external database. Mutually exclusive with `createLocally`. |
| `database.password` | `str` | `""` | Password for the local role — visible in the Nix store and the unit file. Empty keeps single-box `trust` for `127.0.0.1`. |
| `database.passwordFile` | `str` | `""` | Env-format file (`PGPASSWORD=…`) holding the password; the app reads it as `PGPASSWORD` and the boot-time oneshot runs as the `postgres` user, which must be able to read it. Mutually exclusive with `password`. |
| `database.poolMax` | `ints.unsigned` | `10` | Max PostgreSQL connections per server process. |
| `database.runMigrations` | `bool` | `true` | Apply the drizzle migrations from a oneshot service before the server starts. |

### `privacy.*` suboptions

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `privacy.operator` | `str` | `""` | Who runs this server, shown on /privacy. |
| `privacy.contact` | `str` | `""` | How to reach the operator, shown on /privacy. |
| `privacy.backupRetention` | `str` | `""` | e.g. `"30 days"`: how long backups keep data after an account is deleted. |

### `openGym.*` suboptions

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `openGym.url` | `str` | `""` | openGym server suggested when linking body weight. Empty = guessed from `appUrl` (`gym.<your domain>`). openGym is only read from. |
| `openGym.integrationOrigins` | `listOf str` | `[]` | Browser origins allowed on the integration routes. Defaults to the origin of `openGym.url`. |

### `off.*` suboptions (Open Food Facts)

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `off.enabled` | `bool` | `true` | Live barcode lookups and explicit online search. |
| `off.baseUrl` | `str` | `https://world.openfoodfacts.org` | API base URL. |
| `off.userAgent` | `str` | openNutrition's own | Open Food Facts asks every app to identify itself: put a real contact in here. |
| `off.timeoutMs` | `ints.unsigned` | `6000` | Request timeout in milliseconds. |

### `usda.*` suboptions

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `usda.enabled` | `bool` | `false` | USDA FoodData Central live search (free key; bulk imports work without one). |
| `usda.apiKey` | `str` | `""` | USDA FoodData Central API key. |
| `usda.baseUrl` | `str` | `https://api.nal.usda.gov/fdc/v1` | API base URL. |

### `dsld.*` suboptions

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `dsld.enabled` | `bool` | `true` | NIH Dietary Supplement Label Database search. |
| `dsld.baseUrl` | `str` | `https://api.ods.od.nih.gov/dsld/v9` | API base URL. |

### `commercialBarcode.*` suboptions

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `commercialBarcode.provider` | `str` | `""` | Optional commercial barcode provider slot (see [`docs/data-sources.md`](data-sources.md)). Empty = none. |
| `commercialBarcode.apiKey` | `str` | `""` | API key for the commercial barcode provider. |

### `ai.*` suboptions

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `ai.provider` | `enum ["none" "ollama" "openai-compatible" "anthropic" "mock"]` | `"none"` | Meal-photo analysis provider. `mock` = canned answer, tests only. |
| `ai.anthropicApiKey` | `str` | `""` | Anthropic API key (console.anthropic.com — not a Claude.ai login). |
| `ai.anthropicModel` | `str \| null` | `null` | Anthropic model override. |
| `ai.claudeCodeBridgeUrl` | `str` | `""` | Address of the Claude Code bridge (`scripts/claude-code-bridge.mjs`). Only the admin's own photos may be switched to it, in the app. |
| `ai.claudeCodeBridgeSecret` | `str` | `""` | Shared secret for the Claude Code bridge. |
| `ai.ollamaBaseUrl` | `str` | `http://localhost:11434` | Ollama base URL. On NixOS, `services.ollama` listens on 127.0.0.1:11434 by default. |
| `ai.ollamaModel` | `str` | `gemma3:4b` | Ollama vision model (any vision-capable tag). |
| `ai.openaiCompatBaseUrl` | `str` | `""` | Any `/chat/completions` endpoint that accepts images (vLLM, LM Studio, llama.cpp, a hosted API). |
| `ai.openaiCompatApiKey` | `str` | `""` | API key for the openai-compatible provider. |
| `ai.openaiCompatModel` | `str` | `""` | Model name for the openai-compatible provider. |
| `ai.timeoutMs` | `ints.unsigned` | `120000` | Timeout for one AI request, in milliseconds. |
| `ai.inlineWaitMs` | `ints.unsigned` | `20000` | How long the upload waits for the answer before the page switches to polling. |
| `ai.isThirdParty` | `bool` | `false` | Users must opt in before photos are sent. openai-compatible providers are always treated as third party. |

### `uploads.*` suboptions

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `uploads.dir` | `path` | `${dataDir}/uploads` | Where retained meal photos are stored (users choose retention; by default nothing is kept). |
| `uploads.maxMb` | `ints.unsigned` | `10` | Max size for one uploaded photo, in MB. The module-managed nginx vhost allows a little more than this per request. |

### `nginx.*` suboptions

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `nginx.enable` | `bool` | `false` | Have the module configure an nginx virtualHost via `services.nginx` (a single reverse-proxy location, gzip/optimisation, optional TLS). When `false` the module leaves `services.nginx` as you configured it. |
| `nginx.hostName` | `str` | `host of appUrl` | Server name the virtualHost listens on. |
| `nginx.enableACME` | `bool` | `false` | Serve over TLS: `enableACME` + `forceSSL` on the vhost. Requires `security.acme.acceptTerms = true`. |

### Option → environment mapping

The module renders these into the `opennutrition` systemd unit as environment variables — useful if you
are cross-referencing the Docker/`.env` contract. The `nix flake check` eval check holds this table
against the module: a variable the module sets that is not named here fails the check.

| Option | Env var | Option | Env var |
| --- | --- | --- | --- |
| `port` | `PORT` | `listenAddress` | `HOSTNAME` |
| *(fixed)* | `NODE_ENV` (`production`) | *(fixed)* | `NEXT_TELEMETRY_DISABLED` (`1`) |
| `appUrl` | `APP_URL` | `rpId` | `RP_ID` (set only when set) |
| `sessionDays` | `SESSION_DAYS` | `registrationOpen` | `REGISTRATION_OPEN` (`1`/`0`) |
| `loginRequired` | `LOGIN_REQUIRED` (`1`/`0`) | `cookieSecure` | `COOKIE_SECURE` |
| `trustProxy` | `TRUST_PROXY` (`1`/`0`) | `registerLimitPerHour` | `REGISTER_LIMIT_PER_HOUR` |
| `reminders` | `REMINDERS` (`on`/`off`) | `database.url`/local | `DATABASE_URL` |
| `database.poolMax` | `DATABASE_POOL_MAX` | `privacy.operator` | `PRIVACY_OPERATOR` (set only when non-empty) |
| `privacy.contact` | `PRIVACY_CONTACT` (set only when non-empty) | `privacy.backupRetention` | `PRIVACY_BACKUP_RETENTION` (set only when non-empty) |
| `openGym.url` | `OPENGYM_URL` (set only when non-empty) | `openGym.integrationOrigins` | `INTEGRATION_ORIGINS` (comma-joined, set only when non-empty) |
| `off.enabled` | `OFF_ENABLED` (`1`/`0`) | `off.baseUrl` | `OFF_BASE_URL` |
| `off.userAgent` | `OFF_USER_AGENT` | `off.timeoutMs` | `OFF_TIMEOUT_MS` |
| `usda.enabled` | `USDA_ENABLED` (`1`/`0`) | `usda.apiKey` | `USDA_API_KEY` (set only when non-empty) |
| `usda.baseUrl` | `USDA_BASE_URL` | `dsld.enabled` | `DSLD_ENABLED` (`1`/`0`) |
| `dsld.baseUrl` | `DSLD_BASE_URL` | `commercialBarcode.provider` | `COMMERCIAL_BARCODE_PROVIDER` (set only when non-empty) |
| `commercialBarcode.apiKey` | `COMMERCIAL_BARCODE_API_KEY` (set only when non-empty) | `ai.provider` | `AI_PROVIDER` |
| `ai.anthropicApiKey` | `ANTHROPIC_API_KEY` (set only when non-empty) | `ai.anthropicModel` | `ANTHROPIC_MODEL` (set only when set) |
| `ai.claudeCodeBridgeUrl` | `CLAUDE_CODE_BRIDGE_URL` (set only when non-empty) | `ai.claudeCodeBridgeSecret` | `CLAUDE_CODE_BRIDGE_SECRET` (set only when non-empty) |
| `ai.ollamaBaseUrl` | `OLLAMA_BASE_URL` | `ai.ollamaModel` | `OLLAMA_MODEL` |
| `ai.openaiCompatBaseUrl` | `OPENAI_COMPAT_BASE_URL` (set only when non-empty) | `ai.openaiCompatApiKey` | `OPENAI_COMPAT_API_KEY` (set only when non-empty) |
| `ai.openaiCompatModel` | `OPENAI_COMPAT_MODEL` (set only when non-empty) | `ai.timeoutMs` | `AI_TIMEOUT_MS` |
| `ai.inlineWaitMs` | `AI_INLINE_WAIT_MS` | `ai.isThirdParty` | `AI_IS_THIRD_PARTY` (`1`/`0`) |
| `uploads.dir` | `UPLOAD_DIR` | `uploads.maxMb` | `MAX_UPLOAD_MB` |

Three deliberate differences from the app's own defaults, all of them NixOS's choice rather than the app's:
`DATABASE_URL` points at the local PostgreSQL instead of the `pglite:./data/pglite` development
fallback, `TRUST_PROXY` starts on because a NixOS deployment always fronts the server with a proxy (the
app itself defaults it off), and the variables with an *unset* state — `RP_ID`, `PRIVACY_OPERATOR`,
`PRIVACY_CONTACT`, `PRIVACY_BACKUP_RETENTION`, `OPENGYM_URL`, `INTEGRATION_ORIGINS`, `USDA_API_KEY`,
`COMMERCIAL_BARCODE_PROVIDER`, `COMMERCIAL_BARCODE_API_KEY`, `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`,
`CLAUDE_CODE_BRIDGE_URL`, `CLAUDE_CODE_BRIDGE_SECRET`, `OPENAI_COMPAT_BASE_URL`,
`OPENAI_COMPAT_API_KEY`, `OPENAI_COMPAT_MODEL` — are left off the unit entirely rather than substituted, so
the app's own defaults apply.

`environment` and `environmentFile` are raw passthrough and don't appear here — they end up on the unit
exactly as you write them (see [Extra environment variables](#extra-environment-variables)).

## 7. Data, backups and updates

The PostgreSQL database (local mode) lives in `/var/lib/postgresql/<version>` and the retained uploads in
`/var/lib/opennutrition/uploads` (by default nothing is kept — photos are deleted right away unless a user
chooses retention).

```bash
sudo tar czf opennutrition-backup-$(date +%F).tar.gz /var/lib/postgresql /var/lib/opennutrition
```

Restore by unpacking it back; nothing else needs reconfiguring.

Updating is a normal flake workflow:

```bash
nix flake update opennutrition
sudo nixos-rebuild switch --flake .#myhost
```

Migrations run before the server starts on every build — the drizzle oneshot. Changing `appUrl` is *not* a
routine update: passkeys are bound to it (see §4).

## 8. Troubleshooting

| Symptom | Fix |
| --- | --- |
| Passkey sign-in fails | `appUrl` must be exactly the address in the browser bar, with `https://`. See §4 and `docs/SELF_HOSTING.md`. |
| The phone app says the server does not answer | Open `https://your-address/api/v1/health` on the phone. If that fails, it is the network (VPN, Wi-Fi, DNS). |
| `opennutrition.service` restarts in a loop | `journalctl -u opennutrition -xe`. Common: the database is unreachable (wrong `database.url`, password mode with a password the role doesn't know — check `opennutrition-db-password.service`), or the migrations oneshot failed (`journalctl -u opennutrition-migrate`). |
| Everyone gets rate-limited at once behind a proxy | Keep `trustProxy = true` so the app sees each person's own address. |
| Barcode lookups find nothing | `off.enabled` is on and the server can reach openfoodfacts.org; put a real contact in `off.userAgent`. |
| `nginx` is silently gone after enabling the module | Not expected, and a bug if you see it: the module only touches `services.nginx` when `nginx.enable = true`, and leaves it alone otherwise. |
| Eval fails: `… are mutually exclusive; use only one` | `environment`/`environmentFile`, `database.password`/`database.passwordFile`, `database.url`/`createLocally` — pick one of each pair. |
| `nix flake check` fails with `opennutrition module check failed:` | Each line under it names a scenario and the expectation that did not hold (`defaults :: the port defaults to 3000: expected 3000, got 4000`). Read the top line, open the scenario it names in `flake.nix`, and check the module against it — the check is data, so a failure points straight at the config and the predicate. A `docs ::` line means the option → environment table in this file no longer names a variable the module sets. |
| The package build fails | `journalctl`-style build logs are the first stop; the build is hermetic, so a failure is usually a missing source file (a new directory under the repo root is picked up automatically — the whole tree is the source) or an npm dependency change (the lockfile is the dependency source: run `npm install` in the repo and commit the updated `package-lock.json`). |
| You expected a binary cache | The flake builds from source; override `services.opennutrition.package` (or `packages.*` via a cache/overlay) to substitute binaries. |
| `nix run .#opennutrition` serves a blank site | Check the log line it prints (ports/`OPENNUTRITION_DATA_DIR`) and that nothing else already binds `:3000`/`:8080` — pass `OPENNUTRITION_API_PORT`/`OPENNUTRITION_WEB_PORT` to move them. |

## See also

- [`docs/SELF_HOSTING.md`](SELF_HOSTING.md) — the general self-hosting guide (Docker, but the domain,
  passkey and registration details apply unchanged).
- [`docs/CONFIGURATION.md`](CONFIGURATION.md) — every environment variable the app reads.
- [`docs/ai-ollama.md`](ai-ollama.md) — local AI meal photos.