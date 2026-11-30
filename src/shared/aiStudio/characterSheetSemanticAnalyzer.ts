import type {
  CharacterSheetSemanticCategory,
  ExtractedSheetCropItem,
  NormalizedSheetCropBox,
} from './types'
import { denormalizeRect, normalizeRect, type PixelRect } from './sheetLayoutAnalyzer'

export interface SemanticCategoryMeta {
  category: CharacterSheetSemanticCategory
  label: string
  group: 'face' | 'detail' | 'tattoo' | 'body' | 'band'
  legacyKind: ExtractedSheetCropItem['kind']
  referenceBucket: 'facial' | 'body' | 'tattoo' | 'band'
}

export const CHARACTER_SHEET_SEMANTIC_CATALOG: readonly SemanticCategoryMeta[] = [
  { category: 'face_front', label: 'Rosto Frontal', group: 'face', legacyKind: 'singer_face_closeup', referenceBucket: 'facial' },
  { category: 'face_three_quarter_left', label: 'Rosto 3/4 Esquerdo', group: 'face', legacyKind: 'singer_face_closeup', referenceBucket: 'facial' },
  { category: 'face_three_quarter_right', label: 'Rosto 3/4 Direito', group: 'face', legacyKind: 'singer_face_closeup', referenceBucket: 'facial' },
  { category: 'face_profile_left', label: 'Perfil Esquerdo', group: 'face', legacyKind: 'singer_face_closeup', referenceBucket: 'facial' },
  { category: 'face_profile_right', label: 'Perfil Direito', group: 'face', legacyKind: 'singer_face_closeup', referenceBucket: 'facial' },
  { category: 'face_closeup', label: 'Close Facial', group: 'face', legacyKind: 'singer_face_closeup', referenceBucket: 'facial' },
  { category: 'face_expression', label: 'Expressão Facial', group: 'face', legacyKind: 'singer_face_closeup', referenceBucket: 'facial' },
  { category: 'detail_eyes', label: 'Olhos', group: 'detail', legacyKind: 'singer_face_closeup', referenceBucket: 'facial' },
  { category: 'detail_beard', label: 'Barba', group: 'detail', legacyKind: 'singer_face_closeup', referenceBucket: 'facial' },
  { category: 'detail_skin', label: 'Pele / Textura', group: 'detail', legacyKind: 'singer_face_closeup', referenceBucket: 'facial' },
  { category: 'detail_hair', label: 'Cabelo', group: 'detail', legacyKind: 'singer_face_closeup', referenceBucket: 'facial' },
  { category: 'tattoo_neck', label: 'Tatuagem — Pescoço', group: 'tattoo', legacyKind: 'singer_face_closeup', referenceBucket: 'tattoo' },
  { category: 'tattoo_right_arm', label: 'Tatuagem — Braço Direito', group: 'tattoo', legacyKind: 'singer_pose', referenceBucket: 'tattoo' },
  { category: 'tattoo_left_arm', label: 'Tatuagem — Braço Esquerdo', group: 'tattoo', legacyKind: 'singer_pose', referenceBucket: 'tattoo' },
  { category: 'tattoo_other', label: 'Tatuagem — Outro Local', group: 'tattoo', legacyKind: 'singer_pose', referenceBucket: 'tattoo' },
  { category: 'body_front', label: 'Corpo Frontal', group: 'body', legacyKind: 'singer_pose', referenceBucket: 'body' },
  { category: 'body_side', label: 'Corpo Lateral / 3/4', group: 'body', legacyKind: 'singer_pose', referenceBucket: 'body' },
  { category: 'body_back', label: 'Corpo Traseiro', group: 'body', legacyKind: 'singer_pose', referenceBucket: 'body' },
  { category: 'body_full', label: 'Corpo Inteiro', group: 'body', legacyKind: 'singer_pose', referenceBucket: 'body' },
  { category: 'band_ensemble', label: 'Conjunto da Banda', group: 'band', legacyKind: 'band_ensemble_clean', referenceBucket: 'band' },
  { category: 'musician_face', label: 'Rosto do Músico', group: 'band', legacyKind: 'musician_face_portrait', referenceBucket: 'band' },
  { category: 'musician_body_instrument', label: 'Corpo & Instrumento do Músico', group: 'band', legacyKind: 'musician_body_instrument', referenceBucket: 'band' },
  { category: 'unclassified', label: 'Recorte Adicional', group: 'detail', legacyKind: 'singer_pose', referenceBucket: 'body' },
] as const

const SEMANTIC_META_BY_KEY = new Map<CharacterSheetSemanticCategory, SemanticCategoryMeta>(
  CHARACTER_SHEET_SEMANTIC_CATALOG.map((m) => [m.category, m]),
)

export function getSemanticCategoryMeta(category: CharacterSheetSemanticCategory | undefined): SemanticCategoryMeta {
  return SEMANTIC_META_BY_KEY.get(category ?? 'unclassified') ?? SEMANTIC_META_BY_KEY.get('unclassified')!
}

export interface CanvasBackgroundProfile {
  rgb: [number, number, number]
  luma: number
  isDarkCanvas: boolean
  isLightCanvas: boolean
  borderMatchRatio: number
}

export interface DetectedEditorialPanel {
  index: number
  sectionGroupId: string
  photoBox: NormalizedSheetCropBox
  headerStripBox: NormalizedSheetCropBox | null
  captionStripBox: NormalizedSheetCropBox | null
  sectionHeaderStripBox: NormalizedSheetCropBox | null
  pixelSampleBox: PixelRect
}

export interface EditorialGridDetectionResult {
  isEditorialGrid: boolean
  canvas: CanvasBackgroundProfile
  panels: DetectedEditorialPanel[]
  warnings: string[]
}

export interface CropValidationResult {
  status: 'validated' | 'warning' | 'rejected'
  notes: string[]
  metrics: {
    areaFraction: number
    internalGutterDetected: boolean
    captionBleedDetected: boolean
    colorStdDev: number
    borderMarginFraction: number
  }
}

interface RawBox {
  x0: number
  y0: number
  x1: number
  y1: number
  sectionPath: string
}

function rgbDist(rgb: Uint8Array, idx: number, target: [number, number, number]): number {
  const dr = rgb[idx]! - target[0]
  const dg = rgb[idx + 1]! - target[1]
  const db = rgb[idx + 2]! - target[2]
  return Math.sqrt(dr * dr + dg * dg + db * db)
}

