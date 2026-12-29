import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Cpu,
  FileAudio,
  FileText,
  FolderOpen,
  HardDrive,
  Hand,
  Music2,
  Palette,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Sparkles,
  UserCheck,
} from 'lucide-react'
import type {
  AiStudioDestinationFolderValidation,
  AiStudioIpcCreateRunInput,
  AiStudioIpcHubData,
} from '@shared/aiStudio/ipcTypes'
import type {
  AiStudioAutonomyLevel,
  AiStudioFinalizationMode,
  AiStudioGenerationMode,
} from '@shared/aiStudio/types'
import { isAutomaticFlowGenerationEnabled } from '@shared/aiStudio/types'
import {
  BROLL_EXPANSION_QUICK_COUNTS,
  type BrollExpansionQuantityMode,
} from '@shared/creativeEngine/cinematicExpansion'
import {
  DEFAULT_PRODUCTION_CREATIVE_FREEDOM,
  type ProductionCreativeFreedomPermissions,
} from '@shared/creativeEngine/sessionContracts'
import {
  EDITING_DIRECTOR_AUTONOMY_LABELS,
  EDITING_DIRECTOR_PROVIDER_LABELS,
  resolveEditingDirectorSelection,
  type EditingDirectorAutonomyMode,
  type EditingDirectorProvider,
} from '@shared/agents/claude'
import type { AgentModelsBundle } from '@shared/agents/types'
import {
  listOperationalLtxVersions,
  type LtxOperationalPresetId,
} from '@shared/aiStudio/ltxVersionCatalog'
import {
  AI_STUDIO_PROVIDER_CAPABILITIES,
  formatAiStudioDirectorProviderLabel,
  formatBrollResolutionStrategyLabel,
  formatLipsyncCutDurationSummary,
  getLtxCutDurationBounds,
  validateLipsyncCutDurationConfig,
  type AiStudioBrollResolutionStrategy,
  type AiStudioDirectorProvider,
  type AiStudioLipsyncCutDurationConfig,
} from '@shared/aiStudio/productionDirectorConfig'
import {
  canonicalizeFlowModelName,
  matchFlowModelOption,
} from '@shared/aiStudio/flowAccountCapabilities'
import {
  ATLAS_FREE_PROVIDER_IDS,
  isFreeAtlasAiProvider,
  type AtlasAiProviderId,
} from '@shared/ai/providers'
import { getAtlasApi } from '../../../lib/api'
import { useAtlasAiProviders } from '../../../hooks/useAtlasAiProviders'
import { useFlowAccountCapabilities } from '../../../lib/flowAccountCapabilitiesStore'
import { StudioButton, StudioModal, StudioStatusBadge } from './studioDesign'
import {
  ARTISTIC_DIRECTION_PRESETS,
  EDITORIAL_FORMAT_OPTIONS,
  buildCreateRunPayload,
  fileBasename,
  fileDirname,
  formatLtxPresetFullLabel,
  formatLtxPresetShortLabel,
  isLiveShowPresentationPreset,
  loadCreationDefaults,
  resolveNewProductionDestinationState,
  saveCreationDefaults,
  translateAutonomyLevel,
  translateFinalizationMode,
  translateGenerationMode,
  type ArtisticDirectionPresetOption,
  type EditorialFormatChoice,
  type StageDirectionOptions,
} from './studioDomain'

type WizardStep = 0 | 1 | 2 | 3

const WIZARD_STEPS: Array<{ id: WizardStep; title: string; short: string }> = [
  { id: 0, title: 'Música e artista', short: '1. Música' },
  { id: 1, title: 'Direção artística', short: '2. Direção' },
  { id: 2, title: 'IA e provedores', short: '3. Provedores' },
  { id: 3, title: 'Automação e resumo', short: '4. Resumo' },
]

