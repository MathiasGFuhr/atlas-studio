const DEFAULT_FALLBACK = 'Algo deu errado. Tente novamente.'

const IPC_REMOTE_METHOD_RE = /^Error invoking remote method ['"][^'"]+['"]:\s*/i
const LEADING_ERROR_RE = /^(?:Error:\s*)+/i
const STACK_FRAME_RE = /\bat\s+\S+\s+\(/i
const NODE_ERRNO_RE = /\b(ENOENT|EACCES|EPERM|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EPIPE|EBUSY)\b/i

export function extractErrorMessage(error: unknown): string {
  if (typeof error === 'string') return error
  if (error instanceof Error) return error.message || error.name
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string') return message
  }
  return ''
}

/** Remove wrappers técnicos do Electron/IPC e deixa só a mensagem útil. */
export function stripTechnicalErrorWrappers(message: string): string {
  let text = message.replace(/\r\n/g, '\n').trim()
  if (!text) return ''

  const firstLine = text.split('\n')[0] ?? text
  text = firstLine.trim()

  let previous = ''
  while (text !== previous) {
    previous = text
    text = text.replace(IPC_REMOTE_METHOD_RE, '').trim()
    text = text.replace(LEADING_ERROR_RE, '').trim()
  }

  return text
}

const NON_LOOPBACK_HTTP_URL_RE = /https?:\/\/(?!(?:127\.0\.0\.1|localhost)(?::\d+)?\b)/i

function looksLikeTechnicalNoise(text: string): boolean {
  if (!text) return true
  if (IPC_REMOTE_METHOD_RE.test(text) || /Error invoking remote method/i.test(text)) return true
  if (STACK_FRAME_RE.test(text)) return true
  if (NODE_ERRNO_RE.test(text)) return true
  if (NON_LOOPBACK_HTTP_URL_RE.test(text) && text.length > 100) return true
  if (/^[A-Za-z]+Error\b/.test(text) && !/[àáâãéêíóôõúç]/i.test(text)) return true
  return false
}

function clampMessage(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text
  return `${text.slice(0, maxLength - 1).trimEnd()}…`
}

const KNOWN_AI_STUDIO_CODE_RE =
  /^\[?([A-Z][A-Z0-9_]{3,})\]?\s*[:\-–—]\s*/
const INLINE_MACHINE_CODE_RE =
  /\s*(?:\(([A-Z][A-Z0-9_]{5,})\)|\[([A-Z][A-Z0-9_]{5,})\])/g

const AI_STUDIO_CODE_FALLBACKS: Record<string, string> = {
  FLOW_ACCOUNT_LIVE_VALIDATION_REQUIRED:
    'Não foi possível validar ao vivo os modelos, benefícios e custos da conta Google Flow via FlowPilot. Verifique a conexão e tente novamente.',
  GOOGLE_FLOW_DOM_SELECTOR_INCOMPATIBLE:
    'A interface do Google Flow não respondeu aos seletores esperados. A geração foi interrompida com segurança sem consumir créditos.',
  FLOW_SESSION_NOT_AUTHENTICATED:
    'A sessão do Google Flow não está autenticada no navegador do FlowPilot. Faça login novamente e tente retomar.',
  FLOW_SESSION_BUSY:
    'O FlowPilot está concluindo outra tarefa no navegador Google Flow. O Atlas aguardará a liberação automaticamente.',
  FLOW_SELFTEST_TRANSIENT_ERROR:
    'Falha temporária de comunicação ao verificar o Google Flow. O Atlas tentará reconectar automaticamente.',
  FLOWPILOT_START_FAILED:
    'Não foi possível iniciar o serviço local FlowPilot. Verifique se ele está configurado corretamente e tente novamente.',
  FLOWPILOT_SERVICE_UNAVAILABLE:
    'O serviço local FlowPilot não respondeu no momento. Verifique se o FlowPilot está ativo e tente novamente.',
  FLOW_VIDEO_POLL_TIMEOUT:
    'A geração de vídeo no Google Flow demorou mais que o esperado. O resultado remoto foi preservado para reconciliação sem duplicar.',
  FLOW_GENERATION_TIMEOUT_EXISTS_IN_FLOW:
    'O tempo de espera no FlowPilot expirou, mas a geração já foi enviada ao Google Flow e está em reconciliação automática sem duplicação.',
  FLOW_REMOTE_JOB_CONFIRMED_NOT_FOUND:
    'Confirmado que o job anterior não existe no Google Flow; a cena foi liberada para reenvio seguro.',
  FLOW_REMOTE_JOB_FAILED:
    'O job remoto falhou definitivamente no Google Flow; a cena foi liberada para nova tentativa segura.',
  UNCERTAIN_REMOTE_JOB_NEEDS_RECONCILIATION:
    'Aguardando confirmação do estado real do job anterior no Google Flow para evitar geração duplicada.',
  FREE_MODALITY_BECAME_PAID:
    'A modalidade gratuita selecionada passou a cobrar créditos nesta conta. O lote foi pausado automaticamente sem consumir créditos.',
  FREE_MODALITY_UNAVAILABLE:
    'A modalidade gratuita configurada não está disponível nesta conta Google Flow no momento.',
  PROVIDER_COST_NOT_IDENTIFIED:
    'O custo em créditos deste modelo não foi informado pelo Google Flow no momento.',
  INSUFFICIENT_PROVIDER_BALANCE:
    'Saldo insuficiente de créditos na conta Google Flow conectada para esta geração.',
  FLOW_INSUFFICIENT_CREDITS:
    'O Google Flow informou saldo insuficiente de créditos na conta conectada para concluir esta geração.',
  FLOW_PLAN_BENEFIT_EXHAUSTED:
    'O Google Flow informou que o benefício do plano para esta modalidade se esgotou ou não está mais disponível nesta conta.',
  FLOW_QUOTA_OR_LIMIT_REACHED:
    'O Google Flow atingiu um limite temporário de uso nesta conta. O Atlas aguardará e retomará automaticamente com segurança.',
}

