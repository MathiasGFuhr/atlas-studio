import type { NeuralActionFamily } from './types'
import { NEURAL_MAX_LIPSYNC_SCENES, type NeuralMediaAction } from '../../../../shared/neural/actions/media'
import type { NeuralProductionOption, NeuralProductionPreview, NeuralProductionScope } from '../../../../shared/neural/productionActions'
import { dispatchFlow, flowState, planFlow, reconcileFlow, recoverFlow } from './mediaFlow'
import { dispatchBudget, dispatchLipsync, planBudget, planLipsync, readyLipsyncScenes, reconcileBudget, reconcileLipsync, recoverBudget, recoverLipsync, suggestedCap } from './mediaGpu'
import { listMediaRuns } from './mediaScope'

const MAX_OPTIONS = 12
const SINGLE_SCENES = 2
const NO_CREDITS = { maxCreditsPerJob: 0, maxCreditsTotal: 0 }
async function preview(scope: NeuralProductionScope, action: NeuralMediaAction): Promise<NeuralProductionPreview> {
  switch (action.kind) {
    case 'authorize_production_budget': return (await planBudget(scope, action)).preview
    case 'generate_lipsync': return (await planLipsync(scope, action)).preview
    default: return (await planFlow(scope, action)).preview
  }
}
const DETAIL: Record<NeuralMediaAction['kind'], string> = {
  authorize_production_budget: 'Limite em dólar para GPU desta produção · não contrata nem gera nada.',
  generate_reference_batch: 'Flow gratuito · envia ingredientes locais · revisão humana.',
  generate_scene_frames: 'Flow gratuito · envia referências locais · revisão humana.',
  generate_broll: 'Flow · frame aprovado · sem upscale pago. Com tetos em 0, só o modelo gratuito; para usar o pago, informe os dois tetos.',
  generate_lipsync: 'ComfyUI próprio ou GPU RunPod dentro do teto aprovado.',
}

export const mediaFamily: NeuralActionFamily<NeuralMediaAction> = {
  id: 'media', label: 'Geração em lote',
  kinds: ['authorize_production_budget', 'generate_reference_batch', 'generate_scene_frames', 'generate_broll', 'generate_lipsync'],
  preview,
  async dispatch(scope, action, fingerprint, requestId, assertCurrent) {
    switch (action.kind) {
      case 'authorize_production_budget': return dispatchBudget(scope, action, fingerprint, requestId, assertCurrent)
      case 'generate_lipsync': return dispatchLipsync(scope, action, fingerprint, requestId, assertCurrent)
      default: return dispatchFlow(scope, action, fingerprint, requestId, assertCurrent)
    }
  },
  async reconcile(scope, action, evidenceId) {
    switch (action.kind) {
      case 'authorize_production_budget': return reconcileBudget(scope, action, evidenceId)
      case 'generate_lipsync': return reconcileLipsync(scope, action, evidenceId)
      default: return reconcileFlow(scope, action, evidenceId)
    }
  },
  async recover(scope, action, requestId) {
    switch (action.kind) {
      case 'authorize_production_budget': return recoverBudget(scope, action, requestId)
      case 'generate_lipsync': return recoverLipsync(scope, action, requestId)
      default: return recoverFlow(scope, action, requestId)
    }
  },
  async options(scope) {
    const options: NeuralProductionOption[] = []
    for (const run of await listMediaRuns(scope)) {
      const candidates: NeuralMediaAction[] = []
      // Each candidate is confirmed by its own preview; an unreadable or ineligible one is left out.
      try { candidates.push({ kind: 'authorize_production_budget', runId: run.id, maxRunpodUsd: suggestedCap(run, scope.ownerUserId) }) } catch { /* sem dados de custo */ }
      candidates.push({ kind: 'generate_reference_batch', runId: run.id })
      try {
        const state = flowState(run, scope.ownerUserId)
        candidates.push({ kind: 'generate_scene_frames', runId: run.id, sceneNumber: null }, { kind: 'generate_broll', runId: run.id, sceneNumber: null, ...NO_CREDITS },
          ...state.frames.slice(0, SINGLE_SCENES).map(r => ({ kind: 'generate_scene_frames' as const, runId: run.id, sceneNumber: r.scene.sceneNumber })),
          ...state.videos.slice(0, SINGLE_SCENES).map(r => ({ kind: 'generate_broll' as const, runId: run.id, sceneNumber: r.scene.sceneNumber, ...NO_CREDITS })))
        const ready = readyLipsyncScenes(run, scope.ownerUserId).map(r => r.scene.sceneNumber).sort((a, b) => a - b)
        if (ready.length) candidates.push({ kind: 'generate_lipsync', runId: run.id, sceneNumbers: ready.slice(0, NEURAL_MAX_LIPSYNC_SCENES) })
        if (ready.length > 1) candidates.push(...ready.slice(0, SINGLE_SCENES).map(n => ({ kind: 'generate_lipsync' as const, runId: run.id, sceneNumbers: [n] })))
      } catch { /* storyboard ilegível */ }
      for (const action of candidates) {
        if (options.length >= MAX_OPTIONS) return options
        try { options.push({ action, label: (action.kind === 'generate_broll' ? (await planFlow(scope, action, true)).preview : await preview(scope, action)).title, detail: DETAIL[action.kind] }) } catch { /* não elegível */ }
      }
    }
    return options
  },
}
