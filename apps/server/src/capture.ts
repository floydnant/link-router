import type { CaptureRequest, CaptureResponse } from '@link-router/shared';
import type { Bindings, Destination } from './types';
import { id, now } from './types';
import { AppError } from './errors';
import { cleanUrl, normalizeUrl } from './url';
import { normalizeTags, buildPagePayload } from './mapping';
import type { Mapping } from './mapping';
import { resolveMetadata } from './metadata/fetch';
import type { Fetcher } from './metadata/fetch';
import { clientFor, NotionError } from './notion';
import type { NotionPage } from './notion';
import { destinationFor, connectionFor, schemaFor } from './store';
export async function capture(
  env: Bindings,
  userId: string,
  input: CaptureRequest,
  fetcher: Fetcher = fetch,
): Promise<CaptureResponse> {
  const captureId = id('cap'),
    deliveryId = id('dlv'),
    timestamp = now();
  const request = {
    ...input,
    url: cleanUrl(input.url),
    source: input.source || 'api',
    tags: normalizeTags(input.tags ?? []),
  };
  const normalized = normalizeUrl(input.url);
  await env.DB.prepare(
    "INSERT INTO captures (id,user_id,url,normalized_url,title,note,tags_json,source,metadata_json,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,'pending',?)",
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
    const metadata = await resolveMetadata(request, fetcher);
    await env.DB.prepare('UPDATE captures SET title = ?, metadata_json = ? WHERE id = ?')
      .bind(metadata.title ?? request.url, JSON.stringify(metadata), captureId)
      .run();
    let page: NotionPage | undefined,
      duplicateOf: string | null = null;
    if (!request.allowDuplicate) {
      const previous = await env.DB.prepare(
        "SELECT d.id, d.external_id FROM deliveries d JOIN captures c ON c.id = d.capture_id WHERE c.user_id = ? AND c.normalized_url = ? AND d.destination_id = ? AND d.status = 'delivered' AND d.external_id IS NOT NULL ORDER BY d.created_at DESC LIMIT 1",
      )
        .bind(userId, normalized, destination.id)
        .first<{ id: string; external_id: string }>();
      if (previous) {
        try {
          const existing = await client.page(previous.external_id);
          if (!existing.in_trash) {
            page = existing;
            duplicateOf = previous.id;
          }
        } catch (error) {
          if (!(error instanceof NotionError && error.status === 404)) throw error;
        }
      }
    }
    if (!page) {
      let schema = await schemaFor(env, destination, client);
      const mapping = JSON.parse(destination.mapping_json) as Mapping;
      attempts++;
      try {
        page = await client.createPage(
          buildPagePayload(destination.notion_data_source_id, mapping, schema, request, metadata),
        );
      } catch (error) {
        if (!(error instanceof NotionError && error.code === 'validation_error')) throw error;
        schema = await schemaFor(env, destination, client, true);
        attempts++;
        page = await client.createPage(
          buildPagePayload(destination.notion_data_source_id, mapping, schema, request, metadata),
        );
      }
    }
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO deliveries (id,capture_id,destination_id,status,external_id,external_url,duplicate_of,attempts,created_at,updated_at) VALUES (?,?,?,'delivered',?,?,?,?,?,?)",
      ).bind(
        deliveryId,
        captureId,
        destination.id,
        page.id,
        page.url,
        duplicateOf,
        attempts,
        timestamp,
        now(),
      ),
      env.DB.prepare("UPDATE captures SET status = 'delivered' WHERE id = ?").bind(captureId),
    ]);
    return {
      id: captureId,
      status: 'delivered',
      duplicate: !!duplicateOf,
      url: request.url,
      title: metadata.title ?? request.url,
      destination: { id: destination.id, name: destination.name },
      pageUrl: page.url,
    };
  } catch (error) {
    const message =
      error instanceof AppError || error instanceof NotionError
        ? error.message
        : 'Could not save this link. Please try again.';
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO deliveries (id,capture_id,destination_id,status,error,attempts,created_at,updated_at) VALUES (?,?,?,'failed',?,?,?,?)",
      ).bind(deliveryId, captureId, destination?.id ?? null, message, attempts, timestamp, now()),
      env.DB.prepare("UPDATE captures SET status = 'failed' WHERE id = ?").bind(captureId),
    ]);
    if (error instanceof AppError)
      throw new AppError(error.status, error.code, `${message} Capture: ${captureId}`, captureId);
    throw new AppError(502, 'upstream_error', `${message} Capture: ${captureId}`, captureId);
  }
}
