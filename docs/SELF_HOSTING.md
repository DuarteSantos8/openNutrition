# Self-hosting

Run your own openNutrition server, so every phone and browser in the house shares one diary. If you only
want the app on one Android phone, you need none of this: pick "Use on this phone only" in the app.

```mermaid
flowchart LR
  phone["Phone app<br>(Android, iPhone)"] -->|HTTPS| proxy["Reverse proxy<br>(Caddy, Traefik, nginx)"]
  browser["Browser / home-screen web app"] -->|HTTPS| proxy
  proxy --> app["openNutrition<br>Next.js, port 3000"]
  app --> db[("PostgreSQL 17<br>or MariaDB 10.11+")]
  app -. barcode lookups .-> off["Open Food Facts"]
  app -. optional .-> ai["Ollama or an AI provider<br>(meal photos)"]
  app -. optional, read only .-> gym["your openGym server"]
```

## What you need

- A machine with Docker and Docker Compose: a mini PC, a NAS, a Raspberry Pi 4/5 or a small VPS.
- An address with HTTPS if phones should connect from outside your home, or if you want the camera
  (barcode scanning) and push reminders in the browser. Both only work over HTTPS, except on localhost.

## Install


```bash
git clone https://github.com/DuarteSantos8/openNutrition.git && cd openNutrition
cp .env.example .env          # set POSTGRES_PASSWORD, APP_URL and OFF_USER_AGENT (your contact)
docker compose up -d          # PostgreSQL 17 + app on http://localhost:3000
docker compose --profile tools run --rm tools npm run db:seed   # bundled USDA foods + supplement labels
```

Open the app and create the first account; it becomes the admin (moderates contributed products and sets up
AI photos).

### MariaDB instead of PostgreSQL

If you already run a MariaDB server (10.11 or later), openNutrition can use it instead of starting a PostgreSQL
of its own. Create an empty database and a user:

```sql
CREATE DATABASE opennutrition CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE USER 'opennutrition'@'%' IDENTIFIED BY 'a long password';
GRANT ALL PRIVILEGES ON opennutrition.* TO 'opennutrition'@'%';
```

Then put the address in `.env` and start with the MariaDB compose file (a server on the same machine is
`host.docker.internal`):

```bash
MARIADB_URL=mysql://opennutrition:a%20long%20password@db.example.org:3306/opennutrition
docker compose -f docker-compose.mariadb.yml up -d
docker compose -f docker-compose.mariadb.yml --profile tools run --rm tools npm run db:seed
```

No MariaDB yet but you want one: set `MARIADB_PASSWORD` instead of `MARIADB_URL` and add `--profile mariadb`;
Compose then starts MariaDB 11.4 next to the app. Without Docker, `DATABASE_URL=mysql://…` (or `mariadb://…`)
is all the app needs.

openNutrition compares text byte for byte (`utf8mb4_bin`), as on PostgreSQL. An empty database is switched to
it on the first start; one that already has tables in another collation is refused. What works differently on
MariaDB: the food search has no trigram index, so a misspelt word ("protien") is matched against a few thousand
candidates in the app instead of in the database. It finds the same foods but may rank them a little
differently, and on a catalogue of millions of products it is slower. There is no move from one database to
the other yet; pick one before people start logging.

### Who gets in

You decide how the door works. Three ways:

| Setup | Set | What happens |
|---|---|---|
| Open | nothing (the default) | Anyone who reaches the server can create an account. Fine at home, not on the internet. |
| Invite only | `REGISTRATION_OPEN=false` | Everyone signs in. A new person needs an invite code from the admin: Settings, Account, Invites (or `npm run invite -- "Name"`). A code works once and runs out after 7 days. Use this when the server is reachable from the internet. |
| No sign-in | `LOGIN_REQUIRED=false` | No sign-in screen at all. Whoever opens the app is the one user. Only for a server that nothing but you can reach (home network, VPN). |

`LOGIN_REQUIRED=false` means exactly what it says: anyone who can reach the address reads and changes your
data. Never combine it with a public URL. On a server that already has accounts, the first admin becomes
"you". To go back to sign-in later, set a password in Settings, Account first, then remove the variable.