/**
 * Formata erros da camada AI Studio / FlowPilot para exibição amigável em português,
 * removendo wrappers IPC brutos do Electron (`Error invoking remote method ...`)
 * e códigos técnicos internos sem perder o diagnóstico útil.
 */
export function formatAiStudioUserFacingError(
  error: unknown,
  fallback: string = 'Não foi possível concluir a operação no Clipe com IA. Tente novamente.',
  maxLength = 320,
): string {
  const raw = extractErrorMessage(error)
  if (!raw.trim()) return fallback

  let cleaned = stripTechnicalErrorWrappers(raw)
  if (!cleaned) return fallback

  let detectedCode: string | null = null
  const codeMatch = KNOWN_AI_STUDIO_CODE_RE.exec(cleaned)
  if (codeMatch) {
    detectedCode = codeMatch[1] ?? null
    cleaned = cleaned.slice(codeMatch[0].length).trim()
  }

  // Remove códigos internos em caixa alta entre parênteses/colchetes que poluam a leitura do usuário
  cleaned = cleaned.replace(INLINE_MACHINE_CODE_RE, (full, p1?: string, p2?: string) => {
    const code = p1 || p2 || ''
    if (!detectedCode && code) detectedCode = code
    return ''
  })
  cleaned = cleaned.replace(/\s{2,}/g, ' ').replace(/\s+([.,;:])/g, '$1').trim()

  // Traduz falhas técnicas de rede/transporte em inglês para português claro
  if (/\bfetch failed\b|ECONNREFUSED/i.test(cleaned)) {
    return clampMessage(
      'Não foi possível se comunicar com o serviço local FlowPilot. Aguarde alguns instantes ou verifique se o FlowPilot está ativo.',
      maxLength,
    )
  }
  if (/\bAbortError\b|This operation was aborted|ETIMEDOUT/i.test(cleaned)) {
    return clampMessage(
      'A comunicação com o Google Flow via FlowPilot excedeu o tempo limite. O Atlas preserva todo o progresso — tente retomar em instantes.',
      maxLength,
    )
  }
  if (/\bjob_running\b/i.test(cleaned)) {
    return clampMessage(
      AI_STUDIO_CODE_FALLBACKS.FLOW_SESSION_BUSY,
      maxLength,
    )
  }
  if (/\bsigned_out\b/i.test(cleaned)) {
    return clampMessage(
      AI_STUDIO_CODE_FALLBACKS.FLOW_SESSION_NOT_AUTHENTICATED,
      maxLength,
    )
  }

  if (!cleaned || looksLikeTechnicalNoise(cleaned)) {
    if (detectedCode && AI_STUDIO_CODE_FALLBACKS[detectedCode]) {
      return clampMessage(AI_STUDIO_CODE_FALLBACKS[detectedCode], maxLength)
    }
    return fallback
  }

  return clampMessage(cleaned, maxLength)
}

/**
 * Converte qualquer erro (incl. wrappers IPC do Electron) em texto seguro para UI.
 */
export function toUserFacingError(
  error: unknown,
  fallback: string = DEFAULT_FALLBACK,
): string {
  const raw = extractErrorMessage(error)
  if (!raw.trim()) return fallback

  const cleaned = stripTechnicalErrorWrappers(raw)
  if (!cleaned || looksLikeTechnicalNoise(cleaned)) return fallback

  return clampMessage(cleaned, 180)
}
