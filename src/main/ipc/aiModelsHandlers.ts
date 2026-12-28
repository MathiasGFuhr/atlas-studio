import fs from 'node:fs'
import path from 'node:path'
import { app, ipcMain } from 'electron'
import { z } from 'zod'
import { isAiProviderId, type AiProviderId } from '../../shared/aiModels/contracts'
import { IPC } from '../../shared/types'
import { getUserDataPath } from '../paths'
import { aiModelUsageRepository } from '../repositories/aiModelUsageRepository'
import { AiModelsHub } from '../services/aiModels/AiModelsHub'
import { AiModelsSecretStore } from '../services/aiModels/AiModelsSecretStore'
import { ModelServiceManager } from '../services/aiModels/ModelServiceManager'

const text = z.string().max(512)
const saveKeySchema = z.discriminatedUnion('provider', [
  z.object({ provider: z.literal('groq'), apiKey: text, noBillingConfirmed: z.boolean() }),
  z.object({ provider: z.literal('cerebras'), apiKey: text, noBillingConfirmed: z.boolean() }),
  z.object({ provider: z.literal('sambanova'), apiKey: text, noBillingConfirmed: z.boolean() }),
  z.object({ provider: z.literal('cloudflare'), accountId: text, apiKey: text, noBillingConfirmed: z.boolean() }),
  z.object({ provider: z.literal('google'), apiKey: text, noBillingConfirmed: z.boolean() }),
  z.object({ provider: z.literal('mistral'), apiKey: text, noBillingConfirmed: z.boolean() }),
  z.object({ provider: z.literal('openrouter'), apiKey: text, noBillingConfirmed: z.boolean() }),
])

function serviceBundlePath(): string {
  const packaged = path.join(process.resourcesPath ?? '', 'ai-models', 'service.mjs')
  return app.isPackaged || fs.existsSync(packaged) ? packaged : path.join(app.getAppPath(), 'build-runtime', 'ai-models', 'service.mjs')
}

function createHub(): AiModelsHub {
  const store = new AiModelsSecretStore()
  const service = new ModelServiceManager({ store, dataDir: path.join(getUserDataPath(), 'ai-models'), bundlePath: serviceBundlePath() })
  return new AiModelsHub({ store, service, usage: aiModelUsageRepository })
}

function parseProvider(value: unknown): AiProviderId {
  if (!isAiProviderId(value)) throw new Error('Provedor não aprovado.')
  return value
}

/** Mensagem para a tela, sem código interno e sem a chave digitada. */
function safeError(error: unknown, secrets: string[]): Error {
  let message = error instanceof Error ? error.message : 'Não foi possível salvar a chave.'
  for (const secret of secrets) if (secret.trim()) message = message.replaceAll(secret.trim(), '***')
  return new Error(message.replace(/^[A-Z_]+:\s*/, ''))
}

let registered = false
let sharedHub: AiModelsHub | undefined

export function getSharedAiModelsHub(): AiModelsHub {
  return (sharedHub ??= createHub())
}

/** A tela só escolhe o provedor: não existe canal para enviar texto a um modelo. */
export function registerAiModelsHandlers(injected?: AiModelsHub): AiModelsHub {
  if (injected) sharedHub = injected
  const hub = (): AiModelsHub => (sharedHub ??= createHub())
  if (registered) return hub()
  registered = true

  ipcMain.handle(IPC.aiModels.getSnapshot, async () => hub().getSnapshot())
  ipcMain.handle(IPC.aiModels.listUsage, async () => hub().listUsage())
  ipcMain.handle(IPC.aiModels.syncCatalog, async () => hub().syncCatalog())
  ipcMain.handle(IPC.aiModels.setEnabled, async (_event, value: unknown) => {
    if (typeof value !== 'boolean') throw new Error('Escolha ligado ou desligado.')
    return hub().setEnabled(value)
  })
  ipcMain.handle(IPC.aiModels.setAutoRotate, async (_event, value: unknown) => {
    if (typeof value !== 'boolean') throw new Error('Escolha ligado ou desligado.')
    return hub().setAutoRotate(value)
  })
  ipcMain.handle(IPC.aiModels.clearKey, async (_event, provider: unknown) => hub().clearKey(parseProvider(provider)))
  ipcMain.handle(IPC.aiModels.testProvider, async (_event, provider: unknown) => hub().testProvider(parseProvider(provider)))
  ipcMain.handle(IPC.aiModels.saveKey, async (_event, raw: unknown) => {
    const input = saveKeySchema.safeParse(raw)
    if (!input.success) throw new Error('Confira os dados da chave e tente de novo.')
    try {
      return await hub().saveKey(input.data)
    } catch (error) {
      throw safeError(error, [input.data.apiKey, input.data.provider === 'cloudflare' ? input.data.accountId : ''])
    }
  })
  return hub()
}
