import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const m = vi.hoisted(() => ({ ai: vi.fn() }))
vi.mock('../production/releaseAi', () => ({ runReleaseAi: m.ai }))
vi.mock('./previewNeuralMemories', () => ({ previewNeuralMemories: async () => ({ block: '', count: 1, fixedRules: ['proibido criar cantor fora do palco'] }) }))
import { resolveFfmpegPath } from '../audio/ffmpeg'
import type { PreviewProject } from '../../../shared/atlasPreview/contracts'
import { defaultStage } from '../../../shared/atlasPreview/stageGeometry'
import { addDetailCameras } from './automaticDirection'
import { createPreviewImageReviewer, reviewFramesWithAi, findLookalikeFrames, type ReviewFrame } from './previewImageReview'

let dir = ''
/** Imagens reais geradas pelo FFmpeg: cena A, a mesma A recomprimida e levemente clareada, e duas diferentes. */
function image(name: string, source: string, filter = 'null') {
  const file = path.join(dir, name)
  execFileSync(resolveFfmpegPath(), ['-y', '-v', 'error', '-f', 'lavfi', '-i', source, '-vf', filter, '-frames:v', '1', file])
  return file
}
let frames: ReviewFrame[] = []
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas revisão '))
  const a = image('a.png', 'testsrc2=size=320x180')
  frames = [
    { sceneId: 's1', title: 'Verso', path: a },
    { sceneId: 's2', title: 'Refrão', path: image('a2.jpg', 'testsrc2=size=320x180', 'lutrgb=r=val+8:g=val+8:b=val+8,scale=640:360') },
    { sceneId: 's3', title: 'Ponte', path: image('b.png', 'mandelbrot=size=320x180') },
    { sceneId: 's4', title: 'Final', path: image('c.png', 'smptehdbars=size=320x180') },
  ]
})
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

describe('imagens parecidas demais', () => {
  it('aponta a mesma imagem recomprimida e clareada, e não confunde imagens diferentes', async () => {
    const report = await findLookalikeFrames(frames)
    expect(report.pairs.map((p) => p.sceneIds)).toEqual([['s1', 's2']])
    expect(report.unreadable).toEqual([])
  })
  it('informa a cena cujo arquivo sumiu e continua conferindo as outras', async () => {
    const report = await findLookalikeFrames([...frames, { sceneId: 's5', title: 'Sumiu', path: path.join(dir, 'não existe.png') }])
    expect(report.unreadable).toEqual(['s5'])
    expect(report.pairs).toHaveLength(1)
  })
})

describe('revisão visual pela IA conectada', () => {
  it('manda as referências primeiro, em lotes, e devolve só apontamentos de cenas que existem', async () => {
    m.ai.mockReset().mockResolvedValue({ provider: 'Codex', data: { flags: [
      { n: 1, problem: 'face', note: 'Rosto diferente da referência', replace: 'a man', with: 'the exact man' },
      { n: 99, problem: 'pose', note: 'fora da lista' },
      { n: 2, problem: 'inventado', note: 'tipo desconhecido' },
      { n: 2, problem: 'mouth', note: '' },
    ] } })
    const many = Array.from({ length: 11 }, (_, i) => ({ ...frames[0]!, sceneId: `c${i}`, title: `Cena ${i}`, referenceIds: ['look'], prompt: 'Singer at the piano', positions: 'Daniel a 50% da esquerda' }))
    const result = await reviewFramesWithAi(many, [{ id: 'palco', name: 'Outro palco', role: 'stage', path: frames[3]!.path }, { id: 'look', name: 'Look · Daniel', role: 'singer', path: frames[2]!.path }], {})
    expect(m.ai).toHaveBeenCalledTimes(2)
    const [, request] = m.ai.mock.calls[0]!
    expect(request.images[0]).toBe(frames[2]!.path)
    expect(request.images).toHaveLength(9)
    expect(request.prompt).toContain('imagem 1: Look · Daniel (cantor)')
    expect(request.prompt).toContain('1. imagem 2: cena "Cena 0"')
    expect(request.prompt).toContain('texto pedido: Singer at the piano')
    expect(request.prompt).toContain('posição pedida: Daniel a 50% da esquerda')
    expect(request.prompt).not.toContain('Outro palco')
    expect(result.provider).toBe('Codex')
    expect(result.flags.map((f) => [f.sceneId, f.problem])).toEqual([['c0', 'face'], ['c8', 'face']])
    expect(result.flags[0]!.fix).toEqual({ replace: 'a man', with: 'the exact man' })
  })
  it('sem nenhuma imagem não chama a IA', async () => {
    m.ai.mockReset()
    expect(await reviewFramesWithAi([], [], {})).toEqual({ provider: '', flags: [] })
    expect(m.ai).not.toHaveBeenCalled()
  })
})

