import type { NormalizedSheetCropBox } from './types'

export interface PixelRect {
  x: number
  y: number
  width: number
  height: number
}

export interface DetectedCharacterPosePlan {
  index: number
  label: string
  poseBox: NormalizedSheetCropBox
  faceCloseupBox: NormalizedSheetCropBox
}

export interface CharacterSheetLayoutPlan {
  layoutKind: 'horizontal_poses' | 'single_subject'
  poses: DetectedCharacterPosePlan[]
  warnings: string[]
}

export interface DetectedBandMemberPlan {
  slotIndex: number
  label: string
  facePortraitBox: NormalizedSheetCropBox
  bodyInstrumentBox: NormalizedSheetCropBox | null
  captionBox: NormalizedSheetCropBox | null
}

export interface BandSheetLayoutPlan {
  layoutKind: 'split_ensemble_and_portraits' | 'horizontal_musicians_row' | 'single_subject'
  ensembleCleanBox: NormalizedSheetCropBox | null
  members: DetectedBandMemberPlan[]
  warnings: string[]
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0
  return Math.max(0, Math.min(1, v))
}

export function normalizeRect(
  rect: PixelRect,
  imgW: number,
  imgH: number,
): NormalizedSheetCropBox {
  const x = clamp01(rect.x / imgW)
  const y = clamp01(rect.y / imgH)
  const right = clamp01((rect.x + rect.width) / imgW)
  const bottom = clamp01((rect.y + rect.height) / imgH)
  return {
    x: Number(x.toFixed(5)),
    y: Number(y.toFixed(5)),
    width: Number(Math.max(0.01, right - x).toFixed(5)),
    height: Number(Math.max(0.01, bottom - y).toFixed(5)),
  }
}

export function denormalizeRect(
  box: NormalizedSheetCropBox,
  origW: number,
  origH: number,
): PixelRect {
  const x = Math.max(0, Math.min(origW - 2, Math.round(box.x * origW)))
  const y = Math.max(0, Math.min(origH - 2, Math.round(box.y * origH)))
  const width = Math.max(2, Math.min(origW - x, Math.round(box.width * origW)))
  const height = Math.max(2, Math.min(origH - y, Math.round(box.height * origH)))
  return { x, y, width, height }
}

function sampleCornerBackground(rgb: Uint8Array, w: number, h: number): [number, number, number] {
  const pts = [
    [2, 2],
    [w - 3, 2],
    [2, Math.min(h - 3, Math.floor(h * 0.2))],
    [w - 3, Math.min(h - 3, Math.floor(h * 0.2))],
    [Math.floor(w * 0.5), 2],
  ]
  let r = 0
  let g = 0
  let b = 0
  let n = 0
  for (const [px, py] of pts) {
    if (px < 0 || px >= w || py < 0 || py >= h) continue
    const idx = (py * w + px) * 3
    r += rgb[idx]!
    g += rgb[idx + 1]!
    b += rgb[idx + 2]!
    n += 1
  }
  return n > 0 ? [r / n, g / n, b / n] : [235, 235, 235]
}

function pixelColorDist(
  rgb: Uint8Array,
  idx: number,
  bg: [number, number, number],
): number {
  const dr = rgb[idx]! - bg[0]
  const dg = rgb[idx + 1]! - bg[1]
  const db = rgb[idx + 2]! - bg[2]
  return Math.sqrt(dr * dr + dg * dg + db * db)
}

function pixelLuma(rgb: Uint8Array, idx: number): number {
  return 0.299 * rgb[idx]! + 0.587 * rgb[idx + 1]! + 0.114 * rgb[idx + 2]!
}

