import { Parser } from 'htmlparser2';
import { decodeHTML } from 'entities';
import type { ClientMetadata } from '@link-router/shared';
import { httpUrl } from '../url';

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? decodeHTML(value).replace(/\s+/g, ' ').trim() : undefined;
function image(value: unknown): string | undefined {
  if (typeof value === 'string') return text(value);
  if (Array.isArray(value)) return value.map(image).find(Boolean);
  if (value && typeof value === 'object')
    return image((value as Record<string, unknown>).url ?? (value as Record<string, unknown>).contentUrl);
}
function author(value: unknown): string | undefined {
  if (Array.isArray(value)) return value.map(author).filter(Boolean).join(', ') || undefined;
  return value && typeof value === 'object' ? text((value as Record<string, unknown>).name) : text(value);
}
/** Pure parser: malformed markup/JSON-LD never prevents a URL-only capture. */
export function extractMetadata(url: string, html: string): ClientMetadata {
  try {
    const meta: Record<string, string> = {};
    let title = '',
      inTitle = false,
      script = '',
      inJson = false,
      lang: string | undefined,
      canonical: string | undefined;
    const json: unknown[] = [];
    const icons: { href: string; priority: number; size: number }[] = [];
    const parser = new Parser(
      {
        onopentag(name, attrs) {
          if (name === 'html') lang = text(attrs.lang);
          if (name === 'title') inTitle = true;
          if (name === 'meta') {
            const key = (attrs.property || attrs.name)?.toLowerCase();
            if (key && attrs.content && !meta[key]) meta[key] = text(attrs.content) ?? '';
          }
          if (name === 'link' && attrs.href) {
            const rel = (attrs.rel ?? '').toLowerCase().split(/\s+/);
            if (rel.includes('canonical')) canonical = httpUrl(attrs.href, url);
            if (
              rel.includes('apple-touch-icon') ||
              rel.includes('apple-touch-icon-precomposed') ||
              rel.includes('icon')
            ) {
              const href = httpUrl(attrs.href, url);
              const priority = rel.some((r) => r.startsWith('apple-touch-icon'))
                ? 3
                : /png|svg/i.test(attrs.type ?? '') || /\.(png|svg)(\?|$)/i.test(attrs.href)
                  ? 2
                  : 1;
              const size =
                attrs.sizes === 'any'
                  ? 100000
                  : Math.max(0, ...(attrs.sizes?.match(/\d+/g) ?? []).map(Number));
              if (href) icons.push({ href, priority, size });
            }
          }
          if (name === 'script' && attrs.type?.toLowerCase() === 'application/ld+json') {
            inJson = true;
            script = '';
          }
        },
        ontext(value) {
          if (inTitle) title += value;
          if (inJson) script += value;
        },
        onclosetag(name) {
          if (name === 'title') inTitle = false;
          if (name === 'script' && inJson) {
            try {
              json.push(JSON.parse(script));
            } catch {
              /* ignore invalid JSON-LD */
            }
            inJson = false;
          }
        },
      },
      { decodeEntities: true },
    );
    parser.end(html);
    const ld: ClientMetadata = {};
    function visit(value: unknown, depth = 0) {
      if (depth > 12 || !value || typeof value !== 'object') return;
      if (Array.isArray(value)) {
        for (const item of value) visit(item, depth + 1);
        return;
      }
      const node = value as Record<string, unknown>;
      // Prefer the actual content node over an Organization/WebSite in @graph.
      if (node['@graph']) visit(node['@graph'], depth + 1);
      const kind = String(node['@type'] ?? '');
      if (!/^(Organization|Person|WebSite|BreadcrumbList)$/i.test(kind)) {
        ld.title ??= text(node.headline) ?? text(node.name);
        ld.description ??= text(node.description);
        ld.image ??= image(node.image);
        ld.author ??= author(node.author);
        ld.publishedAt ??= text(node.datePublished);
      }
      if (node.mainEntity) visit(node.mainEntity, depth + 1);
    }
    for (const node of json) visit(node);
    icons.sort((a, b) => b.priority - a.priority || b.size - a.size);
    const result: ClientMetadata = {
      title: meta['og:title'] || meta['twitter:title'] || text(title) || ld.title,
      description:
        meta['og:description'] || meta['twitter:description'] || meta.description || ld.description,
      siteName: meta['og:site_name'],
      image: httpUrl(
        meta['og:image'] || meta['twitter:image'] || meta['twitter:image:src'] || ld.image || '',
        url,
      ),
      favicon: icons[0]?.href || httpUrl('/favicon.ico', url),
      canonicalUrl: canonical || httpUrl(meta['og:url'] || '', url),
      author: meta['article:author'] || meta.author || ld.author,
      publishedAt: meta['article:published_time'] || ld.publishedAt,
      ogType: meta['og:type'],
      lang,
    };
    // Empty URLs must not resolve to the page itself.
    if (!meta['og:image'] && !meta['twitter:image'] && !meta['twitter:image:src'] && !ld.image)
      delete result.image;
    if (!canonical && !meta['og:url']) delete result.canonicalUrl;
    return Object.fromEntries(Object.entries(result).filter(([, v]) => v !== undefined));
  } catch {
    return {};
  }
}
