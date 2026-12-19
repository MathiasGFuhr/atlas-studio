import { ipcMain } from 'electron'
import { z } from 'zod'
import { IPC } from '../../shared/types'
import { getAtlasSupabase } from '../services/supabase/atlasSupabase'
import { readNeuralSnapshot, setNeuralEnabled } from '../services/neural/NeuralAccessPolicy'

const SetEnabledSchema = z.object({
  expectedAccountId: z.string().min(1).max(128),
  enabled: z.boolean(),
}).strict()

/** Reutiliza a sessão de conta existente. Sem busca de perfil, sem fallback compartilhado,
 * sem aceitar identidade do renderer e sem iniciar sessão por conta própria.
 */
async function resolveNeuralOwner(): Promise<string | null> {
  try {
    const client = getAtlasSupabase()
    if (!client) return null
    const { data, error } = await client.auth.getSession()
    return error ? null : data.session?.user.id ?? null
  } catch {
    return null
  }
}

let registered = false
export function registerNeuralHandlers(): void {
  if (registered) return
  ipcMain.handle(IPC.neural.getSnapshot, async () => readNeuralSnapshot(await resolveNeuralOwner()))
  ipcMain.handle(IPC.neural.setEnabled, async (_event, input: unknown) => {
    const parsed = SetEnabledSchema.parse(input)
    const owner = await resolveNeuralOwner()
    return setNeuralEnabled(owner, parsed)
  })
  registered = true
}
