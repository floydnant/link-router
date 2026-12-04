export function httpUrl(input: string, base?: string): string | undefined {
  try {
    const url = new URL(input, base);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
}
export function isDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}
/** Preserve the submitted path/fragment for Notion, removing only known tracking parameters. */
export function cleanUrl(input: string): string {
  const url = new URL(input);
  const host = url.hostname.toLowerCase();
  for (const name of [...url.searchParams.keys()]) {
    const lower = name.toLowerCase();
    if (
      lower.startsWith('utm_') ||
      ['fbclid', 'gclid', 'mc_cid', 'mc_eid', 'igshid', 'ref_src'].includes(lower) ||
      (lower === 'si' && ['youtube.com', 'youtu.be', 'spotify.com'].some((d) => isDomain(host, d))) ||
      (['s', 't'].includes(lower) && isDomain(host, 'x.com')) ||
      // Instagram share links add random per-share keys (hvrq, lqvp, igsh, img_index, …).
      // No Instagram query parameter identifies content, so drop them all.
      isDomain(host, 'instagram.com')
    )
      url.searchParams.delete(name);
  }
  return url.href;
}
export function normalizeUrl(input: string): string {
  const url = new URL(cleanUrl(input));
  url.hash = '';
  url.searchParams.sort();
  if (url.pathname !== '/') url.pathname = url.pathname.replace(/\/+$/, '');
  return url.href;
}
