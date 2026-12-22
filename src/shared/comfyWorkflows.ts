import ltx23WorkflowJson from './workflows/ltx-2.3-ia2v.api.json'
import ltx23HqaWorkflowJson from './workflows/ltx-2.3-hq-a-ia2v.api.json'
import ltx23HqbWorkflowJson from './workflows/ltx-2.3-hq-b-ia2v.api.json'
import ltx23HqcWorkflowJson from './workflows/ltx-2.3-hq-c-ia2v.api.json'
import type { ComfyApiNode, ComfyApiWorkflow } from './comfy'

export type ComfyWorkflowPreset = 'ltx-2.3-hq-a' | 'ltx-2.3-hq-b' | 'ltx-2.3-hq-c' | 'ltx-2.3' | 'custom'

export const COMFY_BUILT_IN_PRESETS = ['ltx-2.3-hq-a', 'ltx-2.3-hq-b', 'ltx-2.3-hq-c', 'ltx-2.3'] as const
export type ComfyBuiltInPreset = (typeof COMFY_BUILT_IN_PRESETS)[number]

export const DEFAULT_COMFY_WORKFLOW_PRESET: ComfyBuiltInPreset = 'ltx-2.3-hq-a'

export const COMFY_WORKFLOW_PRESET_LABELS: Record<ComfyWorkflowPreset, string> = {
  'ltx-2.3-hq-a': 'LTX-2.3 HQ-A (1600×896)',
  'ltx-2.3-hq-b': 'LTX-2.3 HQ-B Cinematic (1920×1088)',
  'ltx-2.3-hq-c': 'LTX-2.3 HQ-C Ultra DEV (Experimental)',
  'ltx-2.3': 'LTX-2.3 Original (1280×704)',
  custom: 'Personalizado',
}

export function isComfyWorkflowPreset(value: unknown): value is ComfyWorkflowPreset {
  return (
    value === 'ltx-2.3-hq-a' ||
    value === 'ltx-2.3-hq-b' ||
    value === 'ltx-2.3-hq-c' ||
    value === 'ltx-2.3' ||
    value === 'custom'
  )
}

export function isComfyBuiltInPreset(value: unknown): value is ComfyBuiltInPreset {
  return (
    value === 'ltx-2.3-hq-a' ||
    value === 'ltx-2.3-hq-b' ||
    value === 'ltx-2.3-hq-c' ||
    value === 'ltx-2.3'
  )
}

/**
 * Normaliza presets persistidos em configurações anteriores (incluindo `ltx-2.5` legado)
 * sem quebrar bancos SQLite existentes nem apagar mídias anteriores.
 */
export function normalizeComfyWorkflowPreset(value: unknown): ComfyWorkflowPreset {
  if (isComfyWorkflowPreset(value)) return value
  return DEFAULT_COMFY_WORKFLOW_PRESET
}

export const LTX_2_3_WORKFLOW = ltx23WorkflowJson as unknown as ComfyApiWorkflow
export const LTX_2_3_HQ_A_WORKFLOW = ltx23HqaWorkflowJson as unknown as ComfyApiWorkflow
export const LTX_2_3_HQ_B_WORKFLOW = ltx23HqbWorkflowJson as unknown as ComfyApiWorkflow
export const LTX_2_3_HQ_C_WORKFLOW = ltx23HqcWorkflowJson as unknown as ComfyApiWorkflow

export function getBuiltInComfyWorkflowTemplate(preset: ComfyBuiltInPreset): {
  preset: ComfyBuiltInPreset
  name: string
  workflow: ComfyApiWorkflow
} {
  if (preset === 'ltx-2.3') {
    return {
      preset: 'ltx-2.3',
      name: 'LTX-2.3 Original (IA2V · 1280×704)',
      workflow: structuredClone(LTX_2_3_WORKFLOW),
    }
  }
  if (preset === 'ltx-2.3-hq-b') {
    return {
      preset: 'ltx-2.3-hq-b',
      name: 'LTX-2.3 HQ-B Cinematic (IA2V · 1920×1088)',
      workflow: structuredClone(LTX_2_3_HQ_B_WORKFLOW),
    }
  }
  if (preset === 'ltx-2.3-hq-c') {
    return {
      preset: 'ltx-2.3-hq-c',
      name: 'LTX-2.3 HQ-C Ultra Cinematic DEV (Experimental · 1600×896 · 30 steps)',
      workflow: structuredClone(LTX_2_3_HQ_C_WORKFLOW),
    }
  }
  return {
    preset: 'ltx-2.3-hq-a',
    name: 'LTX-2.3 High Quality HQ-A (IA2V · 1600×896)',
    workflow: structuredClone(LTX_2_3_HQ_A_WORKFLOW),
  }
}

