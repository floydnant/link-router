import type { Context, Next } from 'hono';
import type { AppEnv } from './types';
import { AppError } from './errors';
import { logEvent } from './log';

export async function checkLimit(
  c: Context<AppEnv>,
  limiter: 'PREVIEW_LIMIT' | 'CAPTURE_LIMIT' | 'AUTH_LIMIT',
  key: string,
) {
  const binding = c.env[limiter];
  if (binding && !(await binding.limit({ key })).success) {
    logEvent({ event: 'rate_limit_hit', limiter });
    throw new AppError(429, 'rate_limited', 'Too many requests. Try again in one minute.');
  }
}
export function checkIp(c: Context<AppEnv>) {
  return checkLimit(c, 'AUTH_LIMIT', c.req.header('CF-Connecting-IP') || 'unknown');
}
export async function limitSignIn(c: Context<AppEnv>, next: Next) {
  await checkIp(c);
  await next();
}
