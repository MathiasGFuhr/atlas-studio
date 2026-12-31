import { describe, expect, it } from 'vitest'
import type { PreviewAutomation, PreviewConceptIdea, PreviewProject, PreviewReferenceJob } from './contracts'
import { formatPreviewError } from './contracts'
import {
  applyReferenceRevisionNote,
  backfillDependentParentsBeforeChange,
  clearSupersededConceptFields,
  conceptForAiContext,
  findMatchingHistoricalDependentVersion,
  isReferenceDependentStale,
  replaceSupersededReferences,
  staleDependentReferenceJobs,
  stripConceptClausesForReferenceChange,
  stripStaleConceptFromScenePrompt,
  stripWardrobeAndIdentityDescriptions,
  supersededReferenceIds,
} from './referenceConsistency'

describe('lugares do formato livre', () => {
  it('trocar a imagem de um lugar tira só o texto dele', () => {
    const concept = { palette: 'âmbar', places: [{ name: 'Penhasco', look: 'falésia' }, { name: 'Vila', look: 'pedra' }] } as unknown as PreviewConceptIdea
    clearSupersededConceptFields(concept, 'place-2')
    expect(concept).toMatchObject({ palette: 'âmbar', places: [{ look: 'falésia' }, { name: 'Vila', look: '' }] })
    const prompt = 'Shot. APPROVED CLIP IDEA, follow it faithfully: Place of this shot: Vila. pedra. Lighting: dourada. Match the exact identity, outfit.'
    expect(stripConceptClausesForReferenceChange(prompt, 'place-2')).toBe('Shot. APPROVED CLIP IDEA, follow it faithfully: Lighting: dourada. Match the exact identity, outfit.')
  })
})

