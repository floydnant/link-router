import type { ClientMetadata } from '@link-router/shared';
import { deliverPage, markDelivered, markFailed, MAX_ATTEMPTS } from './delivery';
import { AppError } from './errors';
import { logEvent } from './log';
import type { Fetcher } from './metadata/fetch';
import { clientFor } from './notion';
import { connectionFor, destinationFor } from './store';
import { now, type Bindings } from './types';

interface StoredCapture {
  user_id: string;
  url: string;
  title: string | null;
  note: string | null;
  tags_json: string;
  metadata_json: string | null;
  source: string;
}

export async function retryDeliveries(env: Bindings, fetcher: Fetcher = fetch) {
  const { results: due } = await env.DB.prepare(
    `SELECT id, attempts, next_attempt_at FROM deliveries
    WHERE status = 'failed' AND retryable = 1 AND next_attempt_at <= ? ORDER BY next_attempt_at, id LIMIT 20`,
  )
    .bind(now())
    .all<{ id: string; attempts: number; next_attempt_at: string }>();

  for (const row of due) {
    // Lease each row only as work starts. Twenty minutes outlasts a cron invocation.
    // Charge the attempt up front so interrupted invocations also respect the cap.
    const attempts = row.attempts + 1;
    const lease = attempts < MAX_ATTEMPTS ? new Date(Date.now() + 20 * 60000).toISOString() : null;
    const claimed = await env.DB.prepare(
      `UPDATE deliveries SET attempts = ?, next_attempt_at = ?, retryable = ?, updated_at = ?
      WHERE id = ? AND status = 'failed' AND retryable = 1 AND attempts = ? AND next_attempt_at = ?
      RETURNING capture_id, destination_id`,
    )
      .bind(attempts, lease, Number(!!lease), now(), row.id, row.attempts, row.next_attempt_at)
      .first<{ capture_id: string; destination_id: string | null }>();
    if (!claimed) continue;
    const attempt = { captureId: claimed.capture_id, deliveryId: row.id, attempts };
    try {
      if (!claimed.destination_id)
        throw new AppError(404, 'not_found', 'The original destination was deleted.');
      const saved = await env.DB.prepare(
        'SELECT user_id, url, title, note, tags_json, metadata_json, source FROM captures WHERE id = ?',
      )
        .bind(claimed.capture_id)
        .first<StoredCapture>();
      if (!saved) continue; // Account/capture deletion cascades to the delivery.
      const destination = await destinationFor(env, saved.user_id, claimed.destination_id);
      const connection = await connectionFor(env, saved.user_id, destination.connection_id);
      const client = await clientFor(env, connection, fetcher);
      const request = {
        url: saved.url,
        note: saved.note ?? undefined,
        source: saved.source,
        tags: JSON.parse(saved.tags_json) as string[],
      };
      const metadata: ClientMetadata = JSON.parse(saved.metadata_json ?? '{}');
      if (saved.title) metadata.title = saved.title;
      const page = await deliverPage(env, destination, client, request, metadata, attempt, true);
      await markDelivered(env, attempt, page, metadata.title ?? saved.url);
      logEvent({ event: 'delivery_retry', ...attempt, outcome: 'delivered' });
    } catch (error) {
      await markFailed(env, attempt, error);
      logEvent({ event: 'delivery_retry', ...attempt, outcome: 'failed' });
    }
  }
}
