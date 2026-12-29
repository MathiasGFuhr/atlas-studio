import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  PERMANENT_IDENTITY_ELEMENTS,
  REFERENCE_WARDROBE_POLICY,
  resolveBandConsolidatedSheetAsset,
  resolveMusicianCanonicalOfficialAsset,
  resolveSingerCanonicalOfficialAsset,
  VARIABLE_PRODUCTION_ELEMENTS,
} from '../../../shared/aiStudio/artistIdentityContinuity'
import {
  buildDynamicProductionDependencyGraph,
  validateVisualDependencyGraph,
  type DynamicProductionGraphNodeSpec,
  type VisualDependencyGraphState,
} from '../../../shared/aiStudio/visualDependencyEngine'
import { DEFAULT_AI_STUDIO_IMAGE_MODEL } from '../../../shared/aiStudio/flowImageModels'
import { buildMandatoryUserCreativeDirectiveBlock } from '../../../shared/aiStudio/userCreativeDirectives'
import { applyGlobalImageRealismPolicy } from '../../../shared/aiStudio/photographicRealismPolicy'
import { isLiveShowConcertContext } from '../../../shared/aiStudio/storyboardEngine'
import type {
  AiStudioRun,
  ArtistBandMember,
  ArtistIdentityProfile,
  CreativeConceptProposal,
  VisualBibleDocument,
} from '../../../shared/aiStudio/types'
import type { CoverageMapRecord } from '../../../shared/aiStudio/coverageMap'
import type { AiStudioMusicalInterpretationRecord } from '../../../shared/aiStudio/musicInterpretation'
import { validateVisualBibleP06Dossier } from '../../../shared/aiStudio/visualBible'
import {
  ART_DIRECTION_BIBLE_P06_JSON_SCHEMA,
  buildVisualBibleP06FromRawAi,
  buildVisualBibleP06Prompt,
  collectCanonicalArtistVisualReferences,
  computeVisualBibleP06CacheKey,
  readPersistedVisualBibleArtifact,
  VISUAL_BIBLE_P06_PROMPT_VERSION,
  writePersistedVisualBibleArtifact,
  type PersistedVisualBibleP06Artifact,
} from './AiStudioVisualBibleP06Engine'
import { AntigravityService } from '../antigravity/AntigravityService'
import { resolveEffectiveStageDirector } from '../../../shared/aiStudio/productionDirectorConfig'
import {
  AiStudioStructuredAiRouter,
  type AiStudioStructuredStepRunner,
} from './AiStudioStructuredAiRouter'
import {
  PERMANENT_ARTIST_IDENTITY_CONTINUITY_DIRECTIVE,
  PERMANENT_INSTRUMENTAL_LTX25_DIRECTIVE,
  PERMANENT_LIPSYNC_FRAMING_DIRECTIVE,
  PERMANENT_PHOTOREALISTIC_CLEAN_ATMOSPHERE_DIRECTIVE,
} from './AiStudioSpecialistOrchestrator'
import type { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { logger } from '../logging/logger'
import { writeAtomicJsonArtifact } from './projectWorkspaceLayout'
import { prepareVisionImageBatch } from './visionDerivativeHelper'

export const DEFAULT_FLOW_REFERENCE_IMAGE_CREDITS = 5

export type ArtDirectionProgressStage =
  | 'art_direction_bible'
  | 'art_direction_graph'
  | 'art_direction_prompts'
  | 'art_direction_validating'

export interface ArtDirectionContext {
  ownerUserId: string
  projectId: string
  projectName: string
  projectFolderPath: string | null
  channelId: string | null
  channelName: string | null
  run: AiStudioRun
  approvedConcept: CreativeConceptProposal
  artistProfile: ArtistIdentityProfile
  durationSec: number
  officialLyrics: string
  /** Mapa Inteligente de Cobertura aprovado (P05 v2) — guia referências indispensáveis vs reservadas ao Editor. */
  coverageMap?: CoverageMapRecord | null
  /** Interpretação musical estruturada (P02) — sem áudio bruto. */
  musicalInterpretation?: AiStudioMusicalInterpretationRecord | null
  /** Quando true, ignora cache em disco da Bíblia Visual P06. */
  forceRegenerate?: boolean
  /** Custo unitário real confirmado pelo FlowPilot para o modelo de imagem da produção (`0` se gratuito, `null` se desconhecido — nunca usa valor fixo). */
  knownUnitImageCredits?: number | null
  onProgress?: (stage: ArtDirectionProgressStage) => void
}

export interface ArtDirectionResult {
  visualBible: VisualBibleDocument
  dependencyGraph: VisualDependencyGraphState
  topologicalOrder: string[]
  plannedReferencesCount: number
  estimatedReferenceCreditsTotal: number | null
}

export interface ArtDirectionGenerator {
  generateVisualBibleAndDependencyGraph(
    ctx: ArtDirectionContext,
    executor: AtlasToolsExecutor,
  ): Promise<ArtDirectionResult>
}

const ART_DIRECTION_BIBLE_JSON_SCHEMA = {
  type: 'object',
  properties: {
    visualConceptSummary: { type: 'string' },
    geographyAndFloorPlan: { type: 'string' },
    materialsAndPalette: { type: 'array', items: { type: 'string' }, minItems: 4, maxItems: 12 },
    lightingDirection: { type: 'string' },
    plausibleOpticsAndFramings: { type: 'array', items: { type: 'string' }, minItems: 4, maxItems: 10 },
    singerWardrobeLook: { type: 'string' },
    participatingRegisteredMembers: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          memberName: { type: 'string' },
          wardrobeLook: { type: 'string' },
          instrumentInSong: { type: 'string' },
          stagePosition: { type: 'string' },
        },
        required: ['memberName', 'wardrobeLook', 'instrumentInSong', 'stagePosition'],
      },
    },
    microphoneSpec: {
      type: 'object',
      properties: {
        needed: { type: 'boolean' },
        label: { type: 'string' },
        description: { type: 'string' },
      },
      required: ['needed', 'label', 'description'],
    },
    instrumentsAndLineupNote: { type: 'string' },
    stagePositionsRule: { type: 'string' },
    cameraRules: { type: 'array', items: { type: 'string' }, minItems: 4, maxItems: 10 },
    continuityRules: { type: 'array', items: { type: 'string' }, minItems: 5, maxItems: 12 },
    primaryScenarioLabel: { type: 'string' },
    scenarioPerspectives: {
      type: 'array',
      minItems: 4,
      maxItems: 4,
      items: {
        type: 'object',
        properties: {
          slug: { type: 'string' },
          label: { type: 'string' },
          cameraAngleDescription: { type: 'string' },
        },
        required: ['slug', 'label', 'cameraAngleDescription'],
      },
    },
    complementaryRefs: {
      type: 'array',
      maxItems: 2,
      items: {
        type: 'object',
        properties: {
          slug: { type: 'string' },
          label: { type: 'string' },
          kind: { type: 'string', enum: ['prop_or_instrument', 'secondary_location'] },
          description: { type: 'string' },
        },
        required: ['slug', 'label', 'kind', 'description'],
      },
    },
  },
  required: [
    'visualConceptSummary',
    'geographyAndFloorPlan',
    'materialsAndPalette',
    'lightingDirection',
    'plausibleOpticsAndFramings',
    'singerWardrobeLook',
    'participatingRegisteredMembers',
    'microphoneSpec',
    'instrumentsAndLineupNote',
    'stagePositionsRule',
    'cameraRules',
    'continuityRules',
    'primaryScenarioLabel',
    'scenarioPerspectives',
  ],
}

const REFERENCE_PROMPTS_JSON_SCHEMA = {
  type: 'object',
  properties: {
    prompts: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        properties: {
          refId: { type: 'string' },
          plannedPrompt: { type: 'string' },
          plannedPromptPtSummary: { type: 'string' },
          continuityRules: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 5 },
        },
        required: ['refId', 'plannedPrompt', 'plannedPromptPtSummary', 'continuityRules'],
      },
    },
  },
  required: ['prompts'],
}

function clampText(raw: string, maxChars: number): string {
  const clean = String(raw ?? '').trim()
  if (clean.length <= maxChars) return clean
  return `${clean.slice(0, Math.max(0, maxChars - 18)).trim()} [... truncado]`
}

function toSlug(raw: string, fallback: string): string {
  const slug = String(raw ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
  return slug || fallback
}

function inferMimeFromPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase()
  if (ext === '.png') return 'image/png'
  if (ext === '.webp') return 'image/webp'
  return 'image/jpeg'
}

function readPermanentFileMeta(filePath: string): {
  localPath: string
  sha256: string
  fileSize: number
  mimeType: string
} {
  const resolved = path.resolve(filePath)
  if (!fs.existsSync(resolved)) {
    throw new Error(`Arquivo oficial permanente não encontrado no disco: ${resolved}`)
  }
  const buf = fs.readFileSync(resolved)
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex')
  return {
    localPath: resolved,
    sha256,
    fileSize: buf.length,
    mimeType: inferMimeFromPath(resolved),
  }
}

function resolveOfficialSingerAssetPath(profile: ArtistIdentityProfile): string {
  const fileExists = (p: string) => Boolean(p?.trim()) && fs.existsSync(path.resolve(p.trim()))
  const resolved = resolveSingerCanonicalOfficialAsset(profile, fileExists)
  if (resolved) return path.resolve(resolved.localPath)
  throw new Error(
    `O artista "${profile.stageName}" não possui CharacterSheet ou imagem principal oficial acessível em disco. Cadastre a identidade permanente antes da Direção de Arte.`,
  )
}

function resolveOfficialBandMemberAssetPath(
  member: ArtistBandMember,
  profile: ArtistIdentityProfile,
): string | null {
  const fileExists = (p: string) => Boolean(p?.trim()) && fs.existsSync(path.resolve(p.trim()))
  const resolved = resolveMusicianCanonicalOfficialAsset(member, profile, fileExists)
  return resolved ? path.resolve(resolved.localPath) : null
}

function matchRegisteredBandMember(
  candidateName: string,
  registered: ArtistBandMember[],
): ArtistBandMember | null {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
  const target = norm(candidateName)
  if (!target) return null
  const exact = registered.find((m) => norm(m.name) === target)
  if (exact) return exact
  const firstToken = target.split(/\s+/)[0] ?? ''
  if (firstToken.length >= 3) {
    return registered.find((m) => norm(m.name).includes(firstToken) || target.includes(norm(m.name))) ?? null
  }
  return null
}

