import { describe, expect, it, vi } from 'vitest';
import { NotionClient, NOTION_VERSION, clientFor, exchangeToken } from '../src/notion';
import { database, seed, KEY, json } from './helpers';
import { decrypt } from '../src/crypto';
import type { Connection } from '../src/types';
describe('Notion client', () => {
  it('reports transport and malformed JSON failures as typed upstream errors', async () => {
    await expect(
      new NotionClient('token', {
        fetcher: vi.fn<typeof fetch>().mockRejectedValue(new Error('offline')),
      }).page('p'),
    ).rejects.toMatchObject({ status: 502, code: 'network_error' });
    await expect(
      new NotionClient('token', {
        fetcher: vi.fn<typeof fetch>().mockResolvedValue(new Response('bad JSON')),
      }).page('p'),
    ).rejects.toMatchObject({ status: 502, code: 'invalid_response' });
  });
  it('paginates data sources with the required API version and search filter', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({ results: [{ id: 'one' }], has_more: true, next_cursor: 'next' }))
      .mockResolvedValueOnce(json({ results: [{ id: 'two' }], has_more: false, next_cursor: null }));
    expect(await new NotionClient('token', { fetcher }).listDataSources()).toEqual([
      { id: 'one' },
      { id: 'two' },
    ]);
    expect(fetcher.mock.calls[0]![1]!.headers).toMatchObject({
      'Notion-Version': NOTION_VERSION,
      Authorization: 'Bearer token',
    });
    expect(JSON.parse(String(fetcher.mock.calls[0]![1]!.body))).toMatchObject({
      filter: { property: 'object', value: 'data_source' },
    });
    expect(JSON.parse(String(fetcher.mock.calls[1]![1]!.body))).toHaveProperty('start_cursor', 'next');
  });
  it('respects Retry-After once and surfaces a subsequent rate limit', async () => {
    const sleep = vi.fn<(ms: number) => Promise<void>>().mockResolvedValue();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({}, 429, { 'Retry-After': '2' }))
      .mockResolvedValueOnce(json({ id: 'ok' }));
    expect(await new NotionClient('token', { fetcher, sleep }).page('p')).toHaveProperty('id', 'ok');
    expect(sleep).toHaveBeenCalledWith(2000);
    const limited = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => json({ code: 'rate_limited' }, 429, { 'Retry-After': '0' }));
    await expect(new NotionClient('token', { fetcher: limited, sleep }).page('p')).rejects.toMatchObject({
      status: 429,
    });
    expect(limited).toHaveBeenCalledTimes(2);
  });
  it('refreshes on 401 only once, then marks needs_reauth', async () => {
    const refresh = vi.fn<() => Promise<string>>().mockResolvedValue('new-token');
    const needsReauth = vi.fn<() => Promise<void>>().mockResolvedValue();
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => json({}, 401));
    await expect(
      new NotionClient('token', { fetcher, refresh, needsReauth }).page('p'),
    ).rejects.toMatchObject({ status: 401 });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenCalledOnce();
    expect(needsReauth).toHaveBeenCalledOnce();
  });
  it('propagates a temporary OAuth refresh failure without marking the connection for reauthorization', async () => {
    const { env, sqlite } = database();
    try {
      await seed(env, true);
      const connection = (await env.DB.prepare('SELECT * FROM notion_connections').first<Connection>())!;
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(json({}, 401))
        .mockResolvedValueOnce(json({}, 503, { 'Retry-After': '120' }));
      await expect((await clientFor(env, connection, fetcher)).page('page')).rejects.toMatchObject({
        status: 503,
        retryAfterMs: 120000,
      });
      expect(await env.DB.prepare('SELECT status FROM notion_connections').first('status')).toBe('active');
    } finally {
      sqlite.close();
    }
  });
  it('keeps the current refresh token when Notion does not rotate it', async () => {
    const { env, sqlite } = database();
    try {
      await seed(env, true);
      const connection = (await env.DB.prepare('SELECT * FROM notion_connections').first<Connection>())!;
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(json({}, 401))
        .mockResolvedValueOnce(json({ access_token: 'access-new', refresh_token: null }))
        .mockResolvedValueOnce(json({ id: 'page', url: 'https://notion.so/page' }));
      expect(await (await clientFor(env, connection, fetcher)).page('page')).toHaveProperty('id', 'page');
      const saved = (await env.DB.prepare('SELECT * FROM notion_connections').first<Connection>())!;
      expect(saved.status).toBe('active');
      expect(await decrypt(saved.access_token_enc, KEY)).toBe('access-new');
      expect(await decrypt(saved.refresh_token_enc!, KEY)).toBe('refresh-old');
    } finally {
      sqlite.close();
    }
  });
  it('stores both rotated tokens encrypted in D1', async () => {
    const { env, sqlite } = database();
    try {
      await seed(env, true);
      const connection = (await env.DB.prepare('SELECT * FROM notion_connections').first<Connection>())!;
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(json({}, 401))
        .mockResolvedValueOnce(json({ access_token: 'access-new', refresh_token: 'refresh-new' }))
        .mockResolvedValueOnce(json({ id: 'page', url: 'https://notion.so/page' }));
      expect(await (await clientFor(env, connection, fetcher)).page('page')).toHaveProperty('id', 'page');
      expect(JSON.parse(String(fetcher.mock.calls[1]![1]!.body))).toEqual({
        grant_type: 'refresh_token',
        refresh_token: 'refresh-old',
      });
      expect(fetcher.mock.calls[2]![1]!.headers).toHaveProperty('Authorization', 'Bearer access-new');
      const saved = (await env.DB.prepare('SELECT * FROM notion_connections').first<Connection>())!;
      expect(await decrypt(saved.access_token_enc, KEY)).toBe('access-new');
      expect(await decrypt(saved.refresh_token_enc!, KEY)).toBe('refresh-new');
    } finally {
      sqlite.close();
    }
  });
  it('exchanges OAuth codes with HTTP Basic and redirect URI', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json({ access_token: 'token' }));
    await exchangeToken(
      { NOTION_CLIENT_ID: 'id', NOTION_CLIENT_SECRET: 'secret' },
      {
        grant_type: 'authorization_code',
        code: 'code',
        redirect_uri: 'https://router.example/auth/notion/callback',
      },
      fetcher,
    );
    expect(fetcher.mock.calls[0]![1]!.headers).toHaveProperty('Authorization', `Basic ${btoa('id:secret')}`);
    expect(JSON.parse(String(fetcher.mock.calls[0]![1]!.body))).toHaveProperty(
      'redirect_uri',
      'https://router.example/auth/notion/callback',
    );
  });
});
