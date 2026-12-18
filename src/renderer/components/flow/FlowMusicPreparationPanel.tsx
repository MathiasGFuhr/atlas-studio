import { useEffect, useRef, useState } from 'react'
import { AudioLines, Download, FileAudio, Scissors, Sparkles } from 'lucide-react'
import type { MusicTrack } from '@shared/musicAnalysis'
import { MUSIC_INTERVAL_LABELS, musicPlanEntries, type FlowMusicPlan, type FlowMusicSnapshot } from '@shared/flowMusic'
import type { FlowBatchImportEntry, FlowVideoBatch } from '@shared/flowVideo'
import { parseFlowPromptsForImport } from '@shared/scenePromptImport'
import { getAtlasApi } from '../../lib/api'
import { Button } from '../Button'
import { useToast } from '../Toast'
import { readFlowSource } from '../../lib/flowPromptSource'

const time = (v: number) => `${Math.floor(v / 60)}:${(v % 60).toFixed(2).padStart(5, '0')}`
const field = 'w-full rounded-md border border-border bg-input px-3 py-2 text-sm text-text'

export function FlowMusicPreparationPanel({ projectId, batches, onCreateScenes }: {
  projectId: string; batches: FlowVideoBatch[]
  onCreateScenes: (title: string, mode: 'image_only' | 'direct_video', entries: FlowBatchImportEntry[]) => Promise<void>
}) {
  const api = getAtlasApi()
  const { push, pushError } = useToast()
  const [tracks, setTracks] = useState<MusicTrack[]>([])
  const [trackId, setTrackId] = useState('')
  const [language, setLanguage] = useState('en')
  const [limit, setLimit] = useState(8)
  const [snapshot, setSnapshot] = useState<FlowMusicSnapshot | null>(null)
  const [plan, setPlan] = useState<FlowMusicPlan | null>(null)
  const [prompts, setPrompts] = useState<string[]>([])
  const [mode, setMode] = useState<'image_only' | 'direct_video'>('image_only')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [audioUrl, setAudioUrl] = useState('')
  const audio = useRef<HTMLAudioElement>(null)
  const stopAt = useRef<number | null>(null)
  const loadedId = useRef('')
  const actionLock = useRef(false)
  const activeTrack = useRef('')
  activeTrack.current = trackId

  function applyPlan(next: FlowMusicPlan | null) {
    setPlan(next)
    if (loadedId.current !== (next?.id ?? '')) {
      loadedId.current = next?.id ?? ''
      setPrompts(next?.cuts.map(() => '') ?? [])
      if (next) { setLanguage(next.language); setLimit(next.maxCutSec) }
    }
  }
  useEffect(() => {
    let alive = true
    api.music.list({ projectId }).then(result => {
      if (!alive) return
      setTracks(result)
      setTrackId(result[0]?.id ?? '')
    }).catch(error => { if (alive) pushError(error, 'Não foi possível listar as músicas.') }).finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [api, projectId])
  useEffect(() => {
    let alive = true
    setSnapshot(null); setAudioUrl(''); applyPlan(null)
    if (!trackId) return
    let reading = false
    const refresh = async () => {
      if (reading) return
      reading = true
      try {
        const next = await api.flowVideo.getMusicPlan(projectId, trackId)
        if (alive) { setSnapshot(next); applyPlan(next.plan) }
      } catch (err) {
        if (alive) setSnapshot({ plan: null, running: false, progress: null, percent: null, error: err instanceof Error ? err.message : 'Áudio indisponível.' })
      } finally { reading = false }
    }
    void refresh()
    api.music.previewUrl(trackId).then(url => { if (alive) setAudioUrl(url) }).catch(() => {})
    const timer = window.setInterval(refresh, 1500)
    return () => { alive = false; window.clearInterval(timer) }
  }, [api, projectId, trackId])

  const running = busy || !!snapshot?.running
  async function action(run: () => Promise<void>) {
    if (actionLock.current || snapshot?.running) return
    actionLock.current = true; setBusy(true)
    try { await run() } catch (err) { pushError(err, 'Não foi possível concluir a operação.') }
    finally { actionLock.current = false; setBusy(false) }
  }
  const alreadyImported = !!plan && batches.some(batch => batch.scenes.some(scene => scene.settings.musicTiming?.planId === plan.id && scene.mode === mode))
  function fillPrompts() {
    if (!plan) return
    const imported = parseFlowPromptsForImport(readFlowSource(projectId))
    const byNumber = new Map(imported.map((item) => [item.number, item]))
    setPrompts(old => plan.cuts.map((cut, i) => {
      const item = byNumber.get(cut.sceneNumber)
      return old[i] || item?.text || ''
    }))
  }
  return (
    <div className="space-y-5" data-testid="flow-music-preparation">
      <header>
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight"><AudioLines className="h-5 w-5 text-accent" /> Análise e cortes da música</h1>
        <p className="mt-1 text-sm text-muted">Identifique as frases vocais e trechos instrumentais, confira os cortes e prepare cenas no Flow sem iniciar gerações.</p>
      </header>
      <section className="space-y-4 rounded-xl border border-border-soft bg-surface p-4">
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_150px_155px_auto] md:items-end">
          <label className="space-y-1 text-xs text-muted">Música<select className={field} value={trackId} disabled={running || loading} onChange={e => setTrackId(e.target.value)}><option value="">{loading ? 'Carregando…' : 'Selecione a música'}</option>{tracks.map(t => <option value={t.id} key={t.id}>{t.name}</option>)}</select></label>
          <label className="space-y-1 text-xs text-muted">Idioma da voz<select className={field} value={language} disabled={running} onChange={e => setLanguage(e.target.value)}>{[['en','Inglês'],['pt','Português'],['es','Espanhol'],['de','Alemão'],['fr','Francês']].map(([v,l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label className="space-y-1 text-xs text-muted">Limite por corte<select className={field} value={limit} disabled={running} onChange={e => setLimit(Number(e.target.value))}>{[4,6,8].map(n => <option key={n} value={n}>{n} segundos</option>)}</select></label>
          <Button disabled={running || !trackId} icon={<Scissors className="h-4 w-4" />} onClick={() => void action(async () => {
            const id = trackId
            const next = await api.flowVideo.analyzeMusic({ projectId, trackId: id, language, maxCutSec: limit })
            if (activeTrack.current === id) applyPlan(next)
            push('Cortes da música calculados.', 'success')
          })}>{running ? 'Processando…' : 'Analisar música'}</Button>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="secondary" disabled={running} icon={<FileAudio className="h-4 w-4" />} onClick={() => void action(async () => {
            const imported = await api.music.import(projectId)
            if (imported) { setTracks(await api.music.list({ projectId })); setTrackId(imported.id) }
          })}>Importar música</Button>
          {audioUrl && <audio ref={audio} className="h-10 max-w-full flex-1" controls preload="metadata" src={audioUrl} onSeeked={() => { if (stopAt.current !== null && audio.current && audio.current.currentTime >= stopAt.current) stopAt.current = null }} onTimeUpdate={() => { if (audio.current && stopAt.current !== null && audio.current.currentTime >= stopAt.current) { audio.current.pause(); stopAt.current = null } }} />}
        </div>
        {snapshot?.running && <div className="space-y-2 text-sm" role="status"><div className="flex justify-between text-muted"><span>{snapshot.progress ?? 'Analisando…'}</span>{snapshot.percent !== null && <span>{Math.round(snapshot.percent)}%</span>}</div><progress className="h-2 w-full accent-accent" max={100} value={snapshot.percent ?? undefined} /></div>}
        {!!snapshot?.error && <p role="alert" className="text-sm text-caution">{snapshot.error}</p>}
      </section>
      {plan && <section className="space-y-4 rounded-xl border border-border-soft bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="text-sm font-semibold">{plan.trackName}</h2><p className="mt-1 text-xs text-muted">{plan.cuts.length} cortes · {time(plan.durationSec)} {plan.bpm ? ` · ${Math.round(plan.bpm)} BPM` : ''} · {plan.cuts.filter(c => c.needsHumanReview || c.intervalClass === 'uncertain').length} para revisar</p></div>
          <Button variant="secondary" disabled={running} icon={<Download className="h-4 w-4" />} onClick={() => void action(async () => {
            const folder = await api.flowVideo.exportMusicCuts(projectId, trackId, plan.id)
            push(`Cortes WAV salvos em ${folder}`, 'success')
          })}>Exportar cortes WAV</Button>
        </div>
        {plan.qcWarning && <p role="alert" className="rounded-md border border-caution/40 p-2 text-xs text-caution">{plan.qcWarning}</p>}
        <div className="flex h-4 overflow-hidden rounded-md bg-input" aria-label="Mapa dos cortes">
          {plan.cuts.map(c => <div key={c.sceneNumber} title={`Corte ${c.sceneNumber}: ${MUSIC_INTERVAL_LABELS[c.intervalClass]} · ${time(c.editStartSec)}`} style={{ flex: c.editDurationSec }} className={`border-r border-surface ${c.needsHumanReview || c.intervalClass === 'uncertain' ? 'bg-caution/60' : c.requiresLipSync ? 'bg-accent/80' : 'bg-info/60'}`} />)}
        </div>
        <div className="flex flex-wrap items-center gap-3 border-t border-border-soft pt-4">
          <label className="flex items-center gap-2 text-xs text-muted">Criar cenas de<select className={field} value={mode} onChange={e => setMode(e.target.value as typeof mode)} disabled={running}><option value="image_only">Imagem</option><option value="direct_video">Vídeo direto (8s)</option></select></label>
          <Button variant="secondary" disabled={running} icon={<Sparkles className="h-4 w-4" />} onClick={fillPrompts}>Usar prompts do roteiro</Button>
          <span className="text-xs text-muted">Revise os prompts. As cenas começam sem referências automáticas.</span>
        </div>
        <div className="max-h-[560px] space-y-2 overflow-y-auto">
          {plan.cuts.map((cut, i) => <div key={cut.sceneNumber} className="grid gap-3 rounded-lg border border-border-soft bg-input/40 p-3 md:grid-cols-[190px_minmax(0,1fr)_minmax(0,1.25fr)]">
            <div className="space-y-1"><div className="flex flex-wrap items-center gap-2 text-xs"><strong>Corte {String(cut.sceneNumber).padStart(2,'0')}</strong><span className={cut.needsHumanReview ? 'text-caution' : 'text-muted'}>{MUSIC_INTERVAL_LABELS[cut.intervalClass]}</span></div><p className="font-mono text-xs text-muted">{time(cut.editStartSec)} – {time(cut.editEndSec)} · {cut.editDurationSec.toFixed(2)}s</p><button className="text-xs text-accent hover:underline disabled:opacity-40" disabled={!audioUrl} onClick={() => { if (audio.current) { audio.current.currentTime = cut.editStartSec; stopAt.current = cut.editEndSec; void audio.current.play().catch(() => {}) } }}>Ouvir trecho</button></div>
            <div className="text-xs leading-relaxed text-muted">{cut.section && <p className="font-medium text-text">{cut.section}</p>}{cut.lyricExcerpt || 'Sem letra alinhada neste trecho.'}{cut.needsHumanReview && <p className="mt-1 text-caution">Confira a classificação.</p>}</div>
            <textarea aria-label={`Prompt do corte ${cut.sceneNumber}`} className={`${field} min-h-16 resize-y`} placeholder="Descreva a cena deste trecho…" value={prompts[i] ?? ''} disabled={running} onChange={e => setPrompts(old => old.map((p, idx) => idx === i ? e.target.value : p))} />
          </div>)}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-soft pt-3">
          <p className="text-xs text-muted">{alreadyImported ? 'Este plano já está em um lote deste tipo.' : 'Os horários de edição permanecem vinculados às cenas; nenhum crédito do Flow será consumido agora.'}</p>
          <Button disabled={running || alreadyImported || prompts.length !== plan.cuts.length || prompts.some(p => !p.trim())} onClick={() => void action(async () => {
            const first = Math.max(0, ...batches.flatMap(b => b.scenes.map(s => s.sceneNumber))) + 1
            await onCreateScenes(`Música · ${plan.trackName}`, mode, musicPlanEntries(plan, mode, prompts, first))
          })}>Criar lote de {mode === 'image_only' ? 'imagens' : 'vídeos'}</Button>
        </div>
      </section>}
    </div>
  )
}
