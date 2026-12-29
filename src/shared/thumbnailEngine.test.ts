import { describe, expect, it } from 'vitest'
import {
  buildThumbDirectionPrompt, cleanThumbLettering, pickThumbFrames, readThumbDirections, readThumbGuide, readThumbReviews, thumbDirectionSchema, thumbFixOf, thumbPhotoPrompt, THUMB_CHECKS, THUMB_PROPOSALS,
  type ThumbFrame, type ThumbGuide,
} from './thumbnailEngine'

const names = { title: 'I Missed My Exit (Official Video)', songName: 'I Missed My Exit', artistName: 'Maggie Holloway', lyrics: 'I just keep driving, singing loud' }
const guideRaw = { genre: 'Blues rock', subgenre: 'roots', audience: 'a', persona: 'p', identity: 'cabelo grisalho', wardrobe: 'jeans', instruments: 'guitarra', photography: '50mm, handheld', light: 'hard desert sun', color: 'dust and denim', framing: 'close', expression: 'open voice', typography: 't', fonts: ['condensed-italic', 'inexistente'], principles: ['rosto primeiro'], avoid: ['pose'] }
const guide: ThumbGuide = readThumbGuide(guideRaw, { references: [], registeredGenres: [], provider: 'Codex', createdAt: '2026-12-29T00:00:00.000Z' })
const frames: ThumbFrame[] = [1, 2, 3].map(n => ({ path: `f${n}.jpg`, track: 'singer', title: `cena ${n}` }))
const clip = (frame: number, extra = {}) => ({ concept: 'c', source: 'clip', frame, reference_frames: [], photo_prompt: '', lettering: '', lettering_reason: '', ...extra })
const fresh = { concept: 'retrato', source: 'new', frame: 0, reference_frames: [2, 99, 2], photo_prompt: 'A portrait', lettering: '"Keep driving."', lettering_reason: 'r' }

describe('direção das thumbs', () => {
  it('pede três estratégias diferentes, proíbe a estética de anúncio e trata o texto como opcional', () => {
    const prompt = buildThumbDirectionPrompt({ context: 'MÚSICA: X', guide, title: names.title, frames, images: ['folha 1'], used: ['outra ideia'] })
    for (const p of THUMB_PROPOSALS) expect(prompt).toContain(`- ${p.id} (${p.label})`)
    for (const part of ['Blues rock', 'palavras impressas em objetos', 'cor chapada', 'Deixe vazio quando a fotografia', '1: cantor, cena 1', 'outra ideia']) expect(prompt).toContain(part)
    expect(prompt).not.toMatch(/campanha|letreiro é desenhado/i)
    expect(Object.keys((thumbDirectionSchema() as { properties: object }).properties)).toEqual(['performance', 'cinematic', 'editorial'])
    expect(Object.keys((thumbDirectionSchema('editorial') as { properties: object }).properties)).toEqual(['editorial'])
  })
  it('sem quadros do videoclipe, pede fotografia nova para todas', () => {
    expect(buildThumbDirectionPrompt({ context: '', guide, title: '', frames: [], images: [], used: [] })).toContain('todas as propostas usam source "new"')
  })
  it('liga o número ao quadro certo e limpa o texto', () => {
    const [a, b, c] = readThumbDirections({ performance: clip(1), cinematic: clip(3), editorial: fresh }, { frames, ...names })
    expect(a!.photo).toEqual({ source: 'clip', frame: 'f1.jpg' })
    expect(b!.photo).toEqual({ source: 'clip', frame: 'f3.jpg' })
    expect(c!.photo).toEqual({ source: 'flow', prompt: 'A portrait', frames: ['f2.jpg'] })
    expect(c!.lettering).toBe('Keep driving')
  })
  it('recusa o mesmo quadro em duas propostas e quadro que não existe', () => {
    expect(() => readThumbDirections({ performance: clip(1), cinematic: clip(1), editorial: fresh }, { frames, ...names })).toThrow(/todas as direções/)
    expect(() => readThumbDirections({ performance: clip(9), cinematic: clip(2), editorial: fresh }, { frames, ...names })).toThrow()
    expect(() => readThumbDirections({ editorial: clip(2) }, { frames, ...names, only: 'editorial', usedFrames: ['f2.jpg'] })).toThrow()
  })
  it('descarta texto que repete título, música ou artista, que não está na letra ou que passa de quatro palavras', () => {
    for (const raw of ['I MISSED MY EXIT', 'maggie holloway!', 'Keep driving all night long', 'Never look back', 'riving', '', null]) expect(cleanThumbLettering(raw, names)).toBe('')
    expect(cleanThumbLettering('“Só o coração”', { ...names, title: '', lyrics: 'E ficou\nsó o coração, aqui' })).toBe('Só o coração')
    // Sem letra não há de onde tirar o texto: a thumb sai só com a fotografia.
    expect(cleanThumbLettering('Keep driving', { ...names, lyrics: '' })).toBe('')
  })
  it('o pedido ao Flow é só fotografia', () => {
    const prompt = thumbPhotoPrompt('A portrait', guide, { hasBandSheet: true, hasFrames: true })
    for (const part of ['A portrait', '50mm, handheld', 'same face', 'real musicians', 'same set', 'without lettering']) expect(prompt).toContain(part)
    expect(prompt).not.toMatch(/reading exactly|typography/i)
    // Com quadros, a luz e a cor são as do clipe; o guia do artista só entra quando não há clipe.
    expect(prompt).not.toContain('hard desert sun')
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
  })
})
