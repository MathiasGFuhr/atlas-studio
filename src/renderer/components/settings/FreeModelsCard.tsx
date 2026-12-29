import { useCallback, useEffect, useState } from 'react'
import type { AiModelsSnapshot, AiUsageEntry } from '@shared/aiModels/contracts'
import { toUserFacingError } from '@shared/userFacingError'
import { getAtlasApi } from '../../lib/api'
import { notifySettingsChanged } from '../../lib/settingsEvents'
import { Button } from '../Button'
import { Card } from '../Card'
import { FreeModelsPanel, type FreeModelsActions, type NoticePlace, type FreeModelsNotice } from './FreeModelsPanel'

const MAX_TIMER_MS = 2_147_483_647

export function FreeModelsCard() {
  const api = getAtlasApi()
  const [snapshot, setSnapshot] = useState<AiModelsSnapshot | null>(null)
  const [usage, setUsage] = useState<AiUsageEntry[]>([])
  const [loadFailed, setLoadFailed] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<FreeModelsNotice | null>(null)

  const load = useCallback(async () => {
    try {
      const [nextSnapshot, nextUsage] = await Promise.all([api.aiModels.getSnapshot(), api.aiModels.listUsage()])
      setSnapshot(nextSnapshot)
      setUsage(nextUsage)
      setLoadFailed(false)
    } catch {
      setLoadFailed(true)
    }
  }, [api])

  useEffect(() => { void load() }, [load])

  // A pausa acaba sozinha: relê o estado na hora marcada.
  useEffect(() => {
    const ends = (snapshot?.providers ?? []).flatMap((provider) => provider.pausedUntil ? [Date.parse(provider.pausedUntil)] : [])
    if (ends.length === 0) return
    const timer = setTimeout(() => void load(), Math.min(Math.max(Math.min(...ends) - Date.now() + 500, 500), MAX_TIMER_MS))
    return () => clearTimeout(timer)
  }, [snapshot, load])

  async function run(name: string, place: NoticePlace, work: () => Promise<{ snapshot: AiModelsSnapshot; ok: boolean; text: string }>): Promise<boolean> {
    if (busy) return false
    setBusy(name)
    setNotice(null)
    try {
      const result = await work()
      setSnapshot(result.snapshot)
      setNotice({ place, ok: result.ok, text: result.text })
      setUsage(await api.aiModels.listUsage().catch(() => usage))
      notifySettingsChanged()
      return true
    } catch (error) {
      setNotice({ place, ok: false, text: toUserFacingError(error, 'Não foi possível concluir. Tente de novo.') })
      return false
    } finally {
      setBusy(null)
    }
  }

  const done = (next: AiModelsSnapshot, text: string) => ({ snapshot: next, ok: true, text })
  const on: FreeModelsActions = {
    setEnabled: (enabled) => run('enabled', 'enabled', async () => done(await api.aiModels.setEnabled(enabled), enabled ? 'Ligado. Nada é enviado até você testar.' : 'Desligado.')),
    setAutoRotate: (autoRotate) => run('autoRotate', 'enabled', async () => done(
      await api.aiModels.setAutoRotate(autoRotate),
      autoRotate
        ? 'Rodízio automático ligado: ao acabar a cota de uma IA gratuita, o Atlas continua na próxima conectada.'
        : 'Rodízio automático desligado: cada pedido usa apenas a IA escolhida.',
    )),
    saveKey: (input) => run(`save:${input.provider}`, input.provider, async () => done(await api.aiModels.saveKey(input), 'Chave salva. Use Testar para conferir.')),
    clearKey: (provider) => run(`clear:${provider}`, provider, async () => done(await api.aiModels.clearKey(provider), 'Chave removida deste computador.')),
    syncCatalog: () => run('catalog', 'catalog', async () => done(await api.aiModels.syncCatalog(), 'Catálogo atualizado.')),
    test: (provider) => run(`test:${provider}`, provider, async () => {
      const result = await api.aiModels.testProvider(provider)
      return { snapshot: result.snapshot, ok: result.outcome === 'ok', text: result.message }
    }),
  }

  if (!snapshot) {
    return (
      <Card>
        <h3 className="text-base font-semibold text-ivory">Modelos gratuitos</h3>
        {loadFailed ? (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <p role="alert" className="text-sm text-danger">Não foi possível carregar os modelos gratuitos.</p>
            <Button variant="secondary" onClick={() => void load()}>Tentar de novo</Button>
          </div>
        ) : <p role="status" className="mt-3 text-sm text-muted">Carregando…</p>}
      </Card>
    )
  }
  return <FreeModelsPanel snapshot={snapshot} usage={usage} busy={busy} notice={notice} on={on} />
}
