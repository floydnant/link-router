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
}));
vi.mock('wxt/browser', () => ({
  browser: {
    tabs: { get: mocks.get, remove: mocks.remove },
    runtime: { openOptionsPage: vi.fn() },
  },
}));
vi.mock('../lib/settings', () => ({
  settings: { getValue: async () => ({ serverUrl: 'https://example.com', apiKey: 'test' }) },
  isConfigured: () => true,
  tagCache: async () => ({ getValue: async () => [], setValue: async () => {} }),
}));
vi.mock('../lib/capture-target', () => ({ loadCaptureTarget: mocks.target }));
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
