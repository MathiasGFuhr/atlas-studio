import { useState } from 'react'
import { Check, ExternalLink, ImagePlus, Languages, Loader2, RefreshCw, Sparkles } from 'lucide-react'
import type { ProductionCenterSnapshot } from '@shared/productionCenter'
import { RELEASE_THUMBS, RELEASE_THUMBS_CONCEPTUAL, RELEASE_THUMBS_MUSICAL, RELEASE_THUMB_STYLES, checkReleasePair, canTranslateTitles, isReleaseArtActive, mobileTitleCut, titleTranslation, type ReleaseThumbStyle, type ReleaseView } from '@shared/releasePackage'
import { Button } from '../Button'
import { Card } from '../Card'
import { ConfirmDialog } from '../Modal'
import { useToast } from '../Toast'
import { cn } from '../../lib/utils'
import { ART_STATUS, FLOW_RESEND, StageLine, artStage } from './ReleaseStatus'
import { useRelease, type Release } from './useRelease'

export type ReleaseFill = { title: string; description: string; tags: string }
const heading = 'font-display text-lg font-semibold tracking-tight text-ivory'
const thumbStyleLabel = (style: ReleaseThumbStyle) => RELEASE_THUMB_STYLES.find(s => s.id === style)?.label ?? style

function Texts({ release, title, onUse }: { release: Release; title?: string; onUse: (fill: ReleaseFill) => void }) {
  const { api, view, run, busy, chosen, setPicked } = release
  const texts = view?.texts
  if (!view) return null
  const activeTitle = title?.trim() || chosen?.title || ''
  return <div className="space-y-4">
    {!view.hasLyrics && <p className="text-sm text-warning">Esta música está sem letra. Cadastre a letra em Editar projeto para títulos e artes mais fiéis.</p>}
    {texts && <>
      <fieldset className="space-y-1">
        <legend className="mb-2 text-sm font-medium text-text">Escolha o título</legend>
        {texts.titles.map((item, index) => { const cut = mobileTitleCut(item.title), translated = titleTranslation(item); return <label key={item.title} className={cn('flex cursor-pointer items-start gap-3 rounded-lg px-3 py-2.5 hover:bg-hover', item === chosen && 'bg-elevated')}>
          <input type="radio" name={'release-title-' + view.projectId} className="mt-1 accent-[var(--color-accent)]" checked={item === chosen} onChange={() => setPicked(index)} />
          <span className="min-w-0"><span className="block text-sm font-semibold text-text">{item.title}</span>{translated && <span className="mt-0.5 block text-sm text-text"><span className="text-muted">Em português:</span> {translated}</span>}<span className="mt-0.5 block text-xs text-muted">{item.angle} · {item.title.length} caracteres. {item.reason}</span>{cut && <span className="mt-0.5 block text-xs text-warning">No celular pode aparecer só até “{cut}…”.</span>}</span>
        </label> })}
      </fieldset>
      <details className="text-sm"><summary className="cursor-pointer text-muted hover:text-text">Ver descrição e tags</summary><p className="mt-2 whitespace-pre-wrap break-words text-text">{texts.description}</p><p className="mt-3 break-words text-xs text-muted">{texts.tags}</p></details>
      {!view.links.length && <p className="text-xs text-muted">Sem links na descrição. Cadastre Spotify, Deezer e outros em Canais, no Editar canal do cantor.</p>}
    </>}
    {view.research && <details className="text-sm"><summary className="cursor-pointer text-muted hover:text-text">Pesquisa no YouTube: {view.research.examples.length} vídeos conferidos</summary>
      <ul className="mt-2 space-y-2">{view.research.examples.map(e => <li key={e.url}><button type="button" className="inline-flex max-w-full items-start gap-1.5 text-left font-medium text-text hover:text-accent" onClick={() => void api.system.openPath(e.url)}><span className="min-w-0">{e.title}</span><ExternalLink className="mt-1 h-3 w-3 shrink-0" aria-hidden /></button><span className="block text-xs text-muted">{e.channel}. {e.why}</span></li>)}</ul>
      <p className="mt-3 text-xs font-medium text-text">O que funciona nos títulos</p><ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-muted">{view.research.patterns.map(p => <li key={p}>{p}</li>)}</ul>
      {Boolean(view.research.descriptionPatterns?.length) && <>
        <p className="mt-3 text-xs font-medium text-text">O que funciona nas descrições</p>
        <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-muted">{view.research.descriptionPatterns!.map(p => <li key={p}>{p}</li>)}</ul>
      </>}
    </details>}
    <StageLine stage={view.stage === 'research' || view.stage === 'texts' || view.stage === 'description' || view.stage === 'translation' ? view.stage : null} />
    <div className="flex flex-wrap items-center gap-2">
      {texts && chosen && <Button disabled={busy} icon={<Check className="h-4 w-4" />} onClick={() => onUse({ title: chosen.title, description: texts.description, tags: texts.tags })}>Usar nos campos</Button>}
      <Button variant={texts ? 'secondary' : 'primary'} disabled={busy} icon={<Sparkles className="h-4 w-4" />} onClick={() => void run(() => api.projects.releaseTexts(view.projectId), 'Não foi possível gerar os textos.')}>{texts ? 'Buscar outros títulos' : 'Pesquisar e gerar títulos'}</Button>
      {texts && <Button variant="secondary" disabled={busy} icon={<RefreshCw className="h-4 w-4" />} onClick={() => void run(() => api.projects.releaseTexts(view.projectId, { scope: 'description', title: activeTitle }), 'Não foi possível gerar outra descrição.')}>Gerar outra descrição</Button>}
      {texts && canTranslateTitles(texts) && <Button variant="secondary" disabled={busy} icon={<Languages className="h-4 w-4" />} onClick={() => void run(() => api.projects.releaseTexts(view.projectId, { scope: 'translation' }), 'Não foi possível traduzir os títulos.')}>Traduzir títulos</Button>}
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

export function ReleasePackage({ release, title, onUse, onSnapshot }: { release: Release; title: string; onUse: (fill: ReleaseFill) => void; onSnapshot: (snapshot: ProductionCenterSnapshot) => void }) {
  const { api, view, failed, load, run, busy, chosen, resend, addReferences } = release, { push } = useToast()
  const [resendId, setResendId] = useState<string | null>(null)
  if (!view) return <Card className="flex items-center gap-3 text-sm text-muted">{failed ? <>Não foi possível abrir o pacote de lançamento.<Button variant="secondary" icon={<RefreshCw className="h-4 w-4" />} onClick={() => void load()}>Tentar novamente</Button></> : <><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Carregando pacote de lançamento...</>}</Card>
  // Vale o título escrito na publicação; sem ele, a sugestão marcada.
  const pairTitle = title.trim() || chosen?.title || '', titleCut = mobileTitleCut(pairTitle)
  const warningsOf = (art: ReleaseView['art'][number] | undefined) => art?.kind === 'thumbnail' ? checkReleasePair(pairTitle, art.lettering).warnings : []
  const projectId = view.projectId, thumbs = view.art.filter(a => a.kind === 'thumbnail')
  // Só as thumbs contam aqui: as capas têm botão e andamento próprios.
  const waiting = thumbs.some(a => isReleaseArtActive(a.status)), uncertain = thumbs.some(a => a.status === 'uncertain')
  async function apply(id: string) {
    const result = await run(() => api.projects.releaseUseArt(projectId, id), 'Não foi possível usar esta arte.')
    if (result) { onSnapshot(result.snapshot); push('Thumb salva em 1280 × 720 e definida como principal.', 'success') }
  }
  /** Thumbs começam direto no clique, sem modal de confirmação a cada geração. */
  function generateThumbs(retryId?: string) {
    void run(
      () => api.projects.releaseArt(projectId, { ...(retryId ? { retryId } : { scope: 'thumbnail' as const }), title: pairTitle, confirmedPaidRun: true, uploadConsent: true }),
      'Não foi possível gerar as thumbs.',
    )
  }
  return <Card className="space-y-6">
    <div><h2 className={heading}>Pacote de lançamento</h2><p className="mt-1 text-sm text-muted">Títulos pesquisados no YouTube, descrição com os links do cantor e artes próprias desta música.</p></div>
    <Texts release={release} title={pairTitle} onUse={onUse} />
    <section aria-label="Thumbs" className="space-y-4 border-t border-border-soft pt-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h3 className="text-sm font-semibold text-text">Thumbs</h3><p className="mt-1 text-xs text-muted">{RELEASE_THUMBS} thumbs ({RELEASE_THUMBS_MUSICAL} musicais e {RELEASE_THUMBS_CONCEPTUAL} conceituais), cada uma com conceito, paleta e letreiro próprios. As capas são geradas em Capa SomVibe.</p>
          {pairTitle && <p className="mt-1 break-words text-xs text-muted">Letreiros conferidos com o título “{pairTitle}”.{titleCut && <span className="text-warning"> No celular pode aparecer só até “{titleCut}…”.</span>}</p>}</div>
        <Button variant={view.texts ? 'primary' : 'secondary'} disabled={busy || waiting || uncertain || !view.references.length} icon={<Sparkles className="h-4 w-4" />} onClick={() => generateThumbs()}>{thumbs.length ? `Gerar outras ${RELEASE_THUMBS} thumbs` : `Gerar ${RELEASE_THUMBS} thumbs`}</Button>
      </div>
      {uncertain && <p className="text-xs text-warning">Uma thumb ficou sem confirmação do Google Flow. Gere-a de novo para liberar outras.</p>}
      <div className="flex flex-wrap items-center gap-2">
        {view.references.map(r => <img key={r.path} src={r.url ?? undefined} alt={r.name} title={r.name} className="h-14 w-14 rounded-lg bg-bg object-cover" />)}
        <Button variant="ghost" disabled={busy} icon={<ImagePlus className="h-4 w-4" />} onClick={() => void addReferences()}>Adicionar foto do artista</Button>
        {!view.references.length && <p className="text-sm text-warning">Este cantor não tem ficha nem foto oficial. Adicione uma foto para manter o rosto dele.</p>}
      </div>
      <StageLine stage={artStage(view, 'thumbnail')} />
      {thumbs.length > 0 && <>
        <p className="text-xs text-muted">Confira a escrita do letreiro antes de usar. Se saiu errada, gere outra versão.</p>
        <ul className="grid gap-4 sm:grid-cols-2">{thumbs.map(a => <li key={a.id} className="min-w-0 space-y-2">
          <div className="flex aspect-video items-center justify-center overflow-hidden rounded-xl bg-bg">
            {a.previewUrl ? <img src={a.previewUrl} alt={`Thumb: ${a.concept}`} loading="lazy" className="h-full w-full object-contain" />
              : <span className="flex items-center gap-2 text-sm text-muted">{isReleaseArtActive(a.status) && <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden />}{ART_STATUS[a.status]}</span>}
          </div>
          <p className="text-sm text-text">
            {a.style && <span className={cn('mr-2 inline-flex items-center rounded-md px-1.5 py-0.5 text-xs font-medium align-middle', a.style === 'musical' ? 'bg-accent-subtle text-gold-hi' : 'bg-elevated text-muted')}>{thumbStyleLabel(a.style)}</span>}
            <span className="font-semibold">Thumb “{a.lettering}”.</span> {a.concept}
          </p>
          {warningsOf(a).map(w => <p key={w} className="break-words text-xs text-warning">{w}</p>)}
          {a.status === 'held' && <p className="text-xs text-muted">Nenhum crédito foi usado nesta thumb.</p>}
          {a.error && <p className="break-words text-xs text-warning">{a.error}</p>}
          <div className="flex flex-wrap gap-2">
            {a.status === 'ready' && a.previewUrl && <Button className="h-8 px-3 text-xs" disabled={busy} onClick={() => void apply(a.id)}>Usar como principal</Button>}
            {['held', 'ready', 'failed', 'cancelled'].includes(a.status) && <Button variant="secondary" className="h-8 px-3 text-xs" disabled={busy} onClick={() => generateThumbs(a.id)}>{a.status === 'held' ? 'Gerar esta thumb' : a.status === 'ready' ? 'Gerar outra versão' : 'Gerar de novo'}</Button>}
            {a.status === 'uncertain' && a.flowSceneId && <Button variant="secondary" className="h-8 px-3 text-xs" disabled={busy} onClick={() => setResendId(a.flowSceneId)}>Gerar de novo</Button>}
          </div>
        </li>)}</ul>
      </>}
    </section>
    <ConfirmDialog open={resendId !== null} title="Gerar esta thumb de novo?" message={FLOW_RESEND} confirmLabel="Gerar de novo" onClose={() => setResendId(null)}
      onConfirm={() => { const sceneId = resendId!; setResendId(null); void resend(sceneId, 'Não foi possível gerar esta thumb de novo.') }} />
  </Card>
}
