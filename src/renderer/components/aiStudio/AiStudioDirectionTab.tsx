import { useState } from 'react'
import {
  AlertTriangle,
  AudioWaveform,
  BookOpen,
  CheckCircle2,
  Download,
  ExternalLink,
  Globe,
  Loader2,
  Pencil,
  RefreshCw,
  Save,
  Sparkles,
} from 'lucide-react'
import type { AiStudioIpcWorkspaceSnapshot } from '@shared/aiStudio/ipcTypes'
import { getAtlasApi } from '../../lib/api'

const CHECKPOINT_LABELS: Record<string, string> = {
  music_analysis_running: '1/5 Medindo duração real e estrutura acústica do áudio master...',
  transcribing_audio: '2/5 Transcrevendo vocal localmente (faster-whisper)...',
  aligning_lyrics: '3/5 Alinhando letra oficial aos timestamps reais...',
  planning_cuts: '3/5 Calculando plano natural de cortes musicais...',
  generating_research: '4/5 Agente de Pesquisa levantando referências cinematográficas...',
  generating_concepts: '5/5 Diretor Criativo elaborando os 3 conceitos originais...',
  ai_still_processing: '5/5 A IA continua processando os conceitos criativos — aguardando resposta completa...',
  recovering_concepts: '5/5 Recuperando resposta completa da IA na mesma sessão...',
  retrying_concepts: '5/5 Execução anterior encerrada — retomando exclusivamente a geração dos conceitos...',
  auditing_originality: '5/5 Auditando originalidade semântica contra o histórico do artista...',
  concepts_ready_for_review: 'Análise musical, letra alinhada e 3 conceitos criativos prontos para revisão.',
  concept_approved_starting_art_direction: 'Conceito aprovado! Acionando especialistas de Direção de Arte...',
  art_direction_bible:
    '1/3 Especialistas de Direção de Arte, Cenografia, Figurinos e Fotografia elaborando a Bíblia Visual...',
  art_direction_graph:
    '2/3 Inicializando árvore de dependências visuais com pranchas oficiais (CharacterSheet e BandSheet)...',
  art_direction_prompts:
    '3/3 Engenharia de Prompts elaborando prompts profissionais dinâmicos para cada referência...',
  art_direction_validating: '3/3 Validando dependências do grafo e salvando Bíblia Visual e prompts...',
  art_direction_ready: 'Direção de Arte concluída: Bíblia Visual e árvore de referências prontas para revisão.',
}

function formatDurationLabel(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0.00s'
  const mins = Math.floor(sec / 60)
  const rem = sec % 60
  return `${mins}:${String(Math.floor(rem)).padStart(2, '0')} (${sec.toFixed(2)}s)`
}

