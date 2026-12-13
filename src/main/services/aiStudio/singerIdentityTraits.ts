import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { ArtistIdentityProfile } from '../../../shared/aiStudio/types'
import type { OfficialSingerIdentityTraits } from '../../../shared/aiStudio/singerIdentityLock'
import { AntigravityService } from '../antigravity/AntigravityService'
import type { ResolvedStageDirector } from '../../../shared/aiStudio/productionDirectorConfig'
import {
  cleanupIsolatedSessionDir,
  type AiStudioStructuredStepRunner,
} from './AiStudioStructuredAiRouter'
import { logger } from '../logging/logger'
import { getUserDataPath } from '../../paths'

/**
 * Traços de identidade do cantor extraídos por visão da CharacterSheet OFICIAL atual.
 *
 * Não altera o cadastro permanente: o resultado fica em cache derivado por SHA-256 da prancha
 * (`<userData>/ai-studio-cache/singer-identity/<sha>.json`). Trocar a prancha gera nova extração.
 */

type StructuredRunner = Pick<AntigravityService, 'initialize' | 'runAiStudioStructuredStep'>

const TRAITS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    faceSummary: { type: 'string' },
    hair: { type: 'string' },
    beard: { type: 'string' },
    eyes: { type: 'string' },
    neckTattooDescription: { type: 'string' },
    neckTattooSide: { type: 'string', enum: ['left', 'right', 'none'] },
    armTattoos: { type: 'array', items: { type: 'string' } },
  },
  required: ['faceSummary', 'hair', 'beard', 'eyes', 'neckTattooDescription', 'neckTattooSide', 'armTattoos'],
}

export function resolveOfficialSheetPath(profile: ArtistIdentityProfile | null | undefined): string | null {
  const p = profile?.permanentCharacterSheetPath?.trim()
  return p && fs.existsSync(p) ? p : null
}

