import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { ProviderTokenUsage } from '../../../shared/agents/providerTokenUsage'
import {
  DEFAULT_CONTINUITY_CONSTRAINTS,
  NEURAL_APPLICATION_LAYERS,
  NEURAL_CAMERA_ANGLES,
  NEURAL_CAMERA_HEIGHTS,
  NEURAL_DEPTH_OF_FIELD,
  NEURAL_ENERGY_LEVELS,
  NEURAL_FRAMING_LABELS_PT,
  NEURAL_FRAMING_TYPES,
  NEURAL_MUSICAL_TRIGGERS,
  NEURAL_RECOMMENDED_ENGINES,
  formatCinematographyRuleText,
  type NeuralCinematographyKnowledge,
  type NeuralVisualStudyInput,
  type NeuralVisualStudyProposal,
  type NeuralVisualStudyResult,
} from '../../../shared/neural/cinematography'
import { isFreeAtlasAiProvider } from '../../../shared/ai/providers'
import { NEURAL_CHAT_CATEGORIES, type NeuralChatProvider } from '../../../shared/neural/contracts'
import { getUserDataPath } from '../../paths'
import { prepareVisionImageBatch } from '../aiStudio/visionDerivativeHelper'
import { runReleaseAi } from '../production/releaseAi'
import { isNeuralEnabled, requireNeuralEnabled } from './NeuralAccessPolicy'
import { listNeuralChatProviders, type NeuralChatRuntimeDeps } from './NeuralChatService'
import { recordVisualStudyExecutionMetric } from './NeuralCinematographyMetrics'
import { listNeuralScopeTargets, resolveNeuralTarget } from './NeuralOwnership'
import {
  computeImageVisualFingerprint,
  lookupVisualAnalysisCache,
  upsertVisualAnalysisCacheEntry,
  type ImageVisualFingerprint,
} from './NeuralVisualFingerprint'

/**
 * Estudo Visual Permanente e Incremental do Atlas Neural (Seções 1, 2 e 3).
 *
 * Fluxo econômico de tokens:
 * 1. Calcula SHA-256 exato + dHash perceptual 64-bit localmente para cada foto recebida.
 * 2. Reaproveita imediatamente análises já armazenadas para imagens idênticas ou muito semelhantes (0 tokens!).
 * 3. Envia APENAS imagens genuinamente novas (1 única vez) em derivado leve para a Visão IA conectada,
 *    com schema estrito separando explicitamente OBSERVADO vs INFERIDO + restrições de continuidade.
 * 4. Grava o conhecimento estruturado no cache local por conta e devolve cartões prontos para revisão/salvamento.
 */

const MAX_IMAGES_PER_STUDY = 10
const ALLOWED_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp'])
const AI_VISION_TIMEOUT_MS = 150_000

