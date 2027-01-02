/**
 * Contexto Inteligente Sob Demanda e Prompt Agêntico do Atlas AI Director.
 *
 * Princípio central: o modelo conduz o turno conversacional e decide dinamicamente quais
 * ferramentas MCP utilizar (zero roteamento rígido para provedores de IA). Este módulo:
 * 1. Classifica os escopos de contexto necessários sob demanda (`chat_light`, `music`, `edit`,
 *    `visual_flow`, `review`) para NÃO carregar toda a produção em conversas simples.
 * 2. Monta um prompt conversacional limpo (prosa natural em PT-BR, sem JSON forçado e sem
 *    receitas/presets obrigatórios), expondo apenas o contexto relevante e as ferramentas MCP
 *    disponíveis no turno.
 * 3. Fornece rótulos discretos em linguagem humana para cada ferramenta MCP em execução.
 */

import type { EditingDirectorAutonomyMode, EditingDirectorProvider } from '../agents/claude'
import type { ProjectReferenceResolution } from '../aiStudio/projectReferenceResolver'
import type { ArtistRepetitionDiagnosis } from '../creativeEngine/cinematicMemory'
import { REMOTION_RENDER_LIMITS } from '../creativeRuntime/remotion'
import type { ChatToolIntent } from './chatIntent'
import { buildTransitionVocabularyLines } from './transitionVocabulary'
import { buildArsenalLines, buildNativeVocabularyLines, FULL_AUTONOMY_LINES } from './creativeArsenal'
import { buildUniquenessLines, type VideoFingerprint } from './videoUniqueness'
import { buildCreativeExcellenceLines, buildNoveltyLines, WEB_RESEARCH_LINES } from './creativeExcellence'
import { NO_ATLAS_VIDEO_BRANDING_RULE } from './brandPolicy'
import {
  buildConversationContextBlock,
  type EditorConversationMessage,
  type EditorConversationMode,
} from './editorConversation'
import type { EditorTimeline } from './types'

export type AgenticChatContextScope = 'chat_light' | 'music' | 'edit' | 'visual_flow' | 'review'

export interface EditorChatTurnProgressEvent {
  projectId: string
  turnId: string
  clientMessageId?: string | null
  provider: string
  phase: 'started' | 'thinking' | 'tool_call' | 'streaming' | 'completed' | 'cancelled' | 'error'
  textDelta?: string
  accumulatedText?: string
  activeToolName?: string | null
  activeToolLabel?: string | null
  toolsInvokedCount?: number
  statusMessage?: string | null
  error?: string | null
}

const LIGHT_CHAT_ONLY_RE =
  /^(oi|ol[áa]|e\s*a[íi]|fala|bom\s+dia|boa\s+tarde|boa\s+noite|tudo\s+bem|obrigad[oa]|valeu|beleza|ok|perfeito|entendi|show|legal|hello|hi)([\s,]+(tudo\s+bem|tudo\s+certo|como\s+vai|pessoal|atlas))?[!?.,\s]*$/i
/** Só saudações e perguntas de inventário inequívocas dispensam a sessão de ferramentas.
 * Confirmações curtas ("ok", "perfeito", "continue") podem ser ordens contextuais.
 */
export function isStandaloneEditorLightRequest(userText: string): boolean {
  const t = userText.trim()
  return /^(oi|ol[áa]|e\s*a[íi]|fala|bom\s+dia|boa\s+tarde|boa\s+noite|hello|hi)([\s,]+(tudo\s+bem|tudo\s+certo|como\s+vai|est[áa]\s+funcionando))?[!?.,\s]*$/i.test(t) ||
    /^(quantos?|quantas?)\s+(clipes?|trilhas?)\s+(tem|h[áa]|existem?)\s+(na\s+|a\s+)?timeline\s*\?$/i.test(t)
}

const CAPABILITY_OR_HEALTH_RE =
  /\b(est[áa]\s+funcionando|voc[êe]\s+est[áa]\s+(a[íi]|online|vivo|funcionando)|o\s+que\s+voc[êe]\s+(consegue|pode|sabe)\s+fazer|quais\s+ferramentas|como\s+voc[êe]\s+funciona)\b/i
const PREFERENCE_ONLY_RE =
  /^(gostei|curti|prefiro|escolho|quero|fico\s+com)\s+(da|do|a|o)\s+(primeira|segunda|terceira|quarta|quinta|\d+[ªº]?|op[çc][aã]o|ideia)(\s+(ideia|op[çc][aã]o|proposta))?[!?.,\s]*$/i
const SIMPLE_INVENTORY_QUESTION_RE =
  /^(quantos?|quantas?|qual|quais|tem\s+quantos?)\b.*\b(clipes?|trilhas?|dura[çc][aã]o|fps|formato|resolu[çc][aã]o|timeline)\b[^!]*\??$/i

const MUSIC_SCOPE_RE =
  /\b(m[úu]sica|letra|verso|refr[aã]o|ponte|bpm|ritmo|batida|andamento|[áa]udio|melodia|cl[íi]max|emo[çc][aã]o|cantor|cantora|videoclipe|clipe|abertura|encerramento|cr[ée]ditos|melhorar\s+este\s+videoclipe)\b/i
const EDIT_SCOPE_RE =
  /\b(timeline|corte|cortes|clipe|clipes|trilha|efeito|transi[çc][aã]o|cor|color|grade|tipografia|fonte|font|t[íi]tulo|legenda|texto|abertura|encerramento|cr[ée]ditos|anima[çc][aã]o|motion|remotion|tsx|react|recurso|composi[çc][aã]o|overlay|insira|inserir|adicione|adicionar|remova|retire|mude|altere|edite|aplique|desfa[çc]a|desfazer|reverta|undo|rollback|executar|fa[çc]a\s+isso|melhorar\s+este\s+videoclipe)\b/i
const VISUAL_FLOW_SCOPE_RE =
  /\b(flow|veo|b-?rolls?|novas?\s+cenas?|gerar?\s+(cenas?|imagens?|v[íi]deos?)|gerando|gerou|gera[çc][ãa]o|expans[ãa]o|refer[êe]ncia|refer[êe]ncias|character\s*sheet|band\s*sheet|cen[áa]rio|palco|microfone|stock|pexels|pixabay|b[íi]blia\s+visual|conceitos?\s+criativos?|ideias?\s+do\s+clipe)\b/i
const FLOW_STATUS_FOLLOWUP_RE =
  /\b(n[ãa]o\s+(t[áa]|est[áa])\s+gerando|cad[êe]\s+(o|os|a|as)?\s*(v[íi]deos?|cenas?|b-?rolls?)|travou|parou|parado|andamento|status|j[áa]\s+(gerou|terminou|saiu|ficou\s+pront[oa])|por\s+que\s+n[ãa]o\s+(gerou|come[çc]ou|foi|enviou|criou)|fila\s+do\s+flow)\b/i
const REVIEW_SCOPE_RE =
  /\b(revis[ae]|revisar|inspecion[ae]|avali[ae]|qualidade|flicker|congelad|tela\s+preta|sincron|drift|preview|pr[ée]via|render|problemas?\s+na\s+edi[çc][aã]o|est[áa]\s+no\s+ritmo)\b/i
