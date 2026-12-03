import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Film,
  Loader2,
  RefreshCw,
  Settings,
  Sparkles,
  Undo2,
  Wand2,
} from 'lucide-react'
import {
  EDITING_DIRECTOR_PROVIDER_LABELS,
  normalizeEditingDirectorAutonomyMode,
  normalizeEditingDirectorProvider,
  resolveEditingDirectorSelection,
  type EditingDirectorAutonomyMode,
  type EditingDirectorProvider,
  type EditingDirectorReadinessMap,
} from '@shared/agents/claude'
import type { AgentModelInfo } from '@shared/agents/types'
import {
  EDITOR_AI_PRESETS,
  summarizeAppliedAiOperations,
  type EditorAiDirectorOperation,
  type EditorAiDirectorResult,
  type EditorAiPresetId,
} from '@shared/editor/aiDirector'
import type { EditorTimeline } from '@shared/editor/types'
import type { AntigravityStatus, ClaudeProviderStatus, CodexStatus } from '@shared/types'
import { getAtlasApi } from '../../lib/api'
import { cn } from '../../lib/utils'

const PROVIDER_CARDS: Array<{
  id: EditingDirectorProvider
  shortLabel: string
  vendor: string
  description: string
}> = [
  {
    id: 'claude',
    shortLabel: 'Claude',
    vendor: 'Anthropic',
    description: 'Direção cinematográfica, ritmo e estética editorial',
  },
  {
    id: 'codex',
    shortLabel: 'Codex',
    vendor: 'OpenAI',
    description: 'Edição técnica estruturada e precisão de cortes',
  },
  {
    id: 'antigravity',
    shortLabel: 'Antigravity',
    vendor: 'Google',
    description: 'Edição rápida com schema JSON estruturado',
  },
  {
    id: 'manual',
    shortLabel: 'Local',
    vendor: 'Sem IA externa',
    description: 'Troca vídeos e aplica presets localmente (0 créditos)',
  },
]

function formatSec(sec: number): string {
  const s = Math.max(0, Math.round(sec * 10) / 10)
  const m = Math.floor(s / 60)
  const rem = (s - m * 60).toFixed(1).padStart(4, '0')
  return m > 0 ? `${m}:${rem}` : `${rem}s`
}

function describeOperation(op: EditorAiDirectorOperation): string {
  switch (op.type) {
    case 'upgrade_images_to_videos':
      return 'Trocar imagens provisórias (Frame Real) pelos vídeos reais'
    case 'clear_ai_decorations':
      return `Limpar camadas decorativas (${op.target === 'all' ? 'efeitos e textos' : op.target})`
    case 'set_global_effect':
      return op.remove ? `Remover efeito global "${op.effectId}"` : `Look global "${op.effectId}"`
    case 'add_effect_span':
      return `Bloco de efeito "${op.effectId}" (${formatSec(op.start)} · ${op.duration.toFixed(1)}s)`
    case 'set_transition':
      return op.transitionId
        ? `Transição "${op.transitionId}" (${op.duration ? `${op.duration.toFixed(2)}s` : 'padrão'})`
        : 'Definir corte seco (remover transição)'
    case 'set_fades':
      return `Ajustar fade (${op.fadeIn != null ? `in ${op.fadeIn}s` : ''}${op.fadeIn != null && op.fadeOut != null ? ' · ' : ''}${op.fadeOut != null ? `out ${op.fadeOut}s` : ''})`
    case 'set_clip_animation':
      return op.animationId
        ? `Animação (${op.kind}): "${op.animationId}"`
        : `Limpar animação (${op.kind})`
    case 'set_clip_effect':
      return op.remove ? `Remover efeito "${op.effectId}" do clipe` : `Efeito "${op.effectId}" no clipe`
    case 'set_clip_visual':
      return `Enquadramento${op.scale ? ` (zoom ${Math.round(op.scale * 100)}%)` : ''}${op.fit ? ` · ${op.fit}` : ''}`
    case 'split_and_punch_clip':
      return `Corte multicâmera em ${formatSec(op.splitAtSec)} (punch-in ${Math.round((op.rightScale ?? 1.12) * 100)}%)`
    case 'add_motion_title':
      return `Título AtlasMotion "${op.templateId}": "${op.title}" (${formatSec(op.start)})`
    case 'add_text_overlay':
      return `Tipografia "${op.templateId}": "${op.title}" (${formatSec(op.start)})`
    case 'update_text_clip':
      return `Atualizar texto "${op.title ?? op.subtitle ?? ''}"`
    case 'add_opening_title':
      return `Título de abertura "${op.title}"`
  }
}

