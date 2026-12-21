import { randomUUID } from 'node:crypto'
import type { ProviderTokenUsage } from '../../../shared/agents/providerTokenUsage'
import type {
  NeuralChatMemoryProposal,
  NeuralChatMessage,
  NeuralChatProvider,
  NeuralChatProviderStatus,
  NeuralChatSaveMemoryInput,
  NeuralChatSaveMemoryResult,
  NeuralChatSendInput,
  NeuralChatSendResult,
  NeuralChatSnapshot,
  NeuralChatTokenUsage,
  NeuralMemoryCard,
  NeuralScopeTarget,
} from '../../../shared/neural/contracts'
import { NEURAL_CHAT_CATEGORIES } from '../../../shared/neural/contracts'
import { getDb, requestDatabasePersistSoon } from '../../db/database'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import type { AntigravityService } from '../antigravity/AntigravityService'
import type { ClaudeService } from '../claude/ClaudeService'
import type { CodexRuntimeManager } from '../codex/CodexRuntimeManager'
import type { CodexService } from '../codex/CodexService'
import { isNeuralEnabled, requireNeuralEnabled } from './NeuralAccessPolicy'
import { createNeuralMemory, neuralMemoryCard, reviewNeuralMemory } from './NeuralMemoryLibrary'
import { listNeuralScopeTargets, resolveNeuralTarget } from './NeuralOwnership'

export interface NeuralChatRuntimeDeps {
  claudeService?: Pick<ClaudeService, 'getStatus' | 'runAuthorizedPrompt'> | null
  codexService?: Pick<CodexService, 'runChatPrompt'> | null
  runtimeManager?: Pick<CodexRuntimeManager, 'getStatus'> | null
  antigravityService?: Pick<AntigravityService, 'getStatus' | 'runAiStudioStructuredStep'> | null
  /** Revalidação de sessão após chamadas assíncronas de IA; injetável em testes. */
  resolveOwner?: () => Promise<string | null>
}

const CHAT_PREFIX = 'atlas_neural:v1:chat:'
const MAX_MESSAGES = 40
const MAX_PROMPT_HISTORY = 10
const MAX_CONTEXT_MEMORIES = 16
const MAX_CONTEXT_CHARS = 4000
const AI_TIMEOUT_MS = 90_000

const STOPWORDS = new Set(
  'uma umas uns para pelo pela com sem que por dos das nos nas como esta este esse essa meu minha muito mais sobre quero pode fazer isso aqui tem sao são voce você você pra pro the and for with from this that have please make would should about'.split(
    ' ',
  ),
)

const NEURAL_CHAT_RESPONSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['reply', 'suggestions'],
  properties: {
    reply: { type: 'string' },
    suggestions: {
      type: 'array',
      maxItems: 3,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'category', 'text'],
        properties: {
          title: { type: 'string' },
          category: { type: 'string' },
          text: { type: 'string' },
        },
      },
    },
  },
} as const

function chatKey(owner: string): string {
  return CHAT_PREFIX + encodeURIComponent(owner)
}

function normalizeSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function tokenize(value: string): Set<string> {
  return new Set(
    normalizeSearch(value)
      .match(/[\p{L}\p{N}]{3,}/gu)
      ?.filter((token) => !STOPWORDS.has(token)) ?? [],
  )
}

