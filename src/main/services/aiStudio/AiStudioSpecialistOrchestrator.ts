import { loadKnowledgeBundle, type AiStudioPhaseContext } from './knowledgeLoader'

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
}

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
  return {
    definition,
    knowledgeBundleHash: bundle.bundleHash,
    knowledgePrompt: bundle.combinedPromptText,
    knowledgeChars: bundle.combinedPromptText.length,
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
