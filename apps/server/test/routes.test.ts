import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/index';
import { MAX_HTML_BYTES, MAX_API_BODY_BYTES } from '@link-router/shared';
import { database, seed, seedKey, apiKey, json } from './helpers';
import { decrypt } from '../src/crypto';
let db: ReturnType<typeof database>;
beforeEach(() => {
  db = database();
});
afterEach(() => {
  vi.unstubAllGlobals();
  db.sqlite.close();
});
const bearer = { Authorization: `Bearer ${apiKey}` };
async function webSession() {
  await seed(db.env);
  await db.env.DB.prepare(
    "INSERT INTO sessions (id,user_id,created_at,expires_at) VALUES ('ses_test','usr_1',?,?)",
  )
    .bind(new Date().toISOString(), new Date(Date.now() + 86400000).toISOString())
    .run();
  return { Cookie: 'lr_session=ses_test', Origin: db.env.PUBLIC_URL };
}
describe('API routes', () => {
  it('delivers a large full-HTML form capture with a body image, without storing the HTML', async () => {
    await seed(db.env);
    await seedKey(db.env);
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(json({ id: 'page', url: 'https://notion.so/page' }));
    vi.stubGlobal('fetch', fetcher);
    const html =
      '<html><head><title>Device product</title></head><body><!--' +
      'padding'.repeat(30000) +
      '--><h1 id="productTitle">Device product</h1><img class="a-dynamic-image" data-old-hires="https://images.example.com/product.jpg"></body></html>';
    const result = await app.request(
      '/api/v1/captures',
      {
        method: 'POST',
        headers: { ...bearer, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          url: 'https://www.amazon.de/dp/test',
          html,
          source: 'shortcut',
        }).toString(),
      },
      db.env,
    );
    expect(result.status).toBe(201);
    expect(fetcher).toHaveBeenCalledOnce();
    const payload = JSON.parse(String(fetcher.mock.calls[0]![1]!.body));
    expect(payload.children[0]).toMatchObject({
      type: 'image',
      image: { external: { url: 'https://images.example.com/product.jpg' } },
    });
    const saved = await db.env.DB.prepare('SELECT metadata_json FROM captures').first<string>(
      'metadata_json',
    );
    expect(saved).not.toContain('padding');
    expect(JSON.parse(saved!)).toMatchObject({ image: 'https://images.example.com/product.jpg' });
  });
  it('accepts bounded HTML from a device and rejects oversized UTF-8 without fetching', async () => {
    await seed(db.env);
    await seedKey(db.env);
    const fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetcher);
    const preview = (html: string) =>
      app.request(
        '/api/v1/preview',
        {
          method: 'POST',
          headers: { ...bearer, 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: 'https://example.com', html }),
        },
        db.env,
      );
    const response = await preview(
      '<title>Device title</title><meta name="description" content="Summary"><link rel="icon" href="/icon.png">',
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ title: 'Device title', description: 'Summary' });
    expect((await preview('a'.repeat(MAX_HTML_BYTES + 1))).status).toBe(400);
    expect((await preview('漢'.repeat(Math.floor(MAX_HTML_BYTES / 3) + 1))).status).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
    expect(await db.env.DB.prepare('SELECT COUNT(*) AS n FROM captures').first('n')).toBe(0);
  });
  it('previews metadata without creating captures or contacting Notion and validates the URL', async () => {
    await seed(db.env);
    await seedKey(db.env);
    const fetcher = vi.fn<typeof fetch>().mockImplementation(
      async () =>
        new Response('<title>A target page</title><meta property="og:image" content="/art.jpg">', {
          headers: { 'Content-Type': 'text/html' },
        }),
    );
    vi.stubGlobal('fetch', fetcher);
    const request = (url: string) => ({
      method: 'POST',
      headers: { ...bearer, 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    const result = await app.request('/api/v1/preview', request('https://example.com/page'), db.env);
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({
      title: 'A target page',
      image: 'https://example.com/art.jpg',
    });
    expect(await db.env.DB.prepare('SELECT COUNT(*) AS n FROM captures').first('n')).toBe(0);
    expect(fetcher).toHaveBeenCalledOnce();
    expect((await app.request('/api/v1/preview', request('javascript:alert(1)'), db.env)).status).toBe(400);
    expect(
      (await app.request('/api/v1/preview', { ...request('https://example.com'), headers: {} }, db.env))
        .status,
    ).toBe(401);
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it('returns JSON 401 with CORS and answers preflight without auth', async () => {
    const response = await app.request('/api/v1/me', {}, db.env);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: { code: 'unauthorized', message: 'A valid Bearer API key is required.' },
    });
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
    const preflight = await app.request(
      '/api/v1/captures',
      {
        method: 'OPTIONS',
        headers: {
          Origin: 'chrome-extension://id',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'Authorization,Content-Type',
        },
      },
      db.env,
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Headers')).toContain('Authorization');
  });
  it('includes CORS on oversized request errors', async () => {
    const response = await app.request(
      '/api/v1/captures',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: 'x'.repeat(MAX_API_BODY_BYTES + 1),
      },
      db.env,
    );
    expect(response.status).toBe(413);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
  });
  it('returns user/destinations, tracks usage, and rejects revoked keys', async () => {
    await seed(db.env);
    await seedKey(db.env);
    const response = await app.request('/api/v1/me', { headers: bearer }, db.env);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      user: { id: 'usr_1', name: 'Ada' },
      destinations: [{ id: 'dst_1', kind: 'notion', isDefault: true }],
    });
    expect(await db.env.DB.prepare('SELECT last_used_at FROM api_keys').first('last_used_at')).toBeTruthy();
    await db.env.DB.prepare('UPDATE api_keys SET revoked_at = ?').bind(new Date().toISOString()).run();
    expect((await app.request('/api/v1/me', { headers: bearer }, db.env)).status).toBe(401);
  });
  it('returns mapped tags as JSON and newline text', async () => {
    await seed(db.env);
    await seedKey(db.env);
    const response = await app.request('/api/v1/tags', { headers: bearer }, db.env);
    expect(await response.json()).toEqual({
      destinationId: 'dst_1',
      tags: [{ name: 'TypeScript', color: 'blue' }],
    });
    expect(await (await app.request('/api/v1/tags?format=text', { headers: bearer }, db.env)).text()).toBe(
      'TypeScript',
    );
  });
  it('validates JSON and form captures and returns capture ids on upstream failure', async () => {
    await seed(db.env);
    await seedKey(db.env);
    expect(
      (
        await app.request(
          '/api/v1/captures',
          {
            method: 'POST',
            headers: { ...bearer, 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: 'javascript:alert(1)' }),
          },
          db.env,
        )
      ).status,
    ).toBe(400);
    const fetcher = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error('metadata unavailable'))
      .mockResolvedValueOnce(json({ id: 'page', url: 'https://notion.so/page' }));
    vi.stubGlobal('fetch', fetcher);
    const result = await app.request(
      '/api/v1/captures',
      {
        method: 'POST',
        headers: { ...bearer, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ url: 'https://example.com', tags: 'one,two', source: 'ios' }).toString(),
      },
      db.env,
    );
    expect(result.status).toBe(201);
    expect(await result.json()).toMatchObject({ status: 'delivered', duplicate: false });
    expect(await db.env.DB.prepare('SELECT tags_json FROM captures').first('tags_json')).toBe(
      '["one","two"]',
    );
    fetcher.mockImplementation(async () => json({ code: 'restricted_resource' }, 403));
    const failure = await app.request(
      '/api/v1/captures',
      {
        method: 'POST',
        headers: { ...bearer, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: 'https://another.example',
          metadata: { title: 'Title', description: 'Summary', favicon: 'https://example.com/icon.png' },
        }),
      },
      db.env,
    );
    expect(failure.status).toBe(502);
    expect(await failure.json()).toMatchObject({
      error: { code: 'upstream_error' },
      captureId: expect.stringMatching(/^cap_/),
    });
  });
});
describe('web auth and account isolation', () => {
  it('renders public pages, protects dashboard and disables dev login by default', async () => {
    expect((await app.request('/', {}, db.env)).status).toBe(200);
    expect(await (await app.request('/privacy', {}, db.env)).text()).toContain('encrypted');
    expect((await app.request('/terms', {}, db.env)).status).toBe(200);
    expect((await app.request('/app', {}, db.env)).status).toBe(302);
    expect((await app.request('/auth/dev', {}, db.env)).status).toBe(404);
  });
  it('starts AuthKit sign-in with short-lived state and rejects a mismatched callback without fetch', async () => {
    const fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetcher);
    const response = await app.request('/auth/login', {}, db.env);
    expect(response.status).toBe(302);
    expect(response.headers.get('Set-Cookie')).toMatch(/^lr_login_state=.*HttpOnly/);
    const location = new URL(response.headers.get('Location')!);
    expect(location.origin).toBe('https://api.workos.com');
    expect(location.searchParams.get('provider')).toBe('authkit');
    expect(location.searchParams.get('client_id')).toBe('client_workos');
    expect(location.searchParams.get('redirect_uri')).toBe('http://localhost:8787/auth/callback');
    const callback = await app.request(
      '/auth/callback?state=bad&code=code',
      { headers: { Cookie: response.headers.get('Set-Cookie')!.split(';')[0]! } },
      db.env,
    );
    expect(callback.status).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
    const unconfigured = await app.request('/auth/login', {}, { ...db.env, WORKOS_API_KEY: '' });
    expect(unconfigured.status).toBe(400);
  });
  async function authKitCallback(subject: string) {
    const start = await app.request('/auth/login', {}, db.env);
    const state = new URL(start.headers.get('Location')!).searchParams.get('state');
    const claims = btoa(JSON.stringify({ sid: 'session_auth', sub: subject })).replace(/=+$/, '');
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      json({
        user: {
          object: 'user',
          id: subject,
          email: 'ada@example.com',
          email_verified: true,
          first_name: 'Ada',
          last_name: 'Lovelace',
          profile_picture_url: null,
          created_at: '2026-11-01T00:00:00.000Z',
          updated_at: '2026-11-01T00:00:00.000Z',
        },
        access_token: `header.${claims}.signature`,
        refresh_token: 'refresh-workos',
      }),
    );
    vi.stubGlobal('fetch', fetcher);
    const response = await app.request(
      `/auth/callback?state=${state}&code=code`,
      { headers: { Cookie: start.headers.get('Set-Cookie')!.split(';')[0]! } },
      db.env,
    );
    return { response, fetcher };
  }
  it('signs a linked AuthKit user into their existing account with a 30-day session', async () => {
    await seed(db.env);
    const { response, fetcher } = await authKitCallback('user_ada');
    expect(response.status).toBe(302);
    expect(response.headers.get('Location')).toBe('/app');
    expect(response.headers.get('Set-Cookie')).toContain('Max-Age=2592000');
    const [url, init] = fetcher.mock.calls[0]!;
    expect(String(url)).toBe('https://api.workos.com/user_management/authenticate');
    expect(JSON.parse(String(init!.body))).toMatchObject({
      grant_type: 'authorization_code',
      client_id: 'client_workos',
      client_secret: 'sk_test_workos',
      code: 'code',
    });
    expect(await db.env.DB.prepare('SELECT user_id, auth_session_id FROM sessions').first()).toEqual({
      user_id: 'usr_1',
      auth_session_id: 'session_auth',
    });
    expect(await db.env.DB.prepare('SELECT name, email FROM users').first()).toEqual({
      name: 'Ada Lovelace',
      email: 'ada@example.com',
    });
    expect(await db.env.DB.prepare('SELECT COUNT(*) AS n FROM users').first('n')).toBe(1);
  });
  it('keeps sign-up closed: an unknown AuthKit user gets no account or session', async () => {
    await seed(db.env);
    const { response } = await authKitCallback('user_stranger');
    expect(response.status).toBe(403);
    const html = await response.text();
    expect(html).toContain('user_stranger');
    expect(html).toContain('/user_management/sessions/logout?session_id=session_auth');
    expect(await db.env.DB.prepare('SELECT COUNT(*) AS n FROM users').first('n')).toBe(1);
    expect(await db.env.DB.prepare('SELECT COUNT(*) AS n FROM sessions').first('n')).toBe(0);
  });
  it('signs out locally and ends the AuthKit session', async () => {
    await seed(db.env);
    await db.env.DB.prepare(
      "INSERT INTO sessions (id,user_id,created_at,expires_at,auth_session_id) VALUES ('ses_auth','usr_1',?,?,'session_auth')",
    )
      .bind(new Date().toISOString(), new Date(Date.now() + 86400000).toISOString())
      .run();
    const response = await app.request(
      '/auth/logout',
      { method: 'POST', headers: { Cookie: 'lr_session=ses_auth', Origin: db.env.PUBLIC_URL } },
      db.env,
    );
    const location = new URL(response.headers.get('Location')!);
    expect(location.pathname).toBe('/user_management/sessions/logout');
    expect(location.searchParams.get('session_id')).toBe('session_auth');
    expect(location.searchParams.get('return_to')).toBe('http://localhost:8787/');
    expect(await db.env.DB.prepare('SELECT COUNT(*) AS n FROM sessions').first('n')).toBe(0);
  });
  it('connects Notion to the signed-in account only, with encrypted tokens', async () => {
    expect((await app.request('/app/notion/connect', {}, db.env)).status).toBe(302);
    const headers = await webSession();
    const start = await app.request('/app/notion/connect', { headers }, db.env);
    const location = new URL(start.headers.get('Location')!);
    expect(location.origin).toBe('https://api.notion.com');
    expect(location.searchParams.get('redirect_uri')).toBe('http://localhost:8787/auth/notion/callback');
    const state = location.searchParams.get('state');
    const stateCookie = start.headers.get('Set-Cookie')!.split(';')[0]!;
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      json({
        access_token: 'notion-secret',
        refresh_token: 'refresh-secret',
        bot_id: 'bot-public',
        workspace_id: 'workspace-2',
        workspace_name: 'Work',
        owner: { type: 'user', user: { id: 'notion-user', name: 'Ada' } },
      }),
    );
    vi.stubGlobal('fetch', fetcher);
    const anonymous = await app.request(
      `/auth/notion/callback?state=${state}&code=code`,
      { headers: { Cookie: stateCookie } },
      db.env,
    );
    expect(anonymous.headers.get('Location')).toBe('/');
    expect(fetcher).not.toHaveBeenCalled();
    const response = await app.request(
      `/auth/notion/callback?state=${state}&code=code`,
      { headers: { Cookie: `${headers.Cookie}; ${stateCookie}` } },
      db.env,
    );
    const added = response.headers.get('Location')!;
    expect(added).toMatch(/^\/app\/settings\?connected=con_\w+&added=1$/);
    expect(await (await app.request(added, { headers }, db.env)).text()).toContain('Connected “Work”');
    const row = await db.env.DB.prepare(
      "SELECT user_id, access_token_enc FROM notion_connections WHERE workspace_id = 'workspace-2'",
    ).first<{ user_id: string; access_token_enc: string }>();
    expect(row!.user_id).toBe('usr_1');
    expect(row!.access_token_enc).not.toContain('notion-secret');
    expect(await decrypt(row!.access_token_enc, db.env.ENCRYPTION_KEY)).toBe('notion-secret');
    expect(await db.env.DB.prepare('SELECT COUNT(*) AS n FROM users').first('n')).toBe(1);
  });
  it('reconnecting the same workspace replaces its tokens in place and keeps destinations', async () => {
    const headers = await webSession();
    await db.env.DB.prepare("UPDATE notion_connections SET status = 'needs_reauth' WHERE id = 'con_1'").run();
    const start = await app.request('/app/notion/connect', { headers }, db.env);
    const state = new URL(start.headers.get('Location')!).searchParams.get('state');
    const stateCookie = start.headers.get('Set-Cookie')!.split(';')[0]!;
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(
        json({
          access_token: 'access-public',
          refresh_token: 'refresh-public',
          bot_id: 'bot-public',
          workspace_id: 'workspace',
          workspace_name: 'Workspace',
        }),
      ),
    );
    const response = await app.request(
      `/auth/notion/callback?state=${state}&code=code`,
      { headers: { Cookie: `${headers.Cookie}; ${stateCookie}` } },
      db.env,
    );
    expect(response.headers.get('Location')).toBe('/app/settings?connected=con_1');
    const { results } = await db.env.DB.prepare('SELECT * FROM notion_connections').all<{
      id: string;
      bot_id: string;
      status: string;
      access_token_enc: string;
      refresh_token_enc: string | null;
    }>();
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ id: 'con_1', bot_id: 'bot-public', status: 'active' });
    expect(await decrypt(results[0]!.access_token_enc, db.env.ENCRYPTION_KEY)).toBe('access-public');
    expect(await decrypt(results[0]!.refresh_token_enc!, db.env.ENCRYPTION_KEY)).toBe('refresh-public');
    expect(
      await db.env.DB.prepare("SELECT connection_id FROM destinations WHERE id = 'dst_1'").first(
        'connection_id',
      ),
    ).toBe('con_1');
  });
  it('shows which destinations a connection affects and how to reconnect it', async () => {
    const headers = await webSession();
    let html = await (await app.request('/app/settings', { headers }, db.env)).text();
    expect(html).toContain('Used by Links');
    await db.env.DB.prepare("UPDATE notion_connections SET status = 'needs_reauth'").run();
    html = await (await app.request('/app/settings', { headers }, db.env)).text();
    expect(html).toContain('Saving to Links fails until you reconnect');
    expect(html).toContain('choose “Workspace” in Notion');
    expect(html).toContain('href="/app/notion/connect"');
  });
  it('flags a destination that lost database access and still lets it be managed', async () => {
    const headers = await webSession();
    const timestamp = new Date().toISOString();
    await db.env.DB.batch([
      db.env.DB.prepare(
        "INSERT INTO captures (id,user_id,url,normalized_url,tags_json,source,status,created_at) VALUES ('cap_1','usr_1','https://example.com','https://example.com','[]','api','failed',?)",
      ).bind(timestamp),
      db.env.DB.prepare(
        "INSERT INTO deliveries (id,capture_id,destination_id,status,last_status,last_error_code,created_at,updated_at) VALUES ('del_1','cap_1','dst_1','failed',404,'object_not_found',?,?)",
      ).bind(timestamp, timestamp),
    ]);
    const settings = await (await app.request('/app/settings', { headers }, db.env)).text();
    expect(settings).toContain('No access');
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(json({ object: 'error', code: 'object_not_found' }, 404)),
    );
    const page = await app.request('/app/destinations/dst_1', { headers }, db.env);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('can’t access “Links”');
    expect(html).toContain('/app/destinations/dst_1/delete');
    expect(html).not.toContain('Save mapping');
  });
  it('disconnects a workspace: revokes, removes its destinations and keeps capture history', async () => {
    const headers = await webSession();
    const timestamp = new Date().toISOString();
    await db.env.DB.batch([
      db.env.DB.prepare(
        "INSERT INTO captures (id,user_id,url,normalized_url,tags_json,source,status,created_at) VALUES ('cap_1','usr_1','https://example.com','https://example.com','[]','api','delivered',?)",
      ).bind(timestamp),
      db.env.DB.prepare(
        "INSERT INTO deliveries (id,capture_id,destination_id,status,created_at,updated_at) VALUES ('del_1','cap_1','dst_1','delivered',?,?)",
      ).bind(timestamp, timestamp),
    ]);
    const confirm = await (
      await app.request('/app/notion/connections/con_1/disconnect', { headers }, db.env)
    ).text();
    expect(confirm).toContain('These destinations will be removed');
    expect(confirm).toContain('Links');
    expect(await db.env.DB.prepare('SELECT COUNT(*) AS n FROM notion_connections').first('n')).toBe(1);
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json({}, 400));
    vi.stubGlobal('fetch', fetcher);
    const response = await app.request(
      '/app/notion/connections/con_1/disconnect',
      { method: 'POST', headers },
      db.env,
    );
    expect(response.headers.get('Location')).toBe('/app/settings');
    // Revoke is attempted with the decrypted token; its failure does not block disconnecting.
    expect(fetcher.mock.calls[0]![0]).toBe('https://api.notion.com/v1/oauth/revoke');
    expect(JSON.parse(String(fetcher.mock.calls[0]![1]!.body))).toEqual({ token: 'access-old' });
    expect(await db.env.DB.prepare('SELECT COUNT(*) AS n FROM notion_connections').first('n')).toBe(0);
    expect(await db.env.DB.prepare('SELECT COUNT(*) AS n FROM destinations').first('n')).toBe(0);
    expect(await db.env.DB.prepare('SELECT status FROM captures').first('status')).toBe('delivered');
    expect(
      await db.env.DB.prepare('SELECT destination_id FROM deliveries').first('destination_id'),
    ).toBeNull();
  });
  it('does not disconnect another account’s connection', async () => {
    const headers = await webSession();
    const timestamp = new Date().toISOString();
    await db.env.DB.batch([
      db.env.DB.prepare(
        "INSERT INTO users (id,auth_subject,created_at,updated_at) VALUES ('usr_2','user_bob',?,?)",
      ).bind(timestamp, timestamp),
      db.env.DB.prepare(
        "INSERT INTO notion_connections (id,user_id,workspace_id,bot_id,access_token_enc,status,created_at,updated_at) VALUES ('con_2','usr_2','w2','b2','x','active',?,?)",
      ).bind(timestamp, timestamp),
    ]);
    const fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetcher);
    expect(
      (await app.request('/app/notion/connections/con_2/disconnect', { method: 'POST', headers }, db.env))
        .status,
    ).toBe(404);
    expect(fetcher).not.toHaveBeenCalled();
    expect(await db.env.DB.prepare('SELECT COUNT(*) AS n FROM notion_connections').first('n')).toBe(2);
  });
  it('checks form origin and creates/revokes per-device keys without exposing hashes', async () => {
    const headers = await webSession();
    expect((await app.request('/app', { headers }, db.env)).status).toBe(200);
    const body = new URLSearchParams({ name: 'Browser' });
    expect(
      (
        await app.request(
          '/app/keys',
          { method: 'POST', headers: { ...headers, Origin: 'https://attacker.example' }, body },
          db.env,
        )
      ).status,
    ).toBe(403);
    const response = await app.request('/app/keys', { method: 'POST', headers, body }, db.env);
    expect(response.status).toBe(200);
    const html = await response.text();
    const key = html.match(/lr_[a-z2-7]{32}/)?.[0];
    expect(key).toBeTruthy();
    const saved = await db.env.DB.prepare('SELECT id,key_hash FROM api_keys').first<{
      id: string;
      key_hash: string;
    }>();
    expect(saved!.key_hash).not.toBe(key);
    expect(
      (await app.request('/api/v1/me', { headers: { Authorization: `Bearer ${key}` } }, db.env)).status,
    ).toBe(200);
    await app.request(`/app/keys/${saved!.id}/revoke`, { method: 'POST', headers }, db.env);
    expect(
      (await app.request('/api/v1/me', { headers: { Authorization: `Bearer ${key}` } }, db.env)).status,
    ).toBe(401);
  });
  it('adds destinations, validates mappings, changes default and keeps a default after deletion', async () => {
    const headers = await webSession();
    const { schema } = await import('./helpers');
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof fetch>()
        .mockImplementation(async (url) =>
          String(url).endsWith('/search') ? json({ results: [schema], has_more: false }) : json(schema),
        ),
    );
    const choices = await app.request('/app/destinations/new', { headers }, db.env);
    expect(choices.status).toBe(200);
    expect(await choices.text()).toContain('Links');
    const add = await app.request(
      '/app/destinations',
      {
        method: 'POST',
        headers,
        body: new URLSearchParams({ connectionId: 'con_1', dataSourceId: 'source-1' }),
      },
      db.env,
    );
    expect(add.status).toBe(302);
    const location = add.headers.get('Location')!,
      destinationId = location.split('/').pop()!;
    expect((await app.request(location, { headers }, db.env)).status).toBe(200);
    const invalid = await app.request(
      location,
      { method: 'POST', headers, body: new URLSearchParams({ name: 'Reading', title: 'Name', url: 'Done' }) },
      db.env,
    );
    expect(invalid.status).toBe(400);
    const save = await app.request(
      location,
      {
        method: 'POST',
        headers,
        body: new URLSearchParams({ name: 'Reading', title: 'Name', url: 'URL', tags: 'Tags' }),
      },
      db.env,
    );
    expect(save.status).toBe(302);
    expect((await app.request(`${location}/default`, { method: 'POST', headers }, db.env)).status).toBe(302);
    expect(await db.env.DB.prepare('SELECT id FROM destinations WHERE is_default = 1').first('id')).toBe(
      destinationId,
    );
    expect((await app.request(`${location}/delete`, { method: 'POST', headers }, db.env)).status).toBe(302);
    expect(await db.env.DB.prepare('SELECT id FROM destinations WHERE is_default = 1').first('id')).toBe(
      'dst_1',
    );
  });
  it('dev login verifies the internal token and creates a separate development identity', async () => {
    db.env.ALLOW_DEV_LOGIN = 'true';
    db.env.DEV_NOTION_TOKEN = 'internal-token';
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(json({ id: 'bot-dev', name: 'Dev bot', bot: { workspace_name: 'Dev workspace' } }));
    vi.stubGlobal('fetch', fetcher);
    const response = await app.request('/auth/dev', {}, db.env);
    expect(response.status).toBe(302);
    expect(fetcher.mock.calls[0]![0]).toBe('https://api.notion.com/v1/users/me');
    expect(await db.env.DB.prepare('SELECT auth_subject FROM users').first('auth_subject')).toBe(
      'dev:bot-dev',
    );
    expect(await db.env.DB.prepare('SELECT workspace_id FROM notion_connections').first('workspace_id')).toBe(
      'dev:bot-dev',
    );
  });
  it('does not resolve another user’s destination, and destination deletion preserves history', async () => {
    const headers = await webSession();
    await seedKey(db.env);
    expect(
      (await app.request('/api/v1/tags?destinationId=other-users-destination', { headers: bearer }, db.env))
        .status,
    ).toBe(404);
    await db.env.DB.prepare(
      "INSERT INTO captures (id,user_id,url,normalized_url,tags_json,source,status,created_at) VALUES ('cap_old','usr_1','https://example.com','https://example.com','[]','api','delivered',?)",
    )
      .bind(new Date().toISOString())
      .run();
    await db.env.DB.prepare(
      "INSERT INTO deliveries (id,capture_id,destination_id,status,created_at,updated_at) VALUES ('dlv_old','cap_old','dst_1','delivered',?,?)",
    )
      .bind(new Date().toISOString(), new Date().toISOString())
      .run();
    expect(
      (await app.request('/app/destinations/dst_1/delete', { method: 'POST', headers }, db.env)).status,
    ).toBe(302);
    expect(await db.env.DB.prepare('SELECT COUNT(*) AS n FROM captures').first('n')).toBe(1);
    expect(
      await db.env.DB.prepare('SELECT destination_id FROM deliveries').first('destination_id'),
    ).toBeNull();
  });
});

