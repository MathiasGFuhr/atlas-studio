import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { describe, expect, it } from 'vitest'
import type { EditorAsset } from '../../../shared/editor/types'
import { alignEditorVideosToMusic, candidateSegmentAudioDirs, refineStartWithSegmentAudio, resolveVideoAudioSync } from './editorAudioAlign'
import { runFfmpegResult } from '../audio/ffmpeg'

describe('candidateSegmentAudioDirs', () => {
  it('inclui pasta da música, lipsync do vídeo e pasta pai do projeto', () => {
    const dirs = candidateSegmentAudioDirs({
      musicAsset: { sourcePath: 'D:/musica/faixa.wav' },
      videoAssets: [{ sourcePath: 'D:/projeto/lipsync/3.mp4' }],
    })
    const normalized = dirs.map((dir) => dir.replace(/\\/g, '/').toLowerCase())
    expect(normalized).toContain(path.resolve('D:/musica').replace(/\\/g, '/').toLowerCase())
    expect(normalized).toContain(path.resolve('D:/projeto/lipsync').replace(/\\/g, '/').toLowerCase())
    expect(normalized).toContain(path.resolve('D:/projeto').replace(/\\/g, '/').toLowerCase())
  })
})

function wav(file: string, samples: Int16Array, rate = 4000) {
  const b = Buffer.alloc(44 + samples.length * 2)
  b.write('RIFF'); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28)
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34)
  b.write('data', 36); b.writeUInt32LE(samples.length * 2, 40)
  samples.forEach((sample, i) => b.writeInt16LE(sample, 44 + i * 2))
  fs.writeFileSync(file, b)
}

function fixtureSong(seconds: number) {
  const out = new Int16Array(4000 * seconds)
  let seed = 412589
  for (let i = 0; i < out.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0
    const t = i / 4000
    out[i] = Math.round((seed / 0xffffffff - 0.5) * 30000 * (0.15 + 0.85 * Math.abs(Math.sin(t * 2.1) * Math.sin(t * 0.7 + 1))))
  }
  return out
}