function lumaAt(rgb: Uint8Array, idx: number): number {
  return 0.299 * rgb[idx]! + 0.587 * rgb[idx + 1]! + 0.114 * rgb[idx + 2]!
}

/**
 * Identifica a cor dominante do canvas/moldura da prancha (escuro, claro, cinza, etc.)
 * combinando pixels das 4 bordas externas com o histograma global quantizado.
 */
export function detectCanvasBackground(
  rgb: Uint8Array,
  w: number,
  h: number,
): CanvasBackgroundProfile {
  const borderBuckets = new Map<number, { count: number; r: number; g: number; b: number }>()
  const addSample = (x: number, y: number, weight = 1) => {
    const idx = (y * w + x) * 3
    const r = rgb[idx]!
    const g = rgb[idx + 1]!
    const b = rgb[idx + 2]!
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)
    const prev = borderBuckets.get(key)
    if (prev) {
      prev.count += weight
      prev.r += r * weight
      prev.g += g * weight
      prev.b += b * weight
    } else {
      borderBuckets.set(key, { count: weight, r: r * weight, g: g * weight, b: b * weight })
    }
  }

  let borderTotal = 0
  const margin = Math.max(2, Math.min(6, Math.floor(Math.min(w, h) * 0.015)))
  for (let x = 0; x < w; x += 2) {
    for (let dy = 0; dy < margin; dy += 1) {
      addSample(x, dy, 2)
      addSample(x, h - 1 - dy, 2)
      borderTotal += 4
    }
  }
  for (let y = 0; y < h; y += 2) {
    for (let dx = 0; dx < margin; dx += 1) {
      addSample(dx, y, 2)
      addSample(w - 1 - dx, y, 2)
      borderTotal += 4
    }
  }

  let best = { count: 0, r: 24, g: 24, b: 24 }
  for (const entry of borderBuckets.values()) {
    if (entry.count > best.count) best = entry
  }
  const avgRgb: [number, number, number] =
    best.count > 0
      ? [Math.round(best.r / best.count), Math.round(best.g / best.count), Math.round(best.b / best.count)]
      : [24, 24, 24]

  // Verifica quantos pixels das 4 bordas realmente pertencem a esse canvas
  let borderMatches = 0
  let borderChecked = 0
  for (let x = 0; x < w; x += 2) {
    if (rgbDist(rgb, (1 * w + x) * 3, avgRgb) < 32) borderMatches += 1
    if (rgbDist(rgb, ((h - 2) * w + x) * 3, avgRgb) < 32) borderMatches += 1
    borderChecked += 2
  }
  for (let y = 0; y < h; y += 2) {
    if (rgbDist(rgb, (y * w + 1) * 3, avgRgb) < 32) borderMatches += 1
    if (rgbDist(rgb, (y * w + (w - 2)) * 3, avgRgb) < 32) borderMatches += 1
    borderChecked += 2
  }

  const luma = 0.299 * avgRgb[0] + 0.587 * avgRgb[1] + 0.114 * avgRgb[2]
  return {
    rgb: avgRgb,
    luma,
    isDarkCanvas: luma < 88,
    isLightCanvas: luma > 168,
    borderMatchRatio: borderChecked > 0 ? borderMatches / borderChecked : 0,
  }
}

/**
 * Segmentação recursiva 2D (XY-Cut) independente de layout para pranchas editoriais
 * com múltiplos painéis (fundo escuro ou claro, divisórias finas, colunas assimétricas,
 * cabeçalhos de seção e legendas abaixo de cada quadro).
 */
