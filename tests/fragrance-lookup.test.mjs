import test from 'node:test'
import assert from 'node:assert/strict'
import { applySelectedFields, concentrationKey, concentrationOptions, concentrationsMatch, defaultImportFields, lookupUrl, mapConcentration, mapProfile, normalizeFragrance, normalizeLookup, parseLookupRequest, profiles } from '../supabase/functions/_shared/fragrance.ts'
import { createLookupHandler } from '../supabase/functions/fragrance-lookup/handler.ts'

const record = {
  id: 'dior-sauvage-edp', name: 'Sauvage Eau de Parfum', house: 'Dior', family: 'Aromatic fougere', gender: 'men', concentration: 'EDP',
  character: 'A deeper, vanilla-tinged take on Sauvage.', pyramid: { top: ['Bergamot', 'bergamot'], heart: ['Lavender'], base: ['Vanilla', 'Labdanum'] },
  occasions: ['daytime', 'casual', 'date night'],
}
const empty = { name: '', brand: '', profile: '', gender: '', occasions: '', description: '', top: '', middle: '', base: '' }
const result = { results: [normalizeFragrance(record)], relaxed: false }
const post = (body, token = 'staff-token') => new Request('https://example.com/fragrance-lookup', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
function setup(overrides = {}) {
  const calls = { fetch: 0, writes: 0 }
  const handler = createLookupHandler({
    authorize: async () => 'allowed', readCache: async () => null, writeCache: async () => { calls.writes++ },
    fetch: async () => { calls.fetch++; return Response.json({ results: [record], relaxed: false }) }, ...overrides,
  })
  return { handler, calls }
}

test('maps expanded families without forcing unfamiliar families into Fresh', () => {
  assert.equal(mapProfile('Amber floral'), 'Amber')
  assert.equal(mapProfile('Gourmand vanilla'), 'Gourmand')
  assert.equal(mapProfile('Fougère aromatic'), 'Fougère')
  assert.equal(mapProfile('Chypre fruity'), 'Chypre')
  assert.equal(mapProfile('Invented family'), undefined)
  assert.equal(mapProfile('constructor'), undefined)
  assert.equal(new Set(profiles).size, 16)
})

test('unrecognized family prefixes fall back to the next recognized word', () => {
  for (const [family, profile] of [
    ['tea musky', 'Musky'], ['vetiver woody', 'Woody'], ['Tea-Musky', 'Musky'],
    ['vetiver / woody', 'Woody'], ['  tea, musky  ', 'Musky'], ['tea soft musky', 'Musky'],
    ['white floral', 'Floral'], ['tea Fougère', 'Fougère'],
  ]) assert.equal(mapProfile(family), profile, family)
  assert.equal(mapProfile('Amber woody'), 'Amber')
  assert.equal(mapProfile('Woody musky'), 'Woody')
  assert.equal(mapProfile('tea vetiver'), undefined)
  assert.equal(mapProfile(''), undefined)
  assert.equal(mapProfile('constructor woody'), 'Woody')
})
test('matches actual concentrations and keeps Elixir distinct from Extrait', () => {
  assert.equal(mapConcentration('eau de parfum'), 'EDP')
  assert.equal(mapConcentration('Extrait de Parfum'), 'Extrait')
  assert.equal(mapConcentration('Parfum'), 'Parfum')
  assert.equal(mapConcentration('Elixir'), 'Elixir')
  assert.equal(mapConcentration(' ELIXIR '), 'Elixir')
  assert.equal(mapConcentration('Unknown concentration'), undefined)
})
test('recognizes abbreviations, punctuation and full concentration labels', () => {
  const aliases = [
    ['EDT', 'EDT'], ['EdT', 'EDT'], ['E.D.T.', 'EDT'], ['eau de toilette', 'EDT'],
    ['Eau de Toilette (EDT)', 'EDT'], ['EDT (Eau de Toilette)', 'EDT'], ['Eau de Toilette Spray', 'EDT'],
    ['E.D.P.', 'EDP'], ['Eau de Parfum (EDP)', 'EDP'], ['eau de cologne', 'EDC'], ['EdC', 'EDC'],
    ['Parfum', 'Parfum'], ['Pure Perfume', 'Parfum'], ['extrait de parfum', 'Extrait'],
    ['eau fraiche', 'Eau Fraîche'], ['EAU FRAÎCHE', 'Eau Fraîche'], ['Parfum de Toilette', 'PDT'],
    ['Esprit de Parfum', 'Esprit de Parfum'], ['Eau de Parfum Intense', 'EDP Intense'],
    ['Eau de Toilette Intense', 'EDT Intense'], ['Perfume Oil', 'Perfume Oil'], ['Ittar', 'Attar'],
  ]
  for (const [input, expected] of aliases) assert.equal(mapConcentration(input), expected, input)
})

test('preserves unfamiliar labels and modifiers instead of rejecting or substituting them', () => {
  for (const label of ['Eau de Senteur', 'Parfum Absolu', 'EDP Extreme', 'Elixir Intense', 'Brand Special Concentrate', 'Body Mist', 'Solid Perfume']) {
    assert.equal(mapConcentration(label), label)
    assert.ok(concentrationsMatch(label, `  ${label.toUpperCase()}  `))
  }
  for (const [first, second] of [['Parfum', 'Extrait'], ['EDT', 'EDP'], ['EDP Intense', 'EDP'], ['Elixir', 'Extrait'], ['Parfum Absolu', 'Parfum']]) {
    assert.equal(concentrationsMatch(first, second), false)
  }
  assert.ok(concentrationsMatch('Eau de Cologne', 'EDC'))
  assert.ok(concentrationsMatch('e.d.t.', 'EDT'))
})

test('blank, placeholder, oversized and control-character concentrations need manual review', () => {
  for (const label of ['', '  ', 'Unknown', 'N/A', 'Unspecified', 'x'.repeat(81), 'EDT\u0000', 'EDT\n']) assert.equal(mapConcentration(label), undefined)
  assert.equal(concentrationsMatch('', ''), false)
  assert.equal(concentrationsMatch(undefined, 'EDT'), false)
})

test('custom concentration choices appear in filters and aliases do not create duplicates', () => {
  const options = concentrationOptions(['Eau de Cologne', 'edc', 'Brand Special Concentrate', 'brand special concentrate', 'N/A'])
  assert.ok(options.includes('Parfum') && options.includes('EDC') && options.includes('EDT'))
  assert.ok(options.includes('Brand Special Concentrate'))
  assert.equal(options.filter((value) => concentrationKey(value) === 'edc').length, 1)
  assert.equal(options.filter((value) => concentrationKey(value) === 'brand special concentrate').length, 1)
  assert.ok(!options.includes('N/A'))
})

test('normalizes notes, occasions and audience while keeping missing pyramids absent', () => {
  const suggestion = normalizeFragrance(record)
  assert.deepEqual(suggestion.notes, [['Bergamot'], ['Lavender'], ['Vanilla', 'Labdanum']])
  assert.deepEqual(suggestion.occasions, ['Everyday', 'Date night'])
  assert.equal(suggestion.gender, 'Masculine')
  assert.equal(normalizeFragrance({ ...record, pyramid: null }).notes, undefined)
  assert.equal(normalizeFragrance({ ...record, gender: null }).gender, undefined)
  assert.equal(normalizeFragrance({ name: 'Missing ID and house' }), null)
})
test('bounds provider text and keeps complete note tags within editor limits', () => {
  const suggestion = normalizeFragrance({ ...record, character: 'x'.repeat(2000), pyramid: { top: Array.from({ length: 30 }, (_, i) => `${i}${'x'.repeat(78)}`), heart: [], base: [] } })
  assert.equal(suggestion.description.length, 1500)
  assert.ok(suggestion.notes[0].join(', ').length <= 300)
})
test('rejects fuzzy, missing and substituted detail responses', () => {
  for (const response of [
    { found: false }, { found: true, exact: false, perfume: record },
    { found: true, exact: true, perfume: { ...record, id: 'different-edt' } },
  ]) assert.throws(() => normalizeLookup(response, record.id), /exact perfume/)
  assert.equal(normalizeLookup({ found: true, exact: true, perfume: record }, record.id).results[0].id, record.id)
})
test('selects empty fields while preserving existing manual corrections', () => {
  const current = { ...empty, description: 'My corrected description', top: 'My corrected notes', profile: 'Woody' }
  const defaults = defaultImportFields(current, result.results[0], true)
  assert.ok(!defaults.includes('description') && !defaults.includes('top') && !defaults.includes('profile'))
  const patch = applySelectedFields(current, result.results[0], defaults, true)
  assert.equal(patch.description, undefined)
  assert.equal(patch.top, undefined)
  assert.equal(patch.middle, 'Lavender')
  assert.deepEqual(applySelectedFields(current, result.results[0], ['description'], true), { description: record.character })
})
test('new listing defaults can be imported until staff edits them', () => {
  const current = { ...empty, profile: 'Fresh', gender: 'Unisex' }
  assert.ok(defaultImportFields(current, result.results[0], true, ['profile', 'gender']).includes('gender'))
  assert.ok(!defaultImportFields(current, result.results[0], true).includes('gender'))
})
test('never imports another concentration’s description or notes', () => {
  const patch = applySelectedFields(empty, result.results[0], Object.keys(empty), false)
  assert.equal(patch.name, record.name)
  assert.equal(patch.description, undefined)
  assert.equal(patch.top, undefined)
  assert.ok(!defaultImportFields(empty, result.results[0], false).includes('base'))
})
test('does not erase values when provider fields are absent or already match', () => {
  const missing = normalizeFragrance({ ...record, character: null, pyramid: null })
  assert.deepEqual(applySelectedFields(empty, missing, ['description', 'top'], true), {})
  assert.deepEqual(applySelectedFields({ ...empty, name: record.name }, result.results[0], ['name'], true), {})
})
test('validates lookup requests and pins all outbound URLs to 10ML', () => {
  for (const body of [{ kind: 'search', query: 'a' }, { kind: 'search', query: 'a'.repeat(121) }, { kind: 'detail', id: '../usage' }, { kind: 'detail', id: 'https://evil.com' }, { kind: 'search', query: 'Dior', cursor: '../' }]) assert.throws(() => parseLookupRequest(body))
  const request = parseLookupRequest({ kind: 'search', query: ' Dior   Sauvage ', cursor: 'bzM' })
  const url = lookupUrl(request)
  assert.equal(url.origin, 'https://mcp.10ml.com')
  assert.equal(url.searchParams.get('q'), 'Dior Sauvage')
  assert.equal(url.searchParams.get('cursor'), 'bzM')
  assert.equal(url.searchParams.get('format'), 'detailed')
})
test('preflight is public but all lookups require authentication and staff membership', async () => {
  const { handler, calls } = setup()
  assert.equal((await handler(new Request('https://example.com', { method: 'OPTIONS' }))).status, 204)
  assert.equal((await handler(new Request('https://example.com'))).status, 405)
  assert.equal((await handler(post({ kind: 'search', query: 'Dior' }, ''))).status, 401)
  for (const [access, status] of [['unauthorized', 401], ['forbidden', 403], ['limited', 429]]) {
    const { handler, calls } = setup({ authorize: async () => access })
    const response = await handler(post({ kind: 'search', query: 'Dior' }))
    assert.equal(response.status, status)
    assert.equal(calls.fetch, 0)
    if (status === 429) assert.equal(response.headers.get('Retry-After'), '60')
  }
  assert.equal(calls.fetch, 0)
})
test('invalid and oversized requests never reach the upstream API', async () => {
  const { handler, calls } = setup()
  assert.equal((await handler(post({ kind: 'search', query: 'ab' }))).status, 400)
  assert.equal((await handler(post({ kind: 'search', query: 'a'.repeat(3000) }))).status, 400)
  assert.equal(calls.fetch, 0)
})
test('shared cache prevents repeat upstream calls', async () => {
  const { handler, calls } = setup({ readCache: async () => result })
  const response = await handler(post({ kind: 'search', query: 'Sauvage' }))
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), result)
  assert.equal(calls.fetch, 0)
  assert.equal(calls.writes, 0)
})

