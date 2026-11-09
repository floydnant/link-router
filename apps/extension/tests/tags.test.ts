import { describe, expect, it } from 'vitest';
import { cleanTag, matchTags, normalizeTags } from '../lib/tags';
const options = [
  { name: 'TypeScript', color: 'blue' },
  { name: 'Design systems', color: 'purple' },
  { name: 'Web Design' },
  { name: 'Reading' },
];

describe('Notion tag names', () => {
  it('trims and strips commas without joining words', () => {
    expect(cleanTag('  design,  systems, ')).toBe('design systems');
    expect(cleanTag(' , , ')).toBe('');
  });
  it('dedupes case-insensitively and prefers the existing option casing', () => {
    expect(normalizeTags(['typescript', ' TypeScript ', 'NEW tag', 'new TAG', '', ','], options)).toEqual([
      'TypeScript',
      'NEW tag',
    ]);
  });
  it('normalizes commas before deduping and does not mutate inputs', () => {
    const input = ['a,b', 'a b'];
    expect(normalizeTags(input)).toEqual(['a b']);
    expect(input).toEqual(['a,b', 'a b']);
  });
  it('matches substrings, ranks prefixes first, and excludes chosen tags', () => {
    expect(matchTags('DESIGN', options, []).map((tag) => tag.name)).toEqual(['Design systems', 'Web Design']);
    expect(matchTags('script', options, ['TYPESCRIPT'])).toEqual([]);
  });
  it('shows all unselected options for an empty query and hides duplicate suggestions', () => {
    expect(matchTags('', [...options, { name: 'typescript' }], ['reading'])).toEqual(options.slice(0, 3));
  });
});
