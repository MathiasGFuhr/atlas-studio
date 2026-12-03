import type {
  AtlasBridgeConfig,
  BackgroundRequest,
  ContentRequest,
  ExtensionEventMessage,
  FlowDiagnosticReport,
  FlowProjectSnapshot,
  FlowQueueRunState,
  FlowSceneStatus,
  SelectedFlowCardSummary,
  SerializedRefFile,
} from '../types'

const EXT_VERSION = '1.0.0'

// ---------------------------------------------------------------------------
// Estado do Side Panel
// ---------------------------------------------------------------------------

let config: AtlasBridgeConfig = { port: 47821, token: '' }
let snapshot: FlowProjectSnapshot | null = null
let eventSource: EventSource | null = null
let atlasConnected = false
let flowDiagnostic: FlowDiagnosticReport | null = null

let queueState: FlowQueueRunState = 'idle'
let inFlightCount = 0
let blockerReason: string | null = null
let lastDispatchAt = 0
let queueLoopTimer: ReturnType<typeof setTimeout> | null = null
const localSceneStatus = new Map<number, { status: FlowSceneStatus; error?: string | null }>()

// Seleção & Download 4K sequencial
let selectionModeActive = false
let selectedCards: SelectedFlowCardSummary[] = []
let targetSceneNumber = 1
let extraSlotCount = 0
let downloadQueueRunning = false
let downloadQueueStopRequested = false
let manualCaptureActive = false
let activeDownloadResolver: ((outcome: { ok: boolean; error?: string }) => void) | null = null

// Cache em memória de referências baixadas do Atlas para não refazer fetch a cada cena
const refFileCache = new Map<string, SerializedRefFile>()

// ---------------------------------------------------------------------------
// Referências DOM do Side Panel
// ---------------------------------------------------------------------------

const elAtlasDot = document.getElementById('atlasDot')!
const elProjectSubtitle = document.getElementById('projectSubtitle')!
const elSettingsPanel = document.getElementById('settingsPanel')!
const elInputPort = document.getElementById('inputPort') as HTMLInputElement
const elInputToken = document.getElementById('inputToken') as HTMLInputElement
const elPillFolder = document.getElementById('pillFolder')!
const elPillFlow = document.getElementById('pillFlow')!
const elBlockerBanner = document.getElementById('blockerBanner')!
const elBlockerText = document.getElementById('blockerText')!
const elBtnResumeBlocker = document.getElementById('btnResumeBlocker') as HTMLButtonElement

const elTabQueue = document.getElementById('tabQueue')!
const elTabDownload = document.getElementById('tabDownload')!
const elViewQueue = document.getElementById('viewQueue')!
const elViewDownload = document.getElementById('viewDownload')!
const elQueueCount = document.getElementById('queueCount')!
const elDownloadCount = document.getElementById('downloadCount')!

const elSelectConcurrency = document.getElementById('selectConcurrency') as HTMLSelectElement
const elSelectDelay = document.getElementById('selectDelay') as HTMLSelectElement
const elBtnPreloadRefs = document.getElementById('btnPreloadRefs') as HTMLButtonElement
const elBtnStartQueue = document.getElementById('btnStartQueue') as HTMLButtonElement
const elBtnPauseQueue = document.getElementById('btnPauseQueue') as HTMLButtonElement
const elBtnStopQueue = document.getElementById('btnStopQueue') as HTMLButtonElement
const elQueueMeta = document.getElementById('queueMeta')!
const elSceneList = document.getElementById('sceneList')!

const elBtnToggleSelect = document.getElementById('btnToggleSelect') as HTMLButtonElement
const elBtnClearSelect = document.getElementById('btnClearSelect') as HTMLButtonElement
const elSelectionMeta = document.getElementById('selectionMeta')!
const elSlotGrid = document.getElementById('slotGrid')!
const elBtnStartDownload4k = document.getElementById('btnStartDownload4k') as HTMLButtonElement
const elBtnStopDownload4k = document.getElementById('btnStopDownload4k') as HTMLButtonElement
const elBtnManualCapture = document.getElementById('btnManualCaptureToggle') as HTMLButtonElement
const elDownloadProgressMeta = document.getElementById('downloadProgressMeta')!
const elFooterLog = document.getElementById('footerLog')!

// ---------------------------------------------------------------------------
// Helpers de comunicação
// ---------------------------------------------------------------------------

function setFooter(msg: string) {
  elFooterLog.textContent = msg
}

function sendBg<T = Record<string, unknown>>(payload: BackgroundRequest): Promise<T> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(payload, (response) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message } as T)
        return
      }
      resolve((response ?? { ok: false }) as T)
    })
  })
}

async function relayToFlow<T = Record<string, unknown>>(payload: ContentRequest): Promise<T> {
  return sendBg<T>({ type: 'BG_RELAY_TO_FLOW_TAB', payload })
}

async function postAtlasStatus(sceneUpdate?: {
  projectId: string
  sceneNumber: number
  status: FlowSceneStatus
  errorMessage?: string | null
}) {
  if (!config.token) return
  try {
    await fetch(`http://127.0.0.1:${config.port}/api/status`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Atlas-Token': config.token,
      },
      body: JSON.stringify({
        extensionVersion: EXT_VERSION,
        flowTabReady: Boolean(flowDiagnostic?.ready),
        flowUrl: flowDiagnostic?.url ?? null,
        queueState,
        inFlightCount,
        blockerReason,
        sceneUpdate,
      }),
    })
  } catch {
    /* Atlas fechado ou reiniciando */
  }
}

function originalFileName(filePath: string): string {
  const parts = filePath.split(/[\\/]/)
  return parts[parts.length - 1] || 'ref.png'
}