const FOLLOWUP_EXECUTION_RE =
  /\b(pode\s+(executar|fazer|aplicar|seguir|mandar)|execut[ae]|fa[çc]a\s+isso|aplique\s+isso|manda\s+ver|agora\s+(altere|mude|fa[çc]a|aplique|crie)|essa\s+[úu]ltima|a\s+(primeira|segunda|terceira))\b/i

/**
 * Decide dinamicamente quais blocos de contexto carregar sob demanda para a mensagem atual.
 * Conversas simples ("oi", "está funcionando?", "o que você consegue fazer?", "gostei da segunda.")
 * retornam exclusivamente `['chat_light']` para evitar carregar toda a produção sem necessidade.
 */
export function resolveAgenticContextScopes(input: {
  userText: string
  mode: EditorConversationMode
  recentMessages?: EditorConversationMessage[]
  auxiliaryIntent?: ChatToolIntent
}): AgenticChatContextScope[] {
  const t = String(input.userText ?? '').trim()
  if (!t) return ['chat_light']

  if (LIGHT_CHAT_ONLY_RE.test(t) || CAPABILITY_OR_HEALTH_RE.test(t)) {
    return ['chat_light']
  }
  if (input.mode === 'consult' && PREFERENCE_ONLY_RE.test(t)) {
    return ['chat_light']
  }
  if (
    input.mode === 'consult' &&
    SIMPLE_INVENTORY_QUESTION_RE.test(t) &&
    !VISUAL_FLOW_SCOPE_RE.test(t) &&
    !REVIEW_SCOPE_RE.test(t) &&
    !MUSIC_SCOPE_RE.test(t)
  ) {
    return ['chat_light']
  }

  const scopes = new Set<AgenticChatContextScope>()
  if (MUSIC_SCOPE_RE.test(t)) scopes.add('music')
  if (EDIT_SCOPE_RE.test(t)) scopes.add('edit')
  if (VISUAL_FLOW_SCOPE_RE.test(t) || FLOW_STATUS_FOLLOWUP_RE.test(t)) scopes.add('visual_flow')
  if (REVIEW_SCOPE_RE.test(t)) scopes.add('review')

  if (input.auxiliaryIntent === 'creative_resource') scopes.add('edit')
  if (input.auxiliaryIntent === 'flow_visual') scopes.add('visual_flow')
  if (input.auxiliaryIntent === 'timeline_review') {
    scopes.add('review')
    scopes.add('edit')
  }

  // Continuidade após turno de Flow (mesmo em consulta, ex.: "nao ta gerando nada" após "pode gerar"):
  // mantém o escopo visual_flow ativo para que o agente possa inspecionar o status real da fila via MCP.
  const recentTail = (input.recentMessages ?? []).slice(-3)
  if (
    recentTail.some(
      (m) => m.toolIntent === 'flow_visual' || /\b(EXP_B\d+|Google\s+Flow|gera[çc][ãa]o\s+iniciada\s+no\s+Flow)\b/i.test(m.text),
    ) &&
    !PREFERENCE_ONLY_RE.test(t)
  ) {
    scopes.add('visual_flow')
  }

  // Follow-ups dependentes de histórico ("Pode executar.", "Faça isso", "Agora altere somente a tipografia."):
  // herdam os escopos relevantes das mensagens recentes sem carregar a produção inteira.
  if (FOLLOWUP_EXECUTION_RE.test(t) || input.mode === 'execute') {
    scopes.add('edit')
    const recentText = (input.recentMessages ?? [])
      .slice(-4)
      .map((m) => m.text)
      .join(' ')
    if (VISUAL_FLOW_SCOPE_RE.test(recentText)) scopes.add('visual_flow')
    if (REVIEW_SCOPE_RE.test(recentText)) scopes.add('review')
    if (MUSIC_SCOPE_RE.test(recentText)) scopes.add('music')
  }

  if (scopes.size === 0) return ['chat_light']
  return Array.from(scopes)
}

export interface CompactTimelineSnapshotInfo {
  snapshotId: string
  version: number
  label: string
  createdAt: string
}

export interface AgenticChatOnDemandContext {
  editorProjectId: string
  /** ID do projeto musical (`musicProjectId`) ou fallback `editorProjectId` para ferramentas MCP. */
  mcpProjectId: string
  runId: string | null
  projectName: string
  aspect: string
  fps: number
  durationSec: number
  timelineVersion: number
  music?: {
    artistName: string | null
    genreOrStyle: string | null
    estimatedBpm: number | null
    conceptTitle: string | null
    conceptSummary: string | null
    visualPalette: string | null
    lyricsExcerpt: string | null
    hasTimedCaptions: boolean
    timing?: {
      map: import('../creativeEngine/mediaAndMusicIntelligence').RichMusicalEditingMap
      measuredAudio: boolean
      hasSectionMarkers: boolean
      captions: Array<{ start: number; end: number; text: string }>
    }
  } | null
  edit?: {
    tracksSummary: Array<{ id: string; kind: string; name: string; locked: boolean; clipsCount: number }>
    totalClips: number
    textClips: Array<{
      clipId: string
      title: string
      subtitle: string
      start: number
      end: number
      templateId: string
      fontFamily: string | null
      locked: boolean
    }>
    customAndOverlayClips: Array<{
      clipId: string
      assetId: string
      assetName: string
      start: number
      end: number
      origin: string | null
      locked: boolean
    }>
    recentSnapshots: CompactTimelineSnapshotInfo[]
  } | null
  visualReferences?: ProjectReferenceResolution | null
  /** Origem no Clipe com IA e no Google Flow (ver `productionDossier.ts`). */
  production?: AgenticProductionContext | null
}

export interface AgenticProductionImage {
  /** Identificador para `proposals[].requiredReferenceIds` no planejamento de B-rolls. */
  refId: string
  assetId: string
  sceneId: string
  sceneNumber: number
  section: string | null
  startSec: number | null
  endSec: number | null
  prompt: string | null
  approved: boolean
  hasVideo: boolean
  /** Cena prevista para LipSync (a imagem sozinha não significa LipSync pronto). */
  isLipSync: boolean
  /** A cena e o prompt continuam registrados mesmo quando o arquivo saiu do disco. */
  fileAvailable: boolean
}

export interface AgenticProductionConcept {
  id: string
  title: string
  format: string | null
  approved: boolean
  summary: string | null
  cinematography: string | null
  editingStrategy: string | null
}

export interface AgenticProductionReferenceImage {
  /** Identificador de referência do grafo canônico (pode ser usado em `requiredReferenceIds` quando `usableAsStartFrame` é true). */
  refId: string
  label: string
  category: string | null
  approved: boolean
  fileAvailable: boolean
  /** false para fichas multiângulo / character sheet / band sheet (não servem como quadro inicial I2V). */
  usableAsStartFrame: boolean
}

export interface AgenticActiveFlowExpansion {
  sessionId: string
  phase: string
  flowProjectTitle: string | null
  flowProjectUrl: string | null
  requests: Array<{
    sceneId: string
    status: string
    model: string
    remoteVideoJobId: string | null
    queueWaitReason: string | null
    errorMessage: string | null
  }>
}

