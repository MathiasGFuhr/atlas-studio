import type { AiStudioGenerationMode, AiStudioRun } from './types'

/** O que seria submetido ao Google Flow. Performances (ComfyUI) nunca dependem do modo manual. */
export type FlowGenerationTarget = 'reference_image' | 'scene_frame' | 'broll_video'

export const MANUAL_FLOW_MODE_ERROR_CODE = 'MANUAL_FLOW_MODE'

type RunModes = Pick<AiStudioRun, 'sceneGenerationMode' | 'referenceGenerationMode'>

export function isManualFlowMode(mode: AiStudioGenerationMode | null | undefined): boolean {
  return mode === 'manual_flow'
}

/** Verdadeiro quando o usuário gera à mão no Flow alguma etapa desta produção. */
export function runUsesManualFlow(run: RunModes | null | undefined): boolean {
  return Boolean(run && (isManualFlowMode(run.sceneGenerationMode) || isManualFlowMode(run.referenceGenerationMode)))
}

/**
 * Motivo do bloqueio de uma submissão automática ao Google Flow numa produção em modo manual, ou `null` quando
 * o Atlas pode gerar. No modo manual o usuário gera no Flow a partir do kit de prompts e importa os arquivos:
 * nada pode ser enviado ao Flow sozinho, nem por lote, nem pela fila, nem pelo agente.
 */
export function manualFlowBlockReason(run: RunModes | null | undefined, target: FlowGenerationTarget): string | null {
  if (!run) return null
  if (target === 'reference_image') {
    if (!isManualFlowMode(run.referenceGenerationMode)) return null
    return `${MANUAL_FLOW_MODE_ERROR_CODE}: as referências visuais desta produção são geradas manualmente no Google Flow. Use os prompts do kit e importe as imagens na tela de Referências.`
  }
  if (!isManualFlowMode(run.sceneGenerationMode)) return null
  const what = target === 'broll_video' ? 'os vídeos de B-roll' : 'os frames das cenas'
  return `${MANUAL_FLOW_MODE_ERROR_CODE}: ${what} desta produção são gerados manualmente no Google Flow. Use o kit de prompts e importe os arquivos pela pasta.`
}
