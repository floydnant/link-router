import { tracing } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { capture } from '../src/capture';
import { database, json, seed } from './helpers';

interface RecordedSpan {
  name: string;
  attributes: Record<string, boolean | number | string>;
  status?: TracingSpanStatus;
}
const spans: RecordedSpan[] = [];
const open: ReturnType<typeof database>[] = [];

beforeEach(() => {
  spans.length = 0;
  vi.spyOn(tracing, 'enterSpan').mockImplementation((name, callback, ...args) => {
    const recorded: RecordedSpan = { name, attributes: {} };
    spans.push(recorded);
    const span = {
      isTraced: true,
      setAttribute(key: string, value: boolean | number | string) {
        recorded.attributes[key] = value;
        return this;
      },
      setStatus(status: TracingSpanStatus) {
        recorded.status = status;
        return this;
      },
    } as unknown as Span;
    return callback(span, ...args);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const db of open.splice(0)) db.sqlite.close();
});

describe('capture tracing', () => {
  it('delivers through all four phases while recording only content-free attributes', async () => {
    const db = database();
    open.push(db);
    await seed(db.env);
    db.env.MEDIA = { put: vi.fn().mockResolvedValue(undefined) } as unknown as R2Bucket;
    const image = 'https://example.com/image.jpg?private=secret';
    const html = `<title>Private café</title><meta property="og:image" content="${image}">`;
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 1]);
    const fetcher = vi.fn<typeof fetch>(async (url) =>
      String(url) === image
        ? new Response(bytes, { headers: { 'Content-Type': 'image/jpeg' } })
        : json({ id: 'page-1', url: 'https://notion.so/page-1' }),
    );

    const result = await capture(
      db.env,
      'usr_1',
      { url: 'https://example.com/private', html, source: 'private-device', note: 'Private note' },
      fetcher,
    );
    expect(result).toMatchObject({ status: 'delivered', title: 'Private café' });
    expect(db.env.MEDIA.put).toHaveBeenCalledOnce();
    expect(spans).toEqual([
      {
        name: 'metadata.resolve',
        attributes: { 'metadata.input': 'html', 'metadata.remote_fetch': false },
      },
      {
        name: 'metadata.extract',
        attributes: { 'html.bytes': Buffer.byteLength(html), 'metadata.fields': expect.any(Number) },
      },
      { name: 'media.store', attributes: { 'media.outcome': 'stored', 'media.bytes': bytes.length } },
      {
        name: 'notion.deliver',
        attributes: { 'delivery.retry': false, 'delivery.attempts': 1 },
      },
    ]);
  });

  it('marks a failed delivery span and preserves the recorded capture failure', async () => {
    const db = database();
    open.push(db);
    await seed(db.env);
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(json({ code: 'restricted_resource', message: 'Private upstream response' }, 403));
    await expect(
      capture(
        db.env,
        'usr_1',
        {
          url: 'https://example.com/private',
          metadata: {
            title: 'Private title',
            description: 'Private text',
            favicon: 'https://example.com/i.png',
          },
        },
        fetcher,
      ),
    ).rejects.toMatchObject({ code: 'upstream_error' });
    expect(await db.env.DB.prepare('SELECT status FROM captures').first('status')).toBe('failed');
    expect(spans.find((span) => span.name === 'notion.deliver')).toEqual({
      name: 'notion.deliver',
      attributes: { 'delivery.retry': false, 'delivery.attempts': 1 },
      status: { code: 'error' },
    });
    expect(JSON.stringify(spans)).not.toContain('Private');
  });
});
