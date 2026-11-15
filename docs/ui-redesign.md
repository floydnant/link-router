# UI design notes

The extension and the server-rendered pages share one dark theme. Release
Maestro (`release-maestro-docs-8eec74`, `apps/maestro-renderer`) was the starting
point for palette and density; link-router takes inspiration from it rather than
copying its components.

## Where styles live

- `packages/shared/src/theme.css`: imported foundations and dark semantic tokens.
  `design-theme.ts` exports the same CSS for server rendering; regenerate it after
  changing the stylesheet with `python3 scripts/sync-theme.py`.
- `apps/extension/style.css`: the only extension stylesheet. Dark only. Short
  aliases (`--bg`, `--surface`, `--text-2`, `--accent` …) over the shared tokens,
  then small component classes: `.btn` variants, `.field`/`.control`, `.alert`,
  `.chip` (Notion's dark tag palette), popup layout, options panels. Spacing uses a
  16px `rem`; the 14px UI text size is set on `body`.
- `apps/server/src/views.tsx`: `Layout` (sidebar, top bar, page header with an
  optional `intro` and explicit `active` nav key), `Panel`, `Icon`, `formatDate`
  and the inline stylesheet. Pages in `web.tsx` compose those.

## Popup

- Sticky header and footer. The footer holds Save (with the ⌘/Ctrl ↵ hint), the
  single destination name, and the ⌘/Ctrl ⇧ ↵ "save and close tab" hint when a
  source tab exists. `scroll-padding` keeps focused fields clear of both bars.
- Preview card: optional image (1.91:1, capped at 8.5rem; portrait or square
  images such as product shots are letterboxed instead of cropped), favicon with
  globe fallback, site name once plus URL or path, description clamped to 3 lines.
- Tags are focused on open, because they are what usually gets edited; the title
  is focused instead when it is empty. Tag suggestions open only while typing or
  with the arrow keys, render in the page flow (never floating over the footer or
  past the popup edge), and close on blur or Escape.
- Enter saves from anywhere, including with nothing focused, except where it has
  its own meaning: picking a tag while there is typed text or an open list, a new
  line in the note, and buttons, links and selects. ⌘/Ctrl ↵ always saves;
  ⌘/Ctrl ⇧ ↵ saves and closes the tab. The handler listens on the document.
- Title is a single-line-behaving textarea that wraps long titles (pasted newlines
  become spaces). Note opens with focus and scrolls into view; Remove clears it.
  Errors scroll into view.
- States: skeleton loading, setup, account error, no destination, no page,
  delivery failure, saved/already saved. Saved keeps the 1.5s auto-close, shows a
  countdown bar that resets while "Open in Notion" is hovered or focused, and
  shows the tab-close warning when the original tab was left open.
- Typical page with an image and one destination fits Chromium's 600px popup
  height without scrolling; longer content scrolls under the sticky bars.

Popup sizing: the popup HTML root has an explicit 390px width and minimum width.
Avoid viewport-relative widths: Chromium sizes action popups from the document's
intrinsic size, so a full-width browser preview does not exercise that behavior.

Toolbar and notification icons (`apps/extension/public`) are the purple arrow
mark from the UI header, rendered with `rsvg-convert` at 16, 32, 48 and 128px.

## Titles

Extracted titles are shortened to `MAX_TITLE_CHARS` (80) at a word boundary with
an ellipsis by `shortTitle` in `packages/shared`, so captions used as page titles
(Instagram and similar) stay about two lines in Notion. The server applies it in
`resolveMetadata` (so `/preview` and URL-only captures agree) and the extension
applies it to its tab-title fallback. A title the user edits is kept as typed.

The full title is kept as `originalTitle` in the preview metadata and can be mapped
to a Notion text property ("Original title"). A destination saved before that
field existed picks up a text property named like "Original title" automatically
(within the 10-minute schema cache); choosing Skip in the mapping turns it off.

## Web pages

Signed in, `/app` is the captures list and `/app/settings` holds destinations,
device keys (inline create form) and Notion connections; there is no separate
overview page (`/app/captures` redirects to `/app`). Captures table (two-line titles, host and UTC time,
status badges, inline delivery errors; stacks into cards under 720px), destination
mapping as a labelled grid with a separate manage panel, one-time key page, help
steps, landing, privacy/terms, error and 404 pages.

## Review harness and verification

`UI_REVIEW_DIR=<dir> pnpm --filter @link-router/server test` writes credential-free
HTML for settings, captures, destination mapping, landing, help, privacy,
new-key, error and 404 pages from an in-memory database with sample rows.

The extension was reviewed by serving the production build with stubbed
`browser`/`chrome` and `fetch` (sample metadata, tags, destinations and capture
responses). A frame page started the popup at 25×25px and resized it to the
document's intrinsic size (max 800×600) to imitate Chromium. This verifies layout
and UI interactions in a real browser engine; it is not an installed-extension
test, a real Notion delivery, or Arc/Chrome popup verification.