function buildArtistIdentityBriefForArtDirection(profile: ArtistIdentityProfile): string {
  const tattoos =
    (profile.tattoos ?? [])
      .map(
        (t) =>
          `${t.description} [local=${t.anatomicalLocation}, lado=${t.anatomicalSide}, NUNCA espelhar]`,
      )
      .join('; ') || profile.distinctiveMarks || 'Preservar marcas anatômicas exatas da CharacterSheet oficial'

  const bandList =
    profile.bandMembers.length > 0
      ? profile.bandMembers
          .map(
            (m, i) =>
              `${i + 1}. ${m.name} | função: ${m.musicalRole || m.instrument || 'músico'} | instrumento oficial: ${m.officialInstrument || m.instrument || 'a definir'} | ref oficial disponível: ${resolveOfficialBandMemberAssetPath(m, profile) ? 'SIM' : 'NÃO'}`,
          )
          .join('\n')
      : '(Artista solo / nenhum músico cadastrado na BandSheet oficial)'

  const instruments =
    (profile.referenceInstruments ?? []).map((i) => `${i.name} (${i.ownerRole || i.category})`).join('; ') ||
    'Usar instrumentos oficiais da BandSheet'
  const mics =
    (profile.referenceMicrophones ?? []).map((m) => `${m.name}: ${m.description}`).join('; ') ||
    'Nenhum microfone fixo cadastrado — projetar microfone coerente com o conceito'

  return [
    `Cantor principal: ${profile.stageName} (formação: ${profile.formationType || 'band'})`,
    `CharacterSheet oficial cadastrada: ${profile.permanentCharacterSheetPath ? 'SIM (imutável)' : 'NÃO'}`,
    `BandSheet oficial cadastrada: ${profile.permanentBandSheetPath ? 'SIM (imutável)' : 'NÃO'}`,
    `Características físicas imutáveis: ${clampText(profile.immutablePhysicalTraits || profile.facialIdentityNotes || 'Fiel à CharacterSheet oficial', 280)}`,
    `Tatuagens permanentes: ${clampText(tattoos, 320)}`,
    `Preferências de figurino: ${(profile.wardrobePreferences?.preferredStyles ?? []).join(', ') || 'orgânico contemporâneo'} | Evitar: ${(profile.wardrobePreferences?.avoidStyles ?? []).join(', ') || 'excessos artificiais'}`,
    `POLÍTICA DE FIGURINO: ${REFERENCE_WARDROBE_POLICY}`,
    `Instrumentos de referência: ${clampText(instruments, 240)}`,
    `Microfones de referência: ${clampText(mics, 240)}`,
    `MÚSICOS OFICIALMENTE CADASTRADOS NA BANDSHEET (ÚNICOS ROSTOS HUMANOS PERMITIDOS NA BANDA):\n${bandList}`,
  ].join('\n')
}

function buildPastProductionsAntiRepetitionBlock(
  channelId: string | null,
  projectId: string,
  ownerUserId: string,
): string {
  if (!channelId) return 'Nenhuma produção anterior registrada.'
  const pastBibles = aiStudioRepository
    .listArtistVisualBibles(channelId, ownerUserId)
    .filter((b) => b.projectId !== projectId)
  const pastProjects = projectRepository
    .list({ projectType: 'music' })
    .filter((p) => p.channelId === channelId && p.id !== projectId)

  const lines: string[] = []
  for (const p of pastProjects.slice(0, 5)) {
    lines.push(`- Projeto anterior "${p.name}": ${clampText(p.description, 150)}`)
  }
  for (const vb of pastBibles.slice(0, 4)) {
    lines.push(
      `- Bíblia anterior (v${vb.version}): cenário="${clampText(vb.geographyAndFloorPlan, 150)}" | figurinos=${clampText(Object.values(vb.wardrobeByRole).join(' ; '), 150)}`,
    )
  }
  return lines.length > 0
    ? clampText(lines.join('\n'), 1400)
    : 'Nenhuma Bíblia Visual anterior registrada para este artista.'
}

function sanitizeStringArray(raw: unknown, fallback: string[]): string[] {
  if (!Array.isArray(raw)) return fallback
  const clean = raw.map((item) => String(item ?? '').trim()).filter((s) => s.length > 0)
  return clean.length > 0 ? clean : fallback
}

interface ParsedArtDirectionBible {
  visualConceptSummary: string
  geographyAndFloorPlan: string
  materialsAndPalette: string[]
  lightingDirection: string
  plausibleOpticsAndFramings: string[]
  singerWardrobeLook: string
  participatingRegisteredMembers: Array<{
    memberName: string
    wardrobeLook: string
    instrumentInSong: string
    stagePosition: string
  }>
  microphoneSpec: { needed: boolean; label: string; description: string }
  instrumentsAndLineupNote: string
  stagePositionsRule: string
  cameraRules: string[]
  continuityRules: string[]
  primaryScenarioLabel: string
  scenarioPerspectives: Array<{ slug: string; label: string; cameraAngleDescription: string }>
  complementaryRefs: Array<{
    slug: string
    label: string
    kind: 'prop_or_instrument' | 'secondary_location'
    description: string
  }>
}

/**
 * Orquestra automaticamente os especialistas de Direção de Arte, Cenografia, Figurinos,
 * Microfone/Acessórios, Direção de Fotografia, Continuidade Visual e Engenharia de Prompts
 * usando a IA selecionada para a produção (`claude`, `codex` ou `antigravity`) — sem créditos Google Flow / Veo 3 / RunPod.
 */
export class AiStudioArtDirectionService implements ArtDirectionGenerator {
  private readonly agy: AntigravityService | null
  private readonly aiRouter: AiStudioStructuredStepRunner

  constructor(agy?: AntigravityService, aiRouter?: AiStudioStructuredStepRunner | null) {
    this.agy = agy ?? null
    this.aiRouter =
      aiRouter ??
      new AiStudioStructuredAiRouter({
        antigravityService: this.agy ?? new AntigravityService(),
      })
  }

