import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { api, errorMessage, normalizeServerUrl } from '../lib/api';
import { browserSignInState, DEFAULT_SERVER_URL, settings } from '../lib/settings';
import { signInWithBrowser } from '../lib/sign-in';

export default defineBackground(() => {
  // Opening the auth window closes the toolbar popup. Own the whole flow here,
  // including saving the key, so it finishes without the originating view.
  let signIn: Promise<void> | undefined;
  async function connectBrowser() {
    await browserSignInState.setValue({ pending: true, error: '' });
    try {
      const config = await settings.getValue();
      const serverUrl = normalizeServerUrl(config.serverUrl || DEFAULT_SERVER_URL);
      const { apiKey } = await signInWithBrowser(serverUrl);
      const next = { serverUrl, apiKey, defaultDestinationId: '' };
      await api(next).me();
      await settings.setValue(next);
      await browserSignInState.setValue({ pending: false, error: '' });
    } catch (cause) {
      await browserSignInState.setValue({ pending: false, error: errorMessage(cause) });
      throw cause;
    }
  }
  browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== 'sign-in') return;
    signIn ??= connectBrowser().finally(() => {
      signIn = undefined;
    });
    void signIn.then(
      () => sendResponse({ ok: true }),
      (cause) => sendResponse({ ok: false, error: errorMessage(cause) }),
    );
    return true;
  });

  browser.runtime.onInstalled.addListener(() => {
    void browser.contextMenus.removeAll().then(() => {
      browser.contextMenus.create({
        id: 'save-link',
        title: 'Save link to link-router…',
        contexts: ['link'],
      });
      browser.contextMenus.create({
        id: 'save-page',
        title: 'Save page to link-router…',
        contexts: ['page'],
      });
    });
  });

  browser.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId !== 'save-link' && info.menuItemId !== 'save-page') return;
    void (async () => {
      try {
        const url = info.menuItemId === 'save-link' ? info.linkUrl : (info.pageUrl ?? tab?.url);
        if (!url || !/^https?:$/.test(new URL(url).protocol))
          throw new Error('Choose a web page or link to save.');
        const query = new URLSearchParams({ url });
        if (tab?.id !== undefined) query.set('tabId', String(tab.id));
        const popup = `popup.html?${query}`;
        try {
          if (tab?.id === undefined) throw new Error('No source tab');
          await browser.action.setPopup({ tabId: tab.id, popup });
          await browser.action.openPopup({ windowId: tab.windowId });
        } catch {
          // Older Chromium builds cannot open the toolbar popup programmatically.
          // Show the exact same form in a small window instead of saving silently.
          await browser.windows.create({
            url: `${browser.runtime.getURL('/popup.html')}?${query}`,
            type: 'popup',
            width: 420,
            height: 700,
          });
        } finally {
          if (tab?.id !== undefined)
            await browser.action.setPopup({ tabId: tab.id, popup: 'popup.html' }).catch(() => {});
        }
      } catch (error) {
        await browser.notifications
          .create({
            type: 'basic',
            iconUrl: browser.runtime.getURL('/notification.png'),
            title: 'link-router — could not open',
            message: errorMessage(error),
          })
          .catch(() => {});
      }
    })();
  });
});
