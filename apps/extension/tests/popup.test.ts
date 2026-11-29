import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Popup } from '../entrypoints/popup/Popup';

const mocks = vi.hoisted(() => ({
  capture: vi.fn(),
  get: vi.fn(),
  remove: vi.fn(),
  target: vi.fn(),
  stored: { serverUrl: 'https://example.com', apiKey: 'test' },
  signInState: { pending: false, error: '' },
  watchSettings: undefined as undefined | (() => void),
  watchSignIn: undefined as undefined | ((value: { pending: boolean; error: string }) => void),
  sendMessage: vi.fn(),
  openOptions: vi.fn(),
}));
vi.mock('wxt/browser', () => ({
  browser: {
    tabs: { get: mocks.get, remove: mocks.remove },
    runtime: { openOptionsPage: mocks.openOptions, sendMessage: mocks.sendMessage },
  },
}));
vi.mock('../lib/settings', () => ({
  DEFAULT_SERVER_URL: '',
  settings: {
    getValue: async () => mocks.stored,
    watch: (callback: () => void) => {
      mocks.watchSettings = callback;
      return vi.fn();
    },
  },
  browserSignInState: {
    getValue: async () => mocks.signInState,
    watch: (callback: typeof mocks.watchSignIn) => {
      mocks.watchSignIn = callback;
      return vi.fn();
    },
  },
  isConfigured: (value: typeof mocks.stored) => Boolean(value.serverUrl && value.apiKey),
  tagCache: async () => ({ getValue: async () => [], setValue: async () => {} }),
}));
vi.mock('../lib/capture-target', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/capture-target')>()),
  loadCaptureTarget: mocks.target,
}));
vi.mock('../lib/api', () => ({
  api: () => ({
    me: async () => ({ destinations: [{ id: 'd', name: 'Links', isDefault: true }] }),
    tags: async () => ({ tags: [] }),
    capture: mocks.capture,
  }),
  errorMessage: (error: Error) => error.message,
}));
let root: Root;
let container: HTMLDivElement;
let close: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
  vi.useFakeTimers();
  mocks.stored = { serverUrl: 'https://example.com', apiKey: 'test' };
  mocks.signInState = { pending: false, error: '' };
  mocks.sendMessage.mockReset().mockResolvedValue({ ok: true });
  mocks.openOptions.mockClear();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mocks.capture.mockReset().mockResolvedValue({ status: 'delivered', destination: { name: 'Links' } });
  mocks.get.mockReset().mockResolvedValue({ id: 7, url: 'https://example.com/article' });
  mocks.remove.mockReset().mockResolvedValue(undefined);
  mocks.target.mockReset().mockResolvedValue({
    url: 'https://example.com/article',
    title: 'Article',
    metadata: {},
    warning: '',
    sourceTabId: 7,
  });
  close = vi.spyOn(window, 'close').mockImplementation(() => {});
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root.render(createElement(Popup));
  });
});

async function signedOut() {
  mocks.stored = { ...mocks.stored, apiKey: '' };
  act(() => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(createElement(Popup)));
}
it('starts sign-in directly from the popup, then reloads after the worker saves credentials', async () => {
  await signedOut();
  const button = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Sign in')!;
  await act(async () => button.click());
  expect(mocks.sendMessage).toHaveBeenCalledWith({ type: 'sign-in' });
  expect(mocks.openOptions).not.toHaveBeenCalled();
  expect(button.disabled).toBe(true);
  expect(button.textContent).toBe('Waiting for sign-in…');
  await act(async () => {
    mocks.stored = { serverUrl: 'https://example.com', apiKey: 'lr_new' };
    mocks.watchSettings!();
    mocks.watchSignIn!({ pending: false, error: '' });
  });
  expect(container.querySelector('#title')).not.toBeNull();
});
it('shows an in-progress sign-in or cancellation when the popup is reopened', async () => {
  mocks.signInState = { pending: true, error: '' };
  await signedOut();
  expect(container.textContent).toContain('Waiting for sign-in…');
  await act(async () => mocks.watchSignIn!({ pending: false, error: 'Sign-in was cancelled.' }));
  expect(container.querySelector('[role="alert"]')?.textContent).toBe('Sign-in was cancelled.');
  expect(container.textContent).toContain('Sign in');
});
it('shows a worker connection error and leaves sign-in available to retry', async () => {
  await signedOut();
  mocks.sendMessage.mockRejectedValueOnce(new Error('Worker unavailable.'));
  const button = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Sign in')!;
  await act(async () => button.click());
  expect(container.querySelector('[role="alert"]')?.textContent).toBe('Worker unavailable.');
  expect(button.disabled).toBe(false);
});
it('opens setup if this build has no default or saved server', async () => {
  mocks.stored = { serverUrl: '', apiKey: '' };
  await signedOut();
  const button = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Sign in')!;
  await act(async () => button.click());
  expect(mocks.openOptions).toHaveBeenCalledOnce();
  expect(mocks.sendMessage).not.toHaveBeenCalled();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});
