import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, normalizeServerUrl } from '../lib/api';
const config = { serverUrl: 'https://links.example/', apiKey: ' lr_secret ' };
afterEach(() => vi.unstubAllGlobals());

describe('API client', () => {
  it('sends full HTML to preview without creating a capture', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(Response.json({ title: 'Product', image: 'https://example.com/product.jpg' }));
    vi.stubGlobal('fetch', fetch);
    const html = '<html><body><img id="landingImage" src="/product.jpg"></body></html>';
    await api(config).preview('https://example.com/product', html);
    expect(fetch).toHaveBeenCalledWith(
      'https://links.example/api/v1/preview',
      expect.objectContaining({
        method: 'POST',
        credentials: 'omit',
        body: JSON.stringify({ url: 'https://example.com/product', html }),
      }),
    );
    expect(fetch).toHaveBeenCalledOnce();
  });
  it('normalizes the server base without discarding a deployment path', () => {
    expect(normalizeServerUrl(' https://links.example/router/ ')).toBe('https://links.example/router');
    for (const url of [
      'file:///tmp/a',
      'https://key@links.example',
      'https://links.example?q=a',
      'https://links.example/#a',
    ]) {
      expect(() => normalizeServerUrl(url)).toThrow();
    }
  });
  it('sends the shared capture body and bearer credentials without cookies', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ id: 'cap_1', status: 'delivered' }));
    vi.stubGlobal('fetch', fetch);
    await api(config).capture({ url: 'https://page.example', tags: ['Reading'], source: 'extension' });
    expect(fetch).toHaveBeenCalledWith(
      'https://links.example/api/v1/captures',
      expect.objectContaining({
        method: 'POST',
        credentials: 'omit',
        headers: expect.objectContaining({
          Authorization: 'Bearer lr_secret',
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify({ url: 'https://page.example', tags: ['Reading'], source: 'extension' }),
      }),
    );
  });
  it('encodes destination ids and uses GET for tags', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ destinationId: 'dst&1', tags: [] }));
    vi.stubGlobal('fetch', fetch);
    await api(config).tags('dst&1');
    expect(fetch).toHaveBeenCalledWith(
      'https://links.example/api/v1/tags?destinationId=dst%261',
      expect.objectContaining({ method: 'GET' }),
    );
  });
  it('preserves typed API error status, code, and message', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ error: { code: 'unauthorized', message: 'Key revoked' } }, { status: 401 }),
        ),
    );
    await expect(api(config).me()).rejects.toMatchObject({
      name: 'ApiError',
      status: 401,
      code: 'unauthorized',
      message: 'Key revoked',
    });
  });
  it('handles non-JSON errors and invalid successful responses', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Gateway offline', { status: 502 })));
    await expect(api(config).me()).rejects.toBeInstanceOf(ApiError);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('HTML instead of JSON')));
    await expect(api(config).me()).rejects.toThrow('invalid JSON');
  });
  it('gives a usable network error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(api(config).me()).rejects.toThrow('Could not reach the server');
  });
});
