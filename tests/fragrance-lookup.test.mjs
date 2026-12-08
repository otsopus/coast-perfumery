import test from 'node:test'
import assert from 'node:assert/strict'
import { applySelectedFields, defaultImportFields, lookupUrl, mapConcentration, mapProfile, normalizeFragrance, normalizeLookup, parseLookupRequest, profiles } from '../supabase/functions/_shared/fragrance.ts'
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
test('matches actual concentrations and never treats Parfum or Elixir as Extrait', () => {
  assert.equal(mapConcentration('eau de parfum'), 'EDP')
  assert.equal(mapConcentration('Extrait de Parfum'), 'Extrait')
  assert.equal(mapConcentration('Parfum'), undefined)
  assert.equal(mapConcentration('Elixir'), undefined)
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
test('cache misses fetch validated results and cache them', async () => {
  const { handler, calls } = setup()
  const response = await handler(post({ kind: 'search', query: 'Sauvage' }))
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), result)
  assert.equal(calls.fetch, 1)
  assert.equal(calls.writes, 1)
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