async function shortcut(shiftKey = false) {
  await act(async () => {
    container.querySelector('input')!.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        metaKey: true,
        shiftKey,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
}
it('ordinary save auto-closes the popup and keeps the page tab', async () => {
  await shortcut();
  expect(mocks.capture).toHaveBeenCalledTimes(1);
  expect(mocks.remove).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1499));
  expect(close).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1));
  expect(close).toHaveBeenCalledOnce();
});
it('shift-save waits for success before closing the original tab', async () => {
  let resolve!: (value: unknown) => void;
  mocks.capture.mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  await shortcut(true);
  expect(mocks.remove).not.toHaveBeenCalled();
  await act(async () => {
    resolve({ status: 'delivered', destination: { name: 'Links' } });
  });
  expect(mocks.get).toHaveBeenCalledWith(7);
  expect(mocks.remove).toHaveBeenCalledWith(7);
});
it('failed delivery leaves both popup and tab open', async () => {
  mocks.capture.mockResolvedValue({ status: 'failed', error: 'Delivery failed' });
  await shortcut(true);
  act(() => vi.advanceTimersByTime(2000));
  expect(mocks.remove).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  expect(container.textContent).toContain('Delivery failed');
});
it('does not close a tab that navigated during saving', async () => {
  mocks.get.mockResolvedValue({ id: 7, url: 'https://example.com/other' });
  await shortcut(true);
  expect(mocks.remove).not.toHaveBeenCalled();
  expect(container.textContent).toContain('tab changed');
});
it('keeps the saved result when tab closing fails', async () => {
  mocks.remove.mockRejectedValue(new Error('Cannot close'));
  await shortcut(true);
  expect(container.textContent).toContain('Link saved');
  expect(container.textContent).toContain('could not be closed');
  expect(container.textContent).not.toContain('Retry save');
});
it('also closes the tab for an already-saved duplicate', async () => {
  mocks.capture.mockResolvedValue({ status: 'delivered', duplicate: true, destination: { name: 'Links' } });
  await shortcut(true);
  expect(mocks.remove).toHaveBeenCalledWith(7);
});
it('plain Enter in the wrapping title field saves instead of adding a line', async () => {
  const title = container.querySelector<HTMLTextAreaElement>('#title')!;
  await act(async () => {
    title.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  expect(mocks.capture).toHaveBeenCalledTimes(1);
  expect(mocks.capture.mock.calls[0]![0]).toMatchObject({ title: 'Article' });
  expect(title.value).not.toContain('\n');
});
it('focuses tags by default and saves with plain Enter when no tag is being typed', async () => {
  const tags = container.querySelector<HTMLInputElement>('[role="combobox"]')!;
  expect(document.activeElement).toBe(tags);
  await act(async () => {
    tags.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  expect(mocks.capture).toHaveBeenCalledTimes(1);
});
it('saves with Enter when nothing is focused', async () => {
  (document.activeElement as HTMLElement | null)?.blur();
  await act(async () => {
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
  });
  expect(mocks.capture).toHaveBeenCalledTimes(1);
});

it('explains that browser pages cannot be saved instead of showing an account error', async () => {
  const { UnsupportedPageError } = await import('../lib/capture-target');
  mocks.target.mockReset().mockRejectedValue(new UnsupportedPageError('chrome:'));
  act(() => root.unmount());
  root = createRoot(container);
  await act(async () => {
    root.render(createElement(Popup));
  });
  expect(container.textContent).toContain('Nothing to save here');
  expect(container.textContent).toContain('chrome:// pages can’t be saved');
  expect(container.textContent).not.toContain('Couldn’t load your account');
  expect(container.textContent).not.toContain('Retry');
});
