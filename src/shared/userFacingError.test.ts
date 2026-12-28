import { describe, expect, it } from 'vitest'
import {
  extractErrorMessage,
  formatAiStudioUserFacingError,
  stripTechnicalErrorWrappers,
  toUserFacingError,
} from './userFacingError'

describe('toUserFacingError', () => {
  it('remove o wrapper IPC do Electron e mantém a mensagem em português', () => {
    const raw =
      "Error invoking remote method 'settings:setProfilePhoto': Error: A foto deve ter no máximo 8 MB."
    expect(toUserFacingError(raw)).toBe('A foto deve ter no máximo 8 MB.')
    expect(toUserFacingError(new Error(raw))).toBe('A foto deve ter no máximo 8 MB.')
  })

  it('aceita aspas duplas no nome do método IPC', () => {
    const raw =
      'Error invoking remote method "channels:setPhoto": Error: A imagem deve ter no máximo 8 MB.'
    expect(toUserFacingError(raw)).toBe('A imagem deve ter no máximo 8 MB.')
  })

  it('remove prefixos Error: aninhados', () => {
    expect(stripTechnicalErrorWrappers('Error: Error: Pasta não encontrada.')).toBe(
      'Pasta não encontrada.',
    )
  })

  it('descarta stack traces e códigos de sistema', () => {
    expect(
      toUserFacingError('ENOTFOUND github.com\n    at ClientRequest (node:http:1:1)'),
    ).toBe('Algo deu errado. Tente novamente.')
    expect(toUserFacingError('ENOENT: no such file or directory')).toBe(
      'Algo deu errado. Tente novamente.',
    )
  })

  it('usa fallback quando a mensagem está vazia', () => {
    expect(toUserFacingError(null, 'Falha ao salvar.')).toBe('Falha ao salvar.')
    expect(toUserFacingError('', 'Falha ao salvar.')).toBe('Falha ao salvar.')
    expect(extractErrorMessage({ message: 'ok' })).toBe('ok')
  })

  it('limita mensagens muito longas', () => {
    const long = `Arquivo inválido: ${'x'.repeat(220)}`
    const result = toUserFacingError(long)
    expect(result.endsWith('…')).toBe(true)
    expect(result.length).toBeLessThanOrEqual(180)
  })

  it('preserva mensagens locais com loopback e continua filtrando dumps longos com URLs externas', () => {
    const localMsg =
      'O FlowPilot foi iniciado, mas não respondeu em http://127.0.0.1:47820 após 12s. Verifique C:\\Users\\Test\\AppData\\Local\\FlowPilot\\logs\\service-stdout.log.'
    const formatted = toUserFacingError(localMsg, 'Não foi possível iniciar o FlowPilot.')
    expect(formatted).toContain('127.0.0.1:47820')
    expect(formatted).not.toBe('Não foi possível iniciar o FlowPilot.')

    const externalDump = `Upstream request failed for https://example.com/api/v1/very/long/internal/endpoint?trace=${'a'.repeat(80)}`
    expect(toUserFacingError(externalDump, 'Erro externo.')).toBe('Erro externo.')
  })
})

describe('formatAiStudioUserFacingError', () => {
  it('remove wrapper IPC bruto do Electron e códigos internos mantendo diagnóstico claro em português', () => {
    const raw =
      "Error invoking remote method 'aiStudio:resumeSceneFrameBatch': Error: FLOW_ACCOUNT_LIVE_VALIDATION_REQUIRED: Não foi possível validar ao vivo modelos, benefícios e custos da conta Google Flow antes de continuar (Etapa \"Descoberta de modelos e custos\": tempo limite excedido)."
    const formatted = formatAiStudioUserFacingError(raw)
    expect(formatted).not.toMatch(/Error invoking remote method/i)
    expect(formatted).not.toContain('FLOW_ACCOUNT_LIVE_VALIDATION_REQUIRED')
    expect(formatted).toContain('Não foi possível validar ao vivo modelos')
    expect(formatted).toContain('Descoberta de modelos e custos')
  })

  it('remove códigos internos entre parênteses/colchetes e traduz erros de transporte em inglês', () => {
    const domLegacy =
      'Lote pausado por indisponibilidade da sessão Google Flow (GOOGLE_FLOW_DOM_SELECTOR_INCOMPATIBLE): Atualização de seletores detectada.'
    const formattedDom = formatAiStudioUserFacingError(domLegacy)
    expect(formattedDom).not.toContain('GOOGLE_FLOW_DOM_SELECTOR_INCOMPATIBLE')
    expect(formattedDom).toContain('Lote pausado')

    const fetchErr = formatAiStudioUserFacingError(
      "Error invoking remote method 'aiStudio:getFlowAccountCapabilities': Error: fetch failed",
    )
    expect(fetchErr).not.toMatch(/Error invoking remote method|fetch failed/i)
    expect(fetchErr).toMatch(/FlowPilot/i)

    const abortErr = formatAiStudioUserFacingError('AbortError: This operation was aborted')
    expect(abortErr).not.toMatch(/AbortError/i)
    expect(abortErr).toMatch(/tempo limite/i)

    const busyErr = formatAiStudioUserFacingError('job_running')
    expect(busyErr).not.toContain('job_running')
    expect(busyErr).toMatch(/FlowPilot/i)
  })
})
