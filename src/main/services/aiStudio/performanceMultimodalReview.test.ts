import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runFfmpegResult } from '../audio/ffmpeg'
import { inspectPerformanceVideo } from './performanceVideoQc'
import {
  MULTIMODAL_CRITERIA_KEYS,
  createAgyPerformanceMultimodalReviewer,
  normalizePerformanceMultimodalReview,
  type PerformanceMultimodalReviewer,
} from './performanceMultimodalReview'

const criterion = (verdict: string, observation = 'ok', ts = [0.5, 2.5, 4.5]) => ({ verdict, inspectedTimestampsSec: ts, observation })

function rawReview(overrides: Record<string, unknown> = {}, segments = 3) {
  const criteria: Record<string, unknown> = Object.fromEntries(MULTIMODAL_CRITERIA_KEYS.map((k) => [k, criterion('pass')]))
  criteria.walkNaturalness = criterion('not_applicable')
  criteria.instrumentPerformance = criterion('not_applicable')
  Object.assign(criteria, overrides)
  return {
    inspectedFrameCount: 5,
    inspectedMotionSegments: [
      { startSec: 0, endSec: 1.2, observation: 'início' },
      { startSec: 2, endSec: 3.2, observation: 'meio' },
      { startSec: 3.6, endSec: 4.9, observation: 'fim' },
    ].slice(0, segments),
    criteria,
  }
}

