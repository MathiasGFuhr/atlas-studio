import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Cloud, Link2 } from 'lucide-react'
import type { AiStudioComfyMode, ComfyConnectionInfo } from '@shared/comfy'
import { getAtlasApi } from '../../../lib/api'
import { StudioButton, StudioStatusBadge } from './studioDesign'

const CHANGED_EVENT = 'atlas:ai-studio-comfy-target-changed'

export type AiStudioComfyTarget = { mode: AiStudioComfyMode; url: string }

/** Onde as performances são geradas (Automático na RunPod ou o link do ComfyUI do usuário), sincronizado entre painéis. */
export function useAiStudioComfyTarget() {
  const api = getAtlasApi()
  const [target, setTarget] = useState<AiStudioComfyTarget | null>(null)

  const load = useCallback(async () => {
    const cfg = await api.comfy.getConfig()
    setTarget({ mode: cfg.aiStudioComfyMode, url: cfg.aiStudioComfyUrl })
  }, [api])

  useEffect(() => {
    void load().catch(() => setTarget({ mode: 'runpod_auto', url: '' }))
    const onChanged = () => void load().catch(() => undefined)
    window.addEventListener(CHANGED_EVENT, onChanged)
    return () => window.removeEventListener(CHANGED_EVENT, onChanged)
  }, [load])

  const save = useCallback(
    async (patch: Partial<AiStudioComfyTarget>) => {
      const cfg = await api.comfy.saveConfig({
        ...(patch.mode !== undefined ? { aiStudioComfyMode: patch.mode } : {}),
        ...(patch.url !== undefined ? { aiStudioComfyUrl: patch.url } : {}),
      })
      setTarget({ mode: cfg.aiStudioComfyMode, url: cfg.aiStudioComfyUrl })
      window.dispatchEvent(new Event(CHANGED_EVENT))
      return cfg
    },
    [api],
  )

  const ownUrl = target?.mode === 'own_url' && target.url.trim() ? target.url.trim() : null
  return { target, save, ownUrl }
}

export function StudioComfyTargetPicker({ onNotify }: { onNotify: (msg: string, tone?: 'ok' | 'error') => void }) {
  const api = getAtlasApi()
  const { target, save } = useAiStudioComfyTarget()
  const [draft, setDraft] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)
  const [conn, setConn] = useState<ComfyConnectionInfo | null>(null)

  if (!target) return null
  const urlValue = draft ?? target.url
  const isOwn = target.mode === 'own_url'

  async function choose(mode: AiStudioComfyMode) {
    if (mode === target?.mode) return
    try {
      await save({ mode })
      setConn(null)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  async function commitUrl() {
    if (draft === null || draft.trim() === target?.url) return
    try {
      await save({ url: draft.trim() })
      setDraft(null)
      setConn(null)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  async function testLink() {
    setTesting(true)
    try {
      const cfg = await save({ url: urlValue.trim() })
      setDraft(null)
      if (!cfg.aiStudioComfyUrl) {
        setConn({ ok: false, message: 'Cole o link do ComfyUI.' })
        return
      }
      setConn(await api.comfy.testConnection(cfg.aiStudioComfyUrl))
    } catch (err) {
      setConn({ ok: false, message: err instanceof Error ? err.message : String(err) })
    } finally {
      setTesting(false)
    }
  }

  const option = (mode: AiStudioComfyMode, icon: ReactNode, title: string, hint: string) => {
    const active = target.mode === mode
    return (
      <button
        type="button"
        role="radio"
        aria-checked={active}
        data-testid={`comfy-target-${mode}`}
        onClick={() => void choose(mode)}
        className={`flex min-w-0 flex-1 items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-left transition-colors duration-150 ease-atlas ${
          active ? 'border-accent bg-accent/10' : 'border-border-soft bg-card hover:border-border'
        }`}
      >
        <span className={`mt-0.5 ${active ? 'text-accent' : 'text-muted'}`}>{icon}</span>
        <span className="min-w-0">
          <span className="block text-[13px] font-semibold text-text">{title}</span>
          <span className="block text-[11px] leading-snug text-muted">{hint}</span>
        </span>
      </button>
    )
  }

  return (
    <section data-testid="comfy-target-picker" className="rounded-2xl bg-card px-5 py-4 shadow-card">
      <div className="mb-2.5 text-[12px] font-semibold uppercase tracking-wide text-muted">Onde gerar as performances</div>
      <div role="radiogroup" aria-label="Onde gerar as performances" className="flex flex-col gap-2 sm:flex-row">
        {option(
          'runpod_auto',
          <Cloud className="h-4 w-4" />,
          'Automático (RunPod)',
          'O Atlas contrata a GPU, prepara o ComfyUI, gera e desliga sozinho.',
        )}
        {option(
          'own_url',
          <Link2 className="h-4 w-4" />,
          'Meu ComfyUI (link)',
          'Cole a rota do seu ComfyUI. Nenhum Pod é criado pelo Atlas.',
        )}
      </div>
      {isOwn ? (
        <div className="mt-3 space-y-2">
          <div className="flex gap-2">
            <input
              type="url"
              value={urlValue}
              onChange={(e) => {
                setDraft(e.target.value)
                setConn(null)
              }}
              onBlur={() => void commitUrl()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void testLink()
              }}
              placeholder="https://xxxxxxxx-8188.proxy.runpod.net"
              spellCheck={false}
              data-testid="comfy-target-url"
              aria-label="Link do ComfyUI"
              className="min-w-0 flex-1 rounded-lg border border-border-soft bg-input px-3 py-2 font-mono text-[12px] text-text focus:border-accent"
            />
            <StudioButton
              size="md"
              variant="secondary"
              loading={testing}
              disabled={!urlValue.trim()}
              onClick={() => void testLink()}
              testId="comfy-target-test"
            >
              Testar
            </StudioButton>
          </div>
          {conn ? (
            <StudioStatusBadge
              compact
              tone={conn.ok ? 'success' : 'warning'}
              label={
                conn.ok
                  ? `Conectado${conn.gpu ? ` · ${conn.gpu}` : ''}${conn.vramTotalGb ? ` · ${Math.round(conn.vramTotalGb)} GB` : ''}`
                  : conn.message
              }
            />
          ) : !target.url ? (
            <p className="text-[11px] text-muted">
              Sem link salvo, o envio é recusado. O ComfyUI precisa ter os modelos do LTX-2.3 instalados.
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
