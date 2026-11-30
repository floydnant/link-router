import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/index';
import { pkceChallenge } from '../src/device-auth';
import { database, seed, seedKey, apiKey } from './helpers';
import { hash } from '../src/crypto';
let db: ReturnType<typeof database>;
beforeEach(() => {
  db = database();
});
afterEach(() => db.sqlite.close());

const redirectUri = 'https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/';
const verifier = 'v'.repeat(43);
async function query(overrides: Record<string, string> = {}) {
  return new URLSearchParams({
    redirect_uri: redirectUri,
    state: 'state-1234567890abcdef',
    code_challenge: await pkceChallenge(verifier),
    code_challenge_method: 'S256',
    name: 'Arc on MacBook',
    ...overrides,
  });
}
async function signedIn() {
  await seed(db.env);
  await db.env.DB.prepare(
    "INSERT INTO sessions (id,user_id,created_at,expires_at) VALUES ('ses_test','usr_1',?,?)",
  )
    .bind(new Date().toISOString(), new Date(Date.now() + 86400000).toISOString())
    .run();
  return { Cookie: 'lr_session=ses_test', Origin: db.env.PUBLIC_URL };
}
async function approve(headers: Record<string, string>, decision = 'approve') {
  const body = await query();
  body.set('decision', decision);
  body.set('name', 'Work Chrome');
  const response = await app.request('/connect/extension', { method: 'POST', headers, body }, db.env);
  expect(response.status).toBe(302);
  return new URL(response.headers.get('Location')!);
}
const exchange = (body: Record<string, string>) =>
  app.request(
    '/api/v1/device-auth/token',
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    db.env,
  );