function sha256File(file: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

export class SingerIdentityTraitsService {
  private readonly memory = new Map<string, OfficialSingerIdentityTraits | null>()
  private readonly inFlight = new Map<string, Promise<OfficialSingerIdentityTraits | null>>()

  constructor(
    private readonly deps: {
      agy?: StructuredRunner
      aiRouter?: AiStudioStructuredStepRunner | null
      cacheDir?: string | null
    } = {},
  ) {}

  private cacheDir(): string | null {
    if (this.deps.cacheDir !== undefined) return this.deps.cacheDir
    try {
      const userData = getUserDataPath()
      return userData ? path.join(userData, 'ai-studio-cache', 'singer-identity') : null
    } catch {
      return null
    }
  }

  /** Somente cache (memória/disco), sem extração: para caminhos síncronos como o planejamento de frames. */
  getCachedTraitsSync(profile: ArtistIdentityProfile | null | undefined): OfficialSingerIdentityTraits | null {
    const sheet = resolveOfficialSheetPath(profile)
    if (!sheet) return null
    const sha = sha256File(sheet)
    if (this.memory.has(sha)) return this.memory.get(sha) ?? null
    const dir = this.cacheDir()
    const cacheFile = dir ? path.join(dir, `${sha}.json`) : null
    if (!cacheFile || !fs.existsSync(cacheFile)) return null
    try {
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8')) as OfficialSingerIdentityTraits
      if (cached.sheetSha256 !== sha) return null
      this.memory.set(sha, cached)
      return cached
    } catch {
      return null
    }
  }

  /** Traços da prancha oficial atual (cache → extração única). `null` quando não há prancha/visão disponível. */
  async getTraits(
    profile: ArtistIdentityProfile | null | undefined,
    director?: ResolvedStageDirector | null,
  ): Promise<OfficialSingerIdentityTraits | null> {
    const sheet = resolveOfficialSheetPath(profile)
    if (!sheet) return null
    const sha = sha256File(sheet)
    if (this.memory.has(sha)) return this.memory.get(sha) ?? null
    const dir = this.cacheDir()
    const cacheFile = dir ? path.join(dir, `${sha}.json`) : null
    if (cacheFile && fs.existsSync(cacheFile)) {
      try {
        const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8')) as OfficialSingerIdentityTraits
        if (cached.sheetSha256 === sha) {
          this.memory.set(sha, cached)
          return cached
        }
      } catch {
        /* re-extrai */
      }
    }
    if (director && director.provider !== 'antigravity' && !this.deps.aiRouter) return null

    const pending = this.inFlight.get(sha)
    if (pending) return pending
    const job = this.extract(sheet, sha, profile?.stageName || 'o cantor', director)
      .then((traits) => {
        if (traits) {
          this.memory.set(sha, traits)
          if (cacheFile) {
            try {
              fs.mkdirSync(path.dirname(cacheFile), { recursive: true })
              fs.writeFileSync(cacheFile, JSON.stringify(traits, null, 2))
            } catch {
              /* cache é opcional */
            }
          }
        }
        return traits
      })
      .finally(() => this.inFlight.delete(sha))
    this.inFlight.set(sha, job)
    return job
  }

  private async extract(
    sheet: string,
    sha: string,
    stageName: string,
    director?: ResolvedStageDirector | null,
  ): Promise<OfficialSingerIdentityTraits | null> {
    const useRouter = Boolean(this.deps.aiRouter && director)
    try {
      const dir = this.cacheDir()
      if (!dir) return null
      const staging = path.join(dir, `_staging_${sha.slice(0, 12)}_${crypto.randomUUID().slice(0, 6)}`)
      fs.mkdirSync(staging, { recursive: true })
      try {
        const staged = path.join(staging, `CHARACTERSHEET_OFICIAL${path.extname(sheet) || '.jpg'}`)
        fs.copyFileSync(sheet, staged)
        const prompt = [
          `Abra a CharacterSheet oficial "${staged}" de ${stageName} e descreva, em INGLÊS curto e objetivo, APENAS o que é visível nela (é a autoridade de identidade):`,
          '- faceSummary: formato do rosto, nariz, idade aparente, pele (1 frase).',
          '- hair: comprimento (ex.: shoulder-length/long/short), textura (wavy/curly/straight), volume e cor.',
          '- beard: densidade e comprimento (ex.: full thick beard / short trimmed beard / "none" para artistas sem barba ou artistas femininas).',
          '- eyes: cor dos olhos.',
          '- neckTattooDescription + neckTattooSide: tatuagem/marca no pescoço e lado ANATÔMICO do artista (left/right/none; use "none" se não houver).',
          '- armTattoos: cada tatuagem de braço/antebraço com o braço (ou lista vazia [] se não houver).',
          'Não invente nada que não esteja na prancha. Retorne somente JSON no schema.',
        ].join('\n')

        let raw: Record<string, unknown>
        let extractedBy = 'antigravity_vision_from_official_character_sheet'
        if (useRouter && this.deps.aiRouter && director) {
          const outcome = await this.deps.aiRouter.runStructuredStep({
            provider: director.provider,
            stageId: 'visual_bible',
            model: director.model,
            effort: director.effort ?? 'low',
            schemaFile: 'ai-studio-singer-identity-traits-schema.json',
            schema: TRAITS_SCHEMA,
            prompt,
            invalidMessage: 'Extração de traços da CharacterSheet não retornou JSON válido.',
            allowedProjectRoot: dir,
            inspectSubdirs: [staging],
            imagePaths: [staged],
            timeoutMs: 120_000,
            printTimeout: '2m',
          })
          raw = outcome.data
          extractedBy = `${outcome.provenance.provider}_vision_from_official_character_sheet`
        } else {
          const agy = this.deps.agy ?? new AntigravityService()
          const status = await agy.initialize()
          if (!status.authenticated || !status.connected) return null
          raw = await agy.runAiStudioStructuredStep({
            schemaFile: 'ai-studio-singer-identity-traits-schema.json',
            schema: TRAITS_SCHEMA,
            prompt,
            invalidMessage: 'Extração de traços da CharacterSheet não retornou JSON válido.',
            allowedProjectRoot: dir,
            inspectSubdirs: [staging],
            timeoutMs: 120_000,
            printTimeout: '2m',
            effort: 'low',
          })
        }
        const side = raw.neckTattooSide === 'right' || raw.neckTattooSide === 'left' ? raw.neckTattooSide : 'none'
        const str = (v: unknown) => String(v ?? '').trim()
        const traits: OfficialSingerIdentityTraits = {
          sheetSha256: sha,
          faceSummary: str(raw.faceSummary),
          hair: str(raw.hair),
          beard: str(raw.beard) || 'none (no facial hair)',
          eyes: str(raw.eyes) || 'as shown in official CharacterSheet',
          neckTattoo: { description: str(raw.neckTattooDescription), anatomicalSide: side },
          armTattoos: Array.isArray(raw.armTattoos) ? raw.armTattoos.map(str).filter(Boolean) : [],
          extractedAt: new Date().toISOString(),
          extractedBy,
        }
        if (!traits.hair || !traits.faceSummary) return null
        return traits
      } finally {
        cleanupIsolatedSessionDir(staging)
      }
    } catch (err) {
      logger.warn('ai_studio.singer_identity_traits.extract_failed', {
        error: err instanceof Error ? err.message : String(err),
      })
      return null
    }
  }
}

export const defaultSingerIdentityTraitsService = new SingerIdentityTraitsService()
