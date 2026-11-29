import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import type { Bindings } from '../src/types';
import type { DataSource } from '../src/mapping';
import { autoMap } from '../src/mapping';
import { encrypt, hash } from '../src/crypto';
export const KEY = Buffer.alloc(32, 7).toString('base64');
export const schema: DataSource = {
  id: 'source-1',
  title: [{ plain_text: 'Links' }],
  parent: { database_id: 'db-1' },
  properties: {
    Name: { id: 'title', name: 'Name', type: 'title' },
    URL: { id: 'url', name: 'URL', type: 'url' },
    Tags: {
      id: 'tags',
      name: 'Tags',
      type: 'multi_select',
      multi_select: { options: [{ name: 'TypeScript', color: 'blue' }] },
    },
    Description: { id: 'desc', name: 'Description', type: 'rich_text' },
    Site: { id: 'site', name: 'Site', type: 'select' },
    Type: { id: 'type', name: 'Type', type: 'select' },
    Source: { id: 'via', name: 'Source', type: 'rich_text' },
    Done: { id: 'done', name: 'Done', type: 'checkbox' },
  },
};
export function database() {
  const sqlite = new DatabaseSync(':memory:');
  const migrations = new URL('../migrations/', import.meta.url);
  for (const file of readdirSync(migrations)
    .filter((name) => name.endsWith('.sql'))
    .sort())
    sqlite.exec(readFileSync(new URL(file, migrations), 'utf8'));
  function prepare(sql: string) {
    let args: (string | number | null)[] = [];
    const wrapper = {
      bind(...values: (string | number | null)[]) {
        args = values;
        return wrapper;
      },
      async first<T>(column?: string): Promise<T | null> {
        const row = sqlite.prepare(sql).get(...args);
        return (column ? (row?.[column] ?? null) : (row ?? null)) as T | null;
      },
      async all<T>() {
        return { success: true, results: sqlite.prepare(sql).all(...args) as T[], meta: {} };
      },
      async run() {
        sqlite.prepare(sql).run(...args);
        return { success: true, meta: {} };
      },
    };
    return wrapper;
  }
  const db = {
    prepare,
    async batch(statements: { run(): Promise<unknown> }[]) {
      sqlite.exec('BEGIN');
      try {
        const result = [];
        for (const statement of statements) result.push(await statement.run());
        sqlite.exec('COMMIT');
        return result;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  } as unknown as D1Database;
  const env: Bindings = {
    DB: db,
    PUBLIC_URL: 'http://localhost:8787',
    NOTION_CLIENT_ID: 'client',
    NOTION_CLIENT_SECRET: 'secret',
    ENCRYPTION_KEY: KEY,
    ALLOW_DEV_LOGIN: 'false',
    WORKOS_CLIENT_ID: 'client_workos',
    WORKOS_API_KEY: 'sk_test_workos',
    EXTENSION_IDS: 'abcdefghijklmnopabcdefghijklmnop',
  };
  return { env, sqlite };
}
export async function seed(env: Bindings, refresh = false) {
  const timestamp = new Date().toISOString();
  await env.DB.prepare('INSERT INTO users (id,auth_subject,name,created_at,updated_at) VALUES (?,?,?,?,?)')
    .bind('usr_1', 'user_ada', 'Ada', timestamp, timestamp)
    .run();
  await env.DB.prepare(
    "INSERT INTO notion_connections (id,user_id,workspace_id,workspace_name,bot_id,access_token_enc,refresh_token_enc,status,created_at,updated_at) VALUES ('con_1','usr_1','workspace','Workspace','bot',?,?,'active',?,?)",
  )
    .bind(
      await encrypt('access-old', KEY),
      refresh ? await encrypt('refresh-old', KEY) : null,
      timestamp,
      timestamp,
    )
    .run();
  await env.DB.prepare(
    "INSERT INTO destinations (id,user_id,connection_id,notion_data_source_id,notion_database_id,name,mapping_json,schema_json,schema_fetched_at,is_default,created_at,updated_at) VALUES ('dst_1','usr_1','con_1','source-1','db-1','Links',?,?,?,1,?,?)",
  )
    .bind(JSON.stringify(autoMap(schema)), JSON.stringify(schema), timestamp, timestamp, timestamp)
    .run();
}
export const apiKey = 'lr_' + 'a'.repeat(32);
export async function seedKey(env: Bindings) {
  await env.DB.prepare(
    "INSERT INTO api_keys (id,user_id,name,prefix,key_hash,created_at) VALUES ('key_1','usr_1','Test','lr_aaaaa',?,?)",
  )
    .bind(await hash(apiKey), new Date().toISOString())
    .run();
}
export const json = (data: unknown, status = 200, headers?: Record<string, string>) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...headers } });