test('Sauvage Elixir can import its notes and description only into an Elixir variant', () => {
  const elixir = normalizeFragrance({ ...record, id: 'dior-sauvage-elixir', name: 'Sauvage Elixir', concentration: 'Elixir' })
  assert.equal(elixir.supportedConcentration, 'Elixir')
  for (const target of ['EDT', 'EDP', 'Extrait', 'Elixir']) {
    const patch = applySelectedFields(empty, elixir, ['description', 'top'], target === elixir.supportedConcentration)
    assert.deepEqual(patch, target === 'Elixir' ? { description: record.character, top: 'Bergamot' } : {})
  }
})

test('cached Elixir results use the current mapping without waiting for cache expiry', async () => {
  const elixir = normalizeFragrance({ ...record, id: 'dior-sauvage-elixir', concentration: 'Elixir' })
  delete elixir.supportedConcentration // Snapshot cached before Elixir was supported.
  const { handler, calls } = setup({ readCache: async () => ({ results: [elixir], relaxed: false }) })
  const response = await handler(post({ kind: 'search', query: 'Sauvage Elixir' }))
  assert.equal(response.status, 200)
  assert.equal((await response.json()).results[0].supportedConcentration, 'Elixir')
  assert.equal(calls.fetch, 0)
})
test('cached Parfum, EDC and custom labels become importable without losing their identity', async () => {
  const cached = ['Parfum', 'eau de cologne', 'Brand Special Concentrate'].map((concentration, index) => ({ ...normalizeFragrance(record), id: `custom-${index}`, concentration, supportedConcentration: undefined }))
  const { handler, calls } = setup({ readCache: async () => ({ results: cached, relaxed: false }) })
  const response = await handler(post({ kind: 'search', query: 'Example perfume' }))
  const { results } = await response.json()
  assert.deepEqual(results.map((item) => item.supportedConcentration), ['Parfum', 'EDC', 'Brand Special Concentrate'])
  assert.deepEqual(results.map((item) => item.concentration), ['Parfum', 'eau de cologne', 'Brand Special Concentrate'])
  assert.equal(calls.fetch, 0)
})