describe('extension browser sign-in', () => {
  it('computes the S256 challenge as base64url(SHA-256) without padding', async () => {
    expect(await pkceChallenge('dBjftJeZ4CVP-mJ92K9DdxEaT7lzRCA0kdHP5fjB1c')).toBe(
      // Cross-checked with Python hashlib + urlsafe_b64encode.
      '-clrL74I6ZuhC_F2Udvy1LcaRhR0uKo6DRI2Y6Rl7oA',
    );
  });
  it('sends signed-out users through sign-in and back to the consent page', async () => {
    const path = `/connect/extension?${await query()}`;
    const response = await app.request(path, {}, db.env);
    expect(response.headers.get('Location')).toBe(`/auth/login?returnTo=${encodeURIComponent(path)}`);
    const login = await app.request(`/auth/login?returnTo=${encodeURIComponent(path)}`, {}, db.env);
    expect(login.headers.getSetCookie().join('\n')).toContain(`lr_return_to=${encodeURIComponent(path)}`);
    const offsite = await app.request('/auth/login?returnTo=%2F%2Fevil.example', {}, db.env);
    expect(offsite.headers.getSetCookie().join('\n')).not.toContain('lr_return_to=%2F%2F');
  });
  it('refuses redirects to other extensions or hosts without redirecting', async () => {
    const headers = await signedIn();
    for (const redirect_uri of [
      'https://ppppppppppppppppppppppppppppppp.chromiumapp.org/',
      'https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org.evil.example/',
      'https://evil.example/',
    ]) {
      const response = await app.request(
        `/connect/extension?${await query({ redirect_uri })}`,
        { headers },
        db.env,
      );
      expect(response.status).toBe(400);
      expect(response.headers.get('Location')).toBeNull();
    }
    const plain = await app.request(
      `/connect/extension?${await query({ code_challenge_method: 'plain' })}`,
      { headers },
      db.env,
    );
    expect(plain.status).toBe(400);
  });
  it('shows a consent page and issues a one-time code that becomes a named device key', async () => {
    const headers = await signedIn();
    const page = await app.request(`/connect/extension?${await query()}`, { headers }, db.env);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('value="Arc on MacBook"');
    const location = await approve(headers);
    expect(location.origin + location.pathname).toBe(redirectUri);
    expect(location.searchParams.get('state')).toBe('state-1234567890abcdef');
    const code = location.searchParams.get('code')!;
    expect(
      await db.env.DB.prepare('SELECT code_hash FROM device_authorizations').first('code_hash'),
    ).not.toBe(code);

    const wrongRedirect = await exchange({ code, codeVerifier: verifier, redirectUri: 'https://x.example/' });
    expect(wrongRedirect.status).toBe(400);
    // A failed attempt burns the code.
    expect((await exchange({ code, codeVerifier: verifier, redirectUri })).status).toBe(400);

    const second = (await approve(headers)).searchParams.get('code')!;
    expect((await exchange({ code: second, codeVerifier: 'w'.repeat(43), redirectUri })).status).toBe(400);
    const third = (await approve(headers)).searchParams.get('code')!;
    const response = await exchange({ code: third, codeVerifier: verifier, redirectUri });
    expect(response.status).toBe(200);
    const { apiKey, name } = (await response.json()) as { apiKey: string; name: string };
    expect(name).toBe('Work Chrome');
    const me = await app.request('/api/v1/me', { headers: { Authorization: `Bearer ${apiKey}` } }, db.env);
    expect(((await me.json()) as { user: { id: string } }).user.id).toBe('usr_1');
    expect((await exchange({ code: third, codeVerifier: verifier, redirectUri })).status).toBe(400);
    expect(await db.env.DB.prepare('SELECT COUNT(*) AS n FROM device_authorizations').first('n')).toBe(0);
  });
  it('rejects expired codes and reports a cancelled consent to the extension', async () => {
    const headers = await signedIn();
    const denied = await approve(headers, 'deny');
    expect(denied.searchParams.get('error')).toBe('access_denied');
    expect(denied.searchParams.get('code')).toBeNull();
    const code = (await approve(headers)).searchParams.get('code')!;
    await db.env.DB.prepare('UPDATE device_authorizations SET expires_at = ?')
      .bind(new Date(Date.now() - 1000).toISOString())
      .run();
    expect((await exchange({ code, codeVerifier: verifier, redirectUri })).status).toBe(400);
    expect(await db.env.DB.prepare('SELECT COUNT(*) AS n FROM api_keys').first('n')).toBe(0);
  });
  it('checks the form origin and requires a session to approve', async () => {
    const headers = await signedIn();
    const body = await query();
    body.set('decision', 'approve');
    const forged = await app.request(
      '/connect/extension',
      { method: 'POST', headers: { ...headers, Origin: 'https://attacker.example' }, body },
      db.env,
    );
    expect(forged.status).toBe(403);
    const anonymous = await app.request(
      '/connect/extension',
      { method: 'POST', headers: { Origin: db.env.PUBLIC_URL }, body },
      db.env,
    );
    expect(anonymous.headers.get('Location')).toBe('/');
    expect(await db.env.DB.prepare('SELECT COUNT(*) AS n FROM device_authorizations').first('n')).toBe(0);
  });
});

describe('client sign-out', () => {
  it('revokes only the calling device key', async () => {
    await seed(db.env);
    await seedKey(db.env);
    const other = 'lr_' + 'b'.repeat(32);
    await db.env.DB.prepare(
      "INSERT INTO api_keys (id,user_id,name,prefix,key_hash,created_at) VALUES ('key_2','usr_1','Phone','lr_bbbbb',?,?)",
    )
      .bind(await hash(other), new Date().toISOString())
      .run();
    const response = await app.request(
      '/api/v1/sign-out',
      { method: 'POST', headers: { Authorization: `Bearer ${apiKey}` } },
      db.env,
    );
    expect(await response.json()).toEqual({ revoked: true });
    expect(
      (await app.request('/api/v1/me', { headers: { Authorization: `Bearer ${apiKey}` } }, db.env)).status,
    ).toBe(401);
    expect(
      (await app.request('/api/v1/me', { headers: { Authorization: `Bearer ${other}` } }, db.env)).status,
    ).toBe(200);
  });
});
