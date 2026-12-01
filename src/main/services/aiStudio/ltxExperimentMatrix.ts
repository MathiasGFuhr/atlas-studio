import { createHmac } from 'node:crypto'
import {
  resolveLipsyncWorkflowProfile,
  resolveWorkflowFrameMath,
  verifyWorkflowCompilationPreservesFixedParameters,
} from '../../../shared/aiStudio/lipsyncWorkflowProfiles'
import { comfyDurationSeconds } from '../../../shared/lipSyncRefs'
import { sha256ExperimentInput, type ExperimentFile } from './ltxExperimentMedia'

export const LTX_EXPERIMENT_PRESETS = ['ltx-2.3', 'ltx-2.3-hq-a'] as const
type Preset = (typeof LTX_EXPERIMENT_PRESETS)[number]
type CandidateArm = 'A' | 'B' | 'C' | 'D' | 'D_control'

interface ExperimentPrompts {
  specialized: string
  withLyrics: string | null
}

export interface ExperimentMatrixScene {
  sceneId: string
  baselineVersion: number
  role: 'target' | 'positive_control'
  frame: ExperimentFile
  mix: ExperimentFile
  stem?: ExperimentFile
  matchedMix?: ExperimentFile
  historicalPrompt: string
  specializedByPreset: Record<Preset, ExperimentPrompts>
  audioDurationSec: number
  generationStartSec: number
  generationEndSec: number
  editStartSec: number
  editEndSec: number
  syncOffsetSec: number
}

interface MatrixArmInput {
  arm: CandidateArm
  prompt: string
  audio: ExperimentFile
  requiresWinner?: 'B' | 'C'
}

function candidateArms(scene: ExperimentMatrixScene, preset: Preset): MatrixArmInput[] {
  const { specialized, withLyrics } = scene.specializedByPreset[preset]
  const arms: MatrixArmInput[] = [
    { arm: 'A', prompt: scene.historicalPrompt, audio: scene.mix },
    { arm: 'B', prompt: specialized, audio: scene.mix },
  ]
  if (withLyrics) arms.push({ arm: 'C', prompt: withLyrics, audio: scene.mix })
  if (!scene.stem) return arms
  for (const [requiresWinner, prompt] of [['B', specialized], ['C', withLyrics]] as const) {
    if (!prompt) continue
    arms.push({ arm: 'D', prompt, audio: scene.stem, requiresWinner })
    if (scene.matchedMix) arms.push({ arm: 'D_control', prompt, audio: scene.matchedMix, requiresWinner })
  }
  return arms
}

function validateExperimentWindow(scene: ExperimentMatrixScene): number {
  const editDuration = scene.editEndSec - scene.editStartSec
  const genDuration = scene.generationEndSec - scene.generationStartSec
  if (![editDuration, genDuration, scene.syncOffsetSec, scene.audioDurationSec].every(Number.isFinite) ||
      scene.generationStartSec < 0 || scene.editStartSec < scene.generationStartSec || editDuration <= 0 ||
      scene.editEndSec > scene.generationEndSec ||
      Math.abs(scene.editStartSec - scene.generationStartSec - scene.syncOffsetSec) > 0.001 ||
      Math.abs(genDuration - scene.audioDurationSec) > 0.001 ||
      scene.syncOffsetSec + editDuration > scene.audioDurationSec + 0.001) {
    throw new Error(`Janela editorial, WAV ou offset inválido na cena ${scene.sceneId}.`)
  }
  const duration = comfyDurationSeconds(scene.audioDurationSec, 1)
  if (duration == null) throw new Error(`Duração inválida em ${scene.sceneId}.`)
  return duration
}

function compiledArm(
  scene: ExperimentMatrixScene,
  profile: ReturnType<typeof resolveLipsyncWorkflowProfile>,
  frameMath: ReturnType<typeof resolveWorkflowFrameMath>,
  seed: number,
  selection: MatrixArmInput,
  blindKey: Buffer,
) {
  const { arm, prompt, audio, requiresWinner } = selection
  if (!prompt.trim()) throw new Error(`Prompt vazio em ${scene.sceneId}/${arm}`)
  const blindId = createHmac('sha256', blindKey)
    .update(JSON.stringify([scene.sceneId, profile.profileId, seed, arm, requiresWinner]))
    .digest('hex').slice(0, 12)
  const sourceImageToken = 'experiment_frame'
  const sourceAudioToken = 'experiment_audio.wav'
  const compiled = verifyWorkflowCompilationPreservesFixedParameters(profile, {
    imageName: sourceImageToken,
    audioName: sourceAudioToken,
    prompt,
    seed,
    duration: frameMath.injectedDurationSec,
    outputPrefix: `experiment/${blindId}`,
  })
  if (!compiled.fixedParametersPreserved) throw new Error(`Compilação alterou parâmetros fixos para ${profile.profileId}`)
  return {
    arm,
    blindId,
    preset: profile.profileId,
    workflowTemplateSha256: profile.templateSha256,
    normalization: { imageNode: profile.mapping.imageNode, audioNode: profile.mapping.audioNode, sourceImageToken, sourceAudioToken },
    seed,
    seedsByNode: profile.mapping.seedNodes.map(({ node, field }, index) => ({ node, field, value: seed + index })),
    prompt,
    promptSha256: sha256ExperimentInput(prompt),
    frame: scene.frame,
    audio,
    workflowWithLocalTokens: compiled.compiledWorkflow,
    workflowSha256: sha256ExperimentInput(JSON.stringify(compiled.compiledWorkflow)),
    fixedParametersDigest: compiled.fixedParametersDigestCompiled,
    frameMath,
    stage: requiresWinner ? 'after_blinded_prompt_review' as const : 'prompt_comparison' as const,
    requiresWinner,
  }
}