function buildRefMetaMap(snap: FlowProjectSnapshot): Map<string, { tagName: string; fileName: string }> {
  const map = new Map<string, { tagName: string; fileName: string }>()
  for (const tag of snap.tags) {
    tag.imagePaths.forEach((p) => {
      const key = p.trim().toLowerCase()
      if (!key || map.has(key)) return
      map.set(key, {
        tagName: tag.normalizedName,
        fileName: originalFileName(p),
      })
    })
  }
  return map
}

function collectUniqueProjectRefPaths(snap: FlowProjectSnapshot): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const scene of snap.scenes) {
    for (const p of scene.referenceImagePaths) {
      const key = p.trim().toLowerCase()
      if (!key || seen.has(key)) continue
      seen.add(key)
      out.push(p)
    }
  }
  // Se não houver cenas ainda, pega das tags preenchidas
  if (out.length === 0) {
    for (const tag of snap.tags) {
      for (const p of tag.imagePaths) {
        const key = p.trim().toLowerCase()
        if (!key || seen.has(key)) continue
        seen.add(key)
        out.push(p)
      }
    }
  }
  return out
}

async function fetchSerializedRefFile(
  projectId: string,
  filePath: string,
  meta?: { tagName: string; fileName: string },
): Promise<SerializedRefFile> {
  const cacheKey = `${projectId}::${filePath}`
  const cached = refFileCache.get(cacheKey)
  if (cached) {
    if (meta && cached.tagName !== meta.tagName) {
      return { ...cached, tagName: meta.tagName }
    }
    return cached
  }

  const url = `http://127.0.0.1:${config.port}/api/ref-file?projectId=${encodeURIComponent(projectId)}&path=${encodeURIComponent(filePath)}`
  const res = await fetch(url, {
    headers: { 'X-Atlas-Token': config.token },
  })
  if (!res.ok) {
    throw new Error(`Não foi possível carregar referência (${filePath}).`)
  }
  const mime = res.headers.get('content-type') || 'image/png'
  const buf = new Uint8Array(await res.arrayBuffer())
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < buf.length; i += chunkSize) {
    binary += String.fromCharCode(...buf.subarray(i, i + chunkSize))
  }
  const base64 = btoa(binary)
  const fileName = meta?.fileName ?? originalFileName(filePath)
  const fallbackTag = fileName.replace(/\.[^.]+$/, '')
  const item: SerializedRefFile = {
    name: fileName,
    originalName: fileName,
    tagName: meta?.tagName ?? fallbackTag,
    mime,
    base64,
  }
  refFileCache.set(cacheKey, item)
  return item
}

let preloadingRefs = false

async function preloadAllProjectReferences(force = false): Promise<boolean> {
  if (!snapshot) {
    setFooter('Conecte ao Atlas e selecione um projeto primeiro.')
    return false
  }
  const uniquePaths = collectUniqueProjectRefPaths(snapshot)
  if (uniquePaths.length === 0) return true

  preloadingRefs = true
  renderQueueMeta()
  setFooter(`Fase 1: enviando ${uniquePaths.length} referência(s) única(s) pro Flow (~15s)…`)

  try {
    const metaMap = buildRefMetaMap(snapshot)
    const files: SerializedRefFile[] = []
    for (const p of uniquePaths) {
      files.push(await fetchSerializedRefFile(snapshot.projectId, p, metaMap.get(p.trim().toLowerCase())))
    }

    const res = await relayToFlow<{
      ok: boolean
      uploaded?: number
      skipped?: number
      blocked?: boolean
      error?: string
    }>({
      type: 'FLOW_PRELOAD_REFERENCES',
      files,
      force,
    })

    if (!res.ok) {
      showBlocker(res.error || 'Falha ao enviar referências para o Flow.', true)
      setFooter(res.error || 'Falha ao subir referências.')
      return false
    }

    setFooter(
      res.uploaded && res.uploaded > 0
        ? `Referências prontas no Flow (${res.uploaded} enviada(s), ${res.skipped ?? 0} já estavam lá) ✓`
        : `Todas as ${uniquePaths.length} referência(s) já estão prontas no Flow ✓`,
    )
    return true
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    showBlocker(msg, true)
    setFooter(`Erro nas referências: ${msg}`)
    return false
  } finally {
    preloadingRefs = false
    renderQueueMeta()
  }
}

// ---------------------------------------------------------------------------
// Conexão SSE com o Atlas Desktop
// ---------------------------------------------------------------------------

function disconnectAtlas() {
  if (eventSource) {
    eventSource.close()
    eventSource = null
  }
  atlasConnected = false
  renderHeader()
}

function connectAtlas() {
  disconnectAtlas()
  if (!config.token) {
    elSettingsPanel.classList.remove('hidden')
    elProjectSubtitle.textContent = 'Informe o token do Atlas para conectar'
    return
  }

  const sseUrl = `http://127.0.0.1:${config.port}/api/events?token=${encodeURIComponent(config.token)}`
  const es = new EventSource(sseUrl)
  eventSource = es

  es.onopen = () => {
    atlasConnected = true
    renderHeader()
    setFooter('Conectado ao Atlas Studio.')
    void postAtlasStatus()
    void refreshSnapshotFromAtlas()
  }

  es.addEventListener('snapshot', (event) => {
    try {
      const data = JSON.parse((event as MessageEvent).data) as FlowProjectSnapshot | null
      applySnapshot(data)
    } catch {
      /* ignore */
    }
  })

  es.addEventListener('command', (event) => {
    try {
      const cmd = JSON.parse((event as MessageEvent).data) as {
        type: string
        projectId?: string
        onlyErrors?: boolean
        concurrency?: number
        dispatchDelayMs?: number
      }
      if (cmd.type === 'START_QUEUE') {
        if (cmd.concurrency) elSelectConcurrency.value = String(cmd.concurrency)
        if (cmd.dispatchDelayMs) elSelectDelay.value = String(cmd.dispatchDelayMs)
        void startQueue()
      } else if (cmd.type === 'PAUSE_QUEUE') {
        pauseQueue()
      } else if (cmd.type === 'RESUME_QUEUE') {
        void resumeQueue()
      } else if (cmd.type === 'STOP_QUEUE') {
        stopQueue()
      } else if (cmd.type === 'DIAGNOSE') {
        void runDiagnostic()
      } else if (cmd.type === 'RESET_PROJECT') {
        if (!cmd.projectId || !snapshot || snapshot.projectId === cmd.projectId) {
          void handleAtlasProjectReset(Boolean(cmd.onlyErrors))
        }
      }
    } catch {
      /* ignore */
    }
  })

  es.onerror = () => {
    atlasConnected = false
    renderHeader()
    setFooter('Aguardando Atlas Studio na porta ' + config.port + '…')
  }
}

