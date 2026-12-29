/**
 * Direção de arte das thumbnails musicais: regras puras, sem rede, sem banco e sem IA.
 * A fotografia nasce sem texto; a tipografia é aplicada depois, por composição determinística.
 */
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
    id: 'performance', label: 'Performance', hint: 'O artista ou a banda tocando, em um instante forte',
    brief: 'fotografia de show, estúdio ou set do clipe no instante em que a música acontece: voz aberta, mão no instrumento, troca de olhar entre músicos. O rosto do artista principal está nítido e grande o bastante para ser reconhecido no celular.',
  },
  {
    id: 'cinematic', label: 'Cinematográfica', hint: 'Uma cena ou um momento emocional do videoclipe',
    brief: 'um fotograma de narrativa: o artista vivendo uma situação do clipe, com ambiente, profundidade e luz do lugar. Conta algo antes de qualquer texto. O artista não está cantando para a câmera nem posando.',
  },
  {
    id: 'editorial', label: 'Editorial musical', hint: 'Retrato promocional de revista ou de gravadora',
    brief: 'retrato promocional feito por fotógrafo de música: presença, olhar, textura de roupa e de pele, luz desenhada, locação real do universo do artista. Pode ter a banda em formação. Fundo com matéria e profundidade, nunca cor chapada de estúdio publicitário.',
  },
]
export const THUMB_COUNT = THUMB_PROPOSALS.length
export const isThumbProposal = (value: unknown): value is ThumbProposal => THUMB_PROPOSALS.some(p => p.id === value)
/** Uma correção por proposta depois da revisão: no máximo uma imagem extra no Flow para cada uma. */
export const THUMB_MAX_FIXES = 1
export const THUMB_MAX_WORDS = 4

/** O que faz uma thumb musical parecer anúncio. Vai para a direção e para a revisão. */
export const THUMB_FORBIDDEN = [
  'palavras impressas em objetos, placas, caixas, recibos, paredes, tecidos ou letreiros de cena',
  'retrato recortado sobre cor chapada ou painel colorido',
  'objeto solto que ilustra ao pé da letra uma palavra da música (chave, mapa, pão, carimbo, medalha)',
  'maquete, miniatura, colagem, díptico ou dupla exposição',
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
  photography: string; light: string; color: string; framing: string; expression: string
  typography: string; fonts: ThumbFontId[]
  principles: string[]; avoid: string[]
  /** Vazio quando a pesquisa não encontrou thumbnails reais para examinar. */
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
    type: 'array', description: 'De 10 a 14 vídeos musicais reais do YouTube, do mesmo nicho',
    items: object({ url: str('Endereço completo youtube.com/watch?v='), kind: { type: 'string', enum: Object.keys(REFERENCE_KINDS) }, why: str('O que a thumbnail dele ensina, em uma frase') }),
  },
})
export function buildThumbResearchPrompt(context: string, genres: readonly string[] = []): string {
  return [
    'Você pesquisa direção de arte de lançamentos musicais. Use a pesquisa na web e responda somente com o JSON pedido.',
    '', context, genreRule(genres), '',
    'TAREFA: descubra o gênero e o subgênero reais deste ARTISTA pelas evidências acima (gênero cadastrado, instrumentos, estilo, canal, letra; uma música sozinha não define o artista) e encontre no YouTube vídeos do MESMO nicho cujas thumbnails tenham padrão de gravadora.',
    `- Cubra tipos diferentes: ${Object.values(REFERENCE_KINDS).join(', ')}.`,
    '- Prefira artistas e gravadoras estabelecidos no nicho e no idioma do público. Use canais oficiais.',
    '- Fora: compilações, playlists, vídeos só com letra, canais de música gerada por IA, tutoriais, reacts e qualquer coisa de outro gênero.',
    '- Só cite endereços que você abriu ou viu na pesquisa. Nunca monte um endereço de memória.',
  ].join('\n')
}
export function readThumbResearch(raw: Record<string, unknown>): { genre: string; subgenre: string; references: Array<{ url: string; kind?: ThumbReferenceKind; why: string }> } {
  return {
    genre: text(raw.genre, 80), subgenre: text(raw.subgenre, 120),
    references: (Array.isArray(raw.references) ? raw.references : []).map(record).flatMap(r => {
      const url = text(r.url, 200), kind = Object.hasOwn(REFERENCE_KINDS, String(r.kind)) ? r.kind as ThumbReferenceKind : undefined
      return url ? [{ url, why: text(r.why, 240), ...(kind ? { kind } : {}) }] : []
    }).slice(0, 14),
  }
}