describe('referenceConsistency — herança zero ao trocar referência no início', () => {
  it('substitui tanto versões antigas (historyReferenceIds) quanto fichas oficiais (sourceIds) pela referência ativa', () => {
    const automation = {
      references: [
        {
          key: 'singer',
          title: 'Look · STONEHOUND',
          role: 'singer',
          prompt: '',
          dependencies: [],
          sourceIds: ['official-singer'],
          historyReferenceIds: ['look-v1-green', 'look-v2-purple'],
          referenceId: 'look-v2-purple',
          status: 'ready',
        },
        {
          key: 'front',
          title: 'Palco completo · frontal',
          role: 'camera',
          prompt: '',
          dependencies: ['singer', 'stage'],
          sourceIds: [],
          historyReferenceIds: ['front-v1', 'front-v2'],
          referenceId: 'front-v2',
          status: 'ready',
        },
      ],
    } as unknown as PreviewAutomation

    expect(replaceSupersededReferences(automation, ['official-singer', 'look-v1-green', 'front-v1', 'manual-ref'])).toEqual([
      'look-v2-purple',
      'front-v2',
      'manual-ref',
    ])
    const hidden = supersededReferenceIds(automation)
    expect(hidden.has('official-singer')).toBe(true)
    expect(hidden.has('look-v1-green')).toBe(true)
    expect(hidden.has('front-v1')).toBe(true)
    expect(hidden.has('look-v2-purple')).toBe(false)
    expect(hidden.has('front-v2')).toBe(false)
  })

  it('remove roupa e paleta antigas ao aplicar revisão na referência do cantor ou banda', () => {
    const original =
      "Professional photorealistic CHARACTER SHEET for STONEHOUND. APPROVED CLIP IDEA, follow it faithfully: Set and scenery: Velódromo. Lighting: Luz branca. Color palette: Verde-limão vivo no cantor e nos acentos de luz. Mood: Calma. Preserve the same world, time of day, set materials, lighting and outfit throughout. Approved outfit for this performer, reproduce exactly: Pulôver de malha canelada de seda verde-limão e broche pequeno de cerâmica branca na gola. Do NOT copy the clothing worn in the attached official sheet."

    const revised = applyReferenceRevisionNote(original, 'singer', 'jaqueta preta de couro sem broche')
    expect(revised).not.toContain('verde-limão')
    expect(revised).not.toContain('Pulôver')
    expect(revised).not.toContain('broche pequeno de cerâmica')
    expect(revised).not.toContain('Color palette:')
    expect(revised).toContain('Set and scenery: Velódromo')
    expect(revised).toContain('OVERRIDE PREVIOUS REFERENCE:')
    expect(revised).toContain('Director revision note: jaqueta preta de couro sem broche')

    const studioLook =
      "Professional photorealistic CHARACTER SHEET for Yrsa Hald. Wardrobe reference for one original cinematic live concert. Mood: Intenso. Approved outfit for this performer, reproduce exactly: Sobretudo de lã cinza-tempestade com fecho oxidado. Do NOT copy the clothing worn in the attached official sheet: use it strictly as an immutable reference."
    const revisedStudio = applyReferenceRevisionNote(studioLook, 'singer', 'manto longo de veludo vinho com cinto de couro')
    expect(revisedStudio).not.toContain('cinza-tempestade')
    expect(revisedStudio).toContain('Mood: Intenso')
    expect(revisedStudio).toContain('Do NOT copy the clothing')
    expect(revisedStudio).toContain('Director revision note: manto longo de veludo vinho com cinto de couro')
  })

  it('limpa cláusulas antigas de paleta/cenário nos prompts de cenas e dependentes afetados', () => {
    const scenePrompt =
      'Real photographic frame. A 75 mm close-up. APPROVED CLIP IDEA, follow it faithfully: Set and scenery: Velódromo coberto. Lighting: Luz branca. Color palette: Verde-limão vivo no cantor. Mood: Íntimo. Match the attached generated project-specific visual references.'

    const afterSingerChange = stripStaleConceptFromScenePrompt(scenePrompt, ['singer'])
    expect(afterSingerChange).not.toContain('Verde-limão vivo no cantor')
    expect(afterSingerChange).not.toContain('Color palette:')
    expect(afterSingerChange).toContain('Set and scenery: Velódromo coberto')

    const afterStageChange = stripStaleConceptFromScenePrompt(scenePrompt, ['stage'])
    expect(afterStageChange).not.toContain('Velódromo coberto')
    expect(afterStageChange).not.toContain('Luz branca')
    expect(afterStageChange).not.toContain('Verde-limão')
    expect(afterStageChange).toContain('Mood: Íntimo')

    const depCleaned = stripConceptClausesForReferenceChange(
      'Master wide frontal. APPROVED CLIP IDEA, follow it faithfully: Color palette: Verde-limão vivo no cantor. Preserve the same world.',
      'singer',
    )
    expect(depCleaned).not.toContain('Verde-limão')
    expect(depCleaned).not.toContain('APPROVED CLIP IDEA, follow it faithfully:')
  })

  it('omite figurino antigo e campos substituídos da ideia no contexto do Chat IA', () => {
    const project = {
      automation: {
        config: {
          concept: {
            title: 'De Frente',
            story: 'História',
            mood: 'Intenso',
            wardrobeSinger: 'Pulôver verde-limão com broche branco',
            wardrobeSecond: '',
            wardrobeBand: 'Moletom violeta',
            scenery: 'Velódromo antigo',
            props: 'Microfone antigo',
            lighting: 'Luz antiga',
            palette: 'Verde-limão vivo no cantor',
            camera: '50mm',
            audience: 'Público antigo',
            moments: [],
            objects: [{ name: 'Espelho', english: 'mirror', look: 'moldura antiga' }],
          },
        },
        references: [
          {
            key: 'singer',
            title: 'Look · STONEHOUND',
            role: 'singer',
            prompt: '',
            dependencies: [],
            sourceIds: ['official-singer'],
            historyReferenceIds: ['look-v1', 'look-v2'],
            referenceId: 'look-v2',
            status: 'ready',
          },
          {
            key: 'band',
            title: 'BandSheet',
            role: 'band',
            prompt: '',
            dependencies: [],
            sourceIds: ['official-band'],
            historyReferenceIds: ['band-v1'],
            referenceId: 'band-v1',
            status: 'ready',
          },
          {
            key: 'stage',
            title: 'Palco',
            role: 'stage',
            prompt: '',
            dependencies: [],
            sourceIds: [],
            historyReferenceIds: ['stage-v1', 'stage-v2'],
            referenceId: 'stage-v2',
            status: 'ready',
            customOverride: true,
          },
        ],
      },
    } as unknown as PreviewProject

    const ctx = conceptForAiContext(project)!
    expect(ctx.wardrobeSinger).toBeUndefined()
    expect(ctx.wardrobeBand).toBeUndefined()
    expect(ctx.palette).toBeUndefined()
    expect(ctx.scenery).toBeUndefined()
    expect(ctx.lighting).toBeUndefined()
    expect(ctx.story).toBe('História')
    expect(ctx.camera).toBe('50mm')

    clearSupersededConceptFields(project.automation!.config.concept, 'singer')
    expect(project.automation!.config.concept!.wardrobeSinger).toBe('')
    expect(project.automation!.config.concept!.palette).toBe('')
  })

  it('detecta dependentes desatualizados (inclusive transitivos e em projetos legados via backfill) e encontra versão compatível no histórico', () => {
    const refs: PreviewReferenceJob[] = [
      { key: 'singer', title: 'Look', role: 'singer', prompt: '', dependencies: [], sourceIds: [], referenceId: 's1', historyReferenceIds: ['s1'], status: 'ready' },
      { key: 'stage', title: 'Palco', role: 'stage', prompt: '', dependencies: [], sourceIds: [], referenceId: 'st1', historyReferenceIds: ['st1'], status: 'ready' },
      { key: 'front', title: 'Frontal', role: 'camera', prompt: '', dependencies: ['singer', 'stage'], sourceIds: [], referenceId: 'f1', historyReferenceIds: ['f1'], status: 'ready' },
      { key: 'left', title: 'Esquerda', role: 'camera', prompt: '', dependencies: ['front', 'stage'], sourceIds: [], referenceId: 'l1', historyReferenceIds: ['l1'], status: 'ready' },
    ]
    // Projeto legado sem versionParents ainda não acusa falso positivo
    expect(staleDependentReferenceJobs(refs)).toEqual([])

    // Antes de trocar singer (s1 -> s2), faz backfill nos dependentes
    backfillDependentParentsBeforeChange(refs, 'singer', 's1')
    refs[0]!.referenceId = 's2'
    refs[0]!.historyReferenceIds!.push('s2')

    expect(isReferenceDependentStale(refs, refs[2]!)).toBe(true)
    expect(isReferenceDependentStale(refs, refs[3]!)).toBe(true)
    expect(staleDependentReferenceJobs(refs).map((j) => j.key)).toEqual(['front', 'left'])

    // Ao voltar singer para s1, encontra a versão f1 compatível no histórico
    refs[0]!.referenceId = 's1'
    expect(findMatchingHistoricalDependentVersion(refs, refs[2]!)).toBe('f1')
    expect(staleDependentReferenceJobs(refs)).toEqual([])
  })

  it('formatPreviewError transforma limite de uso bruto do Codex em mensagem amigável sem vazar prompt', () => {
    const raw =
      'Reading prompt from stdin...\nuser\nVocê é o Diretor Executivo IA...\nERROR: You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits or try again at 1:48 PM.'
    const msg = formatPreviewError(new Error(raw))
    expect(msg).toContain('limite de uso')
    expect(msg).toContain('1:48 PM')
    expect(msg).not.toContain('Reading prompt from stdin')
    expect(msg).not.toContain('Diretor Executivo IA')
  })

  it('remove descrições de roupa e ficha de identidade para vídeos I2V preservando atuação, luz, cenário e instrumentos', () => {
    const poisonedSinger =
      "The pale banked wooden track picks up a steady violet wash farther back. Catch him mid-word. Preserve his mature facial features, thick mustache, two gray forelocks, and natural skin texture. He wears the approved lime-green ribbed silk pullover with its short stand collar and small white ceramic brooch. Soft bounced white side light keeps his eyes clear."
    const cleanSinger = stripWardrobeAndIdentityDescriptions(poisonedSinger)
    expect(cleanSinger).not.toMatch(/lime-green|pullover|brooch|mustache|forelocks|skin texture|wears/i)
    expect(cleanSinger).toContain('The pale banked wooden track picks up a steady violet wash farther back.')
    expect(cleanSinger).toContain('Catch him mid-word.')
    expect(cleanSinger).toContain('Soft bounced white side light keeps his eyes clear.')

    const truncated =
      'Its flat glass shows one optically consistent reflection. He wears the approved lime-green ribbed silk pullover with a short mock neck, fitted cuffs, and a small whi.'
    expect(stripWardrobeAndIdentityDescriptions(truncated)).toBe('Its flat glass shows one optically consistent reflection.')

    const mixed = 'She leans forward warmly, wearing a crimson velvet dress with gold earrings, eyes glistening under the key light.'
    expect(stripWardrobeAndIdentityDescriptions(mixed)).toBe('She leans forward warmly, eyes glistening under the key light.')

    const band =
      'Wyatt Cross strikes the strings of his tobacco sunburst Les Paul with a brown leather strap. Match his face, hair, and build to the official band reference. He wears the violet high-collar quarter-zip sweatshirt. Lime-green light traces the bridge.'
    const cleanBand = stripWardrobeAndIdentityDescriptions(band)
    expect(cleanBand).not.toMatch(/sweatshirt|quarter-zip|official band reference|wears/i)
    expect(cleanBand).toContain('tobacco sunburst Les Paul with a brown leather strap')
    expect(cleanBand).toContain('Lime-green light traces the bridge.')

    expect(stripWardrobeAndIdentityDescriptions('He opens one palm at jacket height. A green curtain fold sits behind his cheek.')).toBe(
      'He opens one palm at jacket height. A green curtain fold sits behind his cheek.',
    )

    // B-roll vazio (preserveProps) preserva objetos da letra como botas sem deixar vazar "He wears..."
    expect(
      stripWardrobeAndIdentityDescriptions('Worn leather boots rest beside a rain-streaked wooden doorway. He wears a lime-green pullover.', {
        preserveProps: true,
      }),
    ).toBe('Worn leather boots rest beside a rain-streaked wooden doorway.')
  })
})
