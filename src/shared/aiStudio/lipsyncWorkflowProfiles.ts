import { createHash } from 'node:crypto'
import {
  buildComfySceneWorkflow,
  detectComfyWorkflowMapping,
  type ComfyApiNode,
  type ComfyApiWorkflow,
  type ComfySceneInput,
  type ComfyWorkflowMapping,
} from '../comfy'
import {
  COMFY_WORKFLOW_PRESET_LABELS,
  getBuiltInComfyWorkflowTemplate,
  type ComfyWorkflowPreset,
} from '../comfyWorkflows'

/**
 * Perfis de workflow de lipsync do AI Studio.
 *
 * Presets operacionais aprovados (família LTX-2.3):
 * - `ltx-2.3-hq-a`: LTX-2.3 High Quality HQ-A (1600×896 · padrão aprovado)
 * - `ltx-2.3`: LTX-2.3 Original (1280×704 · referência positiva de lipsync)
 *
 * A seleção é resolvida sobre os MESMOS templates e o MESMO mapeador estrutural
 * (`detectComfyWorkflowMapping`) usados pelo modo manual, sem alterar a configuração manual salva.
 */

export interface LipsyncWorkflowSelection {
  preset: ComfyWorkflowPreset
  /** Identificador livre do workflow personalizado (obrigatório quando `preset === 'custom'`). */
  customWorkflowId?: string
}

/** Padrão oficial aprovado do Atlas Studio: LTX-2.3 High Quality HQ-A (1600×896). */
export const DEFAULT_AI_STUDIO_LIPSYNC_WORKFLOW_SELECTION: LipsyncWorkflowSelection = { preset: 'ltx-2.3-hq-a' }

/** Preset independente LTX-2.3 Original (1280×704 · referência positiva). */
export const LTX_2_3_ORIGINAL_WORKFLOW_SELECTION: LipsyncWorkflowSelection = { preset: 'ltx-2.3' }

/** Alias preservado para compatibilidade de testes/auditorias. */
export const POC_4C_LIPSYNC_WORKFLOW_SELECTION: LipsyncWorkflowSelection = LTX_2_3_ORIGINAL_WORKFLOW_SELECTION

export interface WorkflowFixedParameterSummary {
  checkpoints: string[]
  diffusionModels: string[]
  vaes: string[]
  textEncoders: string[]
  upscalers: string[]
  loras: Array<{
    nodeId: string
    name: string
    strengthModel: number | null
    strengthClip: number | null
  }>
  samplers: string[]
  cfgValues: number[]
  sigmas: string[]
  scheduler: {
    steps: number | null
    maxShift: number | null
    baseShift: number | null
    terminal: number | null
  } | null
  stg: {
    scale: number | null
    blocks: string | null
  } | null
  modalityScale: number | null
  rescaleMultiplier: number | null
  fps: number | null
  width: number | null
  height: number | null
  resolutionSelector: {
    aspectRatio: string | null
    megapixels: number | null
    multiple: number | null
  } | null
  vaeTemporalSizeLimit: number | null
}

export interface WorkflowFrameMath {
  resolved: boolean
  unresolvedReason: string | null
  durationNodeIds: string[]
  frameExpressionNodeId: string | null
  expression: string | null
  fps: number | null
  injectedDurationSec: number
  computedFrames: number | null
  satisfies8nPlus1Rule: boolean | null
  rawVideoDurationSec: number | null
}

export interface LipsyncWorkflowProfile {
  profileId: string
  selection: LipsyncWorkflowSelection
  label: string
  /** Cópia isolada do template (nunca é o objeto compartilhado do módulo). */
  template: ComfyApiWorkflow
  mapping: ComfyWorkflowMapping
  nodeCount: number
  templateSha256: string
  fixedParametersDigest: string
  topologyDigest: string
  fixedParameters: WorkflowFixedParameterSummary
  /** Campos que o Atlas já sobrescreve por cena no modo manual (imagem, áudio, prompt, duração, seed, saída). */
  allowedDynamicFields: string[]
}

