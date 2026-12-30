/**
 * Repertório de composições das thumbs. Cada modelo muda a fotografia, o enquadramento, o lugar da letra e o acabamento:
 * trocar só a fonte e a cor de um molde único deixava todas as thumbs iguais. As soluções vêm de thumbs reais da biblioteca.
 */
import type { ThumbProposal } from './thumbnailEngine'

export type ThumbCropMode = 'side' | 'whole' | 'close' | 'center'
export type ThumbZoneId = 'left' | 'right' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'bottom' | 'top' | 'center' | 'strip'
export type ThumbTypeStyle = 'solid' | 'outline' | 'label' | 'echo'
export type ThumbFinish = 'natural' | 'film' | 'punch' | 'mono' | 'bw'
export type ThumbSceneId = 'poster' | 'wall' | 'split' | 'sleeve' | 'frame'
export type ThumbModel = {
  id: string; proposal: ThumbProposal; label: string
  /** O que a thumb mostra e quando serve: orienta a direção, em português. */
  idea: string
  /** Composição pedida ao gerador de fotos, em inglês e só com frases afirmativas. */
  shot: string
  crop: ThumbCropMode
  /** Lugares da manchete, do preferido ao aceitável. Ela nunca sai desta lista. */
  zones: readonly ThumbZoneId[]
  /** Escurecimento atrás da letra: a foto aberta quase não leva. */
  shade: 'side' | 'soft' | 'none'
  /** Maior corpo da letra, e se ela prefere poucas linhas. */
  maxFont: number; few?: boolean
  styles: readonly ThumbTypeStyle[]
  finishes: readonly ThumbFinish[]
  /** Quadros do clipe que entram além da foto principal. */
  extras?: number
  needsBand?: boolean
  /** Montagem gráfica feita pelo Atlas em volta da foto. */
  scene?: ThumbSceneId
  /** O rosto do artista não aparece ou aparece minúsculo: a revisão não cobra o rosto. */
  faceless?: boolean
  /** Ninguém na imagem: a ficha do cantor não acompanha o pedido, senão o gerador coloca uma pessoa. */
  empty?: boolean
}

