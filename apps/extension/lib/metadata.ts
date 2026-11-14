/** Passed to executeScript: keep this function independent of imports/closures. */
export function capturePage(maxBytes = 2 * 1024 * 1024, doc: Document = document) {
  const html = doc.documentElement.outerHTML;
  if (new TextEncoder().encode(html).length > maxBytes)
    return { title: doc.title, warning: 'This page is too large to send. Trying a URL-only preview.' };
  return { html, title: doc.title, warning: '' };
}
