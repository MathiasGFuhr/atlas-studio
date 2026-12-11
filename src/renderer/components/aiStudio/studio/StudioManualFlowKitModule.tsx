import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Check,
  ClipboardList,
  Copy,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  Mic,
  RefreshCw,
  Video,
} from 'lucide-react'
import type { AiStudioIpcWorkspaceSnapshot } from '@shared/aiStudio/ipcTypes'
import {
  MANUAL_FLOW_KIT_FRAME_FILE,
  MANUAL_FLOW_KIT_VIDEO_FILE,
  formatKitTimecode,
  isManualFlowSceneToGenerate,
  pad2,
  type ManualFlowKit,
  type ManualFlowKitReference,
  type ManualFlowKitScene,
  type ManualFlowKitSceneStatus,
} from '@shared/aiStudio/manualFlowKit'
import { getAtlasApi } from '../../../lib/api'
import { LocalImageThumb } from '../AiStudioMediaPreview'
import { StudioManualFlowImportPanel } from './StudioManualFlowImportPanel'
import {
  StudioButton,
  StudioCollapsible,
  StudioEmptyState,
  StudioPanel,
  StudioSegmentedControl,
  StudioStatusBadge,
  type StudioTone,
} from './studioDesign'

type SceneFilter = 'all' | 'performance' | 'broll' | 'pending'

const STATUS_META: Record<ManualFlowKitSceneStatus, { label: string; tone: StudioTone }> = {
  needs_image: { label: 'Falta imagem', tone: 'warning' },
  needs_video: { label: 'Falta vídeo', tone: 'warning' },
  ready_for_comfy: { label: 'Pronta pro ComfyUI', tone: 'info' },
  done: { label: 'Concluída', tone: 'success' },
}

export function useCopy() {
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const copy = useCallback(async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedKey(key)
      window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1600)
    } catch {
      setCopiedKey(null)
    }
  }, [])
  return { copiedKey, copy }
}

