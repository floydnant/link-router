# Agent guidance

## Orientation

Read `README.md` and `docs/project-status.md` before changing the project. The
user has accepted the capture POC as working. Backlog items are context, not
instructions to begin more development. Follow the current user request.

Inspect `git status` first and preserve any subsequent local changes. The accepted
POC is checkpointed in Git; do not assume future deployments and commits remain
in sync without checking. The repository is published at
https://github.com/floydnant/link-router.

## Working conventions

- Keep implementation small, readable and typed. Prefer established libraries
  over expanding handwritten metadata rules or adding speculative abstractions.
- `packages/shared/src/index.ts` owns client/server contracts and size limits.
  Change clients, validation and meaningful tests together when a contract changes.
- If delegating legwork, retain design decisions and review the actual code in the
  primary agent. Do not treat a delegate's report as code review or test evidence.
- Be precise about verification: static workflow checks, signing, importing and
  running in Shortcuts are different milestones. Do not claim device verification
  from a generated plist or a successful signing command.
- Scale verification to the change. Documentation-only changes need link/command
  checks and formatting, not another live Notion save or redeployment.

## Architecture to preserve

- Server: Hono Worker + D1; Notion is the first delivery destination. Captures and
  delivery outcomes are recorded even when Notion delivery fails.
- Web sign-in is WorkOS AuthKit, used only at login; link-router keeps its own
  `lr_session` cookie. Accounts are keyed by `users.auth_subject`, not a destination
  identity. Sign-up is closed: unknown WorkOS users get no account; operators link
  them with `scripts/link-account.py`. Notion OAuth attaches connections to the
  signed-in account and must never create accounts or sessions. Do not rebuild the
  `users` table in a migration: D1 enforces foreign keys and dropping it cascades.
- Extension sign-in is an authorization code with PKCE via `launchWebAuthFlow`; it
  yields an ordinary named device key. Redirects are allowed only to
  `chromiumapp.org` ids in `EXTENSION_IDS`. Keep the manifest `key` so the id stays
  fixed. Device keys must never sign in to the web UI.
- Metadata extraction is centralized in `apps/server/src/metadata/extract.ts`.
  Use Metascraper with Amazon rules ahead of generic rules. The small adapter
  maps names to the shared contract and normalizes JSON-LD graphs inside arrays.
- `nodejs_compat` in Wrangler is required. The favicon plugin uses declared icon
  candidates without network probes or guessed favicon paths; retain this behavior.
- Do not reintroduce separate metadata rules in the extension or regex filtering
  in Shortcuts. Send complete HTML or omit it. Current limits are 2 MiB UTF-8 HTML
  and 16 MiB encoded API body; raw HTML is not stored or executed.
- `metadata/fetch.ts` handles remote fetches, oEmbed, challenge-page rejection and
  merge precedence. An edited title wins over explicit client metadata, submitted
  HTML and remote results. Preview failures must still allow URL-only captures.
- Notion output: optional top image block, linked title, description, note quote,
  favicon page icon. No page cover or unhydrated bookmark block.
- Schema mapping must leave unrelated Notion fields (including Done) alone.

## Capture paths and expectations

- The toolbar and context menu open the same review UI; never save automatically
  from a right-click. Use a small window fallback if `action.openPopup` is unavailable.
- A loaded page's full DOM can be sent using `activeTab` + `scripting`. The injected
  snapshot function must be self-contained: Chrome serializes it without imports.
- For a link to a different document, never attach the parent page's HTML or title.
  That path needs server fetching unless the user opens the target and invokes the
  extension there. Do not add broad browsing permissions as a shortcut around this.
- Ordinary Save and Save with tags Shortcuts send URLs. Save with device preview
  additionally fetches and sends complete HTML from the device. Browser cookies or
  login state are not expected outside the extension. The user does not use Safari;
  do not pursue Safari-specific extraction unless newly requested.
- Dedupe returns an existing Notion page without refreshing its content. For an
  extraction test, use `/preview`; for a delivery test, use an isolated test page.
  Do not confuse an old image-less duplicate with failed extraction in the new code.

## Useful checks

From the repository root:

```sh
pnpm typecheck
pnpm test
python3 -m unittest discover -s scripts -p 'test_*.py'
pnpm --filter @link-router/extension build
```

Use focused package commands for focused changes. Server tests use real SQLite
queries and mocked fetch, not the deployed database. Run the extension build with
`WXT_DEFAULT_SERVER_URL` when the demo URL should be prefilled.

Wrangler commands run through the workspace, for example:

```sh
pnpm --filter @link-router/server exec wrangler whoami
pnpm --filter @link-router/server run deploy
```

Use `run deploy`: bare `pnpm deploy` invokes pnpm's unrelated deployment command.
A live deployment or remote migration must be within the user's requested scope;
unit tests and documentation upkeep do not require either.

## Shortcut artifacts

`python3 scripts/generate-shortcuts.py` writes `.wflow` sources in `apps/shortcuts`.
`--sign` also produces importable `.shortcut` packages. Do not edit generated files
by hand or rename unsigned files to make them appear installable.

The local Mac's `/usr/bin/shortcuts` has been killed even for `--help`. Signing
worked on a second, already authorized Mac. Use the already authorized/linked machine
when available; do not assume its temporary build directory persists. Transfer
only the credential-free generator/sources and return the signed installers.
No developer certificate was needed for `--mode anyone`.

Sign to a fresh output path and replace the previous artifact only after success;
Apple's tool returned misleading file-not-found errors when overwriting output.
The generator already uses staging paths.

Preserve import questions for server URL and the raw **device API key**, without a
Bearer prefix. Authorization adds the prefix at runtime. Text-token serialization
matters: nesting a tokenized string as an attachment broke the header; generic
attachments in Match Text inputs caused runtime Text prompts. Matching steps have
now been removed entirely.

Shortcuts throws on absent dictionary keys. Guard response keys before reading
`error.message` or the success title. Keep the response-branch regression checks.

## Credentials and operational context

Never print or commit `.secrets/`, `.dev.vars`, tokens, full private HTML, session
cookies or personal API keys. Signed installers must remain credential-free.
Use an existing secret via a private file when authorized; request new secrets
through the secure input tool, not chat.

`ENCRYPTION_KEY` protects stored Notion connections; do not rotate it casually.
The ignored `.secrets/production.json` is its current backup. The ignored
`.secrets/extension-key.pem` is the private signing key behind the unpacked
extension id; keep it private and never commit it. It is not used for browser
sign-in. Before a first Chrome Web Store release, verify the Store-assigned id
and public key instead of assuming the locally generated id will be retained.
A fresh machine may not have any of these ignored files, so documentation is not
proof that credentials are available there.

Keep `ALLOW_DEV_LOGIN=false` on the public Worker and do not upload
`DEV_NOTION_TOKEN`. The current demo account was provisioned by the operator with
an encrypted internal connection. `WORKOS_API_KEY` is a Worker secret; the WorkOS
client id is a public var. Public Notion OAuth is implemented but unconfigured,
and there is no public signup. See the status document for limitations.