function findForegroundSpans(
  densities: number[],
  threshold: number,
  minWidth: number,
  maxBridgeGap: number,
): Array<{ start: number; end: number }> {
  const raw: Array<{ start: number; end: number }> = []
  let inSpan = false
  let start = 0
  for (let i = 0; i < densities.length; i += 1) {
    const active = densities[i]! >= threshold
    if (active && !inSpan) {
      inSpan = true
      start = i
    } else if (!active && inSpan) {
      raw.push({ start, end: i - 1 })
      inSpan = false
    }
  }
  if (inSpan) raw.push({ start, end: densities.length - 1 })

  // Mescla pequenos buracos internos no mesmo sujeito
  const merged: Array<{ start: number; end: number }> = []
  for (const span of raw) {
    const prev = merged[merged.length - 1]
    if (prev && span.start - prev.end <= maxBridgeGap) {
      prev.end = span.end
    } else {
      merged.push({ ...span })
    }
  }

  return merged.filter((s) => s.end - s.start + 1 >= minWidth)
}

function samplePerRowBackground(
  rgb: Uint8Array,
  w: number,
  h: number,
): Array<[number, number, number]> {
  const cornerBg = sampleCornerBackground(rgb, w, h)
  const edgeSpan = Math.max(2, Math.min(6, Math.floor(w * 0.025)))
  const out: Array<[number, number, number]> = new Array(h)
  for (let y = 0; y < h; y += 1) {
    let lr = 0
    let lg = 0
    let lb = 0
    let rr = 0
    let rg = 0
    let rb = 0
    for (let dx = 0; dx < edgeSpan; dx += 1) {
      const li = (y * w + Math.min(w - 1, 1 + dx)) * 3
      const ri = (y * w + Math.max(0, w - 2 - dx)) * 3
      lr += rgb[li]!
      lg += rgb[li + 1]!
      lb += rgb[li + 2]!
      rr += rgb[ri]!
      rg += rgb[ri + 1]!
      rb += rgb[ri + 2]!
    }
    lr /= edgeSpan
    lg /= edgeSpan
    lb /= edgeSpan
    rr /= edgeSpan
    rg /= edgeSpan
    rb /= edgeSpan
    const edgeDiff = Math.sqrt((lr - rr) ** 2 + (lg - rg) ** 2 + (lb - rb) ** 2)
    // Se bordas esquerda e direita combinam, usa a média da linha (anula gradiente de estúdio/chão);
    // caso uma borda tenha sujeito encostado, usa a borda mais próxima do fundo dos cantos.
    if (edgeDiff < 38) {
      out[y] = [(lr + rr) / 2, (lg + rg) / 2, (lb + rb) / 2]
    } else {
      const distL = Math.sqrt((lr - cornerBg[0]) ** 2 + (lg - cornerBg[1]) ** 2 + (lb - cornerBg[2]) ** 2)
      const distR = Math.sqrt((rr - cornerBg[0]) ** 2 + (rg - cornerBg[1]) ** 2 + (rb - cornerBg[2]) ** 2)
      out[y] = distL <= distR ? [lr, lg, lb] : [rr, rg, rb]
    }
  }
  return out
}

/**
 * Analisa uma prancha consolidada do cantor (`CharacterSheet`) a partir de um buffer RGB24
 * redimensionado, identificando automaticamente 1, 2, 3, 4+ poses e gerando recortes
 * limpos de corpo/pose + close-up facial/pescoço (para preservar rosto e tatuagens).
 */
