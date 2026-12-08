/**
 * Motor determinístico de Estratégias de Recuperação Autônoma do Atlas AI Studio:
 *
 * 1. Regeneração Inteligente de Imagens (Seções 5 e 7):
 *    - Analisa histórico de versões anteriores, motivos de reprovação de QC, referências utilizadas,
 *      enquadramento e ângulo.
 *    - Nunca repete cegamente o mesmo prompt/abordagem que já falhou.
 *    - Seleciona estratégias progressivas e identificáveis (`correctionStrategyId`), incluindo pivô de ângulo
 *      (ex.: perfil 3/4 direito espelhando tatuagem -> perfil 3/4 esquerdo ou frontal), liberação do microfone,
 *      rebalanceamento/remoção de referências conflitantes (ex.: `[banda_sheet_oficial]` vazando figurino antigo),
 *      simplificação de composição lotada e recuperação cinematográfica alternativa.
 *
 * 2. Recuperação Inteligente de Vídeos (Seções 6 e 7):
 *    - Analisa códigos de falha do QC técnico/visual (ex.: `QUALITATIVE_FAIL_TATTOOSTABILITY`,
 *      `QUALITATIVE_FAIL_ARCHITECTURALCONTINUITY`, `AUTOMATED_LUMA_FLICKERING_DETECTED`) e observações multimodais.
 *    - Adapta diretivas de movimento/câmera/iluminação no prompt LTX (preservando LTX-2.3 HQ-A sem reduzir qualidade).
 *    - Quando falhas visuais persistem por causa da imagem de origem, sinaliza correção prévia do frame antes
 *      de gastar outra renderização na GPU.
 *    - Garante limite finito de estratégias (sem loop infinito) e NUNCA substitui performance vocal por imagem estática.
 */

import {
  applyGlobalImageRealismPolicy,
  applyGlobalVeo3RealismPolicy,
  detectArtificialAtmosphericDefectInQc,
} from './photographicRealismPolicy'

export type ImageDefectCategory =
  | 'tattoo_mirroring'
  | 'mouth_obstruction'
  | 'wardrobe_bleed'
  | 'band_composition_conflict'
  | 'identity_drift'
  | 'framing_or_scenario'
  | 'artifacts_or_text'
  | 'artificial_atmospheric_effects'
  | 'generic_visual_defect'

export type ImageCorrectionStrategyTier =
  | 'prompt_and_refs'
  | 'framing_pivot'
  | 'alternative_cinematographic'

export interface ImageCorrectionStrategyPlan {
  exhausted: boolean
  strategyId: string
  strategyLabel: string
  strategyTier: ImageCorrectionStrategyTier
  detectedDefects: ImageDefectCategory[]
  repeatedDefectCount: number
  adjustedPrompt: string
  adjustedRefIds: string[]
  droppedRefIds: string[]
  reorderedRefIds: string[]
  changesApplied: string[]
  attemptSummary: string
}

export interface PriorSceneVersionEvidence {
  version: number
  approvalStatus: string
  promptUsed?: string | null
  qcSummary?: string | null
  qcRejectionReasons?: string[]
  strategyIdUsed?: string | null
}

export interface PlanImageCorrectionInput {
  sceneId: string
  sceneNumber: number
  sceneCategory: 'VOCAL_PERFORMANCE' | 'INSTRUMENTAL_PERFORMANCE' | 'NARRATIVE_BROLL'
  currentPrompt: string
  pertinentRefIds: string[]
  framing?: string | null
  cameraAngle?: string | null
  participants?: string[]
  instruments?: string[]
  latestRejectionReasons: string[]
  latestQcSummary?: string | null
  qcSuggestedPrompt?: string | null
  priorVersions: PriorSceneVersionEvidence[]
  triedStrategyIds?: string[]
  /** Contexto artístico (Bíblia Visual / conceito) para respeitar fenômenos naturais legitimamente previstos. */
  artisticContext?: string
}

export function detectImageDefectCategories(
  texts: string[],
  artisticContext?: string,
): ImageDefectCategory[] {
  const hay = texts.join(' \n ').toLowerCase()
  const defects: ImageDefectCategory[] = []
  const push = (d: ImageDefectCategory) => {
    if (!defects.includes(d)) defects.push(d)
  }

  // BUG-P08-11: `tattoo_mirroring` deve disparar apenas para espelhamento/lado errado da tatuagem
  // no pescoço (nunca quando o QC aponta apenas detalhe de tatuagem no antebraço com o pescoço correto!).
  if (
    /espelhad|mirror|lado\s+anat[oô]mico\s+direito|lateral\s+(?:anat[oô]mica\s+)?direita|right\s+side\s+of\s+(?:his\s+)?neck|(?:cruz|tatuag\w*).{0,45}(?:pesco[cç]o|cervical|neck).{0,45}(?:direit|lado\s+incorreto|lado\s+errado|espelh|ausente)|(?:pesco[cç]o|cervical|neck).{0,45}(?:direit|lado\s+incorreto|lado\s+errado|espelh)/i.test(
      hay,
    )
  ) {
    push('tattoo_mirroring')
  }
  if (/microfone|microphone|c[aá]psula.{0,35}(?:alta|boca|l[aá]bios|queixo)|obstru[ií]|bloquea.*boca|boca.*obstru|l[aá]bios.*obstru|sobre\s+a\s+boca|blocking.*mouth/i.test(hay)) {
    push('mouth_obstruction')
  }
  if (/figurino|roupa|bandsheet|band_sheet|regata|camiseta\s+preta|wardrobe|outfit|jaqueta|sobrecamisa/i.test(hay)) {
    push('wardrobe_bleed')
  }
  if (/duplica[cç][aã]o|6\s+m[uú]sicos|4\s+m[uú]sicos|faltando|banda.*incompleta|pessoa\s+extra|extra\s+people|semic[ií]rculo|todos\s+os\s+5/i.test(hay)) {
    push('band_composition_conflict')
  }
  if (/descaracteriza|identidade\s+facial|rosto\s+diferente|cabelo|barba|likeness|facial\s+identity|parece\s+outra\s+pessoa/i.test(hay)) {
    push('identity_drift')
  }
  if (/enquadramento|framing|plano\s+geral|plano\s+m[eé]dio|corpo\s+inteiro|wide\s+shot|[aâ]ngulo|cen[aá]rio|arquitet|perspectiva|lipsync|recorte|corte\s+(?:desce|inclui|até)|quadro\s+(?:desce|vai|inclui)|peito\s+para\s+cima|eixo\s+baixo|obl[ií]quo/i.test(hay)) {
    push('framing_or_scenario')
  }
  if (/artefat|texto|legenda|marca\s+d['’]?\s*[aá]gua|watermark|deforma[cç]|m[aã]os|dedos/i.test(hay)) {
    push('artifacts_or_text')
  }
  if (
    detectArtificialAtmosphericDefectInQc(texts, {
      artisticContext,
    }).hasArtificialAtmosphericDefect
  ) {
    push('artificial_atmospheric_effects')
  }
  if (defects.length === 0) {
    push('generic_visual_defect')
  }
  return defects
}

function stripOldCorrectionSuffix(prompt: string): string {
  return String(prompt ?? '')
    .replace(/^VISUAL REFERENCE BINDING \([^)]*\):[^\n]*\n+/i, '')
    .replace(/\s*CRITICAL FRAME QC CORRECTION:[\s\S]*$/i, '')
    .replace(/\s*ATLAS AUTONOMOUS CORRECTION STRATEGY \[[^\]]+\]:[\s\S]*$/i, '')
    .trim()
}

