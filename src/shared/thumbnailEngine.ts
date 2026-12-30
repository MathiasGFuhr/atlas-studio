/**
 * Direção de arte das thumbnails musicais: regras puras, sem rede, sem banco e sem IA.
 * Toda thumb leva manchete. A fotografia nasce sem texto; a tipografia é aplicada depois, por composição determinística.
 */
import { isThumbModel, thumbModel, type ThumbModel, type ThumbModelId } from './thumbnailModels'
import { THUMB_FONTS, isThumbFont, type ThumbFontId } from './thumbnailType'

const text = (value: unknown, max: number) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : ''
const list = (value: unknown, count: number, max: number) => (Array.isArray(value) ? value : []).map(v => text(v, max)).filter(Boolean).slice(0, count)
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const str = (description: string) => ({ type: 'string', description })
const strs = (description: string) => ({ type: 'array', items: { type: 'string' }, description })
const object = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, properties, required: Object.keys(properties) })
const bullet = (items: readonly string[]) => items.map(i => '- ' + i).join('\n')

export type ThumbProposal = 'performance' | 'cinematic' | 'editorial'
export const THUMB_PROPOSALS: ReadonlyArray<{ id: ThumbProposal; label: string; hint: string; brief: string }> = [
  {
    id: 'performance', label: 'Performance', hint: 'A música acontecendo: palco, mãos, banda, voz',
    brief: 'a música acontecendo, em um instante que só existe nesta canção.',
  },
  {
    id: 'cinematic', label: 'Cinematográfica', hint: 'Uma cena que conta a história da letra',
    brief: 'um fotograma da história que a letra conta. Dá para adivinhar um pedaço dela antes de ler a manchete.',
  },
  {
    id: 'editorial', label: 'Editorial musical', hint: 'Uma ideia de capa: cartaz, mural, disco, moldura',
    brief: 'uma ideia de design de capa, montada pelo Atlas com fotografias e letra.',
  },
]
export const THUMB_COUNT = THUMB_PROPOSALS.length
export const isThumbProposal = (value: unknown): value is ThumbProposal => THUMB_PROPOSALS.some(p => p.id === value)
/** Uma correção por proposta depois da revisão: no máximo uma imagem extra no Flow para cada uma. */
export const THUMB_MAX_FIXES = 1
/** Limite do trecho tirado da letra. O nome da música pode ser maior. */
export const THUMB_MAX_WORDS = 4
const HEADLINE_MAX_WORDS = 7

/** O que faz uma thumb musical parecer anúncio. Vai para a direção e para a revisão. */
export const THUMB_FORBIDDEN = [
  'palavras impressas em objetos, placas, caixas, recibos, paredes, tecidos ou letreiros de cena',
  'objeto de banco de imagem, novo e limpo, sem ligação com a cena do clipe',
  'maquete, miniatura ou dupla exposição desenhada pelo gerador de imagens',
  'cenário que não existe no videoclipe nem no universo do artista',
  'cores de brinquedo, saturação alta, HDR, brilho em volta da pessoa, pele lisa de plástico, aparência de desenho, jogo ou 3D',
  'pose de propaganda: sorriso para a câmera segurando ou apontando algo',
] as const

// ---------------------------------------------------------------- guia do artista

export type ThumbReferenceKind = 'official_video' | 'performance' | 'live' | 'dvd' | 'label_release' | 'channel'
const REFERENCE_KINDS: Record<ThumbReferenceKind, string> = {
  official_video: 'videoclipe oficial', performance: 'performance musical', live: 'show ao vivo', dvd: 'DVD ou gravação ao vivo', label_release: 'lançamento de gravadora', channel: 'canal de posicionamento parecido',
}
export type ThumbReference = { title: string; channel: string; url: string; why: string; kind?: ThumbReferenceKind }
export type ThumbGuide = {
  genre: string; subgenre: string; audience: string; persona: string
  identity: string; wardrobe: string; instruments: string
  photography: string; light: string; color: string; expression: string
  typography: string; fonts: ThumbFontId[]
  principles: string[]; avoid: string[]
  /** Thumbnails de canais reais que servem de régua de acabamento. Vazio quando a pesquisa não achou nenhuma boa. */
  references: ThumbReference[]
  /** Gêneros cadastrados quando o guia foi escrito; se mudarem, ele é refeito. */
  registeredGenres: string[]
  provider: string; createdAt: string
}
const genreRule = (genres: readonly string[]) => genres.length ? `GÊNERO CADASTRADO PELO DONO DO CANAL (vale sobre qualquer dedução): ${genres.join(', ')}` : ''

