import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronRight, Clapperboard, Copy, Film, FolderOpen, ImagePlus, Loader2, Music2, Plus, RefreshCw, Sparkles, Upload } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import {
  availableSeedanceShots, hasAudience, hasBand, isDuo,
  SEEDANCE_FORMATS, SEEDANCE_FORMAT_LABELS, SEEDANCE_VOCALIST_FOCUSES,
  seedanceFormatLabel, seedanceFormationLabel, seedanceRoleLabel, seedanceShotLabel, seedanceVisualDirection, seedanceVocalistLabel,
  type SeedanceFormat, type SeedanceRole, type SeedanceShot, type SeedanceVocalistFocus, type SeedanceWorkspace,
} from '../../shared/seedance/director'
import type { Channel, Project } from '../../shared/types'
import { getAtlasApi } from '../lib/api'
import { useConfirm } from '../hooks/useConfirm'
import { PageShell } from '../components/PageShell'
import { toLocalAtlasMediaUrl } from '../components/aiStudio/AiStudioMediaPreview'
import { LiveDirectorFlowStudio } from '../components/liveDirector/LiveDirectorFlowStudio'

const primary = 'inline-flex items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
const secondary = 'inline-flex items-center justify-center gap-2 rounded-lg bg-elevated px-3 py-2 text-sm font-medium text-text hover:bg-hover disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
const field = 'min-w-0 w-full rounded-lg border border-border-soft bg-input px-3 py-2.5 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
const panel = 'min-w-0 rounded-2xl bg-card p-5 shadow-card'
const activeStatuses = new Set(['queued', 'generating_image', 'generating_video'])
const time = (n: number) => `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, '0')}`
const labels: Record<string, string> = { pending: 'Pendente', draft: 'Preparada', queued: 'Na fila', generating_image: 'Gerando imagem', waiting_image_approval: 'Aguardando aprovação', approved: 'Aprovada', completed: 'Concluída', failed: 'Falhou', cancelled: 'Cancelada', paused: 'Pausada' }

