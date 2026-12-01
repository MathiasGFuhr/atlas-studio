import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  SINGER_IDENTITY_MIN_LIKENESS,
  applyMusicianIdentityLock,
  applySingerIdentityLock,
  evaluateMusicianIdentityGate,
  evaluateSingerIdentityGate,
  hasMusicianIdentityLock,
  hasSingerIdentityLock,
  referenceNodeInvolvesMusician,
  referenceNodeInvolvesSinger,
  stripMusicianIdentityLock,
  stripSingerIdentityLock,
  type OfficialSingerIdentityTraits,
} from '../../../shared/aiStudio/singerIdentityLock'
import { bindFlowScenePromptWithLoadedAliases } from '../../../shared/aiStudio/flowScenePromptBinder'
import { AntigravityReferenceVisualQcService } from './ReferenceVisualQcService'
import type { AntigravityService } from '../antigravity/AntigravityService'

const TRAITS: OfficialSingerIdentityTraits = {
  sheetSha256: 'sha-oficial',
  faceSummary: 'rugged oval face, straight nose, about 40 years old, light tan skin',
  hair: 'long voluminous wavy medium-brown hair falling below the shoulders',
  beard: 'full thick brown beard',
  eyes: 'green-blue eyes',
  neckTattoo: { description: 'small black Latin cross', anatomicalSide: 'left' },
  armTattoos: ['right forearm: the word Faith with a cross', 'left forearm: cross with clouds and light rays'],
  extractedAt: '2026-11-30T20:30:00.000Z',
  extractedBy: 'test',
}

const match = (note = 'ok') => ({ status: 'match', note })

function identityBlock(overrides: Record<string, unknown> = {}) {
  return {
    likenessScore: 93,
    compositionLookScore: 90,
    hair: match(),
    beard: match(),
    eyes: match(),
    neckCrossTattoo: match(),
    armTattoos: { status: 'not_visible', note: 'braços cobertos pela jaqueta' },
    summary: 'Mesmo artista da prancha oficial.',
    ...overrides,
  }
}