export const THUMB_RESEARCH_SCHEMA = object({
  genre: str('Gênero musical do artista, em português'),
  subgenre: str('Subgênero mais preciso que as evidências sustentam'),
  references: {
    type: 'array', description: 'De 16 a 20 vídeos musicais reais do YouTube, do mesmo nicho',
    items: object({ url: str('Endereço completo youtube.com/watch?v='), kind: { type: 'string', enum: Object.keys(REFERENCE_KINDS) }, why: str('O que a thumbnail dele ensina, em uma frase') }),
  },
})
export function buildThumbResearchPrompt(context: string, genres: readonly string[] = []): string {
  return [
    'Você pesquisa direção de arte de lançamentos musicais. Use a pesquisa na web e responda somente com o JSON pedido.',
    '', context, genreRule(genres), '',
    'TAREFA: descubra o gênero e o subgênero reais deste ARTISTA pelas evidências acima (gênero cadastrado, instrumentos, estilo, canal, letra; uma música sozinha não define o artista) e encontre no YouTube vídeos do MESMO nicho cujas thumbnails sejam desenhadas: nome da música ou do show em letra grande, artista em destaque e acabamento de gravadora.',
    `- Cubra tipos diferentes: ${Object.values(REFERENCE_KINDS).join(', ')}.`,
    '- Use canais oficiais de artistas, gravadoras, festivais e programas de música conhecidos, de preferência com muitos inscritos e milhões de visualizações. Canais que desenham a thumb (shows, sessões ao vivo, lançamentos de gravadora) valem mais que clipes com um fotograma qualquer.',
    '- Varie os canais: no máximo três vídeos de cada um.',
    '- Fora: compilações, playlists, vídeos só com letra, trechos de filme ou desenho, canais de fãs, canais de música gerada por IA, o canal do próprio artista acima, tutoriais, reacts e qualquer coisa de outro gênero.',
    '- Só cite endereços que você abriu ou viu na pesquisa. Nunca monte um endereço de memória.',
  ].join('\n')
}
export function readThumbResearch(raw: Record<string, unknown>): { genre: string; subgenre: string; references: Array<{ url: string; kind?: ThumbReferenceKind; why: string }> } {
  return {
    genre: text(raw.genre, 80), subgenre: text(raw.subgenre, 120),
    references: (Array.isArray(raw.references) ? raw.references : []).map(record).flatMap(r => {
      const url = text(r.url, 200), kind = Object.hasOwn(REFERENCE_KINDS, String(r.kind)) ? r.kind as ThumbReferenceKind : undefined
      return url ? [{ url, why: text(r.why, 240), ...(kind ? { kind } : {}) }] : []
    }).slice(0, 20),
  }
}

const fontMenu = THUMB_FONTS.map(f => `  - ${f.id}: ${f.character}`).join('\n')
export const THUMB_GUIDE_SCHEMA = object({
  genre: str('Gênero, em português'), subgenre: str('Subgênero, em português'),
  audience: str('Quem ouve este artista, em uma frase'), persona: str('Personalidade artística, em uma frase'),
  identity: str('O que torna o artista reconhecível: rosto, idade, cabelo, barba, postura'),
  wardrobe: str('Figurino que pertence a ele'), instruments: str('Formação e instrumentos reais'),
  photography: str('Caráter da fotografia: textura, grão, contraste, época, em inglês, sem citar lente, distância nem enquadramento'), light: str('Que qualidade de luz favorece o artista e o gênero, em qualquer cenário, em inglês'), color: str('Tratamento de cor do gênero e do artista, sem citar cenário, em inglês'),
  expression: str('Expressões verdadeiras para ele e para o gênero, em inglês'),
  typography: str('Como a manchete deste nicho é desenhada: peso, caixa e contraste, em português, sem citar cor nem posição: elas mudam a cada música'),
  fonts: { type: 'array', items: { type: 'string', enum: THUMB_FONTS.map(f => f.id) }, description: 'De 4 a 6 fontes do catálogo, de famílias diferentes (condensada, larga, serifa, manuscrita, pincelada), que combinam com o artista. Elas se revezam entre os lançamentos' },
  principles: strs('De 4 a 7 princípios de luz, letra, cor e acabamento extraídos das thumbnails examinadas. Nenhum fixa enquadramento, distância ou posição do artista: cada música recebe uma composição diferente'),
  avoid: strs('De 3 a 6 erros que fariam este artista parecer outra coisa'),
  best_references: { type: 'array', items: { type: 'integer' }, description: 'Números das thumbnails da folha que servem de régua, da melhor para a pior, até 9. Vazio sem folha' },
})
export function buildThumbGuidePrompt(context: string, input: { genre: string; subgenre: string; genres?: readonly string[]; references: readonly ThumbReference[]; images: readonly string[] }): string {
  return [
    'Você é diretor de arte de uma gravadora e vai escrever o guia visual de UM artista. O guia vale só para ele: outro artista teria outro guia. Ele também vale para todas as músicas dele: a música abaixo serve de amostra, e o guia não cita lugar, figurino, objeto ou cor de um videoclipe específico.',
    'Responda somente com o JSON pedido.', '', context, genreRule(input.genres ?? []), '',
    input.genre ? `GÊNERO ENCONTRADO NA PESQUISA: ${input.genre}${input.subgenre ? `, ${input.subgenre}` : ''}` : '',
    'IMAGENS ANEXADAS, nesta ordem:\n' + input.images.map((name, i) => `${i + 1}. ${name}`).join('\n'),
    input.references.length ? 'THUMBNAILS DA FOLHA DE REFERÊNCIAS, da esquerda para a direita e de cima para baixo:\n' + input.references.map((r, i) => `${i + 1}. "${r.title}" (${r.channel})${r.kind ? `, ${REFERENCE_KINDS[r.kind]}` : ''}`).join('\n') : 'Não há thumbnails de referência desta vez: baseie os princípios no universo visual do próprio artista.',
    '',
    'EXAMINE de verdade cada imagem antes de escrever:',
    '- Nas referências, observe como elas são diferentes entre si em composição, fotografia, tipografia, expressão e contraste. Extraia princípios de acabamento. Nunca descreva uma delas para ser copiada.',
    input.references.length ? '- Em best_references, escolha só as que têm design de verdade: manchete grande e legível, artista real em destaque, cor e contraste fortes. Deixe fora fotograma sem texto, tarja preta, desenho animado, arte de IA, foto amadora e texto miúdo.' : '',
    '- Toda thumb deste artista leva a manchete com o nome da música ou um trecho da letra. Os princípios ensinam a desenhar essa manchete; nenhum deles recomenda thumb sem texto.',
    '- Nas fichas, observe rosto, idade, postura, estilo de roupa, músicos e instrumentos. Descreva só o que se vê.',
    '- Não fixe cor para a manchete em nenhum campo: ela nasce da foto e da emoção de cada música. As referências usam muitas cores, e um artista com a mesma cor em todas as thumbs fica genérico.',
    `CATÁLOGO DE FONTES (só estas existem):\n${fontMenu}`,
    'Seja específico. "Cinematográfico", "premium" e "impactante" não são direções.',
  ].filter(Boolean).join('\n')
}
export function readThumbGuide(raw: Record<string, unknown>, meta: Pick<ThumbGuide, 'references' | 'registeredGenres' | 'provider' | 'createdAt'>): ThumbGuide {
  const fonts = [...new Set((Array.isArray(raw.fonts) ? raw.fonts : []).filter(isThumbFont))].slice(0, 6)
  const guide: ThumbGuide = {
    genre: text(raw.genre, 80), subgenre: text(raw.subgenre, 120), audience: text(raw.audience, 240), persona: text(raw.persona, 240),
    identity: text(raw.identity, 500), wardrobe: text(raw.wardrobe, 300), instruments: text(raw.instruments, 400),
    photography: text(raw.photography, 400), light: text(raw.light, 300), color: text(raw.color, 300), expression: text(raw.expression, 300),
    typography: text(raw.typography, 400), fonts: fonts.length ? fonts : [THUMB_FONTS[0]!.id],
    principles: list(raw.principles, 7, 240), avoid: list(raw.avoid, 6, 200), ...meta,
  }
  if (!guide.genre || !guide.photography || !guide.principles.length) throw new Error('A IA não concluiu o guia visual do artista. Tente novamente.')
  return guide
}
export function thumbGuideBlock(g: ThumbGuide): string {
  const line = (label: string, value: string) => value ? `- ${label}: ${value}` : ''
  return [
    'GUIA VISUAL DESTE ARTISTA:',
    line('Gênero', [g.genre, g.subgenre].filter(Boolean).join(', ')), line('Público', g.audience), line('Personalidade', g.persona), line('Identidade', g.identity),
    line('Figurino', g.wardrobe), line('Instrumentos e formação', g.instruments), line('Fotografia', g.photography), line('Luz', g.light), line('Cor', g.color),
    line('Expressão', g.expression), line('Tipografia (cor da manchete é decidida em cada música)', g.typography), line('Fontes indicadas', g.fonts.join(', ')),
    g.principles.length ? 'Princípios de acabamento:\n' + bullet(g.principles) : '', g.avoid.length ? 'Evitar neste artista:\n' + bullet(g.avoid) : '',
  ].filter(Boolean).join('\n')
}

