import { useState } from 'react'
import { Check, ImagePlus, Loader2, RefreshCw, Sparkles, ZoomIn } from 'lucide-react'
import type { ProductionCenterSnapshot } from '@shared/productionCenter'
import { RELEASE_ART_SIZE, RELEASE_COVERS, RELEASE_COVER_MODELS, isReleaseArtActive, type ReleaseView } from '@shared/releasePackage'
import { AtlasAiSelect } from '../AtlasAiSelect'
import { Button } from '../Button'
import { ConfirmDialog, Modal } from '../Modal'
import { useToast } from '../Toast'
import { useAtlasAiProviders } from '../../hooks/useAtlasAiProviders'
import { cn } from '../../lib/utils'
import { ART_STATUS, FLOW_CONSENT, FLOW_RESEND, StageLine, artStage } from './ReleaseStatus'
import type { Release } from './useRelease'

type Cover = ReleaseView['art'][number]
const SIZE = `${RELEASE_ART_SIZE.cover.width} × ${RELEASE_ART_SIZE.cover.height}`
/** Abaixo disso, ampliar até a medida final deixa a capa visivelmente borrada. */
const SHARP_EDGE = 2000
const modelOf = (cover: Cover) => RELEASE_COVER_MODELS.find(m => m.id === cover.model)
const labelOf = (cover: Cover) => modelOf(cover)?.label ?? 'Capa'

