# link-router

A working proof of concept for saving links to Notion from a Chromium extension
or the iOS/macOS share sheet via Apple Shortcuts. Saves include a title, favicon,
preview image, description, optional tags and notes.

The POC is accepted as working. Future work should start from a new user request;
triage, AI routing and a public launch are not part of this completed milestone.

## Start here

- [Current status and handoff](docs/project-status.md): deployed demo, verified behavior, limitations and deferred decisions.
- [Agent guidance](AGENTS.md): project conventions and implementation traps.
- [Server setup](docs/server-setup.md): local development, Cloudflare and Notion configuration.
- [Production operations](docs/operations.md) covers CI, deployment, rollback and backup recovery.
- [Extension setup](apps/extension/README.md): build, load unpacked, configure and reload.
- [Shortcut setup](docs/shortcuts.md): install signed files and regenerate them.
- [Design reference](SPEC.md): v1 contract and architecture; code and the status document describe the current implementation.

## Project map

| Path              | Purpose                                                                      |
| ----------------- | ---------------------------------------------------------------------------- |
| `apps/server`     | Cloudflare Worker, Hono, D1, Notion delivery and Metascraper extraction      |
| `apps/extension`  | Chromium MV3 client, WXT, React and Tailwind                                 |
| `apps/shortcuts`  | Apple Shortcut client sources (`.wflow`) and signed installers (`.shortcut`) |
| `packages/shared` | API types and HTML/request size limits                                       |
| `scripts`         | Reproducible Shortcut generator and its regression checks                    |
| `docs`            | Setup instructions and project handoff                                       |

The server records each capture in D1 before delivering it to Notion. Clients that
can read the source page send complete HTML to one shared Metascraper pipeline.
Raw HTML is parsed, never executed or persisted. The extension sends a live DOM
snapshot; the device-preview Shortcut fetches the URL on the device. Other
capture paths can send just a URL and let the server fetch it.

Notion pages use a favicon as the page icon, a preview image as the first **image
block**, then a linked title, an Instagram embed for Instagram posts, description and
optional note. Preview images are copied to R2 and served by the Worker, so they
outlive expiring CDN links. Images are not page
banners, and empty Notion bookmark previews are not used.

## Development

Use Node **22.13+**, pnpm **10.12.1** (see `packageManager`), and Python 3 for
Shortcut generation. Wrangler is already a project dependency; no global install
is required.

```sh
pnpm install
pnpm typecheck
pnpm test
python3 -m unittest discover -s scripts -p 'test_*.py'
```

Build the extension for the current demo:

```sh
WXT_DEFAULT_SERVER_URL=https://link-router.link-router-server.workers.dev pnpm --filter @link-router/extension build
```

Load `apps/extension/.output/chrome-mv3` unpacked in Arc/Chrome. Reload it after
rebuilding. Local server development requires the ignored `.dev.vars`; follow the
[server guide](docs/server-setup.md) before starting `pnpm --filter @link-router/server dev`.

The deployed demo is https://link-router.link-router-server.workers.dev. It uses
an operator-provisioned internal Notion connection. Web sign-in uses WorkOS
AuthKit with closed sign-up: an operator links each sign-in to an account
(`scripts/link-account.py`). Notion OAuth only connects workspaces to a signed-in
account and is not yet configured in production.

## Credentials and live data

The ignored `.secrets/` directory contains private demo credentials, a demo form,
and a production encryption-key backup. `apps/server/.dev.vars` holds local
configuration. Neither belongs in commits, screenshots, logs or shared artifacts.
Signed Shortcut installers contain no credentials and ask for a device key when
imported. A device API key is different from the Notion integration token.

Remote D1 commands, Worker deployment and real capture requests affect the live
demo and Notion workspace. Routine verification should use local tests or the
non-saving `/api/v1/preview` endpoint. Duplicate saves reuse existing Notion pages;
they do not upgrade previews on old entries.