/** Referências que a IA escolheu olhando a folha. Sem escolha válida, nenhuma serve de régua. */
export function bestThumbReferences<T>(raw: Record<string, unknown>, found: readonly T[]): T[] {
  const numbers = Array.isArray(raw.best_references) ? raw.best_references : []
  return [...new Set(numbers.filter((n): n is number => Number.isInteger(n) && n >= 1 && n <= found.length))].slice(0, 9).map(n => found[n - 1]!)
}

// ---------------------------------------------------------------- direção das três propostas

export type ThumbFrameTrack = 'singer' | 'band' | 'broll' | 'audience' | 'video'
export type ThumbFrame = { path: string; track: ThumbFrameTrack; title: string }
const TRACK_LABEL: Record<ThumbFrameTrack, string> = { singer: 'cantor', band: 'banda', broll: 'cena da história', audience: 'plateia', video: 'quadro do vídeo pronto' }
export type ThumbVisualRole = 'singer' | 'band' | 'stage' | 'object' | 'audience' | 'camera' | 'manual'
export type ThumbVisualRef = { key: string; name: string; role: ThumbVisualRole; path: string }
const VISUAL_ROLE_LABEL: Record<ThumbVisualRole, string> = {
  singer: 'cantor · Look deste clipe',
  band: 'banda · figurino e instrumentos deste clipe',
  stage: 'cenário / palco deste clipe',
  object: 'objeto / microfone deste clipe',
  audience: 'plateia deste clipe',
  camera: 'plano completo do palco',
  manual: 'referência manual',
}
/** Limite seguro de referências (Visual + quadros) por imagem enviada ao Flow. */
export const MAX_THUMB_FLOW_REFS = 8
const MAX_THUMB_SINGER_LOOKS = 4
const refPathKey = (file: string) => file.trim().replace(/\\/g, '/').toLowerCase()

/**
 * Seleciona as referências do Visual deste clipe que acompanham uma foto nova no Flow:
 * o Look do cantor criado para este vídeo entra sempre primeiro; cenário, banda, objetos
 * e plateia entram conforme a direção pedir (ou com padrão seguro se não houver lista).
 */
