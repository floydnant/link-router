import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import type { Context } from 'hono';
import type { AppEnv, Bindings, User } from './types';
import { id, now } from './types';
import { hash, encrypt } from './crypto';
import type { OAuthToken } from './notion';
import { AppError } from './errors';
export const SESSION_COOKIE = 'lr_session';
export const STATE_COOKIE = 'lr_oauth_state';
export const cookieOptions = (env: Bindings) => ({
  httpOnly: true,
  secure: new URL(env.PUBLIC_URL).protocol === 'https:',
  sameSite: 'Lax' as const,
  path: '/',
});
export async function sessionUser(c: Context<AppEnv>): Promise<User | null> {
  const session = getCookie(c, SESSION_COOKIE);
  if (!session) return null;
  return c.env.DB.prepare(
    'SELECT u.* FROM users u JOIN sessions s ON s.user_id = u.id WHERE s.id = ? AND s.expires_at > ?',
  )
    .bind(session, now())
    .first<User>();
}
export async function startSession(c: Context<AppEnv>, userId: string): Promise<void> {
  const previous = getCookie(c, SESSION_COOKIE);
  // Drop the replaced session and any of this user's expired ones (no cron needed).
  await c.env.DB.prepare('DELETE FROM sessions WHERE id = ? OR (user_id = ? AND expires_at <= ?)')
    .bind(previous ?? '', userId, now())
    .run();
  const session = id('ses');
  const expires = new Date(Date.now() + 30 * 86400000).toISOString();
  await c.env.DB.prepare('INSERT INTO sessions (id,user_id,created_at,expires_at) VALUES (?,?,?,?)')
    .bind(session, userId, now(), expires)
    .run();
  setCookie(c, SESSION_COOKIE, session, { ...cookieOptions(c.env), maxAge: 30 * 86400 });
}
export async function endSession(c: Context<AppEnv>): Promise<void> {
  const session = getCookie(c, SESSION_COOKIE);
  if (session) await c.env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(session).run();
  deleteCookie(c, SESSION_COOKIE, cookieOptions(c.env));
}
export async function apiUser(c: Context<AppEnv>): Promise<User> {
  const match = /^Bearer (lr_[a-z2-7]{32})$/i.exec(c.req.header('Authorization') ?? '');
  if (!match) throw new AppError(401, 'unauthorized', 'A valid Bearer API key is required.');
  const row = await c.env.DB.prepare(
    'SELECT u.*, k.id AS api_key_id FROM users u JOIN api_keys k ON k.user_id = u.id WHERE k.key_hash = ? AND k.revoked_at IS NULL',
  )
    .bind(await hash(match[1]!))
    .first<User & { api_key_id: string }>();
  if (!row) throw new AppError(401, 'unauthorized', 'Invalid or revoked API key.');
  await c.env.DB.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?')
    .bind(now(), row.api_key_id)
    .run();
  return row;
}
export async function saveConnection(
  env: Bindings,
  token: OAuthToken,
  identityOverride?: string,
): Promise<string> {
  const owner = token.owner?.user;
  const identity = identityOverride ?? owner?.id;
  if (!identity || !token.workspace_id || !token.bot_id)
    throw new AppError(502, 'upstream_error', 'Notion returned an incomplete account identity.');
  const existing = await env.DB.prepare('SELECT id FROM users WHERE notion_user_id = ?')
    .bind(identity)
    .first<{ id: string }>();
  const userId = existing?.id ?? id('usr'),
    timestamp = now();
  await env.DB.prepare(
    'INSERT INTO users (id,notion_user_id,name,email,avatar_url,created_at,updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(notion_user_id) DO UPDATE SET name=excluded.name,email=excluded.email,avatar_url=excluded.avatar_url,updated_at=excluded.updated_at',
  )
    .bind(
      userId,
      identity,
      owner?.name ?? token.workspace_name ?? 'Dev user',
      owner?.person?.email ?? null,
      owner?.avatar_url ?? null,
      timestamp,
      timestamp,
    )
    .run();
  await env.DB.prepare(
    "INSERT INTO notion_connections (id,user_id,workspace_id,workspace_name,workspace_icon,bot_id,access_token_enc,refresh_token_enc,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,'active',?,?) ON CONFLICT(user_id,workspace_id) DO UPDATE SET workspace_name=excluded.workspace_name,workspace_icon=excluded.workspace_icon,bot_id=excluded.bot_id,access_token_enc=excluded.access_token_enc,refresh_token_enc=excluded.refresh_token_enc,status='active',updated_at=excluded.updated_at",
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
    .run();
  return userId;
}
