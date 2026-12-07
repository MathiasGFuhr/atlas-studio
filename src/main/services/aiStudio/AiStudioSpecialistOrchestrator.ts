import { PERMANENT_PHOTOREALISTIC_CLEAN_ATMOSPHERE_DIRECTIVE } from '../../../shared/aiStudio/photographicRealismPolicy'
import { loadKnowledgeBundle, type AiStudioPhaseContext } from './knowledgeLoader'

export { PERMANENT_PHOTOREALISTIC_CLEAN_ATMOSPHERE_DIRECTIVE }

export type SpecialistRoleId =
  | 'research'
  | 'music_intelligence'
  | 'creative_direction'
  | 'art_direction'
  | 'storyboard'
  | 'prompt_engineering'
  | 'quality_control'
  | 'editing_planning'

export interface SpecialistDefinition {
  id: SpecialistRoleId
  order: number
  title: string
  knowledgePhase: AiStudioPhaseContext
  allowedTools: string[]
  inputArtifacts: string[]
  outputArtifacts: string[]
  recommendedEffort: 'low' | 'medium' | 'high'
  recommendedPrintTimeout: string
  /** Diretrizes permanentes obrigatórias injetadas junto ao bundle do especialista (v2.3.0). */
  mandatoryDirectives?: readonly string[]
}

export const PERMANENT_LIPSYNC_FRAMING_DIRECTIVE =
  'REGRA PERMANENTE DE ENQUADRAMENTO LIPSYNC: Em todas as cenas com requiresLipSync=true (incluindo o frame inicial no Google Flow), priorizar Medium Close-Up (peito para cima), Medium Shot (cintura para cima) e Close-Up em momentos emocionalmente importantes; manter rosto e boca claramente visíveis; variar ângulos mantendo continuidade espacial; evitar planos distantes, corpo inteiro, costas, afastamentos excessivos e aproximações agressivas que deformem rosto ou alterem tatuagens. Planos gerais apenas em cenas complementares (requiresLipSync=false).'

export const PERMANENT_INSTRUMENTAL_LTX23_DIRECTIVE =
  'REGRA PERMANENTE DE PERFORMANCE INSTRUMENTAL LTX-2.3: Gerar toda execução instrumental dos músicos exclusivamente no ComfyUI LTX-2.3 (HQ-A 1600×896 padrão ou Original 1280×704; proibido Veo 3 para performance sincronizada), com enquadramento profissional evidenciando braços, mãos, baquetas/dedos, pratos/cordas/teclas e pedais coerentes com o ritmo real, boca naturalmente fechada e sem autoaprovar sincronismo apenas porque o workflow aceita áudio.'

/** Alias legado preservado para compatibilidade de imports; diretiva atualizada para LTX-2.3. */
export const PERMANENT_INSTRUMENTAL_LTX25_DIRECTIVE = PERMANENT_INSTRUMENTAL_LTX23_DIRECTIVE

export const PERMANENT_ARTIST_IDENTITY_CONTINUITY_DIRECTIVE =
  'REGRA PERMANENTE DE IDENTIDADE VISUAL E CONTINUIDADE: Consultar obrigatoriamente `get_artist_references` do artista selecionado antes de planejar ou gerar; utilizar o padrão consolidado de duas pranchas oficiais (CharacterSheet do cantor e BandSheet da banda, com recortes individuais limpos extraídos automaticamente sem alterar os originais); dar prioridade absoluta às imagens oficiais fornecidas pelo usuário como ingredientes reais no Google Flow (nunca depender só de texto); jamais misturar referências de artistas diferentes; jamais substituir automaticamente a CharacterSheet ou a BandSheet permanentes; ATENÇÃO AO FIGURINISTA: os figurinos visíveis nas pranchas de referência NÃO são permanentes — criar novos looks originais coerentes com cada produção preservando 100% da identidade física (rosto, corpo, cabelo, barba e tatuagens sem espelhamento), consistência de figurinos dentro da mesma produção, instrumentos corretos por músico, microfone correto sem obstruir a boca, arquitetura do cenário e posicionamento espacial do cantor e da banda.'

