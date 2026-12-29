import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { silentProcessManager } from '../process/SilentProcessManager'
import type {
  ArtistBandMember,
  ArtistFormationType,
  ArtistSheetInterpretationReport,
  CharacterSheetSemanticCategory,
  ExtractedSheetCropItem,
  NormalizedSheetCropBox,
} from '../../../shared/aiStudio/types'
import {
  analyzeBandSheetPixels,
  analyzeCharacterSheetPixels,
  denormalizeRect,
  parseBandMemberCaptionText,
  type PixelRect,
} from '../../../shared/aiStudio/sheetLayoutAnalyzer'
import {
  classifyCharacterSheetPanel,
  detectCanvasBackground,
  detectEditorialPanels2D,
  getSemanticCategoryMeta,
  validateCharacterSheetCropPixels,
} from '../../../shared/aiStudio/characterSheetSemanticAnalyzer'
import { getUserDataPath } from '../../paths'
import { resolveFfmpegPath, runFfmpegResult } from '../audio/ffmpeg'
import { extractBinaryImageDimensions } from './referenceTransportOptimizer'
import {
  defaultAntigravitySheetVisionAnalyzer,
  type SheetSemanticVisionAnalyzer,
} from './ArtistSheetVisionService'

function extractedCropsDir(channelId: string, subFolder: string): string {
  const safeChannel = String(channelId ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
  const dir = path.resolve(
    getUserDataPath(),
    'channels',
    safeChannel || 'artist',
    'artist-identity',
    'extracted-crops',
    subFolder,
  )
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')
}

async function decodeImageToScaledRgb24(
  sourcePath: string,
  targetW: number,
  targetH: number,
): Promise<Uint8Array> {
  const ffmpeg = resolveFfmpegPath()
  return new Promise<Uint8Array>((resolve, reject) => {
    const handle = silentProcessManager.spawnManaged({
      command: ffmpeg,
      args: [
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        sourcePath,
        '-vf',
        `scale=${targetW}:${targetH}:flags=area`,
        '-frames:v',
        '1',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        'pipe:1',
      ],
      category: 'ffmpeg',
      label: `FFmpeg · Decodificar Prancha (${path.basename(sourcePath)})`,
      agentOrService: 'FFmpeg',
      trackInMonitor: false,
    })
    const child = handle.child
    const chunks: Buffer[] = []
    let stderr = ''
    child.stdout?.on('data', (chunk: Buffer) => chunks.push(chunk))
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    })
    child.on('error', (err) => reject(err))
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(stderr.trim() || `Falha ao decodificar prancha para análise (code ${code}).`))
        return
      }
      const raw = Buffer.concat(chunks)
      const expected = targetW * targetH * 3
      if (raw.length < expected) {
        reject(
          new Error(`Buffer RGB decodificado incompleto (${raw.length} < ${expected} bytes).`),
        )
        return
      }
      resolve(new Uint8Array(raw.buffer, raw.byteOffset, expected))
    })
  })
}

async function cropLosslessPng(
  sourcePath: string,
  rect: PixelRect,
  destPath: string,
  options?: { invertAndUpscaleForOcr?: boolean; upscaleForOcr?: boolean },
): Promise<void> {
  fs.mkdirSync(path.dirname(destPath), { recursive: true })
  let vf = `crop=${rect.width}:${rect.height}:${rect.x}:${rect.y}`
  if (options?.invertAndUpscaleForOcr) {
    vf = `crop=${rect.width}:${rect.height}:${rect.x}:${rect.y},scale=iw*2:ih*2:flags=lanczos,negate`
  } else if (options?.upscaleForOcr) {
    vf = `crop=${rect.width}:${rect.height}:${rect.x}:${rect.y},scale=iw*2:ih*2:flags=lanczos`
  }
  await runFfmpegResult(
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-i',
      sourcePath,
      '-vf',
      vf,
      '-frames:v',
      '1',
      destPath,
    ],
    {
      timeoutMs: 45_000,
      failMessage: `Falha ao extrair recorte PNG de ${path.basename(sourcePath)}.`,
    },
  )
}

/**
 * Extrai vários recortes da mesma imagem em uma única invocação FFmpeg (`-filter_complex`)
 * para performance 10x superior em pranchas com 20–30+ quadros.
 */
async function batchCropPngsFromSingleSource(
  sourcePath: string,
  jobs: Array<{
    rect: PixelRect
    destPath: string
    invertAndUpscaleForOcr?: boolean
    upscaleForOcr?: boolean
  }>,
): Promise<void> {
  if (jobs.length === 0) return
  for (const job of jobs) {
    fs.mkdirSync(path.dirname(job.destPath), { recursive: true })
  }
  // Executa em lotes de até 16 saídas por invocação para manter linhas de comando enxutas no Windows
  const chunkSize = 16
  for (let start = 0; start < jobs.length; start += chunkSize) {
    const slice = jobs.slice(start, start + chunkSize)
    const filterParts: string[] = []
    const outputArgs: string[] = []
    slice.forEach((job, i) => {
      const label = `c${i}`
      let chain = `[0:v]crop=${job.rect.width}:${job.rect.height}:${job.rect.x}:${job.rect.y}`
      if (job.invertAndUpscaleForOcr) {
        chain += ',scale=iw*2:ih*2:flags=lanczos,negate'
      } else if (job.upscaleForOcr) {
        chain += ',scale=iw*2:ih*2:flags=lanczos'
      }
      chain += `[${label}]`
      filterParts.push(chain)
      outputArgs.push('-map', `[${label}]`, '-frames:v', '1', job.destPath)
    })

    await runFfmpegResult(
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-i',
        sourcePath,
        '-filter_complex',
        filterParts.join(';'),
        ...outputArgs,
      ],
      {
        timeoutMs: 60_000,
        failMessage: `Falha ao extrair lote de recortes PNG de ${path.basename(sourcePath)}.`,
      },
    )
  }
}

