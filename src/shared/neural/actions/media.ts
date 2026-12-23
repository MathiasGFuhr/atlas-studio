import { exactKeys, isIntegerIn, isNeuralProductionId, isUsdIn, type NeuralActionField, type NeuralActionSpec } from './common'

export const NEURAL_MIN_RUNPOD_CAP_USD = 0.5
export const NEURAL_MAX_RUNPOD_CAP_USD = 200
export const NEURAL_MAX_LIPSYNC_SCENES = 24
export const NEURAL_MAX_CREDITS_PER_JOB = 1000
export const NEURAL_MAX_CREDITS_TOTAL = 20000

/** sceneNumber null = every eligible scene of the production.
 * Credit caps 0 and 0 = free modality only; both positive = paid modality within those caps. */
export type NeuralMediaAction =
  | { kind: 'authorize_production_budget'; runId: string; maxRunpodUsd: number }
  | { kind: 'generate_reference_batch'; runId: string }
  | { kind: 'generate_scene_frames'; runId: string; sceneNumber: number | null }
  | { kind: 'generate_broll'; runId: string; sceneNumber: number | null; maxCreditsPerJob: number; maxCreditsTotal: number }
  | { kind: 'generate_lipsync'; runId: string; sceneNumbers: number[] }
type Of<K extends NeuralMediaAction['kind']> = Extract<NeuralMediaAction, { kind: K }>

const isScene = (x: unknown): x is number => isIntegerIn(x, 1, 9999)
const isSceneOrAll = (x: unknown): x is number | null => x === null || isScene(x)
const cap: NeuralActionField = {
  name: 'maxRunpodUsd', label: 'Teto total RunPod desta produção (US$)', type: 'number',
  min: NEURAL_MIN_RUNPOD_CAP_USD, max: NEURAL_MAX_RUNPOD_CAP_USD, step: 0.01, ownerOnly: true,
}

const budget: NeuralActionSpec<Of<'authorize_production_budget'>> = {
  kind: 'authorize_production_budget', lane: 'generation', fields: [cap],
  parse: x => exactKeys(x, ['kind', 'runId', 'maxRunpodUsd']) && isNeuralProductionId(x.runId) &&
    isUsdIn(x.maxRunpodUsd, NEURAL_MIN_RUNPOD_CAP_USD, NEURAL_MAX_RUNPOD_CAP_USD)
    ? { kind: 'authorize_production_budget', runId: x.runId, maxRunpodUsd: x.maxRunpodUsd } : null,
  catalog: { effect: 'write', cost: 'local_free', reason: 'Grava o teto RunPod da produção não autônoma; não contrata GPU nem gera mídia. Somente o dono altera o valor.' },
}
const references: NeuralActionSpec<Of<'generate_reference_batch'>> = {
  kind: 'generate_reference_batch', lane: 'generation', fields: [],
  parse: x => exactKeys(x, ['kind', 'runId']) && isNeuralProductionId(x.runId)
    ? { kind: 'generate_reference_batch', runId: x.runId } : null,
  catalog: { effect: 'write', cost: 'paid', reason: 'Lote canônico de referências somente na modalidade gratuita confirmada do Flow; revisão humana das imagens.' },
}
const frames: NeuralActionSpec<Of<'generate_scene_frames'>> = {
  kind: 'generate_scene_frames', lane: 'generation', fields: [],
  parse: x => exactKeys(x, ['kind', 'runId', 'sceneNumber']) && isNeuralProductionId(x.runId) && isSceneOrAll(x.sceneNumber)
    ? { kind: 'generate_scene_frames', runId: x.runId, sceneNumber: x.sceneNumber } : null,
  catalog: { effect: 'write', cost: 'paid', reason: 'Imagens do storyboard, em lote ou uma cena, somente na modalidade gratuita confirmada do Flow.' },
}
const broll: NeuralActionSpec<Of<'generate_broll'>> = {
  kind: 'generate_broll', lane: 'generation',
  fields: [
    { name: 'maxCreditsPerJob', label: 'Máximo de créditos por vídeo (0 = só gratuito)', type: 'number', min: 0, max: NEURAL_MAX_CREDITS_PER_JOB, step: 1, ownerOnly: true },
    { name: 'maxCreditsTotal', label: 'Teto total de créditos deste pedido (0 = só gratuito)', type: 'number', min: 0, max: NEURAL_MAX_CREDITS_TOTAL, step: 1, ownerOnly: true },
  ],
  parse: x => exactKeys(x, ['kind', 'runId', 'sceneNumber', 'maxCreditsPerJob', 'maxCreditsTotal']) && isNeuralProductionId(x.runId) && isSceneOrAll(x.sceneNumber) &&
    isIntegerIn(x.maxCreditsPerJob, 0, NEURAL_MAX_CREDITS_PER_JOB) && isIntegerIn(x.maxCreditsTotal, 0, NEURAL_MAX_CREDITS_TOTAL)
    ? { kind: 'generate_broll', runId: x.runId, sceneNumber: x.sceneNumber, maxCreditsPerJob: x.maxCreditsPerJob, maxCreditsTotal: x.maxCreditsTotal } : null,
  catalog: { effect: 'write', cost: 'paid', reason: 'Vídeos B-roll com frame aprovado: gratuitos, ou pagos dentro dos tetos de créditos que só o dono define. Sem upscale pago.' },
}
const lipsync: NeuralActionSpec<Of<'generate_lipsync'>> = {
  kind: 'generate_lipsync', lane: 'generation', fields: [],
  parse: x => exactKeys(x, ['kind', 'runId', 'sceneNumbers']) && isNeuralProductionId(x.runId) &&
    Array.isArray(x.sceneNumbers) && x.sceneNumbers.length > 0 && x.sceneNumbers.length <= NEURAL_MAX_LIPSYNC_SCENES &&
    x.sceneNumbers.every(isScene) && new Set(x.sceneNumbers).size === x.sceneNumbers.length
    ? { kind: 'generate_lipsync', runId: x.runId, sceneNumbers: [...x.sceneNumbers].sort((a: number, b: number) => a - b) } : null,
  catalog: { effect: 'write', cost: 'paid', reason: 'LipSync pela fila canônica: ComfyUI próprio ou GPU RunPod temporária dentro do teto aprovado pelo dono.' },
}
export const NEURAL_MEDIA_SPECS = [budget, references, frames, broll, lipsync] as const
