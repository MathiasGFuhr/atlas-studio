import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import type { EditorAsset, EditorProject } from '../../../shared/editor/types'
import type { DirectorProposedExpansionScene } from '../../../shared/creativeEngine/cinematicExpansion'
import { runFfmpegResult } from '../audio/ffmpeg'
import { getEditorMusicalMap, groundEditorBrollProposals } from './editorMusicalMap'

const getTrack = vi.hoisted(() => vi.fn())
vi.mock('../../repositories/musicRepository', () => ({ musicRepository: { get: getTrack } }))

it('mede o master da timeline, projeta legendas e usa a entrada real da seção para corrigir um B-roll', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-master-timing-'))
  try {
    const masterPath = path.join(directory, 'master.wav')
    await runFfmpegResult(['-y', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=16', masterPath])
    getTrack.mockReturnValue({
      originalPath: masterPath,
      captions: [{ start: 6, end: 7.5, text: 'Entra a voz' }],
    })
    const project = {
      id: 'editor-master-trim', name: 'Show ao vivo', musicTrackId: 'm1', duration: 13,
      timeline: {
        fps: 24,
        tracks: [{ id: 'sfx', kind: 'audio', name: 'Efeitos' }, { id: 'master', kind: 'audio', name: 'Áudio master' }],
        clips: [
          { trackId: 'sfx', assetId: 'wrong', start: 0, inPoint: 0, outPoint: 13, volume: 1 },
          { trackId: 'master', assetId: 'wav', start: 1, inPoint: 2, outPoint: 14, volume: 1 },
        ],
        musicalCuts: [{ kind: 'section', timeSec: 0, label: 'Intro' }, { kind: 'section', timeSec: 7.5, label: 'Refrão' }],
      },
    } as EditorProject
    const assets = [
      { id: 'wrong', kind: 'audio', sourcePath: path.join(directory, 'outro.wav') },
      { id: 'wav', kind: 'audio', sourcePath: masterPath },
    ] as EditorAsset[]
    const timing = await getEditorMusicalMap(project, assets)
    expect(timing.measuredAudio).toBe(true)
    expect(timing.hasSectionMarkers).toBe(true)
    expect(timing.map.durationSec).toBeCloseTo(13, 2)
    expect(timing.captions).toEqual([{ start: 5, end: 6.5, text: 'Entra a voz' }])
    expect(timing.map.sections).toContainEqual(expect.objectContaining({ startSec: 7.5, label: 'Refrão' }))

    const scene = { musicalSection: 'Refrao', suggestedTimestampSec: 4 } as DirectorProposedExpansionScene
    expect(groundEditorBrollProposals([scene], timing)[0]?.suggestedTimestampSec).toBe(7.5)
    const reservation = { ...scene, placeholderClipId: 'ed-03' }
    expect(groundEditorBrollProposals([reservation], timing)).toEqual([reservation])
    expect(groundEditorBrollProposals([scene], { ...timing, hasSectionMarkers: false })).toEqual([scene])
  } finally {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})