async function refreshSnapshotFromAtlas() {
  if (!config.token) return
  try {
    const res = await fetch(`http://127.0.0.1:${config.port}/api/snapshot`, {
      headers: { 'X-Atlas-Token': config.token },
    })
    if (!res.ok) return
    const data = (await res.json()) as { ok?: boolean; snapshot?: FlowProjectSnapshot | null }
    if (data.ok) applySnapshot(data.snapshot ?? null)
  } catch {
    /* ignore */
  }
}

async function handleAtlasProjectReset(onlyErrors: boolean) {
  if (onlyErrors) {
    for (const [num, entry] of [...localSceneStatus.entries()]) {
      if (entry.status === 'error') {
        localSceneStatus.delete(num)
      }
    }
    blockerReason = null
    if (queueState === 'blocked' || queueState === 'paused') {
      queueState = 'idle'
    }
    renderAll()
    void postAtlasStatus()
    setFooter('Erros resetados pelo Atlas.')
    return
  }

  if (queueLoopTimer) {
    clearTimeout(queueLoopTimer)
    queueLoopTimer = null
  }
  queueState = 'idle'
  blockerReason = null
  lastDispatchAt = 0
  downloadQueueStopRequested = true
  manualCaptureActive = false
  localSceneStatus.clear()
  selectedCards = []
  targetSceneNumber = 1
  extraSlotCount = 0
  void sendBg({ type: 'BG_DETACH_DEBUGGER' })
  void sendBg({ type: 'BG_CANCEL_4K_CAPTURE' })
  await relayToFlow({ type: 'FLOW_CLEAR_SELECTIONS' }).catch(() => undefined)
  renderAll()
  void postAtlasStatus()
  setFooter('Projeto e fila resetados pelo Atlas.')
}

function applySnapshot(next: FlowProjectSnapshot | null) {
  const changedProject = snapshot?.projectId !== next?.projectId
  snapshot = next
  if (changedProject) {
    localSceneStatus.clear()
    refFileCache.clear()
    extraSlotCount = 0
    if (queueState === 'running') stopQueue()
  }
  if (next) {
    elSelectConcurrency.value = String(next.concurrency || 3)
    elSelectDelay.value = String(next.dispatchDelayMs || 4500)
    const validNumbers = new Set(next.scenes.map((s) => s.sceneNumber))
    for (const num of [...localSceneStatus.keys()]) {
      if (!validNumbers.has(num)) localSceneStatus.delete(num)
    }
    // Reconcilia status local com o salvo no Atlas (inclui reset para 'pending')
    for (const scene of next.scenes) {
      const local = localSceneStatus.get(scene.sceneNumber)
      if (scene.status === 'downloaded') {
        localSceneStatus.set(scene.sceneNumber, { status: 'downloaded' })
      } else if (scene.status === 'pending' && local && local.status !== 'sending' && queueState !== 'running') {
        localSceneStatus.set(scene.sceneNumber, {
          status: 'pending',
          error: scene.errorMessage,
        })
      } else if (!local) {
        localSceneStatus.set(scene.sceneNumber, {
          status: scene.status,
          error: scene.errorMessage,
        })
      }
    }
    if (
      next.scenes.length > 0 &&
      next.scenes.every((s) => s.status === 'pending') &&
      queueState === 'completed'
    ) {
      queueState = 'idle'
      blockerReason = null
    }
  } else {
    localSceneStatus.clear()
  }
  renderAll()
}

function effectiveSceneStatus(sceneNumber: number, fallback: FlowSceneStatus): FlowSceneStatus {
  return localSceneStatus.get(sceneNumber)?.status ?? fallback
}

// ---------------------------------------------------------------------------
// Diagnóstico da aba do Flow
// ---------------------------------------------------------------------------

async function runDiagnostic(): Promise<FlowDiagnosticReport | null> {
  const res = await relayToFlow<{ ok: boolean; report?: FlowDiagnosticReport; error?: string }>({
    type: 'FLOW_DIAGNOSE',
  })
  if (!res.ok || !res.report) {
    flowDiagnostic = null
    elPillFlow.textContent = 'Flow: aba não pronta'
    elPillFlow.className = 'pill warn'
    if (res.error) setFooter(res.error)
    void postAtlasStatus()
    return null
  }
  flowDiagnostic = res.report
  inFlightCount = res.report.checks.inFlightCount
  if (res.report.checks.blocker) {
    blockerReason = res.report.checks.blocker
  } else if (queueState !== 'blocked') {
    blockerReason = null
  }
  renderHeader()
  void postAtlasStatus()
  setFooter(
    res.report.ready
      ? `Flow pronto · ${inFlightCount} geração(ões) em andamento.`
      : `Diagnóstico: prompt=${res.report.checks.promptInput ? 'OK' : 'NÃO'} · enviar=${res.report.checks.submitButton ? 'OK' : 'NÃO'} · upload=${res.report.checks.fileInput ? 'OK' : 'sob demanda'}`,
  )
  return res.report
}

// ---------------------------------------------------------------------------
// Fila Deslizante de LipSync (1..3 simultâneos)
// ---------------------------------------------------------------------------

