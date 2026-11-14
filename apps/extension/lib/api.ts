import type {
  ApiErrorBody,
  CaptureRequest,
  CaptureResponse,
  MeResponse,
  TagsResponse,
  ClientMetadata,
} from '@link-router/shared';
import type { Settings } from './settings';

export function normalizeServerUrl(value: string): string {
  const url = new URL(value.trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('Enter an http(s) server URL without credentials, a query, or a fragment.');
  }
  return url.href.replace(/\/+$/, '');
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: ApiErrorBody['error']['code'],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function api(config: Pick<Settings, 'serverUrl' | 'apiKey'>) {
  async function request<T>(path: string, body?: CaptureRequest): Promise<T> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);
    try {
      const response = await fetch(`${normalizeServerUrl(config.serverUrl)}/api/v1${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
          Authorization: `Bearer ${config.apiKey.trim()}`,
          Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        credentials: 'omit',
        signal: controller.signal,
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const data: unknown = await response.json().catch(() => undefined);
      if (!response.ok) {
        const error = (data as ApiErrorBody | undefined)?.error;
        throw new ApiError(
          error?.message ?? `Server returned ${response.status}. Check your server URL and try again.`,
          response.status,
          error?.code,
        );
      }
      if (!data || typeof data !== 'object') throw new Error('The server returned an invalid JSON response.');
      return data as T;
    } catch (error) {
      if (controller.signal.aborted)
        throw new Error('The server took too long to respond. Please try again.');
      if (error instanceof TypeError)
        throw new Error('Could not reach the server. Check the URL and your connection.');
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }
  return {
    me: () => request<MeResponse>('/me'),
    tags: (destinationId: string) =>
      request<TagsResponse>(`/tags?destinationId=${encodeURIComponent(destinationId)}`),
    capture: (body: CaptureRequest) => request<CaptureResponse>('/captures', body),
    preview: (url: string, html?: string) => request<ClientMetadata>('/preview', { url, html }),
  };
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}
