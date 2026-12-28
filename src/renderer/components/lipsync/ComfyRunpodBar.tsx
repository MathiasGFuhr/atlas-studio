import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Clapperboard, FileJson, KeyRound, PlugZap, Power, RefreshCw, Zap } from 'lucide-react'
import type { ComfyBuiltInPreset, ComfyConfig, ComfyConnectionInfo } from '@shared/comfy'
import {
  COMFY_BUILT_IN_PRESETS,
  COMFY_WORKFLOW_PRESET_LABELS,
  DEFAULT_COMFY_CONFIG,
} from '@shared/comfy'
import { toUserFacingError } from '@shared/userFacingError'
import { Button } from '../Button'
import { getAtlasApi } from '../../lib/api'
import { useToast } from '../Toast'
import { useComfyQueue } from '../../hooks/useComfyQueue'
import { cn } from '../../lib/utils'

interface ComfyRunpodBarProps {
  onGenerate?: () => void
  generateDisabled?: boolean
  isGenerating?: boolean
  /** Embutido dentro de outro painel (ex.: Produção de vídeos do Atlas Preview): sem borda de card aninhado. */
  embedded?: boolean
  /** Bloqueia troca de modelo, modo de GPU e URL enquanto um lote ComfyUI deste painel está ativo. */
  locked?: boolean
  /** Notifica o painel pai quando a configuração ComfyUI é salva. */
  onConfigChange?: (next: ComfyConfig) => void
  /** Endereço só deste projeto (Atlas Preview). Sem isto, vale o endereço geral das Configurações. */
  projectUrl?: { value: string; save: (url: string) => Promise<string> }
  /** Ação opcional no lado direito quando `onGenerate` não é usado. */
  trailingAction?: ReactNode
}

