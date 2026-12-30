import { describe, expect, it } from 'vitest'
import {
  bestThumbReferences, buildThumbDirectionPrompt, cleanThumbLettering, pickThumbFrames, readThumbDirections, readThumbGuide, readThumbReviews, selectThumbVisualRefs, thumbDirectionSchema, thumbFixOf, thumbHeadline, thumbPhotoPrompt, THUMB_CHECKS, THUMB_PROPOSALS,
  type ThumbFrame, type ThumbGuide, type ThumbVisualRef,
} from './thumbnailEngine'
import { thumbModel } from './thumbnailModels'

const names = { title: 'I Missed My Exit (Official Video)', songName: 'I Missed My Exit', artistName: 'Maggie Holloway', lyrics: 'I just keep driving, singing loud' }
const guideRaw = { genre: 'Blues rock', subgenre: 'roots', audience: 'a', persona: 'p', identity: 'cabelo grisalho', wardrobe: 'jeans', instruments: 'guitarra', photography: '50mm, handheld', light: 'hard desert sun', color: 'dust and denim', framing: 'close', expression: 'open voice', typography: 't', fonts: ['condensed-italic', 'inexistente'], principles: ['rosto primeiro'], avoid: ['pose'] }
const guide: ThumbGuide = readThumbGuide(guideRaw, { references: [], registeredGenres: [], provider: 'Codex', createdAt: '2026-12-29T00:00:00.000Z' })
const frames: ThumbFrame[] = [1, 2, 3].map(n => ({ path: `f${n}.jpg`, track: 'singer', title: `cena ${n}` }))
const visualRefs: ThumbVisualRef[] = [
  { key: 'singer', name: 'Look · Maggie Holloway', role: 'singer', path: 'look-maggie.png' },
  { key: 'band', name: 'BandSheet · figurino e instrumentos', role: 'band', path: 'band-clipe.png' },
  { key: 'stage', name: 'Palco / cenário vazio', role: 'stage', path: 'palco-clipe.png' },
  { key: 'object-whiskey', name: 'Copo de uísque', role: 'object', path: 'copo.png' },
  { key: 'audience', name: 'Plateia · vista do palco', role: 'audience', path: 'plateia.png' },
]
const deal = { performance: [thumbModel('backlight')], cinematic: [thumbModel('object')], editorial: [thumbModel('photo-wall'), thumbModel('side-portrait')] }
const clip = (frame: number, extra = {}) => ({ concept: 'c', source: 'clip', frame, reference_frames: [], reference_visuals: [], photo_prompt: '', lettering: '', lettering_reason: '', ...extra })
const fresh = { model: 'side-portrait', concept: 'retrato', source: 'new', frame: 0, reference_frames: [2, 99, 2], reference_visuals: [3, 4, 99, 3], photo_prompt: 'A portrait', lettering: '"Keep driving."', lettering_reason: 'r' }

