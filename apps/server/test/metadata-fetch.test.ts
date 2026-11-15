import { describe, expect, it, vi } from 'vitest';
import { fetchMetadata, readLimited, resolveMetadata } from '../src/metadata/fetch';
import { json } from './helpers';
describe('best effort metadata fetch', () => {
  it('uses device-fetched HTML, resolves relative images, and prefers live client metadata', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const result = await resolveMetadata(
      {
        url: 'https://artist.bandcamp.com/album/record',
        html: '<title>Actual album</title><meta property="og:description" content="Album summary"><meta property="og:image" content="/art.jpg"><link rel="icon" href="/icon.png">',
        metadata: { title: 'Live album title' },
      },
      fetcher,
    );
    expect(result).toMatchObject({
      title: 'Live album title',
      description: 'Album summary',
      image: 'https://artist.bandcamp.com/art.jpg',
    });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('shortens a long extracted title but keeps an edited one as typed', async () => {
    const caption = `Studio on Instagram: "${'A very long caption that keeps going '.repeat(5)}"`;
    const html = `<title>${caption}</title><meta property="og:description" content="Post">`;
    const url = 'https://www.instagram.com/p/abc/';
    const extracted = await resolveMetadata({ url, html }, vi.fn<typeof fetch>());
    expect(extracted.title).toMatch(/^Studio on Instagram: .A very long caption.*caption…$/);
    expect(extracted.title!.length).toBeLessThanOrEqual(80);
    expect(extracted.originalTitle).toMatch(/^Studio on Instagram: .A very long caption.*going .$/);
    const edited = await resolveMetadata({ url, html, title: caption }, vi.fn<typeof fetch>());
    expect(edited.title).toBe(caption);
    // The extension sends the preview back; its full title survives the shortened one.
    const resent = await resolveMetadata(
      { url, html, title: 'Edited', metadata: extracted },
      vi.fn<typeof fetch>(),
    );
    expect(resent).toMatchObject({ title: 'Edited', originalTitle: extracted.originalTitle });
  });
  it('does not trust a challenge page fetched on the device either', async () => {
    const result = await resolveMetadata(
      { url: 'https://artist.bandcamp.com/album/record', html: '<title>Client Challenge</title>' },
      vi.fn<typeof fetch>().mockRejectedValue(new Error('offline')),
    );
    expect(result.title).toBe('artist.bandcamp.com/album/record');
  });
  it('discards HTTP 200 bot-check previews instead of saving their titles and images', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockImplementation(
        async () =>
          new Response(
            '<title>Client Challenge</title><meta name="description" content="Verify you are human"><meta property="og:image" content="/challenge.png">',
            { headers: { 'Content-Type': 'text/html' } },
          ),
      );
    const result = await resolveMetadata({ url: 'https://artist.bandcamp.com/album/record' }, fetcher);
    expect(result.title).toBe('artist.bandcamp.com/album/record');
    expect(result).not.toHaveProperty('image');
    expect(result).not.toHaveProperty('description');
  });
  it('uses live browser metadata when the server gets a challenge page', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('<title>Client Challenge</title>', {
        headers: { 'Content-Type': 'text/html' },
      }),
    );
    expect(
      await resolveMetadata(
        {
          url: 'https://artist.bandcamp.com/album/record',
          metadata: { title: 'Record, by Artist', image: 'https://images.example/art.jpg' },
        },
        fetcher,
      ),
    ).toMatchObject({ title: 'Record, by Artist', image: 'https://images.example/art.jpg' });
  });
  it('resolves URLs against the final redirect URL and sends HTML headers', async () => {
    const response = new Response('<title>Final</title><meta property="og:image" content="cover.png">', {
      headers: { 'Content-Type': 'text/html' },
    });
    Object.defineProperty(response, 'url', { value: 'https://final.example.com/post/' });
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response);
    expect(await fetchMetadata('https://old.example', fetcher)).toMatchObject({
      title: 'Final',
      image: 'https://final.example.com/post/cover.png',
    });
    expect(fetcher.mock.calls[0]![1]).toMatchObject({ redirect: 'follow', headers: { Accept: 'text/html' } });
    expect(fetcher.mock.calls[0]![1]!.signal).toBeInstanceOf(AbortSignal);
  });
  it('uses oEmbed when provider HTML fails', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error('blocked'))
      .mockResolvedValueOnce(
        json({ title: 'A video', thumbnail_url: 'https://img.example/video.jpg', provider_name: 'YouTube' }),
      );
    expect(await fetchMetadata('https://youtu.be/id', fetcher)).toMatchObject({
      title: 'A video',
      image: 'https://img.example/video.jpg',
    });
    expect(String(fetcher.mock.calls[1]![0])).toContain('https://www.youtube.com/oembed?');
  });
  it('prefers oEmbed over provider HTML (consent walls) and fetches both in parallel', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (input) =>
      String(input).includes('/oembed')
        ? json({ title: 'Real video title', author_name: 'Channel' })
        : new Response('<title>Before you continue to YouTube</title>', {
            headers: { 'Content-Type': 'text/html' },
          }),
    );
    expect(await fetchMetadata('https://www.youtube.com/watch?v=x', fetcher)).toMatchObject({
      title: 'Real video title',
      author: 'Channel',
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('replaces .ico favicons (also from clients) with a PNG fallback Notion can render', async () => {
    const result = await resolveMetadata(
      {
        url: 'https://example.com/p',
        metadata: { title: 'T', description: 'D', favicon: 'https://example.com/favicon.ico' },
      },
      vi.fn<typeof fetch>(),
    );
    expect(result.favicon).toBe('https://www.google.com/s2/favicons?domain=example.com&sz=128');
  });
  it('never parses a non-HTML response and bounds streamed content', async () => {
    expect(
      await fetchMetadata(
        'https://example.com',
        vi
          .fn<typeof fetch>()
          .mockResolvedValue(
            new Response('<title>Wrong</title>', { headers: { 'Content-Type': 'application/json' } }),
          ),
      ),
    ).toEqual({});
    expect(await readLimited(new Response('abcdef'), 3)).toBe('abc');
  });
  it('skips fetch when client metadata is complete and respects title precedence', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const result = await resolveMetadata(
      {
        url: 'https://example.com/page',
        title: 'User title',
        metadata: {
          title: 'Client title',
          description: 'Client summary',
          favicon: 'https://example.com/icon.png',
        },
      },
      fetcher,
    );
    expect(result.title).toBe('User title');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('merges client over HTML and falls back safely on all fetch failures', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('<title>Fetched title</title><meta name="description" content="Fetched summary">', {
        headers: { 'Content-Type': 'text/html' },
      }),
    );
    expect(
      await resolveMetadata({ url: 'https://example.com/p', metadata: { title: 'Client title' } }, fetcher),
    ).toMatchObject({
      title: 'Client title',
      description: 'Fetched summary',
      favicon: 'https://www.google.com/s2/favicons?domain=example.com&sz=128',
    });
    expect(
      await resolveMetadata(
        { url: 'https://example.com/path' },
        vi.fn<typeof fetch>().mockRejectedValue(new Error('offline')),
      ),
    ).toMatchObject({ title: 'example.com/path' });
  });
});
