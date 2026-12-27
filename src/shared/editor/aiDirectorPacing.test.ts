import { describe, expect, it } from 'vitest'
import { buildLocalDeterministicAiPlan, detectMotionGenreFromContext, buildEditorAiDirectorPrompt, type EditorAiDirectorOperation } from './aiDirector'
import type { EditorClip, EditorTimeline } from './types'

const clip = (id: string, trackId: string, start: number, length: number): EditorClip =>
  ({ id, trackId, assetId: id, start, inPoint: 0, outPoint: length, sourceDuration: length, role: 'media', effects: [], fadeIn: 0, fadeOut: 0, scale: 1, fit: 'cover', animation: {} }) as unknown as EditorClip
const plan = (clips: EditorClip[], musicalCuts: EditorTimeline['musicalCuts'] = []) =>
  buildLocalDeterministicAiPlan({
    projectName: 'Teste', assets: [], preset: 'cinematic_rhythm', instruction: '',
    timeline: { aspect: '16:9', fps: 30, watermarks: [], clips, musicalCuts,
      tracks: [{ id: 'v', kind: 'video', name: 'Cantor', muted: true, locked: false, hidden: false }, { id: 'b', kind: 'video', name: 'B-Roll', muted: true, locked: false, hidden: false }] },
  }).operations
const of = <T extends EditorAiDirectorOperation['type']>(ops: EditorAiDirectorOperation[], type: T) =>
  ops.filter((op): op is Extract<EditorAiDirectorOperation, { type: T }> => op.type === type)

describe('montagem local: ritmo pela música e encerramento', () => {
  it('o fade final vai para o plano que encerra o vídeo, não para o último a começar', () => {
    const ops = plan([clip('abertura', 'v', 0, 6), clip('final', 'v', 6, 14), clip('detalhe', 'b', 10, 3)])
    const fades = of(ops, 'set_fades')
    expect(fades.find((f) => f.fadeOut)?.clipId).toBe('final')
    expect(fades.find((f) => f.fadeIn)?.clipId).toBe('abertura')
  })

  it('o corte de aproximação cai na frase musical perto do meio do take', () => {
    const ops = plan([clip('a', 'v', 0, 20)], [
      { timeSec: 2, label: 'Verso', kind: 'section' },
      { timeSec: 12.4, label: 'Refrão', kind: 'section' },
    ])
    expect(of(ops, 'split_and_punch_clip')[0]!.splitAtSec).toBe(12.4)
  })

  it('sem marcação musical, os cortes não caem todos no mesmo ponto do take', () => {
    const ops = plan([clip('a', 'v', 0, 10), clip('b', 'v', 10, 10), clip('c', 'v', 20, 10)])
    const points = of(ops, 'split_and_punch_clip').map((op, i) => Math.round((op.splitAtSec - i * 10) * 100) / 100)
    expect(new Set(points).size).toBeGreaterThan(1)
    for (const point of points) expect(point).toBeGreaterThanOrEqual(3.5)
    for (const point of points) expect(point).toBeLessThanOrEqual(6.5)
  })
})

describe('roteiro para a IA conectada', () => {
  it('pede corte pela frase musical, sem impor quantidades', () => {
    const prompt = buildEditorAiDirectorPrompt({
      projectName: 'Teste', assets: [], preset: 'auto_polish', instruction: '', autonomyMode: 'assisted',
      timeline: { aspect: '16:9', fps: 30, watermarks: [], clips: [], tracks: [] },
    })
    expect(prompt).toContain('CRITÉRIO EDITORIAL')
    expect(prompt).toContain('frase musical')
    expect(prompt).toContain('NÃO há piso, teto')
  })
})

describe('montagem local: não inventa gênero nem artista', () => {
  it.each(['Noite de festa', 'Abandono', 'Café com leite', 'Ferrovia'])('"%s" não vira gospel nem rock', (text) => {
    expect(detectMotionGenreFromContext(text)).toBe('Geral')
  })

  it.each([['Minha fé', 'Gospel'], ['Louvor e adoração', 'Gospel'], ['Banda de rock', 'Rock'], ['Sertanejo na estrada', 'Country']])('"%s" continua %s', (text, genre) => {
    expect(detectMotionGenreFromContext(text)).toBe(genre)
  })

  it('sem artista conhecido, não escreve "Atlas Studio" no vídeo', () => {
    const ops = plan([clip('a', 'v', 0, 12), clip('b', 'v', 12, 12)])
    const titles = ops.filter((op) => 'title' in op || 'subtitle' in op)
    expect(titles.length).toBeGreaterThan(0)
    expect(JSON.stringify(titles)).not.toContain('Atlas Studio')
  })
})