export function detectEditorialPanels2D(
  rgb: Uint8Array,
  w: number,
  h: number,
): EditorialGridDetectionResult {
  const warnings: string[] = []
  const canvas = detectCanvasBackground(rgb, w, h)
  if (w < 64 || h < 48 || rgb.length < w * h * 3) {
    return { isEditorialGrid: false, canvas, panels: [], warnings }
  }

  const bg = canvas.rgb
  const bgLuma = canvas.luma

  const isCanvasLike = (x: number, y: number, tol = 32): boolean => {
    const idx = (y * w + x) * 3
    const dr = rgb[idx]! - bg[0]
    const dg = rgb[idx + 1]! - bg[1]
    const db = rgb[idx + 2]! - bg[2]
    return dr * dr + dg * dg + db * db <= tol * tol
  }

  const isGutterOrDividerLine = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    horiz: boolean,
  ): boolean => {
    const len = horiz ? x1 - x0 + 1 : y1 - y0 + 1
    if (len <= 0) return true
    let sum = 0
    let bgCnt = 0
    for (let t = 0; t < len; t += 1) {
      const x = horiz ? x0 + t : x0
      const y = horiz ? y0 : y0 + t
      const idx = (y * w + x) * 3
      sum += lumaAt(rgb, idx)
      if (isCanvasLike(x, y, 32)) bgCnt += 1
    }
    if (bgCnt / len >= 0.88) return true
    const mean = sum / len
    let vSum = 0
    for (let t = 0; t < len; t += 1) {
      const x = horiz ? x0 + t : x0
      const y = horiz ? y0 : y0 + t
      const dl = lumaAt(rgb, (y * w + x) * 3) - mean
      vSum += dl * dl
    }
    const std = Math.sqrt(vSum / len)
    // Linha fina divisória horizontal ou vertical (ex.: #484845 em fundo escuro ou #bdbdbd em fundo claro)
    return std < 10 && Math.abs(mean - bgLuma) < 95
  }

  const isStrictThinRuleLine = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    horiz: boolean,
  ): boolean => {
    const len = horiz ? x1 - x0 + 1 : y1 - y0 + 1
    if (len < 12) return false
    let sum = 0
    for (let t = 0; t < len; t += 1) {
      const x = horiz ? x0 + t : x0
      const y = horiz ? y0 : y0 + t
      sum += lumaAt(rgb, (y * w + x) * 3)
    }
    const mean = sum / len
    let vSum = 0
    for (let t = 0; t < len; t += 1) {
      const x = horiz ? x0 + t : x0
      const y = horiz ? y0 : y0 + t
      const dl = lumaAt(rgb, (y * w + x) * 3) - mean
      vSum += dl * dl
    }
    const std = Math.sqrt(vSum / len)
    const diffFromBg = Math.abs(mean - bgLuma)
    return std < 10 && diffFromBg >= 12 && diffFromBg < 110
  }

  const minPanelW = Math.max(18, Math.floor(w * 0.042))
  const minPanelH = Math.max(16, Math.floor(h * 0.055))

  const findAxisSplits = (box: RawBox, horiz: boolean) => {
    const start = horiz ? box.y0 : box.x0
    const end = horiz ? box.y1 : box.x1
    const len = end - start + 1
    const flags = new Array<boolean>(len)
    const ruleFlags = new Array<boolean>(len)
    for (let i = 0; i < len; i += 1) {
      const p = start + i
      flags[i] = horiz
        ? isGutterOrDividerLine(box.x0, p, box.x1, p, true)
        : isGutterOrDividerLine(p, box.y0, p, box.y1, false)
      ruleFlags[i] = horiz
        ? isStrictThinRuleLine(box.x0, p, box.x1, p, true)
        : isStrictThinRuleLine(p, box.y0, p, box.y1, false)
    }

    let s = 0
    let e = len - 1
    while (s <= e && flags[s]) s += 1
    while (e >= s && flags[e]) e -= 1
    if (s >= e) return null

    const segments: Array<{ a: number; b: number; separatedByRuleBefore: boolean }> = []
    let segStart = s
    let p = s
    let sawRuleSinceLast = false
    while (p <= e) {
      if (flags[p]) {
        if (p > segStart) {
          segments.push({
            a: start + segStart,
            b: start + p - 1,
            separatedByRuleBefore: sawRuleSinceLast,
          })
        }
        sawRuleSinceLast = false
        while (p <= e && flags[p]) {
          if (ruleFlags[p]) sawRuleSinceLast = true
          p += 1
        }
        segStart = p
      } else {
        p += 1
      }
    }
    if (segStart <= e) {
      segments.push({
        a: start + segStart,
        b: start + e,
        separatedByRuleBefore: sawRuleSinceLast,
      })
    }

    const minSize = horiz ? minPanelH : minPanelW
    const valid = segments.filter((seg) => seg.b - seg.a + 1 >= minSize)
    const hasRuleSplit = valid.some((seg, idx) => idx > 0 && seg.separatedByRuleBefore)
    return { trimmed: [start + s, start + e] as [number, number], valid, hasRuleSplit }
  }

  const xyCut = (box: RawBox, depth = 0): RawBox[] => {
    const bw = box.x1 - box.x0 + 1
    const bh = box.y1 - box.y0 + 1
    if (depth > 9 || bw < minPanelW || bh < minPanelH) return []

    const vRes = findAxisSplits(box, false)
    const hRes = findAxisSplits(box, true)
    if (!vRes || !hRes) return []

    // Prioriza eixo que possui uma linha divisória explícita (seção/coluna), depois o eixo com >= 2 segmentos
    const canV = vRes.valid.length >= 2
    const canH = hRes.valid.length >= 2

    if (canV && (!canH || (vRes.hasRuleSplit && !hRes.hasRuleSplit) || (vRes.hasRuleSplit === hRes.hasRuleSplit && bw >= bh))) {
      let groupCounter = 0
      return vRes.valid.flatMap((seg, idx) => {
        if (idx > 0 && seg.separatedByRuleBefore) groupCounter += 1
        const nextPath =
          vRes.hasRuleSplit || depth === 0 ? `${box.sectionPath}/v${idx}` : `${box.sectionPath}/g${groupCounter}`
        return xyCut(
          {
            x0: seg.a,
            y0: hRes.trimmed[0],
            x1: seg.b,
            y1: hRes.trimmed[1],
            sectionPath: nextPath,
          },
          depth + 1,
        )
      })
    }

    if (canH) {
      return hRes.valid.flatMap((seg, idx) =>
        xyCut(
          {
            x0: vRes.trimmed[0],
            y0: seg.a,
            x1: vRes.trimmed[1],
            y1: seg.b,
            sectionPath: `${box.sectionPath}/h${idx}`,
          },
          depth + 1,
        ),
      )
    }

    return [
      {
        x0: vRes.trimmed[0],
        y0: hRes.trimmed[0],
        x1: vRes.trimmed[1],
        y1: hRes.trimmed[1],
        sectionPath: box.sectionPath,
      },
    ]
  }

  const rawLeaves = xyCut({ x0: 0, y0: 0, x1: w - 1, y1: h - 1, sectionPath: 'root' })

  // Filtra folhas que são apenas texto ou área vazia/uniforme
  const photoLeaves: RawBox[] = []
  for (const leaf of rawLeaves) {
    const bw = leaf.x1 - leaf.x0 + 1
    const bh = leaf.y1 - leaf.y0 + 1
    if (bw < minPanelW || bh < minPanelH) continue
    // Faixa horizontal fina (provável título solto)
    if (bw / bh > 5.5 && bh < h * 0.09) continue
    // Mede variância interna para descartar caixas vazias
    let sum = 0
    let cnt = 0
    for (let y = leaf.y0; y <= leaf.y1; y += 2) {
      for (let x = leaf.x0; x <= leaf.x1; x += 2) {
        sum += lumaAt(rgb, (y * w + x) * 3)
        cnt += 1
      }
    }
    const mean = cnt > 0 ? sum / cnt : 0
    let vSum = 0
    for (let y = leaf.y0; y <= leaf.y1; y += 2) {
      for (let x = leaf.x0; x <= leaf.x1; x += 2) {
        const dl = lumaAt(rgb, (y * w + x) * 3) - mean
        vSum += dl * dl
      }
    }
    const std = cnt > 0 ? Math.sqrt(vSum / cnt) : 0
    if (std < 9) continue
    photoLeaves.push(leaf)
  }

  if (photoLeaves.length < 2) {
    return { isEditorialGrid: false, canvas, panels: [], warnings }
  }

  // Distingue prancha editorial multipainel (múltiplas linhas/seções ou divisórias)
  // de uma prancha turnaround de estúdio em linha única (ex.: 3 figuras de corpo inteiro lado a lado em fundo claro sem divisórias).
  const distinctRowBands: number[] = []
  for (const leaf of photoLeaves) {
    const cy = (leaf.y0 + leaf.y1) / 2
    if (!distinctRowBands.some((ry) => Math.abs(ry - cy) < h * 0.12)) {
      distinctRowBands.push(cy)
    }
  }
  const hasAnyDividerRule =
    photoLeaves.some((l) => l.sectionPath.includes('/v')) &&
    (() => {
      for (let x = Math.floor(w * 0.05); x <= Math.floor(w * 0.95); x += 1) {
        if (isStrictThinRuleLine(x, 4, x, h - 5, false)) return true
      }
      for (let y = Math.floor(h * 0.05); y <= Math.floor(h * 0.95); y += 1) {
        if (isStrictThinRuleLine(4, y, w - 5, y, true)) return true
      }
      return false
    })()

  if (distinctRowBands.length <= 1 && !hasAnyDividerRule && canvas.isLightCanvas) {
    // Turnaround em linha única sobre fundo claro de estúdio -> delega ao extrator de poses + close facial!
    return { isEditorialGrid: false, canvas, panels: [], warnings }
  }

  // Helper: verifica se existe uma linha divisória vertical fina separando dois painéis na mesma linha
  const hasVerticalRuleBetween = (a: RawBox, b: RawBox): boolean => {
    const leftBox = a.x0 <= b.x0 ? a : b
    const rightBox = a.x0 <= b.x0 ? b : a
    if (rightBox.x0 <= leftBox.x1) return false
    const yStart = Math.max(0, Math.min(leftBox.y0, rightBox.y0) - Math.round(h * 0.04))
    const yEnd = Math.min(h - 1, Math.max(leftBox.y1, rightBox.y1) + Math.round(h * 0.04))
    for (let x = leftBox.x1 + 1; x < rightBox.x0; x += 1) {
      if (isStrictThinRuleLine(x, yStart, x, yEnd, false)) return true
    }
    return false
  }

  // Coerência de enquadramento por linha e por coluna (sem depender de `sectionPath`!):
  // Evita que cabelos/ombros escuros em retratos sobre canvas escuro sejam cortados!
  const aligned: RawBox[] = photoLeaves.map((b) => ({ ...b }))

  // 1) Agrupa painéis geometricamente na mesma linha horizontal e na mesma seção (sem linha vertical divisória entre eles)
  const visitedRow = new Set<number>()
  const sectionGroups: number[][] = []
  for (let i = 0; i < aligned.length; i += 1) {
    if (visitedRow.has(i)) continue
    // Coleta todos os painéis com forte sobreposição vertical na mesma linha
    const rowMembers: number[] = [i]
    for (let j = i + 1; j < aligned.length; j += 1) {
      if (visitedRow.has(j)) continue
      const a = aligned[i]!
      const b = aligned[j]!
      const overlapY = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) + 1)
      const minH = Math.min(a.y1 - a.y0 + 1, b.y1 - b.y0 + 1)
      const maxH = Math.max(a.y1 - a.y0 + 1, b.y1 - b.y0 + 1)
      if (overlapY / Math.max(1, minH) >= 0.58 && maxH / Math.max(1, minH) <= 1.35) {
        rowMembers.push(j)
      }
    }
    rowMembers.sort((ia, ib) => aligned[ia]!.x0 - aligned[ib]!.x0)

    // Quebra a linha em subgrupos (seções) sempre que existir uma linha divisória vertical OU um grande espaçamento (> 9% da largura)
    let currentGroup: number[] = [rowMembers[0]!]
    for (let k = 1; k < rowMembers.length; k += 1) {
      const prevIdx = rowMembers[k - 1]!
      const curIdx = rowMembers[k]!
      const prevBox = aligned[prevIdx]!
      const curBox = aligned[curIdx]!
      const gapX = curBox.x0 - prevBox.x1
      if (hasVerticalRuleBetween(prevBox, curBox) || gapX > w * 0.14) {
        sectionGroups.push(currentGroup)
        currentGroup = [curIdx]
      } else {
        currentGroup.push(curIdx)
      }
    }
    sectionGroups.push(currentGroup)
    for (const idx of rowMembers) visitedRow.add(idx)
  }

  // Unifica topo/base de cada subgrupo da mesma linha ao frame fotográfico real da seção
  sectionGroups.forEach((grp, gIdx) => {
    const groupId = `sec-${gIdx}`
    const minY = Math.min(...grp.map((i) => aligned[i]!.y0))
    const maxY = Math.max(...grp.map((i) => aligned[i]!.y1))
    const maxH = Math.max(...grp.map((i) => aligned[i]!.y1 - aligned[i]!.y0 + 1))
    const canAlignY = grp.length >= 2 && maxY - minY <= maxH * 1.18
    for (const i of grp) {
      aligned[i]!.sectionPath = groupId
      if (canAlignY) {
        aligned[i]!.y0 = minY
        aligned[i]!.y1 = maxY
      }
    }
  })

  // 2) Alinhamento vertical ESTRITO apenas para pilhas de painéis realmente isolados na mesma coluna
  // (ex.: 3 closes verticais empilhados à direita), NUNCA cruzando calhas escuras/claras ou invadindo painéis vizinhos na mesma linha!
  const rowSiblingsCount = new Map<string, number>()
  for (const b of aligned) {
    rowSiblingsCount.set(b.sectionPath, (rowSiblingsCount.get(b.sectionPath) ?? 0) + 1)
  }
  const hasCanvasGutterInSpan = (xFrom: number, xTo: number, y0: number, y1: number): boolean => {
    const lo = Math.min(xFrom, xTo)
    const hi = Math.max(xFrom, xTo)
    const spanH = Math.max(1, y1 - y0 + 1)
    for (let x = lo; x <= hi; x += 1) {
      let bgCnt = 0
      for (let y = y0; y <= y1; y += 1) {
        if (isCanvasLike(x, y, 26)) bgCnt += 1
      }
      if (bgCnt / spanH >= 0.92) return true
    }
    return false
  }
  for (let i = 0; i < aligned.length; i += 1) {
    const a = aligned[i]!
    // Só alinha colunas em pilhas de 1 quadro por linha (como CLOSE - ROSTO), nunca em linhas multi-card com larguras variadas!
    if ((rowSiblingsCount.get(a.sectionPath) ?? 1) > 1) continue
    const aW = a.x1 - a.x0 + 1
    const sameColSiblings = aligned.filter((b) => {
      if ((rowSiblingsCount.get(b.sectionPath) ?? 1) > 1) return false
      const overlapX = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) + 1)
      const bW = b.x1 - b.x0 + 1
      return overlapX / Math.min(aW, bW) >= 0.72 && Math.max(aW, bW) / Math.min(aW, bW) <= 1.25
    })
    if (sameColSiblings.length >= 2) {
      const colMinX = Math.min(...sameColSiblings.map((b) => b.x0))
      const colMaxX = Math.max(...sameColSiblings.map((b) => b.x1))
      if (colMinX < a.x0 && !hasCanvasGutterInSpan(colMinX, a.x0 - 1, a.y0, a.y1)) {
        a.x0 = colMinX
      }
      if (colMaxX > a.x1 && !hasCanvasGutterInSpan(a.x1 + 1, colMaxX, a.y0, a.y1)) {
        a.x1 = colMaxX
      }
    }
  }

  // 3) Aparamento de segurança nas margens externas de cada painel:
  // Só corta quando detecta linha divisória fina OU calha com resíduo de foto vizinha do lado de fora
  // (preserva respiro natural do fundo escuro de retratos em perfil!).
  for (const box of aligned) {
    const bw = box.x1 - box.x0 + 1
    const bh = box.y1 - box.y0 + 1
    if (bw < 24 || bh < 20) continue
    const isColPureBg = (x: number) => {
      let bgCnt = 0
      for (let y = box.y0; y <= box.y1; y += 1) {
        if (isCanvasLike(x, y, 26)) bgCnt += 1
      }
      return bgCnt / bh >= 0.94
    }
    const maxEdgeX = Math.floor(bw * 0.16)
    for (let dx = maxEdgeX; dx >= 1; dx -= 1) {
      const colX = box.x0 + dx
      const isRule = isStrictThinRuleLine(colX, box.y0, colX, box.y1, false)
      const hasOuterContent = !isColPureBg(box.x0) && isColPureBg(colX)
      if (isRule || hasOuterContent) {
        box.x0 = colX + 1
        break
      }
    }
    for (let dx = maxEdgeX; dx >= 1; dx -= 1) {
      const colX = box.x1 - dx
      const isRule = isStrictThinRuleLine(colX, box.y0, colX, box.y1, false)
      const hasOuterContent = !isColPureBg(box.x1) && isColPureBg(colX)
      if (isRule || hasOuterContent) {
        box.x1 = colX - 1
        break
      }
    }
  }

  // Ordena em ordem de leitura natural (coluna principal esquerda -> coluna central -> coluna direita, topo -> base)
  aligned.sort((a, b) => {
    const colBucketA = Math.floor(((a.x0 + a.x1) / 2) / (w * 0.25))
    const colBucketB = Math.floor(((b.x0 + b.x1) / 2) / (w * 0.25))
    if (Math.abs(a.y0 - b.y0) <= h * 0.04) return a.x0 - b.x0
    if (colBucketA !== colBucketB && Math.abs(a.x0 - b.x0) > w * 0.45) {
      return a.x0 - b.x0
    }
    return a.y0 - b.y0 || a.x0 - b.x0
  })

  // Para cada painel, calcula com exatidão `photoBox`, `headerStripBox` e `captionStripBox` sem nunca invadir divisórias vizinhas
  const maxStripH = Math.max(8, Math.round(h * 0.058))
  const panels: DetectedEditorialPanel[] = aligned.map((box, idx) => {
    const insetX = Math.min(2, Math.max(1, Math.round((box.x1 - box.x0) * 0.008)))
    const insetY = Math.min(2, Math.max(1, Math.round((box.y1 - box.y0) * 0.008)))
    const pX0 = Math.min(box.x1 - 4, box.x0 + insetX)
    const pY0 = Math.min(box.y1 - 4, box.y0 + insetY)
    const pX1 = Math.max(pX0 + 4, box.x1 - insetX)
    const pY1 = Math.max(pY0 + 4, box.y1 - insetY)

    // Limite livre ACIMA deste painel (para título de seção)
    let freeTop = Math.max(0, box.y0 - maxStripH)
    for (const other of aligned) {
      if (other === box) continue
      const overlapX = Math.min(box.x1, other.x1) - Math.max(box.x0, other.x0)
      if (overlapX > 4 && other.y1 < box.y0 && other.y1 + 2 > freeTop) {
        freeTop = other.y1 + 2
      }
    }
    for (let y = box.y0 - 2; y >= freeTop; y -= 1) {
      if (isStrictThinRuleLine(box.x0, y, box.x1, y, true)) {
        freeTop = y + 2
        break
      }
    }

    // Limite horizontal livre do cabeçalho (não cruza linha divisória vertical à esquerda nem à direita!)
    let hdrLeft = Math.max(0, box.x0 - Math.round(w * 0.02))
    for (let x = box.x0 - 1; x >= hdrLeft; x -= 1) {
      if (isStrictThinRuleLine(x, freeTop, x, box.y1, false)) {
        hdrLeft = x + 2
        break
      }
    }
    let hdrRight = Math.min(w - 1, box.x1 + 2)
    for (let x = box.x1 + 1; x <= hdrRight; x += 1) {
      if (isStrictThinRuleLine(x, freeTop, x, box.y1, false)) {
        hdrRight = x - 2
        break
      }
    }

    const headerH = box.y0 - 1 - freeTop
    const headerStripBox =
      headerH >= 5 && hdrRight > hdrLeft + 8
        ? normalizeRect(
            {
              x: hdrLeft,
              y: freeTop,
              width: hdrRight - hdrLeft + 1,
              height: headerH,
            },
            w,
            h,
          )
        : null

    // Limite livre ABAIXO deste painel (para a legenda individual)
    let freeBot = Math.min(h - 1, box.y1 + maxStripH)
    for (const other of aligned) {
      if (other === box) continue
      const overlapX = Math.min(box.x1, other.x1) - Math.max(box.x0, other.x0)
      if (overlapX > 4 && other.y0 > box.y1 && other.y0 - 2 < freeBot) {
        freeBot = other.y0 - 2
      }
    }
    for (let y = box.y1 + 2; y <= freeBot; y += 1) {
      if (isStrictThinRuleLine(box.x0, y, box.x1, y, true)) {
        freeBot = y - 2
        break
      }
    }
    const capLeft = Math.max(0, box.x0 - 4)
    const capRight = Math.min(w - 1, box.x1 + 4)
    const captionH = freeBot - (box.y1 + 1)
    const captionStripBox =
      captionH >= 5 && capRight > capLeft + 8
        ? normalizeRect(
            {
              x: capLeft,
              y: box.y1 + 1,
              width: capRight - capLeft + 1,
              height: captionH,
            },
            w,
            h,
          )
        : null

    return {
      index: idx,
      sectionGroupId: box.sectionPath,
      photoBox: normalizeRect(
        { x: pX0, y: pY0, width: pX1 - pX0 + 1, height: pY1 - pY0 + 1 },
        w,
        h,
      ),
      headerStripBox,
      captionStripBox,
      sectionHeaderStripBox: null,
      pixelSampleBox: { x: pX0, y: pY0, width: pX1 - pX0 + 1, height: pY1 - pY0 + 1 },
    }
  })

  // Faixa de título da seção: começa no limite esquerdo livre da seção (até divisória vertical) e vai até a borda direita do grupo!
  const groupIndices = new Map<string, number[]>()
  panels.forEach((p, idx) => {
    const arr = groupIndices.get(p.sectionGroupId) ?? []
    arr.push(idx)
    groupIndices.set(p.sectionGroupId, arr)
  })
  for (const idxs of groupIndices.values()) {
    const firstIdx = idxs.reduce((best, cur) =>
      panels[cur]!.pixelSampleBox.x < panels[best]!.pixelSampleBox.x ? cur : best,
    )
    const first = panels[firstIdx]!
    const groupRight = Math.max(...idxs.map((i) => panels[i]!.pixelSampleBox.x + panels[i]!.pixelSampleBox.width))
    if (first.headerStripBox) {
      const stripPx = denormalizeRect(first.headerStripBox, w, h)
      // Expande à esquerda até a borda da folha ou divisória vertical para não cortar início de títulos como "ROSTO - VISTAS"
      let secLeft = Math.max(0, stripPx.x - Math.round(w * 0.025))
      for (let x = stripPx.x; x >= secLeft; x -= 1) {
        if (isStrictThinRuleLine(x, stripPx.y, x, first.pixelSampleBox.y + first.pixelSampleBox.height, false)) {
          secLeft = x + 2
          break
        }
      }
      // Limita à direita estritamente à largura real do grupo (nunca atravessa divisória vertical para a seção vizinha!)
      const secRight = Math.min(w - 1, groupRight)
      const secBox = normalizeRect(
        { x: secLeft, y: stripPx.y, width: Math.max(stripPx.width, secRight - secLeft), height: stripPx.height },
        w,
        h,
      )
      for (const i of idxs) {
        panels[i]!.sectionHeaderStripBox = secBox
      }
    }
  }

  return {
    isEditorialGrid: true,
    canvas,
    panels,
    warnings,
  }
}

