import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LIPSYNC_QC_ACTIVE_PROFILE, type LipSyncQcEvaluation, type LipSyncWorkerOutput } from '../../../shared/aiStudio/lipSyncQc'
import { LipSyncQcQueue, type LipSyncQcJob, type LipSyncQcJobInput } from './LipSyncQcQueue'
import { sha256File, type LipSyncWorkerRunner } from './lipSyncQcRuntime'

vi.mock('electron', () => ({ app: { isPackaged: false } }))

let dir: string

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsqc-'))
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

function media(name: string, content: string): string {
  const p = path.join(dir, name)
  fs.writeFileSync(p, content)
  return p
}

function job(over: Partial<LipSyncQcJobInput> & { assetId: string; videoPath: string; referenceAudioPath: string }): LipSyncQcJobInput {
  return { projectId: 'p1', runId: 'r1', sceneId: 'V01', sceneNumber: 4, assetVersion: 1, referenceAudioOffsetSec: 0, videoModel: 'ltx-2.5', ...over }
}

/** Runner falso que devolve uma medição mínima com os hashes reais dos arquivos (para o cache funcionar). */
function fakeRunner(calls: string[], status: 'measured' | 'evaluator_failed' = 'measured'): LipSyncWorkerRunner {
  return async (req) => {
    calls.push(req.videoPath)
    if (status === 'evaluator_failed') return { schemaVersion: 1, workerVersion: 'w/1', status, error: 'falha simulada' }
    const out: LipSyncWorkerOutput = {
      schemaVersion: 1,
      workerVersion: 'w/1',
      status: 'measured',
      inputs: {
        videoPath: req.videoPath,
        videoSha256: await sha256File(req.videoPath),
        referenceAudioPath: req.referenceAudioPath,
        referenceAudioSha256: await sha256File(req.referenceAudioPath),
        referenceAudioOffsetSec: req.referenceAudioOffsetSec ?? 0,
        vocalStemSha256: req.vocalStemPath ? await sha256File(req.vocalStemPath) : null,
        analysisStartSec: req.analysisStartSec ?? 0,
        analysisEndSec: req.analysisEndSec ?? 1,
      },
      fps: 25,
      series: { mixDb: [], vocalDb: [], face: [], lipGap: [], jawOpen: [], mouthWidth: [], faces: [] },
      syncWindows: [],
      globalOffsetCurve: { offsetsFrames: [0], meanSim: [null] },
    }
    return out
  }
}

function makeQueue(runner: LipSyncWorkerRunner, results: Array<{ job: LipSyncQcJob; ev: LipSyncQcEvaluation }>, maxAttempts = 2) {
  return new LipSyncQcQueue({
    stateDir: dir,
    profile: LIPSYNC_QC_ACTIVE_PROFILE,
    mode: 'observe',
    runner,
    runnerFingerprint: 'fixture-worker-weights-1',
    maxAttempts,
    onResult: (j, ev) => {
      results.push({ job: j, ev })
    },
  })
}

