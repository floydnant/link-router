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
export const captureSchema: z.ZodType<CaptureRequest> = z.object({
  url: webUrl,
  title: z.string().trim().max(10000).optional(),
  note: z.string().max(20000).optional(),
  tags: z.array(z.string().max(1000)).max(100).optional(),
  source: z.string().trim().max(100).optional(),
  destinationId: z.string().max(200).optional(),
  metadata: metadata.optional(),
  html: sharedHtml,
  allowDuplicate: z.boolean().optional(),
});