function pivotRightProfileToLeftOrFrontal(prompt: string, mode: 'left_3_4' | 'frontal'): string {
  let out = prompt
  if (mode === 'left_3_4') {
    out = out
      .replace(/\b(?:slightly\s+low\s+)?3\/4\s+right(?:\s+camera)?\s*(?:angle|profile|view)?/gi, '3/4 left camera angle')
      .replace(/\bright[- ]facing\s+3\/4\s+profile/gi, 'left-facing 3/4 profile')
      .replace(/\bturned\s+(?:slightly\s+)?(?:to\s+the\s+)?right\b/gi, 'turned slightly to the left showing his anatomical left cheek and neck')
      .replace(/\bfrom\s+the\s+right\s+side\b/gi, 'from the left side showing his anatomical left neck clearly')
  } else {
    out = out
      .replace(/\b(?:slightly\s+low\s+)?3\/4\s+(?:right|left)(?:\s+camera)?\s*(?:angle|profile|view)?/gi, 'clean eye-level straight frontal medium shot')
      .replace(/\b(?:right|left)[- ]facing\s+3\/4\s+profile/gi, 'balanced straight frontal pose facing the camera')
      .replace(/\bprofile\s+view\b/gi, 'straight frontal medium view')
  }
  return out
}

function rebalanceReferencesForStrategy(
  refIds: string[],
  strategyId: string,
): { adjusted: string[]; dropped: string[]; reordered: string[] } {
  const unique = [...new Set(refIds.map((r) => r.trim()).filter(Boolean))]
  const dropped: string[] = []
  let adjusted = [...unique]

  const isBandSheet = (id: string) => /banda[_-]?sheet|band[_-]?sheet/i.test(id)
  const isSingerSheet = (id: string) => /cantor[_-]?character[_-]?sheet|singer[_-]?character[_-]?sheet|character[_-]?sheet/i.test(id)
  const isWideStage = (id: string) => /plano[_-]?geral|stage[_-]?wide/i.test(id)
  const hasProductionBandOrLookRefs = unique.some(
    (id) =>
      !isBandSheet(id) &&
      /(^banda$|rodrigo|caio|felipe|lucas|marcelo|musician|look[_-]?banda|cantor[_-]?look|ref[_-]?look|palco[_-]?completo|stage[_-]?master|plano[_-]?geral)/i.test(id),
  )

  // Quando há bleed de figurino antigo da BandSheet ou conflito de banda, remove `banda_sheet_oficial` / `perm-banda-sheet`
  // se já existem referências individuais/de produção aprovadas
  if (
    (strategyId === 'reference_rebalance_drop_conflicting_sheet' ||
      strategyId === 'composition_simplify_depth' ||
      strategyId === 'alternative_cinematographic_framing') &&
    hasProductionBandOrLookRefs
  ) {
    adjusted = adjusted.filter((id) => {
      if (isBandSheet(id)) {
        dropped.push(id)
        return false
      }
      return true
    })
  }

  // Se o frame copiou o Plano Geral frontal em cena de Medium Shot vocal, deprioritiza `plano_geral_palco`
  if (
    strategyId === 'mic_clearance_and_medium_shot_lock' ||
    strategyId === 'alternative_cinematographic_framing'
  ) {
    const hasOtherScenario = adjusted.some((id) => /cenario|persp|palco/i.test(id) && !isWideStage(id))
    if (hasOtherScenario) {
      adjusted = adjusted.filter((id) => {
        if (isWideStage(id)) {
          dropped.push(id)
          return false
        }
        return true
      })
    }
  }

  // Quando há contaminação atmosférica de referência secundária de cenário, prioriza o cenário principal limpo
  if (strategyId === 'reference_rebalance_clean_scenario') {
    const scenarioPersps = adjusted.filter((id) => /persp|cenario[_-]?persp/i.test(id))
    const hasMainScenario = adjusted.some((id) => /cenario[_-]?principal|main[_-]?scenario|stage[_-]?wide/i.test(id))
    if (hasMainScenario && scenarioPersps.length > 0) {
      adjusted = adjusted.filter((id) => {
        if (/persp|cenario[_-]?persp/i.test(id)) {
          dropped.push(id)
          return false
        }
        return true
      })
    }
  }

  // Prioriza sempre a CharacterSheet oficial do cantor na posição 0 quando presente
  const singerIdx = adjusted.findIndex((id) => isSingerSheet(id))
  if (singerIdx > 0) {
    const [sheet] = adjusted.splice(singerIdx, 1)
    adjusted.unshift(sheet!)
  }

  const reordered = adjusted.join(',') !== unique.join(',') ? [...adjusted] : []
  return { adjusted, dropped, reordered }
}

