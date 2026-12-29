/**
 * Handlers IPC canônicos do Atlas Creative Runtime & Professional Toolkit (Fase 10).
 * 100% aderente à auditoria `ipcRegistrationAudit.test.ts`.
 */

import path from 'node:path'
import { ipcMain } from 'electron'
import { IPC } from '../../shared/types'
import type { RemotionRenderRequest } from '../../shared/creativeRuntime/remotion'
import type { StockSourceId } from '../../shared/creativeEngine/stockAndResearch'
import type { StockApiProviderId } from '../../shared/creativeEngine/stockMediaConfig'
import { editorRepository } from '../repositories/editorRepository'
import { projectRepository } from '../repositories/projectRepository'
import { defaultCreativeToolkitService } from '../services/creativeEngine/CreativeToolkitService'
import {
  defaultStockFootageEngineService,
  type StockSearchRequest,
} from '../services/creativeEngine/StockFootageEngineService'
import { defaultStockMediaSecretStore } from '../services/creativeEngine/stockMediaSecretStore'
import { defaultCreativeRuntimeService } from '../services/creativeRuntime/CreativeRuntimeService'
import { defaultDependencyManagerService } from '../services/creativeRuntime/DependencyManagerService'
import { defaultCreativeJobQueueService } from '../services/creativeRuntime/CreativeJobQueueService'
import { defaultDynamicMcpManagerService } from '../services/creativeRuntime/DynamicMcpManagerService'
import { defaultCreativeCodeLabRuntimeService } from '../services/creativeRuntime/CreativeCodeLabRuntimeService'
import { defaultRemotionCompositionEngine } from '../services/creativeRuntime/RemotionCompositionEngine'
import { defaultMultiProjectCreativeScheduler } from '../services/creativeRuntime/MultiProjectCreativeScheduler'

let registered = false