const STRUCTURED_STUDY_RESPONSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'analyses'],
  properties: {
    summary: { type: 'string' },
    analyses: {
      type: 'array',
      maxItems: MAX_IMAGES_PER_STUDY,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['imageIndex', 'title', 'category', 'techniqueSummary', 'observed', 'inferred'],
        properties: {
          imageIndex: { type: 'integer', minimum: 1, maximum: MAX_IMAGES_PER_STUDY },
          title: { type: 'string' },
          category: { type: 'string' },
          techniqueSummary: { type: 'string' },
          observed: {
            type: 'object',
            additionalProperties: false,
            required: [
              'framing',
              'framingLabel',
              'cameraPosition',
              'cameraHeight',
              'cameraAngle',
              'composition',
              'depthOfField',
              'subjectsAndActions',
              'artistAudienceInteraction',
              'lightingAndAtmosphere',
              'observedEnergy',
              'emotionalTone',
              'instrumentsVisible',
            ],
            properties: {
              framing: { type: 'string', enum: [...NEURAL_FRAMING_TYPES] },
              framingLabel: { type: 'string' },
              cameraPosition: { type: 'string' },
              cameraHeight: { type: 'string', enum: [...NEURAL_CAMERA_HEIGHTS] },
              cameraAngle: { type: 'string', enum: [...NEURAL_CAMERA_ANGLES] },
              composition: { type: 'string' },
              depthOfField: { type: 'string', enum: [...NEURAL_DEPTH_OF_FIELD] },
              subjectsAndActions: { type: 'string' },
              artistAudienceInteraction: { type: 'string' },
              lightingAndAtmosphere: { type: 'string' },
              observedEnergy: { type: 'string', enum: [...NEURAL_ENERGY_LEVELS] },
              emotionalTone: { type: 'array', items: { type: 'string' } },
              instrumentsVisible: { type: 'array', items: { type: 'string' } },
            },
          },
          inferred: {
            type: 'object',
            additionalProperties: false,
            required: [
              'musicalTriggers',
              'energyRange',
              'suggestedCameraMotion',
              'suggestedDurationMinSec',
              'suggestedDurationMaxSec',
              'applicationLayer',
              'recommendedEngine',
              'musicalGenres',
              'continuityConstraints',
            ],
            properties: {
              musicalTriggers: { type: 'array', items: { type: 'string', enum: [...NEURAL_MUSICAL_TRIGGERS] } },
              energyRange: { type: 'array', items: { type: 'string', enum: [...NEURAL_ENERGY_LEVELS] } },
              suggestedCameraMotion: { type: 'string' },
              suggestedDurationMinSec: { type: 'number' },
              suggestedDurationMaxSec: { type: 'number' },
              applicationLayer: { type: 'string', enum: [...NEURAL_APPLICATION_LAYERS] },
              recommendedEngine: { type: 'string', enum: [...NEURAL_RECOMMENDED_ENGINES] },
              musicalGenres: { type: 'array', items: { type: 'string' } },
              continuityConstraints: { type: 'array', items: { type: 'string' } },
            },
          },
        },
      },
    },
  },
} as const

function pickEnum<T extends string>(raw: unknown, allowed: readonly T[], fallback: T): T {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  const matched = allowed.find((a) => a.toLowerCase() === s)
  return matched ?? fallback
}

function pickEnumArray<T extends string>(raw: unknown, allowed: readonly T[], fallback: T[]): T[] {
  if (!Array.isArray(raw)) return fallback
  const set = new Set<T>()
  for (const item of raw) {
    const s = typeof item === 'string' ? item.trim().toLowerCase() : ''
    const matched = allowed.find((a) => a.toLowerCase() === s)
    if (matched) set.add(matched)
  }
  return set.size > 0 ? [...set] : fallback
}

function cleanStringList(raw: unknown, fallback: string[], maxItems = 8, maxLen = 120): string[] {
  if (!Array.isArray(raw)) return fallback
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const clean = item.trim().slice(0, maxLen)
    if (clean && !out.includes(clean)) out.push(clean)
    if (out.length >= maxItems) break
  }
  return out.length > 0 ? out : fallback
}