export interface AgenticProductionContext {
  runId: string | null
  flowProject: { id: string; title: string | null; url: string } | null
  imageModel: string | null
  videoModel: string | null
  userNotes: string | null
  visualDirection: string | null
  concepts?: AgenticProductionConcept[]
  referenceImages?: AgenticProductionReferenceImage[]
  images: AgenticProductionImage[]
  activeExpansion?: AgenticActiveFlowExpansion | null
}

/** Vínculo com o Clipe com IA e o Flow: resumo em todo turno; ideias, referências, cenas e prompts no escopo visual. */
function buildProductionContextLines(production: AgenticProductionContext, detailed: boolean, stage?: EditorStageContext): string[] {
  const { flowProject, images } = production
  const concepts = production.concepts ?? []
  const referenceImages = production.referenceImages ?? []
  const approvedConcept = concepts.find((c) => c.approved) ?? concepts[0] ?? null
  const missing = images.filter((i) => !i.fileAvailable).length
  const lines = [
    '',
    'PRODUÇÃO DE ORIGEM (Clipe com IA e Google Flow):',
    production.runId
      ? `- Produção do Clipe com IA vinculada: ${production.runId} · ${concepts.length} ideia(s)/conceito(s), ${referenceImages.length} referência(s) visuais da Bíblia, ${images.length} cena(s) com imagem criada (${images.filter((i) => i.hasVideo).length} já com vídeo).${missing > 0 ? ` ${missing} imagem(ns) não está(ão) mais neste computador: use o prompt da cena, mas não como quadro inicial.` : ''}`
      : '- Este projeto do editor não nasceu no Clipe com IA: não há storyboard nem imagens de origem registradas.',
    ...(approvedConcept
      ? [
          `- Conceito criativo aprovado: "${approvedConcept.title}"${approvedConcept.format ? ` (${approvedConcept.format})` : ''}${approvedConcept.summary ? ` — ${approvedConcept.summary.replace(/\s+/g, ' ').slice(0, 260)}` : ''}`,
        ]
      : []),
    flowProject
      ? `- Projeto no Google Flow: ${flowProject.title ?? 'sem título salvo'} · ${flowProject.url} (todos os novos B-rolls e imagens são gerados neste mesmo projeto).`
      : '- Projeto no Google Flow: não registrado. Use atlas_flow_context e atlas_flow_link (por ID existente ou create=true) para verificar, reutilizar ou criar automaticamente UM único projeto remoto no Google Flow — não peça URL manual ao usuário quando o sistema puder estabelecer o vínculo.',
  ]
  if (production.imageModel || production.videoModel) {
    lines.push(`- Modelos da produção: imagem ${production.imageModel ?? 'não definido'} · vídeo ${production.videoModel ?? 'não definido'}`)
  }
  if (production.activeExpansion && production.activeExpansion.requests.length > 0) {
    const exp = production.activeExpansion
    lines.push(
      `- Sessão de expansão Flow mais recente (${exp.sessionId} · fase: ${exp.phase}):`,
      ...exp.requests.slice(0, 12).map(
        (r) =>
          `  ${r.sceneId}: ${r.status} · ${r.model}${r.remoteVideoJobId ? ` · job=${r.remoteVideoJobId}` : ''}${r.queueWaitReason ? ` · fila: ${r.queueWaitReason}` : ''}${r.errorMessage ? ` · aviso/erro: ${r.errorMessage.slice(0, 180)}` : ''}`,
      ),
    )
  }
  if (!detailed) return lines

  if (concepts.length > 0) {
    lines.push('- Ideias e conceitos criados no Clipe com IA:')
    for (const c of concepts.slice(0, 6)) {
      lines.push(
        `  [${c.approved ? 'APROVADO' : 'alternativa'}] ${c.title}${c.format ? ` (${c.format})` : ''}${c.summary ? ` — ${c.summary.replace(/\s+/g, ' ').slice(0, 320)}` : ''}`,
      )
      if (c.approved && c.cinematography) {
        lines.push(`    Linguagem cinematográfica: ${c.cinematography.replace(/\s+/g, ' ').slice(0, 320)}`)
      }
      if (c.approved && c.editingStrategy) {
        lines.push(`    Estratégia de edição: ${c.editingStrategy.replace(/\s+/g, ' ').slice(0, 320)}`)
      }
    }
  }
  if (production.userNotes) lines.push(`- Observações do usuário na produção: ${production.userNotes.slice(0, 600)}`)
  if (production.visualDirection) lines.push(`- Direção visual aprovada: ${production.visualDirection.slice(0, 1200)}`)
  if (referenceImages.length > 0) {
    lines.push(
      '- Imagens de referência da Bíblia Visual (cenário, palco, looks, fichas):',
      ...referenceImages.slice(0, 30).map(
        (r) =>
          `  ${r.refId} · ${r.label}${r.category ? ` (${r.category})` : ''} · ${r.approved ? 'aprovada' : 'pendente'}${r.fileAvailable ? '' : ', arquivo ausente'}${r.usableAsStartFrame ? ', pode ser quadro inicial I2V' : ', só referência visual (não usar como quadro inicial)'}`,
      ),
      '- Para VER as referências da Bíblia Visual: `create_contact_sheet` com `productionReferences: true` (até 9 por folha; avance com `offset`).',
    )
  }
  if (images.length > 0) {
    const time = (image: AgenticProductionImage) =>
      image.startSec != null && image.endSec != null ? ` · ${image.startSec.toFixed(1)}–${image.endSec.toFixed(1)}s` : ''
    lines.push(
      '- Imagens das cenas (refId · trecho · situação · prompt):',
      ...images
        .filter(image => !stage || stage.kind !== 'segment' || image.startSec == null || image.endSec == null ||
          (image.startSec < stage.endSec + 2 && image.endSec > Math.max(0, stage.startSec - 2)))
        .slice(0, stage ? 15 : 60)
        .map(
          (i) =>
            `  ${i.refId}${i.section ? ` · ${i.section}` : ''}${time(i)} · ${i.approved ? 'aprovada' : 'pendente'}${i.isLipSync ? ', cena de LipSync' : ''}${i.hasVideo ? ', já tem vídeo' : ', só imagem provisória (sem vídeo)'}${i.fileAvailable ? '' : ', arquivo ausente'}${i.prompt ? ` · "${i.prompt.replace(/\s+/g, ' ').slice(0, 160)}"` : ''}`,
        ),
      '- "aprovada" vale para a IMAGEM. Só afirme que uma cena tem vídeo ou LipSync pronto quando ela estiver marcada "já tem vídeo".',
      '- Antes de propor ou planejar B-rolls, VEJA as imagens das cenas e referências; não planeje só pelos prompts. Prefira partir de uma imagem existente e descreva uma única ação simples por vídeo.',
      '- Para VER as imagens: `create_contact_sheet` com `storyboardFrames: true` (cenas) ou `productionReferences: true` (referências da Bíblia Visual), até 9 por folha (`offset`), ou `extract_frames` com o `assetId` da cena e `timesSec: [0]`. Prompts completos e assetIds: `get_storyboard_and_assets`.',
      '- Para animar uma imagem existente, consulte atlas_flow_context e use startImageId apenas com quadro aprovado do Atlas Flow; para cenas do mesmo local, o quadro deve ter vínculo verificável com o cenário. Não envie fichas de personagem ou banda como quadro inicial.',
    )
  }
  return lines
}