test('cache misses fetch validated results and cache them', async () => {
  const { handler, calls } = setup()
  const response = await handler(post({ kind: 'search', query: 'Sauvage' }))
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), result)
  assert.equal(calls.fetch, 1)
  assert.equal(calls.writes, 1)
})

test('old cached families receive the current profile mapping before returning to the editor', async () => {
  const cached = [
    { ...normalizeFragrance(record), id: 'tea-example', family: 'tea musky', profile: undefined },
    { ...normalizeFragrance(record), id: 'vetiver-example', family: 'vetiver woody', profile: undefined },
  ]
  const { handler, calls } = setup({ readCache: async () => ({ results: cached, relaxed: false }) })
  const response = await handler(post({ kind: 'search', query: 'Example perfume' }))
  assert.equal(response.status, 200)
  assert.deepEqual((await response.json()).results.map((item) => item.profile), ['Musky', 'Woody'])
  assert.equal(calls.fetch, 0)
})

test('unsupported brand coverage is explained separately from provider outages', async () => {
  const { handler, calls } = setup({ fetch: async () => Response.json({ error: {
    code: 'invalid_request', message: 'That is not covered by the 10ML Fragrance Index. Use search_perfumes to browse perfumes or list_houses to browse houses.',
  } }, { status: 400 }) })
  const response = await handler(post({ kind: 'search', query: 'Chanel' }))
  assert.equal(response.status, 400)
  assert.match((await response.json()).error, /brand or perfume is not covered by 10ML/)
  assert.equal(calls.writes, 0)
  const otherError = setup({ fetch: async () => Response.json({ error: { code: 'invalid_request', message: 'Other error' } }, { status: 400 }) })
  assert.equal((await otherError.handler(post({ kind: 'search', query: 'Dior' }))).status, 502)
})
test('cache failures do not break the lookup', async () => {
  const { handler, calls } = setup({ readCache: async () => { throw Error('offline') }, writeCache: async () => { throw Error('offline') } })
  assert.equal((await handler(post({ kind: 'search', query: 'Sauvage' }))).status, 200)
  assert.equal(calls.fetch, 1)
})
test('provider failures give recoverable errors without caching bad data', async () => {
  for (const fetch of [async () => { throw Error('timeout') }, async () => new Response('failure', { status: 500 }), async () => Response.json({ wrong: 'shape' }), async () => new Response('<html>')]) {
    const { handler, calls } = setup({ fetch })
    assert.equal((await handler(post({ kind: 'search', query: 'Sauvage' }))).status, 502)
    assert.equal(calls.writes, 0)
  }
  const { handler } = setup({ fetch: async () => new Response('', { status: 429 }) })
  assert.equal((await handler(post({ kind: 'search', query: 'Sauvage' }))).status, 429)
})
test('detail requests use the selected stable ID and reject wrong variants', async () => {
  let called
  const { handler } = setup({ fetch: async (url) => { called = url; return Response.json({ found: true, exact: true, perfume: record }) } })
  assert.equal((await handler(post({ kind: 'detail', id: record.id }))).status, 200)
  assert.equal(called.pathname, `/api/v1/perfumes/${record.id}`)
  assert.equal((await handler(post({ kind: 'detail', id: 'dior-sauvage-edt' }))).status, 502)
})

