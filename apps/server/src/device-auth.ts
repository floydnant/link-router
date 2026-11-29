import { DEVICE_CODE_TTL_SECONDS } from '@link-router/shared';
import type { Bindings } from './types';
import { id, now } from './types';
import { hash, newApiKey } from './crypto';

// Extension browser sign-in: an authorization code with PKCE, redirected only to an allowed
// extension's chromiumapp.org URL. See DeviceTokenRequest in @link-router/shared.

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
export async function pkceChallenge(verifier: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
}

export interface ExtensionAuthorization {
  redirectUri: string;
  state: string;
  codeChallenge: string;
  name: string;
}
/** Validates the sign-in request; null means it must not be redirected anywhere. */
export function parseExtensionAuthorization(
  env: Bindings,
  input: Record<string, string | undefined>,
): ExtensionAuthorization | null {
  const redirect = /^https:\/\/([a-p]{32})\.chromiumapp\.org\/[A-Za-z0-9/_-]*$/.exec(
    input.redirect_uri ?? '',
  );
  const allowed = (env.EXTENSION_IDS ?? '').split(',').map((value) => value.trim());
  if (!redirect || !allowed.includes(redirect[1]!)) return null;
  const state = input.state ?? '',
    challenge = input.code_challenge ?? '';
  if (!/^[A-Za-z0-9._~-]{16,200}$/.test(state)) return null;
  if (input.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) return null;
  const name = (input.name ?? '').trim().slice(0, 100) || 'Browser extension';
  return { redirectUri: redirect[0], state, codeChallenge: challenge, name };
}
export function redirectWith(redirectUri: string, params: Record<string, string>): string {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.href;
}

/** Stores an approved request and returns its one-time code. */
export async function createDeviceCode(
  env: Bindings,
  userId: string,
  request: ExtensionAuthorization,
): Promise<string> {
  const code = base64url(crypto.getRandomValues(new Uint8Array(32)));
  await env.DB.batch([
    env.DB.prepare('DELETE FROM device_authorizations WHERE expires_at <= ?').bind(now()),
    env.DB.prepare(
      'INSERT INTO device_authorizations (code_hash,user_id,device_name,redirect_uri,code_challenge,created_at,expires_at) VALUES (?,?,?,?,?,?,?)',
    ).bind(
      await hash(code),
      userId,
      request.name,
      request.redirectUri,
      request.codeChallenge,
      now(),
      new Date(Date.now() + DEVICE_CODE_TTL_SECONDS * 1000).toISOString(),
    ),
  ]);
  return code;
}

export async function createApiKey(env: Bindings, userId: string, name: string): Promise<string> {
  const key = newApiKey();
  await env.DB.prepare(
    'INSERT INTO api_keys (id,user_id,name,prefix,key_hash,created_at) VALUES (?,?,?,?,?,?)',
  )
    .bind(id('key'), userId, name, key.slice(0, 8), await hash(key), now())
    .run();
  return key;
}

/**
 * Redeems a code exactly once: the row is deleted before checks, so a wrong verifier also burns it.
 * Returns a new device key and its name, or null for an unknown, expired or mismatched code.
 */
export async function redeemDeviceCode(
  env: Bindings,
  input: { code: string; codeVerifier: string; redirectUri: string },
): Promise<{ apiKey: string; name: string } | null> {
  const row = await env.DB.prepare(
    'DELETE FROM device_authorizations WHERE code_hash = ? RETURNING user_id, device_name, redirect_uri, code_challenge, expires_at',
  )
    .bind(await hash(input.code))
    .first<{
      user_id: string;
      device_name: string;
      redirect_uri: string;
      code_challenge: string;
      expires_at: string;
    }>();
  if (!row || row.expires_at <= now() || row.redirect_uri !== input.redirectUri) return null;
  if ((await pkceChallenge(input.codeVerifier)) !== row.code_challenge) return null;
  return { apiKey: await createApiKey(env, row.user_id, row.device_name), name: row.device_name };
}