describe('Atlas LipSync QC — fila', () => {
  it('não duplica a avaliação do mesmo asset', async () => {
    const calls: string[] = []
    const results: Array<{ job: LipSyncQcJob; ev: LipSyncQcEvaluation }> = []
    const q = makeQueue(fakeRunner(calls), results)
    const v = media('v.mp4', 'video')
    const a = media('a.wav', 'audio')
    expect(q.enqueue(job({ assetId: 'as1', videoPath: v, referenceAudioPath: a }))).toBe(true)
    expect(q.enqueue(job({ assetId: 'as1', videoPath: v, referenceAudioPath: a }))).toBe(false)
    await q.idle()
    expect(calls).toHaveLength(1)
    expect(results).toHaveLength(1)
  })

  it('reaproveita resultado válido quando vídeo e áudio têm o mesmo hash', async () => {
    const calls: string[] = []
    const results: Array<{ job: LipSyncQcJob; ev: LipSyncQcEvaluation }> = []
    const q = makeQueue(fakeRunner(calls), results)
    const a = media('a.wav', 'audio')
    q.enqueue(job({ assetId: 'as1', videoPath: media('v1.mp4', 'mesmo'), referenceAudioPath: a }))
    await q.idle()
    q.enqueue(job({ assetId: 'as2', videoPath: media('v2.mp4', 'mesmo'), referenceAudioPath: a }))
    await q.idle()
    expect(calls).toHaveLength(1)
    expect(results.map((r) => r.job.assetId)).toEqual(['as1', 'as2'])
    expect(results[1]!.ev.inputs?.videoSha256).toBe(results[0]!.ev.inputs?.videoSha256)
  })

  it('não reaproveita cache se janela, offset, stem ou versão do ambiente mudar', async () => {
    const calls: string[] = []
    const runner = fakeRunner(calls)
    const q = makeQueue(runner, [])
    const v = media('v.mp4', 'video')
    const a = media('a.wav', 'mix')
    const stem = media('stem.wav', 'voz')
    const base = { videoPath: v, referenceAudioPath: a }
    const variants = [
      { assetId: 'original' },
      { assetId: 'offset', referenceAudioOffsetSec: 0.15 },
      { assetId: 'janela', analysisStartSec: 0.2, analysisEndSec: 0.9 },
      { assetId: 'stem', vocalStemPath: stem },
      { assetId: 'mix', audioOverrideSource: 'mix' as const },
      { assetId: 'mesmo-stem', vocalStemPath: stem },
    ]
    for (const variant of variants) q.enqueue(job({ ...base, ...variant }))
    await q.idle()
    expect(calls).toHaveLength(5)
    const newRuntime = new LipSyncQcQueue({
      stateDir: dir, profile: LIPSYNC_QC_ACTIVE_PROFILE, mode: 'observe', runner,
      runnerFingerprint: 'fixture-worker-weights-2', onResult: () => undefined,
    })
    newRuntime.enqueue(job({ ...base, assetId: 'novos-pesos' }))
    await newRuntime.idle()
    expect(calls).toHaveLength(6)
  })

  it('recupera gravação falha por journal após reiniciar sem medir o vídeo de novo', async () => {
    const calls: string[] = []
    const v = media('v.mp4', 'video')
    const a = media('a.wav', 'mix')
    const q = new LipSyncQcQueue({
      stateDir: dir, profile: LIPSYNC_QC_ACTIVE_PROFILE, mode: 'observe', runner: fakeRunner(calls),
      onResult: () => { throw new Error('disco indisponível') },
    })
    q.enqueue(job({ assetId: 'duravel', videoPath: v, referenceAudioPath: a }))
    await q.idle()
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'queue.json'), 'utf8')).jobs[0].pendingResult.schemaVersion).toBe(1)
    const results: Array<{ job: LipSyncQcJob; ev: LipSyncQcEvaluation }> = []
    const recovered = makeQueue(fakeRunner(calls), results)
    expect(recovered.resume()).toBe(1)
    await recovered.idle()
    expect(calls).toHaveLength(1)
    expect(results[0]?.job.assetId).toBe('duravel')
    expect(recovered.snapshot().queued).toEqual([])
  })

  it('retoma jobs pendentes após reinicialização', async () => {
    const pendingRunner: LipSyncWorkerRunner = () => new Promise(() => undefined) // processo "morreu" no meio
    const first = makeQueue(pendingRunner, [])
    first.enqueue(job({ assetId: 'as1', videoPath: media('v.mp4', 'x'), referenceAudioPath: media('a.wav', 'y') }))
    await new Promise((r) => setTimeout(r, 20))
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'queue.json'), 'utf8')).jobs).toHaveLength(1)

    const calls: string[] = []
    const results: Array<{ job: LipSyncQcJob; ev: LipSyncQcEvaluation }> = []
    const second = makeQueue(fakeRunner(calls), results)
    expect(second.snapshot().queued.map((j) => j.assetId)).toEqual(['as1'])
    expect(second.resume()).toBe(1)
    await second.idle()
    expect(results[0]!.job.assetId).toBe('as1')
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'queue.json'), 'utf8')).jobs).toHaveLength(0)
  })

  it('falha do avaliador tem tentativas limitadas e vira evaluator_failed (sem laço)', async () => {
    const calls: string[] = []
    const results: Array<{ job: LipSyncQcJob; ev: LipSyncQcEvaluation }> = []
    const q = makeQueue(fakeRunner(calls, 'evaluator_failed'), results, 2)
    q.enqueue(job({ assetId: 'as1', videoPath: media('v.mp4', 'x'), referenceAudioPath: media('a.wav', 'y') }))
    await q.idle()
    expect(calls).toHaveLength(2)
    expect(results).toHaveLength(1)
    expect(results[0]!.ev.status).toBe('evaluator_failed')
  })

  it('arquivo inacessível vira falha do avaliador, não do vídeo', async () => {
    const results: Array<{ job: LipSyncQcJob; ev: LipSyncQcEvaluation }> = []
    const q = makeQueue(fakeRunner([]), results, 1)
    q.enqueue(job({ assetId: 'as1', videoPath: path.join(dir, 'nao-existe.mp4'), referenceAudioPath: path.join(dir, 'x.wav') }))
    await q.idle()
    expect(results[0]!.ev.status).toBe('evaluator_failed')
    expect(results[0]!.ev.wouldRejectInEnforce).toBe(false)
  })

  it('processa vários projetos em sequência, cada resultado associado ao seu projeto/cena/versão', async () => {
    const calls: string[] = []
    const results: Array<{ job: LipSyncQcJob; ev: LipSyncQcEvaluation }> = []
    const q = makeQueue(fakeRunner(calls), results)
    const a1 = media('a1.wav', 'A1')
    const a2 = media('a2.wav', 'A2')
    q.enqueue(job({ projectId: 'abba', sceneId: 'V01', assetId: 'x1', assetVersion: 2, videoPath: media('x1.mp4', '1'), referenceAudioPath: a1 }))
    q.enqueue(job({ projectId: 'morte', sceneId: 'V03', assetId: 'y1', assetVersion: 1, videoPath: media('y1.mp4', '2'), referenceAudioPath: a2 }))
    await q.idle()
    expect(results.map((r) => `${r.job.projectId}/${r.job.sceneId}/v${r.job.assetVersion}`)).toEqual(['abba/V01/v2', 'morte/V03/v1'])
    expect(results[1]!.ev.inputs?.referenceAudioSha256).toBe(await sha256File(a2))
  })
})
