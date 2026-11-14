import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  clicked: undefined as undefined | ((info: Record<string, unknown>, tab: Record<string, unknown>) => void),
  setPopup: vi.fn(),
  openPopup: vi.fn(),
  createWindow: vi.fn(),
  notify: vi.fn(),
}));
vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      onInstalled: { addListener: vi.fn() },
      getURL: (path: string) => `chrome-extension://test${path}`,
    },
    contextMenus: {
      onClicked: {
        addListener: (handler: typeof mocks.clicked) => {
          mocks.clicked = handler;
        },
      },
    },
    action: { setPopup: mocks.setPopup, openPopup: mocks.openPopup },
    windows: { create: mocks.createWindow },
    notifications: { create: mocks.notify },
  },
}));
vi.mock('wxt/utils/define-background', () => ({ defineBackground: (setup: () => void) => setup() }));

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  mocks.setPopup.mockResolvedValue(undefined);
  mocks.openPopup.mockResolvedValue(undefined);
  mocks.createWindow.mockResolvedValue(undefined);
  await import('../entrypoints/background');
});

describe('context menu review flow', () => {
  it('opens the same popup for the selected link and restores the toolbar target', async () => {
    mocks.clicked!(
      { menuItemId: 'save-link', linkUrl: 'https://target.example/a?b=1' },
      { id: 7, windowId: 2 },
    );
    await vi.waitFor(() => expect(mocks.setPopup).toHaveBeenCalledTimes(2));
    const path = mocks.setPopup.mock.calls[0]![0].popup;
    expect(new URL(path, 'https://extension.example').searchParams.get('url')).toBe(
      'https://target.example/a?b=1',
    );
    expect(mocks.openPopup).toHaveBeenCalledWith({ windowId: 2 });
    expect(mocks.setPopup).toHaveBeenLastCalledWith({ tabId: 7, popup: 'popup.html' });
    expect(mocks.createWindow).not.toHaveBeenCalled();
  });
  it('uses the same form in a window if Chromium cannot open the toolbar popup', async () => {
    mocks.openPopup.mockRejectedValueOnce(new Error('unsupported'));
    mocks.clicked!({ menuItemId: 'save-page', pageUrl: 'https://page.example/' }, { id: 7, windowId: 2 });
    await vi.waitFor(() => expect(mocks.createWindow).toHaveBeenCalledOnce());
    const options = mocks.createWindow.mock.calls[0]![0];
    expect(options.type).toBe('popup');
    expect(options.url).toContain('/popup.html?');
    expect(new URL(options.url).searchParams.get('tabId')).toBe('7');
  });
});