const fontMenu = THUMB_FONTS.map(f => `  - ${f.id}: ${f.character}`).join('\n')
export const THUMB_GUIDE_SCHEMA = object({
  genre: str('Gênero, em português'), subgenre: str('Subgênero, em português'),
  audience: str('Quem ouve este artista, em uma frase'), persona: str('Personalidade artística, em uma frase'),
  identity: str('O que torna o artista reconhecível: rosto, idade, cabelo, barba, postura'),
  wardrobe: str('Figurino que pertence a ele'), instruments: str('Formação e instrumentos reais'),
  photography: str('Tipo de fotografia: lente, distância, profundidade, grão, em inglês'), light: str('Que qualidade de luz favorece o artista e o gênero, em qualquer cenário, em inglês'), color: str('Tratamento de cor do gênero e do artista, sem citar cenário, em inglês'),
  framing: str('Enquadramentos que servem a ele, em inglês'), expression: str('Expressões verdadeiras para ele e para o gênero, em inglês'),
  typography: str('Como a tipografia deste nicho se comporta e quando ela não aparece, em português'),
  fonts: { type: 'array', items: { type: 'string', enum: THUMB_FONTS.map(f => f.id) }, description: 'De 2 a 4 fontes do catálogo que combinam com o artista, da melhor para a pior' },
  principles: strs('De 4 a 7 princípios extraídos das thumbnails examinadas, aplicáveis a este artista'),
  avoid: strs('De 3 a 6 erros que fariam este artista parecer outra coisa'),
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
    '- Nas referências, observe enquadramento, fotografia, composição, tipografia, expressão, contraste e identidade. Extraia princípios. Nunca descreva uma delas para ser copiada.',
    '- Nas fichas, observe rosto, idade, postura, estilo de roupa, músicos e instrumentos. Descreva só o que se vê.',
    `CATÁLOGO DE FONTES (só estas existem):\n${fontMenu}`,
    'Seja específico. "Cinematográfico", "premium" e "impactante" não são direções.',
  ].filter(Boolean).join('\n')
}
export function readThumbGuide(raw: Record<string, unknown>, meta: Pick<ThumbGuide, 'references' | 'registeredGenres' | 'provider' | 'createdAt'>): ThumbGuide {
  const fonts = [...new Set((Array.isArray(raw.fonts) ? raw.fonts : []).filter(isThumbFont))].slice(0, 4)
  const guide: ThumbGuide = {
    genre: text(raw.genre, 80), subgenre: text(raw.subgenre, 120), audience: text(raw.audience, 240), persona: text(raw.persona, 240),
    identity: text(raw.identity, 500), wardrobe: text(raw.wardrobe, 300), instruments: text(raw.instruments, 400),
    photography: text(raw.photography, 400), light: text(raw.light, 300), color: text(raw.color, 300), framing: text(raw.framing, 300), expression: text(raw.expression, 300),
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
    line('Enquadramento', g.framing), line('Expressão', g.expression), line('Tipografia', g.typography), line('Fontes indicadas', g.fonts.join(', ')),
    g.principles.length ? 'Princípios do nicho:\n' + bullet(g.principles) : '', g.avoid.length ? 'Evitar neste artista:\n' + bullet(g.avoid) : '',
  ].filter(Boolean).join('\n')
}

// ---------------------------------------------------------------- direção das três propostas

