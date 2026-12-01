/**
 * Auditoria de Autonomia do Runtime de Produção (Seção 14):
 * Diferencia explicitamente os serviços internos de produção do Atlas Studio dos agentes de
 * desenvolvimento (Claude Code, Antigravity IDE, Codex CLI) e scripts externos de monitoramento.
 */

export interface AutonomousRuntimeReadinessReport {
  checkedAt: string
  selfContainedRuntime: boolean
  externalDevAgentsRequired: false
  externalMonitoringScriptsRequired: false
  devAgentsDifferentiationNote: string
  internalServices: {
    orchestratorActive: boolean
    flowGovernorActive: boolean
    comfyGlobalQueueActive: boolean
    persistentSqliteQueuesActive: boolean
    referenceBatchEngineActive: boolean
    sceneFrameBatchEngineActive: boolean
    nativeTimelineAndFfmpegExporterActive: boolean
    internalDiagnosticsActive: boolean
  }
  capabilities: {
    canStartProductions: boolean
    canCoordinateProviders: boolean
    canRecoverFailures: boolean
    canManageQueues: boolean
    canRunQc: boolean
    canAssembleVideos: boolean
    canExportMp4: boolean
  }
}

export function evaluateAutonomousRuntimeReadiness(input: {
  hasOrchestrator: boolean
  hasFlowGovernor: boolean
  hasComfyCoordinator: boolean
  hasPersistentQueueStore: boolean
  hasReferenceBatchService: boolean
  hasSceneFrameBatchService: boolean
  hasNativeTimelineAndExport: boolean
  hasDiagnosticsRegistry: boolean
}): AutonomousRuntimeReadinessReport {
  const internalServices = {
    orchestratorActive: input.hasOrchestrator,
    flowGovernorActive: input.hasFlowGovernor,
    comfyGlobalQueueActive: input.hasComfyCoordinator,
    persistentSqliteQueuesActive: input.hasPersistentQueueStore,
    referenceBatchEngineActive: input.hasReferenceBatchService,
    sceneFrameBatchEngineActive: input.hasSceneFrameBatchService,
    nativeTimelineAndFfmpegExporterActive: input.hasNativeTimelineAndExport,
    internalDiagnosticsActive: input.hasDiagnosticsRegistry,
  }

  const capabilities = {
    canStartProductions: input.hasOrchestrator,
    canCoordinateProviders: input.hasFlowGovernor && input.hasComfyCoordinator,
    canRecoverFailures: input.hasPersistentQueueStore && input.hasFlowGovernor && input.hasDiagnosticsRegistry,
    canManageQueues: input.hasPersistentQueueStore && input.hasFlowGovernor && input.hasComfyCoordinator,
    canRunQc: input.hasReferenceBatchService && input.hasSceneFrameBatchService,
    canAssembleVideos: input.hasNativeTimelineAndExport,
    canExportMp4: input.hasNativeTimelineAndExport,
  }

  const selfContainedRuntime = Object.values(capabilities).every(Boolean)

  return {
    checkedAt: new Date().toISOString(),
    selfContainedRuntime,
    externalDevAgentsRequired: false,
    externalMonitoringScriptsRequired: false,
    devAgentsDifferentiationNote:
      'Toda coordenação de produções, filas persistentes, recuperação de falhas, QC, montagem e exportação executa no runtime nativo do Atlas Studio, sem depender de sessões abertas do Claude Code, Antigravity IDE, Codex ou scripts externos de vigilância.',
    internalServices,
    capabilities,
  }
}