/** Três modelos de capa gerados por IA, para o usuário escolher um. Vive dentro do cartão Capa SomVibe. */
export function ReleaseCovers({ release, primaryCoverId, onSnapshot }: { release: Release; primaryCoverId: string | null; onSnapshot: (snapshot: ProductionCenterSnapshot) => void }) {
  const { api, view, failed, load, run, busy, resend, addReferences } = release, { push } = useToast()
  const coversAi = useAtlasAiProviders({ scopeKey: 'release-covers', requireVision: true })
  const [confirm, setConfirm] = useState<{ retryId?: string } | null>(null)
  const [resendId, setResendId] = useState<string | null>(null)
  const [zoomId, setZoomId] = useState<string | null>(null)
  const [applying, setApplying] = useState<string | null>(null)
  if (!view) return failed
    ? <div className="flex flex-wrap items-center gap-3 text-sm text-muted">Não foi possível abrir as capas com IA.<Button variant="secondary" icon={<RefreshCw className="h-4 w-4" />} onClick={() => void load()}>Tentar novamente</Button></div>
    : <p role="status" className="flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Carregando capas...</p>
  const projectId = view.projectId, covers = view.art.filter(a => a.kind === 'cover')
  // O grupo mais novo fica à vista; o que veio antes continua disponível, recolhido.
  const current = covers.filter(c => c.group === covers[0]?.group), older = covers.filter(c => !current.includes(c))
  const waiting = covers.some(c => isReleaseArtActive(c.status)), uncertain = covers.some(c => c.status === 'uncertain')
  const zoom = covers.find(c => c.id === zoomId && c.previewUrl)

  async function choose(cover: Cover) {
    setApplying(cover.id)
    const result = await run(() => api.projects.releaseUseArt(projectId, cover.id), 'Não foi possível usar esta capa.')
    setApplying(null)
    if (!result) return
    setZoomId(null); onSnapshot(result.snapshot)
    if (result.sourceEdge !== null && result.sourceEdge < SHARP_EDGE) push(`Capa salva em ${SIZE}, mas o Flow só entregou ${result.sourceEdge} px. Confira a nitidez antes de enviar.`)
    else push(`Capa salva em ${SIZE} e definida como principal.`, 'success')
  }
  const isChosen = (cover: Cover) => Boolean(cover.artworkId) && cover.artworkId === primaryCoverId
  const chooseButton = (cover: Cover, variant: 'primary' | 'secondary', className?: string) => {
    if (isChosen(cover)) return <p className={cn('flex items-center justify-center gap-2 text-sm font-semibold text-success', className)}><Check className="h-4 w-4" aria-hidden />Escolhida</p>
    const saving = applying === cover.id
    return <Button variant={variant} className={className} disabled={busy} icon={saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : undefined} onClick={() => void choose(cover)}>{saving ? 'Salvando em alta' : 'Usar esta capa'}</Button>
  }
  const grid = (items: Cover[]) => <ul className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-4">{items.map(c => <li key={c.id} className="flex min-w-0 max-w-[280px] flex-col gap-2">
      {c.previewUrl
        ? <button type="button" aria-label={`Ampliar capa ${labelOf(c)}`} onClick={() => setZoomId(c.id)} className={cn('group relative block aspect-square overflow-hidden rounded-xl border bg-bg', isChosen(c) ? 'border-accent' : 'border-border-soft hover:border-border-strong')}>
          <img src={c.previewUrl} alt={`Capa ${labelOf(c)}: ${c.concept}`} loading="lazy" className="h-full w-full object-contain" />
          <span className="absolute bottom-2 right-2 rounded-md bg-night/80 p-1.5 text-text opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"><ZoomIn className="h-4 w-4" aria-hidden /></span>
        </button>
        : <div className="flex aspect-square items-center justify-center gap-2 rounded-xl border border-border-soft bg-bg p-3 text-center text-sm text-muted">{isReleaseArtActive(c.status) && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent" aria-hidden />}{ART_STATUS[c.status]}</div>}
      <div className="flex-1"><p className="text-sm font-semibold text-text">{labelOf(c)}</p><p className="mt-0.5 line-clamp-3 text-xs text-muted" title={c.concept}>{c.concept}</p>{c.error && <p className="mt-1 break-words text-xs text-warning">{c.error}</p>}</div>
      {c.status === 'ready' && c.previewUrl && chooseButton(c, 'secondary', 'h-8 w-full px-3 text-xs')}
      {['ready', 'failed', 'cancelled'].includes(c.status) && <Button variant="ghost" className="h-8 w-full px-3 text-xs" disabled={busy} onClick={() => setConfirm({ retryId: c.id })}>{c.status === 'ready' ? 'Gerar outra versão' : 'Gerar de novo'}</Button>}
      {c.status === 'uncertain' && c.flowSceneId && <Button variant="ghost" className="h-8 w-full px-3 text-xs" disabled={busy} onClick={() => setResendId(c.flowSceneId)}>Gerar de novo</Button>}
    </li>)}</ul>

  return <section aria-label="Capas com IA" className="space-y-4">
    {!covers.length && <ul className="space-y-1.5 text-sm">{RELEASE_COVER_MODELS.map(m => <li key={m.id} className="text-muted"><span className="font-semibold text-text">{m.label}.</span> {m.hint}.</li>)}</ul>}
    <StageLine stage={artStage(view, 'cover')} />
    {current.length > 0 && <>
      <p className="text-xs text-muted">Amplie e confira a escrita do nome da música e do artista antes de escolher.</p>
      {grid(current)}
    </>}
    {!view.references.length && <p className="text-sm text-warning">Este cantor não tem ficha nem foto oficial. Adicione uma foto para manter o rosto dele.</p>}
    <div className="flex flex-wrap items-center gap-2">
      <AtlasAiSelect
        providers={coversAi.providers}
        value={coversAi.provider}
        loading={coversAi.loading}
        disabled={busy || waiting}
        requireVision
        onChange={coversAi.setProvider}
        ariaLabel="Escolher IA para dirigir as capas"
      />
      <Button variant={covers.length ? 'secondary' : 'primary'} disabled={busy || waiting || uncertain || !view.references.length} icon={<Sparkles className="h-4 w-4" />} onClick={() => setConfirm({})}>{covers.length ? `Gerar outras ${RELEASE_COVERS} capas` : `Gerar ${RELEASE_COVERS} capas`}</Button>
      {!view.references.length && <Button variant="secondary" disabled={busy} icon={<ImagePlus className="h-4 w-4" />} onClick={() => void addReferences()}>Adicionar foto do artista</Button>}
    </div>
    {uncertain && <p className="text-xs text-warning">Uma capa ficou sem confirmação do Google Flow. Gere-a de novo para liberar outras.</p>}
    {older.length > 0 && <details className="text-sm"><summary className="cursor-pointer text-muted hover:text-text">Capas anteriores ({older.length})</summary><div className="mt-3">{grid(older)}</div></details>}
    <Modal open={Boolean(zoom)} title={zoom ? `${labelOf(zoom)} · ${view.songName}` : ''} size="lg" onClose={() => setZoomId(null)} footer={zoom && <><Button variant="secondary" onClick={() => setZoomId(null)}>Fechar</Button>{chooseButton(zoom, 'primary', isChosen(zoom) ? 'px-3' : undefined)}</>}>
      {zoom?.previewUrl && <><img src={zoom.previewUrl} alt={`Capa ${labelOf(zoom)}: ${zoom.concept}`} className="mx-auto max-h-[62vh] w-full rounded-lg object-contain" /><p className="mt-3 text-sm text-muted">{zoom.concept}</p></>}
    </Modal>
    <ConfirmDialog open={confirm !== null} title={confirm?.retryId ? 'Gerar 1 capa no Google Flow?' : `Gerar ${RELEASE_COVERS} capas no Google Flow?`} message={FLOW_CONSENT} confirmLabel="Confirmar e gerar" onClose={() => setConfirm(null)}
      onConfirm={() => { const retryId = confirm?.retryId; setConfirm(null); void run(() => api.projects.releaseArt(projectId, { ...(retryId ? { retryId } : { scope: 'cover' as const }), ...(coversAi.provider ? { provider: coversAi.provider } : {}), confirmedPaidRun: true, uploadConsent: true }), 'Não foi possível gerar as capas.') }} />
    <ConfirmDialog open={resendId !== null} title="Gerar esta capa de novo?" message={FLOW_RESEND} confirmLabel="Gerar de novo" onClose={() => setResendId(null)}
      onConfirm={() => { const sceneId = resendId!; setResendId(null); void resend(sceneId, 'Não foi possível gerar esta capa de novo.') }} />
  </section>
}
