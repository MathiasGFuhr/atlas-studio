import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiStudioRun, AiStudioSceneAssetRecord } from '../../../shared/aiStudio/types'
import type { MusicTrack } from '../../../shared/musicAnalysis'
import { musicRepository } from '../../repositories/musicRepository'
import { assertBoundLtxFiles, bindLtxSceneInputs, getRunMasterTrack, ltxFileSha256, readLtxWavInfo, resolveRenderedLtxInputs } from './ltxSceneInputBinding'

vi.mock('../../repositories/musicRepository', () => ({ musicRepository: { list: vi.fn() } }))
vi.mock('electron', () => ({ app: { isPackaged: false } }))

let dir: string
const run = { id: 'run-v1', projectId: 'project', trackId: 'chosen-track' } as AiStudioRun
const scene = { sceneNumber: 1, genStartSec: 0.123, genEndSec: 1.125, editStartSec: 0.55, editEndSec: 1, syncOffsetSec: 0.427 }

function writeWav(file: string, sample: (i: number) => number) {
  const sampleRate = 16000
  const samples = sampleRate * 2
  const buf = Buffer.alloc(44 + samples * 2)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(buf.length - 8, 4)
  buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < samples; i += 1) buf.writeInt16LE(sample(i), 44 + i * 2)
  fs.writeFileSync(file, buf)
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-bound-audio-'))
  const master = path.join(dir, 'master.wav')
  const newer = path.join(dir, 'newer.wav')
  writeWav(master, (i) => i % 2000)
  writeWav(newer, () => 550)
  vi.mocked(musicRepository.list).mockReturnValue([
    { id: 'newer', originalPath: newer },
    { id: run.trackId, originalPath: master },
  ] as MusicTrack[])
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

function frame(): AiStudioSceneAssetRecord {
  const localPath = path.join(dir, 'frame.png')
  fs.writeFileSync(localPath, 'initial frame bytes')
  return {
    id: 'frame-v1', runId: run.id, projectId: run.projectId, sceneId: 'V01', sceneNumber: 1,
    assetRole: 'frame_image', version: 1, localPath, sha256: ltxFileSha256(localPath),
  } as AiStudioSceneAssetRecord
}

