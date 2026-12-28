import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, ExternalLink, ImagePlus, Loader2, RefreshCw, Sparkles } from 'lucide-react'
import type { ProductionCenterSnapshot } from '@shared/productionCenter'
import { RELEASE_COVERS, RELEASE_THUMBS, checkReleasePair, isReleaseArtActive, mobileTitleCut, type ReleaseArtStatus, type ReleaseStage, type ReleaseView } from '@shared/releasePackage'
import { Button } from '../Button'
import { Card } from '../Card'
import { ConfirmDialog } from '../Modal'
import { useToast } from '../Toast'
import { getAtlasApi } from '../../lib/api'
import { onProjectsChanged } from '../../lib/projectEvents'
import { cn } from '../../lib/utils'

export type ReleaseFill = { title: string; description: string; tags: string }
const STAGE: Record<ReleaseStage, string> = {
  research: 'Pesquisando no YouTube o que funciona neste nicho. Pode levar alguns minutos.',
  texts: 'Escrevendo e filtrando os títulos.',
  direction: 'Criando as cinco direções de arte e comparando com as thumbs do canal.',
  sending: 'Enviando as artes ao Google Flow.',
}
const ART_STATUS: Record<ReleaseArtStatus, string> = {
  held: 'Não enviada ao Flow', queued: 'Na fila do Flow', running: 'Gerando', ready: 'Pronta', failed: 'Não gerada', cancelled: 'Cancelada', uncertain: 'Confira no Atlas Flow',
}
const heading = 'font-display text-lg font-semibold tracking-tight text-ivory'

function useRelease(projectId: string) {
  const api = getAtlasApi(), { pushError } = useToast()
  const [view, setView] = useState<ReleaseView | null>(null)
  const [failed, setFailed] = useState(false)
  const [running, setRunning] = useState(false)
  const [picked, setPicked] = useState(0)
  const generatedAt = view?.texts?.generatedAt
  useEffect(() => setPicked(0), [generatedAt])
  const alive = useRef(true), seq = useRef(0)
  const load = useCallback(async () => {
    const run = ++seq.current
    try {
      const next = await api.projects.releaseGet(projectId)
      if (alive.current && run === seq.current) { setView(next); setFailed(false) }
    } catch { if (alive.current && run === seq.current) setFailed(true) }
  }, [api, projectId])
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false } }, [load])
  // A letra é salva em Editar projeto; o aviso de falta dela precisa acompanhar.
  useEffect(() => onProjectsChanged(() => void load()), [load])
  const active = running || Boolean(view?.stage) || Boolean(view?.art.some(a => isReleaseArtActive(a.status)))
  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => void load(), 4000)
    return () => window.clearInterval(timer)
  }, [active, load])
  const run = async <T,>(task: () => Promise<T>, message: string): Promise<T | undefined> => {
    setRunning(true)
    window.setTimeout(() => { if (alive.current) void load() }, 400)
    try { return await task() }
    catch (error) { if (alive.current) pushError(error, message); return undefined }
    finally { if (alive.current) { setRunning(false); void load() } }
  }
  const chosen = view?.texts?.titles[picked] ?? view?.texts?.titles[0]
  return { api, view, failed, load, run, chosen, setPicked, busy: running || Boolean(view?.stage) }
}
type Release = ReturnType<typeof useRelease>

function StageLine({ stage }: { stage: ReleaseStage | null | undefined }) {
  return stage ? <p role="status" className="flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent" aria-hidden />{STAGE[stage]}</p> : null
}

