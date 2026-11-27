import { useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Columns2,
  ExternalLink,
  Lock,
  ShieldAlert,
  Sparkles,
  Upload,
  XCircle,
} from 'lucide-react'
import type { AiStudioIpcWorkspaceSnapshot } from '@shared/aiStudio/ipcTypes'
import type { VisualReferenceDependencyNode } from '@shared/aiStudio/visualDependencyEngine'
import { getAtlasApi } from '../../lib/api'
import { ImageZoomCompareModal, LocalImageThumb } from './AiStudioMediaPreview'

function isPermanentNode(node: VisualReferenceDependencyNode): boolean {
  return (
    node.nodeKind === 'permanent_singer_identity' ||
    node.nodeKind === 'permanent_band_identity' ||
    node.status === 'permanent_registered'
  )
}

function nodeStatusBadge(node: VisualReferenceDependencyNode): { label: string; cls: string } {
  if (isPermanentNode(node)) {
    return { label: 'Identidade permanente', cls: 'bg-sky-500/20 text-sky-300 border-sky-500/30' }
  }
  if (node.visuallyApprovedByHuman && node.lockedByHuman) {
    return { label: 'Aprovada e travada', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' }
  }
  if (node.staleUpstream) {
    return { label: 'Desatualizada (upstream)', cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40' }
  }
  if (node.status === 'rejected' || node.status === 'revision_required') {
    return { label: 'Rejeitada / Revisar', cls: 'bg-rose-500/20 text-rose-200 border-rose-500/40' }
  }
  if (node.status === 'generated_pending_human_review') {
    return { label: 'Aguardando aprovação humana', cls: 'bg-amber-500/20 text-amber-200 border-amber-500/40' }
  }
  return { label: 'Pendente geração', cls: 'bg-slate-500/20 text-slate-300 border-slate-500/30' }
}

export function AiStudioReferencesTab({
  snapshot,
  onSnapshotChange,
  onNotify,
}: {
  snapshot: AiStudioIpcWorkspaceSnapshot
  onSnapshotChange: (next: AiStudioIpcWorkspaceSnapshot) => void
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
}) {
  const api = getAtlasApi()
  const [busyId, setBusyId] = useState<string | null>(null)
  const [compareModal, setCompareModal] = useState<{
    open: boolean
    title: string
    primaryPath: string | null
    primaryLabel?: string
    secondaryPath?: string | null
    secondaryLabel?: string
  }>({ open: false, title: '', primaryPath: null })

  const graph = snapshot.dependencyGraph?.graph ?? null
  const nodes: VisualReferenceDependencyNode[] = graph ? Object.values(graph.nodes) : []
  const permanentSingerPath =
    nodes.find((n) => n.refId === 'id-perm-cantor')?.currentLocalPath ??
    snapshot.artistProfile?.basePhotoPaths[0] ??
    null
  const activeApproval = snapshot.approvals.find((a) => a.status === 'active') ?? null

  async function handleApproveAndLock(node: VisualReferenceDependencyNode) {
    setBusyId(node.refId)
    try {
      const next = await api.aiStudio.approveAndLockReference({
        runId: snapshot.run.id,
        referenceId: node.refId,
        humanNote: `Aprovação visual humana confirmada na interface Clipe com IA para ${node.label} v${node.currentVersion}.`,
      })
      onSnapshotChange(next)
      onNotify(`Referência "${node.label}" aprovada e travada!`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusyId(null)
    }
  }

  async function handleReject(node: VisualReferenceDependencyNode) {
    setBusyId(node.refId)
    try {
      const next = await api.aiStudio.rejectReference({
        runId: snapshot.run.id,
        referenceId: node.refId,
        reason: 'Rejeitada pelo usuário para revisão visual.',
      })
      onSnapshotChange(next)
      onNotify(`Referência "${node.label}" marcada para revisão.`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusyId(null)
    }
  }

  async function handleImportManual(node: VisualReferenceDependencyNode) {
    const file = await api.dialog.selectImage()
    if (!file) return
    setBusyId(node.refId)
    try {
      const next = await api.aiStudio.importManualReference({
        runId: snapshot.run.id,
        referenceId: node.refId,
        sourceFilePath: file,
      })
      onSnapshotChange(next)
      onNotify(`Imagem manual importada para "${node.label}". Revise e aprove antes de travar.`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusyId(null)
    }
  }

  async function handleGenerate(node: VisualReferenceDependencyNode) {
    if (!activeApproval) {
      onNotify('Autorize um teto financeiro na aba Cenas & Jobs antes de gerar referências.', 'error')
      return
    }
    setBusyId(node.refId)
    try {
      const latestPrompt =
        node.versionHistory[node.versionHistory.length - 1]?.promptUsed ||
        `Referência cinematográfica de produção para ${node.label}`
      const queued = await api.aiStudio.enqueueGeneration({
        runId: snapshot.run.id,
        authorizationId: activeApproval.approval.id,
        kind: 'reference_image',
        referenceId: node.refId,
        prompt: latestPrompt,
      })
      onNotify(`Geração de "${node.label}" enfileirada (${queued.queue}).`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#0b1216] p-4">
        <div>
          <h2 className="text-base font-semibold text-white">
            Galeria & Árvore de Dependências Visuais ({nodes.length} nós)
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Referências geradas entram como <strong>Aguardando aprovação humana</strong>. Aprovação e trava
            definitiva exigem ação individual — sem aprovação em massa automática.
          </p>
        </div>
        {snapshot.dependencyGraph ? (
          <div className="flex items-center gap-2 text-xs">
            <span
              className={`rounded-full border px-2.5 py-1 ${
                snapshot.dependencyGraph.validation.valid
                  ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                  : 'border-rose-500/30 bg-rose-500/15 text-rose-300'
              }`}
            >
              DAG {snapshot.dependencyGraph.validation.valid ? 'íntegro' : 'com pendências'}
            </span>
            {snapshot.dependencyGraph.flowProjectId ? (
              <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-slate-300">
                Flow Project: {snapshot.dependencyGraph.flowProjectId.slice(0, 8)}…
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {nodes.map((node) => {
          const badge = nodeStatusBadge(node)
          const isPerm = isPermanentNode(node)
          const prevVersion =
            node.versionHistory.length >= 2
              ? node.versionHistory[node.versionHistory.length - 2]
              : null
          const canCompareWithPermanent =
            !isPerm &&
            Boolean(permanentSingerPath) &&
            node.upstreamRefIds.includes('id-perm-cantor')

          return (
            <div
              key={node.refId}
              className="flex flex-col justify-between rounded-2xl border border-white/10 bg-[#0b1216] p-4"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-mono text-slate-400">
                      {node.refId} {node.bracketTag ? `· ${node.bracketTag}` : ''}
                    </div>
                    <h3 className="text-sm font-semibold text-white">{node.label}</h3>
                  </div>
                  <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${badge.cls}`}>
                    {badge.label}
                  </span>
                </div>

                <div className="mt-3">
                  <LocalImageThumb
                    filePath={node.currentLocalPath}
                    alt={node.label}
                    className="h-44 w-full cursor-zoom-in rounded-xl border border-white/10 object-cover"
                    onClick={
                      node.currentLocalPath
                        ? () =>
                            setCompareModal({
                              open: true,
                              title: `${node.label} (v${node.currentVersion})`,
                              primaryPath: node.currentLocalPath,
                              primaryLabel: `${node.label} · v${node.currentVersion}`,
                              secondaryPath: prevVersion?.localPath ?? (canCompareWithPermanent ? permanentSingerPath : null),
                              secondaryLabel: prevVersion
                                ? `Versão anterior · v${prevVersion.version}`
                                : canCompareWithPermanent
                                  ? 'Identidade permanente base'
                                  : undefined,
                            })
                        : undefined
                    }
                  />
                </div>

                {node.pilotQcAcceptance ? (
                  <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
                    <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <div>
                      <strong>QC Experimental Piloto ({node.pilotQcAcceptance.mode})</strong> — v
                      {node.pilotQcAcceptance.verifiedVersion} ({node.pilotQcAcceptance.criticalDefectsCount} defeitos críticos).
                      <span className="block text-[10px] text-amber-300/80">
                        Aprovação visual humana definitiva permanece pendente (visuallyApprovedByHuman: false).
                      </span>
                    </div>
                  </div>
                ) : null}

                <div className="mt-3 space-y-1 text-[11px] text-slate-400">
                  <div>
                    Versão: <strong className="text-slate-200">v{node.currentVersion}</strong> · Histórico:{' '}
                    {node.versionHistory.length}
                  </div>
                  {node.currentSha256 ? (
                    <div className="truncate font-mono text-[10px] text-slate-500">
                      SHA-256: {node.currentSha256.slice(0, 18)}…
                    </div>
                  ) : null}
                  {node.upstreamRefIds.length > 0 ? (
                    <div className="truncate">Depende de: {node.upstreamRefIds.join(', ')}</div>
                  ) : null}
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-3">
                {node.currentLocalPath && (prevVersion || canCompareWithPermanent) ? (
                  <button
                    type="button"
                    onClick={() =>
                      setCompareModal({
                        open: true,
                        title: `Comparação · ${node.label}`,
                        primaryPath: node.currentLocalPath,
                        primaryLabel: `${node.label} · v${node.currentVersion}`,
                        secondaryPath: prevVersion?.localPath ?? permanentSingerPath,
                        secondaryLabel: prevVersion
                          ? `v${prevVersion.version}`
                          : 'Identidade permanente',
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-200 hover:bg-white/10"
                  >
                    <Columns2 className="h-3 w-3" />
                    Comparar
                  </button>
                ) : null}

                {!isPerm ? (
                  <>
                    {node.currentLocalPath && !(node.visuallyApprovedByHuman && node.lockedByHuman) ? (
                      <button
                        type="button"
                        disabled={busyId === node.refId}
                        onClick={() => void handleApproveAndLock(node)}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-2.5 py-1.5 text-[11px] font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                      >
                        <Lock className="h-3 w-3" />
                        Aprovar e travar
                      </button>
                    ) : null}

                    {node.currentLocalPath && !node.lockedByHuman ? (
                      <button
                        type="button"
                        disabled={busyId === node.refId}
                        onClick={() => void handleReject(node)}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200 hover:bg-rose-500/20 disabled:opacity-50"
                      >
                        <XCircle className="h-3 w-3" />
                        Rejeitar
                      </button>
                    ) : null}

                    <button
                      type="button"
                      disabled={busyId === node.refId}
                      onClick={() => void handleImportManual(node)}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-200 hover:bg-white/10"
                    >
                      <Upload className="h-3 w-3" />
                      Importar
                    </button>

                    <button
                      type="button"
                      disabled={busyId === node.refId || !activeApproval}
                      onClick={() => void handleGenerate(node)}
                      title={!activeApproval ? 'Crie uma autorização financeira primeiro' : 'Gerar via Google Flow'}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-40"
                    >
                      <Sparkles className="h-3 w-3" />
                      {node.currentLocalPath ? 'Regerar' : 'Gerar'}
                    </button>
                  </>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] text-sky-300">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Imutável pelo AI Studio
                  </span>
                )}

                {node.currentLocalPath ? (
                  <button
                    type="button"
                    onClick={() => void api.system.openPath(node.currentLocalPath!)}
                    title="Abrir arquivo local"
                    className="ml-auto rounded-lg border border-white/10 p-1.5 text-slate-400 hover:bg-white/5 hover:text-white"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>
            </div>
          )
        })}

        {nodes.length === 0 ? (
          <div className="col-span-full flex items-center gap-2 rounded-2xl border border-dashed border-white/10 p-8 text-xs text-slate-400">
            <AlertTriangle className="h-4 w-4 text-amber-400" />
            O grafo de referências visuais ainda não foi inicializado para esta execução.
          </div>
        ) : null}
      </div>

      <ImageZoomCompareModal
        open={compareModal.open}
        title={compareModal.title}
        primaryPath={compareModal.primaryPath}
        primaryLabel={compareModal.primaryLabel}
        secondaryPath={compareModal.secondaryPath}
        secondaryLabel={compareModal.secondaryLabel}
        onClose={() => setCompareModal((m) => ({ ...m, open: false }))}
      />
    </div>
  )
}
