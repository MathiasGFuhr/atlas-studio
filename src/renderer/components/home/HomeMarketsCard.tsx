import { useEffect, useMemo, useState } from 'react'
import { Globe2, Moon, Plus, Sun, Trash2 } from 'lucide-react'
import type { WorldClock } from '@shared/worldClocks'
import {
  WORLD_CLOCK_CATALOG,
  createWorldClock,
  formatWorldClockDay,
  formatWorldClockOffset,
  formatWorldClockTime,
  getWorldClockCountryCode,
  isWorldClockDaytime,
  worldClockFlagUrl,
} from '@shared/worldClocks'
import { Card } from '../Card'
import { Modal } from '../Modal'
import { Button } from '../Button'
import { cn } from '../../lib/utils'

function FlagThumb({
  countryCode,
  daytime,
}: {
  countryCode: string | null
  daytime: boolean
}) {
  const [imgError, setImgError] = useState(false)
  const showFlag = Boolean(countryCode) && !imgError

  return (
    <div
      className={cn(
        'flex h-7 w-7 items-center justify-center overflow-hidden rounded-md border',
        showFlag
          ? 'border-border-soft bg-elevated'
          : daytime
            ? 'border-accent/25 bg-accent/12 text-accent'
            : 'border-border-soft bg-elevated text-muted',
      )}
    >
      {showFlag && countryCode ? (
        <img
          src={worldClockFlagUrl(countryCode)}
          alt=""
          className="h-full w-full object-cover"
          loading="lazy"
          decoding="async"
          onError={() => setImgError(true)}
        />
      ) : countryCode ? (
        <span className="font-mono text-[11px] font-semibold uppercase tracking-tight">
          {countryCode}
        </span>
      ) : (
        <Globe2 className="h-3.5 w-3.5" />
      )}
    </div>
  )
}

