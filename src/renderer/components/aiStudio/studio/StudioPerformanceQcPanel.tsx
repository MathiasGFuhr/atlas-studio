import { useMemo, useRef, useState } from 'react'
import { PlayCircle } from 'lucide-react'
import { toLocalAtlasMediaUrl } from '../AiStudioMediaPreview'
import { StudioCollapsible, StudioStatusBadge } from './studioDesign'
import type { StudioSceneViewModel } from './studioDomain'
import { toneTextClass } from './studioScoreParts'
import {
  buildPerformanceQcRows,
  summarizeLipSyncRows,
  type PerformanceQcVersionRow,
  type QcBadge,
} from './performanceQcView'

function Badge({ prefix, badge }: { prefix: string; badge: QcBadge }) {
  return (
    <span title={badge.detail} className="w-48 truncate text-muted">
      {prefix}: <span className={toneTextClass(badge.tone)}>{badge.label}</span>
    </span>
  )
}

function fmt(v: number | null | undefined, digits = 3): string {
  return v == null ? '—' : String(Math.round(v * 10 ** digits) / 10 ** digits)
}

function LipSyncReport({ row }: { row: PerformanceQcVersionRow }) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const ev = row.lipSyncEvaluation
  const seek = (sec: number) => {
    const v = videoRef.current
    if (!v) return
    v.currentTime = Math.max(0, sec - 0.3)
    void v.play().catch(() => undefined)
  }
  return (
    <div className="mt-2 grid gap-5 border-t border-border pt-3 text-xs md:grid-cols-[minmax(0,260px)_1fr]">
      <video ref={videoRef} src={toLocalAtlasMediaUrl(row.localPath)} controls preload="metadata" className="w-full bg-night" />
      <div className="min-w-0 space-y-2">
        {ev?.metrics ? (
          <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 tabular-nums text-muted sm:grid-cols-3">
            <span>Voz com rosto: {fmt(ev.metrics.vocalActiveWithFaceSec, 2)} s</span>
            <span>Cobertura do rosto: {fmt(ev.metrics.faceCoverageInVocal * 100, 0)}% dos quadros com voz</span>
            <span>Janelas avaliadas: {ev.metrics.evaluableSyncWindows}</span>
            <span>Pico boca×voz: {fmt(ev.metrics.globalPeakSim)} (cosseno)</span>
            <span>Proeminência do pico: {fmt(ev.metrics.globalProminence)}</span>
            <span>Desvio do offset calibrado: {ev.metrics.offsetVsBaselineMs ?? '—'} ms</span>
            <span>Janelas correspondentes: {fmt(ev.metrics.matchedWindowFraction == null ? null : ev.metrics.matchedWindowFraction * 100, 0)}%</span>
            <span>Abertura labial p90: {fmt(ev.metrics.lipGapP90InVocal)}</span>
            <span>Voz isolada: {ev.metrics.vocalIsolation ?? '—'}</span>
          </div>
        ) : (
          <p className="text-muted">{row.lipSync.detail}</p>
        )}
        {ev && ev.findings.length > 0 ? (
          <ul className="space-y-1">
            {ev.findings.map((f, i) => (
              <li key={`${f.code}-${i}`} className="flex flex-wrap items-center gap-2">
                <StudioStatusBadge compact label={f.code} tone={f.severity === 'fail' ? 'danger' : f.severity === 'warn' ? 'warning' : 'neutral'} />
                <span className="text-text">{f.message}</span>
                <button
                  type="button"
                  onClick={() => seek(f.startSec)}
                  className="inline-flex items-center gap-1 text-accent hover:underline"
                >
                  <PlayCircle className="h-3 w-3" />
                  {f.startSec.toFixed(2)}–{f.endSec.toFixed(2)} s
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {ev ? (
          <p className="text-muted-2">
            {ev.mode === 'observe' ? 'Modo observação (não bloqueia a produção). ' : ''}
            Perfil {ev.profileId}
            {ev.profileCalibrated ? '' : ' (sem calibração)'} · {ev.evaluatorVersion}
            {ev.timingsSec ? ` · ${ev.timingsSec.total} s de CPU` : ''}
          </p>
        ) : null}
        {ev?.reasons.length ? <p className="text-muted">{ev.reasons.join(' ')}</p> : null}
        {ev?.diagnosis && ev.diagnosis.probableCause !== 'none' ? (
          <p className="text-text">
            <span className="font-medium">Ação recomendada:</span> {ev.diagnosis.recommendedAction}
          </p>
        ) : null}
      </div>
    </div>
  )
}

/** QC das performances vocais: técnico, visual e lipsync por versão, com relatório sob demanda. */
export function StudioPerformanceQcPanel({ sceneVms }: { sceneVms: StudioSceneViewModel[] }) {
  const rows = useMemo(() => buildPerformanceQcRows(sceneVms), [sceneVms])
  const [openAsset, setOpenAsset] = useState<string | null>(null)
  if (rows.length === 0) return null
  const summary = summarizeLipSyncRows(rows)
  return (
    <StudioCollapsible
      testId="performance-qc-panel"
      title="QC das performances vocais"
      subtitle={[
        `${rows.length} cena(s)`, `lipsync medido em ${summary.evaluated}`,
        summary.partial ? `${summary.partial} parcial(is)` : null,
        summary.inconclusive ? `${summary.inconclusive} inconclusivo(s)` : null,
        summary.evaluatorFailed ? `${summary.evaluatorFailed} falha(s) do avaliador` : null,
        summary.pending ? `${summary.pending} na fila` : null,
      ].filter(Boolean).join(' · ')}
      badge={summary.rejected > 0 ? <StudioStatusBadge compact label={`${summary.rejected} reprovada(s) em lipsync`} tone="warning" /> : undefined}
    >
      <div className="divide-y divide-border">
        {rows.map((r) => (
          <div key={r.sceneId} className="py-2">
            {[r.current, ...r.history].map((v, idx) => (
              <div key={v.assetId} className={idx > 0 ? 'mt-1 pl-4 opacity-70' : ''}>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-body-sm">
                  <span className="w-16 shrink-0 font-medium text-text">{idx === 0 ? r.sceneId : ''}</span>
                  <span className="w-8 shrink-0 tabular-nums text-muted">v{v.version}</span>
                  <Badge prefix="Técnico" badge={v.technical} />
                  <Badge prefix="Visual" badge={v.visual} />
                  <Badge prefix="Lipsync" badge={v.lipSync} />
                  <button
                    type="button"
                    className="ml-auto font-medium text-text underline decoration-border-strong underline-offset-4 hover:decoration-text"
                    onClick={() => setOpenAsset((cur) => (cur === v.assetId ? null : v.assetId))}
                  >
                    {openAsset === v.assetId ? 'Fechar relatório' : 'Relatório'}
                  </button>
                </div>
                {openAsset === v.assetId ? <LipSyncReport row={v} /> : null}
              </div>
            ))}
          </div>
        ))}
      </div>
    </StudioCollapsible>
  )
}
