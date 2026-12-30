import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bot,
  CheckCircle2,
  Code2,
  Download,
  Film,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import {
  DEFAULT_REMOTION_STARTER_TSX,
  REMOTION_RENDER_LIMITS,
  type RemotionCompositionDetail,
  type RemotionCompositionSummary,
} from '@shared/creativeRuntime/remotion'
import type { CreativeResourceManifest } from '@shared/creativeRuntime/types'
import type { EditorAsset, EditorTimeline } from '@shared/editor/types'
import { getAtlasApi } from '../../lib/api'
import { cn } from '../../lib/utils'

export interface RemotionAiPromptDraft {
  text: string
  replaceExisting?: boolean
}

export const DEFAULT_REMOTION_ASK_AI_PROMPT =
  'Crie uma edição cinematográfica usando Remotion (render_remotion_video) com os clipes reais, a letra e as batidas deste projeto: '

export const REMOTION_QUICK_PROMPTS: ReadonlyArray<{
  id: string
  title: string
  subtitle: string
  prompt: string
}> = [
  {
    id: 'full_clip',
    title: 'Clipe completo + Remotion',
    subtitle: 'Montagem na batida, abertura, refrão cinético e créditos',
    prompt:
      'Assuma a direção de arte e edição completa deste projeto combinando timeline nativa + Remotion (render_remotion_video) em nível cinematográfico. Inspecione primeiro a timeline, os clipes disponíveis, a letra/legendas e o mapa de batidas. Melhore cortes, ritmo e cor preservando 100% o áudio master e o LipSync dos trechos cantados; crie abertura transparente autoral, impacto visual no refrão (tipografia cinética reagindo às batidas ou split-screen com clipes reais do projeto via mediaBindings) e encerramento elegante. Renderize em alta qualidade e já posicione tudo na timeline.',
  },
  {
    id: 'high_impact_sequence',
    title: 'Sequência insana no Remotion',
    subtitle: 'Split-screen, motion blur e letra cinética com os clipes',
    prompt:
      'Crie uma sequência de vídeo de altíssimo impacto no Remotion (render_remotion_video) usando os clipes reais deste projeto (mediaBindings), a letra (props.atlas.captions) e as batidas (props.atlas.beats). Combine cortes rítmicos no BPM, split-screen dinâmico, @remotion/motion-blur, transições fluidas e tipografia cinética integrada à cena sem caixas chapadas. Renderize em alta qualidade, importe na biblioteca e posicione na timeline respeitando o áudio master.',
  },
  {
    id: 'three_concepts',
    title: 'Propor 3 conceitos visuais',
    subtitle: 'A IA analisa música e clipes e sugere 3 direções antes de renderizar',
    prompt:
      'Analise a música, a letra, as batidas e os clipes deste projeto. Quero uma edição de alto nível usando Remotion (render_remotion_video) junto com a timeline. Antes de renderizar, me proponha 3 conceitos visuais bem diferentes detalhando quais composições Remotion você criaria e em quais momentos da música cada uma entra. Assim que eu escolher, você executa tudo.',
  },
]

interface Props {
  projectId: string
  timeline: EditorTimeline
  assets: EditorAsset[]
  onInsertAsset: (asset: EditorAsset) => void
  onRefreshProjectAssets: () => Promise<EditorAsset[]>
  onOpenAiDirector: (draft?: RemotionAiPromptDraft) => void
  onToast: (message: string, tone?: 'default' | 'success' | 'error') => void
}

interface EditorDraft {
  mode: 'create' | 'edit'
  compositionId: string
  title: string
  durationSec: number
  transparentBackground: boolean
  tsxSource: string
  inputPropsText: string
  versions: number[]
  activeVersion: number | null
  mediaBindings: Array<{ alias: string; assetId?: string }>
}

function defaultDimensionsForAspect(aspect: EditorTimeline['aspect']): { width: number; height: number } {
  if (aspect === '9:16') return { width: 1080, height: 1920 }
  if (aspect === '1:1') return { width: 1080, height: 1080 }
  return { width: 1920, height: 1080 }
}