/**
 * Seleciona a próxima estratégia de correção inteligente e identificável para um frame reprovado.
 * Nunca repete uma estratégia já tentada para esta cena; escala até recuperação cinematográfica alternativa
 * e encerra com `exhausted: true` somente quando todas as estratégias seguras forem esgotadas.
 */
export function planIntelligentImageCorrection(
  input: PlanImageCorrectionInput,
): ImageCorrectionStrategyPlan {
  const currentTexts = [input.latestQcSummary ?? '', ...input.latestRejectionReasons].filter(Boolean)
  // BUG-P08-12: Classificar defeitos ATIVOS exclusivamente a partir do QC da tentativa atual (`currentTexts`),
  // sem herdar defeitos já resolvidos de versões históricas (`priorVersions`). Assim, quando v4 já corrigiu
  // a tatuagem do pescoço e reprovou apenas por enquadramento, o retry corrige o enquadramento em vez de
  // reaplicar pivô de tatuagem/waist-up que destrói um plano médio fechado (MCU).
  const detectedDefects = detectImageDefectCategories(
    currentTexts.length > 0
      ? currentTexts
      : input.priorVersions.flatMap((v) => [v.qcSummary ?? '', ...(v.qcRejectionReasons ?? [])]).filter(Boolean),
    input.artisticContext,
  )

  const framingBlob = `${input.framing ?? ''} ${input.currentPrompt ?? ''}`
  const isChestUpMcu =
    /\b(medium\s+close[-\s]?up|chest[-\s]?up|peito\s+para\s+cima|m[eé]dio\s+fechado|\bmcu\b)\b/i.test(
      framingBlob,
    )
  const targetFramingEn = isChestUpMcu
    ? 'tight chest-up Medium Close-Up (cropped cleanly at mid-chest — do NOT show waist, belt, abdomen, or stage floor)'
    : 'balanced waist-up Medium Shot'

  // Conta quantas versões anteriores já falharam com o mesmo defeito principal
  const primaryDefect = detectedDefects[0] ?? 'generic_visual_defect'
  const repeatedDefectCount = input.priorVersions.filter((v) => {
    const vDefects = detectImageDefectCategories(
      [v.qcSummary ?? '', ...(v.qcRejectionReasons ?? [])],
      input.artisticContext,
    )
    return vDefects.includes(primaryDefect)
  }).length

  const tried = new Set<string>([
    ...(input.triedStrategyIds ?? []),
    ...input.priorVersions.map((v) => v.strategyIdUsed).filter((s): s is string => Boolean(s)),
  ])

  // Se já houve >= 2 versões anteriores falhando no mesmo defeito (como V04 com 6 versões ou V11 com 7 versões),
  // pula estratégias cosméticas de primeira tentativa e vai direto para pivô estrutural!
  const candidateQueue: Array<{
    id: string
    label: string
    tier: ImageCorrectionStrategyTier
    build: (basePrompt: string, refs: { adjusted: string[]; dropped: string[]; reordered: string[] }) => {
      prompt: string
      changes: string[]
    }
  }> = []

  if (detectedDefects.includes('tattoo_mirroring')) {
    candidateQueue.push({
      id: 'camera_angle_pivot_left_3_4',
      label: 'Pivô de ângulo para 3/4 esquerdo (elimina espelhamento da tatuagem)',
      tier: 'framing_pivot',
      build: (base) => {
        const pivoted = pivotRightProfileToLeftOrFrontal(base, 'left_3_4')
        const directive =
          'ATLAS AUTONOMOUS CORRECTION STRATEGY [camera_angle_pivot_left_3_4]: Pivot camera angle to a clean 3/4 LEFT view (showing the singer’s anatomical LEFT cheek and LEFT neck directly toward the lens, viewer right side). Place the small black cross tattoo strictly on the visible anatomical LEFT side of the neck exactly matching the official CharacterSheet; keep the anatomical right neck turned away and completely clean.'
        return {
          prompt: `${pivoted} ${directive}`,
          changes: [
            'Ângulo da câmera invertido de perfil 3/4 direito para 3/4 esquerdo',
            'Lado anatômico esquerdo exposto naturalmente para a lente eliminando ambiguidade de espelhamento',
            'Lado anatômico direito mantido limpo e fora de destaque',
          ],
        }
      },
    })
    candidateQueue.push({
      id: 'frontal_medium_stabilize',
      label: 'Enquadramento frontal equilibrado com identidade e tatuagem travadas',
      tier: 'framing_pivot',
      build: (base) => {
        const pivoted = pivotRightProfileToLeftOrFrontal(base, 'frontal')
        const directive = `ATLAS AUTONOMOUS CORRECTION STRATEGY [frontal_medium_stabilize]: Recompose as an eye-level straight FRONTAL ${targetFramingEn} with balanced studio key light. Keep the singer facing directly forward with the small black cross tattoo strictly on his anatomical LEFT neck (viewer right side) and zero marks on his anatomical right neck or face.`
        return {
          prompt: `${pivoted} ${directive}`,
          changes: [
            `Composição pivotada para enquadramento frontal (${isChestUpMcu ? 'MCU peito para cima' : 'plano médio'}) na altura dos olhos`,
            'Eliminada torção lateral do pescoço que induzia espelhamento no gerador',
          ],
        }
      },
    })
  }

  if (detectedDefects.includes('wardrobe_bleed') || detectedDefects.includes('band_composition_conflict')) {
    candidateQueue.push({
      id: 'reference_rebalance_drop_conflicting_sheet',
      label: 'Rebalanceamento de referências (remove BandSheet conflitante e trava figurinos de produção)',
      tier: 'prompt_and_refs',
      build: (base, refs) => {
        const cleaned = base.replace(/\[banda_sheet_oficial\]/gi, '').replace(/\s{2,}/g, ' ').trim()
        const directive =
          'ATLAS AUTONOMOUS CORRECTION STRATEGY [reference_rebalance_drop_conflicting_sheet]: Enforce ONLY the approved production look wardrobe for every musician (zero legacy black outfits from permanent sheets). Keep exact musician count with ZERO duplicate band members, clean spatial separation, and foreground singer identity locked.'
        return {
          prompt: `${cleaned} ${directive}`,
          changes: [
            ...(refs.dropped.length > 0 ? [`Removida referência conflitante: ${refs.dropped.join(', ')}`] : []),
            'Reforçado figurino exclusivo do look aprovado da produção',
            'Travada contagem exata de músicos sem duplicação',
          ],
        }
      },
    })
  }

  if (detectedDefects.includes('mouth_obstruction')) {
    candidateQueue.push({
      id: 'mic_clearance_and_medium_shot_lock',
      label: 'Rebaixamento do microfone e travamento de enquadramento LipSync livre',
      tier: 'framing_pivot',
      build: (base, refs) => {
        const cleaned = base
          .replace(/\bdirectly\s+in\s+front\s+of\s+(?:his\s+)?(?:mouth|lips)\b/gi, 'well below chin level')
          .replace(/\[plano_geral_palco\]/gi, refs.dropped.some((d) => /plano_geral/i.test(d)) ? '' : '[plano_geral_palco]')
          .replace(/\s{2,}/g, ' ')
          .trim()
        const directive =
          'ATLAS AUTONOMOUS CORRECTION STRATEGY [mic_clearance_and_medium_shot_lock]: Position the condenser microphone capsule at least 15 cm BELOW the singer’s chin/collarbone (or off-axis to the lower side) so lips, mouth, jaw, and lower face are 100% unobstructed and crisp for LipSync. Frame as a clean Medium Close-Up / Medium Shot (never a distant wide stage shot).'
        return {
          prompt: `${cleaned} ${directive}`,
          changes: [
            'Microfone reposicionado abaixo do queixo/clavícula com folga total da boca',
            'Travado enquadramento Medium Shot/MCU adequado para LipSync',
          ],
        }
      },
    })
  }

  if (detectedDefects.includes('band_composition_conflict') || (input.participants?.length ?? 0) >= 4) {
    candidateQueue.push({
      id: 'composition_simplify_depth',
      label: 'Simplificação cinematográfica de composição (foco no cantor + banda em profundidade suave)',
      tier: 'alternative_cinematographic',
      build: (base) => {
        const cleaned = base.replace(/\[banda_sheet_oficial\]/gi, '').replace(/\s{2,}/g, ' ').trim()
        const directive =
          'ATLAS AUTONOMOUS CORRECTION STRATEGY [composition_simplify_depth]: Simplify blocking to eliminate crowding and character duplication. Place the lead singer sharply focused in foreground Medium Shot (unobstructed mouth above low mic, accurate unmirrored left-neck cross tattoo) while the band performs cohesively behind him in warm shallow depth-of-field bokeh wearing their approved production outfits.'
        return {
          prompt: `${cleaned} ${directive}`,
          changes: [
            'Simplificada aglomeração de múltiplos músicos em primeiro plano',
            'Cantor isolado em foco nítido com banda em profundidade controlada (bokeh quente)',
          ],
        }
      },
    })
  }

  if (detectedDefects.includes('artificial_atmospheric_effects')) {
    candidateQueue.push({
      id: 'clean_atmosphere_remove_particles',
      label: 'Limpeza atmosférica fotográfica (remove partículas artificiais, poeira decorativa, névoa e feixes exagerados)',
      tier: 'prompt_and_refs',
      build: (base) => {
        const sanitized = applyGlobalImageRealismPolicy({
          prompt: base,
          artisticContext: input.artisticContext,
        })
        const directive =
          'ATLAS AUTONOMOUS CORRECTION STRATEGY [clean_atmosphere_remove_particles]: Regenerate with a completely clean, crystal-clear real-world atmosphere and physically plausible motivated lighting — remove all unsolicited floating particles, decorative dust motes, artificial haze, sourceless smoke, exaggerated volumetric light beams, and decorative glow while preserving the approved visual identity and composition.'
        const merged = applyGlobalImageRealismPolicy({
          prompt: `${sanitized.prompt} ${directive}`,
          artisticContext: input.artisticContext,
        }).prompt
        return {
          prompt: merged,
          changes: [
            ...(sanitized.strippedExpressions.length > 0
              ? [`Removidos gatilhos atmosféricos artificiais do prompt: ${sanitized.strippedExpressions.join(', ')}`]
              : []),
            'Reforçada atmosfera limpa e fotografia realista natural sem partículas decorativas ou feixes volumétricos artificiais',
          ],
        }
      },
    })
    candidateQueue.push({
      id: 'reference_rebalance_clean_scenario',
      label: 'Rebalanceamento de referências de cenário para eliminar contaminação atmosférica herdada',
      tier: 'framing_pivot',
      build: (base, refs) => {
        const sanitized = applyGlobalImageRealismPolicy({
          prompt: base,
          artisticContext: input.artisticContext,
        })
        const directive =
          'ATLAS AUTONOMOUS CORRECTION STRATEGY [reference_rebalance_clean_scenario]: Recompose from a cleaner practical camera angle with crisp natural depth of field, authentic textures, balanced cinematic exposure, and zero inherited haze, airborne dust, or artificial light rays from secondary references.'
        const merged = applyGlobalImageRealismPolicy({
          prompt: `${sanitized.prompt} ${directive}`,
          artisticContext: input.artisticContext,
        }).prompt
        return {
          prompt: merged,
          changes: [
            ...(refs.dropped.length > 0
              ? [`Removida referência de perspectiva potencialmente contaminada: ${refs.dropped.join(', ')}`]
              : []),
            'Ângulo e iluminação recompostos com exposição natural equilibrada e ar limpo',
          ],
        }
      },
    })
  }

  if (detectedDefects.includes('identity_drift')) {
    candidateQueue.push({
      id: 'identity_anchor_reinforce',
      label: 'Reforço prioritário de identidade oficial (CharacterSheet em prioridade máxima)',
      tier: 'prompt_and_refs',
      build: (base) => {
        const directive =
          'ATLAS AUTONOMOUS CORRECTION STRATEGY [identity_anchor_reinforce]: Match facial structure, eyes, hairline, wavy hair length, beard trim, and skin tone 100% to the official CharacterSheet (highest visual priority over lighting stylization). Neutral natural lens (50mm), zero facial distortion.'
        return {
          prompt: `${base} ${directive}`,
          changes: [
            'CharacterSheet oficial promovida à posição prioritária de referência',
            'Lente natural 50mm e iluminação neutra no rosto para maximizar fidelidade facial',
          ],
        }
      },
    })
  }

  if (
    detectedDefects.includes('framing_or_scenario') &&
    !detectedDefects.includes('tattoo_mirroring') &&
    !detectedDefects.includes('identity_drift')
  ) {
    candidateQueue.push({
      id: 'framing_and_camera_axis_correction',
      label: 'Correção focada de recorte e eixo de câmera preservando identidade já aprovada',
      tier: 'framing_pivot',
      build: (base) => {
        const qcPatch = stripOldCorrectionSuffix(input.qcSuggestedPrompt?.trim() || '')
        const framingDirective = isChestUpMcu
          ? 'Tighten the camera lens into a TRUE chest-up Medium Close-Up (bottom frame edge cuts at mid-chest/pectoral line; DO NOT zoom out to waist, belt, hips, or stage floor edge; do NOT copy the wide framing of the stage master reference).'
          : 'Strictly match the requested camera distance, low oblique axis, and framing geometry from the scene description — do NOT repeat the straight-on wide frontal framing of the stage or look reference sheets.'
        const directive = `ATLAS AUTONOMOUS CORRECTION STRATEGY [framing_and_camera_axis_correction]: Identity and wardrobe are already strong — strictly fix the framing and camera perspective. ${framingDirective}`
        // BUG-P08-19: Se `qcPatch` já for um prompt completo reescrito pelo QC (>= 300 chars), substitui `base`
        // em vez de concatenar ambos (evitando snowball de 15k-28k caracteres a cada retry).
        const corePrompt = qcPatch.length >= 300 ? qcPatch : base
        const prompt =
          qcPatch.length >= 40 && qcPatch.length < 300
            ? `${corePrompt} ${directive} ${qcPatch}`
            : `${corePrompt} ${directive}`
        return {
          prompt,
          changes: [
            'Preservada identidade oficial já validada pelo QC',
            isChestUpMcu
              ? 'Recorte fechado rigidamente para Medium Close-Up (peito para cima, sem cintura/chão)'
              : 'Corrigidos eixo de câmera, altura e enquadramento sem copiar plano aberto frontal da referência',
          ],
        }
      },
    })
  }

  // Estratégia de reparo guiado pelo QC (somente se não repetiu o mesmo defeito >= 2x)
  if (repeatedDefectCount < 2) {
    candidateQueue.push({
      id: 'targeted_qc_prompt_refinement',
      label: 'Refinamento direcionado do prompt com correção explícita do QC',
      tier: 'prompt_and_refs',
      build: (base) => {
        const qcPatch = input.qcSuggestedPrompt?.trim() || ''
        const reasons = input.latestRejectionReasons.slice(0, 3).join('; ')
        const prompt =
          qcPatch.length >= 40
            ? `${qcPatch} ATLAS AUTONOMOUS CORRECTION STRATEGY [targeted_qc_prompt_refinement]: Preserve approved creative concept, exact unmirrored identity, approved wardrobe, and clean composition.`
            : `${base} ATLAS AUTONOMOUS CORRECTION STRATEGY [targeted_qc_prompt_refinement]: Explicitly resolve prior defects (${reasons || 'visual fidelity'}) while preserving approved creative concept, official identity, wardrobe, and framing.`
        return {
          prompt,
          changes: [`Aplicado reparo direcionado do QC (${reasons || 'fidelidade visual'})`],
        }
      },
    })
  }

  // Escalonamento final: Recuperação Cinematográfica Alternativa (Seção 7)
  candidateQueue.push({
    id: 'alternative_cinematographic_framing',
    label: 'Recuperação cinematográfica alternativa (novo plano/enquadramento compatível com o conceito)',
    tier: 'alternative_cinematographic',
    build: (base) => {
      const pivoted = pivotRightProfileToLeftOrFrontal(
        base.replace(/\[banda_sheet_oficial\]/gi, '').replace(/\s{2,}/g, ' ').trim(),
        'frontal',
      )
      const isVocal = input.sceneCategory === 'VOCAL_PERFORMANCE'
      const directive = isVocal
        ? 'ATLAS AUTONOMOUS CORRECTION STRATEGY [alternative_cinematographic_framing]: Develop a clean, high-reliability alternative cinematographic framing preserving the approved creative concept and musical emotion: clean eye-level Medium Close-Up of the singer in approved production wardrobe, face and mouth 100% unobstructed well above the microphone, unmirrored official anatomical markings, clean motivated natural studio lighting with clear atmosphere, minimal cluttered background elements.'
        : 'ATLAS AUTONOMOUS CORRECTION STRATEGY [alternative_cinematographic_framing]: Develop a clean alternative cinematographic angle preserving the approved Visual Bible scenario, physically motivated natural lighting, clean atmosphere, wardrobe, and official instrument/subject with simplified uncluttered composition and natural 35mm-50mm optics.'
      return {
        prompt: `${pivoted} ${directive}`,
        changes: [
          'Desenvolvida composição cinematográfica alternativa preservando intenção artística e conceito aprovado',
          'Reduzida complexidade espacial mantendo identidade oficial, iluminação e continuidade da música',
        ],
      }
    },
  })

  // Seleciona a primeira estratégia AINDA NÃO TENTADA para esta cena
  const nextStrategy = candidateQueue.find((c) => !tried.has(c.id))
  if (!nextStrategy) {
    const cleanBase = stripOldCorrectionSuffix(input.currentPrompt)
    return {
      exhausted: true,
      strategyId: 'strategies_exhausted',
      strategyLabel: 'Todas as estratégias seguras de correção de imagem foram esgotadas',
      strategyTier: 'alternative_cinematographic',
      detectedDefects,
      repeatedDefectCount,
      adjustedPrompt: cleanBase,
      adjustedRefIds: [...input.pertinentRefIds],
      droppedRefIds: [],
      reorderedRefIds: [],
      changesApplied: [],
      attemptSummary: `Cena ${input.sceneId} esgotou ${tried.size} estratégia(s) distinta(s) (${[...tried].join(', ')}).`,
    }
  }

  const basePrompt = stripOldCorrectionSuffix(input.currentPrompt)
  const refs = rebalanceReferencesForStrategy(input.pertinentRefIds, nextStrategy.id)
  const built = nextStrategy.build(basePrompt, refs)
  const qcPatch = stripOldCorrectionSuffix(input.qcSuggestedPrompt?.trim() || '')
  // BUG-P08-19: Evitar concatenar um prompt inteiro de `qcPatch` sobre `built.prompt` já completo (snowball).
  const rawFinalPrompt =
    qcPatch &&
    qcPatch.length < 600 &&
    !built.prompt.toLowerCase().includes(qcPatch.slice(0, 32).toLowerCase())
      ? `${built.prompt} ${qcPatch}`
      : built.prompt
  const finalPrompt = detectedDefects.includes('artificial_atmospheric_effects')
    ? applyGlobalImageRealismPolicy({
        prompt: rawFinalPrompt,
        artisticContext: input.artisticContext,
      }).prompt
    : rawFinalPrompt

  return {
    exhausted: false,
    strategyId: nextStrategy.id,
    strategyLabel: nextStrategy.label,
    strategyTier: nextStrategy.tier,
    detectedDefects,
    repeatedDefectCount,
    adjustedPrompt: finalPrompt,
    adjustedRefIds: refs.adjusted,
    droppedRefIds: refs.dropped,
    reorderedRefIds: refs.reordered,
    changesApplied: built.changes,
    attemptSummary: `${nextStrategy.label} (defeitos: ${detectedDefects.join(', ')})`,
  }
}

