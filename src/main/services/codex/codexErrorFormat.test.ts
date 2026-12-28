import { describe, expect, it } from 'vitest'
import { formatCodexCliError } from './transport'

describe('formatCodexCliError', () => {
  it('extrai erro de limite de uso do Codex sem vazar o prompt inteiro nem avisos de skills', () => {
    const stderr = [
      'Reading prompt from stdin...',
      '2026-12-28T15:41:52.012050Z ERROR codex_skills_extension::loader::host: failed to scan skill path file:///C:/Users/Test/.codex/skills/graphify/references: Acesso negado. (os error 5)',
      'WARNING: This thread is configured to ask a human for approval.',
      'OpenAI Codex v0.177.4',
      '--------',
      'workdir: C:\\Users\\Test\\AppData',
      'model: gpt-6.2-sol',
      '--------',
      'user',
      'Você é o Diretor Executivo IA com ACESSO TOTAL... [prompt enorme]',
      '2026-12-28T15:41:53.251189Z ERROR codex_skills_extension::loader::host: failed to scan skill path file:///C:/Users/Test/.codex/skills/graphify/references: Acesso negado. (os error 5)',
      'ERROR: You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits or try again at 1:48 PM.',
      'ERROR: You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits or try again at 1:48 PM.',
    ].join('\n')

    const formatted = formatCodexCliError(stderr, 1)
    expect(formatted).toContain('O Codex atingiu o limite de uso da sua conta.')
    expect(formatted).toContain('1:48 PM')
    expect(formatted).toContain('Claude ou Antigravity')
    expect(formatted).not.toContain('Reading prompt from stdin')
    expect(formatted).not.toContain('codex_skills_extension')
    expect(formatted).not.toContain('Diretor Executivo IA')
  })

  it('extrai erro de autenticação com mensagem clara em português', () => {
    const stderr = 'Reading prompt from stdin...\nuser\nprompt secreto\nERROR: 401 Unauthorized: Not logged in'
    expect(formatCodexCliError(stderr, 1)).toContain('Reconecte o Codex em Configurações')
  })

  it('extrai linha ERROR explícita sem ecoar o prompt quando o erro é genérico', () => {
    const stderr = 'Reading prompt from stdin...\nuser\nprompt secreto gigante\nERROR: upstream gateway timeout'
    expect(formatCodexCliError(stderr, 1)).toBe('upstream gateway timeout')
  })

  it('devolve fallback limpo quando stderr só contém ruído de inicialização e eco do prompt', () => {
    const stderr = 'Reading prompt from stdin...\nOpenAI Codex v0.177.4\nuser\nprompt secreto'
    expect(formatCodexCliError(stderr, 2)).toBe('Codex encerrou com código 2 (resposta incompleta).')
  })
})