export interface AiDirectorLibraryPanelProps {
  projectId: string
  timeline: EditorTimeline
  upgradeableImagesCount: number
  busy: boolean
  canUndo: boolean
  selectedProvider: EditingDirectorProvider
  aiStudioRunId?: string | null
  initialAutonomyMode?: EditingDirectorAutonomyMode | null
  onProviderChange: (provider: EditingDirectorProvider) => void
  onUpgradeFramesNow: () => void
  onApplyTimeline: (timeline: EditorTimeline, summary: string) => void
  onUndo: () => void
  onOpenSettings: () => void
  onToast: (message: string, tone?: 'default' | 'success' | 'error') => void
}

export function AiDirectorLibraryPanel({
  projectId,
  timeline,
  upgradeableImagesCount,
  busy,
  canUndo,
  selectedProvider,
  aiStudioRunId = null,
  initialAutonomyMode = null,
  onProviderChange,
  onUpgradeFramesNow,
  onApplyTimeline,
  onUndo,
  onOpenSettings,
  onToast,
}: AiDirectorLibraryPanelProps) {
  const api = getAtlasApi()
  const [claudeStatus, setClaudeStatus] = useState<ClaudeProviderStatus | null>(null)
  const [codexStatus, setCodexStatus] = useState<CodexStatus | null>(null)
  const [agyStatus, setAgyStatus] = useState<AntigravityStatus | null>(null)
  const [modelsByProvider, setModelsByProvider] = useState<{
    claude: AgentModelInfo[]
    codex: AgentModelInfo[]
    antigravity: AgentModelInfo[]
  }>({ claude: [], codex: [], antigravity: [] })
  const [selectedModel, setSelectedModel] = useState<string>('')
  const [autonomyMode, setAutonomyMode] = useState<EditingDirectorAutonomyMode>(() => {
    if (initialAutonomyMode) {
      const normalized = normalizeEditingDirectorAutonomyMode(
        initialAutonomyMode,
        'autonomous_direction',
      )
      return normalized === 'manual' ? 'assisted' : normalized
    }
    return 'autonomous_direction'
  })
  const [preset, setPreset] = useState<EditorAiPresetId>('auto_polish')
  const [instruction, setInstruction] = useState<string>('')
  const [running, setRunning] = useState(false)
  const [refreshingProviders, setRefreshingProviders] = useState(false)
  const [lastResult, setLastResult] = useState<EditorAiDirectorResult | null>(null)
  const [pendingApplyTimeline, setPendingApplyTimeline] = useState<EditorTimeline | null>(null)

  const loadProviderStates = useCallback(async () => {
    setRefreshingProviders(true)
    try {
      const [cl, cx, ag, settings, caps] = await Promise.all([
        api.claude.status().catch(() => null),
        api.codex.status().catch(() => null),
        api.antigravity.status().catch(() => null),
        api.settings.get().catch(() => null),
        api.agents.getCapabilities().catch(() => null),
      ])
      if (cl) setClaudeStatus(cl)
      if (cx) setCodexStatus(cx)
      if (ag) setAgyStatus(ag)
      if (cl?.authState === 'initializing' && api.claude?.healthCheck) {
        void api.claude.healthCheck().then((fresh) => { if (fresh) setClaudeStatus(fresh) }).catch(() => undefined)
      }
      if (cx?.authState === 'initializing' && api.codex?.healthCheck) {
        void api.codex.healthCheck().then((fresh) => { if (fresh) setCodexStatus(fresh) }).catch(() => undefined)
      }
      if (ag?.authState === 'initializing' && api.antigravity?.healthCheck) {
        void api.antigravity.healthCheck().then((fresh) => { if (fresh) setAgyStatus(fresh) }).catch(() => undefined)
      }
      if (!initialAutonomyMode && settings?.defaultEditingDirectorAutonomyMode) {
        const mode = normalizeEditingDirectorAutonomyMode(
          settings.defaultEditingDirectorAutonomyMode,
          'autonomous_direction',
        )
        setAutonomyMode(mode === 'manual' ? 'assisted' : mode)
      }
      if (caps) {
        setModelsByProvider({
          claude: caps.claude?.models ?? [],
          codex: caps.codex?.models ?? [],
          antigravity: caps.antigravity?.models ?? [],
        })
      }
    } finally {
      setRefreshingProviders(false)
    }
  }, [api, initialAutonomyMode])

  useEffect(() => {
    void loadProviderStates()
    const offClaude = api.claude.onAuthStateChanged((status) => setClaudeStatus(status))
    const offCodex = api.codex.onAuthStateChanged((status) => setCodexStatus(status))
    const offAgy = api.antigravity.onAuthStateChanged((status) => setAgyStatus(status))
    return () => {
      offClaude()
      offCodex()
      offAgy()
    }
  }, [api, loadProviderStates])

  // Limpa override de modelo ao trocar de IA
  useEffect(() => {
    setSelectedModel('')
  }, [selectedProvider])

  const readiness: EditingDirectorReadinessMap = useMemo(
    () => ({
      claude: {
        ready: Boolean(claudeStatus?.connected && claudeStatus?.authenticated !== false),
        detail:
          claudeStatus?.activeModality === 'claude_cli' && claudeStatus.cliAuth.subscriptionType
            ? `CLI (${claudeStatus.cliAuth.subscriptionType})`
            : claudeStatus?.activeModality === 'anthropic_api'
              ? 'Anthropic API'
              : claudeStatus?.diagnosticError || claudeStatus?.message || 'Não conectado',
      },
      codex: {
        ready: Boolean(codexStatus?.connected && codexStatus?.authenticated !== false),
        detail: codexStatus?.message || 'Não conectado',
      },
      antigravity: {
        ready: Boolean(agyStatus?.connected && agyStatus?.authenticated !== false),
        detail: agyStatus?.message || 'Não conectado',
      },
    }),
    [agyStatus, claudeStatus, codexStatus],
  )

  const resolvedSelection = useMemo(
    () =>
      resolveEditingDirectorSelection({
        selectedProvider,
        autonomyMode: selectedProvider === 'manual' ? 'manual' : autonomyMode,
        readiness,
      }),
    [autonomyMode, readiness, selectedProvider],
  )

  const activeProviderModels = useMemo(() => {
    if (selectedProvider === 'manual') return []
    return modelsByProvider[selectedProvider] ?? []
  }, [modelsByProvider, selectedProvider])

  const handleSelectProvider = useCallback(
    (next: EditingDirectorProvider) => {
      const normalized = normalizeEditingDirectorProvider(next, 'manual')
      onProviderChange(normalized)
      void api.settings
        .update({ defaultEditingDirectorProvider: normalized })
        .catch(() => undefined)
      if (aiStudioRunId && api.aiStudio?.updateRunSettings) {
        void api.aiStudio
          .updateRunSettings({ runId: aiStudioRunId, editingDirectorProvider: normalized })
          .catch(() => undefined)
      }
    },
    [aiStudioRunId, api, onProviderChange],
  )

  const handleSelectAutonomy = useCallback(
    (mode: EditingDirectorAutonomyMode) => {
      setAutonomyMode(mode)
      void api.settings
        .update({ defaultEditingDirectorAutonomyMode: mode })
        .catch(() => undefined)
      if (aiStudioRunId && api.aiStudio?.updateRunSettings) {
        void api.aiStudio
          .updateRunSettings({ runId: aiStudioRunId, editingDirectorAutonomyMode: mode })
          .catch(() => undefined)
      }
    },
    [aiStudioRunId, api],
  )

  const handleRunAiDirector = useCallback(async () => {
    if (running || busy) return
    if (!resolvedSelection.ready) {
      onToast(resolvedSelection.reason, 'error')
      return
    }
    setRunning(true)
    setPendingApplyTimeline(null)
    try {
      const applyNow = autonomyMode !== 'assisted'
      const result = await api.editor.runAiDirector({
        projectId,
        timeline,
        provider: selectedProvider,
        autonomyMode: selectedProvider === 'manual' ? 'manual' : autonomyMode,
        preset,
        instruction: instruction.trim(),
        model: selectedModel.trim() || null,
        applyImmediately: applyNow,
      })
      setLastResult(result)
      if (!result.ok) {
        onToast(result.error || 'Falha ao executar o Diretor IA.', 'error')
        return
      }
      if (applyNow && result.nextTimeline) {
        onApplyTimeline(result.nextTimeline, result.summary)
      } else if (result.nextTimeline) {
        setPendingApplyTimeline(result.nextTimeline)
        onToast('Plano de edição pronto para revisão. Clique em "Aplicar na timeline".', 'success')
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      onToast(`Falha no Diretor IA: ${msg}`, 'error')
    } finally {
      setRunning(false)
    }
  }, [
    api,
    autonomyMode,
    busy,
    instruction,
    onApplyTimeline,
    onToast,
    preset,
    projectId,
    resolvedSelection.ready,
    resolvedSelection.reason,
    running,
    selectedModel,
    selectedProvider,
    timeline,
  ])

  const providerButtonLabel =
    selectedProvider === 'manual'
      ? 'Aplicar edição local'
      : `Editar com ${PROVIDER_CARDS.find((c) => c.id === selectedProvider)?.shortLabel ?? 'IA'}`

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="editor-ai-director-panel">
      <div className="flex h-[43px] shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <div className="flex items-center gap-1.5">
          <Bot className="h-3.5 w-3.5 text-accent" />
          <span className="text-xs font-semibold text-text">Editar com IA</span>
        </div>
        <button
          type="button"
          title="Atualizar status das IAs (somente leitura)"
          disabled={refreshingProviders}
          onClick={() => void loadProviderStates()}
          className="flex h-6 w-6 items-center justify-center rounded text-muted-2 hover:bg-hover hover:text-text disabled:opacity-40"
        >
          <RefreshCw className={cn('h-3.5 w-3.5', refreshingProviders && 'animate-spin')} />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-3 pb-4 pt-2.5">
        {/* 1. Troca automática imagem → vídeo */}
        <section className="rounded-[5px] border border-border bg-card p-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Film className="h-3.5 w-3.5 text-accent" />
              <span className="text-[11px] font-semibold text-text">Imagem → Vídeo automático</span>
            </div>
            <span
              className={cn(
                'rounded-full px-1.5 py-0.5 text-[9px] font-semibold tabular-nums',
                upgradeableImagesCount > 0
                  ? 'bg-accent-subtle text-accent'
                  : 'bg-emerald-500/15 text-emerald-300',
              )}
            >
              {upgradeableImagesCount > 0
                ? `${upgradeableImagesCount} pronto(s)`
                : 'Sincronizado'}
            </span>
          </div>

          <p className="mt-1 text-[10px] leading-relaxed text-muted-2">
            {upgradeableImagesCount > 0
              ? `${upgradeableImagesCount} cena(s) na timeline ainda estão com imagem provisória (Frame Real) e já têm vídeo correspondente pronto na biblioteca.`
              : 'Sempre que um vídeo ficar pronto ou for importado, o Atlas substitui automaticamente a imagem provisória preservando seus cortes e efeitos.'}
          </p>

          {upgradeableImagesCount > 0 ? (
            <button
              type="button"
              data-testid="editor-upgrade-frames-now"
              disabled={busy || running}
              onClick={onUpgradeFramesNow}
              className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-[4px] bg-accent px-2.5 py-1.5 text-[11px] font-semibold text-on-accent transition-colors hover:brightness-110 disabled:opacity-45"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Trocar {upgradeableImagesCount} imagem(ns) por vídeo agora
            </button>
          ) : null}
        </section>

        {/* 2. Seletor de qual IA usar */}
        <section className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-2">
              Escolher qual IA usar
            </span>
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1 text-[10px] font-medium text-muted hover:text-accent"
            >
              <Settings className="h-3 w-3" />
              Configurar
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Provedor de IA para edição">
            {PROVIDER_CARDS.map((card) => {
              const active = selectedProvider === card.id
              const isLocal = card.id === 'manual'
              const isReady = card.id === 'manual' ? true : readiness[card.id].ready
              const statusBadge = isLocal
                ? 'Local'
                : isReady
                  ? card.id === 'claude' && claudeStatus?.activeModality === 'claude_cli'
                    ? 'CLI OK'
                    : 'Pronto'
                  : 'Offline'

              return (
                <button
                  key={card.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  data-testid={`editor-ai-provider-${card.id}`}
                  onClick={() => handleSelectProvider(card.id)}
                  className={cn(
                    'flex flex-col items-start rounded-[5px] border p-2 text-left transition-colors',
                    active
                      ? 'border-accent bg-accent-subtle/60 ring-1 ring-accent/35'
                      : 'border-border bg-card hover:border-border-strong hover:bg-hover/40',
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-1">
                    <span className="text-[11px] font-semibold text-text">{card.shortLabel}</span>
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] font-semibold',
                        isLocal
                          ? 'bg-elevated text-muted'
                          : isReady
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-amber-500/15 text-amber-300',
                      )}
                    >
                      <span
                        className={cn(
                          'h-1.5 w-1.5 rounded-full',
                          isLocal ? 'bg-muted-2' : isReady ? 'bg-emerald-400' : 'bg-amber-400',
                        )}
                      />
                      {statusBadge}
                    </span>
                  </div>
                  <span className="mt-0.5 text-[9px] text-muted-2">{card.vendor}</span>
                </button>
              )
            })}
          </div>

          {!resolvedSelection.ready ? (
            <div
              data-testid="editor-ai-provider-offline-warning"
              className="rounded-[5px] border border-amber-500/35 bg-amber-500/10 p-2 text-[10px] leading-relaxed text-amber-200"
            >
              <div className="flex items-start gap-1.5">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                <div className="space-y-1">
                  <p className="font-semibold">
                    {EDITING_DIRECTOR_PROVIDER_LABELS[selectedProvider]} indisponível
                  </p>
                  <p className="text-amber-200/85">{resolvedSelection.reason}</p>
                  <p className="text-[9px] text-amber-200/75">
                    O Atlas nunca troca de IA silenciosamente. Conecte em Configurações ou escolha outro provedor acima.
                  </p>
                  <div className="flex flex-wrap items-center gap-1 pt-0.5">
                    {(['antigravity', 'codex', 'claude'] as const)
                      .filter((p) => p !== selectedProvider && readiness[p].ready)
                      .map((alt) => (
                        <button
                          key={alt}
                          type="button"
                          onClick={() => handleSelectProvider(alt)}
                          className="inline-flex items-center gap-1 rounded border border-amber-400/50 bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-50 hover:bg-amber-500/30"
                        >
                          Usar {alt === 'antigravity' ? 'Antigravity' : alt === 'codex' ? 'Codex' : 'Claude'}
                        </button>
                      ))}
                    <button
                      type="button"
                      onClick={onOpenSettings}
                      className="inline-flex items-center gap-1 rounded border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-100 hover:bg-amber-500/25"
                    >
                      <Settings className="h-3 w-3" />
                      Abrir Configurações
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {selectedProvider !== 'manual' && activeProviderModels.length > 0 ? (
            <label className="block space-y-1 pt-0.5">
              <span className="text-[10px] text-muted-2">Modelo (opcional)</span>
              <select
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                data-testid="editor-ai-model-select"
                className="w-full rounded-[4px] border border-border bg-input px-2 py-1 text-[11px] text-text outline-none focus:border-accent"
              >
                <option value="">Padrão configurado em Configurações</option>
                {activeProviderModels.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </section>

        {/* 3. Modo de aplicação */}
        <section className="space-y-1">
          <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-2">
            Como aplicar
          </span>
          <div className="grid grid-cols-2 gap-1 rounded-[4px] border border-border-soft bg-input p-0.5">
            <button
              type="button"
              onClick={() => handleSelectAutonomy('autonomous_direction')}
              className={cn(
                'rounded-[3px] px-2 py-1 text-[10px] font-semibold transition-colors',
                autonomyMode !== 'assisted'
                  ? 'bg-accent-subtle text-accent'
                  : 'text-muted hover:text-text',
              )}
            >
              Aplicar direto
            </button>
            <button
              type="button"
              onClick={() => handleSelectAutonomy('assisted')}
              className={cn(
                'rounded-[3px] px-2 py-1 text-[10px] font-semibold transition-colors',
                autonomyMode === 'assisted'
                  ? 'bg-accent-subtle text-accent'
                  : 'text-muted hover:text-text',
              )}
            >
              Revisar plano antes
            </button>
          </div>
        </section>

        {/* 4. Preset + Instrução criativa */}
        <section className="space-y-2">
          <span className="block text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-2">
            Estilo de edição
          </span>
          <div className="flex flex-wrap gap-1">
            {EDITOR_AI_PRESETS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setPreset(item.id)}
                title={item.description}
                className={cn(
                  'rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors',
                  preset === item.id
                    ? 'border-accent bg-accent-subtle text-accent font-semibold'
                    : 'border-border bg-card text-muted hover:text-text',
                )}
              >
                {item.label}
              </button>
            ))}
          </div>

          <label className="block space-y-1">
            <span className="text-[10px] text-muted-2">Instrução para a IA (opcional)</span>
            <textarea
              rows={3}
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              data-testid="editor-ai-instruction-input"
              placeholder="Ex.: Clipe épico nível cinema: arco de cor quente no refrão, flashes e camera shake no drop, cortes multicâmera com punch-in, animações nos B-rolls e títulos AtlasMotion..."
              className="w-full resize-none rounded-[4px] border border-border bg-input px-2 py-1.5 text-[11px] leading-relaxed text-text outline-none placeholder:text-muted-2 focus:border-accent"
            />
          </label>

          <button
            type="button"
            data-testid="editor-run-ai-director"
            disabled={running || busy || !resolvedSelection.ready}
            onClick={() => void handleRunAiDirector()}
            className="flex w-full items-center justify-center gap-1.5 rounded-[5px] bg-accent px-3 py-2 text-[11px] font-semibold text-on-accent transition-colors hover:brightness-110 disabled:cursor-default disabled:opacity-45"
          >
            {running ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Dirigindo edição…
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" />
                {providerButtonLabel}
              </>
            )}
          </button>

          <p className="text-[9px] leading-snug text-muted-2">
            Áudio master e clipes travados nunca são alterados. Você sempre pode desfazer com Ctrl+Z ou clicar em &quot;Restaurar IA&quot;.
          </p>
        </section>

        {/* 5. Resultado / Plano gerado */}
        {lastResult ? (
          <section
            data-testid="editor-ai-director-result"
            className={cn(
              'space-y-2 rounded-[5px] border p-2.5',
              lastResult.ok
                ? 'border-border bg-card'
                : 'border-danger/40 bg-danger/10',
            )}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {lastResult.ok ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-danger" />
                )}
                <span className="text-[11px] font-semibold text-text">
                  {lastResult.ok ? 'Plano do Diretor IA' : 'Não foi possível editar'}
                </span>
              </div>
              {lastResult.providerUsed ? (
                <span className="rounded bg-elevated px-1.5 py-0.5 text-[9px] font-medium text-muted">
                  {lastResult.canonicalModel && lastResult.modelUsed && lastResult.canonicalModel !== lastResult.modelUsed
                    ? `${lastResult.modelUsed} → ${lastResult.canonicalModel}`
                    : lastResult.canonicalModel || lastResult.modelUsed || lastResult.providerUsed}
                </span>
              ) : null}
            </div>

            <p className="text-[10px] leading-relaxed text-text/90">
              {lastResult.ok ? lastResult.summary : lastResult.error}
            </p>

            {lastResult.ok && lastResult.upgradedImagesCount > 0 ? (
              <div className="rounded bg-emerald-500/15 px-2 py-1 text-[10px] font-medium text-emerald-200">
                {lastResult.upgradedImagesCount} imagem(ns) provisória(s) trocada(s) pelo vídeo real.
              </div>
            ) : null}

            {lastResult.ok && lastResult.operations.length > 0 ? (() => {
              const stats = summarizeAppliedAiOperations(lastResult.operations)
              const pills = [
                `${stats.total} ações`,
                stats.effects > 0 ? `${stats.effects} efeitos` : null,
                stats.transitions > 0 ? `${stats.transitions} transições` : null,
                stats.animations > 0 ? `${stats.animations} animações` : null,
                stats.cameraCuts > 0 ? `${stats.cameraCuts} cortes câmera` : null,
                stats.titles > 0 ? `${stats.titles} títulos` : null,
              ].filter((v): v is string => Boolean(v))

              return (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap gap-1" data-testid="editor-ai-director-breakdown">
                    {pills.map((pill) => (
                      <span
                        key={pill}
                        className="rounded-full border border-border-soft bg-elevated px-1.5 py-0.5 text-[9px] font-semibold tabular-nums text-muted"
                      >
                        {pill}
                      </span>
                    ))}
                  </div>

                  {lastResult.editorialNotes.length > 0 ? (
                    <div className="space-y-0.5 rounded-[4px] border border-border-soft bg-elevated/50 px-2 py-1.5 text-[9.5px] leading-relaxed text-muted">
                      {lastResult.editorialNotes.slice(0, 5).map((note, idx) => (
                        <p key={`note-${idx}`}>• {note}</p>
                      ))}
                    </div>
                  ) : null}

                  <ul className="max-h-64 space-y-1 overflow-y-auto pr-1 text-[10px] text-muted">
                    {lastResult.operations.map((op, index) => (
                      <li key={`${op.type}-${index}`} className="flex items-start gap-1.5">
                        <Wand2 className="mt-0.5 h-3 w-3 shrink-0 text-accent" />
                        <span>
                          <strong className="font-medium text-text">{describeOperation(op)}</strong>
                          {op.reason ? ` — ${op.reason}` : ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )
            })() : null}

            {lastResult.costNote ? (
              <p className="border-t border-border-soft pt-1.5 text-[9px] leading-snug text-muted-2">
                {lastResult.costNote}
              </p>
            ) : null}

            {pendingApplyTimeline ? (
              <div className="flex items-center gap-1.5 pt-1">
                <button
                  type="button"
                  data-testid="editor-ai-apply-plan"
                  onClick={() => {
                    onApplyTimeline(pendingApplyTimeline, lastResult.summary)
                    setPendingApplyTimeline(null)
                  }}
                  className="flex flex-1 items-center justify-center gap-1 rounded-[4px] bg-accent px-2.5 py-1.5 text-[10px] font-semibold text-on-accent hover:brightness-110"
                >
                  <Check className="h-3 w-3" />
                  Aplicar na timeline
                </button>
                <button
                  type="button"
                  onClick={() => setPendingApplyTimeline(null)}
                  className="rounded-[4px] border border-border bg-elevated px-2.5 py-1.5 text-[10px] font-medium text-muted hover:text-text"
                >
                  Descartar
                </button>
              </div>
            ) : lastResult.ok && canUndo ? (
              <button
                type="button"
                onClick={onUndo}
                className="flex w-full items-center justify-center gap-1 rounded-[4px] border border-border bg-elevated px-2.5 py-1 text-[10px] font-medium text-muted hover:bg-hover hover:text-text"
              >
                <Undo2 className="h-3 w-3" />
                Desfazer edição da IA (Ctrl+Z)
              </button>
            ) : null}
          </section>
        ) : null}
      </div>
    </div>
  )
}