describe('direção das thumbs', () => {
  it('pede três estratégias diferentes, proíbe a estética de anúncio e exige manchete em todas', () => {
    const prompt = buildThumbDirectionPrompt({ context: 'MÚSICA: X', guide, title: names.title, headline: names.songName, frames, images: ['folha 1'], used: ['outra ideia'], deal })
    for (const p of THUMB_PROPOSALS) { expect(prompt).toContain(`${p.id} (${p.label})`); for (const m of deal[p.id]!) expect(prompt).toContain(`- ${m.id}, "${m.label}"`) }
    for (const part of ['Blues rock', 'palavras impressas em objetos', 'Toda proposta leva manchete', '"I Missed My Exit"', '1: cantor, cena 1', 'outra ideia']) expect(prompt).toContain(part)
    expect(prompt).not.toMatch(/campanha|letreiro é desenhado|deixe vazio|sem texto por/i)
    expect(Object.keys((thumbDirectionSchema(deal) as { properties: object }).properties)).toEqual(['performance', 'cinematic', 'editorial'])
    expect(Object.keys((thumbDirectionSchema({ editorial: deal.editorial! }) as { properties: object }).properties)).toEqual(['editorial'])
  })
  it('sem quadros do videoclipe, pede fotografia nova para todas', () => {
    expect(buildThumbDirectionPrompt({ context: '', guide, title: '', headline: 'X', frames: [], images: [], used: [], deal })).toContain('todas as propostas usam source "new"')
  })
  it('liga o número ao quadro certo e limpa o texto', () => {
    const [a, b, c] = readThumbDirections({ performance: clip(1), cinematic: clip(3), editorial: fresh }, { frames, visualRefs, ...names, deal })
    expect(a!.photo).toEqual({ source: 'clip', frame: 'f1.jpg' })
    expect(b!.photo).toEqual({ source: 'clip', frame: 'f3.jpg' })
    expect(c!.photo).toEqual({ source: 'flow', prompt: 'A portrait', frames: ['f2.jpg'], visuals: ['palco-clipe.png', 'copo.png'], textSide: 'left' })
    expect(c!.lettering).toBe('Keep driving')
    expect([a!.model, b!.model, c!.model]).toEqual(['backlight', 'object', 'side-portrait'])
    // A IA devolveu vazio nas outras duas: entra o nome da música.
    expect([a!.lettering, b!.lettering]).toEqual(['I Missed My Exit', 'I Missed My Exit'])
  })
  it('lista as referências do Visual na direção e seleciona sempre o Look do cantor com extras conforme a proposta precisar', () => {
    const prompt = buildThumbDirectionPrompt({ context: 'MÚSICA: X', guide, title: names.title, headline: names.songName, frames, visualRefs, images: ['folha 1'], used: [], deal })
    expect(prompt).toContain('REFERÊNCIAS DO VISUAL DESTE CLIPE')
    expect(prompt).toContain('1: Look · Maggie Holloway')
    expect(prompt).toContain('3: Palco / cenário vazio')
    // Com seleção explícita da IA: Look do cantor sempre entra primeiro + extras escolhidos.
    expect(selectThumbVisualRefs(visualRefs, 'cinematic', ['palco-clipe.png', 'copo.png']).map(r => r.path))
      .toEqual(['look-maggie.png', 'palco-clipe.png', 'copo.png'])
    // Sem seleção explícita: performance leva Look + banda + cenário; cinematográfica leva Look + cenário (sem banda).
    expect(selectThumbVisualRefs(visualRefs, 'performance').map(r => r.path))
      .toEqual(['look-maggie.png', 'band-clipe.png', 'palco-clipe.png'])
    expect(selectThumbVisualRefs(visualRefs, 'cinematic').map(r => r.path))
      .toEqual(['look-maggie.png', 'palco-clipe.png'])
    // Respeita o teto de referências sem nunca descartar o Look do cantor.
    expect(selectThumbVisualRefs(visualRefs, 'performance', ['band-clipe.png', 'palco-clipe.png', 'copo.png', 'plateia.png'], 3).map(r => r.path))
      .toEqual(['look-maggie.png', 'band-clipe.png', 'palco-clipe.png'])
  })
  it('a montagem recebe quadros diferentes da foto principal, mesmo quando a IA esquece', () => {
    const read = (extra: object) => readThumbDirections({ editorial: { ...clip(1), model: 'photo-wall', ...extra } }, { frames, ...names, deal: { editorial: deal.editorial } })[0]!.extras
    expect(read({ extra_frames: [3, 1, 2] })).toEqual(['f3.jpg', 'f2.jpg'])
    expect(read({}).sort()).toEqual(['f2.jpg', 'f3.jpg'])
  })
  it('recusa o mesmo quadro em duas propostas e quadro que não existe', () => {
    expect(() => readThumbDirections({ performance: clip(1), cinematic: clip(1), editorial: fresh }, { frames, ...names, deal })).toThrow(/todas as direções/)
    expect(() => readThumbDirections({ performance: clip(9), cinematic: clip(2), editorial: fresh }, { frames, ...names, deal })).toThrow()
    expect(() => readThumbDirections({ editorial: clip(2) }, { frames, ...names, deal: { editorial: deal.editorial! }, usedFrames: ['f2.jpg'] })).toThrow()
  })
  it('a manchete nunca fica vazia: vale o nome da música ou um trecho curto da letra', () => {
    for (const raw of ['I MISSED MY EXIT', 'maggie holloway!', 'Keep driving all night long', 'Never look back', 'riving', '', null]) expect(cleanThumbLettering(raw, names)).toBe('I Missed My Exit')
    expect(cleanThumbLettering('“Só o coração”', { ...names, title: '', lyrics: 'E ficou\nsó o coração, aqui' })).toBe('Só o coração')
    expect(cleanThumbLettering('Keep driving', { ...names, lyrics: '' })).toBe('I Missed My Exit')
  })
  it('o nome da música vira manchete sem subtítulo nem parênteses', () => {
    expect(thumbHeadline({ songName: 'Stay (Live Session) - Acoustic', title: '' })).toBe('Stay')
    expect(thumbHeadline({ songName: 'Não É Saudade, É Coração Partido', title: '' })).toBe('Não É Saudade, É Coração Partido')
    expect(thumbHeadline({ songName: '', title: 'A Porta | Artista' })).toBe('A Porta')
    expect(thumbHeadline({ songName: '(Interlúdio)', title: '' })).toBe('(Interlúdio)')
  })
  it('só as thumbs escolhidas ao olhar a folha viram régua', () => {
    expect(bestThumbReferences({ best_references: [3, 1, 3, 99, 0, 'a'] }, ['a', 'b', 'c'])).toEqual(['c', 'a'])
    expect(bestThumbReferences({}, ['a'])).toEqual([])
  })
  it('o pedido ao Flow é só fotografia', () => {
    const prompt = thumbPhotoPrompt('A portrait', guide, { hasBandSheet: true, hasFrames: true, hasClipLook: true, hasStageRef: true, hasObjectRefs: true })
    for (const part of ['Portrait on an 85mm lens', 'A portrait', '50mm, handheld', 'same face', 'outfit/wardrobe created for this video', 'real musicians', 'physical setting', 'exact props', 'same set', 'without lettering']) expect(prompt).toContain(part)
    expect(prompt).not.toMatch(/reading exactly|typography/i)
    expect(prompt).toContain('The artist stays on the right side')
    // Nas outras composições o pedido não empurra o artista para um lado nem para perto.
    const wide = thumbPhotoPrompt('A', guide, { hasBandSheet: false, hasFrames: false, model: 'tiny-figure' })
    expect(wide).toContain('tiny full-body figure'); expect(wide).not.toMatch(/stays on the|chest up|large and close/)
    expect(thumbPhotoPrompt('A', guide, { hasBandSheet: false, hasFrames: false, model: 'object' })).not.toMatch(/same face|same build/)
    expect(selectThumbVisualRefs(visualRefs, 'cinematic', undefined, 8, true).map(r => r.role)).not.toContain('singer')
    // Com quadros ou cenário do clipe, a luz e a cor são as do clipe; o guia do artista só entra quando não há clipe.
    expect(prompt).not.toContain('hard desert sun')
    expect(thumbPhotoPrompt('A portrait', guide, { hasBandSheet: false, hasFrames: false, hasStageRef: true })).not.toContain('hard desert sun')
    expect(thumbPhotoPrompt('A portrait', guide, { hasBandSheet: false, hasFrames: false })).toContain('hard desert sun')
  })
  it('limita os quadros mantendo cantor, banda e história', () => {
    const many: ThumbFrame[] = (['singer', 'band', 'broll'] as const).flatMap(track => Array.from({ length: 40 }, (_, i) => ({ path: `${track}${i}`, track, title: '' })))
    const chosen = pickThumbFrames(many, 48)
    expect(chosen).toHaveLength(48)
    for (const track of ['singer', 'band', 'broll']) expect(chosen.filter(f => f.track === track).length).toBeGreaterThan(8)
    expect(new Set(chosen.map(f => f.path)).size).toBe(48)
  })
  it('recusa guia vazio e descarta fonte fora do catálogo', () => {
    expect(guide.fonts).toEqual(['condensed-italic'])
    expect(() => readThumbGuide({}, { references: [], registeredGenres: [], provider: '', createdAt: '' })).toThrow(/guia visual/)
  })
})