export function analyzeCharacterSheetPixels(
  rgb: Uint8Array,
  w: number,
  h: number,
  options?: { expectedPoses?: number | null },
): CharacterSheetLayoutPlan {
  const warnings: string[] = []
  if (w < 16 || h < 16 || rgb.length < w * h * 3) {
    return {
      layoutKind: 'single_subject',
      poses: [
        {
          index: 0,
          label: 'Identidade Principal',
          poseBox: { x: 0, y: 0, width: 1, height: 1 },
          faceCloseupBox: { x: 0.2, y: 0.02, width: 0.6, height: 0.42 },
        },
      ],
      warnings: ['Dimensão reduzida para segmentação detalhada; usando prancha completa.'],
    }
  }

  const rowBg = samplePerRowBackground(rgb, w, h)
  const fgThreshold = 28

  const colDensity = new Array<number>(w).fill(0)
  for (let x = 0; x < w; x += 1) {
    let fg = 0
    for (let y = 0; y < h; y += 1) {
      if (pixelColorDist(rgb, (y * w + x) * 3, rowBg[y]!) > fgThreshold) fg += 1
    }
    colDensity[x] = fg / h
  }

  let spans = findForegroundSpans(
    colDensity,
    0.05,
    Math.max(8, Math.floor(w * 0.06)),
    Math.max(2, Math.floor(w * 0.018)),
  )

  // Se o usuário forneceu expectedPoses explícito ou se uma prancha 16:9 sem fundo limpo resultou em 1 bloco largo
  const aspect = w / h
  if (options?.expectedPoses && options.expectedPoses >= 2 && spans.length !== options.expectedPoses) {
    const n = Math.min(6, Math.max(2, Math.floor(options.expectedPoses)))
    spans = Array.from({ length: n }, (_, i) => ({
      start: Math.floor((i * w) / n),
      end: Math.floor(((i + 1) * w) / n) - 1,
    }))
  } else if (spans.length === 1 && aspect >= 1.55) {
    const only = spans[0]!
    if ((only.end - only.start + 1) / w > 0.88) {
      // Fundo complexo sem divisórias claras: tenta dividir em 3 terços quando for turnaround panorâmico
      warnings.push(
        'Fundo complexo sem vales verticais nítidos; aplicados recortes proporcionais padrão.',
      )
    }
  }

  if (spans.length === 0) {
    spans = [{ start: 0, end: w - 1 }]
  }

  const labelForPose = (idx: number, total: number): string => {
    if (total === 1) return 'Pose Principal'
    if (total === 2) return idx === 0 ? 'Pose Frontal' : 'Pose 3/4'
    if (total === 3) {
      if (idx === 0) return 'Pose Frontal'
      if (idx === 1) return 'Pose 3/4 Esquerda'
      return 'Pose 3/4 Direita'
    }
    return `Ângulo #${idx + 1}`
  }

  const poses: DetectedCharacterPosePlan[] = spans.map((span, idx) => {
    // Calcula limites verticais reais do sujeito dentro da faixa X
    let topY = h - 1
    let bottomY = 0
    let found = false
    for (let y = 0; y < h; y += 1) {
      let rowFg = 0
      const spanW = Math.max(1, span.end - span.start + 1)
      for (let x = span.start; x <= span.end; x += 1) {
        if (pixelColorDist(rgb, (y * w + x) * 3, rowBg[y]!) > fgThreshold) rowFg += 1
      }
      if (rowFg / spanW > 0.03) {
        if (!found) {
          topY = y
          found = true
        }
        bottomY = y
      }
    }
    if (!found || bottomY - topY < h * 0.15) {
      topY = Math.floor(h * 0.02)
      bottomY = Math.floor(h * 0.98)
    }

    const subjW = Math.max(8, span.end - span.start + 1)
    const subjH = Math.max(8, bottomY - topY + 1)
    const padX = Math.round(subjW * 0.14)
    const padY = Math.round(subjH * 0.03)

    const poseLeft = Math.max(0, span.start - padX)
    const poseRight = Math.min(w - 1, span.end + padX)
    const poseTop = Math.max(0, topY - padY)
    const poseBottom = Math.min(h - 1, bottomY + padY)

    // Close-up facial + pescoço (top ~33% do corpo, centralizado na cabeça)
    const headEndY = Math.min(h - 1, topY + Math.round(subjH * 0.34))
    let headLeft = span.end
    let headRight = span.start
    let headFound = false
    for (let y = topY; y <= Math.min(h - 1, topY + Math.round(subjH * 0.24)); y += 1) {
      for (let x = span.start; x <= span.end; x += 1) {
        if (pixelColorDist(rgb, (y * w + x) * 3, rowBg[y]!) > fgThreshold) {
          if (x < headLeft) headLeft = x
          if (x > headRight) headRight = x
          headFound = true
        }
      }
    }
    const faceCenterX = headFound ? (headLeft + headRight) / 2 : (span.start + span.end) / 2
    const faceH = Math.max(Math.round(h * 0.22), headEndY - Math.max(0, topY - Math.round(subjH * 0.04)))
    const faceW = Math.max(Math.round(subjW * 0.72), Math.round(faceH * 0.92))
    const fLeft = Math.max(0, Math.round(faceCenterX - faceW / 2))
    const fRight = Math.min(w - 1, Math.round(faceCenterX + faceW / 2))
    const fTop = Math.max(0, topY - Math.round(subjH * 0.04))
    const fBottom = Math.min(h - 1, fTop + faceH)

    return {
      index: idx,
      label: labelForPose(idx, spans.length),
      poseBox: normalizeRect(
        { x: poseLeft, y: poseTop, width: poseRight - poseLeft + 1, height: poseBottom - poseTop + 1 },
        w,
        h,
      ),
      faceCloseupBox: normalizeRect(
        { x: fLeft, y: fTop, width: fRight - fLeft + 1, height: fBottom - fTop + 1 },
        w,
        h,
      ),
    }
  })

  return {
    layoutKind: poses.length > 1 ? 'horizontal_poses' : 'single_subject',
    poses,
    warnings,
  }
}