it('logs only the error name for an unhandled request failure', async () => {
  const logger = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    vi.spyOn(db.env.DB, 'prepare').mockImplementation(() => {
      throw new Error('private data');
    });
    const result = await app.request('/api/v1/me', { headers: bearer }, db.env);
    expect(result.status).toBe(500);
    expect(logger.mock.calls).toEqual([[{ event: 'unhandled_error', name: 'Error' }]]);
  } finally {
    logger.mockRestore();
  }
});

describe('rate limits', () => {
  const ip = { 'CF-Connecting-IP': '192.0.2.1' };
  it.each(['/auth/login', '/auth/callback', '/connect/extension', '/api/v1/device-auth/token', '/api/v1/me'])(
    'limits %s by IP',
    async (path) => {
      const limit = vi.fn().mockResolvedValue({ success: false });
      db.env.AUTH_LIMIT = { limit };
      const result = await app.request(
        path,
        { method: path.endsWith('token') ? 'POST' : 'GET', headers: ip },
        db.env,
      );
      expect(limit).toHaveBeenCalledWith({ key: ip['CF-Connecting-IP'] });
      expect(result.status).toBe(429);
      expect(result.headers.get('Retry-After')).toBe('60');
      if (path.startsWith('/api/'))
        expect(await result.json()).toMatchObject({ error: { code: 'rate_limited' } });
      else expect(await result.text()).toContain('Too many requests');
    },
  );
  it('charges failed bearer lookups to the IP and successful ones to neither IP nor write quota', async () => {
    const limit = vi.fn().mockResolvedValue({ success: false });
    db.env.AUTH_LIMIT = { limit };
    const request = () => app.request('/api/v1/me', { headers: { ...ip, ...bearer } }, db.env);
    expect((await request()).status).toBe(429);
    await seed(db.env);
    await seedKey(db.env);
    expect((await request()).status).toBe(200);
    expect(limit).toHaveBeenCalledOnce();
  });
  it.each([
    ['preview', 'PREVIEW_LIMIT'],
    ['captures', 'CAPTURE_LIMIT'],
  ] as const)('limits %s by authenticated user before processing the capture', async (path, binding) => {
    await seed(db.env);
    await seedKey(db.env);
    const limit = vi.fn().mockResolvedValue({ success: false });
    db.env[binding] = { limit };
    const result = await app.request('/api/v1/' + path, { method: 'POST', headers: bearer }, db.env);
    expect(limit).toHaveBeenCalledWith({ key: 'usr_1' });
    expect(result.status).toBe(429);
    expect(result.headers.get('Retry-After')).toBe('60');
    expect(await result.json()).toMatchObject({ error: { code: 'rate_limited' } });
  });
});
