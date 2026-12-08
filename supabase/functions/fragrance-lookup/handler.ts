import { lookupUrl, mapConcentration, mapProfile, normalizeLookup, parseLookupRequest } from '../_shared/fragrance.ts'
import type { LookupResult } from '../_shared/fragrance.ts'

type Dependencies = {
  authorize: (token: string) => Promise<'allowed' | 'unauthorized' | 'forbidden' | 'limited'>
  readCache: (key: string) => Promise<LookupResult | null>
  writeCache: (key: string, result: LookupResult) => Promise<void>
  fetch: typeof fetch
}
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

export function createLookupHandler(deps: Dependencies) {
  return async (request: Request): Promise<Response> => {
    const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(status === 429 ? { 'Retry-After': '60' } : {}) } })
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
    if (request.method !== 'POST') return reply({ error: 'Use POST for fragrance lookups.' }, 405)
    const token = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1]
    if (!token) return reply({ error: 'Sign in to look up fragrances.' }, 401)
    try {
      const access = await deps.authorize(token)
      if (access !== 'allowed') {
        const status = access === 'unauthorized' ? 401 : access === 'limited' ? 429 : 403
        return reply({ error: status === 429 ? 'Too many lookups. Wait a minute and try again.' : status === 401 ? 'Your session expired. Sign in again.' : 'This account does not have staff access.' }, status)
      }
      let input
      try {
        if (Number(request.headers.get('Content-Length')) > 2048) throw new Error('Lookup request is too large.')
        const body = await request.text()
        if (body.length > 2048) throw new Error('Lookup request is too large.')
        input = parseLookupRequest(JSON.parse(body))
      } catch (error) {
        return reply({ error: error instanceof SyntaxError ? 'Provide a valid lookup request.' : error instanceof Error ? error.message : 'Invalid lookup request.' }, 400)
      }
      const url = lookupUrl(input), key = url.toString()
      // A cache outage must not prevent staff from editing or looking up a perfume.
      const cached = await deps.readCache(key).catch(() => null)
      if (cached) return reply({ ...cached, results: cached.results.map((record) => ({
        ...record, supportedConcentration: mapConcentration(record.concentration), profile: mapProfile(record.family),
      })) })
      let response: Response
      try {
        response = await deps.fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(12_000), redirect: 'error' })
      } catch {
        return reply({ error: '10ML is unavailable or took too long. Try again, or enter details manually.' }, 502)
      }
      if (response.status === 400 && input.kind === 'search') {
        const body = await response.json().catch(() => null)
        if (body?.error?.code === 'invalid_request' && typeof body.error.message === 'string'
          && body.error.message.includes('not covered by the 10ML Fragrance Index')) {
          return reply({ error: 'This brand or perfume is not covered by 10ML. Try a different search.' }, 400)
        }
      }
      if (!response.ok) return reply({ error: response.status === 429 ? '10ML is busy. Try again shortly, or enter details manually.' : '10ML could not load this perfume. Search again, or enter details manually.' }, response.status === 429 ? 429 : 502)
      let result: LookupResult
      try {
        result = normalizeLookup(await response.json(), input.kind === 'detail' ? input.id : undefined)
      } catch (error) {
        return reply({ error: error instanceof Error ? error.message : '10ML returned an unexpected response.' }, 502)
      }
      await deps.writeCache(key, result).catch(() => undefined)
      return reply(result)
    } catch {
      return reply({ error: 'Fragrance lookup could not load. Try again, or enter details manually.' }, 503)
    }
  }
}