export type VideoRecoveryAction =
  | 'reuse_existing_valid_video'
  | 'recover_remote_download'
  | 'retry_evaluator_only'
  | 'recover_gpu_environment'
  | 'regenerate_with_adjusted_prompt'
  | 'correct_source_frame_first'
  | 'exhausted_needs_intervention'

export interface VideoRecoveryPlan {
  action: VideoRecoveryAction
  strategyId: string
  strategyLabel: string
  adjustedPrompt: string | null
  changesApplied: string[]
  requiresSourceFrameCorrection: boolean
  preservesWorkflowQuality: true
  exhausted: boolean
}

export interface PlanVideoRecoveryInput {
  sceneId: string
  sceneNumber: number
  currentPrompt: string
  failingCodes: string[]
  multimodalObservations?: string[]
  errorMessage?: string | null
  hasValidExistingVideoOnDisk?: boolean
  hasRecoverableRemotePromptId?: boolean
  isEvaluatorError?: boolean
  isEnvironmentOrGpuError?: boolean
  triedVideoStrategyIds?: string[]
  priorRejectedVideoCount?: number
  /** Contexto artístico (Bíblia Visual / conceito) para preservar fenômenos naturais intencionais. */
  artisticContext?: string
}

function stripOldVideoCorrection(prompt: string): string {
  return String(prompt ?? '')
    .replace(/\s*VIDEO RECOVERY STRATEGY \[[^\]]+\]:[\s\S]*$/i, '')
    .trim()
}