Optional local AI: `docker compose --profile ai up -d`, pull a vision model (`gemma3:4b` runs on a plain CPU,
about 1 to 3 minutes per photo), then pick it in Settings, AI meal photos. Details: [docs/ai-ollama.md](ai-ollama.md).

### More foods

The seed is small on purpose (363 USDA Foundation foods, 14 supplement labels). For everyday use, download
[USDA SR Legacy and FNDDS](https://fdc.nal.usda.gov/download-datasets) (JSON) and the
[Swiss Food Composition Database](https://naehrwertdaten.ch) workbook into `imports/` and run:

```bash
docker compose --profile tools run --rm -v "$PWD/imports:/imports" tools sh -c '
  npm run import:usda -- /imports/FoodData_Central_sr_legacy_food_json_2018-04.json &&
  npm run import:usda -- /imports/surveyDownload.json &&
  npm run import:swiss -- /imports/Schweizer_Nahrwertdatenbank.xlsx &&
  npm run import:swiss-names -- /imports/fr.xlsx /imports/it.xlsx /imports/en.xlsx'
```

That adds about 14,000 foods. Packaged products come from Open Food Facts live on the first scan, or import a
filtered dump with `npm run import:off`. Licences and details: [docs/data-sources.md](data-sources.md).


## Prebuilt images

Every release is also on GitHub Packages, for amd64 and arm64 (a Raspberry Pi 4 or 5 works):
`ghcr.io/duartesantos8/opennutrition` (the app) and `ghcr.io/duartesantos8/opennutrition-tools` (seeding and
imports). To use them instead of building, put this next to `docker-compose.yml` as
`docker-compose.override.yml`:

```yaml
services:
  app:
    image: ghcr.io/duartesantos8/opennutrition:latest
    pull_policy: always
  tools:
    image: ghcr.io/duartesantos8/opennutrition-tools:latest
    pull_policy: always
```

Pin a version (`:0.3.0`) instead of `latest` if you want to decide when to update.

## Put it behind HTTPS

Any TLS reverse proxy works. With [Caddy](https://caddyserver.com), which fetches the certificate by itself:

```
nutrition.example.com {
    reverse_proxy localhost:3000
}
```

Then set these in `.env` and run `docker compose up -d` again:

```bash
APP_URL=https://nutrition.example.com
TRUST_PROXY=true
```

`APP_URL` is the address people open. Passkeys are bound to it, so decide it before people create accounts.


The Docker image runs the Next.js standalone server as a non-root user, applies migrations on start and has a
health check (`/api/v1/health`). Put it behind a TLS reverse proxy (camera access and push need HTTPS) and set
`APP_URL=https://…` and `TRUST_PROXY=true`. On the open internet also set `REGISTRATION_OPEN=false` and hand out
invite codes, and leave `LOGIN_REQUIRED` alone. Uploaded meal photos (only if users choose to keep them) live in the
`/data` volume. Backups: [docs/backup-restore.md](backup-restore.md).

Before opening it to other people: set `PRIVACY_OPERATOR` and `PRIVACY_CONTACT` so the privacy notice says
who runs the server.


## Update

```bash
git pull
docker compose up -d --build
```

Database migrations run by themselves before the app starts (the `migrate` service runs Liquibase). Make a
backup first: [backup-restore.md](backup-restore.md). With MariaDB: `docker compose -f docker-compose.mariadb.yml up -d --build`.

## When something is off

| What you see | What to check |
|---|---|
| Passkey sign-in fails | `APP_URL` must be exactly the address in the browser bar, with `https://`. |
| The barcode camera does not open in the browser | The page has to be on HTTPS (or localhost). |
| Barcode lookups find nothing | `OFF_ENABLED` is on and the server can reach openfoodfacts.org. Put a real contact in `OFF_USER_AGENT`, Open Food Facts asks every app to identify itself. |
| Everyone gets rate-limited at once behind a proxy | Set `TRUST_PROXY=true`, so the app sees each person's own address. |
| The phone app says the server does not answer | Open `https://your-address/api/v1/health` on the phone. If that fails, it is the network (VPN, Wi-Fi, DNS). |

All settings: [CONFIGURATION.md](CONFIGURATION.md).