export function AiStudioDirectionTab({
  snapshot,
  onSnapshotChange,
  onNotify,
  onOpenReferencesTab,
}: {
  snapshot: AiStudioIpcWorkspaceSnapshot
  onSnapshotChange: (next: AiStudioIpcWorkspaceSnapshot) => void
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
  onOpenReferencesTab?: () => void
}) {
  const api = getAtlasApi()
  const [analyzing, setAnalyzing] = useState(false)
  const [generatingConcepts, setGeneratingConcepts] = useState(false)
  const [runningArtDirection, setRunningArtDirection] = useState(false)
  const [showAllCues, setShowAllCues] = useState(false)
  const [approvingId, setApprovingId] = useState<string | null>(null)
  const [approvalNote, setApprovalNote] = useState('Aprovo este conceito criativo para planejamento detalhado.')
  const [editingCueIdx, setEditingCueIdx] = useState<number | null>(null)
  const [cueDraft, setCueDraft] = useState<{ start: string; end: string; text: string }>({
    start: '0',
    end: '0',
    text: '',
  })

  const hasLyrics = Boolean(snapshot.project.songLyrics?.trim())
  const hasValidDuration = Boolean(snapshot.track && snapshot.track.duration > 0)
  const hasValidCaptions = Boolean(snapshot.track && snapshot.track.captions.length > 0)
  const referenceNodesCount = Object.keys(snapshot.dependencyGraph?.graph.nodes ?? {}).length
  const hasGeneratedPaidRef = Object.values(snapshot.dependencyGraph?.graph.nodes ?? {}).some(
    (n) =>
      n.nodeKind !== 'permanent_singer_identity' &&
      n.nodeKind !== 'permanent_band_identity' &&
      Boolean(n.currentLocalPath),
  )
  const isArtDirectionBusy =
    runningArtDirection ||
    approvingId !== null ||
    Boolean(
      snapshot.run.productionState === 'planning' &&
        snapshot.run.lastCheckpointStep &&
        /^(concept_approved_starting_art_direction|art_direction_(bible|graph|prompts|validating))$/.test(
          snapshot.run.lastCheckpointStep,
        ),
    )
  const isArtDirectionMissing =
    Boolean(snapshot.run.approvedConceptId) && (!snapshot.visualBible || referenceNodesCount === 0)
  const isInconsistentReview =
    snapshot.run.productionState === 'concept_review' &&
    (!hasValidDuration || (hasLyrics && !hasValidCaptions) || snapshot.concepts.length < 3)

  const liveStageText =
    (snapshot.run.lastCheckpointStep && CHECKPOINT_LABELS[snapshot.run.lastCheckpointStep]) ||
    'Executando análise musical e agentes criativos...'

  async function refreshSnapshotSilent() {
    try {
      const fresh = await api.aiStudio.getWorkspace(snapshot.run.id)
      onSnapshotChange(fresh)
    } catch {
      /* ignore */
    }
  }

  async function handleAnalyze() {
    setAnalyzing(true)
    try {
      const res = await api.aiStudio.runMusicAnalysis(snapshot.run.id)
      onSnapshotChange(res.snapshot)
      const trackDur = res.snapshot.track?.duration ?? 0
      const cuesCount = res.snapshot.track?.captions.length ?? 0
      const conceptsCount = res.snapshot.concepts.length
      onNotify(
        `Concluído: ${trackDur.toFixed(2)}s medidos · ${cuesCount} cues alinhados · ${conceptsCount} conceitos criativos gerados.`,
      )
    } catch (err) {
      await refreshSnapshotSilent()
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setAnalyzing(false)
    }
  }

  async function handleGenerateConcepts(forceRegenerate = false) {
    setGeneratingConcepts(true)
    try {
      const next = await api.aiStudio.generateCreativeConcepts({
        runId: snapshot.run.id,
        forceRegenerate,
      })
      onSnapshotChange(next)
      onNotify(`${next.concepts.length} conceitos criativos gerados e persistidos para revisão.`)
    } catch (err) {
      await refreshSnapshotSilent()
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setGeneratingConcepts(false)
    }
  }

  async function handleApproveConcept(conceptId: string) {
    setApprovingId(conceptId)
    try {
      const next = await api.aiStudio.approveConcept({
        runId: snapshot.run.id,
        conceptId,
        humanNote: approvalNote.trim() || 'Conceito aprovado pelo usuário.',
      })
      onSnapshotChange(next)
      const nodesLen = Object.keys(next.dependencyGraph?.graph.nodes ?? {}).length
      onNotify(
        `Conceito aprovado! Bíblia Visual v${next.visualBible?.version ?? 1} e árvore de dependências (${nodesLen} nós) criadas automaticamente. Nenhuma imagem paga foi gerada.`,
      )
    } catch (err) {
      await refreshSnapshotSilent()
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setApprovingId(null)
    }
  }

  async function handleRunArtDirection(forceRegenerate = false) {
    setRunningArtDirection(true)
    try {
      const next = await api.aiStudio.runArtDirection({
        runId: snapshot.run.id,
        forceRegenerate,
      })
      onSnapshotChange(next)
      const nodesLen = Object.keys(next.dependencyGraph?.graph.nodes ?? {}).length
      onNotify(
        `Direção de Arte concluída: Bíblia Visual v${next.visualBible?.version ?? 1} e ${nodesLen} nós de referência preparados com prompts profissionais (0 créditos consumidos).`,
      )
    } catch (err) {
      await refreshSnapshotSilent()
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setRunningArtDirection(false)
    }
  }

  async function handleSaveCue(idx: number) {
    try {
      const next = await api.aiStudio.updateCaptionCue({
        runId: snapshot.run.id,
        cueIndex: idx,
        start: Number(cueDraft.start),
        end: Number(cueDraft.end),
        text: cueDraft.text,
      })
      onSnapshotChange(next)
      setEditingCueIdx(null)
      onNotify(`Cue #${idx + 1} atualizado.`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  async function handleExportCaptions(format: 'srt' | 'json') {
    try {
      const res = await api.aiStudio.exportCaptions({ runId: snapshot.run.id, format })
      onNotify(`Legendas exportadas em ${res.relativePath}`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Alertas reais de execução / integridade de etapa */}
      {analyzing || generatingConcepts || isArtDirectionBusy || snapshot.run.productionState === 'analyzing' ? (
        <div className="flex items-center gap-3 rounded-2xl border border-sky-500/30 bg-sky-500/10 px-4 py-3 text-xs text-sky-100">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-sky-300" />
          <div>
            <div className="font-semibold">Processamento em andamento (sem consumo de créditos pagos Flow/Veo/RunPod)</div>
            <div className="mt-0.5 text-sky-200/90">{liveStageText}</div>
          </div>
        </div>
      ) : null}

      {snapshot.run.errorMessage ? (
        <div className="flex items-start gap-3 rounded-2xl border border-rose-500/35 bg-rose-950/50 px-4 py-3 text-xs text-rose-100">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <div>
            <div className="font-semibold text-rose-200">Pendência ou erro na última execução</div>
            <p className="mt-0.5 leading-relaxed text-rose-100/90">{snapshot.run.errorMessage}</p>
          </div>
        </div>
      ) : null}

      {isInconsistentReview && !analyzing && !generatingConcepts ? (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-500/35 bg-amber-950/40 px-4 py-3 text-xs text-amber-100">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <div>
            <div className="font-semibold text-amber-200">Etapa de revisão incompleta</div>
            <p className="mt-0.5 leading-relaxed text-amber-100/90">
              Esta produção ainda não possui todos os resultados válidos ({!hasValidDuration ? 'duração 0.00s' : null}
              {!hasValidDuration && ((hasLyrics && !hasValidCaptions) || snapshot.concepts.length < 3) ? ', ' : null}
              {hasLyrics && !hasValidCaptions ? '0 cues alinhados' : null}
              {hasLyrics && !hasValidCaptions && snapshot.concepts.length < 3 ? ', ' : null}
              {snapshot.concepts.length < 3 ? `${snapshot.concepts.length}/3 conceitos criativos` : null}
              ). Clique em <strong>Analisar música e alinhar letra</strong> para executar o fluxo real completo.
            </p>
          </div>
        </div>
      ) : null}

      {/* Bloco 1: Análise Musical & Legendas/Cues */}
      <section className="rounded-2xl border border-white/10 bg-[#0b1216] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-white">
              <AudioWaveform className="h-4 w-4 text-emerald-400" />
              Análise Musical, Estrutura & Letra Alinhada
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              {snapshot.track
                ? `Faixa master: ${snapshot.track.name} · ${formatDurationLabel(snapshot.track.duration)} · ${snapshot.track.captions.length} cues (${snapshot.track.lowConfidenceCueCount} para revisão) · ${snapshot.track.cuts.length} cortes · ${snapshot.track.audioAvailable ? 'Áudio disponível' : 'Áudio ausente no disco'}`
                : 'Nenhuma faixa vinculada ainda.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleAnalyze()}
              disabled={analyzing || generatingConcepts || !snapshot.track}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              {analyzing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              {analyzing ? 'Analisando e criando conceitos...' : 'Analisar música e alinhar letra'}
            </button>
            <button
              type="button"
              onClick={() => void handleExportCaptions('srt')}
              disabled={!snapshot.track || snapshot.track.captions.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              SRT
            </button>
            <button
              type="button"
              onClick={() => void handleExportCaptions('json')}
              disabled={!snapshot.track || snapshot.track.captions.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              JSON
            </button>
          </div>
        </div>

        {snapshot.track && snapshot.track.captions.length > 0 ? (
          <div className="mt-4 overflow-x-auto rounded-xl border border-white/10 bg-black/30">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0d161b] text-[11px] uppercase text-slate-400">
                <tr>
                  <th className="px-3 py-2">#</th>
                  <th className="px-3 py-2">Início</th>
                  <th className="px-3 py-2">Fim</th>
                  <th className="px-3 py-2">Trecho</th>
                  <th className="px-3 py-2 text-right">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {(showAllCues ? snapshot.track.captions : snapshot.track.captions.slice(0, 8)).map((cue, idx) => {
                  const isEditing = editingCueIdx === idx
                  return (
                    <tr key={`${idx}-${cue.start}`} className="hover:bg-white/[0.02]">
                      <td className="px-3 py-1.5 text-slate-500 tabular-nums">{idx + 1}</td>
                      <td className="px-3 py-1.5 tabular-nums text-slate-300">
                        {isEditing ? (
                          <input
                            value={cueDraft.start}
                            onChange={(e) => setCueDraft((d) => ({ ...d, start: e.target.value }))}
                            className="w-20 rounded border border-emerald-500/40 bg-black px-1.5 py-0.5 text-xs text-white"
                          />
                        ) : (
                          `${cue.start.toFixed(2)}s`
                        )}
                      </td>
                      <td className="px-3 py-1.5 tabular-nums text-slate-300">
                        {isEditing ? (
                          <input
                            value={cueDraft.end}
                            onChange={(e) => setCueDraft((d) => ({ ...d, end: e.target.value }))}
                            className="w-20 rounded border border-emerald-500/40 bg-black px-1.5 py-0.5 text-xs text-white"
                          />
                        ) : (
                          `${cue.end.toFixed(2)}s`
                        )}
                      </td>
                      <td className="px-3 py-1.5 text-slate-200">
                        {isEditing ? (
                          <input
                            value={cueDraft.text}
                            onChange={(e) => setCueDraft((d) => ({ ...d, text: e.target.value }))}
                            className="w-full rounded border border-emerald-500/40 bg-black px-2 py-0.5 text-xs text-white"
                          />
                        ) : (
                          cue.text
                        )}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        {isEditing ? (
                          <button
                            type="button"
                            onClick={() => void handleSaveCue(idx)}
                            className="inline-flex items-center gap-1 rounded bg-emerald-500 px-2 py-0.5 text-[11px] font-semibold text-slate-950"
                          >
                            <Save className="h-3 w-3" />
                            Salvar
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCueIdx(idx)
                              setCueDraft({
                                start: cue.start.toFixed(2),
                                end: cue.end.toFixed(2),
                                text: cue.text,
                              })
                            }}
                            className="inline-flex items-center gap-1 rounded border border-white/10 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-white/5"
                          >
                            <Pencil className="h-3 w-3" />
                            Editar
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {snapshot.track.captions.length > 8 ? (
              <div className="flex items-center justify-between border-t border-white/10 bg-[#0d161b]/70 px-3 py-2 text-[11px] text-slate-400">
                <span>
                  Mostrando {showAllCues ? snapshot.track.captions.length : 8} de {snapshot.track.captions.length} cues
                  alinhados
                </span>
                <button
                  type="button"
                  onClick={() => setShowAllCues((v) => !v)}
                  className="font-semibold text-emerald-400 hover:text-emerald-300 hover:underline"
                >
                  {showAllCues
                    ? 'Mostrar menos'
                    : `Ver todos os ${snapshot.track.captions.length} cues`}
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      {/* Bloco 2: Conceitos Criativos Comparáveis */}
      <section className="rounded-2xl border border-white/10 bg-[#0b1216] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white">Conceitos Criativos ({snapshot.concepts.length})</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Compare formato, justificativa musical, locações, figurinos e estratégia antes de aprovar.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!snapshot.run.approvedConceptId ? (
              <button
                type="button"
                onClick={() => void handleGenerateConcepts(snapshot.concepts.length >= 3)}
                disabled={
                  analyzing ||
                  generatingConcepts ||
                  !hasValidDuration ||
                  (hasLyrics && !hasValidCaptions)
                }
                title={
                  !hasValidDuration || (hasLyrics && !hasValidCaptions)
                    ? 'Execute a análise musical e o alinhamento de letra primeiro.'
                    : 'Executar agentes de pesquisa e direção criativa para gerar 3 conceitos comparáveis'
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-40"
              >
                {generatingConcepts ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                {generatingConcepts
                  ? 'Gerando conceitos...'
                  : snapshot.concepts.length >= 3
                    ? 'Regenerar 3 conceitos'
                    : 'Gerar 3 conceitos criativos'}
              </button>
            ) : null}
            <input
              value={approvalNote}
              onChange={(e) => setApprovalNote(e.target.value)}
              placeholder="Nota humana de aprovação do conceito..."
              className="w-full max-w-sm rounded-xl border border-white/10 bg-black/40 px-3 py-1.5 text-xs text-white"
            />
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
          {snapshot.concepts.map((c) => {
            const approved = c.status === 'approved' || snapshot.run.approvedConceptId === c.id
            return (
              <div
                key={c.id}
                className={`flex min-w-0 flex-col justify-between rounded-2xl border p-4 ${
                  approved
                    ? 'border-emerald-500/50 bg-emerald-500/[0.06]'
                    : 'border-white/10 bg-black/30'
                }`}
              >
                <div className="min-w-0 space-y-2.5 break-words">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
                        Opção {c.slotIndex} · {c.format}
                      </span>
                      <h3 className="text-sm font-bold text-white">{c.title}</h3>
                    </div>
                    {approved ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" />
                        Aprovado
                      </span>
                    ) : null}
                  </div>
                  <p className="text-xs leading-relaxed text-slate-300">{c.summaryScript}</p>
                  <div className="text-[11px] text-slate-400">
                    <strong className="text-slate-300">Justificativa musical:</strong> {c.musicalJustification}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    <strong className="text-slate-300">Locações:</strong> {c.locations.join(' · ')}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    <strong className="text-slate-300">Figurinos:</strong> {c.wardrobeLooks.join(' · ')}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    <strong className="text-slate-300">Câmera & Edição:</strong> {c.cinematographyLanguage} — {c.editingStrategy}
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-white/10 pt-3">
                  <span className="text-[11px] text-slate-400">
                    {c.estimatedResources.vocalScenes} vocais · {c.estimatedResources.brollScenes} B-rolls
                  </span>
                  {!approved ? (
                    <button
                      type="button"
                      onClick={() => void handleApproveConcept(c.id)}
                      disabled={approvingId === c.id}
                      className="rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                    >
                      {approvingId === c.id ? 'Aprovando...' : 'Aprovar conceito'}
                    </button>
                  ) : (
                    <span className="text-[11px] font-medium text-emerald-300">Em produção</span>
                  )}
                </div>
              </div>
            )
          })}
          {snapshot.concepts.length === 0 ? (
            <div className="col-span-full rounded-xl border border-dashed border-white/10 p-6 text-center text-xs text-slate-400">
              Nenhum conceito criativo salvo ainda. Clique em{' '}
              <strong className="text-slate-200">Analisar música e alinhar letra</strong> (ou em{' '}
              <strong className="text-slate-200">Gerar 3 conceitos criativos</strong> após a análise) para que os
              agentes de Pesquisa e Direção Criativa criem as 3 propostas comparáveis.
            </div>
          ) : null}
        </div>
      </section>

      {/* Bloco 3: Bíblia Visual & Fontes Pesquisadas */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <section className="min-w-0 rounded-2xl border border-white/10 bg-[#0b1216] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-semibold text-white">
              <BookOpen className="h-4 w-4 text-emerald-400" />
              Bíblia Visual {snapshot.visualBible ? `(v${snapshot.visualBible.version})` : ''}
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              {snapshot.run.approvedConceptId && !hasGeneratedPaidRef ? (
                <button
                  type="button"
                  disabled={isArtDirectionBusy || analyzing || generatingConcepts}
                  onClick={() => void handleRunArtDirection(Boolean(snapshot.visualBible))}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${
                    isArtDirectionMissing
                      ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                      : 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                  }`}
                >
                  {isArtDirectionBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  {isArtDirectionBusy
                    ? 'Executando Direção de Arte...'
                    : isArtDirectionMissing
                      ? 'Executar Direção de Arte Automática'
                      : 'Regenerar Direção de Arte'}
                </button>
              ) : null}
              {referenceNodesCount > 0 && onOpenReferencesTab ? (
                <button
                  type="button"
                  onClick={onOpenReferencesTab}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10"
                >
                  Ver Referências ({referenceNodesCount})
                </button>
              ) : null}
            </div>
          </div>

          {isArtDirectionBusy ? (
            <div className="mt-3 flex items-center gap-3 rounded-xl border border-sky-500/30 bg-sky-500/10 px-3.5 py-2.5 text-xs text-sky-100">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-sky-300" />
              <div>
                <div className="font-semibold">Direção de Arte Automática em andamento (0 créditos pagos)</div>
                <div className="mt-0.5 text-sky-200/90">{liveStageText}</div>
              </div>
            </div>
          ) : snapshot.run.lastCheckpointStep === 'art_direction_failed' && snapshot.run.errorMessage ? (
            <div className="mt-3 flex items-start gap-2.5 rounded-xl border border-rose-500/35 bg-rose-950/50 px-3.5 py-2.5 text-xs text-rose-100">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <div>{snapshot.run.errorMessage}</div>
            </div>
          ) : null}

          {snapshot.visualBible ? (
            <div className="mt-4 space-y-3.5 text-xs text-slate-300">
              {snapshot.visualBible.visualConceptSummary ? (
                <div>
                  <div className="font-semibold text-slate-100">Conceito Visual Detalhado</div>
                  <p className="mt-0.5 leading-relaxed text-slate-300">{snapshot.visualBible.visualConceptSummary}</p>
                </div>
              ) : null}

              <div>
                <div className="font-semibold text-slate-100">Cenário Original & Planta Espacial</div>
                <p className="mt-0.5 leading-relaxed text-slate-400">{snapshot.visualBible.geographyAndFloorPlan}</p>
              </div>

              <div>
                <div className="font-semibold text-slate-100">Direção de Fotografia & Iluminação</div>
                <p className="mt-0.5 leading-relaxed text-slate-400">{snapshot.visualBible.lightingDirection}</p>
              </div>

              <div>
                <div className="font-semibold text-slate-100">Materiais & Paleta Cromática</div>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {snapshot.visualBible.materialsAndPalette.map((m: string, i: number) => (
                    <span key={i} className="rounded-md bg-white/5 px-2 py-0.5 text-[11px] text-slate-300">
                      {m}
                    </span>
                  ))}
                </div>
              </div>

              {Object.keys(snapshot.visualBible.wardrobeByRole ?? {}).length > 0 ? (
                <div>
                  <div className="font-semibold text-slate-100">Figurinos Inéditos desta Produção</div>
                  <div className="mt-1.5 space-y-1.5">
                    {Object.entries(snapshot.visualBible.wardrobeByRole).map(([role, look]) => (
                      <div key={role} className="rounded-xl border border-white/5 bg-black/30 px-3 py-2 text-[11px]">
                        <span className="font-semibold text-emerald-300">{role}:</span>{' '}
                        <span className="text-slate-300">{look}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {snapshot.visualBible.microphoneSpec ? (
                <div>
                  <div className="font-semibold text-slate-100">Microfone & Acessórios</div>
                  <p className="mt-0.5 text-slate-400">{snapshot.visualBible.microphoneSpec}</p>
                </div>
              ) : null}

              {snapshot.visualBible.instrumentsAndLineupNote ? (
                <div>
                  <div className="font-semibold text-slate-100">Instrumentos & Verificação da Banda Oficial</div>
                  <p className="mt-0.5 text-slate-400">{snapshot.visualBible.instrumentsAndLineupNote}</p>
                </div>
              ) : null}

              {snapshot.visualBible.stagePositionsRule ? (
                <div>
                  <div className="font-semibold text-slate-100">Posicionamento Espacial dos Artistas</div>
                  <p className="mt-0.5 text-slate-400">{snapshot.visualBible.stagePositionsRule}</p>
                </div>
              ) : null}

              <div>
                <div className="font-semibold text-slate-100">Plano de Câmeras & Óptica</div>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-slate-400">
                  {snapshot.visualBible.plausibleOpticsAndFramings.map((o: string, i: number) => (
                    <li key={`opt-${i}`}>{o}</li>
                  ))}
                  {(snapshot.visualBible.cameraRules ?? []).map((r: string, i: number) => (
                    <li key={`cam-${i}`}>{r}</li>
                  ))}
                </ul>
              </div>

              {snapshot.visualBible.continuityRules && snapshot.visualBible.continuityRules.length > 0 ? (
                <div>
                  <div className="font-semibold text-slate-100">Regras de Continuidade Visual</div>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-slate-400">
                    {snapshot.visualBible.continuityRules.map((rule: string, i: number) => (
                      <li key={`cont-${i}`}>{rule}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {snapshot.visualBible.plannedReferencesCount ? (
                <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] px-3 py-2 text-[11px] text-emerald-200">
                  <strong>{snapshot.visualBible.plannedReferencesCount} referências planejadas</strong> no grafo ·
                  Estimativa Google Flow:{' '}
                  <strong>~{snapshot.visualBible.estimatedReferenceCreditsTotal ?? 0} créditos</strong> (0 gastos até
                  autorização explícita na aba Referências).
                </div>
              ) : null}
            </div>
          ) : (
            <div className="mt-3 rounded-xl border border-dashed border-white/10 p-4 text-xs text-slate-400">
              {snapshot.run.approvedConceptId ? (
                <p>
                  O conceito já está aprovado, mas a <strong>Bíblia Visual</strong> e a{' '}
                  <strong>Árvore de Dependências</strong> ainda não foram geradas. Clique em{' '}
                  <strong className="text-emerald-300">Executar Direção de Arte Automática</strong> acima para que os
                  especialistas criem tudo automaticamente.
                </p>
              ) : (
                <p>
                  Ao clicar em <strong>Aprovar conceito</strong>, os especialistas de Direção de Arte, Cenografia,
                  Figurino, Fotografia, Continuidade e Prompts criarão automaticamente a Bíblia Visual e a árvore de
                  referências.
                </p>
              )}
            </div>
          )}
        </section>

        <section className="min-w-0 rounded-2xl border border-white/10 bg-[#0b1216] p-5">
          <h2 className="flex items-center gap-2 text-base font-semibold text-white">
            <Globe className="h-4 w-4 text-emerald-400" />
            Fontes Audiovisuais Pesquisadas ({snapshot.researchSources.length})
          </h2>
          <div className="mt-3 space-y-2.5">
            {snapshot.researchSources.map((src) => (
              <div key={src.id} className="min-w-0 rounded-xl border border-white/10 bg-black/30 p-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 break-words font-semibold text-white">{src.title}</div>
                  <span className="shrink-0 rounded bg-white/10 px-2 py-0.5 text-[10px] text-slate-300">
                    {src.accessMode === 'visual_inspected' ? 'Inspecionada visualmente' : 'Metadados/Artigo'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void api.system.openPath(src.url)}
                  className="mt-1 inline-flex max-w-full items-center gap-1 break-all text-left text-[11px] text-emerald-400 hover:underline"
                >
                  <ExternalLink className="h-3 w-3 shrink-0" />
                  <span className="break-all">{src.url}</span>
                </button>
                <p className="mt-1.5 text-[11px] text-slate-400">{src.observation}</p>
                <p className="mt-1 text-[11px] text-slate-300">
                  <strong>Adaptação original:</strong> {src.originalAdaptation}
                </p>
              </div>
            ))}
            {snapshot.researchSources.length === 0 ? (
              <p className="text-xs text-slate-400">Nenhuma fonte de pesquisa registrada nesta execução.</p>
            ) : null}
          </div>
        </section>
      </div>
    </div>
  )
}
