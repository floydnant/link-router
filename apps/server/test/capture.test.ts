import { afterEach, describe, expect, it, vi } from 'vitest';
import { capture } from '../src/capture';
import { database, seed, schema, json } from './helpers';
const complete = {
  title: 'A useful repo',
  description: 'Repo description',
  favicon: 'https://example.com/icon.png',
  image: 'https://example.com/cover.jpg',
  siteName: 'GitHub',
};
const page = { id: 'page-1', url: 'https://notion.so/page-1', in_trash: false };
const open: ReturnType<typeof database>[] = [];
afterEach(() => {
  for (const db of open.splice(0)) db.sqlite.close();
});
async function setup(refresh = false) {
  const db = database();
  open.push(db);
  await seed(db.env, refresh);
  return db;
}
describe('capture delivery with real SQLite queries and mocked fetch', () => {
  it('creates a page with icon, top image, linked preview, note, tags, and mapped properties', async () => {
    const { env } = await setup();
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json(page));
    const response = await capture(
      env,
      'usr_1',
      {
        url: 'https://github.com/org/repo?utm_source=share',
        metadata: complete,
        tags: ['typescript', 'new, tag'],
        note: 'Remember this',
        source: 'extension',
      },
      fetcher,
    );
    expect(response).toMatchObject({
      status: 'delivered',
      duplicate: false,
      pageUrl: page.url,
      url: 'https://github.com/org/repo',
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(String(fetcher.mock.calls[0]![1]!.body));
    expect(payload).toMatchObject({
      parent: { type: 'data_source_id', data_source_id: 'source-1' },
      icon: { external: { url: complete.favicon } },
      properties: {
        Name: { title: [{ text: { content: complete.title } }] },
        URL: { url: 'https://github.com/org/repo' },
        Description: { rich_text: [{ text: { content: complete.description } }] },
        Tags: { multi_select: [{ name: 'TypeScript' }, { name: 'new tag' }] },
        Site: { select: { name: 'GitHub' } },
        Type: { select: { name: 'Repo' } },
        Source: { rich_text: [{ text: { content: 'extension' } }] },
      },
      children: [
        { type: 'image', image: { external: { url: complete.image } } },
        {
          type: 'paragraph',
          paragraph: {
            rich_text: [{ text: { content: complete.title, link: { url: 'https://github.com/org/repo' } } }],
          },
        },
        { type: 'paragraph', paragraph: { rich_text: [{ text: { content: complete.description } }] } },
        { type: 'quote', quote: { rich_text: [{ text: { content: 'Remember this' } }] } },
      ],
    });
    expect(await env.DB.prepare('SELECT status FROM captures').first('status')).toBe('delivered');
    expect(await env.DB.prepare('SELECT attempts FROM deliveries').first('attempts')).toBe(1);
  });
  it('verifies duplicates in Notion and records a new capture with duplicate_of', async () => {
    const { env } = await setup();
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => json(page));
    const first = await capture(
      env,
      'usr_1',
      { url: 'https://example.com/a/?utm_source=one', metadata: complete },
      fetcher,
    );
    const response = await capture(
      env,
      'usr_1',
      { url: 'https://example.com/a#part', metadata: complete },
      fetcher,
    );
    expect(response).toMatchObject({ duplicate: true, pageUrl: page.url });
    expect(response.id).not.toBe(first.id);
    expect(fetcher.mock.calls[1]![0]).toBe('https://api.notion.com/v1/pages/page-1');
    expect(
      await env.DB.prepare('SELECT duplicate_of FROM deliveries WHERE capture_id = ?')
        .bind(response.id)
        .first('duplicate_of'),
    ).toMatch(/^dlv_/);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM captures').first('n')).toBe(2);
  });
  it.each(['trashed', 'missing', 'allowDuplicate'])(
    'creates a new page for %s instead of reusing a duplicate',
    async (mode) => {
      const { env } = await setup();
      await capture(
        env,
        'usr_1',
        { url: 'https://example.com/a', metadata: complete },
        vi.fn<typeof fetch>().mockResolvedValue(json(page)),
      );
      const fetcher = vi.fn<typeof fetch>();
      if (mode !== 'allowDuplicate')
        fetcher.mockResolvedValueOnce(
          mode === 'trashed' ? json({ ...page, in_trash: true }) : json({ code: 'object_not_found' }, 404),
        );
      fetcher.mockResolvedValueOnce(json({ id: 'page-2', url: 'https://notion.so/page-2' }));
      expect(
        await capture(
          env,
          'usr_1',
          { url: 'https://example.com/a', metadata: complete, allowDuplicate: mode === 'allowDuplicate' },
          fetcher,
        ),
      ).toMatchObject({ duplicate: false, pageUrl: 'https://notion.so/page-2' });
      expect(fetcher).toHaveBeenCalledTimes(mode === 'allowDuplicate' ? 1 : 2);
    },
  );
  it('still saves when metadata fetch fails', async () => {
    const { env } = await setup();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error('metadata blocked'))
      .mockResolvedValueOnce(json(page));
    expect(await capture(env, 'usr_1', { url: 'https://example.com/path' }, fetcher)).toMatchObject({
      status: 'delivered',
      title: 'example.com/path',
    });
    const payload = JSON.parse(String(fetcher.mock.calls[1]![1]!.body));
    expect(payload.icon.external.url).toContain('google.com/s2/favicons');
  });
  it('refreshes Notion 401 once during capture and persists rotated credentials', async () => {
    const { env } = await setup(true);
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({}, 401))
      .mockResolvedValueOnce(json({ access_token: 'new-access', refresh_token: 'new-refresh' }))
      .mockResolvedValueOnce(json(page));
    expect(
      await capture(env, 'usr_1', { url: 'https://example.com', metadata: complete }, fetcher),
    ).toHaveProperty('status', 'delivered');
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher.mock.calls[2]![1]!.headers).toHaveProperty('Authorization', 'Bearer new-access');
  });
  it('records a failed delivery and needs_reauth when refreshed credentials also fail', async () => {
    const { env } = await setup(true);
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({}, 401))
      .mockResolvedValueOnce(json({ access_token: 'new-access', refresh_token: 'new-refresh' }))
      .mockResolvedValueOnce(json({}, 401));
    await expect(
      capture(env, 'usr_1', { url: 'https://example.com', metadata: complete }, fetcher),
    ).rejects.toMatchObject({
      status: 502,
      code: 'upstream_error',
      captureId: expect.stringMatching(/^cap_/),
    });
    expect(await env.DB.prepare('SELECT status FROM captures').first('status')).toBe('failed');
    expect(await env.DB.prepare('SELECT error FROM deliveries').first('error')).toContain('Reconnect');
    expect(await env.DB.prepare('SELECT status FROM notion_connections').first('status')).toBe(
      'needs_reauth',
    );
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it('explains lost database access and records it on the delivery', async () => {
    const { env } = await setup();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(json({ object: 'error', code: 'object_not_found', message: 'untrusted' }, 404));
    await expect(
      capture(env, 'usr_1', { url: 'https://example.com', metadata: complete }, fetcher),
    ).rejects.toMatchObject({ status: 502, message: expect.stringContaining('can’t access “Links”') });
    const delivery = await env.DB.prepare(
      'SELECT last_status, last_error_code, retryable, error FROM deliveries',
    ).first<{ last_status: number; last_error_code: string; retryable: number; error: string }>();
    expect(delivery).toMatchObject({ last_status: 404, last_error_code: 'object_not_found', retryable: 0 });
    expect(delivery!.error).toContain('Connections');
    expect(delivery!.error).not.toContain('untrusted');
    expect(await env.DB.prepare('SELECT status FROM notion_connections').first('status')).toBe('active');
  });
  it('refreshes a stale schema on validation error and drops invalid property mappings', async () => {
    const { env } = await setup();
    const changed = structuredClone(schema);
    delete changed.properties.Description;
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({ code: 'validation_error' }, 400))
      .mockResolvedValueOnce(json(changed))
      .mockResolvedValueOnce(json(page));
    expect(
      await capture(env, 'usr_1', { url: 'https://example.com', metadata: complete }, fetcher),
    ).toHaveProperty('status', 'delivered');
    const payload = JSON.parse(String(fetcher.mock.calls[2]![1]!.body));
    expect(payload.properties).not.toHaveProperty('Description');
    expect(await env.DB.prepare('SELECT attempts FROM deliveries').first('attempts')).toBe(2);
  });
  it('does not fetch page metadata for a duplicate and returns the earlier title', async () => {
    const { env } = await setup();
    await capture(
      env,
      'usr_1',
      { url: 'https://example.com/a', metadata: complete },
      vi.fn<typeof fetch>().mockResolvedValue(json(page)),
    );
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json(page));
    const response = await capture(env, 'usr_1', { url: 'https://example.com/a' }, fetcher);
    expect(response).toMatchObject({ duplicate: true, title: complete.title });
    expect(fetcher).toHaveBeenCalledOnce(); // only the Notion page lookup
  });
  it('retries a validation error without the external icon and image block', async () => {
    const { env } = await setup();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({ code: 'validation_error' }, 400))
      .mockResolvedValueOnce(json(schema))
      .mockResolvedValueOnce(json(page));
    await capture(env, 'usr_1', { url: 'https://example.com', metadata: complete }, fetcher);
    const retry = JSON.parse(String(fetcher.mock.calls[2]![1]!.body));
    expect(retry).not.toHaveProperty('icon');
    expect(retry).not.toHaveProperty('cover');
    expect(retry.children.some((block: { type: string }) => block.type === 'image')).toBe(false);
    expect(retry.children[0].paragraph.rich_text[0].text.link.url).toBe('https://example.com/');
    expect(retry.properties.Name.title[0].text.content).toBe(complete.title);
  });
  it('records unexpected errors as failed and rethrows them unchanged (500, not upstream)', async () => {
    const { env } = await setup();
    await env.DB.prepare("UPDATE destinations SET mapping_json = 'not json'").run();
    await expect(
      capture(env, 'usr_1', { url: 'https://example.com', metadata: complete }, vi.fn<typeof fetch>()),
    ).rejects.toBeInstanceOf(SyntaxError);
    expect(await env.DB.prepare('SELECT status FROM captures').first('status')).toBe('failed');
  });
  it('records failure when no destination exists and does not call Notion', async () => {
    const { env } = await setup();
    await env.DB.prepare('DELETE FROM destinations').run();
    const fetcher = vi.fn<typeof fetch>();
    await expect(capture(env, 'usr_1', { url: 'https://example.com' }, fetcher)).rejects.toMatchObject({
      code: 'no_destination',
    });
    expect(fetcher).not.toHaveBeenCalled();
    expect(await env.DB.prepare('SELECT status FROM captures').first('status')).toBe('failed');
  });
});
