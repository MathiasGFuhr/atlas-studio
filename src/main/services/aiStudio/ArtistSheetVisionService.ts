import path from 'node:path'
import type { CharacterSheetSemanticCategory, NormalizedSheetCropBox } from '../../../shared/aiStudio/types'
import { CHARACTER_SHEET_SEMANTIC_CATALOG } from '../../../shared/aiStudio/characterSheetSemanticAnalyzer'
import type { ResolvedStageDirector } from '../../../shared/aiStudio/productionDirectorConfig'
import { AntigravityService } from '../antigravity/AntigravityService'
import type { AiStudioStructuredStepRunner } from './AiStudioStructuredAiRouter'

export interface SemanticVisionPanelInput {
  index: number
  cropBox: NormalizedSheetCropBox
  ocrHeaderText: string | null
  ocrCaptionText: string | null
  tentativeCategory: CharacterSheetSemanticCategory
  tentativeLabel: string
}

export interface SemanticVisionRefinedPanel {
  index: number
  semanticCategory: CharacterSheetSemanticCategory
  label: string
  confidence: number
  excludeAsInvalid?: boolean
  note?: string
}

export interface SemanticVisionDiscoveredRegion {
  semanticCategory: CharacterSheetSemanticCategory
  label: string
  cropBox: NormalizedSheetCropBox
  confidence: number
}

export interface SheetSemanticVisionAnalyzer {
  refineDetectedPanels(params: {
    sourcePath: string
    sourceWidth: number
    sourceHeight: number
    panels: SemanticVisionPanelInput[]
  }): Promise<SemanticVisionRefinedPanel[] | null>

  discoverRegionsOnSheet(params: {
    sourcePath: string
    sourceWidth: number
    sourceHeight: number
  }): Promise<SemanticVisionDiscoveredRegion[] | null>
}

const ALLOWED_CATEGORIES = CHARACTER_SHEET_SEMANTIC_CATALOG.filter((c) => c.group !== 'band').map(
  (c) => c.category,
)

const REFINE_PANELS_SCHEMA = {
  type: 'object',
  properties: {
    panels: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer' },
          semanticCategory: { type: 'string', enum: ALLOWED_CATEGORIES },
          label: { type: 'string' },
          confidence: { type: 'number' },
          excludeAsInvalid: { type: 'boolean' },
          note: { type: 'string' },
        },
        required: ['index', 'semanticCategory', 'label'],
      },
    },
  },
  required: ['panels'],
}

const DISCOVER_REGIONS_SCHEMA = {
  type: 'object',
  properties: {
    regions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          semanticCategory: { type: 'string', enum: ALLOWED_CATEGORIES },
          label: { type: 'string' },
          x: { type: 'number' },
          y: { type: 'number' },
          width: { type: 'number' },
          height: { type: 'number' },
          confidence: { type: 'number' },
        },
        required: ['semanticCategory', 'label', 'x', 'y', 'width', 'height'],
      },
    },
  },
  required: ['regions'],
}

function clampBox(x: number, y: number, w: number, h: number): NormalizedSheetCropBox | null {
  if (![x, y, w, h].every((n) => typeof n === 'number' && Number.isFinite(n))) return null
  const nx = Math.max(0, Math.min(0.98, x))
  const ny = Math.max(0, Math.min(0.98, y))
  const nw = Math.max(0.02, Math.min(1 - nx, w))
  const nh = Math.max(0.02, Math.min(1 - ny, h))
  if (nw * nh > 0.72) return null
  return {
    x: Number(nx.toFixed(5)),
    y: Number(ny.toFixed(5)),
    width: Number(nw.toFixed(5)),
    height: Number(nh.toFixed(5)),
  }
}

/**
 * Analisador visual semântico multimodal baseado no Antigravity CLI local (`agy`),
 * sem consumo de créditos do Google Flow nem criação de Pods.
 * Utilizado sob demanda para refinar painéis sem legenda/ambíguos ou descobrir regiões em
 * layouts irregulares sem grades geométricas nítidas.
 */
