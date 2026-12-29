import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clapperboard,
  Film,
  History,
  Layers,
  Music2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Scissors,
  Sparkles,
  Upload,
  Wrench,
} from 'lucide-react'
import type { AiStudioIpcWorkspaceSnapshot } from '@shared/aiStudio/ipcTypes'
import type { AiStudioSceneAssetRecord } from '@shared/aiStudio/types'
import {
  EDITING_DIRECTOR_AUTONOMY_LABELS,
  EDITING_DIRECTOR_PROVIDER_LABELS,
  normalizeEditingDirectorAutonomyMode,
  normalizeEditingDirectorProvider,
  resolveEditingDirectorSelection,
  type EditingDirectorAutonomyMode,
  type EditingDirectorProvider,
  type EditingDirectorReadinessMap,
} from '@shared/agents/claude'
import type { EditorAiDirectorResult } from '@shared/editor/aiDirector'
import type { EditorTimeline } from '@shared/editor/types'
import {
  EDITOR_SCENE_SLOT_STATUS_LABELS,
  type EditorSceneSlotStatus,
} from '@shared/editor/progressiveEdit'
import {
  ATLAS_ASSISTANT_PROVIDER_IDS,
  ATLAS_FREE_PROVIDER_IDS,
  type AtlasAiProviderId,
} from '@shared/ai/providers'
import { getAtlasApi } from '../../../lib/api'
import { useAtlasAiProviders } from '../../../hooks/useAtlasAiProviders'
import { LocalImageThumb, toLocalAtlasMediaUrl } from '../AiStudioMediaPreview'
import {
  StudioButton,
  StudioCollapsible,
  StudioEmptyState,
  StudioMetricTile,
  StudioPanel,
  StudioStatusBadge,
} from './studioDesign'
import {
  buildSceneViewModels,
  findActiveOperation,
  formatTimecode,
  type StudioSceneViewModel,
} from './studioDomain'

