import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker, { app } from '../src/index';
import { capture } from '../src/capture';
import { nextAttemptAt } from '../src/delivery';
import { NotionError } from '../src/notion';
import { retryDeliveries } from '../src/retries';
import { database, json, seed } from './helpers';

const input = {
  url: 'https://private.example/item',
  title: 'Edited title',
  metadata: {
    title: 'Original title',
    description: 'Private description',
    favicon: 'https://private.example/icon',
  },
  note: 'Private note',
  tags: ['reading'],
  source: 'extension',
};
const page = { id: 'page-1', url: 'https://notion.so/page-1' };
const query = 'https://api.notion.com/v1/data_sources/source-1/query';
const empty = () => json({ results: [], has_more: false, next_cursor: null });
const timestamp = new Date('2026-12-01T10:00:00Z');

describe('delivery retry policy', () => {
  afterEach(() => vi.useRealTimers());
  it.each([400, 401, 403, 404, 409])('stops on upstream %i', (status) => {
    expect(nextAttemptAt(new NotionError(status, 'notion_error', 'failed'), 1)).toBeNull();
  });
  it('backs off exponentially, honors a longer upstream delay and caps delays and attempts', () => {
    vi.useFakeTimers().setSystemTime(timestamp);
    const transient = new NotionError(503, 'service_unavailable', 'failed');
    expect(nextAttemptAt(transient, 1)).toBe('2026-12-01T10:05:00.000Z');
    expect(nextAttemptAt(transient, 3)).toBe('2026-12-01T10:20:00.000Z');
    expect(nextAttemptAt(new NotionError(429, 'rate_limited', 'failed', 7 * 3600000), 2)).toBe(
      '2026-12-01T16:00:00.000Z',
    );
    expect(nextAttemptAt(transient, 5)).toBeNull();
    expect(nextAttemptAt(new Error('bug'), 1)).toBeNull();
  });
});

