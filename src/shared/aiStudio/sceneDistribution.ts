/**
 * Distribuição personalizada de cenas por QUANTIDADE DE CENAS (Seção 12):
 *
 * Categoria 01: LipSync + Banda — ComfyUI (LTX-2.3 / LTX-2.5)
 * Categoria 02: B-roll — Google Flow / Veo
 *
 * Regras inegociáveis:
 * - Os percentuais somam SEMPRE 100% (qualquer valor inteiro de 0% a 100%, incluindo 100/0, 0/100, 50/50, 60/40).
 * - O cálculo é SEMPRE por QUANTIDADE DE CENAS (ex.: 40 cenas, 60%/40% → 24 ComfyUI / 16 B-roll),
 *   NUNCA por duração editorial total e SEM pedir a duração da música ao usuário.
 * - O Atlas decide automaticamente a divisão interna entre cantor (`VOCAL_PERFORMANCE`) e banda
 *   (`INSTRUMENTAL_PERFORMANCE`) com base nos trechos cantados vs. instrumentais e na formação cadastrada.
 * - NUNCA força canto (`VOCAL_PERFORMANCE`) em trechos instrumentais para atingir percentuais.
 */

import type { StoryboardSceneCategory } from './storyboardEngine'

export interface SceneDistributionPercentages {
  comfyPercent: number
  brollPercent: number
}

export interface SceneDistributionTargets {
  totalScenes: number
  requestedComfyPercent: number
  requestedBrollPercent: number
  plannedComfyScenes: number
  plannedBrollScenes: number
}

export interface SceneDistributionReport {
  totalScenes: number
  requestedComfyPercent: number | null
  requestedBrollPercent: number | null
  plannedComfyScenes: number | null
  plannedBrollScenes: number | null
  effectiveComfyScenes: number
  effectiveVocalScenes: number
  effectiveInstrumentalScenes: number
  effectiveBrollScenes: number
  effectiveComfyPercent: number
  effectiveBrollPercent: number
  exactMatch: boolean
  deltaComfyScenes: number
  notes: string[]
}

export interface DistributableStoryboardSegment {
  segmentIndex: number
  hasLyrics: boolean
  editDurationSec: number
  currentCategory: StoryboardSceneCategory
  isIntroOrOutro?: boolean
}

function clampIntPercent(raw: number): number {
  if (!Number.isFinite(raw)) return 0
  return Math.max(0, Math.min(100, Math.round(raw)))
}

/**
 * Normaliza o par de percentuais garantindo soma exata de 100% (0..100).
 * Retorna `null` somente quando ambos os campos forem ausentes/nulos (modo automático/legado).
 */
export function normalizeSceneDistributionPercentages(input: {
  comfyPercent?: number | null
  brollPercent?: number | null
}): SceneDistributionPercentages | null {
  const hasComfy = input.comfyPercent != null && Number.isFinite(Number(input.comfyPercent))
  const hasBroll = input.brollPercent != null && Number.isFinite(Number(input.brollPercent))
  if (!hasComfy && !hasBroll) return null
  if (hasComfy) {
    const comfyPercent = clampIntPercent(Number(input.comfyPercent))
    return { comfyPercent, brollPercent: 100 - comfyPercent }
  }
  const brollPercent = clampIntPercent(Number(input.brollPercent))
  return { comfyPercent: 100 - brollPercent, brollPercent }
}

/** Calcula a meta inteira por QUANTIDADE DE CENAS (nunca por duração). */
export function computeSceneDistributionTargets(
  totalScenes: number,
  comfyPercent: number,
): SceneDistributionTargets {
  const safeTotal = Math.max(0, Math.floor(totalScenes))
  const norm = normalizeSceneDistributionPercentages({ comfyPercent }) ?? { comfyPercent: 80, brollPercent: 20 }
  const plannedComfyScenes = Math.round((safeTotal * norm.comfyPercent) / 100)
  const plannedBrollScenes = Math.max(0, safeTotal - plannedComfyScenes)
  return {
    totalScenes: safeTotal,
    requestedComfyPercent: norm.comfyPercent,
    requestedBrollPercent: norm.brollPercent,
    plannedComfyScenes,
    plannedBrollScenes,
  }
}

