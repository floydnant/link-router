import { tracing } from 'cloudflare:workers';
import type { CaptureRequest, ClientMetadata } from '@link-router/shared';
import { AppError } from './errors';
import { logEvent } from './log';
import { buildPagePayload, validMapping, type Mapping } from './mapping';
import {
  lostAccessError,
  NotionError,
  transientNotionError,
  type NotionClient,
  type NotionPage,
} from './notion';
import { schemaFor } from './store';
import { now, type Bindings, type Destination } from './types';

export const MAX_ATTEMPTS = 5;

export interface Attempt {
  captureId: string;
  deliveryId: string;
  attempts: number;
}

export function nextAttemptAt(error: unknown, attempts: number): string | null {
  if (!transientNotionError(error) || attempts >= MAX_ATTEMPTS) return null;
  const delay = Math.min(6 * 3600000, Math.max(300000 * 2 ** (attempts - 1), error.retryAfterMs));
  return new Date(Date.now() + delay).toISOString();
}

export async function deliverPage(
  env: Bindings,
  destination: Destination,
  client: NotionClient,
  request: CaptureRequest,
  metadata: ClientMetadata,
  attempt: Attempt,
  retry: boolean,
): Promise<NotionPage> {
  return tracing.enterSpan('notion.deliver', async (span) => {
    span.setAttribute('delivery.retry', retry);
    try {
      return await createInDestination(env, destination, client, request, metadata, attempt, retry);
    } catch (error) {
      span.setStatus({ code: 'error' });
      throw lostAccessError(error, destination.name);
    } finally {
      span.setAttribute('delivery.attempts', attempt.attempts);
    }
  });
}

async function createInDestination(
  env: Bindings,
  destination: Destination,
  client: NotionClient,
  request: CaptureRequest,
  metadata: ClientMetadata,
  attempt: Attempt,
  retry: boolean,
): Promise<NotionPage> {
  const mapping = JSON.parse(destination.mapping_json) as Mapping;
  const schema = await schemaFor(env, destination, client);
  if (retry) {
    const property = validMapping(mapping, schema).url;
    if (!property || request.url.length > 2000)
      throw new AppError(
        400,
        'destination_unavailable',
        'Cannot check for an existing page using the mapped URL property.',
      );
    const page = await client.pageForUrl(destination.notion_data_source_id, property, request.url);
    if (page) return page;
  }
  const build = (s: typeof schema) =>
    buildPagePayload(destination.notion_data_source_id, mapping, s, request, metadata);
  try {
    return await client.createPage(build(schema));
  } catch (error) {
    if (retry || !(error instanceof NotionError && error.code === 'validation_error')) throw error;
    // Refresh a stale mapping and omit external images or embeds Notion may have rejected.
    attempt.attempts++;
    const freshSchema = await schemaFor(env, destination, client, true);
    const { icon: _icon, ...payload } = build(freshSchema);
    return client.createPage({
      ...payload,
      children: (payload.children as { type: string }[]).filter(
        (block) => block.type !== 'image' && block.type !== 'embed',
      ),
    });
  }
}

export async function markDelivered(
  env: Bindings,
  attempt: Attempt,
  page: NotionPage,
  title: string,
  duplicateOf: string | null = null,
) {
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE deliveries SET status = 'delivered', external_id = ?, external_url = ?, duplicate_of = ?, attempts = ?,
      retryable = 0, next_attempt_at = NULL, last_status = NULL, last_error_code = NULL, error = NULL, updated_at = ? WHERE id = ?`,
    ).bind(page.id, page.url, duplicateOf, attempt.attempts, now(), attempt.deliveryId),
    env.DB.prepare("UPDATE captures SET status = 'delivered', title = COALESCE(title, ?) WHERE id = ?").bind(
      title,
      attempt.captureId,
    ),
  ]);
}

export async function markFailed(env: Bindings, attempt: Attempt, error: unknown) {
  const known = error instanceof AppError || error instanceof NotionError;
  const message = known ? error.message : 'Internal delivery error.';
  const notionStatus =
    error instanceof NotionError && error.code !== 'network_error' && error.code !== 'invalid_response'
      ? error.status
      : null;
  const errorCode = known ? error.code : 'internal';
  const next = nextAttemptAt(error, attempt.attempts);
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE deliveries SET status = 'failed', attempts = ?, retryable = ?, next_attempt_at = ?,
      last_status = ?, last_error_code = ?, error = ?, updated_at = ? WHERE id = ?`,
    ).bind(
      attempt.attempts,
      Number(!!next),
      next,
      notionStatus,
      errorCode,
      message,
      now(),
      attempt.deliveryId,
    ),
    env.DB.prepare("UPDATE captures SET status = 'failed' WHERE id = ?").bind(attempt.captureId),
  ]);
  logEvent({
    event: 'delivery_failed',
    captureId: attempt.captureId,
    deliveryId: attempt.deliveryId,
    notionStatus,
    errorCode,
    retryable: !!next,
  });
  return next;
}
