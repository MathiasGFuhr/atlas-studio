import { describe, expect, it } from 'vitest'
import { registerDirectorInstructions, resolveDirectorInstructions } from './directorInstructionTrace'
import type { DirectorToolExecutionRecord } from './sessionContracts'

function receipt(toolName: string, patch: Partial<DirectorToolExecutionRecord> = {}): DirectorToolExecutionRecord {
  return { toolName, status: 'ok', outcome: 'ok', durationMs: 10, timestamp: '2026-12-11T19:00:00Z', ...patch }
}

describe('Rastreabilidade do briefing audiovisual', () => {
  it('preserva as linhas originais e mantém requisitos omitidos pendentes', () => {
    const lines = registerDirectorInstructions('# Briefing\r\n\r\n-  Pesquise referências.  \r\n- Faça uma abertura.')
    expect(lines.map(({ id, original }) => ({ id, original }))).toEqual([
      { id: 'L3', original: '-  Pesquise referências.  ' },
      { id: 'L4', original: '- Faça uma abertura.' },
    ])
    const report = {
      id: 'L3', sourceQuote: '-  Pesquise referências.', interpretation: 'Consultar produções em fontes textuais',
      requiredTools: ['search_cinematographic_references'], state: 'completed',
      result: 'Dois resultados textuais', validation: 'Links recuperados', evidenceIds: ['req-1'],
    }
    const evidence = receipt('search_cinematographic_references', { requestId: 'req-1' })
    const [research, opening] = resolveDirectorInstructions(lines, [report], [evidence])
    expect(research).toMatchObject({ state: 'completed', evidence: [evidence] })
    expect(opening?.state).toBe('pending')
    expect(resolveDirectorInstructions(lines, [report], [receipt('stock_search_media', { requestId: 'req-1' })])[0]?.state).toBe('validating')
    expect(resolveDirectorInstructions(lines, [report], [{ ...evidence, status: 'error' }])[0]?.state).toBe('validating')
    expect(resolveDirectorInstructions(lines, [report], [{ ...evidence, outcome: 'accepted' }])[0]?.state).toBe('validating')
    expect(resolveDirectorInstructions(lines, [{ ...report, sourceQuote: '- Outro pedido.' }], [evidence])[0]?.state).toBe('pending')
    expect(resolveDirectorInstructions(lines, [report, report], [evidence])[0]?.state).toBe('pending')
  })
})