function redactForPrompt(value: string): string {
  return value
    .replace(/\p{Cc}/gu, ' ')
    .replace(/(?:https?:\/\/|file:\/\/|[a-zA-Z]:[\\/]|\\\\|\/(?:home|Users|workspace)\/)[^\s"'<>]+/g, '[referência omitida]')
    .replace(/(?:Bearer\s+|(?:sk|atk|eyJ)[-_])[A-Za-z0-9._-]{12,}/gi, '[segredo omitido]')
    .replace(/(?:token|secret|password|api[_ -]?key|senha)\s*[:=]\s*[^\s,;]+/gi, '[segredo omitido]')
    .trim()
}

function scopeLabelOf(target: NeuralScopeTarget): string {
  if (target.scope === 'artist') return `Cantor · ${target.label}`
  if (target.scope === 'project') return `Projeto · ${target.label}`
  return target.label
}

export function inferMemoryCategory(text: string): string {
  const norm = normalizeSearch(text)
  if (/\b(ideia|ideias|conceito|roteiro|historia|narrativa|clipe|cena|cenario|tema|inspiracao)\b/.test(norm)) {
    return 'Ideias'
  }
  if (/\b(luz|iluminacao|paleta|cor|cores|quente|fria|neon|contraste|sombra|fotografia)\b/.test(norm)) {
    return 'Iluminação'
  }
  if (/\b(corte|cortes|transicao|ritmo|trim|timeline|fade|flash|camera lenta|slow|batida|refrao|plano|planos)\b/.test(norm)) {
    return 'Edição'
  }
  if (/\b(referencia|referencias|estilo|estetica|filme|diretor|banda|visual|figurino|palco)\b/.test(norm)) {
    return 'Referências'
  }
  if (/\b(direcao|enquadramento|camera|movimento|close|aberto|performance|cantor|artista)\b/.test(norm)) {
    return 'Direção'
  }
  return 'Preferências'
}

export function inferMemoryTitle(text: string): string {
  const cleaned = text
    .replace(/^\s*(?:lembrar(?:\s+de|\s+que)?|anota(?:r)?|guarda(?:r)?|salva(?:r)?|memoria|memória|ideia|regra|preferencia|preferência)\s*[:\-–]?\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
  const base = cleaned || text.replace(/\s+/g, ' ').trim()
  const sentence = base.split(/[\n.!?]/)[0]?.trim() || base
  if (sentence.length <= 68) return sentence
  const cut = sentence.slice(0, 68)
  const lastSpace = cut.lastIndexOf(' ')
  return (lastSpace > 24 ? cut.slice(0, lastSpace) : cut).trim() + '…'
}

function isLocalQueryIntent(text: string): boolean {
  const trimmed = text.trim()
  const norm = normalizeSearch(trimmed)
  if (trimmed.endsWith('?')) return true
  return /^(?:o que|quais|qual|busca|buscar|procura|procurar|lembra|mostra|mostrar|lista|listar|ver|veja|resumo|resuma|tenho|temos|existe|existem|como esta|quantas|quantos)\b/.test(
    norm,
  )
}

function readStoredMessages(owner: string): NeuralChatMessage[] {
  try {
    const row = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(chatKey(owner))
    if (typeof row?.value !== 'string') return []
    const parsed = JSON.parse(row.value) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is NeuralChatMessage => {
        if (!item || typeof item !== 'object') return false
        const m = item as Partial<NeuralChatMessage>
        return (
          typeof m.id === 'string' &&
          (m.role === 'user' || m.role === 'assistant') &&
          (m.mode === 'local' || m.mode === 'ai') &&
          typeof m.text === 'string' &&
          typeof m.createdAt === 'string' &&
          (m.scope === 'user' || m.scope === 'artist' || m.scope === 'project')
        )
      })
      .slice(-MAX_MESSAGES)
  } catch {
    return []
  }
}

function writeStoredMessages(owner: string, messages: NeuralChatMessage[]): void {
  const db = getDb()
  db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
    chatKey(owner),
    JSON.stringify(messages.slice(-MAX_MESSAGES)),
  )
  if (!requestDatabasePersistSoon()) db.persist()
}

export function listNeuralChatProviders(deps: NeuralChatRuntimeDeps = {}): NeuralChatProviderStatus[] {
  const codexStatus = deps.runtimeManager?.getStatus()
  const claudeStatus = deps.claudeService?.getStatus()
  const antigravityStatus = deps.antigravityService?.getStatus()

  return [
    {
      id: 'codex',
      label: 'Codex',
      ready: Boolean(deps.codexService && codexStatus?.connected && codexStatus?.authenticated),
      message: !deps.codexService
        ? 'Indisponível nesta sessão'
        : codexStatus?.connected && codexStatus?.authenticated
          ? 'Conectado'
          : codexStatus?.message || 'Desconectado',
    },
    {
      id: 'claude',
      label: 'Claude',
      ready: Boolean(deps.claudeService && claudeStatus?.connected && claudeStatus.activeModality !== 'none'),
      message: !deps.claudeService
        ? 'Indisponível nesta sessão'
        : claudeStatus?.connected && claudeStatus.activeModality !== 'none'
          ? 'Conectado'
          : claudeStatus?.message || 'Desconectado',
    },
    {
      id: 'antigravity',
      label: 'Antigravity',
      ready: Boolean(deps.antigravityService && antigravityStatus?.connected && antigravityStatus?.authenticated),
      message: !deps.antigravityService
        ? 'Indisponível nesta sessão'
        : antigravityStatus?.connected && antigravityStatus?.authenticated
          ? 'Conectado'
          : antigravityStatus?.message || 'Desconectado',
    },
  ]
}

function loadScopedMemories(
  owner: string,
  target: NeuralScopeTarget,
  includeCandidates: boolean,
): NeuralMemoryCard[] {
  const db = getDb()
  const scopeFilters: Array<{ sql: string; args: unknown[]; weight: number }> = [
    { sql: "scope = 'user' AND channel_id IS NULL AND project_id IS NULL", args: [], weight: 1 },
  ]
  if (target.scope === 'artist' && target.id) {
    scopeFilters.push({ sql: "scope = 'artist' AND channel_id = ? AND project_id IS NULL", args: [target.id], weight: 2 })
  } else if (target.scope === 'project' && target.id) {
    if (target.channelId) {
      scopeFilters.push({ sql: "scope = 'artist' AND channel_id = ? AND project_id IS NULL", args: [target.channelId], weight: 2 })
    }
    scopeFilters.push({
      sql: "scope = 'project' AND project_id = ? AND (channel_id IS NULL OR channel_id IS ?)",
      args: [target.id, target.channelId],
      weight: 3,
    })
  }
  const statusClause = includeCandidates ? "status IN ('confirmed', 'candidate')" : "status = 'confirmed'"
  const cards: NeuralMemoryCard[] = []
  const seen = new Set<string>()
  for (const filter of scopeFilters.reverse()) {
    const rows = db
      .prepare(
        `SELECT id FROM ai_studio_memory_items
         WHERE owner_user_id = ? AND deleted_at IS NULL AND ${statusClause} AND ${filter.sql}
         ORDER BY updated_at DESC, id LIMIT 60`,
      )
      .all(owner, ...filter.args)
    for (const row of rows) {
      const id = String(row.id)
      if (seen.has(id)) continue
      const item = aiStudioRepository.getMemoryItem(id, owner, true)
      if (!item || item.deletedAt || item.ownerUserId !== owner) continue
      const card = neuralMemoryCard(item)
      if (!card.text) continue
      seen.add(id)
      cards.push(card)
    }
  }
  return cards
}

function rankMemoriesForQuery(cards: NeuralMemoryCard[], queryText: string): NeuralMemoryCard[] {
  const queryTokens = tokenize(queryText)
  if (!queryTokens.size) return cards.slice(0, 8)
  const scored = cards
    .map((card) => {
      const titleTokens = tokenize(`${card.title} ${card.category}`)
      const bodyTokens = tokenize(card.text)
      let score = 0
      for (const token of queryTokens) {
        if (titleTokens.has(token)) score += 4
        else if (bodyTokens.has(token)) score += 2
      }
      if (card.status === 'confirmed') score += 0.5
      return { card, score }
    })
    .filter((entry) => entry.score >= 2)
    .sort((a, b) => b.score - a.score || b.card.updatedAt.localeCompare(a.card.updatedAt))
  return scored.map((entry) => entry.card)
}

function persistMemoryWithOptionalConfirm(
  owner: string,
  expectedAccountId: string,
  target: NeuralScopeTarget,
  title: string,
  category: string,
  text: string,
  confirmImmediately: boolean,
): NeuralMemoryCard {
  const cleanTitle = title.trim().slice(0, 180) || inferMemoryTitle(text)
  const cleanCategory = category.trim().slice(0, 80) || inferMemoryCategory(text)
  const cleanText = text.trim().slice(0, 4000)

  let created: NeuralMemoryCard
  try {
    created = createNeuralMemory(owner, {
      expectedAccountId,
      scope: target.scope,
      targetId: target.id,
      title: cleanTitle,
      category: cleanCategory,
      text: cleanText,
    })
  } catch (error) {
    // Se já existir outra memória com o mesmo título/categoria, evita bloquear captura rápida no chat.
    const msg = error instanceof Error ? error.message : ''
    if (!msg.includes('Já existe memória com este título')) throw error
    const suffix = ` (${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })})`
    const uniqueTitle = cleanTitle.slice(0, Math.max(1, 180 - suffix.length)) + suffix
    created = createNeuralMemory(owner, {
      expectedAccountId,
      scope: target.scope,
      targetId: target.id,
      title: uniqueTitle,
      category: cleanCategory,
      text: cleanText,
    })
  }

  if (confirmImmediately && created.status === 'candidate') {
    reviewNeuralMemory(owner, {
      expectedAccountId,
      memoryId: created.id,
      expectedRevision: created.revision,
      decision: 'confirmed',
    })
    const refreshed = aiStudioRepository.getMemoryItem(created.id, owner, true)
    if (refreshed) return neuralMemoryCard(refreshed)
  }
  return created
}

function buildAiMemoryContext(cards: NeuralMemoryCard[], userText: string): { block: string; count: number } {
  const confirmed = cards.filter((card) => card.status === 'confirmed')
  if (!confirmed.length) return { block: '(nenhuma memória confirmada ainda neste escopo)', count: 0 }
  const relevant = rankMemoriesForQuery(confirmed, userText)
  const ordered: NeuralMemoryCard[] = []
  const seen = new Set<string>()
  for (const card of [...relevant, ...confirmed]) {
    if (seen.has(card.id)) continue
    seen.add(card.id)
    ordered.push(card)
    if (ordered.length >= MAX_CONTEXT_MEMORIES) break
  }
  const lines: string[] = []
  let chars = 0
  for (const card of ordered) {
    const scopeTag = card.scope === 'project' ? 'projeto' : card.scope === 'artist' ? 'cantor' : 'pessoal'
    const line = `- [${scopeTag} · ${redactForPrompt(card.category)}] ${redactForPrompt(card.title)}: ${redactForPrompt(card.text).slice(0, 360)}`
    if (chars + line.length + 1 > MAX_CONTEXT_CHARS) break
    lines.push(line)
    chars += line.length + 1
  }
  return { block: lines.join('\n') || '(nenhuma memória confirmada ainda neste escopo)', count: lines.length }
}

function buildNeuralAiPrompt(params: {
  target: NeuralScopeTarget
  memoryBlock: string
  history: NeuralChatMessage[]
  userText: string
}): string {
  const recent = params.history
    .slice(-MAX_PROMPT_HISTORY)
    .map((m) => `${m.role === 'user' ? 'Usuário' : 'Assistente'}: ${redactForPrompt(m.text).slice(0, 1200)}`)
    .join('\n\n')

  return [
    'Você é o parceiro criativo e de memória dentro do Atlas Neural (módulo local de memória e ideias do Atlas Studio).',
    'Responda sempre em português do Brasil, de forma clara, direta e útil para produção audiovisual musical.',
    `Escopo selecionado agora: ${scopeLabelOf(params.target)}.`,
    '',
    'Regras obrigatórias:',
    '1. Use as memórias confirmadas abaixo apenas como referência; nunca invente memórias que não estejam listadas.',
    '2. Você NÃO salva nem apaga memórias sozinho e NÃO executa ferramentas externas, arquivos ou gerações pagas.',
    '3. Quando o usuário compartilhar uma preferência duradoura, regra de edição/direção, referência visual ou ideia criativa que valha guardar no cérebro, proponha de 1 a 3 itens objetivos no array "suggestions" para o usuário salvar com 1 clique. Se for apenas uma pergunta ou conversa sem nada novo para memorizar, devolva "suggestions": [].',
    '4. Nunca sugira itens duplicados de memórias que já aparecem abaixo.',
    `5. Categorias preferenciais para suggestions: ${NEURAL_CHAT_CATEGORIES.join(', ')}.`,
    '',
    'Memórias confirmadas neste escopo:',
    params.memoryBlock,
    '',
    ...(recent ? ['Conversa recente:', recent, ''] : []),
    `Mensagem atual do usuário:\n${params.userText}`,
    '',
    'FORMATO DE SAÍDA: responda SOMENTE com JSON válido no formato {"reply":"sua resposta conversacional em português","suggestions":[{"title":"título curto","category":"categoria","text":"texto claro e reutilizável da memória ou ideia"}]}.',
  ].join('\n')
}

export function parseNeuralAiReply(
  raw: string | Record<string, unknown>,
  target: NeuralScopeTarget,
): { reply: string; proposals: NeuralChatMemoryProposal[] } {
  let obj: Record<string, unknown> | null = null
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    obj = raw
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim()
    const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed)?.[1]?.trim()
    const candidates = [fenced, trimmed].filter((v): v is string => Boolean(v))
    for (const candidate of candidates) {
      try {
        const parsed = JSON.parse(candidate) as unknown
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          obj = parsed as Record<string, unknown>
          break
        }
      } catch {
        const start = candidate.indexOf('{')
        const end = candidate.lastIndexOf('}')
        if (start >= 0 && end > start) {
          try {
            const parsed = JSON.parse(candidate.slice(start, end + 1)) as unknown
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              obj = parsed as Record<string, unknown>
              break
            }
          } catch {
            /* segue para fallback em texto puro */
          }
        }
      }
    }
  }

  const rawText = typeof raw === 'string' ? raw.trim() : ''
  const replyCandidate = typeof obj?.reply === 'string' ? obj.reply.trim() : typeof obj?.message === 'string' ? obj.message.trim() : ''
  const reply = (replyCandidate || rawText || 'Não recebi texto da IA nesta tentativa.').slice(0, 6000)

  const rawSuggestions = Array.isArray(obj?.suggestions) ? obj.suggestions : []
  const proposals: NeuralChatMemoryProposal[] = []
  const seenKeys = new Set<string>()
  for (const item of rawSuggestions) {
    if (proposals.length >= 3 || !item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const text = typeof rec.text === 'string' ? rec.text.trim().slice(0, 1200) : ''
    if (!text) continue
    const title = (typeof rec.title === 'string' ? rec.title.trim() : '') || inferMemoryTitle(text)
    const category = (typeof rec.category === 'string' ? rec.category.trim() : '') || inferMemoryCategory(text)
    const dedupeKey = `${normalizeSearch(title)}::${normalizeSearch(text)}`
    if (seenKeys.has(dedupeKey)) continue
    seenKeys.add(dedupeKey)
    proposals.push({
      id: randomUUID(),
      title: title.slice(0, 180),
      category: category.slice(0, 80),
      text,
      scope: target.scope,
      targetId: target.id,
    })
  }
  return { reply, proposals }
}

