import { useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  FileAudio,
  Guitar,
  Info,
  Mic2,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import {
  SUBTYPE_LABELS_PT,
  type MusicIntelligenceReport,
} from '@shared/musicIntelligence/types'
import { Modal } from '../Modal'
import { Button } from '../Button'
import { cn } from '../../lib/utils'

function fmtMs(ms: number): string {
  const sec = Math.max(0, ms) / 1000
  const m = Math.floor(sec / 60)
  const s = sec - m * 60
  return `${String(m).padStart(2, '0')}:${s.toFixed(1).padStart(4, '0')}`
}

type StudyTab = 'resumo' | 'estrutura' | 'mapa' | 'auditoria'

export function MusicalStudyModal({
  open,
  report,
  onClose,
  onSelectSegment,
}: {
  open: boolean
  report: MusicIntelligenceReport | null
  onClose: () => void
  onSelectSegment?: (segmentId: string) => void
}) {
  const [tab, setTab] = useState<StudyTab>('resumo')
  if (!report) return null

  const { summary, musicalStudy, validation, audio } = report

  const tabs: Array<{ id: StudyTab; label: string }> = [
    { id: 'resumo', label: 'Resumo' },
    { id: 'estrutura', label: 'Estrutura' },
    { id: 'mapa', label: 'Mapa Audiovisual' },
    { id: 'auditoria', label: 'Auditoria' },
  ]

  return (
    <Modal
      open={open}
      title="Estudo Musical"
      onClose={onClose}
      size="2xl"
      footer={
        <Button variant="secondary" onClick={onClose}>
          Fechar
        </Button>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-soft bg-elevated/50 px-3.5 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-semibold',
                report.usedAntigravity
                  ? 'bg-accent-subtle text-accent'
                  : 'bg-warning-subtle text-warning',
              )}
            >
              {report.usedAntigravity ? <Sparkles className="h-3.5 w-3.5" /> : <Info className="h-3.5 w-3.5" />}
              {report.usedAntigravity
                ? `Antigravity${musicalStudy.antigravityModel ? ` · ${musicalStudy.antigravityModel}` : ''}`
                : 'Motor acústico local (sem Antigravity)'}
            </span>
            <span className="text-muted">
              {audio.sampleRate} Hz · {audio.channels} ch · {audio.format.toUpperCase()}
            </span>
          </div>
          <span
            className={cn(
              'inline-flex items-center gap-1 font-medium',
              validation.status === 'VALID'
                ? 'text-accent'
                : validation.status === 'VALID_WITH_WARNINGS'
                  ? 'text-warning'
                  : 'text-danger',
            )}
          >
            {validation.status === 'INVALID' ? (
              <AlertTriangle className="h-3.5 w-3.5" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5" />
            )}
            {validation.status === 'VALID'
              ? 'Validado (100%)'
              : validation.status === 'VALID_WITH_WARNINGS'
                ? `Validado · ${validation.warnings.length} aviso(s)`
                : 'Falha de validação'}
          </span>
        </div>

        <div role="tablist" className="grid grid-cols-4 gap-1 rounded-xl border border-border-soft bg-elevated/60 p-1">
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
              className={cn(
                'h-9 rounded-lg text-xs font-semibold transition-colors',
                tab === item.id ? 'bg-card text-text shadow-sm ring-1 ring-border' : 'text-muted hover:text-text',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        {tab === 'resumo' ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {[
                ['Duração total', fmtMs(summary.totalDurationMs)],
                ['Segmentos', String(summary.segmentCount)],
                ['Trechos Canto', `${summary.vocalSegmentCount} (${fmtMs(summary.totalVocalDurationMs)})`],
                ['Trechos Banda', `${summary.bandSegmentCount} (${fmtMs(summary.totalBandDurationMs)})`],
                ['Maior trecho', fmtMs(summary.longestSegmentMs)],
                ['Menor trecho', fmtMs(summary.shortestSegmentMs)],
                ['Elegíveis LipSync', String(summary.lipSyncEligibleCount)],
                ['Para revisão', String(summary.reviewSegmentCount)],
              ].map(([label, value]) => (
                <div key={label} className="rounded-xl border border-border-soft bg-topbar/75 px-3 py-2.5">
                  <p className="text-xs font-medium text-muted">{label}</p>
                  <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-ivory">{value}</p>
                </div>
              ))}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5 rounded-xl border border-border-soft bg-elevated/30 p-3 text-xs">
                <p className="font-semibold text-text">Características musicais</p>
                <p className="text-muted">
                  Gênero: <strong className="text-text">{musicalStudy.genre || 'Não identificado'}</strong>
                  {musicalStudy.subgenre ? ` · ${musicalStudy.subgenre}` : ''}
                </p>
                <p className="text-muted">
                  Andamento:{' '}
                  <strong className="text-text">
                    {musicalStudy.measuredSummary.estimatedBpm
                      ? `${musicalStudy.measuredSummary.estimatedBpm} BPM (medido)`
                      : 'Indeterminado'}
                  </strong>
                  {musicalStudy.tempoDescription ? ` · ${musicalStudy.tempoDescription}` : ''}
                </p>
                {musicalStudy.vocalDynamics ? (
                  <p className="text-muted">Dinâmica vocal: {musicalStudy.vocalDynamics}</p>
                ) : null}
                {musicalStudy.instrumentalIntensity ? (
                  <p className="text-muted">Intensidade instrumental: {musicalStudy.instrumentalIntensity}</p>
                ) : null}
              </div>

              <div className="space-y-1.5 rounded-xl border border-border-soft bg-elevated/30 p-3 text-xs">
                <p className="font-semibold text-text">Instrumentação & evolução</p>
                <p className="text-muted">
                  Instrumentos:{' '}
                  <strong className="text-text">
                    {musicalStudy.identifiedInstruments.length > 0
                      ? musicalStudy.identifiedInstruments.join(', ')
                      : 'Genérico (sem identificação segura)'}
                  </strong>
                </p>
                {musicalStudy.emotionalProgression.length > 0 ? (
                  <ul className="mt-1 space-y-1 text-muted">
                    {musicalStudy.emotionalProgression.slice(0, 5).map((step, i) => (
                      <li key={i}>• {step}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </div>

            {musicalStudy.notes ? (
              <div className="rounded-xl border border-border-soft bg-elevated/30 p-3 text-xs leading-relaxed text-muted">
                <p className="mb-1 font-semibold text-text">Síntese interpretativa</p>
                <p>{musicalStudy.notes}</p>
              </div>
            ) : null}
          </div>
        ) : null}

        {tab === 'estrutura' ? (
          <div className="space-y-2.5">
            {musicalStudy.structure.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted">Nenhuma seção estrutural registrada.</p>
            ) : (
              musicalStudy.structure.map((sec, idx) => (
                <div
                  key={`${sec.name}-${idx}`}
                  className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-border-soft bg-elevated/35 px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-ivory">{sec.name}</span>
                      <span className="rounded-md border border-border-soft bg-elevated px-2 py-0.5 text-xs uppercase text-muted">
                        {sec.dominantRole}
                      </span>
                      <span className="rounded-md border border-border-soft bg-elevated px-2 py-0.5 text-xs text-muted">
                        energia {sec.energyLevel}
                      </span>
                      <span className="text-xs text-muted-2">
                        ({sec.source === 'measured' ? 'medido' : sec.source === 'estimated' ? 'estimado' : 'interpretado'})
                      </span>
                    </div>
                    {sec.description ? <p className="mt-1 text-muted">{sec.description}</p> : null}
                  </div>
                  <span className="font-mono text-xs tabular-nums text-muted">
                    {fmtMs(sec.startMs)} – {fmtMs(sec.endMs)}
                  </span>
                </div>
              ))
            )}
          </div>
        ) : null}

        {tab === 'mapa' ? (
          <div className="space-y-3 text-xs">
            <div className="grid gap-3 sm:grid-cols-2">
              <MapList title="Trechos do cantor" items={musicalStudy.audiovisualMap.singerHighlights} icon={<Mic2 className="h-3.5 w-3.5 text-accent" />} />
              <MapList title="Trechos da banda" items={musicalStudy.audiovisualMap.bandHighlights} icon={<Guitar className="h-3.5 w-3.5 text-warning" />} />
              <MapList title="Momentos de coral" items={musicalStudy.audiovisualMap.choirMoments} />
              <MapList title="Solos instrumentais" items={musicalStudy.audiovisualMap.soloMoments} />
              <MapList title="Transições relevantes" items={musicalStudy.audiovisualMap.keyTransitions} />
              <MapList title="Fora do LipSync solo" items={musicalStudy.audiovisualMap.nonLeadLipSyncRegions} />
            </div>

            <div className="rounded-xl border border-border-soft bg-elevated/30 p-3">
              <p className="mb-2 font-semibold text-text">Segmentos ({report.segments.length})</p>
              <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                {report.segments.map((seg) => (
                  <button
                    key={seg.id}
                    type="button"
                    onClick={() => {
                      onSelectSegment?.(seg.id)
                      onClose()
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-lg border border-border-soft/70 bg-card/60 px-2.5 py-1.5 text-left transition-colors hover:border-border"
                  >
                    <div className="min-w-0">
                      <span className="font-medium text-text">
                        #{seg.index} · {seg.section}
                      </span>{' '}
                      <span className="text-muted">({SUBTYPE_LABELS_PT[seg.subtype]})</span>
                      {seg.requiresReview ? (
                        <span className="ml-2 rounded-md border border-caution/30 bg-caution/12 px-1.5 py-0.5 text-xs text-caution">
                          Revisar
                        </span>
                      ) : null}
                    </div>
                    <span className="shrink-0 font-mono text-xs tabular-nums text-muted">
                      {fmtMs(seg.startMs)}–{fmtMs(seg.endMs)} · {seg.lipSync.eligible ? 'LipSync' : seg.type === 'BAND' ? 'Banda' : 'Sem LipSync'}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : null}

        {tab === 'auditoria' ? (
          <div className="space-y-3 text-xs">
            <div className="rounded-xl border border-border-soft bg-elevated/35 p-3 space-y-1.5">
              <p className="flex items-center gap-1.5 font-semibold text-text">
                <CheckCircle2 className="h-3.5 w-3.5 text-accent" />
                Validação determinística em samples
              </p>
              <p className="text-muted">
                Cobertura integral: <strong className="text-text">{validation.fullCoverage ? 'Sim' : 'Não'}</strong> ·
                Lacunas: <strong className="text-text">{validation.hasGaps ? 'Sim' : '0'}</strong> ·
                Sobreposições: <strong className="text-text">{validation.hasOverlaps ? 'Sim' : '0'}</strong> ·
                Todos ≤ 30.000 ms: <strong className="text-text">{validation.allSegmentsWithinLimit ? 'Sim' : 'Não'}</strong> ·
                Cortes forçados: <strong className="text-text">{validation.forcedBoundaryCount}</strong>
              </p>
              <p className="text-muted-2">
                Separação de fontes: {musicalStudy.measuredSummary.stemSeparationMode} · Total samples/canal:{' '}
                {audio.totalSamplesPerChannel.toLocaleString('pt-BR')} · Hash: {report.audioHash.slice(0, 12)}…
              </p>
              <p className="text-muted-2">
                Cache reaproveitado: acústica={report.cacheHits.acoustic ? 'sim' : 'não'}, stems=
                {report.cacheHits.stems ? 'sim' : 'não'}, alinhamento={report.cacheHits.alignment ? 'sim' : 'não'}, estudo=
                {report.cacheHits.interpretation ? 'sim' : 'não'}
              </p>
            </div>

            {musicalStudy.limitations.length > 0 ? (
              <div className="rounded-xl border border-warning/30 bg-warning-subtle/30 p-3 space-y-1">
                <p className="font-semibold text-warning">Limitações registradas</p>
                {musicalStudy.limitations.map((lim, i) => (
                  <p key={i} className="text-muted">• {lim}</p>
                ))}
              </div>
            ) : null}

            {musicalStudy.uncertainties.length > 0 ? (
              <div className="rounded-xl border border-border-soft bg-elevated/30 p-3 space-y-1">
                <p className="font-semibold text-text">Incertezas identificadas</p>
                {musicalStudy.uncertainties.map((u, i) => (
                  <p key={i} className="text-muted">• {u}</p>
                ))}
              </div>
            ) : null}

            {validation.warnings.length > 0 ? (
              <div className="rounded-xl border border-border-soft bg-elevated/30 p-3 space-y-1">
                <p className="font-semibold text-text">Avisos da auditoria ({validation.warnings.length})</p>
                {validation.warnings.map((w, i) => (
                  <p key={i} className="text-muted">• [{w.code}] {w.message}</p>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </Modal>
  )
}

function MapList({
  title,
  items,
  icon,
}: {
  title: string
  items: string[]
  icon?: React.ReactNode
}) {
  return (
    <div className="rounded-xl border border-border-soft bg-elevated/30 p-3">
      <p className="mb-1.5 flex items-center gap-1.5 font-semibold text-text">
        {icon ?? <FileAudio className="h-3.5 w-3.5 text-muted" />}
        {title}
      </p>
      {items.length === 0 ? (
        <p className="text-muted-2">Nenhum destaque registrado.</p>
      ) : (
        <ul className="space-y-1 text-muted">
          {items.slice(0, 8).map((item, i) => (
            <li key={i}>• {item}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
