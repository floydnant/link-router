import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  clicked: undefined as undefined | ((info: Record<string, unknown>, tab: Record<string, unknown>) => void),
  setPopup: vi.fn(),
  openPopup: vi.fn(),
  createWindow: vi.fn(),
  notify: vi.fn(),
  message: undefined as
    undefined | ((message: unknown, sender: object, respond: (value: unknown) => void) => unknown),
  signIn: vi.fn(),
  me: vi.fn(),
  getSettings: vi.fn(),
  saveSettings: vi.fn(),
  saveSignInState: vi.fn(),
}));
vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      onInstalled: { addListener: vi.fn() },
      getURL: (path: string) => `chrome-extension://test${path}`,
      onMessage: {
        addListener: (handler: typeof mocks.message) => {
          mocks.message = handler;
        },
      },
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
vi.mock('../lib/settings', () => ({
  DEFAULT_SERVER_URL: 'https://router.example',
  settings: { getValue: mocks.getSettings, setValue: mocks.saveSettings },
  browserSignInState: { setValue: mocks.saveSignInState },
}));
vi.mock('../lib/sign-in', () => ({ signInWithBrowser: mocks.signIn }));
vi.mock('../lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/api')>()),
  api: () => ({ me: mocks.me }),
}));
vi.mock('wxt/utils/define-background', () => ({ defineBackground: (setup: () => void) => setup() }));

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  mocks.setPopup.mockResolvedValue(undefined);
  mocks.openPopup.mockResolvedValue(undefined);
  mocks.createWindow.mockResolvedValue(undefined);
  mocks.getSettings.mockResolvedValue({
    serverUrl: 'https://custom.example/',
    apiKey: '',
    defaultDestinationId: '',
  });
  mocks.signIn.mockReset().mockResolvedValue({ apiKey: 'lr_new', name: 'Browser' });
  mocks.me.mockReset().mockResolvedValue({ destinations: [] });
  mocks.saveSettings.mockResolvedValue(undefined);
  mocks.saveSignInState.mockResolvedValue(undefined);
  await import('../entrypoints/background');
});

describe('popup browser sign-in', () => {
  it('finishes and saves the key without a popup, sharing repeated requests', async () => {
    let approve!: (value: { apiKey: string }) => void;
    mocks.signIn.mockImplementation(
      () =>
        new Promise((resolve) => {
          approve = resolve;
        }),
    );
    const respond = vi.fn();
    expect(mocks.message!({ type: 'sign-in' }, {}, respond)).toBe(true);
    mocks.message!({ type: 'sign-in' }, {}, vi.fn());
    await vi.waitFor(() => expect(mocks.signIn).toHaveBeenCalledOnce());
    expect(mocks.signIn).toHaveBeenCalledWith('https://custom.example');
    expect(mocks.saveSignInState).toHaveBeenCalledWith({ pending: true, error: '' });
    expect(mocks.saveSettings).not.toHaveBeenCalled();
    approve({ apiKey: 'lr_new' });
    await vi.waitFor(() => expect(respond).toHaveBeenCalledWith({ ok: true }));
    expect(mocks.me).toHaveBeenCalledOnce();
    expect(mocks.saveSettings).toHaveBeenCalledWith({
      serverUrl: 'https://custom.example',
      apiKey: 'lr_new',
      defaultDestinationId: '',
    });
    expect(mocks.saveSignInState).toHaveBeenLastCalledWith({ pending: false, error: '' });
  });
  it('uses the build default when no server was saved', async () => {
    mocks.getSettings.mockResolvedValue({ serverUrl: '', apiKey: '', defaultDestinationId: '' });
    const respond = vi.fn();
    mocks.message!({ type: 'sign-in' }, {}, respond);
    await vi.waitFor(() => expect(respond).toHaveBeenCalledWith({ ok: true }));
    expect(mocks.signIn).toHaveBeenCalledWith('https://router.example');
  });
  it('retains cancellation for the next popup and allows retry', async () => {
    mocks.signIn.mockRejectedValueOnce(new Error('Sign-in was cancelled.'));
    const respond = vi.fn();
    mocks.message!({ type: 'sign-in' }, {}, respond);
    await vi.waitFor(() =>
      expect(respond).toHaveBeenCalledWith({ ok: false, error: 'Sign-in was cancelled.' }),
    );
    expect(mocks.saveSettings).not.toHaveBeenCalled();
    expect(mocks.saveSignInState).toHaveBeenLastCalledWith({
      pending: false,
      error: 'Sign-in was cancelled.',
    });
    mocks.message!({ type: 'sign-in' }, {}, respond);
    await vi.waitFor(() => expect(respond).toHaveBeenLastCalledWith({ ok: true }));
  });
  it('keeps the previous settings if the account check fails', async () => {
    mocks.me.mockRejectedValueOnce(new Error('Could not reach the server.'));
    const respond = vi.fn();
    mocks.message!({ type: 'sign-in' }, {}, respond);
    await vi.waitFor(() =>
      expect(respond).toHaveBeenCalledWith({ ok: false, error: 'Could not reach the server.' }),
    );
    expect(mocks.saveSettings).not.toHaveBeenCalled();
    expect(mocks.saveSignInState).toHaveBeenLastCalledWith({
      pending: false,
      error: 'Could not reach the server.',
    });
  });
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
