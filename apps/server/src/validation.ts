import { Buffer } from 'node:buffer';
import { z } from 'zod';
import { MAX_HTML_BYTES } from '@link-router/shared';
import type { CaptureRequest, ClientMetadata } from '@link-router/shared';
import { httpUrl } from './url';
const webUrl = z
  .string()
  .max(8000)
  .refine((value) => !!httpUrl(value), 'Expected an absolute HTTP(S) URL without credentials');
export const deviceTokenSchema = z.object({
  code: z.string().min(16).max(200),
  codeVerifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
  redirectUri: z.string().max(200),
});
const metadata: z.ZodType<ClientMetadata> = z.object({
  title: z.string().max(10000).optional(),
  originalTitle: z.string().max(10000).optional(),
  description: z.string().max(20000).optional(),
  siteName: z.string().max(1000).optional(),
  image: webUrl.optional(),
  favicon: webUrl.optional(),
  canonicalUrl: webUrl.optional(),
  author: z.string().max(2000).optional(),
  publishedAt: z.string().max(100).optional(),
  ogType: z.string().max(200).optional(),
  lang: z.string().max(100).optional(),
});
const sharedHtml = z
  .string()
  .max(MAX_HTML_BYTES)
  .refine(
    (value) => new TextEncoder().encode(value).length <= MAX_HTML_BYTES,
    'HTML must be at most 2 MiB of UTF-8 data',
  )
  .optional();
export const previewSchema = z.object({ url: webUrl, html: sharedHtml });

/** Decodes base64 HTML bytes as UTF-8, or undefined if it is not base64 or too large. */
export function decodeHtmlBase64(value: string): string | undefined {
  // Line breaks are encoder formatting. A space can only be a "+" that a form body
  // decoded, if the client left it unescaped; base64 itself never contains spaces.
  const compact = value.replaceAll(' ', '+').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(compact) || compact.length % 4 === 1) return;
  if (Math.floor((compact.length * 3) / 4) - (compact.match(/=/g)?.length ?? 0) > MAX_HTML_BYTES) return;
  try {
    // Keep atob's strict validation, but convert large device payloads without a JS callback per byte.
    return new TextDecoder().decode(Buffer.from(atob(compact), 'latin1'));
  } catch {
    return;
  }
}
// Base64 grows data by 4/3; allow generous room for line breaks some encoders insert.
const MAX_HTML_BASE64_CHARS = Math.ceil(MAX_HTML_BYTES / 3) * 4 * 1.1;

export const captureSchema: z.ZodType<CaptureRequest> = z
  .object({
    url: webUrl,
    title: z.string().trim().max(10000).optional(),
    note: z.string().max(20000).optional(),
    tags: z.array(z.string().max(1000)).max(100).optional(),
    source: z.string().trim().max(100).optional(),
    destinationId: z.string().max(200).optional(),
    metadata: metadata.optional(),
    html: sharedHtml,
    htmlBase64: z.string().max(MAX_HTML_BASE64_CHARS).optional(),
    allowDuplicate: z.boolean().optional(),
  })
  .transform(({ htmlBase64, ...request }, ctx) => {
    if (htmlBase64 === undefined) return request;
    const html = decodeHtmlBase64(htmlBase64);
    if (html === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['htmlBase64'],
        message: 'Expected base64 HTML of at most 2 MiB',
      });
      return z.NEVER;
    }
    return { ...request, html };
  });
