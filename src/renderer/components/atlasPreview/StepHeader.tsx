import { type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, Check } from 'lucide-react'
import { PREVIEW_STEPS, type PreviewStep } from './previewSteps'

interface StepHeaderProps {
  title: string
  subtitle: string
  step: PreviewStep
  done: ReadonlySet<PreviewStep>
  backDisabled: boolean
  onBack: () => void
  backLabel?: string
  onStep: (step: PreviewStep) => void
  /** Onde a etapa aberta coloca o botão principal (`StepAction`). */
  actionRef: (node: HTMLElement | null) => void
}

export function StepHeader({ title, subtitle, step, done, backDisabled, backLabel = 'Voltar às montagens', onBack, onStep, actionRef }: StepHeaderProps) {
  return (
    <header className="ap-top">
      <div className="ap-top-title">
        <button type="button" className="ap-icon-button" aria-label={backLabel} title={backLabel} disabled={backDisabled} onClick={onBack}><ArrowLeft size={18} /></button>
        <div><h1 title={title}>{title}</h1><p>{subtitle}</p></div>
      </div>
      <nav aria-label="Etapas do Atlas Preview">
        <ol className="ap-steps">
          {PREVIEW_STEPS.map((s, i) => (
            <li key={s.id}>
              <button type="button" aria-current={s.id === step ? 'step' : undefined} className={done.has(s.id) ? 'ap-step-done' : undefined} onClick={() => onStep(s.id)}>
                <span className="ap-step-mark" aria-hidden="true">{done.has(s.id) && s.id !== step ? <Check size={14} /> : i + 1}</span>
                {s.label}
                {done.has(s.id) && <span className="sr-only"> (concluída)</span>}
              </button>
            </li>
          ))}
        </ol>
      </nav>
      <div className="ap-top-action" ref={actionRef} />
    </header>
  )
}

/** Botão principal da etapa: mora no cabeçalho, mas quem conhece o estado é a própria etapa. */
export function StepAction({ slot, children }: { slot: HTMLElement | null; children: ReactNode }) {
  return slot ? createPortal(children, slot) : null
}
