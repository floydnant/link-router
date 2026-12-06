import type { DataSource } from './mapping';
import type { Bindings, Connection } from './types';
import { now } from './types';
import { decrypt, encrypt } from './crypto';
import type { Fetcher } from './metadata/fetch';
export const NOTION_VERSION = '2026-03-11';
const BASE = 'https://api.notion.com/v1';
export class NotionError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public retryAfterMs = 0,
  ) {
    super(message);
  }
}
function retryAfter(response: Response): number | undefined {
  const value = response.headers.get('Retry-After');
  if (!value) return undefined;
  const seconds = Number(value);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - Date.now();
  return Number.isFinite(ms) ? Math.max(ms, 0) : undefined;
}

export function transientNotionError(error: unknown): error is NotionError {
  return (
    error instanceof NotionError && (error.status === 429 || (error.status >= 500 && error.status < 600))
  );
}

// Upstream bodies are untrusted. Only recognized machine codes can enter history or logs.
const knownCodes = new Set([
  'invalid_json',
  'invalid_request_url',
  'invalid_request',
  'invalid_grant',
  'validation_error',
  'missing_version',
  'unauthorized',
  'restricted_resource',
  'object_not_found',
  'conflict_error',
  'rate_limited',
  'internal_server_error',
  'bad_gateway',
  'service_unavailable',
  'database_connection_unavailable',
  'gateway_timeout',
]);