describe('Hierarquia de identidade do cantor: CharacterSheet oficial acima do look', () => {
  it('a trava de identidade vem primeiro, cita os traços oficiais, limita o look à roupa e vence texto conflitante', () => {
    const conflicting = 'Portrait of Daniel de Jesus with wavy dark brown hair and a short graying beard, wearing an olive bomber jacket.'
    const locked = applySingerIdentityLock(conflicting, { stageName: 'Daniel de Jesus', traits: TRAITS })
    expect(hasSingerIdentityLock(locked)).toBe(true)
    expect(locked.indexOf('OFFICIAL SINGER IDENTITY LOCK')).toBe(0)
    expect(locked.indexOf('OFFICIAL SINGER IDENTITY LOCK')).toBeLessThan(locked.indexOf('short graying beard'))
    for (const trait of ['long voluminous wavy', 'full thick brown beard', 'green-blue eyes', 'anatomical left side of the neck', 'Faith with a cross']) {
      expect(locked).toContain(trait)
    }
    expect(locked).toMatch(/production look reference defines ONLY wardrobe/)
    // Em planos 3/4 ou de perfil, a cruz fica oculta em vez de trocar de lado.
    expect(locked).toMatch(/turned away from the camera the tattoo is simply not visible — never move it to the other side/)
    expect(locked).toMatch(/the official CharacterSheet wins/)
    // Idempotente: reaplicar não duplica a trava e preserva o corpo do prompt.
    const twice = applySingerIdentityLock(locked, { stageName: 'Daniel de Jesus', traits: TRAITS })
    expect(twice.split('OFFICIAL SINGER IDENTITY LOCK')).toHaveLength(2)
    expect(stripSingerIdentityLock(twice)).toBe(conflicting)
    // Sem traços extraídos, a hierarquia continua fixada.
    const generic = applySingerIdentityLock(conflicting, { stageName: 'Daniel de Jesus', traits: null })
    expect(generic).toMatch(/exact same person as in the attached OFFICIAL CharacterSheet/)
  })

  it('só imagens que contêm o cantor recebem a trava (look, prancha e plano geral; nunca cenário vazio)', () => {
    expect(referenceNodeInvolvesSinger('singer_wardrobe')).toBe(true)
    expect(referenceNodeInvolvesSinger('singer_character_sheet')).toBe(true)
    expect(referenceNodeInvolvesSinger('stage_master_composition')).toBe(true)
    expect(referenceNodeInvolvesSinger('primary_architecture')).toBe(false)
    expect(referenceNodeInvolvesSinger('complementary_architecture')).toBe(false)
    expect(referenceNodeInvolvesSinger('band_ensemble')).toBe(false)
  })

  it('porta de identidade: aprova quando bate; reprova rosto, barba, cabelo ou tatuagem com motivos explícitos, mesmo com composição excelente', () => {
    const ok = evaluateSingerIdentityGate(identityBlock())
    expect(ok.passed).toBe(true)
    expect(ok.identityScore).toBe(93)
    expect(ok.compositionLookScore).toBe(90)
    expect(ok.reasonShort).toBeNull()

    const face = evaluateSingerIdentityGate(identityBlock({ likenessScore: 62, compositionLookScore: 98 }))
    expect(face.passed).toBe(false)
    expect(face.reasonShort).toBe(`Reprovada: rosto não corresponde ao CharacterSheet oficial (semelhança 62/100, mínimo ${SINGER_IDENTITY_MIN_LIKENESS})`)

    const beardHair = evaluateSingerIdentityGate(
      identityBlock({
        hair: { status: 'mismatch', note: 'cabelo curto alisado em vez de longo ondulado' },
        beard: { status: 'mismatch', note: 'barba curta aparada em vez de cheia' },
      }),
    )
    expect(beardHair.passed).toBe(false)
    expect(beardHair.failedTraits).toEqual(['hair', 'beard'])
    expect(beardHair.reasons.join(' ')).toMatch(/cabelo incompatível com a identidade oficial/)
    expect(beardHair.reasons.join(' ')).toMatch(/barba incompatível com a identidade oficial/)

    const tattoo = evaluateSingerIdentityGate(identityBlock({ neckCrossTattoo: { status: 'mismatch', note: 'cruz no lado direito' } }))
    expect(tattoo.reasonShort).toBe('Reprovada: tatuagem da cruz no pescoço ausente ou no lado incorreto')

    // Bloco ausente ou inválido nunca aprova (fail-closed).
    expect(evaluateSingerIdentityGate(undefined).passed).toBe(false)
    expect(evaluateSingerIdentityGate({ likenessScore: 'alto' }).passed).toBe(false)
  })

  it('na cena, o look e a prancha de produção são descritos só como roupa e a identidade oficial como prioridade máxima', () => {
    const bound = bindFlowScenePromptWithLoadedAliases({
      rawPrompt: 'Daniel de Jesus [cantor_oficial] sings wearing [cantor_look].',
      loadedIngredients: [
        { alias: '[cantor_oficial]', ingredientType: 'singer_character_sheet', label: 'CharacterSheet oficial', fileName: 'a.jpg' },
        { alias: '[cantor_look]', ingredientType: 'singer_production_look', label: 'Look', fileName: 'b.jpg' },
      ] as never,
      sceneCategory: 'singer_solo',
      artistProfile: { stageName: 'Daniel de Jesus', bandMembers: [] } as never,
    })
    expect(bound.boundPrompt).toMatch(/\[cantor_oficial\] = OFFICIAL permanent identity of Daniel de Jesus, highest priority/)
    expect(bound.boundPrompt).toMatch(/\[cantor_look\] = production WARDROBE ONLY/)
  })
})