function normalizePtTokens(raw: string | null | undefined): string {
  return String(raw ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[|_•·]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Classifica semanticamente um painel do CharacterSheet a partir do cabeçalho da seção,
 * da legenda abaixo do quadro, da posição relativa e das proporções.
 */
export function classifyCharacterSheetPanel(params: {
  sectionHeaderText?: string | null
  panelHeaderText?: string | null
  captionText?: string | null
  indexInSection: number
  sectionCount: number
  aspectRatio: number
  cropBox: NormalizedSheetCropBox
}): {
  category: CharacterSheetSemanticCategory
  label: string
  sectionLabel: string | null
  confidence: number
} {
  const secRaw = (params.sectionHeaderText || params.panelHeaderText || '').trim()
  const capRaw = (params.captionText || '').trim()
  const sec = normalizePtTokens(secRaw)
  const cap = normalizePtTokens(capRaw)
  const combined = `${sec} ${cap}`.trim()

  const cleanSectionLabel = secRaw
    ? secRaw.replace(/\s+/g, ' ').trim()
    : null

  // 1. Tatuagens (prioridade máxima para preservar localizações anatômicas exatas!)
  if (/pesco.?o|neck/.test(cap) || (/tatuag|tattoo/.test(sec) && /pesco.?o|neck/.test(combined))) {
    return { category: 'tattoo_neck', label: 'Tatuagem — Pescoço', sectionLabel: cleanSectionLabel, confidence: 0.96 }
  }
  if ((/tatuag|tattoo|bra.?o|arm/.test(combined)) && (/direit|right|\bdir\b/.test(cap))) {
    return { category: 'tattoo_right_arm', label: 'Tatuagem — Braço Direito', sectionLabel: cleanSectionLabel, confidence: 0.96 }
  }
  if ((/tatuag|tattoo|bra.?o|arm/.test(combined)) && (/esquerd|esouerd|left|\besq\b/.test(cap))) {
    return { category: 'tattoo_left_arm', label: 'Tatuagem — Braço Esquerdo', sectionLabel: cleanSectionLabel, confidence: 0.96 }
  }
  if (/tatuag|tattoo/.test(sec)) {
    const inferred = params.indexInSection === 0 ? 'tattoo_right_arm' : params.indexInSection === 1 ? 'tattoo_left_arm' : 'tattoo_other'
    return {
      category: inferred,
      label: getSemanticCategoryMeta(inferred).label,
      sectionLabel: cleanSectionLabel,
      confidence: 0.82,
    }
  }

  // 2. Detalhes anatômicos específicos (Olhos, Barba, Pele, Cabelo)
  if (/\bolhos?\b|\beyes?\b/.test(cap)) {
    return { category: 'detail_eyes', label: 'Olhos', sectionLabel: cleanSectionLabel, confidence: 0.97 }
  }
  if (/\bbarba\b|\bbeard\b/.test(cap)) {
    return { category: 'detail_beard', label: 'Barba', sectionLabel: cleanSectionLabel, confidence: 0.97 }
  }
  if (/\bpele\b|\bskin\b/.test(cap)) {
    return { category: 'detail_skin', label: 'Pele / Textura', sectionLabel: cleanSectionLabel, confidence: 0.96 }
  }
  if (/cabelo|hair/.test(sec) || /cabelo|hair/.test(cap)) {
    const sub = /traseir|costas|back/.test(cap)
      ? 'Cabelo — Traseira'
      : /lateral|perfil|side/.test(cap)
        ? 'Cabelo — Lateral'
        : 'Cabelo'
    return { category: 'detail_hair', label: sub, sectionLabel: cleanSectionLabel, confidence: 0.95 }
  }

  // 3. Corpo — Vistas (Frontal, Lateral / 3/4 / Perfil, Traseiro)
  if (/corpo|torso|body/.test(combined)) {
    if (/traseir|costas|back/.test(cap)) {
      return { category: 'body_back', label: 'Corpo — Traseiro', sectionLabel: cleanSectionLabel, confidence: 0.92 }
    }
    if (/perfil|perfila|lateral|side|3\s*\/?\s*4/.test(cap)) {
      const sub = /3\s*\/?\s*4/.test(cap) ? 'Corpo — 3/4' : 'Corpo — Lateral / Perfil'
      return { category: 'body_side', label: sub, sectionLabel: cleanSectionLabel, confidence: 0.94 }
    }
    if (/frontal|front/.test(cap)) {
      return { category: 'body_front', label: 'Corpo — Frontal', sectionLabel: cleanSectionLabel, confidence: 0.95 }
    }
    return { category: 'body_full', label: `Corpo — Vista #${params.indexInSection + 1}`, sectionLabel: cleanSectionLabel, confidence: 0.78 }
  }

  // 4. Close Facial (seção CLOSE - ROSTO ou close explícito)
  if (/close/.test(sec) || /close/.test(cap)) {
    const num = params.sectionCount > 1 ? ` #${params.indexInSection + 1}` : ''
    return { category: 'face_closeup', label: `Close Facial${num}`, sectionLabel: cleanSectionLabel, confidence: 0.93 }
  }

  // 5. Expressões Faciais
  if (/xpress|express/.test(sec) || /sorri|seri|neutr|brav|trist|emoc/.test(cap)) {
    const num = params.sectionCount > 1 ? ` #${params.indexInSection + 1}` : ''
    const suffix = capRaw ? ` — ${capRaw}` : num
    return { category: 'face_expression', label: `Expressão Facial${suffix}`, sectionLabel: cleanSectionLabel, confidence: 0.93 }
  }

  // 6. Rosto — Vistas angulares (Frontal, 3/4 Esquerdo/Direito, Perfil Esquerdo/Direito)
  const has34 = /3\s*\/?\s*4|tres\s+quartos|three\s+quarter/.test(cap)
  const hasPerfil = /perfil|profile/.test(cap)
  const hasLeft = /esquerd|esouerd|left|\besq\b/.test(cap)
  const hasRight = /direit|right|\bdir\b/.test(cap)
  const hasFront = /frontal|front/.test(cap)

  if (hasPerfil && hasLeft) {
    return { category: 'face_profile_left', label: 'Perfil Esquerdo', sectionLabel: cleanSectionLabel, confidence: 0.96 }
  }
  if (hasPerfil && hasRight) {
    return { category: 'face_profile_right', label: 'Perfil Direito', sectionLabel: cleanSectionLabel, confidence: 0.96 }
  }
  if (has34 && hasLeft) {
    return { category: 'face_three_quarter_left', label: 'Rosto 3/4 Esquerdo', sectionLabel: cleanSectionLabel, confidence: 0.96 }
  }
  if (has34 && hasRight) {
    return { category: 'face_three_quarter_right', label: 'Rosto 3/4 Direito', sectionLabel: cleanSectionLabel, confidence: 0.96 }
  }
  if (hasFront) {
    return { category: 'face_front', label: 'Rosto Frontal', sectionLabel: cleanSectionLabel, confidence: 0.96 }
  }

  // Fallback contextual quando a legenda falhou mas temos o título da seção
  if (/rosto|face|head/.test(sec)) {
    const order: CharacterSheetSemanticCategory[] = [
      'face_front',
      'face_three_quarter_left',
      'face_profile_left',
      'face_three_quarter_right',
      'face_profile_right',
    ]
    const guess = order[params.indexInSection] ?? 'face_closeup'
    return { category: guess, label: getSemanticCategoryMeta(guess).label, sectionLabel: cleanSectionLabel, confidence: 0.68 }
  }
  if (/detalh|detail/.test(sec)) {
    const order: CharacterSheetSemanticCategory[] = ['detail_eyes', 'detail_beard', 'detail_skin', 'tattoo_neck']
    const guess = order[params.indexInSection] ?? 'unclassified'
    return { category: guess, label: getSemanticCategoryMeta(guess).label, sectionLabel: cleanSectionLabel, confidence: 0.65 }
  }

  return {
    category: 'unclassified',
    label: capRaw || `Região #${params.indexInSection + 1}`,
    sectionLabel: cleanSectionLabel,
    confidence: 0.4,
  }
}

/**
 * Portão determinístico obrigatório de validação pré-geração para qualquer recorte extraído:
 * - Rejeita recortes que englobam a prancha inteira em layouts multipainel.
 * - Rejeita recortes contaminados por múltiplos painéis (calha/divisória interna).
 * - Rejeita recortes com faixa de legenda ou cabeçalho de texto vazando no topo/base.
 * - Rejeita recortes minúsculos ou vazios/uniformes.
 */
export function validateCharacterSheetCropPixels(
  rgb: Uint8Array,
  sampleW: number,
  sampleH: number,
  origW: number,
  origH: number,
  cropBox: NormalizedSheetCropBox,
  canvas: CanvasBackgroundProfile,
  options?: { isMultiPanelSheet?: boolean },
): CropValidationResult {
  const notes: string[] = []
  const areaFraction = cropBox.width * cropBox.height
  const origRect = denormalizeRect(cropBox, origW, origH)
  const sRect = denormalizeRect(cropBox, sampleW, sampleH)

  let rejected = false
  let warning = false

  // 1. Dimensão mínima útil
  if (origRect.width < 48 || origRect.height < 48) {
    rejected = true
    notes.push(`CROP_TOO_SMALL: Dimensão insuficiente (${origRect.width}×${origRect.height}px).`)
  }

  // 2. Proibido entregar a prancha inteira como se fosse um recorte individual em layouts multipainel
  if (options?.isMultiPanelSheet && areaFraction > 0.72) {
    rejected = true
    notes.push(
      `CROP_COVERS_ENTIRE_SHEET: Recorte cobre ${(areaFraction * 100).toFixed(0)}% da prancha multipainel.`,
    )
  }

  // 3. Variância interna de cor/luminância (descarta caixas vazias/lisas)
  let sum = 0
  let cnt = 0
  for (let y = sRect.y; y < sRect.y + sRect.height; y += 1) {
    for (let x = sRect.x; x < sRect.x + sRect.width; x += 1) {
      sum += lumaAt(rgb, (y * sampleW + x) * 3)
      cnt += 1
    }
  }
  const mean = cnt > 0 ? sum / cnt : 0
  let vSum = 0
  for (let y = sRect.y; y < sRect.y + sRect.height; y += 1) {
    for (let x = sRect.x; x < sRect.x + sRect.width; x += 1) {
      const dl = lumaAt(rgb, (y * sampleW + x) * 3) - mean
      vSum += dl * dl
    }
  }
  const colorStdDev = cnt > 0 ? Math.sqrt(vSum / cnt) : 0
  if (colorStdDev < 8) {
    rejected = true
    notes.push('CROP_EMPTY_OR_UNIFORM: Região quase vazia ou sem conteúdo visual relevante.')
  }

  // 4. Verifica calha/divisória interna dividindo múltiplos painéis dentro de um mesmo recorte!
  const bg = canvas.rgb
  const isBg = (x: number, y: number) => rgbDist(rgb, (y * sampleW + x) * 3, bg) < 28
  let internalGutterDetected = false

  if (options?.isMultiPanelSheet && sRect.width >= 24 && sRect.height >= 24) {
    // Checa calha vertical interna no intervalo [5%..95%] para bloquear vazamento de painéis vizinhos ou divisórias!
    const xStart = sRect.x + Math.floor(sRect.width * 0.05)
    const xEnd = sRect.x + Math.floor(sRect.width * 0.95)
    let vStreak = 0
    for (let x = xStart; x <= xEnd; x += 1) {
      let bgCnt = 0
      for (let y = sRect.y; y < sRect.y + sRect.height; y += 1) {
        if (isBg(x, y)) bgCnt += 1
      }
      if (bgCnt / sRect.height >= 0.94) {
        vStreak += 1
        if (vStreak >= 2) {
          internalGutterDetected = true
          break
        }
      } else {
        vStreak = 0
      }
    }

    // Checa calha horizontal interna no intervalo [5%..95%]
    if (!internalGutterDetected) {
      const yStart = sRect.y + Math.floor(sRect.height * 0.05)
      const yEnd = sRect.y + Math.floor(sRect.height * 0.95)
      let hStreak = 0
      for (let y = yStart; y <= yEnd; y += 1) {
        let bgCnt = 0
        for (let x = sRect.x; x < sRect.x + sRect.width; x += 1) {
          if (isBg(x, y)) bgCnt += 1
        }
        if (bgCnt / sRect.width >= 0.94) {
          hStreak += 1
          if (hStreak >= 2) {
            internalGutterDetected = true
            break
          }
        } else {
          hStreak = 0
        }
      }
    }
  }

  if (internalGutterDetected) {
    rejected = true
    notes.push(
      'CROP_CONTAINS_MULTIPLE_PANELS: Detectada divisória/calha interna separando múltiplos quadros no mesmo recorte.',
    )
  }

  // 5. Verifica vazamento de legenda/cabeçalho nas faixas superior ou inferior (top/bottom 10%)
  let captionBleedDetected = false
  if (options?.isMultiPanelSheet && sRect.height >= 30 && sRect.width >= 20) {
    const checkTextBand = (bandY0: number, bandY1: number): boolean => {
      let pureCanvasRows = 0
      let textLikeRows = 0
      const totalRows = Math.max(1, bandY1 - bandY0 + 1)
      for (let y = bandY0; y <= bandY1; y += 1) {
        let bgPx = 0
        let highContrastPx = 0
        for (let x = sRect.x; x < sRect.x + sRect.width; x += 1) {
          if (isBg(x, y)) bgPx += 1
          else {
            const l = lumaAt(rgb, (y * sampleW + x) * 3)
            if (Math.abs(l - canvas.luma) > 95) highContrastPx += 1
          }
        }
        const bgFrac = bgPx / sRect.width
        const hcFrac = highContrastPx / sRect.width
        if (bgFrac >= 0.95) pureCanvasRows += 1
        else if (bgFrac >= 0.65 && hcFrac >= 0.04 && hcFrac <= 0.35) textLikeRows += 1
      }
      return pureCanvasRows >= 2 && textLikeRows >= 2 && pureCanvasRows + textLikeRows >= totalRows * 0.7
    }

    const bandH = Math.max(5, Math.floor(sRect.height * 0.12))
    if (
      checkTextBand(sRect.y, Math.min(sampleH - 1, sRect.y + bandH - 1)) ||
      checkTextBand(Math.max(0, sRect.y + sRect.height - bandH), sRect.y + sRect.height - 1)
    ) {
      captionBleedDetected = true
      rejected = true
      notes.push('CROP_CONTAINS_CAPTION_OR_HEADER: Detectada faixa de legenda ou título dentro do recorte.')
    }
  }

  // 6. Mede margem vazia residual nas 4 bordas
  let topMargin = 0
  let botMargin = 0
  for (let y = sRect.y; y < sRect.y + sRect.height; y += 1) {
    let bgCnt = 0
    for (let x = sRect.x; x < sRect.x + sRect.width; x += 1) if (isBg(x, y)) bgCnt += 1
    if (bgCnt / sRect.width >= 0.96) topMargin += 1
    else break
  }
  for (let y = sRect.y + sRect.height - 1; y >= sRect.y; y -= 1) {
    let bgCnt = 0
    for (let x = sRect.x; x < sRect.x + sRect.width; x += 1) if (isBg(x, y)) bgCnt += 1
    if (bgCnt / sRect.width >= 0.96) botMargin += 1
    else break
  }
  const borderMarginFraction = (topMargin + botMargin) / Math.max(1, sRect.height)
  if (!rejected && borderMarginFraction > 0.16) {
    warning = true
    notes.push('Recorte possui margem de fundo acima de 16%; recomenda-se revisar ou ajustar manualmente.')
  }

  return {
    status: rejected ? 'rejected' : warning ? 'warning' : 'validated',
    notes,
    metrics: {
      areaFraction: Number(areaFraction.toFixed(4)),
      internalGutterDetected,
      captionBleedDetected,
      colorStdDev: Number(colorStdDev.toFixed(2)),
      borderMarginFraction: Number(borderMarginFraction.toFixed(4)),
    },
  }
}