export function StudioEditingModule({
  snapshot,
  onSnapshotChange,
  onNotify,
  onOpenExport,
}: {
  snapshot: AiStudioIpcWorkspaceSnapshot
  onSnapshotChange: (next: AiStudioIpcWorkspaceSnapshot) => void
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
  onOpenExport: () => void
}) {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const { providers: atlasProviders } = useAtlasAiProviders()

  const sceneVms = useMemo(() => buildSceneViewModels(snapshot), [snapshot])
  const [selectedSceneNum, setSelectedSceneNum] = useState<number | null>(
    () => sceneVms[0]?.sceneNumber ?? null,
  )
  const [assembling, setAssembling] = useState(false)
  const [restoringAiOriginal, setRestoringAiOriginal] = useState(false)
  const [confirmRestoreAi, setConfirmRestoreAi] = useState(false)
  const [sceneVideoVersions, setSceneVideoVersions] = useState<AiStudioSceneAssetRecord[]>([])
  const [activeVideoVersionId, setActiveVideoVersionId] = useState<string | null>(null)
  const [sceneFrameVersions, setSceneFrameVersions] = useState<AiStudioSceneAssetRecord[]>([])
  const [activeFrameVersionId, setActiveFrameVersionId] = useState<string | null>(null)
  const [sceneActionBusy, setSceneActionBusy] = useState(false)
  const activeEditOp = useMemo(() => findActiveOperation(snapshot, 'editing'), [snapshot])
  const isAssembling = assembling || Boolean(activeEditOp)
  const [revisionStart, setRevisionStart] = useState('0')
  const [revisionEnd, setRevisionEnd] = useState('30')
  const [revisionName, setRevisionName] = useState('')
  const [playingMaster, setPlayingMaster] = useState(false)
  const [updatingDirector, setUpdatingDirector] = useState(false)
  const [runningDirector, setRunningDirector] = useState(false)
  const [applyingDirectorPlan, setApplyingDirectorPlan] = useState(false)
  const [directorResult, setDirectorResult] = useState<EditorAiDirectorResult | null>(null)
  const [pendingDirectorTimeline, setPendingDirectorTimeline] = useState<EditorTimeline | null>(null)
  const [directorReadiness, setDirectorReadiness] = useState<EditingDirectorReadinessMap>({
    claude: { ready: false, detail: 'Verificando Claude...' },
    codex: { ready: false, detail: 'Verificando Codex...' },
    antigravity: { ready: false, detail: 'Verificando Antigravity...' },
  })
  const masterAudioRef = useRef<HTMLAudioElement | null>(null)

  const editingDirectorProvider = normalizeEditingDirectorProvider(
    snapshot.editingDirectorProvider ?? snapshot.run.productionConfig?.editingDirectorProvider,
    'antigravity',
  )
  const editingDirectorAutonomyMode = normalizeEditingDirectorAutonomyMode(
    snapshot.editingDirectorAutonomyMode ??
      snapshot.run.productionConfig?.editingDirectorAutonomyMode,
    'assisted',
  )

  useEffect(() => {
    let cancelled = false
    const mapClaude = (cl: { connected?: boolean; authenticated?: boolean; message?: string; diagnosticError?: string | null } | null) => ({
      ready: Boolean(cl?.connected && cl?.authenticated !== false),
      detail: cl?.diagnosticError || cl?.message || 'Claude não configurado.',
    })
    const mapCodex = (cx: { connected?: boolean; authenticated?: boolean; message?: string } | null) => ({
      ready: Boolean(cx?.connected && cx?.authenticated !== false),
      detail: cx?.connected ? cx?.message || 'Codex pronto.' : cx?.message || 'Codex não conectado.',
    })
    const mapAgy = (ag: { connected?: boolean; authenticated?: boolean; message?: string } | null) => ({
      ready: Boolean(ag?.connected && ag?.authenticated !== false),
      detail: ag?.message || 'Antigravity não conectado.',
    })

    void (async () => {
      const [cl, cx, ag] = await Promise.all([
        api.claude?.status ? api.claude.status().catch(() => null) : Promise.resolve(null),
        api.codex.status().catch(() => null),
        api.antigravity.status().catch(() => null),
      ])
      if (cancelled) return
      setDirectorReadiness({
        claude: mapClaude(cl),
        codex: mapCodex(cx),
        antigravity: mapAgy(ag),
      })

      if (cl?.authState === 'initializing' && api.claude?.healthCheck) {
        void api.claude
          .healthCheck()
          .then((fresh) => {
            if (!cancelled && fresh) {
              setDirectorReadiness((prev) => ({ ...prev, claude: mapClaude(fresh) }))
            }
          })
          .catch(() => undefined)
      }
      if (cx?.authState === 'initializing' && api.codex?.healthCheck) {
        void api.codex
          .healthCheck()
          .then((fresh) => {
            if (!cancelled && fresh) {
              setDirectorReadiness((prev) => ({ ...prev, codex: mapCodex(fresh) }))
            }
          })
          .catch(() => undefined)
      }
      if (ag?.authState === 'initializing' && api.antigravity?.healthCheck) {
        void api.antigravity
          .healthCheck()
          .then((fresh) => {
            if (!cancelled && fresh) {
              setDirectorReadiness((prev) => ({ ...prev, antigravity: mapAgy(fresh) }))
            }
          })
          .catch(() => undefined)
      }
    })()

    const offClaude = api.claude?.onAuthStateChanged?.((next) => {
      setDirectorReadiness((prev) => ({ ...prev, claude: mapClaude(next) }))
    })
    const offCodex = api.codex?.onAuthStateChanged?.((next) => {
      setDirectorReadiness((prev) => ({ ...prev, codex: mapCodex(next) }))
    })
    const offAgy = api.antigravity?.onAuthStateChanged?.((next) => {
      setDirectorReadiness((prev) => ({ ...prev, antigravity: mapAgy(next) }))
    })

    // R09 / G7: sincroniza estado vivo da sessão supervisionada do Editor sem abortar ao sair desta aba
    const edProjectId = snapshot.editorProject?.id ?? null
    if (edProjectId && api.editor?.getSupervisedDirectorSession) {
      void api.editor
        .getSupervisedDirectorSession(edProjectId)
        .then((sup) => {
          if (!cancelled && sup) {
            setRunningDirector(sup.status === 'running')
          }
        })
        .catch(() => undefined)
    }
    const offDirectorSession =
      edProjectId && api.editor?.onDirectorSessionChanged
        ? api.editor.onDirectorSessionChanged((sup) => {
            if (sup.projectId !== edProjectId) return
            setRunningDirector(sup.status === 'running')
            if (sup.status === 'completed' && sup.snapshot) {
              setDirectorResult({
                ok: true,
                providerRequested: sup.providerUsed,
                providerUsed: sup.snapshot.providerUsed,
                modelUsed: sup.snapshot.modelUsed,
                canonicalModel: sup.snapshot.canonicalModelUsed ?? sup.snapshot.modelUsed,
                costNote: sup.snapshot.costNote ?? null,
                silentSwitchBlocked: Boolean(sup.silentSwitchBlocked),
                summary:
                  sup.snapshot.authorialDirectionNote ||
                  sup.snapshot.brief?.visualLanguage ||
                  'Direção de edição concluída.',
                editorialNotes: (sup.snapshot.creativeDecisions ?? []).slice(0, 8),
                upgradedImagesCount: 0,
                appliedOperationsCount: (sup.snapshot.improvementsApplied ?? []).length,
                ignoredOperationsCount: 0,
                operations: [],
                nextTimeline: sup.snapshot.finalTimeline,
                appliedToProject: Boolean(sup.appliedToProject),
                error: null,
              })
              if (sup.appliedToProject) {
                void api.aiStudio
                  .getWorkspace(snapshot.run.id)
                  .then((fresh) => {
                    if (fresh && !cancelled) onSnapshotChange(fresh)
                  })
                  .catch(() => undefined)
                onNotify(sup.snapshot.authorialDirectionNote || 'Direção de edição aplicada na timeline.')
              } else {
                setPendingDirectorTimeline(sup.snapshot.finalTimeline)
                onNotify('Plano de edição pronto. Revise abaixo e clique em "Aplicar plano na timeline".')
              }
            } else if (sup.status === 'failed' && sup.error) {
              onNotify(sup.error, 'error')
            }
          })
        : null
    return () => {
      cancelled = true
      offDirectorSession?.()
      offClaude?.()
      offCodex?.()
      offAgy?.()
    }
  }, [api, onNotify, onSnapshotChange, snapshot.editorProject?.id, snapshot.run.id])

  const mergedDirectorReadiness = useMemo<EditingDirectorReadinessMap>(() => {
    const freeEntries = Object.fromEntries(
      ATLAS_FREE_PROVIDER_IDS.map((id) => {
        const found = atlasProviders.find((p) => p.id === id)
        return [
          id,
          {
            ready: Boolean(found?.ready),
            detail: found?.detail || 'Configure sua chave em Configurações → Modelos gratuitos.',
          },
        ]
      }),
    ) as Record<Exclude<AtlasAiProviderId, 'claude' | 'codex' | 'antigravity'>, { ready: boolean; detail: string }>
    return {
      ...directorReadiness,
      ...freeEntries,
    }
  }, [directorReadiness, atlasProviders])

  const resolvedDirector = useMemo(
    () =>
      resolveEditingDirectorSelection({
        selectedProvider: editingDirectorProvider,
        autonomyMode: editingDirectorAutonomyMode,
        readiness: mergedDirectorReadiness,
      }),
    [editingDirectorProvider, editingDirectorAutonomyMode, mergedDirectorReadiness],
  )

  const readyAlternativeDirectors = useMemo(
    () =>
      ([...ATLAS_ASSISTANT_PROVIDER_IDS, ...ATLAS_FREE_PROVIDER_IDS] as const).filter(
        (p) => p !== editingDirectorProvider && Boolean(mergedDirectorReadiness[p]?.ready),
      ),
    [mergedDirectorReadiness, editingDirectorProvider],
  )

  async function handleUpdateEditingDirector(patch: {
    editingDirectorProvider?: EditingDirectorProvider
    editingDirectorAutonomyMode?: EditingDirectorAutonomyMode
  }) {
    if (updatingDirector) return
    setUpdatingDirector(true)
    try {
      const next = await api.aiStudio.updateRunSettings({
        runId: snapshot.run.id,
        ...patch,
      })
      onSnapshotChange(next)
      if (patch.editingDirectorProvider) {
        setDirectorResult(null)
        setPendingDirectorTimeline(null)
        onNotify(
          `Diretor de edição desta produção definido para ${EDITING_DIRECTOR_PROVIDER_LABELS[patch.editingDirectorProvider]}.`,
        )
      } else if (patch.editingDirectorAutonomyMode) {
        onNotify(
          `Autonomia criativa atualizada para ${EDITING_DIRECTOR_AUTONOMY_LABELS[patch.editingDirectorAutonomyMode]}.`,
        )
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setUpdatingDirector(false)
    }
  }

  async function handleRunEditingDirector() {
    if (!snapshot.editorProject || runningDirector) return
    if (!resolvedDirector.ready) {
      onNotify(resolvedDirector.reason, 'error')
      return
    }
    setRunningDirector(true)
    setPendingDirectorTimeline(null)
    let handedOffToSupervisor = false
    try {
      const effectiveMode =
        editingDirectorProvider === 'manual' ? 'manual' : editingDirectorAutonomyMode
      const applyNow = effectiveMode !== 'assisted'
      const approvedConcept =
        snapshot.concepts.find(
          (c) => c.id === snapshot.run.approvedConceptId || c.status === 'approved',
        ) ?? null
      const groundedInstruction = [
        snapshot.run.userCreativeNotes?.trim(),
        approvedConcept?.artisticConcept?.trim()
          ? `Conceito aprovado: ${approvedConcept.artisticConcept.trim()}`
          : '',
        'Dirija a montagem respeitando o áudio master travado, o LipSync das cenas de performance e as reservas editoriais explícitas.',
      ]
        .filter(Boolean)
        .join('\n')

      if (typeof api.editor.startOpenCreativeDirectorSession === 'function') {
        const startRes = await api.editor.startOpenCreativeDirectorSession({
          projectId: snapshot.editorProject.id,
          provider: editingDirectorProvider,
          autonomyMode: effectiveMode,
          instruction: groundedInstruction,
          applyImmediately: applyNow,
        })
        if (!startRes.ok) {
          if (startRes.errorCode === 'EDITOR_SESSION_ALREADY_ACTIVE' && startRes.session?.status === 'running') {
            handedOffToSupervisor = true
            onNotify('Já existe uma sessão ativa editando este projeto — acompanhando progresso.')
            return
          }
          onNotify(startRes.error || 'Falha ao iniciar o Diretor de Edição.', 'error')
          return
        }
        handedOffToSupervisor = true
        onNotify('Direção de edição iniciada em segundo plano — você pode trocar de tela livremente.')
        return
      }

      if (typeof api.editor.runOpenCreativeDirector === 'function') {
        const openRes = await api.editor.runOpenCreativeDirector({
          projectId: snapshot.editorProject.id,
          provider: editingDirectorProvider,
          autonomyMode: effectiveMode,
          instruction: groundedInstruction,
          applyImmediately: applyNow,
        })
        if (!openRes.ok || !openRes.session) {
          onNotify(openRes.error || 'Falha ao executar o Diretor de Edição.', 'error')
          return
        }
        setDirectorResult({
          ok: true,
          providerRequested: editingDirectorProvider,
          providerUsed: openRes.session.providerUsed,
          modelUsed: openRes.session.modelUsed,
          canonicalModel: openRes.session.canonicalModelUsed ?? openRes.session.modelUsed,
          costNote: openRes.session.costNote ?? null,
          silentSwitchBlocked: openRes.silentSwitchBlocked,
          summary:
            openRes.session.authorialDirectionNote ||
            openRes.session.brief.visualLanguage ||
            'Direção de edição concluída.',
          editorialNotes: openRes.session.creativeDecisions.slice(0, 8),
          upgradedImagesCount: 0,
          appliedOperationsCount: openRes.session.improvementsApplied.length,
          ignoredOperationsCount: 0,
          operations: [],
          nextTimeline: openRes.session.finalTimeline,
          appliedToProject: openRes.appliedToProject,
          error: null,
        })
        if (applyNow) {
          const fresh = await api.aiStudio.getWorkspace(snapshot.run.id).catch(() => null)
          if (fresh) onSnapshotChange(fresh)
          onNotify(
            openRes.session.authorialDirectionNote || 'Direção de edição aplicada na timeline.',
          )
        } else {
          setPendingDirectorTimeline(openRes.session.finalTimeline)
          onNotify(
            `Plano de edição pronto (${EDITING_DIRECTOR_PROVIDER_LABELS[editingDirectorProvider]}). Revise abaixo e clique em "Aplicar plano na timeline".`,
          )
        }
        return
      }

      const result = await api.editor.runAiDirector({
        projectId: snapshot.editorProject.id,
        provider: editingDirectorProvider,
        autonomyMode: effectiveMode,
        preset: 'custom',
        instruction: groundedInstruction,
        applyImmediately: applyNow,
      })
      setDirectorResult(result)
      if (!result.ok) {
        onNotify(result.error || 'Falha ao executar o Diretor de Edição.', 'error')
        return
      }
      if (applyNow) {
        const fresh = await api.aiStudio.getWorkspace(snapshot.run.id).catch(() => null)
        if (fresh) onSnapshotChange(fresh)
        onNotify(result.summary || 'Direção de edição aplicada na timeline.')
      } else if (result.nextTimeline) {
        setPendingDirectorTimeline(result.nextTimeline)
        onNotify(
          `Plano de edição pronto (${EDITING_DIRECTOR_PROVIDER_LABELS[editingDirectorProvider]}). Revise abaixo e clique em "Aplicar plano na timeline".`,
        )
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      if (!handedOffToSupervisor) {
        setRunningDirector(false)
      }
    }
  }

  async function handleApplyPendingDirectorPlan() {
    if (!snapshot.editorProject || !pendingDirectorTimeline || applyingDirectorPlan) return
    setApplyingDirectorPlan(true)
    try {
      await api.editor.update(snapshot.editorProject.id, { timeline: pendingDirectorTimeline })
      setPendingDirectorTimeline(null)
      const fresh = await api.aiStudio.getWorkspace(snapshot.run.id).catch(() => null)
      if (fresh) onSnapshotChange(fresh)
      onNotify(directorResult?.summary || 'Plano do Diretor de Edição aplicado na timeline.')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setApplyingDirectorPlan(false)
    }
  }

  const selectedVm: StudioSceneViewModel | null = useMemo(
    () => sceneVms.find((s) => s.sceneNumber === selectedSceneNum) ?? sceneVms[0] ?? null,
    [sceneVms, selectedSceneNum],
  )

  useEffect(() => {
    if (!selectedVm || typeof api.aiStudio?.listSceneAssetVersions !== 'function') {
      setSceneVideoVersions([])
      setSceneFrameVersions([])
      return
    }
    let cancelled = false
    const videoRole = selectedVm.scene.sceneKind === 'broll' ? 'broll_video' : 'lipsync_video'
    void Promise.all([
      api.aiStudio
        .listSceneAssetVersions({
          runId: snapshot.run.id,
          sceneNumber: selectedVm.sceneNumber,
          assetRole: videoRole,
        })
        .catch(() => null),
      api.aiStudio
        .listSceneAssetVersions({
          runId: snapshot.run.id,
          sceneNumber: selectedVm.sceneNumber,
          assetRole: 'frame_image',
        })
        .catch(() => null),
    ]).then(([vidRes, frameRes]) => {
      if (cancelled) return
      const vr = vidRes as { activeAssetId?: string | null; versions?: AiStudioSceneAssetRecord[] } | null
      const fr = frameRes as { activeAssetId?: string | null; versions?: AiStudioSceneAssetRecord[] } | null
      setSceneVideoVersions(vr?.versions ?? [])
      setActiveVideoVersionId(vr?.activeAssetId ?? null)
      setSceneFrameVersions(fr?.versions ?? [])
      setActiveFrameVersionId(fr?.activeAssetId ?? null)
    })
    return () => {
      cancelled = true
    }
  }, [api, snapshot.run.id, snapshot.sceneAssets.length, selectedVm?.sceneNumber, selectedVm?.scene.sceneKind])

  const masterDurationSec = useMemo(() => {
    if (snapshot.track?.duration && snapshot.track.duration > 0) return snapshot.track.duration
    return sceneVms.reduce((max, s) => Math.max(max, s.scene.editEndSec), 0)
  }, [snapshot.track?.duration, sceneVms])

  const realVideoCount = useMemo(
    () => sceneVms.filter((s) => s.videoStatus === 'approved').length,
    [sceneVms],
  )
  const frameOnlyCount = useMemo(
    () => sceneVms.filter((s) => s.videoStatus !== 'approved' && Boolean(s.latestFrame)).length,
    [sceneVms],
  )
  const placeholderCount = Math.max(0, sceneVms.length - realVideoCount - frameOnlyCount)
  const progressiveSummary = snapshot.editorProject?.progressiveSummary ?? null

  const sceneSlotStatusByNumber = useMemo(() => {
    const map = new Map<number, EditorSceneSlotStatus>()
    const comfyItems = snapshot.comfySceneBatch?.items ?? {}
    const frameItems = snapshot.sceneFrameBatch?.items ?? {}
    for (const vm of sceneVms) {
      const key = String(vm.sceneNumber)
      const comfy = comfyItems[key]
      const frameIt = frameItems[key]
      const isProcessing =
        comfy?.state === 'preparing' ||
        comfy?.state === 'generating' ||
        comfy?.state === 'importing' ||
        frameIt?.status === 'generating' ||
        frameIt?.videoStatus === 'generating' ||
        vm.videoStatus === 'running'
      if (vm.latestVideo?.lockedByHuman) {
        map.set(vm.sceneNumber, 'manually_edited')
      } else if (vm.latestVideo && vm.videoStatus === 'approved') {
        map.set(vm.sceneNumber, 'qc_approved')
      } else if (vm.videoStatus === 'rejected' || vm.videoStatus === 'error') {
        map.set(vm.sceneNumber, 'needs_correction')
      } else if (vm.latestVideo) {
        map.set(vm.sceneNumber, 'provisional')
      } else if (isProcessing) {
        map.set(vm.sceneNumber, 'processing')
      } else if (vm.latestFrame) {
        map.set(vm.sceneNumber, 'provisional')
      } else {
        map.set(vm.sceneNumber, 'awaiting_generation')
      }
    }
    return map
  }, [sceneVms, snapshot.comfySceneBatch, snapshot.sceneFrameBatch])

  const latestPreviewExport = useMemo(
    () =>
      snapshot.sceneAssets
        .filter((a) => a.assetRole === 'preview_export')
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null,
    [snapshot.sceneAssets],
  )

  const audioSrc = useMemo(() => {
    const p = snapshot.track?.previewPath || snapshot.track?.originalPath
    return p ? toLocalAtlasMediaUrl(p) : null
  }, [snapshot.track])

  async function handleAssembleTimeline(isolated = false) {
    if (isAssembling) return
    setAssembling(true)
    try {
      const res = await api.aiStudio.assembleNativeTimeline({
        runId: snapshot.run.id,
        ...(isolated
          ? {
              isolatedRevision: true,
              revisionName: revisionName.trim() || undefined,
              windowStartSec: Number(revisionStart) || 0,
              windowEndSec: Number(revisionEnd) || 30,
            }
          : {}),
      })
      onSnapshotChange(res.snapshot)
      onNotify(
        res.preservedManualEdits
          ? `Suas alterações manuais no Editor foram preservadas (timeline v${res.timelineVersion}). Use "Restaurar montagem da IA" caso queira voltar à montagem original.`
          : `Timeline v${res.timelineVersion} montada com ${res.realClipsCount} clipe(s) real(is) e ${res.placeholderClipsCount} marcador(es).`,
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setAssembling(false)
    }
  }

  async function handleRestoreAiOriginal() {
    if (restoringAiOriginal) return
    setRestoringAiOriginal(true)
    try {
      const res = await api.aiStudio.restoreAiOriginalTimeline(snapshot.run.id)
      onSnapshotChange(res.snapshot)
      setConfirmRestoreAi(false)
      onNotify('Montagem original realizada pela IA restaurada no Editor (nenhuma mídia foi regenerada).')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setRestoringAiOriginal(false)
    }
  }

  async function handleSelectSceneVersion(assetId: string) {
    if (sceneActionBusy) return
    setSceneActionBusy(true)
    try {
      const res = (await api.aiStudio.selectSceneAssetVersion({
        runId: snapshot.run.id,
        assetId,
        syncTimeline: true,
      })) as { selectedVersion?: number; snapshot?: AiStudioIpcWorkspaceSnapshot }
      if (res?.snapshot) onSnapshotChange(res.snapshot)
      onNotify(`Versão v${res?.selectedVersion ?? '?'} aplicada à cena e sincronizada na timeline.`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSceneActionBusy(false)
    }
  }

  async function handleReplaceSceneMedia(role: 'frame_image' | 'lipsync_video' | 'broll_video') {
    if (!selectedVm || sceneActionBusy) return
    const picked =
      role === 'frame_image'
        ? await api.dialog.selectImage({ projectId: snapshot.run.projectId })
        : (await api.dialog.selectFiles({ projectId: snapshot.run.projectId, title: 'Selecionar mídia da cena' }))[0] ?? null
    if (!picked) return
    setSceneActionBusy(true)
    try {
      const next = await api.aiStudio.importManualSceneAsset({
        runId: snapshot.run.id,
        sceneNumber: selectedVm.sceneNumber,
        assetRole: role,
        sourceFilePath: picked,
      })
      onSnapshotChange(next)
      onNotify(`Mídia substituída na cena ${selectedVm.sceneId} (versão preservada no histórico).`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSceneActionBusy(false)
    }
  }

  async function handleRegenerateSelectedScene(kind: 'scene_frame' | 'broll_video') {
    if (!selectedVm || sceneActionBusy) return
    setSceneActionBusy(true)
    try {
      const res = await api.aiStudio.enqueueGeneration({
        runId: snapshot.run.id,
        kind,
        sceneNumber: selectedVm.sceneNumber,
        sceneId: selectedVm.sceneId,
        priority: 'manual',
        requestNewVersion: true,
      })
      onNotify(
        res.message ||
          `Nova versão solicitada para a cena ${selectedVm.sceneId} (as versões anteriores permanecem preservadas).`,
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSceneActionBusy(false)
    }
  }

  function handlePlaySceneAudio(vm: StudioSceneViewModel) {
    const audio = masterAudioRef.current
    if (!audio) return
    if (playingMaster) {
      audio.pause()
      setPlayingMaster(false)
      return
    }
    audio.currentTime = Math.max(0, vm.scene.editStartSec)
    void audio.play().catch(() => {})
    setPlayingMaster(true)
  }

  if (sceneVms.length === 0) {
    return (
      <StudioEmptyState
        icon={<Film className="h-5 w-5 text-muted" />}
        title="Nenhuma cena disponível para edição"
        description="Planeje o storyboard e produza os frames/vídeos antes de montar a timeline audiovisual no editor nativo."
      />
    )
  }

  const editorProject = snapshot.editorProject

  return (
    <div className="flex flex-col gap-5">
      {/* Resumo e ações principais da Edição */}
      <section className="rounded-xl border border-border-soft bg-card p-4 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-text">Montagem e Edição Progressiva</h2>
              <StudioStatusBadge
                compact
                label={editorProject ? `Timeline v${editorProject.version}` : 'Preparando Editor'}
                tone={editorProject ? 'success' : 'neutral'}
              />
              {progressiveSummary && !progressiveSummary.readyForFinalExport ? (
                <StudioStatusBadge
                  compact
                  label={`Em construção · ${progressiveSummary.qcApprovedCount + progressiveSummary.manuallyEditedCount}/${progressiveSummary.totalPlannedScenes} definitivos${(progressiveSummary.uncoveredGapCount ?? 0) > 0 ? ` · ${progressiveSummary.uncoveredGapCount} lacuna(s)` : ''}`}
                  tone={(progressiveSummary.uncoveredGapCount ?? 0) > 0 ? 'warning' : 'active'}
                  pulsing={progressiveSummary.processingCount > 0}
                />
              ) : null}
              {editorProject?.hasManualEdits ? (
                <StudioStatusBadge
                  compact
                  label="Edições manuais protegidas"
                  tone="info"
                />
              ) : null}
              {editorProject?.hasAiOriginalSnapshot ? (
                <StudioStatusBadge
                  compact
                  label="Montagem original da IA preservada"
                  tone="neutral"
                />
              ) : null}
              {progressiveSummary && progressiveSummary.hyperFramesSlotsCount > 0 ? (
                <StudioStatusBadge
                  compact
                  label={`HyperFrames · ${progressiveSummary.hyperFramesSlotsCount} slots prontos`}
                  tone="neutral"
                />
              ) : null}
            </div>
            <p className="mt-1 text-xs text-muted">
              O projeto no Editor é criado automaticamente ao concluir o storyboard e atualizado conforme cada vídeo fica pronto, sem aguardar o lote inteiro e preservando integralmente suas edições manuais.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {editorProject?.hasAiOriginalSnapshot ? (
              confirmRestoreAi ? (
                <div className="flex items-center gap-1.5 rounded-lg border border-warning/40 bg-warning-subtle/50 px-2.5 py-1 text-xs">
                  <span className="text-warning">Restaurar montagem da IA?</span>
                  <StudioButton
                    variant="primary"
                    size="xs"
                    loading={restoringAiOriginal}
                    testId="btn-confirm-restore-ai-timeline"
                    onClick={() => void handleRestoreAiOriginal()}
                  >
                    Confirmar
                  </StudioButton>
                  <StudioButton
                    variant="ghost"
                    size="xs"
                    disabled={restoringAiOriginal}
                    onClick={() => setConfirmRestoreAi(false)}
                  >
                    Cancelar
                  </StudioButton>
                </div>
              ) : (
                <StudioButton
                  variant="subtle"
                  size="sm"
                  testId="btn-restore-ai-timeline"
                  onClick={() => {
                    if (editorProject.hasManualEdits) {
                      setConfirmRestoreAi(true)
                    } else {
                      void handleRestoreAiOriginal()
                    }
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Restaurar montagem da IA
                </StudioButton>
              )
            ) : null}
            <StudioButton
              variant="secondary"
              size="sm"
              loading={isAssembling}
              disabled={isAssembling}
              onClick={() => void handleAssembleTimeline(false)}
            >
              <Sparkles className="h-3.5 w-3.5" />
              {editorProject ? 'Atualizar timeline automática' : 'Montar timeline automática'}
            </StudioButton>
            {editorProject ? (
              <StudioButton
                variant="primary"
                size="sm"
                onClick={() => navigate(`/editor/${editorProject.id}`)}
              >
                Abrir no Editor nativo
                <ArrowUpRight className="h-3.5 w-3.5" />
              </StudioButton>
            ) : null}
          </div>
        </div>

        <div className="mt-3.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <StudioMetricTile
            label="Vídeos sincronizados"
            value={`${realVideoCount} / ${sceneVms.length}`}
            tone={realVideoCount === sceneVms.length ? 'success' : 'active'}
          />
          <StudioMetricTile
            label="Apenas frame inicial"
            value={frameOnlyCount}
            hint="Aguardando animação"
          />
          <StudioMetricTile
            label="Marcadores pendentes"
            value={placeholderCount}
            hint="Sem mídia gerada"
          />
          <StudioMetricTile
            label="Projeto no Editor"
            value={editorProject ? `${editorProject.clipCount} clipes` : 'Pendente'}
            hint={editorProject ? `${editorProject.trackCount} trilhas` : 'Clique em Montar timeline'}
          />
        </div>

        {/* Seletor independente de Diretor de Edição e Autonomia desta produção */}
        <div
          data-testid="editing-director-bar"
          className="mt-3.5 rounded-xl border border-border-soft bg-elevated/45 p-3.5 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Clapperboard className="h-4 w-4 text-muted" />
              <span className="text-xs font-semibold text-text">Diretor de Edição desta produção</span>
              <StudioStatusBadge
                compact
                label={
                  resolvedDirector.ready
                    ? editingDirectorProvider === 'manual'
                      ? 'Manual · 100% local'
                      : `${EDITING_DIRECTOR_PROVIDER_LABELS[editingDirectorProvider]} pronto`
                    : 'Indisponível · sem troca silenciosa'
                }
                tone={
                  resolvedDirector.ready
                    ? editingDirectorProvider === 'manual'
                      ? 'neutral'
                      : 'success'
                    : 'warning'
                }
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Provedor do diretor de edição"
                data-testid="editing-director-provider-select"
                value={editingDirectorProvider}
                disabled={updatingDirector}
                onChange={(e) =>
                  void handleUpdateEditingDirector({
                    editingDirectorProvider: e.target.value as EditingDirectorProvider,
                  })
                }
                className="h-8 rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text focus:border-accent disabled:opacity-60"
              >
                <optgroup label="Assistentes conectados">
                  {(['claude', 'codex', 'antigravity'] as const).map((provider) => (
                    <option key={provider} value={provider}>
                      {`${EDITING_DIRECTOR_PROVIDER_LABELS[provider]} · ${
                        mergedDirectorReadiness[provider]?.ready ? 'Pronto' : 'Offline'
                      }`}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Modelos gratuitos (API)">
                  {ATLAS_FREE_PROVIDER_IDS.map((provider) => (
                    <option key={provider} value={provider}>
                      {`${EDITING_DIRECTOR_PROVIDER_LABELS[provider]} · ${
                        mergedDirectorReadiness[provider]?.ready ? 'Pronto' : 'Offline'
                      }`}
                    </option>
                  ))}
                </optgroup>
                <option value="manual">{EDITING_DIRECTOR_PROVIDER_LABELS.manual}</option>
              </select>
              <select
                aria-label="Nível de autonomia criativa na edição"
                data-testid="editing-director-autonomy-select"
                value={editingDirectorAutonomyMode}
                disabled={updatingDirector}
                onChange={(e) =>
                  void handleUpdateEditingDirector({
                    editingDirectorAutonomyMode: e.target.value as EditingDirectorAutonomyMode,
                  })
                }
                className="h-8 rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text focus:border-accent disabled:opacity-60"
              >
                {(
                  [
                    'manual',
                    'assisted',
                    'autonomous_direction',
                    'full_creative_director',
                  ] as EditingDirectorAutonomyMode[]
                ).map((mode) => (
                  <option key={mode} value={mode}>
                    {EDITING_DIRECTOR_AUTONOMY_LABELS[mode]}
                  </option>
                ))}
              </select>
              {editorProject ? (
                <>
                  <StudioButton
                    variant="primary"
                    size="xs"
                    testId="studio-run-editing-director"
                    loading={runningDirector}
                    disabled={!resolvedDirector.ready || runningDirector || isAssembling}
                    onClick={() => void handleRunEditingDirector()}
                  >
                    <Sparkles className="h-3 w-3" />
                    {editingDirectorProvider === 'manual'
                      ? 'Aplicar edição local'
                      : 'Dirigir edição agora'}
                  </StudioButton>
                  <StudioButton
                    variant="subtle"
                    size="xs"
                    testId="studio-open-editor-ai-director"
                    onClick={() => navigate(`/editor/${editorProject.id}?tool=ai`)}
                  >
                    Abrir Diretor no Editor
                    <ArrowUpRight className="h-3 w-3" />
                  </StudioButton>
                </>
              ) : null}
            </div>
          </div>
          {resolvedDirector.silentSwitchBlocked ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 bg-warning-subtle/45 px-3 py-2 text-xs text-warning">
              <span className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{resolvedDirector.reason}</span>
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {readyAlternativeDirectors.map((alt) => (
                  <StudioButton
                    key={alt}
                    variant="secondary"
                    size="xs"
                    testId={`studio-switch-director-${alt}`}
                    disabled={updatingDirector}
                    onClick={() =>
                      void handleUpdateEditingDirector({ editingDirectorProvider: alt })
                    }
                  >
                    Usar {alt === 'antigravity' ? 'Antigravity' : alt === 'codex' ? 'Codex' : 'Claude'}
                  </StudioButton>
                ))}
                <StudioButton
                  variant="subtle"
                  size="xs"
                  onClick={() => navigate('/configuracoes?secao=ia')}
                >
                  Configurar provedor
                </StudioButton>
              </div>
            </div>
          ) : null}
          {directorResult ? (
            <div
              data-testid="studio-editing-director-result"
              className={`rounded-lg border px-3 py-2.5 text-xs space-y-2 ${
                directorResult.ok
                  ? 'border-border-soft bg-input/70 text-text'
                  : 'border-danger/40 bg-danger-subtle/40 text-danger'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">
                  {directorResult.ok
                    ? `Plano do Diretor (${
                        directorResult.providerUsed
                          ? EDITING_DIRECTOR_PROVIDER_LABELS[directorResult.providerUsed]
                          : EDITING_DIRECTOR_PROVIDER_LABELS[editingDirectorProvider]
                      })`
                    : 'Não foi possível executar o Diretor de Edição'}
                </span>
                {directorResult.modelUsed ? (
                  <span className="rounded border border-border-soft bg-elevated px-2 py-0.5 text-xs text-muted">
                    {directorResult.canonicalModel &&
                    directorResult.canonicalModel !== directorResult.modelUsed
                      ? `${directorResult.modelUsed} → ${directorResult.canonicalModel}`
                      : directorResult.canonicalModel || directorResult.modelUsed}
                  </span>
                ) : null}
              </div>
              <p className="text-xs leading-relaxed text-muted">
                {directorResult.ok ? directorResult.summary : directorResult.error}
              </p>
              {directorResult.ok && directorResult.operations.length > 0 ? (
                <div className="text-xs text-muted">
                  {directorResult.appliedOperationsCount} ajuste(s) preparado(s)
                  {directorResult.upgradedImagesCount > 0
                    ? ` · ${directorResult.upgradedImagesCount} imagem(ns) trocada(s) por vídeo`
                    : ''}
                  .
                </div>
              ) : null}
              {pendingDirectorTimeline ? (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <StudioButton
                    variant="primary"
                    size="xs"
                    testId="studio-apply-director-plan"
                    loading={applyingDirectorPlan}
                    onClick={() => void handleApplyPendingDirectorPlan()}
                  >
                    <CheckCircle2 className="h-3 w-3" />
                    Aplicar plano na timeline
                  </StudioButton>
                  <StudioButton
                    variant="ghost"
                    size="xs"
                    disabled={applyingDirectorPlan}
                    onClick={() => setPendingDirectorTimeline(null)}
                  >
                    Descartar
                  </StudioButton>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>

      {/* Monitor de Preview + Detalhe do Clipe Selecionado */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <StudioPanel
            title={
              selectedVm
                ? `Monitor — Cena ${selectedVm.sceneId} (${formatTimecode(selectedVm.scene.editStartSec, true)} → ${formatTimecode(selectedVm.scene.editEndSec, true)})`
                : 'Monitor de preview'
            }
            actions={
              selectedVm && audioSrc ? (
                <StudioButton
                  variant="subtle"
                  size="xs"
                  onClick={() => handlePlaySceneAudio(selectedVm)}
                >
                  {playingMaster ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                  {playingMaster ? 'Pausar áudio' : 'Ouvir trecho na timeline'}
                </StudioButton>
              ) : undefined
            }
          >
            {audioSrc ? (
              <audio
                ref={masterAudioRef}
                src={audioSrc}
                preload="metadata"
                onEnded={() => setPlayingMaster(false)}
                onTimeUpdate={(e) => {
                  if (selectedVm && e.currentTarget.currentTime >= selectedVm.scene.editEndSec) {
                    e.currentTarget.pause()
                    setPlayingMaster(false)
                  }
                }}
              />
            ) : null}

            <div className="overflow-hidden rounded-lg border border-border-soft bg-black">
              {selectedVm?.latestVideo?.localPath ? (
                <video
                  key={selectedVm.latestVideo.localPath}
                  src={toLocalAtlasMediaUrl(selectedVm.latestVideo.localPath)}
                  controls
                  preload="metadata"
                  className="aspect-[16/9] w-full object-contain"
                />
              ) : selectedVm?.latestFrame?.localPath ? (
                <LocalImageThumb
                  filePath={selectedVm.latestFrame.localPath}
                  alt={`Preview ${selectedVm.sceneId}`}
                  className="aspect-[16/9] w-full object-contain"
                />
              ) : latestPreviewExport?.localPath ? (
                <video
                  src={toLocalAtlasMediaUrl(latestPreviewExport.localPath)}
                  controls
                  preload="metadata"
                  className="aspect-[16/9] w-full object-contain"
                />
              ) : (
                <div className="flex aspect-[16/9] flex-col items-center justify-center gap-2 text-xs text-muted-2">
                  <Film className="h-7 w-7 opacity-40" />
                  <span>Cena {selectedVm?.sceneId} ainda sem frame ou vídeo gerado.</span>
                </div>
              )}
            </div>
          </StudioPanel>
        </div>

        <div className="lg:col-span-5">
          <StudioPanel
            title="Detalhes do corte selecionado"
            subtitle={selectedVm?.musicalSection}
            actions={
              editorProject ? (
                <StudioButton variant="ghost" size="xs" onClick={onOpenExport}>
                  Ir para Exportação
                </StudioButton>
              ) : undefined
            }
          >
            {selectedVm ? (
              <div className="space-y-3 text-xs">
                <dl className="grid grid-cols-2 gap-3">
                  <div>
                    <dt className="text-xs text-muted">Entrada / Saída</dt>
                    <dd className="mt-0.5 font-medium tabular-nums text-text">
                      {formatTimecode(selectedVm.scene.editStartSec, true)} →{' '}
                      {formatTimecode(selectedVm.scene.editEndSec, true)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">Duração do corte</dt>
                    <dd className="mt-0.5 font-medium tabular-nums text-text">
                      {selectedVm.editDurationSec.toFixed(2)}s
                    </dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-xs text-muted">Mídia na timeline</dt>
                    <dd className="mt-0.5 font-medium text-text">
                      {selectedVm.latestVideo
                        ? 'Vídeo renderizado'
                        : selectedVm.latestFrame
                          ? 'Frame estático (provisório)'
                          : 'Marcador de posição'}
                    </dd>
                  </div>
                </dl>

                {selectedVm.lyricExcerpt ? (
                  <div className="rounded-lg border border-border-soft bg-topbar/55 p-3">
                    <div className="text-xs text-muted">Trecho da letra</div>
                    <p className="mt-0.5 text-text">&ldquo;{selectedVm.lyricExcerpt}&rdquo;</p>
                  </div>
                ) : null}

                {selectedVm.editorialTransitionNote ? (
                  <div className="rounded-lg border border-border-soft bg-topbar/55 p-3">
                    <div className="text-xs text-muted">Transição sugerida</div>
                    <p className="mt-0.5 text-text">{selectedVm.editorialTransitionNote}</p>
                  </div>
                ) : null}

                {/* Controle criativo da cena selecionada: versões, substituição e regeneração individual */}
                <div className="space-y-2.5 rounded-lg border border-border-soft bg-topbar/55 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-text">
                      <History className="h-3.5 w-3.5 text-muted" />
                      Versões e substituição desta cena
                    </span>
                    <span className="text-xs text-muted">
                      Preserva edições manuais da timeline
                    </span>
                  </div>

                  {sceneVideoVersions.length > 0 ? (
                    <div className="space-y-1.5">
                      <div className="text-xs text-muted">Versões de vídeo ({sceneVideoVersions.length}):</div>
                      <div className="flex flex-wrap gap-1.5">
                        {sceneVideoVersions.map((ver) => {
                          const active = ver.id === activeVideoVersionId
                          return (
                            <button
                              key={ver.id}
                              type="button"
                              disabled={sceneActionBusy || active}
                              onClick={() => void handleSelectSceneVersion(ver.id)}
                              className={`rounded-md border px-2 py-1 text-xs font-medium transition-colors ${
                                active
                                  ? 'border-accent bg-accent-subtle/60 text-accent'
                                  : 'border-border-soft bg-input text-muted hover:border-border hover:text-text'
                              }`}
                            >
                              v{ver.version} {active ? '· ativa' : '· usar'}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ) : null}

                  {sceneFrameVersions.length > 1 ? (
                    <div className="space-y-1.5">
                      <div className="text-xs text-muted">Versões de frame ({sceneFrameVersions.length}):</div>
                      <div className="flex flex-wrap gap-1.5">
                        {sceneFrameVersions.map((ver) => {
                          const active = ver.id === activeFrameVersionId
                          return (
                            <button
                              key={ver.id}
                              type="button"
                              disabled={sceneActionBusy || active}
                              onClick={() => void handleSelectSceneVersion(ver.id)}
                              className={`rounded-md border px-2 py-1 text-xs font-medium transition-colors ${
                                active
                                  ? 'border-accent bg-accent-subtle/60 text-accent'
                                  : 'border-border-soft bg-input text-muted hover:border-border hover:text-text'
                              }`}
                            >
                              Frame v{ver.version} {active ? '· ativo' : '· usar'}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <StudioButton
                      variant="subtle"
                      size="xs"
                      disabled={sceneActionBusy}
                      onClick={() =>
                        void handleReplaceSceneMedia(
                          selectedVm.scene.sceneKind === 'broll' ? 'broll_video' : 'lipsync_video',
                        )
                      }
                    >
                      <Upload className="h-3 w-3" />
                      Substituir vídeo
                    </StudioButton>
                    <StudioButton
                      variant="subtle"
                      size="xs"
                      disabled={sceneActionBusy}
                      onClick={() => void handleReplaceSceneMedia('frame_image')}
                    >
                      <Upload className="h-3 w-3" />
                      Substituir imagem
                    </StudioButton>
                    <StudioButton
                      variant="subtle"
                      size="xs"
                      disabled={sceneActionBusy}
                      onClick={() =>
                        void handleRegenerateSelectedScene(
                          selectedVm.scene.sceneKind === 'broll' ? 'broll_video' : 'scene_frame',
                        )
                      }
                    >
                      <RefreshCw className="h-3 w-3" />
                      {selectedVm.scene.sceneKind === 'broll'
                        ? 'Regenerar B-roll'
                        : 'Regenerar frame'}
                    </StudioButton>
                  </div>
                </div>

                {editorProject?.validation && !editorProject.validation.valid ? (
                  <div className="rounded-lg border border-warning/35 bg-warning-subtle/55 p-3 text-xs text-warning">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Avisos da timeline ({editorProject.validation.issues.length})
                    </div>
                    <ul className="mt-1 space-y-1">
                      {editorProject.validation.issues.slice(0, 3).map((iss, idx) => (
                        <li key={idx}>• {iss.message}</li>
                      ))}
                    </ul>
                  </div>
                ) : editorProject ? (
                  <div className="flex items-center gap-2 rounded-lg border border-success/30 bg-success-subtle/60 px-3 py-2 text-xs text-success">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    Timeline validada e pronta para refinamento ou exportação.
                  </div>
                ) : null}
              </div>
            ) : null}
          </StudioPanel>
        </div>
      </div>

      {/* Timeline Audiovisual Multitrilha (Visual com os 6 estados progressivos) */}
      <StudioPanel
        title={
          <span className="inline-flex items-center gap-2">
            <Layers className="h-4 w-4 text-muted" />
            Timeline progressiva ({formatTimecode(masterDurationSec)})
          </span>
        }
        subtitle="Assista aos trechos já montados enquanto as demais cenas seguem em geração. Clique em qualquer cena para inspecionar ou abrir no Editor nativo."
      >
        <div
          data-testid="progressive-timeline-legend"
          className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted"
        >
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm border border-dashed border-border-strong bg-input" />
            {EDITOR_SCENE_SLOT_STATUS_LABELS.awaiting_generation}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm border border-accent bg-accent-subtle" />
            {EDITOR_SCENE_SLOT_STATUS_LABELS.processing}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm border border-info bg-info-subtle" />
            {EDITOR_SCENE_SLOT_STATUS_LABELS.provisional}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm border border-success bg-success/75" />
            {EDITOR_SCENE_SLOT_STATUS_LABELS.qc_approved}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm border border-danger bg-danger-subtle" />
            {EDITOR_SCENE_SLOT_STATUS_LABELS.needs_correction}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm border border-gold bg-warning-subtle" />
            {EDITOR_SCENE_SLOT_STATUS_LABELS.manually_edited}
          </span>
        </div>
        <div className="overflow-x-auto pb-1">
          <div className="min-w-[960px] space-y-2">
            {/* Régua de tempo */}
            <div className="flex justify-between px-1 font-mono text-xs tabular-nums text-muted">
              {[0, 0.2, 0.4, 0.6, 0.8, 1].map((p) => (
                <span key={p}>{formatTimecode(masterDurationSec * p)}</span>
              ))}
            </div>

            {/* Trilha V1 — Vídeo */}
            <div className="flex items-center gap-2">
              <span className="flex w-16 shrink-0 items-center gap-1 text-xs font-semibold text-muted">
                <Scissors className="h-3.5 w-3.5 text-track-video" />
                Vídeo
              </span>
              <div className="flex h-12 flex-1 gap-0.5 rounded-lg border border-border-soft bg-topbar p-1">
                {sceneVms.map((vm) => {
                  const pct =
                    masterDurationSec > 0
                      ? Math.max(1.2, (vm.editDurationSec / masterDurationSec) * 100)
                      : 100 / Math.max(1, sceneVms.length)
                  const selected = selectedVm?.sceneNumber === vm.sceneNumber
                  const slotStatus =
                    sceneSlotStatusByNumber.get(vm.sceneNumber) ?? 'awaiting_generation'
                  const bg =
                    slotStatus === 'qc_approved'
                      ? 'bg-success/80 border-success text-on-accent'
                      : slotStatus === 'manually_edited'
                        ? 'bg-track-text-surface border-gold text-ivory'
                        : slotStatus === 'needs_correction'
                          ? 'bg-danger-subtle border-danger text-text'
                          : slotStatus === 'provisional'
                            ? 'bg-track-video-surface border-track-video/80 text-ivory'
                            : slotStatus === 'processing'
                              ? 'bg-accent-subtle border-accent text-accent'
                              : 'bg-input border-dashed border-border-strong text-muted'

                  return (
                    <button
                      key={vm.scene.id}
                      type="button"
                      data-slot-status={slotStatus}
                      onClick={() => setSelectedSceneNum(vm.sceneNumber)}
                      style={{ width: `${pct}%` }}
                      title={`${vm.sceneId} · ${EDITOR_SCENE_SLOT_STATUS_LABELS[slotStatus]} (${formatTimecode(vm.scene.editStartSec, true)} → ${formatTimecode(vm.scene.editEndSec, true)})`}
                      className={`flex h-full items-center justify-center overflow-hidden rounded border px-1 font-mono text-xs font-semibold tabular-nums transition-all ${bg} ${
                        selected ? 'ring-2 ring-ivory' : 'opacity-90 hover:opacity-100'
                      }`}
                    >
                      <span className="truncate">{vm.sceneId}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Trilha A1 — Áudio Master */}
            <div className="flex items-center gap-2">
              <span className="flex w-16 shrink-0 items-center gap-1 text-xs font-semibold text-muted">
                <Music2 className="h-3.5 w-3.5 text-track-audio" />
                Áudio
              </span>
              <div className="flex h-9 flex-1 items-center rounded-lg border border-track-audio/35 bg-track-audio-surface px-3 text-xs text-track-audio">
                <span className="truncate font-medium">
                  {snapshot.track?.name || snapshot.project.name} — Master ({formatTimecode(masterDurationSec)})
                </span>
              </div>
            </div>
          </div>
        </div>
      </StudioPanel>

      {/* Opção avançada: montagem de janela isolada */}
      <StudioCollapsible
        title="Montagem isolada de trecho (revisão parcial)"
        subtitle="Monte apenas um intervalo específico da música no editor sem alterar o corte principal."
      >
        <div className="flex flex-wrap items-end gap-3 text-xs">
          <label className="block">
            <span className="mb-1 block text-xs text-muted">Nome da revisão</span>
            <input
              type="text"
              value={revisionName}
              onChange={(e) => setRevisionName(e.target.value)}
              placeholder="Ex.: Refrão 1"
              className="h-8 w-44 rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-muted">Início (s)</span>
            <input
              type="number"
              min="0"
              value={revisionStart}
              onChange={(e) => setRevisionStart(e.target.value)}
              className="h-8 w-24 rounded-lg border border-border-soft bg-input px-2.5 text-xs tabular-nums text-text"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-muted">Fim (s)</span>
            <input
              type="number"
              min="1"
              value={revisionEnd}
              onChange={(e) => setRevisionEnd(e.target.value)}
              className="h-8 w-24 rounded-lg border border-border-soft bg-input px-2.5 text-xs tabular-nums text-text"
            />
          </label>
          <StudioButton
            variant="secondary"
            size="sm"
            loading={assembling}
            onClick={() => void handleAssembleTimeline(true)}
          >
            <Wrench className="h-3.5 w-3.5" />
            Montar trecho isolado
          </StudioButton>
        </div>
      </StudioCollapsible>
    </div>
  )
}
