import { FunctionsHttpError } from '@supabase/supabase-js'
import { getSupabaseClient } from './supabase'
import { mapConcentration, mapProfile } from '../supabase/functions/_shared/fragrance'
import type { LookupRequest, LookupResult } from '../supabase/functions/_shared/fragrance'

export async function lookupFragrances(request: LookupRequest, signal: AbortSignal): Promise<LookupResult> {
  const { data, error } = await getSupabaseClient().functions.invoke<LookupResult>('fragrance-lookup', { body: request, signal })
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const response = await error.context.json().catch(() => null)
      if (typeof response?.error === 'string') throw new Error(response.error)
    }
    throw new Error('Fragrance lookup could not connect. Try again, or enter details manually.')
  }
  if (!data || !Array.isArray(data.results)) throw new Error('Fragrance lookup returned an unexpected response.')
  // Re-evaluate labels here too so an older Edge Function or cached response
  // cannot hide a concentration the current editor supports.
  return { ...data, results: data.results.map((record) => ({
    ...record, supportedConcentration: mapConcentration(record.concentration), profile: mapProfile(record.family),
  })) }
}
