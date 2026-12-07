import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Pause, Play } from 'lucide-react'
import type {
  AiStudioIpcProvidersHealth,
  AiStudioIpcWorkspaceSnapshot,
} from '@shared/aiStudio/ipcTypes'
import {
  formatAiStudioDirectorProviderLabel,
  formatBrollResolutionStrategyLabel,
  formatLipsyncCutDurationSummary,
  normalizeBrollResolutionStrategy,
  resolveEffectiveStageDirector,
} from '@shared/aiStudio/productionDirectorConfig'
import { StudioButton } from './studioDesign'
import {
  buildSceneViewModels,
  computeProductionProgress,
  formatCredits,
  formatDurationHuman,
  formatLtxPresetShortLabel,
  formatUsd,
  pickProductionThumbnailPath,
  requiresManualBillingConfirmation,
  translateFinalizationMode,
  translateLiveActivity,
  type StudioModuleId,
} from './studioDomain'
import { StudioResourceMonitor } from './StudioResourceMonitor'
import { LocalImageThumb, toLocalAtlasMediaUrl } from '../AiStudioMediaPreview'
import { StudioScoreSheet, formatScoreTime } from './StudioScoreSheet'
import { AmbientLight, AttentionLine, ProgressRail, SectionTag, SheetLegend } from './studioScoreParts'
import { useScoreWaveform } from './useScoreWaveform'
import {
  SCORE_LANE_LABEL,
  buildStudioScore,
  pickInitialSceneId,
  sceneAtTime,
  type ScoreScene,
} from './studioScore'

const NUMBER_PT = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 })

/** O palco: o frame do ponto da música em que a pessoa está, com a letra por cima e o controle de tocar. */
function ClipStage({
  scene,
  coverPath,
  lyric,
  atSec,
  durationSec,
  playing,
  canPlay,
  onTogglePlay,
}: {
  scene: ScoreScene | null
  coverPath: string | null
  lyric: string | null
  atSec: number
  durationSec: number
  playing: boolean
  canPlay: boolean
  onTogglePlay: () => void
}) {
  // Cena sem imagem mostra a capa da produção, escurecida e identificada, para não passar por frame da cena.
  const imagePath = scene?.imagePath ?? coverPath
  const showingCover = Boolean(scene && !scene.imagePath && coverPath)
  return (
    <section
      aria-label={scene ? `Prévia do clipe, cena ${scene.code}` : 'Prévia do clipe'}
      className="group relative aspect-video w-full overflow-hidden rounded-2xl bg-night shadow-modal"
    >
      {imagePath ? (
        <LocalImageThumb
          key={imagePath}
          filePath={imagePath}
          alt={scene && !showingCover ? `Frame da cena ${scene.code}` : ''}
          thumbWidth={1280}
          className={`h-full w-full object-cover ${showingCover ? 'opacity-55' : ''}`}
        />
      ) : (
        <div className="flex h-full items-center justify-center bg-card pb-16 text-body text-muted">
          {scene ? 'Esta cena ainda não tem imagem' : 'A primeira imagem do clipe aparece aqui'}
        </div>
      )}

      <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-3/5 bg-linear-to-t from-night/95 via-night/55 to-transparent" />

      {scene ? (
        <div className="absolute left-4 top-4 flex items-center gap-2">
          <span className="rounded-md bg-night/80 px-2 text-[13px] font-bold leading-6">{scene.code}</span>
          {scene.section ? <SectionTag section={scene.section} /> : null}
          {showingCover ? (
            <span className="rounded-md bg-night/80 px-2 text-[13px] leading-6">Capa da produção. Esta cena ainda não tem imagem.</span>
          ) : null}
        </div>
      ) : null}

      <div className="absolute inset-x-0 bottom-0 flex items-end gap-4 p-5">
        <button
          type="button"
          disabled={!canPlay}
          onClick={onTogglePlay}
          aria-label={playing ? 'Parar a prévia' : 'Tocar a prévia com a música'}
          title={canPlay ? undefined : 'Esta produção ainda não tem áudio'}
          className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-accent text-on-accent transition-transform duration-150 hover:scale-105 hover:bg-accent-hover disabled:cursor-not-allowed disabled:bg-elevated disabled:text-disabled"
        >
          {playing ? <Pause className="h-6 w-6 fill-current" /> : <Play className="ml-0.5 h-6 w-6 fill-current" />}
        </button>
        <p className="line-clamp-2 min-w-0 flex-1 whitespace-pre-line text-[21px] font-semibold leading-[1.28] tracking-[-0.015em] text-balance [text-shadow:0_1px_12px_rgb(0_0_0/0.8)] 2xl:text-[26px]">
          {lyric}
        </p>
        {durationSec > 0 ? (
          <span className="shrink-0 rounded-md bg-night/80 px-2 text-[13px] font-semibold leading-6 tabular-nums">
            {formatScoreTime(atSec)} / {formatScoreTime(durationSec)}
          </span>
        ) : null}
      </div>
    </section>
  )
}

