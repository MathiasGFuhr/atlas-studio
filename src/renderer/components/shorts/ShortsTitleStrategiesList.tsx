import { Link2 } from 'lucide-react'
import type {
  ShortExcerptAnalysis,
  ShortRelatedVideoLink,
  ShortResearchSummary,
  ShortTitleOption,
} from '@shared/shorts'
import { shortStrategyLabel } from '@shared/shortsMetadata'
import { mobileTitleCut } from '@shared/releasePackage'
import { cn } from '../../lib/utils'

/**
 * Lista acessível das 5 estratégias de título geradas para um Short musical,
 * destacando a recomendação da validação e resumindo a pesquisa e o vídeo relacionado.
 */
export function ShortsTitleStrategiesList({
  idPrefix,
  options,
  selectedTitle,
  recommendedTitle,
  recommendedReason,
  excerptAnalysis,
  research,
  relatedVideo,
  limitations,
  provider,
  disabled,
  compact,
  onSelect,
}: {
  idPrefix: string
  options?: ShortTitleOption[]
  selectedTitle: string
  recommendedTitle?: string | null
  recommendedReason?: string | null
  excerptAnalysis?: ShortExcerptAnalysis | null
  research?: ShortResearchSummary | null
  relatedVideo?: ShortRelatedVideoLink | null
  limitations?: string[]
  provider?: string | null
  disabled?: boolean
  compact?: boolean
  onSelect: (title: string) => void
}) {
  const hasOptions = Boolean(options?.length)
  const hasInsights = Boolean(
    excerptAnalysis || research || relatedVideo || limitations?.length || provider,
  )
  if (!hasOptions && !hasInsights) return null

  return (
    <div className="space-y-3">
      {hasOptions ? (
        <fieldset className="space-y-1" disabled={disabled}>
          <legend className="mb-1.5 text-xs font-medium text-muted">
            Estratégias de título para este Short
          </legend>
          {options!.map((option) => {
            const checked = selectedTitle.trim() === option.title.trim()
            const isRecommended =
              option.recommended === true ||
              (Boolean(recommendedTitle) && recommendedTitle?.trim() === option.title.trim())
            const label = shortStrategyLabel(option.strategy) ?? option.angle
            const cut = mobileTitleCut(option.title)
            return (
              <label
                key={`${option.strategy}-${option.title}`}
                className={cn(
                  'flex cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2 transition-colors hover:bg-hover',
                  checked && 'bg-elevated',
                  disabled && 'cursor-not-allowed opacity-60',
                )}
              >
                <input
                  type="radio"
                  name={`short-title-strategy-${idPrefix}`}
                  className="mt-1 accent-[var(--color-accent)]"
                  checked={checked}
                  disabled={disabled}
                  onChange={() => onSelect(option.title)}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-1.5 text-xs">
                    {isRecommended ? (
                      <span className="rounded-md bg-accent-subtle px-1.5 py-0.5 font-medium text-gold-hi">
                        Recomendado
                      </span>
                    ) : null}
                    {label ? <span className="text-muted">{label}</span> : null}
                    {option.review ? (
                      <span className="tabular-nums text-muted-2">
                        · {option.review.score.toLocaleString('pt-BR')}/10
                      </span>
                    ) : null}
                  </span>
                  <span className="mt-0.5 block break-words text-sm font-semibold text-text">
                    {option.title}
                  </span>
                  {!compact && isRecommended && recommendedReason ? (
                    <span className="mt-0.5 block break-words text-xs text-text">
                      {recommendedReason}
                    </span>
                  ) : !compact && option.reason ? (
                    <span className="mt-0.5 block break-words text-xs text-muted">
                      {option.reason}
                    </span>
                  ) : null}
                  {!compact && cut ? (
                    <span className="mt-0.5 block text-xs text-warning">
                      No celular pode cortar em “{cut}…”.
                    </span>
                  ) : null}
                </span>
              </label>
            )
          })}
        </fieldset>
      ) : null}

      {relatedVideo ? (
        <div className="flex items-start gap-2 border-t border-border-soft pt-2.5 text-xs text-muted">
          <Link2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-2" aria-hidden />
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="break-words text-text">
              <span className="text-muted">Videoclipe relacionado: </span>
              {relatedVideo.title}
            </p>
            <p className="text-muted-2">
              {relatedVideo.youtubeRelatedReady
                ? 'Pronto para associar como vídeo relacionado no YouTube.'
                : 'Integração do lançamento ativa; adicione o link do videoclipe no YouTube quando publicado para vincular como vídeo relacionado.'}
            </p>
          </div>
        </div>
      ) : null}

      {limitations?.length ? (
        <div className="space-y-1 text-xs text-warning">
          {limitations.map((note) => (
            <p key={note} className="break-words">
              {note}
            </p>
          ))}
        </div>
      ) : null}

      {!compact && (excerptAnalysis || research) ? (
        <details className="text-xs text-muted">
          <summary className="cursor-pointer hover:text-text">
            Contexto analisado e pesquisa no YouTube
            {research ? ` (${research.exampleCount} referências)` : ''}
            {provider ? ` · ${provider}` : ''}
          </summary>
          <div className="mt-2 space-y-2 pl-3">
            {excerptAnalysis ? (
              <dl className="space-y-1.5">
                {excerptAnalysis.genre ? (
                  <div>
                    <dt className="font-medium text-text">Gênero e subgênero</dt>
                    <dd>
                      {[excerptAnalysis.genre, excerptAnalysis.subgenre].filter(Boolean).join(' / ')}
                    </dd>
                  </div>
                ) : null}
                {excerptAnalysis.initialHook ? (
                  <div>
                    <dt className="font-medium text-text">Gancho inicial</dt>
                    <dd>{excerptAnalysis.initialHook}</dd>
                  </div>
                ) : null}
                {excerptAnalysis.musicalPeak ? (
                  <div>
                    <dt className="font-medium text-text">Momento musical de impacto</dt>
                    <dd>{excerptAnalysis.musicalPeak}</dd>
                  </div>
                ) : null}
                {excerptAnalysis.visualScenes ? (
                  <div>
                    <dt className="font-medium text-text">Cenas e expressões</dt>
                    <dd>
                      {[excerptAnalysis.visualScenes, excerptAnalysis.characterActions]
                        .filter(Boolean)
                        .join(' ')}
                    </dd>
                  </div>
                ) : null}
                {excerptAnalysis.emotionalIntensity ? (
                  <div>
                    <dt className="font-medium text-text">Intensidade emocional</dt>
                    <dd>{excerptAnalysis.emotionalIntensity}</dd>
                  </div>
                ) : null}
              </dl>
            ) : null}
            {research?.patterns.length ? (
              <div>
                <p className="font-medium text-text">Padrões observados em Shorts do gênero</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {research.patterns.slice(0, 5).map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </details>
      ) : null}
    </div>
  )
}