describe('Revisão visual multimodal das performances (agente a ~1 quadro/s)', () => {
  it('nunca aprova sincronia labial com amostragem de 1 quadro/s e não inventa vereditos', () => {
    const vocal = normalizePerformanceMultimodalReview(
      rawReview({ teethAnatomy: { verdict: 'ótimo', inspectedTimestampsSec: [], observation: '' } }),
      { sceneKind: 'vocal' },
    )
    expect(vocal.assessment.voiceMouthSynchrony.verdict).toBe('needs_human_review')
    expect(vocal.assessment.labialArticulation.verdict).toBe('needs_human_review')
    // Veredito inválido não vira aprovação.
    expect(vocal.assessment.teethAnatomy.verdict).toBe('needs_human_review')
    expect(vocal.instrumentPerformance).toBeNull()

    // Falha grosseira visível (boca imóvel) continua reprovando.
    const gross = normalizePerformanceMultimodalReview(
      rawReview({ labialArticulation: criterion('fail_regenerate', 'boca imóvel em todos os quadros') }),
      { sceneKind: 'vocal' },
    )
    expect(gross.assessment.labialArticulation.verdict).toBe('fail_regenerate')

    const instrumental = normalizePerformanceMultimodalReview(
      rawReview({ instrumentPerformance: criterion('pass', 'mãos corretas') }),
      { sceneKind: 'instrumental' },
    )
    expect(instrumental.assessment.voiceMouthSynchrony.verdict).toBe('not_applicable')
    expect(instrumental.instrumentPerformance?.verdict).toBe('pass_with_observation')
    expect(instrumental.instrumentPerformance?.observation).toMatch(/rítmica/)
  })

  it('revisor real: copia vídeo e referências para staging dentro do projeto e limpa ao final', async () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-mm-review-'))
    try {
      const video = path.join(work, 'V01.mp4')
      const frame = path.join(work, 'frame.png')
      fs.writeFileSync(video, 'mp4')
      fs.writeFileSync(frame, 'png')
      let seen: { allowedProjectRoot?: string | null; inspectSubdirs?: string[]; prompt: string } | null = null
      let stagedFiles: string[] = []
      const reviewer = createAgyPerformanceMultimodalReviewer({
        initialize: async () => ({ authenticated: true, connected: true }) as never,
        runAiStudioStructuredStep: async (opts) => {
          seen = opts
          stagedFiles = fs.readdirSync(opts.inspectSubdirs![0]!)
          return rawReview()
        },
      })
      const out = await reviewer({
        videoPath: video,
        sceneId: 'V01',
        sceneNumber: 1,
        sceneKind: 'vocal',
        referenceImagePaths: [frame],
        workDir: work,
        durationSec: 5,
      })
      expect(out?.assessment.facialIdentityStartMidEnd.verdict).toBe('pass')
      expect(seen!.allowedProjectRoot).toBe(work)
      expect(seen!.inspectSubdirs![0]!.startsWith(work)).toBe(true)
      expect(stagedFiles.sort()).toEqual(['00_VIDEO_V01.mp4', '01_REF.png'])
      expect(seen!.prompt).toMatch(/1 quadro por segundo/)
      // Staging removido; originais preservados.
      expect(fs.readdirSync(work).filter((f) => f.startsWith('_mm_review_'))).toEqual([])
      expect(fs.existsSync(video) && fs.existsSync(frame)).toBe(true)

      const offline = createAgyPerformanceMultimodalReviewer({
        initialize: async () => ({ authenticated: false, connected: false }) as never,
        runAiStudioStructuredStep: async () => {
          throw new Error('não deveria chamar')
        },
      })
      expect(await offline({ videoPath: video, sceneId: 'V01', sceneNumber: 1, sceneKind: 'vocal', referenceImagePaths: [], workDir: work, durationSec: 5 })).toBeNull()
    } finally {
      fs.rmSync(work, { recursive: true, force: true })
    }
  })

  describe('integração com o QC técnico (motor real sobre fixture local)', () => {
    let dir = ''
    const base = { sceneNumber: 1, editStartSec: 10, editEndSec: 14, genStartSec: 9.5, genEndSec: 14.5, syncOffsetSec: 0.5 }
    beforeAll(async () => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-perf-mm-'))
      const ff = async (args: string[]) => {
        const res = await runFfmpegResult(['-hide_banner', '-loglevel', 'error', ...args], { timeoutMs: 120_000 })
        expect(res.code, res.stderr).toBe(0)
      }
      await ff(['-y', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=16000:duration=5', '-af', 'volume=0.6*abs(sin(2*PI*1.3*t)):eval=frame', path.join(dir, 'gen.wav')])
      await ff([
        '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=5', '-i', path.join(dir, 'gen.wav'),
        '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path.join(dir, 'moving.mp4'),
      ])
    }, 120_000)
    afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

    const run = (reviewer: PerformanceMultimodalReviewer | null) =>
      inspectPerformanceVideo({
        ...base,
        sceneId: 'V01',
        videoPath: path.join(dir, 'moving.mp4'),
        generationWavPath: path.join(dir, 'gen.wav'),
        framesOutputDir: dir,
        sceneKind: 'vocal',
        multimodalReviewer: reviewer,
      })
    const fromRaw = (raw: Record<string, unknown>): PerformanceMultimodalReviewer => async (input) =>
      normalizePerformanceMultimodalReview(raw, input)

    it('aprovação técnica + visual mantém sincronia labial como NÃO avaliada', async () => {
      const res = await run(fromRaw(rawReview()))
      expect(res.decision).toBe('approved_technical_and_visual')
      expect(res.multimodalReview.ran).toBe(true)
      expect(res.evaluatedCriteria).toContain('identidade facial (início/meio/fim)')
      expect(res.notEvaluatedCriteria).toEqual(expect.arrayContaining(['sincronia voz-boca', 'articulação labial']))
      expect(res.report.qualityClaimsPolicy.artisticQualityEstablished).toBe(false)
    }, 120_000)

    it('identidade descaracterizada no meio da cena reprova para regeneração', async () => {
      const res = await run(fromRaw(rawReview({ facialIdentityStartMidEnd: criterion('fail_regenerate', 'rosto diferente do artista aos 2,5 s') })))
      expect(res.decision).toBe('rejected_visual')
      expect(res.failingCodes).toContain('QUALITATIVE_FAIL_FACIALIDENTITYSTARTMIDEND')
    }, 120_000)

    it('evidência insuficiente do agente não reprova o vídeo nem aprova o visual', async () => {
      const res = await run(fromRaw(rawReview({}, 1)))
      expect(res.decision).toBe('approved_technical')
      expect(res.limitations.join(' ')).toMatch(/Revisão visual incompleta/)
      expect(res.notEvaluatedCriteria).toContain('identidade facial (início/meio/fim)')
    }, 120_000)

    it('revisor indisponível: aprovação apenas técnica, registrada como tal', async () => {
      const res = await run(async () => null)
      expect(res.decision).toBe('approved_technical')
      expect(res.multimodalReview.ran).toBe(false)
      expect(res.limitations.join(' ')).toMatch(/indisponível/)
    }, 120_000)
  })
})