/** Constrói um resumo compacto da timeline sob demanda (sem despejar JSON gigante no prompt). */
export function buildCompactEditContext(input: {
  timeline: EditorTimeline
  assetsById: ReadonlyMap<string, { id: string; name: string; kind: string }>
  recentSnapshots: CompactTimelineSnapshotInfo[]
}): NonNullable<AgenticChatOnDemandContext['edit']> {
  const clipCountByTrack = new Map<string, number>()
  for (const c of input.timeline.clips) {
    clipCountByTrack.set(c.trackId, (clipCountByTrack.get(c.trackId) ?? 0) + 1)
  }
  const tracksSummary = input.timeline.tracks.map((t) => ({
    id: t.id,
    kind: t.kind,
    name: t.name,
    locked: Boolean(t.locked),
    clipsCount: clipCountByTrack.get(t.id) ?? 0,
  }))
  const textClips = input.timeline.clips
    .filter((c) => c.role === 'text' && c.text)
    .slice(0, 20)
    .map((c) => ({
      clipId: c.id,
      title: c.text!.title,
      subtitle: c.text!.subtitle,
      start: Number(c.start.toFixed(2)),
      end: Number((c.start + Math.max(0, c.outPoint - c.inPoint)).toFixed(2)),
      templateId: c.text!.templateId,
      fontFamily: c.text!.titleStyle?.fontFamily ?? null,
      locked: Boolean(c.locked),
    }))
  const customAndOverlayClips = input.timeline.clips
    .filter(
      (c) =>
        c.role === 'media' &&
        (c.creativeMeta?.origin === 'creative_code_lab' ||
          c.creativeMeta?.origin === 'remotion' ||
          c.creativeMeta?.origin === 'hyperframes' ||
          c.creativeMeta?.origin === 'stock_licensed' ||
          c.start < 12),
    )
    .slice(0, 20)
    .map((c) => ({
      clipId: c.id,
      assetId: c.assetId,
      assetName: input.assetsById.get(c.assetId)?.name ?? c.assetId,
      start: Number(c.start.toFixed(2)),
      end: Number((c.start + Math.max(0, c.outPoint - c.inPoint)).toFixed(2)),
      origin: c.creativeMeta?.origin ?? null,
      locked: Boolean(c.locked),
    }))
  return {
    tracksSummary,
    totalClips: input.timeline.clips.length,
    textClips,
    customAndOverlayClips,
    recentSnapshots: input.recentSnapshots.slice(0, 8),
  }
}

export interface EditorStageContext {
  kind: 'planning' | 'segment' | 'refinement' | 'final_review'
  startSec: number
  endSec: number
  objective?: string
}

/** Contexto completo permanece consultável via MCP. O prompt da etapa só leva o que ela usa. */
export function compactStagedAgenticContext(
  context: AgenticChatOnDemandContext,
  stage: EditorStageContext,
): AgenticChatOnDemandContext {
  const segment = stage.kind === 'segment'
  const start = Math.max(0, stage.startSec - 2)
  const end = stage.endSec + 2
  const overlap = (a: number, b: number) => a < end && b > start
  const music = context.music
  const timing = music?.timing
  const edit = context.edit
  return {
    ...context,
    ...(music && timing ? { music: {
      ...music,
      timing: {
        ...timing,
        map: {
          ...timing.map,
          sections: segment
            ? timing.map.sections.filter(section => overlap(section.startSec, section.endSec))
            : timing.map.sections,
          dynamicEvents: segment
            ? timing.map.dynamicEvents.filter(event => event.timeSec >= start && event.timeSec <= end)
            : [],
        },
        captions: segment ? timing.captions.filter(cue => overlap(cue.start, cue.end)) : [],
      },
    } } : {}),
    ...(edit && segment ? { edit: {
      ...edit,
      textClips: edit.textClips.filter(clip => overlap(clip.start, clip.end)),
      customAndOverlayClips: edit.customAndOverlayClips.filter(clip => overlap(clip.start, clip.end)),
      recentSnapshots: edit.recentSnapshots.slice(0, 2),
    } } : {}),
    // O inventário e a expansão ativos continuam disponíveis; o recorte visual ocorre só na serialização.
  }
}

export interface AgenticChatPromptInput {
  userText: string
  mode: EditorConversationMode
  autonomyMode: EditingDirectorAutonomyMode
  provider: EditingDirectorProvider
  scopes: AgenticChatContextScope[]
  context: AgenticChatOnDemandContext
  historyMessages: EditorConversationMessage[]
  neuralContext?: string
  /** Padrões já repetidos nos clipes anteriores do artista. */
  artistRepetition?: ArtistRepetitionDiagnosis | null
  /** Outros vídeos já montados no Atlas, de qualquer artista: o repertório que este vídeo não repete. */
  otherVideos?: readonly VideoFingerprint[]
  artistKey?: string | null
  /** Pesquisa nativa do provedor liberada neste turno. */
  webResearch?: boolean
  stageContext?: EditorStageContext
  mcpAttached: boolean
  exposedTools: string[]
  /** O que o Atlas já fez nesta mensagem antes de chamar o modelo (ex.: salvar o vínculo do Flow). */
  notice?: string | null
  /** Edição em etapas: instruções da etapa atual (ver `stagedEdit.ts`). */
  stageBriefing?: string | null
  /** Exclusivo da etapa interna de planejamento, nunca inferido da mensagem do usuário. */
  readOnlyStage?: boolean
  /** Pedido de criação no Flow nesta mensagem (ver `flowGenerationRequest.ts`). */
  flowGeneration?: { state: 'start' | 'confirm' | 'disabled'; allowNewImages: boolean; planningOnly?: boolean } | null
}

function buildFlowGenerationLines(request: NonNullable<AgenticChatPromptInput['flowGeneration']>): string[] {
  if (request.state === 'disabled') {
    return [
      '',
      'PEDIDO DE CRIAÇÃO NO FLOW: a criação de cenas no Google Flow está desligada neste projeto. Salve o plano se puder e diga ao usuário para ligar a permissão em "Permissões e configurações avançadas".',
    ]
  }
  return [
    '',
    'PEDIDO DE B-ROLLS NO FLOW:',
    '- Use a música, a montagem, o conceito aprovado e as referências já vinculadas à produção para escolher as cenas, os pontos de entrada e os enquadramentos. Escreva os prompts a partir desse contexto e preserve a continuidade visual. Não peça ao usuário para escrever um prompt ou confirmar por mensagem.',
    '- Informe startSec e timelineDurationSec de acordo com o mapa musical, preservando as entradas indicadas. Priorize pausas e finais de frases. Retorne à performance na retomada da voz.',
    '- Use atlas_flow_context e salve todas as cenas em UMA chamada atlas_flow_plan quando esta for a ação de planejamento ou o modo assistido. Em aplicação direta, use atlas_flow_create quando disponível. Sem quantidade pedida, planeje 3 a 6 cenas.',
    '- Informe sceneContext para cada cena: performance, audience ou venue no mesmo ambiente; independent somente para outro local. O Atlas inclui cenário aprovado automaticamente. Não coloque cantor/banda em plateia ou ambiente sem intenção explícita. Nunca ignore um erro de referência.',
    '- Resuma o plano ou lote e seus resultados reais; quando planejado, indique o botão "Gerar B-rolls" para a confirmação.',

  ]
}

