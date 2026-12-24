import { useEffect, useId, useState } from 'react'
import type { EditorSongLanguage } from '@shared/editor/types'
import { SHORTS_CONTENT_LANGUAGE_OPTIONS } from '@shared/shortsLanguage'
import { getAtlasApi } from '../../lib/api'

const SOURCE_TEXT = {
  chosen: 'Escolhido por você para esta montagem.',
  channel: 'Idioma do cadastro do canal.',
  lyrics: 'Detectado pela letra da música.',
}
const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Idioma dos textos dos Shorts, lido de novo sempre que a janela abre. */
export function useSongLanguage(projectId: string, open: boolean) {
  const [value, setValue] = useState<EditorSongLanguage | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!open) return
    let current = true
    setValue(null)
    setError('')
    getAtlasApi().editor.songLanguage(projectId).then((next) => current && setValue(next)).catch((e) => current && setError(message(e)))
    return () => { current = false }
  }, [projectId, open])
  async function choose(code: string) {
    setSaving(true)
    setError('')
    try { setValue(await getAtlasApi().editor.songLanguage(projectId, code)) } catch (e) { setError(message(e)) } finally { setSaving(false) }
  }
  return { value, saving, error, choose }
}

export function SongLanguageField({ value, saving, error, choose }: ReturnType<typeof useSongLanguage>) {
  const id = useId()
  const known = SHORTS_CONTENT_LANGUAGE_OPTIONS.some((option) => option.code === value?.code)
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <label htmlFor={id} className="text-xs text-muted">Idioma dos textos</label>
        <select id={id} aria-describedby={`${id}-info`} disabled={!value || saving} value={value?.code ?? ''} onChange={(e) => void choose(e.target.value)} className="rounded-lg border border-border-soft bg-bg p-2 text-sm text-text">
          <option value="" disabled>{value || error ? 'Escolha o idioma' : 'Lendo a letra…'}</option>
          {value?.code && !known && <option value={value.code}>{value.label}</option>}
          {SHORTS_CONTENT_LANGUAGE_OPTIONS.map((option) => <option key={option.code} value={option.code}>{option.label}</option>)}
        </select>
      </div>
      <p id={`${id}-info`} role={error ? 'alert' : undefined} className={`text-xs ${error ? 'text-danger' : value && !value.source ? 'text-warning' : 'text-muted'}`}>
        {error || (value?.source ? SOURCE_TEXT[value.source] : value ? 'O Atlas não achou a letra desta música. Escolha o idioma para continuar.' : '')}
      </p>
    </div>
  )
}
