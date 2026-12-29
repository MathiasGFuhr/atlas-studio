import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDb, initDatabase } from '../../db/database'
import { channelRepository } from '../../repositories/channelRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { projectRepository } from '../../repositories/projectRepository'
import {
  buildCompilationEditorProject,
  clearCompilationTestTempState,
  createCompilation,
  deleteCompilation,
  generateCompilationThumbs,
  getCompilationWorkspace,
  importCompilationImage,
  scheduleCompilationInCalendar,
} from './CompilationService'
import { flowVideoQueueService } from '../flow/video/FlowVideoQueueService'
import * as releaseAi from '../production/releaseAi'
import { createOwnerStationGate, OWNER_STATION_DENIED_MESSAGE } from '../security/ownerStationGate'

// Minimal 1x1 PNG válido (67 bytes)
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
)

function createTempAudioAndImage(dir: string, index: number) {
  const audioPath = path.join(dir, `faixa-${index}.wav`)
  const imagePath = path.join(dir, `capa-${index}.png`)
  fs.writeFileSync(audioPath, Buffer.alloc(1024, index))
  fs.writeFileSync(imagePath, TINY_PNG)
  return { audioPath, imagePath }
}

function insertMusicTrack(input: {
  id: string
  projectId: string | null
  channelId: string
  name: string
  audioPath: string
  duration: number
}) {
  const now = new Date().toISOString()
  getDb()
    .prepare(
      `INSERT INTO music_tracks
        (id, project_id, channel_id, name, original_path, preview_path, duration, cut_mode, cuts_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'automatico', '[]', ?, ?)`,
    )
    .run(input.id, input.projectId, input.channelId, input.name, input.audioPath, input.audioPath, input.duration, now, now)
}

