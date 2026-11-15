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
  if (!url) return { url: '', title: '', html: undefined, metadata: {}, warning: '' };
  const target = new URL(url);
  if (!/^https?:$/.test(target.protocol) || target.username || target.password)
    throw new Error('Choose an HTTP(S) page or link to save.');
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
