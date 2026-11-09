# Apple Shortcuts (iPhone, iPad, Mac share sheet)

Two shortcuts give you a system-wide "Save to link-router" share target on iOS and macOS. They sync via
iCloud, so build them once on either device.

You need:

- your server URL, e.g. `https://link-router.<you>.workers.dev`
- an API key from **Dashboard → API keys** (create one per device, e.g. "iPhone", "Mac")

> Action names below are as they appear in the Shortcuts app (iOS/macOS 26). Search the action list by name.

---

## 1. Save to link-router (one tap)

1. New shortcut → name it **Save to link-router**, pick an icon.
2. Tap the **ⓘ / Details** button → enable **Show in Share Sheet** (and on Mac also **Use as Quick Action** if you
   want it in Finder/Services). Set **Share Sheet Types** to **URLs**, **Safari web pages**, **Text**.
   Set "If there's no input" → **Get Clipboard** (handy when launched from the widget/Spotlight).
3. Add **Text** → paste your server URL. Rename the variable (tap it → Rename) to `Server`.
4. Add **Text** → paste your API key. Rename to `Key`.
5. Add **Get URLs from Input** (input: _Shortcut Input_). Then **Get Item from List** → _First Item_.
   Rename to `Link`.
6. Add **Get Device Details** → _Device Model_. Add **If** _Device Model_ _is_ `Mac` → **Text** `macos`,
   **Otherwise** → **Text** `ios`, **End If**. Rename the If result to `Source`.
7. Add **Get Contents of URL**:
   - URL: `Server` + `/api/v1/captures`
   - Method: **POST**
   - Headers: `Authorization` = `Bearer ` + `Key`
   - Request Body: **JSON** with fields
     - `url` (Text) = `Link`
     - `source` (Text) = `Source`
8. Add **Get Dictionary Value** → key `title` from _Contents of URL_. Add another → key `duplicate`.
9. Add **If** `duplicate` _is_ `1` / true → **Show Notification** "Already saved: `title`",
   **Otherwise** → **Show Notification** "Saved: `title`". **End If**.

Error handling: if the server returns an error, _Get Dictionary Value_ `title` is empty. Optionally add
**Get Dictionary Value** `error.message` and show it when `title` has no value.

## 2. Save with tags

Duplicate **Save to link-router**, rename to **Save with tags**, then insert before _Get Contents of URL_:

1. **Get Contents of URL** → `Server` + `/api/v1/tags?format=text`, Method **GET**, header
   `Authorization` = `Bearer ` + `Key`.
2. **Split Text** → by **New Lines**.
3. **Choose from List** → enable **Select Multiple**, prompt "Tags".
4. In the capture request's JSON body, add a field `tags` of type **Array** and set its value to the
   _Chosen Item_ variable (Shortcuts serialises a list variable as a JSON array). Verify this on first
   use; if your Shortcuts version sends it as a single string, switch to the Form body described below.
5. **Ask for Input** → Text, prompt "Note (optional)", allow empty. Add JSON field `note` (Text) = _Provided Input_.

New tags: Choose from List only offers existing tags. To add a new one, use the extension, or add
another **Ask for Input** "New tags (comma separated)" and send the form-encoded variant instead
(Request Body **Form**: `url`, `tags` as comma-separated text, `note`, `source`) — the server accepts
`application/x-www-form-urlencoded` with comma-separated `tags`.

## Sharing with others

Shortcuts → right-click the shortcut → **Share → Copy iCloud Link**. Before sharing, replace your key with an
empty Text and add the two Text actions as **Import Questions** (Details → Setup) so recipients are asked for
their server URL and API key on install.
