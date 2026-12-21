import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import type { AppDatabase } from '../../db/database'
import type { NeuralCinematographyKnowledge } from '../../../shared/neural/cinematography'

const require = createRequire(import.meta.url)
const initSqlJs = require('sql.js') as typeof import('sql.js')

let activeDb: AppDatabase | null = null
vi.mock('../../db/database', () => ({
  getDb: () => {
    if (!activeDb) throw new Error('DB not initialized')
    return activeDb
  },
  requestDatabasePersistSoon: () => true,
}))

import {
  computeDHashFromGrayscale9x8,
  computeImageVisualFingerprint,
  hammingDistanceHex64,
  lookupVisualAnalysisCache,
  upsertVisualAnalysisCacheEntry,
} from './NeuralVisualFingerprint'

const SAMPLE_KNOWLEDGE: NeuralCinematographyKnowledge = {
  schemaVersion: 1,
  techniqueSummary: 'Plano médio traseiro em diagonal atrás do baterista acompanhando viradas de bateria.',
  observed: {
    framing: 'rear_diagonal',
    framingLabel: 'Plano médio traseiro em diagonal',
    cameraPosition: 'Atrás do baterista, diagonal esquerda olhando sobre os pratos',
    cameraHeight: 'high',
    cameraAngle: 'rear_three_quarter',
    composition: 'Pratos em primeiro plano desfocados, tronco e baquetas do baterista no terço direito, palco à frente',
    depthOfField: 'medium',
    subjectsAndActions: 'Baterista concentrado cravando pratos e caixa com movimento enérgico dos braços',
    artistAudienceInteraction: 'Palco aberto à frente com silhueta distante da plateia sob feixes de luz',
    lightingAndAtmosphere: 'Contraluz recortando ombros e pratos com névoa atmosférica suave',
    observedEnergy: 'high',
    emotionalTone: ['energetic', 'focused'],
    instrumentsVisible: ['drums', 'stage_lights'],
  },
  inferred: {
    musicalTriggers: ['drum_fill', 'buildup', 'instrumental'],
    energyRange: ['medium', 'high'],
    suggestedCameraMotion: 'Aproximação suave acompanhando a virada',
    suggestedDurationSec: { min: 2, max: 4, musicAdaptive: true },
    applicationLayer: 'layerB_comfy_instrumental',
    recommendedEngine: 'comfy_audio2',
    musicalGenres: ['all'],
    continuityConstraints: [
      'Manter o baterista, kit de bateria, cenário e iluminação oficiais do projeto atual.',
    ],
  },
}

