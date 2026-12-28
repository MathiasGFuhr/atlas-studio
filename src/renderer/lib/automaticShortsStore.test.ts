import { beforeEach, expect, it, vi } from 'vitest'
import { createEmptyTimeline } from '@shared/editor/timelineOps'

const editor = vi.hoisted(() => ({ directShorts: vi.fn(), makeShort: vi.fn(), discardShort: vi.fn(), approveShort: vi.fn() }))
vi.mock('./api', () => ({ getAtlasApi: () => ({ editor }) }))
import { createShortFromRange, readAutomaticShorts, resetAutomaticShorts } from './automaticShortsStore'

const timeline = createEmptyTimeline('16:9', 24)
const range = { start: 5, end: 25 }
const direction = { idea: 'Luz', hook: '', look: 'warm', shots: {}, outro: null }
const begin = vi.fn(async () => undefined)
const run = (extra: object = {}) => createShortFromRange({ projectId: 'p', timeline, range, begin, ...extra })

beforeEach(() => {
  vi.clearAllMocks()
  resetAutomaticShorts('p')
  editor.directShorts.mockResolvedValue({ shorts: [{ ...range, direction }], notice: null })
  editor.discardShort.mockResolvedValue(undefined)
  let made = 0
  editor.makeShort.mockImplementation(async () => ({ preview: { id: `v${++made}`, url: 'x' }, edit: { source: 'ai', shots: 9, revised: false, notice: null } }))
})

it('o trecho marcado entra no topo com prévia, sem apagar o que espera decisão', async () => {
  expect(await run()).toBe(true)
  expect(await run()).toBe(true)
  const { items, running } = readAutomaticShorts('p')
  expect(running).toBe(false)
  expect(items.map((item) => [item.key, item.status, item.preview?.id])).toEqual([['2', 'review', 'v2'], ['1', 'review', 'v1']])
  expect(editor.directShorts).toHaveBeenCalledWith(expect.objectContaining({ count: 1, range }))
})

it('refazer leva o pedido até a montagem e descarta a versão antiga só depois da nova', async () => {
  await run()
  editor.makeShort.mockImplementationOnce(async () => {
    expect(editor.discardShort).not.toHaveBeenCalled()
    return { preview: { id: 'nova', url: 'x' } }
  })
  expect(await run({ redo: readAutomaticShorts('p').items[0], notes: 'mais closes' })).toBe(true)
  expect(editor.makeShort).toHaveBeenLastCalledWith(expect.objectContaining({ notes: 'mais closes', direction }))
  expect(editor.discardShort).toHaveBeenCalledWith('v1')
  expect(readAutomaticShorts('p').items).toMatchObject([{ key: '1', status: 'review', preview: { id: 'nova' } }])
})

it('se refazer falha, a versão anterior continua para assistir', async () => {
  await run()
  editor.makeShort.mockRejectedValueOnce(new Error('Sem espaço em disco'))
  expect(await run({ redo: readAutomaticShorts('p').items[0] })).toBe(false)
  expect(readAutomaticShorts('p').items).toMatchObject([{ status: 'review', preview: { id: 'v1' }, error: 'Sem espaço em disco' }])
  expect(editor.discardShort).not.toHaveBeenCalled()
})
