/**
 * Handlers IPC canônicos do Atlas Creative Runtime & Professional Toolkit (Fase 10).
 * 100% aderente à auditoria `ipcRegistrationAudit.test.ts`.
 */

import { ipcMain } from 'electron'
import { IPC } from '../../shared/types'
import { defaultCreativeRuntimeService } from '../services/creativeRuntime/CreativeRuntimeService'
import { defaultDependencyManagerService } from '../services/creativeRuntime/DependencyManagerService'
import { defaultCreativeJobQueueService } from '../services/creativeRuntime/CreativeJobQueueService'
import { defaultDynamicMcpManagerService } from '../services/creativeRuntime/DynamicMcpManagerService'
import { defaultCreativeCodeLabRuntimeService } from '../services/creativeRuntime/CreativeCodeLabRuntimeService'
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
}
