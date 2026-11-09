import { isDomain } from '../url';
export const OEMBED_PROVIDERS = [
  { domains: ['youtube.com', 'youtu.be'], endpoint: 'https://www.youtube.com/oembed' },
  { domains: ['vimeo.com'], endpoint: 'https://vimeo.com/api/oembed.json' },
  { domains: ['spotify.com'], endpoint: 'https://open.spotify.com/oembed' },
  { domains: ['soundcloud.com'], endpoint: 'https://soundcloud.com/oembed' },
  { domains: ['x.com', 'twitter.com'], endpoint: 'https://publish.twitter.com/oembed' },
];
export const TYPE_DOMAINS = {
  Video: ['youtube.com', 'youtu.be', 'vimeo.com', 'twitch.tv'],
  Music: ['spotify.com', 'soundcloud.com', 'bandcamp.com', 'music.apple.com', 'beatport.com', 'discogs.com'],
  Repo: ['github.com', 'gitlab.com', 'codeberg.org'],
  Post: [
    'x.com',
    'twitter.com',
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
export function oembedUrl(input: string): string | undefined {
  const host = new URL(input).hostname;
  const provider = OEMBED_PROVIDERS.find((p) => p.domains.some((d) => isDomain(host, d)));
  if (!provider) return;
  const url = new URL(provider.endpoint);
  url.searchParams.set('format', 'json');
  url.searchParams.set('url', input);
  return url.href;
}
