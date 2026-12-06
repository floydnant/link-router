import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/index';
import { capture } from '../src/capture';
import { storeImage } from '../src/media';
import { instagramPostUrl } from '../src/metadata/providers';
import { fetchMetadata } from '../src/metadata/fetch';
import { captureSchema } from '../src/validation';
import { MAX_HTML_BYTES } from '@link-router/shared';
import { apiKey, database, json, seed, seedKey } from './helpers';

const post = 'https://www.instagram.com/p/DQji-dPjEP7/?img_index=7&hvrq=ZGh';
const caption = 'Día de muertos soundscapes 💀\n\nNearly 2 hours of wax';
const thumbnail = 'https://scontent.cdninstagram.com/v/t51/572651514_n.jpg?oe=6B18AF6D';
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const oembed = {
  title: caption,
  author_name: 't_qui_la_',
  provider_name: 'Instagram',
  thumbnail_url: thumbnail,
};

function bucket() {
  const objects = new Map<string, { bytes: Uint8Array<ArrayBuffer>; type?: string }>();
  const media = {
    async put(key: string, bytes: Uint8Array, options?: { httpMetadata?: { contentType?: string } }) {
      objects.set(key, { bytes: new Uint8Array(bytes), type: options?.httpMetadata?.contentType });
    },
    async get(key: string) {
      const object = objects.get(key);
      return object && { body: new Blob([object.bytes]).stream(), httpEtag: '"etag"' };
    },
  } as unknown as R2Bucket;
  return { objects, media };
}

/** Instagram as a Cloudflare Worker sees it: page requests are rate limited, oEmbed works. */
function instagram(notion?: (init?: RequestInit) => Response) {
  return vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    if (url.startsWith('https://www.instagram.com/api/v1/oembed/')) return json(oembed);
    if (url.startsWith('https://www.instagram.com/')) return new Response('', { status: 429 });
    if (url === thumbnail) return new Response(jpeg, { headers: { 'Content-Type': 'image/jpeg' } });
    if (url.startsWith('https://api.notion.com/') && notion) return notion(init);
    throw new Error(`Unexpected fetch ${url}`);
  });
}

const open: ReturnType<typeof database>[] = [];
afterEach(() => {
  vi.unstubAllGlobals();
  for (const db of open.splice(0)) db.sqlite.close();
});

