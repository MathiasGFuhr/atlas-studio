import { useEffect, useRef, useState } from 'react'
import { Check, ImagePlus, Languages, Loader2, RefreshCw, Sparkles } from 'lucide-react'
import type { ProductionCenterSnapshot } from '@shared/productionCenter'
import { RELEASE_THUMBS, checkReleasePair, canTranslateTitles, isReleaseArtActive, mobileTitleCut, releaseThumbStyleLabel, titleTranslation, type ReleaseView } from '@shared/releasePackage'
import { AtlasAiSelect } from '../AtlasAiSelect'
import { Button } from '../Button'
import { Card } from '../Card'
import { ConfirmDialog } from '../Modal'
import { useToast } from '../Toast'
import { useAtlasAiProviders } from '../../hooks/useAtlasAiProviders'
import { cn } from '../../lib/utils'
import { ChannelLearning, LyricsNotice, MusicProfile, ResearchDetails, TextsWarnings, TitleDetails, TitlesNote } from './ReleaseInsights'
import { ART_STATUS, FLOW_RESEND, StageLine, artStage } from './ReleaseStatus'
import { buildReleaseFill, type ReleaseFill } from './releaseAutoFill'
import { useRelease, type Release } from './useRelease'

export type { ReleaseFill }
const heading = 'font-display text-lg font-semibold tracking-tight text-ivory'
type Art = ReleaseView['art'][number]
/** O que está acontecendo com a thumb enquanto não há imagem. */
const thumbProgress = (art: Art) => art.thumb?.step === 'finish' && isReleaseArtActive(art.status) ? 'Compondo e revisando' : ART_STATUS[art.status]
/** A revisão terminou e ainda aponta defeito, mesmo depois da correção. */
const reviewProblem = (art: Art) => art.thumb?.step === 'done' && art.thumb.review && !art.thumb.review.approved ? art.thumb.review.note || 'há um defeito visível na imagem' : null

