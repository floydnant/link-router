# POC status and handoff

Updated 2026-12-01. **The user has accepted the POC as working.** No additional
implementation is required to finish this milestone. The ideas below are deferred
work, not an active plan. Start a fresh thread by reading this file and `AGENTS.md`.

## Current product

Capture links into Notion with a Chromium extension or Apple Shortcuts. The popup
shows available preview metadata and lets the user edit the title, select/create
tags, choose a destination and add a note. Right-click opens the same review flow;
it does not save silently. Shortcuts offer URL-only, tags/note, and device-preview
variants.

Full HTML extraction uses Metascraper centrally on the server, including Amazon
product rules. The extension snapshots a loaded page's DOM; the device-preview
Shortcut fetches complete HTML with Get Contents of URL. The Shortcut does no
matching or trimming. HTML is parsed without script execution and is never stored.
Limits: 2 MiB UTF-8 HTML, 16 MiB encoded request body. The Worker uses nodejs_compat.

Notion content is: favicon page icon, optional first image block, linked title,
an Instagram post embed for Instagram posts/reels, description and optional note
quote. No page banner or empty bookmark block. Preview images are copied to the
private EU R2 bucket `link-router-media` at capture time and served by the Worker at
`/media/<sha256>.<ext>` (raster types only), so pages keep images after signed CDN
URLs expire and storage does not depend on Notion.

Instagram answers post pages from Cloudflare IPs with a 429 login redirect for every
user agent. The server uses Instagram's undocumented, tokenless
`/api/v1/oembed/` endpoint (caption, username, thumbnail) instead. It may change
without notice; then Instagram captures fall back to URL-only unless a client sends HTML.
Unrelated destination properties, including Done, remain untouched.

## Live demo and local state

- Worker: https://link-router.link-router-server.workers.dev
- Cloudflare D1: `link-router`, binding `DB`; configuration is in `apps/server/wrangler.jsonc`.
- The demo account delivers to **My Links** through the public Notion integration.
  Accounts/connections/destinations/device keys exist in remote D1.
- `ALLOW_DEV_LOGIN=false` in production. The demo connection was seeded with an
  encrypted token; the local development login route was not exposed publicly.
- Web sign-in (added 2026-11-29) uses WorkOS AuthKit, separate from Notion. Sign-up
  is closed: an unknown WorkOS user sees an account reference, and the operator links
  it with `scripts/link-account.py`. Users are keyed by `users.auth_subject`
  (renamed from `notion_user_id` in migration 0002). The operator configured
  WorkOS, migrated, deployed and linked the demo account; the user confirmed
  production sign-in works (2026-11-29).
- Extension browser sign-in (2026-11-29; popup entry added 2026-11-30): **Sign in**
  in the popup or options uses `launchWebAuthFlow` + PKCE to obtain its own device key after a consent
  page (`/connect/extension`, migration 0003, `EXTENSION_IDS` var). The manifest `key`
  fixes the unpacked extension id; it is a public client identifier, not publisher
  authentication. The user confirmed browser sign-in/sign-out against production.
  Popup-initiated sign-in runs in the background worker so it can save the key after
  the popup closes; this entry path still needs a browser check. The device key page
  links the signed Shortcut installers for copy-and-paste setup on iPhone.
- Public Notion OAuth is configured (2026-12-06). It only connects workspaces to a
  signed-in account (`/app/notion/connect`). The demo account moved off its former
  operator-provisioned internal connection by reconnecting the same workspace, which
  replaces tokens in place (`UNIQUE(user_id, workspace_id)`) so destinations kept
  working; a live capture was verified afterwards. Production no longer uses an
  internal integration token.
- Settings shows which destinations each connection serves, a reconnect hint naming
  the workspace to choose, an updated/added notice after OAuth, and a "No access"
  state when the latest delivery got Notion 404/403 (database not shared). Disconnect
  removes the connection with its destinations (captures stay) and best-effort
  revokes the token at Notion. Unreachable destinations can still be opened and deleted.
- Source and support: https://github.com/floydnant/link-router.
- The accepted POC and later UI work are committed in Git with the code, client
  artifacts and handoff docs. Inspect `git status` for subsequent
  changes and verify deployment state before changing the live service.

