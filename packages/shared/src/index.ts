/**
 * Public API contract between the link-router server and its clients
 * (browser extension, Apple Shortcuts, future clients).
 *
 * All API routes live under /api/v1 and authenticate with
 * `Authorization: Bearer <api key>`.
 */

export const API_VERSION = 'v1';
/** Clients send complete HTML or omit it; they must not trim it or extract tags. */
export const MAX_HTML_BYTES = 2 * 1024 * 1024;
/** Allows worst-case URL-encoded or JSON-escaped HTML plus capture fields. */
export const MAX_API_BODY_BYTES = 16 * 1024 * 1024;

/** Extracted titles longer than this are shortened so they stay about two lines in Notion views. */
export const MAX_TITLE_CHARS = 80;

/**
 * Collapse whitespace and shorten a long extracted title (for example an Instagram
 * caption used as the page title) at a word boundary, with an ellipsis.
 */
export function shortTitle(title: string, max = MAX_TITLE_CHARS): string {
  const text = title.replace(/\s+/g, ' ').trim();
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  const cut = chars.slice(0, max - 1).join('');
  const space = cut.lastIndexOf(' ');
  const head = space > cut.length * 0.6 ? cut.slice(0, space) : cut;
  return `${head.replace(/[\s,;:.\-–—|·]+$/, '')}…`;
}

/** Where a capture came from. Free-form on the wire, but clients should use these. */
export type CaptureSource = 'extension' | 'ios' | 'macos' | 'shortcut' | 'api' | (string & {});

/**
 * Optional metadata supplied by older or third-party clients. Current browser and
 * device-preview clients send complete HTML for extraction on the server.
 * Every field is optional; the server merges this over what it fetches itself.
 */
export interface ClientMetadata {
  title?: string;
  /** The page's full title before shortening or editing. Set by the server's preview. */
  originalTitle?: string;
  description?: string;
  siteName?: string;
  /** Absolute URL of the preview image (og:image / twitter:image). */
  image?: string;
  /** Absolute URL of the best favicon (prefer apple-touch-icon / PNG over .ico). */
  favicon?: string;
  /** Canonical URL (link[rel=canonical] or og:url). */
  canonicalUrl?: string;
  author?: string;
  /** ISO 8601 if known. */
  publishedAt?: string;
  /** og:type, e.g. "article", "video.other", "music.song". */
  ogType?: string;
  lang?: string;
}

/** POST /api/v1/preview accepts PreviewRequest and returns ClientMetadata without creating a capture. */
export interface PreviewRequest {
  url: string;
  /** Complete device HTML, at most MAX_HTML_BYTES in UTF-8. Never stored. */
  html?: string;
}

/** POST /api/v1/captures */
export interface CaptureRequest {
  url: string;
  /** User-edited title. Wins over any extracted title. */
  title?: string;
  /** Optional note; written into the Notion page body. */
  note?: string;
  /** Tag names. Unknown tags are created in the destination. */
  tags?: string[];
  source?: CaptureSource;
  /** Destination id; omitted = the user's default destination. */
  destinationId?: string;
  metadata?: ClientMetadata;
  /** Complete device HTML, at most MAX_HTML_BYTES in UTF-8. Never stored. */
  html?: string;
  /**
   * The same HTML as base64 of the raw response bytes (decoded as UTF-8), for clients
   * such as Shortcuts that would otherwise convert a fetched page to rendered text.
   * Takes precedence over `html`; line breaks are ignored. Never stored.
   */
  htmlBase64?: string;
  /**
   * When the same (normalized) URL was already saved to this destination and the
   * Notion page still exists, the server returns the existing page with
   * `duplicate: true` instead of creating a new one — unless this is true.
   */
  allowDuplicate?: boolean;
}

export type CaptureStatus = 'pending' | 'delivered' | 'failed';

export interface CaptureResponse {
  id: string;
  status: CaptureStatus;
  duplicate: boolean;
  url: string;
  title: string;
  destination: { id: string; name: string };
  /** Link to the created/existing page (Notion web URL). */
  pageUrl?: string;
  error?: string;
}

export interface DestinationSummary {
  id: string;
  name: string;
  kind: 'notion';
  isDefault: boolean;
}

/** GET /api/v1/me */
export interface MeResponse {
  user: { id: string; name: string | null; email: string | null; avatarUrl: string | null };
  destinations: DestinationSummary[];
}

/**
 * Browser sign-in for extensions (OAuth-style authorization code with PKCE S256).
 * The extension opens `GET /connect/extension?redirect_uri&state&code_challenge&code_challenge_method=S256&name`
 * with `chrome.identity.launchWebAuthFlow`. After the signed-in user approves, the server redirects to
 * `redirect_uri?code=…&state=…` (or `?error=access_denied&state=…`). The one-time code expires after
 * DEVICE_CODE_TTL_SECONDS and is exchanged without a Bearer key at `POST /api/v1/device-auth/token`.
 */
export const DEVICE_CODE_TTL_SECONDS = 300;
export interface DeviceTokenRequest {
  code: string;
  /** The PKCE verifier whose SHA-256 (base64url) was sent as code_challenge. */
  codeVerifier: string;
  /** Must equal the redirect_uri used to start sign-in. */
  redirectUri: string;
}
/** A new device API key for this browser, revocable under Device API keys in Settings. */
export interface DeviceTokenResponse {
  apiKey: string;
  name: string;
}

/** POST /api/v1/sign-out revokes the calling device key; the client then forgets it. */
export interface SignOutResponse {
  revoked: true;
}

/** GET /api/v1/tags?destinationId=… (also supports ?format=text → newline-separated names) */
export interface TagsResponse {
  destinationId: string;
  tags: { name: string; color?: string }[];
}

export interface ApiErrorBody {
  error: { code: ApiErrorCode; message: string };
  /** Set when a capture was recorded but couldn't be delivered (visible in the dashboard). */
  captureId?: string;
}

export type ApiErrorCode =
  | 'rate_limited'
  | 'unauthorized'
  | 'bad_request'
  | 'not_found'
  | 'no_destination'
  | 'destination_unavailable'
  | 'upstream_error'
  | 'internal';