/** Offline only. D entries are alternatives. Select one winner per preset and apply it to both seeds. */
export function buildLtxExperimentMatrix(
  scenes: readonly ExperimentMatrixScene[],
  seeds: readonly [number, number],
  blindKey: Buffer,
) {
  if (new Set(seeds).size !== 2 || seeds.some((seed) => !Number.isSafeInteger(seed) || seed < 0 || seed >= 2 ** 48 - 8)) {
    throw new Error('Forneça duas seeds distintas no intervalo seguro do ComfyUI.')
  }
  if (blindKey.length < 16) throw new Error('O identificador cego requer ao menos 128 bits de entropia.')
  if (new Set(scenes.map(({ sceneId }) => sceneId)).size !== scenes.length ||
      scenes.filter((scene) => scene.role === 'positive_control').length !== 1 ||
      !scenes.some((scene) => scene.role === 'target')) {
    throw new Error('O experimento requer alvos únicos e um controle positivo independente.')
  }
  const profiles = LTX_EXPERIMENT_PRESETS.map((preset) => resolveLipsyncWorkflowProfile({ preset }))
  const blocks = scenes.flatMap((scene) => {
    const injectedDurationSec = validateExperimentWindow(scene)
    return profiles.flatMap((profile) => {
      const preset = profile.selection.preset as Preset
      const frameMath = resolveWorkflowFrameMath(profile, injectedDurationSec)
      if (!frameMath.resolved || frameMath.satisfies8nPlus1Rule !== true || frameMath.fps !== 24 ||
          !frameMath.rawVideoDurationSec || frameMath.rawVideoDurationSec < scene.syncOffsetSec + scene.editEndSec - scene.editStartSec) {
        throw new Error(`Workflow ${preset}: frame math não cobre a janela editorial de ${scene.sceneId}.`)
      }
      return seeds.map((seed, index) => ({
        sceneId: scene.sceneId,
        role: scene.role,
        preset,
        seed,
        repeat: index > 0,
        renderWindowSec: scene.audioDurationSec,
        editWindow: { startSec: scene.editStartSec, endSec: scene.editEndSec, offsetSec: scene.syncOffsetSec },
        generationWindow: { startSec: scene.generationStartSec, endSec: scene.generationEndSec },
        arms: candidateArms(scene, preset).map((arm) => compiledArm(scene, profile, frameMath, seed, arm, blindKey)),
      }))
    })
  })
  const reviewRows = blocks.flatMap((block) => block.arms.map((arm) => ({
    blindId: arm.blindId,
    referenceScene: block.sceneId,
    editorialAudioOffsetSec: block.editWindow.offsetSec,
    editorialDurationSec: block.editWindow.endSec - block.editWindow.startSec,
    mouthVisibility: '',
    intervalFindings: '',
    verdict: '',
  }))).sort((a, b) => a.blindId.localeCompare(b.blindId))
  return {
    profiles: profiles.map((profile) => ({
      preset: profile.profileId,
      templateSha256: profile.templateSha256,
      topologyDigest: profile.topologyDigest,
      fixedParameters: profile.fixedParameters,
    })),
    blocks,
    reviewRows,
  }
}

/** Historical estimate from V01 LTX‑2.5 on RTX PRO 4500, not a live RunPod quote or a 2.3 benchmark. */
export function estimateLtxExperimentCost(matrix: ReturnType<typeof buildLtxExperimentMatrix>) {
  const usdPerHourAssumed = 0.72
  const renderMinPerVideoSecAssumed = 4.5 / 11
  const setupMinPerSessionAssumed = 2
  const slices = LTX_EXPERIMENT_PRESETS.flatMap((preset) => [
    { preset, stage: 'A_B_C', classify: (arm: CandidateArm) => arm === 'A' || arm === 'B' || arm === 'C' },
    { preset, stage: 'D_and_format_control_if_available', classify: (arm: CandidateArm) => arm === 'D' || arm === 'D_control' },
  ]).map(({ preset, stage, classify }) => {
    const blocks = matrix.blocks.filter((block) => block.preset === preset)
    const selectedArmCount = (block: (typeof blocks)[number]) =>
      new Set(block.arms.filter((arm) => classify(arm.arm)).map((arm) => arm.arm)).size
    const videos = blocks.reduce((count, block) => count + selectedArmCount(block), 0)
    const duration = blocks.reduce((sec, block) => sec + selectedArmCount(block) * block.renderWindowSec, 0)
    const minutes = videos ? setupMinPerSessionAssumed + renderMinPerVideoSecAssumed * duration : 0
    return { preset, stage, videos, estimatedMinutes: Number(minutes.toFixed(1)), estimatedUsd: Number((minutes * usdPerHourAssumed / 60).toFixed(3)) }
  })
  return {
    basis: 'Cenário histórico nominal de 01/12/2026, 4,5 min por 11 s LTX-2.5. Para LTX-2.3 usa a mesma premissa de planejamento, sem benchmark comparável, disponibilidade ou cotação atual.',
    usdPerHourAssumed,
    renderMinPerVideoSecAssumed,
    setupMinPerSessionAssumed,
    slices,
    nominalUsd: Number(slices.reduce((sum, slice) => sum + slice.estimatedUsd, 0).toFixed(2)),
  }
}
