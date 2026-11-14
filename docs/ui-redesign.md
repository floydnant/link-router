# UI redesign

The web shell and extension use Release Maestro's dark design foundations from
`apps/maestro-renderer/src/styles/design-tokens.generated.css` in the supplied
`release-maestro-docs-8eec74` checkout. The 208px sidebar, 36px title bar, purple
primary actions, neutral surfaces, system typography and compact radii follow
that reference. Mobile navigation wraps above the content.

`packages/shared/src/theme.css` contains the imported foundations and dark
semantic tokens. `design-theme.ts` exports the same CSS for server rendering;
regenerate it after changing the stylesheet with:

```sh
python3 scripts/sync-theme.py
```

UX changes: unavailable public OAuth is explained on the landing page; save
confirmation auto-closes after 1.5 seconds; Cmd/Ctrl+Shift+Enter saves and closes the captured tab; the note toggle is disabled while
saving; current web navigation and delivery statuses have visible indicators.

Verification: workspace typechecking, extension build, 71 server tests and 27
extension tests. Browser review used local pages and isolated sample data for
the authenticated dashboard and extension. The extension review executes its
production bundle with mocked browser and API adapters. This verifies UI
interactions, not a new real Notion delivery or installed-extension test.

To generate credential-free dashboard/capture HTML for visual review:

```sh
UI_REVIEW_DIR=/tmp/link-router-ui-review pnpm --filter @link-router/server test
```

No deployment or production data changes were made.

Popup sizing: the popup HTML root has an explicit 390px width and minimum width.
Avoid a viewport-relative maximum on the panel: Chromium calculates action-popup
size from intrinsic document dimensions. A full-width browser preview does not
exercise that sizing behavior. The rebuilt bundle was also checked in a 180px
iframe: its document and panel retain 390px rather than reflowing into a column.
Installed Arc/Chrome verification remains separate.
