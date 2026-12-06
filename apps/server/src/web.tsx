import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import type { AppEnv, Connection, Destination } from './types';
import { id, now } from './types';
import { AppError } from './errors';
import { logEvent } from './log';
import { decrypt } from './crypto';
import { limitSignIn } from './rate-limit';
import { Layout, Panel, Icon, formatDate } from './views';
import {
  sessionUser,
  startSession,
  endSession,
  saveConnection,
  ensureUser,
  signInLinkedUser,
  signInConfigured,
  notionOAuthConfigured,
  authSessionId,
  workos,
  publicUrl,
  cookieOptions,
  LOGIN_STATE_COOKIE,
  NOTION_STATE_COOKIE,
  RETURN_TO_COOKIE,
  safeReturnTo,
} from './auth';
import {
  parseExtensionAuthorization,
  createDeviceCode,
  createApiKey,
  redirectWith,
  type ExtensionAuthorization,
} from './device-auth';
import {
  exchangeToken,
  clientFor,
  NotionClient,
  NotionError,
  revokeToken,
  lostAccessError,
  lostAccessCodes,
} from './notion';
import { ALLOWED_TYPES, allows, autoMap, validMapping } from './mapping';
import type { Mapping, Field, DataSource } from './mapping';
import { connectionFor, destinationFor, schemaFor, keepDefaultDestination, removeConnection } from './store';
export const web = new Hono<AppEnv>();
const FIELD_LABELS: Partial<Record<Field, string>> = {
  title: 'Title',
  originalTitle: 'Original title',
  url: 'URL',
  tags: 'Tags',
  description: 'Description',
  site: 'Site',
  type: 'Type',
  source: 'Source',
};
const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};
web.use('/auth/*', limitSignIn);
web.use('/connect/extension', limitSignIn);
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
    <Layout
      githubUrl={c.env.GITHUB_URL}
      title="Save a link. Keep the context."
      intro="A considered place for everything you want to come back to."
      active="home"
    >
      <section class="hero" aria-label="Get started">
        <span class="badge" data-tone="accent">
          Browser and Shortcuts → Notion
        </span>
        <h2>Your next great find belongs here.</h2>
        <p>Send links from your browser or Apple Shortcuts to Notion, with titles, images, tags and notes.</p>
        {signInConfigured(c.env) && (
          <div class="actions">
            <a class="btn" href="/auth/login">
              Sign in
            </a>
          </div>
        )}
        <p class="alert alert-info">Private preview · Public signup is not available yet.</p>
        {c.env.ALLOW_DEV_LOGIN === 'true' && c.env.DEV_NOTION_TOKEN && (
          <p>
            <a href="/auth/dev">Developer sign in</a>
          </p>
        )}
      </section>
      <div class="features">
        <section class="feature">
          <span class="step">01 · Capture</span>
          <h3>Keep the whole picture.</h3>
          <p>Save a page with its title, image and description from your browser or share sheet.</p>
        </section>
        <section class="feature">
          <span class="step">02 · Organize</span>
          <h3>Make it yours.</h3>
          <p>Add tags, leave a thought and choose the right Notion destination before saving.</p>
        </section>
        <section class="feature">
          <span class="step">03 · Revisit</span>
          <h3>Find it in Notion.</h3>
          <p>Your links arrive in your own workspace, ready for whatever comes next.</p>
        </section>
      </div>
    </Layout>,
  );
});
web.get('/privacy', (c) =>
  c.html(
    <Layout
      githubUrl={c.env.GITHUB_URL}
      title="Privacy"
      intro="What link-router stores and where it sends it."
    >
      <section class="panel">
        <div class="panel-body prose">
          <p>
            link-router stores your account details, captured URLs, notes, tags and metadata, delivery
            history, and destination settings. Notion access and refresh tokens are encrypted at rest. Device
            API keys are stored as hashes.
          </p>
          <p>
            We send captured content to the Notion workspace you choose. To build previews, the server visits
            submitted URLs and may query the page provider’s oEmbed service. Missing favicons use Google’s
            favicon service, which receives the site hostname. A copy of each preview image is stored and
            served from an unlisted link-router URL, so saved pages keep their image after the original link
            expires.
          </p>
          <p>
            We do not sell your data. Contact the operator through the project’s GitHub repository to request
            deletion of your account and stored data. Revoking a device key stops future access from that
            device; deleting saved Notion pages is managed in Notion.
          </p>
        </div>
      </section>
    </Layout>,
  ),
);
web.get('/terms', (c) =>
  c.html(
    <Layout githubUrl={c.env.GITHUB_URL} title="Terms" intro="The ground rules for using this service.">
      <section class="panel">
        <div class="panel-body prose">
          <p>
            Use link-router only for content and Notion workspaces you are authorized to access. You control
            which destinations and devices can save links.
          </p>
          <p>
            The service is provided as is, without a guarantee of availability or preservation. Keep your own
            backups. Notion and other providers have their own terms and may limit access. Contact the
            operator through the project’s GitHub repository for support or deletion requests.
          </p>
        </div>
      </section>
    </Layout>,
  ),
);
web.get('/auth/login', (c) => {
  const state = crypto.randomUUID();
  const url = workos(c.env).userManagement.getAuthorizationUrl({
    provider: 'authkit',
    clientId: c.env.WORKOS_CLIENT_ID,
    redirectUri: publicUrl(c.env, '/auth/callback'),
    state,
  });
  setCookie(c, LOGIN_STATE_COOKIE, state, { ...cookieOptions(c.env), maxAge: 600 });
  const returnTo = safeReturnTo(c.req.query('returnTo'));
  if (returnTo) setCookie(c, RETURN_TO_COOKIE, returnTo, { ...cookieOptions(c.env), maxAge: 600 });
  else deleteCookie(c, RETURN_TO_COOKIE, cookieOptions(c.env));
  return c.redirect(url);
});
web.get('/auth/callback', async (c) => {
  const expected = getCookie(c, LOGIN_STATE_COOKIE),
    state = c.req.query('state'),
    code = c.req.query('code');
  deleteCookie(c, LOGIN_STATE_COOKIE, cookieOptions(c.env));
  if (!expected || !state || expected !== state)
    throw new AppError(400, 'bad_request', 'Invalid or expired sign-in state. Start sign in again.');
  if (c.req.query('error') || !code) throw new AppError(400, 'bad_request', 'Sign in was cancelled.');
  const client = workos(c.env);
  const auth = await client.userManagement.authenticateWithCode({ clientId: c.env.WORKOS_CLIENT_ID, code });
  const authSession = authSessionId(auth.accessToken);
  const userId = await signInLinkedUser(c.env, auth.user);
  if (!userId) {
    const signOut = authSession
      ? client.userManagement.getLogoutUrl({ sessionId: authSession, returnTo: publicUrl(c.env, '/') })
      : '/';
    return c.html(
      <Layout
        githubUrl={c.env.GITHUB_URL}
        title="Not open yet"
        intro="link-router is in private preview. This sign-in isn’t linked to an account."
      >
        <Panel
          title="Ask the operator for access"
          footer={
            <a class="btn btn-secondary" href={signOut}>
              Sign out
            </a>
          }
        >
          <p>Share this account reference with the operator if you were invited:</p>
          <div class="secret">
            <code>{auth.user.id}</code>
          </div>
        </Panel>
      </Layout>,
      403,
    );
  }
  await startSession(c, userId, authSession);
  const returnTo = safeReturnTo(getCookie(c, RETURN_TO_COOKIE));
  deleteCookie(c, RETURN_TO_COOKIE, cookieOptions(c.env));
  return c.redirect(returnTo ?? '/app');
});
web.post('/auth/logout', async (c) => {
  const authSession = await endSession(c);
  if (authSession && signInConfigured(c.env))
    return c.redirect(
      workos(c.env).userManagement.getLogoutUrl({ sessionId: authSession, returnTo: publicUrl(c.env, '/') }),
    );
  return c.redirect('/');
});
// Notion OAuth connects a workspace to the signed-in account; it is not a sign-in method.
web.get('/auth/notion/callback', async (c) => {
  const user = await sessionUser(c);
  if (!user) return c.redirect('/');
  const expected = getCookie(c, NOTION_STATE_COOKIE),
    state = c.req.query('state');
  deleteCookie(c, NOTION_STATE_COOKIE, cookieOptions(c.env));
  if (!expected || !state || expected !== state)
    throw new AppError(400, 'bad_request', 'Invalid or expired Notion state. Connect Notion again.');
  const code = c.req.query('code');
  if (c.req.query('error') || !code)
    throw new AppError(400, 'bad_request', 'Connecting Notion was cancelled.');
  const token = await exchangeToken(c.env, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: publicUrl(c.env, '/auth/notion/callback'),
  });
  const saved = await saveConnection(c.env, user.id, token);
  return c.redirect(`/app/settings?connected=${saved.id}${saved.added ? '&added=1' : ''}`);
});
// Extension browser sign-in: the consent page issues a one-time code to an allowed extension.
function ConnectExtension({ request }: { request: ExtensionAuthorization }) {
  return (
    <form method="post" action="/connect/extension">
      <input type="hidden" name="redirect_uri" value={request.redirectUri} />
      <input type="hidden" name="state" value={request.state} />
      <input type="hidden" name="code_challenge" value={request.codeChallenge} />
      <input type="hidden" name="code_challenge_method" value="S256" />
      <Panel
        title="Connect this browser"
        description="The extension gets its own device key. You can revoke it under Device API keys in Settings."
        footer={
          <div class="actions">
            <button name="decision" value="deny" class="btn btn-secondary">
              Cancel
            </button>
            <button name="decision" value="approve">
              Connect browser
            </button>
          </div>
        }
      >
        <div class="field">
          <label for="name">Device name</label>
          <input id="name" name="name" required maxlength={100} value={request.name} />
        </div>
      </Panel>
    </form>
  );
}
web.get('/connect/extension', async (c) => {
  const request = parseExtensionAuthorization(c.env, c.req.query());
  if (!request)
    throw new AppError(
      400,
      'bad_request',
      'This sign-in request is invalid. Start again from the extension.',
    );
  const user = await sessionUser(c);
  if (!user) {
    const here = new URL(c.req.url);
    return c.redirect(
      signInConfigured(c.env)
        ? `/auth/login?returnTo=${encodeURIComponent(here.pathname + here.search)}`
        : '/',
    );
  }
  return c.html(
    <Layout
      githubUrl={c.env.GITHUB_URL}
      title="Connect the extension"
      intro={`Signed in as ${user.name || user.email || 'your account'}. Only continue if you started this from the link-router extension.`}
      loggedIn
    >
      <ConnectExtension request={request} />
    </Layout>,
  );
});
web.post('/connect/extension', async (c) => {
  const form = Object.fromEntries(
    Object.entries(await c.req.parseBody()).map(([key, value]) => [
      key,
      typeof value === 'string' ? value : undefined,
    ]),
  );
  const request = parseExtensionAuthorization(c.env, form);
  if (!request)
    throw new AppError(
      400,
      'bad_request',
      'This sign-in request is invalid. Start again from the extension.',
    );
  const user = await sessionUser(c);
  if (!user) return c.redirect('/');
  if (form.decision !== 'approve')
    return c.redirect(redirectWith(request.redirectUri, { error: 'access_denied', state: request.state }));
  const code = await createDeviceCode(c.env, user.id, request);
  return c.redirect(redirectWith(request.redirectUri, { code, state: request.state }));
});
web.get('/auth/dev', async (c) => {
  if (c.env.ALLOW_DEV_LOGIN !== 'true' || !c.env.DEV_NOTION_TOKEN) return c.notFound();
  const bot = await new NotionClient(c.env.DEV_NOTION_TOKEN).request<{
    id: string;
    name?: string;
    bot?: { workspace_id?: string; workspace_name?: string };
  }>('/users/me');
  const workspaceName = bot.bot?.workspace_name ?? bot.name ?? 'Development workspace';
  const userId = await ensureUser(c.env, `dev:${bot.id}`, workspaceName);
  await saveConnection(c.env, userId, {
    access_token: c.env.DEV_NOTION_TOKEN,
    bot_id: bot.id,
    workspace_id: bot.bot?.workspace_id ?? `dev:${bot.id}`,
    workspace_name: workspaceName,
  });
  await startSession(c, userId);
  return c.redirect('/app');
});
web.use('/app/*', async (c, next) => {
  const user = await sessionUser(c);
  if (!user) {
    const here = new URL(c.req.url);
    return c.redirect(
      signInConfigured(c.env) && c.req.method === 'GET'
        ? `/auth/login?returnTo=${encodeURIComponent(here.pathname + here.search)}`
        : '/',
    );
  }
  c.set('user', user);
  await next();
});
web.get('/app/notion/connect', (c) => {
  if (!notionOAuthConfigured(c.env))
    throw new AppError(400, 'destination_unavailable', 'Notion OAuth is not configured on this server.');
  const state = crypto.randomUUID();
  setCookie(c, NOTION_STATE_COOKIE, state, { ...cookieOptions(c.env), maxAge: 600 });
  const url = new URL('https://api.notion.com/v1/oauth/authorize');
  url.search = new URLSearchParams({
    client_id: c.env.NOTION_CLIENT_ID,
    response_type: 'code',
    owner: 'user',
    redirect_uri: publicUrl(c.env, '/auth/notion/callback'),
    state,
  }).toString();
  return c.redirect(url.href);
});
async function ownConnection(c: Context<AppEnv>) {
  const connection = await c.env.DB.prepare('SELECT * FROM notion_connections WHERE user_id = ? AND id = ?')
    .bind(c.get('user').id, c.req.param('id'))
    .first<Connection>();
  if (!connection) throw new AppError(404, 'not_found', 'Connection not found.');
  return connection;
}
web.get('/app/notion/connections/:id/disconnect', async (c) => {
  const connection = await ownConnection(c);
  const { results: destinations } = await c.env.DB.prepare(
    'SELECT name FROM destinations WHERE user_id = ? AND connection_id = ? ORDER BY name',
  )
    .bind(c.get('user').id, connection.id)
    .all<{ name: string }>();
  const name = connection.workspace_name ?? connection.workspace_id;
  return c.html(
    <Layout
      githubUrl={c.env.GITHUB_URL}
      title={`Disconnect ${name}`}
      intro="link-router stops writing to this workspace and forgets its access."
      active="settings"
      loggedIn
    >
      <form method="post" action={`/app/notion/connections/${connection.id}/disconnect`}>
        <Panel
          title="Disconnect workspace"
          description="Capture history stays. Pages already in Notion are not touched."
          footer={
            <div class="actions">
              <a class="btn btn-ghost" href="/app/settings">
                Cancel
              </a>
              <button class="btn-danger">Disconnect</button>
            </div>
          }
        >
          {destinations.length ? (
            <>
              <p>These destinations will be removed. Devices saving to them will need another destination:</p>
              <ul class="rows">
                {destinations.map((d) => (
                  <li>
                    <span class="row-main">
                      <span class="row-title">{d.name}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p>No destinations use this workspace.</p>
          )}
          <p class="muted">
            link-router also asks Notion to revoke its access. You can check or remove it in Notion under
            Settings → Connections.
          </p>
        </Panel>
      </form>
    </Layout>,
  );
});
web.post('/app/notion/connections/:id/disconnect', async (c) => {
  const connection = await ownConnection(c);
  if (notionOAuthConfigured(c.env)) {
    // Best effort: an expired or internal token cannot be revoked, and access is forgotten locally anyway.
    try {
      await revokeToken(c.env, await decrypt(connection.access_token_enc, c.env.ENCRYPTION_KEY));
    } catch (error) {
      const status = error instanceof NotionError ? error.status : null;
      logEvent({ event: 'notion_revoke_failed', connectionId: connection.id, status });
    }
  }
  await removeConnection(c.env, c.get('user').id, connection.id);
  return c.redirect('/app/settings');
});
web.get('/app/settings', async (c) => {
  const user = c.get('user');
  const [{ results: connections }, { results: destinations }, { results: keys }] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM notion_connections WHERE user_id = ? ORDER BY created_at')
      .bind(user.id)
      .all<Connection>(),
    // The latest delivery tells whether a destination's database is still shared with link-router.
    c.env.DB.prepare(
      'SELECT d.*, (SELECT dl.last_error_code FROM deliveries dl WHERE dl.destination_id = d.id ORDER BY dl.updated_at DESC LIMIT 1) AS last_error_code FROM destinations d WHERE d.user_id = ? ORDER BY d.is_default DESC, d.name',
    )
      .bind(user.id)
      .all<Destination & { last_error_code: string | null }>(),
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
  const connected = connections.find((con) => con.id === c.req.query('connected'));
  const workspace = (con: Connection) => con.workspace_name ?? con.workspace_id;
  const destinationNames = (con: Connection) =>
    destinations.filter((d) => d.connection_id === con.id).map((d) => d.name);
  return c.html(
    <Layout
      githubUrl={c.env.GITHUB_URL}
      title="Settings"
      intro="Where your links go and which devices can save them."
      active="settings"
      loggedIn
    >
      <div class="stack">
        {connected && (
          <p class="alert alert-info" role="status">
            {c.req.query('added')
              ? `Connected “${workspace(connected)}”. Add a destination from its shared databases.`
              : `Updated the connection to “${workspace(connected)}”. Its destinations keep working.`}
            {connections
              .filter((con) => con.status === 'needs_reauth' && con.id !== connected.id)
              .map(
                (con) => ` “${workspace(con)}” still needs reconnecting: choose that workspace in Notion.`,
              )}
          </p>
        )}
        <Panel
          title="Destinations"
          description="Notion databases that receive your links."
          action={
            <a class="btn btn-sm" href="/app/destinations/new">
              Add destination
            </a>
          }
        >
          {!destinations.length ? (
            <p class="empty">
              Add a destination to start saving links. Share a database with your Notion integration first.
            </p>
          ) : (
            <ul class="rows">
              {destinations.map((d) => (
                <li>
                  <a class="row-link" href={`/app/destinations/${d.id}`}>
                    <span class="row-main">
                      <span class="row-title">{d.name}</span>
                      <span class="row-meta">
                        {d.last_error_code && lostAccessCodes.has(d.last_error_code)
                          ? 'Last save failed: Notion can’t access this database. Share it with link-router.'
                          : 'Edit name and property mapping'}
                      </span>
                    </span>
                    {d.last_error_code && lostAccessCodes.has(d.last_error_code) ? (
                      <span class="badge" data-tone="danger">
                        No access
                      </span>
                    ) : null}
                    {d.is_default ? (
                      <span class="badge" data-tone="accent">
                        Default
                      </span>
                    ) : null}
                    <Icon name="chevron" />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel
          title="Device API keys"
          description="One key per browser or Shortcut. A key is shown only once."
          footer={
            <form action="/app/keys" method="post" class="inline-form">
              <div class="field">
                <label for="name">New device name</label>
                <input id="name" name="name" required maxlength={100} placeholder="My browser" />
              </div>
              <button>Create key</button>
            </form>
          }
        >
          {!keys.length ? (
            <p class="empty">No keys yet. Create one below for each device.</p>
          ) : (
            <ul class="rows">
              {keys.map((key) => (
                <li>
                  <span class="row-main">
                    <span class="row-title">{key.name}</span>
                    <span class="row-meta">
                      <code>{key.prefix}…</code> ·{' '}
                      {key.revoked_at
                        ? `Revoked ${formatDate(key.revoked_at, false)}`
                        : key.last_used_at
                          ? `Last used ${formatDate(key.last_used_at, false)}`
                          : 'Never used'}
                    </span>
                  </span>
                  {key.revoked_at ? (
                    <span class="badge plain">Revoked</span>
                  ) : (
                    <form class="inline" action={`/app/keys/${key.id}/revoke`} method="post">
                      <button class="btn-danger btn-sm" aria-label={`Revoke ${key.name}`}>
                        Revoke
                      </button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Notion connections" description="Workspaces link-router can write to.">
          <ul class="rows">
            {connections.map((con) => {
              const names = destinationNames(con);
              const used = names.length ? `Used by ${names.join(', ')}` : 'No destinations yet';
              return (
                <li>
                  <span class="row-main">
                    <span class="row-title">{workspace(con)}</span>
                    <span class="row-meta">
                      {con.status === 'active'
                        ? used
                        : `Notion authorization expired. ${
                            names.length ? `Saving to ${names.join(', ')} fails until you reconnect. ` : ''
                          }${notionOAuthConfigured(c.env) ? `Reconnect and choose “${workspace(con)}” in Notion.` : ''}`}
                    </span>
                  </span>
                  {con.status === 'active' ? (
                    <span class="badge" data-tone="success">
                      Connected
                    </span>
                  ) : notionOAuthConfigured(c.env) ? (
                    <a class="btn btn-sm" href="/app/notion/connect">
                      Reconnect
                    </a>
                  ) : (
                    <span class="badge plain">Needs reconnect</span>
                  )}
                  <a
                    class="btn btn-sm btn-ghost"
                    href={`/app/notion/connections/${con.id}/disconnect`}
                    aria-label={`Disconnect ${workspace(con)}`}
                  >
                    Disconnect
                  </a>
                </li>
              );
            })}
          </ul>
          {notionOAuthConfigured(c.env) ? (
            <p>
              <a href="/app/notion/connect">Connect {connections.length ? 'another' : 'a'} workspace</a>
            </p>
          ) : (
            <p class="empty">Connecting Notion yourself isn’t available on this server yet.</p>
          )}
        </Panel>
      </div>
    </Layout>,
  );
});
web.get('/help/extension', (c) =>
  c.html(
    <Layout
      githubUrl={c.env.GITHUB_URL}
      title="Browser extension setup"
      intro="Capture the page you are on, including its full preview, from any Chromium browser."
      active="extension"
    >
      <Panel title="Install and connect">
        <ol class="steps">
          <li>
            Build and load <code>apps/extension</code> from the link-router repository as an unpacked Chromium
            extension.
          </li>
          <li>
            Create a device API key in <a href="/app/settings">Settings</a>.
          </li>
          <li>
            Open extension options, enter <code>{c.env.PUBLIC_URL}</code> and the key, then test the
            connection.
          </li>
          <li>Open a page and use the extension or Alt+Shift+S to capture it.</li>
        </ol>
      </Panel>
    </Layout>,
  ),
);
const SHORTCUTS = [
  ['Save with device preview', 'Fetches the page on your device for the best preview.'],
  ['Save to link-router', 'Sends just the link; the server fetches the preview.'],
  ['Save with tags', 'Lets you pick tags and add a note before saving.'],
] as const;
/** Signed installers from the repository; their import question asks for a device key. */
function ShortcutInstallers({ githubUrl }: { githubUrl?: string }) {
  if (!githubUrl) return null;
  return (
    <section class="stack" aria-labelledby="shortcut-installers">
      <h3 id="shortcut-installers">Install a Shortcut</h3>
      <p>Open one on your iPhone, iPad or Mac and paste the device key when Shortcuts asks for it.</p>
      <ul class="rows">
        {SHORTCUTS.map(([name, description]) => (
          <li>
            <a
              class="row-link"
              href={`${githubUrl}/raw/main/apps/shortcuts/${encodeURIComponent(name)}.shortcut`}
            >
              <span class="row-main">
                <span class="row-title">{name}</span>
                <span class="row-meta">{description}</span>
              </span>
              <Icon name="external" />
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
web.get('/help/shortcuts', (c) =>
  c.html(
    <Layout
      githubUrl={c.env.GITHUB_URL}
      title="Apple Shortcuts setup"
      intro="Save links from the Share Sheet on iPhone, iPad and Mac."
      active="shortcuts"
    >
      <Panel
        title="Install"
        description={
          <>
            Create a device key in <a href="/app/settings">Settings</a> first; the key page links these too.
          </>
        }
      >
        <ShortcutInstallers githubUrl={c.env.GITHUB_URL} />
      </Panel>
      <Panel
        title="Build your own"
        description={
          <>
            See <code>docs/shortcuts.md</code> in the project repository for the complete Share Sheet guide.
          </>
        }
      >
        <ol class="steps">
          <li>
            Create a device API key in <a href="/app/settings">Settings</a>.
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
        <p class="muted">
          Available tags: <code>GET /api/v1/tags?format=text</code> with the same header.
        </p>
      </Panel>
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
    <Layout
      githubUrl={c.env.GITHUB_URL}
      title="Add a destination"
      intro="Choose a Notion database shared with your integration."
      active="settings"
      loggedIn
    >
      <Panel
        title="Shared data sources"
        description="Properties are mapped automatically; you can adjust them next."
      >
        {warnings.map((w) => (
          <p class="alert alert-danger">{w}</p>
        ))}
        {choices.length ? (
          <ul class="rows">
            {choices.map((choice) => (
              <li>
                <span class="row-main">
                  <span class="row-title">{choice.name}</span>
                  <span class="row-meta">{choice.connection.workspace_name}</span>
                </span>
                <form class="inline" action="/app/destinations" method="post">
                  <input type="hidden" name="connectionId" value={choice.connection.id} />
                  <input type="hidden" name="dataSourceId" value={choice.id} />
                  <button class="btn-sm">Add destination</button>
                </form>
              </li>
            ))}
          </ul>
        ) : (
          <p class="empty">
            No shared data sources found. In Notion, add this integration to your database’s connections, then
            refresh this page.
          </p>
        )}
      </Panel>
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
  // An unreachable destination still renders, so it can be deleted or made non-default.
  let schema: DataSource | null = null,
    problem: string | null = null;
  try {
    const connection = await connectionFor(c.env, c.get('user').id, destination.connection_id);
    schema = await schemaFor(c.env, destination, await clientFor(c.env, connection), true);
  } catch (error) {
    const known = lostAccessError(error, destination.name);
    if (!(known instanceof AppError || known instanceof NotionError)) throw known;
    problem = known.message;
  }
  const mapping = schema ? validMapping(JSON.parse(destination.mapping_json) as Mapping, schema) : null;
  return c.html(
    <Layout
      githubUrl={c.env.GITHUB_URL}
      title={destination.name}
      intro="Choose which Notion properties receive each part of a capture."
      active="settings"
      loggedIn
    >
      <div class="stack">
        {problem && (
          <Panel title="Destination unavailable">
            <p class="alert alert-danger">{problem}</p>
          </Panel>
        )}
        {schema && mapping && (
          <form action={`/app/destinations/${destination.id}`} method="post" class="panel">
            <header class="panel-header">
              <div>
                <h2>Destination settings</h2>
                <p>Only matching property types are offered. Other Notion properties are left untouched.</p>
              </div>
              {destination.is_default ? (
                <span class="badge" data-tone="accent">
                  Default
                </span>
              ) : null}
            </header>
            <div class="panel-body">
              <div class="field">
                <label for="name">Destination name</label>
                <input id="name" name="name" value={destination.name} required maxlength={200} />
              </div>
              <div class="field">
                <span class="label">Property mapping</span>
                <div class="mapping">
                  {(Object.keys(ALLOWED_TYPES) as Field[]).map((field) => (
                    <div>
                      <label for={field}>{FIELD_LABELS[field] ?? field}</label>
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
                </div>
              </div>
            </div>
            <div class="panel-footer">
              <a class="btn btn-ghost" href="/app/settings">
                Cancel
              </a>
              <button>Save mapping</button>
            </div>
          </form>
        )}
        <Panel
          title="Manage destination"
          description="Deleting a destination preserves capture history and does not delete Notion pages."
        >
          <div class="actions">
            {!destination.is_default && (
              <form class="inline" action={`/app/destinations/${destination.id}/default`} method="post">
                <button class="btn-secondary">Make default</button>
              </form>
            )}
            <form
              class="inline"
              action={`/app/destinations/${destination.id}/delete`}
              method="post"
              onsubmit="return confirm('Delete this destination? Notion pages are kept.')"
            >
              <button class="btn-danger">Delete destination</button>
            </form>
          </div>
        </Panel>
      </div>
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
  return c.redirect('/app/settings');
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
  return c.redirect('/app/settings');
});
web.post('/app/destinations/:id/delete', async (c) => {
  const userId = c.get('user').id,
    destination = await destinationFor(c.env, userId, c.req.param('id'));
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM destinations WHERE id = ? AND user_id = ?').bind(destination.id, userId),
    keepDefaultDestination(c.env, userId),
  ]);
  return c.redirect('/app/settings');
});
web.post('/app/keys', async (c) => {
  const form = await c.req.parseBody(),
    name = String(form.name ?? '').trim();
  if (!name || name.length > 100)
    throw new AppError(400, 'bad_request', 'Enter a device name, up to 100 characters.');
  const key = await createApiKey(c.env, c.get('user').id, name);
  return c.html(
    <Layout
      githubUrl={c.env.GITHUB_URL}
      title="Copy your device key"
      intro="Paste it into the extension options or your Shortcut’s import question."
      active="settings"
      loggedIn
    >
      <Panel
        title={name}
        footer={
          <a class="btn btn-secondary" href="/app/settings">
            Back to settings
          </a>
        }
      >
        <p class="alert alert-warning">This key is shown once. Save it in your extension or Shortcut now.</p>
        <div class="secret">
          <code id="api-key">{key}</code>
          <button
            type="button"
            class="btn-sm"
            onclick="navigator.clipboard.writeText(document.getElementById('api-key').textContent).then(()=>{this.textContent='Copied'}).catch(()=>{this.textContent='Select and copy the key above'})"
          >
            Copy key
          </button>
        </div>
        <ShortcutInstallers githubUrl={c.env.GITHUB_URL} />
      </Panel>
    </Layout>,
  );
});
web.post('/app/keys/:id/revoke', async (c) => {
  await c.env.DB.prepare(
    'UPDATE api_keys SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL',
  )
    .bind(now(), c.req.param('id'), c.get('user').id)
    .run();
  return c.redirect('/app/settings');
});
web.get('/app/captures', (c) => c.redirect('/app'));
web.get('/app', async (c) => {
  const { results: captures } = await c.env.DB.prepare(
    'SELECT c.*, d.external_url, d.error, d.next_attempt_at, dst.name AS destination_name FROM captures c LEFT JOIN deliveries d ON d.capture_id = c.id LEFT JOIN destinations dst ON dst.id = d.destination_id WHERE c.user_id = ? ORDER BY c.created_at DESC, c.id DESC LIMIT 50',
  )
    .bind(c.get('user').id)
    .all<{
      id: string;
      title: string | null;
      url: string;
      status: string;
      created_at: string;
      next_attempt_at: string | null;
      external_url: string | null;
      error: string | null;
      destination_name: string | null;
    }>();
  return c.html(
    <Layout
      githubUrl={c.env.GITHUB_URL}
      title="Captures"
      intro="The last 50 links you saved, with their delivery status."
      active="captures"
      loggedIn
    >
      <section class="panel" aria-label="Captures">
        {captures.length ? (
          <table>
            <thead>
              <tr>
                <th>Link</th>
                <th>Status</th>
                <th>Destination</th>
              </tr>
            </thead>
            <tbody>
              {captures.map((row) => (
                <tr>
                  <td>
                    <a class="capture-title" href={row.url} title={row.url}>
                      {row.title ?? row.url}
                    </a>
                    <div class="capture-meta">
                      {host(row.url)} · {formatDate(row.created_at)}
                    </div>
                    {row.error && <p class="alert alert-danger">{row.error}</p>}
                  </td>
                  <td>
                    <span class="badge" data-status={row.status}>
                      {row.status}
                    </span>
                    {row.status === 'failed' && (
                      <div class="capture-meta">
                        {row.next_attempt_at
                          ? `Retrying at or after ${formatDate(row.next_attempt_at)}`
                          : 'Will not retry'}
                      </div>
                    )}
                  </td>
                  <td>
                    {row.external_url ? (
                      <a href={row.external_url}>{row.destination_name ?? 'Open in Notion'}</a>
                    ) : (
                      (row.destination_name ?? <span class="muted">—</span>)
                    )}
                    <div class="id">{row.id}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div class="panel-body">
            <p class="empty">No captures yet. Save your first link with the extension or a Shortcut.</p>
          </div>
        )}
      </section>
    </Layout>,
  );
});
