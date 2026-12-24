import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeEach, expect, it, vi } from 'vitest'
import type { EditorTimeline } from '../../../shared/editor/types'
import type { MusicSegment } from '../../../shared/musicAnalysis'

const mocks = vi.hoisted(() => ({ root: '', project: vi.fn(), assets: vi.fn(), track: vi.fn() }))
vi.mock('../../repositories/editorRepository', () => ({ editorRepository: { getProject: mocks.project, listAssets: mocks.assets } }))
vi.mock('../../repositories/musicRepository', () => ({ musicRepository: { get: mocks.track } }))
vi.mock('./editorMediaAlpha', () => ({ editorAssetDir: () => path.join(mocks.root, 'asset') }))
import { MusicIntelligenceDirectorService } from '../creativeEngine/MusicIntelligenceDirectorService'
import { runFfmpegResult } from '../audio/ffmpeg'
import { buildRichMusicalEditingMap } from '../../../shared/creativeEngine/mediaAndMusicIntelligence'
import { getEditorMusicGrid, sectionsFromCuts } from './editorMusicGrid'

mocks.root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-music-grid-'))
afterAll(() => fs.rmSync(mocks.root, { recursive: true, force: true }))

const song = path.join(mocks.root, 'musica.wav')
const cut = (start: number, end: number, section?: string) => ({ start, end, section }) as MusicSegment
const timeline = {
  tracks: [{ id: 'a', kind: 'audio', name: 'Áudio' }],
  clips: [{ trackId: 'a', assetId: 's', start: 0, inPoint: 0, outPoint: 40, volume: 1 }],
} as unknown as EditorTimeline

function writeWav(file: string, periodSec: number) {
  const rate = 44_100
  const data = Buffer.alloc(rate * 40 * 2)
  for (let n = 0; n * periodSec < 39; n += 1) {
    const at = Math.round((0.5 + n * periodSec) * rate)
    for (let i = 0; i < 4000 && at + i < rate * 40; i += 1) {
      data.writeInt16LE(Math.round(20000 * Math.exp(-i / 900) * Math.sin(i * (n % 4 ? 0.3 : 0.01))), (at + i) * 2)
    }
  }
  const head = Buffer.alloc(44)
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28)
  head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40)
  fs.writeFileSync(file, Buffer.concat([head, data]))
}

beforeEach(() => {
  mocks.project.mockReturnValue({ id: 'p', musicTrackId: 'm' })
  mocks.assets.mockReturnValue([{ id: 's', projectId: 'p', kind: 'audio', sourcePath: song }])
  mocks.track.mockReturnValue({ originalPath: song, cuts: [cut(0, 10, 'Verso 1'), cut(10, 40, 'Refrão')] })
})

it('mede o arquivo real, reaproveita o resultado salvo e refaz quando o áudio muda', async () => {
  writeWav(song, 0.6)
  const first = (await getEditorMusicGrid('p', timeline))!
  expect(first.assetId).toBe('s')
  expect(first.bpm).toBeCloseTo(100, 0)
  expect(first.beats.every((t) => Math.abs((t - 0.5) / 0.6 - Math.round((t - 0.5) / 0.6)) * 0.6 < 0.02)).toBe(true)
  expect(first.sections.map((s) => s.label)).toEqual(['Verso 1', 'Refrão'])

  const file = path.join(mocks.root, 'asset', 'beats.json')
  const written = fs.statSync(file).mtimeMs
  expect(await getEditorMusicGrid('p', timeline)).toEqual(first)
  expect(fs.statSync(file).mtimeMs).toBe(written)
  expect(fs.readdirSync(path.dirname(file))).toEqual(['beats.json'])

  writeWav(song, 0.5)
  fs.utimesSync(song, new Date(), new Date(Date.now() + 5000))
  expect((await getEditorMusicGrid('p', timeline))!.bpm).toBeCloseTo(120, 0)
})

it('a IA recebe tempos fortes sobre as batidas reais, com seções, energia, BPM e estilo intactos', async () => {
  writeWav(song, 0.6)
  const input = {
    audioPath: song, durationSec: 40, genreHint: 'balada',
    musicalCuts: [{ timeSec: 0, label: 'Verso', kind: 'section' }, { timeSec: 20, label: 'Refrão', kind: 'section' }],
  }
  const service = new MusicIntelligenceDirectorService()
  const { map, acoustic } = await service.analyzeAudioForDirection(input)
  const offBeat = (times: number[], first: number) => Math.max(...times.map((t) => Math.abs((t - first) / 0.6 - Math.round((t - first) / 0.6)) * 0.6))
  expect(map.downbeatTimesSec.length).toBeGreaterThan(12)
  expect(offBeat(map.downbeatTimesSec, 0.5)).toBeLessThan(0.02)
  const { downbeatTimesSec: _new, ...rest } = map
  const { downbeatTimesSec: _old, ...before } = buildRichMusicalEditingMap({ ...input, acoustic })
  expect(rest).toEqual(before)

  // Música aparada em 0,25 s e deslocada para 3 s: os tempos fortes acompanham.
  const moved = await service.analyzeAudioForDirection({ ...input, beatWindows: [{ inPointSec: 0.25, durationSec: 20, timelineStartSec: 3 }] })
  expect(offBeat(moved.map.downbeatTimesSec, 3.25)).toBeLessThan(0.02)
  expect(moved.map.downbeatTimesSec.at(-1)).toBeLessThanOrEqual(23)
})

it('sem batida clara a IA continua com o mapa anterior', async () => {
  const quiet = path.join(mocks.root, 'tom.wav')
  await runFfmpegResult(['-y', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=20', quiet])
  const input = { audioPath: quiet, durationSec: 20 }
  const { map, acoustic } = await new MusicIntelligenceDirectorService().analyzeAudioForDirection(input)
  expect(map).toEqual(buildRichMusicalEditingMap({ ...input, acoustic }))
})

it('sem áudio na timeline não há grade', async () => {
  expect(await getEditorMusicGrid('p', { tracks: [], clips: [] })).toBeNull()
})

it('junta cortes da mesma seção e não estima seções sem marcação', () => {
  expect(sectionsFromCuts([cut(5, 9, 'Verso'), cut(0, 5, 'Verso'), cut(9, 12, 'Refrão')])).toEqual([
    { start: 0, end: 9, label: 'Verso' }, { start: 9, end: 12, label: 'Refrão' },
  ])
  expect(sectionsFromCuts([cut(0, 5), cut(5, 9)])).toEqual([])
})
