import { tracing } from 'cloudflare:workers';
import { Buffer } from 'node:buffer';
import metascraper from 'metascraper';
import { load } from 'cheerio';
import amazon from 'metascraper-amazon';
import author from 'metascraper-author';
import date from 'metascraper-date';
import description from 'metascraper-description';
import image from 'metascraper-image';
import lang from 'metascraper-lang';
import logo from 'metascraper-logo';
import favicon from 'metascraper-logo-favicon';
import publisher from 'metascraper-publisher';
import title from 'metascraper-title';
import urlRule from 'metascraper-url';
import type { ClientMetadata } from '@link-router/shared';
import { httpUrl } from '../url';

// One extractor for fetched HTML, browser DOM snapshots and Shortcut responses.
// Amazon-specific rules precede generic rules so we get its product image/title.
const scrape = metascraper([
  amazon(),
  author(),
  date(),
  description(),
  image(),
  lang(),
  logo(),
  favicon({
    favicon: false,
    google: false,
    rootFavicon: false,
    // Use the library's declared-icon candidates without probing URLs or guessing icons.
    pickFn: (sizes) => sizes.sort((a, b) => b.size.priority - a.size.priority)[0]?.url,
  }),
  publisher(),
  title(),
  urlRule(),
  { ogType: ({ htmlDom }) => htmlDom('meta[property="og:type"]').attr('content') },
]);

export async function extractMetadata(url: string, html: string): Promise<ClientMetadata> {
  return tracing.enterSpan('metadata.extract', async (span) => {
    if (span.isTraced) span.setAttribute('html.bytes', Buffer.byteLength(html, 'utf8'));
    try {
      if (!httpUrl(url)) return {};
      const htmlDom = load(html, { baseURI: url });
      // Metascraper flattens a root @graph, but not @graph entries inside a root array.
      // Normalize that representation; the library still owns field extraction.
      htmlDom('script[type="application/ld+json"]').each((_, element) => {
        try {
          const value: unknown = JSON.parse(htmlDom(element).text());
          if (Array.isArray(value)) {
            const flattened = value.flatMap((node) =>
              node && typeof node === 'object' && Array.isArray(node['@graph']) ? node['@graph'] : [node],
            );
            htmlDom(element).text(JSON.stringify(flattened));
          }
        } catch {
          /* Malformed JSON-LD is handled by the library's fallback rules. */
        }
      });
      const data = await scrape({ url, htmlDom, validateUrl: false });
      const result: ClientMetadata = {
        title: data.title,
        description: data.description,
        image: data.image && httpUrl(data.image, url),
        favicon: data.logo && httpUrl(data.logo, url),
        siteName: data.publisher,
        canonicalUrl: data.url && httpUrl(data.url, url),
        author: data.author,
        publishedAt: data.date,
        lang: data.lang,
        ogType: data.ogType,
      };
      const metadata = Object.fromEntries(
        Object.entries(result).filter(([, value]) => typeof value === 'string' && value.trim()),
      );
      span.setAttribute('metadata.fields', Object.keys(metadata).length);
      return metadata;
    } catch {
      span.setStatus({ code: 'error' });
      // Malformed markup must not prevent a URL-only capture.
      return {};
    }
  });
}