export const THUMB_MODELS = [
  // ---- a música acontecendo
  {
    id: 'open-stage', proposal: 'performance', label: 'Palco aberto', crop: 'whole', zones: ['top', 'bottom', 'center'], shade: 'soft', maxFont: 170, styles: ['solid', 'outline'], finishes: ['punch', 'natural'], faceless: true,
    idea: 'o lugar inteiro onde a música acontece, com as luzes e a escala, e o artista pequeno dentro dele. Serve a refrão grande, hino, festa.',
    shot: 'Very wide establishing shot on a 20mm lens from far back: the whole performance space with its real lights, height and depth. The artist is a small full-body figure, about one fifth of the picture height, placed in the lower middle. The upper half is open air, haze and light beams.',
  },
  {
    id: 'extreme-close', proposal: 'performance', label: 'Close extremo', crop: 'close', zones: ['strip', 'bottom', 'bottom-left', 'bottom-right'], shade: 'soft', maxFont: 150, few: true, styles: ['solid', 'label'], finishes: ['natural', 'film', 'bw'],
    idea: 'só o rosto, enorme, cortado pelas bordas, no segundo mais verdadeiro da voz. Serve a confissão, dor, súplica, desafio.',
    shot: 'Extreme close-up on a 135mm lens: the face alone fills the entire picture, cropped by the top and side edges at forehead and ear, eyes on the upper third. Every line and pore is visible. The emotion of singing is at its peak.',
  },
  {
    id: 'backlight', proposal: 'performance', label: 'Contraluz', crop: 'whole', zones: ['left', 'right', 'top', 'bottom'], shade: 'none', maxFont: 190, styles: ['solid', 'outline', 'echo'], finishes: ['natural', 'mono', 'punch'], faceless: true,
    idea: 'a silhueta do artista contra uma fonte de luz forte (sol baixo, refletor, porta aberta). O contorno já conta quem é. Serve a mistério, fé, estrada, solidão.',
    shot: 'Backlit silhouette: one strong light source directly behind the artist, who appears as a dark, instantly readable outline with a thin rim of light on hair and shoulders, seen from the waist up at one third of the picture width. The rest of the frame is glowing haze or sky in a single color.',
  },
  {
    id: 'hands', proposal: 'performance', label: 'Mãos na música', crop: 'whole', zones: ['top', 'top-left', 'top-right', 'left', 'right', 'bottom'], shade: 'soft', maxFont: 180, styles: ['solid', 'label'], finishes: ['film', 'natural', 'bw'], faceless: true,
    idea: 'o detalhe das mãos no instrumento, no microfone ou no gesto da música, sem rosto. Serve a música de raiz, instrumental marcante, trabalho, oração.',
    shot: 'Tight detail on a 100mm macro lens: the hands of the artist at work on the instrument, on the microphone or in the gesture of the song, skin, rings, strings and wood in sharp focus. The face stays outside the picture. The background falls into soft darkness on one side.',
  },
  {
    id: 'band-line', proposal: 'performance', label: 'Banda inteira', crop: 'whole', zones: ['bottom', 'center', 'top'], shade: 'soft', maxFont: 190, styles: ['solid', 'outline'], finishes: ['film', 'natural', 'punch'], needsBand: true,
    idea: 'os músicos juntos, cada um com a sua presença, e a manchete atravessando o grupo na altura do corpo. Serve a rock, blues, canto coletivo.',
    shot: 'Group photograph on a 35mm lens: the artist and the real musicians side by side across the full width, three-quarter length, at different depths, each with a distinct posture and gaze. All the heads stay in the upper third of the picture.',
  },
  {
    id: 'one-color', proposal: 'performance', label: 'Uma cor só', crop: 'center', zones: ['bottom', 'left', 'right', 'strip'], shade: 'none', maxFont: 230, styles: ['solid', 'echo', 'outline'], finishes: ['mono'],
    idea: 'a foto inteira banhada em uma única cor forte, como cartaz impresso, com letra clara gigante. Serve a música de atitude, urgência, noite, inverno.',
    shot: 'Medium shot on a 50mm lens lit by a single colored stage light with heavy haze: the artist mid-movement, body turned, arm or instrument crossing the frame on a diagonal, strong simple shapes of light and dark.',
  },
  // ---- a história
  {
    id: 'tiny-figure', proposal: 'cinematic', label: 'Pequeno na paisagem', crop: 'whole', zones: ['top', 'top-left', 'top-right', 'center'], shade: 'none', maxFont: 150, few: true, styles: ['solid', 'outline'], finishes: ['natural', 'film', 'mono'], faceless: true,
    idea: 'o lugar da história domina a imagem e a pessoa aparece minúscula nele. Serve a solidão, fé, estrada, despedida, imensidão.',
    shot: 'Vast landscape or interior on a 24mm lens at human eye level: the real place of the story takes almost the whole picture. The artist is a tiny full-body figure, about one eighth of the picture height, in the lower third and away from the center. Large plain area of sky, mist, wall or water above.',
  },
  {
    id: 'from-behind', proposal: 'cinematic', label: 'De costas para o mundo', crop: 'whole', zones: ['left', 'right', 'top', 'bottom-left'], shade: 'soft', maxFont: 190, styles: ['solid', 'outline'], finishes: ['film', 'natural'], faceless: true,
    idea: 'o artista de costas, olhando para aquilo que a música conta. Quem vê a thumb olha junto e quer saber o que é. Serve a espera, partida, decisão, memória.',
    shot: 'Seen from behind at mid distance on a 40mm lens: the artist stands with the back to the camera at one third of the picture width, looking at what matters in the story, which is clearly visible ahead in the same scene. Hair, shoulders and clothing are recognizable.',
  },
  {
    id: 'object', proposal: 'cinematic', label: 'O objeto da história', crop: 'whole', zones: ['top', 'left', 'right', 'top-left', 'top-right', 'bottom'], shade: 'soft', maxFont: 200, styles: ['solid', 'label'], finishes: ['film', 'natural'], faceless: true, empty: true,
    idea: 'a coisa que carrega a música (cadeira vazia, tapete gasto, caneca, carta, remo), no lugar onde ela vive no clipe, com sinal de uso. Serve quando a letra gira em torno de algo concreto.',
    shot: 'Quiet still life in its real place on a 50mm lens at low height: the single object that carries the story, worn by use, sits off-center in natural window light, large in the picture. The room around it is recognizable and empty, falling out of focus.',
  },
  {
    id: 'through', proposal: 'cinematic', label: 'Vista pela fresta', crop: 'whole', zones: ['left', 'right', 'bottom-left', 'bottom-right', 'top'], shade: 'none', maxFont: 170, styles: ['solid'], finishes: ['film', 'natural'],
    idea: 'a cena vista através de uma porta, janela, espelho ou vão, como quem flagra um momento íntimo. Serve a segredo, família, culpa, saudade.',
    shot: 'Shot through a doorway, window or gap on a 50mm lens: dark out-of-focus foreground edges frame a smaller lit scene beyond, where the artist is caught in a private moment, unaware of the camera, about one third of the picture height, off-center.',
  },
  {
    id: 'two-people', proposal: 'cinematic', label: 'Entre duas pessoas', crop: 'whole', zones: ['bottom', 'top', 'center', 'bottom-left'], shade: 'soft', maxFont: 170, styles: ['solid', 'outline'], finishes: ['film', 'natural'],
    idea: 'o artista e a outra pessoa da letra no mesmo quadro; a distância ou o toque entre as duas é o assunto. Serve a música falada para alguém: filho, mãe, amor, pai.',
    shot: 'Two-shot on a 50mm lens: the artist and the other person of the story in the same scene, the space or the touch between them at the center of the picture, one face visible and the other turned away. Real relationship, small gesture, everyday light.',
  },
  // ---- a ideia gráfica
  {
    id: 'type-poster', proposal: 'editorial', label: 'Cartaz de letra', crop: 'center', zones: ['left'], shade: 'none', maxFont: 290, styles: ['solid'], finishes: ['bw', 'mono', 'film'], scene: 'poster',
    idea: 'cartaz impresso: a manchete enorme toma o papel e a foto entra pequena, como em cartaz antigo de show. Serve a nome curto e forte.',
    shot: 'Simple portrait on an 85mm lens, waist up, plain real background, strong clear outline of the artist, body turned to one side.',
  },
  {
    id: 'photo-wall', proposal: 'editorial', label: 'Mural de fotos', crop: 'center', zones: ['bottom-left'], shade: 'none', maxFont: 150, styles: ['solid', 'label'], finishes: ['film', 'natural'], extras: 2, scene: 'wall',
    idea: 'fotos impressas do clipe sobre um papel de cor lisa, como lembranças reunidas em um álbum. Serve a memória, família, estrada, passagem do tempo.',
    shot: 'Candid documentary snapshot on a 35mm lens, as in a family album: the artist in an ordinary moment of the story, unposed, natural light.',
  },
  {
    id: 'split', proposal: 'editorial', label: 'Duas imagens', crop: 'center', zones: ['bottom'], shade: 'soft', maxFont: 170, styles: ['solid', 'label'], finishes: ['natural', 'film', 'mono'], extras: 1, scene: 'split',
    idea: 'duas imagens lado a lado que contam um antes e depois, uma pergunta e uma resposta, a pessoa e o lugar. Serve a contraste e virada.',
    shot: 'Vertical-friendly portrait on an 85mm lens: the artist centered, chest up, calm and direct, real location behind, generous space around the head.',
  },
  {
    id: 'record-sleeve', proposal: 'editorial', label: 'Capa de disco', crop: 'center', zones: ['left'], shade: 'none', maxFont: 190, styles: ['solid'], finishes: ['film', 'natural', 'bw'], scene: 'sleeve',
    idea: 'a foto como capa quadrada de um vinil, com o disco saindo, sobre papel de cor. Serve a música de raiz, blues, clássico, lançamento especial.',
    shot: 'Square-friendly album cover portrait on a 65mm lens: the artist centered, waist up, in a real place of the story, quiet confident presence, simple shapes.',
  },
  {
    id: 'framed', proposal: 'editorial', label: 'Moldura e etiqueta', crop: 'whole', zones: ['bottom-left', 'bottom-right', 'strip', 'top-left', 'top-right'], shade: 'none', maxFont: 130, few: true, styles: ['label'], finishes: ['natural', 'punch', 'film'], scene: 'frame',
    idea: 'fotografia forte dentro de uma moldura de cor viva, com a manchete em etiquetas coladas. Serve a música alegre, popular, de ironia ou de festa.',
    shot: 'Energetic environmental portrait on a 35mm lens: the artist in action in a real place, knee up, movement in the hair and hands, clear background shapes, daylight or practical light.',
  },
  {
    id: 'white-space', proposal: 'editorial', label: 'Retrato no claro', crop: 'whole', zones: ['left', 'right', 'top-left', 'top-right'], shade: 'none', maxFont: 170, styles: ['solid'], finishes: ['natural', 'bw'],
    idea: 'retrato luminoso com muito espaço claro e letra escura e fina, como página de revista. Serve a música de paz, esperança, recomeço, perdão.',
    shot: 'High-key portrait on an 85mm lens in soft overcast daylight: the artist at the far edge of the picture, partly cropped by it, chest up. Two thirds of the frame are pale open space: white wall, fog, bright window or snow.',
  },
  {
    id: 'side-portrait', proposal: 'editorial', label: 'Retrato de capa', crop: 'side', zones: ['left', 'right', 'bottom'], shade: 'side', maxFont: 230, styles: ['solid', 'outline'], finishes: ['natural', 'film', 'bw'],
    idea: 'retrato forte de um lado e manchete do outro. É o modelo mais batido do YouTube: só quando o olhar do artista é a música.',
    shot: 'Portrait on an 85mm lens: the artist on one side of the picture, chest up, direct gaze, light shaped by one real source; the other side is simple, darker, real background.',
  },
] as const satisfies readonly ThumbModel[]
export type ThumbModelId = (typeof THUMB_MODELS)[number]['id']
export const isThumbModel = (value: unknown): value is ThumbModelId => THUMB_MODELS.some(m => m.id === value)
export const thumbModel = (id: ThumbModelId | undefined): ThumbModel => THUMB_MODELS.find(m => m.id === id) ?? THUMB_MODELS.find(m => m.id === 'side-portrait')!

