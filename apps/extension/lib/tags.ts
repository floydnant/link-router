import type { TagsResponse } from '@link-router/shared';

export type TagOption = TagsResponse['tags'][number];

/** Notion does not permit commas in multi-select option names. */
export function cleanTag(value: string): string {
  return value.replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
}

export function normalizeTags(values: readonly string[], existing: readonly TagOption[] = []): string[] {
  const canonical = new Map(existing.map(({ name }) => [cleanTag(name).toLocaleLowerCase(), name]));
  const seen = new Set<string>();
  return values.flatMap((value) => {
    const name = cleanTag(value);
    const key = name.toLocaleLowerCase();
    if (!name || seen.has(key)) return [];
    seen.add(key);
    return [cleanTag(canonical.get(key) ?? name)];
  });
}

export function matchTags(
  query: string,
  options: readonly TagOption[],
  selected: readonly string[],
): TagOption[] {
  const needle = cleanTag(query).toLocaleLowerCase();
  const picked = new Set(selected.map((name) => cleanTag(name).toLocaleLowerCase()));
  const unique = new Set<string>();
  return options
    .filter(({ name }) => {
      const key = cleanTag(name).toLocaleLowerCase();
      if (picked.has(key) || unique.has(key) || !key.includes(needle)) return false;
      unique.add(key);
      return true;
    })
    .sort(
      (a, b) =>
        Number(!a.name.toLocaleLowerCase().startsWith(needle)) -
        Number(!b.name.toLocaleLowerCase().startsWith(needle)),
    );
}
