import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FlowBridgeStatus, FlowProjectSnapshot } from '@shared/flowStudio'
import type {
  FlowProjectImageItem,
  FlowProviderCapabilities,
  FlowProviderConfigSummary,
  FlowVideoWorkspaceSnapshot,
} from '@shared/flowVideo'
import type { Project } from '@shared/types'
import { useToast } from '../Toast'
import type { FlowEditorRailTab } from '../flow/FlowLeftRail'
import { getAtlasApi } from '../../lib/api'

const FlowWorkspaceShell = lazy(() =>
  import('../flow/FlowWorkspaceShell').then((m) => ({
    default: m.FlowWorkspaceShell,
  })),
)
const FlowProviderConfigModal = lazy(() =>
  import('../flow/FlowProviderConfigModal').then((m) => ({
    default: m.FlowProviderConfigModal,
  })),
)
const FlowExtensionModal = lazy(() =>
  import('../flow/FlowExtensionModal').then((m) => ({
    default: m.FlowExtensionModal,
  })),
)

const LOAD_TIMEOUT_MS = 12_000

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(message)), ms)
    promise.then(
      (val) => {
        window.clearTimeout(timer)
        resolve(val)
      },
      (err) => {
        window.clearTimeout(timer)
        reject(err)
      },
    )
  })
}

export interface LiveDirectorRejectedImageEvent {
  sceneNumber: number
  version: number
  filePath: string
  promptSnippet: string
}

export interface LiveDirectorFlowStudioProps {
  projectId: string
  activeBatchId?: string | null
  initialTab?: FlowEditorRailTab
  reloadNonce?: number
  curatedReferencePaths?: string[]
  onBack: () => void
  onApprovedImagesChanged?: () => void
  onImageRejected?: (event: LiveDirectorRejectedImageEvent) => void
}

/**
 * Estúdio Atlas Flow completo embutido dentro do Live Director.
 * Reaproveita integralmente o motor real (FlowPilot, Imagens, Vídeos, Referências, 4K e aprovação)
 * sem nunca tirar o usuário da aba Live Director.
 */
