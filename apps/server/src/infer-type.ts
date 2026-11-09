import type { ClientMetadata } from '@link-router/shared';
import { TYPE_DOMAINS } from './metadata/providers';
import { isDomain } from './url';
export function inferType(
  input: string,
  meta: ClientMetadata,
): 'Video' | 'Music' | 'Repo' | 'Post' | 'Paper' | 'Article' | 'Link' {
  const url = new URL(input);
  for (const [type, domains] of Object.entries(TYPE_DOMAINS)) {
    if (domains.some((d) => isDomain(url.hostname, d))) return type as keyof typeof TYPE_DOMAINS;
  }
  if (/\.pdf$/i.test(url.pathname)) return 'Paper';
  return meta.ogType?.toLowerCase() === 'article' ? 'Article' : 'Link';
}
export function siteName(input: string, meta: ClientMetadata): string {
  return meta.siteName?.trim() && meta.siteName.trim().length <= 40
    ? meta.siteName.trim()
    : new URL(input).hostname.replace(/^www\./, '');
}
