import { describe, expect, it } from 'vitest'
import { buildEditorProposalInventory, buildEditorProposalPrompt, parseEditorProposalReply } from './NeuralEditorProposal'

const privateId = 'private-clip-id'
const clip = { id: privateId, trackId: 'private-track-id', assets: [{ path: 'C:/private/video.mp4' }],
  start: 1, inPoint: 0, outPoint: 3, role: 'media', fadeIn: 0, fadeOut: 0, scale: 1, opacity: 1, fit: 'cover' }
const timeline = { clips: [clip], tracks: [{ id: 'private-track-id', kind: 'video' }] }
const lock = { op: 'set_clip_lock', clipRef: 'C01', locked: true }
const encode = (editorActions: unknown) => JSON.stringify({ reply: 'Sugestão', editorActions })

describe('Propostas de IA sem execução', () => {
  it('projeta no máximo 120 clipes autorizados sem IDs internos ou caminhos no prompt', () => {
    const many = { ...timeline, clips: Array.from({ length: 150 }, (_, i) => ({ ...clip, id: privateId + i })) }
    const inventory = buildEditorProposalInventory(many)
    expect(inventory).toHaveLength(120)
    const prompt = buildEditorProposalPrompt('Bloquear primeiro clipe', inventory)
    expect(prompt).toContain('C01')
    expect(prompt).not.toContain(privateId)
    expect(prompt).not.toContain('private-track-id')
    expect(prompt).not.toContain('private/video.mp4')
  })
  it('não expõe clipes duplicados, travados, áudio ou faixa bloqueada', () => {
    for (const value of [
      { ...timeline, clips: [clip, clip] },
      { ...timeline, clips: [{ ...clip, locked: true }] },
      { ...timeline, tracks: [{ ...timeline.tracks[0], kind: 'audio' }] },
      { ...timeline, tracks: [{ ...timeline.tracks[0], locked: true }] },
    ]) expect(buildEditorProposalInventory(value)).toEqual([])
  })
  it('resolve a referência sintética localmente; valores tipados e revisão de elegibilidade', () => {
    const inventory = buildEditorProposalInventory(timeline)
    for (const editorAction of [lock,
      { op: 'set_fades', clipRef: 'C01', fadeIn: 1, fadeOut: 1 },
      { op: 'set_clip_visual', clipRef: 'C01', scale: 1.2, opacity: 0.8, fit: 'contain' }]) {
      const result = parseEditorProposalReply(encode([editorAction]), inventory, timeline)
      const { clipRef: _ref, ...action } = editorAction
      expect(result).toMatchObject({ skipped: 0, actions: [{ ...action, clipId: privateId }] })
    }
    expect(parseEditorProposalReply(encode([lock]), inventory, { ...timeline, clips: [{ ...clip, locked: true }] })).toBeNull()
  })
  it('rejeita integralmente campos extras, referências falsas, unlock, duplicidade, ação estrutural ou valores fora dos limites', () => {
    const inventory = buildEditorProposalInventory(timeline)
    const invalid = [
      { ...lock, locked: false }, { ...lock, clipRef: privateId }, { ...lock, clipId: privateId },
      { ...lock, clipRef: 'C02' }, { ...lock, reason: 'execute' },
      { op: 'set_fades', clipRef: 'C01', fadeIn: 2, fadeOut: 2 },
      { op: 'set_fades', clipRef: 'C01', fadeIn: '1', fadeOut: 1 },
      { op: 'set_clip_visual', clipRef: 'C01', scale: 1, opacity: 2, fit: 'cover' },
      { op: 'set_clip_visual', clipRef: 'C01', scale: 1, opacity: 1, fit: 'cover' },
      { op: 'move_clip', clipRef: 'C01', start: 5 }, { op: 'delete_clip', clipRef: 'C01' },
    ]
    for (const action of invalid) expect(parseEditorProposalReply(encode([action]), inventory, timeline)).toBeNull()
    expect(parseEditorProposalReply(encode([lock, lock]), inventory, timeline)).toBeNull()
    expect(parseEditorProposalReply(JSON.stringify({ reply: 'texto', editorActions: [], suggestions: [] }), inventory, timeline)).toBeNull()
    expect(parseEditorProposalReply('texto com JSON parcial ' + encode([lock]), inventory, timeline)).toBeNull()
    expect(parseEditorProposalReply(encode([]), inventory, timeline)?.actions).toEqual([])
  })
  const music = { bpm: 120, beats: [1.1, 1.5, 2, 2.5, 3, 3.9], downbeats: [2], sections: [{ start: 0, end: 10, label: 'Refrão' }] }
  it('dá à IA a parte da música e só as batidas onde o clipe pode ser cortado', () => {
    const [item] = buildEditorProposalInventory(timeline, music)
    expect(item).toMatchObject({ section: 'Refrão', beats: [1.5, 2, 2.5, 3] })
    expect(buildEditorProposalPrompt('deixa o refrão mais intenso', [item!], music)).toContain('"sections":[{"start":0,"end":10,"label":"Refrão"}]')
    expect(buildEditorProposalInventory({ ...timeline, clips: [{ ...clip, aiSlot: { mediaOrigin: 'frame_provisional' } }] }, music)[0]?.beats).toEqual([])
  })
  it('monta cor e cortes do mesmo clipe em um pacote, com o tempo exato da batida medida', () => {
    const inventory = buildEditorProposalInventory(timeline, music)
    const result = parseEditorProposalReply(encode([
      { op: 'cut_on_beat', clipRef: 'C01', cuts: [2.05, 2.96, 3.6], zoom: 1.2 },
      { op: 'set_color', clipRef: 'C01', contrast: 1.1, saturation: 1.15 },
    ]), inventory, timeline)!
    expect(result.skipped).toBe(0)
    expect(result.actions[0]).toEqual({ op: 'set_color_grade', clipId: privateId, colorGrade: { contrast: 1.1, saturation: 1.15 } })
    expect(result.actions.filter(a => a.op === 'split_clip').map(a => a.op === 'split_clip' && a.atTimeSec)).toEqual([3, 2])
  })
  it('deixa de fora o que não cabe, sem perder o resto; recusa corte fora da batida e trava de clipe cortado', () => {
    const inventory = buildEditorProposalInventory(timeline, music)
    const fades = { op: 'set_fades', clipRef: 'C01', fadeIn: 0.2, fadeOut: 0.2 }
    expect(parseEditorProposalReply(encode([fades, { op: 'cut_on_beat', clipRef: 'C01', cuts: [3.5], zoom: 1.2 }]), inventory, timeline))
      .toMatchObject({ skipped: 1, actions: [{ op: 'set_fades' }] })
    expect(parseEditorProposalReply(encode([lock, { op: 'cut_on_beat', clipRef: 'C01', cuts: [2], zoom: 1.2 }]), inventory, timeline)?.actions.some(a => a.op === 'set_clip_lock')).toBe(false)
    for (const cut of [{ cuts: [2], zoom: 3 }, { cuts: [], zoom: 1.2 }, { cuts: ['2'], zoom: 1.2 }])
      expect(parseEditorProposalReply(encode([fades, { op: 'cut_on_beat', clipRef: 'C01', ...cut }]), inventory, timeline)).toBeNull()
  })
})