async function startQueue() {
  if (!snapshot || snapshot.scenes.length === 0) {
    setFooter('Importe os prompts LipSync no Atlas Studio antes de iniciar.')
    return
  }

  const diag = await runDiagnostic()
  if (!diag?.ready) {
    showBlocker(
      diag?.checks.blocker ||
        'Abra um projeto no Google Flow (com o campo de prompt visível) e clique em Testar.',
      false,
    )
    return
  }

  // Validação pré-voo de tags sem foto
  const missingAny = snapshot.scenes.filter((s) => s.missingTags.length > 0)
  if (missingAny.length > 0) {
    const sample = missingAny[0]!
    setFooter(
      `Aviso: Cena ${sample.sceneNumber} tem tag sem foto (${sample.missingTags.join(', ')}). Enviando as demais refs.`,
    )
  }

  blockerReason = null
  // Os prompts NUNCA reenviam arquivos: pegam apenas as referências já carregadas no Flow.
  queueState = 'running'
  renderAll()
  void postAtlasStatus()
  scheduleQueueTick(200)
}

function pauseQueue() {
  if (queueLoopTimer) {
    clearTimeout(queueLoopTimer)
    queueLoopTimer = null
  }
  void sendBg({ type: 'BG_DETACH_DEBUGGER' })
  if (queueState === 'running') {
    queueState = 'paused'
    renderAll()
    void postAtlasStatus()
    setFooter('Fila pausada.')
  }
}

async function resumeQueue() {
  blockerReason = null
  const diag = await runDiagnostic()
  if (!diag?.ready) {
    showBlocker(
      diag?.checks.blocker || 'O Google Flow ainda não está pronto. Resolva na tela e tente novamente.',
      true,
    )
    return
  }
  queueState = 'running'
  renderAll()
  void postAtlasStatus()
  setFooter('Fila retomada.')
  scheduleQueueTick(200)
}

function stopQueue() {
  if (queueLoopTimer) {
    clearTimeout(queueLoopTimer)
    queueLoopTimer = null
  }
  void sendBg({ type: 'BG_DETACH_DEBUGGER' })
  queueState = 'idle'
  blockerReason = null
  renderAll()
  void postAtlasStatus()
  setFooter('Fila interrompida.')
}

function showBlocker(reason: string, canResume: boolean) {
  blockerReason = reason
  elBlockerText.textContent = reason
  elBlockerBanner.classList.remove('hidden')
  elBtnResumeBlocker.classList.toggle('hidden', !canResume)
}

function scheduleQueueTick(ms: number) {
  if (queueLoopTimer) clearTimeout(queueLoopTimer)
  queueLoopTimer = setTimeout(() => {
    void queueTick()
  }, ms)
}

async function queueTick() {
  if (queueState !== 'running' || !snapshot) return

  const poll = await relayToFlow<{
    ok: boolean
    inFlightCount?: number
    blocker?: string | null
    error?: string
  }>({ type: 'FLOW_GET_INFLIGHT' })

  if (!poll.ok) {
    queueState = 'blocked'
    showBlocker(poll.error || 'Conexão perdida com a aba do Google Flow.', true)
    renderAll()
    void postAtlasStatus()
    return
  }

  inFlightCount = poll.inFlightCount ?? 0

  if (poll.blocker) {
    queueState = 'blocked'
    showBlocker(poll.blocker, true)
    renderAll()
    void postAtlasStatus()
    return
  }

  const maxConc = Math.min(3, Math.max(1, Number(elSelectConcurrency.value) || 3))
  const delayMs = Math.max(1500, Number(elSelectDelay.value) || 4500)

  const pendingScene = snapshot.scenes.find((s) => {
    const st = effectiveSceneStatus(s.sceneNumber, s.status)
    return st === 'pending' || st === 'queued'
  })

  if (!pendingScene) {
    if (inFlightCount === 0) {
      queueState = 'completed'
      void sendBg({ type: 'BG_DETACH_DEBUGGER' })
      renderAll()
      void postAtlasStatus()
      setFooter('Todas as cenas da fila foram enviadas ao Flow! Agora selecione as melhores na aba 2.')
      return
    }
    renderQueueMeta()
    scheduleQueueTick(1800)
    return
  }

  if (inFlightCount >= maxConc) {
    renderQueueMeta()
    scheduleQueueTick(1500)
    return
  }

  const elapsed = lastDispatchAt > 0 ? Date.now() - lastDispatchAt : delayMs
  if (elapsed < delayMs) {
    renderQueueMeta()
    scheduleQueueTick(delayMs - elapsed + 100)
    return
  }

  await dispatchSingleScene(pendingScene.sceneNumber)
  if (queueState === 'running') {
    scheduleQueueTick(1200)
  }
}

