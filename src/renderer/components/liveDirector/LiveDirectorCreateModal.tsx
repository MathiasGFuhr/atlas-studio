import { useEffect } from 'react'
import { Plus, X } from 'lucide-react'
import type { Channel, Project } from '@shared/types'

const fieldCls =
  'min-h-10 w-full rounded-lg border border-border-soft bg-input px-3 py-2 text-body-sm text-text placeholder:text-muted-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'
const btnSubtleCls =
  'inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-border-soft bg-elevated px-3 text-body-sm font-medium text-text transition-colors hover:border-border-strong hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'
const btnPrimaryCls =
  'inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-accent px-4 text-body-sm font-semibold text-on-accent transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'

export interface LiveDirectorCreateModalProps {
  open: boolean
  projects: Project[]
  channels: Channel[]
  name: string
  channelId: string
  secondaryChannelId: string
  lyrics: string
  busy: boolean
  onChangeName: (val: string) => void
  onChangeChannelId: (val: string) => void
  onChangeSecondaryChannelId: (val: string) => void
  onChangeLyrics: (val: string) => void
  onClose: () => void
  onSubmit: () => void
}

/**
 * Modal focado para criar um novo show ao vivo 100% zerado e independente.
 * Funciona tanto a partir da galeria do cantor quanto de dentro de um show aberto.
 */
export function LiveDirectorCreateModal({
  open,
  projects,
  channels,
  name,
  channelId,
  secondaryChannelId,
  lyrics,
  busy,
  onChangeName,
  onChangeChannelId,
  onChangeSecondaryChannelId,
  onChangeLyrics,
  onClose,
  onSubmit,
}: LiveDirectorCreateModalProps) {
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, busy, onClose])

  if (!open) return null

  const trimmed = name.trim().toLowerCase()
  const hasDuplicate = Boolean(trimmed) && projects.some((p) => p.name.trim().toLowerCase() === trimmed)
  const primaryChannel = channels.find((c) => c.id === channelId) ?? null
  const secondaryChannel = channels.find((c) => c.id === secondaryChannelId) ?? null
  const secondaryOptions = channels.filter((c) => c.id !== channelId)

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="live-director-new-show-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-bg/85 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <form
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-elevated p-6 shadow-popover space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          onSubmit()
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="live-director-new-show-title" className="font-display text-title text-text">
              Criar novo show ao vivo
            </h2>
            <p className="mt-0.5 text-body-sm text-muted">
              Nasce 100% zerado e independente — depois você sobe o MP3/WAV master na Etapa 1.
            </p>
          </div>
          <button
            type="button"
            aria-label="Cancelar criação de novo show"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-text"
            disabled={busy}
            onClick={onClose}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <label className="block min-w-0 text-xs text-muted">
          Nome da música / show
          <input
            type="text"
            required
            autoFocus
            className={`${fieldCls} mt-1`}
            value={name}
            disabled={busy}
            onChange={(e) => onChangeName(e.target.value)}
            placeholder="Ex.: Meu Filho Voltou (Live)"
          />
        </label>

        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <label className="min-w-0 text-xs text-muted">
            Cantor / Banda oficial (Principal)
            <select
              className={`${fieldCls} mt-1`}
              value={channelId}
              disabled={busy}
              onChange={(e) => {
                const nextId = e.target.value
                onChangeChannelId(nextId)
                if (nextId && nextId === secondaryChannelId) {
                  onChangeSecondaryChannelId('')
                }
              }}
            >
              <option value="">Sem cantor vinculado</option>
              {channels.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  {ch.name}
                </option>
              ))}
            </select>
          </label>
          <label className="min-w-0 text-xs text-muted">
            2º Cantor · Dueto / Feat (opcional)
            <select
              className={`${fieldCls} mt-1`}
              value={secondaryChannelId}
              disabled={busy || secondaryOptions.length === 0}
              onChange={(e) => onChangeSecondaryChannelId(e.target.value)}
            >
              <option value="">Show solo (sem 2º cantor)</option>
              {secondaryOptions.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  {ch.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        {secondaryChannel && (
          <p className="rounded-lg bg-track-video-surface/60 px-3 py-2 text-xs text-text">
            Modo <strong>Dueto</strong> ativo:{' '}
            <strong>{primaryChannel?.name ?? 'Cantor 1'}</strong> +{' '}
            <strong>{secondaryChannel.name}</strong>. As duas fichas oficiais (CharacterSheets) serão carregadas juntas no palco e no Estúdio Flow.
          </p>
        )}

        {hasDuplicate && (
          <p className="rounded-lg bg-caution/10 px-3 py-2 text-xs text-text">
            Já existe um show chamado <strong>{name.trim()}</strong>. Este novo show abre 100% zerado e independente — se quiser diferenciar fácil na lista, adicione algo como <em>(v2)</em>.
          </p>
        )}

        <label className="block text-xs text-muted">
          {secondaryChannel
            ? 'Letra da música (opcional — marque [Nome 1], [Nome 2] e [Juntos] para dividir os cortes)'
            : 'Letra da música (opcional — melhora a precisão dos cortes LipSync)'}
          <textarea
            rows={4}
            className={`${fieldCls} mt-1`}
            value={lyrics}
            disabled={busy}
            onChange={(e) => onChangeLyrics(e.target.value)}
            placeholder={
              secondaryChannel
                ? `Ex.:\n[${primaryChannel?.name ?? 'Cantor 1'}]\nPrimeiro verso…\n\n[${secondaryChannel.name}]\nSegundo verso…\n\n[Juntos]\nRefrão em dueto…`
                : 'Cole a letra oficial aqui se quiser…'
            }
          />
        </label>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button type="button" className={btnSubtleCls} disabled={busy} onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className={btnPrimaryCls} disabled={busy || !name.trim()}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>{busy ? 'Criando show…' : 'Criar show zerado'}</span>
          </button>
        </div>
      </form>
    </div>
  )
}