function normalizeTokenUsage(usage: ProviderTokenUsage | null | undefined): NeuralChatTokenUsage | undefined {
  if (!usage) return undefined
  const num = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null)
  const totalTokens = num(usage.totalTokens)
  const inputTokens = num(usage.inputTokens)
  const cachedInputTokens = num(usage.cachedInputTokens)
  if (totalTokens === null && inputTokens === null && cachedInputTokens === null) return undefined
  return { totalTokens, inputTokens, cachedInputTokens }
}

async function runNeuralAiProvider(
  provider: NeuralChatProvider,
  prompt: string,
  deps: NeuralChatRuntimeDeps,
): Promise<{ raw: string | Record<string, unknown>; tokenUsage?: NeuralChatTokenUsage }> {
  const status = listNeuralChatProviders(deps).find((item) => item.id === provider)
  if (!status?.ready) {
    throw new Error(`${status?.label ?? provider} não está conectado. Conecte em Configurações ou use o modo Sem IA.`)
  }
  if (provider === 'codex') {
    let capturedUsage: ProviderTokenUsage | null = null
    const raw = await deps.codexService!.runChatPrompt(prompt, undefined, undefined, {
      sandboxMode: 'read-only',
      ignoreUserConfig: true,
      onTokenUsage: (usage) => {
        capturedUsage = usage
      },
    })
    return { raw, tokenUsage: normalizeTokenUsage(capturedUsage) }
  }
  if (provider === 'claude') {
    const result = await deps.claudeService!.runAuthorizedPrompt({
      prompt,
      explicitUserAuthorization: true,
      disallowedTools: ['Bash', 'Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch'],
      timeoutMs: AI_TIMEOUT_MS,
    })
    return {
      raw: result.structuredOutput ?? result.text,
      tokenUsage: normalizeTokenUsage(result.tokenUsage),
    }
  }
  const structured = await deps.antigravityService!.runAiStudioStructuredStep({
    schemaFile: 'neural-chat-schema.json',
    schema: NEURAL_CHAT_RESPONSE_SCHEMA,
    prompt,
    invalidMessage: 'O Antigravity não devolveu uma resposta válida para o Chat Neural.',
    timeoutMs: AI_TIMEOUT_MS,
    enforceTimeout: true,
    fallbackOnProseAfterExhausted: ({ rawText }) => ({ reply: rawText.trim(), suggestions: [] }),
  })
  return { raw: structured }
}

