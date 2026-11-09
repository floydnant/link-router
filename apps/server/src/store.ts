import type { Bindings, Connection, Destination } from './types';
import { now } from './types';
import { AppError } from './errors';
import type { DataSource } from './mapping';
import type { NotionClient } from './notion';
export async function destinationFor(
  env: Bindings,
  userId: string,
  destinationId?: string,
): Promise<Destination> {
  const destination = destinationId
    ? await env.DB.prepare('SELECT * FROM destinations WHERE user_id = ? AND id = ?')
        .bind(userId, destinationId)
        .first<Destination>()
    : await env.DB.prepare(
        'SELECT * FROM destinations WHERE user_id = ? ORDER BY is_default DESC, created_at ASC LIMIT 1',
      )
        .bind(userId)
        .first<Destination>();
  if (!destination)
    throw new AppError(
      destinationId ? 404 : 400,
      destinationId ? 'not_found' : 'no_destination',
      destinationId ? 'Destination not found.' : 'Add a destination in the dashboard first.',
    );
  return destination;
}
export async function connectionFor(
  env: Bindings,
  userId: string,
  connectionId: string,
): Promise<Connection> {
  const connection = await env.DB.prepare('SELECT * FROM notion_connections WHERE user_id = ? AND id = ?')
    .bind(userId, connectionId)
    .first<Connection>();
  if (!connection || connection.status !== 'active')
    throw new AppError(400, 'destination_unavailable', 'Reconnect Notion in the dashboard.');
  return connection;
}
export async function schemaFor(
  env: Bindings,
  destination: Destination,
  client: NotionClient,
  force = false,
): Promise<DataSource> {
  if (
    !force &&
    destination.schema_json &&
    destination.schema_fetched_at &&
    Date.now() - Date.parse(destination.schema_fetched_at) < 600000
  ) {
    try {
      return JSON.parse(destination.schema_json) as DataSource;
    } catch {
      /* refresh corrupt cache */
    }
  }
  const schema = await client.schema(destination.notion_data_source_id);
  const timestamp = now();
  await env.DB.prepare(
    'UPDATE destinations SET schema_json = ?, schema_fetched_at = ?, updated_at = ? WHERE id = ?',
  )
    .bind(JSON.stringify(schema), timestamp, timestamp, destination.id)
    .run();
  destination.schema_json = JSON.stringify(schema);
  destination.schema_fetched_at = timestamp;
  return schema;
}