export interface SpecialistTelemetryRecord {
  specialistId: SpecialistRoleId
  startedAt: string
  finishedAt: string
  latencyMs: number
  exitCode: number | null
  conversationId: string | null
  numTurns: number
  inputTokens: number
  outputTokens: number
  thinkingTokens: number
  cacheReadTokens: number
  totalTokens: number
  knowledgeBundleHash: string
  knowledgeCharsInjected: number
  timeoutCause: string | null
  artifactsConsumed: string[]
  artifactsProduced: string[]
}

/**
 * Arquitetura de 8 Especialistas Desacoplados (Seção 6):
 * Cada especialista inicia uma conversa LIMPA e enxuta (sem herdar o histórico bruto dos agentes anteriores),
 * lendo apenas os artefatos estruturados já persistidos no disco/banco através do Broker Central Single-Writer.
 */
export const AI_STUDIO_SPECIALISTS: Record<SpecialistRoleId, SpecialistDefinition> = {
  research: {
    id: 'research',
    order: 1,
    title: 'Especialista 1 — Pesquisa Cinematográfica e Audiovisual',
    knowledgePhase: 'specialist_research',
    allowedTools: ['get_project', 'get_artist_history', 'save_research_sources', 'save_control_artifact'],
    inputArtifacts: [],
    outputArtifacts: ['03_Direcao/research-sources.json'],
    recommendedEffort: 'medium',
    recommendedPrintTimeout: '3m',
  },
  music_intelligence: {
    id: 'music_intelligence',
    order: 2,
    title: 'Especialista 2 — Inteligência Musical, Timbres e Cortes',
    knowledgePhase: 'specialist_music_intelligence',
    allowedTools: [
      'get_project',
      'get_artist_references',
      'analyze_music_track',
      'align_lyrics',
      'preview_cut_plan',
      'create_audio_cuts',
      'save_control_artifact',
    ],
    inputArtifacts: [],
    outputArtifacts: [
      '01_Audio/music-analysis.json',
      '02_Legendas/subtitles-aligned.json',
      '01_Audio/cuts-plan-preview.json',
    ],
    recommendedEffort: 'low',
    recommendedPrintTimeout: '2m',
  },
  creative_direction: {
    id: 'creative_direction',
    order: 3,
    title: 'Especialista 3 — Direção Cinematográfica e Roteiro por Atos',
    knowledgePhase: 'specialist_creative_direction',
    allowedTools: [
      'get_project',
      'get_artist_references',
      'get_artist_history',
      'list_memory_items',
      'check_creative_originality',
      'save_creative_concept',
      'save_control_artifact',
    ],
    inputArtifacts: ['03_Direcao/research-sources.json', '01_Audio/music-analysis.json'],
    outputArtifacts: ['03_Direcao/concept-slot-*.json'],
    recommendedEffort: 'medium',
    recommendedPrintTimeout: '3m',
    mandatoryDirectives: [
      PERMANENT_ARTIST_IDENTITY_CONTINUITY_DIRECTIVE,
      PERMANENT_LIPSYNC_FRAMING_DIRECTIVE,
      PERMANENT_INSTRUMENTAL_LTX25_DIRECTIVE,
      PERMANENT_PHOTOREALISTIC_CLEAN_ATMOSPHERE_DIRECTIVE,
    ],
  },
  art_direction: {
    id: 'art_direction',
    order: 4,
    title: 'Especialista 4 — Direção de Arte, Bíblia Visual e Figurinos',
    knowledgePhase: 'specialist_art_direction',
    allowedTools: [
      'get_project',
      'get_artist_references',
      'check_creative_originality',
      'save_visual_bible',
      'lock_reference',
      'save_control_artifact',
    ],
    inputArtifacts: ['03_Direcao/concept-slot-*.json', '03_Direcao/research-sources.json'],
    outputArtifacts: ['03_Direcao/visual-bible-v*.json', '04_Referencias/planned-references.json'],
    recommendedEffort: 'medium',
    recommendedPrintTimeout: '3m',
    mandatoryDirectives: [
      PERMANENT_ARTIST_IDENTITY_CONTINUITY_DIRECTIVE,
      PERMANENT_LIPSYNC_FRAMING_DIRECTIVE,
      PERMANENT_PHOTOREALISTIC_CLEAN_ATMOSPHERE_DIRECTIVE,
    ],
  },
  storyboard: {
    id: 'storyboard',
    order: 5,
    title: 'Especialista 5 — Decupagem e Storyboard Cena a Cena',
    knowledgePhase: 'specialist_storyboard',
    allowedTools: ['get_project', 'preview_cut_plan', 'save_control_artifact'],
    inputArtifacts: [
      '01_Audio/cuts-manifest.json',
      '03_Direcao/visual-bible-v*.json',
      '03_Direcao/concept-slot-*.json',
    ],
    outputArtifacts: ['03_Direcao/storyboard-complete.json'],
    recommendedEffort: 'medium',
    recommendedPrintTimeout: '3m',
    mandatoryDirectives: [
      PERMANENT_ARTIST_IDENTITY_CONTINUITY_DIRECTIVE,
      PERMANENT_LIPSYNC_FRAMING_DIRECTIVE,
      PERMANENT_INSTRUMENTAL_LTX25_DIRECTIVE,
      PERMANENT_PHOTOREALISTIC_CLEAN_ATMOSPHERE_DIRECTIVE,
    ],
  },
  prompt_engineering: {
    id: 'prompt_engineering',
    order: 6,
    title: 'Especialista 6 — Engenharia de Prompts Cinematográficos (Flow, LTX-2.5 e Veo3)',
    knowledgePhase: 'specialist_prompt_engineering',
    allowedTools: ['validate_scene_prompts', 'save_control_artifact'],
    inputArtifacts: ['03_Direcao/storyboard-complete.json', '03_Direcao/visual-bible-v*.json'],
    outputArtifacts: ['05_Prompts/scene-prompts.json', '05_Prompts/scene-prompts-all.txt'],
    recommendedEffort: 'medium',
    recommendedPrintTimeout: '3m',
    mandatoryDirectives: [
      PERMANENT_ARTIST_IDENTITY_CONTINUITY_DIRECTIVE,
      PERMANENT_LIPSYNC_FRAMING_DIRECTIVE,
      PERMANENT_INSTRUMENTAL_LTX25_DIRECTIVE,
      PERMANENT_PHOTOREALISTIC_CLEAN_ATMOSPHERE_DIRECTIVE,
    ],
  },
  quality_control: {
    id: 'quality_control',
    order: 7,
    title: 'Especialista 7 — Auditoria Criativa, Técnica e de Originalidade',
    knowledgePhase: 'specialist_quality_control',
    allowedTools: [
      'check_creative_originality',
      'validate_scene_prompts',
      'timeline_validate',
      'save_control_artifact',
    ],
    inputArtifacts: [
      '03_Direcao/storyboard-complete.json',
      '05_Prompts/scene-prompts.json',
      '03_Direcao/visual-bible-v*.json',
    ],
    outputArtifacts: ['10_Controle/creative-and-technical-audit.json'],
    recommendedEffort: 'low',
    recommendedPrintTimeout: '2m',
    mandatoryDirectives: [
      PERMANENT_ARTIST_IDENTITY_CONTINUITY_DIRECTIVE,
      PERMANENT_LIPSYNC_FRAMING_DIRECTIVE,
      PERMANENT_INSTRUMENTAL_LTX25_DIRECTIVE,
      PERMANENT_PHOTOREALISTIC_CLEAN_ATMOSPHERE_DIRECTIVE,
    ],
  },
  editing_planning: {
    id: 'editing_planning',
    order: 8,
    title: 'Especialista 8 — Planejamento de Edição Musical e Timeline',
    knowledgePhase: 'specialist_editing_planning',
    allowedTools: ['get_timeline', 'timeline_apply_patch', 'timeline_validate', 'save_control_artifact'],
    inputArtifacts: [
      '01_Audio/cuts-manifest.json',
      '02_Legendas/subtitles-aligned.json',
      '03_Direcao/storyboard-complete.json',
    ],
    outputArtifacts: ['08_Editor/editing-plan.json'],
    recommendedEffort: 'low',
    recommendedPrintTimeout: '2m',
    mandatoryDirectives: [PERMANENT_PHOTOREALISTIC_CLEAN_ATMOSPHERE_DIRECTIVE],
  },
}

