import { describe, expect, it } from 'vitest'
import { buildEditorProposalInventory, buildEditorProposalPrompt, parseEditorProposalReply } from './NeuralEditorProposal'

const privateId = 'private-clip-id'
const clip = { id: privateId, trackId: 'private-track-id', assets: [{ path: 'C:/private/video.mp4' }],
  start: 1, inPoint: 0, outPoint: 3, role: 'media', fadeIn: 0, fadeOut: 0, scale: 1, opacity: 1, fit: 'cover' }
const timeline = { clips: [clip], tracks: [{ id: 'private-track-id', kind: 'video' }] }
const lock = { op: 'set_clip_lock', clipRef: 'C01', locked: true }
const encode = (editorActions: unknown) => JSON.stringify({ reply: 'Sugestão', editorActions })

describe('Propostas de IA sem execução', () => {
  it('projeta no máximo 40 clipes autorizados sem IDs internos ou caminhos no prompt', () => {
    const many = { ...timeline, clips: Array.from({ length: 60 }, (_, i) => ({ ...clip, id: privateId + i })) }
    const inventory = buildEditorProposalInventory(many)
    expect(inventory).toHaveLength(40)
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
      expect(result?.actions[0]).toEqual({ action: { ...action, clipId: privateId }, label: 'Clipe 1' })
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
})
