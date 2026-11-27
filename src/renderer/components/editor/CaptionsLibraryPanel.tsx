import { useState } from 'react'
import { Captions, Loader2 } from 'lucide-react'
import {
  MUSIC_CAPTION_LANGUAGES,
  type MusicCaptionLanguage,
} from '@shared/musicAnalysis'
import { cn } from '../../lib/utils'

export function CaptionsLibraryPanel({
  sourceName,
  busy,
  onGenerate,
}: {
  sourceName: string | null
  busy: boolean
  onGenerate: (language: MusicCaptionLanguage) => void
}) {
  const [language, setLanguage] = useState<MusicCaptionLanguage>('pt')

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-[43px] shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <span className="text-xs font-semibold text-text">Legendas</span>
        <span className="text-[11px] text-muted-2">Automática</span>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-3">
        <div className="flex items-start gap-2.5 rounded-[5px] border border-border-soft bg-card p-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-elevated text-accent">
            <Captions className="h-4 w-4" />
          </div>
          <div className="space-y-0.5">
            <p className="text-xs font-semibold text-text">Transcrição sincronizada</p>
            <p className="text-[11px] leading-relaxed text-muted-2">
              Analisa o áudio principal da timeline e cria legendas no tempo exato da voz.
            </p>
          </div>
        </div>

        <div className="space-y-1.5">
          <span className="block text-[11px] font-medium text-muted">Idioma do áudio</span>
          <div className="grid grid-cols-2 gap-1.5">
            {MUSIC_CAPTION_LANGUAGES.map((item) => (
              <button
                key={item.value}
                type="button"
                disabled={busy}
                onClick={() => setLanguage(item.value)}
                className={cn(
                  'rounded-[4px] border px-2.5 py-2 text-left text-[11px] font-semibold transition-colors disabled:opacity-50',
                  language === item.value
                    ? 'border-accent/60 bg-accent-subtle text-accent'
                    : 'border-border bg-card text-muted hover:border-border-strong hover:text-text',
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-[4px] border border-border-soft bg-elevated/50 px-2.5 py-2 text-[11px] text-muted-2">
          {sourceName ? (
            <>
              Fonte detectada: <span className="font-medium text-text">{sourceName}</span>
            </>
          ) : (
            'Adicione uma faixa de áudio na timeline para habilitar a geração.'
          )}
        </div>

        <button
          type="button"
          disabled={busy || !sourceName}
          onClick={() => onGenerate(language)}
          className="flex items-center justify-center gap-2 rounded-[4px] bg-accent px-3 py-2 text-xs font-semibold text-on-accent transition-colors hover:bg-accent-hover disabled:bg-hover disabled:text-disabled"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Captions className="h-4 w-4" />}
          {busy ? 'Gerando legendas…' : 'Gerar legendas na timeline'}
        </button>

        <p className="text-[10px] leading-relaxed text-muted-2">
          Na primeira execução o modelo é baixado localmente. Gerar novamente substitui apenas as legendas automáticas existentes.
        </p>
      </div>
    </div>
  )
}