function buildVisualReferenceStudyPrompt(
  images: Array<{ index: number; fileName: string; visionPath: string }>,
  directorNote: string,
  visionMode: 'attached' | 'read_tool',
): string {
  const imageLines = images.map((img) =>
    visionMode === 'attached'
      ? `${img.index}. Referência #${img.index} (${img.fileName})`
      : `${img.index}. Referência #${img.index} (${img.fileName}) -> ${img.visionPath}`,
  )
  return [
    'Você é o Diretor de Fotografia e Analista Cinematográfico do Atlas Neural (especialista em shows musicais ao vivo).',
    'Analise CADA imagem de referência abaixo e extraia CONHECIMENTO CINEMATOGRÁFICO REUTILIZÁVEL em JSON estrito.',
    '',
    '=== REGRAS INVIOLÁVEIS ===',
    '1. SEPARE RIGOROSAMENTE "observed" (o que está fisicamente visível na fotografia) de "inferred" (suas sugestões de uso musical, movimento de câmera, duração e motor).',
    '2. COMPREENDA A TÉCNICA, NÃO MEMORIZE A FOTO: jamais copie rostos, marcas, logotipos, letras de telão, figurinos específicos ou o gênero literal da foto. Descreva a geometria, lente, composição, iluminação e energia de forma adaptável a qualquer artista.',
    '3. ROTEAMENTO CORRETO DE MOTOR:',
    '   - "lipsync_layer_a" ("layerA_lipsync"): enquadramentos de performance vocal do cantor (articulação e expressão preservadas).',
    '   - "atlas_flow" ("layerB_flow_broll"): plateia emocional, micro-expressões, interações, respiros e atmosferas que não exigem sincronia com batida.',
    '   - "comfy_audio2" ("layerB_comfy_instrumental"): ações instrumentais ou rítmicas (baterista, guitarrista, baixista, tecladista, palmas/mãos no beat, feixes pulsando na virada) que se beneficiam do Áudio 2 instrumental.',
    '4. GEOMETRIA DA PLATEIA: se a cena mostrar rostos/sorrisos/palmas da plateia, explicite contra-plano a partir do palco olhando para fora (palco 100% fora do quadro atrás da câmera — ZERO plateia de costas para o palco).',
    '5. NEURAL CONTINUITY: inclua sempre em continuityConstraints a obrigação de manter rosto, roupa, banda, instrumentos, microfone, cenário e iluminação oficiais do projeto atual.',
    `6. Categorias válidas preferenciais: ${NEURAL_CHAT_CATEGORIES.join(', ')}.`,
    `7. Valores válidos para framing: ${NEURAL_FRAMING_TYPES.join(', ')}.`,
    `8. Valores válidos para musicalTriggers: ${NEURAL_MUSICAL_TRIGGERS.join(', ')}.`,
    '',
    ...(directorNote.trim() ? [`Nota do diretor: ${directorNote.trim().slice(0, 600)}`, ''] : []),
    visionMode === 'attached'
      ? '=== IMAGENS ANEXADAS PARA ANÁLISE (1 entrada em "analyses" por imagem) ==='
      : '=== USE A FERRAMENTA Read PARA ABRIR CADA IMAGEM ANTES DE RESPONDER (1 entrada em "analyses" por imagem) ===',
    ...imageLines,
    '',
    'Responda SOMENTE com JSON válido seguindo o schema solicitado (em português do Brasil).',
  ].join('\n')
}

function parseProviderJson(raw: string | Record<string, unknown>): Record<string, unknown> | null {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed)?.[1]?.trim()
  for (const candidate of [fenced, trimmed].filter((x): x is string => Boolean(x))) {
    try {
      const parsed = JSON.parse(candidate) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
    } catch {
      const start = candidate.indexOf('{')
      const end = candidate.lastIndexOf('}')
      if (start >= 0 && end > start) {
        try {
          const parsed = JSON.parse(candidate.slice(start, end + 1)) as unknown
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
        } catch {
          /* try next */
        }
      }
    }
  }
  return null
}

function normalizeTokenUsage(usage: ProviderTokenUsage | null | undefined) {
  if (!usage) return undefined
  const num = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null)
  const totalTokens = num(usage.totalTokens)
  const inputTokens = num(usage.inputTokens)
  const cachedInputTokens = num(usage.cachedInputTokens)
  if (totalTokens === null && inputTokens === null && cachedInputTokens === null) return undefined
  return { totalTokens, inputTokens, cachedInputTokens }
}

