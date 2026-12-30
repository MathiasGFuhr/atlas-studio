import { useEffect, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { exampleMetrics, type ReleaseTexts, type ReleaseTitle, type ReleaseView } from '@shared/releasePackage'
import { RELEASE_REVIEW_CRITERIA, keepsSongName, strategyLabel, type ReleaseEvidenceOrigin } from '@shared/releaseStrategy'
import { Button } from '../Button'
import { Input } from '../Input'
import type { Release } from './useRelease'

const summary = 'cursor-pointer text-muted hover:text-text'
const ORIGIN: Record<ReleaseEvidenceOrigin, string> = { registered: 'cadastrado', lyrics: 'tirado da letra', inferred: 'dedução da IA' }

/** O que o Atlas entendeu da música, com a origem de cada dado, e o gênero que o usuário pode corrigir. */
export function MusicProfile({ release }: { release: Release }) {
  const { api, view, run, busy } = release
  const saved = view?.genres.join(', ') ?? ''
  const [draft, setDraft] = useState(saved)
  useEffect(() => setDraft(saved), [saved])
  if (!view) return null
  const { profile, lyricsSource } = view, genres = draft.split(/[,;]/).map(g => g.trim()).filter(Boolean)
  const lines: Array<[string, string, ReleaseEvidenceOrigin]> = profile ? [
    ['Público', profile.audience, 'inferred'], ['Mercado', profile.market, 'inferred'], ['Voz', profile.vocal, profile.vocalOrigin], ['Emoção', profile.mood, 'inferred'],
    ['O que acontece na letra', profile.narrative, 'inferred'], ['Frases marcantes', profile.keyPhrases.join(' · '), 'lyrics'], ['Imagens da letra', profile.imagery.join(', '), 'lyrics'],
    ['Instrumentos', profile.instruments.join(', '), 'registered'], ['Artistas comparáveis', profile.comparableArtists.join(', '), 'inferred'],
  ] : []
  const headline = profile ? [profile.genre, profile.subgenre].filter(Boolean).join(' / ') : saved
  return <details className="text-sm" open={!saved && !profile}>
    <summary className={summary}>Perfil musical: {headline ? `${headline} (${profile ? ORIGIN[profile.genreOrigin] : 'cadastrado'})` : 'gênero não informado'}</summary>
    <div className="mt-3 space-y-4">
      <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); void run(() => api.projects.releaseGenres(view.projectId, genres), 'Não foi possível salvar o gênero.') }}>
        <div className="min-w-0 flex-1 basis-64"><Input id={'release-genres-' + view.projectId} label={`Gêneros de ${view.artistName}`} value={draft} placeholder="Ex.: Nordic Folk, Viking Folk" disabled={busy} onChange={event => setDraft(event.target.value)} /></div>
        <Button type="submit" variant="secondary" disabled={busy || genres.join(', ') === saved}>Salvar gêneros</Button>
      </form>
      <p className="text-xs text-muted">Separe por vírgula, do principal ao mais específico. Fica no cadastro do artista e orienta a pesquisa de todas as músicas dele.</p>
      {profile && <dl className="space-y-2 text-xs">{lines.filter(([, value]) => value).map(([label, value, origin]) => <div key={label}><dt className="font-medium text-text">{label} <span className="font-normal text-muted">({ORIGIN[origin]})</span></dt><dd className="mt-0.5 break-words text-muted">{value}</dd></div>)}</dl>}
      {profile?.genreWhy && <p className="text-xs text-muted">Por que este gênero: {profile.genreWhy}</p>}
      {lyricsSource && <p className="text-xs text-muted">Letra: {lyricsSource.source}.</p>}
    </div>
  </details>
}

export function LyricsNotice({ view }: { view: ReleaseView }) {
  if (!view.lyricsSource) return <p className="text-sm text-warning">Esta música está sem letra. Cadastre a letra em Editar projeto; sem ela, os textos falam só do som e do artista.</p>
  if (view.lyricsSource.origin === 'transcribed') return <p className="text-xs text-muted">Letra recuperada de {view.lyricsSource.source}. É transcrição automática: ajuda a entender a música, mas só a letra cadastrada em Editar projeto entra na descrição.</p>
  return null
}

/** Rótulos de um título: estratégia, recomendação e a opinião do editor. */
export function TitleDetails({ item, texts, songName }: { item: ReleaseTitle; texts: ReleaseTexts; songName: string }) {
  const recommended = texts.recommended?.title === item.title, label = strategyLabel(item.strategy), review = item.review, appeal = item.appeal, named = keepsSongName(item.title, songName)
  return <>
    {(recommended || label) && <span className="mb-1 flex flex-wrap items-center gap-2 text-xs">
      {recommended && <span className="rounded-md bg-accent-subtle px-1.5 py-0.5 font-medium text-gold-hi">Recomendado</span>}
      {label && <span className="text-muted">{label}</span>}
    </span>}
    <span className="block text-sm font-semibold text-text">{item.title}</span>
    {recommended && <span className="mt-0.5 block text-xs text-text">{texts.recommended!.reason}</span>}
    {appeal?.takeaway && <span className="mt-0.5 block text-xs text-text">Quem lê só o título imagina: {appeal.takeaway}</span>}
    {(review || !named) && <span className="mt-0.5 block text-xs text-muted" title={review && RELEASE_REVIEW_CRITERIA.map(c => `${c.label}: ${review.scores[c.id]}`).join('\n')}>{[review && `Nota editorial ${review.score.toLocaleString('pt-BR')} de 10`, !named && 'sem o nome da faixa'].filter(Boolean).join(', ')}</span>}
  </>
}