export function selectThumbVisualRefs(
  visualRefs: readonly ThumbVisualRef[],
  proposal: ThumbProposal,
  chosenPaths?: readonly string[],
  maxRefs = MAX_THUMB_FLOW_REFS,
  /** Composição sem ninguém: só lugar, objeto e plateia acompanham o pedido. */
  empty = false,
): ThumbVisualRef[] {
  const deduped: ThumbVisualRef[] = []
  const seen = new Set<string>()
  for (const ref of visualRefs) {
    const key = refPathKey(ref.path)
    if (!key || seen.has(key)) continue
    seen.add(key)
    if (empty && (ref.role === 'singer' || ref.role === 'band' || ref.role === 'manual')) continue
    deduped.push(ref)
  }
  const singers = deduped.filter(r => r.role === 'singer').slice(0, MAX_THUMB_SINGER_LOOKS)
  const manuals = deduped.filter(r => r.role === 'manual')
  const base = singers.length ? singers : manuals.slice(0, MAX_THUMB_SINGER_LOOKS)
  const extras: ThumbVisualRef[] = []
  const chosenKeys = (chosenPaths ?? []).map(refPathKey).filter(Boolean)
  if (chosenKeys.length) {
    const byKey = new Map(deduped.map(r => [refPathKey(r.path), r]))
    for (const key of chosenKeys) {
      const hit = byKey.get(key)
      if (hit) extras.push(hit)
    }
  } else {
    if (proposal !== 'cinematic') extras.push(...deduped.filter(r => r.role === 'band'))
    const stage = deduped.find(r => r.role === 'stage') ?? deduped.find(r => r.role === 'camera')
    if (stage) extras.push(stage)
    if (singers.length && manuals.length) extras.push(...manuals)
  }
  const selected: ThumbVisualRef[] = []
  const used = new Set<string>()
  for (const ref of [...base, ...extras]) {
    const key = refPathKey(ref.path)
    if (used.has(key)) continue
    used.add(key)
    selected.push(ref)
    if (selected.length >= maxRefs) break
  }
  return selected
}

/** `clip`: quadro que já existe, sem custo. `flow`: fotografia nova no Google Flow. */
export type ThumbTextSide = 'left' | 'right'
export type ThumbPhoto = { source: 'clip'; frame: string } | { source: 'flow'; prompt: string; frames: string[]; visuals?: string[]; textSide?: ThumbTextSide }
export type ThumbDirection = { proposal: ThumbProposal; model: ThumbModelId; /** Outros quadros do clipe que entram na montagem. */ extras: string[]; concept: string; photo: ThumbPhoto; lettering: string; letteringReason: string }

export const THUMB_FRAMES_PER_SHEET = 12
export const THUMB_FRAME_LIMIT = 48
/** Distribui o limite entre as faixas para nenhuma sumir, mantendo a ordem do clipe em cada uma. */
export function pickThumbFrames(frames: readonly ThumbFrame[], limit = THUMB_FRAME_LIMIT): ThumbFrame[] {
  if (frames.length <= limit) return [...frames]
  const share: Record<ThumbFrameTrack, number> = { singer: 0.5, band: 0.2, broll: 0.25, audience: 0.05, video: 1 }
  const spread = (items: ThumbFrame[], count: number) => items.length <= count ? items : Array.from({ length: count }, (_, i) => items[Math.floor(i * items.length / count)]!)
  const chosen = new Set((Object.keys(share) as ThumbFrameTrack[]).flatMap(track => spread(frames.filter(f => f.track === track), Math.max(1, Math.floor(limit * share[track])))))
  for (const frame of frames) { if (chosen.size >= limit) break; chosen.add(frame) }
  return frames.filter(f => chosen.has(f)).slice(0, limit)
}

/** As composições oferecidas a cada proposta nesta rodada. */
export type ThumbDeal = Partial<Record<ThumbProposal, readonly ThumbModel[]>>
const directionItem = (models: readonly ThumbModel[]) => object({
  model: { type: 'string', enum: models.map(m => m.id), description: 'Composição escolhida entre as oferecidas a esta proposta' },
  concept: str('O que a imagem mostra e que verso ou ideia desta música ela conta, em uma frase, em português'),
  source: { type: 'string', enum: ['clip', 'new'], description: 'clip: usa um quadro numerado do videoclipe. new: pede uma fotografia nova' },
  frame: { type: 'integer', description: 'Número do quadro escolhido quando source é clip; 0 quando é new' },
  extra_frames: { type: 'array', items: { type: 'integer' }, description: 'Só quando a composição pede outras fotos: números dos quadros do videoclipe que entram na montagem, diferentes entre si e da foto principal. Vazio nas demais' },
  reference_frames: { type: 'array', items: { type: 'integer' }, description: 'Quando source é new: 1 ou 2 quadros que dão figurino, lugar e luz. Vazio sem quadros' },
  reference_visuals: { type: 'array', items: { type: 'integer' }, description: 'Quando source é new: números das referências do Visual deste clipe necessárias para a foto (cenário, banda, objetos, plateia; o Look do cantor deste clipe já entra automaticamente). Vazio quando é clip' },
  photo_prompt: str('Quando source é new: a fotografia completa em inglês, sem nenhum texto na imagem. Vazio quando é clip'),
  text_side: { type: 'string', enum: ['left', 'right'], description: 'Lado mais livre da imagem' },
  lettering: str('Manchete da thumb no idioma da música: o nome da música ou um trecho curto da letra. Nunca vazio'),
  lettering_reason: str('Por que esta manchete faz parar e clicar, em português'),
})
const dealt = (deal: ThumbDeal) => THUMB_PROPOSALS.filter(p => deal[p.id]?.length)
export const thumbDirectionSchema = (deal: ThumbDeal) => object(Object.fromEntries(dealt(deal).map(p => [p.id, directionItem(deal[p.id]!)])))

