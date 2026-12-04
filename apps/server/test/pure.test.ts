import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { normalizeUrl, cleanUrl } from '../src/url';
import { extractMetadata } from '../src/metadata/extract';
import { inferType, siteName } from '../src/infer-type';
import { autoMap, buildPagePayload, normalizeTags, validMapping } from '../src/mapping';
import type { Mapping } from '../src/mapping';
import { encrypt, decrypt, newApiKey, hash } from '../src/crypto';
import { KEY, schema } from './helpers';
import { MAX_TITLE_CHARS, shortTitle } from '@link-router/shared';
describe('URL normalization', () => {
  it('normalizes dedupe keys while keeping original path and fragment for Notion', () => {
    const input = 'HTTPS://WWW.Example.COM/Story/?z=2&utm_source=share&a=1&fbclid=abc#section';
    expect(normalizeUrl(input)).toBe('https://www.example.com/Story?a=1&z=2');
    expect(cleanUrl(input)).toBe('https://www.example.com/Story/?z=2&a=1#section');
  });
  it.each([
    ['https://youtu.be/id?si=secret&t=30', 'https://youtu.be/id?t=30'],
    ['https://open.spotify.com/track/1?si=secret', 'https://open.spotify.com/track/1'],
    ['https://x.com/user/status/1?s=20&t=abc&q=yes', 'https://x.com/user/status/1?q=yes'],
    ['https://example.com/?si=important&s=keep&t=keep', 'https://example.com/?s=keep&si=important&t=keep'],
    ['https://notyoutube.com/path?si=keep', 'https://notyoutube.com/path?si=keep'],
    [
      'https://www.instagram.com/p/DQji-dPjEP7/?img_index=7&hvrq=ZG',
      'https://www.instagram.com/p/DQji-dPjEP7',
    ],
    ['https://www.instagram.com/reel/Dgf07_JRL3s/?igsh=MXBr', 'https://www.instagram.com/reel/Dgf07_JRL3s'],
    ['https://notinstagram.com/p/a?img_index=1', 'https://notinstagram.com/p/a?img_index=1'],
  ])('handles platform tracking: %s', (input, expected) => expect(normalizeUrl(input)).toBe(expected));
});
describe('Metascraper HTML extraction', () => {
  it('extracts Amazon product images from the body and Bandcamp album previews', async () => {
    const amazon = await extractMetadata(
      'https://www.amazon.de/dp/B0DZ6STPBC',
      readFileSync(new URL('./fixtures/amazon-product.html', import.meta.url), 'utf8'),
    );
    expect(amazon).toMatchObject({
      title: 'Bicycle light set',
      image: 'https://m.media-amazon.com/images/I/6194zW4PozL._AC_SL1500_.jpg',
    });
    const bandcamp = await extractMetadata(
      'https://wastedpotentiallabel.bandcamp.com/album/end-of-days',
      readFileSync(new URL('./fixtures/bandcamp-album.html', import.meta.url), 'utf8'),
    );
    expect(bandcamp).toMatchObject({
      title: 'End of Days, by Glen S',
      image: 'https://f4.bcbits.com/img/a0216401134_5.jpg',
    });
  });
  it('handles social metadata and relative URLs', async () => {
    const result = await extractMetadata(
      'https://example.com/posts/article',
      readFileSync(new URL('./fixtures/article.html', import.meta.url), 'utf8'),
    );
    expect(result).toMatchObject({
      title: 'A & B: Open Graph',
      description: 'An “excellent” article — with details.',
      image: 'https://example.com/images/cover.jpg',
      canonicalUrl: 'https://example.com/posts/canonical',
      ogType: 'article',
    });
    expect(result.favicon).toMatch(/^https:\/\/example.com\//);
  });
  it('handles structured data and malformed JSON', async () => {
    const result = await extractMetadata(
      'https://example.com/posts/article',
      readFileSync(new URL('./fixtures/structured.html', import.meta.url), 'utf8'),
    );
    expect(result).toMatchObject({
      title: 'Research & discovery',
      description: 'A useful summary',
      image: 'https://example.com/hero.png',
    });
  });
  it('rejects unsafe media and handles invalid input without failing capture', async () => {
    const result = await extractMetadata(
      'https://example.com/',
      '<title>A &amp; B</title><meta name="twitter:title" content="Tweet"><meta name="twitter:image" content="data:image/png;base64,xx">',
    );
    expect(result.title).toBe('Tweet');
    expect(result.image).toBeUndefined();
    expect(
      (
        await extractMetadata(
          'https://example.com/',
          '<meta property="og:image" content="javascript:alert(1)">',
        )
      ).image,
    ).toBeUndefined();
    expect(await extractMetadata('not a url', '<broken')).toEqual({});
  });
});
describe('type and site inference', () => {
  it.each([
    ['https://m.youtube.com/watch?v=1', 'Video'],
    ['https://artist.bandcamp.com/track/a', 'Music'],
    ['https://github.com/org/repo', 'Repo'],
    ['https://bsky.app/profile/a', 'Post'],
    ['https://arxiv.org/abs/123', 'Paper'],
    ['https://example.com/a.PDF', 'Paper'],
    ['https://notgithub.com', 'Link'],
  ])('%s → %s', (url, type) => expect(inferType(url, {})).toBe(type));
  it('uses article OG and short site names', () => {
    expect(inferType('https://example.com', { ogType: 'article' })).toBe('Article');
    expect(siteName('https://www.example.com', { siteName: 'A'.repeat(41) })).toBe('example.com');
    expect(siteName('https://www.example.com', { siteName: 'Small Site' })).toBe('Small Site');
  });
});
describe('mapping and page payload', () => {
  it('auto-maps allowed properties, sanitizes options and leaves Done untouched', () => {
    const mapping = autoMap(schema);
    expect(mapping).toEqual({
      title: 'Name',
      originalTitle: null,
      url: 'URL',
      tags: 'Tags',
      description: 'Description',
      site: 'Site',
      type: 'Type',
      source: 'Source',
    });
    const payload = buildPagePayload(
      'source-1',
      mapping,
      schema,
      {
        url: 'https://github.com/org/repo',
        tags: ['typescript', 'NEW, tag', 'new tag'],
        note: 'n'.repeat(3000),
        source: 'extension',
      },
      {
        title: 't'.repeat(3000),
        description: 'Summary',
        siteName: 'GitHub',
        favicon: 'https://github.com/icon.png',
        image: 'https://github.com/cover.png',
      },
    );
    expect(payload).toMatchObject({
      parent: { type: 'data_source_id', data_source_id: 'source-1' },
      icon: { external: { url: 'https://github.com/icon.png' } },
      properties: {
        Tags: { multi_select: [{ name: 'TypeScript' }, { name: 'NEW tag' }] },
        Type: { select: { name: 'Repo' } },
        Site: { select: { name: 'GitHub' } },
      },
    });
    const properties = payload.properties as Record<string, unknown>;
    expect(properties).not.toHaveProperty('Done');
    expect(JSON.stringify(payload)).not.toContain('t'.repeat(2001));
    expect(JSON.stringify(payload)).not.toContain('n'.repeat(2001));
    expect(payload).not.toHaveProperty('cover');
    expect(payload.children).toHaveLength(4);
    expect((payload.children as any[])[0]).toMatchObject({
      type: 'image',
      image: { external: { url: 'https://github.com/cover.png' } },
    });
    expect((payload.children as any[]).some((b) => b.type === 'bookmark')).toBe(false);
  });
  it('fills the original title into a column added after the destination was mapped', () => {
    const { originalTitle: _added, ...saved } = autoMap(schema);
    const withColumn = {
      ...schema,
      properties: {
        ...schema.properties,
        'Original title': { id: 'orig', name: 'Original title', type: 'rich_text' },
      },
    };
    expect(validMapping(saved as Mapping, withColumn).originalTitle).toBe('Original title');
    // An explicit Skip stays skipped.
    expect(validMapping({ ...saved, originalTitle: null } as Mapping, withColumn).originalTitle).toBeNull();
    const payload = buildPagePayload(
      'source-1',
      saved as Mapping,
      withColumn,
      { url: 'https://example.com/p' },
      {
        title: 'Short…',
        originalTitle: 'Short title that was much longer',
      },
    );
    expect((payload.properties as any)['Original title'].rich_text[0].text.content).toBe(
      'Short title that was much longer',
    );
    expect((payload.properties as any).Name.title[0].text.content).toBe('Short…');
  });
  it('skips missing or incompatible mapped fields', () => {
    const mapping = { ...autoMap(schema), url: 'Done', tags: 'Missing' };
    expect(validMapping(mapping, schema)).toMatchObject({ url: null, tags: null });
    const properties = buildPagePayload(
      'source-1',
      mapping,
      schema,
      { url: 'https://example.com' },
      {},
    ).properties;
    expect(properties).not.toHaveProperty('Done');
    expect(properties).not.toHaveProperty('Missing');
    expect(
      buildPagePayload(
        'source-1',
        { ...autoMap(schema), title: null },
        schema,
        { url: 'https://example.com' },
        {},
      ).properties,
    ).not.toHaveProperty('Name');
    expect(
      normalizeTags(
        ['  TypeScript ', 'typescript', 'a,b', 'A B', '  '],
        schema.properties.Tags!.multi_select!.options,
      ),
    ).toEqual(['TypeScript', 'a b']);
  });
  it('auto-maps tags only by exact-ish name or as fallback, never one property twice', () => {
    const props = (entries: [string, string][]) =>
      Object.fromEntries(entries.map(([name, type]) => [name, { id: name, name, type }]));
    // "Stage" contains "tag" but must not win over the real Tags property.
    const mapping = autoMap({
      ...schema,
      properties: props([
        ['Name', 'title'],
        ['Stage', 'multi_select'],
        ['Labels', 'multi_select'],
        ['Source site', 'select'],
      ]),
    });
    expect(mapping).toMatchObject({ tags: 'Labels', site: 'Source site', source: null });
  });
  it('drops values that exceed Notion URL limits and splits long notes', () => {
    const long = `https://example.com/${'a'.repeat(2100)}`;
    const payload = buildPagePayload(
      'source-1',
      autoMap(schema),
      schema,
      { url: long, note: 'n'.repeat(4500) },
      { favicon: long, image: long },
    ) as Record<string, any>;
    expect(payload).not.toHaveProperty('icon');
    expect(payload).not.toHaveProperty('cover');
    expect(payload.properties).not.toHaveProperty('URL');
    expect(payload.children).toHaveLength(1); // no bookmark, just the note
    expect(payload.children[0].quote.rich_text.map((t: any) => t.text.content.length)).toEqual([
      2000, 2000, 500,
    ]);
  });
});
describe('token encryption and device keys', () => {
  it('encrypts with a unique IV, rejects tampering and never stores plaintext', async () => {
    const value = await encrypt('secret-token', KEY);
    expect(value).not.toContain('secret-token');
    expect(await decrypt(value, KEY)).toBe('secret-token');
    expect(await encrypt('secret-token', KEY)).not.toBe(value);
    await expect(decrypt(value, Buffer.alloc(32, 1).toString('base64'))).rejects.toThrow();
  });
  it('generates specified base32 keys and deterministic SHA256 hashes', async () => {
    expect(newApiKey()).toMatch(/^lr_[a-z2-7]{32}$/);
    expect(newApiKey()).not.toBe(newApiKey());
    expect(await hash('abc')).toHaveLength(64);
  });
});
describe('title shortening', () => {
  it('keeps short titles and shortens long captions at a word boundary', () => {
    expect(shortTitle('  A   normal\ntitle ')).toBe('A normal title');
    const caption =
      'Studio on Instagram: "We spent three weeks rebuilding this chair from reclaimed oak, and here is every single step of the process 🪑✨ #woodworking"';
    const short = shortTitle(caption);
    expect(Array.from(short).length).toBeLessThanOrEqual(MAX_TITLE_CHARS);
    expect(short).toMatch(/^Studio on Instagram: "We spent three weeks .*\S…$/);
    expect(caption.startsWith(short.slice(0, -1))).toBe(true);
  });
});