export function buildSceneDistributionReportFromCounts(input: {
  vocalScenes: number
  instrumentalScenes: number
  brollScenes: number
  requestedComfyPercent?: number | null
  extraNotes?: string[]
}): SceneDistributionReport {
  const effectiveVocalScenes = Math.max(0, Math.floor(input.vocalScenes))
  const effectiveInstrumentalScenes = Math.max(0, Math.floor(input.instrumentalScenes))
  const effectiveBrollScenes = Math.max(0, Math.floor(input.brollScenes))
  const effectiveComfyScenes = effectiveVocalScenes + effectiveInstrumentalScenes
  const totalScenes = effectiveComfyScenes + effectiveBrollScenes

  const effectiveComfyPercent =
    totalScenes > 0 ? Math.round((effectiveComfyScenes / totalScenes) * 100) : 0
  const effectiveBrollPercent = totalScenes > 0 ? 100 - effectiveComfyPercent : 0

  const norm = normalizeSceneDistributionPercentages({ comfyPercent: input.requestedComfyPercent })
  if (!norm) {
    return {
      totalScenes,
      requestedComfyPercent: null,
      requestedBrollPercent: null,
      plannedComfyScenes: null,
      plannedBrollScenes: null,
      effectiveComfyScenes,
      effectiveVocalScenes,
      effectiveInstrumentalScenes,
      effectiveBrollScenes,
      effectiveComfyPercent,
      effectiveBrollPercent,
      exactMatch: true,
      deltaComfyScenes: 0,
      notes: [...(input.extraNotes ?? [])],
    }
  }

  const targets = computeSceneDistributionTargets(totalScenes, norm.comfyPercent)
  const deltaComfyScenes = effectiveComfyScenes - targets.plannedComfyScenes
  const notes = [...(input.extraNotes ?? [])]

  if (totalScenes > 0) {
    const exactFloatComfy = (totalScenes * norm.comfyPercent) / 100
    if (Math.abs(exactFloatComfy - targets.plannedComfyScenes) > 0.001) {
      notes.push(
        `Arredondamento por quantidade inteira de cenas: ${norm.comfyPercent}% de ${totalScenes} cenas = ${exactFloatComfy.toFixed(1)} → meta ${targets.plannedComfyScenes} ComfyUI / ${targets.plannedBrollScenes} B-roll.`,
      )
    }
  }
  if (deltaComfyScenes !== 0 && notes.every((n) => !/restrição musical|Veo|solo/i.test(n))) {
    notes.push(
      `Diferença efetiva de ${Math.abs(deltaComfyScenes)} cena(s) em relação à meta (${targets.plannedComfyScenes}/${targets.plannedBrollScenes}) devido às restrições musicais/técnicas da faixa.`,
    )
  }

  return {
    totalScenes,
    requestedComfyPercent: norm.comfyPercent,
    requestedBrollPercent: norm.brollPercent,
    plannedComfyScenes: targets.plannedComfyScenes,
    plannedBrollScenes: targets.plannedBrollScenes,
    effectiveComfyScenes,
    effectiveVocalScenes,
    effectiveInstrumentalScenes,
    effectiveBrollScenes,
    effectiveComfyPercent,
    effectiveBrollPercent,
    exactMatch: deltaComfyScenes === 0,
    deltaComfyScenes,
    notes,
  }
}

/**
 * Reconcilia as categorias do storyboard para atingir com precisão a distribuição solicitada
 * por QUANTIDADE DE CENAS, sem alterar cortes e sem violar regras musicais:
 * - Nunca transforma trecho instrumental (`hasLyrics=false`) em `VOCAL_PERFORMANCE`.
 * - Nunca inventa `INSTRUMENTAL_PERFORMANCE` quando o artista é solo (`hasBandMembers=false`).
 * - Distribui B-rolls de forma equilibrada ao longo da música (priorizando intro/outro e
 *   instrumentais antes de promover trechos vocais contemplativos como contraplanos poéticos).
 */