export type ThumbDirectionInput = {
  context: string; guide: ThumbGuide; title: string
  /** Nome da música, já pronto para a manchete. */
  headline: string
  frames: readonly ThumbFrame[]
  /** Referências criadas na etapa Visual deste clipe (Look do cantor, banda, cenário, objetos, plateia). */
  visualRefs?: readonly ThumbVisualRef[]
  /** Descrição de cada imagem anexada, na ordem. */
  images: readonly string[]
  used: readonly string[]
  /** Quadros já usados nas outras propostas ou em versões anteriores. */
  usedFrames?: readonly string[]
  deal: ThumbDeal
  /** O que as outras propostas em vigor já mostram. */
  others?: readonly string[]
  problem?: string
}
export function buildThumbDirectionPrompt(input: ThumbDirectionInput): string {
  const wanted = dealt(input.deal), single = wanted.length === 1
  const taken = input.frames.flatMap((f, i) => input.usedFrames?.includes(f.path) ? [i + 1] : [])
  return [
    'Você é o diretor de arte de uma gravadora escolhendo a fotografia de lançamento de um videoclipe. Cada fotografia vira uma thumbnail de YouTube com manchete. Cada lançamento desta gravadora tem uma capa que não se parece com nenhuma outra: o público reconhece a música pela imagem. O resultado precisa parecer lançamento de gravadora, não anúncio, apresentação de empresa, conteúdo infantil nem imagem genérica de IA.',
    'Responda somente com o JSON pedido.', '', input.context, '', thumbGuideBlock(input.guide), '',
    input.title ? `TÍTULO DO VÍDEO (aparece ao lado da thumb): ${input.title}` : '',
    input.images.length ? 'IMAGENS ANEXADAS, nesta ordem:\n' + input.images.map((name, i) => `${i + 1}. ${name}`).join('\n') : '',
    input.visualRefs?.length ? `REFERÊNCIAS DO VISUAL DESTE CLIPE (criadas para gerar todas as cenas deste vídeo; o número está no canto da folha do Visual):\n${input.visualRefs.map((r, i) => `${i + 1}: ${r.name} (${VISUAL_ROLE_LABEL[r.role]})`.slice(0, 140)).join('\n')}` : '',
    input.frames.length ? `QUADROS DO VIDEOCLIPE (o número está no canto de cada quadro):\n${input.frames.map((f, i) => `${i + 1}: ${TRACK_LABEL[f.track]}, ${f.title}`.slice(0, 140)).join('\n')}` : 'Este projeto ainda não tem imagens do videoclipe: todas as propostas usam source "new".',
    '', `ENTREGA: ${single ? 'só esta proposta' : 'três propostas, cada uma com uma estratégia própria'}. Para cada proposta, escolha UMA das composições oferecidas: a que melhor conta esta letra. Leia a letra primeiro, ache a imagem mais forte que existe nela e só então escolha.`,
    ...wanted.map(p => [
      `\n${p.id} (${p.label}): ${p.brief}`,
      ...input.deal[p.id]!.map(m => `- ${m.id}, "${m.label}": ${m.idea}${m.extras ? ` Precisa de ${m.extras} ${m.extras === 1 ? 'outro quadro' : 'outros quadros'} do videoclipe em extra_frames.` : ''}\n  Fotografia: ${m.shot}`),
    ].join('\n')),
    '\nA composição escolhida manda no enquadramento, acima de qualquer hábito do gênero. As thumbs reais da última folha mostram quantas soluções existem.',
    input.others?.length ? 'As outras propostas em vigor já mostram isto; faça outra coisa:\n' + bullet(input.others) : '',
    '', 'FOTOGRAFIA:',
    input.visualRefs?.length
      ? '- O Look do cantor criado no Visual deste clipe entra automaticamente em toda foto "new": mantenha exatamente o rosto e o figurino desse Look, nunca outra roupa ou fotos antigas do canal.\n- Em "reference_visuals", liste apenas os números das demais referências do Visual de que esta fotografia precisa (ex.: cenário/palco se a foto acontece nele; banda só se músicos aparecerem na foto; objetos ou plateia se entrarem no quadro).'
      : '',
    input.frames.length
      ? '- Lugar, figurino, luz e cor deste lançamento são os dos quadros e do Visual deste clipe. Onde o guia do artista disser outra coisa, valem os quadros e o Visual deste clipe.\n- Examine os quadros um a um. Quando houver um quadro com expressão natural e forte, rosto correto, mãos e instrumentos corretos e enquadramento de cinema, use-o (source "clip"): ele já pertence ao clipe. O quadro também precisa já ter a composição escolhida (distância, tamanho da pessoa, área livre). Quando não tiver, peça "new": não encaixe um plano médio comum em uma composição que pede outra coisa. As cenas da história, os objetos, os lugares, os detalhes de mãos e a plateia do clipe costumam já ter essas composições: procure neles primeiro, porque não custam nada. Nas montagens editoriais (cartaz, mural, duas imagens, disco, moldura), o quadro do clipe é a escolha normal, e a foto nova só entra quando nenhum serve.'
      : '',
    taken.length ? `- Quadros já usados, não repita: ${taken.join(', ')}.` : '',
    '- Boca no meio de uma sílaba feia, olhar vazio, mão deformada ou músico repetido eliminam um quadro.',
    '- Em "new", escreva a fotografia como um fotógrafo descreve uma foto feita: quem, o que está fazendo, onde (o mesmo lugar e o mesmo Look/figurino criados para este clipe), lente em mm, distância, direção e fonte real da luz, profundidade, o que está fora de foco. Uma única fotografia, com a distância, o tamanho da pessoa e a área livre que a composição escolhida descreve. Cite o detalhe desta letra que faz a foto pertencer só a esta música.',
    '- Pense na miniatura do celular: um só assunto, forma simples e uma cor dominante. O assunto pode ser um rosto, uma silhueta, mãos, um objeto ou um lugar.',
    single ? '' : '- As três propostas mudam entre si a distância da câmera, o lugar, a hora do dia ou a luz, e a cor dominante. No máximo uma é retrato do peito para cima.',
    '- Pele com textura, expressão espontânea, instrumentos com construção correta, luz possível naquele lugar, cor natural e contraste equilibrado.',
    'PROIBIDO:\n' + bullet(THUMB_FORBIDDEN),
    '', 'MANCHETE:',
    `- Toda proposta leva manchete. A escolha normal é o nome da música: "${input.headline}". É ele que o público procura e lembra.`,
    `- ${single ? 'Se um trecho da letra for mais forte que o nome da música' : 'No máximo uma das três propostas pode trocar o nome da música por um trecho da letra que seja mais forte'}: de 1 a ${THUMB_MAX_WORDS} palavras seguidas, com a mesma grafia. O Atlas confere com a letra e usa o nome da música quando o trecho não está nela.`,
    '- O nome do artista entra sozinho, como assinatura. Não o escreva na manchete. Nunca use promessa de clique.',
    '- Nunca descreva o texto dentro de photo_prompt: a tipografia é composta depois.',
    input.used.length ? '\nJÁ USADO EM OUTROS LANÇAMENTOS (não repita a ideia):\n' + bullet(input.used) : '',
    input.problem ? `\nA VERSÃO ANTERIOR FOI REPROVADA NA REVISÃO: ${input.problem}\nResolva exatamente isso.` : '',
  ].filter(Boolean).join('\n')
}