function Texts({ release, onUse }: { release: Release; onUse: (fill: ReleaseFill) => void }) {
  const { api, view, run, busy, chosen, setPicked } = release
  const texts = view?.texts
  if (!view) return null
  return <div className="space-y-4">
    {!view.hasLyrics && <p className="text-sm text-warning">Esta música está sem letra. Cadastre a letra em Editar projeto para títulos e artes mais fiéis.</p>}
    {texts && <>
      <fieldset className="space-y-1">
        <legend className="mb-2 text-sm font-medium text-text">Escolha o título</legend>
        {texts.titles.map((item, index) => { const cut = mobileTitleCut(item.title); return <label key={item.title} className={cn('flex cursor-pointer items-start gap-3 rounded-lg px-3 py-2.5 hover:bg-hover', item === chosen && 'bg-elevated')}>
          <input type="radio" name={'release-title-' + view.projectId} className="mt-1 accent-[var(--color-accent)]" checked={item === chosen} onChange={() => setPicked(index)} />
          <span className="min-w-0"><span className="block text-sm font-semibold text-text">{item.title}</span><span className="mt-0.5 block text-xs text-muted">{item.angle} · {item.title.length} caracteres. {item.reason}</span>{cut && <span className="mt-0.5 block text-xs text-warning">No celular pode aparecer só até “{cut}…”.</span>}</span>
        </label> })}
      </fieldset>
      <details className="text-sm"><summary className="cursor-pointer text-muted hover:text-text">Ver descrição e tags</summary><p className="mt-2 whitespace-pre-wrap break-words text-text">{texts.description}</p><p className="mt-3 break-words text-xs text-muted">{texts.tags}</p></details>
      {!view.links.length && <p className="text-xs text-muted">Sem links na descrição. Cadastre Spotify, Deezer e outros na aba Links do canal do cantor.</p>}
    </>}
    {view.research && <details className="text-sm"><summary className="cursor-pointer text-muted hover:text-text">Pesquisa no YouTube: {view.research.examples.length} vídeos conferidos</summary>
      <ul className="mt-2 space-y-2">{view.research.examples.map(e => <li key={e.url}><button type="button" className="inline-flex max-w-full items-start gap-1.5 text-left font-medium text-text hover:text-accent" onClick={() => void api.system.openPath(e.url)}><span className="min-w-0">{e.title}</span><ExternalLink className="mt-1 h-3 w-3 shrink-0" aria-hidden /></button><span className="block text-xs text-muted">{e.channel}. {e.why}</span></li>)}</ul>
      <p className="mt-3 text-xs font-medium text-text">O que funciona</p><ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-muted">{view.research.patterns.map(p => <li key={p}>{p}</li>)}</ul>
    </details>}
    <StageLine stage={view.stage === 'research' || view.stage === 'texts' ? view.stage : null} />
    <div className="flex flex-wrap items-center gap-2">
      {texts && chosen && <Button disabled={busy} icon={<Check className="h-4 w-4" />} onClick={() => onUse({ title: chosen.title, description: texts.description, tags: texts.tags })}>Usar nos campos</Button>}
      <Button variant={texts ? 'secondary' : 'primary'} disabled={busy} icon={<Sparkles className="h-4 w-4" />} onClick={() => void run(() => api.projects.releaseTexts(view.projectId), 'Não foi possível gerar os textos.')}>{texts ? 'Buscar outros títulos' : 'Pesquisar e gerar títulos'}</Button>
      {texts && <span className="text-xs text-muted">{texts.provider}{texts.memoriesUsed ? ` · ${texts.memoriesUsed} memórias do Neural` : ''}</span>}
    </div>
  </div>
}

/** Só os textos: usado no formulário de vídeo do canal. */
export function ReleaseTextsBox({ projectId, onUse }: { projectId: string; onUse: (fill: ReleaseFill) => void }) {
  const release = useRelease(projectId)
  return <section aria-label="Títulos e descrição com pesquisa" className="space-y-3 border-y border-border-soft py-4">
    <h3 className="text-sm font-semibold text-text">Títulos e descrição com pesquisa no YouTube</h3>
    {release.failed && !release.view ? <p className="text-sm text-warning">Não foi possível abrir o pacote desta música.</p> : <Texts release={release} onUse={onUse} />}
  </section>
}

