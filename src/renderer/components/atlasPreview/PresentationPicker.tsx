import { useId } from 'react'
import { Clapperboard, Disc3, Guitar, Headphones, type LucideIcon, Mic2, Sparkles, UserRound } from 'lucide-react'
import { PRESENTATION_CARDS, PRESENTATIONS, type PreviewPresentation } from '../../../shared/atlasPreview/presentations'

const ICONS: Partial<Record<PreviewPresentation, LucideIcon>> = { show: Mic2, dvd: Disc3, studio: Headphones, clip: Clapperboard, solo: UserRound, acoustic: Guitar }

/** Os tipos de clipe à vista, com o que cada um traz. */
export function PresentationPicker({ value, auto, disabled, soloBlocked, only, onPick, onAuto }: { value: PreviewPresentation; auto: boolean; disabled: boolean; soloBlocked: boolean; /** Tipos possíveis num show com várias músicas; sem isso, todos. */ only?: readonly PreviewPresentation[]; onPick: (id: PreviewPresentation) => void; onAuto: () => void }) {
  const name = useId()
  return <fieldset className={'ap-types' + (only ? ' ap-types-few' : '')}>
    <legend>{only ? 'Tipo de show' : 'Tipo de clipe'}</legend>
    <div>
      {!only && <label className="ap-type ap-type-free">
        <input type="radio" name={name} checked={auto} disabled={disabled} onChange={onAuto} />
        <Sparkles size={22} aria-hidden />
        <span><strong>IA escolhe</strong><small>Cria um clipe único, sem seguir nenhum modelo</small></span>
      </label>}
      {(only ?? PRESENTATION_CARDS).map((id) => {
        const Icon = ICONS[id] ?? Sparkles, blocked = id === 'solo' && soloBlocked
        return <label key={id} className="ap-type">
          <input type="radio" name={name} checked={!auto && value === id} disabled={disabled || blocked} onChange={() => onPick(id)} />
          <Icon size={18} aria-hidden />
          <span><strong>{PRESENTATIONS[id].label}</strong><small>{blocked ? 'Salve o palco antes de tirar o segundo cantor' : PRESENTATIONS[id].hint}</small></span>
        </label>
      })}
    </div>
  </fieldset>
}