export function StudioCreationWizardModal({
  open,
  hub,
  initialChannelId,
  onClose,
  onCreateRun,
  onNotify,
}: {
  open: boolean
  hub: AiStudioIpcHubData | null
  initialChannelId?: string | null
  onClose: () => void
  onCreateRun: (input: AiStudioIpcCreateRunInput) => Promise<void>
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
}) {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const savedDefaults = useMemo(() => loadCreationDefaults(), [])

  const [step, setStep] = useState<WizardStep>(0)
  const [submitting, setSubmitting] = useState(false)

  // Etapa A — Música e artista
  const [projectId, setProjectId] = useState<string>('')
  const [projectName, setProjectName] = useState('')
  const [channelId, setChannelId] = useState<string>(() => initialChannelId?.trim() || '')

  useEffect(() => {
    if (!open) return
    const nextChannel = initialChannelId?.trim() || ''
    if (nextChannel) {
      setChannelId(nextChannel)
    }
  }, [open, initialChannelId])
  const [audioFilePath, setAudioFilePath] = useState<string>('')
  const [officialLyrics, setOfficialLyrics] = useState('')
  const [sunoStyle, setSunoStyle] = useState('')
  const [projectFolderPath, setProjectFolderPath] = useState<string>('')
  const [isFolderCustomized, setIsFolderCustomized] = useState<boolean>(false)
  const [folderValidation, setFolderValidation] =
    useState<AiStudioDestinationFolderValidation | null>(null)
  const [validatingFolder, setValidatingFolder] = useState<boolean>(false)

  // Etapa B — Direção artística, cortes LipSync e B-rolls
  const [presentationStyle, setPresentationStyle] = useState<ArtisticDirectionPresetOption['id']>(
    savedDefaults.presentationStyle,
  )
  const [editorialFormat, setEditorialFormat] = useState<EditorialFormatChoice>(
    savedDefaults.editorialFormat,
  )
  const [brollResolutionStrategy, setBrollResolutionStrategy] =
    useState<AiStudioBrollResolutionStrategy>(savedDefaults.brollResolutionStrategy)
  const [lipsyncCutDuration, setLipsyncCutDuration] = useState<AiStudioLipsyncCutDurationConfig>(
    savedDefaults.lipsyncCutDuration,
  )
  const [comfyScenePercent, setComfyScenePercent] = useState<number>(savedDefaults.comfyScenePercent)
  const [stageOptions, setStageOptions] = useState<StageDirectionOptions>(savedDefaults.stageOptions)
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16'>(savedDefaults.aspectRatio)
  const [customNotes, setCustomNotes] = useState('')

  // Etapa C — IA principal da produção + Provedores independentes (Google Flow + ComfyUI LTX-2.3)
  const [primaryAiProvider, setPrimaryAiProvider] = useState<AiStudioDirectorProvider>(
    savedDefaults.primaryAiDirector.provider,
  )
  const [primaryAiModel, setPrimaryAiModel] = useState<string>(
    savedDefaults.primaryAiDirector.model ?? '',
  )
  const [primaryAiEffort, setPrimaryAiEffort] = useState<string>(
    savedDefaults.primaryAiDirector.effort ?? '',
  )
  const [editingDirectorCustomOverride, setEditingDirectorCustomOverride] = useState<boolean>(
    savedDefaults.editingDirectorProvider !== savedDefaults.primaryAiDirector.provider,
  )
  const [editingDirectorProvider, setEditingDirectorProvider] = useState<EditingDirectorProvider>(
    savedDefaults.editingDirectorProvider,
  )
  const [editingDirectorAutonomyMode, setEditingDirectorAutonomyMode] =
    useState<EditingDirectorAutonomyMode>(savedDefaults.editingDirectorAutonomyMode)
  const [agentModelsBundle, setAgentModelsBundle] = useState<AgentModelsBundle | null>(null)
  const [referenceImageModel, setReferenceImageModel] = useState<string>(
    savedDefaults.referenceImageModel || hub?.defaultImageModel || savedDefaults.imageModel,
  )
  const [sceneImageModel, setSceneImageModel] = useState<string>(
    savedDefaults.sceneImageModel || hub?.defaultImageModel || savedDefaults.imageModel,
  )
  const [brollModel, setBrollModel] = useState<string>(savedDefaults.brollModel)
  const [flowModality, setFlowModality] = useState<'auto' | 'free_only' | 'allow_paid'>(
    savedDefaults.flowModality,
  )
  const [flowDownloadQuality, setFlowDownloadQuality] = useState<'original' | '1080p' | '4k'>(
    savedDefaults.flowDownloadQuality,
  )
  const [lipsyncWorkflowPreset, setLipsyncWorkflowPreset] = useState<LtxOperationalPresetId>(
    savedDefaults.lipsyncWorkflowPreset,
  )
  const [useNetworkVolume, setUseNetworkVolume] = useState<boolean>(savedDefaults.useNetworkVolume)
  const [autoTemporaryPod, setAutoTemporaryPod] = useState<boolean>(savedDefaults.autoTemporaryPod)
  const [preferredGpuId, setPreferredGpuId] = useState<string>(savedDefaults.preferredGpuId)
  const [sceneGenerationMode, setSceneGenerationMode] = useState<AiStudioGenerationMode>(
    savedDefaults.sceneGenerationMode,
  )
  const [referenceGenerationMode, setReferenceGenerationMode] = useState<AiStudioGenerationMode>(
    savedDefaults.referenceGenerationMode,
  )
  const [agentProviders, setAgentProviders] = useState<{
    antigravityReady: boolean
    antigravityNote: string
    codexReady: boolean
    codexNote: string
    claudeReady: boolean
    claudeNote: string
  }>({
    antigravityReady: false,
    antigravityNote: 'Verificando conexão...',
    codexReady: false,
    codexNote: 'Verificando conexão...',
    claudeReady: false,
    claudeNote: 'Verificando conexão...',
  })

  // Etapa D — Automação e finalização
  const [autonomyLevel, setAutonomyLevel] = useState<AiStudioAutonomyLevel>(
    savedDefaults.autonomyLevel,
  )
  const [finalizationMode, setFinalizationMode] = useState<AiStudioFinalizationMode>(
    savedDefaults.finalizationMode ?? 'review_before_export',
  )
  const isSupervisedIsolatedProfile = Boolean(hub?.activeProfile?.isIsolated)
  const [startAnalysisTouched, setStartAnalysisTouched] = useState<boolean>(false)
  const [startAnalysisOnCreate, setStartAnalysisOnCreate] = useState<boolean>(
    () => !isSupervisedIsolatedProfile && savedDefaults.autonomyLevel !== 'step_by_step',
  )
  const [pilotEnvLabel, setPilotEnvLabel] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    api?.system
      ?.getBuildInfo?.()
      .then((info) => {
        if (active && info?.isDevPilot && info.environmentBadgeLabel) {
          setPilotEnvLabel(info.environmentBadgeLabel)
        }
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [api])

  useEffect(() => {
    if (startAnalysisTouched) return
    setStartAnalysisOnCreate(!isSupervisedIsolatedProfile && autonomyLevel !== 'step_by_step')
  }, [autonomyLevel, isSupervisedIsolatedProfile, startAnalysisTouched])
  const [creativeFreedom, setCreativeFreedom] = useState<ProductionCreativeFreedomPermissions>(
    savedDefaults.creativeFreedom ?? { ...DEFAULT_PRODUCTION_CREATIVE_FREEDOM },
  )
  const [saveAsDefault, setSaveAsDefault] = useState(false)

  const { providers: atlasProviders } = useAtlasAiProviders()

  const {
    capabilities,
    loading: loadingFlow,
    imageModelsResponse,
    refresh: refreshFlow,
  } = useFlowAccountCapabilities({
    autoLoad: open,
    selectedImageModelId: referenceImageModel,
    defaultImageModel: hub?.defaultImageModel,
  })

  // Consulta status real de Antigravity, Codex e Claude ao abrir o assistente (com assinatura live)
  useEffect(() => {
    if (!open) return
    let cancelled = false
    const formatAgy = (ag: { connected?: boolean; authenticated?: boolean } | null) => {
      const ready = Boolean(ag && ag.connected && ag.authenticated !== false)
      return {
        antigravityReady: ready,
        antigravityNote: ready
          ? 'Conectado via Antigravity CLI para direção criativa, visão multimodal e edição MCP isolada.'
          : 'Conecte sua conta Google/Antigravity nas Configurações do Atlas.',
      }
    }
    const formatCodex = (cx: { connected?: boolean; authenticated?: boolean } | null) => {
      const ready = Boolean(cx && cx.connected && cx.authenticated !== false)
      return {
        codexReady: ready,
        codexNote: ready
          ? 'Conectado via Codex CLI para direção criativa, prompts e edição MCP.'
          : 'Não conectado nas Configurações do Atlas.',
      }
    }
    const formatClaude = (cl: {
      connected?: boolean
      authenticated?: boolean
      activeModality?: string
      cliInstalled?: boolean
      cliVersion?: string | null
    } | null) => {
      const ready = Boolean(cl && cl.connected && cl.authenticated !== false)
      return {
        claudeReady: ready,
        claudeNote: ready
          ? cl?.activeModality === 'anthropic_api'
            ? 'Conectado via API oficial da Anthropic.'
            : `Conectado via Claude Code CLI${cl?.cliVersion ? ` (${cl.cliVersion})` : ''} com suporte a MCP isolado.`
          : cl?.cliInstalled
            ? 'Claude Code CLI instalado, aguardando login ou API Key nas Configurações.'
            : 'Configure o Claude Code CLI ou sua Anthropic API Key nas Configurações.',
      }
    }

    void (async () => {
      try {
        const [ag, cx, cl, modelsBundle] = await Promise.all([
          api.antigravity.status().catch(() => null),
          api.codex.status().catch(() => null),
          api.claude?.status ? api.claude.status().catch(() => null) : Promise.resolve(null),
          api.agents?.getCapabilities ? api.agents.getCapabilities().catch(() => null) : Promise.resolve(null),
        ])
        if (cancelled) return
        if (modelsBundle) {
          setAgentModelsBundle(modelsBundle)
        }
        setAgentProviders({
          ...formatAgy(ag),
          ...formatCodex(cx),
          ...formatClaude(cl),
        })
        if (ag?.authState === 'initializing' && api.antigravity?.healthCheck) {
          void api.antigravity
            .healthCheck()
            .then((fresh) => {
              if (!cancelled && fresh) setAgentProviders((prev) => ({ ...prev, ...formatAgy(fresh) }))
            })
            .catch(() => undefined)
        }
        if (cx?.authState === 'initializing' && api.codex?.healthCheck) {
          void api.codex
            .healthCheck()
            .then((fresh) => {
              if (!cancelled && fresh) setAgentProviders((prev) => ({ ...prev, ...formatCodex(fresh) }))
            })
            .catch(() => undefined)
        }
        if (cl?.authState === 'initializing' && api.claude?.healthCheck) {
          void api.claude
            .healthCheck()
            .then((fresh) => {
              if (!cancelled && fresh) setAgentProviders((prev) => ({ ...prev, ...formatClaude(fresh) }))
            })
            .catch(() => undefined)
        }
      } catch {
        /* fallback silencioso */
      }
    })()

    const offAgy = api.antigravity?.onAuthStateChanged?.((fresh) => {
      setAgentProviders((prev) => ({ ...prev, ...formatAgy(fresh) }))
    })
    const offCodex = api.codex?.onAuthStateChanged?.((fresh) => {
      setAgentProviders((prev) => ({ ...prev, ...formatCodex(fresh) }))
    })
    const offClaude = api.claude?.onAuthStateChanged?.((fresh) => {
      setAgentProviders((prev) => ({ ...prev, ...formatClaude(fresh) }))
    })
    return () => {
      cancelled = true
      offAgy?.()
      offCodex?.()
      offClaude?.()
    }
  }, [open, api])

  // Seleciona automaticamente modelos disponíveis quando a conta Flow responde,
  // tolerando avisos/sufixos do Google (ex.: "(Legacy)", "Deprecated ...") sem quebrar seleções.
  const availableImageModels = useMemo(
    () => imageModelsResponse.models.filter((m) => m.availableInFlow),
    [imageModelsResponse.models],
  )
  const availableVideoModels = useMemo(
    () => (capabilities?.videoModels ?? []).filter((m) => m.availableInAccount),
    [capabilities?.videoModels],
  )

  const findImageModelResilient = (target: string) => {
    const clean = target.trim()
    if (!clean) return null
    const direct = availableImageModels.find((m) => m.id.toLowerCase() === clean.toLowerCase())
    if (direct) return direct
    const targetCanon = canonicalizeFlowModelName(clean)
    return (
      availableImageModels.find((m) => canonicalizeFlowModelName(m.id) === targetCanon) ?? null
    )
  }

  useEffect(() => {
    if (availableImageModels.length === 0) return
    const matchedRef = findImageModelResilient(referenceImageModel)
    if (matchedRef) {
      if (matchedRef.id !== referenceImageModel) setReferenceImageModel(matchedRef.id)
    } else {
      const preferred =
        (hub?.defaultImageModel ? findImageModelResilient(hub.defaultImageModel) : null) ??
        availableImageModels[0]!
      setReferenceImageModel(preferred.id)
    }
  }, [availableImageModels, referenceImageModel, hub?.defaultImageModel])

  useEffect(() => {
    if (availableImageModels.length === 0) return
    const matchedScene = findImageModelResilient(sceneImageModel)
    if (matchedScene) {
      if (matchedScene.id !== sceneImageModel) setSceneImageModel(matchedScene.id)
    } else {
      const preferred =
        (hub?.defaultImageModel ? findImageModelResilient(hub.defaultImageModel) : null) ??
        availableImageModels[0]!
      setSceneImageModel(preferred.id)
    }
  }, [availableImageModels, sceneImageModel, hub?.defaultImageModel])

  useEffect(() => {
    if (availableVideoModels.length === 0) return
    const matchedVideo = matchFlowModelOption(brollModel, availableVideoModels)
    if (matchedVideo) {
      if (matchedVideo.id !== brollModel) setBrollModel(matchedVideo.id)
    } else {
      const freeFirst =
        availableVideoModels.find((m) => m.pricingStatus === 'confirmed_free') ??
        availableVideoModels.find((m) => m.isLowerPriority) ??
        availableVideoModels[0]!
      setBrollModel(freeFirst.id)
    }
  }, [availableVideoModels, brollModel])

  const selectedArtist = useMemo(
    () => hub?.artists.find((a) => a.id === channelId) ?? null,
    [hub?.artists, channelId],
  )
  const selectedPreset = useMemo(
    () =>
      ARTISTIC_DIRECTION_PRESETS.find((p) => p.id === presentationStyle) ??
      ARTISTIC_DIRECTION_PRESETS[0]!,
    [presentationStyle],
  )
  const selectedRefImageOption = useMemo(
    () => findImageModelResilient(referenceImageModel),
    [availableImageModels, referenceImageModel],
  )
  const selectedSceneImageOption = useMemo(
    () => findImageModelResilient(sceneImageModel),
    [availableImageModels, sceneImageModel],
  )
  const selectedVideoOption = useMemo(
    () => matchFlowModelOption(brollModel, availableVideoModels),
    [availableVideoModels, brollModel],
  )

  const operationalLtxVersions = useMemo(
    () => (hub?.ltxVersions ?? []).filter((v) => v.operational),
    [hub?.ltxVersions],
  )
  const selectedLtxVersion = useMemo(
    () =>
      operationalLtxVersions.find((v) => v.preset === lipsyncWorkflowPreset) ??
      operationalLtxVersions[0] ??
      null,
    [operationalLtxVersions, lipsyncWorkflowPreset],
  )
  const brollScenePercent = 100 - comfyScenePercent

  const ltxCutBounds = useMemo(
    () => getLtxCutDurationBounds(lipsyncWorkflowPreset),
    [lipsyncWorkflowPreset],
  )
  const lipsyncCutValidation = useMemo(
    () => validateLipsyncCutDurationConfig(lipsyncCutDuration, lipsyncWorkflowPreset),
    [lipsyncCutDuration, lipsyncWorkflowPreset],
  )

  const selectedProviderModelSnapshot = useMemo(() => {
    if (!agentModelsBundle) return null
    if (primaryAiProvider === 'claude') return agentModelsBundle.claude ?? null
    if (primaryAiProvider === 'codex') return agentModelsBundle.codex ?? null
    if (primaryAiProvider === 'antigravity') return agentModelsBundle.antigravity ?? null
    return null
  }, [agentModelsBundle, primaryAiProvider])

  const selectedProviderModels = useMemo(
    () => selectedProviderModelSnapshot?.models ?? [],
    [selectedProviderModelSnapshot],
  )

  const selectedProviderEfforts = useMemo(() => {
    const modelObj = selectedProviderModels.find((m) => m.id === primaryAiModel)
    if (modelObj?.reasoningEfforts && modelObj.reasoningEfforts.length > 0) {
      return modelObj.reasoningEfforts
    }
    if (selectedProviderModelSnapshot?.supportsReasoningEffort) {
      return selectedProviderModelSnapshot.reasoningEfforts ?? []
    }
    return []
  }, [selectedProviderModels, primaryAiModel, selectedProviderModelSnapshot])

  const effectiveEditingDirectorProvider: EditingDirectorProvider = editingDirectorCustomOverride
    ? editingDirectorProvider
    : primaryAiProvider

  const handleSelectPrimaryAiProvider = (nextProvider: AiStudioDirectorProvider) => {
    setPrimaryAiProvider(nextProvider)
    const snap =
      nextProvider === 'claude'
        ? agentModelsBundle?.claude
        : nextProvider === 'codex'
          ? agentModelsBundle?.codex
          : nextProvider === 'antigravity'
            ? agentModelsBundle?.antigravity
            : null
    setPrimaryAiModel(snap?.currentModel || snap?.models[0]?.id || '')
    setPrimaryAiEffort(snap?.currentReasoningEffort || '')
    if (!editingDirectorCustomOverride) {
      setEditingDirectorProvider(nextProvider)
    }
  }

  const handleSelectPresentationStyle = (nextStyle: ArtisticDirectionPresetOption['id']) => {
    setPresentationStyle(nextStyle)
    if (isLiveShowPresentationPreset(nextStyle)) {
      setStageOptions((prev) => ({ ...prev, audience: true }))
    }
  }

  const selectedMusicProject = useMemo(
    () => hub?.musicProjects.find((p) => p.id === projectId) ?? null,
    [hub?.musicProjects, projectId],
  )
  const destinationState = useMemo(
    () =>
      resolveNewProductionDestinationState({
        audioFilePath,
        projectFolderPath,
        isFolderCustomized,
        existingProjectFolderPath: selectedMusicProject?.projectFolderPath ?? null,
      }),
    [audioFilePath, projectFolderPath, isFolderCustomized, selectedMusicProject?.projectFolderPath],
  )

  useEffect(() => {
    if (!open) return
    const targetDir = destinationState.effectiveFolderPath.trim()
    if (!targetDir || typeof api.aiStudio?.validateDestinationFolder !== 'function') {
      setFolderValidation(null)
      setValidatingFolder(false)
      return
    }
    let cancelled = false
    setValidatingFolder(true)
    void api.aiStudio
      .validateDestinationFolder({
        folderPath: targetDir,
        audioFilePath: audioFilePath || null,
      })
      .then((result) => {
        if (!cancelled) {
          setFolderValidation(result)
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setFolderValidation({
            targetDir,
            existsOnDisk: false,
            probeDir: '',
            writable: false,
            hasSufficientSpace: false,
            canProceed: false,
            status: 'invalid_path',
            driveLetter: null,
            freeBytes: null,
            totalBytes: null,
            freeGb: null,
            totalGb: null,
            minRequiredGb: 1.5,
            recommendedGb: 5,
            errorMessage:
              err instanceof Error
                ? err.message
                : 'Não foi possível validar a pasta de destino selecionada.',
            warningMessage: null,
            subfolders: [],
            masterAudioInsideTarget: false,
            masterAudioPreserved: true,
          })
        }
      })
      .finally(() => {
        if (!cancelled) setValidatingFolder(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, destinationState.effectiveFolderPath, audioFilePath, api])

  const hasPaidSelection =
    selectedRefImageOption?.pricingStatus === 'confirmed_paid' ||
    selectedSceneImageOption?.pricingStatus === 'confirmed_paid' ||
    selectedVideoOption?.pricingStatus === 'confirmed_paid' ||
    flowDownloadQuality !== 'original'

  const hasBlockingFolderError = Boolean(folderValidation && !folderValidation.canProceed)
  const canAdvanceStep0 = Boolean(projectId || projectName.trim()) && !hasBlockingFolderError

  async function handlePickAudio() {
    const picked = await api.dialog.selectAudio({ projectId: projectId || null, defaultPath: destinationState.effectiveFolderPath || undefined })
    if (!picked) return
    setAudioFilePath(picked)
    if (!projectId && !projectName.trim()) {
      const base = fileBasename(picked).replace(/\.[^.]+$/, '')
      setProjectName(base)
    }
    if (!isFolderCustomized && !selectedMusicProject?.projectFolderPath) {
      const audioDir = fileDirname(picked)
      if (audioDir) {
        setProjectFolderPath(audioDir)
      }
    }
  }

  async function handleImportLyrics() {
    const doc = await api.dialog.selectTextDocument({ projectId: projectId || null, defaultPath: destinationState.effectiveFolderPath || undefined, title: 'Selecionar letra da música' })
    if (doc?.text) {
      setOfficialLyrics(doc.text)
      onNotify(`Letra carregada de "${doc.fileName || fileBasename(doc.path)}".`)
    }
  }

  async function handlePickFolder() {
    const folder = await api.dialog.selectFolder({
      title: 'Selecionar pasta de destino da produção',
      defaultPath: destinationState.effectiveFolderPath || undefined,
    })
    if (folder) {
      setProjectFolderPath(folder)
      setIsFolderCustomized(true)
    }
  }

  function handleRestoreAudioFolder() {
    if (!destinationState.audioFolderPath) return
    setProjectFolderPath(destinationState.audioFolderPath)
    setIsFolderCustomized(false)
  }

  async function handleSubmit() {
    if (!projectId && !projectName.trim()) {
      setStep(0)
      onNotify('Informe o nome da produção ou selecione um projeto existente.', 'error')
      return
    }
    if (hasBlockingFolderError) {
      setStep(0)
      onNotify(
        folderValidation?.errorMessage ||
          'A pasta de destino selecionada não possui permissão de escrita ou espaço suficiente.',
        'error',
      )
      return
    }
    if (!lipsyncCutValidation.ok) {
      setStep(1)
      onNotify(lipsyncCutValidation.message, 'error')
      return
    }
    setSubmitting(true)
    try {
      const normalizedPrimaryConfig = {
        provider: primaryAiProvider,
        model: primaryAiModel.trim() || null,
        effort:
          selectedProviderEfforts.length > 0 && primaryAiEffort.trim()
            ? primaryAiEffort.trim()
            : null,
      }
      if (saveAsDefault) {
        saveCreationDefaults({
          presentationStyle,
          editorialFormat,
          stageOptions,
          aspectRatio,
          primaryAiDirector: normalizedPrimaryConfig,
          lipsyncCutDuration: lipsyncCutValidation.normalized,
          brollResolutionStrategy,
          imageModel: referenceImageModel,
          referenceImageModel,
          sceneImageModel,
          brollModel,
          flowModality,
          flowDownloadQuality,
          lipsyncWorkflowPreset,
          comfyScenePercent,
          useNetworkVolume,
          autoTemporaryPod,
          preferredGpuId,
          autonomyLevel,
          finalizationMode,
          editingDirectorProvider: effectiveEditingDirectorProvider,
          editingDirectorAutonomyMode,
          creativeFreedom,
          sceneGenerationMode,
          referenceGenerationMode,
        })
      }

      const payload = buildCreateRunPayload({
        projectId: projectId || null,
        projectName,
        channelId: channelId || null,
        audioFilePath: audioFilePath || null,
        officialLyrics,
        sunoStyle,
        projectFolderPath: destinationState.effectiveFolderPath || null,
        projectFolderCustomized: destinationState.isCustomized,
        existingProjectFolderPath: selectedMusicProject?.projectFolderPath ?? null,
        presentationStyle,
        editorialFormat,
        stageOptions,
        customNotes,
        aspectRatio,
        primaryAiDirector: normalizedPrimaryConfig,
        lipsyncCutDuration: lipsyncCutValidation.normalized,
        brollResolutionStrategy,
        imageModel: referenceImageModel,
        referenceImageModel,
        sceneImageModel,
        brollModel,
        lipsyncWorkflowPreset,
        comfyScenePercent,
        flowModality,
        flowDownloadQuality,
        useNetworkVolume,
        autoTemporaryPod,
        preferredGpuId: preferredGpuId || null,
        autonomyLevel,
        finalizationMode,
        editingDirectorProvider: effectiveEditingDirectorProvider,
        editingDirectorAutonomyMode,
        creativeFreedom,
        startAnalysisOnCreate,
        sceneGenerationMode,
        referenceGenerationMode,
      })

      await onCreateRun(payload)
      setStep(0)
      setProjectId('')
      setProjectName('')
      setAudioFilePath('')
      setOfficialLyrics('')
      setSunoStyle('')
      setProjectFolderPath('')
      setIsFolderCustomized(false)
      setFolderValidation(null)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <StudioModal
      open={open}
      onClose={onClose}
      maxWidth="max-w-5xl"
      testId="studio-creation-wizard"
      title={
        pilotEnvLabel ? (
          <span className="inline-flex flex-wrap items-center gap-2">
            <span>Nova produção — Clipe com IA</span>
            <span
              data-testid="wizard-pilot-environment-badge"
              className="inline-flex items-center gap-1.5 rounded-full border border-gold/40 bg-gold/10 px-2.5 py-0.5 text-xs font-semibold tracking-[0.08em] text-gold"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-gold" aria-hidden="true" />
              {pilotEnvLabel}
            </span>
          </span>
        ) : (
          'Nova produção — Clipe com IA'
        )
      }
      subtitle="Configure música, direção artística, provedores e nível de automação em 4 etapas."
      footer={
        <>
          <div className="text-xs text-muted">
            Etapa {step + 1} de {WIZARD_STEPS.length}: {WIZARD_STEPS[step]!.title}
          </div>
          <div className="flex items-center gap-2">
            {step > 0 ? (
              <StudioButton variant="subtle" onClick={() => setStep((s) => (s - 1) as WizardStep)}>
                <ChevronLeft className="h-3.5 w-3.5" />
                Voltar
              </StudioButton>
            ) : (
              <StudioButton variant="ghost" onClick={onClose}>
                Cancelar
              </StudioButton>
            )}

            {step < 3 ? (
              <StudioButton
                variant="primary"
                disabled={step === 0 && !canAdvanceStep0}
                onClick={() => setStep((s) => (s + 1) as WizardStep)}
              >
                Continuar
                <ChevronRight className="h-3.5 w-3.5" />
              </StudioButton>
            ) : (
              <StudioButton
                variant="primary"
                loading={submitting}
                disabled={!canAdvanceStep0}
                testId="btn-confirm-create-production"
                onClick={() => void handleSubmit()}
              >
                <Sparkles className="h-3.5 w-3.5" />
                Criar produção
              </StudioButton>
            )}
          </div>
        </>
      }
    >
      {/* Barra de etapas */}
      <div className="mb-5 grid grid-cols-4 overflow-hidden rounded-lg border border-border-soft bg-topbar/70 divide-x divide-border-soft">
        {WIZARD_STEPS.map((st) => {
          const active = st.id === step
          const done = st.id < step
          return (
            <button
              key={st.id}
              type="button"
              onClick={() => {
                if (st.id <= step || canAdvanceStep0) setStep(st.id)
              }}
              className={`flex items-center gap-2.5 px-3.5 py-2.5 text-left text-xs transition-colors ${
                active
                  ? 'bg-accent/12 font-semibold text-ivory shadow-[inset_0_-2px_0_var(--color-accent)]'
                  : done
                    ? 'bg-elevated/40 text-success hover:bg-hover/50'
                    : 'text-muted hover:bg-hover/40 hover:text-text'
              }`}
            >
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded text-xs font-semibold tabular-nums ${
                  active
                    ? 'bg-accent text-on-accent'
                    : done
                      ? 'bg-success/20 text-success'
                      : 'bg-elevated text-muted'
                }`}
              >
                {done ? <Check className="h-3 w-3" /> : st.id + 1}
              </span>
              <span className="truncate">{st.title}</span>
            </button>
          )
        })}
      </div>

      {/* ETAPA A — Música e artista */}
      {step === 0 ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-text">
                Nome da produção *
              </label>
              <input
                type="text"
                value={projectName}
                disabled={Boolean(projectId)}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="Ex.: Abba, Pai — Clipe Oficial"
                className="h-9 w-full rounded-lg border border-border-soft bg-input px-3 text-xs text-text disabled:opacity-50 focus:border-accent"
              />
              {(hub?.musicProjects.length ?? 0) > 0 ? (
                <div className="mt-2">
                  <label className="mb-1 block text-xs text-muted">
                    Ou vincular a um projeto musical existente:
                  </label>
                  <select
                    value={projectId}
                    onChange={(e) => {
                      const nextId = e.target.value
                      setProjectId(nextId)
                      const found = hub?.musicProjects.find((p) => p.id === nextId)
                      if (found) {
                        setProjectName(found.name)
                        if (found.channelId) setChannelId(found.channelId)
                        if (!isFolderCustomized) {
                          setProjectFolderPath(
                            found.projectFolderPath?.trim() || fileDirname(audioFilePath) || '',
                          )
                        }
                      } else if (!isFolderCustomized) {
                        setProjectFolderPath(fileDirname(audioFilePath) || '')
                      }
                    }}
                    className="h-8 w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text focus:border-accent"
                  >
                    <option value="">Criar novo projeto automaticamente</option>
                    {hub?.musicProjects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} {p.channelName ? `(${p.channelName})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-text">Artista ou canal</label>
              <select
                value={channelId}
                onChange={(e) => setChannelId(e.target.value)}
                className="h-9 w-full rounded-lg border border-border-soft bg-input px-3 text-xs text-text focus:border-accent"
              >
                <option value="">Selecionar artista...</option>
                {(hub?.artists ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} {a.hasPermanentIdentity ? '· Identidade cadastrada' : ''}
                  </option>
                ))}
              </select>
              {selectedArtist ? (
                <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-border-soft bg-elevated/50 px-3 py-2 text-xs">
                  <span className="flex items-center gap-1.5 text-muted">
                    <UserCheck
                      className={`h-3.5 w-3.5 ${
                        selectedArtist.hasPermanentIdentity ? 'text-success' : 'text-warning'
                      }`}
                    />
                    {selectedArtist.hasPermanentIdentity
                      ? 'Identidade visual permanente pronta para uso.'
                      : 'Cadastre CharacterSheet ou foto oficial para preservar identidade.'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onClose()
                      navigate(`/canais/${selectedArtist.id}/identidade`)
                    }}
                    className="shrink-0 font-medium text-accent hover:underline"
                  >
                    Abrir identidade
                  </button>
                </div>
              ) : null}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-text">Áudio master</label>
              <div className="flex items-center gap-2">
                <div className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border border-border-soft bg-input px-3 text-xs text-muted">
                  <FileAudio className="h-3.5 w-3.5 shrink-0 text-muted" />
                  <span className="truncate">
                    {audioFilePath ? fileBasename(audioFilePath) : 'Nenhum áudio selecionado'}
                  </span>
                </div>
                <StudioButton variant="secondary" size="md" onClick={() => void handlePickAudio()}>
                  Selecionar WAV/MP3
                </StudioButton>
              </div>
              {audioFilePath ? (
                <p className="mt-1 truncate text-xs text-muted-2" title={audioFilePath}>
                  {audioFilePath}
                </p>
              ) : null}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-text">
                Estilo musical
              </label>
              <input
                type="text"
                value={sunoStyle}
                onChange={(e) => setSunoStyle(e.target.value)}
                placeholder="Ex.: Worship acústico contemporâneo, 72 BPM, piano, violão e voz emotiva"
                className="h-9 w-full rounded-lg border border-border-soft bg-input px-3 text-xs text-text focus:border-accent"
              />
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-text">Letra oficial da música</label>
              <StudioButton variant="ghost" size="xs" onClick={() => void handleImportLyrics()}>
                <FileText className="h-3.5 w-3.5" />
                Importar arquivo .txt
              </StudioButton>
            </div>
            <textarea
              rows={5}
              value={officialLyrics}
              onChange={(e) => setOfficialLyrics(e.target.value)}
              placeholder="Cole a letra oficial (com marcações de verso, refrão e ponte, se houver) para alinhamento preciso com o áudio..."
              className="w-full rounded-lg border border-border-soft bg-input p-3 text-xs leading-relaxed text-text focus:border-accent"
            />
          </div>

          <div
            data-testid="destination-folder-section"
            className={`rounded-lg border p-3.5 transition-colors ${
              hasBlockingFolderError
                ? 'border-danger/50 bg-danger-subtle/35'
                : folderValidation?.status === 'warning_low_space'
                  ? 'border-warning/45 bg-warning-subtle/30'
                  : 'border-border-soft bg-elevated/40'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <FolderOpen className="h-3.5 w-3.5 text-muted" />
                <span className="text-xs font-medium text-text">Pasta de destino da produção</span>
                {destinationState.source === 'audio_folder' ? (
                  <StudioStatusBadge compact label="Pasta do áudio master" tone="success" />
                ) : destinationState.source === 'custom' ? (
                  <StudioStatusBadge compact label="Personalizada" tone="info" />
                ) : destinationState.source === 'existing_project' ? (
                  <StudioStatusBadge compact label="Pasta da produção existente" tone="neutral" />
                ) : (
                  <StudioStatusBadge compact label="Padrão do áudio" tone="neutral" />
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {destinationState.audioFolderPath ? (
                  <StudioButton
                    variant={destinationState.canRestoreAudioFolder ? 'subtle' : 'ghost'}
                    size="xs"
                    disabled={!destinationState.canRestoreAudioFolder}
                    testId="btn-restore-audio-folder"
                    title={
                      destinationState.canRestoreAudioFolder
                        ? `Restaurar para a pasta do áudio: ${destinationState.audioFolderPath}`
                        : 'Já está usando automaticamente a pasta do áudio selecionado.'
                    }
                    onClick={handleRestoreAudioFolder}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Restaurar pasta do áudio
                  </StudioButton>
                ) : null}
                <StudioButton
                  variant="secondary"
                  size="xs"
                  testId="btn-customize-folder"
                  onClick={() => void handlePickFolder()}
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  Personalizar pasta
                </StudioButton>
              </div>
            </div>

            <div
              data-testid="destination-folder-full-path"
              className="mt-2 rounded-md border border-border-soft/80 bg-input/75 px-3 py-2 font-mono text-xs leading-relaxed text-text break-all select-all"
            >
              {destinationState.effectiveFolderPath
                ? destinationState.effectiveFolderPath
                : 'Selecione o áudio master (WAV/MP3) para definir automaticamente a pasta de origem como destino — ou clique em "Personalizar pasta".'}
            </div>

            {/* Validação em tempo real de permissões de escrita e espaço em disco */}
            <div data-testid="destination-folder-validation" className="mt-2 space-y-1.5">
              {validatingFolder ? (
                <div className="flex items-center gap-1.5 text-xs text-muted">
                  <RefreshCw className="h-3 w-3 animate-spin text-accent" />
                  <span>Validando permissões de escrita e espaço disponível...</span>
                </div>
              ) : folderValidation && !folderValidation.canProceed ? (
                <div className="flex items-start gap-2 rounded-md border border-danger/40 bg-danger-subtle/50 px-2.5 py-2 text-xs text-danger">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{folderValidation.errorMessage}</span>
                </div>
              ) : folderValidation?.status === 'warning_low_space' ? (
                <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning-subtle/50 px-2.5 py-2 text-xs text-warning">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    Permissão de escrita OK · {folderValidation.warningMessage}
                  </span>
                </div>
              ) : folderValidation ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-success">
                  <span className="inline-flex items-center gap-1">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    Permissão de escrita validada
                  </span>
                  {folderValidation.freeGb != null ? (
                    <span className="inline-flex items-center gap-1 text-muted">
                      <HardDrive className="h-3 w-3 shrink-0 text-muted" />
                      {folderValidation.freeGb.toFixed(1)} GB livres
                      {folderValidation.driveLetter ? ` no volume ${folderValidation.driveLetter}:` : ''}
                    </span>
                  ) : null}
                </div>
              ) : null}

              <p className="text-xs leading-relaxed text-muted">
                Os arquivos gerados serão organizados em subpastas dentro deste destino (
                <span className="font-mono text-xs">01_Audio</span>,{' '}
                <span className="font-mono text-xs">04_Referencias</span>,{' '}
                <span className="font-mono text-xs">06_Imagens</span>,{' '}
                <span className="font-mono text-xs">07_Videos</span>,{' '}
                <span className="font-mono text-xs">09_Exportacao</span>…), sem criar outra
                pasta raiz e sem jamais sobrescrever o áudio master original.
              </p>
            </div>
          </div>
        </div>
      ) : null}

      {/* ETAPA B — Direção artística */}
      {step === 1 ? (
        <div className="space-y-5">
          <div>
            <div className="mb-2 flex items-center gap-2">
              <Palette className="h-4 w-4 text-muted" />
              <h3 className="text-xs font-semibold text-text">Estilo de apresentação</h3>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {ARTISTIC_DIRECTION_PRESETS.map((preset) => {
                const active = preset.id === presentationStyle
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectPresentationStyle(preset.id)}
                    className={`flex flex-col rounded-xl border p-3 text-left transition-colors ${
                      active
                        ? 'border-accent bg-accent-subtle/45'
                        : 'border-border-soft bg-input/60 hover:border-border hover:bg-elevated/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-text">{preset.label}</span>
                      {active ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" /> : null}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-muted">{preset.description}</p>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="md:col-span-2">
              <div className="mb-2 text-xs font-semibold text-text">Formato editorial</div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {EDITORIAL_FORMAT_OPTIONS.map((opt) => {
                  const active = opt.id === editorialFormat
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setEditorialFormat(opt.id)}
                      className={`rounded-xl border p-3 text-left transition-colors ${
                        active
                          ? 'border-accent bg-accent-subtle/45'
                          : 'border-border-soft bg-input/60 hover:border-border'
                      }`}
                    >
                      <div className="text-xs font-semibold text-text">{opt.label}</div>
                      <p className="mt-1 text-xs leading-snug text-muted">{opt.description}</p>
                    </button>
                  )
                })}
              </div>
            </div>

            <div>
              <div className="mb-2 text-xs font-semibold text-text">Proporção do vídeo</div>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ['16:9', '16:9', 'Horizontal (YouTube / DVD)'],
                    ['9:16', '9:16', 'Vertical (Reels / Shorts)'],
                  ] as const
                ).map(([val, title, sub]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setAspectRatio(val)}
                    className={`rounded-xl border p-3 text-left transition-colors ${
                      aspectRatio === val
                        ? 'border-accent bg-accent-subtle/45'
                        : 'border-border-soft bg-input/60 hover:border-border'
                    }`}
                  >
                    <div className="text-xs font-semibold tabular-nums text-text">{title}</div>
                    <div className="mt-0.5 text-xs text-muted">{sub}</div>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Duração dos cortes LipSync (Inteligente vs Personalizada) */}
          <div
            data-testid="wizard-lipsync-cut-duration"
            className="rounded-xl border border-border-soft bg-elevated/45 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sliders className="h-4 w-4 text-muted" />
                <h3 className="text-xs font-semibold text-text">Duração dos cortes LipSync</h3>
              </div>
              <span className="text-xs tabular-nums text-muted">
                Limite {formatLtxPresetShortLabel(lipsyncWorkflowPreset)}: {ltxCutBounds.minSec} s – {ltxCutBounds.maxValidatedSec} s
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                data-testid="select-lipsync-cut-intelligent"
                onClick={() =>
                  setLipsyncCutDuration({
                    mode: 'intelligent',
                    targetDurationSec: null,
                    maxDurationSec: null,
                  })
                }
                className={`rounded-xl border p-3 text-left transition-colors ${
                  lipsyncCutDuration.mode === 'intelligent'
                    ? 'border-accent bg-accent-subtle/45'
                    : 'border-border-soft bg-input/60 hover:border-border'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-text">Inteligente — IA decide</span>
                  <StudioStatusBadge
                    compact
                    label="Recomendado"
                    tone={lipsyncCutDuration.mode === 'intelligent' ? 'active' : 'neutral'}
                  />
                </div>
                <p className="mt-1 text-xs leading-snug text-muted">
                  A IA define cada corte pela estrutura musical, frases vocais, respiração, emoção e continuidade dentro do limite do workflow escolhido.
                </p>
              </button>

              <button
                type="button"
                data-testid="select-lipsync-cut-custom"
                onClick={() =>
                  setLipsyncCutDuration((prev) => ({
                    mode: 'custom',
                    targetDurationSec: prev.targetDurationSec ?? ltxCutBounds.defaultTargetSec,
                    maxDurationSec: prev.maxDurationSec ?? null,
                  }))
                }
                className={`rounded-xl border p-3 text-left transition-colors ${
                  lipsyncCutDuration.mode === 'custom'
                    ? 'border-accent bg-accent-subtle/45'
                    : 'border-border-soft bg-input/60 hover:border-border'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-text">Personalizada</span>
                  <StudioStatusBadge
                    compact
                    label="Controle exato"
                    tone={lipsyncCutDuration.mode === 'custom' ? 'active' : 'neutral'}
                  />
                </div>
                <p className="mt-1 text-xs leading-snug text-muted">
                  Configure a duração-alvo e um teto máximo rígido em segundos, validados contra a faixa declarada no catálogo do LTX-2.3 selecionado (qualidade audiovisual em cortes longos será validada em renderização real).
                </p>
              </button>
            </div>

            {lipsyncCutDuration.mode === 'custom' ? (
              <div className="grid grid-cols-1 gap-3 rounded-lg border border-border-soft bg-input/50 p-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="block font-medium text-text">Duração-alvo por corte (segundos)</span>
                  <input
                    type="number"
                    min={ltxCutBounds.minSec}
                    max={ltxCutBounds.maxValidatedSec}
                    step={0.5}
                    data-testid="input-lipsync-cut-target"
                    value={lipsyncCutDuration.targetDurationSec ?? ltxCutBounds.defaultTargetSec}
                    onChange={(e) => {
                      const val = Number(e.target.value)
                      setLipsyncCutDuration((prev) => ({
                        ...prev,
                        mode: 'custom',
                        targetDurationSec: Number.isFinite(val) ? val : null,
                      }))
                    }}
                    className="h-9 w-full rounded-lg border border-border-soft bg-input px-3 text-xs tabular-nums text-text focus:border-accent"
                  />
                  <span className="block text-xs text-muted-2">
                    Faixa do catálogo: {ltxCutBounds.minSec} s a {ltxCutBounds.maxValidatedSec} s (validação real em P09/P10)
                  </span>
                </label>

                <label className="space-y-1 text-xs">
                  <span className="block font-medium text-text">Máximo rígido opcional (segundos)</span>
                  <input
                    type="number"
                    min={ltxCutBounds.minSec}
                    max={ltxCutBounds.maxValidatedSec}
                    step={0.5}
                    placeholder={`Até ${ltxCutBounds.maxValidatedSec} s`}
                    data-testid="input-lipsync-cut-max"
                    value={lipsyncCutDuration.maxDurationSec ?? ''}
                    onChange={(e) => {
                      const raw = e.target.value.trim()
                      const val = raw ? Number(raw) : null
                      setLipsyncCutDuration((prev) => ({
                        ...prev,
                        mode: 'custom',
                        maxDurationSec: val != null && Number.isFinite(val) ? val : null,
                      }))
                    }}
                    className="h-9 w-full rounded-lg border border-border-soft bg-input px-3 text-xs tabular-nums text-text focus:border-accent"
                  />
                  <span className="block text-xs text-muted-2">
                    Deixe vazio para usar o teto do catálogo ({ltxCutBounds.maxValidatedSec} s)
                  </span>
                </label>
              </div>
            ) : null}

            {!lipsyncCutValidation.ok ? (
              <div
                data-testid="lipsync-cut-validation-error"
                className="flex items-start gap-2 rounded-lg border border-danger/40 bg-danger-subtle/50 px-3 py-2 text-xs text-danger"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{lipsyncCutValidation.message}</span>
              </div>
            ) : null}
          </div>

          {/* B-rolls cinematográficos: Editor com IA vs Lote inicial */}
          <div
            data-testid="scene-distribution-control"
            className="rounded-xl border border-border-soft bg-elevated/45 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clapperboard className="h-4 w-4 text-muted" />
                <h3 className="text-xs font-semibold text-text">B-rolls cinematográficos</h3>
              </div>
              <span className="text-xs text-muted">
                {formatBrollResolutionStrategyLabel(brollResolutionStrategy)}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                data-testid="select-broll-strategy-editor_ai"
                onClick={() => setBrollResolutionStrategy('editor_ai')}
                className={`rounded-xl border p-3 text-left transition-colors ${
                  brollResolutionStrategy === 'editor_ai'
                    ? 'border-accent bg-accent-subtle/45'
                    : 'border-border-soft bg-input/60 hover:border-border'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-text">Editor com IA</span>
                  <StudioStatusBadge
                    compact
                    label="Fluxo editorial"
                    tone={brollResolutionStrategy === 'editor_ai' ? 'active' : 'neutral'}
                  />
                </div>
                <p className="mt-1 text-xs leading-snug text-muted">
                  Prioriza performances primeiro; a IA seleciona, cria e encaixa os B-rolls diretamente no Editor sobre a timeline real.
                </p>
              </button>

              <button
                type="button"
                data-testid="select-broll-strategy-initial_batch"
                onClick={() => setBrollResolutionStrategy('initial_batch')}
                className={`rounded-xl border p-3 text-left transition-colors ${
                  brollResolutionStrategy === 'initial_batch'
                    ? 'border-accent bg-accent-subtle/45'
                    : 'border-border-soft bg-input/60 hover:border-border'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-text">Lote inicial no storyboard</span>
                  <StudioStatusBadge
                    compact
                    label="Proporção %"
                    tone={brollResolutionStrategy === 'initial_batch' ? 'active' : 'neutral'}
                  />
                </div>
                <p className="mt-1 text-xs leading-snug text-muted">
                  Reserva uma proporção percentual fixa de cenas B-roll já no lote inicial do storyboard.
                </p>
              </button>
            </div>

            {brollResolutionStrategy === 'initial_batch' ? (
              <div className="space-y-2.5 rounded-lg border border-border-soft bg-input/50 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-text">Proporção de cenas no lote inicial</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {([100, 80, 60, 50, 0] as const).map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setComfyScenePercent(pct)}
                        className={`rounded-md border px-2 py-0.5 text-xs font-medium tabular-nums transition-colors ${
                          comfyScenePercent === pct
                            ? 'border-accent bg-accent-subtle text-accent'
                            : 'border-border-soft bg-input/60 text-muted hover:text-text'
                        }`}
                      >
                        {pct}% / {100 - pct}%
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="rounded-lg border border-border-soft bg-card/70 px-3 py-2">
                    <div className="text-xs text-muted">
                      LipSync + Banda — ComfyUI ({formatLtxPresetShortLabel(lipsyncWorkflowPreset)})
                    </div>
                    <div className="mt-0.5 text-sm font-semibold tabular-nums text-accent">
                      {comfyScenePercent}% das cenas
                    </div>
                  </div>
                  <div className="rounded-lg border border-border-soft bg-card/70 px-3 py-2 text-right">
                    <div className="text-xs text-muted">B-roll — Google Flow / Veo</div>
                    <div className="mt-0.5 text-sm font-semibold tabular-nums text-warning">
                      {brollScenePercent}% das cenas
                    </div>
                  </div>
                </div>

                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={comfyScenePercent}
                  aria-label="Percentual de cenas ComfyUI LipSync + Banda"
                  onChange={(e) => setComfyScenePercent(Number(e.target.value))}
                  className="w-full accent-accent"
                />
              </div>
            ) : null}
          </div>

          {selectedPreset.supportsStageOptions ? (
            <div className="rounded-xl border border-border-soft bg-elevated/40 p-3.5">
              <div className="mb-2.5 text-xs font-semibold text-text">
                Elementos de direção de palco e câmera
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {(
                  [
                    ['fullBand', 'Banda completa em cena'],
                    ['singerMovement', 'Movimentação do cantor'],
                    ['audience', 'Plateia opcional visível'],
                    ['multicam', 'Direção multicâmera'],
                    ['stageLighting', 'Iluminação cênica de palco'],
                    ['cinematicIntro', 'Introdução cinematográfica'],
                  ] as Array<[keyof StageDirectionOptions, string]>
                ).map(([key, label]) => (
                  <label
                    key={key}
                    className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border-soft bg-input/60 px-3 py-2 text-xs text-text hover:border-border"
                  >
                    <input
                      type="checkbox"
                      checked={stageOptions[key]}
                      onChange={(e) =>
                        setStageOptions((prev) => ({ ...prev, [key]: e.target.checked }))
                      }
                      className="h-3.5 w-3.5 rounded accent-accent"
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </div>
          ) : null}

          <div>
            <label className="mb-1.5 block text-xs font-medium text-text">
              Observações adicionais para os agentes criativos (opcional)
            </label>
            <textarea
              rows={3}
              value={customNotes}
              onChange={(e) => setCustomNotes(e.target.value)}
              placeholder="Ex.: Paleta quente amadeirada, sem efeitos artificiais excessivos, evitar roupas brancas no refrão..."
              className="w-full rounded-lg border border-border-soft bg-input p-3 text-xs text-text focus:border-accent"
            />
          </div>
        </div>
      ) : null}

      {/* ETAPA C — Inteligência artificial e provedores */}
      {step === 2 ? (
        <div className="space-y-4">
          {/* IA principal da produção — escolha real sem troca silenciosa */}
          {(() => {
            const freeProviderCards = ATLAS_FREE_PROVIDER_IDS.map((id) => {
              const live = atlasProviders.find((p) => p.id === id)
              const caps = AI_STUDIO_PROVIDER_CAPABILITIES[id]
              return {
                id: id as AiStudioDirectorProvider,
                title: caps.label,
                ready: Boolean(live?.ready),
                note: live?.detail || 'Configure sua chave gratuita em Configurações → Modelos gratuitos.',
                limitation: caps.limitationNote,
              }
            })
            const assistantCards: Array<{
              id: AiStudioDirectorProvider
              title: string
              ready: boolean
              note: string
              limitation: string | null
            }> = [
              {
                id: 'claude',
                title: 'Claude (Anthropic)',
                ready: agentProviders.claudeReady,
                note: agentProviders.claudeNote,
                limitation: AI_STUDIO_PROVIDER_CAPABILITIES.claude.limitationNote,
              },
              {
                id: 'codex',
                title: 'Codex (OpenAI)',
                ready: agentProviders.codexReady,
                note: agentProviders.codexNote,
                limitation: AI_STUDIO_PROVIDER_CAPABILITIES.codex.limitationNote,
              },
              {
                id: 'antigravity',
                title: 'Antigravity (Google)',
                ready: agentProviders.antigravityReady,
                note: agentProviders.antigravityNote,
                limitation: AI_STUDIO_PROVIDER_CAPABILITIES.antigravity.limitationNote,
              },
            ]
            const providerCards = [...assistantCards, ...freeProviderCards]
            const selectedCard =
              providerCards.find((c) => c.id === primaryAiProvider) ?? providerCards[0]!
            const freeReadiness = Object.fromEntries(
              freeProviderCards.map((c) => [c.id, { ready: c.ready, detail: c.note }]),
            ) as Record<Exclude<AtlasAiProviderId, 'claude' | 'codex' | 'antigravity'>, { ready: boolean; detail: string }>
            const resolvedEditorDirector = resolveEditingDirectorSelection({
              selectedProvider: effectiveEditingDirectorProvider,
              autonomyMode: editingDirectorAutonomyMode,
              readiness: {
                claude: { ready: agentProviders.claudeReady, detail: agentProviders.claudeNote },
                codex: { ready: agentProviders.codexReady, detail: agentProviders.codexNote },
                antigravity: {
                  ready: agentProviders.antigravityReady,
                  detail: agentProviders.antigravityNote,
                },
                ...freeReadiness,
              },
            })

            return (
              <div
                data-testid="wizard-primary-ai-section"
                className="rounded-xl border border-border-soft bg-elevated/40 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Cpu className="h-4 w-4 text-muted" />
                    <h3 className="text-xs font-semibold text-text">
                      Inteligência artificial principal da produção
                    </h3>
                  </div>
                  <StudioStatusBadge
                    compact
                    label={
                      selectedCard.ready
                        ? `${selectedCard.title}${primaryAiModel ? ` · ${primaryAiModel}` : ''}`
                        : 'Offline · sem troca silenciosa'
                    }
                    tone={selectedCard.ready ? 'active' : 'warning'}
                  />
                </div>
                <p className="text-xs leading-relaxed text-muted">
                  A IA escolhida conduz análise interpretativa, direção criativa, Bíblia Visual, storyboard, prompts e edição desta produção — sem fallback silencioso para outro provedor.
                </p>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  {assistantCards.map((card) => {
                    const active = primaryAiProvider === card.id
                    return (
                      <button
                        key={card.id}
                        type="button"
                        data-testid={`select-primary-ai-${card.id}`}
                        onClick={() => handleSelectPrimaryAiProvider(card.id)}
                        className={`rounded-xl border p-3 text-left transition-colors ${
                          active
                            ? 'border-accent bg-accent-subtle/45'
                            : 'border-border-soft bg-input/60 hover:border-border'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-text">{card.title}</span>
                          <StudioStatusBadge
                            compact
                            label={card.ready ? 'Conectado' : 'Offline'}
                            tone={card.ready ? 'success' : 'neutral'}
                          />
                        </div>
                        <p className="mt-1 text-xs leading-snug text-muted">{card.note}</p>
                        {card.limitation ? (
                          <p className="mt-1.5 text-xs leading-snug text-warning">
                            {card.limitation}
                          </p>
                        ) : null}
                      </button>
                    )
                  })}
                </div>

                <div className="space-y-1.5">
                  <div className="text-xs font-medium uppercase tracking-wide text-muted">
                    Modelos gratuitos (API)
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {freeProviderCards.map((card) => {
                      const active = primaryAiProvider === card.id
                      return (
                        <button
                          key={card.id}
                          type="button"
                          data-testid={`select-primary-ai-${card.id}`}
                          onClick={() => handleSelectPrimaryAiProvider(card.id)}
                          title={card.note}
                          className={`rounded-xl border px-3 py-2 text-left transition-colors ${
                            active
                              ? 'border-accent bg-accent-subtle/45'
                              : 'border-border-soft bg-input/50 hover:border-border'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="truncate text-xs font-semibold text-text">{card.title}</span>
                            <StudioStatusBadge
                              compact
                              label={card.ready ? 'Pronto' : 'Offline'}
                              tone={card.ready ? 'success' : 'neutral'}
                            />
                          </div>
                          <p className="mt-0.5 line-clamp-2 text-xs leading-snug text-muted">{card.note}</p>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Modelo e esforço reais descobertos para o provedor escolhido */}
                {!isFreeAtlasAiProvider(primaryAiProvider) ? (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-text">
                        Modelo ({formatAiStudioDirectorProviderLabel(primaryAiProvider)})
                      </label>
                      <select
                        data-testid="select-primary-ai-model"
                        value={primaryAiModel}
                        onChange={(e) => setPrimaryAiModel(e.target.value)}
                        className="h-9 w-full rounded-lg border border-border-soft bg-input px-3 text-xs text-text focus:border-accent"
                      >
                        <option value="">
                          Padrão configurado na conta
                          {selectedProviderModelSnapshot?.currentModel
                            ? ` (${selectedProviderModelSnapshot.currentModel})`
                            : ''}
                        </option>
                        {selectedProviderModels.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                            {m.canonicalId && m.canonicalId !== m.id ? ` (${m.canonicalId})` : ''}
                          </option>
                        ))}
                      </select>
                    </div>

                    {selectedProviderEfforts.length > 0 ? (
                      <div>
                        <label className="mb-1 block text-xs font-medium text-text">
                          Esforço de raciocínio
                        </label>
                        <select
                          data-testid="select-primary-ai-effort"
                          value={primaryAiEffort}
                          onChange={(e) => setPrimaryAiEffort(e.target.value)}
                          className="h-9 w-full rounded-lg border border-border-soft bg-input px-3 text-xs text-text focus:border-accent"
                        >
                          <option value="">Padrão do modelo</option>
                          {selectedProviderEfforts.map((ef) => (
                            <option key={ef.id} value={ef.id}>
                              {ef.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : (
                      <div className="flex items-end pb-2 text-xs text-muted-2">
                        Este provedor/modelo usa o perfil padrão de raciocínio da assinatura autenticada.
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-xs text-muted-2">
                    O modelo gratuito é selecionado automaticamente pelo Atlas Free Models Hub conforme a chave ativa em Configurações.
                  </div>
                )}

                {!selectedCard.ready ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 bg-warning-subtle/45 px-3 py-2 text-xs text-warning">
                    <span className="flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      <span>
                        {selectedCard.title} está desconectado no momento. O Atlas jamais substitui silenciosamente a IA escolhida.
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onClose()
                        navigate('/configuracoes?secao=ia')
                      }}
                      className="shrink-0 font-semibold underline hover:opacity-90"
                    >
                      Configurar IA
                    </button>
                  </div>
                ) : null}

                {/* Avançado: override opcional do diretor de edição (incluindo Edição Manual) */}
                <details
                  data-testid="wizard-editing-director-section"
                  className="rounded-lg border border-border-soft bg-input/40"
                >
                  <summary className="cursor-pointer select-none px-3 py-2 text-xs font-medium text-muted hover:text-text">
                    Avançado · Diretor de edição: {EDITING_DIRECTOR_PROVIDER_LABELS[effectiveEditingDirectorProvider]} ({EDITING_DIRECTOR_AUTONOMY_LABELS[editingDirectorAutonomyMode]})
                  </summary>
                  <div className="space-y-3 border-t border-border-soft p-3">
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-text">
                      <input
                        type="checkbox"
                        checked={!editingDirectorCustomOverride}
                        onChange={(e) => {
                          const followPrimary = e.target.checked
                          setEditingDirectorCustomOverride(!followPrimary)
                          if (followPrimary) {
                            setEditingDirectorProvider(primaryAiProvider)
                          }
                        }}
                        className="h-3.5 w-3.5 rounded accent-accent"
                      />
                      <span>Usar a mesma IA principal na edição cinematográfica</span>
                    </label>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-muted">
                          Diretor no Editor
                        </label>
                        <select
                          data-testid="select-editing-director-provider"
                          disabled={!editingDirectorCustomOverride}
                          value={effectiveEditingDirectorProvider}
                          onChange={(e) => {
                            setEditingDirectorCustomOverride(true)
                            setEditingDirectorProvider(e.target.value as EditingDirectorProvider)
                          }}
                          className="h-9 w-full rounded-lg border border-border-soft bg-input px-3 text-xs text-text disabled:opacity-60 focus:border-accent"
                        >
                          <optgroup label="Assistentes conectados">
                            <option value="claude">Claude (Anthropic)</option>
                            <option value="codex">Codex (OpenAI)</option>
                            <option value="antigravity">Antigravity (Google)</option>
                          </optgroup>
                          <optgroup label="Modelos gratuitos (API)">
                            {ATLAS_FREE_PROVIDER_IDS.map((id) => (
                              <option key={id} value={id}>
                                {EDITING_DIRECTOR_PROVIDER_LABELS[id]}
                              </option>
                            ))}
                          </optgroup>
                          <option value="manual">Edição manual (sem IA)</option>
                        </select>
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-medium text-muted">
                          Autonomia na pós-produção
                        </label>
                        <select
                          data-testid="select-editing-director-autonomy"
                          value={editingDirectorAutonomyMode}
                          onChange={(e) =>
                            setEditingDirectorAutonomyMode(e.target.value as EditingDirectorAutonomyMode)
                          }
                          className="h-9 w-full rounded-lg border border-border-soft bg-input px-3 text-xs text-text focus:border-accent"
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
                      </div>
                    </div>

                    {resolvedEditorDirector.silentSwitchBlocked ? (
                      <p className="text-xs text-warning">
                        {resolvedEditorDirector.reason}
                      </p>
                    ) : null}
                  </div>
                </details>
              </div>
            )
          })()}

          {/* Quem gera no Google Flow: o Atlas (automático) ou você (manual, a partir do kit de prompts) */}
          <div className="rounded-xl border border-border-soft bg-elevated/40 p-4" data-testid="create-run-generation-mode">
            <div className="mb-1 flex items-center gap-2">
              <Hand className="h-4 w-4 text-accent" />
              <h3 className="text-xs font-semibold text-text">
                {isAutomaticFlowGenerationEnabled() ? 'Quem gera no Google Flow' : 'Você gera no Google Flow'}
              </h3>
            </div>
            <p className={`text-[11px] text-muted ${isAutomaticFlowGenerationEnabled() ? 'mb-3' : ''}`}>
              {isAutomaticFlowGenerationEnabled()
                ? 'Escolha se o Atlas gera automaticamente no Google Flow ou se você prefere gerar manualmente a partir do kit de prompts na aba Criar no Flow (pasta 00_Flow). Você pode alternar entre Automático e Manual a qualquer momento.'
                : 'O Atlas faz a análise, a direção e o storyboard e entrega os prompts de cada cena na aba Criar no Flow. Você gera no Google Flow e salva os arquivos na pasta 00_Flow do projeto; o Atlas importa sozinho e leva as performances para o ComfyUI com o prompt já preenchido.'}
            </p>
            {isAutomaticFlowGenerationEnabled() ? (
            <div className="space-y-3">
              <GenerationModeToggle
                label="Cenas (frames de performance e vídeos de B-roll)"
                value={sceneGenerationMode}
                onChange={setSceneGenerationMode}
                testId="create-run-scene-mode"
              />
              <GenerationModeToggle
                label="Referências visuais (cantor, cenários, figurino)"
                value={referenceGenerationMode}
                onChange={setReferenceGenerationMode}
                testId="create-run-reference-mode"
              />
            </div>
            ) : null}
          </div>

          {/* Google Flow — Descoberta dinâmica de conta e 3 seletores independentes */}
          <div className="rounded-xl border border-border-soft bg-elevated/40 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-text">
                  Imagens e vídeos (Google Flow)
                </h3>
                <p className="mt-0.5 text-xs text-muted">
                  {capabilities?.connected && capabilities.authenticated
                    ? `Conta conectada (${capabilities.accountLabel})${
                        capabilities.planName ? ` · Plano: ${capabilities.planName}` : ''
                      } · Saldo global informativo: ${
                        capabilities.flowBalanceCredits != null
                          ? `${capabilities.flowBalanceCredits} créditos`
                          : 'não informado'
                      }`
                    : 'FlowPilot desconectado ou aguardando autenticação no navegador.'}
                </p>
              </div>
              <StudioButton
                variant="subtle"
                size="xs"
                loading={loadingFlow}
                onClick={() => void refreshFlow({ forceRefresh: true })}
              >
                <RefreshCw className="h-3 w-3" />
                Revalidar conta
              </StudioButton>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {/* A. Modelo de referências visuais */}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-text">
                  A. Referências visuais
                </label>
                <select
                  data-testid="create-run-ref-image-model"
                  value={referenceImageModel}
                  onChange={(e) => setReferenceImageModel(e.target.value)}
                  className="h-9 w-full rounded-lg border border-border-soft bg-input px-3 text-xs text-text focus:border-accent"
                >
                  {availableImageModels.length > 0 ? (
                    availableImageModels.map((m) => {
                      const costLabel =
                        m.pricingStatus === 'confirmed_free'
                          ? 'Gratuito (0 créd.)'
                          : m.pricingStatus === 'confirmed_paid' && m.credits != null
                            ? `${m.credits} créd./img`
                            : 'Custo não informado'
                      return (
                        <option key={m.id} value={m.id}>
                          {m.label} — {costLabel}
                        </option>
                      )
                    })
                  ) : (
                    <option value={referenceImageModel}>
                      {referenceImageModel} (verificação pendente)
                    </option>
                  )}
                </select>
                {selectedRefImageOption ? (
                  <div className="mt-1.5 space-y-0.5 text-xs">
                    <div
                      className={
                        selectedRefImageOption.pricingStatus === 'confirmed_free'
                          ? 'text-success'
                          : selectedRefImageOption.pricingStatus === 'confirmed_paid'
                            ? 'text-warning'
                            : 'text-muted'
                      }
                    >
                      {selectedRefImageOption.pricingStatus === 'confirmed_free'
                        ? 'Gratuito (0 créd.) na conta conectada'
                        : selectedRefImageOption.pricingStatus === 'confirmed_paid' &&
                            selectedRefImageOption.credits != null
                          ? `Tarifa informada: ${selectedRefImageOption.credits} créd./geração`
                          : 'Custo não informado pelo provedor'}
                    </div>
                    {selectedRefImageOption.resolutions?.length ? (
                      <div className="text-xs text-muted-2">
                        Resoluções: {selectedRefImageOption.resolutions.join(', ')}
                      </div>
                    ) : null}
                    {selectedRefImageOption.notice ? (
                      <div className="text-xs text-warning">{selectedRefImageOption.notice}</div>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {/* B. Modelo de imagens das cenas */}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-text">
                  B. Imagens das cenas (Frames)
                </label>
                <select
                  data-testid="create-run-scene-image-model"
                  value={sceneImageModel}
                  onChange={(e) => setSceneImageModel(e.target.value)}
                  className="h-9 w-full rounded-lg border border-border-soft bg-input px-3 text-xs text-text focus:border-accent"
                >
                  {availableImageModels.length > 0 ? (
                    availableImageModels.map((m) => {
                      const costLabel =
                        m.pricingStatus === 'confirmed_free'
                          ? 'Gratuito (0 créd.)'
                          : m.pricingStatus === 'confirmed_paid' && m.credits != null
                            ? `${m.credits} créd./img`
                            : 'Custo não informado'
                      return (
                        <option key={m.id} value={m.id}>
                          {m.label} — {costLabel}
                        </option>
                      )
                    })
                  ) : (
                    <option value={sceneImageModel}>
                      {sceneImageModel} (verificação pendente)
                    </option>
                  )}
                </select>
                {selectedSceneImageOption ? (
                  <div className="mt-1.5 space-y-0.5 text-xs">
                    <div
                      className={
                        selectedSceneImageOption.pricingStatus === 'confirmed_free'
                          ? 'text-success'
                          : selectedSceneImageOption.pricingStatus === 'confirmed_paid'
                            ? 'text-warning'
                            : 'text-muted'
                      }
                    >
                      {selectedSceneImageOption.pricingStatus === 'confirmed_free'
                        ? 'Gratuito (0 créd.) na conta conectada'
                        : selectedSceneImageOption.pricingStatus === 'confirmed_paid' &&
                            selectedSceneImageOption.credits != null
                          ? `Tarifa informada: ${selectedSceneImageOption.credits} créd./geração`
                          : 'Custo não informado pelo provedor'}
                    </div>
                    {selectedSceneImageOption.resolutions?.length ? (
                      <div className="text-xs text-muted-2">
                        Resoluções: {selectedSceneImageOption.resolutions.join(', ')}
                      </div>
                    ) : null}
                    {selectedSceneImageOption.notice ? (
                      <div className="text-xs text-warning">{selectedSceneImageOption.notice}</div>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {/* C. Modelo de vídeos B-roll */}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-text">
                  C. Vídeos B-roll (Veo / Lower Priority)
                </label>
                <select
                  data-testid="create-run-broll-model"
                  value={brollModel}
                  onChange={(e) => setBrollModel(e.target.value)}
                  disabled={availableVideoModels.length === 0}
                  className="h-9 w-full rounded-lg border border-border-soft bg-input px-3 text-xs text-text disabled:opacity-55 focus:border-accent"
                >
                  {availableVideoModels.length > 0 ? (
                    availableVideoModels.map((m) => {
                      const tag = m.isLowerPriority ? ' · Lower Priority' : ''
                      const cost =
                        m.pricingStatus === 'confirmed_free'
                          ? 'Gratuito (0 créd.)'
                          : m.pricingStatus === 'confirmed_paid' && m.minCredits != null
                            ? m.minCredits === m.maxCredits
                              ? `${m.minCredits} créd./vídeo`
                              : `${m.minCredits}–${m.maxCredits} créd.`
                            : 'Custo não informado'
                      return (
                        <option key={m.id} value={m.id}>
                          {m.label}
                          {tag} — {cost}
                        </option>
                      )
                    })
                  ) : (
                    <option value="">
                      Conecte o Google Flow para descobrir modelos de vídeo disponíveis
                    </option>
                  )}
                </select>
                {selectedVideoOption ? (
                  <div className="mt-1.5 space-y-0.5 text-xs">
                    <div
                      className={
                        selectedVideoOption.pricingStatus === 'confirmed_free'
                          ? 'text-success'
                          : selectedVideoOption.pricingStatus === 'confirmed_paid'
                            ? 'text-warning'
                            : 'text-muted'
                      }
                    >
                      {selectedVideoOption.pricingStatus === 'confirmed_free'
                        ? selectedVideoOption.isLowerPriority
                          ? 'Benefício Lower Priority gratuito (0 créd.)'
                          : 'Gratuito (0 créd.) na conta conectada'
                        : selectedVideoOption.pricingStatus === 'confirmed_paid' &&
                            selectedVideoOption.minCredits != null
                          ? `Tarifa informada: ${
                              selectedVideoOption.minCredits === selectedVideoOption.maxCredits
                                ? `${selectedVideoOption.minCredits} créd.`
                                : `${selectedVideoOption.minCredits}–${selectedVideoOption.maxCredits} créd.`
                            }`
                          : 'Custo não informado pelo provedor'}
                    </div>
                    {selectedVideoOption.resolutions?.length ? (
                      <div className="text-xs text-muted-2">
                        Resoluções: {selectedVideoOption.resolutions.join(', ')}
                      </div>
                    ) : null}
                    {selectedVideoOption.notice ? (
                      <div className="text-xs text-warning">{selectedVideoOption.notice}</div>
                    ) : null}
                  </div>
                ) : capabilities?.benefits.lowerPriorityAvailable ? (
                  <div className="mt-1.5 text-xs text-success">
                    Modalidade Lower Priority detectada na sua conta.
                  </div>
                ) : null}
              </div>
            </div>

            <div className="mt-3 rounded-lg border border-border-soft bg-input/60 px-3 py-2 text-xs text-muted">
              A escolha dos modelos acima já autoriza o Atlas a executar as gerações continuamente, sem confirmações repetidas e sem bloqueios por variação externa do saldo da conta. O Atlas nunca troca silenciosamente o modelo selecionado.
            </div>

            {/* Preferência informativa de modalidade no Google Flow */}
            <div className="mt-4">
              <div className="mb-1.5 text-xs font-medium text-text">Preferência de modalidade no Google Flow</div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ['auto', 'Automática da conta', 'Executa exatamente os 3 modelos escolhidos acima'],
                    ['free_only', 'Preferir gratuitos', 'Prioriza modalidades sem custo ao sugerir modelos'],
                    ['allow_paid', 'Modelos pagos permitidos', 'Autoriza qualquer modelo disponível na conta'],
                  ] as const
                ).map(([mod, title, desc]) => {
                  const active = flowModality === mod
                  return (
                    <button
                      key={mod}
                      type="button"
                      onClick={() => setFlowModality(mod)}
                      className={`rounded-lg border p-2.5 text-left transition-colors ${
                        active
                          ? 'border-accent bg-accent-subtle/40'
                          : 'border-border-soft bg-input/60 hover:border-border'
                      }`}
                    >
                      <div className="text-xs font-semibold text-text">{title}</div>
                      <div className="mt-0.5 text-xs text-muted">{desc}</div>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Qualidade de download */}
            <div className="mt-4">
              <div className="mb-1.5 text-xs font-medium text-text">Qualidade de download dos vídeos</div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ['original', '720p Original', 'Sem custo adicional de upscale'],
                    ['1080p', '1080p Full HD', 'Upscale sujeito a tarifa da conta'],
                    ['4k', '4K Ultra HD', 'Upscale sujeito a tarifa da conta'],
                  ] as const
                ).map(([q, title, desc]) => {
                  const active = flowDownloadQuality === q
                  return (
                    <button
                      key={q}
                      type="button"
                      onClick={() => setFlowDownloadQuality(q)}
                      className={`rounded-lg border p-2.5 text-left transition-colors ${
                        active
                          ? 'border-accent bg-accent-subtle/40'
                          : 'border-border-soft bg-input/60 hover:border-border'
                      }`}
                    >
                      <div className="text-xs font-semibold text-text">{title}</div>
                      <div className="mt-0.5 text-xs text-muted">{desc}</div>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          {/* ComfyUI LTX-2.3 — Workflow LipSync visível com detalhes de GPU RunPod recolhíveis */}
          <div
            data-testid="wizard-lipsync-workflow-section"
            className="rounded-xl border border-border-soft bg-elevated/40 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-text">
                ComfyUI LTX-2.3 — Performance Vocal e Banda
              </h3>
              <StudioStatusBadge
                compact
                label={`${formatLtxPresetShortLabel(lipsyncWorkflowPreset)} · até ${ltxCutBounds.maxValidatedSec} s`}
                tone="info"
              />
            </div>
            <p className="text-xs text-muted">
              Escolha o workflow LipSync desta produção (independente da IA diretora e do Google Flow).
            </p>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {(operationalLtxVersions.length > 0
                ? operationalLtxVersions
                : listOperationalLtxVersions()
              ).map((ver) => {
                const active = lipsyncWorkflowPreset === ver.preset
                const boundsForVer = getLtxCutDurationBounds(ver.preset)
                return (
                  <button
                    key={ver.preset}
                    type="button"
                    data-testid={`select-ltx-${ver.preset}`}
                    onClick={() => setLipsyncWorkflowPreset(ver.preset)}
                    className={`rounded-xl border p-3 text-left transition-colors ${
                      active
                        ? 'border-accent bg-accent-subtle/45'
                        : 'border-border-soft bg-input/60 hover:border-border'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-text">{ver.label}</span>
                      <StudioStatusBadge
                        compact
                        label={ver.isDefault ? 'Padrão · Aprovado' : 'Referência Positiva'}
                        tone={active ? 'active' : 'neutral'}
                      />
                    </div>
                    <p className="mt-1 text-xs leading-snug text-muted">{ver.description}</p>
                    <div className="mt-1.5 text-xs tabular-nums text-muted-2">
                      Cortes validados: {boundsForVer.minSec}–{boundsForVer.maxValidatedSec} s · {ver.modelsTotalGib} GiB públicos
                    </div>
                  </button>
                )
              })}
            </div>

            <details data-testid="wizard-gpu-details" className="rounded-lg border border-border-soft bg-input/40">
              <summary className="cursor-pointer select-none px-3 py-2 text-xs font-medium text-muted hover:text-text">
                Configurações RunPod e armazenamento na nuvem (opcional)
              </summary>
              <div className="space-y-3 border-t border-border-soft p-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-text">
                    GPU preferencial (RunPod, opcional)
                  </label>
                  <select
                    value={preferredGpuId}
                    onChange={(e) => setPreferredGpuId(e.target.value)}
                    className="h-9 w-full rounded-lg border border-border-soft bg-input px-3 text-xs text-text focus:border-accent"
                  >
                    <option value="">Automática (melhor GPU compatível disponível)</option>
                    {(
                      selectedLtxVersion?.compatibleGpus ?? [
                        'NVIDIA L40S',
                        'NVIDIA RTX PRO 5000 Blackwell',
                        'NVIDIA RTX 6000 Ada Generation',
                        'NVIDIA L40',
                        'NVIDIA RTX PRO 4500 Blackwell',
                        'NVIDIA RTX PRO 4500 Blackwell Server Edition',
                      ]
                    ).map((gpu) => (
                      <option key={gpu} value={gpu}>
                        {gpu}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border-soft bg-input/60 p-3 text-xs">
                    <input
                      type="checkbox"
                      checked={useNetworkVolume}
                      onChange={(e) => setUseNetworkVolume(e.target.checked)}
                      className="mt-0.5 h-3.5 w-3.5 rounded accent-accent"
                    />
                    <span>
                      <span className="block font-medium text-text">Utilizar Network Volume persistente (opcional)</span>
                      <span className="block text-xs text-muted">
                        Desligado por padrão para liberar GPUs ≥ 48 GB (L40S, RTX PRO 5000 Blackwell, RTX 6000 Ada) em qualquer datacenter ({formatLtxPresetShortLabel(lipsyncWorkflowPreset)}).
                      </span>
                    </span>
                  </label>
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border-soft bg-input/60 p-3 text-xs">
                    <input
                      type="checkbox"
                      checked={autoTemporaryPod}
                      onChange={(e) => setAutoTemporaryPod(e.target.checked)}
                      className="mt-0.5 h-3.5 w-3.5 rounded accent-accent"
                    />
                    <span>
                      <span className="block font-medium text-text">Gerenciamento automático de Pod temporário</span>
                      <span className="block text-xs text-muted">
                        Sobe GPU sob demanda após autorização e encerra automaticamente ao finalizar.
                      </span>
                    </span>
                  </label>
                </div>
              </div>
            </details>
          </div>
        </div>
      ) : null}

      {/* ETAPA D — Automação e resumo */}
      {step === 3 ? (
        <div className="space-y-4">
          <div>
            <div className="mb-2 flex items-center gap-2">
              <Sliders className="h-4 w-4 text-muted" />
              <h3 className="text-xs font-semibold text-text">Modo de automação</h3>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <button
                type="button"
                data-testid="select-autonomy-step_by_step"
                onClick={() => setAutonomyLevel('step_by_step')}
                className={`rounded-xl border p-3.5 text-left transition-colors ${
                  autonomyLevel === 'step_by_step'
                    ? 'border-accent bg-accent-subtle/45'
                    : 'border-border-soft bg-input/60 hover:border-border'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-text">Modo Manual</span>
                  <StudioStatusBadge compact label="Controle total" tone="neutral" />
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-muted">
                  A análise musical começa na criação. Você inicia as etapas seguintes manualmente.
                </p>
              </button>

              <button
                type="button"
                data-testid="select-autonomy-concept_and_refs"
                onClick={() => setAutonomyLevel('concept_and_refs')}
                className={`rounded-xl border p-3.5 text-left transition-colors ${
                  autonomyLevel === 'concept_and_refs'
                    ? 'border-accent bg-accent-subtle/45'
                    : 'border-border-soft bg-input/60 hover:border-border'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-text">Modo Guiado</span>
                  <StudioStatusBadge compact label="Recomendado" tone="active" />
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-muted">
                  A análise musical começa na criação e segue para as propostas criativas. Você aprova o conceito, as referências e os marcos configurados.
                </p>
              </button>

              <button
                type="button"
                data-testid="select-autonomy-autonomous_bounded"
                onClick={() => setAutonomyLevel('autonomous_bounded')}
                className={`rounded-xl border p-3.5 text-left transition-colors ${
                  autonomyLevel === 'autonomous_bounded'
                    ? 'border-accent bg-accent-subtle/45'
                    : 'border-border-soft bg-input/60 hover:border-border'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-text">Modo Autônomo</span>
                  <StudioStatusBadge compact label="Ponta a ponta" tone="info" />
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-muted">
                  A análise musical e as propostas criativas começam na criação. Você escolhe o conceito e o Atlas conduz toda a produção até a finalização.
                </p>
              </button>
            </div>
          </div>

          {/* Configuração da finalização (independente do nível de automação) */}
          <div data-testid="finalization-mode-section">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-success" />
                <h3 className="text-xs font-semibold text-text">
                  Como deseja finalizar seu videoclipe?
                </h3>
              </div>
              <span className="text-xs text-muted-2">Alterável depois nas configurações</span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                data-testid="select-finalization-auto_export"
                onClick={() => setFinalizationMode('auto_export')}
                className={`rounded-xl border p-4 text-left transition-colors ${
                  finalizationMode === 'auto_export'
                    ? 'border-accent bg-accent-subtle/45'
                    : 'border-border-soft bg-input/60 hover:border-border'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-text">
                    Exportação automática
                  </span>
                  <StudioStatusBadge compact label="Opção A" tone={finalizationMode === 'auto_export' ? 'active' : 'neutral'} />
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-muted">
                  A IA executa todo o processo, incluindo montagem no editor, controle de qualidade e exportação final em MP4. Você recebe uma notificação ao concluir.
                </p>
              </button>

              <button
                type="button"
                data-testid="select-finalization-review_before_export"
                onClick={() => setFinalizationMode('review_before_export')}
                className={`rounded-xl border p-4 text-left transition-colors ${
                  finalizationMode === 'review_before_export'
                    ? 'border-accent bg-accent-subtle/45'
                    : 'border-border-soft bg-input/60 hover:border-border'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-text">
                    Revisar antes de exportar
                  </span>
                  <StudioStatusBadge compact label="Opção B" tone={finalizationMode === 'review_before_export' ? 'active' : 'neutral'} />
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-muted">
                  A IA executa todo o processo até a montagem final. O videoclipe fica disponível no editor para reprodução, revisão e ajustes; a exportação acontece quando você solicitar.
                </p>
              </button>
            </div>
          </div>

          {/* Expansão Cinematográfica & Liberdade Criativa por produção (persistida em productionConfig.creativeFreedom) */}
          <div
            data-testid="creative-freedom-section"
            className="rounded-xl border border-border-soft bg-input/50 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clapperboard className="h-4 w-4 text-muted" />
                <h3 className="text-xs font-semibold text-text">
                  Expansão Cinematográfica
                </h3>
              </div>
              <span className="text-xs text-muted">
                No modo 100% IA, o diretor executa autonomamente apenas os recursos autorizados abaixo
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {(
                [
                  {
                    key: 'allowFlowNewImages',
                    label: 'Criar novas imagens no Google Flow',
                    desc: 'Gera frames de referência com QC quando novos B-rolls exigem continuidade.',
                  },
                  {
                    key: 'allowFlowComplementaryScenes',
                    label: 'Gerar novos B-rolls no Google Flow',
                    desc: 'Cria cenas narrativas, simbólicas e ambientais reutilizando o projeto remoto da produção.',
                  },
                  {
                    key: 'allowExternalStockMedia',
                    label: 'Pesquisar filmagens externas licenciadas',
                    desc: 'Pexels, Pixabay e Wikimedia Commons com verificação comercial e ledger.',
                  },
                  {
                    key: 'allowPersonalLibrary',
                    label: 'Utilizar mídias do acervo pessoal',
                    desc: 'Filmagens e imagens licenciadas cadastradas nas pastas locais do usuário.',
                  },
                  {
                    key: 'allowComfyAdditionalTakes',
                    label: 'Gerar novas performances no ComfyUI',
                    desc: 'Preserva LTX-2.3 HQ-A/Original, Multi-GPU e teto de US$ 1,11/h.',
                  },
                  {
                    key: 'allowLocalCustomCompositions',
                    label: 'Criar composições cinematográficas locais',
                    desc: 'Creative Code Lab, HyperFrames VP9 Alpha e animações editáveis sem custo.',
                  },
                  {
                    key: 'allowWebResearch',
                    label: 'Pesquisar referências cinematográficas na web',
                    desc: 'Consulta somente leitura sanitizada para referências visuais e ritmo.',
                  },
                ] as const
              ).map((item) => (
                <label
                  key={item.key}
                  className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border-soft bg-card/70 p-2.5 text-xs"
                >
                  <input
                    type="checkbox"
                    data-testid={`creative-freedom-${item.key}`}
                    checked={Boolean(creativeFreedom[item.key])}
                    onChange={(e) =>
                      setCreativeFreedom((prev) => ({ ...prev, [item.key]: e.target.checked }))
                    }
                    className="mt-0.5 h-3.5 w-3.5 rounded accent-accent"
                  />
                  <span>
                    <span className="block font-medium text-text">{item.label}</span>
                    <span className="block text-xs text-muted">{item.desc}</span>
                  </span>
                </label>
              ))}
            </div>

            {creativeFreedom.allowFlowComplementaryScenes ? (
              <div
                data-testid="wizard-broll-quantity-control"
                className="space-y-2 rounded-lg border border-border-soft bg-card/80 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-text">
                    Quantidade de novos B-rolls (Google Flow)
                  </span>
                  <span className="text-xs text-muted">
                    Apenas vídeos aprovados e incorporados contam na meta
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {(
                    [
                      { id: 'intelligent', label: 'Inteligente — IA decide', desc: 'Calcula pela duração, narrativa e variedade visual.' },
                      { id: 'custom', label: 'Quantidade personalizada', desc: 'Escolha uma sugestão ou informe qualquer número.' },
                      { id: 'broad_creative', label: 'Expansão criativa ampla', desc: 'Forte participação narrativa e cinematográfica.' },
                    ] as Array<{ id: BrollExpansionQuantityMode; label: string; desc: string }>
                  ).map((mode) => {
                    const active = (creativeFreedom.brollExpansionQuantityMode ?? 'intelligent') === mode.id
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        data-testid={`wizard-broll-mode-${mode.id}`}
                        onClick={() =>
                          setCreativeFreedom((prev) => ({
                            ...prev,
                            brollExpansionQuantityMode: mode.id,
                            ...(mode.id === 'custom' && !prev.brollExpansionCustomCount
                              ? { brollExpansionCustomCount: 6 }
                              : {}),
                          }))
                        }
                        className={`rounded-lg border p-2.5 text-left transition-colors ${
                          active
                            ? 'border-accent bg-accent-subtle/45 text-text'
                            : 'border-border-soft bg-input/60 text-muted hover:border-border hover:text-text'
                        }`}
                      >
                        <span className="block text-xs font-semibold">{mode.label}</span>
                        <span className="mt-0.5 block text-xs leading-snug text-muted">{mode.desc}</span>
                      </button>
                    )
                  })}
                </div>
                {(creativeFreedom.brollExpansionQuantityMode ?? 'intelligent') === 'custom' ? (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {BROLL_EXPANSION_QUICK_COUNTS.map((n) => {
                      const active = creativeFreedom.brollExpansionCustomCount === n
                      return (
                        <button
                          key={n}
                          type="button"
                          data-testid={`wizard-broll-count-${n}`}
                          onClick={() =>
                            setCreativeFreedom((prev) => ({
                              ...prev,
                              brollExpansionQuantityMode: 'custom',
                              brollExpansionCustomCount: n,
                            }))
                          }
                          className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold tabular-nums transition-colors ${
                            active
                              ? 'border-accent bg-accent-subtle text-accent'
                              : 'border-border bg-input text-muted hover:text-text'
                          }`}
                        >
                          {n}
                        </button>
                      )
                    })}
                    <label className="ml-auto flex items-center gap-2 text-xs text-muted">
                      <span>Personalizado:</span>
                      <input
                        type="number"
                        min={1}
                        step={1}
                        data-testid="wizard-broll-custom-input"
                        value={creativeFreedom.brollExpansionCustomCount ?? 6}
                        onChange={(e) => {
                          const parsed = Math.floor(Number(e.target.value))
                          if (Number.isFinite(parsed) && parsed >= 1) {
                            setCreativeFreedom((prev) => ({
                              ...prev,
                              brollExpansionQuantityMode: 'custom',
                              brollExpansionCustomCount: parsed,
                            }))
                          }
                        }}
                        className="w-20 rounded-md border border-border bg-input px-2 py-1 text-right text-xs font-semibold tabular-nums text-text focus:border-accent"
                      />
                    </label>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Resumo final */}
          <div className="rounded-xl border border-border-soft bg-elevated/45 p-4">
            <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-text">
              <ShieldCheck className="h-4 w-4 text-success" />
              Resumo da produção
            </div>
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 text-xs sm:grid-cols-2">
              <div>
                <dt className="text-xs text-muted">Música / Produção</dt>
                <dd className="font-medium text-text">{projectName || 'Projeto existente'}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Artista</dt>
                <dd className="font-medium text-text">{selectedArtist?.name || 'Não vinculado'}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Áudio master</dt>
                <dd className="truncate font-medium text-text" title={audioFilePath || undefined}>
                  {audioFilePath ? fileBasename(audioFilePath) : 'Será importado depois'}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-xs text-muted">
                  Pasta de destino (
                  {destinationState.source === 'audio_folder'
                    ? 'pasta do áudio master'
                    : destinationState.source === 'custom'
                      ? 'personalizada'
                      : destinationState.source === 'existing_project'
                        ? 'produção existente preservada'
                        : 'padrão Atlas'}
                  )
                </dt>
                <dd
                  data-testid="summary-destination-folder"
                  className="mt-0.5 font-mono text-xs font-medium text-text break-all"
                >
                  {destinationState.effectiveFolderPath ||
                    'Automática (será criada na pasta de projetos do Atlas)'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">IA principal da produção</dt>
                <dd data-testid="summary-primary-ai" className="font-medium text-text">
                  {formatAiStudioDirectorProviderLabel(primaryAiProvider)}
                  {primaryAiModel ? ` · ${primaryAiModel}` : ''}
                  {selectedProviderEfforts.length > 0 && primaryAiEffort ? ` · ${primaryAiEffort}` : ''}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Direção artística</dt>
                <dd className="font-medium text-text">
                  {selectedPreset.label} ·{' '}
                  {EDITORIAL_FORMAT_OPTIONS.find((e) => e.id === editorialFormat)?.label}
                  {selectedPreset.supportsStageOptions && stageOptions.audience ? ' · Com plateia' : ''}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Cortes LipSync</dt>
                <dd data-testid="summary-lipsync-cut-duration" className="font-medium tabular-nums text-text">
                  {formatLipsyncCutDurationSummary(lipsyncCutDuration, lipsyncWorkflowPreset)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">B-rolls cinematográficos</dt>
                <dd data-testid="summary-broll-strategy" className="font-medium text-text">
                  {brollResolutionStrategy === 'editor_ai'
                    ? 'Editor com IA (criação e seleção na timeline)'
                    : `Lote inicial: ${comfyScenePercent}% ComfyUI · ${brollScenePercent}% B-roll`}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Referências visuais (Flow)</dt>
                <dd data-testid="summary-ref-image-model" className="font-medium text-text">
                  {referenceImageModel || 'Padrão da conta'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Imagens das cenas (Flow)</dt>
                <dd data-testid="summary-scene-image-model" className="font-medium text-text">
                  {sceneImageModel || 'Padrão da conta'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Vídeo B-roll / Performance</dt>
                <dd data-testid="summary-broll-model" className="font-medium text-text">
                  {brollModel || 'Automático Veo'} · ComfyUI {formatLtxPresetFullLabel(lipsyncWorkflowPreset)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Proporção, qualidade e modalidade</dt>
                <dd className="font-medium text-text">
                  {aspectRatio} ·{' '}
                  {flowDownloadQuality === 'original' ? '720p Original' : flowDownloadQuality.toUpperCase()} ·{' '}
                  {flowModality === 'free_only'
                    ? 'Flow gratuito'
                    : flowModality === 'allow_paid'
                      ? 'Flow pago autorizado'
                      : 'Flow automático'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Automação</dt>
                <dd className="font-medium text-text">{translateAutonomyLevel(autonomyLevel)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Finalização do videoclipe</dt>
                <dd data-testid="summary-finalization-mode" className="font-medium text-text">
                  {translateFinalizationMode(finalizationMode)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Diretor de edição</dt>
                <dd data-testid="summary-editing-director" className="font-medium text-text">
                  {EDITING_DIRECTOR_PROVIDER_LABELS[effectiveEditingDirectorProvider]} ·{' '}
                  {EDITING_DIRECTOR_AUTONOMY_LABELS[editingDirectorAutonomyMode]}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Cenas no Flow</dt>
                <dd className="font-medium text-text">{translateGenerationMode(sceneGenerationMode)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Referências no Flow</dt>
                <dd className="font-medium text-text">{translateGenerationMode(referenceGenerationMode)}</dd>
              </div>
            </dl>

            {hasPaidSelection ? (
              <div className="mt-3 flex items-start gap-2 rounded-lg border border-warning/35 bg-warning-subtle/60 px-3 py-2 text-xs text-warning">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  A configuração atual inclui recursos pagos na conta Google Flow ou upscale. Nenhum crédito será consumido na criação do projeto — o consumo ocorre somente ao disparar gerações.
                </span>
              </div>
            ) : (
              <div className="mt-3 flex items-center gap-2 rounded-lg border border-border-soft bg-input/60 px-3 py-2 text-xs text-muted">
                <Music2 className="h-3.5 w-3.5 text-muted" />
                {startAnalysisOnCreate
                  ? 'Ao criar, as pastas serão preparadas e a análise musical será iniciada imediatamente (sem consumir créditos nem iniciar GPUs).'
                  : 'Ao criar, a produção será salva em rascunho com todas as configurações persistidas, sem iniciar automaticamente a análise musical nem consumir créditos ou GPUs.'}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <label className="flex cursor-pointer items-center gap-2.5 text-xs text-muted hover:text-text">
              <input
                type="checkbox"
                data-testid="toggle-start-analysis-on-create"
                checked={startAnalysisOnCreate}
                onChange={(e) => {
                  setStartAnalysisTouched(true)
                  setStartAnalysisOnCreate(e.target.checked)
                }}
                className="h-3.5 w-3.5 rounded accent-accent"
              />
              <span>
                Iniciar análise musical automaticamente logo após criar a produção
                {isSupervisedIsolatedProfile ? ' (desmarcado por padrão no perfil piloto isolado)' : ''}
              </span>
            </label>

            <label className="flex cursor-pointer items-center gap-2.5 text-xs text-muted hover:text-text">
              <input
                type="checkbox"
                checked={saveAsDefault}
                onChange={(e) => setSaveAsDefault(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-accent"
              />
              <span>Salvar estas preferências de direção, provedores e automação como padrão para futuras produções</span>
            </label>
          </div>
        </div>
      ) : null}
    </StudioModal>
  )
}

function GenerationModeToggle({
  label,
  value,
  onChange,
  testId,
}: {
  label: string
  value: AiStudioGenerationMode
  onChange: (next: AiStudioGenerationMode) => void
  testId: string
}) {
  const options: Array<{ id: AiStudioGenerationMode; title: string; hint: string }> = [
    { id: 'automatic', title: 'Atlas gera', hint: 'FlowPilot automático' },
    { id: 'manual_flow', title: 'Eu gero no Flow', hint: 'Kit de prompts por cena' },
  ]
  return (
    <div>
      <div className="mb-1.5 text-xs font-medium text-text">{label}</div>
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={label} data-testid={testId}>
        {options.map((opt) => {
          const active = value === opt.id
          return (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange(opt.id)}
              className={`rounded-lg border p-2.5 text-left transition-colors ${
                active ? 'border-accent bg-accent-subtle/40' : 'border-border-soft bg-input/60 hover:border-border'
              }`}
            >
              <div className="text-xs font-semibold text-text">{opt.title}</div>
              <div className="mt-0.5 text-[10px] text-muted">{opt.hint}</div>
            </button>
          )
        })}
      </div>
    </div>
  )
}
