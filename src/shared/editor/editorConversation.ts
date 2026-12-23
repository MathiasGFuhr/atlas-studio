import type { EditorAiUsage } from './editorAiUsage'
import type { VoiceAudioMeta } from '../voice/voiceInput'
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
 * No chat agêntico, a detecção informa histórico e contexto, sem restringir as ferramentas.
 */

import { wantsFlowGeneration } from './flowGenerationRequest'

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
  aiUsage?: EditorAiUsage
  /** Erro real do turno, quando houve falha (nunca mascarado). */
  error?: string | null
  /**
   * Etapa 8B: identificador gerado pelo renderer no envio otimista. Permite deduplicar
   * (reenvio/duplo clique nunca grava duas vezes) e reconciliar a bolha otimista.
   */
  clientMessageId?: string | null
  /** Etapa 8B: turno de chat que produziu a mensagem (correlação usuário ↔ resposta). */
  turnId?: string | null
  /** Etapa 8B: turno cancelado pelo usuário (resposta parcial preservada). */
  cancelled?: boolean
  /** Intenção auxiliar registrada neste turno (para rastreabilidade e continuidade real). */
  toolIntent?: 'direction' | 'creative_resource' | 'flow_visual' | 'timeline_review' | null
  /** Ferramentas reais invocadas pelo modelo durante este turno agêntico. */
  toolsInvoked?: Array<{
    toolName: string
    status: 'ok' | 'error'
    durationMs?: number
    summary?: string
  }>
  /** Áudio de voz gravado pelo usuário para esta mensagem. */
  voiceAudio?: VoiceAudioMeta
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
  aiUsage?: EditorAiUsage
  error?: string | null
  clientMessageId?: string | null
  turnId?: string | null
  cancelled?: boolean
  toolIntent?: 'direction' | 'creative_resource' | 'flow_visual' | 'timeline_review' | null
  toolsInvoked?: Array<{
    toolName: string
    status: 'ok' | 'error'
    durationMs?: number
    summary?: string
  }>
  voiceAudio?: VoiceAudioMeta
}): EditorConversationMessage {
  return {
    ...(input.clientMessageId ? { clientMessageId: input.clientMessageId } : {}),
    ...(input.turnId ? { turnId: input.turnId } : {}),
    ...(input.cancelled ? { cancelled: true } : {}),
    ...(input.toolIntent !== undefined ? { toolIntent: input.toolIntent } : {}),
    ...(input.toolsInvoked && input.toolsInvoked.length > 0 ? { toolsInvoked: input.toolsInvoked } : {}),
    ...(input.voiceAudio ? { voiceAudio: input.voiceAudio } : {}),
    id: `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    role: input.role,
    text: String(input.text ?? ''),
    createdAt: new Date().toISOString(),
    provider: input.provider ?? null,
    mode: input.mode,
    executionSummary: input.executionSummary ?? null,
    ...(input.aiUsage ? { aiUsage: input.aiUsage } : {}),
    error: input.error ?? null,
  }
}

export function emptyConversation(projectId: string): EditorConversation {
  const now = new Date().toISOString()
  return { projectId, messages: [], createdAt: now, updatedAt: now }
}

/**
 * Heurística conservadora de separação conversar × executar (fail-safe: dúvida → `consult`).
 *
 * No chat agêntico esta detecção fornece os escopos e histórico; a IA interpreta a intenção
 * usando a conversa completa, com ferramentas de edição disponíveis. O modo manual
 * determinístico continua usando a heurística para escolher a rota.
 */
export function suggestConversationMode(userText: string): EditorConversationMode {
  const t = String(userText ?? '').trim().toLowerCase()
  if (!t) return 'consult'

  // Saudações, testes de conexão e perguntas sobre capacidades nunca executam mutações.
  if (
    /^(oi|ol[áa]|e\s*a[íi]|fala|bom\s+dia|boa\s+tarde|boa\s+noite|tudo\s+bem|hello|hi)\b[!?.,\s]*$/.test(t) ||
    /\b(est[áa]\s+funcionando|voc[êe]\s+est[áa]\s+(a[íi]|online|vivo|funcionando)|o\s+que\s+voc[êe]\s+(consegue|pode|sabe)\s+fazer|quais\s+ferramentas)\b/.test(t)
  ) {
    return 'consult'
  }

  if (/^(continu[ae]|continuar|retome|prossiga|segue|manda\s+ver|bora)[!?.,\s]*$/.test(t)) return 'execute'

  // Pedido explícito de ideias/opiniões/sugestões/análise sem ordem de execução.
  const explicitConsult =
    /\b(opini[çc][aã]o|sugest|ideia|ideias|proposta|propostas|me\s+d[êe]\s+(tr[êe]s|duas|algumas|\d+|uma)?\s*(ideias?|op[çc][õo]es|sugest[õo]es)|analis[ae]|avali[ae]|comente|o\s+que\s+voc[êe]\s+(acha|faria|recomenda|sugere)|vale\s+a\s+pena|seria\s+melhor|me\s+diz|me\s+explique|por\s+que|como\s+est[áa]|qual\s+(fonte|cor|ritmo|abertura|ideia))\b/.test(t)

  // Autorização ou comando explícito de execução, mutação, criação de recurso ou undo.
  const explicitExecute =
    /\b(pode\s+(executar|fazer|aplicar|criar|editar|alterar|mudar|inserir|colocar|seguir|mandar|rodar)|execut[ae]|executar|apli[qc]a[r]?|aplique|fa[çc]a\s+(isso|essa|esta|esse|a\s+\w+|o\s+\w+|agora|j[áa])|edite|editar|mude|mudar|altere|alterar|remova|remover|retire|retirar|adicione|adicionar|insira|inserir|coloque|colocar|corte|cortar|divida|troque|trocar|substitua|substituir|refa[çc]a|corrij[ae]|corrigir|conserte|ajuste|ajustar|desfa[çc]a|desfazer|reverta|reverter|volte\s+atr[áa]s|undo|rollback|crie|criar|gere|gerar|produza|renderize|monte|implemente|aprovado,?\s*pode)\b/.test(t)

  // "cria as cenas", "faça um vídeo da plateia": pedido de criação no Flow (pergunta e plano ficam de fora).
  if (!explicitConsult && wantsFlowGeneration(t)) return 'execute'

  // "Gostei da segunda" (sem verbo de execução) confirma preferência, mas aguarda "Pode executar".
  if (explicitExecute && !explicitConsult) return 'execute'
  if (explicitExecute && explicitConsult) {
    // Se há comando explícito combinando análise + ação ("analise e corrija", "gostei da segunda, pode executar"),
    // prioriza execução apenas quando houver comando imperativo direto.
    if (/\b(pode\s+(executar|fazer|aplicar)|execut[ae]|aplique|corrija|desfa[çc]a|insira|altere|mude|remova)\b/.test(t)) {
      return 'execute'
    }
    return 'consult'
  }
  return 'consult'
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
  const max = Number.isFinite(input.maxChars) ? input.maxChars! : 8000
  const msgs = input.messages.filter((m) => m.role !== 'system' && (m.text.trim() || m.executionSummary || m.toolsInvoked?.length))
  if (msgs.length === 0) return ''
  const lines: string[] = []
  let used = 0
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i]!
    const roleLabel = m.role === 'user' ? 'Usuário' : 'Assistente (turno anterior)'
    const body = m.text.replace(/\s+/g, ' ').trim().slice(0, 1600)
    const toolsSuffix =
      m.role === 'assistant' && m.toolsInvoked && m.toolsInvoked.length > 0
        ? ` [ferramentas: ${m.toolsInvoked.map((t) => `${t.toolName}(${t.status})`).join(', ')}]`
        : ''
    const summarySuffix =
      m.role === 'assistant' && m.executionSummary ? ` [${m.executionSummary.slice(0, 200)}]` : ''
    const line = `[${roleLabel}] ${body}${toolsSuffix}${summarySuffix}`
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