export function reconcileSceneCategoriesToDistribution(input: {
  segments: DistributableStoryboardSegment[]
  hasBandMembers: boolean
  requestedComfyPercent: number
  maxVeoDurationSec?: number
}): {
  categoriesBySegmentIndex: Map<number, StoryboardSceneCategory>
  report: SceneDistributionReport
} {
  const maxVeoDur = input.maxVeoDurationSec ?? 8.2
  const segments = [...input.segments].sort((a, b) => a.segmentIndex - b.segmentIndex)
  const total = segments.length
  const targets = computeSceneDistributionTargets(total, input.requestedComfyPercent)
  const categories = new Map<number, StoryboardSceneCategory>()
  const extraNotes: string[] = []

  // Passo 1: aplicar invariantes musicais básicas em cada segmento
  for (const seg of segments) {
    let cat = seg.currentCategory
    if (cat === 'VOCAL_PERFORMANCE' && !seg.hasLyrics) {
      cat = input.hasBandMembers ? 'INSTRUMENTAL_PERFORMANCE' : 'NARRATIVE_BROLL'
    }
    if (cat === 'INSTRUMENTAL_PERFORMANCE' && !input.hasBandMembers) {
      cat = seg.hasLyrics ? 'VOCAL_PERFORMANCE' : 'NARRATIVE_BROLL'
    }
    if (cat === 'NARRATIVE_BROLL' && seg.editDurationSec > maxVeoDur && targets.requestedComfyPercent > 0) {
      cat = seg.hasLyrics
        ? 'VOCAL_PERFORMANCE'
        : input.hasBandMembers
          ? 'INSTRUMENTAL_PERFORMANCE'
          : 'NARRATIVE_BROLL'
    }
    categories.set(seg.segmentIndex, cat)
  }

  const countBroll = () => {
    let n = 0
    for (const c of categories.values()) if (c === 'NARRATIVE_BROLL') n += 1
    return n
  }

  const pickEvenlySpaced = <T,>(items: T[], count: number): T[] => {
    if (count <= 0 || items.length === 0) return []
    if (count >= items.length) return [...items]
    const picked: T[] = []
    const step = items.length / count
    for (let i = 0; i < count; i += 1) {
      const idx = Math.min(items.length - 1, Math.floor((i + 0.5) * step))
      picked.push(items[idx]!)
    }
    return picked
  }

  let currentBroll = countBroll()

  // Passo 2A: precisamos de MAIS cenas B-roll (ex.: 40%, 50%, 100% B-roll)
  // Regra crítica de banda: quando `hasBandMembers === true` e `plannedComfyScenes > 0`, NUNCA zerar
  // `INSTRUMENTAL_PERFORMANCE` convertendo todos os trechos instrumentais em B-roll! Protege pelo menos
  // metade dos trechos instrumentais (mín. 1, priorizando solos/viradas do meio da música) para a banda tocar.
  if (currentBroll < targets.plannedBrollScenes) {
    const eligibleForBroll = (seg: DistributableStoryboardSegment) =>
      categories.get(seg.segmentIndex) !== 'NARRATIVE_BROLL' &&
      (targets.requestedComfyPercent === 0 || seg.editDurationSec <= maxVeoDur)

    const allInstr = segments.filter((s) => !s.hasLyrics)
    const minProtectedBandScenes =
      input.hasBandMembers && targets.plannedComfyScenes > 0 && allInstr.length > 0
        ? Math.min(
            targets.plannedComfyScenes,
            allInstr.length,
            Math.max(1, Math.ceil(allInstr.length * 0.5)),
          )
        : 0

    // Seleciona os segmentos instrumentais protegidos para a banda (priorizando solos/passagens centrais sobre intro/outro)
    const protectedBandIndices = new Set<number>()
    if (minProtectedBandScenes > 0) {
      const midInstr = allInstr.filter((s) => !s.isIntroOrOutro)
      const edgeInstr = allInstr.filter((s) => s.isIntroOrOutro)
      for (const pool of [midInstr, edgeInstr]) {
        const stillProtect = minProtectedBandScenes - protectedBandIndices.size
        if (stillProtect <= 0) break
        for (const seg of pickEvenlySpaced(pool, stillProtect)) {
          protectedBandIndices.add(seg.segmentIndex)
          categories.set(seg.segmentIndex, 'INSTRUMENTAL_PERFORMANCE')
        }
      }
    }

    // Recomputa contagem após garantir a reserva mínima de INSTRUMENTAL_PERFORMANCE da banda
    currentBroll = countBroll()
    let remaining = Math.max(0, targets.plannedBrollScenes - currentBroll)

    // Tier 1: intro/outro ou trechos instrumentais elegíveis NÃO protegidos para a banda
    const tier1 = segments.filter(
      (s) =>
        eligibleForBroll(s) &&
        (!s.hasLyrics || s.isIntroOrOutro) &&
        !protectedBandIndices.has(s.segmentIndex),
    )
    // Tier 2: trechos cantados curtos (<= maxVeoDur) espaçados uniformemente como contraplanos poéticos (áudio master intacto)
    const tier2 = segments.filter(
      (s) => eligibleForBroll(s) && s.hasLyrics && !s.isIntroOrOutro && !protectedBandIndices.has(s.segmentIndex),
    )
    // Tier 2.5 (somente se faltar vaga em percentuais extremos como 90% B-roll): libera instrumentais protegidos acima de 1 cena mínima
    const tier2FallbackBand =
      targets.plannedComfyScenes > 0
        ? segments
            .filter((s) => protectedBandIndices.has(s.segmentIndex) && eligibleForBroll(s))
            .slice(1)
        : []
    // Tier 3 (somente em 100% B-roll): qualquer restante
    const tier3 =
      targets.requestedComfyPercent === 0
        ? segments.filter((s) => categories.get(s.segmentIndex) !== 'NARRATIVE_BROLL')
        : []

    for (const pool of [tier1, tier2, tier2FallbackBand, tier3]) {
      if (remaining <= 0) break
      const unused = pool.filter((s) => categories.get(s.segmentIndex) !== 'NARRATIVE_BROLL')
      const chosen = pickEvenlySpaced(unused, remaining)
      for (const seg of chosen) {
        categories.set(seg.segmentIndex, 'NARRATIVE_BROLL')
        remaining -= 1
      }
    }
    if (remaining > 0) {
      extraNotes.push(
        `Restrição técnica Veo (<= ${maxVeoDur.toFixed(1)}s): ${remaining} cena(s) mais longas permaneceram em ComfyUI.`,
      )
    }
  }

  // Passo 2B: precisamos de MAIS cenas ComfyUI (menos B-roll — ex.: 60%, 80%, 100% ComfyUI)
  currentBroll = countBroll()
  if (currentBroll > targets.plannedBrollScenes) {
    let toConvert = currentBroll - targets.plannedBrollScenes
    const brollSegments = segments.filter((s) => categories.get(s.segmentIndex) === 'NARRATIVE_BROLL')

    // Tier 1: cenas B-roll que TÊM letra -> voltam para VOCAL_PERFORMANCE (cantor)
    const vocalBrolls = brollSegments.filter((s) => s.hasLyrics)
    for (const seg of pickEvenlySpaced(vocalBrolls, toConvert)) {
      categories.set(seg.segmentIndex, 'VOCAL_PERFORMANCE')
      toConvert -= 1
    }

    // Tier 2: cenas B-roll instrumentais -> viram INSTRUMENTAL_PERFORMANCE se houver banda cadastrada
    // (JAMAIS força VOCAL_PERFORMANCE em trecho instrumental!)
    if (toConvert > 0 && input.hasBandMembers) {
      const instrBrolls = brollSegments.filter(
        (s) => categories.get(s.segmentIndex) === 'NARRATIVE_BROLL' && !s.hasLyrics,
      )
      // Mantém intro/outro por último caso só precise converter parte dos instrumentais
      const midInstr = instrBrolls.filter((s) => !s.isIntroOrOutro)
      const edgeInstr = instrBrolls.filter((s) => s.isIntroOrOutro)
      for (const pool of [midInstr, edgeInstr]) {
        if (toConvert <= 0) break
        for (const seg of pickEvenlySpaced(pool, toConvert)) {
          categories.set(seg.segmentIndex, 'INSTRUMENTAL_PERFORMANCE')
          toConvert -= 1
        }
      }
    }

    if (toConvert > 0 && !input.hasBandMembers) {
      extraNotes.push(
        `Restrição musical (artista solo sem banda cadastrada): ${toConvert} trecho(s) puramente instrumental(is) permaneceram em B-roll — o Atlas nunca força canto em trechos instrumentais.`,
      )
    }
  }

  // Passo 3: garantia inegociável de presença da banda — quando o artista tem banda cadastrada e há cenas
  // ComfyUI planejadas, nunca zerar INSTRUMENTAL_PERFORMANCE (mesmo em faixas com letra alinhada contínua).
  if (input.hasBandMembers && targets.plannedComfyScenes >= 4) {
    let curInstr = 0
    for (const cat of categories.values()) {
      if (cat === 'INSTRUMENTAL_PERFORMANCE') curInstr += 1
    }
    if (curInstr === 0) {
      const nonEdgeComfy = segments.filter(
        (s) => !s.isIntroOrOutro && categories.get(s.segmentIndex) === 'VOCAL_PERFORMANCE',
      )
      const fallbackComfy =
        nonEdgeComfy.length > 0
          ? nonEdgeComfy
          : segments.filter((s) => categories.get(s.segmentIndex) === 'VOCAL_PERFORMANCE')
      const promoteCount = Math.max(1, Math.min(3, Math.round(targets.plannedComfyScenes * 0.15)))
      for (const seg of pickEvenlySpaced(fallbackComfy, promoteCount)) {
        categories.set(seg.segmentIndex, 'INSTRUMENTAL_PERFORMANCE')
      }
    }
  }

  let vocalCount = 0
  let instrCount = 0
  let brollCount = 0
  for (const cat of categories.values()) {
    if (cat === 'VOCAL_PERFORMANCE') vocalCount += 1
    else if (cat === 'INSTRUMENTAL_PERFORMANCE') instrCount += 1
    else brollCount += 1
  }

  const report = buildSceneDistributionReportFromCounts({
    vocalScenes: vocalCount,
    instrumentalScenes: instrCount,
    brollScenes: brollCount,
    requestedComfyPercent: targets.requestedComfyPercent,
    extraNotes,
  })

  return {
    categoriesBySegmentIndex: categories,
    report,
  }
}
