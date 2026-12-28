# Sign in with an OpenID Connect provider

On a self-hosted server, you can give existing accounts another way to sign in from a browser. The phone apps can still use a one-time code from a signed-in device.

1. Register a separate confidential web client for openNutrition. Set its only redirect URI to `https://food.example/api/v1/auth/oidc/callback`, replacing the origin with your HTTPS `APP_URL`. Use authorization code flow, query responses, PKCE S256, `client_secret_basic`, RS256 ID tokens and the `openid` scope. The provider must advertise S256 and serve discovery, authorization, token and JWKS endpoints over HTTPS.
2. Check each person's subject (`sub`) for this client with the provider administrator. Get the existing openNutrition account ID from `user.id` in the signed-in response to `GET /api/v1/me`. Verify the account owner before assigning access. A subject may differ between clients, even for the same person.
3. Set these values in the server environment and restart. Keep the secret on the server. Use the exact discovery issuer, including its path and any trailing slash, in both places.

```dotenv
APP_URL=https://food.example
OIDC_ISSUER=https://id.example/realm
OIDC_CLIENT_ID=nutrition
OIDC_CLIENT_SECRET=replace-me
OIDC_USERS='{"https://id.example/realm":{"subject-1":"12345678-1234-4234-8234-123456789abc"}}'
```

Only listed subjects can sign in. The ID token must name this client as its sole audience. Sign out before switching accounts. The account keeps its role, diary and passkeys. Email and provider roles have no effect. Keep `LOGIN_REQUIRED=true` and secure cookies enabled. Behind a TLS proxy, set `TRUST_PROXY=true` only if it overwrites both `X-Forwarded-Host` and `X-Forwarded-Proto` with the public host (including any non-default port) and `https`. Strip incoming client IP headers and supply a trusted `X-Forwarded-For`. The app also reads `CF-Connecting-IP` and `X-Real-IP`, so strip those too. Keep callback queries out of access logs.

Run one server process. As with passkeys, a restart interrupts attempts in progress. Start again if the five-minute window expires. Starting another sign-in in the same browser replaces the earlier attempt. Signing out ends the openNutrition session. The provider may still remember you.

To turn this off, remove `OIDC_ISSUER` and restart. Existing sessions stay valid until expiry or revocation in Settings. Remove an assignment and revoke the user's sessions if they should lose access.