/** Uma vez só, acima da lista: vale para todos os títulos. */
export function TitlesNote({ texts, songName }: { texts: ReleaseTexts; songName: string }) {
  const scored = texts.titles.some(t => t.review), unnamed = texts.titles.some(t => !keepsSongName(t.title, songName))
  return scored || unnamed ? <p className="mb-2 text-xs text-muted">{scored && 'A nota é a opinião da IA sobre o texto, não previsão de cliques. '}{unnamed && `Um título pode não trazer o nome da faixa: a música continua se chamando “${songName}”.`}</p> : null
}

export function TextsWarnings({ texts, otherTitle }: { texts: ReleaseTexts; otherTitle: boolean }) {
  const problems = texts.descriptionReview?.problems ?? []
  return <>
    {otherTitle && <p className="text-xs text-warning">A descrição foi escrita para “{texts.descriptionTitle}”. Use Gerar outra descrição para combinar com o título escolhido.</p>}
    {problems.length > 0 && <div className="text-xs text-warning"><p>A revisão ainda aponta problemas na descrição:</p><ul className="mt-1 list-disc space-y-1 pl-4">{problems.map(p => <li key={p} className="break-words">{p}</li>)}</ul></div>}
    {texts.limitations?.map(l => <p key={l} className="text-xs text-warning">{l}</p>)}
  </>
}

const Points = ({ title, items }: { title: string; items?: readonly string[] }) => items?.length ? <><p className="mt-3 text-xs font-medium text-text">{title}</p><ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-muted">{items.map(p => <li key={p}>{p}</li>)}</ul></> : null
export function ResearchDetails({ release }: { release: Release }) {
  const { api, view } = release, research = view?.research
  if (!view || !research) return null
  const link = (title: string, url: string) => <button type="button" className="inline-flex max-w-full items-start gap-1.5 text-left font-medium text-text hover:text-accent" onClick={() => void api.system.openPath(url)}><span className="min-w-0">{title}</span><ExternalLink className="mt-1 h-3 w-3 shrink-0" aria-hidden /></button>
  // Pesquisa feita antes do filtro de gênero, ou para dados que mudaram: não representa mais esta música.
  const stale = !research.profileKey || research.profileKey !== view.profile?.key
  return <details className="text-sm"><summary className={summary}>Pesquisa no YouTube: {research.examples.length} {research.examples.length === 1 ? 'vídeo' : 'vídeos'} {stale ? 'de uma pesquisa antiga' : 'do mesmo público'}</summary>
    {stale && <p className="mt-2 text-xs text-warning">Esta pesquisa não passou pela conferência de gênero atual. Ela será refeita na próxima geração.</p>}
    <ul className="mt-2 space-y-3">{research.examples.map(e => { const metrics = exampleMetrics(e); return <li key={e.url}>{link(e.title, e.url)}
      <span className="block text-xs text-muted">{e.channel}{metrics ? `. ${metrics}` : ''}</span>
      <span className="block text-xs text-muted">{e.why}{e.fitReason ? ` ${e.fit === 'adjacent' ? 'Gênero vizinho' : 'Mesmo público'}: ${e.fitReason}` : ''}</span></li> })}</ul>
    {research.examples.some(e => e.views !== undefined) && <p className="mt-2 text-xs text-muted">Números públicos do YouTube no dia da pesquisa. O título é só um dos motivos do desempenho.</p>}
    <Points title="O que funciona nos títulos" items={research.patterns} />
    <Points title="O que funciona nas descrições" items={research.descriptionPatterns} />
    <Points title="Consultas usadas" items={research.queries} />
    {Boolean(research.rejected?.length) && <><p className="mt-3 text-xs font-medium text-text">Recusados por serem de outro público</p><ul className="mt-1 space-y-2">{research.rejected!.map(e => <li key={e.url} className="text-xs text-muted">{link(e.title, e.url)}<span className="block">{e.channel}. {e.reason}</span></li>)}</ul></>}
  </details>
}

/** O que o Atlas usou do histórico deste canal, e o que ele não consegue ver. */
export function ChannelLearning({ view }: { view: ReleaseView }) {
  const { approved, rejected, results, resultsNote } = view.learning
  if (!approved.length && !rejected.length && !results.length && !resultsNote) return null
  const top = [...results].sort((a, b) => b.ratio - a.ratio).slice(0, 5)
  return <details className="text-sm"><summary className={summary}>O que este canal já ensinou: {approved.length} {approved.length === 1 ? 'título aprovado' : 'títulos aprovados'} e {rejected.length} {rejected.length === 1 ? 'descartado' : 'descartados'}</summary>
    <Points title="Aprovados por você" items={approved.slice(0, 8).map(a => a.title + (a.strategy ? ` (${strategyLabel(a.strategy)})` : a.edited ? ' (escrito por você)' : ''))} />
    <Points title="Descartados em outras músicas" items={rejected.slice(0, 8)} />
    <Points title="Vídeos do canal, do melhor ritmo para o menor" items={top.map(r => `${r.title}: ${r.views.toLocaleString('pt-BR')} visualizações, ${r.ratio.toLocaleString('pt-BR')}x o ritmo diário típico do canal`)} />
    {resultsNote && <p className="mt-3 text-xs text-muted">{resultsNote}</p>}
    <p className="mt-3 text-xs text-muted">CTR, impressões e retenção ficam de fora: o Atlas não tem acesso ao YouTube Analytics deste canal.</p>
  </details>
}