test('detailed search supplies independent EDT and EDP snapshots for the import preview', async () => {
  const { handler } = setup({ fetch: async (url) => {
    // A selection needs no detail fetch: its importable values are already here.
    assert.equal(url.pathname, '/api/v1/perfumes')
    assert.equal(url.searchParams.get('format'), 'detailed')
    return Response.json({ results: [
      { ...record, id: 'bvlgari-pour-homme-edp', name: 'Pour Homme EDP', house: 'Bvlgari', concentration: 'EDP', character: 'EDP description', pyramid: { top: ['EDP top'], heart: [], base: [] } },
      { ...record, id: 'bvlgari-pour-homme-edt', name: 'Pour Homme EDT', house: 'Bvlgari', concentration: 'EDT', character: 'EDT description', pyramid: { top: ['EDT top'], heart: ['EDT middle'], base: ['EDT base'] } },
    ], relaxed: false })
  } })
  const response = await handler(post({ kind: 'search', query: 'Bvlgari Pour Homme' }))
  assert.equal(response.status, 200)
  const { results } = await response.json()
  const edt = results.find((item) => item.id === 'bvlgari-pour-homme-edt')
  assert.equal(edt.supportedConcentration, 'EDT')
  const patch = applySelectedFields(empty, edt, ['description', 'top', 'middle', 'base'], true)
  assert.deepEqual(patch, { description: 'EDT description', top: 'EDT top', middle: 'EDT middle', base: 'EDT base' })
  assert.deepEqual(applySelectedFields(empty, edt, ['description', 'top'], false), {})
})
