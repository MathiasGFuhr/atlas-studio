import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_COMFY_WORKFLOW_PRESET,
  getBuiltInComfyWorkflow,
  normalizeComfyConfig,
  type ComfyApiWorkflow,
} from '../comfy'
import {
  resolveLipsyncWorkflowProfile,
  resolveWorkflowFrameMath,
  verifyWorkflowCompilationPreservesFixedParameters,
} from './lipsyncWorkflowProfiles'
import {
  assessGpuTechnicalEligibility,
  getEffectiveWorkflowMinimumVramGb,
  getWorkflowMinimumVramGb,
  resolveGpuHardwareProfile,
} from '../runpodGpuSelection'

const HQ_A_IMMUTABLE_SHA256 = 'd4fa4020a909486e649f708cd02cb87ae19e5e98cbc4363412cb53529756b621'
const ORIGINAL_IMMUTABLE_SHA256 = '4d40cb5eee4bc88032f93641d893edc1932f6e31f69be6054803bea0acf7dad4'

/** Nós nativos confirmados diretamente no código-fonte do ComfyUI v0.44.0 (zero custom nodes). */
const COMFYUI_V0440_CORE_NODE_TYPES = new Set([
  'LoadImage',
  'LoadAudio',
  'SaveVideo',
  'LoraLoader',
  'LoraLoaderModelOnly',
  'ResizeImageMaskNode',
  'ResizeImagesByLongerEdge',
  'LTXVAudioVAELoader',
  'LTXVEmptyLatentAudio',
  'LTXVAudioVAEEncode',
  'SolidMask',
  'SetLatentNoiseMask',
  'KSamplerSelect',
  'LTXAVTextEncoderLoader',
  'LTXVConditioning',
  'EmptyLTXVLatentVideo',
  'LTXVImgToVideoInplace',
  'LTXVConcatAVLatent',
  'RandomNoise',
  'LTXVLatentUpsampler',
  'LatentUpscaleModelLoader',
  'LTXVSeparateAVLatent',
  'LTXVScheduler',
  'ManualSigmas',
  'SamplerCustomAdvanced',
  'LTXVCropGuides',
  'CLIPTextEncode',
  'CFGGuider',
  'RescaleCFG',
  'LTXVSpatioTemporalGuidance',
  'LTXVModalityGuidance',
  'CheckpointLoaderSimple',
  'LTXVPreprocess',
  'PrimitiveStringMultiline',
  'VAEDecodeTiled',
  'LTXVAudioVAEDecode',
  'CreateVideo',
  'PrimitiveInt',
  'PrimitiveFloat',
  'PrimitiveBoolean',
  'ComfyMathExpression',
  'ComfySwitchNode',
  'TrimAudioDuration',
  'PreviewAny',
  'TextGenerateLTX2Prompt',
])

function uniqueClassTypes(workflow: ComfyApiWorkflow): string[] {
  return [...new Set(Object.values(workflow).map((n) => n.class_type))].sort()
}

function assertAllLinksValid(workflow: ComfyApiWorkflow) {
  for (const [nodeId, node] of Object.entries(workflow)) {
    for (const [inputKey, value] of Object.entries(node.inputs ?? {})) {
      if (Array.isArray(value) && value.length === 2 && typeof value[0] === 'string') {
        expect(workflow[value[0]], `Link quebrado em ${nodeId}.${inputKey} -> ${value[0]}`).toBeDefined()
      }
    }
  }
}

