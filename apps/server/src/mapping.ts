import type { CaptureRequest, ClientMetadata } from '@link-router/shared';
import { inferType, siteName } from './infer-type';
import { httpUrl } from './url';
import { instagramPostUrl } from './metadata/providers';
export interface NotionProperty {
  id: string;
  name: string;
  type: string;
  multi_select?: { options: { id?: string; name: string; color?: string }[] };
}
export interface DataSource {
  id: string;
  title: { plain_text?: string; text?: { content: string } }[];
  parent: { database_id?: string };
  properties: Record<string, NotionProperty>;
}
export const ALLOWED_TYPES = {
  title: ['title'],
  originalTitle: ['rich_text'],
  url: ['url'],
  tags: ['multi_select'],
  description: ['rich_text'],
  site: ['select', 'rich_text'],
  type: ['select'],
  source: ['select', 'rich_text'],
} as const;
export type Field = keyof typeof ALLOWED_TYPES;
export type Mapping = Record<Field, string | null>;
const preferences: Partial<Record<Field, RegExp>> = {
  originalTitle: /original|full title/i,
  url: /url|link/i,
  tags: /^(tags?|labels?)$/i,
  description: /desc|summary|excerpt/i,
  site: /site|domain|website/i,
  type: /^type$|kind|category/i,
  source: /^source$|via|from/i,
};
export function allows(field: Field, property: NotionProperty): boolean {
  return (ALLOWED_TYPES[field] as readonly string[]).includes(property.type);
}
export function autoMap(schema: DataSource): Mapping {
  const mapping = {} as Mapping;
  const used = new Set<string>(); // never map one Notion property to two fields
  for (const field of Object.keys(ALLOWED_TYPES) as Field[]) {
    const candidates = Object.entries(schema.properties).filter(
      ([name, prop]) => allows(field, prop) && !used.has(name),
    );
    const preferred = preferences[field];
    const match = preferred ? candidates.find(([name]) => preferred.test(name)) : candidates[0];
    mapping[field] =
      (match ?? (['title', 'url', 'tags'].includes(field) ? candidates[0] : undefined))?.[0] ?? null;
    if (mapping[field]) used.add(mapping[field]);
  }
  return mapping;
}
export function validMapping(mapping: Mapping, schema: DataSource): Mapping {
  // A field added after the destination was saved has no entry yet (a skipped field is
  // null): map it the way a new destination would, unless that property is taken.
  const auto = autoMap(schema);
  const used = new Set(Object.values(mapping).filter(Boolean));
  return Object.fromEntries(
    (Object.keys(ALLOWED_TYPES) as Field[]).map((field) => {
      const name = field in mapping ? mapping[field] : used.has(auto[field] ?? '') ? null : auto[field];
      return [field, name && schema.properties[name] && allows(field, schema.properties[name]) ? name : null];
    }),
  ) as Mapping;
}
export const optionName = (value: string): string =>
  value.replaceAll(',', ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
export function normalizeTags(tags: string[], existing: { name: string }[] = []): string[] {
  const known = new Map(existing.map((t) => [t.name.toLowerCase(), t.name]));
  const seen = new Set<string>();
  return tags.flatMap((tag) => {
    const clean = optionName(tag);
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) return [];
    seen.add(key);
    return [known.get(key) ?? clean];
  });
}
// Notion limits: 2000 chars per rich-text object (max 100 per array), 2000 chars per URL.
const richText = (value: string) => [{ type: 'text', text: { content: value.slice(0, 2000) } }];
const longText = (value: string) =>
  (value.match(/[\s\S]{1,2000}/g) ?? [])
    .slice(0, 100)
    .map((content) => ({ type: 'text', text: { content } }));
const notionUrl = (value: string | undefined) =>
  value && value.length <= 2000 && httpUrl(value) ? value : undefined;
export function buildPagePayload(
  dataSourceId: string,
  mapping: Mapping,
  schema: DataSource,
  request: CaptureRequest,
  meta: ClientMetadata,
): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const fields = validMapping(mapping, schema);
  const values = {
    title: meta.title ?? request.url,
    originalTitle: meta.originalTitle ?? meta.title,
    url: notionUrl(request.url),
    description: meta.description,
    site: siteName(request.url, meta),
    type: inferType(request.url, meta),
    source: request.source ?? 'api',
  };
  for (const field of Object.keys(fields) as Field[]) {
    const name = fields[field];
    if (!name) continue;
    const prop = schema.properties[name]!;
    if (field === 'tags') {
      properties[name] = {
        multi_select: normalizeTags(request.tags ?? [], prop.multi_select?.options).map((name) => ({ name })),
      };
      continue;
    }
    const value = values[field];
    if (!value) continue;
    if (prop.type === 'title' || prop.type === 'rich_text')
      properties[name] = { [prop.type]: richText(value) };
    else if (prop.type === 'url') properties[name] = { url: value };
    else if (prop.type === 'select' && optionName(value))
      properties[name] = { select: { name: optionName(value) } };
  }
  const children: unknown[] = [];
  const image = notionUrl(meta.image);
  if (image)
    children.push({ object: 'block', type: 'image', image: { type: 'external', external: { url: image } } });
  if (notionUrl(request.url))
    children.push({
      object: 'block',
      type: 'paragraph',
      paragraph: {
        rich_text: [
          {
            type: 'text',
            text: { content: (meta.title ?? request.url).slice(0, 2000), link: { url: request.url } },
          },
        ],
      },
    });
  // Notion renders the post itself; the caption below stays searchable text.
  const embed = instagramPostUrl(request.url);
  if (embed) children.push({ object: 'block', type: 'embed', embed: { url: embed } });
  if (meta.description)
    children.push({
      object: 'block',
      type: 'paragraph',
      paragraph: { rich_text: longText(meta.description) },
    });
  if (request.note)
    children.push({ object: 'block', type: 'quote', quote: { rich_text: longText(request.note) } });
  const icon = notionUrl(meta.favicon);
  return {
    parent: { type: 'data_source_id', data_source_id: dataSourceId },
    properties,
    children,
    ...(icon ? { icon: { type: 'external', external: { url: icon } } } : {}),
  };
}
