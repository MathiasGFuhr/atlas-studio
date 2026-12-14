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
import type { ChatToolIntent } from './chatIntent'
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
const CAPABILITY_OR_HEALTH_RE =
  /\b(est[áa]\s+funcionando|voc[êe]\s+est[áa]\s+(a[íi]|online|vivo|funcionando)|o\s+que\s+voc[êe]\s+(consegue|pode|sabe)\s+fazer|quais\s+ferramentas|como\s+voc[êe]\s+funciona)\b/i
const PREFERENCE_ONLY_RE =
  /^(gostei|curti|prefiro|escolho|quero|fico\s+com)\s+(da|do|a|o)\s+(primeira|segunda|terceira|quarta|quinta|\d+[ªº]?|op[çc][aã]o|ideia)(\s+(ideia|op[çc][aã]o|proposta))?[!?.,\s]*$/i
const SIMPLE_INVENTORY_QUESTION_RE =
  /^(quantos?|quantas?|qual|quais|tem\s+quantos?)\b.*\b(clipes?|trilhas?|dura[çc][aã]o|fps|formato|resolu[çc][aã]o|timeline)\b[^!]*\??$/i

const MUSIC_SCOPE_RE =
  /\b(m[úu]sica|letra|verso|refr[aã]o|ponte|bpm|ritmo|batida|andamento|[áa]udio|melodia|cl[íi]max|emo[çc][aã]o|cantor|cantora|videoclipe|clipe|abertura|encerramento|cr[ée]ditos|melhorar\s+este\s+videoclipe)\b/i
const EDIT_SCOPE_RE =
  /\b(timeline|corte|cortes|clipe|clipes|trilha|efeito|transi[çc][aã]o|cor|color|grade|tipografia|fonte|font|t[íi]tulo|legenda|texto|abertura|encerramento|cr[ée]ditos|anima[çc][aã]o|motion|recurso|composi[çc][aã]o|overlay|insira|inserir|adicione|adicionar|remova|retire|mude|altere|edite|aplique|desfa[çc]a|desfazer|reverta|undo|rollback|executar|fa[çc]a\s+isso|melhorar\s+este\s+videoclipe)\b/i