export function PromptBlock({
  label,
  icon,
  text,
  copyKey,
  copiedKey,
  onCopy,
}: {
  label: string
  icon: React.ReactNode
  text: string
  copyKey: string
  copiedKey: string | null
  onCopy: (key: string, text: string) => void
}) {
  const copied = copiedKey === copyKey
  return (
    <div className="rounded-lg border border-border-soft bg-input/50">
      <div className="flex items-center justify-between gap-2 border-b border-border-soft px-3 py-1.5">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-text">
          {icon}
          {label}
        </span>
        <StudioButton
          size="xs"
          variant={copied ? 'secondary' : 'subtle'}
          disabled={!text.trim()}
          onClick={() => onCopy(copyKey, text)}
          testId={`kit-copy-${copyKey}`}
        >
          {copied ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
          {copied ? 'Copiado' : 'Copiar'}
        </StudioButton>
      </div>
      <pre className="max-h-44 overflow-auto whitespace-pre-wrap break-words px-3 py-2 font-sans text-[11px] leading-relaxed text-muted">
        {text.trim() || 'Sem prompt no storyboard para esta etapa.'}
      </pre>
    </div>
  )
}

function SceneCard({
  scene,
  copiedKey,
  onCopy,
}: {
  scene: ManualFlowKitScene
  copiedKey: string | null
  onCopy: (key: string, text: string) => void
}) {
  const status = STATUS_META[scene.status]
  const kindLabel = scene.isBroll ? 'B-roll' : scene.requiresLipSync ? 'Lipsync' : 'Banda'
  return (
    <article
      data-testid={`kit-scene-${scene.sceneNumber}`}
      className="rounded-xl border border-border-soft bg-card p-4 shadow-card"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border-soft bg-elevated text-sm font-semibold tabular-nums text-text">
            {pad2(scene.sceneNumber)}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[13px] font-semibold text-text">{scene.sceneCode}</span>
              <StudioStatusBadge compact label={kindLabel} tone={scene.isBroll ? 'neutral' : 'active'} />
              <StudioStatusBadge compact label={status.label} tone={status.tone} />
            </div>
            <div className="mt-0.5 text-[11px] tabular-nums text-muted">
              {formatKitTimecode(scene.editStartSec)} – {formatKitTimecode(scene.editEndSec)} ·{' '}
              {(scene.editEndSec - scene.editStartSec).toFixed(1)} s
              {scene.musicalSection ? ` · ${scene.musicalSection}` : ''}
            </div>
          </div>
        </div>
        <div className="text-[10px] text-muted-2">
          Salvar em <span className="font-medium text-muted">{scene.saveAs}</span>
          {scene.isBroll ? (
            <>
              {' '}e <span className="font-medium text-muted">{MANUAL_FLOW_KIT_VIDEO_FILE}</span>
            </>
          ) : null}
        </div>
      </header>

      {scene.lyricExcerpt ? (
        <p className="mt-3 border-l-2 border-accent/40 pl-3 text-[12px] italic leading-relaxed text-text/85">
          {scene.lyricExcerpt}
        </p>
      ) : null}

      {scene.ingredients.length > 0 ? (
        <div className="mt-3">
          <div className="mb-1.5 text-[11px] font-medium text-muted">Anexe no Flow antes de colar o prompt</div>
          <div className="flex flex-wrap gap-2">
            {scene.ingredients.map((ing) => (
              <div
                key={`${scene.sceneNumber}-${ing.refId}`}
                className="flex items-center gap-2 rounded-lg border border-border-soft bg-elevated/60 py-1 pl-1 pr-2.5"
                title={ing.fileName}
              >
                <div className="h-8 w-8 overflow-hidden rounded-md bg-[#090e13]">
                  <LocalImageThumb filePath={ing.localPath} alt={ing.label} thumbWidth={96} className="h-full w-full object-cover" emptyLabel="" />
                </div>
                <div className="min-w-0 leading-tight">
                  <div className="text-[11px] font-semibold text-accent">{ing.alias}</div>
                  <div className="max-w-[160px] truncate text-[10px] text-muted">{ing.label}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div className={`mt-3 grid gap-3 ${scene.isBroll ? 'lg:grid-cols-2' : ''}`}>
        <PromptBlock
          label="Imagem no Flow"
          icon={<ImageIcon className="h-3.5 w-3.5 text-accent" />}
          text={scene.imagePrompt}
          copyKey={`${scene.sceneNumber}-image`}
          copiedKey={copiedKey}
          onCopy={onCopy}
        />
        {scene.isBroll ? (
          <PromptBlock
            label="Vídeo no Flow"
            icon={<Video className="h-3.5 w-3.5 text-accent" />}
            text={scene.videoPrompt}
            copyKey={`${scene.sceneNumber}-video`}
            copiedKey={copiedKey}
            onCopy={onCopy}
          />
        ) : null}
      </div>
      {!scene.isBroll ? (
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-muted">
          <Mic className="h-3 w-3 shrink-0 text-accent" />
          Performance: a imagem segue para Produção de Mídia com o prompt do ComfyUI já preenchido.
        </p>
      ) : null}

      {scene.warnings.length > 0 ? (
        <ul className="mt-3 space-y-1">
          {scene.warnings.map((w, i) => (
            <li key={i} className="flex items-start gap-1.5 text-[11px] text-warning">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
              <span>{w}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </article>
  )
}

function ReferenceRow({
  reference,
  copiedKey,
  onCopy,
}: {
  reference: ManualFlowKitReference
  copiedKey: string | null
  onCopy: (key: string, text: string) => void
}) {
  return (
    <div className="space-y-2 rounded-lg border border-border-soft bg-card p-3" data-testid={`kit-ref-${reference.refId}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-xs font-semibold text-text">{reference.folderName}</div>
          {reference.promptSummaryPt ? (
            <div className="mt-0.5 line-clamp-2 text-[11px] text-muted">{reference.promptSummaryPt}</div>
          ) : null}
        </div>
        <StudioStatusBadge
          compact
          label={reference.approved ? 'Aprovada' : reference.hasImage ? 'Aguardando aprovação' : 'Falta gerar'}
          tone={reference.approved ? 'success' : reference.hasImage ? 'info' : 'warning'}
        />
      </div>
      {reference.upstream.length > 0 ? (
        <div className="text-[11px] text-muted">
          Anexar: {reference.upstream.map((u) => u.label + (u.localPath ? '' : ' (gere antes)')).join(' · ')}
        </div>
      ) : null}
      <PromptBlock
        label="Prompt da referência"
        icon={<ImageIcon className="h-3.5 w-3.5 text-accent" />}
        text={reference.prompt}
        copyKey={`ref-${reference.refId}`}
        copiedKey={copiedKey}
        onCopy={onCopy}
      />
    </div>
  )
}

export function StudioManualFlowKitModule({
  snapshot,
  onNotify,
  onOpenReferences,
  embedded = false,
  onOpenStoryboard,
  onOpenProduction,
}: {
  snapshot: AiStudioIpcWorkspaceSnapshot
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
  onOpenReferences: () => void
  /** Dentro da aba única do Flow: as referências têm o próprio passo, então não se repetem aqui. */
  embedded?: boolean
  onOpenStoryboard?: () => void
  onOpenProduction?: () => void
}) {
  const api = getAtlasApi()
  const runId = snapshot.run.id
  const [kit, setKit] = useState<ManualFlowKit | null>(null)
  const [loading, setLoading] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportedFolder, setExportedFolder] = useState<string | null>(null)
  const [filter, setFilter] = useState<SceneFilter>('all')
  const { copiedKey, copy } = useCopy()

  const storyboardSignature = `${snapshot.storyboardScenes?.length ?? 0}:${snapshot.sceneAssets.length}:${snapshot.run.updatedAt}`

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setKit(await api.aiStudio.getManualFlowKit(runId))
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setLoading(false)
    }
  }, [api, runId, onNotify])

  useEffect(() => {
    void load()
    // Recarrega quando o storyboard, os assets ou a produção mudam.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storyboardSignature])

  async function handleExport(pickFolder: boolean) {
    let folderPath: string | null = null
    if (pickFolder) {
      folderPath = await api.dialog.selectFolder()
      if (!folderPath) return
    }
    setExporting(true)
    try {
      const result = await api.aiStudio.exportManualFlowKit({ runId, folderPath })
      setKit(result.kit)
      setExportedFolder(result.folderPath)
      onNotify(
        `Pasta atualizada: ${result.sceneFolders} cena(s)${result.referenceFolders ? ` e ${result.referenceFolders} referência(s)` : ''}. O Atlas importa sozinho o que você salvar nela.`,
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setExporting(false)
    }
  }

  const allScenes = useMemo(() => kit?.scenes ?? [], [kit])
  // Na aba Criar no Flow ficam só as cenas com trabalho no Flow; as que já têm imagem seguem para a Produção de Mídia.
  const scenes = useMemo(
    () => (embedded ? allScenes.filter(isManualFlowSceneToGenerate) : allScenes),
    [allScenes, embedded],
  )
  const sentToProduction = allScenes.length - allScenes.filter(isManualFlowSceneToGenerate).length
  const counts = useMemo(
    () => ({
      all: scenes.length,
      performance: scenes.filter((s) => !s.isBroll).length,
      broll: scenes.filter((s) => s.isBroll).length,
      pending: scenes.filter(isManualFlowSceneToGenerate).length,
    }),
    [scenes],
  )
  const visibleScenes = useMemo(() => {
    switch (filter) {
      case 'performance':
        return scenes.filter((s) => !s.isBroll)
      case 'broll':
        return scenes.filter((s) => s.isBroll)
      case 'pending':
        return scenes.filter((s) => s.status === 'needs_image' || s.status === 'needs_video')
      default:
        return scenes
    }
  }, [scenes, filter])

  const folderToOpen = exportedFolder ?? kit?.defaultExportFolder ?? null

  if (!kit && loading) {
    return (
      <StudioEmptyState
        icon={<RefreshCw className="h-5 w-5 animate-spin" />}
        title="Montando o kit de prompts"
        description="Resolvendo os ingredientes de cada cena, sem enviar nada ao Flow."
      />
    )
  }

  if (kit && allScenes.length === 0 && kit.references.length === 0) {
    return (
      <StudioEmptyState
        icon={<ClipboardList className="h-5 w-5" />}
        title="O kit aparece depois do storyboard"
        description="Conclua a análise musical, a direção criativa e o storyboard. Os prompts de cada cena chegam aqui prontos para copiar no Flow."
      />
    )
  }

  return (
    <div className="space-y-4" data-testid="studio-manual-flow-kit">
      <StudioPanel
        title={embedded ? 'Cenas para gerar no Flow' : 'Kit de Prompts para o Flow'}
        subtitle="Os prompts ficam na pasta 00_Flow do projeto. Salve ali o que gerar no Google Flow: o Atlas importa sozinho e as performances seguem para o ComfyUI com o prompt já preenchido."
        actions={
          <>
            <StudioButton size="xs" variant="subtle" loading={loading} onClick={() => void load()}>
              <RefreshCw className="h-3 w-3" />
              Atualizar
            </StudioButton>
            {onOpenStoryboard ? (
              <StudioButton size="xs" variant="subtle" onClick={onOpenStoryboard} testId="kit-open-storyboard">
                <ClipboardList className="h-3 w-3" />
                Ver storyboard
              </StudioButton>
            ) : null}
            <StudioButton size="xs" variant="subtle" loading={exporting} onClick={() => void handleExport(true)}>
              <FolderOpen className="h-3 w-3" />
              Salvar em outra pasta
            </StudioButton>
            <StudioButton
              size="xs"
              variant="primary"
              loading={exporting}
              disabled={!kit?.defaultExportFolder}
              title={kit?.defaultExportFolder ?? 'Defina a pasta do projeto para salvar no lugar padrão'}
              onClick={() => void handleExport(false)}
              testId="kit-export"
            >
              <FolderPlus className="h-3 w-3" />
              Atualizar pasta 00_Flow
            </StudioButton>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ...(embedded
              ? [
                  ['Para gerar no Flow', counts.all],
                  ['Performances', counts.performance],
                  ['B-rolls', counts.broll],
                  ['Já na Produção de Mídia', sentToProduction],
                ]
              : [
                  ['Cenas', counts.all],
                  ['Performances (ComfyUI)', counts.performance],
                  ['B-rolls (Flow)', counts.broll],
                  ['Pendentes', counts.pending],
                ]),
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded-lg border border-border-soft bg-elevated/45 px-3 py-2.5">
              <div className="text-[18px] font-semibold tabular-nums text-text">{value}</div>
              <div className="text-[11px] text-muted">{label}</div>
            </div>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
          <span>
            Performances: uma pasta só, <span className="font-medium text-text">00_Flow\Lipsync</span>, com as imagens
            numeradas na ordem (01.png, 02.png...). B-roll: cada cena na sua pasta em Cenas, com{' '}
            <span className="font-medium text-text">{MANUAL_FLOW_KIT_FRAME_FILE}</span> e{' '}
            <span className="font-medium text-text">{MANUAL_FLOW_KIT_VIDEO_FILE}</span>.
          </span>
          {folderToOpen && !embedded ? (
            <StudioButton size="xs" variant="ghost" onClick={() => void api.system.openPath(folderToOpen)}>
              <FolderOpen className="h-3 w-3" />
              Abrir pasta do kit
            </StudioButton>
          ) : null}
        </div>
      </StudioPanel>

      {kit && allScenes.length > 0 ? (
        <StudioManualFlowImportPanel
          kit={kit}
          runId={runId}
          onImported={load}
          onNotify={onNotify}
        />
      ) : null}

      {kit && kit.references.length > 0 && !embedded ? (
        <StudioCollapsible
          title="Referências visuais (manual)"
          subtitle="Gere na ordem: cada uma pode depender das anteriores. Salve a imagem na pasta dela em 00_Flow\Referencias; o Atlas importa sozinho e você aprova na tela de Referências."
          badge={
            <StudioStatusBadge
              compact
              label={`${kit.references.filter((r) => r.approved).length}/${kit.references.length} aprovadas`}
              tone={kit.references.every((r) => r.approved) ? 'success' : 'warning'}
            />
          }
          defaultOpen={!kit.references.every((r) => r.approved)}
          testId="kit-references"
        >
          <div className="space-y-3">
            {kit.references.map((ref) => (
              <ReferenceRow key={ref.refId} reference={ref} copiedKey={copiedKey} onCopy={copy} />
            ))}
            <StudioButton size="xs" variant="secondary" onClick={onOpenReferences}>
              Ir para Referências e importar imagens
            </StudioButton>
          </div>
        </StudioCollapsible>
      ) : null}

      {embedded && sentToProduction > 0 ? (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-soft bg-elevated/45 px-3 py-2.5"
          data-testid="kit-sent-to-production"
        >
          <span className="flex items-center gap-2 text-[12px] text-text">
            <Check className="h-3.5 w-3.5 text-success" />
            {scenes.length === 0
              ? `Todas as ${allScenes.length} cenas já têm imagem e estão na Produção de Mídia.`
              : `${sentToProduction} cena(s) com imagem já saíram daqui e estão na Produção de Mídia.`}
          </span>
          {onOpenProduction ? (
            <StudioButton size="xs" variant={scenes.length === 0 ? 'primary' : 'secondary'} onClick={onOpenProduction}>
              Ir para Produção de Mídia
            </StudioButton>
          ) : null}
        </div>
      ) : null}

      {scenes.length > 0 ? (
        <>
          <StudioSegmentedControl<SceneFilter>
            value={filter === 'pending' && embedded ? 'all' : filter}
            onChange={setFilter}
            size="xs"
            options={[
              { value: 'all', label: embedded ? 'Todas para gerar' : 'Todas', count: counts.all },
              { value: 'performance', label: 'Performances', count: counts.performance },
              { value: 'broll', label: 'B-roll', count: counts.broll },
              ...(embedded ? [] : [{ value: 'pending' as const, label: 'Pendentes', count: counts.pending }]),
            ]}
          />
          <div className="space-y-3">
            {visibleScenes.map((scene) => (
              <SceneCard key={scene.sceneNumber} scene={scene} copiedKey={copiedKey} onCopy={copy} />
            ))}
          </div>
        </>
      ) : null}
    </div>
  )
}
