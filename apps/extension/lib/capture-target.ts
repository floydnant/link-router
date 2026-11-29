import type { ClientMetadata } from '@link-router/shared';
import { shortTitle } from '@link-router/shared';

interface Tab {
  id?: number;
  url?: string;
  title?: string;
}
interface PageSnapshot {
  html?: string;
  title?: string;
  warning?: string;
}

/** The tab is not a web page (browser pages, files, the new tab page): nothing is broken. */
export class UnsupportedPageError extends Error {
  constructor(readonly scheme?: string) {
    super(
      scheme
        ? `link-router saves web pages and links. ${scheme}// pages can’t be saved.`
        : 'link-router saves web pages and links. This tab can’t be saved.',
    );
    this.name = 'UnsupportedPageError';
  }
}

export async function loadCaptureTarget(
  search: string,
  deps: {
    tab: (id?: number) => Promise<Tab | undefined>;
    snapshot: (tabId: number) => Promise<PageSnapshot>;
    preview: (url: string, html?: string) => Promise<ClientMetadata>;
  },
) {
  const params = new URLSearchParams(search);
  const id = params.get('tabId');
  const tab = await deps.tab(id && /^\d+$/.test(id) ? Number(id) : undefined).catch(() => undefined);
  const url = params.get('url') ?? tab?.url ?? '';
  // Without the `tabs` permission, browser pages may not expose their URL at all.
  if (!url) throw new UnsupportedPageError();
  const target = new URL(url);
  if (!/^https?:$/.test(target.protocol)) throw new UnsupportedPageError(target.protocol);
  if (target.username || target.password) throw new UnsupportedPageError();
  const documentUrl = (value: string) => {
    const parsed = new URL(value);
    parsed.hash = '';
    return parsed.href;
  };
  let page: PageSnapshot = {};
  const sourceTabId =
    tab?.id !== undefined && tab.url && documentUrl(tab.url) === documentUrl(url) ? tab.id : undefined;
  // Never send the parent page's HTML for a link to another document.
  if (sourceTabId !== undefined) {
    try {
      page = await deps.snapshot(sourceTabId);
    } catch {
      page = { title: tab?.title };
    }
  }
  let metadata: ClientMetadata = {};
  let warning = page.warning ?? '';
  try {
    metadata = await deps.preview(url, page.html);
  } catch {
    warning ||= 'Could not load the preview. You can still try saving this link.';
  }
  if (!metadata.image && !metadata.description)
    warning ||=
      'No preview available. Open the link in a tab and use the extension there to read the loaded page.';
  return {
    url,
    sourceTabId,
    title: metadata.title ?? shortTitle(page.title ?? target.hostname + target.pathname),
    html: page.html,
    metadata,
    warning,
  };
}
