import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { Loader2, Plus } from 'lucide-react'
import { displayImage, selectedImage, sceneLane, type PreviewProject, type PreviewScene } from '../../../shared/atlasPreview/contracts'
import { sceneAt, type PreviewGap } from '../../../shared/atlasPreview/timeline'
import type { PlaybackStore } from '../../lib/editor/playbackStore'
import { thumbUrl } from './controls'
import type { PreviewChatJob } from './previewChatQueue'
import type { SceneEdits } from './sceneEdits'

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`
const width = (seconds: number) => Math.round(Math.min(220, Math.max(92, seconds * 16)))

export type SceneAsking = PreviewChatJob['status']
export type StripItem = { kind: 'scene'; start: number; scene: PreviewScene } | { kind: 'gap'; start: number; gap: PreviewGap }

/** Cenas e trechos vazios na ordem da música. */
export function stripItems(p: PreviewProject, gaps: readonly PreviewGap[]): StripItem[] {
  return [
    ...p.scenes.map((scene): StripItem => ({ kind: 'scene', start: scene.start, scene })),
    ...gaps.map((gap): StripItem => ({ kind: 'gap', start: gap.start, gap })),
  ].sort((a, b) => a.start - b.start)
}

/** `creating`: a produção automática está enviando as cenas, então faltar imagem ou aprovação ainda não é pendência. */
/** `asking`: pedido de mudança desta cena que a IA ainda não respondeu. */
export function sceneBadge(s: PreviewScene, unsaved: boolean, creating = false, asking?: SceneAsking): { text: string; tone: 'work' | 'bad' | 'wait' | 'idle' } | null {
  if (unsaved) return { text: 'Não salva', tone: 'wait' }
  const status = s.generation?.status
  if (status === 'queued' || status === 'running') return { text: status === 'queued' ? 'Na fila' : 'Criando', tone: 'work' }
  if (status === 'uncertain') return { text: 'Conferir', tone: 'wait' }
  if (asking === 'running') return { text: 'IA escrevendo', tone: 'work' }
  if (asking === 'waiting') return { text: 'Na fila da IA', tone: 'idle' }
  if (asking === 'failed') return { text: 'Pedido falhou', tone: 'bad' }
  if (status === 'failed') return { text: 'Falhou', tone: 'bad' }
  const shown = displayImage(s)
  if (!shown) return creating ? { text: 'Na espera', tone: 'idle' } : { text: 'Sem imagem', tone: 'wait' }
  if (shown.inputRevision !== s.inputRevision) return { text: 'Refazer', tone: 'wait' }
  return creating || selectedImage(s) ? null : { text: 'Nova', tone: 'wait' }
}

interface SceneStripProps {
  p: PreviewProject
  gaps: readonly PreviewGap[]
  store: PlaybackStore
  selected: string | null
  unsaved: SceneEdits
  gapDisabled: boolean
  creating: boolean
  asking: ReadonlyMap<string, SceneAsking>
  onPick: (scene: PreviewScene) => void
  onFillGap: (gap: PreviewGap) => void
}

export function SceneStrip({ p, gaps, store, selected, unsaved, gapDisabled, creating, asking, onPick, onFillGap }: SceneStripProps) {
  const strip = useRef<HTMLDivElement>(null)
  const items = useMemo(() => stripItems(p, gaps), [p, gaps])
  const nowId = () => sceneAt(p.scenes, store.getTime())?.id ?? null
  const playingId = useSyncExternalStore(store.subscribe, nowId, nowId)
  const entry = selected ?? items.find((i) => i.kind === 'scene')?.scene.id
  useEffect(() => {
    strip.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [selected])

  const move = (e: React.KeyboardEvent) => {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return
    const all = [...(strip.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])]
    const at = all.indexOf(document.activeElement as HTMLButtonElement)
    if (at < 0) return
    e.preventDefault()
    all[e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : Math.min(all.length - 1, Math.max(0, at + (e.key === 'ArrowRight' ? 1 : -1)))]?.focus()
  }

  return (
    <div className="ap-strip" ref={strip} role="group" aria-label="Cenas do clipe, na ordem da música. Use as setas para andar." onKeyDown={move}>
      {items.map((item) => {
        if (item.kind === 'gap') {
          const when = `${clock(item.gap.start)} a ${clock(item.gap.end)}`
          return <button key={`gap-${item.start}`} type="button" tabIndex={-1} className="ap-strip-gap" disabled={gapDisabled} style={{ width: width(item.gap.end - item.gap.start) }} aria-label={`Remover ou preencher o trecho vazio de ${when}`} title={`Trecho vazio de ${when}: clique para remover ou preencher`} onClick={() => onFillGap(item.gap)}><Plus size={15} /><span>Vazio</span></button>
        }
        const s = item.scene, image = displayImage(s), badge = sceneBadge(s, !!unsaved[s.id], creating, asking.get(s.id))
        return (
          <button
            key={s.id} type="button" tabIndex={s.id === entry ? 0 : -1} aria-pressed={s.id === selected} style={{ width: width(s.end - s.start) }}
            className={s.id === playingId ? 'ap-strip-now' : undefined} title={`${s.title} · ${sceneLane(s).name}`}
            aria-label={`${s.title}, ${sceneLane(s).name}, ${clock(s.start)} a ${clock(s.end)}${badge ? `, ${badge.text}` : ''}`} onClick={() => onPick(s)}
          >
            {image && <img src={thumbUrl(image.url)} alt="" loading="lazy" decoding="async" />}
            <span className="ap-strip-time">{clock(s.start)}</span>
            {badge && <span className={`ap-strip-badge ap-tone-${badge.tone}`}>{badge.tone === 'work' && <Loader2 size={11} className="ap-spin" />}{badge.text}</span>}
          </button>
        )
      })}
    </div>
  )
}