describe('QC de identidade do cantor (porta decidida em código)', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
  })

  function setup(rawResponse: Record<string, unknown>, nodeKind = 'singer_character_sheet') {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-singer-qc-'))
    dirs.push(root)
    const gen = path.join(root, 'gerada.png')
    const sheet = path.join(root, 'charactersheet.jpg')
    fs.writeFileSync(gen, 'png')
    fs.writeFileSync(sheet, 'jpg')
    const calls: Array<{ schema: { required: string[]; properties: Record<string, unknown> }; prompt: string }> = []
    const agy = {
      initialize: async () => ({ connected: true, authenticated: true }),
      runAiStudioStructuredStep: async (opts: { schema: never; prompt: string }) => {
        calls.push({ schema: opts.schema, prompt: opts.prompt })
        return rawResponse
      },
    } as unknown as AntigravityService
    const service = new AntigravityReferenceVisualQcService(agy, { getTraits: async () => TRAITS })
    const now = new Date().toISOString()
    const node = {
      refId: 'ref-02-cantor-character-sheet',
      nodeKind,
      label: 'Prancha 3 ângulos',
      status: 'generated_pending_human_review',
      upstreamRefIds: [],
      dependentRefIds: [],
      dependentSceneIds: [],
      currentVersion: 1,
      currentLocalPath: gen,
      currentSha256: 'sha-gerada',
      visuallyApprovedByHuman: false,
      lockedByHuman: false,
      versionHistory: [],
      staleNotices: [],
      updatedAt: now,
      plannedPrompt: 'turnaround sheet with a short graying beard',
    }
    const run = () =>
      service.evaluateReferenceImage({
        projectRootDir: root,
        runId: 'run-1',
        node: node as never,
        graph: { schemaVersion: 1, projectId: 'p', runId: 'run-1', nodes: { [node.refId]: node }, scenes: {}, updatedAt: now } as never,
        visualBible: null,
        artistProfile: { stageName: 'Daniel de Jesus', permanentCharacterSheetPath: sheet, tattoos: [], bandMembers: [] } as never,
        generatedImagePath: gen,
        generatedSha256: 'sha-gerada',
        attemptNumber: 1,
      })
    return { run, calls }
  }

  const allCriteriaPass = [
    'facial_identity',
    'tattoos_and_anatomy',
    'wardrobe_bible_fidelity',
    'artifacts_and_unwanted_characters',
  ].map((category) => ({ category, applicable: true, passed: true, notes: 'ok' }))

  it('conflito look × CharacterSheet: modelo diz "aprovado 96" com roupa perfeita, mas a identidade não bate → reprovada automaticamente', async () => {
    const { run, calls } = setup({
      decision: 'approved',
      overallScore: 96,
      summary: 'Figurino e composição perfeitos.',
      rejectionReasons: [],
      checkedCriteria: allCriteriaPass,
      singerIdentity: identityBlock({
        likenessScore: 58,
        compositionLookScore: 97,
        beard: { status: 'mismatch', note: 'barba curta aparada' },
      }),
    })
    const out = await run()
    expect(out.report.decision).toBe('rejected')
    expect(out.report.singerIdentityGate?.passed).toBe(false)
    expect(out.report.singerIdentityGate?.identityScore).toBe(58)
    expect(out.report.singerIdentityGate?.compositionLookScore).toBe(97)
    expect(out.report.rejectionReasons[0]).toMatch(/rosto não corresponde ao CharacterSheet oficial/)
    expect(out.report.rejectionReasons.join(' ')).toMatch(/barba incompatível/)
    // Critério facial marcado como falho → o lote reforça o rosto oficial na retentativa.
    expect(out.report.checkedCriteria.find((c) => c.category === 'facial_identity')?.passed).toBe(false)
    expect(out.report.recommendedIngredientAdjustments?.[0]).toMatch(/CharacterSheet do cantor como ingrediente principal/)
    // O agente recebeu o bloco obrigatório, os traços oficiais e a regra de prioridade.
    expect(calls[0]!.schema.required).toContain('singerIdentity')
    expect(calls[0]!.prompt).toMatch(/IDENTIDADE DO CANTOR \(Daniel de Jesus\) — PRIORIDADE MÁXIMA/)
    expect(calls[0]!.prompt).toContain('long voluminous wavy medium-brown hair')
  })

  it('identidade correta: aprova e registra as notas de identidade e composição/look', async () => {
    const { run } = setup({
      decision: 'approved',
      overallScore: 94,
      summary: 'Mesmo artista, roupa da produção.',
      rejectionReasons: [],
      checkedCriteria: allCriteriaPass,
      singerIdentity: identityBlock(),
    })
    const out = await run()
    expect(out.report.decision).toBe('approved')
    expect(out.report.singerIdentityGate).toMatchObject({ passed: true, identityScore: 93, compositionLookScore: 90 })
  })

  it('resposta sem o bloco de identidade numa imagem do cantor é reprovada (fail-closed)', async () => {
    const { run } = setup({
      decision: 'approved',
      overallScore: 95,
      summary: 'ok',
      rejectionReasons: [],
      checkedCriteria: allCriteriaPass,
    })
    const out = await run()
    expect(out.report.decision).toBe('rejected')
    expect(out.report.rejectionReasons[0]).toMatch(/avaliação de identidade do cantor ausente/)
  })

  it('falha da ferramenta de QC (sem JSON / tempo esgotado) repete a mesma avaliação em vez de reprovar a imagem', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-singer-qc-retry-'))
    dirs.push(root)
    const gen = path.join(root, 'gerada.png')
    fs.writeFileSync(gen, 'png')
    const calls: Array<{ timeoutMs?: number; printTimeout?: string }> = []
    const agy = {
      initialize: async () => ({ connected: true, authenticated: true }),
      runAiStudioStructuredStep: async (opts: { timeoutMs?: number; printTimeout?: string }) => {
        calls.push({ timeoutMs: opts.timeoutMs, printTimeout: opts.printTimeout })
        if (calls.length === 1) throw new Error('Agente de QC Visual não retornou veredito JSON válido.')
        return {
          decision: 'approved',
          overallScore: 94,
          summary: 'ok',
          rejectionReasons: [],
          checkedCriteria: allCriteriaPass,
          singerIdentity: identityBlock(),
        }
      },
    } as unknown as AntigravityService
    const service = new AntigravityReferenceVisualQcService(agy, { getTraits: async () => TRAITS })
    const now = new Date().toISOString()
    const node = {
      refId: 'ref-01-cantor', nodeKind: 'singer_wardrobe', label: 'Look', status: 'generated_pending_human_review',
      upstreamRefIds: [], dependentRefIds: [], dependentSceneIds: [], currentVersion: 1, currentLocalPath: gen,
      currentSha256: 'sha', visuallyApprovedByHuman: false, lockedByHuman: false, versionHistory: [], staleNotices: [], updatedAt: now,
    }
    const out = await service.evaluateReferenceImage({
      projectRootDir: root, runId: 'r', node: node as never,
      graph: { schemaVersion: 1, projectId: 'p', runId: 'r', nodes: { [node.refId]: node }, scenes: {}, updatedAt: now } as never,
      visualBible: null, artistProfile: { stageName: 'Daniel de Jesus', tattoos: [], bandMembers: [] } as never,
      generatedImagePath: gen, generatedSha256: 'sha', attemptNumber: 1,
    })
    expect(out.report.decision).toBe('approved')
    expect(calls).toHaveLength(2)
    expect(calls[0]!.printTimeout).toBe('3m')
    expect(calls[1]!.printTimeout).toBe('4m')
  })

  it('cenário vazio não exige bloco de identidade', async () => {
    const { run, calls } = setup(
      {
        decision: 'approved',
        overallScore: 92,
        summary: 'Cenário vazio fiel.',
        rejectionReasons: [],
        checkedCriteria: [{ category: 'scenario_architecture', applicable: true, passed: true, notes: 'ok' }],
      },
      'primary_architecture',
    )
    const out = await run()
    expect(out.report.decision).toBe('approved')
    expect(out.report.singerIdentityGate ?? null).toBeNull()
    expect(calls[0]!.schema.required).not.toContain('singerIdentity')
  })

  it('genérico para outros artistas (ex.: cantora feminina sem barba nem tatuagens): nunca herda traços do Daniel e reprova marca inventada', () => {
    const femaleTraits: OfficialSingerIdentityTraits = {
      sheetSha256: 'sha-clara',
      faceSummary: 'warm oval face, soft cheekbones, 28 years old, olive skin',
      hair: 'long curly dark-brown hair',
      beard: 'none (no facial hair)',
      eyes: 'hazel brown eyes',
      neckTattoo: { description: '', anatomicalSide: 'none' },
      armTattoos: [],
      extractedAt: '2026-11-30T21:00:00.000Z',
      extractedBy: 'test',
    }
    const locked = applySingerIdentityLock('Portrait of Clara Mendes in emerald satin dress.', {
      stageName: 'Clara Mendes',
      traits: femaleTraits,
    })
    expect(locked).toContain('Clara Mendes')
    expect(locked).toContain('clean skin with NO neck tattoo')
    expect(locked).toContain('no beard — do NOT add facial hair')
    expect(locked).not.toMatch(/Daniel|cross|cruz/i)

    const gate = evaluateSingerIdentityGate(
      identityBlock({ neckCrossTattoo: { status: 'mismatch', note: 'inventou tatuagem no pescoço' } }),
      SINGER_IDENTITY_MIN_LIKENESS,
      { traits: femaleTraits },
    )
    expect(gate.passed).toBe(false)
    expect(gate.reasons.join(' ')).not.toMatch(/cruz/i)
    expect(gate.reasons.join(' ')).toMatch(/marca ou tatuagem indevida no pescoço/i)
  })

  it('hierarquia de identidade de músicos oficiais e instrumentos: aplica trava sem sobrepor cantor e reprova rosto/instrumento errado mesmo com composição 98', () => {
    expect(referenceNodeInvolvesMusician('musician_wardrobe')).toBe(true)
    expect(referenceNodeInvolvesMusician('band_ensemble')).toBe(true)
    expect(referenceNodeInvolvesMusician('stage_master_composition')).toBe(true)
    expect(referenceNodeInvolvesMusician('primary_architecture')).toBe(false)

    const locked = applyMusicianIdentityLock('Drummer playing on warm wooden stage.', {
      members: [
        {
          name: 'Marina Costa',
          musicalRole: 'Baterista',
          officialInstrument: 'Bateria Acústica Maple Vintage',
          physicalCharacteristics: 'short dark bob hair',
        },
      ],
    })
    expect(hasMusicianIdentityLock(locked)).toBe(true)
    expect(locked).toContain('Marina Costa')
    expect(locked).toContain('Bateria Acústica Maple Vintage')
    expect(stripMusicianIdentityLock(locked)).toBe('Drummer playing on warm wooden stage.')

    const badInstr = evaluateMusicianIdentityGate({
      likenessScore: 92,
      compositionLookScore: 98,
      facialMatch: { status: 'match', note: 'ok' },
      instrumentMatch: { status: 'mismatch', note: 'trocou bateria acústica maple por kit eletrônico preto' },
      summary: 'Instrumento incorreto',
    })
    expect(badInstr.passed).toBe(false)
    expect(badInstr.reasons[0]).toMatch(/instrumento oficial incorreto/i)

    const badFace = evaluateMusicianIdentityGate({
      likenessScore: 61,
      compositionLookScore: 99,
      facialMatch: { status: 'mismatch', note: 'outro músico' },
      instrumentMatch: { status: 'match', note: 'ok' },
      summary: 'Rosto errado',
    })
    expect(badFace.passed).toBe(false)
    expect(badFace.reasons[0]).toMatch(/identidade visual do músico não corresponde/i)
  })
})