function coerceAnalysisToKnowledge(
  rec: Record<string, unknown>,
  fp: ImageVisualFingerprint,
  provider: NeuralChatProvider,
  reportedTokens: number | null,
): { title: string; category: string; knowledge: NeuralCinematographyKnowledge } {
  const obsRaw = (rec.observed && typeof rec.observed === 'object' ? rec.observed : {}) as Record<string, unknown>
  const infRaw = (rec.inferred && typeof rec.inferred === 'object' ? rec.inferred : {}) as Record<string, unknown>

  const framing = pickEnum(obsRaw.framing, NEURAL_FRAMING_TYPES, 'medium_shot')
  const framingLabel =
    (typeof obsRaw.framingLabel === 'string' && obsRaw.framingLabel.trim().slice(0, 120)) ||
    NEURAL_FRAMING_LABELS_PT[framing]
  const observedEnergy = pickEnum(obsRaw.observedEnergy, NEURAL_ENERGY_LEVELS, 'medium')
  const applicationLayer = pickEnum(infRaw.applicationLayer, NEURAL_APPLICATION_LAYERS, 'layerB_flow_broll')
  const recommendedEngine = pickEnum(
    infRaw.recommendedEngine,
    NEURAL_RECOMMENDED_ENGINES,
    applicationLayer === 'layerA_lipsync'
      ? 'lipsync_layer_a'
      : applicationLayer === 'layerB_comfy_instrumental'
        ? 'comfy_audio2'
        : 'atlas_flow',
  )
  const rawMin = Number(infRaw.suggestedDurationMinSec)
  const rawMax = Number(infRaw.suggestedDurationMaxSec)
  const minSec = Number.isFinite(rawMin) ? Math.max(1, Math.min(12, Math.round(rawMin))) : 2
  const maxSec = Number.isFinite(rawMax) ? Math.max(minSec, Math.min(20, Math.round(rawMax))) : Math.max(minSec + 2, 4)

  const rawConstraints = cleanStringList(infRaw.continuityConstraints, [], 6, 250)
  const continuityConstraints = Array.from(
    new Set([
      ...rawConstraints,
      ...DEFAULT_CONTINUITY_CONSTRAINTS.slice(0, 2),
    ]),
  ).slice(0, 8)

  const techniqueSummary =
    (typeof rec.techniqueSummary === 'string' && rec.techniqueSummary.trim().slice(0, 390)) ||
    `${framingLabel} adaptado ao estilo e palco oficial do projeto atual.`

  const knowledge: NeuralCinematographyKnowledge = {
    schemaVersion: 1,
    techniqueSummary,
    observed: {
      framing,
      framingLabel,
      cameraPosition:
        (typeof obsRaw.cameraPosition === 'string' && obsRaw.cameraPosition.trim().slice(0, 180)) ||
        'Ângulo de palco em show ao vivo',
      cameraHeight: pickEnum(obsRaw.cameraHeight, NEURAL_CAMERA_HEIGHTS, 'eye_level'),
      cameraAngle: pickEnum(obsRaw.cameraAngle, NEURAL_CAMERA_ANGLES, 'three_quarter'),
      composition:
        (typeof obsRaw.composition === 'string' && obsRaw.composition.trim().slice(0, 310)) ||
        'Composição equilibrada respeitando planos de profundidade do palco.',
      depthOfField: pickEnum(obsRaw.depthOfField, NEURAL_DEPTH_OF_FIELD, 'medium'),
      subjectsAndActions:
        (typeof obsRaw.subjectsAndActions === 'string' && obsRaw.subjectsAndActions.trim().slice(0, 310)) ||
        'Expressão autêntica e ação musical coerente com o trecho.',
      artistAudienceInteraction:
        (typeof obsRaw.artistAudienceInteraction === 'string' && obsRaw.artistAudienceInteraction.trim().slice(0, 230)) ||
        'Conexão orgânica respeitando a orientação correta entre palco e plateia.',
      lightingAndAtmosphere:
        (typeof obsRaw.lightingAndAtmosphere === 'string' && obsRaw.lightingAndAtmosphere.trim().slice(0, 270)) ||
        'Iluminação cênica de show preservando a paleta oficial do projeto.',
      observedEnergy,
      emotionalTone: cleanStringList(obsRaw.emotionalTone, ['focused'], 6, 48),
      instrumentsVisible: cleanStringList(obsRaw.instrumentsVisible, [], 8, 48).map((s) => s.toLowerCase()),
    },
    inferred: {
      musicalTriggers: pickEnumArray(infRaw.musicalTriggers, NEURAL_MUSICAL_TRIGGERS, ['chorus']),
      energyRange: pickEnumArray(infRaw.energyRange, NEURAL_ENERGY_LEVELS, [observedEnergy]),
      suggestedCameraMotion:
        (typeof infRaw.suggestedCameraMotion === 'string' && infRaw.suggestedCameraMotion.trim().slice(0, 175)) ||
        'Aproximação suave acompanhando a respiração musical',
      suggestedDurationSec: { min: minSec, max: maxSec, musicAdaptive: true },
      applicationLayer,
      recommendedEngine,
      musicalGenres: cleanStringList(infRaw.musicalGenres, ['all'], 6, 48),
      continuityConstraints,
    },
    provenance: {
      imageSha256: fp.sha256,
      perceptualHash: fp.perceptualHash,
      sourceFileName: fp.fileName,
      analyzedAt: new Date().toISOString(),
      provider,
      modelReportedTokens: reportedTokens,
      reusedFromCache: false,
    },
  }

  const title =
    (typeof rec.title === 'string' && rec.title.trim().slice(0, 160)) ||
    `${framingLabel} · ${recommendedEngine === 'comfy_audio2' ? 'ComfyUI' : recommendedEngine === 'atlas_flow' ? 'Flow' : 'LipSync'}`
  const category =
    (typeof rec.category === 'string' && rec.category.trim().slice(0, 80)) ||
    (knowledge.observed.instrumentsVisible.includes('crowd') ? 'Plateia' : 'Direção')

  return { title, category, knowledge }
}

