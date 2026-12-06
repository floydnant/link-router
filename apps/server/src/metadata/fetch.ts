import { tracing } from 'cloudflare:workers';
import type { CaptureRequest, ClientMetadata } from '@link-router/shared';
import { MAX_HTML_BYTES, shortTitle } from '@link-router/shared';
import { extractMetadata } from './extract';
import { oembedRequest } from './providers';
import { httpUrl } from '../url';
export type Fetcher = typeof fetch;

const MAX_BYTES = MAX_HTML_BYTES;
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
// An honest bot UA: most sites serve their link-preview tags to crawlers.
export const USER_AGENT = 'Mozilla/5.0 (compatible; link-router/1.0)';

// Some bot checks return HTTP 200. None of their preview fields describe the saved link.
function contentMetadata(metadata: ClientMetadata): ClientMetadata {
  return /^(client challenge|just a moment[.!…]*|attention required!?\s*(?:\|\s*cloudflare)?|checking your browser[.!…]*|verify you are human)$/i.test(
    metadata.title?.trim() ?? '',
  )
    ? {}
    : metadata;
}

async function fetchHtmlMetadata(url: string, fetcher: Fetcher): Promise<ClientMetadata> {
  try {
    const response = await fetcher(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(8000),
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
    });
    if (response.ok && response.headers.get('content-type')?.toLowerCase().includes('text/html')) {
      return contentMetadata(await extractMetadata(response.url || url, await readLimited(response)));
    }
    await response.body?.cancel();
  } catch {
    /* best effort */
  }
  return {};
}

async function fetchOembedMetadata(url: string, fetcher: Fetcher): Promise<ClientMetadata> {
  const endpoint = oembedRequest(url);
  if (!endpoint) return {};
  try {
    const response = await fetcher(endpoint.url, {
      signal: AbortSignal.timeout(8000),
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      await response.body?.cancel();
      return {};
    }
    const data = JSON.parse(await readLimited(response, 100_000)) as Record<string, unknown>;
    const str = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
    const author = str(data.author_name);
    const caption = endpoint.captionTitle ? str(data.title) : undefined;
    return {
      // Match the page's own "<author> on <site>: “<caption>”" title; the caption is the description.
      title: endpoint.captionTitle
        ? author && `${author} on ${str(data.provider_name) ?? 'Instagram'}${caption ? `: “${caption}”` : ''}`
        : str(data.title),
      description: caption,
      author,
      siteName: str(data.provider_name),
      image: str(data.thumbnail_url) && httpUrl(str(data.thumbnail_url)!, url),
    };
  } catch {
    return {};
  }
}

/**
 * HTML and oEmbed run in parallel. For oEmbed providers (YouTube, Spotify, …) the oEmbed
 * answer wins: their HTML is often a consent wall or bot page when fetched from a datacenter.
 */
export async function fetchMetadata(url: string, fetcher: Fetcher = fetch): Promise<ClientMetadata> {
  const [html, embed] = await Promise.all([
    fetchHtmlMetadata(url, fetcher),
    fetchOembedMetadata(url, fetcher),
  ]);
  return mergeMetadata(html, embed);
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
  return tracing.enterSpan('metadata.resolve', async (span) => {
    span.setAttribute('metadata.input', request.html ? 'html' : request.metadata ? 'client' : 'url');
    span.setAttribute('metadata.remote_fetch', false);
    let fetched: ClientMetadata = {};
    // Device fetches can succeed when a site blocks requests from cloud datacenters.
    // Parse the submitted HTML against the saved URL; never execute its scripts.
    const shared = request.html ? contentMetadata(await extractMetadata(request.url, request.html)) : {};
    const client = mergeMetadata(shared, contentMetadata(request.metadata ?? {}));
    // A usable client page is authoritative; do not refetch it from another session.
    if (
      !(request.html && (shared.title || shared.image || shared.description)) &&
      !(client.title && (client.image || client.description) && client.favicon)
    ) {
      span.setAttribute('metadata.remote_fetch', true);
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
    const page = mergeMetadata(fallback, fetched, client);
    const result = mergeMetadata(page, request.title ? { title: request.title } : {});
    // Keep the page's full title; a preview already carries it, otherwise this is it.
    result.originalTitle = page.originalTitle ?? page.title;
    // An edited title is kept as typed; extracted ones (often whole captions) are shortened.
    if (!request.title && result.title) result.title = shortTitle(result.title);
    for (const field of ['image', 'favicon', 'canonicalUrl'] as const) {
      if (result[field] && !httpUrl(result[field])) delete result[field];
    }
    // .ico icons are unreliable in Notion; use Google's PNG conversion instead.
    if (!result.favicon || /\.ico(?:[?#]|$)/i.test(result.favicon)) result.favicon = fallback.favicon;
    return result;
  });
}
