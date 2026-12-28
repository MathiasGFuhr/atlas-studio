import { Check, Film, Mic2 } from 'lucide-react'
import {
  LIVE_DIRECTOR_BROLL_LABELS,
  type LiveDirectorBrollKind,
  type LiveDirectorLayerAScene,
  type LiveDirectorLayerBScene,
} from '../../../shared/liveDirector/contracts'

function fmtSec(sec: number): string {
  const safe = Math.max(0, Math.floor(sec))
  const m = Math.floor(safe / 60)
  const s = safe % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

function stripPolicyPrefix(prompt: string): string {
  return prompt.replace(/^Atlas\s+(?:physical|conditional)\s+stage\s+continuity:[\s\S]*?\n\n/i, '').trim()
}

function inferEffectiveBrollKind(scene: LiveDirectorLayerBScene): LiveDirectorBrollKind {
  if (scene.kind !== 'audience_singing' || scene.actionDescription.trim().length > 0) {
    return scene.kind
  }
  const text = `${scene.title} ${stripPolicyPrefix(scene.imagePrompt)} ${scene.videoPrompt}`.toLowerCase()
  if (/\b(guitar|fretboard|picking hand|acoustic strings|riff|solo)\b/.test(text)) return 'guitar_solo'
  if (/\b(band member|two official band|musicians|drummer|bassist|documented player)\b/.test(text)) {
    return 'band_interaction'
  }
  if (/\b(heart|spectator|fan|hands? rest|silhouette|heel|portrait of an adult)\b/.test(text)) {
    return 'fan_reaction'
  }
  if (/\b(elevated wide|grass aisle|circular stage|stage edge|rim|corridor|macro view of vivid green)\b/.test(text)) {
    return 'stage_wide'
  }
  if (/\b(strobe|beam|backlight pulse|lighting)\b/.test(text)) return 'lighting_beat'
  return scene.kind
}

function brollDisplayLabel(scene: LiveDirectorLayerBScene, effectiveKind: LiveDirectorBrollKind): string {
  const genericDefault =
    scene.title.trim().toLowerCase() === 'plateia cantando' && scene.actionDescription.trim().length === 0
  if (!genericDefault && scene.title.trim()) return scene.title.trim()
  return LIVE_DIRECTOR_BROLL_LABELS[effectiveKind]
}

function brollColorClasses(kind: LiveDirectorBrollKind, selected: boolean): string {
  const ring = selected ? ' ring-2 ring-text border-text' : ''
  switch (kind) {
    case 'guitar_solo':
    case 'instrument_close':
      return `bg-track-audio-surface border-track-audio/60 text-text${ring}`
    case 'audience_singing':
    case 'fan_reaction':
      return `bg-accent-subtle border-accent/60 text-text${ring}`
    case 'band_interaction':
      return `bg-track-text-surface border-trecho-verso/60 text-text${ring}`
    case 'stage_wide':
    case 'lighting_beat':
    default:
      return `bg-track-fx-surface border-track-fx/60 text-text${ring}`
  }
}

function shortFirstName(name: string | null | undefined, fallback: string): string {
  const clean = (name ?? '').trim()
  if (!clean) return fallback
  return clean.split(/\s+/)[0] || clean
}

export function TwoLayerTimeline({
  durationSec,
  layerA,
  layerB,
  primarySingerName,
  secondarySingerName,
  selected,
  onSelect,
}: {
  durationSec: number
  layerA: LiveDirectorLayerAScene[]
  layerB: LiveDirectorLayerBScene[]
  primarySingerName?: string
  secondarySingerName?: string | null
  selected: { layer: 'A' | 'B'; id: string } | null
  onSelect: (pick: { layer: 'A' | 'B'; id: string }) => void
}) {
  const safeDuration = Math.max(1, durationSec)
  // Largura mínima proporcional para manter legibilidade em músicas de 3–5 minutos.
  const trackMinWidth = Math.max(760, Math.round(safeDuration * 8))
  const tickStep = safeDuration > 180 ? 30 : safeDuration > 90 ? 15 : 10
  const ticks: number[] = []
  for (let t = 0; t <= safeDuration; t += tickStep) ticks.push(t)
  const flowCount = layerB.filter((s) => s.engine === 'atlas_flow').length
  const beatCount = layerB.length - flowCount
  const isDuet = Boolean(secondarySingerName)
  const pShort = shortFirstName(primarySingerName, 'Cantor 1')
  const sShort = shortFirstName(secondarySingerName, 'Cantor 2')

  return (
    <div className="min-w-0 rounded-2xl bg-card p-5 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-body-lg font-semibold text-text">Linha do tempo em duas camadas</h3>
          <p className="text-xs text-muted">
            Clique em qualquer corte para ver a câmera, editar o prompt ou alternar entre <strong>Flow Vídeo</strong> e <strong>RunPod Áudio 2</strong>.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-track-video" aria-hidden="true" />
            {isDuet ? pShort : 'LipSync'}
          </span>
          {isDuet && (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-trecho-final" aria-hidden="true" />
                {sShort}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-accent" aria-hidden="true" />
                Dueto (Juntos)
              </span>
            </>
          )}
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-track-audio" aria-hidden="true" />
            Guitarra
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-accent" aria-hidden="true" />
            Plateia / Fãs
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-track-text" aria-hidden="true" />
            Banda
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-track-fx" aria-hidden="true" />
            Palco / Luzes
          </span>
        </div>
      </div>

      <div className="mt-4 w-full min-w-0 overflow-x-auto rounded-xl bg-bg pb-2">
        <div style={{ minWidth: `${trackMinWidth}px` }} className="p-3">
          {/* Régua de tempo */}
          <div className="relative mb-2 h-5 border-b border-border-soft">
            {ticks.map((tick) => (
              <span
                key={tick}
                style={{ left: `${(tick / safeDuration) * 100}%` }}
                className="absolute top-0 -translate-x-1/2 text-caption tabular-nums text-muted-2"
              >
                {fmtSec(tick)}
              </span>
            ))}
          </div>

          {/* Camada B — B-rolls por cima */}
          <div className="mb-1 flex flex-wrap items-center gap-2 text-caption font-medium text-muted">
            <span className="inline-flex items-center gap-1.5">
              <Film className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              <span>
                Camada B — B-rolls por cima ({layerB.length} · {flowCount} Flow Vídeo · {beatCount} RunPod Áudio 2)
              </span>
            </span>
          </div>
          <div className="relative h-14 rounded-md border border-border-soft bg-surface">
            {layerB.map((scene) => {
              const leftPct = (scene.startSec / safeDuration) * 100
              const widthPct = Math.max(1.5, ((scene.endSec - scene.startSec) / safeDuration) * 100)
              const isSelected = selected?.layer === 'B' && selected.id === scene.id
              const effectiveKind = inferEffectiveBrollKind(scene)
              const displayTitle = brollDisplayLabel(scene, effectiveKind)
              const motorShort = scene.engine === 'atlas_flow' ? 'Flow' : 'Beat'
              const motorFull =
                scene.engine === 'atlas_flow'
                  ? 'Atlas Flow Vídeo (Veo 3 · sem áudio)'
                  : 'RunPod / ComfyUI (Áudio 2 sem vocal)'
              return (
                <button
                  key={scene.id}
                  type="button"
                  title={`B#${scene.index} · ${displayTitle} (${fmtSec(scene.startSec)}–${fmtSec(scene.endSec)}) · Motor: ${motorFull}`}
                  style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                  onClick={() => onSelect({ layer: 'B', id: scene.id })}
                  className={`absolute top-1.5 bottom-1.5 flex flex-col justify-between overflow-hidden rounded-md border px-1.5 py-1 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${brollColorClasses(effectiveKind, isSelected)}`}
                >
                  <span className="truncate text-caption font-semibold leading-tight">
                    {scene.approved && <Check className="mr-0.5 inline h-3 w-3 text-success" aria-hidden="true" />}
                    {displayTitle}
                  </span>
                  <span className="truncate text-caption text-muted tabular-nums">
                    {motorShort} · {fmtSec(scene.startSec)}
                  </span>
                </button>
              )
            })}
            {layerB.length === 0 && (
              <p className="flex h-full items-center justify-center text-caption text-muted-2">
                Nenhum B-roll na Camada B ainda.
              </p>
            )}
          </div>

          {/* Camada A — 100% LipSync / Performance Base Contínua */}
          <div className="mt-3 mb-1 flex items-center gap-1.5 text-caption font-medium text-muted">
            <Mic2 className="h-3.5 w-3.5 text-track-video" aria-hidden="true" />
            <span>Camada A — Base contínua 100% LipSync · Áudio 1 original ({layerA.length} cortes)</span>
          </div>
          <div className="relative h-14 rounded-md border border-border-soft bg-surface">
            {layerA.map((scene) => {
              const leftPct = (scene.startSec / safeDuration) * 100
              const widthPct = Math.max(0.8, ((scene.endSec - scene.startSec) / safeDuration) * 100)
              const isSelected = selected?.layer === 'A' && selected.id === scene.id
              const vocalist = scene.vocalist ?? (scene.requiresLipSync ? 'primary' : 'instrumental')
              const baseTone = !scene.requiresLipSync
                ? 'bg-elevated border-border-strong text-muted'
                : isDuet && vocalist === 'secondary'
                  ? 'bg-trecho-final/15 border-trecho-final/60 text-text'
                  : isDuet && vocalist === 'both'
                    ? 'bg-accent-subtle border-accent/65 text-text'
                    : 'bg-track-video-surface border-track-video/55 text-text'
              const singerTag =
                isDuet && scene.requiresLipSync
                  ? vocalist === 'secondary'
                    ? sShort
                    : vocalist === 'both'
                      ? 'Juntos'
                      : pShort
                  : null
              return (
                <button
                  key={scene.id}
                  type="button"
                  title={`Corte #${scene.cutNumber}${scene.cameraId ? ` · ${scene.cameraId}` : ''}${singerTag ? ` · ${singerTag}` : ''} (${fmtSec(scene.startSec)}–${fmtSec(scene.endSec)}) · ${scene.requiresLipSync ? 'LipSync' : 'Instrumental'} · ${scene.framing}`}
                  style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                  onClick={() => onSelect({ layer: 'A', id: scene.id })}
                  className={`absolute top-1.5 bottom-1.5 flex flex-col justify-between overflow-hidden rounded-md border px-1.5 py-1 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${baseTone}${isSelected ? ' ring-2 ring-text border-text' : ''}`}
                >
                  <span className="truncate text-caption font-semibold leading-tight">
                    {scene.approved && <Check className="mr-0.5 inline h-3 w-3 text-success" aria-hidden="true" />}
                    #{scene.cutNumber} {singerTag ?? scene.cameraId ?? (scene.requiresLipSync ? 'LipSync' : 'Inst')}
                  </span>
                  <span className="truncate text-caption text-muted tabular-nums">
                    {scene.durationSec.toFixed(1)}s{singerTag && scene.cameraId ? ` · ${scene.cameraId}` : ''}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