export function HomeMarketsCard({
  clocks,
  saving,
  onChange,
}: {
  clocks: WorldClock[]
  saving?: boolean
  onChange: (next: WorldClock[]) => void | Promise<void>
}) {
  const [now, setNow] = useState(() => new Date())
  const [addOpen, setAddOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [customLabel, setCustomLabel] = useState('')
  const [selectedZone, setSelectedZone] = useState(WORLD_CLOCK_CATALOG[0]?.timeZone ?? '')

  useEffect(() => {
    let timer = 0
    const schedule = () => {
      const msUntilNextMinute = 60_000 - (Date.now() % 60_000) + 40
      timer = window.setTimeout(() => {
        setNow(new Date())
        schedule()
      }, msUntilNextMinute)
    }
    schedule()
    return () => window.clearTimeout(timer)
  }, [])

  const filteredCatalog = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return WORLD_CLOCK_CATALOG
    return WORLD_CLOCK_CATALOG.filter(
      (item) =>
        item.label.toLowerCase().includes(needle) ||
        item.timeZone.toLowerCase().includes(needle) ||
        item.region.toLowerCase().includes(needle),
    )
  }, [query])

  const selectedCatalog = WORLD_CLOCK_CATALOG.find((item) => item.timeZone === selectedZone)
  const visible = clocks.slice(0, 6)

  async function handleAdd() {
    const label = customLabel.trim() || selectedCatalog?.label || ''
    const clock = createWorldClock(label, selectedZone)
    if (!clock) return
    await onChange([...clocks, clock])
    setAddOpen(false)
  }

  return (
    <>
      <Card padding="md" className="flex shrink-0 flex-col">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-text">
            Fusos horários
          </h2>
          <button
            type="button"
            onClick={() => {
              setQuery('')
              setCustomLabel('')
              setSelectedZone(WORLD_CLOCK_CATALOG[0]?.timeZone ?? '')
              setAddOpen(true)
            }}
            disabled={saving}
            className="inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md border border-border-soft bg-elevated px-2 text-xs font-medium text-muted transition-colors hover:border-border hover:bg-hover hover:text-text disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            Adicionar
          </button>
        </div>

        <div className="flex flex-col gap-1.5">
          {visible.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border-soft px-4 py-6 text-center">
              <p className="text-sm font-medium text-text">Nenhum fuso configurado</p>
              <p className="mt-1 text-xs text-muted">
                Adicione mercados para publicar no horário certo.
              </p>
            </div>
          ) : (
            visible.map((clock) => {
              const daytime = isWorldClockDaytime(now, clock.timeZone)
              const countryCode = getWorldClockCountryCode(clock.timeZone, clock.label)
              return (
                <div
                  key={clock.id}
                  className="group relative flex items-center gap-2.5 rounded-lg border border-border-soft bg-elevated/40 px-2.5 py-2 transition-colors hover:border-border hover:bg-elevated/70"
                >
                  <div className="relative h-7 w-7 shrink-0">
                    <FlagThumb countryCode={countryCode} daytime={daytime} />
                    <span
                      className={cn(
                        'absolute -bottom-1 -right-1 flex h-3.5 w-3.5 items-center justify-center rounded-full border border-card',
                        daytime ? 'bg-accent text-on-accent' : 'bg-hover text-muted',
                      )}
                      title={daytime ? 'Dia' : 'Noite'}
                    >
                      {daytime ? (
                        <Sun className="h-2 w-2" strokeWidth={2.5} />
                      ) : (
                        <Moon className="h-2 w-2" strokeWidth={2.5} />
                      )}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium text-text">
                      {clock.label}
                    </p>
                    <p className="truncate text-xs text-muted">
                      {formatWorldClockDay(now, clock.timeZone)} · {formatWorldClockOffset(now, clock.timeZone)}
                    </p>
                  </div>

                  <p className="shrink-0 text-[16px] font-semibold leading-none tabular-nums tracking-[-0.02em] text-text">
                    {formatWorldClockTime(now, clock.timeZone)}
                  </p>

                  <button
                    type="button"
                    className="ml-0.5 rounded p-1 text-muted-2 opacity-0 transition-opacity hover:bg-hover hover:text-danger group-hover:opacity-100"
                    aria-label={`Remover ${clock.label}`}
                    disabled={saving}
                    onClick={() => void onChange(clocks.filter((item) => item.id !== clock.id))}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              )
            })
          )}
        </div>
      </Card>

      <Modal
        open={addOpen}
        title="Adicionar fuso"
        onClose={() => setAddOpen(false)}
        footer={
          <>
            <Button type="button" variant="ghost" onClick={() => setAddOpen(false)}>
              Cancelar
            </Button>
            <Button type="button" disabled={saving || !selectedZone} onClick={() => void handleAdd()}>
              Adicionar
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Buscar cidade ou fuso..."
            className="h-10 w-full rounded-lg border border-border-soft bg-input px-3 text-sm text-text placeholder:text-muted-2 focus:border-accent/50 focus:outline-none"
          />
          <input
            value={customLabel}
            onChange={(event) => setCustomLabel(event.target.value)}
            placeholder="Nome personalizado (opcional)"
            className="h-10 w-full rounded-lg border border-border-soft bg-input px-3 text-sm text-text placeholder:text-muted-2 focus:border-accent/50 focus:outline-none"
          />
          <ul className="max-h-56 space-y-1 overflow-y-auto">
            {filteredCatalog.map((item) => (
              <li key={item.timeZone}>
                <button
                  type="button"
                  className={cn(
                    'flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm',
                    selectedZone === item.timeZone
                      ? 'bg-accent/12 ring-1 ring-accent/25'
                      : 'hover:bg-hover',
                  )}
                  onClick={() => setSelectedZone(item.timeZone)}
                >
                  <span className="font-medium text-text">{item.label}</span>
                  <span className="text-xs text-muted">{item.region}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </Modal>
    </>
  )
}