/**
 * Executa OCR offline nativo do Windows (`Windows.Media.Ocr.OcrEngine`) em lote sobre
 * faixas de títulos e legendas. Zero créditos, zero chamadas externas, fallback seguro.
 */
async function runOfflineWindowsOcrBatch(imagePaths: string[]): Promise<Record<string, string>> {
  if (process.platform !== 'win32' || imagePaths.length === 0) return {}

  const listJson = JSON.stringify(imagePaths.map((p) => path.resolve(p)))
  const psScript = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
})[0]

function Await-WinRt($asyncOp, $resultType) {
  $task = $asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($asyncOp))
  $task.Wait()
  return $task.Result
}

$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($null -eq $engine) {
  Write-Output '{}'
  exit 0
}

$paths = ConvertFrom-Json @'
${listJson}
'@

$results = @{}
foreach ($p in $paths) {
  try {
    $file = Await-WinRt ([Windows.Storage.StorageFile]::GetFileFromPathAsync($p)) ([Windows.Storage.StorageFile])
    $stream = Await-WinRt ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $decoder = Await-WinRt ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bitmap = Await-WinRt ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $ocr = Await-WinRt ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    $lines = @()
    foreach ($line in $ocr.Lines) { $lines += $line.Text }
    $results[$p] = ($lines -join "\`n")
    $stream.Dispose()
  } catch {
    $results[$p] = ''
  }
}
$results | ConvertTo-Json -Compress
`

  const res = await silentProcessManager.runManaged({
    command: 'powershell.exe',
    args: ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
    timeoutMs: 30_000,
    category: 'ocr',
    label: `OCR Offline Windows (${imagePaths.length} recorte(s))`,
    agentOrService: 'Windows OCR Offline',
    stageLabel: 'Lendo legendas da prancha silenciosamente...',
    trackInMonitor: true,
  })
  try {
    const trimmed = res.stdout.trim()
    const jsonStart = trimmed.indexOf('{')
    if (jsonStart < 0) return {}
    const parsed = JSON.parse(trimmed.slice(jsonStart)) as Record<string, string>
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function normalizeNameKey(raw: string): string {
  return String(raw ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function slugifyId(raw: string, fallback: string): string {
  const s = normalizeNameKey(raw).replace(/\s+/g, '-').slice(0, 32)
  return s || fallback
}

function pickBestPrimaryFaceCrop(crops: ExtractedSheetCropItem[]): string | null {
  const priority: CharacterSheetSemanticCategory[] = [
    'face_front',
    'face_closeup',
    'face_three_quarter_left',
    'face_three_quarter_right',
    'face_expression',
  ]
  for (const cat of priority) {
    const match = crops.find((c) => c.semanticCategory === cat && c.validationStatus !== 'rejected')
    if (match) return match.cropPath
  }
  const anyFace = crops.find(
    (c) => c.kind === 'singer_face_closeup' && c.validationStatus !== 'rejected',
  )
  return anyFace?.cropPath ?? crops[0]?.cropPath ?? null
}

export interface CharacterSheetInterpretationOutput {
  report: ArtistSheetInterpretationReport
  primaryFaceCropPath: string | null
  facialCropPaths: string[]
  bodyCropPaths: string[]
  tattooCropPaths: Array<{ category: CharacterSheetSemanticCategory; cropPath: string; label: string }>
}

export interface BandSheetInterpretationOutput {
  report: ArtistSheetInterpretationReport
  ensembleCleanPath: string | null
  mergedMembers: ArtistBandMember[]
  inferredFormationType: ArtistFormationType
}

/**
 * Serviço de interpretação semântica e extração automática das pranchas consolidadas
 * (`CharacterSheet` e `BandSheet`):
 * - Preserva 100% intactos os arquivos originais fornecidos pelo usuário (nunca modifica nem sobrescreve).
 * - Reconhece tanto pranchas editoriais multipainel (fundo escuro ou claro, divisórias, seções e legendas)
 *   quanto pranchas turnaround de estúdio sem divisórias.
 * - Combina segmentação 2D + OCR espacial offline em faixas isoladas + visão semântica multimodal opcional
 *   (Antigravity, 0 créditos Flow) + portão determinístico de validação pré-geração.
 * - Disponibiliza também extração de recortes manuais diretamente selecionados pelo usuário na interface.
 */
export class ArtistSheetInterpreterService {
  private readonly ocrFn: (imagePaths: string[]) => Promise<Record<string, string>>
  private readonly visionAnalyzer: SheetSemanticVisionAnalyzer | null

  constructor(deps?: {
    ocrFn?: (imagePaths: string[]) => Promise<Record<string, string>>
    visionAnalyzer?: SheetSemanticVisionAnalyzer | null
  }) {
    this.ocrFn = deps?.ocrFn ?? runOfflineWindowsOcrBatch
    this.visionAnalyzer =
      deps?.visionAnalyzer !== undefined ? deps.visionAnalyzer : defaultAntigravitySheetVisionAnalyzer
  }

  async interpretCharacterSheet(params: {
    channelId: string
    sourcePath: string
    expectedPoses?: number | null
    useSemanticVision?: boolean
    preserveManualCrops?: ExtractedSheetCropItem[]
    visionAnalyzer?: SheetSemanticVisionAnalyzer | null
  }): Promise<CharacterSheetInterpretationOutput> {
    const activeVisionAnalyzer = params.visionAnalyzer !== undefined ? params.visionAnalyzer : this.visionAnalyzer
    const resolved = path.resolve(params.sourcePath)
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      throw new Error(`Prancha CharacterSheet não encontrada em disco: ${resolved}`)
    }

    const buf = fs.readFileSync(resolved)
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex')
    const dims = extractBinaryImageDimensions(buf)
    const origW = dims.width ?? 1920
    const origH = dims.height ?? 1080

    // Amostragem nítida (~688px de largura, escala exata 1/4 para pranchas 2752x1536)
    const sampleW = Math.min(688, Math.max(96, origW))
    const sampleH = Math.max(64, Math.round((origH / origW) * sampleW))
    const rgb = await decodeImageToScaledRgb24(resolved, sampleW, sampleH)

    const outDir = extractedCropsDir(params.channelId, `character-sheet-${sha256.slice(0, 8)}`)
    const now = new Date().toISOString()
    const warnings: string[] = []
    const validCrops: ExtractedSheetCropItem[] = []
    const rejectedCrops: ExtractedSheetCropItem[] = []
    let ocrUsed = false
    let visionAiUsed = false
    let layoutKind: ArtistSheetInterpretationReport['layoutKind'] = 'single_subject'
    let detectedSubjectsCount = 0

    // -------------------------------------------------------------------------
    // CAMINHO 1: Prancha editorial multipainel (qualquer layout com quadros/divisórias)
    // -------------------------------------------------------------------------
    const editorial = detectEditorialPanels2D(rgb, sampleW, sampleH)
    if (editorial.isEditorialGrid && editorial.panels.length >= 2) {
      layoutKind = 'editorial_grid'
      warnings.push(...editorial.warnings)

      // Extrai faixas isoladas de título de seção e legenda abaixo de cada quadro para OCR offline de alta precisão
      const tempOcrDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-charsheet-ocr-'))
      const sectionHeaderFileByGroup = new Map<string, string>()
      const headerFileByPanel = new Map<number, string>()
      const captionFileByPanel = new Map<number, string>()
      const ocrCropJobs: Array<{
        rect: PixelRect
        destPath: string
        invertAndUpscaleForOcr?: boolean
        upscaleForOcr?: boolean
      }> = []

      try {
        const invertOcr = editorial.canvas.isDarkCanvas
        for (const panel of editorial.panels) {
          if (panel.sectionHeaderStripBox && !sectionHeaderFileByGroup.has(panel.sectionGroupId)) {
            const rect = denormalizeRect(panel.sectionHeaderStripBox, origW, origH)
            if (rect.width >= 20 && rect.height >= 12) {
              const f = path.join(tempOcrDir, `sec-${sectionHeaderFileByGroup.size + 1}.png`)
              sectionHeaderFileByGroup.set(panel.sectionGroupId, f)
              ocrCropJobs.push({
                rect,
                destPath: f,
                invertAndUpscaleForOcr: invertOcr,
                upscaleForOcr: !invertOcr,
              })
            }
          }
          if (panel.headerStripBox) {
            const rect = denormalizeRect(panel.headerStripBox, origW, origH)
            if (rect.width >= 20 && rect.height >= 12) {
              const f = path.join(tempOcrDir, `hdr-${panel.index + 1}.png`)
              headerFileByPanel.set(panel.index, f)
              ocrCropJobs.push({
                rect,
                destPath: f,
                invertAndUpscaleForOcr: invertOcr,
                upscaleForOcr: !invertOcr,
              })
            }
          }
          if (panel.captionStripBox) {
            const rect = denormalizeRect(panel.captionStripBox, origW, origH)
            if (rect.width >= 20 && rect.height >= 12) {
              const f = path.join(tempOcrDir, `cap-${panel.index + 1}.png`)
              captionFileByPanel.set(panel.index, f)
              ocrCropJobs.push({
                rect,
                destPath: f,
                invertAndUpscaleForOcr: invertOcr,
                upscaleForOcr: !invertOcr,
              })
            }
          }
        }

        await batchCropPngsFromSingleSource(resolved, ocrCropJobs)
        const allOcrPaths = ocrCropJobs.map((j) => j.destPath)
        const ocrMap = allOcrPaths.length > 0 ? await this.ocrFn(allOcrPaths) : {}
        const readOcr = (p: string | undefined): string => {
          if (!p) return ''
          return (ocrMap[path.resolve(p)] ?? ocrMap[p] ?? '').replace(/\s+/g, ' ').trim()
        }
        ocrUsed = Object.values(ocrMap).some((txt) => Boolean(txt?.trim()))

        // Resolve texto de título de seção por grupo (herda do cabeçalho mais à esquerda da seção)
        const sectionHeaderByGroup = new Map<string, string>()
        for (const [gid, f] of sectionHeaderFileByGroup.entries()) {
          const t = readOcr(f)
          if (t) sectionHeaderByGroup.set(gid, t)
        }
        // Também propaga cabeçalho de seção verticalmente para grupos empilhados na mesma coluna sem título próprio
        // (ex.: linhas 2, 3 e 4 de CORPO - VISTAS e painéis 2 e 3 de CLOSE - ROSTO!)
        const groupHeaderTexts = new Map<string, string>()
        for (const panel of editorial.panels) {
          const directSec = sectionHeaderByGroup.get(panel.sectionGroupId) || ''
          const directHdr = readOcr(headerFileByPanel.get(panel.index))
          if (directSec && !groupHeaderTexts.has(panel.sectionGroupId)) {
            groupHeaderTexts.set(panel.sectionGroupId, directSec)
          } else if (directHdr && !groupHeaderTexts.has(panel.sectionGroupId)) {
            groupHeaderTexts.set(panel.sectionGroupId, directHdr)
          }
        }

        // Herda seção primeiro do vizinho à ESQUERDA na mesma linha (sem título próprio), e só então da coluna acima
        // (como CLOSE - ROSTO #2/#3 e CORPO - VISTAS linhas 2..4)
        for (const panel of editorial.panels) {
          if (groupHeaderTexts.has(panel.sectionGroupId)) continue
          const leftSameRow = editorial.panels
            .filter(
              (other) =>
                other.photoBox.x + other.photoBox.width <= panel.photoBox.x + 0.02 &&
                Math.abs(other.photoBox.y - panel.photoBox.y) < 0.05 &&
                panel.photoBox.x - (other.photoBox.x + other.photoBox.width) < 0.12,
            )
            .sort((a, b) => b.photoBox.x - a.photoBox.x)
          let found = false
          for (const cand of leftSameRow) {
            const inherited = groupHeaderTexts.get(cand.sectionGroupId)
            if (inherited) {
              groupHeaderTexts.set(panel.sectionGroupId, inherited)
              found = true
              break
            }
          }
          if (found) continue

          const aboveSameCol = editorial.panels
            .filter(
              (other) =>
                other.photoBox.y + other.photoBox.height <= panel.photoBox.y + 0.02 &&
                Math.min(panel.photoBox.x + panel.photoBox.width, other.photoBox.x + other.photoBox.width) -
                Math.max(panel.photoBox.x, other.photoBox.x) >
                Math.min(panel.photoBox.width, other.photoBox.width) * 0.55,
            )
            .sort((a, b) => b.photoBox.y - a.photoBox.y)
          for (const cand of aboveSameCol) {
            const inherited = groupHeaderTexts.get(cand.sectionGroupId)
            if (inherited) {
              groupHeaderTexts.set(panel.sectionGroupId, inherited)
              break
            }
          }
        }

        // Conta posição de cada painel dentro do seu grupo semântico
        const panelsByGroup = new Map<string, number[]>()
        editorial.panels.forEach((p) => {
          const list = panelsByGroup.get(p.sectionGroupId) ?? []
          list.push(p.index)
          panelsByGroup.set(p.sectionGroupId, list)
        })

        interface CandidatePanel {
          index: number
          photoBox: NormalizedSheetCropBox
          pixelBox: PixelRect
          headerText: string | null
          captionText: string | null
          sectionLabel: string | null
          category: CharacterSheetSemanticCategory
          label: string
          confidence: number
          origin: 'auto_semantic' | 'auto_vision_ai'
          validation: ReturnType<typeof validateCharacterSheetCropPixels>
        }

        const candidates: CandidatePanel[] = editorial.panels.map((panel) => {
          const groupIndices = panelsByGroup.get(panel.sectionGroupId) ?? [panel.index]
          const idxInSection = Math.max(0, groupIndices.indexOf(panel.index))
          const secHeader = groupHeaderTexts.get(panel.sectionGroupId) ?? null
          const panelHeader = readOcr(headerFileByPanel.get(panel.index)) || null
          const capText = readOcr(captionFileByPanel.get(panel.index)) || null
          const pixelBox = denormalizeRect(panel.photoBox, origW, origH)
          const classified = classifyCharacterSheetPanel({
            sectionHeaderText: secHeader,
            panelHeaderText: panelHeader,
            captionText: capText,
            indexInSection: idxInSection,
            sectionCount: groupIndices.length,
            aspectRatio: pixelBox.width / Math.max(1, pixelBox.height),
            cropBox: panel.photoBox,
          })
          const validation = validateCharacterSheetCropPixels(
            rgb,
            sampleW,
            sampleH,
            origW,
            origH,
            panel.photoBox,
            editorial.canvas,
            { isMultiPanelSheet: true },
          )
          return {
            index: panel.index,
            photoBox: panel.photoBox,
            pixelBox,
            headerText: secHeader || panelHeader,
            captionText: capText,
            sectionLabel: classified.sectionLabel,
            category: classified.category,
            label: classified.label,
            confidence: classified.confidence,
            origin: 'auto_semantic',
            validation,
          }
        })

        // Opcional: refino semântico multimodal pela IA selecionada (0 créditos Flow) quando solicitado
        if (params.useSemanticVision && activeVisionAnalyzer) {
          const refined = await activeVisionAnalyzer.refineDetectedPanels({
            sourcePath: resolved,
            sourceWidth: origW,
            sourceHeight: origH,
            panels: candidates.map((c) => ({
              index: c.index,
              cropBox: c.photoBox,
              ocrHeaderText: c.headerText,
              ocrCaptionText: c.captionText,
              tentativeCategory: c.category,
              tentativeLabel: c.label,
            })),
          })
          if (refined && refined.length > 0) {
            visionAiUsed = true
            const byIdx = new Map(refined.map((r) => [r.index, r]))
            for (const cand of candidates) {
              const r = byIdx.get(cand.index)
              if (!r) continue
              cand.category = r.semanticCategory
              cand.label = r.label
              cand.confidence = r.confidence
              cand.origin = 'auto_vision_ai'
              if (r.excludeAsInvalid) {
                cand.validation = {
                  ...cand.validation,
                  status: 'rejected',
                  notes: [
                    ...cand.validation.notes,
                    r.note || 'VISION_AI_EXCLUDED: Região marcada como inválida pela análise visual.',
                  ],
                }
              }
            }
          }
        }

        // Numera etiquetas duplicadas da mesma categoria para organização clara na UI
        const labelCounts = new Map<string, number>()
        for (const c of candidates) {
          if (c.validation.status === 'rejected') continue
          labelCounts.set(c.label, (labelCounts.get(c.label) ?? 0) + 1)
        }
        const labelSeen = new Map<string, number>()

        const finalCropJobs: Array<{ rect: PixelRect; destPath: string }> = []
        for (const cand of candidates) {
          const totalSame = labelCounts.get(cand.label) ?? 1
          const curNum = (labelSeen.get(cand.label) ?? 0) + 1
          labelSeen.set(cand.label, curNum)
          const finalLabel =
            totalSame > 1 && !/#\d+$/.test(cand.label) ? `${cand.label} #${curNum}` : cand.label
          const idxPad = String(cand.index + 1).padStart(2, '0')
          const meta = getSemanticCategoryMeta(cand.category)
          const cropFile = path.join(
            outDir,
            `panel-${idxPad}-${slugifyId(cand.category, 'item')}.png`,
          )

          const item: ExtractedSheetCropItem = {
            id: `cs-panel-${idxPad}`,
            kind: meta.legacyKind,
            semanticCategory: cand.category,
            sectionLabel: cand.sectionLabel,
            label: finalLabel,
            sourceSheetRole: 'character_sheet',
            sourceSheetPath: resolved,
            sourceSheetSha256: sha256,
            cropPath: cropFile,
            cropBox: cand.photoBox,
            pixelBox: cand.pixelBox,
            origin: cand.origin,
            confidence: cand.confidence,
            validationStatus: cand.validation.status,
            validationNotes: cand.validation.notes,
            ocrHeaderText: cand.headerText,
            ocrCaptionText: cand.captionText,
            extractedAt: now,
          }

          if (cand.validation.status === 'rejected') {
            rejectedCrops.push(item)
          } else {
            finalCropJobs.push({ rect: cand.pixelBox, destPath: cropFile })
            validCrops.push(item)
          }
        }

        await batchCropPngsFromSingleSource(resolved, finalCropJobs)
        detectedSubjectsCount = validCrops.length
      } finally {
        try {
          fs.rmSync(tempOcrDir, { recursive: true, force: true })
        } catch {
          /* ignore */
        }
      }
    } else {
      // -----------------------------------------------------------------------
      // CAMINHO 2: Prancha turnaround de estúdio sem divisórias (ex.: 3 poses em fundo liso)
      // OU layout irregular delegado à Visão Semântica / Recorte Manual
      // -----------------------------------------------------------------------
      const canvas = detectCanvasBackground(rgb, sampleW, sampleH)
      const plan = analyzeCharacterSheetPixels(rgb, sampleW, sampleH, {
        expectedPoses: params.expectedPoses,
      })
      warnings.push(...plan.warnings)

      const isSingleFullBoardCollapse =
        plan.poses.length === 1 &&
        origW / origH >= 1.5 &&
        plan.poses[0]!.poseBox.width * plan.poses[0]!.poseBox.height > 0.78

      if (isSingleFullBoardCollapse && params.useSemanticVision && activeVisionAnalyzer) {
        // Layout irregular sem divisórias geométricas: tenta descoberta semântica multimodal!
        const discovered = await activeVisionAnalyzer.discoverRegionsOnSheet({
          sourcePath: resolved,
          sourceWidth: origW,
          sourceHeight: origH,
        })
        if (discovered && discovered.length > 0) {
          visionAiUsed = true
          layoutKind = 'editorial_grid'
          const jobs: Array<{ rect: PixelRect; destPath: string }> = []
          discovered.forEach((reg, idx) => {
            const idxPad = String(idx + 1).padStart(2, '0')
            const pixelBox = denormalizeRect(reg.cropBox, origW, origH)
            const validation = validateCharacterSheetCropPixels(
              rgb,
              sampleW,
              sampleH,
              origW,
              origH,
              reg.cropBox,
              canvas,
              { isMultiPanelSheet: true },
            )
            const meta = getSemanticCategoryMeta(reg.semanticCategory)
            const cropFile = path.join(
              outDir,
              `vision-${idxPad}-${slugifyId(reg.semanticCategory, 'reg')}.png`,
            )
            const item: ExtractedSheetCropItem = {
              id: `cs-vision-${idxPad}`,
              kind: meta.legacyKind,
              semanticCategory: reg.semanticCategory,
              label: reg.label,
              sourceSheetRole: 'character_sheet',
              sourceSheetPath: resolved,
              sourceSheetSha256: sha256,
              cropPath: cropFile,
              cropBox: reg.cropBox,
              pixelBox,
              origin: 'auto_vision_ai',
              confidence: reg.confidence,
              validationStatus: validation.status,
              validationNotes: validation.notes,
              extractedAt: now,
            }
            if (validation.status === 'rejected') {
              rejectedCrops.push(item)
            } else {
              jobs.push({ rect: pixelBox, destPath: cropFile })
              validCrops.push(item)
            }
          })
          await batchCropPngsFromSingleSource(resolved, jobs)
          detectedSubjectsCount = validCrops.length
        }
      }

      if (validCrops.length === 0 && isSingleFullBoardCollapse) {
        // BLOQUEIO DE QUALIDADE: nunca publica a prancha panorâmica inteira como se fosse um recorte individual!
        layoutKind = 'single_subject'
        detectedSubjectsCount = 0
        warnings.push(
          'A prancha panorâmica possui layout sem divisórias nítidas para separação geométrica automática. Nenhum recorte incorreto foi publicado; utilize "Interpretação Semântica (IA)" ou a ferramenta de "Recorte Manual" na interface.',
        )
      } else if (validCrops.length === 0) {
        layoutKind = plan.layoutKind
        detectedSubjectsCount = plan.poses.length
        const jobs: Array<{ rect: PixelRect; destPath: string }> = []

        const poseFaceCategory = (idx: number, total: number): CharacterSheetSemanticCategory => {
          if (total <= 1) return 'face_front'
          if (idx === 0) return 'face_front'
          if (idx === 1) return 'face_three_quarter_left'
          if (idx === 2) return 'face_three_quarter_right'
          return 'face_closeup'
        }

        for (const pose of plan.poses) {
          const idxPad = String(pose.index + 1).padStart(2, '0')
          const posePixel = denormalizeRect(pose.poseBox, origW, origH)
          const facePixel = denormalizeRect(pose.faceCloseupBox, origW, origH)

          const poseFile = path.join(outDir, `pose-${idxPad}-${slugifyId(pose.label, 'pose')}.png`)
          const faceFile = path.join(outDir, `face-${idxPad}-${slugifyId(pose.label, 'rosto')}.png`)

          const faceVal = validateCharacterSheetCropPixels(
            rgb,
            sampleW,
            sampleH,
            origW,
            origH,
            pose.faceCloseupBox,
            canvas,
            { isMultiPanelSheet: false },
          )
          const poseVal = validateCharacterSheetCropPixels(
            rgb,
            sampleW,
            sampleH,
            origW,
            origH,
            pose.poseBox,
            canvas,
            { isMultiPanelSheet: false },
          )

          const faceCat = poseFaceCategory(pose.index, plan.poses.length)
          const faceItem: ExtractedSheetCropItem = {
            id: `cs-face-${idxPad}`,
            kind: 'singer_face_closeup',
            semanticCategory: faceCat,
            label: `Rosto / Pescoço — ${pose.label}`,
            sourceSheetRole: 'character_sheet',
            sourceSheetPath: resolved,
            sourceSheetSha256: sha256,
            cropPath: faceFile,
            cropBox: pose.faceCloseupBox,
            pixelBox: facePixel,
            origin: 'auto_semantic',
            confidence: 0.88,
            validationStatus: faceVal.status,
            validationNotes: faceVal.notes,
            extractedAt: now,
          }
          const poseItem: ExtractedSheetCropItem = {
            id: `cs-pose-${idxPad}`,
            kind: 'singer_pose',
            semanticCategory: 'body_full',
            label: `Corpo — ${pose.label}`,
            sourceSheetRole: 'character_sheet',
            sourceSheetPath: resolved,
            sourceSheetSha256: sha256,
            cropPath: poseFile,
            cropBox: pose.poseBox,
            pixelBox: posePixel,
            origin: 'auto_semantic',
            confidence: 0.88,
            validationStatus: poseVal.status,
            validationNotes: poseVal.notes,
            extractedAt: now,
          }

          if (faceVal.status === 'rejected') rejectedCrops.push(faceItem)
          else {
            jobs.push({ rect: facePixel, destPath: faceFile })
            validCrops.push(faceItem)
          }
          if (poseVal.status === 'rejected') rejectedCrops.push(poseItem)
          else {
            jobs.push({ rect: posePixel, destPath: poseFile })
            validCrops.push(poseItem)
          }
        }

        await batchCropPngsFromSingleSource(resolved, jobs)
      }
    }

    // Preserva eventuais recortes manuais já criados pelo usuário para esta mesma prancha
    const preservedManual = (params.preserveManualCrops ?? []).filter(
      (c) =>
        c.origin === 'manual_user_crop' &&
        c.sourceSheetSha256 === sha256 &&
        fs.existsSync(c.cropPath),
    )
    const allValidatedCrops = [...preservedManual, ...validCrops]

    const facialCropPaths: string[] = []
    const bodyCropPaths: string[] = []
    const tattooCropPaths: Array<{
      category: CharacterSheetSemanticCategory
      cropPath: string
      label: string
    }> = []

    for (const c of allValidatedCrops) {
      const meta = getSemanticCategoryMeta(c.semanticCategory)
      if (meta.referenceBucket === 'tattoo') {
        tattooCropPaths.push({
          category: c.semanticCategory ?? 'tattoo_other',
          cropPath: c.cropPath,
          label: c.label,
        })
        // Tatuagem de pescoço também auxilia referências faciais
        if (c.semanticCategory === 'tattoo_neck') facialCropPaths.push(c.cropPath)
        else bodyCropPaths.push(c.cropPath)
      } else if (meta.referenceBucket === 'facial' || c.kind === 'singer_face_closeup') {
        facialCropPaths.push(c.cropPath)
      } else {
        bodyCropPaths.push(c.cropPath)
      }
    }

    const analysisMethod: ArtistSheetInterpretationReport['analysisMethod'] = visionAiUsed
      ? 'hybrid_vision_ai'
      : validCrops.length > 0
        ? 'layout_ocr_semantic'
        : 'manual_only'

    return {
      report: {
        sheetRole: 'character_sheet',
        sourcePath: resolved,
        sourceSha256: sha256,
        sourceWidth: origW,
        sourceHeight: origH,
        layoutKind,
        analysisMethod,
        detectedSubjectsCount: detectedSubjectsCount || allValidatedCrops.length,
        ocrUsed,
        visionAiUsed,
        crops: allValidatedCrops,
        rejectedCropsCount: rejectedCrops.length,
        rejectedCrops: rejectedCrops.length > 0 ? rejectedCrops : undefined,
        warnings,
        analyzedAt: now,
      },
      primaryFaceCropPath: pickBestPrimaryFaceCrop(allValidatedCrops),
      facialCropPaths: [...new Set(facialCropPaths)],
      bodyCropPaths: [...new Set(bodyCropPaths)],
      tattooCropPaths,
    }
  }

  /**
   * Extrai um recorte manual definido diretamente pelo usuário sobre a prancha original,
   * sem jamais alterar ou sobrescrever o arquivo original.
   */
  async extractManualSheetCrop(params: {
    channelId: string
    sheetRole: 'character_sheet' | 'band_sheet'
    sourcePath: string
    cropBox: NormalizedSheetCropBox
    semanticCategory: CharacterSheetSemanticCategory
    label: string
    memberId?: string | null
  }): Promise<ExtractedSheetCropItem> {
    const resolved = path.resolve(params.sourcePath)
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      throw new Error(`Prancha original não encontrada em disco: ${resolved}`)
    }
    const buf = fs.readFileSync(resolved)
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex')
    const dims = extractBinaryImageDimensions(buf)
    const origW = dims.width ?? 1920
    const origH = dims.height ?? 1080

    const safeBox: NormalizedSheetCropBox = {
      x: Number(Math.max(0, Math.min(0.98, params.cropBox.x)).toFixed(5)),
      y: Number(Math.max(0, Math.min(0.98, params.cropBox.y)).toFixed(5)),
      width: Number(
        Math.max(0.015, Math.min(1 - Math.max(0, params.cropBox.x), params.cropBox.width)).toFixed(5),
      ),
      height: Number(
        Math.max(0.015, Math.min(1 - Math.max(0, params.cropBox.y), params.cropBox.height)).toFixed(5),
      ),
    }

    const pixelBox = denormalizeRect(safeBox, origW, origH)
    if (pixelBox.width < 24 || pixelBox.height < 24) {
      throw new Error(
        `Área selecionada muito pequena (${pixelBox.width}×${pixelBox.height}px). Selecione uma região maior.`,
      )
    }

    const outDir = extractedCropsDir(
      params.channelId,
      `manual-${params.sheetRole}-${sha256.slice(0, 8)}`,
    )
    const stamp = Date.now().toString(36)
    const slug = slugifyId(params.label || params.semanticCategory, 'recorte')
    const cropFile = path.join(outDir, `manual-${slug}-${stamp}.png`)
    await cropLosslessPng(resolved, pixelBox, cropFile)

    const meta = getSemanticCategoryMeta(params.semanticCategory)
    return {
      id: `manual-${stamp}-${crypto.randomUUID().slice(0, 4)}`,
      kind: meta.legacyKind,
      semanticCategory: params.semanticCategory,
      label: params.label.trim() || meta.label,
      sourceSheetRole: params.sheetRole,
      sourceSheetPath: resolved,
      sourceSheetSha256: sha256,
      cropPath: cropFile,
      cropBox: safeBox,
      pixelBox,
      origin: 'manual_user_crop',
      confidence: 1,
      validationStatus: 'validated',
      validationNotes: ['Recorte validado manualmente pelo usuário sobre a prancha original intacta.'],
      memberId: params.memberId ?? null,
      extractedAt: new Date().toISOString(),
    }
  }

  async interpretBandSheet(params: {
    channelId: string
    sourcePath: string
    existingMembers?: ArtistBandMember[]
    expectedCount?: number | null
  }): Promise<BandSheetInterpretationOutput> {
    const resolved = path.resolve(params.sourcePath)
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      throw new Error(`Prancha BandSheet não encontrada em disco: ${resolved}`)
    }

    const buf = fs.readFileSync(resolved)
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex')
    const dims = extractBinaryImageDimensions(buf)
    const origW = dims.width ?? 1672
    const origH = dims.height ?? 941

    const sampleW = Math.min(480, Math.max(96, origW))
    const sampleH = Math.max(64, Math.round((origH / origW) * sampleW))
    const rgb = await decodeImageToScaledRgb24(resolved, sampleW, sampleH)
    const plan = analyzeBandSheetPixels(rgb, sampleW, sampleH, {
      expectedCount: params.expectedCount,
    })

    const outDir = extractedCropsDir(params.channelId, `band-sheet-${sha256.slice(0, 8)}`)
    const now = new Date().toISOString()
    const crops: ExtractedSheetCropItem[] = []
    let ensembleCleanPath: string | null = null

    if (plan.ensembleCleanBox) {
      const ensPixel = denormalizeRect(plan.ensembleCleanBox, origW, origH)
      const ensFile = path.join(outDir, 'band-ensemble-clean.png')
      await cropLosslessPng(resolved, ensPixel, ensFile)
      ensembleCleanPath = ensFile
      crops.push({
        id: 'bs-ensemble-clean',
        kind: 'band_ensemble_clean',
        semanticCategory: 'band_ensemble',
        label: 'Conjunto da Banda (recorte limpo sem legendas)',
        sourceSheetRole: 'band_sheet',
        sourceSheetPath: resolved,
        sourceSheetSha256: sha256,
        cropPath: ensFile,
        cropBox: plan.ensembleCleanBox,
        pixelBox: ensPixel,
        origin: 'auto_semantic',
        confidence: 0.95,
        validationStatus: 'validated',
        extractedAt: now,
      })
    }

    const tempOcrDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-bandsheet-ocr-'))
    const captionFileBySlot = new Map<number, string>()
    try {
      const capJobs: Array<{ rect: PixelRect; destPath: string; invertAndUpscaleForOcr: boolean }> = []
      for (const mPlan of plan.members) {
        if (!mPlan.captionBox) continue
        const capPixel = denormalizeRect(mPlan.captionBox, origW, origH)
        const capFile = path.join(tempOcrDir, `caption-${String(mPlan.slotIndex + 1).padStart(2, '0')}.png`)
        capJobs.push({ rect: capPixel, destPath: capFile, invertAndUpscaleForOcr: true })
        captionFileBySlot.set(mPlan.slotIndex, capFile)
      }
      await batchCropPngsFromSingleSource(resolved, capJobs)

      const ocrPaths = [...captionFileBySlot.values()]
      const ocrResults = ocrPaths.length > 0 ? await this.ocrFn(ocrPaths) : {}
      const ocrUsed = Object.values(ocrResults).some((txt) => Boolean(txt?.trim()))

      const existing = params.existingMembers ?? []
      const usedExistingIds = new Set<string>()
      const mergedMembers: ArtistBandMember[] = []
      const memberCropJobs: Array<{ rect: PixelRect; destPath: string }> = []

      for (const mPlan of plan.members) {
        const idxPad = String(mPlan.slotIndex + 1).padStart(2, '0')
        const capFile = captionFileBySlot.get(mPlan.slotIndex)
        const rawOcr = capFile ? ocrResults[path.resolve(capFile)] ?? ocrResults[capFile] ?? '' : ''
        const parsedCaption = parseBandMemberCaptionText(rawOcr)

        const matchedExisting =
          (parsedCaption.name
            ? existing.find(
              (e) =>
                !usedExistingIds.has(e.id) &&
                (normalizeNameKey(e.name) === normalizeNameKey(parsedCaption.name!) ||
                  normalizeNameKey(parsedCaption.name!).startsWith(normalizeNameKey(e.name)) ||
                  normalizeNameKey(e.name).startsWith(normalizeNameKey(parsedCaption.name!))),
            )
            : undefined) ??
          existing.find(
            (e) =>
              !usedExistingIds.has(e.id) &&
              (e.sheetSlotIndex === mPlan.slotIndex || existing.indexOf(e) === mPlan.slotIndex),
          )

        if (matchedExisting) usedExistingIds.add(matchedExisting.id)

        const resolvedName = parsedCaption.name || matchedExisting?.name || `Integrante ${mPlan.slotIndex + 1}`
        const resolvedRole =
          parsedCaption.musicalRole ||
          matchedExisting?.musicalRole ||
          matchedExisting?.instrument ||
          'Músico'
        const resolvedInstrument =
          matchedExisting?.officialInstrument?.trim() ||
          parsedCaption.officialInstrument ||
          matchedExisting?.instrument?.trim() ||
          resolvedRole
        const memberId = matchedExisting?.id || `bm-${slugifyId(resolvedName, `integrante-${idxPad}`)}`
        const fileSlug = slugifyId(resolvedName, `integrante-${idxPad}`)

        const facePixel = denormalizeRect(mPlan.facePortraitBox, origW, origH)
        const faceFile = path.join(outDir, `member-${idxPad}-${fileSlug}-face.png`)
        memberCropJobs.push({ rect: facePixel, destPath: faceFile })

        crops.push({
          id: `bs-face-${idxPad}`,
          kind: 'musician_face_portrait',
          semanticCategory: 'musician_face',
          label: `Rosto — ${resolvedName} (${resolvedRole})`,
          sourceSheetRole: 'band_sheet',
          sourceSheetPath: resolved,
          sourceSheetSha256: sha256,
          cropPath: faceFile,
          cropBox: mPlan.facePortraitBox,
          pixelBox: facePixel,
          origin: 'auto_semantic',
          confidence: parsedCaption.name ? 0.96 : 0.85,
          validationStatus: 'validated',
          ocrCaptionText: rawOcr.trim() || null,
          memberId,
          detectedName: parsedCaption.name,
          detectedRole: parsedCaption.musicalRole,
          detectedInstrument: parsedCaption.officialInstrument,
          extractedAt: now,
        })

        let bodyFile: string | null = null
        if (mPlan.bodyInstrumentBox) {
          const bodyPixel = denormalizeRect(mPlan.bodyInstrumentBox, origW, origH)
          bodyFile = path.join(outDir, `member-${idxPad}-${fileSlug}-body-instrument.png`)
          memberCropJobs.push({ rect: bodyPixel, destPath: bodyFile })
          crops.push({
            id: `bs-body-${idxPad}`,
            kind: 'musician_body_instrument',
            semanticCategory: 'musician_body_instrument',
            label: `Corpo & Instrumento — ${resolvedName} (${resolvedInstrument})`,
            sourceSheetRole: 'band_sheet',
            sourceSheetPath: resolved,
            sourceSheetSha256: sha256,
            cropPath: bodyFile,
            cropBox: mPlan.bodyInstrumentBox,
            pixelBox: bodyPixel,
            origin: 'auto_semantic',
            confidence: parsedCaption.name ? 0.94 : 0.84,
            validationStatus: 'validated',
            memberId,
            detectedName: parsedCaption.name,
            detectedRole: parsedCaption.musicalRole,
            detectedInstrument: parsedCaption.officialInstrument,
            extractedAt: now,
          })
        }

        const existingExtras = (matchedExisting?.additionalReferencePaths ?? []).filter(
          (p) => path.resolve(p).toLowerCase() !== path.resolve(resolved).toLowerCase(),
        )
        const nextExtras = bodyFile
          ? [...new Set([bodyFile, ...existingExtras])]
          : existingExtras

        const prevPrimary = matchedExisting?.primaryImagePath?.trim() || null
        const prevPrimaryIsJustBandSheet =
          prevPrimary && path.resolve(prevPrimary).toLowerCase() === path.resolve(resolved).toLowerCase()
        const prevPrimaryIsOldExtracted =
          prevPrimary && prevPrimary.toLowerCase().includes(`${path.sep}extracted-crops${path.sep}`)
        const nextPrimaryImage =
          prevPrimary && !prevPrimaryIsJustBandSheet && !prevPrimaryIsOldExtracted
            ? prevPrimary
            : faceFile

        mergedMembers.push({
          ...(matchedExisting ?? {
            id: memberId,
            name: resolvedName,
            instrument: resolvedInstrument,
            basePhotoPaths: [],
          }),
          id: memberId,
          name: resolvedName,
          musicalRole: resolvedRole,
          instrument: resolvedInstrument,
          officialInstrument: resolvedInstrument,
          primaryImagePath: nextPrimaryImage,
          extractedFaceCropPath: faceFile,
          extractedBodyInstrumentCropPath: bodyFile,
          sheetSlotIndex: mPlan.slotIndex,
          additionalReferencePaths: nextExtras,
          basePhotoPaths: [
            ...new Set(
              [
                nextPrimaryImage,
                matchedExisting?.characterSheetPath,
                faceFile,
                bodyFile,
                ...nextExtras,
              ].filter((x): x is string => Boolean(x)),
            ),
          ],
          activeInDefaultLineup: matchedExisting?.activeInDefaultLineup ?? true,
        })
      }

      await batchCropPngsFromSingleSource(resolved, memberCropJobs)

      for (const leftover of existing) {
        if (!usedExistingIds.has(leftover.id)) {
          mergedMembers.push(leftover)
        }
      }

      const inferredFormationType: ArtistFormationType =
        mergedMembers.length <= 0 ? 'solo' : mergedMembers.length === 1 ? 'duo' : 'band'

      return {
        report: {
          sheetRole: 'band_sheet',
          sourcePath: resolved,
          sourceSha256: sha256,
          sourceWidth: origW,
          sourceHeight: origH,
          layoutKind: plan.layoutKind,
          analysisMethod: 'layout_ocr_semantic',
          detectedSubjectsCount: plan.members.length,
          ocrUsed,
          visionAiUsed: false,
          crops,
          rejectedCropsCount: 0,
          warnings: plan.warnings,
          analyzedAt: now,
        },
        ensembleCleanPath,
        mergedMembers,
        inferredFormationType,
      }
    } finally {
      try {
        fs.rmSync(tempOcrDir, { recursive: true, force: true })
      } catch {
        /* ignore */
      }
    }
  }
}

export const defaultArtistSheetInterpreterService = new ArtistSheetInterpreterService()
export { sha256File as computeSheetFileSha256 }
