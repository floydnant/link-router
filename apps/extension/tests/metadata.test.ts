import { describe, expect, it } from 'vitest';
import { capturePage } from '../lib/metadata';

describe('live HTML snapshot', () => {
  it('keeps full body content and structured data for server extraction', () => {
    document.documentElement.innerHTML =
      '<head><title>Product</title><script type="application/ld+json">{"image":"/product.jpg"}</script></head><body><img id="landingImage" data-old-hires="/large.jpg"></body>';
    const result = capturePage();
    expect(result.html).toBe(document.documentElement.outerHTML);
    expect(result.html).toContain('landingImage');
    expect(result.html).toContain('application/ld+json');
    expect(result.title).toBe('Product');
  });
  it('reports oversized pages rather than silently sending truncated HTML', () => {
    document.body.textContent = '漢'.repeat(100);
    expect(capturePage(200)).toMatchObject({ warning: expect.stringContaining('too large') });
    expect(capturePage(200).html).toBeUndefined();
  });
  it('runs after serialization without imported helpers or module state', () => {
    const injected = new Function(`return (${capturePage.toString()})();`);
    expect(injected()).toEqual(capturePage());
  });
});
