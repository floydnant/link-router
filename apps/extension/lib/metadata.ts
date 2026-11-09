import type { ClientMetadata } from '@link-router/shared';

/**
 * Also passed directly to scripting.executeScript. Keep EVERY helper inside this
 * function: the browser serializes it without module imports or outer closures.
 * The optional Document makes the exact injected implementation unit-testable.
 */
export function extractMetadata(doc: Document = document): ClientMetadata {
  try {
    const text = (value: unknown): string | undefined => {
      if (typeof value !== 'string') return undefined;
      const trimmed = value.replace(/\s+/g, ' ').trim();
      return trimmed || undefined;
    };
    const base = doc.baseURI;
    const absolute = (value: unknown): string | undefined => {
      const candidate = text(value);
      if (!candidate) return undefined;
      try {
        const url = new URL(candidate, base);
        return /^https?:$/.test(url.protocol) ? url.href : undefined;
      } catch {
        return undefined;
      }
    };
    const meta = (name: string): string | undefined => {
      const node = Array.from(doc.querySelectorAll('meta')).find(
        (element) =>
          (element.getAttribute('property') ?? element.getAttribute('name'))?.toLowerCase() === name,
      );
      return text(node?.getAttribute('content'));
    };
    const records: Record<string, unknown>[] = [];
    const visit = (value: unknown): void => {
      if (Array.isArray(value)) {
        value.forEach(visit);
        return;
      }
      if (!value || typeof value !== 'object') return;
      const item = value as Record<string, unknown>;
      records.push(item);
      if (item['@graph']) visit(item['@graph']);
    };
    for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        visit(JSON.parse(script.textContent ?? ''));
      } catch {
        /* Ignore broken structured data. */
      }
    }
    // Prefer the article over a WebSite/Breadcrumb record earlier in an @graph.
    records.sort((a, b) => {
      const isArticle = (v: Record<string, unknown>) =>
        /article|posting|videoobject/i.test(String(v['@type'] ?? ''));
      return Number(isArticle(b)) - Number(isArticle(a));
    });
    const ldText = (key: string): string | undefined => records.map((item) => text(item[key])).find(Boolean);
    const imageValue = (value: unknown): string | undefined => {
      if (Array.isArray(value)) return value.map(imageValue).find(Boolean);
      if (value && typeof value === 'object') {
        const item = value as Record<string, unknown>;
        return absolute(item.url) ?? absolute(item.contentUrl);
      }
      return absolute(value);
    };
    const authorValue = (value: unknown): string | undefined => {
      if (Array.isArray(value)) return value.map(authorValue).filter(Boolean).join(', ') || undefined;
      if (value && typeof value === 'object') return text((value as Record<string, unknown>).name);
      return text(value);
    };
    const links = Array.from(doc.querySelectorAll('link[rel]'));
    const rels = (element: Element) => (element.getAttribute('rel') ?? '').toLowerCase().split(/\s+/);
    const icons = links
      .flatMap((link) => {
        const rel = rels(link);
        const url = absolute(link.getAttribute('href'));
        if (!url || !rel.some((r) => r === 'icon' || r.startsWith('apple-touch-icon'))) return [];
        const apple = rel.some((r) => r.startsWith('apple-touch-icon'));
        const vector = /svg/i.test(link.getAttribute('type') ?? '') || /\.svg(?:[?#]|$)/i.test(url);
        const preferred =
          vector || /png/i.test(link.getAttribute('type') ?? '') || /\.png(?:[?#]|$)/i.test(url);
        const sizes = link.getAttribute('sizes') ?? '';
        const size =
          vector || sizes === 'any'
            ? 100_000
            : Math.max(0, ...Array.from(sizes.matchAll(/(\d+)x(\d+)/g), (m) => Number(m[1]) * Number(m[2])));
        return [{ url, rank: apple ? 2 : preferred ? 1 : 0, size }];
      })
      .sort((a, b) => b.rank - a.rank || b.size - a.size);
    const canonical = links.find((link) => rels(link).includes('canonical'));
    const result: ClientMetadata = {
      title:
        meta('og:title') ?? meta('twitter:title') ?? ldText('headline') ?? text(doc.title) ?? ldText('name'),
      description:
        meta('og:description') ?? meta('twitter:description') ?? meta('description') ?? ldText('description'),
      siteName: meta('og:site_name'),
      image:
        absolute(meta('og:image')) ??
        absolute(meta('og:image:url')) ??
        absolute(meta('twitter:image')) ??
        absolute(meta('twitter:image:src')) ??
        records.map((item) => imageValue(item.image)).find(Boolean),
      // No /favicon.ico guess: the server has a better fallback (Notion renders .ico poorly).
      favicon: icons[0]?.url,
      canonicalUrl: absolute(canonical?.getAttribute('href')) ?? absolute(meta('og:url')),
      author:
        meta('article:author') ??
        meta('author') ??
        records.map((item) => authorValue(item.author)).find(Boolean),
      publishedAt: meta('article:published_time') ?? ldText('datePublished'),
      ogType: meta('og:type'),
      lang: text(doc.documentElement.lang),
    };
    return Object.fromEntries(Object.entries(result).filter(([, value]) => value !== undefined));
  } catch {
    return {};
  }
}