const fold = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
type LetteringRules = { title: string; songName: string; artistName: string; lyrics: string }
/** O nome da música como manchete: sem subtítulo, sem o que vem entre parênteses e curto o bastante para a miniatura. */
export function thumbHeadline(names: Pick<LetteringRules, 'songName' | 'title'>): string {
  const base = text(names.songName, 160) || text(names.title, 160)
  const short = base.replace(/\s*[([{].*?[)\]}]\s*/g, ' ').split(/\s+[|–—-]\s+/)[0]!.replace(/["“”«»]/g, '').replace(/\s+/g, ' ').replace(/[.,;:]+$/, '').trim() || base
  return short.split(' ').slice(0, HEADLINE_MAX_WORDS).join(' ')
}
/** Vale o nome da música ou um trecho curto que está na letra. Texto inventado, vazio ou só com o nome do artista vira o nome da música. */
export function cleanThumbLettering(raw: unknown, names: LetteringRules): string {
  const value = text(raw, 80).replace(/["“”«»]/g, '').replace(/[.,;:]+$/, '').trim()
  const headline = thumbHeadline(names), key = fold(value)
  if (!key || key === fold(headline) || key === fold(names.artistName)) return headline
  return key.split(' ').length <= THUMB_MAX_WORDS && ` ${fold(names.lyrics)} `.includes(` ${key} `) ? value : headline
}
export function readThumbDirections(
  raw: Record<string, unknown>,
  input: LetteringRules & { frames: readonly ThumbFrame[]; visualRefs?: readonly ThumbVisualRef[]; deal: ThumbDeal; usedFrames?: readonly string[] },
): ThumbDirection[] {
  const used = new Set(input.usedFrames ?? [])
  const at = (n: unknown) => typeof n === 'number' ? input.frames[n - 1]?.path : undefined
  const visualAt = (n: unknown) => typeof n === 'number' ? input.visualRefs?.[n - 1]?.path : undefined
  return dealt(input.deal).map(p => {
    const item = record(raw[p.id]), offered = input.deal[p.id]!, model = offered.find(m => m.id === item.model) ?? offered[0]!, concept = text(item.concept, 400), prompt = typeof item.photo_prompt === 'string' ? item.photo_prompt.trim().slice(0, 4000) : '', frame = at(item.frame)
    const fresh = frame && !used.has(frame) ? frame : undefined
    const visuals = [...new Set((Array.isArray(item.reference_visuals) ? item.reference_visuals : []).map(visualAt).filter((f): f is string => Boolean(f)))].slice(0, MAX_THUMB_FLOW_REFS)
    const photo: ThumbPhoto | null = item.source === 'clip' && fresh ? { source: 'clip', frame: fresh }
      : prompt ? { source: 'flow', prompt, frames: [...new Set((Array.isArray(item.reference_frames) ? item.reference_frames : []).map(at).filter((f): f is string => Boolean(f)))].slice(0, 2), ...(visuals.length ? { visuals } : {}), textSide: item.text_side === 'right' ? 'right' : 'left' }
        : null
    if (!concept || !photo) throw new Error('A IA não devolveu todas as direções das thumbs. Tente novamente.')
    // O mesmo quadro em duas propostas faria duas versões da mesma thumb.
    if (photo.source === 'clip') used.add(photo.frame)
    const extras: string[] = [], own = photo.source === 'clip' ? photo.frame : ''
    // Faltou quadro na resposta: completa com os que estão mais longe um do outro no clipe.
    const spare = input.frames.map((_, i) => input.frames[(i * 7 + 3) % input.frames.length]!.path)
    for (const f of [...(Array.isArray(item.extra_frames) ? item.extra_frames : []).map(at), ...spare, ...input.frames.map(x => x.path)]) if (f && f !== own && !extras.includes(f) && extras.length < (model.extras ?? 0)) extras.push(f)
    return { proposal: p.id, model: model.id as ThumbModelId, extras, concept, photo, lettering: cleanThumbLettering(item.lettering, input), letteringReason: text(item.lettering_reason, 300) }
  })
}

/** Pedido final ao Flow: só a fotografia. As frases são afirmativas para o gerador não desenhar o que se quer evitar. */
export function thumbPhotoPrompt(
  prompt: string,
  guide: ThumbGuide,
  input: { hasBandSheet: boolean; hasFrames: boolean; hasClipLook?: boolean; hasStageRef?: boolean; hasObjectRefs?: boolean; textSide?: ThumbTextSide; model?: ThumbModelId },
): string {
  const model = thumbModel(input.model), free = input.textSide ?? 'left', full = free === 'left' ? 'right' : 'left'
  const hasClipWorld = input.hasFrames || Boolean(input.hasStageRef)
  const lookLine = model.empty ? '' : model.faceless
    ? 'The attached look reference defines the artist: keep exactly the same build, hair, skin, tattoos and the outfit created for this video. Reference sheets only inform identity and wardrobe; the result is one single full-frame photograph.'
    : input.hasClipLook === false
    ? 'The attached artist reference images define the lead artist: keep exactly the same face, age, hair, facial hair and tattoos. Reference sheets only inform identity; the result is one single full-frame photograph.'
    : 'The attached music video look reference defines the lead artist: keep exactly the same face, age, hair, facial hair, tattoos, and the exact outfit/wardrobe created for this video. Reference sheets only inform identity and wardrobe; the result is one single full-frame photograph.'
  return [
    `Composition, which rules the framing of this picture: ${model.shot}`,
    prompt,
    `Photographic direction: ${guide.photography}${hasClipWorld ? '' : ` Light: ${guide.light} Color: ${guide.color}`}`,
    lookLine,
    input.hasBandSheet ? 'The attached clip band reference sheet defines the real musicians, their outfits for this video and their exact instruments. Any musician in the frame is one of them, playing their own instrument.' : '',
    input.hasStageRef ? 'The attached clip stage/location reference defines the real physical setting, architecture and backdrop of this music video.' : '',
    input.hasObjectRefs ? 'The attached clip object/audience references define the exact props, microphone or crowd of this music video.' : '',
    input.hasFrames ? 'The attached music video frames define the location, wardrobe, light and color of this release: the photograph was taken on that same set, on the same day.' : '',
    'A real photograph made by a documentary photographer with a full-frame camera, straight out of the camera: natural skin with pores and lines, spontaneous gesture, correct hands, correctly built instruments, light that exists in that place, natural color, balanced contrast, small everyday imperfections.',
    `Wide 16:9 picture with one subject that reads at a glance in a small size.${model.crop === 'side' ? ` The artist stays on the ${full} side and the ${free} side is open, simple, real background.` : ''}`,
    'Every surface in the scene is plain and unmarked, and the picture is a clean photograph without lettering.',
  ].filter(Boolean).join('\n\n')
}

// ---------------------------------------------------------------- revisão da imagem pronta

/** `photo`: só outra fotografia resolve. `type`: basta refazer a tipografia. */
export const THUMB_CHECKS = {
  professional: { fix: 'photo', ask: 'parece uma thumbnail profissional de música, de gravadora?' },
  genre: { fix: 'photo', ask: 'representa o gênero deste artista?' },
  identity: { fix: 'photo', ask: 'quem aparece é a mesma pessoa do Look criado para este clipe (rosto, idade, cabelo, barba e figurino)? Quando a composição não mostra o rosto ou não tem ninguém, basta não contradizer o Look' },
  photographic: { fix: 'photo', ask: 'parece uma fotografia autêntica, com pele e luz reais?' },
  clip: { fix: 'photo', ask: 'pertence ao universo do videoclipe (lugar, figurino, luz)?' },
  impact: { fix: 'photo', ask: 'a imagem cumpre a composição pedida e prende o olhar?' },
  clean: { fix: 'photo', ask: 'está livre de defeitos visíveis de IA (mãos, dentes, instrumentos, pessoas repetidas)?' },
  not_ad: { fix: 'photo', ask: 'está longe de propaganda genérica, apresentação de empresa e conteúdo infantil?' },
  distinct: { fix: 'photo', ask: 'é claramente diferente das outras propostas e das últimas thumbs dos outros lançamentos em cena, distância e luz?' },
  headline: { fix: 'photo', ask: 'tem a manchete escrita, legível e com espaço de verdade para ela na foto?' },
  text: { fix: 'type', ask: 'a manchete está correta, legível e bem composta, sem cobrir rosto?' },
  design: { fix: 'type', ask: 'a tipografia tem design de capa (peso, hierarquia, integração com a foto) no nível da folha de canais reais?' },
  small: { fix: 'type', ask: 'continua funcionando no tamanho pequeno da última folha?' },
} as const satisfies Record<string, { fix: 'photo' | 'type'; ask: string }>
export type ThumbCheck = keyof typeof THUMB_CHECKS
/** Uma letra ruim também derruba estas respostas: com defeito de letra apontado, refazer a letra vem antes de gastar outra foto. */
const LETTER_SYMPTOMS: readonly ThumbCheck[] = ['professional', 'genre', 'impact', 'headline']
/** Em papel, moldura ou disco, o desenho também pode parecer propaganda ou fora do clipe. */
const SCENE_SYMPTOMS: readonly ThumbCheck[] = [...LETTER_SYMPTOMS, 'not_ad', 'clip']
export type ThumbReview = { approved: boolean; failed: ThumbCheck[]; note: string; provider: string; checkedAt: string }
const checkIds = Object.keys(THUMB_CHECKS) as ThumbCheck[]
export const thumbReviewSchema = (proposals: readonly ThumbProposal[]) => object(Object.fromEntries(proposals.map(p => [p, object({
  ...Object.fromEntries(checkIds.map(id => [id, { type: 'boolean' }])),
  note: str('O defeito principal que se vê, em uma frase, em português. Vazio quando tudo está certo'),
})])))
export function buildThumbReviewPrompt(input: { songName: string; artistName: string; title: string; guide: ThumbGuide; images: readonly string[]; thumbs: ReadonlyArray<{ proposal: ThumbProposal; model?: ThumbModelId; lettering: string; fromClip?: boolean }>; others: readonly string[] }): string {
  return [
    'Você revisa thumbnails musicais prontas antes de o artista ver. Julgue só o que está na imagem, como um diretor de arte exigente de gravadora. Não elogie e não justifique: responda somente com o JSON pedido.',
    `MÚSICA: ${input.songName}. ARTISTA: ${input.artistName}. TÍTULO DO VÍDEO: ${input.title || input.songName}.`, thumbGuideBlock(input.guide),
    'IMAGENS ANEXADAS, nesta ordem:\n' + input.images.map((name, i) => `${i + 1}. ${name}`).join('\n'),
    'THUMBS A JULGAR:\n' + input.thumbs.map(t => `- ${t.proposal}, composição "${thumbModel(t.model).label}": ${thumbModel(t.model).idea} A manchete deve ser exatamente "${t.lettering}", com o nome do artista menor como assinatura.${t.fromClip ? ' As fotos são quadros do próprio clipe, mesmo que não estejam na folha: clip é true.' : ''}`).join('\n'),
    input.others.length ? 'Propostas em vigor que não estão em julgamento, só para comparar:\n' + bullet(input.others) : '',
    'PERGUNTAS, para cada thumb (true quando a resposta é sim):\n' + checkIds.map(id => `- ${id}: ${THUMB_CHECKS[id].ask}`).join('\n'),
    'São sinais de reprovação:\n' + bullet(THUMB_FORBIDDEN),
    'Etiquetas coladas, papel liso, moldura, letra vazada, assinatura solta no canto e preto e branco são escolhas de desenho do estúdio: julgue se ficaram bem feitas, não se existem.',
    'Reprove o defeito que o público percebe na miniatura ou na thumb inteira: rosto coberto, letra difícil de ler, objeto principal tapado, deformação evidente, foto que contradiz o clipe, cara de propaganda. Minúcia que só aparece ampliando (ferragem de bateria, costura, cabo) não reprova. Sem defeito desse tipo, aprove.',
  ].filter(Boolean).join('\n\n')
}
/** A aprovação é calculada aqui, item a item: a IA responde as perguntas, não decide o resultado. */
export function readThumbReviews(raw: Record<string, unknown>, proposals: readonly ThumbProposal[], meta: { provider: string; checkedAt: string }): Partial<Record<ThumbProposal, ThumbReview>> {
  return Object.fromEntries(proposals.map(p => {
    const item = record(raw[p]), failed = checkIds.filter(id => item[id] !== true)
    return [p, { approved: !failed.length, failed, note: text(item.note, 300), ...meta }]
  }))
}
export const thumbFixOf = (review: ThumbReview, model?: ThumbModelId): 'photo' | 'type' | null => {
  if (review.approved) return null
  const symptoms = thumbModel(model).scene ? SCENE_SYMPTOMS : LETTER_SYMPTOMS, lettered = review.failed.some(id => THUMB_CHECKS[id].fix === 'type')
  return review.failed.some(id => THUMB_CHECKS[id].fix === 'photo' && !(lettered && symptoms.includes(id))) ? 'photo' : 'type'
}

// ---------------------------------------------------------------- andamento de cada thumb

/** `photo`: a fotografia está no Flow. `finish`: falta compor e revisar. `done`: revisada. */
export type ThumbStep = 'photo' | 'finish' | 'done'
export type ThumbState = {
  /** Composição escolhida. Ausente nas thumbs feitas antes do repertório. */
  model?: ThumbModelId
  /** Outros quadros da montagem. */
  extras?: string[]
  source: ThumbPhoto['source']; step: ThumbStep
  /** Fotografia sem texto. */
  photo?: string
  /** Quadros do clipe usados: a própria foto ou as referências enviadas ao Flow. */
  frames: string[]
  /** Referências do Visual deste clipe selecionadas para acompanhar a fotografia no Flow. */
  visuals?: string[]
  lettering: string; letteringReason: string
  /** Correções já feitas depois da revisão. */
  fixes: number
  /** O que a revisão pediu para corrigir nesta passagem. */
  problem?: string
  review?: ThumbReview
}
/** O que a tela recebe, sem caminhos locais. */
export type ThumbStateView = Pick<ThumbState, 'source' | 'step' | 'letteringReason' | 'review'> & { /** Nome da composição usada. */ idea?: string }
export const thumbStateView = ({ source, step, letteringReason, review, model }: ThumbState): ThumbStateView => ({ source, step, letteringReason, ...(review ? { review } : {}), ...(isThumbModel(model) ? { idea: thumbModel(model).label } : {}) })