/**
 * Monta o prompt conversacional agêntico do Atlas AI Director.
 * O modelo é livre para decidir se responde direto em conversa ou se combina uma ou múltiplas
 * ferramentas MCP sob demanda — sem JSON forçado e sem receitas fixas.
 */
export function buildAgenticChatPrompt(input: AgenticChatPromptInput): string {
  const isLightOnly = input.scopes.length === 1 && input.scopes[0] === 'chat_light'
  const lines: string[] = [
    'Você é o Atlas AI Director, um diretor audiovisual e editor conversacional dentro do Atlas AI Studio.',
    'Converse naturalmente em português do Brasil, de forma clara, objetiva e colaborativa (estilo ChatGPT / Claude Code / Codex).',
    'NÃO envolva sua resposta em JSON técnico nem use checklists rígidos ou receitas fixas; responda diretamente ao usuário.',
    NO_ATLAS_VIDEO_BRANDING_RULE,
    '',
    'IDENTIFICAÇÃO DA PRODUÇÃO ATUAL:',
    `- editorProjectId: ${input.context.editorProjectId}`,
    `- projectId (para ferramentas MCP): ${input.context.mcpProjectId}`,
    `- Nome: ${input.context.projectName}`,
    `- Formato: ${input.context.aspect} · ${input.context.fps} fps · duração ~${input.context.durationSec.toFixed(1)}s · revisão atual da timeline (expectedVersion): ${input.context.timelineVersion}`,
    ...(input.context.runId ? [`- runId AI Studio vinculado: ${input.context.runId}`] : []),
  ]

  if (input.mcpAttached && input.exposedTools.length > 0) {
    lines.push(
      '',
      `FERRAMENTAS MCP DISPONÍVEIS NESTE TURNO (${input.exposedTools.length}):`,
      input.exposedTools.join(', '),
      'Use ferramentas APENAS quando necessárias para responder com precisão ou executar o que o usuário pediu. Você pode combinar várias ferramentas em sequência no mesmo turno e usar o resultado de uma ferramenta como entrada da próxima.',
    )
  } else {
    lines.push(
      '',
      'AVISO DE FERRAMENTAS: Nenhuma ferramenta MCP está anexada neste turno. Responda honestamente em conversa e NUNCA afirme ter modificado a timeline, renderizado arquivos ou executado undo sem uma chamada real bem-sucedida.',
    )
  }

  lines.push('')
  if (input.flowGeneration?.planningOnly) {
    lines.push(
      'MODO ATUAL: PLANEJAMENTO DE B-ROLLS.',
      '- Use as ferramentas de leitura para preparar as cenas e salve o plano com `atlas_flow_plan`; nunca dispare geração nessa etapa.',
      '- O Atlas cuida da geração depois do planejamento. Preserve a montagem existente.',
    )
  } else if (input.readOnlyStage) {
    lines.push(
      'ETAPA INTERNA DE PLANEJAMENTO (somente leitura).',
      input.stageContext?.kind === 'final_review' ? '- Não altere a timeline nesta passagem. Renderize e inspecione somente as janelas faltantes da revisão atual.' : '- Não altere a timeline nem execute renderizações nesta etapa interna; a aplicação ocorre nas próximas etapas automaticamente.',
    )
  } else if (input.stageContext) {
    lines.push(
      'EDIÇÃO POR ETAPA — direção artística + execução nativa:',
      '- Execute somente a etapa atual. Para cortes, transições, cor, fades, textos e sincronismo, reúna operações compatíveis em UM timeline_apply_patch transacional (expectedVersion atual e requestId único). Não chame uma ferramenta por clipe.',
      '- Leia get_timeline com detail="compact", rangeStartSec/rangeEndSec da etapa e limit=80. Obtenha detalhes completos somente quando necessários. Em conflito de revisão, releia o intervalo e tente uma vez.',
      `- Recursos originais quando necessários: use \`render_remotion_video\` (React/TSX com \`remotion\`, \`@remotion/transitions\`, \`@remotion/shapes\`, \`@remotion/paths\`, \`@remotion/noise\`, \`@remotion/motion-blur\`, \`@remotion/captions\`, \`@remotion/media-utils\`, podendo combinar até ${REMOTION_RENDER_LIMITS.maxMediaBindings} mídias reais do projeto via \`mediaBindings\` + \`staticFile(props.atlas.media.<alias>)\` e legendas/batidas de \`props.atlas\`) OU \`execute_creative_code\` (HTML/CSS/SVG/GSAP/Three.js com \`window.__ATLAS_SEEK__(frame,timeSec,progress)\`). Renderize em 1920×1080 (ou proporção do projeto, ex.: 1080×1920 em 9:16), 24 ou 30 fps, com liberdade criativa para escolher a duração (até ${REMOTION_RENDER_LIMITS.maxDurationSec} s no Remotion) e quantas composições enriquecerem a etapa. Para título sobre o vídeo: title_overlay, transparentBackground=true, webm_vp9_alpha, sem manchas/placas atrás das letras; corrija a origem se o controle alfa reprovar. Use texto nativo quando suficiente.`,
      '- Não refaça trabalho já concluído. Use ferramentas de leitura e revisão só quando necessário; preserve evidências e a etapa final obrigatória. Resuma o resultado em até 3 frases.',
    )
  } else {
    lines.push(
      'EDIÇÃO CONVERSACIONAL COM APLICAÇÃO DIRETA:',
      '- As ferramentas de edição estão disponíveis para atender aos pedidos do usuário. Interprete a mensagem atual em conjunto com o histórico; a classificação automática de consulta ou execução não determina autorização.',
      '- Quando o usuário pedir uma alteração, escolher uma ação ou mandar continuar um trabalho já solicitado, EXECUTE no mesmo turno o que estiver ao alcance das ferramentas. Não peça confirmação repetida, troca de modo ou novo comando, mesmo que mensagens antigas digam o contrário. Se houver dúvida real sobre o objetivo, esclareça somente essa dúvida.',
      '- Perguntas, pedidos exclusivos de opinião ou planejamento, saudações e comentários sem solicitação de mudança recebem resposta natural, sem alterar a timeline. Não confunda uma instrução formulada como pergunta ("Você pode colocar um título?") com simples consulta.',
      '- Respeite rigorosamente o escopo pedido: se o usuário pedir "altere somente a tipografia", altere SOMENTE a tipografia sem mexer em outros clipes; se pedir "desfaça essa última alteração", use `timeline_list_snapshots` + `timeline_rollback` para restaurar a revisão anterior.',
      '- Para referências ao histórico ("Pode executar", "Faça isso", "a segunda ideia"), execute especificamente o item combinado na conversa anterior.',
      `- Para criar vídeos programáveis, edições multi-clipe, split-screen, picture-in-picture, legendas cinéticas sincronizadas à música, gráficos reativos ao áudio, aberturas, transições, créditos ou sequências/clipes completos em React/TSX: use \`render_remotion_video\` (Remotion 4 com \`remotion\`, \`@remotion/transitions\`, \`@remotion/shapes\`, \`@remotion/paths\`, \`@remotion/noise\`, \`@remotion/motion-blur\`, \`@remotion/captions\`, \`@remotion/media-utils\`, \`@remotion/layout-utils\`). Você pode referenciar até ${REMOTION_RENDER_LIMITS.maxMediaBindings} vídeos, imagens e áudios reais do projeto via \`mediaBindings: [{ alias: "clipA", assetId: "..." }]\` e usá-los com \`<OffthreadVideo src={staticFile(props.atlas.media.clipA)} />\`, \`<Img />\` e \`<Audio />\`, além de ler legendas/seções em \`props.atlas.captions\` e \`props.atlas.beats\` e fontes offline em \`props.atlas.fonts\`. Escreva componentes determinísticos orientados exclusivamente por \`useCurrentFrame()\`, \`useVideoConfig()\`, \`interpolate()\` e \`spring()\` (nunca \`Math.random()\`, \`setTimeout\` ou CSS \`transition\`). Use \`list_remotion_compositions\` e \`get_remotion_composition\` para inspecionar e gerar novas versões (\`v2\`, \`v3\`…) de composições já criadas. Para animações HTML/SVG/GSAP/Three.js puras também existe \`execute_creative_code\` (com \`window.__ATLAS_SEEK__ = (frame, timeSec, progress) => { ... }\`). Qualidade vem antes da velocidade do render: renderize em 1920×1080 (ou na proporção do projeto, ex.: 1080×1920 em 9:16) a 24 ou 30 fps, use \`outputFormat: "mp4_h264"\` (\`transparentBackground: false\`) em cenas opacas e \`outputFormat: "webm_vp9_alpha"\` (\`transparentBackground: true\`) apenas em overlays transparentes, com liberdade total de duração (até ${REMOTION_RENDER_LIMITS.maxDurationSec} s / ${REMOTION_RENDER_LIMITS.maxFrameCount} frames por composição no Remotion) e sem limite artificial de composições por turno — crie quantas enriquecerem o vídeo. Combine com \`timeline_apply_patch\` (\`split_clip\`, \`trim_clip\`, \`set_transition\`, \`add_text_overlay\`, \`update_text_clip\`, \`set_clip_effects\`, \`set_clip_animation\`, \`insert_effect\`, \`set_clip_audio\`, \`duplicate_clip\`, \`insert_clip\`, \`replace_clip_asset\`) no mesmo turno.`,
      '- Títulos, lettering, identificação do artista e créditos SOBRE O VÍDEO: use `compositionRole: "title_overlay"`, `transparentBackground: true`, `outputFormat: "webm_vp9_alpha"`. Não crie manchas, blobs, círculos preenchidos, placas grandes, gradientes de contraste, véus ou fundos atrás da tipografia; sombra e brilho devem ficar restritos às letras. Use `full_frame` para uma abertura, cartela ou encerramento que ocupa a tela inteira; `effect_overlay` é para efeitos separados. Se `TITLE_ALPHA_QUALITY_FAILED` ou `TITLE_ALPHA_REQUIRED`, corrija a composição na origem, renderize nova versão com o mesmo compositionId e só importe/aplique quando a qualidade alfa for aprovada. Nunca contorne o controle importando o arquivo reprovado. Se o pedido for retirar uma mancha de um título já inserido, preserve lettering, posição, duração, desvanecimento e os demais clipes: recrie apenas a versão limpa e use `replace_clip_asset` no clipe correspondente, ou `update_text_clip` se nativo.',
      '- Para textos nativos da timeline, `timeline_apply_patch` aceita `add_text_overlay` e `update_text_clip` (com `fontFamily`, `fontWeight`, `fontSizePercent`, `letterSpacing`, `textTransform`, `colorHex`, `templateId`, `motionId`).',
      '- Para alterar a tipografia de uma abertura criada via `execute_creative_code`, gere a nova versão (v2) com o mesmo `compositionId` alterando somente a tipografia e trocar o ativo do clipe com `replace_clip_asset`, OU alterar o clipe de texto com `update_text_clip` — escolha conforme o que existir na timeline.',
      '- Sempre informe `projectId`, `editorProjectId`, `expectedVersion` atual e um `requestId` único nas chamadas de escrita. Em `TIMELINE_VERSION_CONFLICT`, consulte `get_timeline` para obter a nova `currentVersion` e tente uma única vez.',
    )
  }

  const canEdit = !input.readOnlyStage && !input.flowGeneration?.planningOnly && input.exposedTools.includes('timeline_apply_patch')
  if (canEdit) lines.push('', ...FULL_AUTONOMY_LINES)

  if (isLightOnly) {
    lines.push(
      '',
      'CONTEXTO LEVE: Nenhuma mídia pesada foi pré-carregada para manter a conversa instantânea. Se precisar inspecionar a produção, chame ferramentas de leitura sob demanda.',
    )
  }

  if (!isLightOnly) {
    lines.push(...buildCreativeExcellenceLines({
      stage: input.stageContext?.kind,
      writesPrompts: Boolean(input.flowGeneration) || (input.scopes.includes('visual_flow') && input.stageContext?.kind !== 'final_review'),
    }))
    if (input.stageContext?.kind !== 'final_review') lines.push(...buildArsenalLines(input.exposedTools))
    if (input.scopes.includes('edit') && input.stageContext?.kind !== 'final_review') {
      lines.push('', ...buildTransitionVocabularyLines(), ...(canEdit ? buildNativeVocabularyLines() : []))
    }
    if (input.stageContext?.kind !== 'final_review') {
      lines.push(...buildNoveltyLines(input.artistRepetition), ...buildUniquenessLines(input.otherVideos ?? [], input.artistKey))
    }
  }
  if (input.webResearch) lines.push(...WEB_RESEARCH_LINES)

  if (input.context.production) {
    lines.push(...buildProductionContextLines(input.context.production, input.scopes.includes('visual_flow'), input.stageContext))
  }

  if (input.context.music) {
    const m = input.context.music
    lines.push(
      '',
      'CONTEXTO MUSICAL (carregado sob demanda):',
      `- Artista: ${m.artistName ?? 'não informado'} · Estilo: ${m.genreOrStyle ?? 'não informado'}${m.estimatedBpm ? ` · BPM ~${m.estimatedBpm}` : ''}`,
      ...(m.conceptTitle ? [`- Conceito aprovado: ${m.conceptTitle}${m.conceptSummary ? ` — ${m.conceptSummary.slice(0, 420)}` : ''}`] : []),
      ...(m.visualPalette ? [`- Paleta/Iluminação: ${m.visualPalette.slice(0, 260)}`] : []),
      ...(m.lyricsExcerpt ? [`- Trecho da letra:\n${m.lyricsExcerpt.slice(0, 1200)}`] : []),
      `- Legendas sincronizadas disponíveis: ${m.hasTimedCaptions ? 'sim (use get_full_lyrics_and_captions para tempos exatos)' : 'não confirmadas'}`,
    )
    if (m.timing) {
      const { map, measuredAudio, hasSectionMarkers, captions } = m.timing
      lines.push(
        '',
        'MAPA MUSICAL NO TEMPO DA TIMELINE:',
        `- Áudio master ${measuredAudio ? 'medido' : 'sem medição disponível'} · seções ${hasSectionMarkers ? 'marcadas no projeto' : 'estimadas pela duração; confirme com a montagem e as frases abaixo'}.`,
        ...map.sections.slice(0, 45).map((section) =>
          `- ${section.startSec.toFixed(2)}–${section.endSec.toFixed(2)} s · ${section.label} · energia ${section.energySlope} · presença vocal estimada ${Math.round(section.vocalPresenceRatio * 100)}%`,
        ),
        ...(measuredAudio && map.dynamicEvents.length > 0 ? [
          `- Sinais de ritmo e energia: ${map.dynamicEvents.slice(0, 55).map((event) => `${event.timeSec.toFixed(2)} s ${event.note}`).join(' · ')}`,
        ] : []),
        ...(captions.length ? [
          '- Frases alinhadas à timeline:',
          ...captions.slice(0, 65).map((cue) => `  ${cue.start.toFixed(2)}–${cue.end.toFixed(2)} s · ${cue.text.trim().slice(0, 100)}`),
        ] : []),
      )
    }
  }

  if (input.context.edit) {
    const e = input.context.edit
    lines.push(
      '',
      'CONTEXTO RESUMIDO DA TIMELINE (carregado sob demanda — use `get_timeline` para detalhes completos):',
      `- Total de clipes: ${e.totalClips} · Revisão atual: ${input.context.timelineVersion}`,
      `- Trilhas: ${e.tracksSummary.map((t) => `${t.id}[${t.kind}${t.locked ? ',locked' : ''}:"${t.name}"(${t.clipsCount})]`).join(' | ') || 'nenhuma'}`,
    )
    if (e.textClips.length > 0) {
      lines.push(
        `- Clipes de texto existentes: ${e.textClips
          .map(
            (c) =>
              `${c.clipId}("${c.title}" ${c.start}s–${c.end}s template=${c.templateId}${c.fontFamily ? ` font=${c.fontFamily}` : ''}${c.locked ? ' locked' : ''})`,
          )
          .join('; ')}`,
      )
    }
    if (e.customAndOverlayClips.length > 0) {
      lines.push(
        `- Clipes iniciais/overlays/Code Lab: ${e.customAndOverlayClips
          .map(
            (c) =>
              `${c.clipId}(asset=${c.assetId} "${c.assetName}" ${c.start}s–${c.end}s${c.origin ? ` origin=${c.origin}` : ''}${c.locked ? ' locked' : ''})`,
          )
          .join('; ')}`,
      )
    }
    if (e.recentSnapshots.length > 0) {
      lines.push(
        `- Snapshots recentes (para undo/rollback via timeline_rollback): ${e.recentSnapshots
          .map((s) => `${s.snapshotId}(rev=${s.version}, "${s.label.slice(0, 80)}")`)
          .join('; ')}`,
      )
    }
  }

  if (input.context.visualReferences) {
    const refs = input.context.visualReferences
    lines.push(
      '',
      'REFERÊNCIAS VISUAIS APROVADAS DA PRODUÇÃO (Fase 02 — somente leitura):',
      ...refs.entries.slice(0, 12).map(
        (r) =>
          `- [${r.slot}] refId=${r.refId} · ${r.label} · arquivo=${r.path ? 'presente' : 'ausente'}${r.lockedForProduction ? ' (travada)' : ''}${r.approvedVersion != null ? ` · versão aprovada v${r.approvedVersion}` : ''}${r.sha256 ? ` · SHA-256=${r.sha256.slice(0, 12)}…` : ''}${r.path ? ` · caminho=${r.path}` : ''}`,
      ),
      ...(refs.missingSlots.length > 0 ? [`- Slots ainda ausentes: ${refs.missingSlots.join(', ')}`] : []),
      '- A biblioteca do Atlas Flow vinculado é a fonte dos IDs usados na geração. Use atlas_flow_plan para planejar sem gerar; não use IDs do grafo legado como IDs da galeria.',
    )
  }

  if (input.scopes.includes('review')) {
    lines.push(
      '',
      'ORIENTAÇÃO DE REVISÃO AUDIOVISUAL:',
      '- Use `render_timeline_proxy` + `inspect_render` (e/ou `detect_scenes`, `timeline_validate`, `extract_frames`) para inspecionar a composição real antes de diagnosticar.',
      '- Separe claramente métricas técnicas objetivas (flicker, frames congelados, volume, lacunas, sincronia) de avaliação estética.',
    )
  }

  const historyBlock = buildConversationContextBlock({
    messages: input.historyMessages,
    maxChars: input.stageContext ? (input.stageContext.kind === 'planning' ? 3000 : 2000) : 8000,
  })
  if (!isLightOnly && input.neuralContext) lines.push('', input.neuralContext)
  if (historyBlock) {
    lines.push(historyBlock)
  }

  if (input.notice) {
    lines.push('', `RESULTADO JÁ EXECUTADO PELO ATLAS NESTA MENSAGEM (informe ao usuário): ${input.notice}`)
  }

  const canCreateAtlasFlow = input.exposedTools.includes('atlas_flow_create')
  const nativeAtlasFlow = canCreateAtlasFlow || input.exposedTools.includes('atlas_flow_plan')
  if (nativeAtlasFlow) lines.push(
    '',
    'ATLAS FLOW NATIVO — CENTRO ÚNICO DE GERAÇÃO AUTÔNOMA:',
    '- Quando o usuário pedir novas cenas ou B-rolls para complementar o videoclipe, EXECUTE o fluxo ponta a ponta em vez de apenas listar obstáculos:',
    '  1. Analise a timeline, a letra, as legendas e o áudio (`get_timeline`, `get_full_lyrics_and_captions`, `get_music_intelligence_study` e inspeção visual se necessário) para identificar exatamente onde e por que novas cenas são necessárias.',
    '  2. Defina direção criativa variada e fiel ao videoclipe: use `performance` (músicos/instrumentos/cantor sem canto fora de sincronia), `audience` (plateia/reações), `venue` (ambiente/detalhes do local) ou `independent` (cenas narrativas/outro local) conforme a música pedir. NÃO classifique automaticamente todas as novas cenas como B-roll de ambiente vazio sem pessoas e NÃO substitua a geração pedida por vídeos de bancos de imagens (`stock_*`).',
    '  3. Chame `atlas_flow_context`. Se não houver vínculo local OU se `remote`/`flowProjectId` estiver `null`, chame `atlas_flow_link` (com o ID existente inequívoco, ou `create=true` se ainda não existir projeto local) — `atlas_flow_link` verifica, reutiliza ou cria automaticamente UM único projeto remoto no Google Flow, persiste o vínculo e recupera referências originais. Não peça ao usuário para colar URL manual quando `atlas_flow_link` puder estabelecer o vínculo.',
    '  4. Referências visuais (`references` e `referenceSummary`): reaproveite as referências recuperadas do projeto original (IDs ou tags `[cantor]`, `[banda]`, `[cenario]`). Se ainda faltarem referências essenciais (ex.: `references: []` ou `!hasScenario`), use `atlas_flow_ref` (`action="recover"` para ressincronizar ou `action="from_timeline"` com `assetId`/`timeSec`/`role` para capturar um quadro limpo diretamente de um clipe existente do próprio videoclipe em 0 créditos e inspecioná-lo visualmente). Se o cenário ou objeto não existir em nenhum clipe/projeto, gere a referência ausente em 0 créditos via `mode="image_only"` + `registerAsReference: { role: "cenario" }` no mesmo projeto remoto. Só peça envio/autorização manual ao usuário se faltar foto de pessoa real ausente do clipe ou houver `needsConsentIds` sem autorização.',
    `  5. Envie TODAS as cenas novas em UMA única chamada ${canCreateAtlasFlow && !input.flowGeneration?.planningOnly ? 'atlas_flow_create' : 'atlas_flow_plan'} no MESMO projeto remoto (NUNCA crie um projeto Google Flow por cena; só modelos confirmados sem créditos). Sem quantidade pedida, use 3 a 6 cenas (ou cubra exatamente as lacunas identificadas). Nunca mostre canto fora de sincronismo labial.`,
    '  6. Regras de continuidade: o backend exige cenário aprovado em `performance`, `audience` e `venue` (exceto ao gerar a própria referência de cenário via `registerAsReference.role="cenario"`). Use `independent` apenas para cenas realmente fora do local do clipe. Cantor/banda entram só quando a cena realmente pede; plateia e ambiente não herdam cantor/banda automaticamente. Para `image_then_animate` com `startImageId`, use quadro aprovado com vínculo verificável com o cenário, sem misturar ingredientes.',
    '  7. Posicionamento e preservação: informe `startSec` e `timelineDurationSec` por cena, medidos na timeline e no mapa musical. Os vídeos prontos são importados e inseridos mudos na faixa auxiliar `B-roll · Atlas Flow`, preservando integralmente LipSync, áudio master, legendas e clipes existentes.',
    '  8. Acompanhamento, retomada e validação: consulte `atlas_flow_status` para estado real e importação; use `atlas_flow_review` (`approve`/`reject`, `use_ref` com `role`/`tagKey`, `retry` em falha isolada ou `resume_batch` para retomar apenas cenas pendentes/pausadas/falhas sem JAMAIS regerar cenas já concluídas); use `atlas_flow_import` para mídias prontas já geradas e `timeline_validate` ao confirmar a montagem preservando LipSync, áudio e legendas. Não aguarde em loop nem diga que concluiu antes do estado real.',
    ...(!canCreateAtlasFlow ? ['- Salve o plano com `atlas_flow_plan` e indique o botão "Gerar B-rolls" para confirmação; nenhum lote será enviado antes disso.'] : []),
    '- O lote continua em segundo plano após seu turno; informe o andamento real aqui. NÃO use `expansion_plan_cinematic_brolls` nem ferramentas legadas/pagas; respeite sempre a política de custos.',
  )
  if (input.flowGeneration && (!nativeAtlasFlow || input.flowGeneration.planningOnly)) lines.push(...buildFlowGenerationLines(input.flowGeneration))

  if (input.stageBriefing) {
    lines.push('', input.stageBriefing)
  }

  lines.push('', `MENSAGEM ATUAL DO USUÁRIO:\n${input.userText.trim()}`)
  return lines.join('\n')
}

