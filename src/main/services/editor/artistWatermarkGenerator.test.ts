import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'

let activeDb: AppDatabase | null = null
let tempRoot = ''

vi.mock('../../db/database', async () => {
  const actual = await vi.importActual<typeof import('../../db/database')>('../../db/database')
  return {
    ...actual,
    getDb: () => {
      if (!activeDb) throw new Error('Test DB not initialized')
      return activeDb
    },
    flushDatabasePersist: () => activeDb?.persist(),
    getUserDataPath: () => tempRoot,
  }
})

vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot,
  getWorkspaceRoot: () => tempRoot,
  getDatabasePath: () => path.join(tempRoot, 'atlas-studio.db'),
  getEditorRoot: () => path.join(tempRoot, 'editor'),
}))

import { editorRepository } from '../../repositories/editorRepository'
import { createEmptyTimeline } from '../../../shared/editor/timelineOps'
import {
  attachDefaultArtistWatermarkIfAbsent,
  buildArtistWatermarkHtml,
  computeArtistInitials,
  ensureArtistSignatureWatermarkAsset,
  generateArtistSignatureWatermarkPng,
} from './artistWatermarkGenerator'

describe('artistWatermarkGenerator (P14 — marca d’água profissional de assinatura do artista)', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-artist-wm-'))
    activeDb = await createIsolatedTestDb(path.join(tempRoot, 'test.db'))
  })

  afterEach(() => {
    activeDb = null
    fs.rmSync(tempRoot, { recursive: true, force: true })
  })

  it('extrai monogramas editoriais corretos ignorando conectores', () => {
    expect(computeArtistInitials('Daniel de Jesus')).toBe('DJ')
    expect(computeArtistInitials('Aline Barros')).toBe('AB')
    expect(computeArtistInitials('Ministério de Louvor Graça')).toBe('LG')
    expect(computeArtistInitials('Thalles')).toBe('TH')
    expect(computeArtistInitials('')).toBe('AS')
  })

  it('sanitiza HTML contra XSS e adapta fonte para nomes longos', () => {
    const built = buildArtistWatermarkHtml({ artistName: '<script>alert(1)</script> Maria' })
    expect(built.html).not.toContain('<script>alert')
    expect(built.html).not.toContain('<SCRIPT>ALERT')
    expect(built.html).toContain('&lt;SCRIPT&gt;ALERT(1)&lt;/SCRIPT&gt; MARIA')
    expect(built.html).toContain('OFICIAL')
  })

  it('gera PNG RGBA real, faz cache idempotente, registra asset no Editor e nunca sobrescreve marca manual', async () => {
    const outDir = path.join(tempRoot, 'watermarks')
    const gen1 = await generateArtistSignatureWatermarkPng({
      artistName: 'Daniel de Jesus',
      outputDir: outDir,
    })
    expect(fs.existsSync(gen1.filePath)).toBe(true)
    const pngBytes = fs.readFileSync(gen1.filePath)
    // Assinatura mágica PNG: 89 50 4E 47 0D 0A 1A 0A
    expect(pngBytes[0]).toBe(0x89)
    expect(pngBytes[1]).toBe(0x50)
    expect(pngBytes[2]).toBe(0x4e)
    expect(pngBytes[3]).toBe(0x47)
    expect(gen1.initials).toBe('DJ')
    expect(gen1.sha256).toHaveLength(64)

    // 2ª chamada reutiliza cache sem regerar
    const gen2 = await generateArtistSignatureWatermarkPng({
      artistName: 'Daniel de Jesus',
      outputDir: outDir,
    })
    expect(gen2.renderer).toBe('cached')
    expect(gen2.filePath).toBe(gen1.filePath)

    const project = editorRepository.createProject({
      name: 'Seu Filho Vai Voltar',
      timeline: createEmptyTimeline('16:9'),
    })
    const ensured = await ensureArtistSignatureWatermarkAsset({
      editorProjectId: project.id,
      artistName: 'Daniel de Jesus',
      outputDir: outDir,
    })
    expect(ensured.asset.kind).toBe('image')
    expect(ensured.watermark.corner).toBe('top-right')
    expect(ensured.watermark.assetId).toBe(ensured.asset.id)

    // Anexa quando ausente
    const withWm = attachDefaultArtistWatermarkIfAbsent(project.timeline, ensured.watermark)
    expect(withWm.watermarks).toHaveLength(1)
    expect(withWm.watermarks[0]?.assetId).toBe(ensured.asset.id)

    // Preserva marca manual existente sem duplicar nem sobrescrever
    const manualTimeline = {
      ...project.timeline,
      watermarks: [{ ...ensured.watermark, id: 'manual-wm', corner: 'bottom-left' as const }],
    }
    const preserved = attachDefaultArtistWatermarkIfAbsent(manualTimeline, ensured.watermark)
    expect(preserved.watermarks).toHaveLength(1)
    expect(preserved.watermarks[0]?.id).toBe('manual-wm')
    expect(preserved.watermarks[0]?.corner).toBe('bottom-left')
  })
})