const UI_ONLY_WIDGET_KEYS = new Set([
  'control_after_generate',
  'fixed',
  'upload',
  'choose file to upload',
])

type NormalizedUiLink = {
  id: number
  originId: number
  originSlot: number
  targetId: number
  targetSlot: number
}

type RawUiInput = {
  name?: string
  label?: string
  link?: number | null
}

type RawUiNode = {
  id: number | string
  type: string
  mode?: number
  title?: string
  properties?: Record<string, unknown>
  inputs?: RawUiInput[]
  widgets_values_named?: Record<string, unknown>
}

type RawUiSubgraphInput = {
  name: string
  label?: string
  linkIds?: number[]
}

type RawUiSubgraph = {
  id: string
  name?: string
  inputs?: RawUiSubgraphInput[]
  nodes?: RawUiNode[]
  links?: unknown[]
}

function normalizeUiLinks(rawLinks: unknown[] | undefined): Map<number, NormalizedUiLink> {
  const map = new Map<number, NormalizedUiLink>()
  for (const entry of rawLinks ?? []) {
    if (Array.isArray(entry) && entry.length >= 5) {
      const id = Number(entry[0])
      if (!Number.isFinite(id)) continue
      map.set(id, {
        id,
        originId: Number(entry[1]),
        originSlot: Number(entry[2]) || 0,
        targetId: Number(entry[3]),
        targetSlot: Number(entry[4]) || 0,
      })
      continue
    }
    if (entry && typeof entry === 'object') {
      const obj = entry as Record<string, unknown>
      const id = Number(obj.id)
      if (!Number.isFinite(id)) continue
      map.set(id, {
        id,
        originId: Number(obj.origin_id),
        originSlot: Number(obj.origin_slot) || 0,
        targetId: Number(obj.target_id),
        targetSlot: Number(obj.target_slot) || 0,
      })
    }
  }
  return map
}

function copyNamedWidgets(node: RawUiNode): Record<string, unknown> | null {
  const named = node.widgets_values_named
  if (!named || typeof named !== 'object') {
    const hasUnlinkedWidget = (node.inputs ?? []).some(
      (inp) => inp && (inp.link === null || inp.link === undefined) && 'widget' in inp,
    )
    return hasUnlinkedWidget ? null : {}
  }
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(named)) {
    if (UI_ONLY_WIDGET_KEYS.has(key)) continue
    if (value === null || value === undefined) continue
    out[key] = value
  }
  return out
}

function nodeTitle(node: RawUiNode): string {
  if (typeof node.title === 'string' && node.title.trim()) return node.title.trim()
  const sr = node.properties?.['Node name for S&R']
  if (typeof sr === 'string' && sr.trim()) return sr.trim()
  return node.type
}

function isActiveNode(node: RawUiNode): boolean {
  return node.mode === undefined || node.mode === 0
}

/**
 * Converte um workflow salvo na interface do ComfyUI (`nodes` + `links` + `definitions.subgraphs`)
 * para o formato API (`Record<nodeId, { inputs, class_type, _meta }>`), quando `widgets_values_named`
 * está presente (ComfyUI Frontend 1.x / Vue). Retorna `null` quando o grafo está vazio ou sem metadados
 * suficientes para conversão segura.
 */
