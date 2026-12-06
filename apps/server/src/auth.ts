import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import type { Context } from 'hono';
import { WorkOS, type User as AuthUser } from '@workos-inc/node';
import type { AppEnv, Bindings, User } from './types';
import { id, now } from './types';
import { hash, encrypt } from './crypto';
import type { OAuthToken } from './notion';
import { checkIp } from './rate-limit';
import { AppError } from './errors';
export const SESSION_COOKIE = 'lr_session';
export const LOGIN_STATE_COOKIE = 'lr_login_state';
export const NOTION_STATE_COOKIE = 'lr_oauth_state';
export const RETURN_TO_COOKIE = 'lr_return_to';
/** A same-site path to continue at after sign-in; anything else (absolute or protocol-relative) is dropped. */
export function safeReturnTo(value: string | undefined): string | null {
  return value && value.length <= 2000 && /^\/(?![/\\])/.test(value) && !/[\\\s]/.test(value) ? value : null;
}
export const cookieOptions = (env: Bindings) => ({
  httpOnly: true,
  secure: new URL(env.PUBLIC_URL).protocol === 'https:',
  sameSite: 'Lax' as const,
  path: '/',
});
export const publicUrl = (env: Bindings, path: string) => `${env.PUBLIC_URL.replace(/\/$/, '')}${path}`;

// Web sign-in: WorkOS AuthKit is used only at login; link-router keeps its own session cookie.
export const signInConfigured = (env: Bindings) => Boolean(env.WORKOS_CLIENT_ID && env.WORKOS_API_KEY);
export const notionOAuthConfigured = (env: Bindings) =>
  Boolean(env.NOTION_CLIENT_ID && env.NOTION_CLIENT_SECRET);
export function workos(env: Bindings) {
  if (!signInConfigured(env))
    throw new AppError(400, 'bad_request', 'Sign in is not configured on this server.');
  // Built per request: the client captures the global fetch when constructed.
  return new WorkOS(env.WORKOS_API_KEY, { clientId: env.WORKOS_CLIENT_ID });
}
/** The provider session id (`sid` claim) from an access token WorkOS just returned to us over TLS. */
export function authSessionId(accessToken: string): string | null {
  try {
    const payload = accessToken.split('.')[1]!.replaceAll('-', '+').replaceAll('_', '/');
    const claims = JSON.parse(atob(payload)) as { sid?: unknown };
    return typeof claims.sid === 'string' ? claims.sid : null;
  } catch {
    return null;
  }
}
/**
 * Sign-up is closed: only provider users already linked to a link-router account may sign in.
 * Returns the account id after refreshing its profile, or null for an unknown provider user.
 */
export async function signInLinkedUser(env: Bindings, profile: AuthUser): Promise<string | null> {
  const user = await env.DB.prepare('SELECT id FROM users WHERE auth_subject = ?')
    .bind(profile.id)
    .first<{ id: string }>();
  if (!user) return null;
  const name = profile.name ?? ([profile.firstName, profile.lastName].filter(Boolean).join(' ') || null);
  await env.DB.prepare(
    'UPDATE users SET name = COALESCE(?, name), email = ?, avatar_url = ?, updated_at = ? WHERE id = ?',
  )
    .bind(name, profile.email, profile.profilePictureUrl, now(), user.id)
    .run();
  return user.id;
}
/** Finds or creates the account for a fixed subject; used by local dev login only. */
export async function ensureUser(env: Bindings, subject: string, name: string): Promise<string> {
  const timestamp = now();
  await env.DB.prepare(
    'INSERT INTO users (id,auth_subject,name,created_at,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(auth_subject) DO NOTHING',
  )
    .bind(id('usr'), subject, name, timestamp, timestamp)
    .run();
  const user = await env.DB.prepare('SELECT id FROM users WHERE auth_subject = ?')
    .bind(subject)
    .first<{ id: string }>();
  return user!.id;
}

