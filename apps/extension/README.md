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
from any field; Enter in the title also saves. Arrow keys and Enter choose tags;
comma commits a tag and Backspace on an empty tag input removes the last chip.
Pending tag text is included when saving. The popup closes about 1.5 seconds after
a successful save, unless the pointer is on **Open in Notion**.

Right-click a link or page for a quick save to the configured default destination.
The toolbar badge shows ✓ or ! for two seconds; failures also show a notification.
Quick saves never set a title explicitly: a saved link's title comes from the server
fetching the target page; a saved page sends its live-DOM metadata (or just the tab
title on restricted pages where extraction is blocked).

Tests cover the actual serialized DOM extractor using realistic HTML fixtures,
tag normalization/matching, picker keyboard interaction, and API requests/errors. No running server is required.
After each production build, load/reload `.output/chrome-mv3` in the extensions
page. Development builds may include WXT's development-only permissions.
