import type { VisualBibleDocument } from './types'

/** Physical blocking is independent of camera position, lens and shot size. */
export type StagePlacementMode = 'required' | 'if_visible' | 'none'

type StagePlacementContext = {
  visualBible?: Pick<VisualBibleDocument, 'visualConceptSummary' | 'geographyAndFloorPlan' | 'stagePositionsRule' | 'p06Dossier'> | null
  format?: string
  spatialPosition?: string
  prompt?: string
  narrative: boolean
}

const STAGE_BLOCKING = 'Atlas physical stage continuity: The featured performer and every visible performing band member stand or sit ON the actual approved performance stage, inside its front and side edges, supported by its deck at the correct height. Use any supplied stage master for spatial layout only, not its shot size or cast; retain approved positions and the planned subjects. If the stage is raised, its front edge separates the performers from the lower audience area. Frame from the planned camera position, including audience-side views, without relocating any performer in front of the stage, into the crowd, or onto a separate platform. This physical blocking takes precedence over ambiguous foreground directions. A close-up may crop out the deck; preserve the stage-relative perspective and occlusion without widening the shot.'
const STAGE_BROLL = 'Atlas conditional stage continuity: Keep the planned narrative or audience composition. If any performing artist is visible, they remain physically inside the approved performance stage, at the correct deck height, separate from the audience. Do not introduce performers into an audience-only or environmental shot.'
export const STAGE_PLACEMENT_QC_CRITERION = 'Se houver performance em palco, todos os artistas visíveis devem estar fisicamente sobre o piso do palco aprovado, dentro de suas bordas e no nível correto; câmera na plateia não desloca o artista. Em close, use perspectiva e oclusão sem exigir o piso visível.'

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
const NO_STAGE = /\b(?:sem (?:um |o )?palco|no (?:physical )?stage|without (?:a |an )?(?:physical )?stage|stage[- ]less)\b(?!\s+(?:vazio|vazia|empty|smoke|lighting|lights|fog|props|equipment|effects|decor|iluminacao|fumaca))/
const STAGE = /\b(?:palco|stage|proscenio|proscenium)\b/
function stageMention(text: string): boolean {
  return STAGE.test(norm(text).replace(/\bstage (?:name|of production|of the process)\b/g, ''))
}

export function resolveStagePlacementMode(input: StagePlacementContext): StagePlacementMode {
  const bible = input.visualBible
  const map = bible?.p06Dossier?.stageSpatialMap
  const approved = [
    bible?.geographyAndFloorPlan, bible?.stagePositionsRule, bible?.visualConceptSummary,
    map?.singerAllowedMovementZone, map?.stageToAudienceRelationship,
  ].filter(Boolean).join(' ')
  const scene = [input.spatialPosition, input.prompt].filter(Boolean).join(' ')
  if (input.prompt?.includes(STAGE_BLOCKING) || input.prompt?.includes(STAGE_BROLL)) {
    return input.narrative ? 'if_visible' : 'required'
  }
  if (NO_STAGE.test(norm(approved))) return 'none'
  // Narrative scenes may intentionally take place in an entirely different location.
  if (input.narrative) {
    return !NO_STAGE.test(norm(scene)) && stageMention(scene) && (stageMention(approved) || input.format === 'live_show')
      ? 'if_visible'
      : 'none'
  }
  // Do not invent a stage for a floor-level studio, street or other non-stage performance.
  return stageMention(approved) || (!approved && !NO_STAGE.test(norm(scene)) && (stageMention(input.spatialPosition ?? '') || /\b(?:on (?:the )?stage|stage deck|palco elevado|sobre o palco|no palco)\b/.test(norm(input.prompt ?? '')))) ||
    (input.format === 'live_show' && stageMention(scene))
    ? 'required' : 'none'
}

/** Applied again at dispatch, so previously planned/regenerated frames are covered too. */
export function applyStagePlacementPolicy(prompt: string, mode: StagePlacementMode): string {
  const bindingHeader = prompt.match(/^VISUAL REFERENCE BINDING \([^)]*\):[^\n]*\n\n/i)?.[0] ?? ''
  const clean = prompt.slice(bindingHeader.length).replace(STAGE_BLOCKING, '').replace(STAGE_BROLL, '').trim()
  const rule = mode === 'required' ? STAGE_BLOCKING : mode === 'if_visible' ? STAGE_BROLL : ''
  return bindingHeader + (clean && rule ? `${rule}\n\n${clean}` : clean)
}

export const STAGE_PLACEMENT_SCHEMA = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['on_stage', 'off_stage', 'no_performers_visible', 'uncertain'] },
    evidenceNotes: { type: 'string' },
  },
  required: ['status', 'evidenceNotes'],
  additionalProperties: false,
}

export function stagePlacementQcInstructions(mode: StagePlacementMode): string {
  if (mode === 'none') return ''
  return [
    '=== CONTINUIDADE FÍSICA DO PALCO (stagePlacement) ===',
    'Compare o FRAME REAL e a referência de palco aprovada: examine as bordas do piso, frente do palco, degraus, nível relativo à plateia, apoio físico dos músicos, perspectiva e oclusões. A posição da câmera NÃO é a posição do artista. Um músico gigante em primeiro plano no chão da plateia com palco atrás NÃO está no palco.',
    'Preencha stagePlacement.status: on_stage se todos os artistas visíveis estiverem sobre o piso correto, dentro das bordas; off_stage se qualquer artista de performance estiver no chão da plateia, à frente/fora do palco ou em plataforma diferente da aprovada. Em close, não exija pés/piso visíveis: use os indícios de perspectiva e cenário; uncertain somente se não houver evidência suficiente. Não presuma presença em palco apenas pelo texto do prompt.',
    mode === 'required'
      ? 'no_performers_visible em performance significa que o artista esperado está ausente.'
      : 'no_performers_visible é válido em B-roll puro; não exija artistas ou o palco inteiro em cena de plateia/ambiente.',
    'Descreva a evidência visual em evidenceNotes. Se off_stage, reprove independentemente da identidade, do enquadramento e da nota geral; corrija a composição, preservando lente e recorte planejados.',
  ].join('\n')
}

export function evaluateStagePlacement(mode: StagePlacementMode, raw: unknown): { outcome: 'pass' | 'reject' | 'inconclusive'; note: string } {
  if (mode === 'none') return { outcome: 'pass', note: '' }
  const data = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const evidence = typeof data.evidenceNotes === 'string' ? data.evidenceNotes.trim() : ''
  if (data.status === 'off_stage') {
    return { outcome: 'reject', note: `Artista fora do piso do palco aprovado. ${evidence}`.trim() }
  }
  if (data.status === 'no_performers_visible') {
    return mode === 'if_visible'
      ? { outcome: 'pass', note: evidence }
      : { outcome: 'reject', note: 'Performance sem artista visível no frame.' }
  }
  if (data.status === 'on_stage' && evidence) return { outcome: 'pass', note: evidence }
  return { outcome: 'inconclusive', note: `Não foi possível comprovar o posicionamento físico no palco. ${evidence}`.trim() }
}