export interface WorkflowCompilationVerification {
  compiledWorkflow: ComfyApiWorkflow
  /** `true` somente se nenhum campo fora de `allowedDynamicFields` foi alterado e a topologia é idêntica. */
  fixedParametersPreserved: boolean
  fixedParametersDigestTemplate: string
  fixedParametersDigestCompiled: string
  topologyDigestTemplate: string
  topologyDigestCompiled: string
  changedFieldPaths: string[]
  unexpectedChangedFieldPaths: string[]
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>
    return `{${Object.keys(obj)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

function isLink(value: unknown): value is [string, number] {
  return Array.isArray(value) && value.length === 2 && typeof value[0] === 'string'
}

function isScalar(value: unknown): value is string | number | boolean {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
}

/** Caminhos `nodeId.campo` que o Atlas sobrescreve por cena (mesma lógica de `buildComfySceneWorkflow`). */
export function listAllowedDynamicFieldPaths(
  workflow: ComfyApiWorkflow,
  mapping: ComfyWorkflowMapping,
): string[] {
  const paths = new Set<string>([
    `${mapping.imageNode}.image`,
    `${mapping.audioNode}.audio`,
    `${mapping.promptNode}.${mapping.promptField}`,
    `${mapping.durationNode}.value`,
    `${mapping.saveNode}.filename_prefix`,
  ])
  for (const extra of mapping.extraDurationNodes ?? []) paths.add(`${extra}.value`)
  for (const seed of mapping.seedNodes) paths.add(`${seed.node}.${seed.field}`)
  if (mapping.enhanceNode) paths.add(`${mapping.enhanceNode}.value`)
  // Garante que apenas nós existentes entrem na lista
  return [...paths].filter((p) => workflow[p.split('.')[0]!] !== undefined).sort()
}

function collectScalarLines(workflow: ComfyApiWorkflow, excluded: Set<string>): string[] {
  const lines: string[] = []
  for (const id of Object.keys(workflow).sort()) {
    const node = workflow[id]!
    for (const key of Object.keys(node.inputs).sort()) {
      const value = node.inputs[key]
      if (isLink(value) || !isScalar(value)) continue
      if (excluded.has(`${id}.${key}`)) continue
      lines.push(`${id}|${node.class_type}|${key}=${JSON.stringify(value)}`)
    }
  }
  return lines
}

function collectTopologyLines(workflow: ComfyApiWorkflow): string[] {
  const lines: string[] = []
  for (const id of Object.keys(workflow).sort()) {
    const node = workflow[id]!
    lines.push(`${id}|${node.class_type}`)
    for (const key of Object.keys(node.inputs).sort()) {
      const value = node.inputs[key]
      if (isLink(value)) lines.push(`${id}.${key}->${value[0]}:${value[1]}`)
    }
  }
  return lines
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function summarizeFixedParameters(workflow: ComfyApiWorkflow): WorkflowFixedParameterSummary {
  const checkpoints = new Set<string>()
  const diffusionModels = new Set<string>()
  const vaes = new Set<string>()
  const textEncoders = new Set<string>()
  const upscalers = new Set<string>()
  const samplers = new Set<string>()
  const sigmas: string[] = []
  const cfgValues: number[] = []
  const loras: WorkflowFixedParameterSummary['loras'] = []
  let scheduler: WorkflowFixedParameterSummary['scheduler'] = null
  let stg: WorkflowFixedParameterSummary['stg'] = null
  let modalityScale: number | null = null
  let rescaleMultiplier: number | null = null
  let fps: number | null = null
  let width: number | null = null
  let height: number | null = null
  let resolutionSelector: WorkflowFixedParameterSummary['resolutionSelector'] = null
  let vaeTemporalSizeLimit: number | null = null

  for (const id of Object.keys(workflow).sort()) {
    const node: ComfyApiNode = workflow[id]!
    const inputs = node.inputs
    const title = String((node as { _meta?: { title?: string } })._meta?.title ?? '')
    if (typeof inputs.ckpt_name === 'string') checkpoints.add(inputs.ckpt_name)
    if (typeof inputs.unet_name === 'string') diffusionModels.add(inputs.unet_name)
    if (typeof inputs.vae_name === 'string') vaes.add(inputs.vae_name)
    if (typeof inputs.text_encoder === 'string') textEncoders.add(inputs.text_encoder)
    if (typeof inputs.clip_name === 'string') textEncoders.add(inputs.clip_name)
    if (node.class_type === 'LatentUpscaleModelLoader' && typeof inputs.model_name === 'string') {
      upscalers.add(inputs.model_name)
    }
    if (
      (node.class_type === 'LoraLoader' || node.class_type === 'LoraLoaderModelOnly') &&
      typeof inputs.lora_name === 'string'
    ) {
      loras.push({
        nodeId: id,
        name: inputs.lora_name,
        strengthModel: numberOrNull(inputs.strength_model),
        strengthClip: numberOrNull(inputs.strength_clip),
      })
    }
    if (node.class_type === 'KSamplerSelect' && typeof inputs.sampler_name === 'string') {
      samplers.add(inputs.sampler_name)
    }
    if (node.class_type === 'CFGGuider' && typeof inputs.cfg === 'number') cfgValues.push(inputs.cfg)
    if (node.class_type === 'LTXVDualCFGGuider') {
      if (typeof inputs.video_cfg === 'number') cfgValues.push(inputs.video_cfg)
      if (typeof inputs.audio_cfg === 'number') cfgValues.push(inputs.audio_cfg)
    }
    if (node.class_type === 'ManualSigmas' && typeof inputs.sigmas === 'string') {
      sigmas.push(inputs.sigmas)
    }
    if (node.class_type === 'LTXVScheduler') {
      scheduler = {
        steps: numberOrNull(inputs.steps),
        maxShift: numberOrNull(inputs.max_shift),
        baseShift: numberOrNull(inputs.base_shift),
        terminal: numberOrNull(inputs.terminal),
      }
    }
    if (node.class_type === 'LTXVSpatioTemporalGuidance') {
      stg = {
        scale: numberOrNull(inputs.scale),
        blocks: typeof inputs.blocks === 'string' ? inputs.blocks : null,
      }
    }
    if (node.class_type === 'LTXVModalityGuidance') {
      modalityScale = numberOrNull(inputs.modality_scale) ?? modalityScale
    }
    if (node.class_type === 'RescaleCFG') {
      rescaleMultiplier = numberOrNull(inputs.multiplier) ?? rescaleMultiplier
    }
    if (node.class_type === 'ResolutionSelector') {
      resolutionSelector = {
        aspectRatio: typeof inputs.aspect_ratio === 'string' ? inputs.aspect_ratio : null,
        megapixels: numberOrNull(inputs.megapixels),
        multiple: numberOrNull(inputs.multiple),
      }
    }
    if (node.class_type === 'VAEDecodeTiled') {
      vaeTemporalSizeLimit = numberOrNull(inputs.temporal_size) ?? vaeTemporalSizeLimit
    }
    if (node.class_type === 'PrimitiveInt') {
      if (/frame\s*rate|fps/i.test(title)) fps = numberOrNull(inputs.value) ?? fps
      else if (/^width$/i.test(title)) width = numberOrNull(inputs.value) ?? width
      else if (/^height$/i.test(title)) height = numberOrNull(inputs.value) ?? height
    }
  }

  return {
    checkpoints: [...checkpoints].sort(),
    diffusionModels: [...diffusionModels].sort(),
    vaes: [...vaes].sort(),
    textEncoders: [...textEncoders].sort(),
    upscalers: [...upscalers].sort(),
    loras,
    samplers: [...samplers].sort(),
    cfgValues,
    sigmas,
    scheduler,
    stg,
    modalityScale,
    rescaleMultiplier,
    fps,
    width,
    height,
    resolutionSelector,
    vaeTemporalSizeLimit,
  }
}

/**
 * Resolve a seleção em um perfil verificável. `custom` exige o workflow já convertido para o formato API.
 * Padrão definitivo do AI Studio: `ltx-2.5` (sem jamais fazer fallback silencioso para `ltx-2.3`).
 */
export function resolveLipsyncWorkflowProfile(
  selection: LipsyncWorkflowSelection = DEFAULT_AI_STUDIO_LIPSYNC_WORKFLOW_SELECTION,
  options: { customWorkflow?: ComfyApiWorkflow } = {},
): LipsyncWorkflowProfile {
  let template: ComfyApiWorkflow
  let profileId: string
  let label: string

  if (selection.preset === 'custom') {
    if (!options.customWorkflow) {
      throw new Error(
        'CUSTOM_WORKFLOW_REQUIRED: o preset "custom" exige o workflow importado em formato API.',
      )
    }
    const customId = selection.customWorkflowId?.trim() || 'sem-id'
    template = structuredClone(options.customWorkflow)
    profileId = `custom:${customId}`
    label = `${COMFY_WORKFLOW_PRESET_LABELS.custom} (${customId})`
  } else {
    const builtIn = getBuiltInComfyWorkflowTemplate(selection.preset)
    template = builtIn.workflow
    profileId = selection.preset
    label = COMFY_WORKFLOW_PRESET_LABELS[selection.preset]
  }

  const mapping = detectComfyWorkflowMapping(template)
  const allowedDynamicFields = listAllowedDynamicFieldPaths(template, mapping)
  const excluded = new Set(allowedDynamicFields)

  return {
    profileId,
    selection,
    label,
    template,
    mapping,
    nodeCount: Object.keys(template).length,
    templateSha256: sha256Hex(stableStringify(template)),
    fixedParametersDigest: sha256Hex(collectScalarLines(template, excluded).join('\n')),
    topologyDigest: sha256Hex(collectTopologyLines(template).join('\n')),
    fixedParameters: summarizeFixedParameters(template),
    allowedDynamicFields,
  }
}

function evaluateSimpleExpression(expression: string, a: number, b: number): number | null {
  if (!/^[ab0-9+\-*/(). ]+$/.test(expression)) return null
  try {
    const result = new Function('a', 'b', `return (${expression})`)(a, b) as unknown
    return typeof result === 'number' && Number.isFinite(result) ? result : null
  } catch {
    return null
  }
}

/**
 * Resolve, de forma estrutural (sem IDs fixos), a matemática `duração × fps + 1` que define a quantidade de frames
 * latentes e verifica a regra `8n + 1` exigida pelo LTX.
 */
export function resolveWorkflowFrameMath(
  profile: Pick<LipsyncWorkflowProfile, 'template' | 'mapping'>,
  injectedDurationSec: number,
): WorkflowFrameMath {
  const durationNodeIds = [profile.mapping.durationNode, ...(profile.mapping.extraDurationNodes ?? [])]
  const base: WorkflowFrameMath = {
    resolved: false,
    unresolvedReason: null,
    durationNodeIds,
    frameExpressionNodeId: null,
    expression: null,
    fps: null,
    injectedDurationSec,
    computedFrames: null,
    satisfies8nPlus1Rule: null,
    rawVideoDurationSec: null,
  }

  for (const [id, node] of Object.entries(profile.template)) {
    if (node.class_type !== 'ComfyMathExpression') continue
    const expression = node.inputs.expression
    if (typeof expression !== 'string' || !expression.includes('*')) continue
    const linkA = node.inputs['values.a']
    const linkB = node.inputs['values.b']
    const resolveOperand = (link: unknown): number | null => {
      if (!isLink(link)) return null
      if (durationNodeIds.includes(link[0])) return injectedDurationSec
      const source = profile.template[link[0]]
      return numberOrNull(source?.inputs.value)
    }
    const touchesDuration =
      (isLink(linkA) && durationNodeIds.includes(linkA[0])) ||
      (isLink(linkB) && durationNodeIds.includes(linkB[0]))
    if (!touchesDuration) continue

    const a = resolveOperand(linkA)
    const b = resolveOperand(linkB)
    if (a == null || b == null) continue
    const frames = evaluateSimpleExpression(expression, a, b)
    if (frames == null) continue
    const fpsOperand = isLink(linkA) && durationNodeIds.includes(linkA[0]) ? b : a
    return {
      ...base,
      resolved: true,
      frameExpressionNodeId: id,
      expression,
      fps: fpsOperand,
      computedFrames: frames,
      satisfies8nPlus1Rule: Number.isInteger(frames) && (frames - 1) % 8 === 0,
      rawVideoDurationSec: fpsOperand > 0 ? Number((frames / fpsOperand).toFixed(6)) : null,
    }
  }

  return {
    ...base,
    unresolvedReason:
      'Nenhum nó ComfyMathExpression com multiplicação ligado ao nó de duração foi resolvido; revisar manualmente a matemática de frames deste workflow.',
  }
}

/**
 * Compila uma cena de teste sobre o template e prova que NADA além dos campos dinâmicos permitidos mudou
 * (checkpoint, LoRAs, resolução, sampler, steps/sigmas, CFG e topologia permanecem idênticos).
 */
export function verifyWorkflowCompilationPreservesFixedParameters(
  profile: LipsyncWorkflowProfile,
  scene: ComfySceneInput,
): WorkflowCompilationVerification {
  const compiled = buildComfySceneWorkflow(profile.template, profile.mapping, scene)
  const excluded = new Set(profile.allowedDynamicFields)

  const fixedTemplate = sha256Hex(collectScalarLines(profile.template, excluded).join('\n'))
  const fixedCompiled = sha256Hex(collectScalarLines(compiled, excluded).join('\n'))
  const topoTemplate = sha256Hex(collectTopologyLines(profile.template).join('\n'))
  const topoCompiled = sha256Hex(collectTopologyLines(compiled).join('\n'))

  const changed: string[] = []
  for (const id of Object.keys(profile.template)) {
    const before = profile.template[id]!.inputs
    const after = compiled[id]?.inputs ?? {}
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (stableStringify(before[key]) !== stableStringify(after[key])) changed.push(`${id}.${key}`)
    }
  }
  const unexpected = changed.filter((p) => !excluded.has(p))

  return {
    compiledWorkflow: compiled,
    fixedParametersPreserved:
      unexpected.length === 0 && fixedTemplate === fixedCompiled && topoTemplate === topoCompiled,
    fixedParametersDigestTemplate: fixedTemplate,
    fixedParametersDigestCompiled: fixedCompiled,
    topologyDigestTemplate: topoTemplate,
    topologyDigestCompiled: topoCompiled,
    changedFieldPaths: changed.sort(),
    unexpectedChangedFieldPaths: unexpected.sort(),
  }
}
