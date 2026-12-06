import { tracing } from 'cloudflare:workers';
import type { Context } from 'hono';
import type { AppEnv, Bindings } from './types';
import type { Fetcher } from './metadata/fetch';
import { USER_AGENT } from './metadata/fetch';
import { httpUrl } from './url';

// Raster types only: an SVG served from this origin could run script next to the session cookie.
const TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
};
const CONTENT_TYPES = Object.fromEntries(Object.entries(TYPES).map(([type, ext]) => [ext, type]));
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const NAME = /^([0-9a-f]{64})\.(jpg|png|webp|gif|avif)$/;

async function readBytes(response: Response, max: number): Promise<Uint8Array<ArrayBuffer> | undefined> {
  if (!response.body) return;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) return;
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
  const bytes = new Uint8Array(new ArrayBuffer(size));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

/**
 * Copies a preview image into R2 so captures keep it after signed CDN URLs (such as
 * Instagram's) expire, independent of the delivery destination. Objects are named by
 * their SHA-256, so the public URL is unguessable and repeated saves share one object.
 * Best effort: returns undefined when storage is unavailable or the image is unusable.
 */
export async function storeImage(
  env: Pick<Bindings, 'MEDIA' | 'PUBLIC_URL'>,
  imageUrl: string,
  fetcher: Fetcher = fetch,
): Promise<string | undefined> {
  return tracing.enterSpan('media.store', async (span) => {
    span.setAttribute('media.outcome', 'skipped');
    if (!env.MEDIA || !httpUrl(imageUrl)) return;
    const base = env.PUBLIC_URL.replace(/\/+$/, '');
    if (imageUrl.startsWith(`${base}/media/`)) {
      span.setAttribute('media.outcome', 'existing');
      return imageUrl;
    }
    try {
      const response = await fetcher(imageUrl, {
        redirect: 'follow',
        signal: AbortSignal.timeout(8000),
        headers: { 'User-Agent': USER_AGENT, Accept: 'image/*' },
      });
      const type = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
      const ext = TYPES[type];
      if (!response.ok || !ext || Number(response.headers.get('content-length') ?? 0) > MAX_IMAGE_BYTES) {
        span.setAttribute('media.outcome', 'rejected');
        await response.body?.cancel();
        return;
      }
      const bytes = await readBytes(response, MAX_IMAGE_BYTES);
      if (!bytes?.length) {
        span.setAttribute('media.outcome', 'rejected');
        return;
      }
      span.setAttribute('media.bytes', bytes.length);
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      const name = `${[...digest].map((b) => b.toString(16).padStart(2, '0')).join('')}.${ext}`;
      await env.MEDIA.put(`img/${name}`, bytes, { httpMetadata: { contentType: type } });
      span.setAttribute('media.outcome', 'stored');
      return `${base}/media/${name}`;
    } catch {
      span.setAttribute('media.outcome', 'failed');
      span.setStatus({ code: 'error' });
      return;
    }
  });
}

/** GET /media/:name serves stored images publicly; destinations such as Notion load them by URL. */
export async function serveMedia(c: Context<AppEnv>) {
  const match = NAME.exec(c.req.param('name') ?? '');
  const object = match && (await c.env.MEDIA?.get(`img/${match[0]}`));
  if (!match || !object) return c.text('Not found', 404);
  // The type comes from the validated extension, never from stored or upstream metadata.
  c.header('Content-Type', CONTENT_TYPES[match[2]!]!);
  c.header('Cache-Control', 'public, max-age=31536000, immutable');
  c.header('Content-Security-Policy', "default-src 'none'; sandbox");
  c.header('Cross-Origin-Resource-Policy', 'cross-origin');
  c.header('ETag', object.httpEtag);
  return c.body(object.body);
}