export async function sessionUser(c: Context<AppEnv>): Promise<User | null> {
  const session = getCookie(c, SESSION_COOKIE);
  if (!session) return null;
  return c.env.DB.prepare(
    'SELECT u.* FROM users u JOIN sessions s ON s.user_id = u.id WHERE s.id = ? AND s.expires_at > ?',
  )
    .bind(session, now())
    .first<User>();
}
export async function startSession(
  c: Context<AppEnv>,
  userId: string,
  authSession: string | null = null,
): Promise<void> {
  const previous = getCookie(c, SESSION_COOKIE);
  // Drop the replaced session and any of this user's expired ones (no cron needed).
  await c.env.DB.prepare('DELETE FROM sessions WHERE id = ? OR (user_id = ? AND expires_at <= ?)')
    .bind(previous ?? '', userId, now())
    .run();
  const session = id('ses');
  const expires = new Date(Date.now() + 30 * 86400000).toISOString();
  await c.env.DB.prepare(
    'INSERT INTO sessions (id,user_id,created_at,expires_at,auth_session_id) VALUES (?,?,?,?,?)',
  )
    .bind(session, userId, now(), expires, authSession)
    .run();
  setCookie(c, SESSION_COOKIE, session, { ...cookieOptions(c.env), maxAge: 30 * 86400 });
}
/** Ends the local session and returns the provider session id, if any, so it can be ended too. */
export async function endSession(c: Context<AppEnv>): Promise<string | null> {
  const session = getCookie(c, SESSION_COOKIE);
  deleteCookie(c, SESSION_COOKIE, cookieOptions(c.env));
  if (!session) return null;
  const row = await c.env.DB.prepare('SELECT auth_session_id FROM sessions WHERE id = ?')
    .bind(session)
    .first<{ auth_session_id: string | null }>();
  await c.env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(session).run();
  return row?.auth_session_id ?? null;
}
export async function apiUser(c: Context<AppEnv>): Promise<User & { api_key_id: string }> {
  const match = /^Bearer (lr_[a-z2-7]{32})$/i.exec(c.req.header('Authorization') ?? '');
  if (!match) {
    await checkIp(c);
    throw new AppError(401, 'unauthorized', 'A valid Bearer API key is required.');
  }
  const row = await c.env.DB.prepare(
    'SELECT u.*, k.id AS api_key_id FROM users u JOIN api_keys k ON k.user_id = u.id WHERE k.key_hash = ? AND k.revoked_at IS NULL',
  )
    .bind(await hash(match[1]!))
    .first<User & { api_key_id: string }>();
  if (!row) {
    await checkIp(c);
    throw new AppError(401, 'unauthorized', 'Invalid or revoked API key.');
  }
  await c.env.DB.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?')
    .bind(now(), row.api_key_id)
    .run();
  return row;
}
/** Attaches (or refreshes) a Notion workspace connection for an existing account. Never creates users. */
export async function saveConnection(
  env: Bindings,
  userId: string,
  token: OAuthToken,
): Promise<{ id: string; added: boolean }> {
  if (!token.workspace_id || !token.bot_id)
    throw new AppError(502, 'upstream_error', 'Notion returned an incomplete workspace identity.');
  const timestamp = now();
  // Reconnecting the same workspace keeps the connection id, so its destinations keep working.
  const existing = await env.DB.prepare(
    'SELECT id FROM notion_connections WHERE user_id = ? AND workspace_id = ?',
  )
    .bind(userId, token.workspace_id)
    .first<{ id: string }>();
  const row = await env.DB.prepare(
    "INSERT INTO notion_connections (id,user_id,workspace_id,workspace_name,workspace_icon,bot_id,access_token_enc,refresh_token_enc,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,'active',?,?) ON CONFLICT(user_id,workspace_id) DO UPDATE SET workspace_name=excluded.workspace_name,workspace_icon=excluded.workspace_icon,bot_id=excluded.bot_id,access_token_enc=excluded.access_token_enc,refresh_token_enc=excluded.refresh_token_enc,status='active',updated_at=excluded.updated_at RETURNING id",
  )
    .bind(
      id('con'),
      userId,
      token.workspace_id,
      token.workspace_name ?? null,
      token.workspace_icon ?? null,
      token.bot_id,
      await encrypt(token.access_token, env.ENCRYPTION_KEY),
      token.refresh_token ? await encrypt(token.refresh_token, env.ENCRYPTION_KEY) : null,
      timestamp,
      timestamp,
    )
    .first<{ id: string }>();
  return { id: row!.id, added: !existing };
}