const VISUAL_FLOW_SCOPE_RE =
  /\b(flow|veo|b-?roll|novas?\s+cenas?|gerar?\s+(cenas?|imagens?|v[íi]deos?)|refer[êe]ncia|refer[êe]ncias|character\s*sheet|band\s*sheet|cen[áa]rio|palco|microfone|stock|pexels|pixabay)\b/i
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
  if (VISUAL_FLOW_SCOPE_RE.test(t)) scopes.add('visual_flow')
  if (REVIEW_SCOPE_RE.test(t)) scopes.add('review')

  if (input.auxiliaryIntent === 'creative_resource') scopes.add('edit')
  if (input.auxiliaryIntent === 'flow_visual') scopes.add('visual_flow')
  if (input.auxiliaryIntent === 'timeline_review') {
    scopes.add('review')
    scopes.add('edit')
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

export interface AgenticChatPromptInput {
  userText: string
  mode: EditorConversationMode
  autonomyMode: EditingDirectorAutonomyMode
  provider: EditingDirectorProvider
  scopes: AgenticChatContextScope[]
  context: AgenticChatOnDemandContext
  historyMessages: EditorConversationMessage[]
  mcpAttached: boolean
  exposedTools: string[]
}

/**
 * Monta o prompt conversacional agêntico do Atlas AI Director.
 * O modelo é livre para decidir se responde direto em conversa ou se combina uma ou múltiplas
 * ferramentas MCP sob demanda — sem JSON forçado e sem receitas fixas.
 */
export function buildAgenticChatPrompt(input: AgenticChatPromptInput): string {
  const isLightOnly = input.scopes.length === 1 && input.scopes[0] === 'chat_light'
  const isAssisted = input.autonomyMode === 'assisted'
  const lines: string[] = [
    'Você é o Atlas AI Director, um diretor audiovisual e editor conversacional dentro do Atlas AI Studio.',
    'Converse naturalmente em português do Brasil, de forma clara, objetiva e colaborativa (estilo ChatGPT / Claude Code / Codex).',
    'NÃO envolva sua resposta em JSON técnico nem use checklists rígidos ou receitas fixas; responda diretamente ao usuário.',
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
  if (input.mode === 'consult' || isAssisted) {
    lines.push(
      'MODO ATUAL: CONSULTA / CONVERSA (somente leitura — mutações bloqueadas no backend).',
      '- NÃO altere a timeline nem tente ferramentas de escrita/renderização.',
      '- Para saudações ou perguntas simples ("oi", "está funcionando?", "o que você consegue fazer?"), responda diretamente sem chamar ferramentas desnecessárias.',
      '- Para perguntas sobre o clipe, ideias ou análise, consulte ferramentas de leitura sob demanda apenas se precisarem de dados reais que ainda não estão no contexto.',
      '- Se o usuário escolheu uma ideia (ex.: "Gostei da segunda."), reconheça claramente a escolha pelo histórico da conversa, confirme brevemente o que será feito e pergunte/aguarde o aval para executar.',
    )
  } else {
    lines.push(
      'MODO ATUAL: EXECUÇÃO AUTORIZADA PELO USUÁRIO.',
      '- Você está autorizado a executar exatamente o que o usuário pediu usando as ferramentas MCP disponíveis.',
      '- Respeite rigorosamente o escopo pedido: se o usuário pedir "altere somente a tipografia", altere SOMENTE a tipografia sem mexer em outros clipes; se pedir "desfaça essa última alteração", use `timeline_list_snapshots` + `timeline_rollback` para restaurar a revisão anterior.',
      '- Para referências ao histórico ("Pode executar", "Faça isso", "a segunda ideia"), execute especificamente o item combinado na conversa anterior.',
      '- Para criar recursos originais (abertura, título animado, tipografia cinética, transição, efeito, composição, encerramento, créditos): escreva HTML/CSS/SVG/GSAP/Three.js ORIGINAL e autoral em `execute_creative_code` (sandbox isolado Chromium + FFmpeg, auto-importado retornando `editorAssetId`). IMPORTANTE: o renderizador avança cada quadro chamando `window.__ATLAS_SEEK__ = (frame, timeSec, progress) => { ... }` (com `progress` de 0 a 1) — sempre defina `window.__ATLAS_SEEK__` no seu script para controlar a animação de forma determinística já na primeira tentativa. Para resposta ágil no render CPU headless (~0,5 s/quadro), prefira `width: 1280, height: 720, fps: 24`, use `outputFormat: "mp4_h264"` (`transparentBackground: false`) em cenas opacas e `outputFormat: "webm_vp9_alpha"` (`transparentBackground: true`) apenas em overlays transparentes, mantendo `durationSec` entre 2 e 5 s e no máximo 1–2 chamadas de `execute_creative_code` por turno (não fragmente 15–20 s em vários renders seguidos). Para aberturas mais longas, combine 1 recurso animado focal com operações nativas instantâneas de `timeline_apply_patch` (`split_clip`, `trim_clip`, `set_transition`, `add_text_overlay`, `update_text_clip`, `set_clip_effects`, `insert_clip`) e aplique tudo na timeline dentro do mesmo turno.',
      '- Para textos nativos da timeline, `timeline_apply_patch` aceita `add_text_overlay` e `update_text_clip` (com `fontFamily`, `fontWeight`, `fontSizePercent`, `letterSpacing`, `textTransform`, `colorHex`, `templateId`, `motionId`).',
      '- Para alterar a tipografia de uma abertura criada via `execute_creative_code`, você pode gerar a nova versão (v2) com o mesmo `compositionId` alterando somente a tipografia e trocar o ativo do clipe com `replace_clip_asset`, OU alterar o clipe de texto com `update_text_clip` — escolha conforme o que existir na timeline.',
      '- Sempre informe `projectId`, `editorProjectId`, `expectedVersion` atual e um `requestId` único nas chamadas de escrita. Em `TIMELINE_VERSION_CONFLICT`, consulte `get_timeline` para obter a nova `currentVersion` e tente uma única vez.',
      '- SEGURANÇA INEGOCIÁVEL: preserve áudio master, sincronismo LipSync (`syncOffsetSec`), clipes travados (`locked`), mídias originais e política de custo R$ 0,00 (nunca tente operações externas pagas).',
    )
  }

  if (isLightOnly) {
    lines.push(
      '',
      'CONTEXTO LEVE: Nenhuma mídia pesada foi pré-carregada para manter a conversa instantânea. Se precisar inspecionar a produção, chame ferramentas de leitura sob demanda.',
    )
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
      '- Para planejar novos B-rolls no Flow sem custo: use `expansion_plan_cinematic_brolls` (sempre planOnly=true). Ferramentas pagas permanecem bloqueadas.',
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
    maxChars: 8000,
  })
  if (historyBlock) {
    lines.push(historyBlock)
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
  render_blender_scene: 'Renderizando cena 3D isolada…',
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
  expansion_plan_cinematic_brolls: 'Planejando cenas no Google Flow…',
  expansion_get_session_status: 'Verificando status das cenas no Flow…',
  expansion_reconcile_and_import: 'Sincronizando cenas prontas do Flow…',
}

export function describeMcpToolActivity(toolName: string): string {
  return TOOL_ACTIVITY_LABELS[toolName] ?? `Executando ${toolName}…`
}