describe('CompilationService — fluxo real SQLite, Editor e Calendário', () => {
  let tempRoot: string

  beforeAll(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-compilations-test-'))
    await initDatabase(process.env.ATLAS_WORKSPACE_ROOT!)
  })

  beforeEach(() => {
    clearCompilationTestTempState()
    getDb().exec(
      'DELETE FROM music_compilations; DELETE FROM channel_videos; DELETE FROM music_tracks; DELETE FROM editor_assets; DELETE FROM editor_projects; DELETE FROM projects; DELETE FROM channels;',
    )
  })

  afterAll(() => {
    clearCompilationTestTempState()
    fs.rmSync(tempRoot, { recursive: true, force: true })
  })

  it('foca no Daniel de Jesus, puxa qualquer música cadastrada, alterna modo visual e monta projetos no Editor', async () => {
    const otherChannel = channelRepository.create({
      name: 'Outro Cantor',
      channelType: 'music',
      description: 'Outro canal',
    })
    const danielChannel = channelRepository.create({
      name: 'Daniel de Jesus',
      channelType: 'music',
      description: 'Canal oficial de louvor',
    })

    const mediaDir = path.join(tempRoot, 'media')
    fs.mkdirSync(mediaDir, { recursive: true })

    // 1 música para outro cantor (não deve entrar no workspace do Daniel)
    const otherMedia = createTempAudioAndImage(mediaDir, 99)
    insertMusicTrack({
      id: 'other-track-1',
      projectId: null,
      channelId: otherChannel.id,
      name: 'Música de Outro',
      audioPath: otherMedia.audioPath,
      duration: 200,
    })

    // 10 músicas cadastradas para Daniel de Jesus (em andamento / sem publicação)
    let firstImage = ''
    for (let i = 1; i <= 10; i += 1) {
      const proj = projectRepository.create({
        name: `Canção ${i}`,
        projectType: 'music',
        channelId: danielChannel.id,
      })
      const { audioPath, imagePath } = createTempAudioAndImage(mediaDir, i)
      if (i === 1) firstImage = imagePath
      insertMusicTrack({
        id: `daniel-track-${i}`,
        projectId: proj.id,
        channelId: danielChannel.id,
        name: `Canção ${i}`,
        audioPath,
        duration: 180 + i * 10,
      })
    }

    const ws1 = getCompilationWorkspace()
    expect(ws1.focusChannelId).toBe(danielChannel.id)
    expect(ws1.candidates).toHaveLength(10)
    expect(ws1.cadence.recommendedVisualMode).toBe('single_image')

    // 1ª coletânea: imagem única fixa
    const comp1 = createCompilation({
      count: 6,
      maxOverlapWithPrevious: 2,
      singleImagePath: firstImage,
    })
    expect(comp1.visualMode).toBe('single_image')
    expect(comp1.tracks).toHaveLength(6)
    expect(new Set(comp1.tracks.map((t) => t.trackId)).size).toBe(6)
    expect(comp1.description).toContain('00:00')

    // Montar projeto no Editor em modo imagem única
    const editor1 = await buildCompilationEditorProject(comp1.id)
    const project1 = editorRepository.getProject(editor1.editorProjectId)
    expect(project1).not.toBeNull()
    const videoClips1 = project1!.timeline.clips.filter((c) => c.role === 'media' && c.sourceDuration === null)
    const audioClips1 = project1!.timeline.clips.filter((c) => c.role === 'media' && c.sourceDuration !== null)
    const textClips1 = project1!.timeline.clips.filter((c) => c.role === 'text')
    expect(videoClips1).toHaveLength(1)
    expect(videoClips1[0]!.effects.map((e) => e.id)).toContain('cinema-drift')
    expect(audioClips1).toHaveLength(6)
    expect(textClips1).toHaveLength(6)

    // Importar thumb e agendar no Calendário
    const withThumb = importCompilationImage(comp1.id, { target: 'thumb', filePath: firstImage })
    expect(withThumb.selectedThumbPath).toBeTruthy()
    const scheduled = scheduleCompilationInCalendar(comp1.id, {
      scheduledDate: '2027-01-10',
      status: 'agendando',
    })
    expect(scheduled.status).toBe('scheduled')
    expect(scheduled.scheduledVideoId).toBeTruthy()
    const calendarVideo = channelRepository.getVideo(scheduled.scheduledVideoId!)
    expect(calendarVideo?.scheduledDate).toBe('2027-01-10')
    expect(calendarVideo?.channelId).toBe(danielChannel.id)

    // 2ª coletânea: alterna automaticamente para imagem por música e limita sobreposição <= 2
    const ws2 = getCompilationWorkspace()
    expect(ws2.cadence.recommendedVisualMode).toBe('per_track_image')

    const comp2 = createCompilation({
      count: 6,
      maxOverlapWithPrevious: 2,
      singleImagePath: firstImage,
    })
    expect(comp2.visualMode).toBe('per_track_image')
    expect(comp2.tracks).toHaveLength(6)
    const comp1Ids = new Set(comp1.tracks.map((t) => t.trackId))
    const overlap = comp2.tracks.filter((t) => comp1Ids.has(t.trackId)).length
    expect(overlap).toBeLessThanOrEqual(2)
    expect(comp2.tracks[0]!.trackId).not.toBe(comp1.tracks[0]!.trackId)

    // Montar projeto no Editor em modo imagem por música
    const editor2 = await buildCompilationEditorProject(comp2.id)
    const project2 = editorRepository.getProject(editor2.editorProjectId)
    const videoClips2 = project2!.timeline.clips.filter((c) => c.role === 'media' && c.sourceDuration === null)
    expect(videoClips2).toHaveLength(6)
    expect(videoClips2[0]!.transitionOut?.id).toBe('fade')

    // Remover coletânea não apaga músicas nem projetos
    expect(deleteCompilation(comp2.id)).toBe(true)
    expect(getCompilationWorkspace().compilations).toHaveLength(1)
  })

  it('envia todas as thumbs da coletânea direto ao Flow sem bloquear quando o letreiro repete o título', async () => {
    const mediaDir = path.join(tempRoot, 'media-thumbs')
    fs.mkdirSync(mediaDir, { recursive: true })
    const avatarPath = path.join(mediaDir, 'daniel-avatar.png')
    fs.writeFileSync(avatarPath, TINY_PNG)

    const danielChannel = channelRepository.create({
      name: 'Daniel de Jesus',
      channelType: 'music',
      description: 'Canal oficial de louvor',
      avatarPath,
    })

    for (let i = 1; i <= 5; i += 1) {
      const proj = projectRepository.create({
        name: `Louvor ${i}`,
        projectType: 'music',
        channelId: danielChannel.id,
      })
      const { audioPath } = createTempAudioAndImage(mediaDir, 200 + i)
      insertMusicTrack({
        id: `daniel-thumb-track-${i}`,
        projectId: proj.id,
        channelId: danielChannel.id,
        name: `Louvor ${i}`,
        audioPath,
        duration: 210,
      })
    }

    const comp = createCompilation({
      name: 'Louvores Para Acalmar a Alma',
      count: 5,
      maxOverlapWithPrevious: 2,
      singleImagePath: avatarPath,
    })

    const aiSpy = vi.spyOn(releaseAi, 'runReleaseAi').mockResolvedValueOnce({
      provider: 'Codex',
      data: {
        thumbnails: [
          {
            concept: 'Cena 1',
            lettering: 'LOUVORES DA ALMA',
            typography: 'bold serif',
            palette: 'warm gold',
            prompt: 'Warm portrait in concert hall',
          },
          {
            concept: 'Cena 2',
            lettering: 'ACALMAR A ALMA',
            typography: 'clean sans',
            palette: 'deep amber',
            prompt: 'Acoustic stage lighting',
          },
          {
            concept: 'Cena 3',
            lettering: 'UMA FRASE LONGA DEMAIS AQUI AGORA',
            typography: 'heavy display',
            palette: 'burnt sienna',
            prompt: 'Wide worship atmosphere',
          },
        ],
      },
    })
    const startSpy = vi.spyOn(flowVideoQueueService, 'startBatch').mockImplementationOnce(async (_batchId, options) => {
      for (const sceneId of options?.onlySceneIds ?? []) {
        getDb().prepare("UPDATE flow_video_scenes SET status = 'queued' WHERE id = ?").run(sceneId)
      }
      return null as never
    })

    try {
      const updated = await generateCompilationThumbs(
        comp.id,
        { confirmedPaidRun: true, uploadConsent: true },
        {},
      )
      expect(updated.releaseState.thumbArts).toHaveLength(3)
      expect(updated.releaseState.thumbArts.every((art) => art.status === 'queued')).toBe(true)
      expect(updated.releaseState.thumbArts.every((art) => Boolean(art.flowSceneId))).toBe(true)
      expect(startSpy).toHaveBeenCalledTimes(1)
      expect(startSpy.mock.calls[0]?.[1]?.onlySceneIds).toHaveLength(3)
    } finally {
      aiSpy.mockRestore()
      startSpy.mockRestore()
    }
  })

  it('mantém bloqueio estrito da estação autorizada (ownerStationGate) para outros PCs', async () => {
    const blockedGate = createOwnerStationGate({
      forceStrict: true,
      isPackaged: true,
      resolveMachineId: vi.fn(async () => 'different-user-machine-guid-1234'),
    })
    await expect(blockedGate.assertAllowed()).rejects.toThrow(OWNER_STATION_DENIED_MESSAGE)
  })
})
