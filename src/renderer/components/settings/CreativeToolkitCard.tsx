import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  CheckCircle2,
  Cpu,
  Download,
  ExternalLink,
  HardDrive,
  Layers,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  AlertCircle,
} from 'lucide-react'
import {
  RESOURCE_STATE_LABELS_PT,
  type CreativeResourceCategory,
  type CreativeResourceManifest,
  type CreativeResourceState,
  type CreativeRuntimeSnapshot,
} from '@shared/creativeRuntime/types'
import { Card } from '../Card'
import { Button } from '../Button'
import { getAtlasApi } from '../../lib/api'
import { useToast } from '../Toast'
import { cn } from '../../lib/utils'

const CATEGORY_LABELS: Record<CreativeResourceCategory, string> = {
  composition_engine: 'Motor de Composição',
  ai_model: 'Modelo Neural',
  library: 'Biblioteca',
  executable: 'Executável',
  mcp_server: 'Servidor MCP',
  adapter: 'Adaptador',
  execution_env: 'Ambiente Isolado',
  typography_resource: 'Tipografia & Recursos',
  dependency: 'Dependência',
  creative_script: 'Script Criativo',
  render_output: 'Renderização',
  external_asset: 'Mídia Externa',
  temp_workspace: 'Workspace',
}

const STATE_BADGE_STYLE: Record<CreativeResourceState, string> = {
  ready: 'bg-accent-subtle text-accent border-accent/30',
  available: 'bg-info-subtle text-info border-info/30',
  preparing: 'bg-warning-subtle text-warning border-warning/30',
  validating: 'bg-warning-subtle text-warning border-warning/30',
  update_available: 'bg-warning-subtle text-warning border-warning/30',
  unavailable_in_env: 'bg-surface text-muted border-border-soft',
}