async function send(fetcher: Fetcher, url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetcher(url, init);
  } catch {
    throw new NotionError(502, 'network_error', 'Notion could not be reached. Please try again.');
  }
}
async function parse<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw new NotionError(502, 'invalid_response', 'Notion returned an invalid response. Please try again.');
  }
}
export interface OAuthToken {
  access_token: string;
  refresh_token?: string | null;
  bot_id: string;
  workspace_id: string;
  workspace_name?: string;
  workspace_icon?: string | null;
  owner?: {
    type: string;
    user?: { id: string; name?: string; avatar_url?: string; person?: { email?: string } };
  };
}
export interface NotionPage {
  id: string;
  url: string;
  in_trash?: boolean;
}
export async function exchangeToken(
  env: Pick<Bindings, 'NOTION_CLIENT_ID' | 'NOTION_CLIENT_SECRET'>,
  body: Record<string, string>,
  fetcher: Fetcher = fetch,
): Promise<OAuthToken> {
  const response = await send(fetcher, `${BASE}/oauth/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${btoa(`${env.NOTION_CLIENT_ID}:${env.NOTION_CLIENT_SECRET}`)}`,
      'Content-Type': 'application/json',
      'Notion-Version': NOTION_VERSION,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok)
    throw new NotionError(
      response.status,
      'oauth_failed',
      `Notion authorization failed (${response.status}).`,
      retryAfter(response),
    );
  const token = await parse<OAuthToken>(response);
  if (!token.access_token)
    throw new NotionError(502, 'invalid_response', 'Notion did not return an access token.');
  return token;
}
/** Revokes an OAuth access token. Throws on failure; callers disconnecting locally treat it as best effort. */
export async function revokeToken(
  env: Pick<Bindings, 'NOTION_CLIENT_ID' | 'NOTION_CLIENT_SECRET'>,
  token: string,
  fetcher: Fetcher = fetch,
): Promise<void> {
  const response = await send(fetcher, `${BASE}/oauth/revoke`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${btoa(`${env.NOTION_CLIENT_ID}:${env.NOTION_CLIENT_SECRET}`)}`,
      'Content-Type': 'application/json',
      'Notion-Version': NOTION_VERSION,
    },
    body: JSON.stringify({ token }),
    signal: AbortSignal.timeout(15000),
  });
  await response.body?.cancel();
  if (!response.ok)
    throw new NotionError(response.status, 'oauth_failed', `Notion revoke failed (${response.status}).`);
}
/** Notion answers 404/403 when the integration can no longer see a database (unshared or removed). */
export const lostAccessCodes = new Set(['object_not_found', 'restricted_resource']);
export function lostAccessError(error: unknown, name: string): unknown {
  if (!(error instanceof NotionError) || !lostAccessCodes.has(error.code)) return error;
  return new NotionError(
    error.status,
    error.code,
    `Notion can’t access “${name}”. In Notion, open the database’s ••• menu → Connections and add link-router, then save again.`,
  );
}
export class NotionClient {
  constructor(
    private token: string,
    private options: {
      fetcher?: Fetcher;
      refresh?: () => Promise<string>;
      needsReauth?: () => Promise<void>;
      sleep?: (ms: number) => Promise<void>;
    } = {},
  ) {}
  async request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
    let refreshed = false,
      retriedRateLimit = false;
    const fetcher = this.options.fetcher ?? fetch;
    while (true) {
      const response = await send(fetcher, `${BASE}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          'Notion-Version': NOTION_VERSION,
          'Content-Type': 'application/json',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(15000),
      });
      if (response.status === 401) {
        await response.body?.cancel();
        if (!refreshed && this.options.refresh) {
          refreshed = true;
          try {
            this.token = await this.options.refresh();
            continue;
          } catch (error) {
            if (!(error instanceof NotionError) || transientNotionError(error)) throw error;
            await this.options.needsReauth?.();
            throw new NotionError(401, 'unauthorized', 'Notion authorization expired. Reconnect Notion.');
          }
        }
        await this.options.needsReauth?.();
        throw new NotionError(401, 'unauthorized', 'Notion authorization expired. Reconnect Notion.');
      }
      if (response.status === 429 && !retriedRateLimit) {
        const delay = response.headers.has('Retry-After') ? retryAfter(response) : 1000;
        // Don't hold a capture open for an arbitrarily long upstream rate limit.
        if (delay !== undefined && delay <= 30000) {
          retriedRateLimit = true;
          await response.body?.cancel();
          await (this.options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))))(delay);
          continue;
        }
      }
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { code?: string };
        const code = data?.code && knownCodes.has(data.code) ? data.code : 'notion_error';
        throw new NotionError(
          response.status,
          code,
          `Notion request failed (${response.status}, ${code}).`,
          retryAfter(response),
        );
      }
      return parse<T>(response);
    }
  }
  async listDataSources(): Promise<DataSource[]> {
    const all: DataSource[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.request<{
        results: DataSource[];
        has_more: boolean;
        next_cursor: string | null;
      }>('/search', 'POST', {
        filter: { property: 'object', value: 'data_source' },
        page_size: 100,
        ...(cursor ? { start_cursor: cursor } : {}),
      });
      all.push(...page.results);
      cursor = page.has_more ? (page.next_cursor ?? undefined) : undefined;
    } while (cursor);
    return all;
  }
  schema(id: string): Promise<DataSource> {
    return this.request(`/data_sources/${encodeURIComponent(id)}`);
  }
  page(id: string): Promise<NotionPage> {
    return this.request(`/pages/${encodeURIComponent(id)}`);
  }
  async pageForUrl(dataSourceId: string, property: string, url: string): Promise<NotionPage | undefined> {
    let cursor: string | undefined;
    do {
      const result = await this.request<{
        results: NotionPage[];
        has_more: boolean;
        next_cursor: string | null;
      }>(`/data_sources/${encodeURIComponent(dataSourceId)}/query`, 'POST', {
        filter: { property, url: { equals: url } },
        ...(cursor ? { start_cursor: cursor } : {}),
      });
      const page = result.results.find((page) => !page.in_trash);
      if (page) return page;
      cursor = result.has_more ? (result.next_cursor ?? undefined) : undefined;
    } while (cursor);
    return undefined;
  }
  createPage(payload: Record<string, unknown>): Promise<NotionPage> {
    return this.request('/pages', 'POST', payload);
  }
}
export async function clientFor(
  env: Bindings,
  connection: Connection,
  fetcher: Fetcher = fetch,
): Promise<NotionClient> {
  const mark = async () => {
    await env.DB.prepare("UPDATE notion_connections SET status = 'needs_reauth', updated_at = ? WHERE id = ?")
      .bind(now(), connection.id)
      .run();
  };
  return new NotionClient(await decrypt(connection.access_token_enc, env.ENCRYPTION_KEY), {
    fetcher,
    needsReauth: mark,
    ...(connection.refresh_token_enc
      ? {
          refresh: async () => {
            const token = await exchangeToken(
              env,
              {
                grant_type: 'refresh_token',
                refresh_token: await decrypt(connection.refresh_token_enc!, env.ENCRYPTION_KEY),
              },
              fetcher,
            );
            // Notion may return refresh_token: null; then the current one stays valid.
            const access = await encrypt(token.access_token, env.ENCRYPTION_KEY);
            const refresh = token.refresh_token
              ? await encrypt(token.refresh_token, env.ENCRYPTION_KEY)
              : connection.refresh_token_enc!;
            await env.DB.prepare(
              "UPDATE notion_connections SET access_token_enc = ?, refresh_token_enc = ?, status = 'active', updated_at = ? WHERE id = ?",
            )
              .bind(access, refresh, now(), connection.id)
              .run();
            connection.access_token_enc = access;
            connection.refresh_token_enc = refresh;
            return token.access_token;
          },
        }
      : {}),
  });
}