  async generateVisualBibleAndDependencyGraph(
    ctx: ArtDirectionContext,
    executor: AtlasToolsExecutor,
  ): Promise<ArtDirectionResult> {
    const stageDirector = resolveEffectiveStageDirector(ctx.run.productionConfig, 'visual_bible')

    // Caminho autoral multimodal P06: ativo quando há Mapa de Cobertura P05 ou dossiê autoral P04.
    // Preserva 100% compatibilidade retroativa com fluxos/testes legados que não enviam coverageMap nem creativeDossier.
    if (ctx.coverageMap || ctx.approvedConcept.creativeDossier) {
      return this.generateVisualBibleP06Multimodal(ctx, executor)
    }

    const authContext = { authenticatedUserId: ctx.ownerUserId, authVerified: true }
    const singerAssetPath = resolveOfficialSingerAssetPath(ctx.artistProfile)
    const singerPermMeta = readPermanentFileMeta(singerAssetPath)

    const artistBrief = buildArtistIdentityBriefForArtDirection(ctx.artistProfile)
    const antiRepetition = buildPastProductionsAntiRepetitionBlock(
      ctx.channelId,
      ctx.projectId,
      ctx.ownerUserId,
    )

    const conceptSummaryBlock = [
      `Conceito Aprovado (Opção ${ctx.approvedConcept.slotIndex} · formato=${ctx.approvedConcept.format}): "${ctx.approvedConcept.title}"`,
      `Conceito artístico: ${clampText(ctx.approvedConcept.artisticConcept || ctx.approvedConcept.summaryScript || '', 1100)}`,
      `Roteiro por atos: ${clampText(ctx.approvedConcept.summaryScript || '', 1500)}`,
      `Justificativa musical: ${clampText(ctx.approvedConcept.musicalJustification || '', 600)}`,
      `Locações previstas no conceito: ${(ctx.approvedConcept.locations || []).join(' | ')}`,
      `Figurinos iniciais do conceito: ${(ctx.approvedConcept.wardrobeLooks || []).join(' | ')}`,
      `Banda & Microfone: ${clampText(ctx.approvedConcept.bandAndMicSetup || `${ctx.approvedConcept.bandParticipation || ''} | ${ctx.approvedConcept.microphoneRequirement || ''}`, 600)}`,
      `Cinematografia: ${clampText(ctx.approvedConcept.cinematographyLanguage || '', 450)}`,
      `Movimentação do cantor: ${clampText(ctx.approvedConcept.artistMovementDirection || '', 450)}`,
      `Estratégia LipSync: ${clampText(ctx.approvedConcept.lipsyncStrategy || '', 400)}`,
      `Estilo musical (Suno): ${clampText(ctx.run.sunoStyle || '', 650)}`,
      `Duração real: ${ctx.durationSec.toFixed(2)}s | Aspect Ratio: ${ctx.run.aspectRatio} | Modelo de imagem previsto: ${ctx.run.imageModel || 'Nano Banana Pro'}`,
    ].join('\n')

    const isLiveShowVenue = isLiveShowConcertContext({
      format: ctx.approvedConcept.format || ctx.run.requestedFormat,
      text: `${ctx.approvedConcept.title} ${ctx.approvedConcept.artisticConcept ?? ''} ${ctx.approvedConcept.summaryScript} ${(ctx.approvedConcept.locations ?? []).join(' ')} ${ctx.run.userCreativeNotes ?? ''}`,
    })
    const hasRegisteredBand = (ctx.artistProfile?.bandMembers?.length ?? 0) > 0

    // === ESTÁGIO 1: Direção de Arte, Cenografia, Figurinos, Fotografia & Continuidade ===
    ctx.onProgress?.('art_direction_bible')
    const userBibleDirectiveBlock = buildMandatoryUserCreativeDirectiveBlock(
      ctx.run.userCreativeNotes,
      'visual_bible',
    )
    const biblePrompt = [
      'Você coordena os especialistas de Direção de Arte, Cenografia, Figurino do Cantor, Figurino Individual dos Músicos, Microfone/Acessórios, Direção de Fotografia e Continuidade Visual do Atlas AI Studio.',
      'Sua tarefa é transformar o CONCEITO APROVADO abaixo em uma BÍBLIA VISUAL completa, original e tecnicamente executável em Português do Brasil.',
      '',
      ...(userBibleDirectiveBlock ? [userBibleDirectiveBlock, ''] : []),
      'REGRAS PERMANENTES INEGOCIÁVEIS:',
      `- ${PERMANENT_ARTIST_IDENTITY_CONTINUITY_DIRECTIVE}`,
      `- ${PERMANENT_LIPSYNC_FRAMING_DIRECTIVE}`,
      `- ${PERMANENT_INSTRUMENTAL_LTX25_DIRECTIVE}`,
      `- ${PERMANENT_PHOTOREALISTIC_CLEAN_ATMOSPHERE_DIRECTIVE}`,
      '- ILUMINAÇÃO & ATMOSFERA LIMPA NA BÍBLIA VISUAL: Em `lightingDirection` e `visualConceptSummary`, projete iluminação fisicamente plausível, exposição equilibrada e ar limpo com identidade visual própria para esta música — NÃO prescreva poeira suspensa, partículas flutuantes, haze/névoa artificial ou feixes volumétricos decorativos salvo fenômeno natural real estritamente exigido pelo conceito (chuva, neve, fogueira real, estrada de terra, névoa natural de montanha ou fumaça de palco explicitamente prevista).',
      `- Imutáveis (jamais alterar): ${PERMANENT_IDENTITY_ELEMENTS.join(', ')}.`,
      `- Variáveis criadas para esta produção: ${VARIABLE_PRODUCTION_ELEMENTS.join(', ')}.`,
      '- NÃO INVENTAR MÚSICOS CONVIDADOS: Em `participatingRegisteredMembers`, inclua EXCLUSIVAMENTE nomes exatos da lista de MÚSICOS OFICIALMENTE CADASTRADOS NA BANDSHEET abaixo! Se a música tiver instrumentos extras sem músico cadastrado (ex.: piano ou violoncelo sem referência na BandSheet), NÃO invente pessoa nem rosto — registre isso honestamente em `instrumentsAndLineupNote` mantendo tais instrumentos fora de quadro (PROIBIDO colocar bateria, piano, órgão ou guitarras parados/vazios no palco sem músico tocando!).',
      '- PROIBIDO PALCO VAZIO OU INSTRUMENTOS SEM MÚSICOS EM B-ROLLS: NUNCA descreva em `geographyAndFloorPlan` ou `scenarioPerspectives` baterias, pianos, órgãos ou pedestais vazios em primeiro plano; os instrumentos oficiais entram junto com a banda em `[banda]` e `[plano_geral_palco]`.',
      ...(isLiveShowVenue
        ? [
            '- REGRA OBRIGATÓRIA DE SHOW AO VIVO (`live_show`): Preserve fielmente o espaço real descrito no conceito aprovado (ex.: teatro em ferradura, sala de concertos, arena ou estádio — NUNCA transforme um teatro em estádio genérico!). É proibido palco ou plateia vazios/desertos: descreva plateia real coerente com a arquitetura do conceito, com iluminação física motivada do espetáculo e zero som artificial no master.',
          ]
        : []),
      '- FIGURINOS: Crie um look INÉDITO para o cantor (`singerWardrobeLook`) e looks individuais harmonizados para cada músico cadastrado participante — NUNCA copie o figurino da foto de referência! Preserve 100% da visibilidade e lado anatômico correto das tatuagens (nunca espelhar!).',
      '- CENÁRIO EM 4 PERSPECTIVAS: Em `scenarioPerspectives`, defina EXATAMENTE 4 perspectivas arquitetônicas distintas e espacialmente coerentes do mesmo cenário principal (ex.: frontal/eixo vocal, lateral esquerda/banda, lateral direita/luz-ambiente, contraplano/profundidade).',
      '- PROIBIDO repetir cenários ou figurinos de produções anteriores listadas no bloco anti-repetição.',
      '- `complementaryRefs`: opcional (0 a 2 itens), EXCLUSIVAMENTE `secondary_location` de B-roll narrativo externo/plateia ou prop narrativo NÃO-instrumental (PROIBIDO criar referência complementar de instrumento musical vazio, bateria/piano/órgão parado ou palco vazio!).',
      '',
      '=== CONCEITO APROVADO ===',
      conceptSummaryBlock,
      '',
      '=== IDENTIDADE PERMANENTE DO ARTISTA E BANDA (CONSULTA OBRIGATÓRIA) ===',
      artistBrief,
      '',
      '=== PRODUÇÕES ANTERIORES (PROIBIDO REPETIR) ===',
      antiRepetition,
      '',
      'IMPORTANTE: NÃO invoque ferramentas, NÃO leia arquivos do disco e NÃO execute comandos. Todos os dados necessários já estão neste prompt — seja objetivo, cinematográfico e preciso (textos densos sem enrolação) e retorne EXCLUSIVAMENTE JSON válido no schema solicitado.',
    ].join('\n')

    const bibleStartedAt = Date.now()
    const rawBibleOutcome = await this.aiRouter.runStructuredStep({
      provider: stageDirector.provider,
      stageId: 'visual_bible',
      model: stageDirector.model,
      effort: stageDirector.effort ?? 'low',
      schemaFile: 'ai-studio-art-direction-bible-schema.json',
      schema: ART_DIRECTION_BIBLE_JSON_SCHEMA,
      prompt: clampText(biblePrompt, 16_000),
      invalidMessage: 'Os especialistas de Direção de Arte não retornaram uma Bíblia Visual válida em JSON.',
      timeoutMs: 210_000,
      printTimeout: '3m',
    })
    const rawBible = rawBibleOutcome.data
    logger.info('ai_studio.art_direction.bible_done', {
      runId: ctx.run.id,
      durationMs: Date.now() - bibleStartedAt,
    })

    const rawPerspectives = Array.isArray(rawBible.scenarioPerspectives)
      ? (rawBible.scenarioPerspectives as Array<Record<string, unknown>>)
      : []
    if (rawPerspectives.length < 4) {
      throw new Error(
        `A Direção de Arte retornou apenas ${rawPerspectives.length} perspectiva(s) de cenário (obrigatório definir 4 perspectivas coerentes).`,
      )
    }

    const rawMembers = Array.isArray(rawBible.participatingRegisteredMembers)
      ? (rawBible.participatingRegisteredMembers as Array<Record<string, unknown>>)
      : []

    // Filtrar rigorosamente apenas músicos OFICIALMENTE cadastrados na BandSheet (jamais inventar convidados!)
    const matchedMembers: Array<{
      member: ArtistBandMember
      assetPath: string
      wardrobeLook: string
      instrumentInSong: string
      stagePosition: string
    }> = []
    const usedMemberIds = new Set<string>()
    for (const item of rawMembers) {
      const m = matchRegisteredBandMember(String(item.memberName ?? ''), ctx.artistProfile.bandMembers)
      if (!m || usedMemberIds.has(m.id)) continue
      const assetPath = resolveOfficialBandMemberAssetPath(m, ctx.artistProfile)
      if (!assetPath) continue
      usedMemberIds.add(m.id)
      matchedMembers.push({
        member: m,
        assetPath,
        wardrobeLook: String(item.wardrobeLook ?? '').trim() || `Figurino autoral harmonizado para ${m.name}`,
        instrumentInSong:
          String(item.instrumentInSong ?? '').trim() || m.officialInstrument || m.instrument || m.musicalRole || 'Instrumento',
        stagePosition: String(item.stagePosition ?? '').trim() || 'Posição definida no arco da banda',
      })
    }

    // Fallback seguro: se o artista é formação de banda com integrantes cadastrados e o conceito envolve banda,
    // mas o parser não casou nomes exatos, vincula os integrantes cadastrados com asset válido.
    if (
      matchedMembers.length === 0 &&
      ctx.artistProfile.bandMembers.length > 0 &&
      ctx.artistProfile.formationType !== 'solo'
    ) {
      for (const m of ctx.artistProfile.bandMembers) {
        const assetPath = resolveOfficialBandMemberAssetPath(m, ctx.artistProfile)
        if (!assetPath) continue
        matchedMembers.push({
          member: m,
          assetPath,
          wardrobeLook: `Look orgânico harmonizado com a paleta da produção para ${m.name}`,
          instrumentInSong: m.officialInstrument || m.instrument || m.musicalRole || 'Instrumento',
          stagePosition: 'Posicionamento espacial contínuo conforme planta da Bíblia Visual',
        })
      }
    }

    const rawMic = (rawBible.microphoneSpec ?? {}) as Record<string, unknown>
    const parsedBible: ParsedArtDirectionBible = {
      visualConceptSummary: String(rawBible.visualConceptSummary ?? '').trim(),
      geographyAndFloorPlan: String(rawBible.geographyAndFloorPlan ?? '').trim(),
      materialsAndPalette: sanitizeStringArray(rawBible.materialsAndPalette, ['Paleta orgânica cinematográfica']),
      lightingDirection: String(rawBible.lightingDirection ?? '').trim(),
      plausibleOpticsAndFramings: sanitizeStringArray(rawBible.plausibleOpticsAndFramings, [
        '35mm/50mm Medium Close-Up e Medium Shot para LipSync com rosto e boca visíveis',
      ]),
      singerWardrobeLook: String(rawBible.singerWardrobeLook ?? '').trim(),
      participatingRegisteredMembers: matchedMembers.map((m) => ({
        memberName: m.member.name,
        wardrobeLook: m.wardrobeLook,
        instrumentInSong: m.instrumentInSong,
        stagePosition: m.stagePosition,
      })),
      microphoneSpec: {
        needed: rawMic.needed !== false,
        label: String(rawMic.label ?? '').trim() || 'Microfone Personalizado da Produção',
        description:
          String(rawMic.description ?? '').trim() ||
          'Microfone discreto posicionado abaixo da linha da boca preservando leitura labial.',
      },
      instrumentsAndLineupNote: String(rawBible.instrumentsAndLineupNote ?? '').trim(),
      stagePositionsRule: String(rawBible.stagePositionsRule ?? '').trim(),
      cameraRules: sanitizeStringArray(rawBible.cameraRules, [
        'Priorizar Medium Close-Up e Medium Shot em cenas LipSync com rosto e boca claramente visíveis',
      ]),
      continuityRules: sanitizeStringArray(rawBible.continuityRules, [
        'Preservar identidade facial fiel à CharacterSheet oficial sem alterar ou espelhar tatuagens',
      ]),
      primaryScenarioLabel:
        String(rawBible.primaryScenarioLabel ?? '').trim() || 'Cenário Principal da Produção',
      scenarioPerspectives: rawPerspectives.slice(0, 4).map((p, idx) => ({
        slug: toSlug(String(p.slug ?? p.label ?? ''), `perspectiva_${idx + 1}`),
        label: String(p.label ?? '').trim() || `Perspectiva ${idx + 1} do Cenário`,
        cameraAngleDescription: String(p.cameraAngleDescription ?? '').trim(),
      })),
      complementaryRefs: (() => {
        const filtered = (Array.isArray(rawBible.complementaryRefs) ? rawBible.complementaryRefs : [])
          .slice(0, 2)
          .map((r, idx) => {
            const rec = r as Record<string, unknown>
            return {
              slug: toSlug(String(rec.slug ?? rec.label ?? ''), `comp_${idx + 1}`),
              label: String(rec.label ?? '').trim() || `Referência Complementar ${idx + 1}`,
              kind:
                rec.kind === 'secondary_location'
                  ? ('secondary_location' as const)
                  : ('prop_or_instrument' as const),
              description: String(rec.description ?? '').trim(),
            }
          })
          .filter((r) => {
            if (r.label.length < 2 || r.description.length < 6) return false
            // Regra 2: proibido criar referências complementares de instrumento cênico vazio / palco vazio para B-roll
            const combinedComp = `${r.label} ${r.description}`
              .normalize('NFD')
              .replace(/[\u0300-\u036f]/g, '')
              .toLowerCase()
            const isUnmannedStageInstrument =
              (r.kind === 'prop_or_instrument' || hasRegisteredBand) &&
              /\b(drum|drums|bateria|piano|organ|orgao|hammond|keyboard|teclado|guitar|violao|baixo|bass|amplificador|amplifier|microfone|microphone|mic\s+stand|pedestal|empty\s+stage|palco\s+vazio)\b/.test(
                combinedComp,
              )
            if (isUnmannedStageInstrument) return false
            if (
              isLiveShowVenue &&
              /\b(empty\s+stadium|empty\s+bleachers|estadio\s+vazio|arquibancada\s+vazia|palco\s+vazio)\b/.test(
                combinedComp,
              )
            ) {
              return false
            }
            return true
          })

        if (
          isLiveShowVenue &&
          !filtered.some((r) =>
            /\b(plateia|publico|multidao|crowd|audience|worship|arquibancada|ferradura|balcao)\b/i.test(
              `${r.label} ${r.description}`,
            ),
          )
        ) {
          filtered.unshift({
            slug: 'plateia_show_ao_vivo',
            label: 'Plateia Real — Show ao Vivo',
            kind: 'secondary_location',
            description:
              'Plateia real presente no espaço definido no conceito aprovado, em escuta e reação natural sob a iluminação real do espetáculo (sem mostrar o cantor principal nem o palco em close).',
          })
        }
        return filtered.slice(0, 2)
      })(),
    }

    if (
      parsedBible.geographyAndFloorPlan.length < 10 ||
      parsedBible.lightingDirection.length < 5 ||
      parsedBible.singerWardrobeLook.length < 10
    ) {
      throw new Error('A Bíblia Visual retornada pelos especialistas veio incompleta. Tente novamente.')
    }

    // === ESTÁGIO 2: Montagem Estrutural da Árvore de Dependências Visuais ===
    ctx.onProgress?.('art_direction_graph')
    const artistSlug = toSlug(ctx.artistProfile.stageName, 'cantor')
    const singerPermId = `perm-cantor-${artistSlug}`
    const singerEntityKey = `person:${ctx.channelId || ctx.projectId}:${artistSlug}`
    const scenarioEntityKey = `architecture:${ctx.projectId}:principal`
    const plannedModel = ctx.run.imageModel?.trim() || DEFAULT_AI_STUDIO_IMAGE_MODEL
    const plannedUnitCredits =
      typeof ctx.knownUnitImageCredits === 'number' &&
      Number.isFinite(ctx.knownUnitImageCredits) &&
      ctx.knownUnitImageCredits >= 0
        ? ctx.knownUnitImageCredits
        : null
    const aspectRatio = ctx.run.aspectRatio === '9:16' ? '9:16' : '16:9'

    const nodeSpecs: DynamicProductionGraphNodeSpec[] = []
    const roleBriefByRefId = new Map<string, string>()

    // 1. Raiz permanente do cantor + Look inédito + CharacterSheet da produção
    nodeSpecs.push({
      refId: singerPermId,
      bracketTag: null,
      label: `Identidade Permanente Oficial — ${ctx.artistProfile.stageName} (CharacterSheet)`,
      chainKind: 'singer_chain',
      nodeKind: 'permanent_singer_identity',
      roleCategory: 'permanent_identity',
      entityKey: singerEntityKey,
      upstreamRefIds: [],
      permanentFile: singerPermMeta,
    })

    nodeSpecs.push({
      refId: 'ref-01-cantor',
      bracketTag: '[cantor]',
      label: `${ctx.artistProfile.stageName} — Look Inédito (${ctx.approvedConcept.title.split('—')[0]?.trim() || ctx.projectName})`,
      chainKind: 'singer_chain',
      nodeKind: 'singer_wardrobe',
      roleCategory: 'singer_look',
      entityKey: singerEntityKey,
      upstreamRefIds: [singerPermId],
      aspectRatio: '1:1',
      plannedModel,
      estimatedCredits: plannedUnitCredits,
    })
    roleBriefByRefId.set(
      'ref-01-cantor',
      `Retrato editorial/cinematográfico de ${ctx.artistProfile.stageName} usando o LOOK INÉDITO desta produção: ${parsedBible.singerWardrobeLook}. Usar ingredientes oficiais de ${singerPermId} para preservar 100% rosto, cabelo, barba e tatuagens sem espelhamento.`,
    )

    nodeSpecs.push({
      refId: 'ref-02-cantor-character-sheet',
      bracketTag: '[cantor_character_sheet]',
      label: `${ctx.artistProfile.stageName} — Prancha 3 Ângulos com Look da Produção`,
      chainKind: 'singer_chain',
      nodeKind: 'singer_character_sheet',
      roleCategory: 'singer_sheet',
      entityKey: singerEntityKey,
      upstreamRefIds: [singerPermId, 'ref-01-cantor'],
      aspectRatio: '16:9',
      plannedModel,
      estimatedCredits: plannedUnitCredits,
    })
    roleBriefByRefId.set(
      'ref-02-cantor-character-sheet',
      `Prancha de continuidade 3 ângulos (frontal, 3/4 esquerdo e 3/4 direito) de ${ctx.artistProfile.stageName} com o look aprovado [cantor], garantindo fidelidade facial e tatuagem no lado anatômico exato.`,
    )

    // 2. Cadeia da banda (exclusivamente integrantes oficialmente cadastrados na BandSheet!)
    const bandPermIds: string[] = []
    const bandWardrobeIds: string[] = []
    matchedMembers.forEach((entry, idx) => {
      const mSlug = toSlug(entry.member.name, `musico_${idx + 1}`)
      const permId = `perm-musico-${mSlug}`
      const refId = `ref-banda-${String(idx + 1).padStart(2, '0')}-${mSlug}`
      const mEntity = `person:${ctx.channelId || ctx.projectId}:member:${entry.member.id || mSlug}`
      const mMeta = readPermanentFileMeta(entry.assetPath)
      bandPermIds.push(permId)
      bandWardrobeIds.push(refId)

      const memberHasFullSheet = Boolean(
        entry.member.characterSheetPath &&
          path.resolve(entry.member.characterSheetPath).toLowerCase() ===
            path.resolve(entry.assetPath).toLowerCase(),
      )
      nodeSpecs.push(
        {
          refId: permId,
          bracketTag: null,
          label: `Identidade Permanente Oficial — ${entry.member.name} (${memberHasFullSheet ? 'CharacterSheet Individual' : entry.member.musicalRole || entry.instrumentInSong})`,
          chainKind: 'band_chain',
          nodeKind: 'permanent_band_identity',
          roleCategory: 'permanent_identity',
          entityKey: mEntity,
          upstreamRefIds: [],
          permanentFile: mMeta,
        },
        {
          refId,
          bracketTag: `[${mSlug}]`,
          label: `${entry.member.name} — Look Individual + ${entry.instrumentInSong}`,
          chainKind: 'band_chain',
          nodeKind: 'musician_wardrobe',
          roleCategory: 'band_member_look',
          entityKey: mEntity,
          upstreamRefIds: [permId],
          aspectRatio: '1:1',
          plannedModel,
          estimatedCredits: plannedUnitCredits,
        },
      )
      roleBriefByRefId.set(
        refId,
        `Músico oficial ${entry.member.name} (${entry.member.musicalRole || 'músico'}) tocando/segurando ${entry.instrumentInSong}, vestindo EXCLUSIVAMENTE o novo look da produção (NÃO copiar a roupa da prancha permanente): ${entry.wardrobeLook}. Posição espacial: ${entry.stagePosition}. Preservar 100% rosto, corpo, cabelo, barba, tatuagens (sem espelhar) e instrumento oficial do CharacterSheet individual (${permId}).`,
      )
    })

    const fileExistsLocal = (p: string) => Boolean(p?.trim()) && fs.existsSync(path.resolve(p.trim()))
    const consolidatedBandSheet = resolveBandConsolidatedSheetAsset(ctx.artistProfile, fileExistsLocal)

    if (bandWardrobeIds.length >= 2) {
      const ensembleEntityKey = `ensemble:${ctx.channelId || ctx.projectId}:banda`
      const ensembleUpstreams: string[] = []
      if (consolidatedBandSheet) {
        const bandSheetMeta = readPermanentFileMeta(consolidatedBandSheet.localPath)
        nodeSpecs.push({
          refId: 'perm-banda-sheet',
          bracketTag: null,
          label: `Identidade Permanente Oficial — ${ctx.artistProfile.stageName} (BandSheet Consolidada)`,
          chainKind: 'band_chain',
          nodeKind: 'permanent_band_identity',
          roleCategory: 'permanent_band_sheet',
          entityKey: ensembleEntityKey,
          upstreamRefIds: [],
          permanentFile: bandSheetMeta,
        })
        ensembleUpstreams.push('perm-banda-sheet', ...bandWardrobeIds)
      } else {
        ensembleUpstreams.push(...bandPermIds, ...bandWardrobeIds)
      }

      nodeSpecs.push({
        refId: 'ref-03-banda',
        bracketTag: '[banda]',
        label: `Banda Completa Harmonizada (${bandWardrobeIds.length} integrantes oficiais)`,
        chainKind: 'band_chain',
        nodeKind: 'band_ensemble',
        roleCategory: 'band_ensemble',
        entityKey: ensembleEntityKey,
        upstreamRefIds: ensembleUpstreams,
        aspectRatio,
        plannedModel,
        estimatedCredits: plannedUnitCredits,
      })
      roleBriefByRefId.set(
        'ref-03-banda',
        `Composição coletiva dos ${bandWardrobeIds.length} integrantes oficiais da banda (${matchedMembers.map((m) => `${m.member.name} com ${m.instrumentInSong}`).join('; ')}) preservando rostos, proporções, tatuagens e instrumentos da BandSheet oficial consolidada, vestidos EXCLUSIVAMENTE nos seus novos looks individuais aprovados desta produção (NÃO copiar roupas antigas da BandSheet) e mantendo o posicionamento espacial da Bíblia Visual.`,
      )
    }

    // 3. Microfone personalizado (quando necessário)
    const hasMicNode = parsedBible.microphoneSpec.needed
    if (hasMicNode) {
      nodeSpecs.push({
        refId: 'ref-microfone',
        bracketTag: '[microfone]',
        label: parsedBible.microphoneSpec.label,
        chainKind: 'vehicles_and_props_chain',
        nodeKind: 'vehicle_or_prop',
        roleCategory: 'microphone',
        entityKey: `prop:${ctx.projectId}:microfone`,
        upstreamRefIds: [],
        aspectRatio: '1:1',
        plannedModel,
        estimatedCredits: plannedUnitCredits,
      })
      roleBriefByRefId.set(
        'ref-microfone',
        `Microfone personalizado da produção: ${parsedBible.microphoneSpec.description}. Design limpo e realista, pedestal/cápsula compacta que não obstrua a boca do cantor em cenas de LipSync.`,
      )
    }

    // 4. Cenário Principal + 4 Perspectivas Coerentes
    nodeSpecs.push({
      refId: 'ref-cenario-principal',
      bracketTag: '[cenario_principal]',
      label: `Cenário Principal — ${parsedBible.primaryScenarioLabel}`,
      chainKind: 'architecture_chain',
      nodeKind: 'primary_architecture',
      roleCategory: 'scenario_primary',
      entityKey: scenarioEntityKey,
      upstreamRefIds: [],
      aspectRatio,
      plannedModel,
      estimatedCredits: plannedUnitCredits,
    })
    roleBriefByRefId.set(
      'ref-cenario-principal',
      isLiveShowVenue
        ? `Cenário principal de SHOW GOSPEL AO VIVO "${parsedBible.primaryScenarioLabel}" com marcação central de palco livre em primeiro plano (sem cantor principal, sem músicos no palco e SEM instrumentos vazios parados), mas com arquibancadas e pista ao fundo REALISTAMENTE LOTADAS por plateia em adoração em bokeh cinematográfico e iluminação real de grande concerto gospel (holofotes, refletores de truss, contra-luz quente — PROIBIDO estádio vazio ou arquibancadas desertas!): ${parsedBible.geographyAndFloorPlan}. Iluminação: ${parsedBible.lightingDirection}. Paleta/materiais: ${parsedBible.materialsAndPalette.join(', ')}.`
        : `Arquitetura principal limpa (sem pessoas e SEM instrumentos musicais vazios/parados como bateria, piano ou pedestal de microfone solitário) do cenário "${parsedBible.primaryScenarioLabel}": ${parsedBible.geographyAndFloorPlan}. Iluminação: ${parsedBible.lightingDirection}. Paleta/materiais: ${parsedBible.materialsAndPalette.join(', ')}.`,
    )

    const usedPerspIds = new Set<string>()
    parsedBible.scenarioPerspectives.forEach((persp, idx) => {
      let refId = `ref-cenario-persp-${idx + 1}`
      while (usedPerspIds.has(refId)) refId = `${refId}_${idx + 1}`
      usedPerspIds.add(refId)
      const tag = `[cenario_persp_${idx + 1}]`
      nodeSpecs.push({
        refId,
        bracketTag: tag,
        label: `Perspectiva ${idx + 1}/4 — ${persp.label}`,
        chainKind: 'architecture_chain',
        nodeKind: 'complementary_architecture',
        roleCategory: 'scenario_perspective',
        entityKey: scenarioEntityKey,
        upstreamRefIds: ['ref-cenario-principal'],
        aspectRatio,
        plannedModel,
        estimatedCredits: plannedUnitCredits,
      })
      roleBriefByRefId.set(
        refId,
        isLiveShowVenue
          ? `Perspectiva ${idx + 1} de 4 do MESMO cenário de show gospel ao vivo [cenario_principal] (marcação de palco livre sem cantor/banda e sem instrumentos parados sozinhos, mantendo arquibancadas/plateia ao fundo preenchidas em bokeh de concerto e iluminação real de show gospel, NUNCA arquibancadas vazias): ${persp.label} — ${persp.cameraAngleDescription}.`
          : `Perspectiva arquitetônica ${idx + 1} de 4 do MESMO cenário [cenario_principal] (sem pessoas e sem instrumentos musicais parados/vazios em quadro), preservando 100% arquitetura, materiais, paleta e luz motivada: ${persp.label} — ${persp.cameraAngleDescription}.`,
      )
    })

    // 5. Plano Geral com Cantor e Banda Posicionados Corretamente no Cenário
    const stageWideUpstreams: string[] = [singerPermId, 'ref-01-cantor', 'ref-cenario-principal']
    if (bandWardrobeIds.length >= 2) {
      stageWideUpstreams.push('ref-03-banda')
    } else if (bandWardrobeIds.length === 1) {
      stageWideUpstreams.push(bandWardrobeIds[0]!)
    }
    if (hasMicNode) {
      stageWideUpstreams.push('ref-microfone')
    }
    nodeSpecs.push({
      refId: 'ref-plano-geral-palco',
      bracketTag: '[plano_geral_palco]',
      label: `Plano Geral — ${ctx.artistProfile.stageName}${matchedMembers.length > 0 ? ' e Banda' : ''} Posicionados no Cenário`,
      chainKind: 'architecture_chain',
      nodeKind: 'stage_master_composition',
      roleCategory: 'stage_wide_shot',
      entityKey: `stage_composition:${ctx.projectId}:master_wide`,
      upstreamRefIds: stageWideUpstreams,
      aspectRatio,
      plannedModel,
      estimatedCredits: plannedUnitCredits,
    })
    roleBriefByRefId.set(
      'ref-plano-geral-palco',
      `Plano geral cinematográfico de estabelecimento mostrando ${ctx.artistProfile.stageName} ([cantor])${matchedMembers.length > 0 ? ' e os músicos oficiais ([banda])' : ''} posicionados exatamente no cenário [cenario_principal]${hasMicNode ? ' com o [microfone]' : ''}, obedecendo estritamente: ${parsedBible.stagePositionsRule}.`,
    )

    // 6. Referências complementares (se necessárias pelo conceito)
    parsedBible.complementaryRefs.forEach((comp, idx) => {
      const refId = `ref-comp-${String(idx + 1).padStart(2, '0')}-${comp.slug.slice(0, 28)}`
      const tag = `[comp_${comp.slug.slice(0, 24)}]`
      const isSecondaryLoc = comp.kind === 'secondary_location'
      nodeSpecs.push({
        refId,
        bracketTag: tag,
        label: comp.label,
        chainKind: isSecondaryLoc ? 'architecture_chain' : 'vehicles_and_props_chain',
        nodeKind: isSecondaryLoc ? 'primary_architecture' : 'vehicle_or_prop',
        roleCategory: 'complementary_ref',
        entityKey: `${isSecondaryLoc ? 'architecture' : 'prop'}:${ctx.projectId}:${comp.slug}_${idx + 1}`,
        upstreamRefIds: [],
        aspectRatio: isSecondaryLoc ? aspectRatio : '1:1',
        plannedModel,
        estimatedCredits: plannedUnitCredits,
      })
      roleBriefByRefId.set(
        refId,
        isLiveShowVenue && isSecondaryLoc
          ? `Referência complementar de B-roll de show gospel ao vivo (plateia real adorando com mãos levantadas, rostos emocionados e iluminação de concerto ao vivo, sem mostrar o cantor principal nem a banda no palco): ${comp.label} — ${comp.description}.`
          : `Referência complementar de ${isSecondaryLoc ? 'ambiente secundário externo/narrativo (sem cantor/banda e sem instrumentos vazios)' : 'elemento narrativo cênico não-instrumental (sem rostos humanos e sem instrumentos parados)'}: ${comp.label} — ${comp.description}.`,
      )
    })

    // === ESTÁGIO 3: Engenharia de Prompts Profissionais Dinâmicos por Nó (em lotes focados para evitar timeout) ===
    ctx.onProgress?.('art_direction_prompts')
    const generatableSpecs = nodeSpecs.filter((s) => !s.permanentFile)
    const promptByRefId = new Map<
      string,
      { plannedPrompt: string; plannedPromptPtSummary: string; continuityRules: string[] }
    >()

    const userRefPromptsDirectiveBlock = buildMandatoryUserCreativeDirectiveBlock(
      ctx.run.userCreativeNotes,
      'reference_prompts',
    )
    const bibleContextBlock = [
      '=== BÍBLIA VISUAL APROVADA ===',
      `Conceito visual: ${clampText(parsedBible.visualConceptSummary, 480)}`,
      `Cenário & Planta: ${clampText(parsedBible.geographyAndFloorPlan, 620)}`,
      `Materiais & Paleta: ${parsedBible.materialsAndPalette.join(', ')}`,
      `Iluminação: ${clampText(parsedBible.lightingDirection, 420)}`,
      `Óptica: ${parsedBible.plausibleOpticsAndFramings.join(' ; ')}`,
      `Posicionamento espacial: ${clampText(parsedBible.stagePositionsRule, 480)}`,
      `Microfone: ${clampText(parsedBible.microphoneSpec.description, 260)}`,
      `Regras de continuidade: ${parsedBible.continuityRules.slice(0, 6).join(' | ')}`,
      ...(userRefPromptsDirectiveBlock ? ['', userRefPromptsDirectiveBlock] : []),
    ].join('\n')

    const runPromptBatch = async (
      batchSpecs: DynamicProductionGraphNodeSpec[],
      batchLabel: string,
      schemaSuffix: string,
    ): Promise<void> => {
      if (batchSpecs.length === 0) return
      const nodesPromptList = batchSpecs
        .map((s, idx) => {
          const upTags = s.upstreamRefIds
            .map((uid) => {
              const up = nodeSpecs.find((x) => x.refId === uid)
              return up?.bracketTag ? `${uid} ${up.bracketTag}` : uid
            })
            .join(', ')
          return `${idx + 1}. refId="${s.refId}" | tag="${s.bracketTag || ''}" | kind="${s.nodeKind}" | aspect="${s.aspectRatio || aspectRatio}" | deps=[${upTags || 'nenhuma'}]\n   Objetivo: ${roleBriefByRefId.get(s.refId) || s.label}`
        })
        .join('\n')

      const promptsEngineeringPrompt = [
        `Você é o Especialista de Engenharia de Prompts e Continuidade Visual do Atlas AI Studio (${batchLabel}).`,
        `Crie um prompt profissional cinematográfico em INGLÊS (\`plannedPrompt\`, 75 a 125 palavras densas e fotográficas) para o Google Flow (${plannedModel}), um resumo claro em PORTUGUÊS (\`plannedPromptPtSummary\`, 1 frase) e 2 a 3 regras objetivas de continuidade (\`continuityRules\`) para CADA UM dos ${batchSpecs.length} nós listados abaixo.`,
        '',
        'REGRAS DE QUALIDADE DOS PROMPTS:',
        '- Escreva `plannedPrompt` em inglês técnico cinematográfico natural (natural photorealistic 35mm film photography, physically accurate motivated lighting, authentic materials, realistic shadows, balanced exposure, clean natural atmosphere, exact color palette, natural skin, no text/watermarks, no generic clichés).',
        '- ATMOSFERA LIMPA OBRIGATÓRIA: NÃO inclua floating particles, airborne dust, dust motes, decorative sparkles, glowing embers, added haze, artificial fog, artificial smoke, exaggerated volumetric light beams, god rays ou dreamlike glow em cenários ou retratos (uma imagem de referência contaminada por partículas/raios artificiais contamina todas as cenas futuras!). Fenômenos naturais reais (chuva, neve, fogueira real, névoa natural externa) somente se explicitamente previstos na Bíblia Visual.',
        '- Nós de cantor/músicos: enfatizar fidelidade 100% à imagem oficial enviada como ingrediente (exact facial likeness, hair, beard, age, left-side neck tattoo NEVER mirrored), descrevendo integralmente o look inédito desta produção e o instrumento oficial.',
        '- `singer_character_sheet`: prancha limpa multi-ângulo (front, left 3/4, right 3/4) sem texto nem legendas sobrepostas, mesmo figurino e iluminação neutra-quente.',
        isLiveShowVenue
          ? '- Cenários (`primary_architecture` e 4 `complementary_architecture` em `live_show`): manter a área de palco em primeiro plano livre de cantor/banda e SEM instrumentos musicais vazios parados, porém com o estádio/arena/arquibancadas ao fundo REALISTAMENTE PREENCHIDOS por plateia de show gospel em bokeh cinematográfico e iluminação real de concerto ao vivo (overhead truss spotlights, warm stage backlights, crowd wash lighting — NUNCA descreva "empty stadium", "empty bleachers" ou "no people"!).'
          : '- Cenários (`primary_architecture` e 4 `complementary_architecture`): especificar explicitamente "empty architectural space, no people, no musicians, and no standalone unmanned musical instruments (no empty drum kit, piano, organ, or mic stand)", preservando exatamente os mesmos materiais, janelas, paleta e direção de luz em todas as 4 perspectivas.',
        '- `stage_master_composition`: compor cantor + banda + cenário + microfone exatamente nas posições espaciais da Bíblia Visual, com escala humana realista e iluminação unificada.',
        '- Retorne EXATAMENTE um item em `prompts` para cada `refId` listado abaixo, usando o `refId` exato.',
        '',
        bibleContextBlock,
        '',
        `=== NÓS DESTE LOTE (${batchSpecs.length}) ===`,
        clampText(nodesPromptList, 6500),
        '',
        'IMPORTANTE: NÃO invoque ferramentas, NÃO leia arquivos do disco e NÃO execute comandos. Todos os dados já estão neste prompt — retorne EXCLUSIVAMENTE JSON válido no schema solicitado.',
      ].join('\n')

      const batchStartedAt = Date.now()
      const rawPromptsOutcome = await this.aiRouter.runStructuredStep({
        provider: stageDirector.provider,
        stageId: 'visual_bible',
        model: stageDirector.model,
        effort: stageDirector.effort ?? 'low',
        schemaFile: `ai-studio-reference-prompts-${schemaSuffix}-schema.json`,
        schema: REFERENCE_PROMPTS_JSON_SCHEMA,
        prompt: clampText(promptsEngineeringPrompt, 15_500),
        invalidMessage: `O especialista de Engenharia de Prompts não retornou os prompts (${batchLabel}) em JSON estruturado.`,
        timeoutMs: 195_000,
        printTimeout: '3m',
      })
      const rawPromptsObj = rawPromptsOutcome.data
      logger.info('ai_studio.art_direction.prompts_batch_done', {
        runId: ctx.run.id,
        batchLabel,
        nodesRequested: batchSpecs.length,
        durationMs: Date.now() - batchStartedAt,
      })

      const promptItems = Array.isArray(rawPromptsObj.prompts)
        ? (rawPromptsObj.prompts as Array<Record<string, unknown>>)
        : []
      for (const p of promptItems) {
        const refId = String(p.refId ?? '').trim()
        const plannedPrompt = String(p.plannedPrompt ?? '').trim()
        const plannedPromptPtSummary = String(p.plannedPromptPtSummary ?? '').trim()
        const continuityRules = sanitizeStringArray(p.continuityRules, [])
        if (refId && plannedPrompt.length >= 40) {
          promptByRefId.set(refId, {
            plannedPrompt,
            plannedPromptPtSummary: plannedPromptPtSummary || refId,
            continuityRules,
          })
        }
      }
    }

    // Divide em lotes focados de até 6 nós (ex.: Elenco/Figurinos/Microfone e Cenografia/4 Perspectivas/Plano Geral)
    const MAX_PROMPTS_PER_BATCH = 6
    const promptBatches: Array<{ label: string; suffix: string; specs: DynamicProductionGraphNodeSpec[] }> = []
    for (let i = 0; i < generatableSpecs.length; i += MAX_PROMPTS_PER_BATCH) {
      const idx = Math.floor(i / MAX_PROMPTS_PER_BATCH) + 1
      promptBatches.push({
        label: `Lote ${idx}/${Math.ceil(generatableSpecs.length / MAX_PROMPTS_PER_BATCH)}`,
        suffix: `batch-${idx}`,
        specs: generatableSpecs.slice(i, i + MAX_PROMPTS_PER_BATCH),
      })
    }

    for (const batch of promptBatches) {
      await runPromptBatch(batch.specs, batch.label, batch.suffix)
    }

    // Uma única tentativa direcionada se algum nó específico ficou de fora
    let missingPrompts = generatableSpecs.filter((s) => !promptByRefId.has(s.refId))
    if (missingPrompts.length > 0 && missingPrompts.length <= 6) {
      await runPromptBatch(missingPrompts, 'Complemento de nós pendentes', 'repair')
      missingPrompts = generatableSpecs.filter((s) => !promptByRefId.has(s.refId))
    }

    if (missingPrompts.length > 0) {
      throw new Error(
        `Engenharia de Prompts retornou prompts incompletos — faltam ${missingPrompts.length} referência(s): ${missingPrompts.map((m) => m.refId).join(', ')}. Tente executar a Direção de Arte novamente.`,
      )
    }

    // Injeta prompts validados em cada nó gerável (higienizados pela política global de realismo fotográfico)
    const artDirectionContext = [
      ctx.approvedConcept.title,
      ctx.approvedConcept.artisticConcept,
      ctx.approvedConcept.summaryScript,
      parsedBible.visualConceptSummary,
      parsedBible.geographyAndFloorPlan,
      parsedBible.lightingDirection,
    ]
      .filter(Boolean)
      .join(' | ')
    for (const spec of nodeSpecs) {
      if (spec.permanentFile) continue
      const built = promptByRefId.get(spec.refId)!
      const realism = applyGlobalImageRealismPolicy({
        prompt: built.plannedPrompt,
        artisticContext: artDirectionContext,
      })
      spec.plannedPrompt = realism.prompt
      spec.plannedPromptPtSummary = built.plannedPromptPtSummary
      spec.continuityRules = built.continuityRules
    }

    // === ESTÁGIO 4: Validação Estrutural do Grafo + Persistência da Bíblia e do Grafo ===
    ctx.onProgress?.('art_direction_validating')
    const dbScenes = aiStudioRepository.listStoryboardScenes(ctx.run.id, ctx.ownerUserId)
    const storyboardScenes = dbScenes.map((s) => ({
      sceneId: s.id,
      plannedReferences: Array.isArray(s.attributes?.plannedReferences)
        ? (s.attributes.plannedReferences as string[])
        : [],
    }))

    const graph = buildDynamicProductionDependencyGraph({
      projectId: ctx.projectId,
      runId: ctx.run.id,
      nodeSpecs,
      storyboardScenes,
    })

    const validation = validateVisualDependencyGraph(graph)
    if (!validation.valid) {
      throw new Error(
        `Árvore de dependências visuais inválida: ${validation.issues.map((i) => i.message).join('; ')}`,
      )
    }

    const plannedReferencesCount = generatableSpecs.length
    const allHaveConfirmedCost = generatableSpecs.every(
      (s) => typeof s.estimatedCredits === 'number' && Number.isFinite(s.estimatedCredits),
    )
    const estimatedReferenceCreditsTotal = allHaveConfirmedCost
      ? generatableSpecs.reduce((sum, s) => sum + (s.estimatedCredits ?? 0), 0)
      : null

    // Monta mapa consolidado de figurinos por papel (Cantor + cada integrante cadastrado)
    const wardrobeByRole: Record<string, string> = {
      [`Cantor — ${ctx.artistProfile.stageName}`]: parsedBible.singerWardrobeLook,
    }
    for (const m of matchedMembers) {
      wardrobeByRole[`${m.member.name} (${m.instrumentInSong})`] = m.wardrobeLook
    }

    const saveBibleRes = await executor.execute(
      'save_visual_bible',
      {
        projectId: ctx.projectId,
        runId: ctx.run.id,
        ownerUserId: ctx.ownerUserId,
        requestId: `auto-visual-bible-${ctx.run.id}-${Date.now()}`,
        visualConceptSummary: parsedBible.visualConceptSummary,
        geographyAndFloorPlan: parsedBible.geographyAndFloorPlan,
        materialsAndPalette: parsedBible.materialsAndPalette,
        lightingDirection: parsedBible.lightingDirection,
        plausibleOpticsAndFramings: parsedBible.plausibleOpticsAndFramings,
        wardrobeByRole,
        microphoneSpec: `${parsedBible.microphoneSpec.label}: ${parsedBible.microphoneSpec.description}`,
        instrumentsAndLineupNote: parsedBible.instrumentsAndLineupNote,
        stagePositionsRule: parsedBible.stagePositionsRule,
        cameraRules: parsedBible.cameraRules,
        continuityRules: parsedBible.continuityRules,
        estimatedReferenceCreditsTotal,
        plannedReferencesCount,
        lockedReferenceIds: nodeSpecs.filter((n) => n.permanentFile).map((n) => n.refId),
      },
      authContext,
    )
    if (saveBibleRes.status !== 'ok') {
      throw new Error(saveBibleRes.error?.message || 'Falha ao persistir a Bíblia Visual no banco de dados.')
    }

    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId: ctx.ownerUserId,
      projectId: ctx.projectId,
      runId: ctx.run.id,
      graph,
    })

    // Artefatos estruturados em disco (04_Referencias e 05_Prompts) sem alterar pranchas oficiais
    const rootDir = ctx.projectFolderPath?.trim()
      ? path.resolve(ctx.projectFolderPath.trim())
      : path.join(process.cwd(), 'workspace', 'projects', ctx.projectId)
    try {
      writeAtomicJsonArtifact(rootDir, '04_Referencias', 'DEPENDENCY_GRAPH_STATE.json', {
        projectId: ctx.projectId,
        runId: ctx.run.id,
        validation,
        estimatedReferenceCreditsTotal,
        plannedReferencesCount,
        savedAt: new Date().toISOString(),
        graph,
      })
      writeAtomicJsonArtifact(rootDir, '05_Prompts', 'reference-prompts-plan.json', {
        projectId: ctx.projectId,
        runId: ctx.run.id,
        conceptId: ctx.approvedConcept.id,
        conceptTitle: ctx.approvedConcept.title,
        plannedModel,
        estimatedReferenceCreditsTotal,
        generatedAt: new Date().toISOString(),
        references: generatableSpecs.map((s) => ({
          refId: s.refId,
          bracketTag: s.bracketTag,
          label: s.label,
          nodeKind: s.nodeKind,
          roleCategory: s.roleCategory,
          upstreamRefIds: s.upstreamRefIds,
          aspectRatio: s.aspectRatio,
          estimatedCredits: s.estimatedCredits,
          plannedPromptPtSummary: s.plannedPromptPtSummary,
          plannedPrompt: s.plannedPrompt,
          continuityRules: s.continuityRules,
        })),
      })
    } catch {
      /* artefatos auxiliares em disco não impedem a persistência primária no SQLite */
    }

    const visualBible = aiStudioRepository.getLatestVisualBible(ctx.run.id)
    if (!visualBible) {
      throw new Error('Falha ao confirmar a Bíblia Visual persistida no SQLite.')
    }

    return {
      visualBible,
      dependencyGraph: graph,
      topologicalOrder: validation.topologicalOrder,
      plannedReferencesCount,
      estimatedReferenceCreditsTotal,
    }
  }

  /**
   * Motor autoral multimodal P06 (independente de provedor):
   * - Anexa exclusivamente as pranchas canônicas oficiais (CharacterSheet, BandSheet e fichas dos músicos)
   *   via `AiStudioStructuredAiRouter` (Codex `-i`, Claude `Read + --add-dir`, Antigravity escopado).
   * - Executa em turno estruturado único (com até 1 turno de reparo técnico devolvido à IA se houver erro objetivo).
   * - Separa o grafo em 5 níveis alinhados ao Mapa de Cobertura P05 v2 sem impor quantidade fixa de referências/câmeras.
   * - Mantém cache versionado em `04_Referencias/visual-bible-ai.json` e zero geração externa no Flow/RunPod.
   */
  private async generateVisualBibleP06Multimodal(
    ctx: ArtDirectionContext,
    executor: AtlasToolsExecutor,
  ): Promise<ArtDirectionResult> {
    const stageDirector = resolveEffectiveStageDirector(ctx.run.productionConfig, 'visual_bible')
    const authContext = { authenticatedUserId: ctx.ownerUserId, authVerified: true }
    const plannedModel = ctx.run.imageModel?.trim() || DEFAULT_AI_STUDIO_IMAGE_MODEL
    const plannedUnitCredits =
      typeof ctx.knownUnitImageCredits === 'number' &&
      Number.isFinite(ctx.knownUnitImageCredits) &&
      ctx.knownUnitImageCredits >= 0
        ? ctx.knownUnitImageCredits
        : null
    const rootDir = ctx.projectFolderPath?.trim()
      ? path.resolve(ctx.projectFolderPath.trim())
      : path.join(process.cwd(), 'workspace', 'projects', ctx.projectId)

    // 1. Coleta exclusivamente as pranchas canônicas oficiais sem duplicar os 27 arquivos
    const visualBundle = collectCanonicalArtistVisualReferences(ctx.artistProfile)
    if (visualBundle.inspectedImages.length === 0) {
      throw new Error(
        `O artista "${ctx.artistProfile.stageName}" não possui CharacterSheet oficial acessível em disco para inspeção multimodal P06.`,
      )
    }

    const effectiveEffort =
      stageDirector.effort ?? (stageDirector.provider === 'codex' ? 'low' : null)
    const cacheKey = computeVisualBibleP06CacheKey({
      runId: ctx.run.id,
      approvedConceptId: ctx.approvedConcept.id,
      coverageMapVersion: ctx.coverageMap?.version ?? null,
      coverageMapHash: ctx.coverageMap?.provenance.rawResponseSha256 ?? null,
      provider: stageDirector.provider,
      model: stageDirector.model ?? null,
      effort: effectiveEffort,
      inspectedImageSha256s: visualBundle.inspectedImages.map((i) => i.sha256),
      imageModel: plannedModel,
      userCreativeNotes: ctx.run.userCreativeNotes,
    })

    const antiRepetitionBlock = buildPastProductionsAntiRepetitionBlock(
      ctx.channelId,
      ctx.projectId,
      ctx.ownerUserId,
    )

    const prompt = buildVisualBibleP06Prompt({
      projectName: ctx.projectName,
      run: ctx.run,
      approvedConcept: ctx.approvedConcept,
      artistProfile: ctx.artistProfile,
      visualBundle,
      coverageMap: ctx.coverageMap ?? null,
      musicalInterpretation: ctx.musicalInterpretation ?? null,
      durationSec: ctx.durationSec,
      antiRepetitionBlock,
    })

    const cached = !ctx.forceRegenerate ? readPersistedVisualBibleArtifact(rootDir) : null
    const artifactPath = path.join(rootDir, '04_Referencias', 'visual-bible-ai.json')
    const registeredNames = (ctx.artistProfile.bandMembers ?? []).map((m) => m.name)
    const conceptText = `${ctx.approvedConcept.title} ${ctx.approvedConcept.artisticConcept ?? ''} ${(ctx.approvedConcept.locations ?? []).join(' ')}`

    let activeRaw: Record<string, unknown>
    let rawResponseText: string
    let durationMs = 0
    let cacheHit = false
    let realVisionExecuted = false
    let multimodalTransportUsed: 'cli_image_flag' | 'cli_read_tool_add_dir' | 'cli_scoped_media_dir' | 'free_models_api' | 'none' = 'none'
    let canonicalModel: string | null = stageDirector.model ?? null
    let requestedModel: string | null = stageDirector.model ?? null
    let revisionsRequestedCount = 0
    const validationNotes: string[] = []
    const revisionPromptsAndResponses: PersistedVisualBibleP06Artifact['revisionPromptsAndResponses'] = []

    if (cached && cached.cacheKey === cacheKey && cached.rawAiResponse) {
      cacheHit = true
      activeRaw = JSON.parse(cached.rawAiResponse) as Record<string, unknown>
      rawResponseText = cached.rawAiResponse
      durationMs = cached.dossier.provenance.durationMs
      realVisionExecuted = cached.dossier.provenance.realVisionExecuted
      multimodalTransportUsed = cached.dossier.provenance.multimodalTransportUsed
      canonicalModel = cached.dossier.provenance.canonicalModel
      requestedModel = cached.dossier.provenance.requestedModel
      revisionsRequestedCount = cached.dossier.provenance.revisionsRequestedCount
      validationNotes.push(...cached.dossier.provenance.validationNotes, 'Cache hit válido reutilizado (0 nova chamada externa à IA).')
      logger.info('ai_studio.visual_bible_p06.cache_hit', {
        runId: ctx.run.id,
        cacheKey,
        provider: stageDirector.provider,
        imagesCount: visualBundle.inspectedImages.length,
      })
    } else {
      ctx.onProgress?.('art_direction_bible')
      // Derivados JPEG leves cacheados (<=1440px) somente para inspeção visual da IA — originais seguem 100% intocados
      const visionCacheDir = path.join(rootDir, '04_Referencias', '_vision_cache')
      const preparedVision = await prepareVisionImageBatch(visualBundle.imagePaths, {
        cacheDir: visionCacheDir,
        maxLongEdgePx: 1440,
        qscale: 4,
      })
      const visionImagePaths = preparedVision.map((item) => item.visionPath)
      const visionAllowedRoots = Array.from(
        new Set([...visualBundle.allowedImageRoots, visionCacheDir]),
      )

      const startedAt = Date.now()
      const firstTurn = await this.aiRouter.runStructuredStep({
        provider: stageDirector.provider,
        stageId: 'visual_bible',
        model: stageDirector.model,
        effort: effectiveEffort,
        schemaFile: 'ai-studio-art-direction-bible-p06-schema.json',
        schema: ART_DIRECTION_BIBLE_P06_JSON_SCHEMA,
        prompt,
        invalidMessage: 'A Direção de Arte P06 não retornou uma Bíblia Visual válida em JSON estruturado.',
        allowedProjectRoot: rootDir,
        allowedImageRoots: visionAllowedRoots,
        imagePaths: visionImagePaths,
        timeoutMs: 420_000,
        printTimeout: '7m',
        trackLiveness: true,
        requestKey: `visual-bible-p06:${ctx.run.id}:v1`,
      })
      activeRaw = firstTurn.data
      rawResponseText = JSON.stringify(activeRaw)
      durationMs = Date.now() - startedAt
      realVisionExecuted = (firstTurn.provenance.imagesAttachedCount ?? 0) > 0
      multimodalTransportUsed = firstTurn.provenance.multimodalTransportUsed ?? 'none'
      canonicalModel = firstTurn.provenance.canonicalModel
      requestedModel = firstTurn.provenance.requestedModel

      // Persistência defensiva imediata da resposta bruta da IA para nunca perder turno longo em erro local de grafo
      try {
        writeAtomicJsonArtifact(rootDir, '04_Referencias', 'visual-bible-raw-last.json', {
          cacheKey,
          savedAt: new Date().toISOString(),
          provider: stageDirector.provider,
          canonicalModel,
          durationMs,
          realVisionExecuted,
          multimodalTransportUsed,
          rawResponseText,
        })
      } catch {
        /* não bloqueia */
      }

      // Validação objetiva — se houver erro técnico objetivo, devolve 1x à própria IA (ZERO reescrita silenciosa)
      const draftBuilt = buildVisualBibleP06FromRawAi({
        raw: activeRaw,
        run: ctx.run,
        projectId: ctx.projectId,
        channelId: ctx.channelId,
        approvedConcept: ctx.approvedConcept,
        artistProfile: ctx.artistProfile,
        visualBundle,
        coverageMap: ctx.coverageMap ?? null,
        plannedModel,
        plannedUnitCredits,
        provider: stageDirector.provider,
        requestedModel,
        canonicalModel,
        effort: effectiveEffort,
        durationMs,
        prompt,
        rawResponseText,
        cacheKey,
        cacheHit: false,
        realVisionExecuted,
        multimodalTransportUsed,
        revisionsRequestedCount: 0,
        validationNotes: [],
        artifactPath,
      })
      const check = validateVisualBibleP06Dossier({
        dossier: draftBuilt.dossier,
        registeredBandMemberNames: registeredNames,
        conceptText,
      })
      if (!check.valid) {
        const errs = check.issues
          .filter((i) => i.severity === 'error')
          .map((i) => `- [${i.code}]${i.targetId ? ` (${i.targetId})` : ''}: ${i.message}`)
        revisionsRequestedCount = 1
        const repairStarted = Date.now()
        const repairPrompt = [
          'Corrija EXCLUSIVAMENTE os apontamentos técnicos objetivos encontrados na Bíblia Visual P06 abaixo, preservando 100% da sua direção artística e das observações visuais das imagens anexadas.',
          '',
          '=== APONTAMENTOS TÉCNICOS OBRIGATÓRIOS ===',
          ...errs,
          '',
          '=== SUA RESPOSTA ANTERIOR (JSON) ===',
          rawResponseText.slice(0, 48_000),
          '',
          'Retorne EXCLUSIVAMENTE o JSON completo corrigido no mesmo schema.',
        ].join('\n')
        const repairTurn = await this.aiRouter.runStructuredStep({
          provider: stageDirector.provider,
          stageId: 'visual_bible',
          model: stageDirector.model,
          effort: effectiveEffort,
          schemaFile: 'ai-studio-art-direction-bible-p06-repair-schema.json',
          schema: ART_DIRECTION_BIBLE_P06_JSON_SCHEMA,
          prompt: repairPrompt,
          invalidMessage: 'A reformulação técnica da Bíblia Visual P06 não retornou JSON válido.',
          allowedProjectRoot: rootDir,
          allowedImageRoots: visionAllowedRoots,
          imagePaths: visionImagePaths,
          timeoutMs: 360_000,
          printTimeout: '6m',
          trackLiveness: true,
          requestKey: `visual-bible-p06:${ctx.run.id}:repair-1`,
        })
        activeRaw = repairTurn.data
        rawResponseText = JSON.stringify(activeRaw)
        const repairDuration = Date.now() - repairStarted
        durationMs += repairDuration
        revisionPromptsAndResponses.push({
          round: 1,
          diagnostics: errs,
          rawResponse: rawResponseText,
          durationMs: repairDuration,
        })
        validationNotes.push(
          `1 rodada de reparo técnico devolvida à própria IA (${errs.length} apontamento(s); 0 reescritas artísticas manuais do Atlas).`,
        )
      }
    }

    ctx.onProgress?.('art_direction_graph')
    const built = buildVisualBibleP06FromRawAi({
      raw: activeRaw,
      run: ctx.run,
      projectId: ctx.projectId,
      channelId: ctx.channelId,
      approvedConcept: ctx.approvedConcept,
      artistProfile: ctx.artistProfile,
      visualBundle,
      coverageMap: ctx.coverageMap ?? null,
      plannedModel,
      plannedUnitCredits,
      provider: stageDirector.provider,
      requestedModel,
      canonicalModel,
      effort: effectiveEffort,
      durationMs,
      prompt,
      rawResponseText,
      cacheKey,
      cacheHit,
      realVisionExecuted,
      multimodalTransportUsed,
      revisionsRequestedCount,
      validationNotes,
      artifactPath,
    })

    const finalCheck = validateVisualBibleP06Dossier({
      dossier: built.dossier,
      registeredBandMemberNames: registeredNames,
      conceptText,
    })
    if (!finalCheck.valid) {
      throw new Error(
        `Bíblia Visual P06 reprovada na validação objetiva: ${finalCheck.issues
          .filter((i) => i.severity === 'error')
          .map((i) => `[${i.code}] ${i.message}`)
          .join(' | ')}`,
      )
    }

    ctx.onProgress?.('art_direction_validating')
    const dbScenes = aiStudioRepository.listStoryboardScenes(ctx.run.id, ctx.ownerUserId)
    const storyboardScenes = dbScenes.map((s) => ({
      sceneId: s.id,
      plannedReferences: Array.isArray(s.attributes?.plannedReferences)
        ? (s.attributes.plannedReferences as string[])
        : [],
    }))

    const graph = buildDynamicProductionDependencyGraph({
      projectId: ctx.projectId,
      runId: ctx.run.id,
      nodeSpecs: built.nodeSpecs,
      storyboardScenes,
    })
    const graphValidation = validateVisualDependencyGraph(graph)
    if (!graphValidation.valid) {
      throw new Error(
        `Árvore de dependências visuais P06 inválida: ${graphValidation.issues.map((i) => i.message).join('; ')}`,
      )
    }

    // Persiste cache/proveniência versionada em disco (sem sobrescrever pranchas originais)
    if (!cacheHit) {
      writePersistedVisualBibleArtifact(rootDir, {
        schemaVersion: built.dossier.schemaVersion,
        promptVersion: VISUAL_BIBLE_P06_PROMPT_VERSION,
        cacheKey,
        createdAt: built.dossier.updatedAt,
        updatedAt: built.dossier.updatedAt,
        prompt,
        rawAiResponse: rawResponseText,
        revisionPromptsAndResponses,
        dossier: built.dossier,
      })
    }

    // Monta campos planos compatíveis + p06Dossier integral para SQLite (`ai_studio_visual_bibles`)
    const wardrobeByRole: Record<string, string> = {}
    for (const w of built.dossier.wardrobeSpecs) {
      wardrobeByRole[`${w.subjectRole} — ${w.subjectName}`] = `${w.pieces.join(', ')} (${w.colors.join(', ')}; ${w.materials.join(', ')}). ${w.collarAndTattooVisibility}`
    }
    const micSpecText = `${built.dossier.microphoneAndInstruments.singerMicrophone.modelAndFinish}. ${built.dossier.microphoneAndInstruments.singerMicrophone.lipSyncClearanceRule}`
    const stageRuleText = `${built.dossier.stageSpatialMap.coordinateSystemDefinition} | Cantor: ${built.dossier.stageSpatialMap.singerInitialPosition.xFromAudienceLeftToRight}, ${built.dossier.stageSpatialMap.singerInitialPosition.yFromStageLipToBack} (zona livre: ${built.dossier.stageSpatialMap.singerAllowedMovementZone}) | Banda: ${built.dossier.stageSpatialMap.musicianPositions.map((m) => `${m.subjectName} (${m.xFromAudienceLeftToRight}, ${m.yFromStageLipToBack})`).join(' ; ')}`
    const geographyText = `${built.dossier.theaterArchitecture.venueTitle}: ${built.dossier.theaterArchitecture.architecturalConcept} ${built.dossier.theaterArchitecture.horseshoeSeatingGeometry} ${built.dossier.theaterArchitecture.balconyLevelsSpec} ${built.dossier.theaterArchitecture.verticalWoodPanelsSpec}`
    const cameraRulesList = [
      ...built.dossier.cameraMap.spatialAxisAndEyelineRules,
      ...built.dossier.cameraMap.anatomicalLateralityRules,
      built.dossier.cameraMap.lipSyncFramingAndMicClearanceRule,
    ].filter(Boolean)

    const plannedReferencesCount = built.dossier.referenceStrategy.indispensableInitialRefs.length
    const estimatedReferenceCreditsTotal =
      built.dossier.referenceStrategy.generationAuthorizationPlan.estimatedCreditsTotal

    const saveBibleRes = await executor.execute(
      'save_visual_bible',
      {
        projectId: ctx.projectId,
        runId: ctx.run.id,
        ownerUserId: ctx.ownerUserId,
        requestId: `p06-visual-bible-${ctx.run.id}-${cacheKey}`,
        visualConceptSummary: built.dossier.visualConceptSummary,
        geographyAndFloorPlan: geographyText,
        materialsAndPalette: built.dossier.materialsAndPalette,
        lightingDirection: built.dossier.lightingDirection,
        plausibleOpticsAndFramings:
          Array.isArray(activeRaw.plausibleOpticsAndFramings) &&
          activeRaw.plausibleOpticsAndFramings.length > 0
            ? (activeRaw.plausibleOpticsAndFramings as string[])
            : [built.dossier.cameraMap.cinematographicLanguageSummary],
        wardrobeByRole,
        microphoneSpec: micSpecText,
        instrumentsAndLineupNote: built.dossier.microphoneAndInstruments.unattributedStyleTimbresRule,
        stagePositionsRule: stageRuleText,
        cameraRules: cameraRulesList,
        continuityRules: built.dossier.continuityRules,
        estimatedReferenceCreditsTotal,
        plannedReferencesCount,
        p06Dossier: built.dossier,
        lockedReferenceIds: built.nodeSpecs.filter((n) => n.permanentFile).map((n) => n.refId),
      },
      authContext,
    )
    if (saveBibleRes.status !== 'ok') {
      throw new Error(saveBibleRes.error?.message || 'Falha ao persistir a Bíblia Visual P06 no SQLite.')
    }

    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId: ctx.ownerUserId,
      projectId: ctx.projectId,
      runId: ctx.run.id,
      graph,
    })

    try {
      const generatableSpecs = built.nodeSpecs.filter((s) => !s.permanentFile)
      writeAtomicJsonArtifact(rootDir, '04_Referencias', 'DEPENDENCY_GRAPH_STATE.json', {
        projectId: ctx.projectId,
        runId: ctx.run.id,
        validation: graphValidation,
        estimatedReferenceCreditsTotal,
        plannedReferencesCount,
        indispensableCount: built.dossier.referenceStrategy.indispensableInitialRefs.length,
        optionalCount: built.dossier.referenceStrategy.optionalRefs.length,
        deferredToEditorCount: built.dossier.referenceStrategy.deferredToEditorRefs.length,
        savedAt: new Date().toISOString(),
        graph,
      })
      writeAtomicJsonArtifact(rootDir, '05_Prompts', 'reference-prompts-plan.json', {
        projectId: ctx.projectId,
        runId: ctx.run.id,
        conceptId: ctx.approvedConcept.id,
        conceptTitle: ctx.approvedConcept.title,
        plannedModel,
        estimatedReferenceCreditsTotal,
        generatedAt: new Date().toISOString(),
        references: generatableSpecs.map((s) => ({
          refId: s.refId,
          bracketTag: s.bracketTag,
          label: s.label,
          tier: s.referenceTier,
          nodeKind: s.nodeKind,
          roleCategory: s.roleCategory,
          upstreamRefIds: s.upstreamRefIds,
          linkedPerformanceIds: s.linkedPerformanceIds ?? [],
          justification: s.justification ?? '',
          aspectRatio: s.aspectRatio,
          estimatedCredits: s.estimatedCredits,
          plannedPromptPtSummary: s.plannedPromptPtSummary,
          plannedPrompt: s.plannedPrompt,
          continuityRules: s.continuityRules,
        })),
      })
    } catch {
      /* artefatos auxiliares não impedem persistência primária */
    }

    const visualBible = aiStudioRepository.getLatestVisualBible(ctx.run.id)
    if (!visualBible) {
      throw new Error('Falha ao confirmar a Bíblia Visual P06 persistida no SQLite.')
    }

    return {
      visualBible,
      dependencyGraph: graph,
      topologicalOrder: graphValidation.topologicalOrder,
      plannedReferencesCount,
      estimatedReferenceCreditsTotal,
    }
  }
}

export const defaultAiStudioArtDirectionService = new AiStudioArtDirectionService()