describe('proveniência LTX de áudio e frame', () => {
  it('seleciona a faixa vinculada e recusa id inválido ou run legado ambíguo', () => {
    expect(getRunMasterTrack(run)?.id).toBe('chosen-track')
    expect(getRunMasterTrack({ ...run, trackId: 'ausente' })).toBeNull()
    expect(getRunMasterTrack({ ...run, trackId: null })).toBeNull()
  })

  it('corta em amostras sem fade, ignora WAV legado homônimo e detecta alteração após despacho', async () => {
    const legacyDir = path.join(dir, '01_Audio')
    fs.mkdirSync(legacyDir)
    writeWav(path.join(legacyDir, '01_scene_01_gen.wav'), () => -100)
    const chosenFrame = frame()
    const input = { run, scene, rootDir: dir, sceneId: 'V01', frame: chosenFrame }
    const first = await bindLtxSceneInputs(input)
    expect(first).toMatchObject({ audioDurationSec: 1.002, sampleRate: 16000, channels: 1, trackId: 'chosen-track' })
    expect(readLtxWavInfo(first.audioPath).samples).toBe(16032)
    const take = {
      sourceOrigins: [{ role: 'generation_audio_wav', localPath: first.audioPath }, { role: 'initial_frame', localPath: chosenFrame.localPath }],
    } as AiStudioSceneAssetRecord
    expect(resolveRenderedLtxInputs(take, scene, path.join(dir, 'master.wav'))?.audioSha256).toBe(first.audioSha256)
    expect(resolveRenderedLtxInputs(take, scene, path.join(dir, 'newer.wav'))).toBeNull()
    expect((await bindLtxSceneInputs(input)).audioPath).toBe(first.audioPath)
    fs.writeFileSync(first.audioPath, fs.readFileSync(path.join(dir, 'newer.wav')))
    expect(() => assertBoundLtxFiles(first, chosenFrame.localPath, first.audioPath)).toThrow('LTX_INPUT_CHANGED')
    const repaired = await bindLtxSceneInputs(input)
    expect(repaired.audioSha256).toBe(first.audioSha256)
    writeWav(path.join(dir, 'master.wav'), (i) => -(i % 1500))
    const afterMasterChange = await bindLtxSceneInputs(input)
    expect(afterMasterChange.audioPath).not.toBe(first.audioPath)
    expect(afterMasterChange.audioSha256).not.toBe(first.audioSha256)
  })

  it('recusa janela ou frame de outra cena antes de preparar arquivos', async () => {
    const chosenFrame = frame()
    const input = { run, scene, rootDir: dir, sceneId: 'V01', frame: chosenFrame }
    await expect(bindLtxSceneInputs({ ...input, frame: { ...chosenFrame, sceneId: 'V02' } })).rejects.toThrow('LTX_FRAME_NOT_BOUND')
    await expect(bindLtxSceneInputs({ ...input, scene: { ...scene, syncOffsetSec: 0 } })).rejects.toThrow('LTX_SCENE_WINDOW_INVALID')
    fs.writeFileSync(chosenFrame.localPath, 'changed')
    await expect(bindLtxSceneInputs(input)).rejects.toThrow('LTX_FRAME_CHANGED')
    expect(fs.existsSync(path.join(dir, '01_Audio'))).toBe(false)
  })

  it('aceita frame preservado de cena B-roll reclassificada (previousMisclassifiedSceneId) e continua recusando IDs de outras cenas', async () => {
    const chosenFrame = { ...frame(), sceneId: 'B02', sceneNumber: 2 }
    const reclassifiedScene = {
      ...scene,
      sceneNumber: 2,
      attributes: { sceneId: 'I04', previousMisclassifiedSceneId: 'B02' },
    }
    const bound = await bindLtxSceneInputs({
      run,
      scene: reclassifiedScene,
      rootDir: dir,
      sceneId: 'I04',
      frame: chosenFrame,
    })
    expect(bound.sceneId).toBe('I04')
    expect(bound.sceneNumber).toBe(2)
    expect(bound.frameAssetId).toBe(chosenFrame.id)
    expect(bound.frameSha256).toBe(chosenFrame.sha256)

    await expect(
      bindLtxSceneInputs({
        run,
        scene: reclassifiedScene,
        rootDir: dir,
        sceneId: 'I04',
        frame: { ...chosenFrame, sceneId: 'B03' },
      }),
    ).rejects.toThrow('LTX_FRAME_NOT_BOUND')
  })

  it('aceita frame aprovado cuja cena foi reclassificada de B-roll para performance (previousMisclassifiedSceneId -> I02)', async () => {
    const reclassifiedFrame = { ...frame(), sceneId: 'B02' }
    const binding = await bindLtxSceneInputs({
      run,
      rootDir: dir,
      scene: { ...scene, attributes: { sceneId: 'I02', previousMisclassifiedSceneId: 'B02' } },
      sceneId: 'I02',
      frame: reclassifiedFrame,
    })
    expect(binding.sceneId).toBe('I02')
    expect(binding.frameAssetId).toBe(reclassifiedFrame.id)
    expect(binding.frameSha256).toBe(reclassifiedFrame.sha256)

    // Continua recusando frame de outra cena mesmo quando a cena atual tem previousMisclassifiedSceneId
    await expect(
      bindLtxSceneInputs({
        run,
        rootDir: dir,
        scene: { ...scene, attributes: { sceneId: 'I02', previousMisclassifiedSceneId: 'B02' } },
        sceneId: 'I02',
        frame: { ...reclassifiedFrame, sceneId: 'B09' },
      }),
    ).rejects.toThrow('LTX_FRAME_NOT_BOUND')
  })
})