describe('NeuralVisualFingerprint — SHA-256 + dHash perceptual + cache incremental local', () => {
  let tmpDir: string

  beforeEach(async () => {
    const SQL = await initSqlJs({ locateFile: () => require.resolve('sql.js/dist/sql-wasm.wasm') })
    const raw = new SQL.Database()
    activeDb = {
      exec: (sql: string) => raw.run(sql),
      prepare: (sql: string) => ({
        run: (...params: unknown[]) => raw.run(sql, params as never[]),
        get: (...params: unknown[]) => {
          const stmt = raw.prepare(sql)
          stmt.bind(params as never[])
          const row = stmt.step() ? (stmt.getAsObject() as Record<string, unknown>) : undefined
          stmt.free()
          return row
        },
        all: (...params: unknown[]) => {
          const stmt = raw.prepare(sql)
          stmt.bind(params as never[])
          const rows: Record<string, unknown>[] = []
          while (stmt.step()) rows.push(stmt.getAsObject() as Record<string, unknown>)
          stmt.free()
          return rows
        },
      }),
      persist: () => {},
    }
    activeDb.exec('CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);')
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-neural-fp-'))
  })

  afterEach(() => {
    activeDb = null
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('calcula dHash 64-bit determinístico e distância de Hamming exata', () => {
    const gradientA = new Uint8Array(72)
    const gradientB = new Uint8Array(72)
    for (let r = 0; r < 8; r += 1) {
      for (let c = 0; c < 9; c += 1) {
        gradientA[r * 9 + c] = c * 25
        gradientB[r * 9 + c] = c * 25
      }
    }
    // Altera apenas 1 transição de gradiente (1 bit de distância)
    gradientB[0] = 250
    const hashA = computeDHashFromGrayscale9x8(gradientA)
    const hashB = computeDHashFromGrayscale9x8(gradientB)
    expect(hashA).toBe('ffffffffffffffff')
    expect(hammingDistanceHex64(hashA, hashA)).toBe(0)
    expect(hammingDistanceHex64(hashA, hashB)).toBe(1)
  })

  it('detecta imagem idêntica por SHA-256 e imagem muito parecida por dHash perceptual no cache da conta', async () => {
    const fileA = path.join(tmpDir, 'drummer-a.bin')
    const fileCopy = path.join(tmpDir, 'drummer-copy.bin')
    const fileSimilar = path.join(tmpDir, 'drummer-similar.bin')
    const fileDifferent = path.join(tmpDir, 'crowd-different.bin')

    const base = Buffer.alloc(720)
    for (let i = 0; i < base.length; i += 1) {
      base[i] = Math.floor((i % 90) * 2.5)
    }
    const similar = Buffer.from(base)
    similar[0] = 250 // pequena diferença local
    const different = Buffer.alloc(720)
    for (let i = 0; i < different.length; i += 1) {
      different[i] = 255 - Math.floor((i % 90) * 2.5)
    }

    fs.writeFileSync(fileA, base)
    fs.writeFileSync(fileCopy, base)
    fs.writeFileSync(fileSimilar, similar)
    fs.writeFileSync(fileDifferent, different)

    const fpA = await computeImageVisualFingerprint(fileA, { skipFfmpeg: true })
    const fpCopy = await computeImageVisualFingerprint(fileCopy, { skipFfmpeg: true })
    const fpSimilar = await computeImageVisualFingerprint(fileSimilar, { skipFfmpeg: true })
    const fpDiff = await computeImageVisualFingerprint(fileDifferent, { skipFfmpeg: true })

    expect(fpA.sha256).toBe(fpCopy.sha256)
    expect(fpA.sha256).not.toBe(fpSimilar.sha256)

    upsertVisualAnalysisCacheEntry('user-1', {
      sha256: fpA.sha256,
      perceptualHash: fpA.perceptualHash,
      sourceFileName: fpA.fileName,
      analyzedAt: new Date().toISOString(),
      provider: 'codex',
      modelReportedTokens: 1200,
      title: 'Baterista diagonal traseira · ComfyUI',
      category: 'Banda',
      knowledge: SAMPLE_KNOWLEDGE,
    })

    // Cópia idêntica em outro nome de arquivo -> hit exato
    const hitCopy = lookupVisualAnalysisCache('user-1', fpCopy)
    expect(hitCopy.hit).toBe(true)
    expect(hitCopy.matchKind).toBe('exact_sha256')
    expect(hitCopy.similarityHamming).toBe(0)

    // Imagem muito parecida -> hit perceptual (0 tokens)
    const hitSim = lookupVisualAnalysisCache('user-1', fpSimilar)
    expect(hitSim.hit).toBe(true)
    expect(hitSim.similarityHamming).toBeLessThanOrEqual(8)

    // Forçando reanálise de similares: ignora match aproximado mas ainda respeita isolamento de conta
    const missForced = lookupVisualAnalysisCache('user-1', fpSimilar, { allowPerceptualMatch: false })
    expect(missForced.hit).toBe(false)

    // Outra conta não enxerga o cache de user-1
    const otherOwner = lookupVisualAnalysisCache('user-2', fpCopy)
    expect(otherOwner.hit).toBe(false)

    // Imagem completamente diferente -> miss
    const missDiff = lookupVisualAnalysisCache('user-1', fpDiff)
    expect(missDiff.hit).toBe(false)
  })
})
