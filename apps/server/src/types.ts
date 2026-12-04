export interface Bindings {
  PREVIEW_LIMIT?: RateLimit;
  CAPTURE_LIMIT?: RateLimit;
  AUTH_LIMIT?: RateLimit;
  DB: D1Database;
  /** Copies of capture preview images, served at /media/<sha256>.<ext>. Optional in tests. */
  MEDIA?: R2Bucket;
  PUBLIC_URL: string;
  GITHUB_URL?: string;
  NOTION_CLIENT_ID: string;
  NOTION_CLIENT_SECRET: string;
  ENCRYPTION_KEY: string;
  ALLOW_DEV_LOGIN: string;
  WORKOS_CLIENT_ID?: string;
  WORKOS_API_KEY?: string;
  /** Comma-separated extension ids allowed to use browser sign-in. */
  EXTENSION_IDS?: string;
  DEV_NOTION_TOKEN?: string;
}
export interface User {
  id: string;
  auth_subject: string;
  name: string | null;
  email: string | null;
  avatar_url: string | null;
}
export interface Connection {
  id: string;
  user_id: string;
  workspace_id: string;
  workspace_name: string | null;
  workspace_icon: string | null;
  bot_id: string;
  access_token_enc: string;
  refresh_token_enc: string | null;
  status: 'active' | 'needs_reauth';
}
export interface Destination {
  id: string;
  user_id: string;
  kind: 'notion';
  connection_id: string;
  notion_data_source_id: string;
  notion_database_id: string;
  name: string;
  mapping_json: string;
  schema_json: string | null;
  schema_fetched_at: string | null;
  is_default: number;
}
export type AppEnv = { Bindings: Bindings; Variables: { user: User; apiKeyId: string } };
export const now = () => new Date().toISOString();
export const id = (prefix: string) =>
  `${prefix}_${Date.now().toString(36)}${crypto.randomUUID().replaceAll('-', '')}`;