async function dispatchSingleScene(sceneNumber: number) {
  if (!snapshot) return
  const scene = snapshot.scenes.find((s) => s.sceneNumber === sceneNumber)
  if (!scene) return

  localSceneStatus.set(sceneNumber, { status: 'sending' })
  renderSceneList()
  setFooter(
    scene.referenceImagePaths.length > 0
      ? `Cena ${sceneNumber}: selecionando ${scene.referenceImagePaths.length} referência(s) já no Flow e enviando prompt…`
      : `Enviando Cena ${sceneNumber}…`,
  )
  void postAtlasStatus({
    projectId: snapshot.projectId,
    sceneNumber,
    status: 'sending',
  })

  try {
    // Fase 2 nunca faz upload de bytes: envia só os metadados/nomes para selecionar no painel do Flow (0ms!)
    const metaMap = buildRefMetaMap(snapshot)
    const files: SerializedRefFile[] = scene.referenceImagePaths.map((refPath) => {
      const meta = metaMap.get(refPath.trim().toLowerCase())
      const fileName = meta?.fileName ?? originalFileName(refPath)
      const tagName = meta?.tagName ?? fileName.replace(/\.[^.]+$/, '')
      return {
        name: fileName,
        originalName: fileName,
        tagName,
        mime: 'image/png',
        base64: '',
      }
    })

    const res = await relayToFlow<{
      ok: boolean
      blocked?: boolean
      error?: string
      inFlightCount?: number
    }>({
      type: 'FLOW_DISPATCH_SCENE',
      sceneNumber,
      cleanPrompt: scene.cleanPrompt,
      referenceCacheKey: scene.referenceCacheKey,
      files,
    })

    if (typeof res.inFlightCount === 'number') {
      inFlightCount = res.inFlightCount
    }

    if (!res.ok) {
      if (res.blocked) {
        localSceneStatus.set(sceneNumber, { status: 'pending' })
        queueState = 'blocked'
        showBlocker(res.error || 'Fila pausada por aviso do Google Flow.', true)
      } else {
        localSceneStatus.set(sceneNumber, { status: 'error', error: res.error || 'Falha ao enviar.' })
        queueState = 'paused'
        showBlocker(`Cena ${sceneNumber}: ${res.error || 'Falha ao enviar.'}`, true)
      }
      renderAll()
      void postAtlasStatus({
        projectId: snapshot.projectId,
        sceneNumber,
        status: res.blocked ? 'pending' : 'error',
        errorMessage: res.error ?? null,
      })
      return
    }

    lastDispatchAt = Date.now()
    localSceneStatus.set(sceneNumber, { status: 'generated' })
    renderAll()
    void postAtlasStatus({
      projectId: snapshot.projectId,
      sceneNumber,
      status: 'generated',
    })
    setFooter(`Cena ${sceneNumber} enviada ao Flow ✓`)
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    localSceneStatus.set(sceneNumber, { status: 'error', error: msg })
    queueState = 'paused'
    showBlocker(`Erro na Cena ${sceneNumber}: ${msg}`, true)
    renderAll()
    void postAtlasStatus({
      projectId: snapshot.projectId,
      sceneNumber,
      status: 'error',
      errorMessage: msg,
    })
  }
}

// ---------------------------------------------------------------------------
// Modo Seleção na Galeria + Fila Sequencial de Download 4K (#1 -> #2 -> #3...)
// ---------------------------------------------------------------------------

function maxSceneCount(): number {
  const fromScenes =
    snapshot && snapshot.scenes.length > 0
      ? Math.max(...snapshot.scenes.map((s) => s.sceneNumber), snapshot.scenes.length)
      : 0
  const fromSaved =
    snapshot?.savedSceneNumbers && snapshot.savedSceneNumbers.length > 0
      ? Math.max(...snapshot.savedSceneNumbers)
      : 0
  const fromSelected =
    selectedCards.length > 0 ? Math.max(...selectedCards.map((s) => s.sceneNumber)) : 0
  const base = Math.max(fromScenes, fromSaved, fromSelected, targetSceneNumber, 4)
  return base + extraSlotCount
}

async function toggleSelectionMode() {
  selectionModeActive = !selectionModeActive
  const res = await relayToFlow<{
    ok: boolean
    selections?: SelectedFlowCardSummary[]
    nextSceneNumber?: number
    error?: string
  }>({
    type: 'FLOW_SET_SELECTION_MODE',
    enabled: selectionModeActive,
    nextSceneNumber: targetSceneNumber,
    maxSceneNumber: maxSceneCount(),
  })

  if (!res.ok) {
    selectionModeActive = false
    setFooter(res.error || 'Abra a aba do Google Flow para selecionar imagens.')
  } else {
    selectedCards = res.selections ?? selectedCards
    targetSceneNumber = res.nextSceneNumber ?? targetSceneNumber
    setFooter(
      selectionModeActive
        ? `Modo seleção ligado: clique nas imagens do Flow para marcar #${targetSceneNumber}…`
        : 'Modo seleção desligado.',
    )
  }
  renderDownloadView()
}

async function clearSelections() {
  const res = await relayToFlow<{ ok: boolean }>({ type: 'FLOW_CLEAR_SELECTIONS' })
  if (res.ok) {
    selectedCards = []
    targetSceneNumber = 1
    renderDownloadView()
    setFooter('Seleções limpas.')
  }
}

async function selectTargetSlot(sceneNum: number) {
  targetSceneNumber = sceneNum
  await relayToFlow({ type: 'FLOW_SET_TARGET_SCENE', sceneNumber: sceneNum })
  if (manualCaptureActive && snapshot) {
    await sendBg({
      type: 'BG_ARM_4K_CAPTURE',
      projectId: snapshot.projectId,
      sceneNumber: sceneNum,
      mode: 'manual',
    })
  }
  renderDownloadView()
}

function waitFor4kDownloadEvent(timeoutMs = 150_000): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      activeDownloadResolver = null
      resolve({ ok: false, error: 'Tempo limite aguardando download 4K do Flow.' })
    }, timeoutMs)

    activeDownloadResolver = (outcome) => {
      clearTimeout(timer)
      activeDownloadResolver = null
      resolve(outcome)
    }
  })
}

