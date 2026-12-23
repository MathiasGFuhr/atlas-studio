import { describe, expect, it } from 'vitest'
import {
  buildStageBriefing,
  buildStagedEditPlan,
  isStagedEditResumeRequest,
  isWholeClipEditRequest,
  parseLowestCreativeScore,
  STAGED_EDIT_MAX_STAGE_SEC,
  STAGED_EDIT_MIN_STAGE_SEC,
} from './stagedEdit'

const asPlan = (stages: unknown[], direction = 'Intimista') =>
  `Segue o plano.\n\`\`\`json\n${JSON.stringify({ direction, stages })}\n\`\`\``

function expectFullCoverage(stages: ReturnType<typeof buildStagedEditPlan>['stages'], duration: number) {
  const segments = stages.filter((s) => s.kind === 'segment')
  expect(segments[0]!.startSec).toBe(0)
  expect(segments.at(-1)!.endSec).toBeCloseTo(duration, 1)
  segments.forEach((s, i) => {
    if (i > 0) expect(s.startSec).toBe(segments[i - 1]!.endSec)
    expect(s.endSec - s.startSec).toBeLessThanOrEqual(STAGED_EDIT_MAX_STAGE_SEC + 0.1)
    expect(s.endSec - s.startSec).toBeGreaterThanOrEqual(STAGED_EDIT_MIN_STAGE_SEC - 0.1)
  })
  expect(stages.at(-1)!.kind).toBe('final_review')
  expect(stages.map((s) => s.index)).toEqual(stages.map((_, i) => i))
}

describe('isWholeClipEditRequest', () => {
  it.each([
    'Edite este videoclipe inteiro. Crie novas cenas no Flow ligadas à letra.',
    'edite o clipe todo',
    'Monte todo o vídeo do começo ao fim',
    'Edite o videoclipe.',
    'faça a edição completa',
    'Pode editar a música inteira',
  ])('reconhece o clipe inteiro: %s', (text) => {
    expect(isWholeClipEditRequest(text)).toBe(true)
  })

  it.each([
    'mude a tipografia do clipe inteiro',
    'remova o clipe inteiro da trilha 2',
    'edite o clipe de abertura',
    'não edite o videoclipe inteiro ainda',
    'coloque um título na abertura',
    'o que você acha do videoclipe inteiro?',
  ])('mantém em um turno comum: %s', (text) => {
    expect(isWholeClipEditRequest(text)).toBe(false)
  })
})

describe('isStagedEditResumeRequest', () => {
  const job = { lastTurnId: 'turn_a' }

  it('"continue" sozinho só retoma se a conversa ainda está na edição', () => {
    expect(isStagedEditResumeRequest('continue', job, 'turn_a')).toBe(true)
    expect(isStagedEditResumeRequest('Continue', job, 'turn_a:etapa-2-1')).toBe(true)
    expect(isStagedEditResumeRequest('continue', job, 'turn_b')).toBe(false)
  })

  it('citar a edição retoma de qualquer ponto da conversa; pergunta não retoma', () => {
    expect(isStagedEditResumeRequest('continue a edição', job, 'turn_b')).toBe(true)
    expect(isStagedEditResumeRequest('Retome de onde parou', job, null)).toBe(true)
    expect(isStagedEditResumeRequest('continua a edição?', job, 'turn_a')).toBe(false)
    expect(isStagedEditResumeRequest('mude a cor', job, 'turn_a')).toBe(false)
  })
})

describe('refinamento criativo', () => {
  it('lê a menor nota declarada e ignora valores inválidos', () => {
    expect(parseLowestCreativeScore('Reforcei o refrão.\nMENOR_NOTA: 7,5')).toBe(7.5)
    expect(parseLowestCreativeScore('MENOR_NOTA: 42')).toBeNull()
    expect(parseLowestCreativeScore('nota 9')).toBeNull()
  })

  it('pede crítica com prova visual antes da conferência final', () => {
    const plan = buildStagedEditPlan(asPlan([{ title: 'Tudo', startSec: 0 }]), 40)
    const stage = plan.stages.at(-2)!
    expect(stage.kind).toBe('refinement')
    const text = buildStageBriefing({ ...plan, request: 'edite o clipe todo', notes: [], durationSec: 40 } as never, stage, false)
    expect(text).toContain('primeiros 5 segundos')
    expect(text).toContain('sem prova')
  })
})

describe('buildStagedEditPlan', () => {
  it('usa as seções do modelo e fecha buracos e sobreposições', () => {
    const plan = buildStagedEditPlan(
      asPlan([
        { title: 'Verso', startSec: '0:25', endSec: 50, objective: 'b' },
        { title: 'Introdução', startSec: 3, endSec: 20, objective: 'a' },
        { title: 'Refrão', startSec: 45, endSec: 80, objective: 'c' },
      ]),
      95.4,
    )
    expect(plan.planSource).toBe('model')
    expect(plan.direction).toBe('Intimista')
    expect(plan.stages.map((s) => s.title)).toEqual(['Introdução', 'Verso', 'Refrão', 'Refinamento criativo', 'Revisão final'])
    expectFullCoverage(plan.stages, 95.4)
  })

  it('divide trechos longos e junta trechos curtos sem perder a intenção', () => {
    const plan = buildStagedEditPlan(
      asPlan([
        { title: 'Tudo', startSec: 0, objective: 'longo' },
        { title: 'Virada', startSec: 150, objective: 'x' },
        { title: 'Pausa', startSec: 154, objective: 'respiro' },
        { title: 'Último acorde', startSec: 278, objective: 'fim' },
      ]),
      279.6,
    )
    expectFullCoverage(plan.stages, 279.6)
    expect(plan.stages[0]!.title).toBe('Tudo (parte 1)')
    const virada = plan.stages.find((s) => s.title.startsWith('Virada'))!
    expect(virada.objective).toContain('respiro')
    expect(virada.objective).toContain('fim')
  })

  it.each(['não consegui planejar', '```json\n{quebrado\n```', asPlan([]), asPlan([{ startSec: 999 }])])(
    'sem plano utilizável, divide por tempo',
    (text) => {
      const plan = buildStagedEditPlan(text, 279.6)
      expect(plan.planSource).toBe('fallback')
      expect(plan.stages).toHaveLength(8)
      expectFullCoverage(plan.stages, 279.6)
    },
  )
})
