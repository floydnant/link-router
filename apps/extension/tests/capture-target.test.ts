import { describe, expect, it, vi } from 'vitest';
import { loadCaptureTarget, UnsupportedPageError } from '../lib/capture-target';

describe('full HTML capture and preview', () => {
  it('sends the loaded page HTML to the shared extractor and keeps it for saving', async () => {
    const html = '<html><body><img id="landingImage" src="/product.jpg"></body></html>';
    const deps = {
      tab: vi.fn().mockResolvedValue({ id: 7, url: 'https://www.amazon.de/dp/1', title: 'Tab title' }),
      snapshot: vi.fn().mockResolvedValue({ html, title: 'Tab title' }),
      preview: vi.fn().mockResolvedValue({ title: 'Product', image: 'https://images.example/product.jpg' }),
    };
    const result = await loadCaptureTarget('?url=https%3A%2F%2Fwww.amazon.de%2Fdp%2F1&tabId=7', deps);
    expect(deps.snapshot).toHaveBeenCalledWith(7);
    expect(deps.preview).toHaveBeenCalledWith('https://www.amazon.de/dp/1', html);
    expect(result).toMatchObject({
      title: 'Product',
      sourceTabId: 7,
      html,
      metadata: { image: 'https://images.example/product.jpg' },
    });
  });
  it('does not send a parent document as the HTML of a different linked page', async () => {
    const deps = {
      tab: vi.fn().mockResolvedValue({ id: 7, url: 'https://parent.example', title: 'Wrong' }),
      snapshot: vi.fn(),
      preview: vi.fn().mockResolvedValue({ title: 'Target' }),
    };
    const result = await loadCaptureTarget('?url=https%3A%2F%2Ftarget.example&tabId=7', deps);
    expect(result.title).toBe('Target');
    expect(result.sourceTabId).toBeUndefined();
    expect(result.html).toBeUndefined();
    expect(deps.snapshot).not.toHaveBeenCalled();
    expect(deps.preview).toHaveBeenCalledWith('https://target.example', undefined);
  });
  it('retains HTML if preview fails so Save can retry parsing on the server', async () => {
    const deps = {
      tab: vi.fn().mockResolvedValue({ id: 3, url: 'https://example.com', title: 'Fallback' }),
      snapshot: vi.fn().mockResolvedValue({ html: '<title>Full page</title>', title: 'Fallback' }),
      preview: vi.fn().mockRejectedValue(new Error('offline')),
    };
    const result = await loadCaptureTarget('', deps);
    expect(result).toMatchObject({ title: 'Fallback', html: '<title>Full page</title>' });
    expect(result.warning).toContain('Could not load');
  });
  it('reports browser pages and tabs without a URL as unsupported, without previewing', async () => {
    for (const tab of [
      { id: 1, url: 'chrome://extensions/' },
      { id: 2 },
      { id: 3, url: 'file:///tmp/a.html' },
    ]) {
      const deps = { tab: vi.fn().mockResolvedValue(tab), snapshot: vi.fn(), preview: vi.fn() };
      await expect(loadCaptureTarget('', deps)).rejects.toBeInstanceOf(UnsupportedPageError);
      expect(deps.preview).not.toHaveBeenCalled();
    }
    const deps = {
      tab: vi.fn().mockResolvedValue({ id: 1, url: 'chrome://newtab/' }),
      snapshot: vi.fn(),
      preview: vi.fn(),
    };
    await expect(loadCaptureTarget('', deps)).rejects.toThrow('chrome:// pages can’t be saved');
  });
  it('can still preview a link if its source tab is closed', async () => {
    const deps = {
      tab: vi.fn().mockRejectedValue(new Error('closed')),
      snapshot: vi.fn(),
      preview: vi.fn().mockResolvedValue({ title: 'Target' }),
    };
    expect((await loadCaptureTarget('?url=https%3A%2F%2Ftarget.example', deps)).title).toBe('Target');
  });
  it('makes the URL-only fallback for oversized pages visible', async () => {
    const deps = {
      tab: vi.fn().mockResolvedValue({ id: 1, url: 'https://example.com' }),
      snapshot: vi.fn().mockResolvedValue({ warning: 'This page is too large to send.' }),
      preview: vi.fn().mockResolvedValue({ title: 'Remote' }),
    };
    expect((await loadCaptureTarget('', deps)).warning).toContain('too large');
    expect(deps.preview).toHaveBeenCalledWith('https://example.com', undefined);
  });
});