describe('conferência da produção automática', () => {
  const scene = (f: ReviewFrame, start: number) => ({ id: f.sceneId, title: f.title, start, track: 'broll', imagePrompt: 'Field', referenceIds: [], inputRevision: 1, chosenImageId: null, images: [{ id: f.sceneId, path: f.path, inputRevision: 1 }] })
  const build = (marks = {}) => ({
    scenes: frames.map((f, i) => scene(f, i)), layouts: [],
    references: [{ id: 'foto', name: 'Foto oficial', role: 'singer', path: frames[2]!.path }, { id: 'look', name: 'Look', role: 'singer', path: frames[3]!.path }],
    automation: { config: { presentation: 'show' }, references: [{ key: 'singer', title: 'Look · Daniel', prompt: 'Character sheet', dependencies: [], sourceIds: ['foto'], referenceId: 'look' }], imageReview: { scenes: marks } },
  }) as unknown as PreviewProject
  it('a conferência recebe as regras que a pessoa salvou', async () => {
    m.ai.mockReset().mockResolvedValue({ provider: 'Codex', data: { flags: [] } })
    const p = build()
    await createPreviewImageReviewer({}).scenes(p, p.scenes)
    expect(m.ai.mock.calls[0]![1].prompt).toContain('- proibido criar cantor fora do palco')
  })
  it('a câmera de show pedida não vira defeito, e a posição do mapa não vale na beira do palco', async () => {
    m.ai.mockReset().mockResolvedValue({ provider: 'Codex', data: { flags: [] } })
    let n = 0
    const layout = defaultStage(() => `m${++n}`, ['Daniel'], [{ name: 'Léo', instrument: 'Bateria' }]); addDetailCameras(layout, true)
    const p = build(), close = layout.cameras.find((c) => c.name.startsWith('Close · Daniel'))!.id
    const ask = async (angle: string) => {
      const scenes = [{ ...p.scenes[0]!, track: 'singer', layoutId: layout.id, cameraId: close, angle }] as unknown as PreviewProject['scenes']
      m.ai.mockClear(); await createPreviewImageReviewer({}).scenes({ ...p, layouts: [layout], scenes }, scenes)
      return m.ai.mock.calls[0]![1].prompt as string
    }
    expect(await ask('left')).toMatch(/posição pedida: Daniel a \d+%/)
    expect(await ask('crowd')).toMatch(/câmera de propósito do meio da plateia[^\n]*Isto foi pedido e não é defeito[^\n]*Daniel a \d+%/)
    const edge = await ask('edge'); expect(edge).toContain('câmera de propósito agachado na beira do palco'); expect(edge).not.toMatch(/Daniel a \d+%/)
  })
  it('repetida no clipe inteiro: primeiro refaz a segunda do par, depois a que voltou igual', async () => {
    m.ai.mockReset().mockResolvedValue({ provider: 'Codex', data: { flags: [] } })
    const reviewer = createPreviewImageReviewer({}), p = build()
    expect((await reviewer.scenes(p, [p.scenes[0]!])).map((f) => f.sceneId)).toEqual([])
    expect((await reviewer.scenes(p, [p.scenes[0]!, p.scenes[1]!])).map((f) => [f.sceneId, f.problem])).toEqual([['s2', 'framing']])
    const again = build({ s1: { state: 'sent' } })
    expect((await reviewer.scenes(again, [again.scenes[0]!])).map((f) => f.sceneId)).toEqual(['s1'])
  })
  it('compara a referência nova com a identidade oficial e devolve a chave dela', async () => {
    m.ai.mockReset().mockResolvedValue({ provider: 'Codex', data: { flags: [{ n: 1, problem: 'face', note: 'Outra pessoa', replace: '', with: '' }] } })
    const p = build()
    expect(await createPreviewImageReviewer({}).references(p, p.automation!.references)).toEqual([{ sceneId: 'singer', problem: 'face', note: 'Outra pessoa' }])
    const [, request] = m.ai.mock.calls[0]!
    expect(request.images).toEqual([frames[2]!.path, frames[3]!.path])
    expect(request.prompt).toContain('1. imagem 2: Look · Daniel\n   comparar com: imagem 1')
  })
  it('encaminha o provedor de IA escolhido no projeto na conferência de referências e cenas', async () => {
    m.ai.mockReset().mockResolvedValue({ provider: 'Antigravity', data: { flags: [] } })
    const p = { ...build(), aiProvider: 'antigravity' as const }
    const reviewer = createPreviewImageReviewer({})
    await reviewer.references(p, p.automation!.references)
    await reviewer.scenes(p, [p.scenes[0]!])
    expect(m.ai.mock.calls[0]![1].provider).toBe('antigravity')
    expect(m.ai.mock.calls[1]![1].provider).toBe('antigravity')
  })

  it('conferência de referências e cenas detecta cantor ou banda de costas para a plateia', async () => {
    m.ai.mockReset().mockResolvedValue({
      provider: 'Codex',
      data: { flags: [{ n: 1, problem: 'backs', note: 'Cantora e banda estão de costas para a plateia atrás deles.', replace: '', with: '' }] },
    })
    let k = 0
    const layout = defaultStage(() => `b${++k}`, ['Clara'], [{ name: 'Léo', instrument: 'Bateria' }])
    addDetailCameras(layout, true)
    const close = layout.cameras.find((c) => c.name.startsWith('Close · Clara'))!.id
    const base = build()
    const p = {
      ...base,
      layouts: [layout],
      scenes: [{ ...base.scenes[0]!, track: 'singer', layoutId: layout.id, cameraId: close, angle: 'left' }],
      automation: { ...base.automation!, config: { presentation: 'show', audience: true } },
    } as unknown as PreviewProject
    const reviewer = createPreviewImageReviewer({})

    const sceneFlags = await reviewer.scenes(p, p.scenes)
    expect(sceneFlags).toEqual([{ sceneId: 's1', problem: 'backs', note: 'Cantora e banda estão de costas para a plateia atrás deles.' }])
    const scenePrompt = m.ai.mock.calls[0]![1].prompt as string
    expect(scenePrompt).toContain('- backs:')
    expect(scenePrompt).toContain('PROIBIDO plateia, multidão ou arquibancadas atrás das costas deles')

    m.ai.mockClear()
    const refFlags = await reviewer.references(p, p.automation!.references)
    expect(refFlags).toEqual([{ sceneId: 'singer', problem: 'backs', note: 'Cantora e banda estão de costas para a plateia atrás deles.' }])
    expect(m.ai.mock.calls[0]![1].prompt as string).toContain('- backs:')
  })
})
