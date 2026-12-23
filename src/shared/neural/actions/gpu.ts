/** RunPod leases with explicit financial and time limits.
 * The renderer/model only names a production, an allowlisted GPU and bounded limits; never a Pod ID or a price. */
import { exactKeys, isIntegerIn, isNeuralProductionId, isUsdIn, type NeuralActionField, type NeuralActionSpec } from './common'

/** Same GPUs recommended by the canonical LTX-2.3 path (LTX_2_3_DEFAULT_TEMP_GPU_PRIORITY). */
export const NEURAL_GPU_TYPES = ['NVIDIA L40S', 'NVIDIA RTX PRO 5000 Blackwell', 'NVIDIA RTX 6000 Ada Generation',
  'NVIDIA RTX PRO 4500 Blackwell Server Edition', 'NVIDIA L40'] as const
export type NeuralGpuType = typeof NEURAL_GPU_TYPES[number]
export const NEURAL_GPU_MIN_MINUTES = 15
/** Canonical lifetime of a temporary Atlas Pod (TEMP_POD_MAX_LIFETIME_MINUTES). */
export const NEURAL_GPU_MAX_MINUTES = 180
/** Canonical absolute hourly ceiling (RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR). */
export const NEURAL_GPU_MAX_USD_PER_HOUR = 1.11
export const NEURAL_GPU_MAX_USD = 5

export type NeuralGpuAction =
  | { kind: 'rent_lipsync_gpu'; runId: string; gpuType: NeuralGpuType; minutes: number; maxMinutes: number; maxUsdPerHour: number; maxUsd: number }
  | { kind: 'adjust_gpu_lease'; leaseId: string; totalMinutes: number }
  | { kind: 'terminate_gpu_lease'; leaseId: string }
type Of<K extends NeuralGpuAction['kind']> = Extract<NeuralGpuAction, { kind: K }>

const minutes = (name: string, label: string, min: number): NeuralActionField =>
  ({ name, label, type: 'number', min, max: NEURAL_GPU_MAX_MINUTES, step: 1, ownerOnly: true })

const rent: NeuralActionSpec<Of<'rent_lipsync_gpu'>> = {
  kind: 'rent_lipsync_gpu', lane: 'gpu',
  fields: [
    { name: 'gpuType', label: 'GPU', type: 'choice', ownerOnly: true, choices: NEURAL_GPU_TYPES.map(value => ({ value, label: value.replace(/^NVIDIA /, '') })) },
    minutes('minutes', 'Tempo inicial (min)', NEURAL_GPU_MIN_MINUTES),
    minutes('maxMinutes', 'Tempo máximo autorizado (min)', NEURAL_GPU_MIN_MINUTES),
    { name: 'maxUsdPerHour', label: 'Tarifa máxima (US$/hora)', type: 'number', min: 0.1, max: NEURAL_GPU_MAX_USD_PER_HOUR, step: 0.01, ownerOnly: true },
    { name: 'maxUsd', label: 'Teto de compute (US$)', type: 'number', min: 0.1, max: NEURAL_GPU_MAX_USD, step: 0.01, ownerOnly: true },
  ],
  parse: x => exactKeys(x, ['kind', 'runId', 'gpuType', 'minutes', 'maxMinutes', 'maxUsdPerHour', 'maxUsd']) &&
    isNeuralProductionId(x.runId) && (NEURAL_GPU_TYPES as readonly unknown[]).includes(x.gpuType) &&
    isIntegerIn(x.minutes, NEURAL_GPU_MIN_MINUTES, NEURAL_GPU_MAX_MINUTES) &&
    isIntegerIn(x.maxMinutes, NEURAL_GPU_MIN_MINUTES, NEURAL_GPU_MAX_MINUTES) &&
    isUsdIn(x.maxUsdPerHour, 0.1, NEURAL_GPU_MAX_USD_PER_HOUR) && isUsdIn(x.maxUsd, 0.1, NEURAL_GPU_MAX_USD)
    ? { kind: 'rent_lipsync_gpu', runId: x.runId, gpuType: x.gpuType as NeuralGpuType, minutes: x.minutes, maxMinutes: x.maxMinutes,
      maxUsdPerHour: x.maxUsdPerHour, maxUsd: x.maxUsd } : null,
  catalog: { effect: 'write', cost: 'paid', reason: 'Aluga 1 GPU RunPod exclusiva de uma produção, com tarifa consultada antes do envio, teto de compute e parada remota no provedor. Armazenamento, rede e tributos ficam fora do teto. Confirmação nativa.' },
}
const adjust: NeuralActionSpec<Of<'adjust_gpu_lease'>> = {
  kind: 'adjust_gpu_lease', lane: 'gpu',
  fields: [minutes('totalMinutes', 'Duração total desde a contratação (min)', 1)],
  parse: x => exactKeys(x, ['kind', 'leaseId', 'totalMinutes']) && isNeuralProductionId(x.leaseId) && isIntegerIn(x.totalMinutes, 1, NEURAL_GPU_MAX_MINUTES)
    ? { kind: 'adjust_gpu_lease', leaseId: x.leaseId, totalMinutes: x.totalMinutes } : null,
  catalog: { effect: 'write', cost: 'paid', reason: 'Encurta ou estende uma GPU alugada pelo Neural, sempre dentro do teto já aprovado. O novo prazo é relido no provedor.' },
}
const terminate: NeuralActionSpec<Of<'terminate_gpu_lease'>> = {
  kind: 'terminate_gpu_lease', lane: 'gpu', fields: [],
  parse: x => exactKeys(x, ['kind', 'leaseId']) && isNeuralProductionId(x.leaseId) ? { kind: 'terminate_gpu_lease', leaseId: x.leaseId } : null,
  catalog: { effect: 'write', cost: 'local_free', reason: 'Exclui um Pod temporário comprovadamente exclusivo desta produção e sem job ativo; o encerramento é relido no provedor.' },
}
export const NEURAL_GPU_SPECS = [rent, adjust, terminate] as const
