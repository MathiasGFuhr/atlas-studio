import type {
  AnalyzeQuickPromptRequest,
  AnalyzeQuickPromptResult,
  AnalyzeTitleRequest,
  AnalyzeTitleResult,
} from '../../../shared/types'
import {
  QUICK_PROMPT_ANALYSIS_SCHEMA,
  normalizeQuickPromptAnalysis,
} from '../../../shared/antigravity/quickPromptAnalysis'
import {
  TITLE_ANALYSIS_FAIL_MESSAGE,
  TITLE_ANALYSIS_SCHEMA,
  buildTitleAnalysisPrompt,
  computeTitleLocalFacts,
  hashTitleAnalysisContext,
  parseTitleAnalysisResponse,
} from '../../../shared/antigravity/titleAnalysis'
import { channelRepository } from '../../repositories/channelRepository'
import { enrichTitleAnalysisPayload } from '../antigravity/enrichTitleContext'
import type { NeuralChatRuntimeDeps } from '../neural/NeuralChatService'
import { runReleaseAi } from './releaseAi'

const TITLE_CACHE_LIMIT = 40
const titleCache = new Map<string, AnalyzeTitleResult['analysis']>()

function rememberTitleAnalysis(key: string, analysis: AnalyzeTitleResult['analysis']): void {
  titleCache.set(key, analysis)
  while (titleCache.size > TITLE_CACHE_LIMIT) {
    const oldest = titleCache.keys().next().value
    if (!oldest) break
    titleCache.delete(oldest)
  }
}

export function buildQuickPromptAuditPrompt(request: AnalyzeQuickPromptRequest): string {
  const kindLabel = request.kind === 'image' ? 'Criar imagem' : 'Animar / Lipsync'
  const intent =
    request.intent === 'clean'
      ? 'Priorize limpar redundâncias e unir restrições equivalentes. Ainda reporte incoerências.'
      : 'Analise a coerência do conjunto. Problemas específicos importam mais que a nota.'
  return [
    'Você é um auditor de prompts de imagem/vídeo musical. NÃO crie um prompt novo do zero.',
    'O compositor local já montou o prompt. Você só audita e, se preciso, devolve uma versão corrigida.',
    intent,
    'Responda só no schema JSON pedido, em português do Brasil.',
    '',
    'Regras da correção:',
    '- preserve a intenção original',
    '- não invente cena nova, personagem, instrumento, ambiente ou elementos',
    '- corrija só incoerências, contradições e clareza',
    '- remova redundâncias literais e semânticas (ex.: a mesma restrição dita 2 ou 3 vezes)',
    '',
    'Verifique obrigatoriamente:',
    '1. COERÊNCIA: combinações incompatíveis entre performance, contexto, lipsync e texto do prompt.',
    '   - Performance Plateia + contexto "No palco" → aviso: plateia deveria estar na área do público.',
    '   - Baterista + lipsync ligado → aviso: não existe vocal principal.',
    '   - Banda sem cantor + prompt com "the singer" → erro.',
    '   - Guitarrista sozinho + instruções de mouth/lipsync → erro.',
    '2. LIPSYNC: se for cantor, o prompt deve manter rosto e boca visíveis, evitar perfil extremo e obstrução por microfone, e usar enquadramento adequado.',
    '   Para guitarrista sozinho, baterista, banda sem cantor e plateia: NÃO exigir singer lip sync.',
    '3. CÂMERA: profissional e fisicamente plausível. Alertar orbit, 360, circular camera movement, spinning, movimentos impossíveis, câmera excessivamente rápida, vários movimentos incompatíveis no mesmo take, câmera incompatível com a ação.',
    '4. PRESERVAÇÃO: identidade, rosto, roupa, instrumento, cenário, iluminação, número de pessoas. Detectar instruções que contradizem a imagem de referência.',
    '5. REDUNDÂNCIA: frases repetidas e restrições equivalentes (não só repetição literal).',
    '6. CONTRADIÇÕES internas (ex.: locked camera + lateral tracking; preserve exact composition + dramatically change framing; audience only + singer in foreground).',
    '',
    `Tipo: ${kindLabel}`,
    `Performance: ${request.performance}`,
    request.action ? `Ação: ${request.action}` : '',
    request.framing ? `Enquadramento: ${request.framing}` : '',
    request.camera ? `Câmera: ${request.camera}` : '',
    request.context ? `Contexto: ${request.context}` : '',
    `Lipsync: ${request.lipSync ? 'ligado' : 'desligado'}`,
    request.target ? `Destino/modelo: ${request.target}` : '',
    request.purpose ? `Finalidade: ${request.purpose}` : '',
    '',
    'Prompt final:',
    request.prompt.trim(),
  ]
    .filter((line) => line !== '')
    .join('\n')
}

/**
 * Analisa a força do título usando a IA escolhida pelo usuário (Codex, Claude, Antigravity ou Modelos gratuitos).
 */
export async function analyzeTitleWithAi(
  request: AnalyzeTitleRequest,
  deps: NeuralChatRuntimeDeps,
): Promise<AnalyzeTitleResult> {
  const title = request.title.trim()
  if (!title) throw new Error('O título é obrigatório para analisar.')

  const payload = enrichTitleAnalysisPayload({ ...request, title })
  const localFacts = computeTitleLocalFacts(payload.currentTitle)
  const providerKey = request.provider ?? 'default'
  const cacheKey = `${providerKey}:${hashTitleAnalysisContext({ ...payload, localFacts })}`
  let analysis = titleCache.get(cacheKey) ?? null

  if (!analysis) {
    const { data } = await runReleaseAi(deps, {
      name: 'title-strength',
      schema: TITLE_ANALYSIS_SCHEMA,
      prompt: buildTitleAnalysisPrompt({ ...payload, localFacts }),
      ...(request.provider ? { provider: request.provider } : {}),
      taskId: 'atlas.tools',
    })
    analysis = parseTitleAnalysisResponse(data, { profile: payload.projectType, localFacts })
    if (!analysis) throw new Error(TITLE_ANALYSIS_FAIL_MESSAGE)
    rememberTitleAnalysis(cacheKey, analysis)
  }

  let video = null
  if (request.videoId) {
    video = channelRepository.updateVideo(request.videoId, {
      titleScore: analysis.score,
      titleAnalysis: analysis,
      titleAnalyzedAt: new Date().toISOString(),
    })
  }
  return { analysis, video }
}

/**
 * Audita e limpa prompts rápidos usando a IA escolhida pelo usuário (Codex, Claude, Antigravity ou Modelos gratuitos).
 */
export async function analyzeQuickPromptWithAi(
  request: AnalyzeQuickPromptRequest,
  deps: NeuralChatRuntimeDeps,
): Promise<AnalyzeQuickPromptResult> {
  const prompt = request.prompt.trim()
  if (!prompt) throw new Error('O prompt é obrigatório para analisar.')

  const { data } = await runReleaseAi(deps, {
    name: 'quick-prompt-audit',
    schema: QUICK_PROMPT_ANALYSIS_SCHEMA,
    prompt: buildQuickPromptAuditPrompt(request),
    ...(request.provider ? { provider: request.provider } : {}),
    taskId: 'atlas.tools',
  })
  return { analysis: normalizeQuickPromptAnalysis(data, prompt) }
}
