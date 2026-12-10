import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Maximize2, Pause, Play, Upload, Wand2, XCircle } from 'lucide-react'
import type { AiStudioIpcWorkspaceSnapshot } from '@shared/aiStudio/ipcTypes'
import { resolveRunBrollModel, resolveRunSceneImageModel } from '@shared/aiStudio/types'
import { STORYBOARD_CATEGORY_META } from '@shared/aiStudio/storyboardEngine'
import { useFlowAccountCapabilities } from '../../../lib/flowAccountCapabilitiesStore'
import { ImageZoomCompareModal, LocalImageThumb, toLocalAtlasMediaUrl } from '../AiStudioMediaPreview'
import { StudioButton, StudioCardGenerationProgressOverlay, StudioSegmentedControl } from './studioDesign'
import {
  fileBasename,
  resolveSceneCardProgress,
  resolveSceneFrameStatusUi,
  resolveSceneVideoStatusUi,
  type StudioSceneViewModel,
} from './studioDomain'
import { formatScoreTime } from './StudioScoreSheet'
import { SCORE_LANE_LABEL, laneForCategory, type ScoreSection } from './studioScore'
import { AmbientLight, AttentionLine, SectionTag, toneTextClass } from './studioScoreParts'

type StageMediaTab = 'frame' | 'video' | 'compare'

const NUMBER_PT = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 })
const FIELD = 'w-full rounded-lg border border-border bg-input text-body-sm text-text focus:border-accent'

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl bg-card p-4 shadow-card">
      <h3 className="text-body-sm font-semibold">{title}</h3>
      {children}
    </section>
  )
}

/**
 * A cena aberta: ocupa o lugar da prancha, com a folha ainda visível acima.
 * Esc volta para a prancha; ← e → percorrem as cenas do filtro atual.
 */
