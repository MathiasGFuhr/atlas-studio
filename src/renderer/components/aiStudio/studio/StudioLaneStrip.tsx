import { SCORE_SECTION_COLOR, type ScoreSceneState, type StudioScore } from './studioScore'

/**
 * Uma fila de produção desenhada no tempo da música: cada bloco é uma cena na posição em que acontece.
 * Mesma leitura da folha: contorno (por fazer), cinza (pronta para entrar), cor do trecho (feita), vermelho (revisar).
 */

export interface LaneSceneState {
  state: ScoreSceneState
  /** Porcentagem real do job; null quando o provedor não informa. */
  percent?: number | null
}

const STATE_TEXT: Record<ScoreSceneState, string> = {
  planejada: 'ainda não pode entrar',
  frame: 'pronta para entrar na fila',
  gerando: 'em geração',
  pronta: 'concluída',
  atencao: 'precisa de revisão',
}

export function LaneStrip({
  score,
  scenes,
  label,
}: {
  score: StudioScore
  scenes: ReadonlyMap<string, LaneSceneState>
  label: string
}) {
  if (!(score.durationSec > 0)) return <span />
  return (
    <div role="img" aria-label={label} className="relative h-7 rounded-lg bg-input">
      {score.scenes.map((scene) => {
        const item = scenes.get(scene.id)
        if (!item) return null
        const color = scene.section ? SCORE_SECTION_COLOR[scene.section.kind] : 'var(--color-text)'
        const filled = item.state === 'pronta' ? 100 : item.state === 'gerando' ? (item.percent ?? 0) : 0
        return (
          <span
            key={scene.id}
            title={`${scene.code}, ${STATE_TEXT[item.state]}${
              item.state === 'gerando' && item.percent != null ? `, ${Math.round(item.percent)}%` : ''
            }`}
            className={`absolute inset-y-0.5 overflow-hidden rounded-md border-x border-input bg-clip-padding ${
              item.state === 'frame'
                ? 'bg-border-strong'
                : item.state === 'gerando'
                  ? 'bg-hover shadow-[inset_0_0_0_1px_var(--color-text)]'
                  : item.state === 'atencao'
                    ? 'shadow-[inset_0_0_0_2px_var(--color-danger)]'
                    : item.state === 'planejada'
                      ? 'shadow-[inset_0_0_0_1px_var(--color-border-strong)]'
                      : ''
            }`}
            style={{
              left: `${(scene.startSec / score.durationSec) * 100}%`,
              width: `${((scene.endSec - scene.startSec) / score.durationSec) * 100}%`,
            }}
          >
            {filled > 0 ? (
              <span className="block h-full" style={{ width: `${filled}%`, background: color }} />
            ) : null}
          </span>
        )
      })}
    </div>
  )
}

/** Régua de trechos que dá endereço às faixas abaixo dela. */
export function SectionRuler({ score }: { score: StudioScore }) {
  return (
    <div className="relative h-6" aria-hidden>
      {score.sections.map((section) => (
        <span
          key={section.id}
          title={section.label}
          className="font-estreita absolute inset-y-0 truncate rounded-md border-x border-bg bg-clip-padding px-1.5 text-xs font-bold leading-6 text-tinta"
          style={{
            left: `${(section.startSec / score.durationSec) * 100}%`,
            width: `${((section.endSec - section.startSec) / score.durationSec) * 100}%`,
            background: SCORE_SECTION_COLOR[section.kind],
          }}
        >
          {section.label}
        </span>
      ))}
    </div>
  )
}