function buildSnapshot(owner: string, deps: NeuralChatRuntimeDeps): NeuralChatSnapshot {
  return {
    targets: listNeuralScopeTargets(owner),
    providers: listNeuralChatProviders(deps),
    messages: readStoredMessages(owner),
  }
}

export function getNeuralChat(
  authenticatedOwner: unknown,
  expectedAccountId: string,
  deps: NeuralChatRuntimeDeps = {},
): NeuralChatSnapshot {
  const owner = requireNeuralEnabled(authenticatedOwner, expectedAccountId)
  return buildSnapshot(owner, deps)
}

export function clearNeuralChat(
  authenticatedOwner: unknown,
  expectedAccountId: string,
  deps: NeuralChatRuntimeDeps = {},
): NeuralChatSnapshot {
  const owner = requireNeuralEnabled(authenticatedOwner, expectedAccountId)
  writeStoredMessages(owner, [])
  return buildSnapshot(owner, deps)
}

export async function sendNeuralChat(
  authenticatedOwner: unknown,
  input: NeuralChatSendInput,
  deps: NeuralChatRuntimeDeps = {},
): Promise<NeuralChatSendResult> {
  const owner = requireNeuralEnabled(authenticatedOwner, input.expectedAccountId)
  const targets = listNeuralScopeTargets(owner)
  const target = resolveNeuralTarget(targets, input.scope, input.targetId)
  const text = input.text.trim()
  if (!text || text.length > 4000) throw new Error('Escreva uma mensagem ou ideia de até 4.000 caracteres.')

  const now = new Date().toISOString()
  const scopeLabel = scopeLabelOf(target)
  const history = readStoredMessages(owner)
  const userMsg: NeuralChatMessage = {
    id: randomUUID(),
    role: 'user',
    mode: input.action === 'save_memory' ? 'local' : input.mode,
    ...(input.mode === 'ai' && input.action !== 'save_memory' && input.provider ? { provider: input.provider } : {}),
    text,
    createdAt: now,
    scope: target.scope,
    targetId: target.id,
    scopeLabel,
  }

  // Caminho 1: envio direto para a memória (funciona com ou sem IA, sempre 0 tokens).
  if (input.action === 'save_memory') {
    const confirmImmediately = input.confirmImmediately !== false
    const title = (input.title?.trim() || inferMemoryTitle(text)).slice(0, 180)
    const category = (input.category?.trim() || inferMemoryCategory(text)).slice(0, 80)
    const savedCard = persistMemoryWithOptionalConfirm(
      owner,
      input.expectedAccountId,
      target,
      title,
      category,
      text,
      confirmImmediately,
    )
    const assistantMsg: NeuralChatMessage = {
      id: randomUUID(),
      role: 'assistant',
      mode: 'local',
      text:
        savedCard.status === 'confirmed'
          ? `Salvo e ativado no cérebro em ${scopeLabel}: "${savedCard.title}".`
          : `Registrado como candidata em ${scopeLabel}: "${savedCard.title}".`,
      createdAt: new Date().toISOString(),
      scope: target.scope,
      targetId: target.id,
      scopeLabel,
      savedMemory: {
        id: savedCard.id,
        title: savedCard.title,
        category: savedCard.category,
        status: savedCard.status,
        scope: savedCard.scope,
      },
    }
    writeStoredMessages(owner, [...history, userMsg, assistantMsg])
    return { chat: buildSnapshot(owner, deps), memoryChanged: true, savedCard }
  }

  // Caminho 2: modo Sem IA (100% local, 0 tokens — consulta memórias ou prepara cartão de 1 clique).
  if (input.mode === 'local') {
    const scopedCards = loadScopedMemories(owner, target, true)
    const matches = rankMemoriesForQuery(scopedCards, text)
    const isQuery = isLocalQueryIntent(text)
    let assistantMsg: NeuralChatMessage

    if (isQuery) {
      const shown = (matches.length > 0 ? matches : scopedCards).slice(0, 6)
      const listText =
        shown.length === 0
          ? `Ainda não há memórias salvas em ${scopeLabel}. Digite qualquer ideia ou preferência e clique em "Mandar para memória" para começar a alimentar o cérebro.`
          : [
              matches.length > 0
                ? `Encontrei ${matches.length} memória(s) relacionada(s) em ${scopeLabel}:`
                : `Memórias mais recentes em ${scopeLabel} (${scopedCards.length} no total):`,
              ...shown.map(
                (card) =>
                  `• [${card.category} · ${card.status === 'confirmed' ? 'Confirmada' : 'Candidata'}] ${card.title}: ${card.text.slice(0, 200)}`,
              ),
            ].join('\n')
      assistantMsg = {
        id: randomUUID(),
        role: 'assistant',
        mode: 'local',
        text: listText,
        createdAt: new Date().toISOString(),
        scope: target.scope,
        targetId: target.id,
        scopeLabel,
        usedMemories: shown.length,
      }
    } else {
      const proposal: NeuralChatMemoryProposal = {
        id: randomUUID(),
        title: (input.title?.trim() || inferMemoryTitle(text)).slice(0, 180),
        category: (input.category?.trim() || inferMemoryCategory(text)).slice(0, 80),
        text,
        scope: target.scope,
        targetId: target.id,
      }
      const relatedLine =
        matches.length > 0
          ? `\n\nMemórias parecidas já salvas:\n${matches
              .slice(0, 3)
              .map((c) => `• ${c.title}: ${c.text.slice(0, 140)}`)
              .join('\n')}`
          : ''
      assistantMsg = {
        id: randomUUID(),
        role: 'assistant',
        mode: 'local',
        text: `Pronto para guardar no cérebro em ${scopeLabel} (modo local, 0 tokens). Clique abaixo para salvar agora ou mude para "Com IA" se quiser desenvolver essa ideia.${relatedLine}`,
        createdAt: new Date().toISOString(),
        scope: target.scope,
        targetId: target.id,
        scopeLabel,
        proposals: [proposal],
        usedMemories: matches.length,
      }
    }
    writeStoredMessages(owner, [...history, userMsg, assistantMsg])
    return { chat: buildSnapshot(owner, deps), memoryChanged: false }
  }

  // Caminho 3: modo Com IA (usa apenas o provedor escolhido e já conectado pelo usuário).
  const provider = input.provider
  if (!provider) {
    throw new Error('Escolha um provedor de IA conectado (Codex, Claude ou Antigravity) ou use o modo Sem IA.')
  }
  const scopedCards = loadScopedMemories(owner, target, false)
  const memoryContext = buildAiMemoryContext(scopedCards, text)
  const prompt = buildNeuralAiPrompt({
    target,
    memoryBlock: memoryContext.block,
    history,
    userText: text,
  })
  const { raw, tokenUsage } = await runNeuralAiProvider(provider, prompt, deps)

  // Revalidar sessão e opt-in após a chamada assíncrona antes de gravar histórico.
  if (deps.resolveOwner) {
    const currentOwner = await deps.resolveOwner()
    if (currentOwner !== owner) throw new Error('A sessão mudou durante a resposta da IA.')
  }
  if (!isNeuralEnabled(owner)) {
    throw new Error('O Atlas Neural foi desativado durante a resposta.')
  }

  const parsed = parseNeuralAiReply(raw, target)
  const latestHistory = readStoredMessages(owner)
  const assistantMsg: NeuralChatMessage = {
    id: randomUUID(),
    role: 'assistant',
    mode: 'ai',
    provider,
    text: parsed.reply,
    createdAt: new Date().toISOString(),
    scope: target.scope,
    targetId: target.id,
    scopeLabel,
    ...(parsed.proposals.length > 0 ? { proposals: parsed.proposals } : {}),
    usedMemories: memoryContext.count,
    ...(tokenUsage ? { tokenUsage } : {}),
  }
  writeStoredMessages(owner, [...latestHistory, userMsg, assistantMsg])
  return { chat: buildSnapshot(owner, deps), memoryChanged: false }
}

