import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const DEFAULT = 'https://router.example';
const mocks = vi.hoisted(() => ({
  stored: { serverUrl: '', apiKey: '', defaultDestinationId: '' },
  setValue: vi.fn(),
  me: vi.fn(),
  signOut: vi.fn(),
  signIn: vi.fn(),
}));
vi.mock('../lib/settings', () => ({
  DEFAULT_SERVER_URL: 'https://router.example',
  settings: {
    getValue: async () => mocks.stored,
    setValue: async (value: typeof mocks.stored) => {
      mocks.stored = value;
      mocks.setValue(value);
    },
  },
  isConfigured: (value: typeof mocks.stored) => Boolean(value.serverUrl && value.apiKey),
}));
vi.mock('../lib/sign-in', () => ({ signInWithBrowser: mocks.signIn }));
vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/api')>();
  return { ...actual, api: () => ({ me: mocks.me, signOut: mocks.signOut }) };
});
const { Options } = await import('../entrypoints/options/Options');
const { ApiError } = await import('../lib/api');

const account = {
  user: { id: 'usr_1', name: 'Ada', email: 'ada@example.com', avatarUrl: null },
  destinations: [
    { id: 'dst_1', name: 'Links', kind: 'notion', isDefault: true },
    { id: 'dst_2', name: 'Music', kind: 'notion', isDefault: false },
  ],
};
let root: Root;
let container: HTMLDivElement;
async function render() {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(createElement(Options)));
}
const button = (text: string) =>
  Array.from(container.querySelectorAll('button')).find((b) => b.textContent === text)!;
async function click(text: string) {
  await act(async () => button(text).click());
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mocks.stored = { serverUrl: DEFAULT, apiKey: '', defaultDestinationId: '' };
  for (const mock of [mocks.setValue, mocks.me, mocks.signOut, mocks.signIn]) mock.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('options', () => {
  it('signs in against the default server without asking for a URL, then shows the account', async () => {
    mocks.signIn.mockResolvedValue({ apiKey: 'lr_new', name: 'Chrome on macOS' });
    mocks.me.mockResolvedValue(account);
    await render();
    expect(container.querySelector('#server')).toBeNull();
    expect(container.querySelector('#api-key')).toBeNull();
    await click('Sign in');
    expect(mocks.signIn).toHaveBeenCalledWith(DEFAULT);
    expect(mocks.stored).toEqual({ serverUrl: DEFAULT, apiKey: 'lr_new', defaultDestinationId: '' });
    expect(container.textContent).toContain('Ada');
    expect(container.textContent).toContain('ada@example.com');
    expect(button('Sign in')).toBeUndefined();
    expect(button('Sign out')).toBeDefined();
  });
  it('offers a custom server behind a toggle', async () => {
    mocks.signIn.mockResolvedValue({ apiKey: 'lr_new', name: 'Chrome' });
    mocks.me.mockResolvedValue(account);
    await render();
    await click('Use a custom server');
    const input = container.querySelector<HTMLInputElement>('#server')!;
    expect(input.value).toBe(DEFAULT);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        input,
        'https://own.example/',
      );
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('Sign in');
    expect(mocks.signIn).toHaveBeenCalledWith('https://own.example/');
    expect(mocks.stored.serverUrl).toBe('https://own.example');
    expect(container.textContent).toContain('own.example');
  });
  it('signs out by revoking the key and returns to the signed-out state', async () => {
    mocks.stored = { serverUrl: DEFAULT, apiKey: 'lr_old', defaultDestinationId: 'dst_2' };
    mocks.me.mockResolvedValue(account);
    mocks.signOut.mockResolvedValue({ revoked: true });
    await render();
    expect(container.querySelector<HTMLSelectElement>('#default-destination')!.value).toBe('dst_2');
    await click('Sign out');
    expect(mocks.signOut).toHaveBeenCalledOnce();
    expect(mocks.stored).toEqual({ serverUrl: DEFAULT, apiKey: '', defaultDestinationId: '' });
    expect(button('Sign in')).toBeDefined();
  });
  it('still signs out locally when the server is unreachable', async () => {
    mocks.stored = { serverUrl: DEFAULT, apiKey: 'lr_old', defaultDestinationId: '' };
    mocks.me.mockRejectedValue(new Error('Could not reach the server.'));
    mocks.signOut.mockRejectedValue(new Error('Could not reach the server.'));
    await render();
    expect(container.textContent).toContain('Couldn’t reach your server');
    await click('Sign out');
    expect(mocks.stored.apiKey).toBe('');
  });
  it('treats a revoked key as signed out', async () => {
    mocks.stored = { serverUrl: DEFAULT, apiKey: 'lr_revoked', defaultDestinationId: '' };
    mocks.me.mockRejectedValue(new ApiError('Invalid or revoked API key.', 401, 'unauthorized'));
    await render();
    expect(container.textContent).toContain('This browser was signed out');
    expect(mocks.stored.apiKey).toBe('');
    expect(button('Sign in')).toBeDefined();
  });
  it('saves the destination choice immediately', async () => {
    mocks.stored = { serverUrl: DEFAULT, apiKey: 'lr_old', defaultDestinationId: '' };
    mocks.me.mockResolvedValue(account);
    await render();
    const select = container.querySelector<HTMLSelectElement>('#default-destination')!;
    await act(async () => {
      select.value = 'dst_2';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(mocks.stored.defaultDestinationId).toBe('dst_2');
  });
});