export type ThumbFrameTrack = 'singer' | 'band' | 'broll' | 'audience' | 'video'
export type ThumbFrame = { path: string; track: ThumbFrameTrack; title: string }
const TRACK_LABEL: Record<ThumbFrameTrack, string> = { singer: 'cantor', band: 'banda', broll: 'cena da história', audience: 'plateia', video: 'quadro do vídeo pronto' }
/** `clip`: quadro que já existe, sem custo. `flow`: fotografia nova no Google Flow. */
export type ThumbPhoto = { source: 'clip'; frame: string } | { source: 'flow'; prompt: string; frames: string[] }
export type ThumbDirection = { proposal: ThumbProposal; concept: string; photo: ThumbPhoto; lettering: string; letteringReason: string }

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

const directionItem = object({
  concept: str('O instante fotografado e por que ele representa esta música, em uma frase, em português'),
  source: { type: 'string', enum: ['clip', 'new'], description: 'clip: usa um quadro numerado do videoclipe. new: pede uma fotografia nova' },
  frame: { type: 'integer', description: 'Número do quadro escolhido quando source é clip; 0 quando é new' },
  reference_frames: { type: 'array', items: { type: 'integer' }, description: 'Quando source é new: 1 ou 2 quadros que dão figurino, lugar e luz. Vazio sem quadros' },
  photo_prompt: str('Quando source é new: a fotografia completa em inglês, sem nenhum texto na imagem. Vazio quando é clip'),
  lettering: str('Texto da thumb no idioma da música, ou vazio quando a fotografia fala melhor sozinha'),
  lettering_reason: str('Por que este texto soma ao título, ou por que é melhor sem texto, em português'),
})
export const thumbDirectionSchema = (only?: ThumbProposal) => object(Object.fromEntries(THUMB_PROPOSALS.filter(p => !only || p.id === only).map(p => [p.id, directionItem])))

