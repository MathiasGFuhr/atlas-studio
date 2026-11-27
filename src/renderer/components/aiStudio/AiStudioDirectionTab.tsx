import { useState } from 'react'
import {
  AudioWaveform,
  BookOpen,
  CheckCircle2,
  Download,
  ExternalLink,
  Globe,
  Loader2,
  Pencil,
  Save,
  Sparkles,
} from 'lucide-react'
import type { AiStudioIpcWorkspaceSnapshot } from '@shared/aiStudio/ipcTypes'
import { getAtlasApi } from '../../lib/api'

export function AiStudioDirectionTab({
  snapshot,
  onSnapshotChange,
  onNotify,
}: {
  snapshot: AiStudioIpcWorkspaceSnapshot
  onSnapshotChange: (next: AiStudioIpcWorkspaceSnapshot) => void
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
}) {
  const api = getAtlasApi()
  const [analyzing, setAnalyzing] = useState(false)
  const [approvingId, setApprovingId] = useState<string | null>(null)
  const [approvalNote, setApprovalNote] = useState('Aprovo este conceito criativo para planejamento detalhado.')
  const [editingCueIdx, setEditingCueIdx] = useState<number | null>(null)
  const [cueDraft, setCueDraft] = useState<{ start: string; end: string; text: string }>({
    start: '0',
    end: '0',
    text: '',
  })

  async function handleAnalyze() {
    setAnalyzing(true)
    try {
      const res = await api.aiStudio.runMusicAnalysis(snapshot.run.id)
      onSnapshotChange(res.snapshot)
      onNotify('Análise musical, alinhamento de letra e plano natural de cortes concluídos.')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setAnalyzing(false)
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
      onNotify('Conceito aprovado para planejamento (geração paga permanece bloqueada até autorização explícita).')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setApprovingId(null)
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
                ? `Faixa master: ${snapshot.track.name} · ${snapshot.track.duration.toFixed(2)}s · ${snapshot.track.captions.length} cues (${snapshot.track.lowConfidenceCueCount} sinalizados para revisão)`
                : 'Nenhuma faixa vinculada ainda.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleAnalyze()}
              disabled={analyzing || !snapshot.track}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              {analyzing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              {analyzing ? 'Analisando...' : 'Analisar música e alinhar letra'}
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
          <div className="mt-4 max-h-64 overflow-auto rounded-xl border border-white/10 bg-black/30">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[#0d161b] text-[11px] uppercase text-slate-400">
                <tr>
                  <th className="px-3 py-2">#</th>
                  <th className="px-3 py-2">Início</th>
                  <th className="px-3 py-2">Fim</th>
                  <th className="px-3 py-2">Trecho</th>
                  <th className="px-3 py-2 text-right">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {snapshot.track.captions.map((cue, idx) => {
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
          <input
            value={approvalNote}
            onChange={(e) => setApprovalNote(e.target.value)}
            placeholder="Nota humana de aprovação do conceito..."
            className="w-full max-w-sm rounded-xl border border-white/10 bg-black/40 px-3 py-1.5 text-xs text-white"
          />
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
          {snapshot.concepts.map((c) => {
            const approved = c.status === 'approved' || snapshot.run.approvedConceptId === c.id
            return (
              <div
                key={c.id}
                className={`flex flex-col justify-between rounded-2xl border p-4 ${
                  approved
                    ? 'border-emerald-500/50 bg-emerald-500/[0.06]'
                    : 'border-white/10 bg-black/30'
                }`}
              >
                <div className="space-y-2.5">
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
              Nenhum conceito salvo ainda. Execute a análise musical ou gere os 3 conceitos via Antigravity MCP.
            </div>
          ) : null}
        </div>
      </section>

      {/* Bloco 3: Bíblia Visual & Fontes Pesquisadas */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-white/10 bg-[#0b1216] p-5">
          <h2 className="flex items-center gap-2 text-base font-semibold text-white">
            <BookOpen className="h-4 w-4 text-emerald-400" />
            Bíblia Visual {snapshot.visualBible ? `(v${snapshot.visualBible.version})` : ''}
          </h2>
          {snapshot.visualBible ? (
            <div className="mt-3 space-y-3 text-xs text-slate-300">
              <div>
                <div className="font-semibold text-slate-200">Geografia & Planta</div>
                <p className="mt-0.5 text-slate-400">{snapshot.visualBible.geographyAndFloorPlan}</p>
              </div>
              <div>
                <div className="font-semibold text-slate-200">Direção de Iluminação</div>
                <p className="mt-0.5 text-slate-400">{snapshot.visualBible.lightingDirection}</p>
              </div>
              <div>
                <div className="font-semibold text-slate-200">Materiais & Paleta</div>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {snapshot.visualBible.materialsAndPalette.map((m: string, i: number) => (
                    <span key={i} className="rounded-md bg-white/5 px-2 py-0.5 text-[11px] text-slate-300">
                      {m}
                    </span>
                  ))}
                </div>
              </div>
              <div>
                <div className="font-semibold text-slate-200">Óptica & Enquadramentos</div>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-slate-400">
                  {snapshot.visualBible.plausibleOpticsAndFramings.map((o: string, i: number) => (
                    <li key={i}>{o}</li>
                  ))}
                </ul>
              </div>
            </div>
          ) : (
            <p className="mt-3 text-xs text-slate-400">
              A Bíblia Visual será registrada após aprovação do conceito.
            </p>
          )}
        </section>

        <section className="rounded-2xl border border-white/10 bg-[#0b1216] p-5">
          <h2 className="flex items-center gap-2 text-base font-semibold text-white">
            <Globe className="h-4 w-4 text-emerald-400" />
            Fontes Audiovisuais Pesquisadas ({snapshot.researchSources.length})
          </h2>
          <div className="mt-3 max-h-72 space-y-2.5 overflow-auto pr-1">
            {snapshot.researchSources.map((src) => (
              <div key={src.id} className="rounded-xl border border-white/10 bg-black/30 p-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="font-semibold text-white">{src.title}</div>
                  <span className="shrink-0 rounded bg-white/10 px-2 py-0.5 text-[10px] text-slate-300">
                    {src.accessMode === 'visual_inspected' ? 'Inspecionada visualmente' : 'Metadados/Artigo'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void api.system.openPath(src.url)}
                  className="mt-1 inline-flex items-center gap-1 text-[11px] text-emerald-400 hover:underline"
                >
                  <ExternalLink className="h-3 w-3" />
                  {src.url}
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