export function registerCreativeRuntimeHandlers(): void {
  if (registered) return
  registered = true

  ipcMain.handle(IPC.creativeRuntime.getSnapshot, (_e, opts?: { forceRefresh?: boolean }) => {
    return defaultCreativeRuntimeService.getSnapshot({
      forceRefresh: Boolean(opts?.forceRefresh),
      persistRegistry: true,
    })
  })

  ipcMain.handle(
    IPC.creativeRuntime.prepareDependency,
    async (_e, input: { dependencyId: string; projectId?: string; runId?: string }) => {
      return defaultDependencyManagerService.prepareDependency({
        dependencyId: String(input?.dependencyId ?? ''),
        projectId: input?.projectId,
        runId: input?.runId,
        allowInstall: true,
      })
    },
  )

  ipcMain.handle(IPC.creativeRuntime.listJobs, (_e, opts?: { projectId?: string; runId?: string }) => {
    return {
      jobs: defaultCreativeJobQueueService.listJobs({
        projectId: opts?.projectId,
        runId: opts?.runId,
      }),
      budget: defaultMultiProjectCreativeScheduler.computeDynamicBudget(),
    }
  })

  ipcMain.handle(IPC.creativeRuntime.cancelJob, (_e, jobId: string) => {
    return defaultCreativeJobQueueService.cancelJob(String(jobId ?? ''))
  })

  ipcMain.handle(IPC.creativeRuntime.getMcpStatus, () => {
    return {
      servers: defaultDynamicMcpManagerService.listServers(),
      ecosystemAudit: defaultDynamicMcpManagerService.getEvaluatedEcosystemAudit(),
    }
  })

  ipcMain.handle(IPC.creativeRuntime.listReusableRecipes, () => {
    return defaultCreativeCodeLabRuntimeService.listReusableRecipes()
  })

  ipcMain.handle(
    IPC.creativeRuntime.listRemotionCompositions,
    (_e, input: { editorProjectId: string; runId?: string }) => {
      const editorProjectId = String(input?.editorProjectId ?? '').trim()
      if (!editorProjectId) return []
      return defaultRemotionCompositionEngine.listCompositions({
        projectId: editorProjectId,
        runId: input?.runId?.trim() || undefined,
      })
    },
  )

  ipcMain.handle(
    IPC.creativeRuntime.getRemotionComposition,
    (_e, input: { editorProjectId: string; compositionId: string; version?: number; runId?: string }) => {
      const editorProjectId = String(input?.editorProjectId ?? '').trim()
      const compositionId = String(input?.compositionId ?? '').trim()
      if (!editorProjectId || !compositionId) return null
      return defaultRemotionCompositionEngine.getComposition({
        projectId: editorProjectId,
        compositionId,
        version: typeof input?.version === 'number' ? input.version : undefined,
        runId: input?.runId?.trim() || undefined,
      })
    },
  )

  ipcMain.handle(
    IPC.creativeRuntime.renderRemotionComposition,
    async (_e, req: RemotionRenderRequest) => {
      const editorProjectId = String(req?.editorProjectId ?? req?.projectId ?? '').trim()
      if (!editorProjectId) {
        throw new Error('Projeto do Editor obrigatório para renderizar composição Remotion.')
      }
      const authorizedInputRoots: string[] = []
      const edProj = editorRepository.getProject(editorProjectId)
      if (edProj?.musicProjectId) {
        const musicProj = projectRepository.get(edProj.musicProjectId)
        if (musicProj?.projectFolderPath) {
          authorizedInputRoots.push(path.resolve(musicProj.projectFolderPath))
        }
      }
      return defaultRemotionCompositionEngine.renderComposition(
        {
          ...req,
          projectId: editorProjectId,
          editorProjectId,
        },
        { authorizedInputRoots },
      )
    },
  )

  ipcMain.handle(
    IPC.creativeRuntime.deleteRemotionComposition,
    (_e, input: { editorProjectId: string; compositionId: string; version?: number; runId?: string }) => {
      const editorProjectId = String(input?.editorProjectId ?? '').trim()
      const compositionId = String(input?.compositionId ?? '').trim()
      if (!editorProjectId || !compositionId) return { deleted: 0 }
      return defaultRemotionCompositionEngine.deleteComposition({
        projectId: editorProjectId,
        compositionId,
        version: typeof input?.version === 'number' ? input.version : undefined,
        runId: input?.runId?.trim() || undefined,
      })
    },
  )

  // --- Bancos de Mídia Externos & Acervo Pessoal (credenciais DPAPI exclusivas do Main) ---
  const parseApiProvider = (raw: unknown): StockApiProviderId => {
    if (raw === 'pexels' || raw === 'pixabay') return raw
    throw new Error('Provedor de banco de mídia inválido (esperado: pexels ou pixabay).')
  }

  const parseStockSource = (raw: unknown): StockSourceId => {
    if (
      raw === 'pexels' ||
      raw === 'pixabay' ||
      raw === 'wikimedia_commons' ||
      raw === 'personal_library'
    ) {
      return raw
    }
    throw new Error('Fonte de mídia inválida.')
  }

  ipcMain.handle(IPC.stockMedia.getSnapshot, () => {
    return defaultStockMediaSecretStore.getSnapshot()
  })

  ipcMain.handle(
    IPC.stockMedia.saveApiKey,
    (_e, input: { provider: StockApiProviderId; apiKey: string }) => {
      const provider = parseApiProvider(input?.provider)
      const apiKey = typeof input?.apiKey === 'string' ? input.apiKey : ''
      const summary = defaultStockMediaSecretStore.saveApiKey(provider, apiKey)
      defaultCreativeToolkitService.getSnapshot({ forceRefresh: true })
      return {
        summary,
        snapshot: defaultStockMediaSecretStore.getSnapshot(),
      }
    },
  )

  ipcMain.handle(IPC.stockMedia.clearApiKey, (_e, providerRaw: StockApiProviderId) => {
    const provider = parseApiProvider(providerRaw)
    const summary = defaultStockMediaSecretStore.clearApiKey(provider)
    defaultCreativeToolkitService.getSnapshot({ forceRefresh: true })
    return {
      summary,
      snapshot: defaultStockMediaSecretStore.getSnapshot(),
    }
  })

  ipcMain.handle(
    IPC.stockMedia.testConnection,
    async (_e, input: { source: StockSourceId; sampleQuery?: string }) => {
      const source = parseStockSource(input?.source)
      const sampleQuery =
        typeof input?.sampleQuery === 'string' && input.sampleQuery.trim()
          ? input.sampleQuery.trim().slice(0, 80)
          : undefined
      const result = await defaultStockFootageEngineService.testConnection(source, {
        sampleQuery,
        persistResult: true,
      })
      defaultCreativeToolkitService.getSnapshot({ forceRefresh: true })
      return {
        result,
        snapshot: defaultStockMediaSecretStore.getSnapshot(),
      }
    },
  )

  ipcMain.handle(IPC.stockMedia.setWikimediaEnabled, (_e, enabled: boolean) => {
    defaultStockMediaSecretStore.setWikimediaEnabled(Boolean(enabled))
    defaultCreativeToolkitService.getSnapshot({ forceRefresh: true })
    return defaultStockMediaSecretStore.getSnapshot()
  })

  ipcMain.handle(
    IPC.stockMedia.addPersonalLibrary,
    (
      _e,
      input: { name?: string; rootDir: string; defaultAuthor?: string; defaultLicense?: string },
    ) => {
      defaultStockMediaSecretStore.addPersonalLibrary({
        name: typeof input?.name === 'string' ? input.name : undefined,
        rootDir: typeof input?.rootDir === 'string' ? input.rootDir : '',
        defaultAuthor: typeof input?.defaultAuthor === 'string' ? input.defaultAuthor : undefined,
        defaultLicense: typeof input?.defaultLicense === 'string' ? input.defaultLicense : undefined,
      })
      defaultCreativeToolkitService.getSnapshot({ forceRefresh: true })
      return defaultStockMediaSecretStore.getSnapshot()
    },
  )

  ipcMain.handle(IPC.stockMedia.removePersonalLibrary, (_e, id: string) => {
    defaultStockMediaSecretStore.removePersonalLibrary(String(id ?? ''))
    defaultCreativeToolkitService.getSnapshot({ forceRefresh: true })
    return defaultStockMediaSecretStore.getSnapshot()
  })

  ipcMain.handle(IPC.stockMedia.search, async (_e, req: StockSearchRequest) => {
    const query = typeof req?.query === 'string' ? req.query.trim().slice(0, 140) : ''
    if (!query) throw new Error('Informe um termo de pesquisa válido.')
    const mediaKind = req?.mediaKind === 'image' ? 'image' : 'video'
    const sources = Array.isArray(req?.sources)
      ? req.sources.filter(
          (s): s is StockSourceId =>
            s === 'pexels' || s === 'pixabay' || s === 'wikimedia_commons' || s === 'personal_library',
        )
      : undefined
    return defaultStockFootageEngineService.search({
      query,
      mediaKind,
      sources,
      preferredAspect:
        req?.preferredAspect === '9:16' || req?.preferredAspect === '1:1'
          ? req.preferredAspect
          : '16:9',
      minDurationSec: typeof req?.minDurationSec === 'number' ? req.minDurationSec : undefined,
      limitPerSource: typeof req?.limitPerSource === 'number' ? Math.min(12, Math.max(1, req.limitPerSource)) : 5,
    })
  })
}