export type ThumbDirectionInput = {
  context: string; guide: ThumbGuide; title: string; frames: readonly ThumbFrame[]
  /** Descrição de cada imagem anexada, na ordem. */
  images: readonly string[]
  used: readonly string[]
  /** Quadros já usados nas outras propostas ou em versões anteriores. */
  usedFrames?: readonly string[]
  only?: ThumbProposal
  /** O que as outras propostas em vigor já mostram. */
  others?: readonly string[]
  problem?: string
}
export function buildThumbDirectionPrompt(input: ThumbDirectionInput): string {
  const wanted = THUMB_PROPOSALS.filter(p => !input.only || p.id === input.only)
  const taken = input.frames.flatMap((f, i) => input.usedFrames?.includes(f.path) ? [i + 1] : [])
  return [
    'Você é o diretor de arte de uma gravadora escolhendo a fotografia de lançamento de um videoclipe. O resultado precisa parecer trabalho de fotógrafo de música, não anúncio, apresentação de empresa, conteúdo infantil nem imagem genérica de IA.',
    'Responda somente com o JSON pedido.', '', input.context, '', thumbGuideBlock(input.guide), '',
    input.title ? `TÍTULO DO VÍDEO (aparece ao lado da thumb): ${input.title}` : '',
    input.images.length ? 'IMAGENS ANEXADAS, nesta ordem:\n' + input.images.map((name, i) => `${i + 1}. ${name}`).join('\n') : '',
    input.frames.length ? `QUADROS DO VIDEOCLIPE (o número está no canto de cada quadro):\n${input.frames.map((f, i) => `${i + 1}: ${TRACK_LABEL[f.track]}, ${f.title}`.slice(0, 140)).join('\n')}` : 'Este projeto ainda não tem imagens do videoclipe: todas as propostas usam source "new".',
    '', `ENTREGA: ${wanted.length === 1 ? 'só esta proposta' : 'três propostas, cada uma com uma estratégia própria'}:`,
    ...wanted.map(p => `- ${p.id} (${p.label}): ${p.brief}`),
    input.others?.length ? 'As outras propostas em vigor já mostram isto; faça outra coisa:\n' + bullet(input.others) : '',
    '', 'FOTOGRAFIA:',
    input.frames.length
      ? '- Lugar, figurino, luz e cor deste lançamento são os dos quadros. Onde o guia do artista disser outra coisa, valem os quadros.\n- Examine os quadros um a um. Quando houver um quadro com expressão natural e forte, rosto correto, mãos e instrumentos corretos e enquadramento de cinema, use-o (source "clip"): ele já pertence ao clipe. Em performance e cinematic, "clip" é a escolha normal; peça "new" só quando nenhum quadro alcançar o nível. O editorial normalmente é "new", porque o clipe raramente tem um retrato promocional.'
      : '',
    taken.length ? `- Quadros já usados, não repita: ${taken.join(', ')}.` : '',
    '- Boca no meio de uma sílaba feia, olhar vazio, rosto pequeno, mão deformada ou músico repetido eliminam um quadro.',
    '- Em "new", escreva a fotografia como um fotógrafo descreve uma foto feita: quem, o que está fazendo, onde (o mesmo lugar e figurino do clipe quando houver quadros), lente em mm, distância, direção e fonte real da luz, profundidade, o que está fora de foco. Uma única fotografia. Deixe uma área calma de um dos lados para o texto, com continuação natural do cenário.',
    '- Pele com textura, expressão espontânea, instrumentos com construção correta, luz possível naquele lugar, cor natural e contraste equilibrado.',
    'PROIBIDO:\n' + bullet(THUMB_FORBIDDEN),
    '', 'TEXTO:',
    `- O texto é uma decisão editorial. Deixe vazio quando a fotografia for mais forte sozinha. Entre as três propostas, ${input.only ? 'use texto só se ele somar' : 'nem todas precisam de texto'}.`,
    `- Quando houver, de 1 a ${THUMB_MAX_WORDS} palavras seguidas copiadas da letra, com a mesma grafia, que completem o título. O Atlas confere com a letra e descarta o que não estiver nela. Nunca o título inteiro, nunca o nome do artista, nunca promessa de clique.`,
    '- Nunca descreva o texto dentro de photo_prompt: a tipografia é composta depois.',
    input.used.length ? '\nJÁ USADO EM OUTROS LANÇAMENTOS (não repita a ideia):\n' + bullet(input.used) : '',
    input.problem ? `\nA VERSÃO ANTERIOR FOI REPROVADA NA REVISÃO: ${input.problem}\nResolva exatamente isso.` : '',
  ].filter(Boolean).join('\n')
}

