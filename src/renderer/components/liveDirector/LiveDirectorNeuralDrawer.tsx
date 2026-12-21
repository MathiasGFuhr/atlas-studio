import { useCallback, useEffect, useRef, useState } from 'react'
import {
  BrainCircuit,
  Check,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  Plus,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react'
import type { LiveDirectorNeuralPanelSnapshot } from '@shared/liveDirector/contracts'
import { getAtlasApi } from '../../lib/api'

const fieldCls =
  'min-h-9 w-full rounded-lg border border-border-soft bg-input px-3 py-2 text-body-sm text-text placeholder:text-muted-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'
const btnPrimaryCls =
  'inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-accent px-3.5 text-body-sm font-semibold text-on-accent transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'
const btnSubtleCls =
  'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-card px-2.5 text-xs font-medium text-text transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'

const ANTI_ERROR_PRESETS: Array<{
  id: string
  chip: string
  category: string
  title: string
  text: string
}> = [
  {
    id: 'offstage',
    chip: 'Cantor fora do palco',
    category: 'Erro evitado',
    title: 'Nunca colocar cantor fora do palco',
    text: 'Em planos médios e closes, cortar sempre acima da borda frontal do palco — nunca mostrar o degrau ou frente do palco atrás da cintura do cantor. Em planos abertos, mostrar o cantor de corpo inteiro pisando em cima do tablado, bem recuado da borda.',
  },
  {
    id: 'band_missing',
    chip: 'Banda sumiu',
    category: 'Erro evitado',
    title: 'Banda oficial sempre ativa no palco',
    text: 'Manter todos os músicos oficiais da BandSheet tocando ativamente atrás do cantor em suas posições fixas do Palco com Todos; nunca deixar bateria, amplificadores ou palco vazio sem músicos.',
  },
  {
    id: 'intruder_prop',
    chip: 'Violão / objeto intruso',
    category: 'Erro evitado',
    title: 'Respeitar rig físico travado do cantor',
    text: 'Seguir rigorosamente o microfone (pedestal fixo ou sem fio) e o instrumento travados do cantor; nunca inventar violão, guitarra ou pedestal aparecendo ou sumindo entre cortes.',
  },
  {
    id: 'stage_mismatch',
    chip: 'Luz / cenário incoerente',
    category: 'Erro evitado',
    title: 'Manter luz e cenário do Palco com Todos',
    text: 'Preservar fielmente a arquitetura do cenário, a paleta de luz e o figurino aprovados no Palco com Todos em todos os ângulos de câmera do show.',
  },
]

const SCOPE_LABELS: Record<'project' | 'artist' | 'user', string> = {
  project: 'Este show',
  artist: 'Cantor',
  user: 'Todos os shows',
}

export interface LiveDirectorNeuralDrawerProps {
  open: boolean
  projectId: string
  artistName: string
  hasChannel: boolean
  prefillText?: string
  prefillImage?: { sceneNumber: number; version: number; filePath: string } | null
  onClose: () => void
  onOpenFullNeural: () => void
  onCountsChanged: (counts: { enabled: boolean; confirmedCount: number; candidateCount: number }) => void
}

/**
 * Painel lateral rápido do Atlas Neural dentro do Live Director (padrão Luz ambiente):
 * exibe regras ativas, confirma aprendizados automáticos e permite registrar regras
 * ou erros evitados em 1 clique sem sair da mesa de direção.
 */
export function LiveDirectorNeuralDrawer({
  open,
  projectId,
  artistName,
  hasChannel,
  prefillText = '',
  prefillImage = null,
  onClose,
  onOpenFullNeural,
  onCountsChanged,
}: LiveDirectorNeuralDrawerProps) {
  const api = getAtlasApi()
  const [panel, setPanel] = useState<LiveDirectorNeuralPanelSnapshot | null>(null)
  const [loading, setLoading] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [scope, setScope] = useState<'user' | 'artist' | 'project'>(hasChannel ? 'artist' : 'project')
  const [category, setCategory] = useState('Erro evitado')
  const [ruleText, setRuleText] = useState('')
  const [markedImage, setMarkedImage] = useState<{
    sceneNumber: number
    version: number
    filePath: string
  } | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState('')
  const onCountsChangedRef = useRef(onCountsChanged)
  onCountsChangedRef.current = onCountsChanged
  const requestedThumbsRef = useRef<Set<string>>(new Set())

  const syncPanel = useCallback((next: LiveDirectorNeuralPanelSnapshot) => {
    setPanel(next)
    onCountsChangedRef.current({
      enabled: next.enabled,
      confirmedCount: next.confirmedCount,
      candidateCount: next.candidateCount,
    })
  }, [])

  const refresh = useCallback(async () => {
    if (!projectId) return
    setLoading(true)
    setError('')
    try {
      const next = await api.liveDirector.getNeuralPanel(projectId)
      syncPanel(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível carregar o Atlas Neural.')
    } finally {
      setLoading(false)
    }
  }, [api, projectId, syncPanel])

  useEffect(() => {
    requestedThumbsRef.current.clear()
    setThumbs({})
  }, [projectId])

  useEffect(() => {
    if (!open) return
    setFeedback('')
    setError('')
    setScope(hasChannel ? 'artist' : 'project')
    if (prefillText.trim()) {
      setRuleText(prefillText.trim())
    }
    setMarkedImage(prefillImage ?? null)
    setPickerOpen(false)
    void refresh()
  }, [open, hasChannel, prefillText, prefillImage, refresh])

  // Carrega miniaturas locais sem refazer IPC em cascata (Set em ref evita loop O(N²)).
  useEffect(() => {
    if (!open) return
    const toLoad: string[] = []
    if (markedImage?.filePath) toLoad.push(markedImage.filePath)
    for (const rule of panel?.rules ?? []) {
      if (rule.rejectedImagePath) toLoad.push(rule.rejectedImagePath)
    }
    if (pickerOpen) {
      for (const img of (panel?.galleryImages ?? []).slice(0, 24)) {
        toLoad.push(img.filePath)
      }
    }
    let active = true
    for (const filePath of toLoad) {
      if (requestedThumbsRef.current.has(filePath)) continue
      requestedThumbsRef.current.add(filePath)
      void api.dialog
        .readImageDataUrl(filePath)
        .then((url) => {
          if (active && url) setThumbs((prev) => (prev[filePath] === url ? prev : { ...prev, [filePath]: url }))
        })
        .catch(() => {
          requestedThumbsRef.current.delete(filePath)
        })
    }
    return () => {
      active = false
    }
  }, [api, open, markedImage, panel?.rules, panel?.galleryImages, pickerOpen])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyKey) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, busyKey, onClose])

  if (!open) return null

  async function handleEnableNeural() {
    if (!panel?.accountId || busyKey) return
    setBusyKey('enable')
    setError('')
    try {
      await api.neural.setEnabled({ expectedAccountId: panel.accountId, enabled: true })
      await refresh()
      setFeedback('Atlas Neural ativado! Agora suas regras e aprendizados guiam todos os prompts.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível ativar o Atlas Neural.')
    } finally {
      setBusyKey(null)
    }
  }

  async function handleSaveRule(payload: {
    scope: 'user' | 'artist' | 'project'
    category: string
    title: string
    text: string
    key: string
    rejectedImagePath?: string | null
    rejectedSceneNumber?: number | null
  }) {
    if (!projectId || busyKey) return
    setBusyKey(payload.key)
    setError('')
    setFeedback('')
    try {
      const next = await api.liveDirector.saveNeuralRule({
        projectId,
        scope: payload.scope,
        category: payload.category,
        title: payload.title,
        text: payload.text,
        confirmImmediately: true,
        ...(payload.rejectedImagePath ? { rejectedImagePath: payload.rejectedImagePath } : {}),
        ...(payload.rejectedSceneNumber ? { rejectedSceneNumber: payload.rejectedSceneNumber } : {}),
      })
      syncPanel(next)
      if (payload.key === 'custom') {
        setRuleText('')
        setMarkedImage(null)
        setPickerOpen(false)
      }
      setFeedback(`Regra salva e ativa no Atlas Neural (${SCOPE_LABELS[payload.scope]}).`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar a regra no Atlas Neural.')
    } finally {
      setBusyKey(null)
    }
  }

  async function handleReview(
    memoryId: string,
    revision: string,
    decision: 'confirmed' | 'dismissed' | 'deleted',
  ) {
    if (!projectId || busyKey) return
    setBusyKey(`${decision}:${memoryId}`)
    setError('')
    setFeedback('')
    try {
      const next = await api.liveDirector.reviewNeuralRule({
        projectId,
        memoryId,
        expectedRevision: revision,
        decision,
      })
      syncPanel(next)
      setFeedback(
        decision === 'confirmed'
          ? 'Aprendizado confirmado — já está ativo nos próximos prompts!'
          : decision === 'dismissed'
            ? 'Sugestão descartada.'
            : 'Regra removida.',
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível atualizar esta memória.')
    } finally {
      setBusyKey(null)
    }
  }

  const candidates = (panel?.rules ?? []).filter((r) => r.status === 'candidate')
  const confirmed = (panel?.rules ?? []).filter((r) => r.status === 'confirmed')

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="live-director-neural-title"
      className="fixed inset-0 z-50 flex justify-end bg-bg/75 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busyKey) onClose()
      }}
    >
      <aside className="flex h-full w-full max-w-lg flex-col border-l border-border bg-elevated shadow-popover">
        {/* Cabeçalho */}
        <div className="flex items-start justify-between gap-3 border-b border-border-soft px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <BrainCircuit className="h-4.5 w-4.5 shrink-0 text-success" aria-hidden="true" />
              <h2 id="live-director-neural-title" className="font-display text-title text-text">
                Atlas Neural
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-muted">
              Regras e aprendizados ativos para <strong>{artistName}</strong> · enviados com prioridade máxima para a IA.
            </p>
          </div>
          <button
            type="button"
            aria-label="Fechar painel Atlas Neural"
            onClick={onClose}
            disabled={Boolean(busyKey)}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-text"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Corpo rolável */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {error && (
            <p role="alert" className="rounded-xl bg-danger/10 px-3.5 py-2.5 text-xs text-danger">
              {error}
            </p>
          )}
          {feedback && (
            <p role="status" className="flex items-center gap-2 rounded-xl bg-success/10 px-3.5 py-2.5 text-xs text-text">
              <Check className="h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />
              <span>{feedback}</span>
            </p>
          )}

          {loading && !panel ? (
            <div className="flex items-center justify-center gap-2 py-12 text-body-sm text-muted">
              <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
              <span>Carregando memórias do Neural…</span>
            </div>
          ) : panel && !panel.enabled ? (
            <div className="rounded-2xl bg-card p-5 text-center space-y-3">
              <BrainCircuit className="mx-auto h-8 w-8 text-muted-2" aria-hidden="true" />
              <h3 className="text-body-lg font-semibold text-text">Atlas Neural desativado</h3>
              <p className="text-body-sm text-muted">
                Ative para o Live Director aprender automaticamente com seus ajustes, lembrar regras anti-erro e aplicar tudo nos próximos shows.
              </p>
              {panel.accountId ? (
                <button
                  type="button"
                  className={btnPrimaryCls}
                  disabled={Boolean(busyKey)}
                  onClick={() => void handleEnableNeural()}
                >
                  {busyKey === 'enable' ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <BrainCircuit className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>Ativar Atlas Neural agora</span>
                </button>
              ) : (
                <button type="button" className={btnSubtleCls} onClick={onOpenFullNeural}>
                  Abrir página do Atlas Neural
                </button>
              )}
            </div>
          ) : (
            <>
              {/* 1. Atalhos 1-clique anti-erro */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-body-sm font-semibold text-text">Registrar erro para nunca mais repetir</h3>
                  <span className="text-xs text-muted-2">1 clique</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {ANTI_ERROR_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() =>
                        void handleSaveRule({
                          scope: 'user',
                          category: preset.category,
                          title: preset.title,
                          text: preset.text,
                          key: `preset:${preset.id}`,
                        })
                      }
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-soft bg-card px-2.5 text-xs font-medium text-text transition-colors hover:border-accent/50 hover:bg-hover disabled:opacity-45"
                    >
                      {busyKey === `preset:${preset.id}` ? (
                        <Loader2 className="h-3 w-3 animate-spin text-accent" aria-hidden="true" />
                      ) : (
                        <ShieldAlert className="h-3 w-3 text-caution" aria-hidden="true" />
                      )}
                      <span>{preset.chip}</span>
                    </button>
                  ))}
                </div>
              </section>

              {/* 2. Ensinar regra livre (com opção de marcar imagem real deste show!) */}
              <form
                className="space-y-2.5 border-t border-border-soft pt-4"
                onSubmit={(e) => {
                  e.preventDefault()
                  const clean = ruleText.trim()
                  if (clean.length < 3) return
                  const prefix = markedImage ? `Evitar (Cena ${markedImage.sceneNumber}): ` : ''
                  const autoTitle =
                    `${prefix}${clean}`.length > 74
                      ? `${`${prefix}${clean}`.slice(0, 71).trim()}…`
                      : `${prefix}${clean}`
                  void handleSaveRule({
                    scope,
                    category,
                    title: autoTitle,
                    text: clean,
                    key: 'custom',
                    rejectedImagePath: markedImage?.filePath ?? null,
                    rejectedSceneNumber: markedImage?.sceneNumber ?? null,
                  })
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-body-sm font-semibold text-text">Marcar imagem e ensinar o que evitar</h3>
                  {(panel?.galleryImages?.length ?? 0) > 0 && (
                    <button
                      type="button"
                      className={btnSubtleCls}
                      onClick={() => setPickerOpen((v) => !v)}
                    >
                      <ImageIcon className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                      <span>{pickerOpen ? 'Fechar galeria' : `Escolher imagem (${panel!.galleryImages!.length})`}</span>
                    </button>
                  )}
                </div>

                {/* Seletor visual de imagens geradas do show */}
                {pickerOpen && (panel?.galleryImages?.length ?? 0) > 0 && (
                  <div className="grid max-h-48 grid-cols-3 gap-2 overflow-y-auto rounded-xl bg-card p-2">
                    {(panel!.galleryImages ?? []).slice(0, 24).map((img) => {
                      const selected = markedImage?.filePath === img.filePath
                      const src = thumbs[img.filePath]
                      return (
                        <button
                          key={img.assetId}
                          type="button"
                          onClick={() => {
                            setMarkedImage({
                              sceneNumber: img.sceneNumber,
                              version: img.version,
                              filePath: img.filePath,
                            })
                            setCategory('Erro evitado')
                            setPickerOpen(false)
                          }}
                          className={`group relative overflow-hidden rounded-lg text-left transition-all ${
                            selected ? 'ring-2 ring-accent' : 'ring-1 ring-border-soft hover:ring-border-strong'
                          }`}
                        >
                          <div className="aspect-video w-full bg-night">
                            {src ? (
                              <img src={src} alt={`Cena ${img.sceneNumber}`} className="h-full w-full object-cover" />
                            ) : (
                              <div className="flex h-full items-center justify-center text-xs text-muted-2">
                                Cena {img.sceneNumber}
                              </div>
                            )}
                          </div>
                          <div className="flex items-center justify-between bg-elevated px-1.5 py-1 text-xs tabular-nums">
                            <span className="font-medium text-text">
                              C{String(img.sceneNumber).padStart(2, '0')} · v{img.version}
                            </span>
                            {img.approvalStatus === 'rejected' && (
                              <span className="h-1.5 w-1.5 rounded-full bg-danger" title="Rejeitada" />
                            )}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                )}

                {/* Prévia da imagem marcada como exemplo do que NÃO quer mais */}
                {markedImage && (
                  <div className="flex items-center gap-3 rounded-xl bg-danger/10 p-2.5">
                    <div className="h-12 w-20 shrink-0 overflow-hidden rounded-lg bg-night">
                      {thumbs[markedImage.filePath] ? (
                        <img
                          src={thumbs[markedImage.filePath]}
                          alt={`Cena ${markedImage.sceneNumber} marcada`}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full items-center justify-center text-xs text-muted-2">
                          C{markedImage.sceneNumber}
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-text">
                        Imagem marcada · Cena {String(markedImage.sceneNumber).padStart(2, '0')} (v{markedImage.version})
                      </p>
                      <p className="text-xs text-muted">
                        Diga abaixo o que você NÃO quer mais que apareça assim.
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label="Desmarcar imagem"
                      onClick={() => setMarkedImage(null)}
                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-text"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <label className="text-xs text-muted">
                    Onde aplicar
                    <select
                      className={`${fieldCls} mt-1`}
                      value={scope}
                      disabled={Boolean(busyKey)}
                      onChange={(e) => setScope(e.target.value as 'user' | 'artist' | 'project')}
                    >
                      <option value="project">Só este show</option>
                      {hasChannel && <option value="artist">Sempre para {artistName}</option>}
                      <option value="user">Todos os meus shows</option>
                    </select>
                  </label>
                  <label className="text-xs text-muted">
                    Tipo de regra
                    <select
                      className={`${fieldCls} mt-1`}
                      value={category}
                      disabled={Boolean(busyKey)}
                      onChange={(e) => setCategory(e.target.value)}
                    >
                      <option value="Erro evitado">Erro evitado (prioridade máxima)</option>
                      <option value="Continuidade de palco">Continuidade de palco</option>
                      <option value="Câmera e Enquadramento">Câmera e Enquadramento</option>
                      <option value="Figurino e Luz">Figurino e Luz</option>
                      <option value="Direção">Direção e estilo</option>
                    </select>
                  </label>
                </div>
                <textarea
                  rows={3}
                  className={fieldCls}
                  value={ruleText}
                  disabled={Boolean(busyKey)}
                  onChange={(e) => setRuleText(e.target.value)}
                  placeholder="Ex.: Nos closes do refrão, manter a luz âmbar lateral e nunca mostrar a borda do palco atrás da cintura…"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    className={btnPrimaryCls}
                    disabled={Boolean(busyKey) || ruleText.trim().length < 3}
                  >
                    {busyKey === 'custom' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>Salvar e ativar regra</span>
                  </button>
                </div>
              </form>

              {/* 3. Aprendizados automáticos aguardando aprovação */}
              {candidates.length > 0 && (
                <section className="space-y-2.5 border-t border-border-soft pt-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-body-sm font-semibold text-text">
                      Aprendizados captados ({candidates.length})
                    </h3>
                    <span className="text-xs text-caution">Aguardando sua confirmação</span>
                  </div>
                  <div className="space-y-2">
                    {candidates.map((item) => (
                      <article key={item.id} className="rounded-xl bg-card p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-text">{item.title}</span>
                          <span className="shrink-0 rounded-full bg-elevated px-2 py-0.5 text-muted">
                            {SCOPE_LABELS[item.scope]}
                          </span>
                        </div>
                        <p className="text-xs leading-relaxed text-muted">{item.text}</p>
                        <div className="flex items-center justify-end gap-1.5 pt-1">
                          <button
                            type="button"
                            className={btnSubtleCls}
                            disabled={Boolean(busyKey)}
                            onClick={() => void handleReview(item.id, item.revision, 'dismissed')}
                          >
                            Descartar
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(busyKey)}
                            onClick={() => void handleReview(item.id, item.revision, 'confirmed')}
                            className="inline-flex h-8 items-center gap-1 rounded-lg bg-success/15 px-3 text-xs font-semibold text-success transition-colors hover:bg-success/25 disabled:opacity-45"
                          >
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Confirmar regra</span>
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                </section>
              )}

              {/* 4. Regras confirmadas ativas neste show */}
              <section className="space-y-2.5 border-t border-border-soft pt-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-body-sm font-semibold text-text">
                    Regras ativas neste show ({confirmed.length})
                  </h3>
                </div>
                {confirmed.length === 0 ? (
                  <p className="rounded-xl bg-card px-3.5 py-4 text-xs text-muted">
                    Nenhuma regra confirmada para este show ainda. Clique em um dos atalhos anti-erro acima ou escreva sua primeira regra.
                  </p>
                ) : (
                  <div className="divide-y divide-border-soft rounded-xl bg-card">
                    {confirmed.map((item) => (
                      <article key={item.id} className="flex items-start justify-between gap-3 px-3.5 py-3">
                        {item.rejectedImagePath && (
                          <div className="h-11 w-16 shrink-0 overflow-hidden rounded-lg bg-night ring-1 ring-danger/40">
                            {thumbs[item.rejectedImagePath] ? (
                              <img
                                src={thumbs[item.rejectedImagePath]}
                                alt={item.rejectedSceneNumber ? `Exemplo evitado Cena ${item.rejectedSceneNumber}` : 'Exemplo evitado'}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <div className="flex h-full items-center justify-center text-xs text-muted-2">
                                {item.rejectedSceneNumber ? `C${item.rejectedSceneNumber}` : 'Ref'}
                              </div>
                            )}
                          </div>
                        )}
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {item.isAntiError && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-caution-subtle px-2 py-0.5 text-xs font-semibold text-caution">
                                Anti-erro
                              </span>
                            )}
                            <span className="rounded-full bg-elevated px-2 py-0.5 text-xs text-muted">
                              {SCOPE_LABELS[item.scope]}
                            </span>
                            <span className="text-xs text-muted-2">{item.category}</span>
                          </div>
                          <p className="text-xs font-semibold text-text">{item.title}</p>
                          <p className="text-xs leading-relaxed text-muted">{item.text}</p>
                        </div>
                        <button
                          type="button"
                          title="Excluir regra"
                          aria-label={`Excluir regra ${item.title}`}
                          disabled={Boolean(busyKey)}
                          onClick={() => void handleReview(item.id, item.revision, 'deleted')}
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted-2 transition-colors hover:bg-hover hover:text-danger disabled:opacity-45"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </article>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </div>

        {/* Rodapé */}
        <div className="flex items-center justify-between gap-2 border-t border-border-soft px-5 py-3">
          <span className="text-xs text-muted-2 tabular-nums">
            {panel?.enabled
              ? `${panel.confirmedCount} ativa(s) · ${panel.candidateCount} pendente(s)`
              : 'Atlas Neural desativado'}
          </span>
          <button
            type="button"
            onClick={() => {
              onClose()
              onOpenFullNeural()
            }}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-text underline decoration-border-strong underline-offset-4 hover:decoration-text"
          >
            <span>Abrir Cérebro 3D</span>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </aside>
    </div>
  )
}
