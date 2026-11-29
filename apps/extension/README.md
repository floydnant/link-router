# link-router extension

Chromium Manifest V3 extension built with WXT, React, TypeScript, and Tailwind v4.

From the repository root:

```sh
pnpm install
pnpm --filter @link-router/extension typecheck
pnpm --filter @link-router/extension test
pnpm --filter @link-router/extension build
```

For development use `pnpm --filter @link-router/extension dev`. Optionally copy
`.env.example` to `.env` in this directory and set `WXT_DEFAULT_SERVER_URL` before
building. The build-time value pre-fills the server URL on a fresh installation.

## Load in Arc or Chrome

1. Open `arc://extensions` or `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and choose `apps/extension/.output/chrome-mv3`.
3. Open the extension's popup and choose **Sign in**. Sign in on the server
   if asked, check the device name and choose **Connect browser**. The extension
   receives its own device key (revocable under Device API keys in the server's
   Settings) and saves it; there is nothing else to save or test.
4. Reopen the popup to save a link. In **Options**, optionally choose where links
   are saved by default. The choice saves immediately.

Sign-in finishes in the background even when the toolbar popup closes. Reopening
the popup shows a pending sign-in or any error. Builds without a default or saved
server open Options first so you can enter the server URL.

The sign-in page uses the build's default server (`WXT_DEFAULT_SERVER_URL`); choose
**Use a custom server** for another one, or **Use a device API key** to paste a key
created in the server's Settings. **Sign out** revokes this browser's key on the
server (`POST /api/v1/sign-out`) and forgets it locally, even if the server is
unreachable. If the key is revoked elsewhere, the options page returns to the
signed-out state.

Browser sign-in uses `chrome.identity.launchWebAuthFlow` with an authorization code
and PKCE (S256). The server only redirects to the extension's `chromiumapp.org` URL
when its id is listed in the Worker's `EXTENSION_IDS`. The manifest's `key` fixes
the unpacked id to `bpcbfigggekpkcpdmcopijkaiecdcpec`. This is a public client
identifier, not proof of who wrote the extension: another unpacked extension can
copy the key. Account access requires server sign-in and **Connect browser**
approval. PKCE binds the resulting code to the verifier created by that sign-in
attempt; it does not authenticate the extension's publisher.

The matching private key (`.secrets/extension-key.pem`, ignored) is only needed
when signing packages with that key, not for unpacked builds or browser sign-in.
Before publishing, verify the Web Store-assigned id and public key, update the
manifest and server allowlist if needed, and retain support for existing installs.
Do not assume a first Store upload will preserve the locally generated id. See
Chrome's [consistent ID guide](https://developer.chrome.com/docs/extensions/reference/manifest/key).
If a Chromium browser does not support `launchWebAuthFlow`, use the manual key.

Add a Notion destination on the server dashboard first. No server host permission
is requested (the `identity` permission is only for browser sign-in); API calls use the server's permissive CORS. The API key and settings
are in local extension storage, not browser sync. Tag caches are separated by
server, credential, and destination.

Open the popup from the toolbar or **Alt+Shift+S** (change it at
`chrome://extensions/shortcuts` if the browser/OS reserves it). Edit the title,
choose or create tags, optionally add a note, and save. **Cmd/Ctrl+Enter** saves
from any field. **Cmd/Ctrl+Shift+Enter** saves and closes the captured tab only after a successful save (including an existing duplicate). It leaves the tab open on failure or if it has navigated away. For a context-menu link to another page, the parent tab is kept open; Enter in the title also saves. Arrow keys and Enter choose tags;
comma commits a tag and Backspace on an empty tag input removes the last chip.
Pending tag text is included when saving. The popup closes about 1.5 seconds after
a successful save, unless the pointer is on **Open in Notion**.

Right-click a link or page to open the same review form as the toolbar button.
Nothing is saved until you choose Save. Older Chromium builds that cannot open
the toolbar popup show the same form in a small window instead.

Current pages send their complete live DOM HTML to the authenticated server
preview endpoint, which extracts metadata with Metascraper. Other links use URL-only
server fetching; the parent page's title and image are never attached to a linked
destination. The form shows the image/description when available and warns when
metadata is missing. To capture a protected link's live metadata, open that link
in a tab and invoke the extension there. A context-menu click does not grant access
to the linked destination's DOM or browser session.

Tests cover the actual serialized DOM snapshot, source/target isolation, full-HTML preview requests,
tag normalization/matching, picker keyboard interaction, and API requests/errors. No running server is required.
After each production build, load/reload `.output/chrome-mv3` in the extensions
page. Development builds may include WXT's development-only permissions.
