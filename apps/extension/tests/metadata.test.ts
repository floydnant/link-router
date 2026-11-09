import articleHtml from './fixtures/article.html?raw';
import structuredHtml from './fixtures/structured.html?raw';
import { describe, expect, it } from 'vitest';
import { extractMetadata } from '../lib/metadata';

const fixture = (name: string) =>
  new DOMParser().parseFromString(name === 'article' ? articleHtml : structuredHtml, 'text/html');
const html = (head: string) =>
  new DOMParser().parseFromString(
    `<html><head><base href="https://example.com/path/page">${head}</head></html>`,
    'text/html',
  );

describe('live DOM metadata', () => {
  it('extracts social metadata, decodes entities, and resolves relative URLs', () => {
    expect(extractMetadata(fixture('article'))).toEqual({
      title: 'An idea & a better web',
      description: 'A thoughtful "article" about links.',
      siteName: 'The Journal',
      image: 'https://journal.example/images/cover.jpg',
      favicon: 'https://journal.example/apple.png',
      canonicalUrl: 'https://journal.example/essays/canonical',
      author: 'Ada Lovelace',
      publishedAt: '2026-11-01T09:30:00Z',
      ogType: 'article',
      lang: 'en-GB',
    });
  });
  it('handles JSON-LD arrays, @graph, image objects, authors, and malformed scripts', () => {
    expect(extractMetadata(fixture('structured'))).toEqual({
      title: 'The actual article',
      description: 'Structured summary',
      image: 'https://news.example/media/cover.webp',
      author: 'Anne, Ben',
      publishedAt: '2026-10-01',
      lang: 'de',
    });
  });
  it('falls back to Twitter and standard HTML metadata', () => {
    expect(
      extractMetadata(
        html(
          '<title>Document</title><meta name="twitter:title" content="Tweet"><meta name="twitter:image:src" content="/photo.jpg"><meta name="description" content="Summary"><meta name="author" content="Person">',
        ),
      ),
    ).toMatchObject({
      title: 'Tweet',
      image: 'https://example.com/photo.jpg',
      description: 'Summary',
      author: 'Person',
    });
    expect(extractMetadata(html('<title>  Plain   &amp; simple </title>')).title).toBe('Plain & simple');
  });
  it('picks the largest PNG before an arbitrary icon, and SVG before PNG', () => {
    const links =
      '<link rel="icon" href="/fallback.ico"><link rel="icon" sizes="32x32" href="/small.png"><link rel="icon" sizes="256x256" href="/large.png">';
    expect(extractMetadata(html(links)).favicon).toBe('https://example.com/large.png');
    expect(
      extractMetadata(html(`${links}<link rel="icon" type="image/svg+xml" href="/vector">`)).favicon,
    ).toBe('https://example.com/vector');
  });
  it('rejects unsafe image/icon/canonical URLs and uses valid fallbacks', () => {
    expect(
      extractMetadata(
        html(
          '<meta property="og:image" content="data:image/png,no"><meta name="twitter:image" content="//cdn.example/cover.png"><link rel="canonical" href="javascript:bad"><meta property="og:url" content="/safe"><link rel="icon" href="file:///tmp/icon">',
        ),
      ),
    ).toMatchObject({ image: 'https://cdn.example/cover.png', canonicalUrl: 'https://example.com/safe' });
    expect(extractMetadata(html('<link rel="icon" href="file:///tmp/icon">')).favicon).toBeUndefined();
  });
  it('ignores blank metadata and never throws on a broken document', () => {
    expect(
      extractMetadata(html('<title>Fallback</title><meta property="og:title" content="  ">')).title,
    ).toBe('Fallback');
    expect(
      extractMetadata({
        querySelectorAll() {
          throw new Error('unreadable');
        },
      } as unknown as Document),
    ).toEqual({});
  });
  it('runs after function serialization with no imported helpers or closures', () => {
    document.head.innerHTML = fixture('article').head.innerHTML;
    document.documentElement.lang = 'en-GB';
    const injected = new Function(`return (${extractMetadata.toString()})();`);
    expect(injected()).toEqual(extractMetadata(document));
    expect(injected().title).toBe('An idea & a better web');
  });
});