/**
 * Executa estudo visual incremental de imagens de referência de shows reais:
 * analisa cada imagem nova 1 única vez e reaproveita análises existentes por SHA-256 + dHash perceptual.
 */
export async function studyVisualReferencesIncremental(
  authenticatedOwner: unknown,
  input: NeuralVisualStudyInput,
  deps: NeuralChatRuntimeDeps = {},
): Promise<NeuralVisualStudyResult> {
  const owner = requireNeuralEnabled(authenticatedOwner, input.expectedAccountId)
  resolveNeuralTarget(listNeuralScopeTargets(owner), input.scope, input.targetId)

  const uniquePaths: string[] = []
  const seenPath = new Set<string>()
  for (const rawPath of input.imagePaths ?? []) {
    if (uniquePaths.length >= MAX_IMAGES_PER_STUDY) break
    const trimmed = String(rawPath ?? '').trim()
    if (!trimmed) continue
    const resolved = path.resolve(trimmed)
    const ext = path.extname(resolved).toLowerCase()
    if (!ALLOWED_IMAGE_EXTS.has(ext)) {
      throw new Error(`Formato não suportado: ${path.basename(resolved)}. Use PNG, JPG ou WebP.`)
    }
    if (seenPath.has(resolved.toLowerCase())) continue
    let st: fs.Stats
    try {
      st = fs.statSync(resolved)
    } catch {
      throw new Error(`Imagem de referência não encontrada no disco: ${path.basename(resolved)}.`)
    }
    if (!st.isFile()) continue
    seenPath.add(resolved.toLowerCase())
    uniquePaths.push(resolved)
  }

  if (uniquePaths.length === 0) {
    throw new Error('Selecione pelo menos uma imagem de referência válida para estudo visual.')
  }

  // 1. Fingerprint local (SHA-256 + dHash 64-bit) + lookup no cache da conta (0 tokens!)
  const proposals: NeuralVisualStudyProposal[] = []
  const unseen: ImageVisualFingerprint[] = []
  const seenBatchSha = new Set<string>()
  let exactCacheHits = 0
  let perceptualCacheHits = 0

  for (const filePath of uniquePaths) {
    const fp = await computeImageVisualFingerprint(filePath)
    if (seenBatchSha.has(fp.sha256)) {
      exactCacheHits += 1
      continue
    }
    seenBatchSha.add(fp.sha256)

    const lookup = lookupVisualAnalysisCache(owner, fp, {
      allowPerceptualMatch: !input.forceReanalyzeSimilar,
    })
    if (lookup.hit && lookup.entry) {
      if (lookup.matchKind === 'exact_sha256') exactCacheHits += 1
      else perceptualCacheHits += 1

      const cachedKnowledge: NeuralCinematographyKnowledge = {
        ...lookup.entry.knowledge,
        provenance: {
          imageSha256: fp.sha256,
          perceptualHash: fp.perceptualHash,
          sourceFileName: fp.fileName,
          analyzedAt: lookup.entry.analyzedAt,
          provider: 'local_cache',
          modelReportedTokens: 0,
          reusedFromCache: true,
          similarityHamming: lookup.similarityHamming,
        },
      }
      proposals.push({
        id: randomUUID(),
        title: lookup.entry.title,
        category: lookup.entry.category,
        text: formatCinematographyRuleText(cachedKnowledge),
        knowledge: cachedKnowledge,
        reusedFromCache: true,
        cacheMatchKind: lookup.matchKind,
        similarityHamming: lookup.similarityHamming,
        sourceFileName: fp.fileName,
      })
    } else {
      unseen.push(fp)
    }
  }

  // 2. Se TODAS as imagens já estavam no cache local (idênticas ou perceptualmente semelhantes): 0 chamadas externas!
  if (unseen.length === 0) {
    recordVisualStudyExecutionMetric(owner, {
      imagesAnalyzed: 0,
      exactCacheHits,
      perceptualCacheHits,
      externalCallsMade: 0,
    })
    return {
      summary: `Reaproveitamento total do cache local (0 tokens externos): ${exactCacheHits} imagem(ns) idêntica(s) e ${perceptualCacheHits} muito semelhante(s) recuperadas sem nova chamada à IA.`,
      proposals,
      stats: {
        totalSubmitted: uniquePaths.length,
        exactCacheHits,
        perceptualCacheHits,
        newlyAnalyzed: 0,
        externalCallsMade: 0,
      },
    }
  }

  // 3. Somente imagens genuinamente novas vão 1 única vez para a Visão IA conectada
  const providers = listNeuralChatProviders(deps)
  const chosenProvider =
    (input.provider && providers.find((p) => p.id === input.provider && p.ready)?.id) ||
    providers.find((p) => p.ready)?.id
  if (!chosenProvider) {
    throw new Error(
      'Conecte um provedor de Visão IA (Codex, Claude ou Antigravity) em Configurações para analisar novas imagens de referência.',
    )
  }

  let preparedPaths = unseen.map((u) => u.filePath)
  try {
    const cacheDir = path.join(getUserDataPath(), 'neural-vision-cache')
    const prepared = await prepareVisionImageBatch(preparedPaths, {
      cacheDir,
      maxLongEdgePx: 1280,
      qscale: 4,
    })
    preparedPaths = unseen.map((u, idx) => prepared[idx]?.visionPath ?? u.filePath)
  } catch {
    /* fallback para caminho original */
  }

  const visionEntries = unseen.map((fp, idx) => ({
    index: idx + 1,
    fileName: fp.fileName,
    visionPath: preparedPaths[idx] ?? fp.filePath,
  }))
  const visionDirs = Array.from(new Set(visionEntries.map((v) => path.dirname(v.visionPath))))

  let rawResult: string | Record<string, unknown>
  let tokenUsage: { totalTokens: number | null; inputTokens: number | null; cachedInputTokens: number | null } | undefined

  if (isFreeAtlasAiProvider(chosenProvider)) {
    const prompt = buildVisualReferenceStudyPrompt(visionEntries, input.directorNote ?? '', 'attached')
    const res = await runReleaseAi(deps, {
      name: 'neural-cinematography-study',
      schema: STRUCTURED_STUDY_RESPONSE_SCHEMA,
      prompt,
      images: visionEntries.map((v) => v.visionPath),
      provider: chosenProvider,
      taskId: 'atlas.neural',
    })
    rawResult = res.data
  } else if (chosenProvider === 'codex') {
    let capturedUsage: ProviderTokenUsage | null = null
    const prompt = buildVisualReferenceStudyPrompt(visionEntries, input.directorNote ?? '', 'attached')
    rawResult = await deps.codexService!.runChatPrompt(prompt, undefined, visionDirs, {
      sandboxMode: 'read-only',
      ignoreUserConfig: true,
      imagePaths: visionEntries.map((v) => v.visionPath),
      onTokenUsage: (usage) => {
        capturedUsage = usage
      },
    })
    tokenUsage = normalizeTokenUsage(capturedUsage)
  } else if (chosenProvider === 'claude') {
    const prompt = buildVisualReferenceStudyPrompt(visionEntries, input.directorNote ?? '', 'read_tool')
    const res = await deps.claudeService!.runAuthorizedPrompt({
      prompt,
      explicitUserAuthorization: true,
      addDirs: visionDirs,
      allowedTools: ['Read'],
      disallowedTools: ['Bash', 'Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch'],
      timeoutMs: AI_VISION_TIMEOUT_MS,
    })
    rawResult = res.structuredOutput ?? res.text
    tokenUsage = normalizeTokenUsage(res.tokenUsage)
  } else {
    const prompt = buildVisualReferenceStudyPrompt(visionEntries, input.directorNote ?? '', 'read_tool')
    rawResult = await deps.antigravityService!.runAiStudioStructuredStep({
      schemaFile: 'neural-cinematography-study-schema.json',
      schema: STRUCTURED_STUDY_RESPONSE_SCHEMA,
      prompt,
      allowedImageDirs: visionDirs,
      invalidMessage: 'O provedor não devolveu análise cinematográfica estruturada válida.',
      timeoutMs: AI_VISION_TIMEOUT_MS,
      enforceTimeout: true,
      fallbackOnProseAfterExhausted: ({ rawText }) => ({ summary: rawText.trim(), analyses: [] }),
    })
  }

  // Revalida sessão e opt-in após a chamada assíncrona
  if (deps.resolveOwner) {
    const currentOwner = await deps.resolveOwner()
    if (currentOwner !== owner) throw new Error('A sessão mudou durante a análise visual.')
  }
  if (!isNeuralEnabled(owner)) {
    throw new Error('O Atlas Neural foi desativado durante a análise visual.')
  }

  const parsedObj = parseProviderJson(rawResult)
  const rawAnalyses = Array.isArray(parsedObj?.analyses) ? parsedObj.analyses : []
  const summaryFromAi =
    typeof parsedObj?.summary === 'string' && parsedObj.summary.trim()
      ? parsedObj.summary.trim().slice(0, 1200)
      : ''

  const perImageTokens =
    tokenUsage?.totalTokens != null && unseen.length > 0
      ? Math.round(tokenUsage.totalTokens / unseen.length)
      : null

  for (let i = 0; i < unseen.length; i += 1) {
    const fp = unseen[i]!
    const matched =
      rawAnalyses.find(
        (entry) => entry && typeof entry === 'object' && Number((entry as Record<string, unknown>).imageIndex) === i + 1,
      ) ?? rawAnalyses[i]
    const rec = matched && typeof matched === 'object' ? (matched as Record<string, unknown>) : {}
    const { title, category, knowledge } = coerceAnalysisToKnowledge(rec, fp, chosenProvider, perImageTokens)

    // Armazena permanentemente no cache incremental local para JAMAIS reanalisar esta imagem!
    upsertVisualAnalysisCacheEntry(owner, {
      sha256: fp.sha256,
      perceptualHash: fp.perceptualHash,
      sourceFileName: fp.fileName,
      analyzedAt: knowledge.provenance!.analyzedAt,
      provider: chosenProvider,
      modelReportedTokens: perImageTokens,
      title,
      category,
      knowledge,
    })

    proposals.push({
      id: randomUUID(),
      title,
      category,
      text: formatCinematographyRuleText(knowledge),
      knowledge,
      reusedFromCache: false,
      cacheMatchKind: 'none',
      sourceFileName: fp.fileName,
    })
  }

  recordVisualStudyExecutionMetric(owner, {
    imagesAnalyzed: unseen.length,
    exactCacheHits,
    perceptualCacheHits,
    externalCallsMade: 1,
    tokenUsage,
  })

  const cacheNote =
    exactCacheHits + perceptualCacheHits > 0
      ? ` (${exactCacheHits + perceptualCacheHits} reaproveitada(s) do cache local sem gastar tokens)`
      : ''
  const summary =
    summaryFromAi ||
    `Analisada(s) ${unseen.length} nova(s) imagem(ns) de referência${cacheNote}, separando o que foi observado na foto das sugestões de aplicação musical.`

  return {
    summary,
    proposals,
    stats: {
      totalSubmitted: uniquePaths.length,
      exactCacheHits,
      perceptualCacheHits,
      newlyAnalyzed: unseen.length,
      externalCallsMade: 1,
    },
    ...(tokenUsage ? { tokenUsage } : {}),
  }
}
