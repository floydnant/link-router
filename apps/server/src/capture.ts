import type { CaptureRequest, CaptureResponse } from '@link-router/shared';
import type { Bindings, Destination } from './types';
import { id, now } from './types';
import { AppError } from './errors';
import { cleanUrl, normalizeUrl } from './url';
import { normalizeTags, buildPagePayload } from './mapping';
import type { Mapping } from './mapping';
import { resolveMetadata } from './metadata/fetch';
import type { Fetcher } from './metadata/fetch';
import { clientFor, NotionClient, NotionError } from './notion';
import type { NotionPage } from './notion';
import { destinationFor, connectionFor, schemaFor } from './store';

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
  await env.DB.prepare(
    `INSERT INTO captures (id, user_id, url, normalized_url, title, note, tags_json, source, metadata_json, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
  )
    .bind(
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
    )
    .run();

  let destination: Destination | undefined;
  let attempts = 0;
  try {
    destination = await destinationFor(env, userId, request.destinationId);
    const connection = await connectionFor(env, userId, destination.connection_id);
    const client = await clientFor(env, connection, fetcher);

    // Duplicate check before fetching metadata: a re-save shouldn't pay for a page fetch.
    const duplicate = request.allowDuplicate
      ? undefined
      : await findExistingPage(env, client, userId, normalized, destination.id);

    let page: NotionPage;
    let title: string;
    if (duplicate) {
      page = duplicate.page;
      title = request.title ?? duplicate.title ?? request.url;
    } else {
      const metadata = await resolveMetadata(request, fetcher);
      title = metadata.title ?? request.url;
      await env.DB.prepare('UPDATE captures SET title = ?, metadata_json = ? WHERE id = ?')
        .bind(title, JSON.stringify(metadata), captureId)
        .run();
      const mapping = JSON.parse(destination.mapping_json) as Mapping;
      const build = async (forceSchema: boolean) =>
        buildPagePayload(
          destination!.notion_data_source_id,
          mapping,
          await schemaFor(env, destination!, client, forceSchema),
          request,
          metadata,
        );
      attempts++;
      try {
        page = await client.createPage(await build(false));
      } catch (error) {
        if (!(error instanceof NotionError && error.code === 'validation_error')) throw error;
        // Either the schema changed under us or Notion rejected an external image URL.
        // Retry once with a fresh schema and without the external images.
        attempts++;
        const { icon: _icon, ...payload } = await build(true);
        page = await client.createPage({
          ...payload,
          children: (payload.children as { type: string }[]).filter((block) => block.type !== 'image'),
        });
      }
    }

    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO deliveries (id, capture_id, destination_id, status, external_id, external_url, duplicate_of, attempts, created_at, updated_at)
         VALUES (?, ?, ?, 'delivered', ?, ?, ?, ?, ?, ?)`,
      ).bind(
        deliveryId,
        captureId,
        destination.id,
        page.id,
        page.url,
        duplicate?.deliveryId ?? null,
        attempts,
        timestamp,
        now(),
      ),
      env.DB.prepare(
        "UPDATE captures SET status = 'delivered', title = COALESCE(title, ?) WHERE id = ?",
      ).bind(title, captureId),
    ]);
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
    const known = error instanceof AppError || error instanceof NotionError;
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO deliveries (id, capture_id, destination_id, status, error, attempts, created_at, updated_at)
         VALUES (?, ?, ?, 'failed', ?, ?, ?, ?)`,
      ).bind(
        deliveryId,
        captureId,
        destination?.id ?? null,
        known ? error.message : `Internal error: ${error instanceof Error ? error.name : 'unknown'}`,
        attempts,
        timestamp,
        now(),
      ),
      env.DB.prepare("UPDATE captures SET status = 'failed' WHERE id = ?").bind(captureId),
    ]);
    if (error instanceof AppError) throw new AppError(error.status, error.code, error.message, captureId);
    if (error instanceof NotionError) throw new AppError(502, 'upstream_error', error.message, captureId);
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
