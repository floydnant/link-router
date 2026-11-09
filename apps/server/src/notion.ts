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
  ) {
    super(message);
  }
}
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
      `Notion authorization failed (${response.status}). Reconnect Notion.`,
    );
  const token = await parse<OAuthToken>(response);
  if (!token.access_token)
    throw new NotionError(502, 'invalid_response', 'Notion did not return an access token.');
  return token;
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
          } catch {
            await this.options.needsReauth?.();
            throw new NotionError(401, 'unauthorized', 'Notion authorization expired. Reconnect Notion.');
          }
        }
        await this.options.needsReauth?.();
        throw new NotionError(401, 'unauthorized', 'Notion authorization expired. Reconnect Notion.');
      }
      if (response.status === 429 && !retriedRateLimit) {
        const retry = response.headers.get('Retry-After') ?? '1';
        const numeric = Number(retry);
        const delay = Number.isFinite(numeric)
          ? Math.max(0, numeric * 1000)
          : Math.max(0, Date.parse(retry) - Date.now());
        // Don't hold a capture open for an arbitrarily long upstream rate limit.
        if (Number.isFinite(delay) && delay <= 30000) {
          retriedRateLimit = true;
          await response.body?.cancel();
          await (this.options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))))(delay);
          continue;
        }
      }
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { code?: string };
        throw new NotionError(
          response.status,
          data.code ?? 'notion_error',
          `Notion request failed (${response.status}${data.code ? `, ${data.code}` : ''}).`,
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
