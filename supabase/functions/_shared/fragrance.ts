// Shared by the Edge Function and admin UI. Treat provider responses as untrusted.
export const profiles = ['Fresh', 'Citrus', 'Floral', 'Woody', 'Amber', 'Gourmand', 'Fruity', 'Aquatic', 'Green', 'Aromatic', 'Spicy', 'Leather', 'Chypre', 'Fougère', 'Musky', 'Powdery'] as const
export type ScentProfile = (typeof profiles)[number]
export type ImportField = 'name' | 'brand' | 'profile' | 'gender' | 'occasions' | 'description' | 'top' | 'middle' | 'base'
export type ImportSource = {
  provider: '10ml'; id: string; url: string; importedAt: string; concentration: string; fields: ImportField[]
}
export type FragranceSuggestion = {
  id: string; name: string; brand: string; family: string; concentration: string
  supportedConcentration?: 'EDT' | 'EDP' | 'Extrait'
  profile?: ScentProfile; gender?: 'Unisex' | 'Feminine' | 'Masculine'
  description: string; notes?: [string[], string[], string[]]; occasions: string[]
}
export type LookupResult = { results: FragranceSuggestion[]; relaxed: boolean; nextCursor?: string }

const object = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const text = (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) : ''
function tags(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const result: string[] = []
  for (const item of value.slice(0, 30)) {
    const tag = text(item, 80)
    if (tag && !result.some((entry) => entry.toLowerCase() === tag.toLowerCase()) && [...result, tag].join(', ').length <= 300) result.push(tag)
  }
  return result
}

export function mapProfile(family: string): ScentProfile | undefined {
  // Use the family head, rather than an arbitrary note or secondary accord.
  const head = family.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[\s/-]+/)[0]
  const families: Record<string, ScentProfile> = {
    fresh: 'Fresh', citrus: 'Citrus', floral: 'Floral', woody: 'Woody', woods: 'Woody', oud: 'Woody',
    amber: 'Amber', oriental: 'Amber', gourmand: 'Gourmand', fruity: 'Fruity', fruit: 'Fruity',
    aquatic: 'Aquatic', marine: 'Aquatic', ozonic: 'Aquatic', green: 'Green', aromatic: 'Aromatic',
    spicy: 'Spicy', spice: 'Spicy', leather: 'Leather', chypre: 'Chypre', fougere: 'Fougère',
    musk: 'Musky', musky: 'Musky', powdery: 'Powdery',
  }
  return Object.hasOwn(families, head) ? families[head] : undefined
}

export function mapConcentration(value: string): FragranceSuggestion['supportedConcentration'] {
  const concentration = value.trim().toLowerCase()
  if (['edt', 'eau de toilette'].includes(concentration)) return 'EDT'
  if (['edp', 'eau de parfum'].includes(concentration)) return 'EDP'
  if (['extrait', 'extrait de parfum'].includes(concentration)) return 'Extrait'
  // Parfum and Elixir are not assumed to be Extrait.
  return undefined
}

export function normalizeFragrance(value: unknown): FragranceSuggestion | null {
  const record = object(value)
  const id = text(record.id, 200), name = text(record.name, 80), brand = text(record.house, 80)
  if (!id || !name || !brand) return null
  const family = text(record.family, 120), concentration = text(record.concentration, 80)
  const pyramid = object(record.pyramid)
  const hasPyramid = ['top', 'heart', 'base'].every((key) => Array.isArray(pyramid[key]))
  const occasionNames: Record<string, string> = { daytime: 'Everyday', casual: 'Everyday', office: 'Office', professional: 'Office', 'date night': 'Date night', 'special occasion': 'Special occasion', evening: 'Evening', 'night out': 'Night out' }
  return {
    id, name, brand, family, concentration, supportedConcentration: mapConcentration(concentration), profile: mapProfile(family),
    gender: record.gender === 'men' ? 'Masculine' : record.gender === 'women' ? 'Feminine' : record.gender === 'unisex' ? 'Unisex' : undefined,
    description: text(record.character, 1500),
    notes: hasPyramid ? [tags(pyramid.top), tags(pyramid.heart), tags(pyramid.base)] : undefined,
    occasions: [...new Set(tags(record.occasions).map((item) => Object.hasOwn(occasionNames, item.toLowerCase()) ? occasionNames[item.toLowerCase()] : item))],
  }
}

