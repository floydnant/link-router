import { isDomain } from '../url';
export const OEMBED_PROVIDERS = [
  { domains: ['youtube.com', 'youtu.be'], endpoint: 'https://www.youtube.com/oembed' },
  { domains: ['vimeo.com'], endpoint: 'https://vimeo.com/api/oembed.json' },
  { domains: ['spotify.com'], endpoint: 'https://open.spotify.com/oembed' },
  { domains: ['soundcloud.com'], endpoint: 'https://soundcloud.com/oembed' },
  { domains: ['x.com', 'twitter.com'], endpoint: 'https://publish.twitter.com/oembed' },
  // Undocumented but tokenless. Instagram answers its post pages with a login redirect
  // to datacenter IPs; this endpoint still returns the caption, author and thumbnail.
  { domains: ['instagram.com'], endpoint: 'https://www.instagram.com/api/v1/oembed/', captionTitle: true },
];
export const TYPE_DOMAINS = {
  Video: ['youtube.com', 'youtu.be', 'vimeo.com', 'twitch.tv'],
  Music: ['spotify.com', 'soundcloud.com', 'bandcamp.com', 'music.apple.com', 'beatport.com', 'discogs.com'],
  Repo: ['github.com', 'gitlab.com', 'codeberg.org'],
  Post: [
    'x.com',
    'twitter.com',
    'instagram.com',
    'bsky.app',
    'bsky.social',
    'mastodon.social',
    'threads.net',
    'threads.com',
    'reddit.com',
    'news.ycombinator.com',
  ],
  Paper: ['arxiv.org'],
} as const;
/** The oEmbed request for a URL. `captionTitle` providers return a post caption as the title. */
export function oembedRequest(input: string): { url: string; captionTitle: boolean } | undefined {
  const host = new URL(input).hostname;
  const provider = OEMBED_PROVIDERS.find((p) => p.domains.some((d) => isDomain(host, d)));
  if (!provider) return;
  const url = new URL(provider.endpoint);
  url.searchParams.set('format', 'json');
  url.searchParams.set('url', input);
  return { url: url.href, captionTitle: provider.captionTitle === true };
}

/** The canonical post URL of an Instagram post or reel, for embedding; otherwise undefined. */
export function instagramPostUrl(input: string): string | undefined {
  const url = new URL(input);
  if (!isDomain(url.hostname, 'instagram.com')) return;
  // Shared links may be prefixed with the author: /<user>/p/<code>/.
  const match = /^\/(?:[\w.]+\/)?(p|reel|reels|tv)\/([\w-]+)\/?$/.exec(url.pathname);
  if (!match) return;
  return `https://www.instagram.com/${match[1] === 'reels' ? 'reel' : match[1]}/${match[2]}/`;
}