export function ReleasePackage({ projectId, title, onUse, onSnapshot }: { projectId: string; title: string; onUse: (fill: ReleaseFill) => void; onSnapshot: (snapshot: ProductionCenterSnapshot) => void }) {
  const release = useRelease(projectId), { api, view, failed, load, run, busy, chosen } = release, { push } = useToast()
  const [confirm, setConfirm] = useState<{ retryId?: string } | null>(null)
  if (!view) return <Card className="flex items-center gap-3 text-sm text-muted">{failed ? <>Não foi possível abrir o pacote de lançamento.<Button variant="secondary" icon={<RefreshCw className="h-4 w-4" />} onClick={() => void load()}>Tentar novamente</Button></> : <><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Carregando pacote de lançamento...</>}</Card>
  // Vale o título escrito na publicação; sem ele, a sugestão marcada.
  const pairTitle = title.trim() || chosen?.title || '', titleCut = mobileTitleCut(pairTitle)
  const warningsOf = (art: ReleaseView['art'][number] | undefined) => art?.kind === 'thumbnail' ? checkReleasePair(pairTitle, art.lettering).warnings : []
  const retryWarnings = warningsOf(view.art.find(a => a.id === confirm?.retryId))
  const pending = view.art.some(a => isReleaseArtActive(a.status) || a.status === 'uncertain')
  const total = RELEASE_THUMBS + RELEASE_COVERS
  async function addReferences() {
    const files = await api.dialog.selectImages({ projectId, title: 'Fotos de referência do artista' })
    if (files.length) await run(() => api.projects.releaseReferences(projectId, [...new Set([...view!.references.filter(r => r.source === 'manual').map(r => r.path), ...files])].slice(-6)), 'Não foi possível adicionar as referências.')
  }
  async function apply(id: string, kind: 'thumbnail' | 'cover') {
    const snapshot = await run(() => api.projects.releaseUseArt(projectId, id), 'Não foi possível usar esta arte.')
    if (snapshot) { onSnapshot(snapshot); push(kind === 'thumbnail' ? 'Thumb salva em 1280 × 720 e definida como principal.' : 'Capa salva em 1400 × 1400 e definida como principal.', 'success') }
  }
  return <Card className="space-y-6">
    <div><h2 className={heading}>Pacote de lançamento</h2><p className="mt-1 text-sm text-muted">Títulos pesquisados no YouTube, descrição com os links do cantor e artes próprias desta música.</p></div>
    <Texts release={release} onUse={onUse} />
    <section aria-label="Thumb e capa" className="space-y-4 border-t border-border-soft pt-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h3 className="text-sm font-semibold text-text">Thumb e capa</h3><p className="mt-1 text-xs text-muted">{RELEASE_THUMBS} thumbs e {RELEASE_COVERS} capas, cada uma com conceito, paleta e letreiro próprios.</p>
          {pairTitle && <p className="mt-1 break-words text-xs text-muted">Letreiros conferidos com o título “{pairTitle}”.{titleCut && <span className="text-warning"> No celular pode aparecer só até “{titleCut}…”.</span>}</p>}</div>
        <Button variant={view.texts ? 'primary' : 'secondary'} disabled={busy || pending || !view.references.length} icon={<Sparkles className="h-4 w-4" />} onClick={() => setConfirm({})}>{view.art.length ? 'Criar novas artes' : 'Criar thumb e capa'}</Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {view.references.map(r => <img key={r.path} src={r.url ?? undefined} alt={r.name} title={r.name} className="h-14 w-14 rounded-lg bg-bg object-cover" />)}
        <Button variant="ghost" disabled={busy} icon={<ImagePlus className="h-4 w-4" />} onClick={() => void addReferences()}>Adicionar foto do artista</Button>
        {!view.references.length && <p className="text-sm text-warning">Este cantor não tem ficha nem foto oficial. Adicione uma foto para manter o rosto dele.</p>}
      </div>
      <StageLine stage={view.stage === 'direction' || view.stage === 'sending' ? view.stage : null} />
      {view.art.length > 0 && <>
        <p className="text-xs text-muted">Confira a escrita do letreiro antes de usar. Se saiu errada, gere outra versão.</p>
        <ul className="grid gap-4 sm:grid-cols-2">{view.art.map(a => <li key={a.id} className="min-w-0 space-y-2">
          <div className={cn('flex items-center justify-center overflow-hidden rounded-xl bg-bg', a.kind === 'thumbnail' ? 'aspect-video' : 'aspect-square')}>
            {a.previewUrl ? <img src={a.previewUrl} alt={`${a.kind === 'thumbnail' ? 'Thumb' : 'Capa'}: ${a.concept}`} loading="lazy" className="h-full w-full object-contain" />
              : <span className="flex items-center gap-2 text-sm text-muted">{isReleaseArtActive(a.status) && <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden />}{ART_STATUS[a.status]}</span>}
          </div>
          <p className="text-sm text-text"><span className="font-semibold">{a.kind === 'thumbnail' ? 'Thumb' : 'Capa'} “{a.lettering}”.</span> {a.concept}</p>
          {warningsOf(a).map(w => <p key={w} className="break-words text-xs text-warning">{w}</p>)}
          {a.status === 'held' && <p className="text-xs text-muted">Nenhum crédito foi usado nesta thumb.</p>}
          {a.error && <p className="break-words text-xs text-warning">{a.error}</p>}
          <div className="flex flex-wrap gap-2">
            {a.status === 'ready' && a.previewUrl && <Button className="h-8 px-3 text-xs" disabled={busy} onClick={() => void apply(a.id, a.kind)}>Usar como principal</Button>}
            {['held', 'ready', 'failed', 'cancelled'].includes(a.status) && <Button variant="secondary" className="h-8 px-3 text-xs" disabled={busy} onClick={() => setConfirm({ retryId: a.id })}>{a.status === 'held' ? (warningsOf(a).length ? 'Gerar mesmo assim' : 'Gerar esta thumb') : a.status === 'ready' ? 'Gerar outra versão' : 'Gerar de novo'}</Button>}
          </div>
        </li>)}</ul>
      </>}
    </section>
    <ConfirmDialog open={confirm !== null} title={confirm?.retryId ? 'Gerar 1 imagem no Google Flow?' : `Gerar ${total} imagens no Google Flow?`}
      message={(retryWarnings.length ? retryWarnings.join(' ') + ' ' : '') + "A geração usa a sua conta do Google Flow e pode consumir créditos. As fotos de referência do artista serão enviadas ao Flow; confirme que você tem o direito de usá-las."}
      confirmLabel="Confirmar e gerar" onClose={() => setConfirm(null)}
      onConfirm={() => { const retryId = confirm?.retryId; setConfirm(null); void run(() => api.projects.releaseArt(projectId, { ...(retryId ? { retryId } : {}), title: pairTitle, confirmedPaidRun: true, uploadConsent: true }), 'Não foi possível gerar as artes.') }} />
  </Card>
}