async function runSequentialDownload4k() {
  if (!snapshot) {
    setFooter('Conecte ao Atlas e selecione um projeto primeiro.')
    return
  }
  if (!snapshot.projectFolderPath || !snapshot.folderExists) {
    setFooter('Vincule a pasta raiz do projeto da música no Atlas antes de baixar.')
    return
  }
  if (selectedCards.length === 0) {
    setFooter('Marque ao menos uma imagem na galeria do Flow (#1, #2…) antes de baixar.')
    return
  }

  downloadQueueRunning = true
  downloadQueueStopRequested = false
  manualCaptureActive = false
  renderDownloadView()

  const ordered = [...selectedCards].sort((a, b) => a.sceneNumber - b.sceneNumber)
  let savedCount = 0
  let stopError: string | null = null
  const keepAliveTimer = setInterval(() => {
    void sendBg({ type: 'BG_PING' })
  }, 20_000)

  try {
    for (let i = 0; i < ordered.length; i += 1) {
      if (downloadQueueStopRequested) break
      const item = ordered[i]!
      elDownloadProgressMeta.textContent = `Baixando #${item.sceneNumber} em 4K (${i + 1}/${ordered.length})…`
      setFooter(`Iniciando 4K da Cena ${item.sceneNumber} → ${item.sceneNumber}.png`)

      await sendBg({
        type: 'BG_ARM_4K_CAPTURE',
        projectId: snapshot.projectId,
        sceneNumber: item.sceneNumber,
        mode: 'auto',
      })

      const waitPromise = waitFor4kDownloadEvent(150_000)

      const triggerRes = await relayToFlow<{
        ok: boolean
        fallbackManual?: boolean
        reason?: string
        error?: string
      }>({
        type: 'FLOW_TRIGGER_DOWNLOAD_4K',
        sceneNumber: item.sceneNumber,
      })

      if (!triggerRes.ok) {
        if (triggerRes.fallbackManual) {
          elDownloadProgressMeta.textContent = `Ação manual na #${item.sceneNumber}: clique em ⋮ → Fazer o download → 4K no Flow (capturando como ${item.sceneNumber}.png)…`
          if (triggerRes.reason) setFooter(triggerRes.reason)
        } else {
          const errMsg =
            triggerRes.error || triggerRes.reason || 'Não foi possível comunicar com a aba do Flow.'
          await sendBg({ type: 'BG_CANCEL_4K_CAPTURE' })
          activeDownloadResolver?.({ ok: false, error: errMsg })
          await waitPromise
          stopError = `Cena #${item.sceneNumber}: ${errMsg}`
          break
        }
      }

      const outcome = await waitPromise
      if (outcome.ok) {
        savedCount += 1
        localSceneStatus.set(item.sceneNumber, { status: 'downloaded' })
        renderAll()
        if (i + 1 < ordered.length && !downloadQueueStopRequested) {
          await new Promise((r) => setTimeout(r, 450))
        }
      } else {
        await sendBg({ type: 'BG_CANCEL_4K_CAPTURE' })
        stopError = `Cena #${item.sceneNumber}: ${outcome.error || 'falhou'}.`
        break
      }
    }
  } finally {
    clearInterval(keepAliveTimer)
  }

  downloadQueueRunning = false
  downloadQueueStopRequested = false
  renderDownloadView()
  if (stopError) {
    elDownloadProgressMeta.textContent =
      savedCount > 0 ? `${savedCount} salva(s) · Parou na ${stopError}` : stopError
    setFooter(`Download 4K pausado — ${stopError}`)
  } else if (savedCount > 0) {
    elDownloadProgressMeta.textContent = `${savedCount} imagem(ns) 4K salvas na raiz do projeto ✓`
    setFooter(`${savedCount} imagem(ns) salvas numeradas na pasta raiz do projeto!`)
  }
}

function stopDownload4k() {
  downloadQueueStopRequested = true
  void sendBg({ type: 'BG_CANCEL_4K_CAPTURE' })
  activeDownloadResolver?.({ ok: false, error: 'Interrompido pelo usuário.' })
}

async function toggleManualCapture() {
  if (!snapshot || !snapshot.projectFolderPath || !snapshot.folderExists) {
    setFooter('Vincule a pasta raiz do projeto no Atlas antes de ativar a captura manual.')
    return
  }
  manualCaptureActive = !manualCaptureActive
  if (manualCaptureActive) {
    await sendBg({
      type: 'BG_ARM_4K_CAPTURE',
      projectId: snapshot.projectId,
      sceneNumber: targetSceneNumber,
      mode: 'manual',
    })
    elDownloadProgressMeta.textContent = `Captura manual ativa: clique em Baixar 4K no Flow → salva como ${targetSceneNumber}.png`
  } else {
    await sendBg({ type: 'BG_CANCEL_4K_CAPTURE' })
    elDownloadProgressMeta.textContent = 'Captura manual desativada.'
  }
  renderDownloadView()
}

// ---------------------------------------------------------------------------
// Renderização da UI
// ---------------------------------------------------------------------------

function renderHeader() {
  elAtlasDot.classList.toggle('ok', atlasConnected)
  if (!atlasConnected) {
    elProjectSubtitle.textContent = config.token
      ? 'Atlas Studio desconectado'
      : 'Configure o token do Atlas'
  } else if (!snapshot) {
    elProjectSubtitle.textContent = 'Selecione um projeto na aba Flow do Atlas'
  } else {
    elProjectSubtitle.textContent = snapshot.channelName
      ? `${snapshot.projectName} · ${snapshot.channelName}`
      : snapshot.projectName
  }

  if (snapshot?.projectFolderPath && snapshot.folderExists) {
    const parts = snapshot.projectFolderPath.split(/[\\/]/)
    elPillFolder.textContent = `Pasta: ${parts[parts.length - 1] || 'OK'} ✓`
    elPillFolder.className = 'pill ok'
    elPillFolder.title = snapshot.projectFolderPath
  } else {
    elPillFolder.textContent = 'Sem pasta vinculada'
    elPillFolder.className = 'pill warn'
    elPillFolder.title = 'Vincule a pasta raiz do projeto da música no Atlas Studio.'
  }

  if (flowDiagnostic?.ready) {
    elPillFlow.textContent = `Flow pronto (${inFlightCount})`
    elPillFlow.className = 'pill ok'
  } else if (flowDiagnostic) {
    elPillFlow.textContent = 'Flow incompleto'
    elPillFlow.className = 'pill warn'
  } else {
    elPillFlow.textContent = 'Flow: testar'
    elPillFlow.className = 'pill'
  }

  if (!blockerReason) {
    elBlockerBanner.classList.add('hidden')
  }
}

