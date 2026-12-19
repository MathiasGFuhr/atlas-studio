import { ipcMain } from 'electron'
import { z } from 'zod'
import { IPC } from '../../shared/types'
import { getAtlasSupabase } from '../services/supabase/atlasSupabase'
import { listNeuralLibrary, createNeuralMemory, reviewNeuralMemory } from '../services/neural/NeuralMemoryLibrary'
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

const scoped = { expectedAccountId: z.string().min(1).max(128), scope: z.enum(['user', 'artist', 'project']), targetId: z.string().min(1).max(128).nullable() }
const LibraryQuerySchema = z.object({ ...scoped, search: z.string().max(200).optional(), status: z.enum(['candidate', 'confirmed', 'all']).optional(), offset: z.number().int().min(0).max(100000).optional() }).strict()
const CreateMemorySchema = z.object({ ...scoped, title: z.string().trim().min(1).max(180), category: z.string().trim().min(1).max(80), text: z.string().trim().min(1).max(4000) }).strict()
const ReviewMemorySchema = z.object({ expectedAccountId: scoped.expectedAccountId, memoryId: z.string().min(1).max(128), expectedRevision: z.string().regex(/^[a-f0-9]{64}$/), decision: z.enum(['confirmed', 'dismissed', 'deleted']), text: z.string().trim().min(1).max(4000).optional() }).strict()

let registered = false
export function registerNeuralHandlers(): void {
  if (registered) return
  ipcMain.handle(IPC.neural.getSnapshot, async () => readNeuralSnapshot(await resolveNeuralOwner()))
  ipcMain.handle(IPC.neural.setEnabled, async (_event, input: unknown) => {
    const parsed = SetEnabledSchema.parse(input)
    const owner = await resolveNeuralOwner()
    return setNeuralEnabled(owner, parsed)
  })
  ipcMain.handle(IPC.neural.listLibrary, async (_e, input: unknown) => listNeuralLibrary(await resolveNeuralOwner(), LibraryQuerySchema.parse(input)))
  ipcMain.handle(IPC.neural.createMemory, async (_e, input: unknown) => createNeuralMemory(await resolveNeuralOwner(), CreateMemorySchema.parse(input)))
  ipcMain.handle(IPC.neural.reviewMemory, async (_e, input: unknown) => reviewNeuralMemory(await resolveNeuralOwner(), ReviewMemorySchema.parse(input)))
  registered = true
}
