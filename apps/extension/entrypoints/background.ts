import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { api, errorMessage } from '../lib/api';
import { isConfigured, settings } from '../lib/settings';
import { extractMetadata } from '../lib/metadata';
import type { ClientMetadata } from '@link-router/shared';

export default defineBackground(() => {
  browser.runtime.onInstalled.addListener(() => {
    void browser.contextMenus.removeAll().then(() => {
      browser.contextMenus.create({ id: 'save-link', title: 'Save link to link-router', contexts: ['link'] });
      browser.contextMenus.create({ id: 'save-page', title: 'Save page to link-router', contexts: ['page'] });
    });
  });

  const badgeTimers = new Map<number, ReturnType<typeof setTimeout>>();
  async function feedback(tabId: number | undefined, ok: boolean) {
    if (tabId === undefined) return;
    clearTimeout(badgeTimers.get(tabId));
    await browser.action.setBadgeBackgroundColor({ tabId, color: ok ? '#167d57' : '#c53636' });
    await browser.action.setBadgeText({ tabId, text: ok ? '✓' : '!' });
    badgeTimers.set(
      tabId,
      setTimeout(() => {
        badgeTimers.delete(tabId);
        void browser.action.setBadgeText({ tabId, text: '' }).catch(() => {});
      }, 2_000),
    );
  }

  browser.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId !== 'save-link' && info.menuItemId !== 'save-page') return;
    void (async () => {
      try {
        const config = await settings.getValue();
        if (!isConfigured(config))
          throw new Error('Open link-router options to set your server URL and API key.');
        const isLink = info.menuItemId === 'save-link';
        const url = isLink ? info.linkUrl : (info.pageUrl ?? tab?.url);
        if (!url) throw new Error('This page does not have a URL to save.');
        // Quick saves never send a user `title` (it overrides everything server-side).
        // Links: the server fetches the target page. Pages: send the live-DOM metadata,
        // falling back to the tab title on restricted pages where injection fails.
        let metadata: ClientMetadata | undefined;
        if (!isLink && tab?.id !== undefined) {
          try {
            const results = await browser.scripting.executeScript({
              target: { tabId: tab.id },
              func: extractMetadata,
            });
            metadata = results[0]?.result;
          } catch {
            /* Restricted page. */
          }
          if (!metadata?.title && tab.title) metadata = { ...metadata, title: tab.title };
        }
        const response = await api(config).capture({
          url,
          source: 'extension',
          metadata,
          destinationId: config.defaultDestinationId || undefined,
        });
        if (response.status === 'failed')
          throw new Error(response.error ?? 'The destination could not save this link.');
        // The tab may close while the request is in flight; the save still succeeded.
        await feedback(tab?.id, true).catch(() => {});
      } catch (error) {
        await feedback(tab?.id, false).catch(() => {});
        await browser.notifications
          .create({
            type: 'basic',
            iconUrl: browser.runtime.getURL('/notification.png'),
            title: 'link-router — could not save',
            message: errorMessage(error),
          })
          .catch(() => {});
      }
    })();
  });
});