const fold = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
type LetteringRules = { title: string; songName: string; artistName: string; lyrics: string }
/** Só passa um trecho que está na letra. Some quando é inventado, repete o título ou o nome do artista, ou passa do limite. */
export function cleanThumbLettering(raw: unknown, names: LetteringRules): string {
  const value = text(raw, 80).replace(/["“”«»]/g, '').replace(/[.,;:]+$/, '').trim()
  if (!value || fold(value).split(' ').length > THUMB_MAX_WORDS || !` ${fold(names.lyrics)} `.includes(` ${fold(value)} `)) return ''
  return [names.title, names.songName, names.artistName].some(n => n && fold(n) === fold(value)) ? '' : value
}
export function readThumbDirections(
  raw: Record<string, unknown>,
  input: LetteringRules & { frames: readonly ThumbFrame[]; only?: ThumbProposal; usedFrames?: readonly string[] },
): ThumbDirection[] {
  const used = new Set(input.usedFrames ?? [])
  const at = (n: unknown) => typeof n === 'number' ? input.frames[n - 1]?.path : undefined
  return THUMB_PROPOSALS.filter(p => !input.only || p.id === input.only).map(p => {
    const item = record(raw[p.id]), concept = text(item.concept, 400), prompt = typeof item.photo_prompt === 'string' ? item.photo_prompt.trim().slice(0, 4000) : '', frame = at(item.frame)
    const fresh = frame && !used.has(frame) ? frame : undefined
    const photo: ThumbPhoto | null = item.source === 'clip' && fresh ? { source: 'clip', frame: fresh }
      : prompt ? { source: 'flow', prompt, frames: [...new Set((Array.isArray(item.reference_frames) ? item.reference_frames : []).map(at).filter((f): f is string => Boolean(f)))].slice(0, 2) }
        : null
    if (!concept || !photo) throw new Error('A IA não devolveu todas as direções das thumbs. Tente novamente.')
    // O mesmo quadro em duas propostas faria duas versões da mesma thumb.
    if (photo.source === 'clip') used.add(photo.frame)
    return { proposal: p.id, concept, photo, lettering: cleanThumbLettering(item.lettering, input), letteringReason: text(item.lettering_reason, 300) }
  })
}

/** Pedido final ao Flow: só a fotografia. As frases são afirmativas para o gerador não desenhar o que se quer evitar. */
export function thumbPhotoPrompt(prompt: string, guide: ThumbGuide, input: { hasBandSheet: boolean; hasFrames: boolean }): string {
  return [
    prompt,
    `Photographic direction: ${guide.photography}${input.hasFrames ? '' : ` Light: ${guide.light} Color: ${guide.color}`}`,
    'The attached artist reference images define the lead artist: keep exactly the same face, age, hair, facial hair and tattoos. Reference sheets only inform identity; the result is one single full-frame photograph.',
    input.hasBandSheet ? 'The attached band reference sheet defines the real musicians and their exact instruments. Any musician in the frame is one of them, playing their own instrument.' : '',
    input.hasFrames ? 'The attached music video frames define the location, wardrobe, light and color of this release: the photograph was taken on that same set, on the same day.' : '',
    'A real photograph made by a professional music photographer with a full-frame camera: natural skin texture with pores and lines, spontaneous expression, correct hands, correctly built instruments, physically plausible light, natural color, balanced contrast, optical depth of field.',
    'Wide 16:9 composition with a calm area of real background on one side. Every surface in the scene is plain and unmarked, and the picture is a clean photograph without lettering.',
  ].filter(Boolean).join('\n\n')
}

// ---------------------------------------------------------------- revisão da imagem pronta

/** `photo`: só outra fotografia resolve. `type`: basta refazer a tipografia. */
export const THUMB_CHECKS = {
  professional: { fix: 'photo', ask: 'parece uma thumbnail profissional de música, de gravadora?' },
  genre: { fix: 'photo', ask: 'representa o gênero deste artista?' },
  identity: { fix: 'photo', ask: 'é a mesma pessoa da ficha do artista (rosto, idade, cor e tipo de cabelo e barba)? Penteado, comprimento e roupa podem variar como variam em fotos de dias diferentes' },
  photographic: { fix: 'photo', ask: 'parece uma fotografia autêntica, com pele e luz reais?' },
  clip: { fix: 'photo', ask: 'pertence ao universo do videoclipe (lugar, figurino, luz)?' },
  impact: { fix: 'photo', ask: 'a composição prende o olhar?' },
  clean: { fix: 'photo', ask: 'está livre de defeitos visíveis de IA (mãos, dentes, instrumentos, pessoas repetidas)?' },
  not_ad: { fix: 'photo', ask: 'está longe de propaganda genérica, apresentação de empresa e conteúdo infantil?' },
  distinct: { fix: 'photo', ask: 'é claramente diferente das outras propostas em cena, distância e luz?' },
  text: { fix: 'type', ask: 'o texto está correto, legível e bem composto, sem cobrir rosto? Sem texto, responda true' },
  small: { fix: 'type', ask: 'continua funcionando no tamanho pequeno da última folha?' },
} as const satisfies Record<string, { fix: 'photo' | 'type'; ask: string }>
export type ThumbCheck = keyof typeof THUMB_CHECKS
export type ThumbReview = { approved: boolean; failed: ThumbCheck[]; note: string; provider: string; checkedAt: string }
const checkIds = Object.keys(THUMB_CHECKS) as ThumbCheck[]
export const thumbReviewSchema = (proposals: readonly ThumbProposal[]) => object(Object.fromEntries(proposals.map(p => [p, object({
  ...Object.fromEntries(checkIds.map(id => [id, { type: 'boolean' }])),
  note: str('O defeito principal que se vê, em uma frase, em português. Vazio quando tudo está certo'),
})])))
export function buildThumbReviewPrompt(input: { songName: string; artistName: string; title: string; guide: ThumbGuide; images: readonly string[]; thumbs: ReadonlyArray<{ proposal: ThumbProposal; lettering: string }>; others: readonly string[] }): string {
  return [
    'Você revisa thumbnails musicais prontas antes de o artista ver. Julgue só o que está na imagem, como um diretor de arte exigente de gravadora. Não elogie e não justifique: responda somente com o JSON pedido.',
    `MÚSICA: ${input.songName}. ARTISTA: ${input.artistName}. TÍTULO DO VÍDEO: ${input.title || input.songName}.`, thumbGuideBlock(input.guide),
    'IMAGENS ANEXADAS, nesta ordem:\n' + input.images.map((name, i) => `${i + 1}. ${name}`).join('\n'),
    'THUMBS A JULGAR:\n' + input.thumbs.map(t => `- ${t.proposal}: ${t.lettering ? `o texto deve ser exatamente "${t.lettering}"` : 'sem texto, por decisão editorial'}`).join('\n'),
    input.others.length ? 'Propostas em vigor que não estão em julgamento, só para comparar:\n' + bullet(input.others) : '',
    'PERGUNTAS, para cada thumb (true quando a resposta é sim):\n' + checkIds.map(id => `- ${id}: ${THUMB_CHECKS[id].ask}`).join('\n'),
    'São sinais de reprovação:\n' + bullet(THUMB_FORBIDDEN),
    'Na dúvida entre aprovar e reprovar um defeito que você consegue apontar na imagem, reprove. Sem defeito visível, aprove.',
  ].filter(Boolean).join('\n\n')
}
/** A aprovação é calculada aqui, item a item: a IA responde as perguntas, não decide o resultado. */
export function readThumbReviews(raw: Record<string, unknown>, proposals: readonly ThumbProposal[], meta: { provider: string; checkedAt: string }): Partial<Record<ThumbProposal, ThumbReview>> {
  return Object.fromEntries(proposals.map(p => {
    const item = record(raw[p]), failed = checkIds.filter(id => item[id] !== true)
    return [p, { approved: !failed.length, failed, note: text(item.note, 300), ...meta }]
  }))
}
export const thumbFixOf = (review: ThumbReview): 'photo' | 'type' | null =>
  review.approved ? null : review.failed.some(id => THUMB_CHECKS[id].fix === 'photo') ? 'photo' : 'type'

// ---------------------------------------------------------------- andamento de cada thumb

/** `photo`: a fotografia está no Flow. `finish`: falta compor e revisar. `done`: revisada. */
export type ThumbStep = 'photo' | 'finish' | 'done'
export type ThumbState = {
  source: ThumbPhoto['source']; step: ThumbStep
  /** Fotografia sem texto. */
  photo?: string
  /** Quadros do clipe usados: a própria foto ou as referências enviadas ao Flow. */
  frames: string[]
  lettering: string; letteringReason: string
  /** Correções já feitas depois da revisão. */
  fixes: number
  /** O que a revisão pediu para corrigir nesta passagem. */
  problem?: string
  review?: ThumbReview
}
/** O que a tela recebe, sem caminhos locais. */
export type ThumbStateView = Pick<ThumbState, 'source' | 'step' | 'letteringReason' | 'review'>
export const thumbStateView = ({ source, step, letteringReason, review }: ThumbState): ThumbStateView => ({ source, step, letteringReason, ...(review ? { review } : {}) })