/** Quantas composições a IA recebe por proposta: poucas o bastante para não cair sempre na mais cômoda. */
const HAND = 3
/**
 * Composições oferecidas a cada proposta. As usadas há mais tempo, em qualquer canal, vêm primeiro; as recentes nem aparecem.
 * `recent` vai da mais antiga para a mais nova. `seed` desempata sem favorecer a ordem do catálogo.
 */
export function dealThumbModels(input: { recent: readonly ThumbModelId[]; seed: string; frames: number; hasBand: boolean; only?: ThumbProposal; except?: readonly ThumbModelId[] }): Partial<Record<ThumbProposal, ThumbModel[]>> {
  const mixed = (id: string) => { let n = 7; for (const c of input.seed + '|' + id) n = Math.imul(n ^ c.codePointAt(0)!, 0x9e3779b1) >>> 0; return n ^ (n >>> 15) }
  const all: readonly ThumbModel[] = THUMB_MODELS, out: Partial<Record<ThumbProposal, ThumbModel[]>> = {}
  for (const proposal of ['performance', 'cinematic', 'editorial'] as const) {
    if (input.only && input.only !== proposal) continue
    const usable = all.filter(m => m.proposal === proposal && (m.extras ?? 0) < Math.max(1, input.frames) && (!m.needsBand || input.hasBand))
    const fresh = usable.filter(m => !input.except?.includes(m.id as ThumbModelId))
    out[proposal] = (fresh.length ? fresh : usable).map(m => ({ m, last: input.recent.lastIndexOf(m.id as ThumbModelId) }))
      .sort((a, b) => a.last - b.last || mixed(a.m.id) - mixed(b.m.id)).slice(0, HAND).map(x => x.m)
  }
  return out
}