export function buildCompactSpecialistContext(
  role: SpecialistRoleId,
  options?: { refsDir?: string },
): {
  definition: SpecialistDefinition
  knowledgeBundleHash: string
  knowledgePrompt: string
  knowledgeChars: number
} {
  const definition = AI_STUDIO_SPECIALISTS[role]
  const bundle = loadKnowledgeBundle(definition.knowledgePhase, options)
  const directivesBlock =
    definition.mandatoryDirectives && definition.mandatoryDirectives.length > 0
      ? `\n\n=== DIRETRIZES PERMANENTES DO ESPECIALISTA (${definition.id}) ===\n${definition.mandatoryDirectives.map((d) => `- ${d}`).join('\n')}`
      : ''
  const knowledgePrompt = `${bundle.combinedPromptText}${directivesBlock}`
  return {
    definition,
    knowledgeBundleHash: bundle.bundleHash,
    knowledgePrompt,
    knowledgeChars: knowledgePrompt.length,
  }
}

export function extractAgyUsageTelemetry(
  role: SpecialistRoleId,
  params: {
    startedAt: string
    finishedAt: string
    latencyMs: number
    exitCode: number | null
    rawStdout: string
    rawStderr: string
    knowledgeBundleHash: string
    knowledgeCharsInjected: number
    artifactsConsumed: string[]
    artifactsProduced: string[]
  },
): SpecialistTelemetryRecord {
  let parsed: Record<string, unknown> | null = null
  try {
    parsed = JSON.parse(params.rawStdout.trim()) as Record<string, unknown>
  } catch {
    parsed = null
  }

  const usage =
    parsed?.usage && typeof parsed.usage === 'object'
      ? (parsed.usage as Record<string, unknown>)
      : {}

  let timeoutCause: string | null = null
  const combined = `${params.rawStdout}\n${params.rawStderr}`
  if (params.exitCode === null) {
    timeoutCause = 'host_process_wallclock_timeout'
  } else if (params.exitCode === 3 || /print_timeout|DEADLINE_EXCEEDED/i.test(combined)) {
    timeoutCause = 'agy_cli_print_timeout'
  } else if (/RESOURCE_EXHAUSTED|quota|429/i.test(combined)) {
    timeoutCause = 'provider_quota_or_rate_limit'
  }

  return {
    specialistId: role,
    startedAt: params.startedAt,
    finishedAt: params.finishedAt,
    latencyMs: params.latencyMs,
    exitCode: params.exitCode,
    conversationId: typeof parsed?.conversation_id === 'string' ? parsed.conversation_id : null,
    numTurns: Number(parsed?.num_turns ?? 1) || 1,
    inputTokens: Number(usage.input_tokens ?? 0) || 0,
    outputTokens: Number(usage.output_tokens ?? 0) || 0,
    thinkingTokens: Number(usage.thinking_tokens ?? 0) || 0,
    cacheReadTokens: Number(usage.cache_read_tokens ?? 0) || 0,
    totalTokens: Number(usage.total_tokens ?? 0) || 0,
    knowledgeBundleHash: params.knowledgeBundleHash,
    knowledgeCharsInjected: params.knowledgeCharsInjected,
    timeoutCause,
    artifactsConsumed: params.artifactsConsumed,
    artifactsProduced: params.artifactsProduced,
  }
}
