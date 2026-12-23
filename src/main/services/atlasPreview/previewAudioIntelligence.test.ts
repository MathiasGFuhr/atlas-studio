import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ root: '' }))
vi.mock('../../paths', () => ({ getUserDataPath: () => state.root }))

import { analyzePreviewAudioForAi, formatAudioIntelligenceForPrompt } from './previewAudioIntelligence'

function writeMono16kWav(filePath: string, samples: Float32Array, sampleRate = 16_000): void {
  const dataSize = samples.length * 2
  const buf = Buffer.alloc(44 + dataSize)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8, 'ascii')
  buf.write('fmt ', 12, 'ascii')
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20) // PCM
  buf.writeUInt16LE(1, 22) // mono
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36, 'ascii')
  buf.writeUInt32LE(dataSize, 40)
  for (let i = 0; i < samples.length; i += 1) {
    const v = Math.max(-1, Math.min(1, samples[i]!))
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2)
  }
  fs.writeFileSync(filePath, buf)
}

describe('Atlas Preview — análise acústica e espectral para Diretor IA', () => {
  beforeEach(() => {
    state.root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-audio-intel-test-'))
  })

  afterEach(() => {
    if (state.root && fs.existsSync(state.root)) fs.rmSync(state.root, { recursive: true, force: true })
  })

  it('detecta passagens instrumentais e destaque harmônico sustentado de violino/cordas diretamente do WAV e grava cache', async () => {
    const sr = 16_000
    const durationSec = 14
    const samples = new Float32Array(sr * durationSec)
    // 0..4s: silêncio quase total
    // 4..10s: som sustentado de violino/cordas (harmônicos em 880, 1760, 2640, 3520 Hz com vibrato suave de 5.5 Hz)
    for (let i = sr * 4; i < sr * 10; i += 1) {
      const t = i / sr
      const vib = 1 + 0.008 * Math.sin(2 * Math.PI * 5.5 * t)
      const f0 = 880 * vib
      samples[i] =
        0.28 * Math.sin(2 * Math.PI * f0 * t) +
        0.32 * Math.sin(2 * Math.PI * f0 * 2 * t) +
        0.22 * Math.sin(2 * Math.PI * f0 * 3 * t) +
        0.12 * Math.sin(2 * Math.PI * f0 * 4 * t)
    }
    // 10..14s: ruído percussivo / bateria + legenda vocal
    let seed = 1337
    for (let i = sr * 10; i < sr * 14; i += 1) {
      seed = (seed * 16807) % 2147483647
      const noise = (seed / 2147483647) * 2 - 1
      const beatEnv = (i % (sr / 4)) < 600 ? 0.65 : 0.05
      samples[i] = noise * beatEnv
    }

    const previewDir = path.join(state.root, 'preview-1')
    fs.mkdirSync(previewDir, { recursive: true })
    const wavPath = path.join(previewDir, 'master.wav')
    writeMono16kWav(wavPath, samples, sr)

    const captions = [{ start: 10, end: 14, text: 'Refrão cantado com bateria forte' }]
    const first = await analyzePreviewAudioForAi({
      previewDir,
      masterPath: wavPath,
      durationSec,
      captions,
    })

    expect(first.intelligence).not.toBeNull()
    expect(fs.existsSync(first.cachePath)).toBe(true)

    const intel = first.intelligence!
    expect(intel.instrumentalBreaks.some((b) => b.start <= 4 && b.end >= 10)).toBe(true)
    expect(intel.melodicStringHighlights.length).toBeGreaterThan(0)
    const top = intel.melodicStringHighlights[0]!
    expect(top.start).toBeGreaterThanOrEqual(4)
    expect(top.end).toBeLessThanOrEqual(10)
    expect(top.vocalActive).toBe(false)
    expect(top.peakScore).toBeGreaterThanOrEqual(60)

    const promptText = formatAudioIntelligenceForPrompt(intel, first.cachePath)
    expect(promptText).toContain('MELODIA SUSTENTADA / CORDAS / VIOLINO')
    expect(promptText).toContain('4.0s–10.0s')

    // Segunda leitura reutiliza o cache em disco exatamente igual
    const second = await analyzePreviewAudioForAi({
      previewDir,
      masterPath: wavPath,
      durationSec,
      captions,
    })
    expect(second.intelligence?.analyzedAt).toBe(intel.analyzedAt)
  })
})
