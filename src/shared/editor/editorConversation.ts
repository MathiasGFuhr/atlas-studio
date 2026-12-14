/**
 * Conversational Engine do chat do editor (AI Director 2.0 §5.1).
 *
 * Tipos e normalização puros do histórico persistente de conversa por projeto.
 * A persistência vive em `EditorConversationStore` (processo principal, JSON atômico
 * no mesmo padrão de `CreativeDirectorSessionStore`); estes tipos são compartilhados
 * com o renderer para exibir a conversa sem reiniciar o contexto a cada pedido.
 *
 * Separação de modos (sem impor receitas criativas):
 * - `consult`: usuário pede opinião/análise — a resposta NÃO altera a timeline.
 * - `execute`: usuário autoriza alteração — o turno segue para o orquestrador existente.
 * A detecção é sugestiva (heurística conservadora); a decisão final é do usuário.
 */

export type EditorConversationMode = 'consult' | 'execute'

export type EditorConversationRole = 'user' | 'assistant' | 'system'

export interface EditorConversationMessage {
  id: string
  role: EditorConversationRole
  /** Texto visível da mensagem (pedido do usuário ou resposta do provedor). */
  text: string
  createdAt: string
  /** Provedor efetivamente usado no turno (rastreia continuidade entre provedores). */
  provider?: string | null
  /** Modo com que o turno do usuário foi enviado. */
  mode?: EditorConversationMode
  /** Resumo da execução quando o turno alterou a timeline (somente `execute`). */
  executionSummary?: string | null
  /** Erro real do turno, quando houve falha (nunca mascarado). */
  error?: string | null
}

export interface EditorConversation {
  projectId: string
  /** Mensagens em ordem cronológica (mais antiga primeiro). */
  messages: EditorConversationMessage[]
  /** Último identificador de conversa externa do provedor (continuidade Claude/Antigravity). */
  lastExternalConversationId?: string | null
  /** Último provedor utilizado (informativo; não bloqueia troca). */
  lastProvider?: string | null
  createdAt: string
  updatedAt: string
}

export function newConversationMessage(input: {
  role: EditorConversationRole
  text: string
  provider?: string | null
  mode?: EditorConversationMode
  executionSummary?: string | null
  error?: string | null
}): EditorConversationMessage {
  return {
    id: `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    role: input.role,
    text: String(input.text ?? ''),
    createdAt: new Date().toISOString(),
    provider: input.provider ?? null,
    mode: input.mode,
    executionSummary: input.executionSummary ?? null,
    error: input.error ?? null,
  }
}

export function emptyConversation(projectId: string): EditorConversation {
  const now = new Date().toISOString()
  return { projectId, messages: [], createdAt: now, updatedAt: now }
}

/**
 * Heurística conservadora de separação conversar × executar.
 *
 * No backend esta detecção tem força de LEI: `runDirectorConversation` aplica-a de fato
 * (consultas nunca tocam a timeline), independentemente da UI. A heurística é falível por
 * construção (linguagem natural); por isso o usuário pode SEMPRE corrigir o modo na interface.
 */
export function suggestConversationMode(userText: string): EditorConversationMode {
  const t = String(userText ?? '').toLowerCase()
  if (!t.trim()) return 'consult'
  const explicitExecute =
    /\b(edite|editar|aplique|aplicar|mude|altere|remova|retire|adicione|insira|corte|divida|troque|substitua|refa[çc]a|corrinja|corrija|fa[çc]a|generate|gere|produza|crie)\b/.test(t)
  const explicitConsult =
    /\b(opini[çc][aã]o|sugest|analise|analise|avali|comente|o que voc[eê] acha|vale a pena|seria melhor|me diz|me explique|por que)\b/.test(t)
  if (explicitExecute && !explicitConsult) return 'execute'
  if (explicitConsult && !explicitExecute) return 'consult'
  return 'execute'
}

/**
 * Monta o bloco de histórico conversacional injetado no prompt do provedor,
 * mantendo o contexto contínuo entre turnos E entre provedores. Trunca pelo
 * fim mais antigo (mantém sempre as mensagens mais recentes).
 */
export function buildConversationContextBlock(input: {
  messages: EditorConversationMessage[]
  /** Máximo de caracteres do bloco (proteção de CLI no Windows). */
  maxChars?: number
}): string {
  const max = Number.isFinite(input.maxChars) ? input.maxChars! : 6000
  const msgs = input.messages.filter((m) => m.role !== 'system' && m.text.trim())
  if (msgs.length === 0) return ''
  const lines: string[] = []
  let used = 0
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i]!
    const roleLabel = m.role === 'user' ? 'Usuário' : 'Assistente (turno anterior)'
    const line = `[${roleLabel}] ${m.text.replace(/\s+/g, ' ').trim().slice(0, 800)}`
    if (used + line.length > max) break
    lines.unshift(line)
    used += line.length
  }
  if (lines.length === 0) return ''
  return [
    '',
    'CONVERSA ANTERIOR COM O USUÁRIO (contexto contínuo — NÃO reiniciar; o pedido atual do usuário tem precedência sobre mensagens antigas):',
    ...lines,
  ].join('\n')
}