/** Uma linha sobre a cena em foco: situação, direção de câmera e o caminho até ela. */
function SceneFacts({ scene, onOpenStoryboard }: { scene: ScoreScene; onOpenStoryboard: () => void }) {
  const { vm } = scene
  const problem =
    scene.state === 'atencao'
      ? vm.frameEligibility.qcSummary || vm.lastFailedJob?.errorMessage || vm.frameEligibility.reason
      : null
  const status =
    scene.state === 'pronta'
      ? 'Em vídeo, aprovada'
      : scene.state === 'gerando'
        ? `${vm.activeJob?.stageLabel || 'Gerando'}, ${Math.round(vm.activeJob?.progressPercent ?? 0)}%`
        : scene.state === 'atencao'
          ? 'Reprovada, precisa de revisão'
          : scene.state === 'planejada'
            ? 'Planejada, sem imagem'
            : vm.frameStatus === 'approved'
              ? 'Frame aprovado, falta o vídeo'
              : 'Frame aguardando avaliação'
  return (
    <section
      aria-label={`Cena ${scene.code}`}
      className="mt-3 flex flex-wrap items-center gap-x-8 gap-y-3 rounded-2xl bg-card px-5 py-3.5 text-body-sm shadow-card"
    >
      <div className="min-w-[12rem] flex-1">
        <p className="font-semibold">
          {scene.code}, {SCORE_LANE_LABEL[scene.lane].toLowerCase()}{' '}
          <span className="font-normal tabular-nums text-muted">
            {formatScoreTime(scene.startSec)} a {formatScoreTime(scene.endSec)}, {NUMBER_PT.format(scene.endSec - scene.startSec)} s
          </span>
        </p>
        <p className={scene.state === 'atencao' ? 'text-danger' : scene.state === 'pronta' ? 'text-success' : 'text-muted'}>
          {status}
          {problem ? <span className="text-text">. {problem}</span> : null}
        </p>
      </div>
      <dl className="flex flex-wrap gap-x-7 gap-y-2">
        {[
          ['Plano', vm.framing],
          ['Lente', vm.focalLength],
          ['Câmera', vm.cameraMotion],
          ['Luz', vm.lighting || '—'],
        ].map(([term, value]) => (
          <div key={term} className="max-w-[13rem]">
            <dt className="text-xs text-muted-2">{term}</dt>
            <dd className="truncate" title={value}>{value}</dd>
          </div>
        ))}
      </dl>
      <StudioButton variant="secondary" size="sm" onClick={onOpenStoryboard}>
        Abrir no Storyboard
      </StudioButton>
    </section>
  )
}

