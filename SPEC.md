# link-router — v1 spec

The capture POC is accepted as working. See `docs/project-status.md` for the current
implementation and verification boundary; this document remains the design reference.

Capture links from anywhere (Chromium extension, iOS/macOS share sheet via Apple Shortcuts) into a
Notion database, with rich previews (favicon as page icon, top image block, linked title and description).
Replacement for the Save.to extension, built **multi-user from day one** because it may become a product.

Long-term direction (do not build now, but don't block it): every capture is stored in our own DB first
and then _delivered_ to one or more destinations. Notion is the first destination kind; later: other apps
(e.g. a music app), AI routing/tagging, and triage features on top of the capture log.

## Repo layout (pnpm workspace)

```
packages/shared    API contract types (CaptureRequest, CaptureResponse, …) — source of truth
apps/server        Cloudflare Worker: Hono + D1, TypeScript
apps/extension     Chromium MV3 extension: WXT + React + Tailwind v4
apps/shortcuts     Generated Apple workflow sources and signed installers
scripts/           Shortcut generator and regression checks
docs/              setup + Apple Shortcuts guide
```

## Server (apps/server)

Stack: Cloudflare Workers, Hono, D1 (raw SQL + `wrangler d1 migrations`), Hono JSX for server-rendered
pages (no SPA, no client build step; minimal inline CSS, small and tidy). Vitest for unit tests of pure
modules. Metascraper with platform and generic rules extracts metadata from complete HTML.
Enable nodejs_compat in the Worker and keep the adapter testable in Node.

### Config

`wrangler.jsonc`: D1 binding `DB`, vars `PUBLIC_URL`, `NOTION_CLIENT_ID`, `WORKOS_CLIENT_ID`, `ALLOW_DEV_LOGIN` ("false" by default).
Secrets (`.dev.vars` locally, `.dev.vars.example` committed): `NOTION_CLIENT_SECRET`, `WORKOS_API_KEY`,
`ENCRYPTION_KEY` (base64, 32 bytes), `DEV_NOTION_TOKEN` (optional).

### Accounts & auth

- **Superseded 2026-11-29:** web sign-in is WorkOS AuthKit with closed sign-up; accounts are keyed by
  `users.auth_subject` and Notion OAuth only connects workspaces to a signed-in account (see
  `docs/server-setup.md`). The original v1 design follows.
- **Sign in with Notion** = account. Public Notion integration, OAuth:
  `https://api.notion.com/v1/oauth/authorize?client_id=…&response_type=code&owner=user&redirect_uri=…&state=…`
  → callback exchanges code at `POST https://api.notion.com/v1/oauth/token` (HTTP Basic client_id:client_secret,
  JSON `{grant_type:"authorization_code", code, redirect_uri}`). Response: `access_token`, `refresh_token`
  (string|null), `bot_id`, `workspace_id`, `workspace_name`, `workspace_icon`, `owner` (`{type:"user", user:{id,
name, avatar_url, person:{email}}}`), `duplicated_template_id`. No `expires_in` documented.
- Refresh: same endpoint, `{grant_type:"refresh_token", refresh_token}`; returns a new access _and_ refresh token
  (store both). On a Notion 401, try one refresh, then mark the connection `needs_reauth`.
- User identity = Notion `owner.user.id`. A user may connect multiple workspaces (one `notion_connections` row per
  user+workspace; reconnecting the same workspace updates the row).
- OAuth `state`: random value in a short-lived HttpOnly cookie, verified in callback.
- Web sessions: random id in `sessions` table, HttpOnly Secure SameSite=Lax cookie, 30-day expiry.
  POST forms additionally check the `Origin` header matches `PUBLIC_URL`.
- **Dev login** (only if `ALLOW_DEV_LOGIN === "true"` and `DEV_NOTION_TOKEN` set): `GET /auth/dev` creates/logs
  in a user backed by an internal-integration token (call `GET /v1/users/me` to get bot/workspace info). Lets us
  test end-to-end before the public integration exists.
- Notion tokens encrypted at rest with AES-GCM (WebCrypto) using `ENCRYPTION_KEY`.
- **API keys** per device: `lr_` + 32 random base32 chars. Store SHA-256 hash + display prefix
  (first 8 chars), name, created_at, last_used_at, revoked_at. Shown once on creation.

### Notion API

- Header `Notion-Version: 2026-03-11` (latest; data-source model introduced in 2025-09-03; `archived` → `in_trash`).
- List shareable databases: `POST /v1/search` with `{"filter":{"property":"object","value":"data_source"}}`
  (paginate). Each result is a data source: `id`, `title` (rich text array), `parent` (`{type:"database_id",
database_id}`), `properties`, `icon`, `url`.
- Schema: `GET /v1/data_sources/:id` → `properties` keyed by name, each `{id, name, type, <type>: {...}}`;
  multi_select options at `properties[x].multi_select.options[] {id,name,color}`.
- Create page: `POST /v1/pages` with `parent: {type:"data_source_id", data_source_id}`, `properties`,
  `icon: {type:"external", external:{url}}`, `children` blocks.
- Use plain `fetch`, not the Notion SDK (keep the Worker small). Wrap in a tiny client with typed errors
  and 429 handling (respect `Retry-After`, one retry).

### Destinations & property mapping

A destination = (user, notion connection, data_source_id, database_id, display name, mapping JSON, is_default).
Mapping fields → Notion property name (or null = skip):

| field       | allowed Notion types | auto-detect                                     |
| ----------- | -------------------- | ----------------------------------------------- |
| title       | title                | the title property (always exists)              |
| url         | url                  | first `url` property (prefer name matching /url | link/i) |
| tags        | multi_select         | prefer name /tags?/i, else first multi_select   |
| description | rich_text            | name /desc                                      | summary | excerpt/i   |
| site        | select, rich_text    | name /site                                      | domain  | source site | website/i |
| type        | select               | name /^type$                                    | kind    | category/i  |
| source      | select, rich_text    | name /^source$                                  | via     | from/i      |

Auto-detect on destination creation; editable on the destination settings page (dropdowns limited to properties
of an allowed type). Never write properties that don't exist or whose type no longer matches (re-validate
against the schema at write time; cache schema in D1 for ≤10 min and refresh on validation error).
Checkbox/status/date props (e.g. user's `Done`) are left untouched.

Page content on create:

- `icon`: favicon (external) if present, else none.
- children: og:image as the first external `image` block if present, then a linked title paragraph
  and an optional description paragraph. Do not set a page cover or create an unhydrated bookmark.
  If a note was given, append a `quote` block. Split long text at Notion's 2000-char limit per text object.
- multi_select tags: pass `{name}` objects; Notion creates unknown options. Tag names must not contain commas
  (strip/replace), trim, dedupe case-insensitively against existing options (use existing casing).
- select values (site/type/source): same comma rule, max 100 chars.

### Metadata extraction

`extractMetadata(url, html)` is an async Metascraper adapter shared by every capture path.

- Use Amazon-specific rules before generic title/image/description/author/date/lang/publisher/URL rules.
- Parse full HTML, including body images and JSON-LD; clients do not extract metadata or trim pages.
- Accept up to 2 MiB UTF-8 HTML and 16 MiB encoded API bodies. Do not persist raw HTML.
- Browser clients send a live DOM snapshot; the device-preview Shortcut sends the complete HTTP response.
- Without usable client HTML, fetch remotely with an 8-second timeout and 2 MiB read bound.
- Retain known-provider oEmbed enrichment, challenge-page rejection and PNG favicon fallback.
- Merge precedence: edited title, explicit client metadata, submitted HTML, remote metadata, URL fallback.
- Extraction failure must still allow a URL-only capture.

`inferType(url, meta)` → "Video" | "Music" | "Repo" | "Post" | "Paper" | "Article" | "Link" via a domain table
(youtube/vimeo/twitch → Video; spotify/soundcloud/bandcamp/music.apple/beatport/discogs → Music;
github/gitlab/codeberg → Repo; x.com/twitter/bsky/mastodon/threads/reddit/news.ycombinator → Post;
arxiv/.pdf → Paper; og:type article → Article; else Link). Domain table in one file.

`site` value: og:site_name if short (≤40 chars), else hostname without `www.`.

### URL normalization & duplicates

`normalizeUrl`: lowercase scheme+host (keep `www.`); remove fragment;
remove tracking params (`utm_*`, `fbclid`, `gclid`, `mc_cid`, `mc_eid`, `igshid`, `ref_src`, `si` for
youtube/spotify share links, `s`/`t` on x.com); sort remaining params; drop trailing slash on non-root paths.
The **original** URL is what gets saved to Notion (minus tracking params); the normalized one is for dedupe.

Duplicate check: same user + destination + normalized URL with a delivered capture → `GET /v1/pages/:id`;
if it exists and `in_trash` is false, return it with `duplicate: true` (record the new capture row with status
`delivered`, `duplicate_of` set). Otherwise create a new page. `allowDuplicate: true` skips the check.

### Data model (D1, migrations/0001_init.sql)

```
users(id TEXT PK, auth_subject TEXT UNIQUE, name, email, avatar_url, created_at, updated_at)  -- 0002 renamed notion_user_id
sessions(id TEXT PK, user_id, created_at, expires_at, auth_session_id)
notion_connections(id PK, user_id, workspace_id, workspace_name, workspace_icon, bot_id,
                   access_token_enc, refresh_token_enc, status ('active'|'needs_reauth'), created_at, updated_at,
                   UNIQUE(user_id, workspace_id))
destinations(id PK, user_id, kind ('notion'), connection_id, notion_data_source_id, notion_database_id,
             name, mapping_json, schema_json, schema_fetched_at, is_default, created_at, updated_at)
api_keys(id PK, user_id, name, prefix, key_hash UNIQUE, created_at, last_used_at, revoked_at)
captures(id PK, user_id, url, normalized_url, title, note, tags_json, source, metadata_json,
         status ('pending'|'delivered'|'failed'), created_at)
deliveries(id PK, capture_id, destination_id, status, external_id, external_url, duplicate_of,
           error, attempts, created_at, updated_at)
```

IDs: prefixed random ids (`usr_`, `ses_`, `con_`, `dst_`, `key_`, `cap_`, `dlv_`) — ULID-ish (time-sortable) is
nice for captures. Index captures(user_id, normalized_url) and deliveries(capture_id).

Capture flow: insert capture (`pending`) → resolve destination → metadata → create page → insert delivery +
update capture status. Synchronous (clients wait, ~1–4 s). On failure: capture `failed`, delivery row with
error, API returns 502 with `ApiErrorBody` and the capture id. (Retry endpoint/cron is a later feature.)

### HTTP routes

Web (Hono JSX, session cookie):

- `GET /` landing (what it is + "Connect Notion"); logged in → redirect `/app`.
- `GET /auth/login`, `GET /auth/callback` (WorkOS), `POST /auth/logout`, `GET /app/notion/connect`,
  `GET /auth/notion/callback` (connect a workspace), `GET /auth/dev` (dev only).
- `GET /app` dashboard: connections (+ reconnect if needs_reauth), destinations (default marker), API keys,
  links to docs for extension + Shortcuts. If no destination yet → prompt to add one.
- `GET /app/destinations/new` list data sources from all active connections → `POST /app/destinations`
  (auto-map; first destination becomes default).
- `GET /app/destinations/:id` mapping editor → `POST /app/destinations/:id`; `POST …/default`; `POST …/delete`.
- `POST /app/keys` (name) → page showing the key once with copy button; `POST /app/keys/:id/revoke`.
- `GET /app/captures` last 50 captures with status/error and link to page (debugging aid).
- `GET /privacy`, `GET /terms` — short, honest plain-language pages (we store: Notion tokens encrypted,
  captured URLs+metadata; no selling; delete on request). Contact via GitHub. Required for Notion public integration.

API (`/api/v1`, Bearer API key, JSON, CORS enabled for `*` with Authorization header — keys are bearer, no cookies):

- `GET /api/v1/me` → `MeResponse`
- `GET /api/v1/tags?destinationId=` → `TagsResponse`; `?format=text` → newline-separated names (for Shortcuts)
- `POST /api/v1/captures` → `CaptureResponse` (201 created / 200 duplicate). Accept JSON body. Also accept
  `application/x-www-form-urlencoded` (fields url, title, note, tags comma-separated, source) for Shortcut
  simplicity. Validate with zod.
- Errors: `ApiErrorBody` with proper status codes.

All types for API bodies come from `@link-router/shared`.

## Extension (apps/extension)

WXT + React + Tailwind v4, Manifest V3, Chromium target (keep WXT cross-browser defaults so Firefox/Safari
builds are possible later). Name "link-router".

- **Options page**: server URL (default from build-time env `WXT_DEFAULT_SERVER_URL`), API key; "Test connection"
  calls `/api/v1/me` and shows user + destinations; default destination selector. Stored in
  `chrome.storage.local` (WXT storage API). `host_permissions` for the server origin requested at runtime via
  `optional_host_permissions: ["https://*/*", "http://localhost/*"]` (request on save in options), or just rely
  on CORS — prefer CORS (server sends permissive CORS for /api), so no host permission needed.
- **Popup** (action, keyboard shortcut Alt+Shift+S): on open, read active tab URL/title; inject a function via
  `chrome.scripting.executeScript` (permissions: activeTab, scripting) that snapshots full HTML from the live
  DOM and submits it to the shared server extractor. Fail silently on restricted pages
  (chrome://, web store) — still allow saving URL+title.
  UI: favicon + site, editable title (single line, auto-grow), tag picker, optional note (collapsed "Add note"),
  destination dropdown only if >1, Save button. `Cmd/Ctrl+Enter` saves from anywhere; Enter in title saves.
  After save: success state with "Open in Notion" link + "Already saved" variant for duplicates, auto-close after
  ~1.5 s unless hovered. Error state with message and retry.
  If not configured → friendly prompt with button to open options.
- **Tag picker**: chips + input; dropdown suggests existing tags (fetched from `/api/v1/tags`, cached per
  destination in storage, shown instantly from cache and refreshed in background); fuzzy-ish substring match;
  ↑/↓/Enter to pick, Enter on non-matching text creates a new tag ("Create “foo”"), Backspace on empty input removes
  last chip, comma also commits. Show Notion option colors as chip colors if available.
- **Context menu**: "Save link to link-router…" on links, and "Save page to link-router…" on pages →
  the same review popup as the toolbar. Pass the selected URL and source tab explicitly. Fall back to
  the same form in a small window if opening the toolbar popup is unsupported. Never save automatically.
  Send source HTML only when it describes the target page; fetch linked destinations
  through `POST /api/v1/preview`. Show available image/description and warn if preview metadata is missing.
- Popup is ≤ 380 px wide, clean, light/dark via `prefers-color-scheme`.
- API client in one module, typed with `@link-router/shared`.

## Apple Shortcuts (docs/shortcuts.md)

Two shortcuts, documented step by step (Shortcuts action names as they appear in iOS 26/macOS 26):

1. **Save to link-router** — Share Sheet input (URLs, Safari web pages, text) → POST JSON `{url, source:"ios"}` to
   `/api/v1/captures` with Bearer key → show notification "Saved: <title>" or "Already saved".
2. **Save with tags** — GET `/api/v1/tags?format=text` → Split Text by New Lines → Choose from List (Select Multiple)
   → Ask for Input (note, optional) → POST with tags + note.
   Use an "Import Question"-friendly design: server URL and API key in a Text action at the top.
   Also document `source` detection (ios vs macos via "Get Device Details").
