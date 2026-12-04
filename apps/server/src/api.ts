import { Hono } from 'hono';
import { MAX_API_BODY_BYTES } from '@link-router/shared';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import type { DeviceTokenResponse, MeResponse, SignOutResponse, TagsResponse } from '@link-router/shared';
import type { AppEnv, Destination } from './types';
import { now } from './types';
import { checkLimit, limitSignIn } from './rate-limit';
import { apiUser } from './auth';
import { AppError, errorBody } from './errors';
import { captureSchema, deviceTokenSchema, previewSchema } from './validation';
import { redeemDeviceCode } from './device-auth';
import { resolveMetadata } from './metadata/fetch';
import { capture } from './capture';
import { logEvent } from './log';
import { destinationFor, connectionFor, schemaFor } from './store';
import { clientFor } from './notion';
import { validMapping } from './mapping';
import type { Mapping } from './mapping';
export const api = new Hono<AppEnv>();
api.use(
  '*',
  cors({
    origin: '*',
    allowHeaders: ['Authorization', 'Content-Type'],
    allowMethods: ['GET', 'POST', 'OPTIONS'],
    maxAge: 86400,
  }),
);
api.use(
  '*',
  bodyLimit({
    maxSize: MAX_API_BODY_BYTES,
    onError: (c) => c.json(errorBody('bad_request', 'Request body is too large.'), 413),
  }),
);
// Browser sign-in has no device key yet: it trades a one-time code for one. Registered before the
// Bearer middleware so that middleware never runs for this route.
api.post('/device-auth/token', limitSignIn, async (c) => {
  const parsed = deviceTokenSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw new AppError(400, 'bad_request', 'Invalid sign-in code request.');
  const result = await redeemDeviceCode(c.env, parsed.data);
  if (!result)
    throw new AppError(400, 'bad_request', 'This sign-in code is invalid or expired. Sign in again.');
  return c.json(result satisfies DeviceTokenResponse);
});
api.use('*', async (c, next) => {
  const user = await apiUser(c);
  c.set('user', user);
  c.set('apiKeyId', user.api_key_id);
  await next();
});
// Signing out of a client revokes only the key it is using; other devices keep working.
api.post('/sign-out', async (c) => {
  await c.env.DB.prepare('UPDATE api_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
    .bind(now(), c.get('apiKeyId'))
    .run();
  return c.json({ revoked: true } satisfies SignOutResponse);
});
api.get('/me', async (c) => {
  const user = c.get('user');
  const { results } = await c.env.DB.prepare(
    'SELECT * FROM destinations WHERE user_id = ? ORDER BY is_default DESC, name',
  )
    .bind(user.id)
    .all<Destination>();
  const response: MeResponse = {
    user: { id: user.id, name: user.name, email: user.email, avatarUrl: user.avatar_url },
    destinations: results.map((d) => ({ id: d.id, name: d.name, kind: d.kind, isDefault: !!d.is_default })),
  };
  return c.json(response);
});
// A preview never creates a capture or writes to Notion.
api.post('/preview', async (c) => {
  await checkLimit(c, 'PREVIEW_LIMIT', c.get('user').id);
  const input = await c.req.json().catch(() => null);
  const validated = previewSchema.safeParse(input);
  if (!validated.success)
    throw new AppError(400, 'bad_request', 'Provide a valid HTTP(S) URL and optional HTML of at most 2 MiB.');
  return c.json(await resolveMetadata(validated.data));
});
api.get('/tags', async (c) => {
  const destination = await destinationFor(c.env, c.get('user').id, c.req.query('destinationId'));
  const connection = await connectionFor(c.env, c.get('user').id, destination.connection_id);
  const client = await clientFor(c.env, connection);
  const schema = await schemaFor(c.env, destination, client);
  const mapping = validMapping(JSON.parse(destination.mapping_json) as Mapping, schema);
  const tags = mapping.tags
    ? (schema.properties[mapping.tags]?.multi_select?.options ?? []).map(({ name, color }) => ({
        name,
        ...(color ? { color } : {}),
      }))
    : [];
  const response: TagsResponse = { destinationId: destination.id, tags };
  return c.req.query('format') === 'text' ? c.text(tags.map((t) => t.name).join('\n')) : c.json(response);
});
api.post('/captures', async (c) => {
  await checkLimit(c, 'CAPTURE_LIMIT', c.get('user').id);
  const contentType = c.req.header('Content-Type')?.split(';')[0]?.trim().toLowerCase();
  let input: unknown;
  try {
    if (contentType === 'application/json') input = await c.req.json();
    else if (contentType === 'application/x-www-form-urlencoded') {
      const form = new URLSearchParams(await c.req.text());
      const fields = Object.fromEntries(form);
      input = {
        ...fields,
        tags: fields.tags
          ? fields.tags
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean)
          : [],
        ...(fields.allowDuplicate !== undefined ? { allowDuplicate: fields.allowDuplicate === 'true' } : {}),
      };
    } else throw new Error('Unsupported content type');
  } catch {
    throw new AppError(400, 'bad_request', 'Send JSON or application/x-www-form-urlencoded data.');
  }
  const validated = captureSchema.safeParse(input);
  if (!validated.success)
    throw new AppError(
      400,
      'bad_request',
      validated.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
    );
  const { html, source } = validated.data;
  if (html !== undefined)
    logEvent({
      event: 'device_html',
      source: source ?? 'api',
      encoding: (input as { htmlBase64?: unknown }).htmlBase64 === undefined ? 'text' : 'base64',
      bytes: new TextEncoder().encode(html).length,
      hasMeta: /<meta\b/i.test(html),
    });
  const response = await capture(c.env, c.get('user').id, validated.data);
  return c.json(response, response.duplicate ? 200 : 201);
});
api.notFound((c) => c.json(errorBody('not_found', 'API route not found.'), 404));