Ignored local files include `.secrets/production.json` (encryption-key backup),
demo/extension/Shortcut device keys, and `.secrets/demo.html` (a private capture
form with a device key). `apps/server/.dev.vars` holds the internal Notion token
and local encryption configuration. Do not expose or commit these files. They
will not appear automatically on another checkout or machine.

## Evidence and verification boundary

- The user tested real saves through the extension and Shortcuts, including
  successful image previews, and accepted the overall POC as working.
- The sign-in changes passed 84 server tests, 57 extension tests, six Python
  checks, workspace typechecking, formatting, and the Chromium production build.
- The deployed API was tested with complete HTML from the reported Amazon product
  and Bandcamp album. Both returned correct titles and image URLs through Metascraper.
- Earlier live checks verified an actual Notion delivery, duplicate detection,
  top-image/paragraph block order, no page cover, and authenticated API behavior.
- Signed installers are in `apps/shortcuts`. The latest full-HTML build was signed
  successfully on a second Mac; signing and unit checks are not proof that this exact
  generated revision was run on every device. Do not overstate that boundary.

## Important limitations and troubleshooting

- A link context-menu action cannot read an unopened target's DOM or browser
  session. It sends the target URL for server fetching; it must never send the
  parent document's HTML. Open the target and invoke the extension there when needed.
- Only the extension can benefit from a page's existing browser login. Login state
  outside the browser is explicitly not a product requirement. The user does not
  use Safari; Safari-specific extraction was ruled out for the current approach.
- Bandcamp and other sites can return bot challenges to server/device requests.
  Challenge titles are discarded. Sending full HTML fixes missing extraction rules,
  not an upstream response that contains no content.
- Dedupe reuses a live Notion page in the same destination without updating it.
  Old image-less entries do not gain an image when saved again. Test extraction
  with `/api/v1/preview`, or remove only the intended test page before a delivery test.
- If metadata contains an image but the resulting page does not, inspect delivery
  attempts: the Notion validation retry refreshes schema and removes external
  icon/image values so the capture can still succeed.
- Before the base64 change, the device-preview Shortcut sent Get Contents of URL
  output as text, which Shortcuts renders to tag-free text. Instagram captures from
  it were URL-only. Check `device_html` events (`hasMeta`) in Workers Logs after a test.
- A failed device-side Get Contents of URL can stop the preview Shortcut before
  capture. The URL-only Shortcut is available as a simpler fallback.
- The local Mac kills `/usr/bin/shortcuts` even for `--help`. Signing works on
  a second, already authorized Mac; there is no developer-certificate prerequisite for
  `--mode anyone`. Temporary remote build paths are not durable project state.
- Rebuild/reload the unpacked extension after code changes. Re-import updated
  Shortcuts and replace/remove the old copy if import does not update it.

Use [server setup](server-setup.md), [extension setup](../apps/extension/README.md)
and [Shortcut setup](shortcuts.md) for commands. `/preview` is a non-saving endpoint;
`/captures` writes real D1 records and Notion pages. Unit tests do not need live keys.

## Operations (live since 2026-12-01)

GitHub Actions run quality checks on PRs; pushes to `main` record a D1 Time Travel
bookmark, apply migrations and deploy the Worker. A daily job exports D1 to the
private EU-jurisdiction R2 bucket `link-router-backups` (see [operations](operations.md)).
The first automated deploy applied migration 0004 and the first manual backup
succeeded. The Worker has Workers Logs, rate-limit bindings and a 10-minute cron that
retries transient Notion delivery failures. Not yet observed in production: a real
retried delivery, a rate-limit hit, a backup restore drill, and a rollback run.
Manual `deploy`/`db:migrate:remote` remain a fallback, not the normal path.

## Deferred product decisions

Capture first is settled. Future threads may explore triage/status workflow,
AI tagging or summaries, routing to other databases/apps (including a music app),
bulk capture, a native share app, other browsers,
a custom domain/brand, account deletion and a public launch.

Multi-user data separation and per-device keys already exist; opening sign-up,
a Notion template for new users, onboarding and broader production-readiness work remain
separate from this POC.
No paid metadata provider has been configured. Do not introduce one merely to
replace content that an existing client can already send.