describe('sincronização de mídia com áudio decodificado pelo FFmpeg', () => {
  it('usa o master vinculado e não estende clipes quando a seleção pula uma cena', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-align-test-'))
    try {
      const song = fixtureSong(12)
      const master = path.join(dir, 'master.wav')
      const other = path.join(dir, 'intro.wav')
      wav(master, song)
      wav(other, song.slice(0, 4000))
      for (let index = 0; index < 3; index++) wav(path.join(dir, `${index + 1}.wav`), song.slice(index * 8000, (index + 1) * 8000))
      const asset = (id: string, kind: 'video' | 'audio', file: string, duration: number) =>
        ({ id, kind, name: path.basename(file), sourcePath: file, duration, origin: kind === 'video' ? 'lipsync' : 'file', hasAudio: kind === 'audio' } as EditorAsset)
      const result = await alignEditorVideosToMusic({
        assets: [asset('intro', 'audio', other, 1), asset('master', 'audio', master, 12),
          asset('v1', 'video', path.join(dir, '1.mp4'), 3), asset('v3', 'video', path.join(dir, '3.mp4'), 3)],
        videoAssetIds: ['v1', 'v3'], timelineAudioAssetIds: ['intro', 'master'], preferredMusicAssetId: 'master',
      })
      expect(result.musicAssetId).toBe('master')
      expect(result.skipped).toEqual([])
      expect(result.placements.map(p => p.assetId)).toEqual(['v1', 'v3'])
      expect(result.placements[0].start).toBeCloseTo(0, 2)
      expect(result.placements[0].duration).toBeCloseTo(2, 2)
      expect(result.placements[1].start).toBeCloseTo(4, 2)
      expect(result.placements[1].duration).toBeCloseTo(2, 2)
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  }, 30000)

  it('corrige a posição de uma versão pelo histórico do job mesmo quando o corte cadastrado aponta para outro trecho', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-align-history-'))
    try {
      const song = fixtureSong(16)
      const master = path.join(dir, 'master.wav'), exact = path.join(dir, 'actual-job.wav')
      wav(master, song)
      wav(exact, song.slice(7 * 4000, 9 * 4000))
      wav(path.join(dir, '5.wav'), song.slice(0, 8000))
      const audio = { id:'master', kind:'audio', name:'master.wav', sourcePath: master, duration: 16 } as EditorAsset
      const video = { id:'v', kind:'video', name:'5 1.mp4', sourcePath:path.join(dir,'5 1.mp4'), duration:2, origin:'lipsync', hasAudio:false } as EditorAsset
      const result = await alignEditorVideosToMusic({
        assets:[audio, video], videoAssetIds:['v'], timelineAudioAssetIds:['master'], preferredMusicAssetId:'master',
        cuts:[{id:'old',label:'Trecho 5',start:0,end:2,source:'manual'}],
        jobSources:{v:{sceneNumber:5,audioPath:exact}},
      })
      expect(result.skipped).toEqual([])
      expect(result.placements[0]).toMatchObject({assetId:'v',sceneNumber:5,needlePath:exact})
      expect(result.placements[0]?.start).toBeCloseTo(7,2)
      expect(result.placements[0]?.duration).toBeCloseTo(2,2)
    } finally { fs.rmSync(dir, { recursive:true,force:true }) }
  }, 30000)

  it('não reposiciona quando nem o corte nem o histórico foram comprovados pelo áudio', async () => {
    const calls: Array<number | undefined> = []
    const found = await resolveVideoAudioSync({ musicPath:'master.wav', sourcePaths:['job.wav'], approxStart:22, cutDuration:4 }, async input => {
      calls.push(input.approxStart)
      return null
    })
    expect(found).toBeNull()
    expect(calls).toEqual([22, undefined])
  })

  it('confirma o ponto do arquivo efetivamente enviado ao LipSync', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-align-exact-'))
    try {
      const song = fixtureSong(12)
      const master = path.join(dir, 'master.wav'), segment = path.join(dir, 'audio-edicao-escolhido.wav')
      wav(master, song)
      wav(segment, song.slice(3.37 * 4000, 5.37 * 4000))
      const aligned = await refineStartWithSegmentAudio({ musicPath: master, segmentAudioPath: segment, approxStart: 3.9 })
      expect(aligned?.start).toBeCloseTo(3.37, 2)
      expect(aligned?.duration).toBeCloseTo(2, 3)
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  }, 30000)

  it('sincroniza qualquer vídeo MP4 externo reencodado em AAC com EQ e reverb (estilo Dreamina/Kling)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-align-any-video-'))
    try {
      const rate = 8000
      const totalSec = 36
      const song = new Int16Array(rate * totalSec)
      for (let i = 0; i < song.length; i++) {
        const t = i / rate
        const beat = Math.exp(-((t % 0.5) * 8))
        const bass = Math.sin(2 * Math.PI * (110 + 40 * Math.floor((t / 3) % 4)) * t)
        const vocal = Math.sin(2 * Math.PI * (420 + 220 * Math.sin(t * 0.9) + 90 * Math.cos(t * 2.3)) * t)
        const shimmer = Math.sin(2 * Math.PI * (1600 + 500 * Math.sin(t * 1.5)) * t)
        song[i] = Math.round((bass * 0.4 * beat + vocal * 0.4 * (0.3 + 0.7 * Math.abs(Math.sin(t * 1.3))) + shimmer * 0.15 * beat) * 22000)
      }
      const master = path.join(dir, 'The Rest of the Road.wav')
      wav(master, song, rate)

      // Gera um MP4 real reencodado em AAC 64k (44.1 kHz) com EQ, eco leve e inversão de fase a partir de 14.35s
      const dreaminaMp4 = path.join(dir, 'dreamina-2026-12-21-624.mp4')
      await runFfmpegResult(
        [
          '-y',
          '-f', 'lavfi', '-i', 'color=c=black:s=160x90:r=24:d=9',
          '-ss', '14.35', '-t', '9', '-i', master,
          '-af', 'aresample=44100,highpass=f=180,lowpass=f=3200,aecho=0.8:0.88:35:0.25,pan=mono|c0=-1*c0',
          '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-ar', '44100', '-b:a', '64k', '-shortest',
          dreaminaMp4,
        ],
        { timeoutMs: 30_000 },
      )

      const result = await alignEditorVideosToMusic({
        assets: [
          { id: 'master', kind: 'audio', name: 'The Rest of the Road.wav', sourcePath: master, duration: totalSec, origin: 'file', hasAudio: true } as EditorAsset,
          { id: 'v-ext', kind: 'video', name: 'dreamina-2026-12-21-624.mp4', sourcePath: dreaminaMp4, duration: 9, origin: 'file', hasAudio: true } as EditorAsset,
        ],
        videoAssetIds: ['v-ext'],
        timelineAudioAssetIds: ['master'],
        preferredMusicAssetId: 'master',
      })
      expect(result.skipped).toEqual([])
      expect(result.placements).toHaveLength(1)
      expect(result.placements[0]?.assetId).toBe('v-ext')
      // Precisão de estúdio (< 15 ms = menos de meio quadro a 30 fps) mesmo com AAC 64k + EQ + eco 35ms + fase invertida!
      expect(Math.abs((result.placements[0]?.start ?? 0) - 14.35)).toBeLessThan(0.015)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }, 30000)

  it('corrige offset interno entre stream de vídeo e áudio (+80 ms no container MP4) com erro < 10 ms', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-align-mp4-offset-'))
    try {
      const rate = 8000
      const totalSec = 28
      const song = new Int16Array(rate * totalSec)
      for (let i = 0; i < song.length; i++) {
        const t = i / rate
        const beat = Math.exp(-((t % 0.5) * 12))
        const bass = Math.sin(2 * Math.PI * (115 + 35 * Math.floor((t / 2.5) % 4)) * t)
        const melody = Math.sin(2 * Math.PI * (450 + 210 * Math.sin(t * 1.1)) * t)
        song[i] = Math.round((bass * 0.45 * beat + melody * 0.4) * 22000)
      }
      const master = path.join(dir, 'master.wav')
      wav(master, song, rate)

      // Vídeo começa em t=0 correspondendo a 10.350s do master; stream de áudio tem +80ms de offset no MP4 (toca 10.430s)
      const delayedMp4 = path.join(dir, 'dreamina-delayed-audio.mp4')
      await runFfmpegResult(
        [
          '-y',
          '-f', 'lavfi', '-i', 'color=c=black:s=160x90:r=24:d=6',
          '-itsoffset', '0.080', '-ss', '10.430', '-t', '5.92', '-i', master,
          '-map', '0:v', '-map', '1:a',
          '-af', 'aresample=44100',
          '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-ar', '44100', '-b:a', '128k',
          delayedMp4,
        ],
        { timeoutMs: 30_000 },
      )

      const result = await alignEditorVideosToMusic({
        assets: [
          { id: 'master', kind: 'audio', name: 'master.wav', sourcePath: master, duration: totalSec, origin: 'file', hasAudio: true } as EditorAsset,
          { id: 'v-del', kind: 'video', name: 'dreamina-delayed-audio.mp4', sourcePath: delayedMp4, duration: 6, origin: 'file', hasAudio: true } as EditorAsset,
        ],
        videoAssetIds: ['v-del'],
        timelineAudioAssetIds: ['master'],
        preferredMusicAssetId: 'master',
      })
      expect(result.skipped).toEqual([])
      expect(result.placements).toHaveLength(1)
      expect(Math.abs((result.placements[0]?.start ?? 0) - 10.35)).toBeLessThan(0.01)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }, 30000)
})
