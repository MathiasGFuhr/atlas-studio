/**
 * Relatório de calibração do Atlas LipSync QC sobre medições REAIS (saídas do worker geradas por
 * resources/lipsync-qc/calibrate.py). Usa o mesmo classificador do app.
 *
 *   npx vite-node scripts/lipsync-qc-calibration-report.ts -- <pasta_runs> [--calibration abba] [--validation barulho] [--json out.json]
 *
 * Rótulos esperados das variantes sintéticas:
 *   correct → aprovar; shift+200/+500/+1000, shift-500, other_scene, frozen_mouth → reprovar;
 *   shift+100 → limítrofe (só reportado; 100 ms com áudio atrasado fica dentro da tolerância usual de transmissão).
 * Atenção: "correct" assume que a performance original está sincronizada; isso não foi confirmado por humano
 * para todas as cenas, então falsas reprovações em "correct" precisam de inspeção visual antes de virarem erro.
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  LIPSYNC_QC_ACTIVE_PROFILE,
  classifyLipSyncMeasurement,
  type LipSyncQcCalibrationProfile,
  type LipSyncWorkerOutput,
} from '../src/shared/aiStudio/lipSyncQc'

type Run = LipSyncWorkerOutput & { calibration: { id: string; variant: string } }

const args = process.argv.slice(2).filter((a) => a !== '--')
const dir = args[0]!
const flag = (name: string, def: string) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1]! : def
}
const calibrationPrefix = flag('--calibration', 'abba')
const validationPrefix = flag('--validation', 'barulho')
const jsonOut = args.includes('--json') ? flag('--json', '') : null
/** Originais sem confirmação humana de que estão sincronizados: o "correct" deles sai das métricas. */
const unverified = new Set(flag('--unverified', '').split(',').filter(Boolean))
/** Originais reprovados por revisão humana: o "correct" deles deve ser reprovado. */
const knownBad = new Set(flag('--known-bad', '').split(',').filter(Boolean))

const profile: LipSyncQcCalibrationProfile = {
  ...LIPSYNC_QC_ACTIVE_PROFILE,
  calibratedAtIso: LIPSYNC_QC_ACTIVE_PROFILE.calibratedAtIso ?? 'report',
}

const expected = (id: string, variant: string): 'approve' | 'reject' | 'borderline' | 'unverified' =>
  variant === 'correct'
    ? knownBad.has(id)
      ? 'reject'
      : unverified.has(id)
        ? 'unverified'
        : 'approve'
    : variant === 'shift+100'
      ? 'borderline'
      : 'reject'

const runs: Run[] = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith('.json') && f.includes('__'))
  .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as Run)
  .filter((r) => r.calibration)

const rows = runs.map((r) => {
  const ev = classifyLipSyncMeasurement({ output: r, profile, mode: 'enforce' })
  return {
    id: r.calibration.id,
    set: r.calibration.id.startsWith(calibrationPrefix) ? 'calibration' : r.calibration.id.startsWith(validationPrefix) ? 'validation' : 'other',
    variant: r.calibration.variant,
    expected: expected(r.calibration.id, r.calibration.variant),
    status: ev.status,
    codes: ev.findings.filter((f) => f.severity === 'fail').map((f) => f.code),
    prominence: ev.metrics?.globalProminence ?? null,
    peakOffset: ev.metrics?.globalPeakOffsetFrames ?? null,
    matched: ev.metrics?.matchedWindowFraction ?? null,
    faceCov: ev.metrics?.faceCoverageInVocal ?? null,
    lipP90: ev.metrics?.lipGapP90InVocal ?? null,
    windows: ev.metrics?.evaluableSyncWindows ?? null,
    cpuSec: r.timingsSec?.total ?? null,
    durationSec: r.inputs ? r.inputs.analysisEndSec - r.inputs.analysisStartSec : null,
  }
})
rows.sort((a, b) => a.id.localeCompare(b.id) || a.variant.localeCompare(b.variant))

const pad = (v: unknown, n: number) => String(v ?? '—').padEnd(n)
console.log(pad('id', 18) + pad('variante', 13) + pad('esperado', 11) + pad('status', 14) + pad('prom', 7) + pad('pico', 6) + pad('match', 7) + pad('rosto', 7) + pad('lipP90', 8) + 'códigos')
for (const r of rows) {
  console.log(
    pad(r.id, 18) + pad(r.variant, 13) + pad(r.expected, 11) + pad(r.status, 14) + pad(r.prominence, 7) + pad(r.peakOffset, 6) + pad(r.matched, 7) + pad(r.faceCov, 7) + pad(r.lipP90, 8) + r.codes.join(','),
  )
}

// Erro de estimativa do offset: deslocamento do pico em relação ao "correct" da mesma cena vs deslocamento aplicado.
const shiftErrors: number[] = []
for (const r of rows) {
  const m = /^shift([+-]\d+)$/.exec(r.variant)
  if (!m) continue
  const ms = Number(m[1])
  if (Math.abs(ms) > 600) continue // fora da varredura ±15 quadros
  const base = rows.find((x) => x.id === r.id && x.variant === 'correct')
  // Só cenas cujo original tem correspondência medida servem de referência para o erro do offset.
  if (base?.status !== 'approved' || base.peakOffset == null || r.peakOffset == null) continue
  shiftErrors.push((r.peakOffset - base.peakOffset) * 40 - ms)
}

function summarize(set: string) {
  const s = rows.filter((r) => r.set === set && (r.expected === 'approve' || r.expected === 'reject'))
  const decided = s.filter((r) => r.status === 'approved' || r.status === 'rejected')
  const fa = decided.filter((r) => r.expected === 'reject' && r.status === 'approved').length
  const fr = decided.filter((r) => r.expected === 'approve' && r.status === 'rejected').length
  const ta = decided.filter((r) => r.expected === 'approve' && r.status === 'approved').length
  const tr = decided.filter((r) => r.expected === 'reject' && r.status === 'rejected').length
  const inconclusive = s.filter((r) => r.status === 'inconclusive' || r.status === 'evaluator_failed').length
  return {
    set,
    total: s.length,
    approvalsCorrect: ta,
    rejectionsCorrect: tr,
    falseApprovals: fa,
    falseRejections: fr,
    approvalPrecision: ta + fa ? ta / (ta + fa) : null,
    rejectionPrecision: tr + fr ? tr / (tr + fr) : null,
    inconclusiveRate: s.length ? inconclusive / s.length : null,
  }
}

const cpu = rows.filter((r) => r.cpuSec != null && r.durationSec).map((r) => r.cpuSec! / r.durationSec!)
const report = {
  profileId: profile.id,
  thresholds: profile.thresholds,
  calibration: summarize('calibration'),
  validation: summarize('validation'),
  offsetEstimationErrorMs: {
    n: shiftErrors.length,
    meanAbs: shiftErrors.length ? shiftErrors.reduce((a, b) => a + Math.abs(b), 0) / shiftErrors.length : null,
    max: shiftErrors.length ? Math.max(...shiftErrors.map(Math.abs)) : null,
  },
  cpuSecondsPerVideoSecond: cpu.length ? { mean: cpu.reduce((a, b) => a + b, 0) / cpu.length, max: Math.max(...cpu) } : null,
  borderline: rows.filter((r) => r.expected === 'borderline').map((r) => ({ id: r.id, status: r.status, peak: r.peakOffset })),
  unverifiedOriginals: rows.filter((r) => r.expected === 'unverified').map((r) => ({ id: r.id, status: r.status, codes: r.codes })),
}
console.log('\n' + JSON.stringify(report, null, 2))
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ report, rows }, null, 2), 'utf8')