function formatBytes(bytes: number | null): string {
  if (!bytes || bytes <= 0) return '—'
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

const INSTALLABLE_RESOURCE_TO_DEP: Record<string, string> = {
  'three-webgl-shaders': 'three-webgl-shaders',
  'opencv-vision': 'opencv-vision',
  pyscenedetect: 'pyscenedetect',
  'depth-anything-v2-small': 'depth-anything-v2-small-onnx',
  'music-intelligence-advanced': 'librosa-audio',
}

export function CreativeToolkitCard() {
  const api = getAtlasApi()
  const { push, pushError } = useToast()
  const [snapshot, setSnapshot] = useState<CreativeRuntimeSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [preparingId, setPreparingId] = useState<string | null>(null)
  const [filterState, setFilterState] = useState<'all' | 'ready' | 'available' | 'unavailable_in_env'>('all')
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const loadSnapshot = useCallback(
    async (forceRefresh = false) => {
      if (!api.creativeRuntime?.getSnapshot) {
        setLoading(false)
        return
      }
      if (forceRefresh) setRefreshing(true)
      try {
        const snap = await api.creativeRuntime.getSnapshot({ forceRefresh })
        setSnapshot(snap)
      } catch (error) {
        pushError(error, 'Não foi possível inspecionar o Atlas Creative Runtime.')
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [api, pushError],
  )

  useEffect(() => {
    void loadSnapshot(false)
  }, [loadSnapshot])

  const filteredResources = useMemo(() => {
    if (!snapshot) return []
    if (filterState === 'all') return snapshot.resources
    return snapshot.resources.filter((r) => r.installState === filterState)
  }, [snapshot, filterState])

  async function handlePrepare(resource: CreativeResourceManifest) {
    const depId = INSTALLABLE_RESOURCE_TO_DEP[resource.id]
    if (!depId || !api.creativeRuntime?.prepareDependency) return
    setPreparingId(resource.id)
    try {
      const res = await api.creativeRuntime.prepareDependency({ dependencyId: depId })
      if (res.ok) {
        push(`${resource.name} preparado e validado no ambiente isolado.`, 'success')
      } else {
        push(res.validationDetail || res.error || `Falha ao preparar ${resource.name}.`, 'error')
      }
      await loadSnapshot(true)
    } catch (error) {
      pushError(error, `Não foi possível preparar ${resource.name}.`)
    } finally {
      setPreparingId(null)
    }
  }

  return (
    <Card id="creative-toolkit" className="scroll-mt-4">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border-soft pb-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-accent" />
            <h3 className="text-sm font-semibold text-text">Creative Toolkit & Open Runtime</h3>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Ecossistema isolado de motores gráficos, visão computacional, modelos neurais comerciais,
            fontes SIL OFL e servidores MCP disponibilizados dinamicamente aos diretores de IA.
          </p>
        </div>
        <Button
          variant="secondary"
          className="px-3 py-1.5 text-xs"
          icon={<RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />}
          onClick={() => void loadSnapshot(true)}
          disabled={refreshing || loading}
        >
          Revalidar ambiente
        </Button>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 py-8 text-xs text-muted">
          <Loader2 className="h-4 w-4 animate-spin text-accent" />
          Sondando bibliotecas, modelos e executáveis isolados...
        </div>
      ) : !snapshot ? (
        <div className="py-6 text-xs text-muted">
          Creative Runtime indisponível neste modo de pré-visualização.
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          {/* Resumo técnico compacto de ambiente e capacidade */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div className="rounded-xl border border-border-soft bg-surface/60 px-3.5 py-2.5">
              <div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-muted-2">
                <CheckCircle2 className="h-3.5 w-3.5 text-accent" />
                Ferramentas Prontas
              </div>
              <div className="mt-1 text-base font-semibold text-text">
                {snapshot.summary.readyCount}
                <span className="ml-1 text-xs font-normal text-muted">
                  / {snapshot.summary.totalResources} integradas
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-border-soft bg-surface/60 px-3.5 py-2.5">
              <div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-muted-2">
                <Cpu className="h-3.5 w-3.5 text-accent" />
                Hardware Detectado
              </div>
              <div className="mt-1 truncate text-xs font-medium text-text" title={snapshot.hardware.gpuName || snapshot.hardware.cpuModel}>
                {snapshot.hardware.cpuCores} núcleos · {snapshot.hardware.ramTotalGb} GB RAM
              </div>
              <div className="truncate text-xs text-muted">
                {snapshot.hardware.gpuName
                  ? `${snapshot.hardware.gpuName} (${snapshot.hardware.gpuVramMb ?? '?'} MB)`
                  : 'Modo CPU / SwiftShader'}
              </div>
            </div>

            <div className="rounded-xl border border-border-soft bg-surface/60 px-3.5 py-2.5">
              <div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-muted-2">
                <HardDrive className="h-3.5 w-3.5 text-accent" />
                Raiz Isolada Compartilhada
              </div>
              <div className="mt-1 truncate font-mono text-xs text-text" title={snapshot.runtimeHome}>
                {snapshot.runtimeHome}
              </div>
              <div className="text-xs text-muted">
                {snapshot.hardware.runtimeDriveFreeGb != null
                  ? `${snapshot.hardware.runtimeDriveFreeGb} GB livres no volume`
                  : 'Cache compartilhado entre produções'}
              </div>
            </div>
          </div>

          {/* Filtros limpos por estado */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['all', `Todas (${snapshot.summary.totalResources})`],
                ['ready', `Prontas (${snapshot.summary.readyCount})`],
                ['available', `Disponíveis (${snapshot.summary.availableToPrepareCount})`],
                ['unavailable_in_env', `Indisponíveis (${snapshot.summary.unavailableCount})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilterState(key)}
                className={cn(
                  'rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors',
                  filterState === key
                    ? 'border-accent/40 bg-accent-subtle text-accent'
                    : 'border-border-soft bg-surface/40 text-muted hover:text-text',
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Lista estruturada das ferramentas */}
          <div className="divide-y divide-border-soft rounded-xl border border-border-soft bg-surface/40">
            {filteredResources.map((res) => {
              const isExpanded = expandedId === res.id
              const canPrepare = Boolean(INSTALLABLE_RESOURCE_TO_DEP[res.id] && res.installState === 'available')
              const isPreparing = preparingId === res.id || res.installState === 'preparing'

              return (
                <div key={res.id} className="px-3.5 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : res.id)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-text">{res.name}</span>
                        <span className="rounded bg-elevated px-1.5 py-0.5 text-xs font-medium text-muted">
                          {CATEGORY_LABELS[res.category] || res.category}
                        </span>
                        <span className="font-mono text-xs text-muted-2">
                          v{res.installedVersion || res.version}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted">
                        <span className="inline-flex items-center gap-1">
                          <ShieldCheck className="h-3 w-3 text-accent/80" />
                          {res.license}
                        </span>
                        <span>Tamanho: {formatBytes(res.installedSizeBytes)}</span>
                        <span>{res.capabilities.length} capacidades</span>
                      </div>
                    </button>

                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium',
                          STATE_BADGE_STYLE[isPreparing ? 'preparing' : res.installState],
                        )}
                      >
                        {isPreparing ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : res.installState === 'unavailable_in_env' ? (
                          <AlertCircle className="h-3 w-3" />
                        ) : null}
                        {RESOURCE_STATE_LABELS_PT[isPreparing ? 'preparing' : res.installState]}
                      </span>

                      {canPrepare && (
                        <Button
                          variant="secondary"
                          className="px-2.5 py-1 text-xs"
                          icon={<Download className="h-3 w-3" />}
                          disabled={Boolean(preparingId)}
                          onClick={() => void handlePrepare(res)}
                        >
                          Preparar
                        </Button>
                      )}
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="mt-3 space-y-2 rounded-lg border border-border-soft bg-bg/60 p-3 text-xs text-muted">
                      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                        <div>
                          <span className="text-muted-2">Origem oficial: </span>
                          <a
                            href={res.officialOrigin}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-accent hover:underline"
                          >
                            {res.officialOrigin}
                            <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                        </div>
                        <div>
                          <span className="text-muted-2">Requisitos: </span>
                          RAM ≥ {res.requirements.minRamGb} GB · Disco ~{res.requirements.estimatedDiskMb} MB
                          {res.requirements.minVramGb ? ` · VRAM ≥ ${res.requirements.minVramGb} GB` : ''}
                        </div>
                        <div>
                          <span className="text-muted-2">Compatibilidade: </span>
                          {res.compatibility.notes}
                        </div>
                        <div>
                          <span className="text-muted-2">Última validação: </span>
                          {res.lastValidationDetail || 'Pendente'}
                        </div>
                      </div>

                      <div>
                        <div className="mb-1 flex items-center gap-1 text-muted-2">
                          <Layers className="h-3 w-3" />
                          Capacidades disponibilizadas:
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {res.capabilities.map((cap) => (
                            <span
                              key={cap}
                              className="rounded border border-border-soft bg-surface px-1.5 py-0.5 font-mono text-xs text-text/90"
                            >
                              {cap}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}
    </Card>
  )
}