// ---------------------------------------------------------------- montagens gráficas

type Rect = { x: number; y: number; w: number; h: number }
/** Uma foto na mesa de montagem, em pixels da thumb. `photo` 0 é a principal. */
export type ThumbPane = Rect & { photo: number; rotate: number; border: number }
export type ThumbArea = { box: Rect; align: 'left' | 'center' | 'right'; valign: 'top' | 'middle' | 'bottom' }
export type ThumbScene = { panes: ThumbPane[]; area: ThumbArea | null; disc?: { cx: number; cy: number; r: number } }
const pane = (photo: number, x: number, y: number, w: number, h: number, rotate = 0, border = 0): ThumbPane => ({ photo, x, y, w, h, rotate, border })
const mirrored = (scene: ThumbScene): ThumbScene => ({
  panes: scene.panes.map(p => ({ ...p, x: 1280 - p.x - p.w, rotate: -p.rotate })),
  area: scene.area && { ...scene.area, box: { ...scene.area.box, x: 1 - scene.area.box.x - scene.area.box.w }, align: scene.area.align === 'left' ? 'right' : scene.area.align === 'right' ? 'left' : 'center' },
  ...(scene.disc ? { disc: { ...scene.disc, cx: 1280 - scene.disc.cx } } : {}),
})
/** Versões de cada montagem: o mesmo modelo em duas músicas não sai com a mesma planta. */
const SCENES: Record<ThumbSceneId, ThumbScene[]> = {
  poster: [
    { panes: [pane(0, 850, 48, 382, 624)], area: { box: { x: 0.04, y: 0.07, w: 0.6, h: 0.86 }, align: 'left', valign: 'middle' } },
    { panes: [pane(0, 0, 404, 1280, 316)], area: { box: { x: 0.04, y: 0.045, w: 0.92, h: 0.48 }, align: 'center', valign: 'middle' } },
  ],
  wall: [
    { panes: [pane(2, 70, 34, 372, 250, -4, 14), pane(1, 432, 62, 330, 236, 3, 14), pane(0, 768, 52, 452, 590, 2, 18)], area: { box: { x: 0.05, y: 0.47, w: 0.53, h: 0.46 }, align: 'left', valign: 'middle' } },
    { panes: [pane(1, -28, 60, 430, 330, -5, 16), pane(0, 392, 36, 500, 372, 2, 16), pane(2, 878, 66, 430, 330, 4, 16)], area: { box: { x: 0.06, y: 0.6, w: 0.79, h: 0.34 }, align: 'center', valign: 'middle' } },
  ],
  split: [
    { panes: [pane(0, 0, 0, 636, 720), pane(1, 644, 0, 636, 720)], area: { box: { x: 0.05, y: 0.52, w: 0.9, h: 0.335 }, align: 'center', valign: 'bottom' } },
    { panes: [pane(0, 0, 0, 804, 720), pane(1, 812, 0, 468, 720)], area: { box: { x: 0.05, y: 0.55, w: 0.79, h: 0.36 }, align: 'left', valign: 'bottom' } },
  ],
  sleeve: [{ panes: [pane(0, 556, 72, 576, 576)], disc: { cx: 1112, cy: 360, r: 268 }, area: { box: { x: 0.04, y: 0.1, w: 0.37, h: 0.8 }, align: 'left', valign: 'middle' } }],
  frame: [{ panes: [pane(0, 30, 30, 1220, 660)], area: null }],
}
export function thumbScene(id: ThumbSceneId, variant: number): ThumbScene {
  const plans = SCENES[id], base = plans[Math.abs(variant) % plans.length]!
  // O selo de duração fica sempre à direita: só espelha a planta que deixa a letra longe dele.
  return id !== 'frame' && id !== 'sleeve' && Math.floor(Math.abs(variant) / plans.length) % 2 ? mirrored(base) : base
}
