import { useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'
import { toLocalAtlasMediaUrl } from '../AiStudioMediaPreview'
import {
  SCORE_LANE_LABEL,
  SCORE_SECTION_COLOR,
  type ScoreLane,
  type ScoreScene,
  type ScoreSceneState,
  type StudioScore,
} from './studioScore'

const LANES: ScoreLane[] = ['voz', 'banda', 'broll']

const STATE_TEXT: Record<ScoreSceneState, string> = {
  planejada: 'planejada, ainda sem imagem',
  frame: 'com frame, falta o vídeo',
  gerando: 'em geração agora',
  pronta: 'em vídeo aprovado',
  atencao: 'precisa de revisão',
}

export function formatScoreTime(sec: number): string {
  const total = Math.max(0, Math.floor(sec))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

/** Onda simétrica em um único path: nítida em qualquer escala do Windows. */
function buildWavePath(peaks: number[]): string {
  const half = 50
  const top = peaks.map((p, i) => `${i},${(half - Math.max(0.6, p * 48)).toFixed(1)}`)
  const bottom = peaks.map((p, i) => `${i},${(half + Math.max(0.6, p * 48)).toFixed(1)}`).reverse()
  return `M${top.join('L')}L${bottom.join('L')}Z`
}

function Row({ label, height, children, rule = true }: {
  label: string
  height: number | string
  children?: ReactNode
  rule?: boolean
}) {
  return (
    <div className="grid grid-cols-[76px_minmax(0,1fr)]" style={{ height }}>
      <div className="flex items-center pl-4 text-xs font-medium text-muted">{label}</div>
      <div className={`relative min-w-0 ${rule ? 'border-t border-border-soft' : ''}`}>{children}</div>
    </div>
  )
}

function SceneImage({ scene }: { scene: ScoreScene }) {
  const [failed, setFailed] = useState(false)
  if (!scene.imagePath || failed) return null
  const src = toLocalAtlasMediaUrl(scene.imagePath, 320)
  const progress = Math.max(0, Math.min(100, scene.vm.activeJob?.progressPercent ?? 0))
  const inColor = scene.state === 'pronta'
  return (
    <>
      <img
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        onError={() => setFailed(true)}
        className={`absolute inset-0 h-full w-full object-cover transition-[filter,opacity] duration-300 ${
          inColor ? '' : 'opacity-45 [filter:grayscale(0.85)]'
        }`}
      />
      {scene.state === 'gerando' ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          className="absolute inset-0 h-full w-full object-cover transition-[clip-path] duration-500"
          style={{ clipPath: `inset(0 ${100 - progress}% 0 0)` }}
        />
      ) : null}
    </>
  )
}

export function StudioScoreSheet({
  score,
  peaks,
  waveStatus,
  selectedId,
  playheadSec,
  hoverSec,
  onHover,
  onSelect,
  onSeek,
  compact = false,
  matchIds = null,
}: {
  score: StudioScore
  peaks: number[] | null
  waveStatus: 'idle' | 'loading' | 'ready' | 'unavailable'
  selectedId: string | null
  playheadSec: number | null
  /** Tempo sob o ponteiro: passar sobre a folha folheia o filme sem mudar a seleção. */
  hoverSec: number | null
  onHover: (timeSec: number | null) => void
  onSelect: (sceneId: string) => void
  onSeek: (timeSec: number) => void
  /** Folha de navegação: só régua, trechos e pautas, mais baixa. */
  compact?: boolean
  /** Cenas que passam no filtro atual; as demais recuam sem sair do lugar. */
  matchIds?: ReadonlySet<string> | null
}) {
  const areaRef = useRef<HTMLDivElement | null>(null)
  const { durationSec } = score
  const waveId = useId().replace(/[^a-zA-Z0-9]/g, '')
  const wavePath = useMemo(() => (peaks ? buildWavePath(peaks) : null), [peaks])
  const pct = (sec: number) => `${(sec / durationSec) * 100}%`
  const span = (from: number, to: number) => ({ left: pct(from), width: pct(Math.max(0, to - from)) })
  const selected = score.scenes.find((s) => s.id === selectedId) ?? null
  const needleSec = hoverSec ?? playheadSec

  function timeFromPointer(event: { clientX: number }): number | null {
    const rect = areaRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return null
    const ratio = (event.clientX - rect.left) / rect.width
    return ratio < 0 || ratio > 1 ? null : ratio * durationSec
  }

  function handleSceneKey(event: KeyboardEvent<HTMLButtonElement>, scene: ScoreScene) {
    const index = score.scenes.indexOf(scene)
    const next =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? score.scenes[index + 1]
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? score.scenes[index - 1]
          : event.key === 'Home'
            ? score.scenes[0]
            : event.key === 'End'
              ? score.scenes[score.scenes.length - 1]
              : undefined
    if (!next) return
    event.preventDefault()
    onSelect(next.id)
    areaRef.current?.parentElement
      ?.querySelector<HTMLButtonElement>(`[data-scene-id="${CSS.escape(next.id)}"]`)
      ?.focus()
  }

  return (
    <div
      className="relative isolate select-none rounded-2xl bg-card pb-3 pr-4 pt-3 shadow-card"
      onPointerMove={(e) => onHover(timeFromPointer(e))}
      onPointerLeave={() => onHover(null)}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('button')) return
        const t = timeFromPointer(e)
        if (t != null) onSeek(t)
      }}
    >
      {/* Camada do tempo: faixa da cena selecionada e agulha atravessam todas as pautas */}
      <div className="pointer-events-none absolute bottom-3 left-[76px] right-4 top-3" ref={areaRef} aria-hidden>
        {selected ? (
          <div
            className="absolute bottom-0 top-6 rounded-md bg-text/[0.07] transition-[left,width] duration-200 ease-out-quint"
            style={span(selected.startSec, selected.endSec)}
          />
        ) : null}
      </div>

      <Row label="" height={24} rule={false}>
        {score.ticks.map((t) => (
          <span
            key={t}
            className="absolute top-0.5 text-xs tabular-nums text-muted-2"
            style={{ left: pct(t) }}
          >
            {formatScoreTime(t)}
          </span>
        ))}
        <span className="absolute right-0 top-0.5 text-xs font-semibold tabular-nums">
          {formatScoreTime(durationSec)}
        </span>
      </Row>

      <Row label="Trecho" height={30} rule={false}>
        {score.sections.map((section) => (
          <div
            key={section.id}
            title={`${section.label}, ${formatScoreTime(section.startSec)} a ${formatScoreTime(section.endSec)}`}
            className="absolute inset-y-0 overflow-hidden rounded-md border-x border-card bg-clip-padding px-2 text-[13px] font-bold leading-[30px] text-tinta"
            style={{ ...span(section.startSec, section.endSec), background: SCORE_SECTION_COLOR[section.kind] }}
          >
            <span className="font-estreita block truncate">{section.label}</span>
          </div>
        ))}
        {score.sections.length === 0 ? (
          <span className="absolute inset-0 flex items-center text-xs text-muted">
            A análise musical ainda não separou os trechos
          </span>
        ) : null}
      </Row>

      {compact ? null : (
        <>
          <Row label="Som" height={62} rule={false}>
            {wavePath && peaks ? (
              <svg
                className="absolute inset-0 h-full w-full"
                viewBox={`0 0 ${peaks.length - 1} 100`}
                preserveAspectRatio="none"
                role="img"
                aria-label="Forma de onda do áudio master"
              >
                <defs>
                  <linearGradient id={`${waveId}-cor`} gradientUnits="userSpaceOnUse" x1="0" x2={peaks.length - 1} y1="0" y2="0">
                    {score.sections.length === 0 ? <stop style={{ stopColor: 'var(--color-text)' }} /> : null}
                    {score.sections.flatMap((section) =>
                      [section.startSec, section.endSec].map((sec) => (
                        <stop
                          key={`${section.id}-${sec}`}
                          offset={sec / durationSec}
                          style={{ stopColor: SCORE_SECTION_COLOR[section.kind] }}
                        />
                      )),
                    )}
                  </linearGradient>
                  <clipPath id={`${waveId}-tocado`}>
                    <rect x="0" y="0" height="100" width={((playheadSec ?? durationSec) / durationSec) * (peaks.length - 1)} />
                  </clipPath>
                </defs>
                {/* O que já tocou acende; o resto espera na mesma cor, apagado */}
                <path d={wavePath} fill={`url(#${waveId}-cor)`} opacity={0.34} />
                <path d={wavePath} fill={`url(#${waveId}-cor)`} clipPath={`url(#${waveId}-tocado)`} />
              </svg>
            ) : (
              <span className="absolute inset-0 flex items-center text-xs text-muted">
                {waveStatus === 'loading'
                  ? 'Lendo o áudio master…'
                  : waveStatus === 'unavailable'
                    ? 'Não foi possível ler o arquivo de áudio'
                    : 'Sem áudio master'}
              </span>
            )}
          </Row>

          <Row label="Letra" height={20}>
            {score.lines.map((line, i) => {
              const active = needleSec != null && needleSec >= line.start && needleSec < line.end
              return (
                <span
                  key={`${line.start}-${i}`}
                  title={line.text}
                  className={`absolute top-[7px] h-1.5 rounded-full ${active ? 'bg-text' : 'bg-border-strong'}`}
                  style={span(line.start, line.end)}
                />
              )
            })}
          </Row>
        </>
      )}

      <div role="group" aria-label="Cenas no tempo da música" className="relative">
        {score.scenes.length === 0 ? (
          <p className="absolute inset-y-0 left-[76px] right-0 z-10 flex items-center justify-center text-body text-muted">
            As cenas entram aqui quando o storyboard for planejado.
          </p>
        ) : null}
        {LANES.map((lane) => (
          <Row key={lane} label={SCORE_LANE_LABEL[lane]} height={compact ? 'clamp(42px, 5.4vh, 60px)' : 'clamp(58px, 7.6vh, 92px)'}>
            {score.scenes
              .filter((scene) => scene.lane === lane)
              .map((scene) => {
                const isSelected = scene.id === selectedId
                const outOfFilter = matchIds != null && !matchIds.has(scene.id)
                return (
                  <button
                    key={scene.id}
                    type="button"
                    data-scene-id={scene.id}
                    tabIndex={isSelected || (!selected && scene === score.scenes[0]) ? 0 : -1}
                    aria-pressed={isSelected}
                    aria-label={`Cena ${scene.code}, ${SCORE_LANE_LABEL[lane]}, ${formatScoreTime(scene.startSec)} a ${formatScoreTime(scene.endSec)}, ${STATE_TEXT[scene.state]}`}
                    title={`${scene.code}, ${STATE_TEXT[scene.state]}`}
                    onClick={() => onSelect(scene.id)}
                    onKeyDown={(e) => handleSceneKey(e, scene)}
                    className={`absolute inset-y-1 overflow-hidden rounded-md outline-offset-0 transition-transform duration-150 hover:z-10 hover:scale-[1.06] focus-visible:z-20 focus-visible:outline-[3px] focus-visible:outline-text ${
                      scene.state === 'pronta' ? 'bg-night' : 'bg-elevated'
                    } ${outOfFilter && !isSelected ? 'opacity-20' : ''} ${isSelected ? 'z-10 outline-[3px] outline-text' : 'outline-1 outline-card'} ${
                      scene.state === 'planejada' ? 'shadow-[inset_0_0_0_1px_var(--color-border-strong)]' : ''
                    } ${
                      scene.state === 'atencao' ? 'shadow-[inset_0_0_0_2px_var(--color-danger)] rounded-md' : ''
                    }`}
                    style={span(scene.startSec, scene.endSec)}
                  >
                    <SceneImage scene={scene} />
                    {scene.state === 'planejada' ? (
                      <span className="font-estreita absolute bottom-1 left-1.5 text-xs font-semibold text-muted">
                        {scene.code}
                      </span>
                    ) : null}
                    {scene.state === 'atencao' ? (
                      <span className="absolute inset-0 flex items-center justify-center shadow-[inset_0_0_0_2px_var(--color-danger)] rounded-md">
                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-danger text-tinta">
                          <AlertTriangle className="h-3.5 w-3.5" strokeWidth={2.25} />
                        </span>
                      </span>
                    ) : null}
                  </button>
                )
              })}
          </Row>
        ))}
      </div>

      {/* Agulha acima de tudo, sem capturar o ponteiro */}
      {needleSec != null ? (
        <div className="pointer-events-none absolute bottom-3 left-[76px] right-4 top-3 z-20" aria-hidden>
          <div className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-text" style={{ left: pct(needleSec) }}>
            <span
              className={`absolute top-0 rounded-md bg-text px-1.5 text-xs font-bold leading-5 tabular-nums text-tinta ${
                needleSec / durationSec > 0.95 ? 'right-0' : 'left-0'
              }`}
            >
              {formatScoreTime(needleSec)}
            </span>
          </div>
        </div>
      ) : null}
    </div>
  )
}