function renderQueueMeta() {
  const total = snapshot?.scenes.length ?? 0
  const done =
    snapshot?.scenes.filter((s) => {
      const st = effectiveSceneStatus(s.sceneNumber, s.status)
      return st === 'generated' || st === 'downloaded'
    }).length ?? 0

  const stateLabel: Record<FlowQueueRunState, string> = {
    idle: 'Fila parada',
    running: 'Enviando fila',
    paused: 'Pausada',
    blocked: 'Pausada (atenção no Flow)',
    completed: 'Concluída',
  }
  elQueueMeta.textContent = `${stateLabel[queueState]} · ${done}/${total} enviadas · ${inFlightCount} gerando no Flow`

  const uniqueRefsCount = snapshot ? collectUniqueProjectRefPaths(snapshot).length : 0
  elBtnPreloadRefs.textContent = preloadingRefs
    ? 'Subindo referências no Flow (~15s)…'
    : `1. Subir referências (${uniqueRefsCount})`
  elBtnPreloadRefs.disabled = preloadingRefs || queueState === 'running' || uniqueRefsCount === 0

  elBtnStartQueue.classList.toggle('hidden', queueState === 'running')
  elBtnStartQueue.disabled = preloadingRefs
  elBtnStartQueue.textContent =
    queueState === 'paused' || queueState === 'blocked' ? 'Retomar Fila' : '2. Iniciar Fila'
  elBtnPauseQueue.classList.toggle('hidden', queueState !== 'running')
  elBtnStopQueue.classList.toggle('hidden', queueState === 'idle' || queueState === 'completed')
}

function renderSceneList() {
  const scenes = snapshot?.scenes ?? []
  elQueueCount.textContent = String(scenes.length)

  if (scenes.length === 0) {
    elSceneList.innerHTML =
      '<div class="card"><p class="checklist">Nenhuma cena carregada. Importe os prompts LipSync na aba <strong>Flow</strong> do Atlas Studio.</p></div>'
    return
  }

  const statusText: Record<FlowSceneStatus, string> = {
    pending: 'Pendente',
    queued: 'Na fila',
    sending: 'Enviando',
    generating: 'Gerando',
    generated: 'Enviada',
    downloaded: '4K Salvo ✓',
    error: 'Erro',
  }

  elSceneList.innerHTML = ''
  for (const scene of scenes) {
    const status = effectiveSceneStatus(scene.sceneNumber, scene.status)
    const err = localSceneStatus.get(scene.sceneNumber)?.error ?? scene.errorMessage
    const card = document.createElement('div')
    card.className = 'scene-card'

    const head = document.createElement('div')
    head.className = 'scene-card-head'
    const title = document.createElement('span')
    title.className = 'scene-title'
    title.textContent = `Cena ${String(scene.sceneNumber).padStart(2, '0')}`
    const badge = document.createElement('span')
    badge.className = `badge badge-${status}`
    badge.textContent = statusText[status]
    head.append(title, badge)

    const tags = document.createElement('div')
    tags.className = 'tag-row'
    for (const tag of scene.tagNames) {
      const chip = document.createElement('span')
      const missing = scene.missingTags.includes(tag)
      chip.className = `tag-chip${missing ? ' missing' : ''}`
      chip.textContent = missing ? `[${tag}] sem foto` : `[${tag}]`
      tags.appendChild(chip)
    }
    if (scene.referenceImagePaths.length > 0) {
      const countChip = document.createElement('span')
      countChip.className = 'tag-chip'
      countChip.textContent = `${scene.referenceImagePaths.length} img`
      tags.appendChild(countChip)
    }

    const preview = document.createElement('p')
    preview.className = 'prompt-preview'
    preview.textContent = err ? `Erro: ${err}` : scene.cleanPrompt

    card.append(head, tags, preview)

    if (status === 'error' || status === 'generated') {
      const retryBtn = document.createElement('button')
      retryBtn.type = 'button'
      retryBtn.className = 'btn btn-ghost btn-sm'
      retryBtn.textContent = status === 'error' ? 'Tentar enviar novamente' : 'Reenviar cena'
      retryBtn.onclick = () => {
        localSceneStatus.set(scene.sceneNumber, { status: 'pending', error: null })
        void dispatchSingleScene(scene.sceneNumber)
      }
      card.appendChild(retryBtn)
    }

    elSceneList.appendChild(card)
  }
}

function renderDownloadView() {
  const totalSlots = maxSceneCount()
  const selectedSet = new Set(selectedCards.map((s) => s.sceneNumber))
  const savedSet = new Set<number>(snapshot?.savedSceneNumbers ?? [])
  for (const s of snapshot?.scenes ?? []) {
    if (Boolean(s.outputPath) || effectiveSceneStatus(s.sceneNumber, s.status) === 'downloaded') {
      savedSet.add(s.sceneNumber)
    }
  }
  for (const [num, st] of localSceneStatus.entries()) {
    if (st.status === 'downloaded') savedSet.add(num)
  }

  const sceneGoal = snapshot?.scenes.length ? Math.max(snapshot.scenes.length, savedSet.size) : savedSet.size
  elDownloadCount.textContent = sceneGoal > 0 ? `${savedSet.size}/${sceneGoal}` : String(savedSet.size)
  elBtnToggleSelect.textContent = selectionModeActive
    ? 'Desativar seleção no Flow'
    : 'Ativar seleção no Flow'
  elBtnToggleSelect.classList.toggle('active', selectionModeActive)
  elSelectionMeta.innerHTML = `Próximo clique no Flow marca: <strong>#${targetSceneNumber}</strong> · ${selectedCards.length} marcada(s)`

  elBtnStartDownload4k.textContent = `Baixar ${selectedCards.length} selecionada(s) em 4K`
  elBtnStartDownload4k.disabled = downloadQueueRunning || selectedCards.length === 0
  elBtnStopDownload4k.classList.toggle('hidden', !downloadQueueRunning)

  elBtnManualCapture.classList.toggle('active', manualCaptureActive)
  elBtnManualCapture.textContent = manualCaptureActive
    ? `Captura manual ATIVA (próximo download = ${targetSceneNumber}.png)`
    : `Captura manual 4K (próximo download = ${targetSceneNumber}.png)`

  elSlotGrid.innerHTML = ''
  for (let n = 1; n <= totalSlots; n += 1) {
    const btn = document.createElement('button')
    btn.type = 'button'
    const isSaved = savedSet.has(n)
    const isSelected = selectedSet.has(n)
    const isTarget = targetSceneNumber === n
    btn.className = `slot-btn${isTarget ? ' target' : ''}${isSelected ? ' selected' : ''}${isSaved ? ' saved' : ''}`
    btn.innerHTML = `<span>#${n}</span><small>${isSaved ? `${n}.png ✓` : isSelected ? 'Marcada' : 'Vazio'}</small>`
    btn.onclick = () => void selectTargetSlot(n)
    elSlotGrid.appendChild(btn)
  }

  const addMoreBtn = document.createElement('button')
  addMoreBtn.type = 'button'
  addMoreBtn.className = 'slot-btn slot-btn-add'
  addMoreBtn.innerHTML = '<span>+4</span><small>Mais cenas</small>'
  addMoreBtn.onclick = () => {
    extraSlotCount += 4
    renderDownloadView()
  }
  elSlotGrid.appendChild(addMoreBtn)
}