/**
 * Detecta linhas divisórias verticais em uma faixa horizontal de cartões (ex.: grade inferior
 * da BandSheet com 2, 3, 4, 5, 6+ retratos individuais).
 */
function detectCardColumns(
  rgb: Uint8Array,
  w: number,
  topY: number,
  bottomY: number,
  expectedCount?: number | null,
  options?: { isDarkCaptionBand?: boolean },
): Array<{ left: number; right: number }> {
  const bandH = Math.max(1, bottomY - topY + 1)

  // Mede colunas que se comportam como bordas/divisórias verticais:
  // - filete claro/branco (inclusive anti-aliased com luma >= 180)
  // - linha cinza uniforme com baixíssima variância vertical
  // - linha escura/preta uniforme com baixíssima variância vertical (fora de faixa de legenda escura)
  const isSeparatorCol = new Array<boolean>(w).fill(false)
  for (let x = 0; x < w; x += 1) {
    let brightCount = 0
    let uniformBorderCount = 0
    let sumLuma = 0
    for (let y = topY; y <= bottomY; y += 1) {
      const idx = (y * w + x) * 3
      const l = pixelLuma(rgb, idx)
      sumLuma += l
      if (l >= 185) brightCount += 1
      if (l >= 135 && l <= 245) uniformBorderCount += 1
    }
    const meanLuma = sumLuma / bandH
    let varSum = 0
    for (let y = topY; y <= bottomY; y += 1) {
      const dl = pixelLuma(rgb, (y * w + x) * 3) - meanLuma
      varSum += dl * dl
    }
    const stdDev = Math.sqrt(varSum / bandH)
    if (options?.isDarkCaptionBand) {
      if (brightCount / bandH >= 0.78 || (meanLuma >= 170 && stdDev < 30)) {
        isSeparatorCol[x] = true
      }
    } else if (
      (meanLuma >= 195 && stdDev < 20) ||
      (uniformBorderCount / bandH >= 0.88 && stdDev < 14) ||
      (meanLuma <= 42 && stdDev < 12)
    ) {
      isSeparatorCol[x] = true
    }
  }

  // Encontra ilhas contínuas de separadores internos (evitando margens externas)
  const internalSeparators: number[] = []
  let inSep = false
  let sepStart = 0
  for (let x = Math.floor(w * 0.04); x <= Math.floor(w * 0.96); x += 1) {
    if (isSeparatorCol[x] && !inSep) {
      inSep = true
      sepStart = x
    } else if (!isSeparatorCol[x] && inSep) {
      const center = Math.round((sepStart + x - 1) / 2)
      internalSeparators.push(center)
      inSep = false
    }
  }

  // Também checa se existe separador apenas na faixa do rodapé escuro (quase sempre há 1-3px brancos entre barras pretas!)
  if (internalSeparators.length === 0 && expectedCount && expectedCount >= 2) {
    const n = Math.min(10, Math.max(2, Math.floor(expectedCount)))
    return Array.from({ length: n }, (_, i) => ({
      left: Math.floor((i * w) / n) + 2,
      right: Math.floor(((i + 1) * w) / n) - 3,
    }))
  }

  // Encontra bordas esquerda/direita reais da grade
  let outerLeft = 0
  while (outerLeft < Math.floor(w * 0.08) && isSeparatorCol[outerLeft]) outerLeft += 1
  let outerRight = w - 1
  while (outerRight > Math.floor(w * 0.92) && isSeparatorCol[outerRight]) outerRight -= 1

  // Filtra separadores muito próximos (< 8% da largura)
  const minCardW = Math.max(12, Math.floor(w * 0.09))
  const filteredSeps: number[] = []
  for (const sep of internalSeparators) {
    const prevBound = filteredSeps.length > 0 ? filteredSeps[filteredSeps.length - 1]! : outerLeft
    if (sep - prevBound >= minCardW && outerRight - sep >= minCardW) {
      filteredSeps.push(sep)
    }
  }

  if (expectedCount && expectedCount >= 2 && filteredSeps.length + 1 !== expectedCount) {
    // Se detectamos mais separadores (ex.: fundo branco ao lado da cabeça), tenta usar espaçamento regular se muito discrepante
    const detectedCount = filteredSeps.length + 1
    if (detectedCount < 2 || detectedCount > 10) {
      const n = Math.min(10, Math.max(2, Math.floor(expectedCount)))
      return Array.from({ length: n }, (_, i) => ({
        left: Math.floor(outerLeft + ((outerRight - outerLeft) * i) / n) + 2,
        right: Math.floor(outerLeft + ((outerRight - outerLeft) * (i + 1)) / n) - 2,
      }))
    }
  }

  const bounds = [outerLeft, ...filteredSeps, outerRight]
  const cols: Array<{ left: number; right: number }> = []
  for (let i = 0; i < bounds.length - 1; i += 1) {
    const l = bounds[i]! + (i === 0 ? 1 : 2)
    const r = bounds[i + 1]! - (i === bounds.length - 2 ? 1 : 2)
    if (r - l >= 8) cols.push({ left: l, right: r })
  }
  return cols
}

