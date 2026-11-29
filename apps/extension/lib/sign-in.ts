import { browser } from 'wxt/browser';
import { exchangeDeviceCode, normalizeServerUrl } from './api';

// Browser sign-in: authorization code + PKCE through chrome.identity.launchWebAuthFlow.
// The server redirects only to this extension's fixed chromiumapp.org URL.

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
export const randomToken = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
export async function pkceChallenge(verifier: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
}

/** A readable default name for the consent page, e.g. "Google Chrome on macOS"; the user can edit it there. */
export function defaultDeviceName(): string {
  const data = (
    navigator as Navigator & { userAgentData?: { brands?: { brand: string }[]; platform?: string } }
  ).userAgentData;
  const brand = data?.brands?.map((b) => b.brand).find((b) => !/not.?a.?brand|chromium/i.test(b));
  const platform = data?.platform || navigator.platform || '';
  const os = /mac/i.test(platform)
    ? 'macOS'
    : /win/i.test(platform)
      ? 'Windows'
      : /linux|cros/i.test(platform)
        ? 'Linux'
        : '';
  return [brand ?? 'Browser', os && `on ${os}`].filter(Boolean).join(' ');
}

/** Opens the server's consent page and returns a new device key for this browser. */
export async function signInWithBrowser(serverUrl: string): Promise<{ apiKey: string; name: string }> {
  const server = normalizeServerUrl(serverUrl);
  const redirectUri = browser.identity.getRedirectURL();
  const verifier = randomToken(),
    state = randomToken();
  const url = new URL(`${server}/connect/extension`);
  url.search = new URLSearchParams({
    redirect_uri: redirectUri,
    state,
    code_challenge: await pkceChallenge(verifier),
    code_challenge_method: 'S256',
    name: defaultDeviceName(),
  }).toString();
  let responseUrl: string | undefined;
  try {
    responseUrl = await browser.identity.launchWebAuthFlow({ url: url.href, interactive: true });
  } catch {
    throw new Error('Sign-in was closed before it finished. Try again, or enter a device API key instead.');
  }
  if (!responseUrl) throw new Error('Sign-in did not complete. Please try again.');
  const result = new URL(responseUrl);
  if (result.searchParams.get('state') !== state)
    throw new Error('Sign-in returned an unexpected response. Please try again.');
  if (result.searchParams.get('error') === 'access_denied') throw new Error('Sign-in was cancelled.');
  const code = result.searchParams.get('code');
  if (!code) throw new Error('Sign-in did not complete. Please try again.');
  return exchangeDeviceCode(server, { code, codeVerifier: verifier, redirectUri });
}