export function normalizeLookup(value: unknown, detailId?: string): LookupResult {
  const body = object(value)
  if (detailId) {
    const record = normalizeFragrance(body.perfume)
    if (body.found !== true || body.exact !== true || !record || record.id !== detailId) throw new Error('10ML could not verify that exact perfume. Search again and choose a result.')
    return { results: [record], relaxed: false }
  }
  if (!Array.isArray(body.results)) throw new Error('10ML returned an unexpected response. Please try again.')
  return {
    results: body.results.slice(0, 10).map(normalizeFragrance).filter((item): item is FragranceSuggestion => item !== null),
    relaxed: body.relaxed === true, nextCursor: text(body.next_cursor, 64) || undefined,
  }
}

export type LookupRequest = { kind: 'search'; query: string; cursor?: string } | { kind: 'detail'; id: string }
export function parseLookupRequest(value: unknown): LookupRequest {
  const body = object(value)
  if (body.kind === 'search' && typeof body.query === 'string' && body.query.trim().length >= 3 && body.query.trim().length <= 120
    && (body.cursor === undefined || (typeof body.cursor === 'string' && /^[a-zA-Z0-9_=-]{1,64}$/.test(body.cursor)))) {
    return { kind: 'search', query: body.query.trim().replace(/\s+/g, ' '), cursor: body.cursor as string | undefined }
  }
  if (body.kind === 'detail' && typeof body.id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,199}$/.test(body.id)) return { kind: 'detail', id: body.id }
  throw new Error('Search with 3–120 characters, or select a valid perfume result.')
}

export function lookupUrl(request: LookupRequest): URL {
  const url = new URL(request.kind === 'detail' ? `https://mcp.10ml.com/api/v1/perfumes/${encodeURIComponent(request.id)}` : 'https://mcp.10ml.com/api/v1/perfumes')
  url.searchParams.set('format', 'detailed')
  if (request.kind === 'search') {
    url.searchParams.set('q', request.query)
    url.searchParams.set('limit', '10')
    if (request.cursor) url.searchParams.set('cursor', request.cursor)
  }
  return url
}

export function importValues(record: FragranceSuggestion): Partial<Record<ImportField, string>> {
  return {
    name: record.name, brand: record.brand, profile: record.profile, gender: record.gender,
    occasions: record.occasions.join(', ') || undefined, description: record.description || undefined,
    top: record.notes?.[0].join(', ') || undefined, middle: record.notes?.[1].join(', ') || undefined, base: record.notes?.[2].join(', ') || undefined,
  }
}

export function applySelectedFields(current: Record<ImportField, string>, record: FragranceSuggestion, selected: ImportField[], matchingVariant: boolean): Partial<Record<ImportField, string>> {
  const values = importValues(record)
  return Object.fromEntries(selected.filter((field) => values[field] && (matchingVariant || !['description', 'top', 'middle', 'base'].includes(field)))
    .map((field) => [field, values[field]]).filter(([field, value]) => current[field as ImportField] !== value))
}

export function defaultImportFields(current: Record<ImportField, string>, record: FragranceSuggestion, matchingVariant: boolean, untouchedDefaults: ImportField[] = []): ImportField[] {
  const values = importValues(record)
  return (Object.keys(values) as ImportField[]).filter((field) => values[field] && (!current[field].trim() || untouchedDefaults.includes(field))
    && (matchingVariant || !['description', 'top', 'middle', 'base'].includes(field)))
}