export class AntigravitySheetVisionAnalyzer implements SheetSemanticVisionAnalyzer {
  private readonly agy: AntigravityService
  private readonly aiRouter: AiStudioStructuredStepRunner | null
  private readonly director: ResolvedStageDirector | null

  constructor(
    agy?: AntigravityService,
    aiRouter?: AiStudioStructuredStepRunner | null,
    director?: ResolvedStageDirector | null,
  ) {
    this.agy = agy ?? new AntigravityService()
    this.aiRouter = aiRouter ?? null
    this.director = director ?? null
  }

  private async ensureAuthenticated(): Promise<boolean> {
    if (this.aiRouter && this.director) return true
    try {
      const status = await this.agy.initialize()
      return Boolean(status.authenticated && status.connected)
    } catch {
      return false
    }
  }

  private async runVisionStep(opts: {
    schemaFile: string
    schema: object
    prompt: string
    invalidMessage: string
    sourcePath: string
    dir: string
  }): Promise<Record<string, unknown>> {
    if (this.aiRouter && this.director) {
      const outcome = await this.aiRouter.runStructuredStep({
        provider: this.director.provider,
        stageId: 'visual_bible',
        model: this.director.model,
        effort: this.director.effort ?? 'low',
        schemaFile: opts.schemaFile,
        schema: opts.schema,
        prompt: opts.prompt,
        invalidMessage: opts.invalidMessage,
        allowedProjectRoot: opts.dir,
        inspectSubdirs: [opts.dir],
        imagePaths: [opts.sourcePath],
        timeoutMs: 90_000,
        printTimeout: '90s',
      })
      return outcome.data
    }
    return this.agy.runAiStudioStructuredStep({
      schemaFile: opts.schemaFile,
      schema: opts.schema,
      prompt: opts.prompt,
      invalidMessage: opts.invalidMessage,
      allowedProjectRoot: opts.dir,
      inspectSubdirs: [opts.dir],
      timeoutMs: 90_000,
      printTimeout: '90s',
    })
  }

  async refineDetectedPanels(params: {
    sourcePath: string
    sourceWidth: number
    sourceHeight: number
    panels: SemanticVisionPanelInput[]
  }): Promise<SemanticVisionRefinedPanel[] | null> {
    if (!(await this.ensureAuthenticated())) return null
    const resolved = path.resolve(params.sourcePath)
    const dir = path.dirname(resolved)
    const panelListText = params.panels
      .map(
        (p) =>
          `#${p.index}: box=(x=${p.cropBox.x.toFixed(3)}, y=${p.cropBox.y.toFixed(3)}, w=${p.cropBox.width.toFixed(3)}, h=${p.cropBox.height.toFixed(3)}) | ocrHeader="${p.ocrHeaderText ?? ''}" | ocrCaption="${p.ocrCaptionText ?? ''}" | tentativa="${p.tentativeCategory}" (${p.tentativeLabel})`,
      )
      .join('\n')

    const prompt = [
      `Inspecione visualmente o arquivo de CharacterSheet em "${resolved}" (${params.sourceWidth}x${params.sourceHeight}px).`,
      'Classifique semanticamente CADA painel listado abaixo pelo que realmente aparece na foto daquela região (corrigindo eventuais legendas erradas na prancha, distinguindo rosto frontal, 3/4 esquerdo, 3/4 direito, perfil esquerdo, perfil direito, close facial, expressões faciais com descrição breve, olhos, barba, pele, cabelo, tatuagem do pescoço, tatuagem braço direito, tatuagem braço esquerdo, corpo frontal, corpo lateral e corpo traseiro).',
      'Marque excludeAsInvalid=true APENAS se a região contiver múltiplos rostos/quadros juntos, texto/legenda dominante ou estiver vazia.',
      'Painéis detectados:',
      panelListText,
      'Retorne exclusivamente JSON no schema solicitado.',
    ].join('\n\n')

    try {
      const raw = await this.runVisionStep({
        schemaFile: 'character-sheet-refine-schema.json',
        schema: REFINE_PANELS_SCHEMA,
        prompt,
        invalidMessage: 'Resposta inválida da análise visual semântica dos painéis.',
        sourcePath: resolved,
        dir,
      })
      const list = Array.isArray(raw.panels) ? (raw.panels as Array<Record<string, unknown>>) : []
      const out: SemanticVisionRefinedPanel[] = []
      for (const item of list) {
        const idx = Number(item.index)
        const cat = String(item.semanticCategory ?? '') as CharacterSheetSemanticCategory
        const label = String(item.label ?? '').trim()
        if (!Number.isInteger(idx) || !ALLOWED_CATEGORIES.includes(cat) || !label) continue
        out.push({
          index: idx,
          semanticCategory: cat,
          label,
          confidence:
            typeof item.confidence === 'number' && Number.isFinite(item.confidence)
              ? Math.max(0, Math.min(1, item.confidence))
              : 0.9,
          excludeAsInvalid: Boolean(item.excludeAsInvalid),
          note: typeof item.note === 'string' ? item.note.trim() : undefined,
        })
      }
      return out.length > 0 ? out : null
    } catch {
      return null
    }
  }