/** Configuração de execução e entrada para a geração do projeto LipSync. */
export function ComfyRunpodBar({
  onGenerate,
  generateDisabled = false,
  isGenerating = false,
  embedded = false,
  locked = false,
  onConfigChange,
  trailingAction,
  projectUrl,
}: ComfyRunpodBarProps) {
  const api = getAtlasApi()
  const { push, pushError } = useToast()
  const queue = useComfyQueue()
  const [config, setConfig] = useState<ComfyConfig>(queue.config ?? DEFAULT_COMFY_CONFIG)
  const scoped = Boolean(projectUrl)
  const [baseUrl, setBaseUrl] = useState(projectUrl ? projectUrl.value : queue.config?.baseUrl ?? '')
  const [connection, setConnection] = useState<ComfyConnectionInfo | null>(null)
  const [comfyAuthToken, setComfyAuthToken] = useState('')
  const [showAuthInput, setShowAuthInput] = useState(false)
  const [busy, setBusy] = useState(false)
  const savedUrl = projectUrl ? projectUrl.value : config.baseUrl
  const dirty = baseUrl.trim() !== savedUrl
  /** O endereço geral nunca entra no campo de um projeto que tem o seu. */
  const showGlobalUrl = (url: string) => { if (!scoped) setBaseUrl(url) }
  const autoTried = useRef(false)

  useEffect(() => {
    if (!queue.config) return
    setConfig(queue.config)
    if (!dirty) showGlobalUrl(queue.config.baseUrl)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue.config, dirty])

  useEffect(() => {
    if (projectUrl) setBaseUrl(projectUrl.value)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectUrl?.value])

  async function saveUrl(nextUrl = baseUrl): Promise<ComfyConfig | null> {
    try {
      if (projectUrl) {
        const url = await projectUrl.save(nextUrl)
        setBaseUrl(url)
        return { ...config, baseUrl: url }
      }
      const next = await api.comfy.saveConfig({
        baseUrl: nextUrl,
        queueSize: config.queueSize,
        durationPadding: config.durationPadding,
        trimToAudio: config.trimToAudio,
      })
      setConfig(next)
      setBaseUrl(next.baseUrl)
      queue.setConfig(next)
      onConfigChange?.(next)
      return next
    } catch (error) {
      pushError(error, 'Não foi possível salvar a URL do ComfyUI.')
      return null
    }
  }

  async function discoverUrl(fromAuto = false) {
    setBusy(true)
    setConnection(null)
    try {
      const result = await api.comfy.discoverUrl()
      const next = await api.comfy.getConfig()
      setConfig(next)
      showGlobalUrl(next.baseUrl)
      queue.setConfig(next)
      onConfigChange?.(next)
      setConnection(result.connection)
      if (result.changed) push(result.message, result.ok ? 'success' : 'error')
      else if (!fromAuto && result.ok) push('ComfyUI conectado.', 'success')
      else if (!fromAuto && !result.ok) push(result.message, 'error')
    } catch (error) {
      if (!fromAuto) pushError(error, 'Não foi possível puxar a URL do RunPod.')
      else setConnection({ ok: false, message: toUserFacingError(error, 'Não foi possível puxar a URL do RunPod.') })
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (scoped || locked || autoTried.current || dirty || queue.config?.lipsyncRunpodAutomatic || !queue.config?.hasRunpodApiKey) return
    autoTried.current = true
    void discoverUrl(true)
    // Só na primeira carga da aba, quando a chave já está salva.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locked, queue.config?.hasRunpodApiKey, queue.config?.lipsyncRunpodAutomatic, dirty])

  async function testConnection() {
    setBusy(true)
    setConnection(null)
    try {
      const saved = dirty ? await saveUrl() : { ...config, baseUrl: savedUrl }
      if (!saved) return
      const result = await api.comfy.testConnection(saved.baseUrl)
      setConnection(result)
      if (result.ok) push('ComfyUI conectado.', 'success')
    } finally {
      setBusy(false)
    }
  }

  async function saveAuthAndTest() {
    if (!comfyAuthToken.trim()) return
    setBusy(true)
    setConnection(null)
    try {
      if (scoped && dirty) await saveUrl()
      const next = await api.comfy.saveConfig({
        ...(scoped ? {} : { baseUrl }),
        queueSize: config.queueSize,
        durationPadding: config.durationPadding,
        trimToAudio: config.trimToAudio,
        comfyAuthToken: comfyAuthToken.trim(),
      })
      setComfyAuthToken('')
      setConfig(next)
      showGlobalUrl(next.baseUrl)
      queue.setConfig(next)
      onConfigChange?.(next)
      const result = await api.comfy.testConnection(scoped ? baseUrl.trim() : next.baseUrl)
      setConnection(result)
      if (result.ok) {
        setShowAuthInput(false)
        push('ComfyUI autenticado e conectado.', 'success')
      }
    } catch (error) {
      pushError(error, 'Não foi possível salvar a senha/token do ComfyUI.')
    } finally {
      setBusy(false)
    }
  }

  async function clearAuth() {
    setBusy(true)
    try {
      const next = await api.comfy.saveConfig({ comfyAuthToken: '' })
      setComfyAuthToken('')
      setConfig(next)
      queue.setConfig(next)
      onConfigChange?.(next)
      push('Voltou para a senha padrão do ComfyUI.', 'success')
    } catch (error) {
      pushError(error, 'Não foi possível remover a senha/token do ComfyUI.')
    } finally {
      setBusy(false)
    }
  }

  async function importWorkflow() {
    setBusy(true)
    try {
      const next = await api.comfy.importWorkflow()
      if (!next) return
      setConfig(next)
      showGlobalUrl(next.baseUrl)
      queue.setConfig(next)
      onConfigChange?.(next)
      push(`Workflow ${next.workflowName} importado.`, 'success')
    } catch (error) {
      pushError(error, 'Não foi possível importar o workflow.')
    } finally {
      setBusy(false)
    }
  }

  async function selectPreset(preset: ComfyBuiltInPreset) {
    if (config.workflowPreset === preset) return
    setBusy(true)
    try {
      const next = await api.comfy.saveConfig({ workflowPreset: preset })
      setConfig(next)
      if (!dirty) showGlobalUrl(next.baseUrl)
      queue.setConfig(next)
      onConfigChange?.(next)
      push(`Workflow ${COMFY_WORKFLOW_PRESET_LABELS[preset]} selecionado.`, 'success')
    } catch (error) {
      pushError(error, 'Não foi possível trocar o modelo do workflow.')
    } finally {
      setBusy(false)
    }
  }

  async function selectRunpodMode(automatic: boolean) {
    if (Boolean(config.lipsyncRunpodAutomatic) === automatic) return
    setBusy(true)
    setConnection(null)
    try {
      const saved = await api.comfy.saveConfig({ lipsyncRunpodAutomatic: automatic })
      setConfig(saved)
      queue.setConfig(saved)
      onConfigChange?.(saved)
      setShowAuthInput(false)
    } catch (error) {
      pushError(error, 'Não foi possível alterar o modo de GPU.')
    } finally { setBusy(false) }
  }

  async function toggleAutoStopManualPod() {
    const nextValue = !(config.runpodAutoStopManualPod !== false)
    setBusy(true)
    try {
      const saved = await api.comfy.saveConfig({ runpodAutoStopManualPod: nextValue })
      setConfig(saved)
      queue.setConfig(saved)
      onConfigChange?.(saved)
      push(
        nextValue
          ? config.hasRunpodApiKey
            ? 'O Pod será desligado e apagado quando o clipe terminar.'
            : 'Ativado. Falta salvar a chave da RunPod nas Configurações para funcionar.'
          : 'O Pod vai continuar ligado e cobrando depois do clipe.',
        nextValue && config.hasRunpodApiKey ? 'success' : 'default',
      )
    } catch (error) {
      pushError(error, 'Não foi possível atualizar o desligamento automático do Pod.')
    } finally {
      setBusy(false)
    }
  }

  const autoStopManual = config.runpodAutoStopManualPod !== false
  const activeWorkflowLabel =
    config.workflowPreset === 'custom'
      ? config.workflowName || 'Personalizado'
      : COMFY_WORKFLOW_PRESET_LABELS[config.workflowPreset]

  const automatic = Boolean(config.lipsyncRunpodAutomatic)
  const hint = automatic
    ? !config.hasRunpodApiKey ? 'Salve a chave RunPod nas Configurações para usar GPU automática.'
      : `GPU exclusiva por projeto · Até US$ ${config.runpodMaxUsdPerHour.toFixed(2)}/h por GPU · Disco local do Pod · Desliga e apaga após os downloads.`
    : connection
    ? connection.ok
      ? [
          connection.message,
          activeWorkflowLabel,
          connection.gpu,
          connection.vramTotalGb ? `${connection.vramTotalGb} GB` : '',
        ]
          .filter(Boolean)
          .join(' · ')
      : connection.message
    : scoped
      ? `Endereço só deste projeto. Modelo ativo: ${activeWorkflowLabel}${autoStopManual ? ' · Desliga e apaga o Pod ao concluir.' : ''}`
    : config.hasRunpodApiKey
      ? `A URL é puxada sozinha quando o pod liga. Modelo ativo: ${activeWorkflowLabel}${autoStopManual ? ' · Desliga e apaga o Pod ao concluir.' : ''}`
      : `Modelo ativo: ${activeWorkflowLabel} · Cole a chave da API do RunPod nas Configurações (uma vez) para puxar a URL e desligar o Pod sozinho.`

  return (
    <div
      className={cn(
        'min-w-0 shrink-0',
        embedded
          ? 'ap-comfy-bar border-t border-border-soft pt-3'
          : 'mb-3 rounded-xl border border-border-soft bg-card px-4 py-3',
      )}
    >
      <div className="flex flex-wrap items-end justify-between gap-x-5 gap-y-3">
        <div className="flex min-w-0 flex-wrap items-end gap-x-4 gap-y-3">
          <div className="min-w-0">
            <p className="mb-1.5 text-xs font-medium text-muted">Modelo</p>
            <div
              role="group"
              aria-label="Versão do workflow LTX"
              className="flex flex-wrap items-center gap-0.5 rounded-lg border border-border-soft bg-topbar p-1"
            >
              {COMFY_BUILT_IN_PRESETS.map((preset) => {
                const active = config.workflowPreset === preset
                return (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={active}
                    disabled={busy || locked}
                    title={locked ? 'Encerre o lote ComfyUI atual para trocar o modelo.' : undefined}
                    onClick={() => void selectPreset(preset)}
                    className={cn(
                      'h-7 rounded-md px-2.5 text-xs font-semibold transition-colors disabled:opacity-50',
                      active ? 'bg-accent/15 text-accent' : 'text-muted hover:bg-hover hover:text-text',
                    )}
                  >
                    {COMFY_WORKFLOW_PRESET_LABELS[preset]}
                  </button>
                )
              })}
              {config.workflowPreset === 'custom' ? (
                <span
                  className="inline-flex h-7 items-center rounded-md bg-accent/15 px-2.5 text-xs font-semibold text-accent"
                  title={config.workflowName}
                >
                  Custom
                </span>
              ) : null}
            </div>
          </div>
          <div className="min-w-0">
            <p className="mb-1.5 text-xs font-medium text-muted">Execução</p>
            <div role="group" aria-label="Modo de GPU" className="inline-flex min-h-9 flex-wrap items-center gap-0.5 rounded-lg border border-border-soft bg-topbar p-1">
              <button type="button" aria-pressed={automatic} disabled={busy || locked} title={locked ? 'Encerre o lote ComfyUI atual para trocar o modo de GPU.' : undefined} onClick={() => void selectRunpodMode(true)} className={cn('flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-semibold disabled:opacity-50', automatic ? 'bg-accent/15 text-accent' : 'text-muted hover:bg-hover hover:text-text')}>
                <Zap className="h-3.5 w-3.5" /> GPU automática
              </button>
              <button type="button" aria-pressed={!automatic} disabled={busy || locked} title={locked ? 'Encerre o lote ComfyUI atual para trocar o modo de GPU.' : undefined} onClick={() => void selectRunpodMode(false)} className={cn('h-7 rounded-md px-2.5 text-xs font-semibold disabled:opacity-50', !automatic ? 'bg-accent/15 text-accent' : 'text-muted hover:bg-hover hover:text-text')}>URL manual</button>
            </div>
          </div>
          {!config.workflowMapping ? (
            <Button
              variant="secondary"
              className="h-9 px-3 py-0 text-xs"
              icon={<FileJson className="h-3.5 w-3.5" />}
              disabled={busy || locked}
              onClick={() => void importWorkflow()}
            >
              Workflow
            </Button>
          ) : null}
        </div>
        {onGenerate ? (
          <Button
            variant="primary"
            className="ml-auto h-10 min-w-[10.5rem] px-5 py-0"
            icon={<Clapperboard className="h-4 w-4" />}
            disabled={generateDisabled || (!isGenerating && busy)}
            title={isGenerating
              ? 'Abre a fila de geração do projeto.'
              : 'Revise e confirme a geração de todas as cenas prontas. Os vídeos serão gravados na pasta lipsync do projeto.'}
            onClick={onGenerate}
          >
            {isGenerating ? 'Acompanhar geração' : 'Gerar LipSync'}
          </Button>
        ) : trailingAction ? (
          <div className="ml-auto flex shrink-0 items-center gap-2">{trailingAction}</div>
        ) : null}
      </div>
      {!automatic ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border-soft pt-3">
          <label className="flex min-w-0 flex-1 basis-60 items-center gap-2">
            <span className="shrink-0 text-xs font-medium text-muted">RunPod</span>
            <input
              value={baseUrl}
              disabled={busy || locked}
              onChange={(event) => {
                setBaseUrl(event.target.value)
                setConnection(null)
              }}
              onBlur={() => {
                if (dirty) void saveUrl()
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  void (config.hasRunpodApiKey && !scoped ? discoverUrl() : testConnection())
                }
              }}
              placeholder="https://<id-do-pod>-8188.proxy.runpod.net"
              spellCheck={false}
              className="h-9 min-w-0 flex-1 rounded-lg border border-border-soft bg-input px-3 font-mono text-xs text-text placeholder:text-muted-2 focus:border-accent/60 focus:outline-none disabled:opacity-50"
            />
          </label>
          {config.hasRunpodApiKey && !scoped ? (
            <Button
              variant="secondary"
              className="h-9 px-3 py-0 text-xs"
              icon={<RefreshCw className={cn('h-3.5 w-3.5', busy && 'animate-spin')} />}
              disabled={busy || locked}
              onClick={() => void discoverUrl()}
            >
              Atualizar
            </Button>
          ) : null}
          <Button
            variant="secondary"
            className="h-9 px-3 py-0 text-xs"
            icon={<PlugZap className="h-3.5 w-3.5" />}
            disabled={busy || !baseUrl.trim()}
            onClick={() => void testConnection()}
          >
            Testar
          </Button>
          <button
            type="button"
            role="switch"
            aria-checked={autoStopManual}
            disabled={busy}
            title={
              config.hasRunpodApiKey
                ? 'Dois minutos depois que o último vídeo baixar, o Pod é desligado e apagado na RunPod. Arquivos guardados só dentro do Pod são perdidos.'
                : 'Requer a RunPod API Key salva em Configurações → ComfyUI / RunPod.'
            }
            onClick={() => void toggleAutoStopManualPod()}
            className={cn(
              'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors disabled:opacity-45',
              autoStopManual
                ? 'border-accent/40 bg-accent/12 text-accent'
                : 'border-border-soft bg-topbar text-muted hover:bg-hover hover:text-text',
            )}
          >
            <Power className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Desligar e apagar Pod ao terminar</span>
          </button>
          {config.hasComfyAuth ? (
            <Button
              variant="secondary"
              className="h-9 border-accent/40 px-2.5 py-0 text-xs text-accent"
              icon={<KeyRound className="h-3.5 w-3.5" />}
              disabled={busy}
              title="Senha personalizada salva no ComfyUI"
              onClick={() => setShowAuthInput((prev) => !prev)}
            >
              Auth custom
            </Button>
          ) : null}
        </div>
      ) : null}
      {!automatic && (showAuthInput || Boolean(connection && !connection.ok && /401/.test(connection.message))) ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-bg/40 p-2">
          <KeyRound className="h-3.5 w-3.5 shrink-0 text-muted" />
          <input
            type="password"
            value={comfyAuthToken}
            onChange={(event) => setComfyAuthToken(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && comfyAuthToken.trim()) {
                event.preventDefault()
                void saveAuthAndTest()
              }
            }}
            placeholder={
              config.hasComfyAuth
                ? 'Senha personalizada salva — cole outra ou volte ao padrão'
                : 'Este Pod não aceitou admin:comfyui_password — informe outra (usuario:senha ou token)'
            }
            autoComplete="off"
            spellCheck={false}
            className="h-8 min-w-[14rem] flex-1 rounded-lg border border-border bg-bg/60 px-2.5 text-xs text-text placeholder:text-muted-2 focus:border-accent/60 focus:outline-none"
          />
          <Button
            variant="secondary"
            className="h-8 px-3 py-0 text-xs"
            disabled={busy || !comfyAuthToken.trim()}
            onClick={() => void saveAuthAndTest()}
          >
            Salvar e testar
          </Button>
          {config.hasComfyAuth ? (
            <Button
              variant="secondary"
              className="h-8 px-2.5 py-0 text-xs"
              disabled={busy}
              onClick={() => void clearAuth()}
            >
              Usar padrão
            </Button>
          ) : null}
        </div>
      ) : null}
      <p className={cn('mt-2 text-xs', connection && !connection.ok ? 'text-danger' : 'text-muted')}>
        {hint}
      </p>
    </div>
  )
}
