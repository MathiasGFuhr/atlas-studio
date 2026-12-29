import type { CodexStatus } from '../../../shared/types'
import {
  adviseCutsLocally,
  buildCodexCutPrompt,
  cutsFromAdvice,
  parseCodexCutAdvice,
  type MusicAdviseRequest,
  type MusicAdviseResult,
} from '../../../shared/audio/audioCutAdvisor'
import type { CodexService } from '../codex/CodexService'
import type { NeuralChatRuntimeDeps } from '../neural/NeuralChatService'
import { runReleaseAi } from '../production/releaseAi'
import { logger } from '../logging/logger'

const CUT_ADVICE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['selected'],
  properties: {
    selected: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'time', 'confidence', 'reason'],
        properties: {
          id: { type: 'string' },
          time: { type: 'number' },
          confidence: { type: 'number' },
          reason: { type: 'string' },
        },
      },
    },
  },
}

function isCodexReady(status: CodexStatus): boolean {
  return Boolean(status.connected && status.authenticated)
}

/**
 * Avalia os candidatos de corte musical com a IA escolhida pelo usuário
 * (Codex, Claude, Antigravity ou Modelos gratuitos) mantendo compatibilidade com chamadas legadas.
 */
export async function adviseMusicCutsWithCodex(
  request: MusicAdviseRequest,
  codexOrDeps: CodexService | NeuralChatRuntimeDeps,
): Promise<MusicAdviseResult> {
  const local = adviseCutsLocally(request)

  // Caminho multi-IA completo quando recebe runtime deps (handlers.ts).
  if ('runtimeManager' in codexOrDeps || 'claudeService' in codexOrDeps || 'antigravityService' in codexOrDeps || 'aiModelsHub' in codexOrDeps) {
    const deps = codexOrDeps as NeuralChatRuntimeDeps
    try {
      const { data, provider } = await runReleaseAi(deps, {
        name: 'music-cut-advice',
        schema: CUT_ADVICE_SCHEMA,
        prompt: buildCodexCutPrompt(request),
        ...(request.provider ? { provider: request.provider } : {}),
        taskId: 'atlas.music',
      })
      const selected = parseCodexCutAdvice(JSON.stringify(data), request.candidates)
      if (selected.length === 0) {
        return {
          ...local,
          usedCodex: true,
          message: `${provider} não escolheu candidatos válidos. Mantendo a análise local.`,
        }
      }
      return {
        usedCodex: true,
        inputKind: 'analysis-summary',
        message: `FFmpeg / análise local extraiu a estrutura. ${provider} fez a decisão editorial com esses dados.`,
        selected,
        cuts: cutsFromAdvice(request, selected, 'codex'),
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      logger.warn('music.ai_advise.failed', { message: detail })
      return {
        ...local,
        error: detail,
        message: `Não foi possível analisar a faixa com a IA (${detail}). Usando análise local.`,
      }
    }
  }

  // Compatibilidade legada para testes que injetam apenas CodexService.
  const codexService = codexOrDeps as CodexService
  const status = codexService.getStatus()
  if (!isCodexReady(status)) {
    return local
  }

  try {
    const raw = await codexService.runChatPrompt(buildCodexCutPrompt(request))
    const selected = parseCodexCutAdvice(raw, request.candidates)
    if (selected.length === 0) {
      return {
        ...local,
        usedCodex: true,
        message: 'O Codex não escolheu candidatos válidos. Mantendo a análise local.',
      }
    }
    return {
      usedCodex: true,
      inputKind: 'analysis-summary',
      message: 'FFmpeg / análise local extraiu a estrutura. O Codex fez a decisão editorial com esses dados.',
      selected,
      cuts: cutsFromAdvice(request, selected, 'codex'),
    }
  } catch (error) {
    logger.warn('music.codex_advise.failed', {
      message: error instanceof Error ? error.message : String(error),
    })
    return {
      ...local,
      error: 'Não foi possível analisar a faixa com o Codex.',
      message: 'Não foi possível analisar a faixa com o Codex. Usando análise local.',
    }
  }
}