export function tryConvertComfyUiWorkflowToApi(raw: Record<string, unknown>): ComfyApiWorkflow | null {
  if (!Array.isArray(raw.nodes) || !Array.isArray(raw.links) || raw.nodes.length === 0) {
    return null
  }
  const outerNodes = raw.nodes as RawUiNode[]
  const outerLinks = normalizeUiLinks(raw.links)
  const definitions = raw.definitions as { subgraphs?: RawUiSubgraph[] } | undefined
  const subgraphById = new Map<string, RawUiSubgraph>()
  for (const sg of definitions?.subgraphs ?? []) {
    if (sg && typeof sg.id === 'string') subgraphById.set(sg.id, sg)
  }

  const outerNodeById = new Map<number, RawUiNode>()
  for (const node of outerNodes) {
    if (node && typeof node === 'object') outerNodeById.set(Number(node.id), node)
  }

  // Resolve saídas de instâncias de subgrafo: (outerNodeId, outputSlot) -> [internalApiNodeId, internalSlot]
  const subgraphOutputs = new Map<string, [string, number]>()
  for (const outerNode of outerNodes) {
    if (!outerNode || !isActiveNode(outerNode)) continue
    const sg = subgraphById.get(outerNode.type)
    if (!sg) continue
    const sgLinks = normalizeUiLinks(sg.links)
    for (const link of sgLinks.values()) {
      if (link.targetId === -20) {
        subgraphOutputs.set(`${outerNode.id}:${link.targetSlot}`, [
          `${outerNode.id}:${link.originId}`,
          link.originSlot,
        ])
      }
    }
  }

  function resolveOuterSource(originId: number, originSlot: number): [string, number] {
    const originNode = outerNodeById.get(originId)
    if (originNode && subgraphById.has(originNode.type)) {
      const mapped = subgraphOutputs.get(`${originId}:${originSlot}`)
      if (mapped) return mapped
    }
    return [String(originId), originSlot]
  }

  const api: ComfyApiWorkflow = {}

  for (const outerNode of outerNodes) {
    if (!outerNode || typeof outerNode.type !== 'string' || !isActiveNode(outerNode)) continue
    const sg = subgraphById.get(outerNode.type)

    if (!sg) {
      if (outerNode.type === 'Note' || outerNode.type === 'MarkdownNote' || outerNode.type === 'Reroute') {
        continue
      }
      const inputs = copyNamedWidgets(outerNode)
      if (!inputs) return null
      for (const inp of outerNode.inputs ?? []) {
        if (!inp?.name || inp.link === null || inp.link === undefined) continue
        const link = outerLinks.get(Number(inp.link))
        if (!link) continue
        inputs[inp.name] = resolveOuterSource(link.originId, link.originSlot)
      }
      const apiNode: ComfyApiNode = {
        inputs,
        class_type: outerNode.type,
        _meta: { title: nodeTitle(outerNode) },
      }
      api[String(outerNode.id)] = apiNode
      continue
    }

    // Expande o subgrafo prefixando cada nó interno com `<outerId>:<innerId>` (mesmo padrão do ComfyUI).
    const sgLinks = normalizeUiLinks(sg.links)
    const sgInputSources = new Map<number, { kind: 'link'; ref: [string, number] } | { kind: 'value'; value: unknown }>()
    const outerNamed = outerNode.widgets_values_named ?? {}

    ;(sg.inputs ?? []).forEach((sgInput, slotIndex) => {
      const outerInput = (outerNode.inputs ?? []).find((item) => item?.name === sgInput.name)
      if (outerInput && outerInput.link !== null && outerInput.link !== undefined) {
        const link = outerLinks.get(Number(outerInput.link))
        if (link) {
          sgInputSources.set(slotIndex, {
            kind: 'link',
            ref: resolveOuterSource(link.originId, link.originSlot),
          })
          return
        }
      }
      if (sgInput.name in outerNamed) {
        sgInputSources.set(slotIndex, { kind: 'value', value: outerNamed[sgInput.name] })
      }
    })

    for (const innerNode of sg.nodes ?? []) {
      if (!innerNode || typeof innerNode.type !== 'string' || !isActiveNode(innerNode)) continue
      if (innerNode.type === 'Note' || innerNode.type === 'MarkdownNote' || innerNode.type === 'Reroute') {
        continue
      }
      const inputs = copyNamedWidgets(innerNode)
      if (!inputs) return null
      for (const inp of innerNode.inputs ?? []) {
        if (!inp?.name || inp.link === null || inp.link === undefined) continue
        const subLink = sgLinks.get(Number(inp.link))
        if (!subLink) continue
        if (subLink.originId === -10) {
          const bound = sgInputSources.get(subLink.originSlot)
          if (!bound) continue
          inputs[inp.name] = bound.kind === 'link' ? bound.ref : bound.value
        } else {
          inputs[inp.name] = [`${outerNode.id}:${subLink.originId}`, subLink.originSlot]
        }
      }
      api[`${outerNode.id}:${innerNode.id}`] = {
        inputs,
        class_type: innerNode.type,
        _meta: { title: nodeTitle(innerNode) },
      }
    }
  }

  return Object.keys(api).length > 0 ? api : null
}