describe('Instagram previews', () => {
  it('finds the canonical post URL for posts, reels and author-prefixed share links', () => {
    expect(instagramPostUrl(post)).toBe('https://www.instagram.com/p/DQji-dPjEP7/');
    expect(instagramPostUrl('https://instagram.com/reels/Dgf07_JRL3s')).toBe(
      'https://www.instagram.com/reel/Dgf07_JRL3s/',
    );
    expect(instagramPostUrl('https://www.instagram.com/t_qui_la_/p/DQji-dPjEP7/')).toBe(
      'https://www.instagram.com/p/DQji-dPjEP7/',
    );
    expect(instagramPostUrl('https://www.instagram.com/t_qui_la_/')).toBeUndefined();
    expect(instagramPostUrl('https://example.com/p/DQji-dPjEP7/')).toBeUndefined();
  });

  it('uses the oEmbed caption when the post page is blocked', async () => {
    const fetcher = instagram();
    const result = await fetchMetadata(post, fetcher);
    expect(result).toEqual({
      title: `t_qui_la_ on Instagram: “${caption}”`,
      description: caption,
      author: 't_qui_la_',
      siteName: 'Instagram',
      image: thumbnail,
    });
    const endpoint = new URL(String(fetcher.mock.calls.find(([u]) => String(u).includes('oembed'))![0]));
    expect(endpoint.searchParams.get('url')).toBe(post);
  });

  it('saves a durable image copy, an embed of the post and the caption to Notion', async () => {
    const db = database();
    open.push(db);
    await seed(db.env);
    const { objects, media } = bucket();
    db.env.MEDIA = media;
    const fetcher = instagram(() => json({ id: 'page-1', url: 'https://notion.so/page-1' }));
    await capture(db.env, 'usr_1', { url: post, source: 'shortcut' }, fetcher);

    const [key] = [...objects.keys()];
    expect(key).toMatch(/^img\/[0-9a-f]{64}\.jpg$/);
    expect(objects.get(key!)).toMatchObject({ bytes: jpeg, type: 'image/jpeg' });
    const stored = `http://localhost:8787/media/${key!.slice(4)}`;

    const create = fetcher.mock.calls.find(([u]) => String(u) === 'https://api.notion.com/v1/pages')!;
    const payload = JSON.parse(String(create[1]!.body));
    expect(payload.children.map((block: { type: string }) => block.type)).toEqual([
      'image',
      'paragraph',
      'embed',
      'paragraph',
    ]);
    expect(payload.children[0].image.external.url).toBe(stored);
    expect(payload.children[2].embed.url).toBe('https://www.instagram.com/p/DQji-dPjEP7/');
    expect(payload.children[3].paragraph.rich_text[0].text.content).toBe(caption);
    const saved = await db.env.DB.prepare('SELECT metadata_json FROM captures').first<string>(
      'metadata_json',
    );
    expect(JSON.parse(saved!)).toMatchObject({ image: stored, description: caption });

    const served = await app.request(`/media/${key!.slice(4)}`, {}, db.env);
    expect(served.status).toBe(200);
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(jpeg);
    expect(served.headers.get('Content-Type')).toBe('image/jpeg');
    expect(served.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
    expect(served.headers.get('Content-Security-Policy')).toContain('sandbox');
    for (const name of [`${'0'.repeat(64)}.jpg`, `${key!.slice(4, 68)}.svg`, 'x.jpg'])
      expect((await app.request(`/media/${name}`, {}, db.env)).status).toBe(404);
  });

  it('keeps the original URL for unsafe, oversized or unavailable images', async () => {
    const { objects, media } = bucket();
    const env = { MEDIA: media, PUBLIC_URL: 'https://lr.example' };
    const respond = (body: BodyInit, headers: Record<string, string>, status = 200) =>
      vi.fn<typeof fetch>().mockResolvedValue(new Response(body, { status, headers }));
    const svg = respond('<svg onload="alert(1)"/>', { 'Content-Type': 'image/svg+xml' });
    expect(await storeImage(env, 'https://cdn.example/a.svg', svg)).toBeUndefined();
    const huge = respond(new Uint8Array(11 * 1024 * 1024), { 'Content-Type': 'image/png' });
    expect(await storeImage(env, 'https://cdn.example/a.png', huge)).toBeUndefined();
    const missing = respond('', { 'Content-Type': 'image/png' }, 404);
    expect(await storeImage(env, 'https://cdn.example/b.png', missing)).toBeUndefined();
    expect(objects.size).toBe(0);
    const unused = vi.fn<typeof fetch>();
    expect(await storeImage({ PUBLIC_URL: 'https://lr.example' }, 'https://cdn.example/c.png', unused)).toBe(
      undefined,
    );
    expect(await storeImage(env, `https://lr.example/media/${'a'.repeat(64)}.png`, unused)).toBe(
      `https://lr.example/media/${'a'.repeat(64)}.png`,
    );
    expect(unused).not.toHaveBeenCalled();
  });
});

describe('base64 device HTML from Shortcuts', () => {
  const html =
    '<html><head><title>Café “post”</title><meta property="og:description" content="Ünïcode"></head>';
  const encode = (value: string) => Buffer.from(value, 'utf8').toString('base64');

  it('decodes raw UTF-8 bytes, tolerates line breaks and takes precedence over html', () => {
    const wrapped = encode(html).replace(/(.{76})/g, '$1\r\n');
    const result = captureSchema.parse({ url: post, html: 'rendered text', htmlBase64: wrapped });
    expect(result.html).toBe(html);
    expect(result).not.toHaveProperty('htmlBase64');
  });

  it('rejects invalid or oversized base64', () => {
    for (const htmlBase64 of ['not base64!', 'A', 'AA=', 'AAAA=', 'A===']) {
      expect(captureSchema.safeParse({ url: post, htmlBase64 }).success).toBe(false);
    }
    const big = Buffer.alloc(MAX_HTML_BYTES + 1, 'a').toString('base64');
    expect(captureSchema.safeParse({ url: post, htmlBase64: big }).success).toBe(false);
    const max = Buffer.alloc(MAX_HTML_BYTES, 'a').toString('base64');
    expect(captureSchema.safeParse({ url: post, htmlBase64: max }).success).toBe(true);
  });

  it('extracts the device page from a form capture and logs only its shape', async () => {
    const db = database();
    open.push(db);
    await seed(db.env);
    await seedKey(db.env);
    const notion = vi.fn<typeof fetch>(async () => json({ id: 'page-1', url: 'https://notion.so/p' }));
    vi.stubGlobal('fetch', notion);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const body = (url: string) =>
      new URLSearchParams({ url, htmlBase64: encode(html.repeat(3)), source: 'shortcut' }).toString();
    const capture = (url: string, raw: string) =>
      app.request(
        '/api/v1/captures',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: raw,
        },
        db.env,
      );
    expect(encode(html.repeat(3))).toContain('+');
    // A client that leaves "+" unescaped must not corrupt the page: it decodes as a space.
    const unescaped = await capture(
      'https://example.com/a',
      body('https://example.com/a').replaceAll('%2B', '+'),
    );
    expect(await unescaped.json()).toMatchObject({ title: 'Café “post”' });
    const ok = await capture('https://example.com/b', body('https://example.com/b'));
    expect(ok.status).toBe(201);
    expect(await ok.json()).toMatchObject({ title: 'Café “post”' });
    expect(log).toHaveBeenCalledWith({
      event: 'device_html',
      source: 'shortcut',
      encoding: 'base64',
      bytes: Buffer.byteLength(html) * 3,
      hasMeta: true,
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain('Ünïcode');
  });
});