export function StudioSceneStage({
  snapshot,
  vm,
  section,
  position,
  total,
  busyKey,
  savingPrompts,
  defaultSurgicalEditOpen = false,
  onClose,
  onPrev,
  onNext,
  onPlayhead,
  onGenerateFrame,
  onSurgicalEditFrame,
  onGenerateVideo,
  onReview,
  onImportFrame,
  onSavePrompts,
}: {
  snapshot: AiStudioIpcWorkspaceSnapshot
  vm: StudioSceneViewModel
  section: ScoreSection | null
  /** Posição no filtro atual; -1 quando a cena aberta está fora dele. */
  position: number
  total: number
  busyKey: string | null
  savingPrompts: boolean
  defaultSurgicalEditOpen?: boolean
  onClose: () => void
  onPrev?: () => void
  onNext?: () => void
  onPlayhead: (timeSec: number | null) => void
  onGenerateFrame: (modelOverride?: string) => void
  onSurgicalEditFrame?: (instruction: string, referenceIds: string[]) => Promise<boolean>
  onGenerateVideo: (modelOverride?: string) => void
  onReview: (assetId: string, decision: 'approved' | 'rejected') => void
  onImportFrame: () => void
  onSavePrompts: (flowPrompt: string, videoPrompt: string) => void
}) {
  const activeSceneImageModel = resolveRunSceneImageModel(snapshot.run)
  const activeBrollModel = resolveRunBrollModel(snapshot.run)
  const { capabilities, imageModelsResponse } = useFlowAccountCapabilities({
    autoLoad: true,
    selectedImageModelId: activeSceneImageModel,
  })
  const availableImageModels = useMemo(
    () => imageModelsResponse.models.filter((m) => m.availableInFlow),
    [imageModelsResponse.models],
  )
  const availableVideoModels = useMemo(
    () => (capabilities?.videoModels ?? []).filter((m) => m.availableInAccount),
    [capabilities?.videoModels],
  )

  const isVeo = vm.videoEngine === 'flow_veo3'
  const savedVideoPrompt = (isVeo ? vm.scene.veoPrompt : vm.scene.ltxPrompt) || ''
  // O módulo monta este componente com key={sceneNumber}: trocar de cena recomeça mídia, modelo e prompts.
  const [mediaTab, setMediaTab] = useState<StageMediaTab>(
    vm.latestFrame && vm.latestVideo ? 'compare' : vm.latestVideo ? 'video' : 'frame',
  )
  const [flowPrompt, setFlowPrompt] = useState(vm.scene.flowPrompt || '')
  const [videoPrompt, setVideoPrompt] = useState(savedVideoPrompt)
  const [frameModel, setFrameModel] = useState('')
  const [brollModel, setBrollModel] = useState('')
  const [surgicalOpen, setSurgicalOpen] = useState(Boolean(defaultSurgicalEditOpen && vm.latestFrame))
  const [surgicalInstruction, setSurgicalInstruction] = useState('')
  const [surgicalRefIds, setSurgicalRefIds] = useState<string[]>([])
  const [zoomOpen, setZoomOpen] = useState(false)
  const [playing, setPlaying] = useState(false)
  const audioRef = useRef<HTMLAudioElement | null>(null)

  const toggleSurgicalRef = (refId: string) => {
    setSurgicalRefIds((prev) => {
      if (prev.includes(refId)) return prev.filter((id) => id !== refId)
      if (prev.length >= 2) return [prev[1]!, refId]
      return [...prev, refId]
    })
  }

  const submitSurgicalEdit = async () => {
    if (!onSurgicalEditFrame || surgicalInstruction.trim().length < 4) return
    const ok = await onSurgicalEditFrame(surgicalInstruction.trim(), surgicalRefIds)
    if (ok) {
      setSurgicalInstruction('')
      setSurgicalRefIds([])
      setSurgicalOpen(false)
    }
  }

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (zoomOpen || ev.defaultPrevented) return
      const tag = (ev.target as HTMLElement | null)?.tagName?.toLowerCase()
      const keepsArrows = tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'video'
      if (ev.key === 'Escape') {
        if (surgicalOpen) {
          setSurgicalOpen(false)
          return
        }
        onClose()
      } else if (!keepsArrows && ev.key === 'ArrowLeft' && onPrev) {
        ev.preventDefault()
        onPrev()
      } else if (!keepsArrows && ev.key === 'ArrowRight' && onNext) {
        ev.preventDefault()
        onNext()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [zoomOpen, surgicalOpen, onClose, onPrev, onNext])

  useEffect(() => () => onPlayhead(null), [onPlayhead])

  const audioPath = snapshot.track?.previewPath || snapshot.track?.originalPath || null

  function toggleSnippet() {
    const audio = audioRef.current
    if (!audio) return
    if (playing) {
      audio.pause()
      return
    }
    audio.currentTime = Math.max(0, vm.scene.genStartSec)
    void audio.play().catch(() => setPlaying(false))
  }

  const frameBatch = snapshot.sceneFrameBatch ?? null
  const frameBatchRunning = frameBatch?.status === 'running'
  const batchItem = frameBatch?.items?.[String(vm.sceneNumber)] ?? null
  const frameUi = resolveSceneFrameStatusUi(
    vm,
    batchItem,
    frameBatchRunning && frameBatch?.currentSceneNumber === vm.sceneNumber,
  )
  const videoUi = resolveSceneVideoStatusUi(
    vm,
    batchItem,
    frameBatch ? frameBatch.autoChainBrollVideos !== false : true,
  )
  const progress = resolveSceneCardProgress(vm, frameBatch)
  const eligibility = vm.frameEligibility
  const frameApproved = vm.latestFrame?.approvalStatus === 'approved'

  const videoDisabled =
    frameBatchRunning ||
    (vm.videoEngine === 'comfy_ltx25' && !eligibility.allowed) ||
    (isVeo && (vm.frameStatus !== 'approved' || !eligibility.allowed))
  const videoDisabledReason = !videoDisabled
    ? null
    : frameBatchRunning
      ? 'Aguarde ou pause o lote automático em andamento.'
      : isVeo
        ? 'Aprove o frame inicial desta cena B-roll antes de gerar o vídeo no Veo.'
        : eligibility.reason || 'Frame inicial precisa ser aprovado no QC'

  const framePath = vm.latestFrame?.localPath ?? null
  const videoPath = vm.latestVideo?.localPath ?? null
  const frameView = framePath ? (
    <LocalImageThumb
      key={`${vm.latestFrame!.id}-${vm.latestFrame!.sha256}`}
      filePath={framePath}
      alt={`Frame da cena ${vm.sceneId}`}
      thumbWidth={1080}
      className="h-full w-full cursor-zoom-in object-contain"
      onClick={() => setZoomOpen(true)}
    />
  ) : (
    <div className="flex h-full items-center justify-center text-body-sm text-muted">
      {progress ? null : 'Esta cena ainda não tem frame'}
    </div>
  )
  const videoView = videoPath ? (
    <video
      src={toLocalAtlasMediaUrl(videoPath)}
      controls
      preload="metadata"
      className="h-full w-full object-contain"
    />
  ) : (
    <div className="flex h-full items-center justify-center text-body-sm text-muted">
      Esta cena ainda não tem vídeo
    </div>
  )
  const overlay =
    progress && (mediaTab !== 'video' || progress.mediaKind === 'video') ? (
      <StudioCardGenerationProgressOverlay
        label={progress.label}
        sublabel={progress.sublabel}
        percent={progress.percent}
        tone={progress.tone}
        hasMediaBehind={Boolean(mediaTab === 'video' ? videoPath : framePath)}
      />
    ) : null

  const promptsChanged = flowPrompt !== (vm.scene.flowPrompt || '') || videoPrompt !== savedVideoPrompt
  const direction: Array<[string, string]> = [
    ['Enquadramento', vm.framing],
    ['Ângulo e lente', `${vm.cameraAngle}, ${vm.focalLength}`],
    ['Movimento de câmera', vm.cameraMotion],
    ['Iluminação', vm.lighting || 'Padrão da Bíblia Visual'],
  ]
  if (vm.bodyMotion) direction.push(['Performance corporal', vm.bodyMotion])
  if (vm.emotionalExpression) direction.push(['Expressão emocional', vm.emotionalExpression])

  return (
    <section data-testid="scene-inspector-drawer" aria-label={`Cena ${vm.sceneId}`} className="relative isolate">
      <AmbientLight path={framePath} className="-inset-x-24 -top-40 h-[60rem] max-h-full" />
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
        <StudioButton variant="ghost" size="xs" className="-ml-2.5" title="Voltar às cenas (Esc)" onClick={onClose}>
          <ArrowLeft className="h-4 w-4" />
          Todas as cenas
        </StudioButton>
        <h2 className="font-display text-title leading-none">{vm.sceneId}</h2>
        {section ? <SectionTag section={section} /> : <span className="text-body-sm">{vm.musicalSection}</span>}
        <span className="text-body-sm text-muted">{SCORE_LANE_LABEL[laneForCategory(vm.category)]}</span>
        <span className="text-body-sm tabular-nums text-muted">
          {formatScoreTime(vm.scene.editStartSec)} a {formatScoreTime(vm.scene.editEndSec)},{' '}
          {NUMBER_PT.format(vm.editDurationSec)} s
        </span>
        <div className="ml-auto flex items-center gap-1">
          <StudioButton variant="ghost" size="xs" disabled={!onPrev} title="Cena anterior (←)" onClick={onPrev}>
            <ChevronLeft className="h-4 w-4" />
            Anterior
          </StudioButton>
          {position >= 0 ? (
            <span className="px-1 text-body-sm tabular-nums text-muted">
              {position + 1} de {total}
            </span>
          ) : null}
          <StudioButton variant="ghost" size="xs" disabled={!onNext} title="Próxima cena (→)" onClick={onNext}>
            Próxima
            <ChevronRight className="h-4 w-4" />
          </StudioButton>
        </div>
      </header>

      <div className="grid gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,1fr)_20rem] 2xl:grid-cols-[minmax(0,1fr)_25rem]">
        {/* Monitor e julgamento */}
        <div className="min-w-0">
          {mediaTab === 'compare' ? (
            <div className="relative grid grid-cols-2 gap-1 overflow-hidden rounded-2xl">
              <div className="aspect-video min-w-0 bg-night">{frameView}</div>
              <div className="aspect-video min-w-0 bg-night">{videoView}</div>
              {overlay}
            </div>
          ) : (
            <div className="relative aspect-video max-h-[68vh] w-full overflow-hidden rounded-2xl bg-night shadow-modal">
              {mediaTab === 'video' ? videoView : frameView}
              {overlay}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-3">
            <StudioSegmentedControl
              size="xs"
              value={mediaTab}
              onChange={setMediaTab}
              options={[
                { value: 'frame', label: 'Frame' },
                { value: 'video', label: 'Vídeo' },
                { value: 'compare', label: 'Lado a lado' },
              ]}
            />
            {framePath ? (
              <StudioButton variant="ghost" size="xs" onClick={() => setZoomOpen(true)}>
                <Maximize2 className="h-3.5 w-3.5" />
                Tela cheia
              </StudioButton>
            ) : null}
            {vm.latestFrame ? (
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <span className="mr-1 text-body-sm tabular-nums text-muted">
                  Frame v{vm.latestFrame.version}, {vm.latestFrame.modelUsed || 'Google Flow'}
                  {vm.latestFrame.width && vm.latestFrame.height ? (
                    <>
                      {' · '}
                      {vm.latestFrame.width}×{vm.latestFrame.height}
                      {Math.max(vm.latestFrame.width, vm.latestFrame.height) >= 3000 ? (
                        <span className="ml-1 font-semibold text-success">4K</span>
                      ) : null}
                    </>
                  ) : null}
                </span>
                <StudioButton
                  variant="subtle"
                  size="xs"
                  loading={busyKey === `review-${vm.latestFrame.id}`}
                  disabled={vm.latestFrame.approvalStatus === 'rejected'}
                  onClick={() => onReview(vm.latestFrame!.id, 'rejected')}
                >
                  <XCircle className="h-3.5 w-3.5" />
                  Rejeitar
                </StudioButton>
                <StudioButton
                  variant={frameApproved ? 'subtle' : 'primary'}
                  size="xs"
                  loading={busyKey === `review-${vm.latestFrame.id}`}
                  disabled={frameApproved}
                  onClick={() => onReview(vm.latestFrame!.id, 'approved')}
                >
                  <Check className="h-3.5 w-3.5" />
                  {frameApproved ? 'Aprovado' : 'Aprovar'}
                </StudioButton>
              </div>
            ) : null}
          </div>

          <div className="flex items-start justify-between gap-6 py-7">
            {vm.lyricExcerpt.trim() ? (
              <p className="max-w-[46ch] whitespace-pre-line text-[22px] font-medium leading-[1.3] tracking-[-0.01em]">
                {vm.lyricExcerpt.trim()}
              </p>
            ) : (
              <p className="text-body-lg text-muted-2">Sem voz neste trecho</p>
            )}
            {audioPath ? (
              <>
                <audio
                  ref={audioRef}
                  src={toLocalAtlasMediaUrl(audioPath)}
                  preload="metadata"
                  onPlay={() => setPlaying(true)}
                  onPause={() => {
                    setPlaying(false)
                    onPlayhead(null)
                  }}
                  onEnded={() => setPlaying(false)}
                  onTimeUpdate={(e) => {
                    const audio = e.currentTarget
                    if (audio.paused) return
                    if (audio.currentTime >= vm.scene.genEndSec) audio.pause()
                    else onPlayhead(audio.currentTime)
                  }}
                />
                <StudioButton
                  variant="secondary"
                  size="sm"
                  title={`${formatScoreTime(vm.scene.genStartSec)} a ${formatScoreTime(vm.scene.genEndSec)}, ${NUMBER_PT.format(vm.genDurationSec)} s`}
                  onClick={toggleSnippet}
                >
                  {playing ? <Pause className="h-3.5 w-3.5 fill-current" /> : <Play className="h-3.5 w-3.5 fill-current" />}
                  {playing ? 'Parar' : 'Ouvir o trecho'}
                </StudioButton>
              </>
            ) : null}
          </div>

          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-2xl bg-card p-4 text-body-sm shadow-card xl:grid-cols-4">
            {direction.map(([term, value]) => (
              <div key={term} className="min-w-0">
                <dt className="text-xs text-muted-2">{term}</dt>
                <dd className="leading-snug">{value}</dd>
              </div>
            ))}
          </dl>

          <div className="mt-8 grid gap-x-6 gap-y-4 border-t border-border-strong pt-2.5 xl:grid-cols-2">
            <label className="block">
              <span className="text-body-sm font-semibold">
                Prompt do frame <span className="font-normal text-muted">Google Flow</span>
              </span>
              <textarea
                rows={6}
                value={flowPrompt}
                onChange={(e) => setFlowPrompt(e.target.value)}
                className={`${FIELD} mt-2 p-3 leading-relaxed`}
              />
            </label>
            <label className="block">
              <span className="text-body-sm font-semibold">
                Prompt do vídeo <span className="font-normal text-muted">{isVeo ? 'Veo 3' : 'ComfyUI LTX-2.3'}</span>
              </span>
              <textarea
                rows={6}
                value={videoPrompt}
                onChange={(e) => setVideoPrompt(e.target.value)}
                className={`${FIELD} mt-2 p-3 leading-relaxed`}
              />
            </label>
            <div className="flex items-center gap-3 xl:col-span-2">
              <StudioButton
                variant="secondary"
                size="sm"
                loading={savingPrompts}
                onClick={() => onSavePrompts(flowPrompt, videoPrompt)}
              >
                Salvar prompts
              </StudioButton>
              {promptsChanged ? <span className="text-body-sm text-caution">Há alterações não salvas</span> : null}
            </div>
          </div>
        </div>

        {/* Situação, geração e fontes */}
        <aside className="flex min-w-0 flex-col gap-6">
          <section>
            <h3 className={`text-body-lg font-semibold ${frameUi.tone === 'danger' ? 'text-danger' : ''}`}>
              {frameUi.label}
            </h3>
            {videoUi ? (
              <p className={`text-body-sm ${toneTextClass(videoUi.tone)}`}>{videoUi.bannerText || videoUi.label}</p>
            ) : null}
            {vm.latestFrame ? (
              <div className="mt-2 text-body-sm leading-relaxed text-muted">
                <p className={eligibility.allowed ? 'text-text' : 'text-danger'}>
                  {eligibility.allowed
                    ? 'Controle de qualidade liberado para produção de vídeo.'
                    : 'Bloqueado pelo controle de qualidade visual.'}
                </p>
                {eligibility.reason || eligibility.qcSummary ? <p>{eligibility.reason || eligibility.qcSummary}</p> : null}
                {eligibility.qcReasons.length > 0 ? (
                  <ul className="mt-1 list-disc pl-4 text-text marker:text-danger">
                    {eligibility.qcReasons.map((reason, i) => (
                      <li key={i}>{reason}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
            {(() => {
              // BUG-P08-17: Nunca exibir um `lastFailedJob` antigo (ex.: v3) quando o frame exibido
              // já é mais recente (ex.: v6) ou quando o controle de qualidade já foi aprovado.
              const failedJob = vm.lastFailedJob
              if (!failedJob?.errorMessage || eligibility.allowed) return null
              const frameTs = vm.latestFrame?.updatedAt || vm.latestFrame?.createdAt || ''
              const jobTs = failedJob.updatedAt || failedJob.createdAt || ''
              if (vm.latestFrame && frameTs && jobTs && jobTs < frameTs && (eligibility.qcSummary || eligibility.qcReasons.length > 0)) {
                return null
              }
              return (
                <div className="mt-3 border-b border-border">
                  <AttentionLine tone="danger">Último erro registrado: {failedJob.errorMessage}</AttentionLine>
                </div>
              )
            })()}
          </section>

          <Block title="Gerar">
            <label className="mt-2 block text-xs text-muted">
              Modelo Google Flow para este frame
              <select
                data-testid="scene-frame-regen-model-override"
                value={frameModel}
                onChange={(e) => setFrameModel(e.target.value)}
                className={`${FIELD} mt-1 h-9 px-2`}
              >
                <option value="">Padrão das cenas ({activeSceneImageModel || 'Nano Banana Pro'})</option>
                {availableImageModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                    {m.pricingStatus === 'confirmed_free'
                      ? ' — Gratuito'
                      : m.credits != null
                        ? ` — ${m.credits} créd.`
                        : ''}
                  </option>
                ))}
              </select>
            </label>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <StudioButton
                variant="secondary"
                size="sm"
                loading={busyKey === `frame-${vm.sceneNumber}`}
                onClick={() => onGenerateFrame(frameModel || undefined)}
              >
                {vm.latestFrame ? 'Regenerar frame' : 'Gerar frame'}
              </StudioButton>
              <StudioButton
                variant="subtle"
                size="sm"
                loading={busyKey === `import-${vm.sceneNumber}`}
                onClick={onImportFrame}
              >
                <Upload className="h-3.5 w-3.5" />
                Importar frame
              </StudioButton>
            </div>

            {vm.latestFrame && onSurgicalEditFrame ? (
              <div className="mt-3 border-t border-border pt-3">
                <StudioButton
                  variant="ghost"
                  size="sm"
                  className="w-full justify-start"
                  aria-expanded={surgicalOpen}
                  data-testid="scene-frame-surgical-edit-toggle"
                  onClick={() => setSurgicalOpen((open) => !open)}
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  {surgicalOpen ? 'Fechar ajuste cirúrgico' : 'Ajuste cirúrgico no Flow'}
                </StudioButton>
                {surgicalOpen ? (
                  <div className="mt-2.5 space-y-2.5" data-testid="scene-frame-surgical-edit-panel">
                    <label className="block text-xs text-muted">
                      O que corrigir nesta imagem (preserva enquadramento e luz · 0 créd.)
                      <textarea
                        rows={3}
                        data-testid="scene-frame-surgical-edit-input"
                        value={surgicalInstruction}
                        onChange={(e) => setSurgicalInstruction(e.target.value)}
                        placeholder="Ex.: remover objeto extra ao fundo; ajustar a posição da mão no microfone"
                        className={`${FIELD} mt-1 resize-y px-2.5 py-2`}
                      />
                    </label>
                    {vm.referenceIds.length > 0 ? (
                      <div>
                        <p className="text-xs text-muted">
                          Referências oficiais opcionais ({surgicalRefIds.length}/2)
                        </p>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {vm.referenceIds.map((refId, idx) => {
                            const selected = surgicalRefIds.includes(refId)
                            const label = vm.referenceLabels[idx] || refId
                            return (
                              <button
                                key={refId}
                                type="button"
                                aria-pressed={selected}
                                onClick={() => toggleSurgicalRef(refId)}
                                className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${
                                  selected
                                    ? 'border-accent bg-accent-subtle text-text'
                                    : 'border-border bg-input text-muted hover:border-border-strong hover:text-text'
                                }`}
                              >
                                {label}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    ) : null}
                    <div className="flex items-center gap-2">
                      <StudioButton
                        variant="primary"
                        size="sm"
                        className="flex-1"
                        data-testid="scene-frame-surgical-edit-submit"
                        loading={busyKey === `surgical-${vm.sceneNumber}`}
                        disabled={surgicalInstruction.trim().length < 4}
                        onClick={() => void submitSurgicalEdit()}
                      >
                        Aplicar ajuste (v{vm.latestFrame.version + 1})
                      </StudioButton>
                      <StudioButton
                        variant="ghost"
                        size="sm"
                        disabled={busyKey === `surgical-${vm.sceneNumber}`}
                        onClick={() => setSurgicalOpen(false)}
                      >
                        Cancelar
                      </StudioButton>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}

            {isVeo ? (
              <label className="mt-5 block text-xs text-muted">
                Modelo Google Flow para este vídeo B-roll
                <select
                  data-testid="scene-broll-regen-model-override"
                  value={brollModel}
                  onChange={(e) => setBrollModel(e.target.value)}
                  className={`${FIELD} mt-1 h-9 px-2`}
                >
                  <option value="">Padrão B-roll ({activeBrollModel || 'Automático da conta'})</option>
                  {availableVideoModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                      {m.isLowerPriority ? ' · Lower Priority' : ''}
                      {m.pricingStatus === 'confirmed_free'
                        ? ' — Gratuito'
                        : m.minCredits != null
                          ? ` — ${m.minCredits} créd.`
                          : ''}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p className="mt-5 text-xs text-muted">
                {STORYBOARD_CATEGORY_META[vm.category].engineLabel}. GPU e RunPod ficam nas configurações da produção.
              </p>
            )}
            <StudioButton
              variant={videoDisabled || !frameApproved || vm.videoStatus === 'approved' ? 'secondary' : 'primary'}
              size="sm"
              className="mt-2 w-full"
              loading={busyKey === `video-${vm.sceneNumber}`}
              disabled={videoDisabled}
              title={videoDisabledReason ?? undefined}
              onClick={() => onGenerateVideo(isVeo ? brollModel || undefined : undefined)}
            >
              {isVeo ? 'Gerar B-roll (Veo)' : 'Animar (LTX-2.3)'}
            </StudioButton>
            {videoDisabledReason ? <p className="mt-1.5 text-xs text-muted">{videoDisabledReason}</p> : null}
          </Block>

          <Block title={`Referências vinculadas (${vm.referenceIds.length})`}>
            <ul className="mt-1.5 text-body-sm text-muted">
              {vm.referenceLabels.map((label, i) => (
                <li key={i} className="border-b border-border py-1.5 last:border-b-0">
                  {label}
                </li>
              ))}
            </ul>
            {vm.frameAudits.length > 0 ? (
              <details className="mt-1 text-xs text-muted">
                <summary className="w-fit cursor-pointer select-none font-medium hover:text-text">
                  Último envio auditado ao Google Flow ({vm.frameAudits[0]!.referencesSent.length} ingredientes)
                </summary>
                <ul className="mt-1.5">
                  {vm.frameAudits[0]!.referencesSent.map((r, i) => (
                    <li key={i} className="truncate py-0.5">
                      <span className="text-text">{r.alias || 'ingrediente'}</span>{' '}
                      {r.fileName || fileBasename(r.originalPath)}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </Block>

          {vm.qcCriteria.length > 0 ? (
            <Block title="O que o controle de qualidade confere">
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-body-sm leading-snug text-muted">
                {vm.qcCriteria.map((criterion, i) => (
                  <li key={i}>{criterion}</li>
                ))}
              </ul>
            </Block>
          ) : null}
        </aside>
      </div>

      <ImageZoomCompareModal
        open={zoomOpen}
        title={`Cena ${vm.sceneId}, frame inicial`}
        primaryPath={framePath}
        onClose={() => setZoomOpen(false)}
      />
    </section>
  )
}