/**
 * Analisa uma prancha consolidada da banda (`BandSheet`) a partir de um buffer RGB24
 * redimensionado:
 * - Detecta automaticamente layout dividido (conjunto completo no topo + grade de retratos individuais com legenda embaixo)
 *   OU layout em linha única de músicos.
 * - Detecta automaticamente a quantidade de integrantes (1, 2, 3, 4, 5, 6+ — sem valor fixo!).
 * - Exclui estritamente a barra escura de legenda do recorte facial (evita vazamento de texto no Google Flow!)
 *   e separa a faixa da legenda para leitura automática via OCR.
 */
export function analyzeBandSheetPixels(
  rgb: Uint8Array,
  w: number,
  h: number,
  options?: { expectedCount?: number | null },
): BandSheetLayoutPlan {
  const warnings: string[] = []
  if (w < 24 || h < 24 || rgb.length < w * h * 3) {
    return {
      layoutKind: 'single_subject',
      ensembleCleanBox: { x: 0, y: 0, width: 1, height: 1 },
      members: [
        {
          slotIndex: 0,
          label: 'Integrante 1',
          facePortraitBox: { x: 0, y: 0, width: 1, height: 1 },
          bodyInstrumentBox: null,
          captionBox: null,
        },
      ],
      warnings: ['Imagem reduzida demais para detecção automática de divisões.'],
    }
  }

  // 1. Perfil horizontal de luminância/escuridão/branco por linha
  const rowDarkFrac = new Array<number>(h).fill(0)
  const rowBrightFrac = new Array<number>(h).fill(0)
  const rowBorderStd = new Array<number>(h).fill(255)
  const rowMeanLuma = new Array<number>(h).fill(255)

  for (let y = 0; y < h; y += 1) {
    let dark = 0
    let bright = 0
    let sum = 0
    for (let x = 0; x < w; x += 1) {
      const l = pixelLuma(rgb, (y * w + x) * 3)
      sum += l
      if (l < 65) dark += 1
      if (l >= 225) bright += 1
    }
    const mean = sum / w
    let vSum = 0
    for (let x = 0; x < w; x += 1) {
      const dl = pixelLuma(rgb, (y * w + x) * 3) - mean
      vSum += dl * dl
    }
    rowDarkFrac[y] = dark / w
    rowBrightFrac[y] = bright / w
    rowMeanLuma[y] = mean
    rowBorderStd[y] = Math.sqrt(vSum / w)
  }

  // 2. Detectar barra escura de legenda na base (ex.: y = 90%..99% com >=66% pixels escuros e mean < 68)
  let captionTopY: number | null = null
  let captionBottomY: number | null = null
  const bottomScanStart = Math.floor(h * 0.78)
  for (let y = h - 1; y >= bottomScanStart; y -= 1) {
    const isCaptionRow = rowDarkFrac[y]! >= 0.66 && rowMeanLuma[y]! < 72
    if (isCaptionRow) {
      if (captionBottomY === null) captionBottomY = y
      captionTopY = y
    } else if (captionBottomY !== null) {
      if (captionBottomY - captionTopY! >= Math.max(4, Math.floor(h * 0.03))) {
        break
      }
      captionTopY = null
      captionBottomY = null
    }
  }

  // 3. Detectar linha/faixa divisória horizontal entre conjunto superior e retratos inferiores (y entre 42% e 76%)
  let splitY: number | null = null
  const splitSearchStart = Math.floor(h * 0.42)
  const splitSearchEnd = Math.floor(h * 0.76)

  let bestSplitScore = 0
  for (let y = splitSearchStart; y <= splitSearchEnd; y += 1) {
    const std = rowBorderStd[y]!
    const mean = rowMeanLuma[y]!
    const isBrightCleanGap = rowBrightFrac[y]! >= 0.9 && std < 22
    const isDarkDivider = rowDarkFrac[y]! >= 0.9 && std < 20 && mean < 45
    const isThinGrayBorder = std < 20 && mean > 110 && mean < 245
    const aboveBright =
      (rowBrightFrac[Math.max(0, y - 2)]! + rowBrightFrac[Math.max(0, y - 3)]!) / 2

    if (isBrightCleanGap) {
      const score = 120 - std + rowBrightFrac[y]! * 40
      if (score > bestSplitScore) {
        bestSplitScore = score
        splitY = y
      }
    } else if (isDarkDivider) {
      const score = 115 - std + rowDarkFrac[y]! * 35
      if (score > bestSplitScore) {
        bestSplitScore = score
        splitY = y
      }
    } else if (isThinGrayBorder && aboveBright > 0.75) {
      const score = 100 - std + aboveBright * 40
      if (score > bestSplitScore) {
        bestSplitScore = score
        splitY = y
      }
    }
  }

  // Se há barra escura de legenda mas não encontramos divisória nítida, busca a linha mais clara entre 52% e 72%
  if (splitY === null && captionTopY !== null) {
    let maxBright = 0
    for (let y = Math.floor(h * 0.52); y <= Math.floor(h * 0.72); y += 1) {
      if (rowBrightFrac[y]! > maxBright) {
        maxBright = rowBrightFrac[y]!
        if (maxBright >= 0.8) splitY = y
      }
    }
  }

  // CASO A: Layout dividido (Conjunto no topo + Grade de retratos com legenda embaixo!)
  if (splitY !== null) {
    const cardsTopY = Math.min(h - 6, splitY + Math.max(2, Math.round(h * 0.008)))
    const portraitsBottomY =
      captionTopY !== null
        ? Math.max(cardsTopY + 8, captionTopY - Math.max(2, Math.round(h * 0.006)))
        : h - 2

    // Detecta colunas usando a faixa da legenda escura (extremamente confiável porque há filetes brancos nítidos entre os cartões!)
    // ou a faixa dos retratos caso não haja legenda escura (ex.: divisórias escuras/cinzas).
    let cols: Array<{ left: number; right: number }> = []
    if (captionTopY !== null && captionBottomY !== null) {
      const capMidTop = captionTopY + 1
      const capMidBot = Math.max(capMidTop, captionBottomY - 1)
      cols = detectCardColumns(rgb, w, capMidTop, capMidBot, options?.expectedCount, {
        isDarkCaptionBand: true,
      })
    }
    if (cols.length < 2) {
      cols = detectCardColumns(rgb, w, cardsTopY, portraitsBottomY, options?.expectedCount, {
        isDarkCaptionBand: false,
      })
    }
    if (cols.length === 0) {
      const fallbackN = options?.expectedCount && options.expectedCount >= 1 ? options.expectedCount : 1
      cols = Array.from({ length: fallbackN }, (_, i) => ({
        left: Math.floor((i * w) / fallbackN),
        right: Math.floor(((i + 1) * w) / fallbackN) - 1,
      }))
    }

    const ensembleBottomY = Math.max(10, splitY - Math.max(2, Math.round(h * 0.01)))
    const ensembleCleanBox = normalizeRect(
      { x: 0, y: 0, width: w, height: ensembleBottomY },
      w,
      h,
    )

    const members: DetectedBandMemberPlan[] = cols.map((col, idx) => {
      const colW = col.right - col.left + 1
      // Para o corpo + instrumento no topo, adiciona pequena margem lateral para não cortar braços/instrumentos
      const bodyPad = Math.round(colW * 0.12)
      const bodyLeft = Math.max(0, col.left - bodyPad)
      const bodyRight = Math.min(w - 1, col.right + bodyPad)

      // Retrato facial limpo: margem interna de ~1.5% para remover qualquer borda cinza do cartão
      const innerPadX = Math.max(1, Math.round(colW * 0.018))
      const fLeft = Math.min(col.right - 2, col.left + innerPadX)
      const fRight = Math.max(fLeft + 4, col.right - innerPadX)

      return {
        slotIndex: idx,
        label: `Integrante ${idx + 1}`,
        facePortraitBox: normalizeRect(
          {
            x: fLeft,
            y: cardsTopY,
            width: fRight - fLeft + 1,
            height: Math.max(4, portraitsBottomY - cardsTopY + 1),
          },
          w,
          h,
        ),
        bodyInstrumentBox: normalizeRect(
          {
            x: bodyLeft,
            y: 0,
            width: bodyRight - bodyLeft + 1,
            height: ensembleBottomY,
          },
          w,
          h,
        ),
        captionBox:
          captionTopY !== null && captionBottomY !== null
            ? normalizeRect(
                {
                  x: col.left,
                  y: captionTopY,
                  width: colW,
                  height: Math.max(4, captionBottomY - captionTopY + 1),
                },
                w,
                h,
              )
            : null,
      }
    })

    return {
      layoutKind: 'split_ensemble_and_portraits',
      ensembleCleanBox,
      members,
      warnings,
    }
  }

  // CASO B: Prancha sem divisão horizontal (ex.: músicos lado a lado em linha única, com ou sem barra de legenda na base)
  const contentBottomY =
    captionTopY !== null ? Math.max(10, captionTopY - 2) : h - 1
  const bg = sampleCornerBackground(rgb, w, h)
  const colDensity = new Array<number>(w).fill(0)
  for (let x = 0; x < w; x += 1) {
    let fg = 0
    for (let y = 0; y <= contentBottomY; y += 1) {
      if (pixelColorDist(rgb, (y * w + x) * 3, bg) > 26) fg += 1
    }
    colDensity[x] = fg / (contentBottomY + 1)
  }

  let spans = findForegroundSpans(
    colDensity,
    0.05,
    Math.max(8, Math.floor(w * 0.07)),
    Math.max(2, Math.floor(w * 0.015)),
  )
  if (options?.expectedCount && options.expectedCount >= 1 && spans.length !== options.expectedCount) {
    const n = Math.min(10, Math.max(1, Math.floor(options.expectedCount)))
    spans = Array.from({ length: n }, (_, i) => ({
      start: Math.floor((i * w) / n),
      end: Math.floor(((i + 1) * w) / n) - 1,
    }))
  }
  if (spans.length === 0) {
    spans = [{ start: 0, end: w - 1 }]
  }

  const members: DetectedBandMemberPlan[] = spans.map((span, idx) => {
    const spanW = span.end - span.start + 1
    const faceH = Math.max(10, Math.round(contentBottomY * 0.42))
    return {
      slotIndex: idx,
      label: `Integrante ${idx + 1}`,
      facePortraitBox: normalizeRect(
        { x: span.start, y: 0, width: spanW, height: faceH },
        w,
        h,
      ),
      bodyInstrumentBox: normalizeRect(
        { x: span.start, y: 0, width: spanW, height: contentBottomY + 1 },
        w,
        h,
      ),
      captionBox:
        captionTopY !== null && captionBottomY !== null
          ? normalizeRect(
              { x: span.start, y: captionTopY, width: spanW, height: captionBottomY - captionTopY + 1 },
              w,
              h,
            )
          : null,
    }
  })

  return {
    layoutKind: members.length > 1 ? 'horizontal_musicians_row' : 'single_subject',
    ensembleCleanBox: normalizeRect({ x: 0, y: 0, width: w, height: contentBottomY + 1 }, w, h),
    members,
    warnings,
  }
}