function Texts({ release, title, onUse }: { release: Release; title?: string; onUse: (fill: ReleaseFill) => void }) {
  const { api, view, run, busy, chosen, setPicked } = release
  const textsAi = useAtlasAiProviders({ scopeKey: 'release-texts' })
  const onUseRef = useRef(onUse)
  onUseRef.current = onUse
  const lastAutoFillKey = useRef<string | null>(null)
  const texts = view?.texts
  useEffect(() => {
    if (!view || !texts) return
    const key = `${view.projectId}:${texts.generatedAt}`
    if (lastAutoFillKey.current === key) return
    lastAutoFillKey.current = key
    const patch = buildReleaseFill(texts, 'initial')
    if (patch) onUseRef.current(patch)
  }, [texts, view])
  if (!view) return null
  const draft = title?.trim() ?? '', picked = Boolean(texts?.selectedTitle)
  // A escolha feita aqui vale mais que o título antigo ainda salvo na publicação.
  const activeTitle = (picked ? chosen?.title : draft || chosen?.title) ?? ''
  const otherTitle = Boolean(texts?.descriptionTitle) && texts?.descriptionTitle !== chosen?.title && (picked || texts?.descriptionTitle !== draft)
  const providerOpt = textsAi.provider ? { provider: textsAi.provider } : {}
  function pickTitle(index: number) {
    setPicked(index)
    const item = texts?.titles[index]
    const patch = item ? buildReleaseFill(texts, 'title', item.title) : null
    if (patch) onUse(patch)
  }
  async function generateAll() {
    const next = await run(() => api.projects.releaseTexts(view!.projectId, providerOpt), 'Não foi possível gerar os textos.')
    const patch = buildReleaseFill(next?.texts, 'all')
    if (patch && next?.texts) {
      lastAutoFillKey.current = `${view!.projectId}:${next.texts.generatedAt}`
      onUse(patch)
    }
  }
  async function generateDescription() {
    const next = await run(() => api.projects.releaseTexts(view!.projectId, { scope: 'description', title: activeTitle, ...providerOpt }), 'Não foi possível gerar outra descrição.')
    const patch = buildReleaseFill(next?.texts, 'description')
    if (patch && next?.texts) {
      lastAutoFillKey.current = `${view!.projectId}:${next.texts.generatedAt}`
      onUse(patch)
    }
  }
  return <div className="space-y-4">
    <LyricsNotice view={view} />
    <MusicProfile release={release} />
    {texts && <>
      <fieldset className="space-y-1">
        <legend className="mb-2 text-sm font-medium text-text">Escolha o título</legend>
        <TitlesNote texts={texts} songName={view.songName} />
        {texts.titles.map((item, index) => { const cut = mobileTitleCut(item.title), translated = titleTranslation(item); return <label key={item.title} className={cn('flex cursor-pointer items-start gap-3 rounded-lg px-3 py-2.5 hover:bg-hover', item === chosen && 'bg-elevated')}>
          <input type="radio" name={'release-title-' + view.projectId} className="mt-1 accent-[var(--color-accent)]" checked={item === chosen} onChange={() => pickTitle(index)} />
          <span className="min-w-0"><TitleDetails item={item} texts={texts} songName={view.songName} />{translated && <span className="mt-0.5 block text-sm text-text"><span className="text-muted">Em português:</span> {translated}</span>}<span className="mt-0.5 block text-xs text-muted">{item.angle} · {item.title.length} caracteres. {item.reason}</span>{cut && <span className="mt-0.5 block text-xs text-warning">No celular pode aparecer só até “{cut}…”.</span>}</span>
        </label> })}
      </fieldset>
      <TextsWarnings texts={texts} otherTitle={otherTitle} />
      <details className="text-sm"><summary className="cursor-pointer text-muted hover:text-text">Ver descrição e tags</summary><p className="mt-2 whitespace-pre-wrap break-words text-text">{texts.description}</p><p className="mt-3 break-words text-xs text-muted">{texts.tags}</p></details>
      {!view.links.length && <p className="text-xs text-muted">Sem links na descrição. Cadastre Spotify, Deezer e outros em Canais, no Editar canal do cantor.</p>}
    </>}
    <ResearchDetails release={release} />
    <ChannelLearning view={view} />
    <StageLine stage={view.stage === 'profile' || view.stage === 'research' || view.stage === 'texts' || view.stage === 'review' || view.stage === 'description' || view.stage === 'translation' ? view.stage : null} />
    <div className="flex flex-wrap items-center gap-2">
      <AtlasAiSelect
        providers={textsAi.providers}
        value={textsAi.provider}
        loading={textsAi.loading}
        disabled={busy}
        onChange={textsAi.setProvider}
        ariaLabel="Escolher IA para títulos e descrição"
      />
      {texts && chosen && <Button variant="secondary" disabled={busy} icon={<Check className="h-4 w-4" />} onClick={() => { const patch = buildReleaseFill(texts, 'all', chosen.title); if (patch) onUse(patch) }}>Usar nos campos</Button>}
      <Button variant={texts ? 'secondary' : 'primary'} disabled={busy} icon={<Sparkles className="h-4 w-4" />} onClick={() => void generateAll()}>{texts ? 'Buscar outros títulos' : 'Pesquisar e gerar títulos'}</Button>
      {texts && <Button variant="secondary" disabled={busy} icon={<RefreshCw className="h-4 w-4" />} onClick={() => void generateDescription()}>Gerar outra descrição</Button>}
      {texts && canTranslateTitles(texts) && <Button variant="secondary" disabled={busy} icon={<Languages className="h-4 w-4" />} onClick={() => void run(() => api.projects.releaseTexts(view.projectId, { scope: 'translation', ...providerOpt }), 'Não foi possível traduzir os títulos.')}>Traduzir títulos</Button>}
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
  const thumbsAi = useAtlasAiProviders({ scopeKey: 'release-thumbs', requireVision: true })
  const [resendId, setResendId] = useState<string | null>(null)
  if (!view) return <Card className="flex items-center gap-3 text-sm text-muted">{failed ? <>Não foi possível abrir o pacote de lançamento.<Button variant="secondary" icon={<RefreshCw className="h-4 w-4" />} onClick={() => void load()}>Tentar novamente</Button></> : <><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Carregando pacote de lançamento...</>}</Card>
  // Vale o título escrito na publicação; sem ele, a sugestão marcada.
  const pairTitle = title.trim() || chosen?.title || '', titleCut = mobileTitleCut(pairTitle)
  // Nas thumbs atuais a manchete é o nome da música de propósito: repetir o título não é defeito.
  const warningsOf = (art: Art | undefined) => art?.kind === 'thumbnail' && art.lettering && !art.thumb ? checkReleasePair(pairTitle, art.lettering).warnings : []
  const projectId = view.projectId, thumbs = view.art.filter(a => a.kind === 'thumbnail'), thumbRefs = view.thumbReferences, hasClipRefs = thumbRefs.some(r => r.source === 'clip')
  // Só as thumbs contam aqui: as capas têm botão e andamento próprios.
  const waiting = thumbs.some(a => isReleaseArtActive(a.status)), uncertain = thumbs.some(a => a.status === 'uncertain')
  async function apply(id: string) {
    const result = await run(() => api.projects.releaseUseArt(projectId, id), 'Não foi possível usar esta arte.')
    if (result) { onSnapshot(result.snapshot); push('Thumb salva em 1280 × 720 e definida como principal.', 'success') }
  }
  /** Thumbs começam direto no clique, sem modal de confirmação a cada geração. */
  function generateThumbs(retryId?: string) {
    void run(
      () => api.projects.releaseArt(projectId, { ...(retryId ? { retryId } : { scope: 'thumbnail' as const }), title: pairTitle, ...(thumbsAi.provider ? { provider: thumbsAi.provider } : {}), confirmedPaidRun: true, uploadConsent: true }),
      'Não foi possível gerar as thumbs.',
    )
  }
  return <Card className="space-y-6">
    <div><h2 className={heading}>Pacote de lançamento</h2><p className="mt-1 text-sm text-muted">Títulos pesquisados no mesmo gênero e revisados antes de chegar aqui, descrição com os links do cantor e artes próprias desta música.</p></div>
    <Texts release={release} title={pairTitle} onUse={onUse} />
    <section aria-label="Thumbs" className="space-y-4 border-t border-border-soft pt-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h3 className="text-sm font-semibold text-text">Thumbs</h3><p className="mt-1 text-xs text-muted">{RELEASE_THUMBS} propostas: Performance, Cinematográfica e Editorial musical. Cada uma recebe uma composição diferente, escolhida pela letra e que não saiu nas últimas músicas de nenhum canal. O Atlas usa quadros do próprio clipe quando eles servem, só vai ao Flow quando precisa de outra fotografia e revisa o resultado antes de mostrar.</p>
          {pairTitle && <p className="mt-1 break-words text-xs text-muted">Título do vídeo: “{pairTitle}”.{titleCut && <span className="text-warning"> No celular pode aparecer só até “{titleCut}…”.</span>}</p>}</div>
        <div className="flex flex-wrap items-center gap-2">
          <AtlasAiSelect
            providers={thumbsAi.providers}
            value={thumbsAi.provider}
            loading={thumbsAi.loading}
            disabled={busy || waiting}
            requireVision
            onChange={thumbsAi.setProvider}
            ariaLabel="Escolher IA para dirigir e revisar thumbs"
          />
          <Button variant={view.texts ? 'primary' : 'secondary'} disabled={busy || waiting || uncertain || !thumbRefs.length} icon={<Sparkles className="h-4 w-4" />} onClick={() => generateThumbs()}>{thumbs.length ? `Gerar outras ${RELEASE_THUMBS} thumbs` : `Gerar ${RELEASE_THUMBS} thumbs`}</Button>
        </div>
      </div>
      {uncertain && <p className="text-xs text-warning">Uma thumb ficou sem confirmação do Google Flow. Gere-a de novo para liberar outras.</p>}
      <div className="space-y-2">
        {hasClipRefs && <p className="text-xs text-muted">Referências do Visual deste clipe: o Look do cantor entra sempre; cenário, banda e objetos conforme a proposta precisar.</p>}
        <div className="flex flex-wrap items-start gap-2.5">
          {thumbRefs.map(r => (
            <figure key={r.path} className="flex flex-col items-start gap-1">
              <img src={r.url ?? undefined} alt={r.name} title={r.name} className="aspect-video h-14 rounded-lg border border-border-soft bg-bg object-cover" />
              <figcaption className="max-w-28 truncate text-xs text-muted" title={r.name}>{r.name}</figcaption>
            </figure>
          ))}
          <Button variant="ghost" className="self-center" disabled={busy} icon={<ImagePlus className="h-4 w-4" />} onClick={() => void addReferences('thumb')}>Adicionar referência</Button>
          {!thumbRefs.length && <p className="self-center text-sm text-warning">Este clipe ainda não tem referências geradas na etapa Visual. Gere o visual do clipe ou adicione uma referência manual para criar as thumbs.</p>}
        </div>
      </div>
      <StageLine stage={artStage(view, 'thumbnail')} kind="thumbnail" />
      {thumbs.length > 0 && <>
        <ul className="grid gap-4 sm:grid-cols-2">{thumbs.map(a => <li key={a.id} className="min-w-0 space-y-2">
          <div className="flex aspect-video items-center justify-center overflow-hidden rounded-xl bg-bg">
            {a.previewUrl ? <img src={a.previewUrl} alt={`Thumb: ${a.concept}`} loading="lazy" className="h-full w-full object-contain" />
              : <span className="flex items-center gap-2 text-sm text-muted">{isReleaseArtActive(a.status) && <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden />}{thumbProgress(a)}</span>}
          </div>
          <p className="text-sm text-text">
            {a.style && <span className="font-semibold">{releaseThumbStyleLabel(a.style)}. </span>}{a.concept}
          </p>
          <p className="text-xs text-muted">{a.thumb?.idea ? `Composição: ${a.thumb.idea}. ` : ''}{a.lettering ? `Manchete: “${a.lettering}”.` : a.status === 'ready' ? 'Sem manchete.' : ''}{a.thumb && ` ${a.thumb.source === 'clip' ? 'Fotografia tirada do clipe, sem uso do Flow.' : 'Fotografia nova, feita no Flow.'}`}</p>
          {reviewProblem(a) && <p className="break-words text-xs text-warning">A revisão não aprovou esta thumb: {reviewProblem(a)}</p>}
          {warningsOf(a).map(w => <p key={w} className="break-words text-xs text-warning">{w}</p>)}
          {a.status === 'held' && <p className="text-xs text-muted">Nenhum crédito foi usado nesta thumb.</p>}
          {a.error && <p className="break-words text-xs text-warning">{a.error}</p>}
          <div className="flex flex-wrap gap-2">
            {a.status === 'ready' && a.previewUrl && <Button className="h-8 px-3 text-xs" disabled={busy} variant={reviewProblem(a) ? 'secondary' : 'primary'} onClick={() => void apply(a.id)}>{reviewProblem(a) ? 'Usar mesmo assim' : 'Usar como principal'}</Button>}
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
