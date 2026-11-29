import { storage } from 'wxt/utils/storage';
import type { TagsResponse } from '@link-router/shared';

/** The server this build signs in to unless the user chooses a custom one. */
export const DEFAULT_SERVER_URL: string = import.meta.env.WXT_DEFAULT_SERVER_URL ?? '';

export interface Settings {
  serverUrl: string;
  apiKey: string;
  defaultDestinationId: string;
}

export const settings = storage.defineItem<Settings>('local:settings', {
  fallback: {
    serverUrl: DEFAULT_SERVER_URL,
    apiKey: '',
    defaultDestinationId: '',
  },
});

/** Survives the toolbar popup closing while the background worker finishes sign-in. */
export const browserSignInState = storage.defineItem<{ pending: boolean; error: string }>(
  'session:browser-sign-in',
  { fallback: { pending: false, error: '' } },
);

export function isConfigured(value: Settings): boolean {
  return Boolean(value.serverUrl.trim() && value.apiKey.trim());
}

// Separate keys avoid read/modify/write races when two destinations refresh.
// Namespace by server AND credential so switching accounts never shows old tags.
export async function tagCache(value: Settings, destinationId: string) {
  const bytes = new TextEncoder().encode(`${value.serverUrl}\n${value.apiKey}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const account = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return storage.defineItem<TagsResponse['tags']>(`local:tags:${account}:${destinationId}`, { fallback: [] });
}
