// Shared by the Edge Function and admin UI. Treat provider responses as untrusted.
export const profiles = ['Fresh', 'Citrus', 'Floral', 'Woody', 'Amber', 'Gourmand', 'Fruity', 'Aquatic', 'Green', 'Aromatic', 'Spicy', 'Leather', 'Chypre', 'Fougère', 'Musky', 'Powdery'] as const
export type ScentProfile = (typeof profiles)[number]
// Presets are suggestions, not a closed list: houses also use their own labels.
export const concentrations = ['EDT', 'EDP', 'Parfum', 'Extrait', 'Elixir', 'EDC', 'Eau Fraîche', 'PDT', 'Esprit de Parfum', 'EDT Intense', 'EDP Intense', 'Parfum Intense', 'Extrait Intense', 'Cologne Intense', 'Perfume Oil', 'Attar'] as const
export type Concentration = string
export type ImportField = 'name' | 'brand' | 'profile' | 'gender' | 'occasions' | 'description' | 'top' | 'middle' | 'base'
export type ImportSource = {
  provider: '10ml'; id: string; url: string; importedAt: string; concentration: string; fields: ImportField[]
}
export type FragranceSuggestion = {
  id: string; name: string; brand: string; family: string; concentration: string
  supportedConcentration?: Concentration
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
  // Keep the first recognized family word as the primary profile. Descriptive
  // prefixes (for example tea or vetiver) must not hide a later known family.
  const words = family.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z]+/)
  const families: Record<string, ScentProfile> = {
    fresh: 'Fresh', citrus: 'Citrus', floral: 'Floral', woody: 'Woody', woods: 'Woody', oud: 'Woody',
    amber: 'Amber', oriental: 'Amber', gourmand: 'Gourmand', fruity: 'Fruity', fruit: 'Fruity',
    aquatic: 'Aquatic', marine: 'Aquatic', ozonic: 'Aquatic', green: 'Green', aromatic: 'Aromatic',
    spicy: 'Spicy', spice: 'Spicy', leather: 'Leather', chypre: 'Chypre', fougere: 'Fougère',
    musk: 'Musky', musky: 'Musky', powdery: 'Powdery',
  }
  for (const word of words) {
    if (Object.hasOwn(families, word)) return families[word]
  }
  return undefined
}

export function mapConcentration(value: string): FragranceSuggestion['supportedConcentration'] {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value)) return undefined
  const label = value.normalize('NFKC').trim().replace(/\s+/g, ' ')
  if (!label || label.length > 80) return undefined
  const plain = label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  if (['unknown', 'unknown concentration', 'unspecified', 'not specified', 'not available', 'n/a', 'na', 'none', 'null', '-', '—'].includes(plain)) return undefined
  const key = plain.replace(/\s*\((?:ed[ctp]|pdt)\)\s*$/, '').replace(/\s+spray$/, '').replace(/[^a-z0-9]/g, '')
  const aliases: Record<string, string> = {
    edt: 'EDT', eaudetoilette: 'EDT', edteaudetoilette: 'EDT', eaudetoiletteedt: 'EDT',
    edp: 'EDP', eaudeparfum: 'EDP', eaudeperfume: 'EDP', edpeaudeparfum: 'EDP', eaudeparfumedp: 'EDP',
    edc: 'EDC', eaudecologne: 'EDC', cologne: 'EDC', edceaudecologne: 'EDC', eaudecologneedc: 'EDC',
    parfum: 'Parfum', perfume: 'Parfum', pureparfum: 'Parfum', pureperfume: 'Parfum',
    extrait: 'Extrait', extraitdeparfum: 'Extrait', extraitdeperfume: 'Extrait', perfumeextract: 'Extrait',
    elixir: 'Elixir', eaufraiche: 'Eau Fraîche', pdt: 'PDT', parfumdetoilette: 'PDT',
    espritdeparfum: 'Esprit de Parfum',
    edtintense: 'EDT Intense', eaudetoiletteintense: 'EDT Intense',
    edpintense: 'EDP Intense', eaudeparfumintense: 'EDP Intense',
    parfumintense: 'Parfum Intense', perfumeintense: 'Parfum Intense',
    extraitintense: 'Extrait Intense', extraitdeparfumintense: 'Extrait Intense',
    cologneintense: 'Cologne Intense', eaudecologneintense: 'Cologne Intense',
    perfumeoil: 'Perfume Oil', perfumoil: 'Perfume Oil', oilperfume: 'Perfume Oil',
    attar: 'Attar', ittar: 'Attar',
  }
  // Preserve other names (including modifiers such as Absolu) for exact review.
  return Object.hasOwn(aliases, key) ? aliases[key] : label
}

export function concentrationKey(value?: string): string {
  return value ? mapConcentration(value)?.toLowerCase() ?? '' : ''
}

export function concentrationsMatch(first?: string, second?: string): boolean {
  const key = concentrationKey(first)
  return !!key && key === concentrationKey(second)
}

export function concentrationOptions(labels: readonly string[] = []): string[] {
  const options = new Map<string, string>()
  for (const label of [...concentrations, ...labels]) {
    const name = mapConcentration(label)
    if (name && !options.has(concentrationKey(name))) options.set(concentrationKey(name), name)
  }
  return [...options.values()]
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
