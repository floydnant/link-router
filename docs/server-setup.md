# Server setup

The server is a Cloudflare Worker with Hono and D1. Run these commands from the repository root unless a step says otherwise. Use Node.js **22.13 or later** (tests use Node's built-in SQLite) and the workspace's pnpm version (`corepack enable`). No Notion SDK or separate frontend build is needed.

## 1. Local development with an internal Notion integration

1. Install workspace dependencies:

   ```sh
   pnpm install
   ```

2. Open [Notion integrations](https://www.notion.so/profile/integrations) and create an **internal** integration in your test workspace. Give it read content, insert content, and update content capabilities, Copy its internal integration token.
3. In Notion, create or select a database, open its menu → Connections, and connect the integration. Include a title property, a URL property, and optionally Tags (multi-select), Description (text), Site (select or text), Type (select), and Source (select or text). Other properties such as Done are left alone.
4. Copy the environment example:

   ```sh
   cp apps/server/.dev.vars.example apps/server/.dev.vars
   ```

5. Generate an encryption key:

   ```sh
   node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64') + '\n')"
   ```

   Paste the result into `ENCRYPTION_KEY` in `.dev.vars`. It must decode to exactly **32 bytes**. Set `DEV_NOTION_TOKEN` to your internal integration token, `ALLOW_DEV_LOGIN=true`, and `PUBLIC_URL=http://localhost:8787`. Keep `.dev.vars` private; it is ignored by git. WorkOS and Notion OAuth credentials may stay blank for dev login.

6. Apply the migrations to local D1 and start the Worker:

   ```sh
   pnpm --filter @link-router/server db:migrate:local
   pnpm --filter @link-router/server dev
   ```

   The placeholder D1 id works for local development; no Cloudflare login is needed for local D1. Wrangler stores local state under `apps/server/.wrangler/`.

7. Visit `http://localhost:8787/auth/dev`. This calls Notion `/v1/users/me`, creates a development account and encrypted connection, and starts a session. Without a real, valid token it will fail; a successful local boot alone does not verify Notion delivery. Dev accounts use the sign-in subject `dev:<bot id>` and are intentionally separate from WorkOS identities. When Notion omits the workspace id from its bot response, the bot id also identifies the local development connection.
8. On the Settings page (`/app/settings`), add a destination, review its automatically selected property mapping, and create a device API key. Copy the key immediately; only its SHA-256 hash is stored. Use separate keys for browsers and Shortcuts.
9. Test the API with that key (substitute locally; do not commit it):

   ```sh
   curl http://localhost:8787/api/v1/me -H 'Authorization: Bearer YOUR_DEVICE_KEY'
   curl http://localhost:8787/api/v1/captures \
     -H 'Authorization: Bearer YOUR_DEVICE_KEY' \
     -H 'Content-Type: application/json' \
     --data '{"url":"https://example.com","tags":["Reading"],"source":"api"}'
   ```

   `/app` (Captures) shows the latest 50 captures and delivery errors. Re-saving an existing URL in the same destination returns the page with `duplicate: true` if it still exists. A failed delivery returns an API error with a `captureId` field; the capture and its error are listed in `/app`. There is no automatic delivery retry/cron in v1.

Public pages and unauthenticated API behavior can be tested without a Notion token:

```sh
curl -i http://localhost:8787/
curl -i http://localhost:8787/privacy
curl -i http://localhost:8787/api/v1/me
```

Expect HTML 200, HTML 200, and JSON 401 respectively. Stop Wrangler with Ctrl+C.

## 2. Create D1 and deploy to workers.dev

1. Sign in to Cloudflare and create D1:

   ```sh
   pnpm --filter @link-router/server exec wrangler login
   pnpm --filter @link-router/server exec wrangler d1 create link-router
   ```

2. Copy the returned database UUID to `d1_databases[0].database_id` in `apps/server/wrangler.jsonc`, replacing the all-zero placeholder. The binding stays `DB`. Keep `migrations_dir: migrations`.
3. Set `PUBLIC_URL` in `wrangler.jsonc` to your final `https://link-router.<your-subdomain>.workers.dev` address (no trailing slash). Set `GITHUB_URL` to your actual repository/contact URL; this repository uses `https://github.com/floydnant/link-router`. Its footer link is used by privacy and terms pages. Set `ALLOW_DEV_LOGIN` to `"false"` and leave it disabled in production. Local `.dev.vars` overrides are not production configuration.
4. Create a fresh encryption key as above and save it as a Worker secret using the interactive prompt:

   ```sh
   pnpm --filter @link-router/server exec wrangler secret put ENCRYPTION_KEY
   ```

   Keep a secure backup. Changing the key without re-encrypting existing records makes all stored connections unreadable; reconnect each workspace if you lose it.

5. Apply the remote migration and deploy:

   ```sh
   pnpm --filter @link-router/server db:migrate:remote
   pnpm --filter @link-router/server run deploy
   ```

   An initial deployment without sign-in configured serves the landing, privacy, and terms pages. This lets you supply real URLs when configuring WorkOS and Notion below. Wrangler may offer to create the Worker during the first secret upload; alternatively deploy once before setting the secret.

6. Check `/privacy`, `/terms`, and `/api/v1/me` on workers.dev. The API should give JSON 401 without a key. Configure sign-in below, then deploy the updated vars again.

Do not upload `DEV_NOTION_TOKEN` in production. If you previously did so, remove it with `wrangler secret delete DEV_NOTION_TOKEN` and keep `ALLOW_DEV_LOGIN=false`. Web sessions use HttpOnly, SameSite=Lax cookies, with Secure on HTTPS (omitted on local HTTP). POST forms verify Origin against PUBLIC_URL; configure the exact public origin rather than a proxy's internal address.

## 3. Configure web sign-in (WorkOS AuthKit)

Web pages use WorkOS AuthKit only to identify the person signing in. After the callback, link-router starts its own 30-day `lr_session` cookie; device API keys and the `/api/v1` API are unaffected. Sign-in is independent of Notion: Notion is connected later as a destination.

1. Create a [WorkOS](https://workos.com) account. In the dashboard environment you want to use (Staging keys start with `sk_test_`, Production with `sk_live_`), enable AuthKit.
2. Under Redirects, add the redirect URI `<PUBLIC_URL>/auth/callback` (for local testing also `http://localhost:8787/auth/callback`), and set the sign-out redirect to `<PUBLIC_URL>/`. Signing out ends the local session and then the AuthKit session through WorkOS's logout URL, which returns to that page.
3. Under Authentication, enable the methods you want. The current choice is email codes (Magic Auth) and passkeys; Google or GitHub can be added later.
4. Copy the client id into `WORKOS_CLIENT_ID` in `wrangler.jsonc`. Save the API key as a secret and deploy:

   ```sh
   pnpm --filter @link-router/server exec wrangler secret put WORKOS_API_KEY
   pnpm --filter @link-router/server run deploy
   ```

   The landing page shows **Sign in** only when both values are present. For local testing, put both in `.dev.vars`.

5. Sign-up is closed. A WorkOS user without a linked account sees a "Not open yet" page with an account reference (`user_...`) and gets no account or session. Link it to an existing account as the operator:

   ```sh
   python3 scripts/link-account.py list --remote
   python3 scripts/link-account.py link <account id> <user_... reference> --remote
   ```

   The script runs `wrangler d1 execute` and refuses identifiers containing anything but letters, digits, `_` and `-`. It does not move a reference that is already linked to another account. Sign in again afterwards. Each sign-in refreshes the account's name, email and avatar from WorkOS.

### Extension browser sign-in

The extension's **Sign in** opens `/connect/extension`. Signed-out users go through WorkOS sign-in and return to a consent page; approving creates a one-time code (5 minutes, only its hash stored, migration 0003) that the extension exchanges at `POST /api/v1/device-auth/token` with its PKCE verifier for a new named device key. Redirects go only to `https://<id>.chromiumapp.org/` for ids in the `EXTENSION_IDS` var of `wrangler.jsonc` (comma-separated). The repository's unpacked extension id is fixed by its manifest key; this is a public client identifier, not publisher authentication. Add another id only for a deliberately different build, and verify the Store-assigned id before publishing.

## 4. Create the public Notion OAuth integration (connecting workspaces)

This step lets signed-in users connect their own Notion workspaces. It is not a sign-in method. An operator-provisioned internal connection keeps working without it.

1. In [Notion integrations](https://www.notion.so/profile/integrations), create/configure a **public** integration. Choose the required read/insert/update content and user information capabilities. Complete Notion's distribution/organization fields as requested.
2. Set the OAuth redirect URI to exactly:

   ```text
   <PUBLIC_URL>/auth/notion/callback
   ```

   For example: `https://link-router.example.workers.dev/auth/notion/callback`. The server sends this exact URI both when authorizing and exchanging the code. For local OAuth testing, add `http://localhost:8787/auth/notion/callback` if Notion permits it; otherwise use the deployed Worker. Internal integration dev login remains the easiest local option.

3. Set the integration's website URL to `<PUBLIC_URL>`, privacy-policy URL to `<PUBLIC_URL>/privacy`, and terms-of-use URL to `<PUBLIC_URL>/terms`. Verify these are publicly reachable and the GitHub contact link is correct before distributing the integration.
4. Copy the OAuth client id into `NOTION_CLIENT_ID` in `wrangler.jsonc`. Save the OAuth client secret:

   ```sh
   pnpm --filter @link-router/server exec wrangler secret put NOTION_CLIENT_SECRET
   pnpm --filter @link-router/server run deploy
   ```

   For local OAuth, put the same client id/secret in `.dev.vars` and ensure PUBLIC_URL matches the local registered callback.

5. Sign in, open Settings → Notion connections → Connect a workspace (`/app/notion/connect`), authorize a workspace and select/share the databases you want available. The callback requires a signed-in session, attaches the connection to that account and encrypts access/refresh tokens; it never creates accounts. Connecting another workspace adds a connection. Reconnecting a workspace updates its tokens.
6. Add a destination from the discovered **data sources**, review the mapping, and create a device key. If no sources appear, check the database's Notion connections and the integration's content permissions. Notion API requests use `Notion-Version: 2026-03-11`, data-source search/schema endpoints, and a `data_source_id` page parent.

On a Notion 401, the server tries one refresh, stores the new access token (and the new refresh token, if Notion rotated it), and retries once. A persistent failure marks the connection as needing reauthorization; reconnect through Settings. Internal tokens do not have refresh tokens, so replace the local token and sign in again if it expires.

## 5. Validation and operational notes

```sh
pnpm --filter @link-router/server typecheck
pnpm --filter @link-router/server test
```

Tests use real SQLite migrations/queries and mocked fetch; they do not claim that real Notion credentials work. Node may emit an experimental SQLite warning. Pure modules cover metadata parsing/fetch merging, URL normalization, type inference, mapping, and page payload construction. Delivery tests cover duplicates, metadata failures, schema refresh, and OAuth refresh.

Metadata HTML is best effort: an 8-second timeout, 2 MiB read limit, oEmbed for known providers (fetched in parallel; it wins over their HTML), and URL-only fallback prevent preview failures from blocking captures. Schema caching lasts at most ten minutes, with one refresh/rebuild on a Notion validation error. Rate limits respect Retry-After for one retry up to 30 seconds; longer waits fail and are visible in capture history. Complete client HTML is limited to 2 MiB UTF-8, and API request bodies to 16 MiB to allow encoding overhead. HTML is parsed with Metascraper (including Amazon rules) and is never stored. The Worker enables nodejs_compat for this dependency. Tags/select names remove commas and enforce Notion limits.

Authentication is either a web session (started after WorkOS sign-in) or a per-device API key; the API ignores session cookies and enables wildcard CORS for bearer clients. Revoking a key affects that device only. Destination deletion keeps captures/deliveries and clears their destination reference; it never deletes Notion pages. Account deletion is a manual operator action requested through GitHub in this version. Retry jobs, alternate destinations, self-service account deletion, and billing are outside v1.