export function LiveDirectorFlowStudio({
  projectId,
  activeBatchId = null,
  initialTab = 'images',
  reloadNonce = 0,
  curatedReferencePaths,
  onBack,
  onApprovedImagesChanged,
  onImageRejected,
}: LiveDirectorFlowStudioProps) {
  const api = getAtlasApi()
  const { push, pushError } = useToast()

  const activeIdRef = useRef(projectId)
  activeIdRef.current = projectId
  const referenceSignatureRef = useRef('')
  const referenceReloadSeq = useRef(0)
  const loadSeqRef = useRef(0)
  const approvedSigRef = useRef<{ projectId: string; sig: string }>({ projectId: '', sig: '' })
  const onApprovedRef = useRef(onApprovedImagesChanged)
  onApprovedRef.current = onApprovedImagesChanged
  const onRejectedRef = useRef(onImageRejected)
  onRejectedRef.current = onImageRejected
  const rejectedTrackerRef = useRef<{ projectId: string; knownIds: Set<string> }>({
    projectId: '',
    knownIds: new Set(),
  })

  const [manualBatchId, setManualBatchId] = useState<string | null>(null)
  const [railTab, setRailTab] = useState<FlowEditorRailTab>(initialTab)
  const [workspace, setWorkspace] = useState<FlowVideoWorkspaceSnapshot | null>(null)
  const [loadingWorkspace, setLoadingWorkspace] = useState(false)
  const [workspaceError, setWorkspaceError] = useState<string | null>(null)
  const [snapshot, setSnapshot] = useState<FlowProjectSnapshot | null>(null)
  const [bridgeStatus, setBridgeStatus] = useState<FlowBridgeStatus | null>(null)
  const [capabilities, setCapabilities] = useState<FlowProviderCapabilities | null>(null)
  const [providerConfig, setProviderConfig] = useState<FlowProviderConfigSummary | null>(null)
  const [allProjects, setAllProjects] = useState<Project[]>([])
  const [providerModalOpen, setProviderModalOpen] = useState(false)
  const [extensionModalOpen, setExtensionModalOpen] = useState(false)
  const [connectingFlowPilot, setConnectingFlowPilot] = useState(false)

  useEffect(() => {
    setRailTab(initialTab)
    setManualBatchId(null)
  }, [initialTab, activeBatchId, reloadNonce])

  const effectiveBatchId = manualBatchId ?? activeBatchId

  // No Live Director, a aba Refs mostra APENAS as referências reais do show (Cantor, Banda, Microfone, Cenário,
  // Palco com Todos e fichas oficiais) — nunca puxa os frames de cena baixados (6.jpg..43.jpg) nem B-rolls/LipSync.
  const curatedReferenceImages = useMemo<FlowProjectImageItem[] | undefined>(() => {
    if (!workspace) return undefined
    const normPath = (p: string) => p.replace(/\\/g, '/').trim().toLowerCase()
    const allowedSet = new Set(
      (curatedReferencePaths ?? []).filter((p): p is string => Boolean(p?.trim())).map(normPath),
    )
    const manualTagPaths = new Set<string>()
    for (const tag of snapshot?.tags ?? []) {
      for (const p of tag.imagePaths ?? []) {
        const n = normPath(p)
        // Ignora previews internos antigos e frames de lipsync se já temos referências reais do show.
        if (n && !n.includes('/lipsync-refs/') && !n.includes('/previews/')) {
          manualTagPaths.add(n)
        }
      }
    }
    const seenPaths = new Set<string>()
    const seenHashes = new Set<string>()
    const out: FlowProjectImageItem[] = []
    // Prioriza entradas cujos caminhos correspondem exatamente às referências oficiais do plano do show.
    const sorted = [...workspace.images].sort((a, b) => {
      const aExact = allowedSet.has(normPath(a.localPath)) ? 0 : 1
      const bExact = allowedSet.has(normPath(b.localPath)) ? 0 : 1
      if (aExact !== bExact) return aExact - bExact
      const aPrev = normPath(a.localPath).includes('/previews/') ? 1 : 0
      const bPrev = normPath(b.localPath).includes('/previews/') ? 1 : 0
      return aPrev - bPrev
    })
    for (const img of sorted) {
      const np = normPath(img.localPath)
      if (!np) continue
      const isCurated = allowedSet.has(np)
      const isManualTag = manualTagPaths.has(np) && img.origin === 'flow_tag'
      if (allowedSet.size > 0) {
        if (!isCurated && !isManualTag) continue
      } else {
        if (img.origin !== 'flow_tag' || img.type === 'imagem_aprovada') continue
      }
      if (seenPaths.has(np)) continue
      const h = img.fileHash?.trim()
      if (h && seenHashes.has(h) && !isCurated) continue
      seenPaths.add(np)
      if (h) seenHashes.add(h)
      out.push(img)
    }
    return out
  }, [workspace, curatedReferencePaths, snapshot])

  const computeApprovalSig = useCallback((ws: FlowVideoWorkspaceSnapshot): string => {
    return ws.batches
      .flatMap((b) =>
        b.scenes.flatMap((s) => [
          ...s.assets
            .filter((a) => a.approvalStatus === 'approved')
            .map((a) => `img:${s.id}:${a.id}:${a.approvalStatus}`),
          ...(s.selectedVideoAssetId ? [`vid:${s.id}:${s.selectedVideoAssetId}`] : []),
        ]),
      )
      .sort()
      .join('|')
  }, [])

  const notifyIfApprovedChanged = useCallback(
    (ws: FlowVideoWorkspaceSnapshot | null) => {
      if (!ws) return
      const sig = computeApprovalSig(ws)
      const prev = approvedSigRef.current
      if (prev.projectId === ws.projectId && sig !== prev.sig) {
        onApprovedRef.current?.()
      }
      approvedSigRef.current = { projectId: ws.projectId, sig }

      // Detecta rejeição recém-clicada em qualquer imagem do show para oferecer ensino imediato ao Atlas Neural.
      const tracker = rejectedTrackerRef.current
      const isInitialForProject = tracker.projectId !== ws.projectId
      const nextRejectedIds = new Set<string>()
      let newlyRejected: LiveDirectorRejectedImageEvent | null = null
      for (const batch of ws.batches) {
        for (const scene of batch.scenes) {
          for (const asset of scene.assets) {
            if (asset.kind === 'generated_image' && asset.approvalStatus === 'rejected') {
              nextRejectedIds.add(asset.id)
              if (!isInitialForProject && !tracker.knownIds.has(asset.id) && asset.filePath) {
                newlyRejected = {
                  sceneNumber: scene.sceneNumber,
                  version: asset.version,
                  filePath: asset.filePath,
                  promptSnippet: scene.imagePrompt.slice(0, 140),
                }
              }
            }
          }
        }
      }
      rejectedTrackerRef.current = { projectId: ws.projectId, knownIds: nextRejectedIds }
      if (newlyRejected) {
        onRejectedRef.current?.(newlyRejected)
      }
    },
    [computeApprovalSig],
  )

  const loadFlowWorkspace = useCallback(
    async (targetProjectId: string, preferredBatchId?: string | null) => {
      const seq = ++loadSeqRef.current
      if (!targetProjectId) {
        setWorkspace(null)
        setSnapshot(null)
        return
      }
      setLoadingWorkspace(true)
      setWorkspaceError(null)
      try {
        const [ws, snap, list, cfg] = await withTimeout(
          (async () => {
            const nextSnap = await api.flowStudio.setActiveProject(targetProjectId)
            const nextWs = await api.flowVideo.getWorkspace({
              projectId: targetProjectId,
              ...(preferredBatchId ? { activeBatchId: preferredBatchId } : {}),
            })
            const projects = await api.projects.list({ projectType: 'music', workspace: 'all' }).catch(() => [])
            const config = await api.flowVideo.getProviderConfig().catch(() => null)
            return [nextWs, nextSnap, projects, config] as const
          })(),
          LOAD_TIMEOUT_MS,
          'Tempo esgotado ao carregar o Estúdio Flow deste show.',
        )
        if (activeIdRef.current !== targetProjectId || loadSeqRef.current !== seq) return
        if (!ws) {
          setWorkspaceError('Não foi possível abrir o Estúdio Flow deste show.')
          setWorkspace(null)
        } else {
          setWorkspace((curr) => {
            if (
              curr &&
              curr.projectId === ws.projectId &&
              curr.capabilities.connected &&
              !ws.capabilities.connected &&
              curr.capabilities.providerId === ws.capabilities.providerId
            ) {
              return { ...ws, capabilities: curr.capabilities }
            }
            return ws
          })
          // Inicializa a assinatura de aprovações deste show para que até a 1ª aprovação dispare auto-sync.
          if (approvedSigRef.current.projectId !== ws.projectId) {
            approvedSigRef.current = { projectId: ws.projectId, sig: computeApprovalSig(ws) }
          }
          // Inicializa o rastreador de imagens rejeitadas deste show sem disparar aviso falso na carga inicial.
          if (rejectedTrackerRef.current.projectId !== ws.projectId) {
            const initIds = new Set<string>()
            for (const b of ws.batches) {
              for (const s of b.scenes) {
                for (const a of s.assets) {
                  if (a.kind === 'generated_image' && a.approvalStatus === 'rejected') initIds.add(a.id)
                }
              }
            }
            rejectedTrackerRef.current = { projectId: ws.projectId, knownIds: initIds }
          }
          setCapabilities((curr) =>
            curr &&
            curr.connected &&
            !ws.capabilities.connected &&
            curr.providerId === ws.capabilities.providerId
              ? curr
              : ws.capabilities,
          )
        }
        setSnapshot(snap)
        setAllProjects(list)
        if (cfg) setProviderConfig(cfg)
        // Evita reconsultar capabilities (que pode travar o FlowPilot) quando o workspace já chegou conectado.
        if (!ws?.capabilities?.connected) {
          void api.flowVideo
            .getCapabilities()
            .then((caps) => {
              if (!caps || activeIdRef.current !== targetProjectId || loadSeqRef.current !== seq) return
              setCapabilities(caps)
              setWorkspace((curr) => (curr && curr.projectId === targetProjectId ? { ...curr, capabilities: caps } : curr))
            })
            .catch(() => undefined)
        }
      } catch (err) {
        if (activeIdRef.current === targetProjectId && loadSeqRef.current === seq) {
          setWorkspaceError(err instanceof Error ? err.message : 'Falha ao carregar o Estúdio Flow.')
        }
      } finally {
        if (activeIdRef.current === targetProjectId && loadSeqRef.current === seq) setLoadingWorkspace(false)
      }

      void api.flowStudio
        .getStatus()
        .then((bridge) => {
          if (bridge) setBridgeStatus(bridge)
        })
        .catch(() => undefined)
    },
    [api, computeApprovalSig],
  )

  useEffect(() => {
    void loadFlowWorkspace(projectId, effectiveBatchId)
  }, [projectId, effectiveBatchId, reloadNonce, loadFlowWorkspace])

  useEffect(() => {
    if (!providerModalOpen) return
    let active = true
    void api.flowVideo
      .getProviderConfig()
      .then((cfg) => {
        if (active) setProviderConfig(cfg)
      })
      .catch((error) => {
        if (active) pushError(error, 'Não foi possível carregar a conexão Atlas Flow.')
      })
    return () => {
      active = false
    }
  }, [api, providerModalOpen, pushError])

  useEffect(() => {
    const unsubStatus = api.flowStudio.onStatusChanged((next) => setBridgeStatus(next))
    const unsubSnap = api.flowStudio.onSnapshotChanged((next) => {
      if (activeIdRef.current !== next.projectId) return
      setSnapshot(next)
      const signature = JSON.stringify([
        next.projectId,
        next.autoApproveFolderReferences,
        next.tags.map((t) => [t.normalizedName, t.imagePaths]),
      ])
      if (signature === referenceSignatureRef.current) return
      referenceSignatureRef.current = signature
      const seq = ++referenceReloadSeq.current
      void api.flowVideo
        .syncImages(next.projectId)
        .then((images) => {
          if (seq !== referenceReloadSeq.current || activeIdRef.current !== next.projectId) return
          setWorkspace((curr) => (curr?.projectId === next.projectId ? { ...curr, images } : curr))
        })
        .catch(() => undefined)
    })
    const unsubDl = api.flowStudio.onDownloadIngested((res) => {
      if (res.ok) {
        push(`Cena ${res.sceneNumber} salva em 4K (${res.sceneNumber}.png).`, 'success')
      }
    })
    const unsubVideo = api.flowVideo.onWorkspaceChanged((next) => {
      if (activeIdRef.current !== next.projectId) return
      setWorkspace((curr) => (!curr || curr.projectId === next.projectId ? next : curr))
      setCapabilities(next.capabilities)
      notifyIfApprovedChanged(next)
    })
    return () => {
      unsubStatus()
      unsubSnap()
      unsubDl()
      unsubVideo()
    }
  }, [api, push, notifyIfApprovedChanged])

  async function handleQuickConnectFlowPilot() {
    setConnectingFlowPilot(true)
    try {
      const res = await api.flowVideo.startFlowPilot()
      setCapabilities(res.capabilities)
      setProviderConfig(res.config)
      await loadFlowWorkspace(projectId, activeBatchId)
      if (res.error) {
        pushError(new Error(res.error), 'Não foi possível iniciar o FlowPilot.')
        setProviderModalOpen(true)
      } else if (res.capabilities.connected && res.capabilities.authenticated) {
        push('FlowPilot conectado e autenticado!', 'success')
      } else if (res.capabilities.connected) {
        push('FlowPilot conectado! Falta fazer login no Google Flow.', 'success')
        setProviderModalOpen(true)
      } else {
        pushError(
          new Error(
            res.capabilities.error ||
              res.capabilities.authHint ||
              'Não foi possível validar a sessão do Google Flow.',
          ),
          'FlowPilot iniciado, mas sessão pendente.',
        )
        setProviderModalOpen(true)
      }
    } catch (err) {
      pushError(err, 'Falha ao iniciar o FlowPilot local.')
      setProviderModalOpen(true)
    } finally {
      setConnectingFlowPilot(false)
    }
  }

  async function handleQuickOpenFlowLogin() {
    try {
      const res = await api.flowVideo.openFlowLogin()
      if (res.launched) {
        push('Chrome aberto no Google Flow. Após concluir o login, clique em Verificar.', 'success')
      } else {
        pushError(new Error(res.message), 'Não foi possível abrir o login Google.')
        setProviderModalOpen(true)
      }
    } catch (err) {
      pushError(err, 'Falha ao abrir janela de login do Google Flow.')
    }
  }

  const { primaryImageBatch, primaryVideoBatch, displayedWorkspace, railCountsOverride, extraBatches } = useMemo(() => {
    if (!workspace) {
      return {
        primaryImageBatch: null,
        primaryVideoBatch: null,
        displayedWorkspace: null,
        railCountsOverride: undefined,
        extraBatches: [] as FlowVideoWorkspaceSnapshot['batches'],
      }
    }
    const batches = workspace.batches
    const preferredId = manualBatchId ?? activeBatchId ?? workspace.activeBatch?.id ?? null

    let bestImg = batches.find((b) => b.id === preferredId && b.scenes.some((s) => s.mode === 'image_only')) ?? null
    let bestImgScore = bestImg ? bestImg.scenes.filter((s) => s.mode === 'image_only').length : -1
    for (const b of batches) {
      const cnt = b.scenes.filter((s) => s.mode === 'image_only').length
      if (cnt > bestImgScore && cnt > 0) {
        bestImg = b
        bestImgScore = cnt
      }
    }

    let bestVid = batches.find((b) => b.id === preferredId && b.scenes.some((s) => s.mode !== 'image_only')) ?? null
    let bestVidScore = bestVid ? bestVid.scenes.filter((s) => s.mode !== 'image_only').length : -1
    for (const b of batches) {
      const cnt = b.scenes.filter((s) => s.mode !== 'image_only').length
      if (cnt > bestVidScore && cnt > 0) {
        bestVid = b
        bestVidScore = cnt
      }
    }

    const manualBatch = manualBatchId ? batches.find((b) => b.id === manualBatchId) ?? null : null
    const resolvedActive =
      manualBatch ??
      (railTab === 'videos' && bestVid
        ? bestVid
        : railTab === 'images' && bestImg
          ? bestImg
          : workspace.activeBatch ?? bestImg ?? bestVid ?? batches[0] ?? null)

    const imgCount = bestImg ? bestImg.scenes.filter((s) => s.mode === 'image_only').length : 0
    const vidCount = bestVid ? bestVid.scenes.filter((s) => s.mode !== 'image_only').length : 0

    // Só exibe barra de troca manual se houver lotes extras além do par Imagens + Vídeos principal do show
    const primaryIds = new Set([bestImg?.id, bestVid?.id].filter((id): id is string => Boolean(id)))
    const extras = batches.filter(
      (b) => !primaryIds.has(b.id) && b.scenes.some((s) => s.assets.length > 0),
    )

    return {
      primaryImageBatch: bestImg,
      primaryVideoBatch: bestVid,
      displayedWorkspace: resolvedActive ? { ...workspace, activeBatch: resolvedActive } : workspace,
      railCountsOverride: { images: imgCount, videos: vidCount },
      extraBatches: extras.length > 0 ? batches.filter((b) => primaryIds.has(b.id) || extras.includes(b)) : [],
    }
  }, [workspace, manualBatchId, activeBatchId, railTab])

  const currentBatchId = displayedWorkspace?.activeBatch?.id ?? effectiveBatchId

  const handleSelectRailTab = useCallback(
    (nextTab: FlowEditorRailTab) => {
      setRailTab(nextTab)
      // Ao clicar em Imagens ou Vídeos na barra lateral do Flow, foca automaticamente o lote correspondente
      // (mesmo quando um lote legado de vídeos ainda está terminando em paralelo), mantendo ambos sempre visíveis.
      if (nextTab === 'images' || nextTab === 'videos') {
        setManualBatchId(null)
      }
    },
    [],
  )

  return (
    <div className="min-w-0 space-y-3">
      {extraBatches.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-2xl bg-card px-4 py-2.5 shadow-card">
          <span className="mr-1 text-xs font-medium text-muted">Galerias salvas deste show:</span>
          {extraBatches.map((b) => {
            const imgScenes = b.scenes.filter((s) => s.mode === 'image_only').length
            const vidScenes = b.scenes.filter((s) => s.mode !== 'image_only').length
            const approved = b.scenes.reduce(
              (acc, s) => acc + s.assets.filter((a) => a.approvalStatus === 'approved').length,
              0,
            )
            const isCurrent = b.id === currentBatchId
            const summaryParts = [
              ...(imgScenes > 0 ? [`${imgScenes} img`] : []),
              ...(vidScenes > 0 ? [`${vidScenes} víd`] : []),
            ]
            return (
              <button
                key={b.id}
                type="button"
                onClick={() => {
                  setManualBatchId(b.id)
                  if (b.id === primaryVideoBatch?.id && imgScenes === 0) setRailTab('videos')
                  else if (b.id === primaryImageBatch?.id && vidScenes === 0) setRailTab('images')
                }}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                  isCurrent
                    ? 'bg-accent-subtle text-text ring-1 ring-accent/40'
                    : 'bg-elevated text-muted hover:bg-hover hover:text-text'
                }`}
              >
                {b.title.replace(/^Live Director —\s*/i, '')}
                {summaryParts.length > 0 ? ` · ${summaryParts.join(' · ')}` : ''}
                {approved > 0 ? ` (${approved} aprov.)` : ''}
              </button>
            )
          })}
        </div>
      )}

      {/* Oculta o composer flutuante inferior (FlowComposer) apenas no Live Director (tanto Imagens quanto Vídeos) */}
      <div className="h-[min(780px,calc(100vh-220px))] min-h-[520px] w-full min-w-0 overflow-hidden rounded-2xl bg-bg shadow-card [&_.pointer-events-none.sticky.bottom-0.z-20.max-w-4xl]:hidden">
        <Suspense
          fallback={
            <div className="flex h-full items-center justify-center bg-bg">
              <div className="h-7 w-7 animate-spin rounded-full border-2 border-border-strong border-t-accent" />
            </div>
          }
        >
          <FlowWorkspaceShell
            key={projectId}
            projectId={projectId}
            workspace={displayedWorkspace}
            loading={loadingWorkspace}
            error={workspaceError}
            snapshot={snapshot}
            bridgeStatus={bridgeStatus}
            allProjects={allProjects}
            railTab={railTab}
            onSelectRailTab={handleSelectRailTab}
            onBackToProjects={onBack}
            onRetryLoad={() => void loadFlowWorkspace(projectId, currentBatchId)}
            onWorkspaceChange={(next) => {
              setWorkspace(next)
              notifyIfApprovedChanged(next)
            }}
            onSnapshotChange={setSnapshot}
            onRefreshAll={async () => {
              await loadFlowWorkspace(projectId, currentBatchId)
            }}
            onOpenProviderModal={() => setProviderModalOpen(true)}
            onOpenExtensionModal={() => setExtensionModalOpen(true)}
            onConnectFlowPilot={handleQuickConnectFlowPilot}
            onOpenFlowLogin={handleQuickOpenFlowLogin}
            connectingFlowPilot={connectingFlowPilot}
            approveWithoutDownloadModal
            referenceImages={curatedReferenceImages}
            railCountsOverride={railCountsOverride}
          />
        </Suspense>

        {providerModalOpen && (
          <Suspense fallback={null}>
            <FlowProviderConfigModal
              open={providerModalOpen}
              config={providerConfig ?? workspace?.providerConfig ?? null}
              capabilities={capabilities}
              onClose={() => setProviderModalOpen(false)}
              onUpdated={(next) => {
                setCapabilities(next.capabilities)
                setProviderConfig(next.config)
                void loadFlowWorkspace(projectId, effectiveBatchId)
              }}
            />
          </Suspense>
        )}

        {extensionModalOpen && (
          <Suspense fallback={null}>
            <FlowExtensionModal
              open={extensionModalOpen}
              status={bridgeStatus}
              onClose={() => setExtensionModalOpen(false)}
              onStatusChange={setBridgeStatus}
            />
          </Suspense>
        )}
      </div>
    </div>
  )
}
