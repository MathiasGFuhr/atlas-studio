import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { initDatabase } from '../../db/database'
import { createAgyPerformanceMultimodalReviewer } from './performanceMultimodalReview'

/**
 * Validação OPCIONAL com o agente Antigravity real sobre performances LTX reais já geradas no piloto.
 * Rodar com: ATLAS_REAL_MM_REVIEW=1 npx vitest run src/main/services/aiStudio/performanceMultimodalRealClip.test.ts
 */
const CLIP_DIR = 'C:\\Projetos\\AtlasStudio-Piloto\\project-barulho-que-ele-fez\\07_Videos'
const enabled = process.env.ATLAS_REAL_MM_REVIEW === '1' && fs.existsSync(CLIP_DIR)

describe.skipIf(!enabled)('Revisão multimodal real (Antigravity) sobre performances LTX reais', () => {
  it('avalia clipes reais sem aprovar sincronia labial e com evidência de início/meio/fim', async () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-mm-real-'))
    await initDatabase(path.join(work, 'db'))
    const reviewer = createAgyPerformanceMultimodalReviewer()
    const out: Record<string, unknown> = {}
    try {
      for (const clip of (process.env.ATLAS_REAL_MM_CLIPS || 'V03_lipsync_v1,V03_lipsync_v2').split(',')) {
        const res = await reviewer({
          videoPath: path.join(CLIP_DIR, `${clip}.mp4`),
          sceneId: clip,
          sceneNumber: 3,
          sceneKind: 'vocal',
          referenceImagePaths: [],
          workDir: work,
          durationSec: 10,
        })
        expect(res).not.toBeNull()
        expect(res!.assessment.voiceMouthSynchrony.verdict).not.toBe('pass')
        out[clip] = {
          frames: res!.assessment.inspectedFrameCount,
          segments: res!.assessment.inspectedMotionSegments.length,
          verdicts: Object.fromEntries(
            Object.entries(res!.assessment)
              .filter(([, v]) => v && typeof v === 'object' && 'verdict' in (v as object))
              .map(([k, v]) => [k, `${(v as { verdict: string }).verdict}: ${(v as { observation: string }).observation.slice(0, 140)}`]),
          ),
        }
      }
      fs.writeFileSync(path.join(os.tmpdir(), 'atlas-mm-real-result.json'), JSON.stringify(out, null, 2))
    } finally {
      fs.rmSync(work, { recursive: true, force: true })
    }
  }, 900_000)
})