export function SeedanceDirectorPage() {
  const api = getAtlasApi()
  const { confirm, dialog: confirmDialog } = useConfirm()
  const [params, setParams] = useSearchParams()
  const projectId = params.get('show') ?? ''
  const [projects, setProjects] = useState<Project[]>([])
  const [channels, setChannels] = useState<Channel[]>([])
  const [artistFilter, setArtistFilter] = useState('')
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [newArtist, setNewArtist] = useState('')
  const [workspace, setWorkspace] = useState<SeedanceWorkspace | null>(null)
  const [brief, setBrief] = useState('')
  const [audience, setAudience] = useState(true)
  const [withBand, setWithBand] = useState(true)
  const [duo, setDuo] = useState(false)
  const [secondaryChannelId, setSecondaryChannelId] = useState('')
  const [format, setFormat] = useState<SeedanceFormat>('show')
  const [language, setLanguage] = useState<'pt' | 'en' | 'es' | 'auto'>('pt')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [tab, setTab] = useState<'music' | 'references' | 'flow' | 'scenes'>('music')
  const [flowReloadNonce, setFlowReloadNonce] = useState(0)
  const [sceneId, setSceneId] = useState('')
  const [promptDraft, setPromptDraft] = useState('')
  const active = useRef(projectId)
  active.current = projectId

  const loadProjects = useCallback(async () => {
    const [p, c] = await Promise.all([api.projects.list({ workspace: 'music' }), api.channels.list()])
    setProjects(p); setChannels(c)
  }, [api])
  useEffect(() => { void loadProjects().catch(e => setError(String(e.message ?? e))) }, [loadProjects])
  useEffect(() => {
    setWorkspace(null); setError(''); setNotice(''); setTab('music'); setSceneId(''); setBrief(''); setAudience(true); setWithBand(true); setDuo(false); setSecondaryChannelId(''); setFormat('show')
    if (!projectId) return
    let cancelled = false
    let initialized = false
    const load = async () => {
      try {
        const next = await api.seedance.getWorkspace(projectId)
        if (!cancelled && active.current === projectId) {
          setWorkspace(next)
          if (!initialized && next.plan) {
            setBrief(next.plan.brief)
            setAudience(hasAudience(next.plan.artContext))
            setWithBand(hasBand(next.plan.artContext))
            setDuo(isDuo(next.plan.artContext))
            setSecondaryChannelId(next.plan.artContext.secondaryChannelId ?? '')
            setFormat(next.plan.artContext.format ?? 'show')
          }
          initialized = true
        }
      } catch (err) {
        if (!cancelled && active.current === projectId) setError(err instanceof Error ? err.message : String(err))
      }
    }
    void load()
    const timer = window.setInterval(() => { void load() }, 3000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [api, projectId])

  const plan = workspace?.plan
  const selected = projects.find(p => p.id === projectId)
  const approved = workspace?.references.filter(r => r.filePath).length ?? 0
  const videos = plan?.scenes.filter(s => s.videoPath).length ?? 0
  const vocalCount = plan?.scenes.filter(s => s.shot === 'vocal').length ?? 0
  const scene = plan?.scenes.find(s => s.id === sceneId) ?? plan?.scenes[0]
  useEffect(() => { setPromptDraft(scene?.prompt ?? '') }, [scene?.id, scene?.prompt])
  const isBusy = Boolean(busy || workspace?.progress)
  const run = async (key: string, action: () => Promise<void>) => {
    if (busy) return
    setBusy(key); setError(''); setNotice('')
    try { await action() } catch (err) { setError((err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '')) }
    finally { setBusy(null) }
  }
  const chooseProject = (id: string) => { setParams(id ? { show: id } : {}); setBrief('') }
  const update = (next: SeedanceWorkspace) => { if (active.current === projectId) setWorkspace(next) }
  const copy = async (value: string, message = 'Copiado.') => {
    try { if (await api.system.copyText(value)) setNotice(message); else setError('Não foi possível copiar.') }
    catch { setError('Não foi possível copiar.') }
  }
  const upload = () => void run('music', async () => {
    if (!projectId) throw new Error('Escolha um projeto musical.')
    const audioPath = await api.dialog.selectAudio({ projectId })
    if (!audioPath) return
    if (plan && !(await confirm({ title: 'Preparar outra versão?', message: 'A música será analisada de novo. A versão anterior fica salva na pasta do Seedance.', confirmLabel: 'Preparar versão' }))) return
    const next = await api.seedance.analyze({
      projectId, audioPath, brief, language, audience, withBand, duo, format,
      secondaryChannelId: duo && secondaryChannelId ? secondaryChannelId : null,
    })
    update(next); setSceneId(''); setTab('references'); setNotice('Música analisada. Cortes e prompts salvos na pasta do projeto.')
    void loadProjects().catch(() => {})
  })
  const applyConfig = () => void run('config', async () => {
    if (!projectId || !plan) return
    const next = await api.seedance.updateConfig({
      projectId, brief, audience, withBand, duo, format,
      secondaryChannelId: duo && secondaryChannelId ? secondaryChannelId : null,
    })
    update(next); setTab('references'); setNotice('Configurações aplicadas ao plano. Referências e roteiro atualizados sem reanalisar o áudio.')
  })
  const importRef = (role: SeedanceRole, asSource: boolean) => void run(role, async () => {
    const filePath = await api.dialog.selectImage({ projectId })
    if (!filePath) return
    update(await api.seedance.importReference({ projectId, role, filePath, asSource }))
  })
  const sendToFlow = (role?: SeedanceRole, autoStart = true) => void run(role ?? 'flow_send', async () => {
    const res = await api.seedance.sendToFlow({ projectId, ...(role ? { role } : {}), autoStart })
    update(res.workspace)
    setFlowReloadNonce(n => n + 1)
    setTab('flow')
    if (res.autoStartError) {
      setError(res.autoStartError)
    } else if (res.startedCount > 0) {
      const skipped = res.skippedNotes.length > 0 ? ` (${res.skippedNotes.join(' ')})` : ''
      setNotice(`Geração iniciada no Estúdio Flow para ${res.startedCount} referência(s)!${skipped}`)
    } else if (res.sceneCount > 0) {
      setNotice(`${res.sceneCount} referência(s) preparada(s) no Estúdio Flow.`)
    } else {
      setNotice('Estúdio Flow aberto.')
    }
  })
  const syncFlowApproved = useCallback(async (silent = false) => {
    if (!projectId) return
    try {
      const res = await api.seedance.syncFlow(projectId)
      if (active.current === projectId) {
        setWorkspace(res.workspace)
        if (!silent) {
          setNotice(res.syncedCount > 0 ? `${res.syncedCount} imagem(ns) aprovada(s) sincronizada(s) para a pasta do projeto.` : 'Nenhuma nova imagem aprovada para sincronizar.')
        } else if (res.syncedCount > 0) {
          setNotice(`${res.syncedCount} referência(s) aprovada(s) sincronizada(s) automaticamente.`)
        }
      }
    } catch (err) {
      if (!silent && active.current === projectId) {
        setError((err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, ''))
      }
    }
  }, [api, projectId])
  const createProject = () => void run('create', async () => {
    const created = await api.projects.create({ name: newName.trim(), channelId: newArtist || null, projectType: 'music' })
    await loadProjects(); chooseProject(created.id); setCreating(false); setNewName('')
  })

  const formationValue = duo ? (withBand ? 'duo_band' : 'duo') : (withBand ? 'solo_band' : 'solo')
  const handleFormationChange = (next: string) => {
    const nextDuo = next === 'duo_band' || next === 'duo'
    const nextBand = next === 'solo_band' || next === 'duo_band'
    setDuo(nextDuo)
    setWithBand(nextBand)
    if (!nextDuo) setSecondaryChannelId('')
  }
  const secondaryChannelOptions = channels.filter(c => c.id !== selected?.channelId)
  const configDirty = Boolean(
    plan && (
      format !== (plan.artContext.format ?? 'show') ||
      audience !== hasAudience(plan.artContext) ||
      withBand !== hasBand(plan.artContext) ||
      duo !== isDuo(plan.artContext) ||
      (duo ? secondaryChannelId : '') !== (plan.artContext.secondaryChannelId ?? '') ||
      brief.trim() !== plan.brief.trim()
    ),
  )
  const curatedReferencePaths = useMemo(
    () => (plan?.references ?? []).flatMap(r => [r.filePath, r.sourcePath].filter((p): p is string => Boolean(p))),
    [plan],
  )
  const pendingReadyToGenerateCount = useMemo(() => {
    if (!workspace?.references) return 0
    const stageApproved = Boolean(workspace.references.find(r => r.role === 'stage')?.filePath)
    return workspace.references.filter(ref => {
      if (ref.filePath || !ref.prompt.trim() || activeStatuses.has(ref.status)) return false
      if ((ref.role === 'singer' || ref.role === 'co_singer' || ref.role === 'band') && !ref.sourcePath) return false
      if (ref.role === 'audience' && !stageApproved) return false
      return true
    }).length
  }, [workspace])
  const briefPlaceholder = format === 'acoustic'
    ? duo
      ? 'Ex.: gravação acústica intimista em sala de madeira quente, dupla com violões, luz de filamento âmbar; preserve a identidade dos dois artistas…'
      : 'Ex.: gravação acústica intimista em sala de madeira quente, luz de filamento âmbar, clima acolhedor; preserve a identidade do artista…'
    : duo
      ? 'Ex.: show intimista em teatro lotado com dupla, palco âmbar e azul, figurinos coordenados; preserve a identidade dos dois artistas…'
      : 'Ex.: show gospel intimista em teatro lotado, palco âmbar e azul, figurino elegante; preserve a identidade do artista…'

  return (
    <PageShell>
      {confirmDialog}
      <div className="mx-auto max-w-[1600px] space-y-5">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-medium text-muted"><Clapperboard className="h-4 w-4 text-accent" aria-hidden="true" /> Estúdio privado</div>
            <h1 className="mt-1 text-3xl font-bold tracking-tight text-text">Seedance Director</h1>
            <p className="mt-1 text-sm text-muted">Planejamento de show, cortes de 8–15s e direção cinematográfica para Seedance 2.0.</p>
          </div>
          <div className="flex flex-wrap gap-2"><button className={secondary} onClick={() => void run('dreamina', async () => { await api.system.openPath('https://dreamina.capcut.com/') })}>Abrir Dreamina <ChevronRight className="h-4 w-4" /></button>
          {plan && <button className={secondary} onClick={() => void run('folder', async () => { await api.seedance.openFolder(projectId) })}><FolderOpen className="h-4 w-4" /> Pasta de produção</button>}</div>
        </header>

        <section className="rounded-xl bg-card p-4">
          <div className="grid gap-3 lg:grid-cols-[minmax(180px,0.7fr)_minmax(250px,1.5fr)_auto] lg:items-end">
            <label className="space-y-1.5 text-sm text-muted">Filtrar por cantor
              <select aria-label="Filtrar cantor ou canal" className={field} value={artistFilter} disabled={isBusy} onChange={e => setArtistFilter(e.target.value)}>
                <option value="">Todos os cantores</option>{channels.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <label className="space-y-1.5 text-sm text-muted">Projeto musical
              <select className={field} aria-label="Projeto musical" value={projectId} disabled={isBusy} onChange={e => chooseProject(e.target.value)}>
                <option value="">Selecionar projeto</option>
                {projects.filter(p => !artistFilter || p.channelId === artistFilter || p.id === projectId).map(p => <option value={p.id} key={p.id}>{p.name}</option>)}
              </select>
            </label>
            <button className={secondary} disabled={isBusy} onClick={() => setCreating(!creating)}><Plus className="h-4 w-4" /> Novo projeto</button>
          </div>
          {creating && <div className="mt-4 grid gap-3 border-t border-border-soft pt-4 md:grid-cols-[1fr_1fr_auto] md:items-end">
            <label className="space-y-1 text-sm text-muted">Nome da música<input className={field} value={newName} onChange={e => setNewName(e.target.value)} /></label>
            <label className="space-y-1 text-sm text-muted">Cantor / canal<select className={field} value={newArtist} onChange={e => setNewArtist(e.target.value)}><option value="">Sem canal</option>{channels.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <button className={primary} disabled={!newName.trim() || isBusy} onClick={createProject}>Criar</button>
          </div>}
        </section>
        {error && <div role="alert" className="rounded-lg bg-danger-subtle px-4 py-3 text-sm text-danger">{error}</div>}
        {notice && <div role="status" className="rounded-lg bg-success-subtle px-4 py-3 text-sm text-success">{notice}</div>}
        {projectId && <>
          <nav aria-label="Etapas da produção Seedance" className="flex flex-wrap gap-1 rounded-xl bg-card p-1.5">
            {([{id:'music', label:'Música e cortes', meta: plan ? `${plan.scenes.length} cortes` : '', icon: Music2}, {id:'references', label:'Referências', meta: plan ? `${approved}/${plan.references.length}` : '', icon: ImagePlus}, {id:'flow', label:'Estúdio Flow', meta: plan?.flowBatchId ? 'Ativo' : '', icon: Sparkles}, {id:'scenes', label:'Tomadas Seedance', meta: plan ? `${videos}/${plan.scenes.length}` : '', icon: Film}] as const).map(t => {
              const Icon = t.icon
              return <button key={t.id} aria-current={tab === t.id ? 'step' : undefined} disabled={!plan && t.id !== 'music'} className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg px-3 py-3 text-left text-sm font-semibold focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40 ${tab === t.id ? 'bg-elevated text-text' : 'text-muted hover:bg-hover'}`} onClick={() => setTab(t.id)}><Icon className="h-4 w-4 shrink-0" /><span className="flex-1">{t.label}</span><span className="text-xs font-normal text-muted">{t.meta}</span></button>
            })}
          </nav>
          {tab === 'music' && <div className="grid gap-5 xl:grid-cols-[minmax(280px,0.8fr)_minmax(0,1.2fr)]">
            <section className={panel}>
              <h2 className="text-lg font-semibold text-text">Música original</h2>
              <p className="mt-1 text-sm text-muted">{selected?.name ?? 'Projeto selecionado'}</p>
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                <label className="space-y-1.5 text-sm text-muted">Formato
                  <select className={field} value={format} disabled={isBusy} onChange={e => setFormat(e.target.value as SeedanceFormat)}>
                    {SEEDANCE_FORMATS.map(key => <option key={key} value={key}>{SEEDANCE_FORMAT_LABELS[key]}</option>)}
                  </select>
                </label>
                <label className="space-y-1.5 text-sm text-muted">Plateia
                  <select className={field} value={audience ? 'yes' : 'no'} disabled={isBusy} onChange={e => setAudience(e.target.value === 'yes')}>
                    <option value="yes">Com plateia</option>
                    <option value="no">Sem plateia</option>
                  </select>
                </label>
                <label className="space-y-1.5 text-sm text-muted sm:col-span-2">Formação
                  <select className={field} value={formationValue} disabled={isBusy} onChange={e => handleFormationChange(e.target.value)}>
                    <option value="solo_band">Cantor(a) e banda</option>
                    <option value="solo">Somente cantor(a)</option>
                    <option value="duo_band">Dupla e banda</option>
                    <option value="duo">Somente dupla</option>
                  </select>
                </label>
                {duo && <label className="space-y-1.5 text-sm text-muted sm:col-span-2">2º cantor da dupla (opcional)
                  <select className={field} value={secondaryChannelId} disabled={isBusy} onChange={e => setSecondaryChannelId(e.target.value)}>
                    <option value="">Definir nas referências (ficha manual)</option>
                    {secondaryChannelOptions.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>}
              </div>
              <label className="mt-4 block space-y-1.5 text-sm text-muted">Direção artística <textarea className={field} rows={5} maxLength={1600} placeholder={briefPlaceholder} value={brief} onChange={e => setBrief(e.target.value)} disabled={isBusy} /></label>
              <label className="mt-4 block space-y-1.5 text-sm text-muted">Idioma da música<select className={field} value={language} onChange={e => setLanguage(e.target.value as typeof language)} disabled={isBusy}><option value="pt">Português</option><option value="en">Inglês</option><option value="es">Espanhol</option><option value="auto">Automático</option></select></label>
              <div className="mt-5 space-y-2.5">
                {plan && configDirty && (
                  <button className={`${primary} w-full`} disabled={isBusy} onClick={applyConfig}>
                    {busy === 'config' ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                    {busy === 'config' ? 'Aplicando configurações…' : 'Aplicar configurações ao plano'}
                  </button>
                )}
                <button className={`${plan && configDirty ? secondary : primary} w-full`} disabled={isBusy} onClick={upload}>
                  {busy === 'music' || workspace?.progress ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                  {busy === 'music' || workspace?.progress ? 'Preparando música…' : plan ? 'Enviar outra música' : 'Enviar música e criar cortes'}
                </button>
              </div>
              {workspace?.progress && <p role="status" className="mt-3 text-sm text-muted">{workspace.progress}</p>}
              <p className="mt-3 text-xs text-muted">A pasta do projeto é vinculada à pasta de origem da música; os cortes WAV, referências e prompts ficam em <strong>Seedance/</strong> dentro dela, separados do Live Director. Nenhum vídeo é gerado nesta etapa.</p>
            </section>
            <section className={panel}>
              {plan ? <>
                <h2 className="text-xl font-semibold text-text">{plan.title}</h2>
                <p className="mt-1 text-sm text-muted">{plan.artist} · {time(plan.durationSec)} {plan.bpm ? `· ${Math.round(plan.bpm)} BPM` : ''}</p>
                <p className="mt-2 text-sm text-muted">{seedanceFormatLabel(plan.artContext.format)} · {hasAudience(plan.artContext) ? 'Com plateia' : 'Sem plateia'} · {seedanceFormationLabel(plan.artContext)}</p>
                <p className="mt-1 truncate text-xs text-muted" title={plan.directory}>Pasta: {plan.directory}</p>
                <audio className="mt-4 w-full" controls preload="metadata" src={toLocalAtlasMediaUrl(plan.masterPath)} />
                <div className="mt-5 flex flex-wrap gap-4 text-sm text-muted"><span><strong className="text-text">{plan.scenes.length}</strong> tomadas</span><span><strong className="text-text">{vocalCount}</strong> vocais</span><span><strong className="text-text">{plan.scenes.length - vocalCount}</strong> B-rolls</span></div>
                {plan.analysisWarning && <p className="mt-3 text-sm text-warning">{plan.analysisWarning}</p>}
                <div className="mt-5 flex h-5 gap-0.5 overflow-hidden rounded-lg" aria-label="Timeline de tomadas">
                  {plan.scenes.map(s => <div key={s.id} title={`${s.id} · ${seedanceShotLabel(s.shot, plan.artContext)}${s.vocalist ? ` (${seedanceVocalistLabel(s.vocalist, plan.artContext)})` : ''} · ${time(s.startSec)}`} className={s.shot === 'vocal' ? 'bg-accent' : 'bg-track-video'} style={{ flex: s.durationSec }} />)}
                </div>
                <div className="mt-2 flex justify-between text-xs text-muted"><span>0:00</span><span>{time(plan.durationSec)}</span></div>
                <button className={`${secondary} mt-5`} onClick={() => setTab('references')}>Revisar referências <ChevronRight className="h-4 w-4" /></button>
              </> : <div className="grid min-h-60 place-items-center text-center"><div><Music2 className="mx-auto h-9 w-9 text-muted" /><h2 className="mt-4 text-lg font-semibold text-text">Nenhuma música preparada</h2><p className="mt-2 max-w-sm text-sm text-muted">Envie o áudio do projeto. O diretor organiza os cortes e as tomadas automaticamente.</p></div></div>}
            </section>
          </div>}
          {tab === 'references' && plan && <section className={panel}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><h2 className="text-xl font-semibold text-text">{plan.artContext.format === 'acoustic' ? 'Referências da gravação acústica' : plan.artContext.format === 'clip' ? 'Referências do clipe' : 'Referências do show'}</h2><p className="mt-1 text-sm text-muted">Gere pelo mesmo Estúdio Flow do Live Director ou importe imagens prontas. Aprovar no Estúdio Flow sincroniza automaticamente aqui.</p></div>
              <div className="flex flex-wrap gap-2">
                {pendingReadyToGenerateCount > 0 && (
                  <button className={primary} disabled={isBusy} onClick={() => sendToFlow(undefined, true)}>
                    {busy === 'flow_send' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                    Gerar pendentes no Estúdio Flow ({pendingReadyToGenerateCount})
                  </button>
                )}
                {plan.flowBatchId && (
                  <button className={secondary} disabled={isBusy} onClick={() => void run('sync', () => syncFlowApproved(false))}>
                    <RefreshCw className="h-4 w-4" /> Sincronizar aprovadas
                  </button>
                )}
                <button className={secondary} onClick={() => setTab('scenes')}>Ver tomadas <ChevronRight className="h-4 w-4" /></button>
              </div>
            </div>
            {configDirty && <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-warning-subtle px-4 py-3 text-sm text-text"><span>Há alterações de formato, formação ou 2º cantor ainda não aplicadas a este plano.</span><button className={primary} disabled={isBusy} onClick={applyConfig}>{busy === 'config' ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}Aplicar configurações agora</button></div>}
            <details className="mt-4 rounded-lg bg-elevated p-3 text-sm text-text"><summary className="cursor-pointer font-medium">Direção visual da produção</summary><p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-muted">{seedanceVisualDirection(plan.artContext)}</p></details>
            <div className="mt-5 grid gap-5 lg:grid-cols-2 2xl:grid-cols-3">
              {workspace?.references.map(ref => {
                const image = ref.previewPath || ref.filePath || ref.sourcePath
                const title = seedanceRoleLabel(ref.role, plan.artContext)
                const inFlight = activeStatuses.has(ref.status)
                const requiresSheet = ref.role === 'singer' || ref.role === 'co_singer' || ref.role === 'band'
                const needsSource = requiresSheet && !ref.sourcePath
                const needsStage = ref.role === 'audience' && !workspace.references.find(r => r.role === 'stage')?.filePath
                return <article key={ref.role} className="min-w-0 overflow-hidden rounded-xl bg-elevated">
                  <div className="relative aspect-video bg-input">{image ? <img src={toLocalAtlasMediaUrl(image, 720)} className="h-full w-full object-contain" alt={title} /> : <div className="grid h-full place-items-center text-muted"><ImagePlus className="h-8 w-8" aria-hidden="true" /></div>}</div>
                  <div className="space-y-3 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2"><h3 className="font-semibold text-text">{title}</h3><span className={`text-xs ${ref.status === 'approved' ? 'text-success' : 'text-muted'}`}>{ref.status === 'approved' && <Check className="mr-1 inline h-3 w-3" />}{labels[ref.status] || ref.status}</span></div>
                    <div className="flex flex-wrap gap-2">
                      {requiresSheet && <button className={secondary} disabled={isBusy || inFlight} onClick={() => importRef(ref.role, true)}>{ref.sourcePath ? 'Trocar ficha oficial' : 'Anexar ficha oficial'}</button>}
                      <button className={secondary} disabled={isBusy || inFlight} onClick={() => importRef(ref.role, false)}>Importar imagem pronta</button>
                      <button className={primary} disabled={isBusy || inFlight || needsSource || needsStage} onClick={() => sendToFlow(ref.role, true)}>{inFlight ? 'Gerando…' : ref.filePath || ref.previewPath ? 'Gerar outra no Flow' : 'Gerar no Estúdio Flow'}</button>
                      {ref.assetId && ref.previewPath && <button className={primary} disabled={isBusy || inFlight} onClick={() => void run(ref.role, async () => update(await api.seedance.approveReference({ projectId, role: ref.role, assetId: ref.assetId! })))}><Check className="h-4 w-4" /> Aprovar</button>}
                      <button className={secondary} onClick={() => void copy(ref.prompt)}><Copy className="h-4 w-4" /> Prompt</button>
                    </div>
                    {needsSource && <p className="text-xs text-warning">Anexe a ficha oficial para não inventar rostos.</p>}
                    {needsStage && <p className="text-xs text-warning">Aprove primeiro o cenário para manter a geometria do local.</p>}
                    {ref.error && <p className="break-words text-xs text-danger">{ref.error}</p>}
                  </div>
                </article>
              })}
            </div>
            <p className="mt-4 text-xs text-muted">A geração de imagens usa o mesmo Estúdio Flow embutido do Live Director (aprovar lá sincroniza direto para a pasta do projeto). A geração dos vídeos permanece manual no Seedance.</p>
          </section>}
          {tab === 'flow' && plan && (
            plan.flowProjectId ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-card px-4 py-3">
                  <p className="text-sm text-muted">Estúdio Flow embutido — aprove as imagens aqui para sincronizar automaticamente na aba <strong>Referências</strong> e em <strong>Seedance/referencias</strong>.</p>
                  <div className="flex flex-wrap gap-2">
                    <button className={secondary} disabled={isBusy} onClick={() => void run('sync', () => syncFlowApproved(false))}><RefreshCw className="h-4 w-4" /> Sincronizar aprovadas</button>
                    <button className={secondary} onClick={() => setTab('references')}>Voltar às referências</button>
                  </div>
                </div>
                <LiveDirectorFlowStudio
                  projectId={plan.flowProjectId}
                  activeBatchId={plan.flowBatchId}
                  initialTab="images"
                  reloadNonce={flowReloadNonce}
                  curatedReferencePaths={curatedReferencePaths}
                  onBack={() => setTab('references')}
                  onApprovedImagesChanged={() => void syncFlowApproved(true)}
                />
              </div>
            ) : (
              <section className={`${panel} grid min-h-72 place-items-center text-center`}>
                <div className="max-w-md space-y-4">
                  <Sparkles className="mx-auto h-9 w-9 text-accent" aria-hidden="true" />
                  <h2 className="text-lg font-semibold text-text">Estúdio Flow desta produção</h2>
                  <p className="text-sm text-muted">Envie as referências pendentes para abrir o mesmo Estúdio Flow embutido do Live Director (com FlowPilot, fila ao vivo, versões e aprovação em 1 clique).</p>
                  <div className="flex flex-wrap justify-center gap-2">
                    <button className={primary} disabled={isBusy} onClick={() => sendToFlow(undefined, true)}>
                      {busy === 'flow_send' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                      Enviar referências e iniciar no Flow
                    </button>
                    <button className={secondary} disabled={isBusy} onClick={() => sendToFlow(undefined, false)}>
                      Abrir Estúdio Flow sem iniciar
                    </button>
                  </div>
                </div>
              </section>
            )
          )}
          {tab === 'scenes' && plan && scene && <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(250px,0.7fr)_minmax(0,1.3fr)]">
            <section className={panel}>
              <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold text-text">Roteiro · {plan.scenes.length} cenas</h2><button className={secondary} onClick={() => void copy(plan.scenes.map(s => `Cena ${s.id} · ${s.generationSec}s\n${s.prompt}`).join('\n\n'), 'Todos os prompts copiados.')}><Copy className="h-4 w-4" /> Todos</button></div>
              <div className="mt-4 max-h-[65vh] space-y-1 overflow-y-auto">
                {plan.scenes.map(s => <button key={s.id} aria-pressed={scene.id === s.id} onClick={() => setSceneId(s.id)} className={`flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left focus-visible:ring-2 focus-visible:ring-accent ${scene.id === s.id ? 'bg-elevated' : 'hover:bg-hover'}`}><span className={`w-1 self-stretch rounded-full ${s.shot === 'vocal' ? 'bg-accent' : 'bg-track-video'}`} /><span className="font-semibold tabular-nums text-text">{s.id}</span><span className="min-w-0 flex-1"><span className="block truncate text-sm text-text">{seedanceShotLabel(s.shot, plan.artContext)}{s.vocalist ? ` · ${seedanceVocalistLabel(s.vocalist, plan.artContext)}` : ''}</span><span className="text-xs tabular-nums text-muted">{time(s.startSec)} – {time(s.endSec)}</span></span><span className="text-xs text-muted">{s.generationSec}s</span>{s.videoPath && <Check className="h-4 w-4 text-success" aria-label="Vídeo importado" />}</button>)}
              </div>
            </section>
            <section className={panel}>
              <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl font-semibold text-text">Cena {scene.id} · {seedanceShotLabel(scene.shot, plan.artContext)}{scene.vocalist ? ` · ${seedanceVocalistLabel(scene.vocalist, plan.artContext)}` : ''}</h2><p className="mt-1 text-sm text-muted">{scene.section} · vídeo {scene.generationSec}s · corte {scene.durationSec.toFixed(2)}s</p></div><button className={primary} onClick={() => void copy(promptDraft, `Prompt da cena ${scene.id} copiado.`)}><Copy className="h-4 w-4" /> Copiar prompt</button></div>
              <div className={`mt-4 grid gap-3 ${isDuo(plan.artContext) && scene.shot === 'vocal' ? 'sm:grid-cols-2' : ''}`}>
                <label className="block space-y-1.5 text-sm text-muted">Tipo de tomada
                  <select className={field} value={scene.shot} disabled={isBusy} onChange={e => {
                    const shot = e.target.value as SeedanceShot
                    void run('edit', async () => {
                      if ((promptDraft !== scene.prompt || scene.videoPath) && !(await confirm({ title: 'Trocar o tipo de tomada?', message: 'O prompt e as referências desta cena serão refeitos. A versão anterior do vídeo fica salva na pasta.', confirmLabel: 'Trocar tipo' }))) return
                      update(await api.seedance.updateScene({ projectId, sceneId: scene.id, shot }))
                    })
                  }}>{availableSeedanceShots(plan.artContext).map(key => <option key={key} value={key}>{seedanceShotLabel(key, plan.artContext)}</option>)}</select>
                </label>
                {isDuo(plan.artContext) && scene.shot === 'vocal' && <label className="block space-y-1.5 text-sm text-muted">Foco vocal da dupla
                  <select className={field} value={scene.vocalist ?? 'both'} disabled={isBusy} onChange={e => {
                    const vocalist = e.target.value as SeedanceVocalistFocus
                    void run('edit', async () => {
                      if ((promptDraft !== scene.prompt || scene.videoPath) && !(await confirm({ title: 'Trocar o foco vocal?', message: 'O prompt e as referências desta cena serão refeitos. A versão anterior do vídeo fica salva na pasta.', confirmLabel: 'Trocar foco' }))) return
                      update(await api.seedance.updateScene({ projectId, sceneId: scene.id, vocalist }))
                    })
                  }}>{SEEDANCE_VOCALIST_FOCUSES.map(focus => <option key={focus} value={focus}>{seedanceVocalistLabel(focus, plan.artContext)}</option>)}</select>
                </label>}
              </div>
              {scene.lyric && <p className="mt-3 text-sm text-muted">Trecho: {scene.lyric}</p>}
              <audio key={scene.audioPath} className="mt-4 w-full" controls preload="metadata" src={toLocalAtlasMediaUrl(scene.audioPath)} />
              <button className={`${secondary} mt-2`} onClick={() => void copy(scene.audioPath, 'Caminho do áudio copiado para envio.')}><Copy className="h-4 w-4" /> Copiar caminho do áudio</button>
              <h3 className="mt-5 font-semibold text-text">Anexar na ordem do prompt</h3>
              <div className="mt-3 flex flex-wrap gap-3">
                {scene.references.map((role, i) => {
                  const ref = workspace?.references.find(r => r.role === role)
                  const roleTitle = seedanceRoleLabel(role, plan.artContext)
                  return <button key={role} className="w-32 overflow-hidden rounded-lg bg-elevated text-left focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50" disabled={!ref?.filePath} onClick={() => void copy(ref!.filePath!, `Caminho de @Image${i + 1} copiado.`)}><div className="aspect-video bg-input">{ref?.filePath ? <img className="h-full w-full object-cover" alt={roleTitle} src={toLocalAtlasMediaUrl(ref.filePath, 240)} /> : <span className="grid h-full place-items-center text-xs text-warning">Pendente</span>}</div><span className="block p-2 text-xs text-text">@Image{i + 1} · {roleTitle}</span></button>
                })}
              </div>
              <label className="mt-5 block space-y-1.5 text-sm font-semibold text-text">Prompt Seedance
                <textarea className={field} rows={9} maxLength={12000} value={promptDraft} onChange={e => setPromptDraft(e.target.value)} />
              </label>
              {promptDraft !== scene.prompt && <button className={`${primary} mt-2`} disabled={isBusy || promptDraft.trim().length < 20} onClick={() => void run('edit', async () => { if (scene.videoPath && !(await confirm({ title: 'Salvar o novo prompt?', message: 'Esta tomada volta a ficar pendente. O vídeo antigo fica salvo na pasta.', confirmLabel: 'Salvar prompt' }))) return; update(await api.seedance.updateScene({ projectId, sceneId: scene.id, prompt: promptDraft })); setNotice('Prompt atualizado.') })}>Salvar prompt</button>}
              {scene.shot === 'vocal' && <p className="mt-3 text-sm text-warning">Revise a boca com a música original. Seedance usa áudio como referência e não garante LipSync perfeito.</p>}
              <div className="mt-5 border-t border-border-soft pt-4">
                {scene.videoPath && <video key={scene.videoPath} className="mb-3 max-h-72 w-full rounded-lg bg-input" controls preload="metadata" src={toLocalAtlasMediaUrl(scene.videoPath)} />}
                <button className={secondary} disabled={isBusy} onClick={() => void run('video', async () => {
                  const files = await api.dialog.selectFiles({ title: 'Escolher vídeo do Seedance', projectId })
                  if (files[0]) update(await api.seedance.importVideo({ projectId, sceneId: scene.id, filePath: files[0] }))
                })}><Upload className="h-4 w-4" />{scene.videoPath ? 'Importar outra versão do take' : 'Importar vídeo do Seedance'}</button>
              </div>
            </section>
          </div>}
        </>}
      </div>
    </PageShell>
  )
}