export function saveNeuralChatMemory(
  authenticatedOwner: unknown,
  input: NeuralChatSaveMemoryInput,
  deps: NeuralChatRuntimeDeps = {},
): NeuralChatSaveMemoryResult {
  const owner = requireNeuralEnabled(authenticatedOwner, input.expectedAccountId)
  const target = resolveNeuralTarget(listNeuralScopeTargets(owner), input.scope, input.targetId)
  const confirmImmediately = input.confirmImmediately !== false
  const card = persistMemoryWithOptionalConfirm(
    owner,
    input.expectedAccountId,
    target,
    input.title,
    input.category,
    input.text,
    confirmImmediately,
  )

  if (input.messageId || input.proposalId) {
    const updated = readStoredMessages(owner).map((message) => {
      if (input.messageId && message.id !== input.messageId) return message
      if (input.proposalId && message.proposals?.length) {
        return {
          ...message,
          proposals: message.proposals.map((proposal) =>
            proposal.id === input.proposalId
              ? { ...proposal, savedMemoryId: card.id, savedStatus: card.status }
              : proposal,
          ),
        }
      }
      if (input.messageId && message.id === input.messageId) {
        return {
          ...message,
          savedMemory: {
            id: card.id,
            title: card.title,
            category: card.category,
            status: card.status,
            scope: card.scope,
          },
        }
      }
      return message
    })
    writeStoredMessages(owner, updated)
  }

  return { card, chat: buildSnapshot(owner, deps) }
}
