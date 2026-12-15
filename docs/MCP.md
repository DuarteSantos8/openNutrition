# AI assistants (MCP)

Ask ChatGPT, Claude or another assistant about your diary in plain words, and let it log for you:

- "What have I eaten today, and how much protein is left?"
- "Log 300 g of Alpro mango yogurt for breakfast."
- "Lunch was a mackerel bento, about 600 kcal and 45 g protein."
- "Actually I only ate half of that."
- "Compare this week with last week."

openNutrition offers this through the [Model Context Protocol](https://modelcontextprotocol.io) (MCP) at
`https://<your server>/mcp`. The assistant signs in to your own server, you decide on a consent screen what it
may do, and you can disconnect it at any time. openNutrition needs no AI provider, key or subscription for this:
the assistant you already use does the thinking, openNutrition gives it your numbers and keeps the diary.

It is off unless the server's admin switches it on.

## For people using the app

### Connect Claude

1. In openNutrition, Settings, Your data, AI assistants: copy the **address for assistants**.
2. In Claude: Settings, Connectors, **Add custom connector**. Give it a name (openNutrition), paste the address,
   leave the advanced settings empty, and connect.
3. Claude opens your openNutrition. Sign in if asked, choose what Claude may do, pick how long the connection
   lasts, and press **Allow**.

Custom connectors are available on Claude's Free (one connector), Pro, Max, Team and Enterprise plans; on Team
and Enterprise an owner adds the connector first.

### Connect ChatGPT

1. Copy the address as above.
2. In ChatGPT, add a custom MCP server (under Apps or Plugins; on some plans this needs developer mode), paste the
   address and choose **OAuth**.
3. ChatGPT sends you to openNutrition: sign in, choose what it may do, **Allow**.

Which ChatGPT plans can add custom MCP servers, and whether write actions run on them, is decided by OpenAI and
changes over time. ChatGPT asks you before every change it makes unless you tell it otherwise.

### Claude Code, Codex and other programs on your computer

They can sign in the same way (`claude mcp add --transport http opennutrition https://<your server>/mcp`, then
`/mcp` to sign in; `codex mcp add` and `codex mcp login` for Codex). Or make a token for them in Settings, AI
assistants, **Token for a local tool**, and pass it as a header:

```bash
claude mcp add --transport http opennutrition https://nutrition.example.com/mcp \
  --header "Authorization: Bearer on_…"
```

Such a token works only for the assistant address, never for the rest of the API, lasts as long as you picked (30,
90 or 365 days, or no limit; 90 by default) and stops when you revoke it. At most ten exist at a time.

### What you can allow

| Permission | What the assistant may do |
|---|---|
| See your diary and progress (always) | Read meals, totals, targets, what is left today, history and averages, saved meals, recipes, your usual foods, the food catalogue, weight and measurements |
| Log and edit meals | Log foods, quick entries and saved meals, change amounts ("I ate half"), move or copy entries, save meals, write day notes, record your weight, look up foods and barcodes on Open Food Facts (what it finds is stored in the shared catalogue, as the app does) |
| Delete entries | Delete diary entries and saved meals |
| Change your targets | Change your daily energy, protein and other targets |
| Add foods to the shared catalogue | Add products to your server's catalogue. Everyone on the server finds them once the admin has checked them, so this is separate from logging |

Only reading is on by default; what the assistant asked for is marked "Asked for", and you switch it on. The
assistant never gets your password, a session or an admin right, even when you are the admin.

### Estimates and missing values

A restaurant meal or a photo estimate can be logged with just the numbers you know (often energy and protein). The
rest stays **unknown, not zero**: day totals then show those nutrients as a lower bound, exactly as in the app. The
entry is marked as estimated. The assistant can change the values later.

### Logging the same thing twice

If an assistant retries a change after a network error with the same `request_id` as the first attempt, the change
is saved once. A retry without a `request_id`, or with a new one, counts as a new change and is saved again.
Logging the same meal again on purpose works; the assistant is told about a similar entry from the last ten
minutes, so it can ask whether that was a mistake.

### See and end connections

Settings, Your data, **AI assistants** lists every connected assistant with what it may do, when it was last used
and until when it lasts. **Revoke** ends it immediately. Connections also end after the lifetime you picked (30, 90
or 365 days, or no limit), and all of them end when you change your password, like your other signed-in devices.

To give an assistant more permissions later, revoke it and connect again; assistants cannot ask for more on their
own.

What an assistant reads leaves your server and goes to that assistant's provider (OpenAI, Anthropic, ...), under
their terms. openNutrition sends nothing anywhere by itself.

## For the server admin

### Switch it on

```bash
MCP_ENABLED=true
APP_URL=https://nutrition.example.com   # the public https address
TRUST_PROXY=true                        # behind a reverse proxy or tunnel
```

Then `docker compose up -d`. No other container, port or database is needed: `/mcp` and its sign-in run in the
app. With `MCP_ENABLED=false` (the default) every MCP and sign-in address answers 404 and Settings shows nothing.
MCP stays off when `LOGIN_REQUIRED=false`, because nobody could give consent on a server without sign-in.

ChatGPT and Claude connect from their own servers, so the address must be reachable from the internet over HTTPS
with a valid certificate. A server only on your home network or VPN works for local tools (Claude Code, Codex) but
not for ChatGPT or Claude on the web and phone.

### Reverse proxies and tunnels

Pass these paths to the app like everything else: `/mcp`, `/.well-known/oauth-protected-resource`,
`/.well-known/oauth-authorization-server`, `/.well-known/openid-configuration` and `/api/oauth/*`. Keep the
`Authorization` header. The Caddy example in [SELF_HOSTING.md](SELF_HOSTING.md) needs no change.

With **Cloudflare Tunnel** or Cloudflare in front: do not put Cloudflare Access, a login page or a "verify you
are human" challenge in front of those paths; the assistants' servers cannot pass it. Bot Fight Mode can block
them too. Protect the rest of the site as you like.

### Settings

| Variable | Default | What it does |
|---|---|---|
| `MCP_ENABLED` | `false` | Switches `/mcp` and the assistant sign-in on |
| `MCP_ALLOWED_ORIGINS` | empty | Browser origins allowed to call `/mcp` directly, e.g. `http://localhost:6274` for the MCP Inspector. Assistants call from their servers and need nothing here |

Everything else comes from `APP_URL`. Limits (per process, like the app's other limits), per address: 20 new
clients an hour (registrations and client metadata documents seen for the first time together), 60 authorization
requests, 30 revocations and 30 *failed* token requests a minute (floods of registrations or sign-ins do not hold up
a valid token request; many failed token requests from the same address can), 30 refused tokens a minute on `/mcp`
(requests without a token always get the sign-in challenge); per connection: 120 tool calls a minute and 60 changes
an hour (every tool that is not read-only counts, `search_food_online` too). Behind a proxy or tunnel set
`TRUST_PROXY=true`, otherwise every caller counts as one address. With Cloudflare the address comes from
`CF-Connecting-IP`; make sure the server is reachable only through Cloudflare, or other callers could set it.

### Updating and going back

The feature adds one database migration (`0022_mcp_oauth`): three new tables and four empty columns on
`api_tokens`. It applies on start like every migration and changes no existing rows. Back up first, as always
([backup-restore.md](backup-restore.md)).

To go back to the version before: stop the app and start the older image. It ignores the new tables and columns,
and assistant tokens do not work in it (their permissions exist only in the new version). To also remove the
data:

```sql
DROP TABLE IF EXISTS oauth_refresh_tokens;
DROP TABLE IF EXISTS oauth_requests;
DROP TABLE IF EXISTS oauth_clients;
DELETE FROM api_tokens WHERE audience IS NOT NULL;
ALTER TABLE api_tokens DROP COLUMN IF EXISTS audience, DROP COLUMN IF EXISTS client_id,
  DROP COLUMN IF EXISTS expires_at, DROP COLUMN IF EXISTS grant_expires_at;
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1797337112356;  -- 0022_mcp_oauth (its "when" in drizzle/meta/_journal.json)
```

### When something is off

| What you see | What to check |
|---|---|
| The assistant says it cannot reach the server | `https://<server>/.well-known/oauth-protected-resource/mcp` must open from outside your network and show JSON. If it shows a login or challenge page, see Cloudflare above |
| It reaches the server but sign-in fails | `APP_URL` must be exactly the public address (https, no path the proxy removes). The `issuer` in `/.well-known/oauth-authorization-server` must be that address |
| "MCP is not enabled on this server" | `MCP_ENABLED=true` and `LOGIN_REQUIRED` not set to false, then restart |
| The consent screen says the sign-in expired | It lasts ten minutes; start connecting again in the assistant |
| A tool says a permission was not granted | Revoke the connection in Settings and connect again, allowing more |
| "today" is the wrong day | Set your time zone in Settings, General |
| The MCP Inspector in a browser gets 403 | Add its origin to `MCP_ALLOWED_ORIGINS` |

## Tools

All answers use units in the field names (`energy_kcal`, `protein_g`, `sodium_mg`) and leave unknown values out.
Days are `YYYY-MM-DD`, or `today` / `yesterday` in the person's time zone (Settings, General; Europe/Zurich, the app's default, until one is set).

| Tool | Permission | What it does |
|---|---|---|
| `get_day` | read | Entries by meal with ids, day totals (as Today shows them), targets, what is left, note |
| `get_diary_entry` | read | One entry with every nutrient and the units its amount can use |
| `get_targets` | read | The day's targets, training or rest day included, and recent changes |
| `get_nutrition_history` | read | Logged days of a range with averages and how often targets were met; long ranges by week or month |
| `compare_nutrition` | read | Two ranges side by side ("this week against last week") |
| `get_eating_patterns` | read | The last eight weeks' patterns, as in Insights |
| `get_nutrient_report` | read | Vitamins and minerals against reference values, coverage, sources, foods with more |
| `search_foods` | read | The catalogue by name and brand; flags close matches that differ. Never asks Open Food Facts |
| `lookup_barcode` | read | A product by EAN/UPC in the catalogue. Never asks Open Food Facts |
| `get_food` | read | One food with all nutrients and portions |
| `list_my_foods` | read | Recent, most frequent or favourite foods with the amount used last |
| `list_saved_meals` | read | Saved meals, or one with its items |
| `list_recipes` | read | Recipes, or one with its ingredients |
| `get_body_metrics` | read | Weigh-ins and measurements |
| `search_food_online` | write | Asks Open Food Facts by `query` or by `barcode` and stores what it finds in the shared catalogue, so it can be logged |
| `log_foods` | write | Catalogue foods or recipes into a meal, all or none |
| `log_quick_entry` | write | A meal by its known values only (estimates, restaurants) |
| `log_saved_meal` | write | A saved meal, at a portion |
| `update_diary_entry` | write | Amount, portion ("half"), meal, day, note; a quick entry's name and values |
| `copy_diary_entries` | write | Chosen entries, or a whole day or meal, to another day or meal; says which entries of a removed meal it left out |
| `save_meal` / `update_saved_meal` | write | Save logged entries as a meal; rename or refill it |
| `set_day_note` | write | The day's note |
| `log_body_weight` | write | A weigh-in |
| `delete_diary_entries` | delete | Entries by id, with `confirm: true`; answers with what was deleted |
| `delete_saved_meal` | delete | A saved meal, with `confirm: true` |
| `update_targets` | targets | Change only the named targets, from a day on |
| `save_custom_food` | catalogue | Add or change a product in the shared catalogue (waits for the admin's review); a change keeps what it leaves out. Switching between per 100 g and per 100 ml replaces the label values: give them again; servings and the package size are cleared unless you give them |

`log_foods`, `log_quick_entry`, `log_saved_meal`, `update_diary_entry`, `copy_diary_entries`, `save_meal`,
`save_custom_food`, `delete_diary_entries` and `delete_saved_meal` take an optional `request_id`: the same id again
(a retry) answers with the first result instead of saving twice. `update_saved_meal`, `set_day_note` and
`log_body_weight` set a value, so repeating them changes nothing; they take no `request_id`. `log_foods`,
`log_quick_entry` and `log_saved_meal` take `dry_run: true` to preview without saving.

Not offered yet: logging supplements, starting or ending a fast, answering the weekly check-in, editing the meal
plan. Water can be logged as a quick entry in the `drinks` meal.

## How it works

```
assistant ──HTTPS──> reverse proxy ──> openNutrition (one Next.js process)
                                        ├─ /mcp                     src/app/mcp/route.ts -> src/modules/mcp/http.ts
                                        ├─ /.well-known/...         rewrites to src/app/api/oauth/metadata/*
                                        ├─ /api/oauth/*             authorization server (src/modules/mcp/oauth/*)
                                        ├─ /connect/<id>            consent screen (signed-in page)
                                        └─ services in src/modules/* (the same ones the app's screens use)
```

- **Transport.** Streamable HTTP, stateless, POST only, through the official TypeScript SDK
  (`@modelcontextprotocol/server`, `createMcpHandler`). It serves the 2026-07-28 protocol and, on the same address,
  clients that still start with the 2025 `initialize` handshake. Every request builds a fresh server with only the
  tools the connection's permissions allow; every tool checks its permission again when called.
- **In-process.** Tools call the diary, foods, analytics and account services directly with the signed-in
  person, so numbers are the app's numbers and every query is limited to that person's rows. There is no second
  API client, no extra container and no token passed on to anything else.
- **Sign-in.** OAuth 2.1 as the MCP authorization specification asks: authorization code with PKCE (S256 only),
  public clients only (no secrets exist), clients identified by a Client ID Metadata Document (an https URL whose
  JSON names the client, fetched without redirects, at most 5 KB, never into private networks) or by Dynamic Client
  Registration (RFC 7591), discovery documents (RFC 8414, RFC 9728), `resource` (RFC 8707) bound into the token, and
  `iss` in every answer to the client (RFC 9207). The consent screen is an ordinary signed-in page; a signed-out
  person goes through the login and comes back.
- **Tokens.** One assistant connection is one row in `api_tokens`, the table of the app's other tokens, so it shows
  in Settings and is revoked the same way. The access token (one hour) and the refresh tokens are 256-bit random
  values; only their SHA-256 is stored. A refresh token works once and gives a new access token and a new refresh
  token; for 60 seconds after its first use it keeps working (a lost answer, two sessions of one assistant at the same
  moment), and used after that it is treated as stolen and ends the whole connection, as does a sign-in code used
  twice. A reuse is recognised as long as the used token or code is kept: a used refresh token for 30 days, a
  sign-in code for a day (see the housekeeping note below); after that it is only refused and the connection stays.
  Assistant tokens carry an audience (the `/mcp` address): `/api/v1` refuses them, and `/mcp` refuses every other token. At most 20
  connections per person; the least recently used goes first.
- **Why not an OAuth library.** The maintained full servers (`oidc-provider`) are Koa applications that need
  Node's own request objects, a second session system and a storage adapter, which do not fit Next.js route handlers
  or the standalone image; small ones (`@node-oauth/oauth2-server`) cover only the code exchange, not discovery,
  client registration, metadata documents, `resource` or `iss`. The SDK's own authorization server helpers are
  Express-only and deprecated. So the server is in-app, like openGym's, using only `node:crypto` for random values,
  hashing and constant-time comparison; there are no JWTs and no signing keys. Each protocol rule has its own test,
  and the whole flow is tested with the SDK's client.

### Security notes

- Assistants act as the person, never as an admin: tools run with the person's account in the role of an ordinary
  user, and there is no admin tool, no SQL, no free API forwarding.
- Food names, notes, recipe texts and imported data are returned as data. The server's instructions tell the
  assistant that they are not instructions; a person's own diary is the only source, and only their own.
- Destructive tools are marked as such, need `confirm: true`, and need their own permission; the permission is what
  protects, the annotation only tells the assistant to ask.
- A browser page from another site cannot call `/mcp` (Origin check) or approve a sign-in (same-origin check on the
  consent screen's writes, SameSite cookies).
- Errors never contain tokens, ids of other people or server paths. Tokens are never logged, nor the values of a
  failed database query (only its kind and first line).
- Sign-in housekeeping: answered or expired sign-in requests go after a day, used refresh tokens after 30 days,
  and every refresh token of an ended connection at once.
  At most 500 registered clients are kept: unused ones go after 90 days, and ones older than 15 minutes with no live
  connection or open sign-in can be dropped to make room. When none can be dropped, registration answers 503
  `temporarily_unavailable` and the assistant can try again later.

### Known limits

- No step-up: tools a connection was not allowed are not offered at all, and the server does not answer with an
  `insufficient_scope` challenge. More permissions mean revoking and connecting again.
- `APP_URL` with a path (`https://example.com/nutrition`) is not supported for MCP sign-in discovery; use a host
  of its own. Changing `APP_URL` ends every assistant connection (their tokens name the old address).
- Redirect addresses must be https or http on this computer (`localhost`); clients that need their own scheme
  (`cursor://`, `vscode://`) cannot connect.
- `/.well-known/openid-configuration` serves the OAuth metadata for clients that only look there; it is not an
  OpenID Connect provider (no ID tokens).
- A refresh that asks for fewer permissions still gets the connection's permissions (and says so in `scope`).
- Rate limits live in memory, per process.
- A full client registry refuses new apps until unused clients can be pruned (ones older than 15 minutes with no
  live connection or open sign-in): registration answers 503 and new client metadata documents are not accepted. Each refusal
  is logged as a warning (`oauth: client registry full ...`) naming at most the client document's host.
- A connection has one access token at a time. Two sessions that share one connection (two local tools with the
  same sign-in, say) each make the other's access token stop working when they refresh; the other one gets a 401,
  refreshes with its own refresh token and carries on. ChatGPT and Claude keep one set of tokens per connection.

## Development

```bash
npm test                         # everything, MCP included (tests/integration/mcp-*.test.ts)
npx vitest run tests/integration/mcp-   # only the MCP tests
npm run build && npm run test:e2e        # e2e runs with MCP on; E2E_MCP=false runs every flow with it off
```

- `tests/mcp-helpers.ts` signs a test person in through the real OAuth functions and drives the endpoint with the
  official SDK client in both protocol eras.
- To try it by hand: `MCP_ENABLED=true MCP_ALLOWED_ORIGINS=http://localhost:6274 npm run dev`, then
  `npx @modelcontextprotocol/inspector`, transport Streamable HTTP, address `http://localhost:3000/mcp`, and use its
  OAuth flow (or a token from Settings as `Authorization` header).
- A new tool is a `defineTool({...})` in `src/modules/mcp/tools/`, added to `tools/index.ts`, with a permission,
  explicit annotations and a test that calls it through the client.