const TOOL_ACTIVITY_LABELS: Record<string, string> = {
  get_project: 'Lendo dados do projeto…',
  get_production_context_manifest: 'Consultando manifesto da produção…',
  get_timeline: 'Lendo a timeline…',
  timeline_apply_patch: 'Aplicando edição na timeline…',
  timeline_list_snapshots: 'Consultando histórico de versões…',
  timeline_rollback: 'Desfazendo alteração na timeline…',
  timeline_validate: 'Validando integridade da timeline…',
  audit_timeline_originality: 'Auditando originalidade da edição…',
  get_full_lyrics_and_captions: 'Consultando letra e legendas…',
  get_music_intelligence_study: 'Consultando análise musical…',
  analyze_music_track: 'Analisando faixa musical…',
  analyze_music_advanced: 'Analisando ritmo e estrutura musical…',
  get_visual_dependency_graph: 'Consultando referências visuais…',
  get_storyboard_and_assets: 'Consultando storyboard e mídias…',
  get_editorial_reservations: 'Consultando reservas editoriais…',
  execute_creative_code: 'Criando recurso original no sandbox…',
  render_remotion_video: 'Renderizando composição de vídeo no Remotion…',
  list_remotion_compositions: 'Listando composições Remotion do projeto…',
  get_remotion_composition: 'Lendo código e versão da composição Remotion…',
  render_blender_scene: 'Renderizando cena 3D isolada…',
  create_video_watermark: 'Desenhando a marca d’água do vídeo…',
  segment_video: 'Recortando a pessoa do fundo…',
  estimate_depth: 'Calculando profundidade da imagem…',
  upscale_media: 'Melhorando a nitidez da mídia…',
  interpolate_video: 'Criando câmera lenta fluida…',
  import_external_asset: 'Importando ativo para a biblioteca…',
  recommend_and_prepare_typography: 'Preparando recomendação tipográfica…',
  render_timeline_proxy: 'Renderizando prévia da timeline…',
  inspect_render: 'Inspecionando quadros da edição…',
  inspect_video: 'Analisando mídia de vídeo…',
  extract_frames: 'Extraindo quadros para análise…',
  create_contact_sheet: 'Montando folha de contato visual…',
  detect_scenes: 'Detectando cortes e ritmo…',
  stock_search_media: 'Pesquisando mídias licenciadas…',
  stock_preview: 'Visualizando prévia de mídias…',
  stock_contact_sheet: 'Montando folha de contato de stock…',
  stock_acquire_and_import: 'Importando mídia licenciada…',
  search_cinematographic_references: 'Pesquisando referências cinematográficas…',
  atlas_flow_context: 'Consultando referências e modelos do Atlas Flow…',
  atlas_flow_link: 'Vinculando o projeto remoto no Atlas Flow…',
  atlas_flow_ref: 'Preparando referências visuais do Atlas Flow…',
  atlas_flow_plan: 'Preparando plano no Atlas Flow…',
  atlas_flow_create: 'Enfileirando cenas no Atlas Flow…',
  atlas_flow_status: 'Consultando a fila do Atlas Flow…',
  atlas_flow_preview: 'Inspecionando referência do Atlas Flow…',
  atlas_flow_review: 'Revisando cena do Atlas Flow…',
  atlas_flow_import: 'Importando mídia do Atlas Flow…',
  atlas_flow_download: 'Enfileirando downloads do Atlas Flow…',
  expansion_plan_cinematic_brolls: 'Planejando cenas no Google Flow…',
  expansion_get_session_status: 'Verificando status das cenas no Flow…',
  expansion_reconcile_and_import: 'Sincronizando cenas prontas do Flow…',
}

export function describeMcpToolActivity(toolName: string): string {
  return TOOL_ACTIVITY_LABELS[toolName] ?? `Executando ${toolName}…`
}
