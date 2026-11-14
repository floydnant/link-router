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
3. Open the extension's **Options**, enter your server's base URL (without
   `/api/v1`) and a device API key created on the server dashboard.
4. **Test connection** to see your account and destinations. Choose a default
   destination or follow the server's default, then **Save settings**.

Add a Notion destination on the server dashboard first. No server host permission
is requested; API calls use the server's permissive CORS. The API key and settings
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