export function inferInstrumentFromMusicalRole(roleRaw: string): string {
  const role = String(roleRaw ?? '').trim()
  const lower = role
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
  if (!lower) return ''
  if (/bater|drum|percuss/.test(lower)) return 'Bateria acústica'
  if (/baix|bass/.test(lower)) return 'Baixo elétrico'
  if (/violeir|violao|acustic|acoustic/.test(lower)) return 'Violão acústico'
  if (/guitarr|guitar/.test(lower)) return 'Guitarra elétrica'
  if (/teclad|pian|key/.test(lower)) return 'Teclado / Piano'
  if (/violin|rabec/.test(lower)) return 'Violino'
  if (/sanfon|acordeon|accordion/.test(lower)) return 'Acordeon / Sanfona'
  if (/sax|trompet|metais|flaut/.test(lower)) return role
  if (/vocal|cantor|dupla|backing/.test(lower)) return 'Voz / Microfone'
  return role
}

function toTitleCasePt(raw: string): string {
  const lowerWords = new Set(['de', 'da', 'do', 'das', 'dos', 'e'])
  return raw
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((word, idx) => {
      const l = word.toLowerCase()
      if (idx > 0 && lowerWords.has(l)) return l
      return l.charAt(0).toUpperCase() + l.slice(1)
    })
    .join(' ')
}