  async discoverRegionsOnSheet(params: {
    sourcePath: string
    sourceWidth: number
    sourceHeight: number
  }): Promise<SemanticVisionDiscoveredRegion[] | null> {
    if (!(await this.ensureAuthenticated())) return null
    const resolved = path.resolve(params.sourcePath)
    const dir = path.dirname(resolved)
    const prompt = [
      `Inspecione visualmente o arquivo de CharacterSheet em "${resolved}" (${params.sourceWidth}x${params.sourceHeight}px).`,
      'Localize individualmente cada quadro fotográfico presente na prancha (rosto frontal, 3/4 esquerdo/direito, perfil esquerdo/direito, close facial, expressões, olhos, barba, cabelo, tatuagem do pescoço, tatuagem do braço direito, tatuagem do braço esquerdo, corpo frontal, corpo lateral e corpo traseiro).',
      'IMPORTANTE: As coordenadas normalizadas (x, y, width, height entre 0 e 1) devem enquadrar SOMENTE o conteúdo fotográfico de cada quadro individual, EXCLUINDO títulos, legendas, divisórias e quadros vizinhos.',
      'Retorne exclusivamente JSON no schema solicitado.',
    ].join('\n\n')

    try {
      const raw = await this.runVisionStep({
        schemaFile: 'character-sheet-discover-schema.json',
        schema: DISCOVER_REGIONS_SCHEMA,
        prompt,
        invalidMessage: 'Resposta inválida da detecção visual semântica da prancha.',
        sourcePath: resolved,
        dir,
      })
      const list = Array.isArray(raw.regions) ? (raw.regions as Array<Record<string, unknown>>) : []
      const out: SemanticVisionDiscoveredRegion[] = []
      for (const item of list) {
        const cat = String(item.semanticCategory ?? '') as CharacterSheetSemanticCategory
        const label = String(item.label ?? '').trim()
        const box = clampBox(Number(item.x), Number(item.y), Number(item.width), Number(item.height))
        if (!box || !ALLOWED_CATEGORIES.includes(cat) || !label) continue
        out.push({
          semanticCategory: cat,
          label,
          cropBox: box,
          confidence:
            typeof item.confidence === 'number' && Number.isFinite(item.confidence)
              ? Math.max(0, Math.min(1, item.confidence))
              : 0.85,
        })
      }
      return out.length > 0 ? out : null
    } catch {
      return null
    }
  }
}

export const defaultAntigravitySheetVisionAnalyzer = new AntigravitySheetVisionAnalyzer()
