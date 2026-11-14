import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import type { AppEnv, Connection, Destination } from './types';
import { id, now } from './types';
import { AppError } from './errors';
import { Layout } from './views';
import { sessionUser, startSession, endSession, saveConnection, cookieOptions, STATE_COOKIE } from './auth';
import { exchangeToken, clientFor, NotionClient } from './notion';
import { ALLOWED_TYPES, allows, autoMap } from './mapping';
import type { Mapping, Field } from './mapping';
import { connectionFor, destinationFor, schemaFor } from './store';
import { hash, newApiKey } from './crypto';
export const web = new Hono<AppEnv>();
web.use('*', bodyLimit({ maxSize: 128000, onError: (c) => c.text('Request body is too large.', 413) }));
web.use('*', async (c, next) => {
  if (c.req.method === 'POST' && c.req.header('Origin') !== new URL(c.env.PUBLIC_URL).origin)
    throw new AppError(
      403,
      'bad_request',
      'Form origin did not match this server. Reload the page and try again.',
    );
  await next();
});
web.get('/', async (c) => {
  if (await sessionUser(c)) return c.redirect('/app');
  return c.html(
    <Layout githubUrl={c.env.GITHUB_URL} title="Save a link. Keep the context.">
      <section class="hero">
        <span class="badge">Browser → Notion</span>
        <h2>Your next great find belongs here.</h2>
        <p>Send links from your browser or Apple Shortcuts to Notion, with titles, images, tags and notes.</p>
        {c.env.NOTION_CLIENT_ID && c.env.NOTION_CLIENT_SECRET ? (
          <a class="button" href="/auth/notion">
            Connect Notion ↗
          </a>
        ) : (
          <p class="badge">Private preview · Public signup is not available yet.</p>
        )}
        {c.env.ALLOW_DEV_LOGIN === 'true' && c.env.DEV_NOTION_TOKEN && (
          <p>
            <a href="/auth/dev">Developer sign in</a>
          </p>
        )}
      </section>
      <div class="feature-grid">
        <section>
          <span class="eyebrow">01 / Capture</span>
          <h2>Keep the whole picture.</h2>
          <p class="muted">
            Save a page with its title, image and description from your browser or share sheet.
          </p>
        </section>
        <section>
          <span class="eyebrow">02 / Organize</span>
          <h2>Make it yours.</h2>
          <p class="muted">
            Add tags, leave a thought and choose the right Notion destination before saving.
          </p>
        </section>
        <section>
          <span class="eyebrow">03 / Revisit</span>
          <h2>Find it in Notion.</h2>
          <p class="muted">Your links arrive in your own workspace, ready for whatever comes next.</p>
        </section>
      </div>
    </Layout>,
  );
});
web.get('/privacy', (c) =>
  c.html(
    <Layout githubUrl={c.env.GITHUB_URL} title="Privacy">
      <section>
        <p>
          link-router stores your account details, captured URLs, notes, tags and metadata, delivery history,
          and destination settings. Notion access and refresh tokens are encrypted at rest. Device API keys
          are stored as hashes.
        </p>
        <p>
          We send captured content to the Notion workspace you choose. To build previews, the server visits
          submitted URLs and may query the page provider’s oEmbed service. Missing favicons use Google’s
          favicon service, which receives the site hostname.
        </p>
        <p>
          We do not sell your data. Contact the operator through the project’s GitHub repository to request
          deletion of your account and stored data. Revoking a device key stops future access from that
          device; deleting saved Notion pages is managed in Notion.
        </p>
      </section>
    </Layout>,
  ),
);
web.get('/terms', (c) =>
  c.html(
    <Layout githubUrl={c.env.GITHUB_URL} title="Terms">
      <section>
        <p>
          Use link-router only for content and Notion workspaces you are authorized to access. You control
          which destinations and devices can save links.
        </p>
        <p>
          The service is provided as is, without a guarantee of availability or preservation. Keep your own
          backups. Notion and other providers have their own terms and may limit access. Contact the operator
          through the project’s GitHub repository for support or deletion requests.
        </p>
      </section>
    </Layout>,
  ),
);
web.get('/auth/notion', (c) => {
  if (!c.env.NOTION_CLIENT_ID || !c.env.NOTION_CLIENT_SECRET)
    throw new AppError(400, 'destination_unavailable', 'Notion OAuth is not configured on this server.');
  const state = crypto.randomUUID();
  setCookie(c, STATE_COOKIE, state, { ...cookieOptions(c.env), maxAge: 600 });
  const url = new URL('https://api.notion.com/v1/oauth/authorize');
  url.search = new URLSearchParams({
    client_id: c.env.NOTION_CLIENT_ID,
    response_type: 'code',
    owner: 'user',
    redirect_uri: `${c.env.PUBLIC_URL.replace(/\/$/, '')}/auth/notion/callback`,
    state,
  }).toString();
  return c.redirect(url.href);
});
web.get('/auth/notion/callback', async (c) => {
  const expected = getCookie(c, STATE_COOKIE),
    state = c.req.query('state');
  deleteCookie(c, STATE_COOKIE, cookieOptions(c.env));
  if (!expected || !state || expected !== state)
    throw new AppError(400, 'bad_request', 'Invalid or expired OAuth state. Start sign in again.');
  const code = c.req.query('code');
  if (c.req.query('error') || !code) throw new AppError(400, 'bad_request', 'Notion sign in was cancelled.');
  const token = await exchangeToken(c.env, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: `${c.env.PUBLIC_URL.replace(/\/$/, '')}/auth/notion/callback`,
  });
  await startSession(c, await saveConnection(c.env, token));
  return c.redirect('/app');
});
web.get('/auth/dev', async (c) => {
  if (c.env.ALLOW_DEV_LOGIN !== 'true' || !c.env.DEV_NOTION_TOKEN) return c.notFound();
  const bot = await new NotionClient(c.env.DEV_NOTION_TOKEN).request<{
    id: string;
    name?: string;
    bot?: { workspace_id?: string; workspace_name?: string };
  }>('/users/me');
  const userId = await saveConnection(
    c.env,
    {
      access_token: c.env.DEV_NOTION_TOKEN,
      bot_id: bot.id,
      workspace_id: bot.bot?.workspace_id ?? `dev:${bot.id}`,
      workspace_name: bot.bot?.workspace_name ?? bot.name ?? 'Development workspace',
    },
    `dev:${bot.id}`,
  );
  await startSession(c, userId);
  return c.redirect('/app');
});
web.post('/auth/logout', async (c) => {
  await endSession(c);
  return c.redirect('/');
});
web.use('/app/*', async (c, next) => {
  const user = await sessionUser(c);
  if (!user) return c.redirect('/');
  c.set('user', user);
  await next();
});
web.get('/app', async (c) => {
  const user = c.get('user');
  const [{ results: connections }, { results: destinations }, { results: keys }] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM notion_connections WHERE user_id = ? ORDER BY created_at')
      .bind(user.id)
      .all<Connection>(),
    c.env.DB.prepare('SELECT * FROM destinations WHERE user_id = ? ORDER BY is_default DESC, name')
      .bind(user.id)
      .all<Destination>(),
    c.env.DB.prepare(
      'SELECT id,name,prefix,created_at,last_used_at,revoked_at FROM api_keys WHERE user_id = ? ORDER BY created_at DESC',
    )
      .bind(user.id)
      .all<{
        id: string;
        name: string;
        prefix: string;
        created_at: string;
        last_used_at: string | null;
        revoked_at: string | null;
      }>(),
  ]);
  return c.html(
    <Layout githubUrl={c.env.GITHUB_URL} title={`Hello${user.name ? `, ${user.name}` : ''}`} loggedIn>
      <h2>Notion connections</h2>
      <section>
        <ul>
          {connections.map((con) => (
            <li>
              {con.workspace_name ?? con.workspace_id} ·{' '}
              {con.status === 'active' ? 'Connected' : <a href="/auth/notion">Reconnect required</a>}
            </li>
          ))}
        </ul>
        <a href="/auth/notion">Connect another workspace</a>
      </section>
      <h2>Destinations</h2>
      <section>
        {!destinations.length ? (
          <p>Add a destination to start saving links. Share a database with your Notion integration first.</p>
        ) : (
          <ul>
            {destinations.map((d) => (
              <li>
                <a href={`/app/destinations/${d.id}`}>{d.name}</a>
                {d.is_default ? ' · Default' : ''}
              </li>
            ))}
          </ul>
        )}
        <a class="button" href="/app/destinations/new">
          Add destination
        </a>
      </section>
      <h2>Device API keys</h2>
      <section>
        <p>Create a separate key for each browser or Shortcut. Keys appear only once.</p>
        <ul>
          {keys.map((key) => (
            <li>
              <strong>{key.name}</strong> · <code>{key.prefix}…</code> ·{' '}
              {key.revoked_at ? (
                'Revoked'
              ) : (
                <>
                  <small>Last used: {key.last_used_at ?? 'never'}</small>{' '}
                  <form class="inline" action={`/app/keys/${key.id}/revoke`} method="post">
                    <button>Revoke</button>
                  </form>
                </>
              )}
            </li>
          ))}
        </ul>
        <form action="/app/keys" method="post">
          <label for="name">Device name</label>
          <div class="row">
            <input id="name" name="name" required maxlength={100} placeholder="My browser" />
            <button>Create key</button>
          </div>
        </form>
      </section>
      <h2>Clients</h2>
      <section>
        <p>
          Set the server URL to <code>{c.env.PUBLIC_URL}</code> and use a device API key.
        </p>
        <p>
          <a href="/help/extension">Browser extension setup</a> ·{' '}
          <a href="/help/shortcuts">Apple Shortcuts setup</a> · <a href="/app/captures">Recent captures</a>
        </p>
      </section>
    </Layout>,
  );
});
web.get('/help/extension', (c) =>
  c.html(
    <Layout githubUrl={c.env.GITHUB_URL} title="Browser extension setup">
      <section>
        <ol>
          <li>
            Build and load <code>apps/extension</code> from the link-router repository as an unpacked Chromium
            extension.
          </li>
          <li>
            Create a device API key in the <a href="/app">dashboard</a>.
          </li>
          <li>
            Open extension options, enter <code>{c.env.PUBLIC_URL}</code> and the key, then test the
            connection.
          </li>
          <li>Open a page and use the extension or Alt+Shift+S to capture it.</li>
        </ol>
      </section>
    </Layout>,
  ),
);
web.get('/help/shortcuts', (c) =>
  c.html(
    <Layout githubUrl={c.env.GITHUB_URL} title="Apple Shortcuts setup">
      <section>
        <p>
          See <code>docs/shortcuts.md</code> in the project repository for the complete Share Sheet guide.
        </p>
        <ol>
          <li>
            Create a device API key in the <a href="/app">dashboard</a>.
          </li>
          <li>
            Use Get Contents of URL to POST to <code>{c.env.PUBLIC_URL}/api/v1/captures</code> with an
            Authorization header <code>Bearer YOUR_KEY</code>.
          </li>
          <li>
            Use a JSON body with <code>url</code>, <code>source: ios</code>, and optional <code>tags</code>{' '}
            and <code>note</code>.
          </li>
        </ol>
        <p>
          Available tags: <code>GET /api/v1/tags?format=text</code> with the same header.
        </p>
      </section>
    </Layout>,
  ),
);
web.get('/app/destinations/new', async (c) => {
  const { results: connections } = await c.env.DB.prepare(
    "SELECT * FROM notion_connections WHERE user_id = ? AND status = 'active'",
  )
    .bind(c.get('user').id)
    .all<Connection>();
  const choices: { connection: Connection; id: string; name: string }[] = [],
    warnings: string[] = [];
  for (const connection of connections) {
    try {
      const sources = await (await clientFor(c.env, connection)).listDataSources();
      choices.push(
        ...sources.map((s) => ({
          connection,
          id: s.id,
          name: s.title.map((t) => t.plain_text ?? t.text?.content ?? '').join('') || 'Untitled data source',
        })),
      );
    } catch {
      warnings.push(
        `Could not list ${connection.workspace_name ?? connection.workspace_id}. Check the connection and try again.`,
      );
    }
  }
  return c.html(
    <Layout githubUrl={c.env.GITHUB_URL} title="Add a destination" loggedIn>
      <section>
        {warnings.map((w) => (
          <p class="error">{w}</p>
        ))}
        {choices.length ? (
          choices.map((choice) => (
            <form action="/app/destinations" method="post" class="card">
              <input type="hidden" name="connectionId" value={choice.connection.id} />
              <input type="hidden" name="dataSourceId" value={choice.id} />
              <strong>{choice.name}</strong>
              <p class="muted">{choice.connection.workspace_name}</p>
              <button>Add destination</button>
            </form>
          ))
        ) : (
          <p>
            No shared data sources found. In Notion, add this integration to your database’s connections, then
            refresh this page.
          </p>
        )}
      </section>
    </Layout>,
  );
});
web.post('/app/destinations', async (c) => {
  const form = await c.req.parseBody();
  const userId = c.get('user').id;
  const connectionId = String(form.connectionId ?? ''),
    dataSourceId = String(form.dataSourceId ?? '');
  if (!dataSourceId || dataSourceId.length > 200)
    throw new AppError(400, 'bad_request', 'Choose a data source.');
  const connection = await connectionFor(c.env, userId, connectionId);
  const schema = await (await clientFor(c.env, connection)).schema(dataSourceId);
  if (!schema.parent.database_id)
    throw new AppError(400, 'bad_request', 'This data source has no parent database.');
  const destinationId = id('dst'),
    timestamp = now();
  const name = schema.title.map((t) => t.plain_text ?? t.text?.content ?? '').join('') || 'Untitled';
  await c.env.DB.prepare(
    "INSERT INTO destinations (id,user_id,kind,connection_id,notion_data_source_id,notion_database_id,name,mapping_json,schema_json,schema_fetched_at,is_default,created_at,updated_at) VALUES (?,?,'notion',?,?,?,?,?,?,?,CASE WHEN EXISTS(SELECT 1 FROM destinations WHERE user_id = ?) THEN 0 ELSE 1 END,?,?)",
  )
    .bind(
      destinationId,
      userId,
      connection.id,
      schema.id,
      schema.parent.database_id,
      name,
      JSON.stringify(autoMap(schema)),
      JSON.stringify(schema),
      timestamp,
      userId,
      timestamp,
      timestamp,
    )
    .run();
  return c.redirect(`/app/destinations/${destinationId}`);
});
web.get('/app/destinations/:id', async (c) => {
  const destination = await destinationFor(c.env, c.get('user').id, c.req.param('id'));
  const connection = await connectionFor(c.env, c.get('user').id, destination.connection_id);
  const schema = await schemaFor(c.env, destination, await clientFor(c.env, connection), true);
  const mapping = JSON.parse(destination.mapping_json) as Mapping;
  return c.html(
    <Layout githubUrl={c.env.GITHUB_URL} title={destination.name} loggedIn>
      <section>
        <form action={`/app/destinations/${destination.id}`} method="post">
          <label for="name">Destination name</label>
          <input id="name" name="name" value={destination.name} required maxlength={200} />
          <p>Only matching property types are offered. Other Notion properties are left untouched.</p>
          {(Object.keys(ALLOWED_TYPES) as Field[]).map((field) => (
            <div>
              <label for={field}>{field}</label>
              <select id={field} name={field}>
                <option value="" selected={!mapping[field]}>
                  Skip
                </option>
                {Object.entries(schema.properties)
                  .filter(([, prop]) => allows(field, prop))
                  .map(([name, prop]) => (
                    <option value={name} selected={mapping[field] === name}>
                      {name} ({prop.type})
                    </option>
                  ))}
              </select>
            </div>
          ))}
          <p>
            <button>Save mapping</button>
          </p>
        </form>
      </section>
      <section>
        <div class="row">
          {!destination.is_default && (
            <form action={`/app/destinations/${destination.id}/default`} method="post">
              <button>Make default</button>
            </form>
          )}
          <form
            action={`/app/destinations/${destination.id}/delete`}
            method="post"
            onsubmit="return confirm('Delete this destination? Notion pages are kept.')"
          >
            <button>Delete destination</button>
          </form>
        </div>
        <p class="muted">
          Deleting a destination preserves capture history and does not delete Notion pages.
        </p>
      </section>
    </Layout>,
  );
});
web.post('/app/destinations/:id', async (c) => {
  const destination = await destinationFor(c.env, c.get('user').id, c.req.param('id'));
  const connection = await connectionFor(c.env, c.get('user').id, destination.connection_id);
  const schema = await schemaFor(c.env, destination, await clientFor(c.env, connection), true);
  const form = await c.req.parseBody(),
    mapping = {} as Mapping;
  const name = String(form.name ?? '').trim();
  if (!name || name.length > 200)
    throw new AppError(400, 'bad_request', 'Enter a destination name, up to 200 characters.');
  for (const field of Object.keys(ALLOWED_TYPES) as Field[]) {
    const property = String(form[field] ?? '');
    if (property && (!schema.properties[property] || !allows(field, schema.properties[property])))
      throw new AppError(400, 'bad_request', `Invalid ${field} property mapping.`);
    mapping[field] = property || null;
  }
  await c.env.DB.prepare(
    'UPDATE destinations SET name = ?, mapping_json = ?, updated_at = ? WHERE id = ? AND user_id = ?',
  )
    .bind(name, JSON.stringify(mapping), now(), destination.id, c.get('user').id)
    .run();
  return c.redirect('/app');
});
web.post('/app/destinations/:id/default', async (c) => {
  const userId = c.get('user').id,
    destination = await destinationFor(c.env, userId, c.req.param('id'));
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE destinations SET is_default = 0, updated_at = ? WHERE user_id = ?').bind(
      now(),
      userId,
    ),
    c.env.DB.prepare(
      'UPDATE destinations SET is_default = 1, updated_at = ? WHERE id = ? AND user_id = ?',
    ).bind(now(), destination.id, userId),
  ]);
  return c.redirect('/app');
});
web.post('/app/destinations/:id/delete', async (c) => {
  const userId = c.get('user').id,
    destination = await destinationFor(c.env, userId, c.req.param('id'));
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM destinations WHERE id = ? AND user_id = ?').bind(destination.id, userId),
    c.env.DB.prepare(
      'UPDATE destinations SET is_default = 1 WHERE id = (SELECT id FROM destinations WHERE user_id = ? ORDER BY created_at LIMIT 1) AND NOT EXISTS(SELECT 1 FROM destinations WHERE user_id = ? AND is_default = 1)',
    ).bind(userId, userId),
  ]);
  return c.redirect('/app');
});
web.post('/app/keys', async (c) => {
  const form = await c.req.parseBody(),
    name = String(form.name ?? '').trim();
  if (!name || name.length > 100)
    throw new AppError(400, 'bad_request', 'Enter a device name, up to 100 characters.');
  const key = newApiKey();
  await c.env.DB.prepare(
    'INSERT INTO api_keys (id,user_id,name,prefix,key_hash,created_at) VALUES (?,?,?,?,?,?)',
  )
    .bind(id('key'), c.get('user').id, name, key.slice(0, 8), await hash(key), now())
    .run();
  return c.html(
    <Layout githubUrl={c.env.GITHUB_URL} title="Copy your device key" loggedIn>
      <section>
        <p>This key is shown once. Save it in your extension or Shortcut.</p>
        <p>
          <code id="api-key">{key}</code>
        </p>
        <button
          type="button"
          onclick="navigator.clipboard.writeText(document.getElementById('api-key').textContent).then(()=>{this.textContent='Copied'}).catch(()=>{this.textContent='Select and copy the key above'})"
        >
          Copy key
        </button>
        <p>
          <a href="/app">Back to dashboard</a>
        </p>
      </section>
    </Layout>,
  );
});
web.post('/app/keys/:id/revoke', async (c) => {
  await c.env.DB.prepare(
    'UPDATE api_keys SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL',
  )
    .bind(now(), c.req.param('id'), c.get('user').id)
    .run();
  return c.redirect('/app');
});
web.get('/app/captures', async (c) => {
  const { results: captures } = await c.env.DB.prepare(
    'SELECT c.*, d.external_url, d.error, dst.name AS destination_name FROM captures c LEFT JOIN deliveries d ON d.capture_id = c.id LEFT JOIN destinations dst ON dst.id = d.destination_id WHERE c.user_id = ? ORDER BY c.created_at DESC, c.id DESC LIMIT 50',
  )
    .bind(c.get('user').id)
    .all<{
      id: string;
      title: string | null;
      url: string;
      status: string;
      created_at: string;
      external_url: string | null;
      error: string | null;
      destination_name: string | null;
    }>();
  return c.html(
    <Layout githubUrl={c.env.GITHUB_URL} title="Recent captures" loggedIn>
      <section>
        {captures.length ? (
          <table>
            <thead>
              <tr>
                <th>Link</th>
                <th>Status</th>
                <th>Destination / details</th>
              </tr>
            </thead>
            <tbody>
              {captures.map((row) => (
                <tr>
                  <td>
                    <a href={row.url}>{row.title ?? row.url}</a>
                    <br />
                    <small>{row.created_at}</small>
                  </td>
                  <td>
                    <span class="badge" data-status={row.status}>
                      {row.status}
                    </span>
                  </td>
                  <td>
                    {row.external_url ? (
                      <a href={row.external_url}>{row.destination_name ?? 'Open in Notion'}</a>
                    ) : (
                      row.destination_name
                    )}
                    {row.error && <p class="error">{row.error}</p>}
                    <br />
                    <small>{row.id}</small>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>No captures yet. Save your first link with the extension or a Shortcut.</p>
        )}
      </section>
    </Layout>,
  );
});