function renderAll() {
  renderHeader()
  renderQueueMeta()
  renderSceneList()
  renderDownloadView()
}

// ---------------------------------------------------------------------------
// Eventos da UI e mensagens vindas do background/content
// ---------------------------------------------------------------------------

document.getElementById('btnToggleSettings')!.addEventListener('click', () => {
  elSettingsPanel.classList.toggle('hidden')
})
document.getElementById('btnCloseSettings')!.addEventListener('click', () => {
  elSettingsPanel.classList.add('hidden')
})
document.getElementById('btnSaveConfig')!.addEventListener('click', async () => {
  const next: AtlasBridgeConfig = {
    port: Number(elInputPort.value) || 47821,
    token: elInputToken.value.trim(),
  }
  const res = await sendBg<{ ok: boolean; config?: AtlasBridgeConfig }>({
    type: 'BG_SAVE_CONFIG',
    config: next,
  })
  if (res.ok && res.config) {
    config = res.config
    elSettingsPanel.classList.add('hidden')
    connectAtlas()
  }
})

document.getElementById('btnDiagnose')!.addEventListener('click', () => {
  void refreshSnapshotFromAtlas()
  void runDiagnostic()
})
elBtnResumeBlocker.addEventListener('click', () => void resumeQueue())

elTabQueue.addEventListener('click', () => {
  elTabQueue.classList.add('active')
  elTabDownload.classList.remove('active')
  elViewQueue.classList.remove('hidden')
  elViewDownload.classList.add('hidden')
})
elTabDownload.addEventListener('click', () => {
  elTabDownload.classList.add('active')
  elTabQueue.classList.remove('active')
  elViewDownload.classList.remove('hidden')
  elViewQueue.classList.add('hidden')
})

elBtnPreloadRefs.addEventListener('click', () => {
  void preloadAllProjectReferences(false)
})
elBtnStartQueue.addEventListener('click', () => {
  if (queueState === 'paused' || queueState === 'blocked') {
    void resumeQueue()
  } else {
    void startQueue()
  }
})
elBtnPauseQueue.addEventListener('click', () => pauseQueue())
elBtnStopQueue.addEventListener('click', () => stopQueue())

elBtnToggleSelect.addEventListener('click', () => void toggleSelectionMode())
elBtnClearSelect.addEventListener('click', () => void clearSelections())
elBtnStartDownload4k.addEventListener('click', () => void runSequentialDownload4k())
elBtnStopDownload4k.addEventListener('click', () => stopDownload4k())
elBtnManualCapture.addEventListener('click', () => void toggleManualCapture())

chrome.runtime.onMessage.addListener((msg: ExtensionEventMessage) => {
  if (!msg || typeof msg !== 'object') return

  if (msg.type === 'FLOW_SELECTIONS_UPDATED') {
    selectedCards = msg.selections
    targetSceneNumber = msg.nextSceneNumber
    renderDownloadView()
    return
  }

  if (msg.type === 'DOWNLOAD_4K_COMPLETED') {
    localSceneStatus.set(msg.sceneNumber, { status: 'downloaded' })
    setFooter(`Salvo na raiz do projeto: ${msg.sceneNumber}.png ✓`)
    if (activeDownloadResolver) {
      activeDownloadResolver({ ok: true })
    } else if (manualCaptureActive && snapshot) {
      // No modo manual, avança automaticamente para o próximo número livre!
      targetSceneNumber = msg.sceneNumber + 1
      void sendBg({
        type: 'BG_ARM_4K_CAPTURE',
        projectId: snapshot.projectId,
        sceneNumber: targetSceneNumber,
        mode: 'manual',
      })
      elDownloadProgressMeta.textContent = `${msg.sceneNumber}.png salvo ✓ · Próximo download será ${targetSceneNumber}.png`
    }
    renderAll()
    return
  }

  if (msg.type === 'DOWNLOAD_4K_FAILED') {
    setFooter(`Erro no download 4K #${msg.sceneNumber}: ${msg.error}`)
    if (activeDownloadResolver) {
      activeDownloadResolver({ ok: false, error: msg.error })
    }
    renderDownloadView()
  }
})

// Boot do Side Panel
void (async () => {
  const res = await sendBg<{ ok: boolean; config?: AtlasBridgeConfig }>({ type: 'BG_GET_CONFIG' })
  if (res.ok && res.config) {
    config = res.config
    elInputPort.value = String(config.port)
    elInputToken.value = config.token
  }
  renderAll()
  connectAtlas()
  void runDiagnostic()

  // Heartbeat leve a cada 12s enquanto o Side Panel está aberto
  setInterval(() => {
    if (atlasConnected) void postAtlasStatus()
    if (manualCaptureActive) void sendBg({ type: 'BG_PING' })
  }, 12_000)
})()
