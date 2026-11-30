import { afterEach, it, expect, vi } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { app } from '../src/index';
import { database, json, schema, seed, seedKey } from './helpers';

afterEach(() => vi.unstubAllGlobals());

it('renders the signed-in shell, captures and the unavailable signup state', async () => {
  const { env, sqlite } = database();
  try {
    await seed(env);
    await seedKey(env);
    const day = (n: number) => new Date(Date.UTC(2026, 10, 14 - n, 9 + n, 30)).toISOString();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO sessions (id,user_id,created_at,expires_at) VALUES ('ses_review','usr_1',?,?)",
      ).bind(new Date().toISOString(), new Date(Date.now() + 86400000).toISOString()),
      env.DB.prepare(
        "INSERT INTO destinations (id,user_id,connection_id,notion_data_source_id,notion_database_id,name,mapping_json,schema_json,schema_fetched_at,is_default,created_at,updated_at) VALUES ('dst_2','usr_1','con_1','source-2','db-2','Research reading — essays, papers and long-form references',?,?,?,0,?,?)",
      ).bind('{}', JSON.stringify(schema), day(0), day(0), day(0)),
      env.DB.prepare(
        "INSERT INTO api_keys (id,user_id,name,prefix,key_hash,created_at,last_used_at,revoked_at) VALUES ('key_2','usr_1','Old iPhone','lr_bbbbb','x',?,?,?)",
      ).bind(day(9), day(8), day(3)),
      env.DB.prepare("UPDATE api_keys SET name = 'Arc on MacBook', last_used_at = ? WHERE id = 'key_1'").bind(
        day(0),
      ),
    ]);
    const captures: [string, string | null, string, string, string | null][] = [
      [
        'https://www.example.com/articles/designing-for-a-quieter-web',
        'Designing for a quieter web',
        'delivered',
        'dst_1',
        null,
      ],
      [
        'https://shop.example.com/products/very-long-product-name-with-many-words-and-identifiers-12345?ref=campaign',
        'Ultra-light trail running shoe with a very long product name that keeps going, Size 42, Midnight Blue (2026 model)',
        'delivered',
        'dst_2',
        null,
      ],
      [
        'https://music.example.com/album/night-drive',
        null,
        'failed',
        'dst_1',
        'Notion rejected the page: the “Tags” property no longer exists. Update the destination mapping and save again.',
      ],
      ['https://news.example.com/2026/11/14/story', 'Morning briefing', 'pending', 'dst_1', null],
    ];
    for (const [index, [url, title, status, destination, error]] of captures.entries()) {
      await env.DB.batch([
        env.DB.prepare(
          'INSERT INTO captures (id,user_id,url,normalized_url,title,tags_json,source,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
        ).bind(`cap_${index}`, 'usr_1', url, url, title, '[]', 'extension', status, day(index)),
        env.DB.prepare(
          'INSERT INTO deliveries (id,capture_id,destination_id,status,external_url,error,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',
        ).bind(
          `del_${index}`,
          `cap_${index}`,
          destination,
          status,
          status === 'delivered' ? 'https://www.notion.so/example' : null,
          error,
          day(index),
          day(index),
        ),
      ]);
    }
    const headers = { Cookie: 'lr_session=ses_review' };
    const settingsPage = await app.request('/app/settings', { headers }, env);
    const html = await settingsPage.text();
    expect(settingsPage.status).toBe(200);
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('Main navigation');
    expect(html).toContain('Revoke Arc on MacBook');
    expect(html).not.toContain('&quot;');
    expect(html).not.toContain('&#39;');
    const capturesPage = await (await app.request('/app', { headers }, env)).text();
    expect(capturesPage).toContain('<a href="/app" aria-current="page">');
    expect(capturesPage).not.toContain('Overview');
    expect(capturesPage).toContain('data-status="failed"');
    expect(capturesPage).toContain('music.example.com');
    const landing = await app.request('/', {}, { ...env, WORKOS_CLIENT_ID: '', WORKOS_API_KEY: '' });
    const publicHtml = await landing.text();
    expect(publicHtml).toContain('Public signup is not available yet');
    expect(publicHtml).not.toContain('href="/auth/login"');
    expect(await (await app.request('/', {}, env)).text()).toContain('href="/auth/login"');
    if (process.env.UI_REVIEW_DIR) {
      const dir = process.env.UI_REVIEW_DIR;
      mkdirSync(dir, { recursive: true });
      // Destination pages refresh the Notion schema; serve the fixture instead of the network.
      vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(json(schema)));
      const pages: Record<string, string> = {
        settings: html,
        captures: capturesPage,
        landing: publicHtml,
        destination: await (await app.request('/app/destinations/dst_1', { headers }, env)).text(),
        extension: await (await app.request('/help/extension', {}, env)).text(),
        shortcuts: await (await app.request('/help/shortcuts', {}, env)).text(),
        privacy: await (await app.request('/privacy', {}, env)).text(),
        'not-found': await (await app.request('/missing', {}, env)).text(),
        error: await (await app.request('/app/destinations/missing', { headers }, env)).text(),
        // A key from the in-memory test database; it never reaches a real deployment.
        'new-key': await (
          await app.request(
            '/app/keys',
            {
              method: 'POST',
              headers: {
                ...headers,
                Origin: env.PUBLIC_URL,
                'Content-Type': 'application/x-www-form-urlencoded',
              },
              body: 'name=Arc+on+MacBook',
            },
            env,
          )
        ).text(),
      };
      for (const [name, page] of Object.entries(pages)) writeFileSync(`${dir}/${name}.html`, page);
    }
  } finally {
    sqlite.close();
  }
});