function slugifyCompositionId(title: string): string {
  const clean = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36)
  return clean || `remotion_${Date.now().toString(36)}`
}

export function RemotionLibraryPanel({
  projectId,
  timeline,
  assets,
  onInsertAsset,
  onRefreshProjectAssets,
  onOpenAiDirector,
  onToast,
}: Props) {
  const api = getAtlasApi()
  const [runtimeResource, setRuntimeResource] = useState<CreativeResourceManifest | null>(null)
  const [loadingRuntime, setLoadingRuntime] = useState(true)
  const [preparingRuntime, setPreparingRuntime] = useState(false)

  const [compositions, setCompositions] = useState<RemotionCompositionSummary[]>([])
  const [loadingList, setLoadingList] = useState(true)

  const [draft, setDraft] = useState<EditorDraft | null>(null)
  const [codeTab, setCodeTab] = useState<'tsx' | 'props'>('tsx')
  const [rendering, setRendering] = useState(false)
  const [renderError, setRenderError] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

  const assetsById = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets])
  const dims = useMemo(() => defaultDimensionsForAspect(timeline.aspect), [timeline.aspect])

  const loadRuntimeStatus = useCallback(
    async (forceRefresh = false) => {
      if (!api.creativeRuntime?.getSnapshot) {
        setLoadingRuntime(false)
        return
      }
      try {
        const snap = await api.creativeRuntime.getSnapshot({ forceRefresh })
        const res = snap.resources.find((r) => r.id === 'remotion-video-engine') ?? null
        setRuntimeResource(res)
      } catch {
        setRuntimeResource(null)
      } finally {
        setLoadingRuntime(false)
      }
    },
    [api],
  )

  const loadCompositions = useCallback(async () => {
    if (!api.creativeRuntime?.listRemotionCompositions) {
      setLoadingList(false)
      return
    }
    setLoadingList(true)
    try {
      const items = await api.creativeRuntime.listRemotionCompositions({ editorProjectId: projectId })
      setCompositions(items)
    } catch {
      setCompositions([])
    } finally {
      setLoadingList(false)
    }
  }, [api, projectId])

  useEffect(() => {
    void loadRuntimeStatus(false)
    void loadCompositions()
  }, [loadCompositions, loadRuntimeStatus])

  const isRuntimeReady = runtimeResource?.installState === 'ready'

  const handlePrepareRuntime = useCallback(async () => {
    if (!api.creativeRuntime?.prepareDependency || preparingRuntime) return
    setPreparingRuntime(true)
    try {
      const res = await api.creativeRuntime.prepareDependency({
        dependencyId: 'remotion-video-engine',
        projectId,
      })
      if (res.ok) {
        onToast(`Remotion v${res.version ?? ''} instalado e pronto no ambiente isolado.`, 'success')
      } else {
        onToast(res.validationDetail || res.error || 'Falha ao instalar o Remotion.', 'error')
      }
      await loadRuntimeStatus(true)
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Falha ao preparar o Remotion.', 'error')
    } finally {
      setPreparingRuntime(false)
    }
  }, [api, loadRuntimeStatus, onToast, preparingRuntime, projectId])

  const handleOpenDetail = useCallback(
    async (compositionId: string, version?: number) => {
      if (!api.creativeRuntime?.getRemotionComposition) return
      setRenderError(null)
      try {
        const detail: RemotionCompositionDetail | null = await api.creativeRuntime.getRemotionComposition({
          editorProjectId: projectId,
          compositionId,
          version,
        })
        if (!detail) {
          onToast('Não foi possível abrir o código desta composição.', 'error')
          return
        }
        setDraft({
          mode: 'edit',
          compositionId: detail.manifest.compositionId,
          title: detail.manifest.title,
          durationSec: detail.manifest.durationSec,
          transparentBackground: detail.manifest.hasAlpha,
          tsxSource: detail.tsxSource,
          inputPropsText: JSON.stringify(detail.inputProps ?? {}, null, 2),
          versions: detail.versions,
          activeVersion: detail.manifest.version,
          mediaBindings: (detail.manifest.mediaBindings ?? [])
            .filter((b) => Boolean(b.assetId))
            .map((b) => ({ alias: b.alias, assetId: b.assetId ?? undefined })),
        })
        setCodeTab('tsx')
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Erro ao carregar composição Remotion.', 'error')
      }
    },
    [api, onToast, projectId],
  )

  const handleCreateStarter = useCallback(() => {
    setRenderError(null)
    setDraft({
      mode: 'create',
      compositionId: '',
      title: 'Título Remotion',
      durationSec: 4,
      transparentBackground: true,
      tsxSource: DEFAULT_REMOTION_STARTER_TSX,
      inputPropsText: JSON.stringify(
        {
          headline: 'Atlas Studio',
          subtitle: 'Composição criada com Remotion',
          accentColor: '#ff5a36',
        },
        null,
        2,
      ),
      versions: [],
      activeVersion: null,
      mediaBindings: [],
    })
    setCodeTab('tsx')
  }, [])

  const handleRenderDraft = useCallback(async () => {
    if (!draft || rendering || !api.creativeRuntime?.renderRemotionComposition) return
    setRenderError(null)

    let parsedProps: Record<string, unknown> = {}
    if (draft.inputPropsText.trim()) {
      try {
        const parsed = JSON.parse(draft.inputPropsText) as unknown
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          setRenderError('Props precisa ser um objeto JSON válido (ex.: { "headline": "..." }).')
          return
        }
        parsedProps = parsed as Record<string, unknown>
      } catch {
        setRenderError('JSON inválido na aba Props.')
        return
      }
    }

    const compId = draft.compositionId.trim() || slugifyCompositionId(draft.title)
    setRendering(true)
    try {
      const res = await api.creativeRuntime.renderRemotionComposition({
        compositionId: compId,
        projectId,
        editorProjectId: projectId,
        title: draft.title.trim() || compId,
        tsxSource: draft.tsxSource,
        inputProps: parsedProps,
        mediaBindings: draft.mediaBindings,
        width: dims.width,
        height: dims.height,
        fps: timeline.fps || 24,
        durationSec: Math.max(0.5, Math.min(REMOTION_RENDER_LIMITS.maxDurationSec, Number(draft.durationSec) || 4)),
        transparentBackground: draft.transparentBackground,
        compositionRole: draft.transparentBackground ? 'title_overlay' : 'full_frame',
        outputFormat: draft.transparentBackground ? 'webm_vp9_alpha' : 'mp4_h264',
        autoImportToEditor: true,
      })

      if (!res.ok || !res.manifest) {
        const msg = res.error || 'Falha ao renderizar composição Remotion.'
        setRenderError(msg)
        onToast(msg, 'error')
        return
      }

      const freshAssets = await onRefreshProjectAssets()
      await loadCompositions()
      onToast(
        `"${res.manifest.title}" (v${res.manifest.version}) renderizada em ${(res.manifest.renderElapsedMs / 1000).toFixed(1)}s e importada na mídia do projeto.`,
        'success',
      )

      if (res.editorAssetId) {
        const imported = freshAssets.find((a) => a.id === res.editorAssetId)
        if (imported) {
          onInsertAsset(imported)
        }
      }
      setDraft(null)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao renderizar no Remotion.'
      setRenderError(msg)
      onToast(msg, 'error')
    } finally {
      setRendering(false)
    }
  }, [api, dims.height, dims.width, draft, loadCompositions, onInsertAsset, onRefreshProjectAssets, onToast, projectId, rendering, timeline.fps])

  const handleInsertSummary = useCallback(
    async (item: RemotionCompositionSummary) => {
      if (item.editorAssetId) {
        const existing = assetsById.get(item.editorAssetId)
        if (existing) {
          onInsertAsset(existing)
          return
        }
      }
      const fresh = await onRefreshProjectAssets()
      const found =
        (item.editorAssetId ? fresh.find((a) => a.id === item.editorAssetId) : null) ??
        fresh.find((a) => a.sourcePath.toLowerCase() === item.outputPath.toLowerCase())
      if (found) {
        onInsertAsset(found)
      } else {
        onToast('Mídia ainda não importada na biblioteca; abra Código e renderize novamente.', 'error')
      }
    },
    [assetsById, onInsertAsset, onRefreshProjectAssets, onToast],
  )

  const handleDeleteComposition = useCallback(
    async (compositionId: string) => {
      if (!api.creativeRuntime?.deleteRemotionComposition) return
      try {
        await api.creativeRuntime.deleteRemotionComposition({
          editorProjectId: projectId,
          compositionId,
        })
        setConfirmDeleteId(null)
        await loadCompositions()
        onToast('Composição Remotion removida do workspace.', 'default')
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Erro ao remover composição.', 'error')
      }
    },
    [api, loadCompositions, onToast, projectId],
  )

  // Modo de edição / criação de código TSX
  if (draft) {
    return (
      <div className="flex h-full min-h-0 flex-col bg-sidebar" data-testid="remotion-code-editor">
        <div className="flex items-center justify-between gap-2 border-b border-border-soft px-3 py-2.5">
          <button
            type="button"
            onClick={() => {
              setDraft(null)
              setRenderError(null)
            }}
            className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs font-medium text-muted transition-colors hover:bg-hover hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Voltar
          </button>
          <span className="truncate text-xs font-semibold text-text">
            {draft.mode === 'create' ? 'Nova composição' : `${draft.title} · v${draft.activeVersion ?? 1}`}
          </span>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
          <div className="space-y-2">
            <label className="block text-xs font-medium text-muted">
              Título
              <input
                type="text"
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                className="mt-1 w-full rounded-lg border border-border-soft bg-input px-2.5 py-1.5 text-xs text-text focus:border-accent focus:outline-none"
                placeholder="Ex.: Abertura refrão"
              />
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="block text-xs font-medium text-muted">
                Duração (s)
                <input
                  type="number"
                  min={0.5}
                  max={REMOTION_RENDER_LIMITS.maxDurationSec}
                  step={0.5}
                  value={draft.durationSec}
                  onChange={(e) => setDraft({ ...draft, durationSec: Number(e.target.value) })}
                  className="mt-1 w-full rounded-lg border border-border-soft bg-input px-2.5 py-1.5 text-xs tabular-nums text-text focus:border-accent focus:outline-none"
                />
              </label>

              <div className="flex flex-col justify-end">
                <div className="rounded-lg bg-card px-2.5 py-1.5 text-xs tabular-nums text-muted">
                  {dims.width}×{dims.height} · {timeline.fps || 24} fps
                </div>
              </div>
            </div>

            <label className="flex cursor-pointer items-center gap-2 pt-0.5 text-xs text-text">
              <input
                type="checkbox"
                checked={draft.transparentBackground}
                onChange={(e) => setDraft({ ...draft, transparentBackground: e.target.checked })}
                className="h-3.5 w-3.5 rounded accent-accent"
              />
              <span>Fundo transparente (overlay WebM VP9 Alpha)</span>
            </label>

            {draft.versions.length > 1 ? (
              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                <span className="text-xs text-muted">Versões:</span>
                {draft.versions.map((ver) => (
                  <button
                    key={ver}
                    type="button"
                    onClick={() => void handleOpenDetail(draft.compositionId, ver)}
                    className={cn(
                      'rounded-full px-2 py-0.5 text-xs tabular-nums transition-colors',
                      draft.activeVersion === ver
                        ? 'bg-accent text-on-accent font-semibold'
                        : 'bg-card text-muted hover:text-text',
                    )}
                  >
                    v{ver}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div className="flex items-center gap-1 rounded-lg bg-card p-1">
            {(
              [
                ['tsx', 'Composition.tsx'],
                ['props', 'Props (JSON)'],
              ] as const
            ).map(([tab, label]) => (
              <button
                key={tab}
                type="button"
                onClick={() => setCodeTab(tab)}
                className={cn(
                  'flex-1 rounded-md px-2 py-1 text-xs font-medium transition-colors',
                  codeTab === tab ? 'bg-elevated text-text' : 'text-muted hover:text-text',
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <textarea
            value={codeTab === 'tsx' ? draft.tsxSource : draft.inputPropsText}
            onChange={(e) =>
              setDraft(
                codeTab === 'tsx'
                  ? { ...draft, tsxSource: e.target.value }
                  : { ...draft, inputPropsText: e.target.value },
              )
            }
            spellCheck={false}
            aria-label={codeTab === 'tsx' ? 'Código TSX da composição Remotion' : 'Props JSON da composição'}
            className="min-h-[220px] flex-1 resize-none rounded-xl border border-border-soft bg-night p-2.5 font-mono text-xs leading-relaxed text-text focus:border-accent focus:outline-none"
          />

          {renderError ? (
            <div role="alert" className="flex items-start gap-2 rounded-xl bg-danger-subtle p-2.5 text-xs text-danger">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="break-words">{renderError}</span>
            </div>
          ) : null}
        </div>

        <div className="border-t border-border-soft p-3">
          <button
            type="button"
            disabled={rendering || !isRuntimeReady}
            onClick={() => void handleRenderDraft()}
            className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-accent px-3 text-xs font-semibold text-on-accent transition-colors hover:bg-accent-hover disabled:cursor-default disabled:opacity-45"
          >
            {rendering ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Renderizando no Remotion…
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" />
                {draft.mode === 'create' ? 'Renderizar e inserir' : 'Renderizar nova versão'}
              </>
            )}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-sidebar" data-testid="remotion-library-panel">
      {/* Cabeçalho e estado real do motor */}
      <div className="border-b border-border-soft px-3 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Code2 className="h-4 w-4 shrink-0 text-muted" />
            <h2 className="truncate text-sm font-semibold text-text">Remotion</h2>
          </div>
          <button
            type="button"
            title="Atualizar lista e estado do Remotion"
            onClick={() => {
              void loadRuntimeStatus(true)
              void loadCompositions()
            }}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', (loadingList || loadingRuntime) && 'animate-spin')} />
          </button>
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          {loadingRuntime ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-muted">
              <Loader2 className="h-3 w-3 animate-spin" />
              Verificando motor…
            </span>
          ) : isRuntimeReady ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-success">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              <span className="tabular-nums">v{runtimeResource?.installedVersion ?? '4.0.552'} · Pronto para IA</span>
            </span>
          ) : (
            <div className="flex w-full flex-col gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs text-caution">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                Ambiente Remotion ainda não preparado
              </span>
              <button
                type="button"
                disabled={preparingRuntime}
                onClick={() => void handlePrepareRuntime()}
                className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-accent px-3 text-xs font-semibold text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-50"
              >
                {preparingRuntime ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Instalando em envs/remotion…
                  </>
                ) : (
                  <>
                    <Download className="h-3.5 w-3.5" />
                    Preparar Remotion agora
                  </>
                )}
              </button>
            </div>
          )}
        </div>

        {/* Ações rápidas */}
        <div className="mt-3 grid grid-cols-2 gap-1.5">
          <button
            type="button"
            data-testid="remotion-ask-ai-button"
            onClick={() =>
              onOpenAiDirector({
                text: DEFAULT_REMOTION_ASK_AI_PROMPT,
                replaceExisting: false,
              })
            }
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-accent px-2.5 text-xs font-semibold text-on-accent transition-colors hover:bg-accent-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            <Bot className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Pedir à IA</span>
          </button>
          <button
            type="button"
            disabled={!isRuntimeReady}
            onClick={handleCreateStarter}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-elevated px-2.5 text-xs font-medium text-text transition-colors hover:bg-hover disabled:cursor-default disabled:opacity-45 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            <Plus className="h-3.5 w-3.5 shrink-0 text-muted" />
            <span className="truncate">Novo TSX</span>
          </button>
        </div>
      </div>

      {/* Lista de composições Remotion do projeto */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {loadingList ? (
          <div className="flex items-center gap-2 py-8 text-xs text-muted">
            <Loader2 className="h-4 w-4 animate-spin" />
            Carregando composições…
          </div>
        ) : compositions.length === 0 ? (
          <div className="space-y-3">
            <div className="rounded-xl bg-card p-4 text-xs leading-relaxed text-muted">
              <p className="font-semibold text-text">Nenhuma composição Remotion neste projeto</p>
              <p className="mt-1.5">
                Escolha um ponto de partida abaixo ou clique em <strong className="font-medium text-text">Pedir à IA</strong>{' '}
                para abrir o chat já pronto com os clipes, a letra e as batidas deste projeto. Cada versão renderizada fica
                salva e editável aqui.
              </p>
            </div>

            <div className="space-y-1.5" data-testid="remotion-quick-prompts">
              <p className="px-0.5 text-xs font-medium text-muted">Começar rápido com a IA</p>
              {REMOTION_QUICK_PROMPTS.map((starter) => (
                <button
                  key={starter.id}
                  type="button"
                  data-testid={`remotion-starter-${starter.id}`}
                  onClick={() =>
                    onOpenAiDirector({
                      text: starter.prompt,
                      replaceExisting: true,
                    })
                  }
                  className="group flex w-full items-start justify-between gap-2 rounded-xl border border-border-soft bg-card px-3 py-2.5 text-left transition-colors hover:border-border hover:bg-elevated focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-text">{starter.title}</p>
                    <p className="mt-0.5 text-xs leading-snug text-muted">{starter.subtitle}</p>
                  </div>
                  <ArrowRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-text" />
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            {compositions.map((item) => {
              const isConfirmingDelete = confirmDeleteId === item.compositionId
              return (
                <article
                  key={item.compositionId}
                  className="overflow-hidden rounded-xl bg-card transition-colors hover:bg-elevated/80"
                >
                  <div className="relative aspect-video w-full overflow-hidden bg-night">
                    {item.previewUrl ? (
                      <img
                        src={item.previewUrl}
                        alt={item.title}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center">
                        <Film className="h-6 w-6 text-muted-2" />
                      </div>
                    )}
                    <div className="absolute bottom-1.5 right-1.5 flex items-center gap-1">
                      {item.hasAlpha ? (
                        <span className="rounded bg-night/85 px-1.5 py-0.5 text-xs font-medium text-info">
                          Alpha
                        </span>
                      ) : null}
                      <span className="rounded bg-night/85 px-1.5 py-0.5 text-xs font-medium tabular-nums text-text">
                        v{item.latestVersion}
                      </span>
                    </div>
                  </div>

                  <div className="p-2.5">
                    <p className="truncate text-xs font-semibold text-text" title={item.title}>
                      {item.title}
                    </p>
                    <p className="mt-0.5 text-xs tabular-nums text-muted">
                      {item.width}×{item.height} · {item.fps} fps · {item.durationSec.toFixed(1)}s
                      {item.mediaCount > 0 ? ` · ${item.mediaCount} mídia(s)` : ''}
                    </p>

                    {isConfirmingDelete ? (
                      <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg bg-danger-subtle px-2.5 py-1.5 text-xs">
                        <span className="text-danger">Remover versões?</span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleDeleteComposition(item.compositionId)}
                            className="rounded px-2 py-0.5 font-semibold text-danger hover:bg-danger/15"
                          >
                            Remover
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded px-2 py-0.5 text-muted hover:text-text"
                          >
                            Cancelar
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-2.5 flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={!item.outputExists}
                          onClick={() => void handleInsertSummary(item)}
                          className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-md bg-elevated px-2 text-xs font-medium text-text transition-colors hover:bg-hover disabled:opacity-40"
                        >
                          <Plus className="h-3.5 w-3.5 text-muted" />
                          Inserir
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleOpenDetail(item.compositionId, item.latestVersion)}
                          className="inline-flex h-7 items-center justify-center gap-1 rounded-md bg-elevated px-2 text-xs font-medium text-text transition-colors hover:bg-hover"
                        >
                          <Code2 className="h-3.5 w-3.5 text-muted" />
                          Código
                        </button>
                        <button
                          type="button"
                          title="Remover composição Remotion"
                          onClick={() => setConfirmDeleteId(item.compositionId)}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-danger-subtle hover:text-danger"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
