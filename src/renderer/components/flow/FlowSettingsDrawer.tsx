import { useState } from 'react'
import {
  Coins,
  ExternalLink,
  FolderKanban,
  FolderOpen,
  Plug,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react'
import { MAX_FLOW_BATCH_GENERATIONS, resolveFlowImageOnlyConcurrency, resolveFlowVideoConcurrency } from '@shared/flowVideo'
import type {
  FlowPilotProjectSummary,
  FlowProviderCapabilities,
  FlowVideoApprovalPolicy,
  FlowVideoBatch,
  FlowVideoBatchFlowProjectMode,
  FlowVideoBatchWaitPolicy,
  FlowVideoWorkspaceSnapshot,
} from '@shared/flowVideo'
import { Button } from '../Button'
import { useToast } from '../Toast'
import { getAtlasApi } from '../../lib/api'
import { cn } from '../../lib/utils'
import { getProviderConnectionBadge } from './flowDesignHelpers'

export function FlowSettingsDrawer({
  open,
  workspace,
  activeBatch,
  capabilities,
  onClose,
  onWorkspaceRefresh,
  onOpenProviderModal,
  onOpenExtensionModal,
}: {
  open: boolean
  workspace: FlowVideoWorkspaceSnapshot | null
  activeBatch: FlowVideoBatch | null
  capabilities: FlowProviderCapabilities | null
  onClose: () => void
  onWorkspaceRefresh: () => Promise<void>
  onOpenProviderModal: () => void
  onOpenExtensionModal: () => void
}) {
  const api = getAtlasApi()
  const { push, pushError } = useToast()
  const [loadingFlowProjects, setLoadingFlowProjects] = useState(false)
  const [manualProjects, setManualProjects] = useState<FlowPilotProjectSummary[] | null>(null)

  if (!open || !workspace) return null

  const connBadge = getProviderConnectionBadge(capabilities)
  const flowProjects = manualProjects ?? capabilities?.flowProjects ?? []

  async function handleChangeFolder() {
    if (!workspace) return
    try {
      const folder = await api.dialog.selectFolder({
        title: 'Selecionar pasta local do projeto',
        defaultPath: workspace.projectFolderPath ?? undefined,
      })
      if (!folder) return
      await api.projects.update(workspace.projectId, { projectFolderPath: folder })
      await onWorkspaceRefresh()
      push('Pasta local atualizada.', 'success')
    } catch (error) {
      pushError(error, 'Não foi possível alterar a pasta.')
    }
  }

  async function handleOpenFolder() {
    if (!workspace?.projectFolderPath) return
    try {
      await api.system.openPath(workspace.projectFolderPath)
    } catch (error) {
      pushError(error, 'Não foi possível abrir a pasta.')
    }
  }

  async function handleRefreshFlowProjects() {
    setLoadingFlowProjects(true)
    try {
      const list = await api.flowVideo.listFlowProjects()
      setManualProjects(list)
      push(`${list.length} projeto(s) carregado(s) do FlowPilot.`, 'success')
    } catch (error) {
      pushError(error, 'Não foi possível listar projetos do Google Flow.')
    } finally {
      setLoadingFlowProjects(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[95] flex justify-end bg-overlay/75">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Configurações do projeto"
        className="flex h-full w-full max-w-md flex-col border-l border-border bg-surface shadow-modal"
      >
        <header className="flex shrink-0 items-center justify-between border-b border-border-soft px-5 py-4">
          <h2 className="font-display text-lg text-ivory">Configurações do projeto</h2>
          <button
            type="button"
            aria-label="Fechar configurações"
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted hover:bg-hover hover:text-text"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5 text-xs">
          {/* Local folder */}
          <section className="space-y-2 rounded-xl border border-border-soft bg-card p-3.5">
            <p className="font-semibold text-ivory">Pasta local do projeto</p>
            <p
              className="truncate rounded-lg border border-border-soft bg-topbar px-2.5 py-2 font-mono text-xs text-muted"
              title={workspace.projectFolderPath ?? ''}
            >
              {workspace.projectFolderPath || 'Nenhuma pasta vinculada'}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                icon={<FolderOpen className="h-3.5 w-3.5" />}
                onClick={() => void handleChangeFolder()}
                className="h-8 px-3 text-xs"
              >
                {workspace.projectFolderPath ? 'Alterar pasta' : 'Vincular pasta'}
              </Button>
              {workspace.projectFolderPath && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => void handleOpenFolder()}
                  className="h-8 px-3 text-xs"
                >
                  Abrir no Explorer
                </Button>
              )}
            </div>
          </section>

          {/* Provider status */}
          <section className="space-y-2.5 rounded-xl border border-border-soft bg-card p-3.5">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold text-ivory">Provedor Flow</p>
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium',
                  connBadge.pillClass,
                )}
              >
                <span className={cn('h-1.5 w-1.5 rounded-full', connBadge.dotClass)} />
                {connBadge.label}
              </span>
            </div>

            {capabilities?.credits && (
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border-soft bg-topbar px-2.5 py-2 text-xs text-muted">
                <Coins className="h-3.5 w-3.5 text-muted" />
                <span>Limite/job: <strong className="tabular-nums text-text">{capabilities.credits.maxCreditsPerJob}</strong></span>
                <span>Restante mês: <strong className="tabular-nums text-text">{capabilities.credits.remaining}</strong></span>
                {capabilities.credits.flowBalance && (
                  <span>Saldo Flow: <strong className="tabular-nums text-accent">{capabilities.credits.flowBalance.credits}</strong></span>
                )}
              </div>
            )}

            {capabilities?.requiresUploadRightsConsent && (
              <p className="inline-flex items-center gap-1.5 text-xs text-accent">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                Na aba Refs, autorize a aprovação automática da pasta. Você pode revogar o envio de cada referência.
              </p>
            )}

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                icon={<Plug className="h-3.5 w-3.5" />}
                onClick={onOpenProviderModal}
                className="h-8 px-3 text-xs"
              >
                Configurar FlowPilot / Simulado
              </Button>
              <Button
                type="button"
                variant="ghost"
                icon={<ExternalLink className="h-3.5 w-3.5" />}
                onClick={() => void api.system.openPath('https://labs.google/fx/tools/flow')}
                className="h-8 px-2.5 text-xs"
              >
                Abrir Flow
              </Button>
            </div>
          </section>

          {/* Google Flow target project */}
          {activeBatch && (
            <section className="space-y-2.5 rounded-xl border border-border-soft bg-card p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-ivory">
                  <FolderKanban className="h-3.5 w-3.5 text-muted" />
                  Destino no Google Flow
                </span>
                <button
                  type="button"
                  disabled={loadingFlowProjects}
                  onClick={() => void handleRefreshFlowProjects()}
                  className="inline-flex items-center gap-1 text-xs text-accent hover:underline disabled:opacity-50"
                >
                  <RefreshCw className={cn('h-3 w-3', loadingFlowProjects && 'animate-spin')} />
                  Atualizar
                </button>
              </div>

              <select
                aria-label="Projeto destino no Google Flow"
                value={
                  activeBatch.flowProjectMode === 'automatic_review'
                    ? '__review__'
                    : activeBatch.flowProjectMode === 'automatic' || activeBatch.flowProjectMode === 'create_new' || activeBatch.flowProjectMode === 'unspecified'
                    ? '__create_new__'
                    : activeBatch.flowProjectMode === 'existing' && activeBatch.flowProjectId
                      ? activeBatch.flowProjectId
                      : ''
                }
                onChange={(e) => {
                  const val = e.target.value
                  let patch: {
                    flowProjectMode: FlowVideoBatchFlowProjectMode
                    flowProjectId: string | null
                    flowProjectTitle: string | null
                  }
                  if (val === '__review__') return
                  if (val === '__create_new__') {
                    patch = {
                      flowProjectMode: 'automatic',
                      flowProjectId: null,
                      flowProjectTitle: workspace.projectName,
                    }
                  } else if (val) {
                    const found = flowProjects.find((p) => p.id === val)
                    patch = {
                      flowProjectMode: 'existing',
                      flowProjectId: val,
                      flowProjectTitle: found?.title ?? val,
                    }
                  } else {
                    patch = {
                      flowProjectMode: 'unspecified',
                      flowProjectId: null,
                      flowProjectTitle: null,
                    }
                  }
                  void api.flowVideo
                    .updateBatch({ batchId: activeBatch.id, patch })
                    .then(() => onWorkspaceRefresh())
                }}
                className="w-full rounded-lg border border-border-soft bg-input px-3 py-2 text-xs text-text outline-none focus:border-accent"
              >
                {activeBatch.flowProjectMode === 'automatic_review' && <option value="__review__">Vínculo incerto — selecione o projeto existente</option>}
                {activeBatch.flowProjectMode === 'existing' && activeBatch.flowProjectId && !flowProjects.some(p => p.id === activeBatch.flowProjectId) && <option value={activeBatch.flowProjectId}>{activeBatch.flowProjectTitle || activeBatch.flowProjectId}</option>}
                {flowProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title || p.id}
                  </option>
                ))}
                <option value="__create_new__">Criar automaticamente com o nome da produção</option>
              </select>

              {(activeBatch.flowProjectMode === 'automatic' || activeBatch.flowProjectMode === 'unspecified') && (
                <p className="text-xs text-muted">Sincronização automática assim que o Flow estiver disponível. Nenhuma geração ou cobrança é iniciada.</p>
              )}
              {activeBatch.flowProjectMode === 'automatic_review' && (
                <p className="text-xs text-caution">Não foi possível confirmar o vínculo com segurança. Selecione o projeto correto na lista para evitar duplicação.</p>
              )}
            </section>
          )}

          {/* Batch policies */}
          {activeBatch && (
            <section className="space-y-3 rounded-xl border border-border-soft bg-card p-3.5">
              <p className="font-semibold text-ivory">Políticas de geração do lote</p>

              <div>
                <label className="mb-1 block text-xs text-muted">Aprovação da imagem</label>
                <select
                  value={activeBatch.approvalPolicy}
                  onChange={(e) =>
                    void api.flowVideo
                      .updateBatch({
                        batchId: activeBatch.id,
                        patch: { approvalPolicy: e.target.value as FlowVideoApprovalPolicy },
                      })
                      .then(() => onWorkspaceRefresh())
                  }
                  className="w-full rounded-lg border border-border-soft bg-input px-3 py-2 text-xs text-text outline-none"
                >
                  <option value="manual">Manual (aguarda aprovação antes de animar)</option>
                  <option value="auto_first_valid">Automática (1ª imagem válida)</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs text-muted">Sequência do lote</label>
                <select
                  value={activeBatch.batchWaitPolicy}
                  onChange={(e) =>
                    void api.flowVideo
                      .updateBatch({
                        batchId: activeBatch.id,
                        patch: { batchWaitPolicy: e.target.value as FlowVideoBatchWaitPolicy },
                      })
                      .then(() => onWorkspaceRefresh())
                  }
                  className="w-full rounded-lg border border-border-soft bg-input px-3 py-2 text-xs text-text outline-none"
                >
                  <option value="wait_batch">Sequencial (lote espera aprovação)</option>
                  <option value="continue_others">Outras cenas continuam</option>
                </select>
              </div>

              <p className="text-xs text-muted">
                Capacidade efetiva: {resolveFlowImageOnlyConcurrency(capabilities, activeBatch)} imagem(ns) e {resolveFlowVideoConcurrency(capabilities, activeBatch)} vídeo(s) simultâneos, até 3 por lote.
              </p>

              <div>
                <label className="mb-1 block text-xs text-muted">Concorrência de vídeos e animações</label>
                <select
                  value={Math.min(MAX_FLOW_BATCH_GENERATIONS, activeBatch.concurrency)}
                  disabled={(capabilities?.maxConcurrency ?? 1) <= 1}
                  onChange={(e) =>
                    void api.flowVideo
                      .updateBatch({
                        batchId: activeBatch.id,
                        patch: { concurrency: Number(e.target.value) || 1 },
                      })
                      .then(() => onWorkspaceRefresh())
                  }
                  className="w-full rounded-lg border border-border-soft bg-input px-3 py-2 text-xs text-text outline-none disabled:opacity-50"
                >
                  {Array.from({ length: MAX_FLOW_BATCH_GENERATIONS }, (_, i) => i + 1).map(
                    (c) => (
                      <option key={c} value={c}>
                        {c} por vez
                      </option>
                    ),
                  )}
                </select>
              </div>
            </section>
          )}

          {/* Optional legacy bridge */}
          <section className="rounded-xl border border-border-soft bg-card p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="font-semibold text-ivory">Ponte Chrome (opcional)</p>
                <p className="text-xs text-muted-2">Apenas para legado 4K LipSync.</p>
              </div>
              <Button
                type="button"
                variant="ghost"
                onClick={onOpenExtensionModal}
                className="h-8 px-2.5 text-xs"
              >
                Abrir status
              </Button>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
