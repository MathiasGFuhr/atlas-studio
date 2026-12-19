import { getAtlasSupabase } from '../supabase/atlasSupabase'

/** Sessão existente do main; não aceita donos fornecidos por UI/modelo, sem fallback. */
export async function resolveNeuralOwner(): Promise<string | null> {
  try {
    const client = getAtlasSupabase()
    if (!client) return null
    const { data, error } = await client.auth.getSession()
    return error ? null : data.session?.user.id ?? null
  } catch { return null }
}