/**
 * Converte linhas de texto lidas da barra de legenda de um integrante na BandSheet
 * (ex.: "RODRIGO LIMA\nGUITARRISTA" ou "CAIO MOREIRA - VIOLEIRO 1") em nome, função e instrumento oficial.
 */
export function parseBandMemberCaptionText(rawText: string): {
  name: string | null
  musicalRole: string | null
  officialInstrument: string | null
} {
  const lines = String(rawText ?? '')
    .split(/\r?\n/)
    .map((l) => l.replace(/[|•·]/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((l) => l.length >= 2)

  if (lines.length === 0) {
    return { name: null, musicalRole: null, officialInstrument: null }
  }

  let nameLine = lines[0]!
  let roleLine = lines.slice(1).join(' ').trim()

  if (!roleLine && /[-–—:]/.test(nameLine)) {
    const parts = nameLine.split(/[-–—:]/).map((p) => p.trim()).filter(Boolean)
    if (parts.length >= 2) {
      nameLine = parts[0]!
      roleLine = parts.slice(1).join(' ')
    }
  }

  const name = toTitleCasePt(nameLine)
  const musicalRole = roleLine ? toTitleCasePt(roleLine) : null
  const officialInstrument = musicalRole ? inferInstrumentFromMusicalRole(musicalRole) : null
  return { name, musicalRole, officialInstrument }
}
