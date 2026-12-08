import { createClient } from 'npm:@supabase/supabase-js@2.119.2'
import { createLookupHandler } from './handler.ts'

const projectUrl = Deno.env.get('SUPABASE_URL')!
const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const admin = createClient(projectUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

Deno.serve(createLookupHandler({
  async authorize(token) {
    const client = createClient(projectUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const { data, error } = await client.auth.getUser(token)
    if (error || !data.user) return 'unauthorized'
    const access = await client.rpc('staff_fragrance_lookup_access')
    if (access.error?.code === '42501') return 'forbidden'
    if (access.error) throw access.error
    return access.data === true ? 'allowed' : 'limited'
  },
  async readCache(key) {
    const { data, error } = await admin.from('fragrance_lookup_cache').select('response').eq('key', key).gt('expires_at', new Date().toISOString()).maybeSingle()
    if (error) throw error
    return data?.response ?? null
  },
  async writeCache(key, response) {
    const now = new Date()
    // Remove expired entries so the cache stays bounded by recent admin activity.
    await admin.from('fragrance_lookup_cache').delete().lt('expires_at', now.toISOString())
    const { error } = await admin.from('fragrance_lookup_cache').upsert({ key, response, expires_at: new Date(now.getTime() + 300_000).toISOString() })
    if (error) throw error
  },
  fetch,
}))
