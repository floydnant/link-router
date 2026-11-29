import { beforeEach, describe, expect, it, vi } from 'vitest';

const identity = vi.hoisted(() => ({
  getRedirectURL: vi.fn(() => 'https://bpcbfigggekpkcpdmcopijkaiecdcpec.chromiumapp.org/'),
  launchWebAuthFlow: vi.fn<(options: { url: string; interactive: boolean }) => Promise<string | undefined>>(),
}));
vi.mock('wxt/browser', () => ({ browser: { identity } }));
const { signInWithBrowser, pkceChallenge } = await import('../lib/sign-in');

/** Simulates the server: approves and redirects back with the request's state. */
function approveWith(params: (state: string) => Record<string, string>) {
  identity.launchWebAuthFlow.mockImplementation(async ({ url }) => {
    const request = new URL(url);
    const back = new URL(request.searchParams.get('redirect_uri')!);
    for (const [key, value] of Object.entries(params(request.searchParams.get('state')!)))
      back.searchParams.set(key, value);
    return back.href;
  });
}

beforeEach(() => {
  identity.launchWebAuthFlow.mockReset();
  vi.unstubAllGlobals();
});

describe('browser sign-in', () => {
  it('starts PKCE sign-in on the server and exchanges the code for a device key', async () => {
    approveWith((state) => ({ code: 'one-time-code', state }));
    const fetch = vi.fn().mockResolvedValue(Response.json({ apiKey: 'lr_new', name: 'Arc on macOS' }));
    vi.stubGlobal('fetch', fetch);
    await expect(signInWithBrowser('https://links.example/')).resolves.toEqual({
      apiKey: 'lr_new',
      name: 'Arc on macOS',
    });
    const start = new URL(identity.launchWebAuthFlow.mock.calls[0]![0].url);
    expect(identity.launchWebAuthFlow.mock.calls[0]![0].interactive).toBe(true);
    expect(start.origin + start.pathname).toBe('https://links.example/connect/extension');
    expect(start.searchParams.get('code_challenge_method')).toBe('S256');
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://links.example/api/v1/device-auth/token');
    expect(init.headers).not.toHaveProperty('Authorization');
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({
      code: 'one-time-code',
      redirectUri: 'https://bpcbfigggekpkcpdmcopijkaiecdcpec.chromiumapp.org/',
    });
    expect(await pkceChallenge(body.codeVerifier)).toBe(start.searchParams.get('code_challenge'));
  });
  it('rejects a response for another request without exchanging anything', async () => {
    approveWith(() => ({ code: 'stolen', state: 'someone-elses-state' }));
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(signInWithBrowser('https://links.example')).rejects.toThrow('unexpected response');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('reports a cancelled consent and a closed window', async () => {
    approveWith((state) => ({ error: 'access_denied', state }));
    await expect(signInWithBrowser('https://links.example')).rejects.toThrow('cancelled');
    identity.launchWebAuthFlow.mockRejectedValue(new Error('The user did not approve access.'));
    await expect(signInWithBrowser('https://links.example')).rejects.toThrow('closed before it finished');
  });
  it('surfaces the server error for an expired code', async () => {
    approveWith((state) => ({ code: 'old', state }));
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json(
          {
            error: {
              code: 'bad_request',
              message: 'This sign-in code is invalid or expired. Sign in again.',
            },
          },
          { status: 400 },
        ),
      ),
    );
    await expect(signInWithBrowser('https://links.example')).rejects.toThrow('invalid or expired');
  });
});