export function StudioOverviewModule({
  snapshot,
  providersHealth,
  onNavigateModule,
  onRefreshProviders,
  refreshingProviders = false,
}: {
  snapshot: AiStudioIpcWorkspaceSnapshot
  providersHealth: AiStudioIpcProvidersHealth | null
  onNavigateModule: (moduleId: StudioModuleId) => void
  onSnapshotChange?: (next: AiStudioIpcWorkspaceSnapshot) => void
  onNotify?: (msg: string, tone?: 'ok' | 'error') => void
  onRefreshProviders: () => void
  refreshingProviders?: boolean
}) {
  const progress = computeProductionProgress(snapshot)
  const live = translateLiveActivity(snapshot)
  const sceneVms = useMemo(() => buildSceneViewModels(snapshot), [snapshot])

  const rejectedFrames = sceneVms.filter((s) => s.frameStatus === 'rejected')
  const rejectedVideos = sceneVms.filter((s) => s.videoStatus === 'rejected')
  const failedJobs = snapshot.asyncJobs.filter((j) => j.status === 'failed').slice(0, 4)
  const uncertainCount = useMemo(
    () => snapshot.costLedger.filter(requiresManualBillingConfirmation).length,
    [snapshot.costLedger],
  )
  const isConceptsActivelyProcessing = Boolean(
    snapshot.activeOperations?.some((op) => op.kind === 'creative_concepts' && op.status === 'running'),
  )
  const visibleRunError = isConceptsActivelyProcessing ? null : snapshot.run.errorMessage
  const isAutonomousMode =
    snapshot.run.autonomyLevel === 'autonomous_bounded' ||
    snapshot.finalizationMode === 'auto_export' ||
    snapshot.run.productionConfig?.finalizationMode === 'auto_export'
  const isHardManualBlockerError = Boolean(
    visibleRunError &&
      /auth|login|sess[aã]o|credencial|api[\s_-]?key|saldo|cr[eé]dit|balance|quota|storage|disco|disk|or[cç]amento|budget/i.test(
        visibleRunError,
      ),
  )
  const isActivelyAutoRecovering = Boolean(
    isAutonomousMode &&
      snapshot.run.productionState !== 'paused' &&
      snapshot.run.status !== 'cancelled' &&
      snapshot.run.productionState !== 'exported' &&
      !isHardManualBlockerError &&
      (live.isActive ||
        snapshot.sceneFrameBatch?.status === 'running' ||
        snapshot.comfySceneBatch?.status === 'running' ||
        snapshot.comfySceneBatch?.status === 'queued' ||
        snapshot.asyncJobs.some(
          (j) =>
            j.status === 'queued' ||
            j.status === 'submitted' ||
            j.status === 'running' ||
            j.status === 'polling',
        )),
  )
  // Nunca exibir simultaneamente "recuperando automaticamente" e "aguardando intervenção" para falhas recuperáveis.
  const needsHumanAttention = isActivelyAutoRecovering
    ? uncertainCount > 0 || isHardManualBlockerError
    : rejectedFrames.length > 0 ||
      rejectedVideos.length > 0 ||
      failedJobs.length > 0 ||
      uncertainCount > 0 ||
      Boolean(visibleRunError)

  const creditsConsumed = snapshot.consumptionSummary?.flowCreditsConsumed ?? 0
  // O número principal é o confirmado pelo controle de custo real; o registrado aparece quando os dois diferem.
  const creditsConfirmed = snapshot.consumptionSummary?.flowCreditsConfirmedAtlas ?? creditsConsumed
  const runpodUsd = snapshot.consumptionSummary?.runpodUsdConsumed ?? 0
  const gpuSeconds = snapshot.consumptionSummary?.gpuSecondsTotal ?? 0
  const effectiveDirector = resolveEffectiveStageDirector(snapshot.run.productionConfig, 'creative_direction')
  const brollStrategy = normalizeBrollResolutionStrategy(
    snapshot.run.productionConfig?.brollResolutionStrategy,
    'editor_ai',
  )

  // ---------- Partitura ----------
  const score = useMemo(() => buildStudioScore(snapshot, sceneVms), [snapshot, sceneVms])
  const audioPath = snapshot.track?.audioAvailable === false
    ? null
    : snapshot.track?.previewPath || snapshot.track?.originalPath || null
  const { peaks, status: waveStatus } = useScoreWaveform(audioPath)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [playheadSec, setPlayheadSec] = useState<number | null>(null)
  const [hoverSec, setHoverSec] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)

  const selectedScene =
    score.scenes.find((s) => s.id === selectedId) ??
    score.scenes.find((s) => s.id === pickInitialSceneId(score)) ??
    null
  const readingSec = hoverSec ?? (playing ? playheadSec : null)
  const readingScene = (readingSec != null ? sceneAtTime(score, readingSec) : null) ?? selectedScene
  const readingLine =
    readingSec != null
      ? (score.lines.find((l) => readingSec >= l.start && readingSec < l.end)?.text ?? null)
      : null

  const seek = useCallback((timeSec: number) => {
    setPlayheadSec(timeSec)
    if (audioRef.current) audioRef.current.currentTime = timeSec
  }, [])

  const selectScene = useCallback(
    (sceneId: string) => {
      setSelectedId(sceneId)
      const scene = score.scenes.find((s) => s.id === sceneId)
      if (scene) seek(scene.startSec)
    },
    [score.scenes, seek],
  )

  const togglePlay = useCallback(() => {
    const audio = audioRef.current
    if (!audio) return
    if (!audio.paused) {
      audio.pause()
      return
    }
    audio.currentTime = playheadSec ?? selectedScene?.startSec ?? 0
    void audio.play().catch(() => setPlaying(false))
  }, [playheadSec, selectedScene?.startSec])

  useEffect(() => {
    if (!playing) return
    let raf = 0
    const tick = () => {
      const now = audioRef.current?.currentTime
      // ~20 atualizações por segundo bastam para a agulha e poupam a máquina durante uma geração local.
      if (now != null) setPlayheadSec((prev) => (prev != null && Math.abs(now - prev) < 0.05 ? prev : now))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing])

  // Ao parar, a seleção acompanha o ponto da música em que a pessoa ficou.
  const handlePause = useCallback(() => {
    setPlaying(false)
    const at = audioRef.current?.currentTime
    const scene = at != null ? sceneAtTime(score, at) : null
    if (scene) setSelectedId(scene.id)
  }, [score])

  const showAutoRecovery =
    isActivelyAutoRecovering && (rejectedFrames.length > 0 || rejectedVideos.length > 0) && !needsHumanAttention
  const conceptsFailed =
    snapshot.run.lastCheckpointStep === 'music_analysis_ok_concepts_failed' ||
    snapshot.run.lastCheckpointStep === 'concepts_incomplete'

  const coverPath = useMemo(() => pickProductionThumbnailPath(snapshot), [snapshot])
  const stageImage = readingScene?.imagePath ?? coverPath

  return (
    <div className="relative isolate flex flex-col">
      <AmbientLight path={stageImage} className="-inset-x-24 -top-64 h-[62rem]" />
      {audioPath ? (
        <audio
          ref={audioRef}
          src={toLocalAtlasMediaUrl(audioPath)}
          preload="metadata"
          onPlay={() => setPlaying(true)}
          onPause={handlePause}
          onEnded={handlePause}
        />
      ) : null}

      {/* O palco e o próximo gesto. A luz do frame em cena ilumina o resto da tela. */}
      <div className="grid items-center gap-x-9 gap-y-6 xl:grid-cols-[minmax(0,1.72fr)_minmax(19rem,1fr)]">
        <ClipStage
          scene={readingScene}
          coverPath={coverPath}
          lyric={readingLine ?? (readingSec == null ? readingScene?.vm.lyricExcerpt.trim() || null : null)}
          atSec={readingSec ?? playheadSec ?? readingScene?.startSec ?? 0}
          durationSec={score.durationSec}
          playing={playing}
          canPlay={Boolean(audioPath)}
          onTogglePlay={togglePlay}
        />

        <header className="flex min-w-0 flex-col">
          <h2 className="font-display text-balance text-[30px] leading-[1.08] 2xl:text-[38px]">{live.headline.replace(/\.$/, '')}</h2>
          <p className="mt-3 text-body-lg leading-relaxed text-muted">
            {live.detail.replace(/[.\s]+$/, '')}.
            {snapshot.nextStepLabel ? (
              <>
                {' '}
                Depois: <span className="text-text">{snapshot.nextStepLabel}</span>.
              </>
            ) : null}
          </p>
          <div className="mt-6">
            <StudioButton variant="primary" size="md" onClick={() => onNavigateModule(live.targetModule)}>
              {live.nextActionLabel}
              <ArrowRight className="h-4 w-4" />
            </StudioButton>
          </div>
          <div className="mt-8">
            <div className="flex items-baseline justify-between gap-4">
              <span className="font-display text-[44px] leading-none tabular-nums">{progress.overallPercent}%</span>
              <span className="text-right text-body-sm tabular-nums text-muted">
                {score.scenes.length > 0 ? (
                  <>
                    <strong className="font-semibold text-text">{formatScoreTime(score.readySec)}</strong> de{' '}
                    {formatScoreTime(score.durationSec)} já em vídeo
                  </>
                ) : (
                  'do clipe pronto'
                )}
              </span>
            </div>
            <ProgressRail done={progress.overallPercent} total={100} label="Progresso do clipe" className="mt-3" />
          </div>
        </header>
      </div>

      {/* Só aparece quando alguém precisa agir (ou para dizer que ninguém precisa) */}
      {showAutoRecovery || needsHumanAttention ? (
        <div className="mt-6 flex flex-col gap-2" role="status">
          {showAutoRecovery ? (
            <AttentionLine tone="neutral">
              O Atlas está corrigindo sozinho{' '}
              {[...rejectedFrames, ...rejectedVideos].map((s) => s.sceneId).join(', ')}. Nenhuma ação sua é necessária.
            </AttentionLine>
          ) : null}
          {needsHumanAttention && visibleRunError ? (
            <AttentionLine
              tone="danger"
              action={conceptsFailed ? 'Ir para Direção Criativa' : 'Ver fila'}
              onAction={() => onNavigateModule(conceptsFailed ? 'direction' : 'production')}
            >
              {visibleRunError.replace(/^\[[A-Z0-9_]+\]\s*/i, '').trim()}
            </AttentionLine>
          ) : null}
          {needsHumanAttention && rejectedFrames.length > 0 ? (
            <AttentionLine tone="caution" action="Revisar no Storyboard" onAction={() => onNavigateModule('storyboard')}>
              {rejectedFrames.length === 1 ? 'Frame reprovado' : `${rejectedFrames.length} frames reprovados`} no controle
              de qualidade: <strong className="font-semibold">{rejectedFrames.map((s) => s.sceneId).join(', ')}</strong>.{' '}
              <span className="text-muted">
                {rejectedFrames.length === 1 ? 'Não segue para o LTX-2.3 até ser refeito.' : 'Não seguem para o LTX-2.3 até serem refeitos.'}
              </span>
            </AttentionLine>
          ) : null}
          {needsHumanAttention && rejectedVideos.length > 0 ? (
            <AttentionLine tone="caution" action="Revisar no Storyboard" onAction={() => onNavigateModule('storyboard')}>
              {rejectedVideos.length === 1 ? 'Vídeo reprovado' : `${rejectedVideos.length} vídeos reprovados`} no controle
              de qualidade: <strong className="font-semibold">{rejectedVideos.map((s) => s.sceneId).join(', ')}</strong>.
            </AttentionLine>
          ) : null}
          {needsHumanAttention && failedJobs.length > 0 ? (
            <AttentionLine tone="caution" action="Ver fila" onAction={() => onNavigateModule('production')}>
              {failedJobs.length === 1 ? 'Uma geração falhou' : `${failedJobs.length} gerações falharam`}
              {failedJobs[0]?.errorMessage ? <span className="text-muted">. {failedJobs[0].errorMessage}</span> : '.'}
            </AttentionLine>
          ) : null}
          {uncertainCount > 0 ? (
            <AttentionLine tone="caution" action="Reconciliar" onAction={() => onNavigateModule('production')}>
              {uncertainCount === 1
                ? '1 operação externa aguardando confirmação de status na Central de Produção.'
                : `${uncertainCount} operações externas aguardando confirmação de status na Central de Produção.`}
            </AttentionLine>
          ) : null}
        </div>
      ) : null}

      {/* A música inteira, com cada cena no seu lugar */}
      {score.durationSec > 0 ? (
        <section aria-label="Linha do tempo da produção" className="pt-6">
          <StudioScoreSheet
            score={score}
            peaks={peaks}
            waveStatus={waveStatus}
            selectedId={readingScene?.id ?? null}
            playheadSec={playheadSec}
            hoverSec={hoverSec}
            onHover={setHoverSec}
            onSelect={selectScene}
            onSeek={(t) => {
              seek(t)
              const scene = sceneAtTime(score, t)
              if (scene) setSelectedId(scene.id)
            }}
          />
          <SheetLegend score={score} />
        </section>
      ) : (
        <section className="mt-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-card px-6 py-6 shadow-card">
          <p className="text-title font-semibold">O clipe começa pela música. Esta produção ainda não tem áudio.</p>
          <StudioButton variant="secondary" size="md" onClick={() => onNavigateModule('music')}>
            Abrir Análise Musical
          </StudioButton>
        </section>
      )}

      {readingScene ? <SceneFacts scene={readingScene} onOpenStoryboard={() => onNavigateModule('storyboard')} /> : null}

      <div className="grid grid-cols-1 items-start gap-4 pt-4 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <section aria-labelledby="overview-andamento" className="rounded-2xl bg-card p-5 shadow-card">
          <div className="flex items-baseline justify-between pb-2">
            <h3 id="overview-andamento" className="text-body-lg font-semibold">
              Andamento
            </h3>
            <span className="text-body-sm tabular-nums text-muted">
              {progress.stages.filter((s) => s.status === 'done').length} de {progress.stages.length} frentes concluídas
            </span>
          </div>
          <ul className="-mx-2">
            {progress.stages.map((stage) => (
              <li key={stage.id}>
                <button
                  type="button"
                  onClick={() => onNavigateModule(stage.moduleId)}
                  className="group grid w-full grid-cols-[minmax(0,11rem)_minmax(0,1fr)_7rem_3rem] items-center gap-4 rounded-lg px-2 py-2 text-left text-body-sm hover:bg-elevated"
                >
                  <span className={`truncate font-medium ${stage.percent > 0 ? 'text-text' : 'text-muted'}`}>
                    {stage.label}
                  </span>
                  <span
                    className={`truncate ${
                      stage.status === 'error'
                        ? 'text-danger'
                        : stage.status === 'warning' && stage.id === 'qc'
                          ? 'text-caution'
                          : 'text-muted'
                    }`}
                  >
                    {stage.detail}
                  </span>
                  <span aria-hidden className="h-1.5 overflow-hidden rounded-full bg-elevated group-hover:bg-hover">
                    <span
                      className={`block h-full rounded-full ${stage.percent >= 100 ? 'bg-success' : 'bg-accent'}`}
                      style={{ width: `${stage.percent}%` }}
                    />
                  </span>
                  <span className={`text-right tabular-nums ${stage.percent > 0 ? 'text-text' : 'text-muted-2'}`}>
                    {stage.percent}%
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="overview-ficha" className="rounded-2xl bg-card p-5 shadow-card">
          <h3 id="overview-ficha" className="pb-2 text-body-lg font-semibold">
            Ficha técnica
          </h3>
          <dl data-testid="overview-production-config-strip" className="text-body-sm">
            {(
              [
                [
                  'IA diretora',
                  `${formatAiStudioDirectorProviderLabel(effectiveDirector.provider)}${
                    effectiveDirector.model ? ` · ${effectiveDirector.model}` : ''
                  }${effectiveDirector.effort ? ` (${effectiveDirector.effort})` : ''}`,
                ],
                ['Workflow LipSync', formatLtxPresetShortLabel(snapshot.run.lipsyncWorkflowPreset)],
                [
                  'Cortes LipSync',
                  formatLipsyncCutDurationSummary(
                    snapshot.run.productionConfig?.lipsyncCutDuration,
                    snapshot.run.lipsyncWorkflowPreset,
                  ),
                ],
                ['B-rolls cinematográficos', formatBrollResolutionStrategyLabel(brollStrategy)],
                [
                  'Finalização',
                  translateFinalizationMode(
                    snapshot.finalizationMode ?? snapshot.run.productionConfig?.finalizationMode,
                  ),
                ],
                [
                  'Mídias concluídas',
                  `${progress.completedMediaCount} de ${progress.totalPlannedMediaCount || '—'}`,
                ],
                [
                  'Créditos do Flow',
                  `${formatCredits(creditsConfirmed)} confirmados${
                    creditsConfirmed !== creditsConsumed
                      ? ` · ${formatCredits(creditsConsumed)} registrados, confirmação pendente`
                      : ''
                  }`,
                ],
                [
                  'Custo de GPU',
                  gpuSeconds > 0
                    ? `${formatUsd(runpodUsd)} em ${formatDurationHuman(gpuSeconds)}`
                    : 'Nenhuma sessão até agora',
                ],
              ] as const
            ).map(([term, value]) => (
              <div key={term} className="grid grid-cols-[9.5rem_minmax(0,1fr)] gap-4 py-2">
                <dt className="text-muted">{term}</dt>
                <dd className="min-w-0 tabular-nums">{value}</dd>
              </div>
            ))}
            {snapshot.editorProject ? (
              <div className="grid grid-cols-[9.5rem_minmax(0,1fr)] gap-4 py-2">
                <dt className="text-muted">Timeline nativa</dt>
                <dd className="min-w-0">
                  {snapshot.editorProject.name} · v{snapshot.editorProject.version} ·{' '}
                  {snapshot.editorProject.clipCount} clipes{' '}
                  <button
                    type="button"
                    onClick={() => onNavigateModule('editing')}
                    className="font-semibold underline decoration-border-strong underline-offset-4 hover:decoration-text"
                  >
                    Abrir módulo de Edição
                  </button>
                </dd>
              </div>
            ) : null}
          </dl>
        </section>
      </div>

      <div className="pt-8">
        <StudioResourceMonitor
          snapshot={snapshot}
          providersHealth={providersHealth}
          compact
          onRefreshProviders={onRefreshProviders}
          refreshingProviders={refreshingProviders}
        />
      </div>

      {(snapshot.referenceBatch?.recentActivity?.length ?? 0) > 0 ? (
        <section aria-labelledby="overview-atividade" className="pt-12">
          <div className="flex items-baseline justify-between pb-2">
            <h3 id="overview-atividade" className="text-body-lg font-semibold">
              Últimas atividades
            </h3>
            <button
              type="button"
              onClick={() => onNavigateModule('references')}
              className="text-body-sm font-semibold underline decoration-border-strong underline-offset-4 hover:decoration-text"
            >
              Ver todas as referências
            </button>
          </div>
          <ul className="border-t border-border-strong text-body-sm">
            {snapshot.referenceBatch!.recentActivity!.slice(0, 5).map((entry, idx) => (
              <li
                key={`${entry.refId}-${entry.atIso}-${idx}`}
                className="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-4 border-b border-border py-2"
              >
                <span className="tabular-nums text-muted">
                  {new Date(entry.atIso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                </span>
                <span className="min-w-0">
                  <span className="font-medium">{entry.label}</span>{' '}
                  <span className="text-muted">{entry.message}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}