describe('LTX-2.3 HQ-B Cinematic e HQ-C Ultra Cinematic DEV — validação, invariância e comparação controlada', () => {
  it('preserva integralmente os presets existentes HQ-A e Original (SHA-256 exatos) mantendo HQ-A como padrão', () => {
    const hqaPath = path.resolve(__dirname, '../workflows/ltx-2.3-hq-a-ia2v.api.json')
    const hqaHash = crypto.createHash('sha256').update(fs.readFileSync(hqaPath)).digest('hex')
    expect(hqaHash).toBe(HQ_A_IMMUTABLE_SHA256)

    const origPath = path.resolve(__dirname, '../workflows/ltx-2.3-ia2v.api.json')
    const origHash = crypto.createHash('sha256').update(fs.readFileSync(origPath)).digest('hex')
    expect(origHash).toBe(ORIGINAL_IMMUTABLE_SHA256)
    expect(DEFAULT_COMFY_WORKFLOW_PRESET).toBe('ltx-2.3-hq-a')

    const orig = getBuiltInComfyWorkflow('ltx-2.3')
    expect(orig.workflow['340:330']?.inputs.value).toBe(1280)
    expect(orig.workflow['340:324']?.inputs.value).toBe(720)
    expect(normalizeComfyConfig(null).cropTo1080p).toBe(false)
    expect(normalizeComfyConfig({ cropTo1080p: true }).cropTo1080p).toBe(true)
  })

  it('valida todas as especificações do preset HQ-B Cinematic (960×544 → 1920×1088, longer edge 1920)', () => {
    const hqa = getBuiltInComfyWorkflow('ltx-2.3-hq-a').workflow
    const hqb = getBuiltInComfyWorkflow('ltx-2.3-hq-b').workflow
    assertAllLinksValid(hqb)

    // Dimensões e longer edge
    expect(hqb['340:330']?.inputs.value).toBe(1920)
    expect(hqb['340:324']?.inputs.value).toBe(1088)
    expect(hqb['340:294']?.inputs.longer_edge).toBe(1920)
    // Stage 1 latente = a/2 (960x544)
    expect(hqb['340:299']?.inputs.expression).toBe('a/2')
    expect(hqb['340:301']?.inputs.expression).toBe('a/2')

    // Parâmetros preservados exatamente iguais ao HQ-A
    expect(hqb['340:317']?.inputs.ckpt_name).toBe('ltx-2.3-22b-dev-fp8.safetensors')
    expect(hqb['340:293']?.inputs.lora_name).toBe(
      'ltx_2.3_22b_distilled_1.1_lora_dynamic_fro09_avg_rank_111_bf16.safetensors',
    )
    expect(hqb['340:293']?.inputs.strength_model).toBe(0.5)
    expect(hqb['340:288']?.inputs.sampler_name).toBe('euler')
    expect(hqb['340:298']?.inputs.sampler_name).toBe('euler')
    expect(hqb['340:315']?.inputs.cfg).toBe(1)
    expect(hqb['340:290']?.inputs.cfg).toBe(1)
    expect(hqb['340:308']?.inputs.sigmas).toBe(hqa['340:308']?.inputs.sigmas)
    expect(hqb['340:289']?.inputs.sigmas).toBe(hqa['340:289']?.inputs.sigmas)
    expect(hqb['340:325']?.inputs.strength).toBe(0.7)
    expect(hqb['340:296']?.inputs.strength).toBe(1)
    expect(hqb['340:295']?.class_type).toBe('LTXVLatentUpsampler')
    expect(hqb['340:333']?.inputs.value).toBe(0)
    expect(hqb['340:327']?.class_type).toBe('SetLatentNoiseMask')
    expect(hqb['340:316']?.inputs).toEqual(hqa['340:316']?.inputs)
    expect(hqb['341']?.inputs.filename_prefix).toBe('video/LTX_2.3_hq_b_ia2v')

    // Mesmos nós nativos do ComfyUI v0.44.0
    for (const classType of uniqueClassTypes(hqb)) {
      expect(COMFYUI_V0440_CORE_NODE_TYPES.has(classType), `Nó fora do core v0.44.0: ${classType}`).toBe(true)
    }
  })

  it('valida o pipeline A2VidPipelineTwoStage DEV do HQ-C Ultra Cinematic (30 steps, CFG 3.0, STG 1.0 bloco 28, Modality 3.0, Rescale 0.7 + Stage 2 Distilled)', () => {
    const hqc = getBuiltInComfyWorkflow('ltx-2.3-hq-c').workflow
    assertAllLinksValid(hqc)

    // Passagem 1 DEV pura (sem LoRA Distilled) + cadeia oficial de guidance
    expect(hqc['340:317']?.inputs.ckpt_name).toBe('ltx-2.3-22b-dev-fp8.safetensors')
    expect(hqc['340:351']?.class_type).toBe('RescaleCFG')
    expect(hqc['340:351']?.inputs.model).toEqual(['340:317', 0])
    expect(hqc['340:351']?.inputs.multiplier).toBe(0.7)

    expect(hqc['340:352']?.class_type).toBe('LTXVSpatioTemporalGuidance')
    expect(hqc['340:352']?.inputs.model).toEqual(['340:351', 0])
    expect(hqc['340:352']?.inputs.scale).toBe(1.0)
    expect(hqc['340:352']?.inputs.blocks).toBe('28')

    expect(hqc['340:353']?.class_type).toBe('LTXVModalityGuidance')
    expect(hqc['340:353']?.inputs.model).toEqual(['340:352', 0])
    expect(hqc['340:353']?.inputs.modality_scale).toBe(3.0)

    expect(hqc['340:315']?.class_type).toBe('CFGGuider')
    expect(hqc['340:315']?.inputs.model).toEqual(['340:353', 0])
    expect(hqc['340:315']?.inputs.cfg).toBe(3.0)

    // Scheduler DEV de 30 steps — NÃO reutiliza sigmas do Distilled!
    expect(hqc['340:308']?.class_type).toBe('LTXVScheduler')
    expect(hqc['340:308']?.inputs.steps).toBe(30)
    expect(hqc['340:308']?.inputs.max_shift).toBe(2.05)
    expect(hqc['340:308']?.inputs.base_shift).toBe(0.95)
    expect(hqc['340:308']?.inputs.stretch).toBe(true)
    expect(hqc['340:308']?.inputs.terminal).toBe(0.1)
    expect(hqc['340:308']?.inputs.latent).toEqual(['340:325', 0])

    // Negative prompt ativo na passagem 1 (CFG 3.0)
    expect(String(hqc['340:314']?.inputs.text ?? '').length).toBeGreaterThan(20)

    // Passagem 2 Distilled limpa (checkpoint 340:317 -> LoRA Distilled 0.5 -> CFG 1 -> sigmas oficiais)
    expect(hqc['340:293']?.inputs.model).toEqual(['340:317', 0])
    expect(hqc['340:293']?.inputs.lora_name).toBe(
      'ltx_2.3_22b_distilled_1.1_lora_dynamic_fro09_avg_rank_111_bf16.safetensors',
    )
    expect(hqc['340:293']?.inputs.strength_model).toBe(0.5)
    expect(hqc['340:290']?.inputs.model).toEqual(['340:293', 0])
    expect(hqc['340:290']?.inputs.cfg).toBe(1)
    expect(hqc['340:289']?.class_type).toBe('ManualSigmas')
    expect(hqc['340:289']?.inputs.sigmas).toBe('0.909375, 0.725, 0.421875, 0.0')

    // Áudio original preservado com Audio Noise Mask = 0 + VAE Tiled
    expect(hqc['340:333']?.inputs.value).toBe(0)
    expect(hqc['340:327']?.class_type).toBe('SetLatentNoiseMask')
    expect(hqc['340:316']?.inputs).toEqual({
      samples: ['340:311', 0],
      vae: ['340:317', 2],
      tile_size: 512,
      overlap: 64,
      temporal_size: 64,
      temporal_overlap: 16,
    })

    // Zero custom nodes externos necessários no ComfyUI v0.44.0
    for (const classType of uniqueClassTypes(hqc)) {
      expect(COMFYUI_V0440_CORE_NODE_TYPES.has(classType), `Nó fora do core v0.44.0: ${classType}`).toBe(true)
    }
  })

  it('compila HQ-A, HQ-B e HQ-C com imagem, áudio, prompt e seed idênticos preservando 100% dos parâmetros fixos', () => {
    const sharedInput = {
      imageName: 'bench_scene_01.png',
      audioName: 'bench_scene_01.wav',
      prompt:
        'A singer stands under warm amber stage lighting, singing expressively with natural breathing and subtle camera dolly.',
      seed: 4202026,
      duration: 8,
    }

    const presets = ['ltx-2.3-hq-a', 'ltx-2.3-hq-b', 'ltx-2.3-hq-c'] as const
    const results = presets.map((preset) => {
      const profile = resolveLipsyncWorkflowProfile({ preset })
      const frameMath = resolveWorkflowFrameMath(profile, sharedInput.duration)
      const compiled = verifyWorkflowCompilationPreservesFixedParameters(profile, {
        ...sharedInput,
        outputPrefix: `bench/${preset}`,
      })
      return { preset, profile, frameMath, compiled }
    })

    for (const { profile, frameMath, compiled } of results) {
      expect(compiled.fixedParametersPreserved).toBe(true)
      expect(compiled.unexpectedChangedFieldPaths).toEqual([])
      expect(frameMath.resolved).toBe(true)
      expect(frameMath.satisfies8nPlus1Rule).toBe(true)
      expect(frameMath.computedFrames).toBe(193) // 24 * 8 + 1

      // Entradas idênticas injetadas nos mesmos nós
      expect(compiled.compiledWorkflow[profile.mapping.imageNode]?.inputs.image).toBe(sharedInput.imageName)
      expect(compiled.compiledWorkflow[profile.mapping.audioNode]?.inputs.audio).toBe(sharedInput.audioName)
      expect(compiled.compiledWorkflow[profile.mapping.promptNode]?.inputs.value).toBe(sharedInput.prompt)
      expect(compiled.compiledWorkflow[profile.mapping.durationNode!]?.inputs.value).toBe(sharedInput.duration)
      expect(compiled.compiledWorkflow['340:285']?.inputs.noise_seed).toBe(sharedInput.seed)
      expect(compiled.compiledWorkflow['340:286']?.inputs.noise_seed).toBe(sharedInput.seed + 1)
      expect(compiled.compiledWorkflow['340:349']?.inputs.value).toBe(false)
    }

    // Resumos fixos distintos entre HQ-A (1600×896 Distilled), HQ-B (1920×1088 Distilled) e HQ-C (DEV 30 steps)
    expect(results[0]!.profile.fixedParameters.cfgValues).toEqual([1, 1])
    expect(results[1]!.profile.fixedParameters.cfgValues).toEqual([1, 1])
    expect(results[2]!.profile.fixedParameters.cfgValues).toEqual([1, 3])
    expect(results[2]!.profile.fixedParameters.scheduler).toEqual({
      steps: 30,
      maxShift: 2.05,
      baseShift: 0.95,
      terminal: 0.1,
    })
    expect(results[2]!.profile.fixedParameters.stg).toEqual({ scale: 1, blocks: '28' })
    expect(results[2]!.profile.fixedParameters.modalityScale).toBe(3)
    expect(results[2]!.profile.fixedParameters.rescaleMultiplier).toBe(0.7)
  })

  it('impõe ≥48 GB VRAM + FP8 nativo para HQ-B e HQ-C (sem exceção 32 GB), preservando exceção RTX PRO 4500 SE apenas para HQ-A', () => {
    const rtx6000Ada = resolveGpuHardwareProfile('NVIDIA RTX 6000 Ada Generation', 'RTX 6000 Ada', 48)
    const rtxPro4500Se = resolveGpuHardwareProfile(
      'NVIDIA RTX PRO 4500 Blackwell Server Edition',
      'RTX PRO 4500 SE',
      32,
    )
    const rtx4090 = resolveGpuHardwareProfile('NVIDIA GeForce RTX 4090', 'RTX 4090', 24)
    const a40Ampere = resolveGpuHardwareProfile('NVIDIA A40', 'A40', 48)

    expect(getWorkflowMinimumVramGb('ltx-2.3-hq-b')).toBe(48)
    expect(getWorkflowMinimumVramGb('ltx-2.3-hq-c')).toBe(48)
    expect(getEffectiveWorkflowMinimumVramGb('ltx-2.3-hq-a', rtxPro4500Se)).toBe(32)
    expect(getEffectiveWorkflowMinimumVramGb('ltx-2.3-hq-b', rtxPro4500Se)).toBe(48)
    expect(getEffectiveWorkflowMinimumVramGb('ltx-2.3-hq-c', rtxPro4500Se)).toBe(48)

    // HQ-A mantém sua exceção autorizada de 32 GB
    expect(assessGpuTechnicalEligibility(rtxPro4500Se, { workflowPreset: 'ltx-2.3-hq-a' }).eligible).toBe(true)

    // HQ-B e HQ-C exigem >= 48 GB + FP8 nativo estritamente
    for (const preset of ['ltx-2.3-hq-b', 'ltx-2.3-hq-c'] as const) {
      expect(assessGpuTechnicalEligibility(rtx6000Ada, { workflowPreset: preset }).eligible).toBe(true)
      expect(assessGpuTechnicalEligibility(rtxPro4500Se, { workflowPreset: preset })).toMatchObject({
        eligible: false,
        reasonCode: 'INSUFFICIENT_VRAM',
      })
      expect(assessGpuTechnicalEligibility(rtx4090, { workflowPreset: preset })).toMatchObject({
        eligible: false,
        reasonCode: 'INSUFFICIENT_VRAM',
      })
      expect(assessGpuTechnicalEligibility(a40Ampere, { workflowPreset: preset })).toMatchObject({
        eligible: false,
        reasonCode: 'INADEQUATE_PERFORMANCE',
      })
    }
  })
})