describe('scheduled delivery with SQLite', () => {
  let db: ReturnType<typeof database>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(timestamp);
    db = database();
    await seed(db.env);
  });
  afterEach(() => {
    db.sqlite.close();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  const delivery = () => db.sqlite.prepare('SELECT * FROM deliveries').get()!;
  const captureRow = () => db.sqlite.prepare('SELECT * FROM captures').get()!;
  async function enqueue() {
    await expect(
      capture(
        db.env,
        'usr_1',
        input,
        vi.fn<typeof fetch>().mockRejectedValue(new DOMException('private upstream detail', 'AbortError')),
      ),
    ).rejects.toMatchObject({ status: 502, captureId: expect.stringMatching(/^cap_/) });
    expect(delivery()).toMatchObject({
      attempts: 1,
      retryable: 1,
      last_status: null,
      last_error_code: 'network_error',
      next_attempt_at: '2026-12-01T10:05:00.000Z',
    });
    vi.setSystemTime(new Date('2026-12-01T10:05:00Z'));
  }
  it('rebuilds the original page from storage and updates both existing rows', async () => {
    await enqueue();
    const before = delivery();
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(empty()).mockResolvedValueOnce(json(page));
    vi.stubGlobal('fetch', fetcher);
    await worker.scheduled({} as ScheduledController, db.env);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([query, 'https://api.notion.com/v1/pages']);
    expect(JSON.parse(String(fetcher.mock.calls[0]![1]!.body))).toEqual({
      filter: { property: 'URL', url: { equals: input.url } },
    });
    const body = JSON.parse(String(fetcher.mock.calls[1]![1]!.body));
    expect(body.properties).toMatchObject({
      Name: { title: [{ text: { content: input.title } }] },
      Tags: { multi_select: [{ name: 'reading' }] },
      Source: { rich_text: [{ text: { content: 'extension' } }] },
    });
    expect(body.children.at(-1)).toMatchObject({ quote: { rich_text: [{ text: { content: input.note } }] } });
    expect(delivery()).toMatchObject({
      id: before.id,
      status: 'delivered',
      attempts: 2,
      retryable: 0,
      next_attempt_at: null,
      error: null,
      external_id: page.id,
    });
    expect(captureRow()).toMatchObject({ id: before.capture_id, status: 'delivered' });
  });
  it('reuses a live page and only claims a due delivery once across overlapping runs', async () => {
    await enqueue();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        json({ results: [{ ...page, in_trash: true }], has_more: true, next_cursor: 'after-trash' }),
      )
      .mockResolvedValueOnce(json({ results: [page] }));
    await Promise.all([retryDeliveries(db.env, fetcher), retryDeliveries(db.env, fetcher)]);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([query, query]);
    expect(JSON.parse(String(fetcher.mock.calls[1]![1]!.body))).toMatchObject({
      start_cursor: 'after-trash',
    });
    expect(delivery()).toMatchObject({ status: 'delivered', attempts: 2, external_url: page.url });
  });
  it('defers a second upstream rate limit and skips the row until due', async () => {
    await enqueue();
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(json({}, 429, { 'Retry-After': '3600' }));
    await retryDeliveries(db.env, fetcher);
    await retryDeliveries(db.env, fetcher);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(delivery()).toMatchObject({
      retryable: 1,
      attempts: 2,
      last_status: 429,
      next_attempt_at: '2026-12-01T11:05:00.000Z',
    });
  });
  it('records a permanent failure and drops its retry time', async () => {
    await enqueue();
    const logger = vi.spyOn(console, 'log').mockImplementation(() => {});
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(json({ code: input.url, message: input.note }, 403));
    await retryDeliveries(db.env, fetcher);
    const row = delivery();
    expect(row).toMatchObject({
      status: 'failed',
      retryable: 0,
      next_attempt_at: null,
      attempts: 2,
      last_status: 403,
      last_error_code: 'notion_error',
    });
    expect(logger.mock.calls.map(([value]) => value)).toEqual([
      {
        event: 'delivery_failed',
        captureId: row.capture_id,
        deliveryId: row.id,
        notionStatus: 403,
        errorCode: 'notion_error',
        retryable: false,
      },
      {
        event: 'delivery_retry',
        captureId: row.capture_id,
        deliveryId: row.id,
        attempts: 2,
        outcome: 'failed',
      },
    ]);
  });
  it('stops on the fifth total attempt', async () => {
    await enqueue();
    db.sqlite.exec('UPDATE deliveries SET attempts = 4');
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json({}, 503));
    await retryDeliveries(db.env, fetcher);
    await retryDeliveries(db.env, fetcher);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(delivery()).toMatchObject({
      attempts: 5,
      status: 'failed',
      retryable: 0,
      next_attempt_at: null,
      last_status: 503,
    });
  });
  it.each(['deleted', 'missing URL mapping', 'reauthorization'])(
    'stops safely when the destination needs attention (%s)',
    async (mode) => {
      await enqueue();
      if (mode === 'deleted') db.sqlite.exec('DELETE FROM destinations');
      if (mode === 'missing URL mapping')
        db.sqlite.exec("UPDATE destinations SET mapping_json = json_set(mapping_json, '$.url', null)");
      if (mode === 'reauthorization') db.sqlite.exec("UPDATE notion_connections SET status = 'needs_reauth'");
      const fetcher = vi.fn<typeof fetch>();
      await retryDeliveries(db.env, fetcher);
      expect(fetcher).not.toHaveBeenCalled();
      expect(delivery()).toMatchObject({ retryable: 0, status: 'failed', next_attempt_at: null });
    },
  );
  it('bounds a run to twenty due deliveries and leaves the rest available', async () => {
    await enqueue();
    db.sqlite.exec(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i < 20)
      INSERT INTO deliveries (id, capture_id, destination_id, status, attempts, retryable, next_attempt_at, created_at, updated_at)
      SELECT 'other_' || i, capture_id, destination_id, status, attempts, retryable, next_attempt_at, created_at, updated_at
      FROM deliveries CROSS JOIN n`);
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => json({ results: [page] }));
    await retryDeliveries(db.env, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(20);
    expect(db.sqlite.prepare('SELECT count(*) AS n FROM deliveries WHERE retryable = 1').get()).toEqual({
      n: 1,
    });
  });
  it('shows retry eligibility in capture history', async () => {
    await enqueue();
    db.sqlite.exec(
      "INSERT INTO sessions(id,user_id,created_at,expires_at) VALUES('ses_retry','usr_1','2026','2027')",
    );
    const history = async () =>
      (await app.request('/app', { headers: { Cookie: 'lr_session=ses_retry' } }, db.env)).text();
    expect(await history()).toContain('Retrying at or after 1 Dec 2026, 10:05 UTC');
    await retryDeliveries(db.env, vi.fn<typeof fetch>().mockResolvedValue(json({}, 404)));
    expect(await history()).toContain('Will not retry');
  });
});
