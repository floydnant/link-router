import type { CaptureRequest, CaptureResponse } from '@link-router/shared';
import type { Bindings } from './types';
import { id, now } from './types';
import { AppError } from './errors';
import { cleanUrl, normalizeUrl } from './url';
import { normalizeTags } from './mapping';
import { deliverPage, markDelivered, markFailed } from './delivery';
import { resolveMetadata } from './metadata/fetch';
import { storeImage } from './media';
import type { Fetcher } from './metadata/fetch';
import { clientFor, NotionClient, NotionError, transientNotionError } from './notion';
import type { NotionPage } from './notion';
import { destinationFor, connectionFor } from './store';

/**
 * Records the capture first, then delivers it to one destination. Every outcome
 * (delivered, duplicate, failed) leaves a capture + delivery row behind.
 */
export async function capture(
  env: Bindings,
  userId: string,
  input: CaptureRequest,
  fetcher: Fetcher = fetch,
): Promise<CaptureResponse> {
  const captureId = id('cap');
  const deliveryId = id('dlv');
  const timestamp = now();
  const request = {
    ...input,
    url: cleanUrl(input.url),
    source: input.source || 'api',
    tags: normalizeTags(input.tags ?? []),
  };
  const normalized = normalizeUrl(input.url);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO captures (id, user_id, url, normalized_url, title, note, tags_json, source, metadata_json, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
    ).bind(
      captureId,
      userId,
      request.url,
      normalized,
      request.title ?? null,
      request.note ?? null,
      JSON.stringify(request.tags),
      request.source,
      JSON.stringify(request.metadata ?? {}),
      timestamp,
    ),
    env.DB.prepare(
      `INSERT INTO deliveries (id, capture_id, status, created_at, updated_at)
      VALUES (?, ?, 'pending', ?, ?)`,
    ).bind(deliveryId, captureId, timestamp, timestamp),
  ]);
  const attempt = { captureId, deliveryId, attempts: 1 };
  const saveMetadata = async () => {
    const metadata = await resolveMetadata(request, fetcher);
    if (metadata.image) metadata.image = (await storeImage(env, metadata.image, fetcher)) ?? metadata.image;
    await env.DB.prepare('UPDATE captures SET title = ?, metadata_json = ? WHERE id = ?')
      .bind(metadata.title ?? request.url, JSON.stringify(metadata), captureId)
      .run();
    return metadata;
  };
  try {
    const destination = await destinationFor(env, userId, request.destinationId);
    await env.DB.prepare('UPDATE deliveries SET destination_id = ? WHERE id = ?')
      .bind(destination.id, deliveryId)
      .run();
    const connection = await connectionFor(env, userId, destination.connection_id);
    const client = await clientFor(env, connection, fetcher);

    // Duplicate check before fetching metadata: a re-save shouldn't pay for a page fetch.
    const duplicate = request.allowDuplicate
      ? undefined
      : await findExistingPage(env, client, userId, normalized, destination.id).catch(async (error) => {
          // A transient lookup failure can be retried after the device HTML is gone.
          if (transientNotionError(error)) await saveMetadata();
          throw error;
        });

    let page: NotionPage;
    let title: string;
    if (duplicate) {
      attempt.attempts = 0;
      page = duplicate.page;
      title = request.title ?? duplicate.title ?? request.url;
    } else {
      const metadata = await saveMetadata();
      title = metadata.title ?? request.url;
      page = await deliverPage(env, destination, client, request, metadata, attempt, false);
    }
    await markDelivered(env, attempt, page, title, duplicate?.deliveryId);
    return {
      id: captureId,
      status: 'delivered',
      duplicate: !!duplicate,
      url: request.url,
      title,
      destination: { id: destination.id, name: destination.name },
      pageUrl: page.url,
    };
  } catch (error) {
    const next = await markFailed(env, attempt, error);
    if (error instanceof AppError) throw new AppError(error.status, error.code, error.message, captureId);
    if (error instanceof NotionError)
      throw new AppError(
        502,
        'upstream_error',
        next ? error.message + ' Delivery will be retried automatically.' : error.message,
        captureId,
      );
    throw error; // A bug, not an upstream problem: surface as 500.
  }
}

/** The most recent delivered page for this URL, if it still exists (and isn't trashed) in Notion. */
async function findExistingPage(
  env: Bindings,
  client: NotionClient,
  userId: string,
  normalizedUrl: string,
  destinationId: string,
): Promise<{ page: NotionPage; deliveryId: string; title: string | null } | undefined> {
  const previous = await env.DB.prepare(
    `SELECT d.id, d.external_id, c.title FROM deliveries d JOIN captures c ON c.id = d.capture_id
     WHERE c.user_id = ? AND c.normalized_url = ? AND d.destination_id = ?
       AND d.status = 'delivered' AND d.external_id IS NOT NULL
     ORDER BY d.created_at DESC LIMIT 1`,
  )
    .bind(userId, normalizedUrl, destinationId)
    .first<{ id: string; external_id: string; title: string | null }>();
  if (!previous) return undefined;
  try {
    const page = await client.page(previous.external_id);
    return page.in_trash ? undefined : { page, deliveryId: previous.id, title: previous.title };
  } catch (error) {
    if (error instanceof NotionError && error.status === 404) return undefined;
    throw error;
  }
}
