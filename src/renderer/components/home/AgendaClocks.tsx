import { useEffect, useState } from 'react'
import { ChevronDown, Clock3 } from 'lucide-react'
import { normalizeWorldClocks, type WorldClock } from '@shared/worldClocks'
import { getAtlasApi } from '../../lib/api'
import { getCachedSettings } from '../../lib/initialDataCache'
import { notifySettingsChanged, onSettingsChanged } from '../../lib/settingsEvents'
import { useToast } from '../Toast'
import { HomeMarketsCard } from './HomeMarketsCard'

/** Horário de cada mercado, ao lado de quem decide a hora da publicação. */
export function AgendaClocks() {
  const api = getAtlasApi()
  const { pushError } = useToast()
  const [open, setOpen] = useState(false)
  const [clocks, setClocks] = useState<WorldClock[] | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let active = true
    const load = () =>
      void getCachedSettings(api)
        .then((settings) => active && setClocks(normalizeWorldClocks(settings.worldClocks)))
        .catch(() => undefined)
    load()
    const stop = onSettingsChanged(load)
    return () => {
      active = false
      stop()
    }
  }, [api])

  async function save(next: WorldClock[]) {
    const previous = clocks
    const value = normalizeWorldClocks(next)
    setClocks(value)
    setSaving(true)
    try {
      setClocks(normalizeWorldClocks((await api.settings.update({ worldClocks: value })).worldClocks))
      notifySettingsChanged()
    } catch (error) {
      setClocks(previous)
      pushError(error, 'Falha ao salvar fusos horários')
    } finally {
      setSaving(false)
    }
  }

  // Sem a lista carregada, editar gravaria por cima dos fusos já escolhidos.
  if (!clocks) return null
  return (
    <section className="mb-5">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="agenda-clocks"
        onClick={() => setOpen((value) => !value)}
        className="inline-flex min-h-10 items-center gap-2 rounded-lg px-2 text-sm font-medium text-muted hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <Clock3 aria-hidden className="h-4 w-4" />
        Fusos horários
        <ChevronDown aria-hidden className={`h-4 w-4 ${open ? 'rotate-180' : ''}`} />
      </button>
      <div id="agenda-clocks" hidden={!open} className="mt-2 max-w-xl">
        {open ? <HomeMarketsCard clocks={clocks} saving={saving} onChange={(next) => void save(next)} /> : null}
      </div>
    </section>
  )
}
