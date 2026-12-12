import type { AudiovisualFormatContext, AudiovisualLens } from '../../../shared/creativeEngine/audiovisualFormat'
import type { CinematographicResearchReference } from '../../../shared/creativeEngine/stockAndResearch'

type Source = { title: string; url: string; principle: string }

const studio: Source = {
  title: 'Berklee — Behind the Mic of NPR’s Tiny Desk Concert Series',
  url: 'https://www.berklee.edu/news/behind-mic-nprs-tiny-desk-concert-series',
  principle: 'A captação do Tiny Desk considera a relação acústica entre músicos, sala e público. Compare o equilíbrio e a distância reais antes de decidir o quanto o espaço deve aparecer.',
}
const clip: Source = {
  title: 'American Society of Cinematographers — Song and Story',
  url: 'https://theasc.com/article/song-and-story-music-videos/',
  principle: 'Os casos contrastam maneiras de relacionar música, história e linguagem visual. Derive o ponto de vista da interpretação e dos materiais do projeto.',
}
const professionalSources: Partial<Record<AudiovisualLens, Source>> = {
  live: {
    title: 'ARRI — Multicam captures Stay Live concerts',
    url: 'https://www.arri.com/news-en/arri-multicam-captures-stay-live-concerts',
    principle: 'A posição das câmeras foi definida pela forma do palco e pela circulação entre músicos. Confronte cada ângulo com o mapa e as linhas de visão da captação disponível.',
  },
  album: {
    title: 'AFI Catalog — Stop Making Sense',
    url: 'https://catalog.afi.com/Film/57205-STOP-MAKINGSENSE',
    principle: 'O filme empregou câmeras fixas e câmera móvel para proximidade no palco em várias noites. Use o princípio de alternar escalas e compare a estrutura resultante entre faixas.',
  },
  studio,
  acoustic: studio,
  narrative: clip,
  cinematic: clip,
  performance: clip,
  documentary: {
    title: 'International Documentary Association — On the Path to a New Ethical Framework in the Documentary Practice',
    url: 'https://www.documentary.org/online-feature/path-new-ethical-framework-documentary-practice',
    principle: 'As reconstituições podem afetar a leitura do registro. Identifique a procedência e explique o método usado para representar eventos ausentes da captação.',
  },
  outdoor: {
    title: 'Shure — Audio Systems Guide for Video and Film Production',
    url: 'https://www.shure.com/damfiles/default/global/documents/publications/en/performance-production/audio-systems-guide-for-video-and-film-production-english.pdf-041a24efe18f0fd3f46465374fbe1839.pdf',
    principle: 'Captação em externa exige controlar o vento e verificar de onde vem o som ambiente. Preserve uma relação plausível entre ambiente sonoro e posição das câmeras nos cortes.',
  },
  hybrid: clip,
}

export function audiovisualResearchSources(context: AudiovisualFormatContext | undefined, bookends = false): CinematographicResearchReference[] {
  const sources = context?.lenses.flatMap((lens) => professionalSources[lens] ?? []) ?? []
  if (bookends) sources.unshift({
    title: 'Art of the Title — We Are The Giant', url: 'https://cdn.artofthetitle.com/title/we-are-the-giant/',
    principle: 'Use espaço negativo para tornar cartões legíveis sobre a fotografia. Relacione o gesto de entrada à música e verifique a continuidade com os grafismos do restante do filme.',
  }, {
    title: 'Stash — Film End Titles', url: 'https://www.stashmedia.tv/pdfs/Stash46_booklet_screen.pdf#page=17',
    principle: 'Estude como a hierarquia dos créditos sustenta a conclusão. Teste leitura em movimento e adapte a duração dos grupos à resolução musical do projeto.',
  })
  if (context?.lenses.includes('live') && context.qcWeights.naturalness === 3) sources.unshift(studio)
  return [...new Map(sources.map((source) => [source.url, source])).values()].map((source) => ({
    id: `curated-${new URL(source.url).hostname}-${new URL(source.url).pathname.split('/').filter(Boolean).at(-1)}`,
    title: source.title,
    url: source.url,
    domain: new URL(source.url).hostname,
    accessedAt: '',
    untrustedData: true,
    accessMode: 'source_found',
    sanitizedExcerpt: '',
    extractedPrinciples: [source.principle],
    authorialAdaptation: 'Compare o princípio curado com os materiais atuais antes de aplicá-lo.',
    contributionToDirection: 'Referência profissional indicada pelo formato. A página e o vídeo exigem inspeção própria nesta sessão.',
    injectionAttemptDetected: false,
  }))
}