function calmAggressiveCameraMotion(prompt: string): string {
  return prompt
    .replace(/\b(?:dynamic\s+|sweeping\s+|fast\s+)?orbit(?:ing|s)?(?:\s+to\s+the\s+(?:left|right))?/gi, 'steady gentle push-in')
    .replace(/\bturns?\s+(?:his\s+|her\s+)?head\s+(?:sharply\s+)?to\s+the\s+(?:left|right)\b/gi, 'keeps steady natural front-facing head orientation')
    .replace(/\bhead\s+rotation\b/gi, 'subtle natural breathing and expressive vocal posture')
    .replace(/\bwhip\s+pan|fast\s+pan|rapid\s+camera\s+movement\b/gi, 'slow stabilized cinematic tripod motion')
}

/**
 * Decide a ação exata de recuperação inteligente para um vídeo de performance (Seções 6 e 7),
 * preservando integralmente o preset LTX-2.3 HQ-A (sem jamais degradar qualidade).
 */
export function planIntelligentVideoRecovery(input: PlanVideoRecoveryInput): VideoRecoveryPlan {
  // 1. Reaproveitamento imediato de vídeo válido em disco (zero desperdício)
  if (input.hasValidExistingVideoOnDisk) {
    return {
      action: 'reuse_existing_valid_video',
      strategyId: 'reuse_existing_valid_video',
      strategyLabel: 'Reaproveitar vídeo válido já salvo em disco',
      adjustedPrompt: null,
      changesApplied: ['Vídeo válido encontrado em disco e associado sem nova renderização'],
      requiresSourceFrameCorrection: false,
      preservesWorkflowQuality: true,
      exhausted: false,
    }
  }

  // 2. Recuperação de download interrompido / job remoto concluído no ComfyUI
  if (input.hasRecoverableRemotePromptId) {
    return {
      action: 'recover_remote_download',
      strategyId: 'recover_remote_comfy_download',
      strategyLabel: 'Recuperar vídeo já renderizado no ComfyUI sem regerar',
      adjustedPrompt: null,
      changesApplied: ['Reconciliação de promptId remoto no ComfyUI para concluir download pendente'],
      requiresSourceFrameCorrection: false,
      preservesWorkflowQuality: true,
      exhausted: false,
    }
  }

  // 3. Falha técnica do avaliador de QC: reavaliar o vídeo existente, NUNCA regerar na GPU
  if (input.isEvaluatorError) {
    return {
      action: 'retry_evaluator_only',
      strategyId: 'recover_video_qc_evaluator',
      strategyLabel: 'Recuperar mecanismo de QC e reavaliar vídeo existente sem regerar',
      adjustedPrompt: null,
      changesApplied: ['Falha técnica do avaliador isolada; nova avaliação agendada sobre o mesmo MP4'],
      requiresSourceFrameCorrection: false,
      preservesWorkflowQuality: true,
      exhausted: false,
    }
  }

  // 4. Falha de ambiente / GPU RunPod (host sem capacidade, 404, Pod encerrado): trocar ambiente preservando workflow
  const errHay = String(input.errorMessage ?? '').toLowerCase()
  if (
    input.isEnvironmentOrGpuError ||
    /host\s+sem\s+capacidade|n[aã]o\s+h[aá]\s+gpu\s+livre|respondeu\s+404|econnrefused|econnreset|unreachable|pod\s+.*terminated|batch_session_unavailable|nenhum\s+pod\s+runpod/i.test(
      errHay,
    )
  ) {
    return {
      action: 'recover_gpu_environment',
      strategyId: 'switch_healthy_runpod_gpu',
      strategyLabel: 'Recuperar ou substituir ambiente GPU RunPod preservando LTX-2.3 HQ-A',
      adjustedPrompt: null,
      changesApplied: ['Sessão GPU falha invalidada; reconsulta dinâmica de GPU elegível (≤ US$ 1,11/h) com prioridade ao storage'],
      requiresSourceFrameCorrection: false,
      preservesWorkflowQuality: true,
      exhausted: false,
    }
  }

  const tried = new Set(input.triedVideoStrategyIds ?? [])
  const codes = new Set(input.failingCodes.map((c) => c.toUpperCase()))
  const obsHay = (input.multimodalObservations ?? []).join(' ').toLowerCase()
  const basePrompt = stripOldVideoCorrection(input.currentPrompt)

  const hasTattooOrIdentityDrift =
    codes.has('QUALITATIVE_FAIL_TATTOOSTABILITY') ||
    codes.has('QUALITATIVE_FAIL_TEMPORALIDENTITYDRIFT') ||
    codes.has('QUALITATIVE_FAIL_FACIALIDENTITYSTARTMIDEND') ||
    /tatuag|tattoo|cruz|espelh|identidade/i.test(obsHay)

  const hasBackgroundDrift =
    codes.has('QUALITATIVE_FAIL_ARCHITECTURALCONTINUITY') ||
    /violonista|pessoa\s+extra|fundo|cen[aá]rio/i.test(obsHay)

  const hasFlicker =
    codes.has('AUTOMATED_LUMA_FLICKERING_DETECTED') ||
    codes.has('QUALITATIVE_FAIL_ABSENCEOFVISUALFLICKERING')

  const hasFrozen = codes.has('AUTOMATED_FROZEN_VIDEO_DETECTED')

  const hasArtificialAtmosphericEffects =
    codes.has('QUALITATIVE_FAIL_ATMOSPHERICREALISM') ||
    codes.has('ARTIFICIAL_ATMOSPHERIC_EFFECTS_DETECTED') ||
    detectArtificialAtmosphericDefectInQc(input.multimodalObservations ?? [], {
      artisticContext: input.artisticContext,
    }).hasArtificialAtmosphericDefect

  const candidates: Array<{
    id: string
    label: string
    prompt: string
    changes: string[]
  }> = []

  if (hasArtificialAtmosphericEffects) {
    const cleanedVeo = applyGlobalVeo3RealismPolicy({
      prompt: calmAggressiveCameraMotion(basePrompt),
      artisticContext: input.artisticContext,
    })
    candidates.push({
      id: 'clean_veo_atmosphere_and_natural_motion',
      label: 'Limpeza atmosférica do prompt de animação (remove partículas artificiais, poeira e raios volumétricos)',
      prompt: applyGlobalVeo3RealismPolicy({
        prompt: `${cleanedVeo.prompt} VIDEO RECOVERY STRATEGY [clean_veo_atmosphere_and_natural_motion]: Keep completely clean, transparent air with natural real-world physics and zero synthetic floating dust, glowing embers, sparkles, unplanned fog, sourceless smoke, or exaggerated volumetric shafts; animate only physically coherent elements already present in the scene.`,
        artisticContext: input.artisticContext,
      }).prompt,
      changes: [
        ...(cleanedVeo.strippedExpressions.length > 0
          ? [`Removidos gatilhos atmosféricos do prompt de vídeo: ${cleanedVeo.strippedExpressions.join(', ')}`]
          : []),
        'Aplicada diretriz global de realismo cinematográfico natural com atmosfera limpa',
      ],
    })
    candidates.push({
      id: 'natural_practical_optics_reset',
      label: 'Reposicionamento de movimento natural e iluminação prática estável (sem adornos atmosféricos)',
      prompt: applyGlobalVeo3RealismPolicy({
        prompt: `${cleanedVeo.prompt} VIDEO RECOVERY STRATEGY [natural_practical_optics_reset]: Use subtle, stabilized real cinema camera movement with physically consistent practical lighting, authentic material textures, and crisp clear atmosphere strictly anchored to the starting frame without atmospheric overlays.`,
        artisticContext: input.artisticContext,
      }).prompt,
      changes: [
        'Substituído movimento/efeito atmosférico por movimento de câmera orgânico e iluminação prática consistente',
      ],
    })
  }

  if (hasTattooOrIdentityDrift) {
    candidates.push({
      id: 'stabilize_camera_and_head_motion',
      label: 'Estabilizar câmera e rotação de cabeça (evita migração/espelhamento da tatuagem no LTX)',
      prompt: `${calmAggressiveCameraMotion(basePrompt)} VIDEO RECOVERY STRATEGY [stabilize_camera_and_head_motion]: Maintain locked, gentle frontal/slight push-in camera motion with NO lateral orbit and NO sharp head turning so permanent neck markings remain strictly anchored on the anatomical left side with zero mirroring or extra facial marks.`,
      changes: [
        'Removida órbita lateral e giro acentuado de cabeça que causavam migração/espelhamento de tatuagem',
        'Aplicado movimento suave e estável preservando articulação vocal e preset LTX-2.3 HQ-A',
      ],
    })
    candidates.push({
      id: 'lock_framing_minimal_motion',
      label: 'Câmera travada em tripé com foco na expressividade vocal (máxima estabilidade anatômica)',
      prompt: `${calmAggressiveCameraMotion(basePrompt)} VIDEO RECOVERY STRATEGY [lock_framing_minimal_motion]: Tripod-locked cinema framing matching the starting frame geometry 100%; animate authentic singing mouth articulation, breathing, subtle shoulders, and natural eyes while keeping neck, tattoos, face geometry, and background completely stable without drifting.`,
      changes: [
        'Câmera travada em tripé preservando geometria exata do frame inicial aprovado',
        'Movimento concentrado em articulação vocal, respiração e microexpressões naturais',
      ],
    })
  }

  if (hasBackgroundDrift) {
    candidates.push({
      id: 'lock_background_continuity',
      label: 'Travar continuidade arquitetônica e de músicos ao fundo',
      prompt: `${calmAggressiveCameraMotion(basePrompt)} VIDEO RECOVERY STRATEGY [lock_background_continuity]: Keep background studio walls, lighting fixtures, and background musicians strictly consistent with the starting frame — zero morphing, zero swapped or newly appearing background people, no sweeping camera pans.`,
      changes: [
        'Eliminado pan/órbita de fundo que gerava troca ou aparição de músicos extras',
        'Travada continuidade arquitetônica do estúdio em relação ao frame inicial',
      ],
    })
  }

  if (hasFlicker) {
    candidates.push({
      id: 'stabilize_lighting_exposure',
      label: 'Estabilizar exposição e iluminação contínua sem cintilação',
      prompt: `${calmAggressiveCameraMotion(basePrompt)} VIDEO RECOVERY STRATEGY [stabilize_lighting_exposure]: Maintain rock-steady continuous cinema exposure and constant studio lighting intensity throughout the entire shot — zero strobe flashes, zero sudden backlight flares, zero luminance pumping.`,
      changes: [
        'Travada exposição contínua e intensidade de luz estável para eliminar cintilação de luminância',
      ],
    })
  }

  if (hasFrozen) {
    candidates.push({
      id: 'enforce_organic_performance_motion',
      label: 'Reforçar movimento orgânico de performance evitando quadros congelados',
      prompt: `${basePrompt} VIDEO RECOVERY STRATEGY [enforce_organic_performance_motion]: Continuous natural 24fps human motion from frame 1 through the final frame — active singing lip/jaw articulation, breathing chest rise, natural eye blinks, subtle hand/body groove, never static or frozen.`,
      changes: ['Reforçada diretiva de movimento contínuo natural em 24 fps'],
    })
  }

  if (candidates.length === 0) {
    candidates.push({
      id: 'stabilize_performance_consistency',
      label: 'Estabilizar consistência visual e temporal preservando LTX-2.3 HQ-A',
      prompt: `${calmAggressiveCameraMotion(basePrompt)} VIDEO RECOVERY STRATEGY [stabilize_performance_consistency]: Keep exact visual fidelity to the starting frame, smooth subtle cinematic camera movement, authentic vocal/instrumental motion, and zero visual artifacts.`,
      changes: ['Prompt ajustado para máxima fidelidade visual e estabilidade temporal'],
    })
  }

  const next = candidates.find((c) => !tried.has(c.id))
  if (next) {
    return {
      action: 'regenerate_with_adjusted_prompt',
      strategyId: next.id,
      strategyLabel: next.label,
      adjustedPrompt: next.prompt,
      changesApplied: next.changes,
      requiresSourceFrameCorrection: false,
      preservesWorkflowQuality: true,
      exhausted: false,
    }
  }

  // Se já esgotou estratégias de movimento de vídeo e o defeito é visual ligado à pose/ângulo do frame de origem,
  // escalona para corrigir o FRAME DE ORIGEM antes de gerar outro vídeo (Seção 6)!
  const alreadyCorrectedSourceFrame = tried.has('correct_source_frame_first')
  if (
    !alreadyCorrectedSourceFrame &&
    (((hasTattooOrIdentityDrift || hasBackgroundDrift) &&
      (input.priorRejectedVideoCount ?? 0) >= 2) ||
      (hasArtificialAtmosphericEffects && (input.priorRejectedVideoCount ?? 0) >= 1))
  ) {
    const isAtmosphericRoot = hasArtificialAtmosphericEffects && !hasTattooOrIdentityDrift && !hasBackgroundDrift
    return {
      action: 'correct_source_frame_first',
      strategyId: 'correct_source_frame_first',
      strategyLabel: isAtmosphericRoot
        ? 'Limpar atmosfera da imagem de origem (frame inicial) antes de gerar novo vídeo'
        : 'Corrigir enquadramento/ângulo da imagem de origem antes de renderizar novo vídeo',
      adjustedPrompt: null,
      changesApplied: isAtmosphericRoot
        ? [
            `Cena ${input.sceneId} manteve partículas/névoa/raios artificiais após limpeza do prompt de vídeo (${input.failingCodes.join(', ')})`,
            'Escalonado para limpeza do frame inicial/referência contaminada antes de consumir nova geração de vídeo',
          ]
        : [
            `Cena ${input.sceneId} falhou repetidamente no QC visual de vídeo (${input.failingCodes.join(', ')}) mesmo com câmera estabilizada`,
            'Solicitada correção inteligente do frame inicial para novo ângulo mais estável antes de nova geração LTX-2.3 HQ-A',
          ],
      requiresSourceFrameCorrection: true,
      preservesWorkflowQuality: true,
      exhausted: false,
    }
  }

  return {
    action: 'exhausted_needs_intervention',
    strategyId: 'video_recovery_exhausted',
    strategyLabel: 'Estratégias seguras de recuperação de vídeo esgotadas',
    adjustedPrompt: null,
    changesApplied: [],
    requiresSourceFrameCorrection: false,
    preservesWorkflowQuality: true,
    exhausted: true,
  }
}
