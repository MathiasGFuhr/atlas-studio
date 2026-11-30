/**
 * Regressão com ÁUDIO REAL (opt-in). Não roda na suíte padrão.
 *
 *   ATLAS_REAL_AUDIO_FILE=<wav> ATLAS_REAL_AUDIO_LYRICS=<txt> [ATLAS_REAL_AUDIO_EXPECT_VOCAL_ENTRY_SEC=16]
 *   ATLAS_REAL_AUDIO_REPORT=<json> npx vitest run src/main/services/aiStudio/musicRealAudioRegression.test.ts
 *
 * Usa Faster Whisper local + separação de fontes real (Demucs quando instalado; DSP caso contrário).
 * O áudio é copiado para um diretório temporário: o arquivo original nunca é modificado.
 * O valor esperado de entrada vocal é usado SOMENTE como referência de verificação, nunca injetado no pipeline.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { runRobustMusicTranscriptionAndAlignment } from './MusicAnalysisPipelineService'
import { resolveMusicVocalEntrySec } from '../../../shared/aiStudio/musicQualityControl'
import { inspectTrackMasterFirst } from '../../../shared/aiStudio/masterAudioInspector'
import { planNaturalMusicCuts } from '../../../shared/aiStudio/cutPlanner'

const audioFile = process.env.ATLAS_REAL_AUDIO_FILE?.trim()
const lyricsFile = process.env.ATLAS_REAL_AUDIO_LYRICS?.trim()
const expectedEntry = Number(process.env.ATLAS_REAL_AUDIO_EXPECT_VOCAL_ENTRY_SEC ?? '')

function sha256(p: string) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')
}

function wavDurationSec(p: string): number {
  const buf = fs.readFileSync(p)
  let off = 12
  let byteRate = 0
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4)
    const size = buf.readUInt32LE(off + 4)
    if (id === 'fmt ') byteRate = buf.readUInt32LE(off + 16)
    if (id === 'data' && byteRate > 0) return size / byteRate
    off += 8 + size + (size % 2)
  }
  throw new Error('WAV sem chunk data')
}

describe.runIf(Boolean(audioFile && lyricsFile))('Regressão com áudio real — análise musical', () => {
  it(
    'detecta a entrada vocal pelo áudio (não pela legenda), cobre a letra e classifica os cortes',
    async () => {
      const work = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-real-audio-'))
      const audio = path.join(work, 'master.wav')
      fs.copyFileSync(audioFile!, audio)
      const originalHash = sha256(audioFile!)
      const durationSec = wavDurationSec(audio)
      const captionsDir = path.join(work, 'captions')
      fs.mkdirSync(captionsDir, { recursive: true })

      const result = await runRobustMusicTranscriptionAndAlignment({
        projectId: 'real-audio-regression',
        trackId: 'real-audio-regression',
        audioPath: audio,
        masterDurationSec: durationSec,
        officialLyrics: fs.readFileSync(lyricsFile!, 'utf8'),
        language: 'pt',
        captionsDir,
        workspaceRootDir: work,
      })

      const entry = resolveMusicVocalEntrySec({
        acousticVocalRegions: result.acousticVocalRegions,
        captions: result.alignment.captions.length > 0 ? result.alignment.captions : result.cues,
      })
      // Plano de cortes pela MESMA rota de produção (preview_cut_plan): master + legendas + regiões acústicas.
      const master = inspectTrackMasterFirst({ originalPath: audio, previewPath: audio, dbDurationSec: durationSec })
      const finalCaptions = result.alignment.captions.length > 0 ? result.alignment.captions : result.cues
      const plan = planNaturalMusicCuts({
        analysis: master.analysis,
        masterDurationSec: durationSec,
        captions: finalCaptions,
        acousticVocalRegions: result.acousticVocalRegions,
        samples: master.samples,
      })
      const cuts = plan.cuts.map((c) => ({
        scene: c.sceneNumber,
        start: c.editStartSec,
        end: c.editEndSec,
        intervalClass: c.intervalClass,
        requiresLipSync: c.requiresLipSync,
        engine: c.recommendedVideoEngine ?? null,
        acousticVocalScore: c.acousticVocalScore ?? null,
      }))
      // Cortes classificados como não-vocais que contêm legenda (canto reconhecido) = erro de classificação.
      const misclassified = cuts.filter(
        (c) =>
          !c.requiresLipSync &&
          finalCaptions.some((cap) => Math.min(cap.end, c.end) - Math.max(cap.start, c.start) >= 1.5),
      )
      const report = {
        cutPlan: { vocalCutCount: plan.vocalCutCount, instrumentalOrSupportCutCount: plan.instrumentalOrSupportCutCount, coverageGapSec: plan.coverageGapSec, cuts, misclassified },
        durationSec,
        modelUsed: result.modelUsed,
        vocalSeparationMode: result.vocalSeparationMode,
        retryAttemptsExecuted: result.retryAttemptsExecuted,
        firstCaptionSec: result.cues[0]?.start ?? null,
        firstAlignedCaptionSec: result.alignment.captions[0]?.start ?? null,
        vocalEntry: entry,
        acousticVocalRegions: result.acousticVocalRegions.slice(0, 12),
        qc: {
          passed: result.qualityReport.passed,
          summary: result.qualityReport.summary,
          lyricsCoverageRatio: result.qualityReport.lyricsCoverageRatio,
          unmatchedLinesCount: result.qualityReport.unmatchedLinesCount,
          uncaptionedVocalWindows: result.qualityReport.uncaptionedVocalWindows,
        },
        captionsCount: result.alignment.captions.length,
        captions: result.alignment.captions.slice(0, 40),
        srtLength: result.srtContent.length,
      }
      if (process.env.ATLAS_REAL_AUDIO_REPORT) {
        fs.writeFileSync(process.env.ATLAS_REAL_AUDIO_REPORT, JSON.stringify(report, null, 2), 'utf8')
      }

      expect(sha256(audioFile!)).toBe(originalHash)
      expect(result.acousticVocalRegions.length).toBeGreaterThan(0)
      expect(result.srtContent.length).toBeGreaterThan(0)
      expect(misclassified).toEqual([])
      expect(plan.cuts.length).toBeGreaterThan(0)
      if (Number.isFinite(expectedEntry) && expectedEntry > 0) {
        expect(entry.entrySec).not.toBeNull()
        expect(Math.abs((entry.entrySec ?? 0) - expectedEntry)).toBeLessThanOrEqual(2.0)
      }
    },
    60 * 60 * 1000,
  )
})
