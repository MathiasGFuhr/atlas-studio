import { useState } from 'react'
import { Check, ChevronDown, ChevronUp } from 'lucide-react'
import { formatPackageTime } from '../../../shared/neural/editorActionPresentation'
import type { NeuralEditorPackageClip, NeuralEditorPackagePiece, NeuralEditorPackagePreview } from '../../../shared/neural/editorPackage'

const FRAME_HEIGHT = 72
const COLLAPSED_CLIPS = 3
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** Quadro da tira de miniaturas com o zoom, a opacidade e a cor do trecho. É uma amostra parada, não o vídeo final. */
function Frame({ frame, piece }: { frame: NonNullable<NeuralEditorPackageClip['frame']>; piece: NeuralEditorPackagePiece }) {
  const width = FRAME_HEIGHT * frame.aspect
  return (
    <div className="neural-package-frame">
      <div style={{
        width, height: FRAME_HEIGHT,
        backgroundImage: `url("${frame.url}")`,
        backgroundSize: `${width * frame.count}px ${FRAME_HEIGHT}px`,
        backgroundPosition: `-${frame.index * width}px 0`,
        transform: `translate(-50%, -50%) scale(${piece.scale})`,
        opacity: piece.opacity,
        filter: piece.filter || undefined,
      }} />
    </div>
  )
}

function ClipChange({ clip }: { clip: NeuralEditorPackageClip }) {
  return (
    <li>
      <p className="neural-package-title">
        {clip.label} <span>{clip.section ? `· ${clip.section} ` : ''}· {formatPackageTime(clip.startSec)} a {formatPackageTime(clip.endSec)}</span>
      </p>
      {clip.frame && (
        <div className="neural-package-compare" aria-hidden="true">
          <figure>
            <figcaption>Antes</figcaption>
            <div className="neural-package-frames"><Frame frame={clip.frame} piece={clip.before} /></div>
          </figure>
          <figure>
            <figcaption>Depois</figcaption>
            <div className="neural-package-frames">
              {clip.after.map((piece) => <Frame key={piece.startSec} frame={clip.frame!} piece={piece} />)}
            </div>
          </figure>
        </div>
      )}
      <dl className="neural-package-changes">
        {clip.changes.map((change) => (
          <div key={change.label}>
            <dt>{change.label}:</dt>
            <dd>de {change.before} para {change.after}</dd>
          </div>
        ))}
      </dl>
    </li>
  )
}

export function NeuralEditorPackageCard({ preview, skipped, busy, disabled, onApply, onDiscard }: {
  preview: NeuralEditorPackagePreview
  skipped: number
  busy: boolean
  disabled: boolean
  onApply: () => void
  onDiscard: () => void
}) {
  const [expanded, setExpanded] = useState(false)
  const clips = expanded ? preview.clips : preview.clips.slice(0, COLLAPSED_CLIPS)
  const hasMore = preview.clips.length > COLLAPSED_CLIPS
  return (
    <section className="neural-proposal-card" aria-label="Pacote de edições">
      <div className="neural-proposal-head">
        <strong>Antes e depois</strong>
        <span>
          {plural(preview.clips.length, 'clipe', 'clipes')}
          {preview.cuts > 0 ? ` · ${plural(preview.cuts, 'corte', 'cortes')}` : ''}
        </span>
      </div>
      <ul className="neural-package-clips">
        {clips.map((clip) => <ClipChange key={clip.clipId} clip={clip} />)}
      </ul>
      {hasMore && (
        <button type="button" className="neural-btn-candidate" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
          {expanded ? <ChevronUp size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
          <span>{expanded ? 'Mostrar menos' : `Ver todos os ${preview.clips.length} clipes`}</span>
        </button>
      )}
      {skipped > 0 && (
        <p className="neural-msg-foot">
          {skipped === 1 ? '1 ajuste sugerido ficou de fora por não caber na timeline.' : `${skipped} ajustes sugeridos ficaram de fora por não caberem na timeline.`}
        </p>
      )}
      <div className="neural-proposal-actions">
        <button type="button" className="neural-btn-confirm" disabled={disabled} onClick={onApply}>
          <Check size={13} aria-hidden="true" />
          <span>{busy ? 'Aguardando confirmação…' : 'Aplicar pacote'}</span>
        </button>
        <button type="button" className="neural-btn-candidate" disabled={disabled} onClick={onDiscard}>Descartar</button>
      </div>
    </section>
  )
}