describe('revisão das thumbs', () => {
  const meta = { provider: 'Codex', checkedAt: '' }, all = Object.fromEntries(Object.keys(THUMB_CHECKS).map(k => [k, true]))
  it('só aprova com todas as respostas positivas, mesmo sem defeito descrito', () => {
    expect(readThumbReviews({ performance: { ...all, note: '' } }, ['performance'], meta).performance).toMatchObject({ approved: true, failed: [] })
    expect(readThumbReviews({}, ['performance'], meta).performance!.approved).toBe(false)
    expect(readThumbReviews({ performance: { ...all, small: undefined } }, ['performance'], meta).performance).toMatchObject({ approved: false, failed: ['small'] })
  })
  it('defeito só de texto refaz a tipografia; defeito de imagem troca a fotografia', () => {
    const fixOf = (patch: object) => thumbFixOf(readThumbReviews({ editorial: { ...all, ...patch } }, ['editorial'], meta).editorial!)
    expect(fixOf({})).toBeNull()
    expect(fixOf({ text: false })).toBe('type')
    expect(fixOf({ text: false, not_ad: false })).toBe('photo')
    // Letra ruim também derruba o conjunto: refaz a letra, sem gastar outra foto.
    expect(fixOf({ design: false, professional: false, impact: false, headline: false })).toBe('type')
    expect(fixOf({ professional: false })).toBe('photo')
    // No cartaz, parecer propaganda é defeito do desenho; no retrato, da foto.
    const poster = readThumbReviews({ editorial: { ...all, not_ad: false, clip: false, design: false } }, ['editorial'], meta).editorial!
    expect(thumbFixOf(poster, 'type-poster')).toBe('type')
    expect(thumbFixOf(poster, 'side-portrait')).toBe('photo')
  })
})
