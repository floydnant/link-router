import type { CaptureRequest, ClientMetadata } from '@link-router/shared';
import { extractMetadata } from './extract';
import { oembedUrl } from './providers';
import { httpUrl } from '../url';
export type Fetcher = typeof fetch;
const MAX_BYTES = 1_500_000;
export async function readLimited(response: Response, max = MAX_BYTES): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let result = '',
    bytes = 0;
  try {
    while (bytes < max) {
      const { value, done } = await reader.read();
      if (done) break;
      const slice = value.subarray(0, max - bytes);
      result += decoder.decode(slice, { stream: true });
      bytes += slice.length;
    }
    result += decoder.decode();
  } finally {
    await reader.cancel();
  }
  return result;
}
export async function fetchMetadata(url: string, fetcher: Fetcher = fetch): Promise<ClientMetadata> {
  let html: ClientMetadata = {},
    embed: ClientMetadata = {};
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetcher(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; LinkRouter/1.0; +https://github.com/topics/link-router)',
        Accept: 'text/html',
      },
    });
    if (response.ok && response.headers.get('content-type')?.toLowerCase().includes('text/html'))
      html = extractMetadata(response.url || url, await readLimited(response));
    else await response.body?.cancel();
  } catch {
    /* best effort */
  } finally {
    clearTimeout(timer);
  }
  if (!html.title) {
    try {
      const endpoint = oembedUrl(url);
      if (endpoint) {
        const response = await fetcher(endpoint, {
          signal: AbortSignal.timeout(8000),
          headers: { Accept: 'application/json' },
        });
        if (response.ok) {
          const data = JSON.parse(await readLimited(response, 100_000)) as Record<string, unknown>;
          embed = {
            title: typeof data.title === 'string' ? data.title : undefined,
            author: typeof data.author_name === 'string' ? data.author_name : undefined,
            siteName: typeof data.provider_name === 'string' ? data.provider_name : undefined,
            image: typeof data.thumbnail_url === 'string' ? httpUrl(data.thumbnail_url, url) : undefined,
          };
        } else await response.body?.cancel();
      }
    } catch {
      /* best effort */
    }
  }
  return mergeMetadata(embed, html);
}
export function mergeMetadata(...items: ClientMetadata[]): ClientMetadata {
  const merged: Record<string, string> = {};
  for (const item of items)
    for (const [key, value] of Object.entries(item))
      if (typeof value === 'string' && value.trim()) merged[key] = value.trim();
  return merged;
}
export async function resolveMetadata(
  request: CaptureRequest,
  fetcher: Fetcher = fetch,
): Promise<ClientMetadata> {
  let fetched: ClientMetadata = {};
  const client = request.metadata ?? {};
  if (!(client.title && (client.image || client.description) && client.favicon)) {
    try {
      fetched = await fetchMetadata(request.url, fetcher);
    } catch {
      /* URL-only capture still succeeds */
    }
  }
  const url = new URL(request.url);
  const fallback: ClientMetadata = {
    title: url.hostname + (url.pathname === '/' ? '' : url.pathname),
    favicon: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(url.hostname)}&sz=128`,
  };
  // .ico icons are unreliable in Notion; use Google's PNG conversion.
  if (fetched.favicon && /\.ico(?:\?|$)/i.test(fetched.favicon)) delete fetched.favicon;
  const result = mergeMetadata(fallback, fetched, client, request.title ? { title: request.title } : {});
  for (const field of ['image', 'favicon', 'canonicalUrl'] as const) {
    if (result[field] && !httpUrl(result[field])) delete result[field];
  }
  result.favicon ||= fallback.favicon;
  return result;
}
