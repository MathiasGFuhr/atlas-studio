import { buildSpecializedLtxPerformancePrompt, inferInstrumentLtxMode, normalizeLtxVersion, type LtxPerformanceMode } from '../aiStudio/ltxPerformancePromptEngine'
import { dropClauses, withoutNegatives } from '../aiStudio/affirmativePrompt'
import { beatStage, crowdSinging, stageDetailCameraName, type PreviewProject, type PreviewScene, type StageEntity } from './contracts'
import { instrumentEnglish, instrumentOf } from './instruments'
import { englishOnly, stageNameInEnglish } from './promptLanguage'
import { stripWardrobeAndIdentityDescriptions } from './referenceConsistency'
import { beatLightsPrompt } from './sceneRealism'
import { seedHash } from './shotGrammar'

/** Frases fixas do Atlas que o texto de atuação já diz melhor; repetidas, só tiram peso do principal. */
const REPEATED = [
  /Preserve the exact position, identity and appearance in the frame\.?/gi,
  /Sing or speak precisely in sync with the original audio; keep mouth clearly visible\.?/gi,
  /Pure non-vocal[^.]*\.?/gi,
  /The crowd sings along naturally with the vocals\.?/gi,
  /The camera stays far from the stage\.?/gi,
]
const LIGHTS = /The stage lights play in time with the music[\s\S]*?full blackout\.?/i

const KEPT = 'with exactly the people and objects already in view'
const FRAME = `The supplied opening frame comes to life in one continuous take: the same faces, wardrobe, instruments, objects, set and light, ${KEPT}.`
const REAL_FOOTAGE = 'Real camera footage: natural speed, weight and physics; faces, hands, instruments and objects keep their shape and stay present for the whole shot.'

/**
 * Tamanho de plano, lente, boca e microfone descrevem a foto, que já está pronta. Repetidos no vídeo, o LTX
 * corta para um close que a imagem não tem, e nesse corte troca o rosto e o lugar.
 */
const FRAMING = /\b(?:\d+ ?mm|close|close-?ups?|tight|portraits?|frames?|framed|framing|shots?|chest-up|waist-up|lens|macro|profile|three-quarter|composition|foreground|large|detail|mouth|lips?|lipsync|jaw|teeth|grille|microphones?|mic|camera|dolly|push(?:es|ing)?(?:-in)?|zoom\w*|pull(?:s|ing)?|focus|tripod|handheld|pan|tilt|slide|drift|arc|orbit|approach\w*|synchroni\w+|audio)\b/i
const INWARD = /\b(?:push\w*|dolly|zoom\w*|close|closer|closing|inward|forward|advanc\w*|approach\w*|toward|towards|in on|move in|ease in|glide in|crawl)\b/i
/** No cantor, órbita/arco em volta do rosto gerava o mesmo movimento circular em todas as cenas. */
const ORBITAL = /\b(?:orbit\w*|arc(?:s|ing)?|circl\w*|curv\w*\s+around|revolv\w*|wrap\w*\s+around)\b/i

type SingerCameraMove = 'push' | 'pull' | 'handheld' | 'rise' | 'lower' | 'float' | 'sway' | 'slide'
type BandCameraMove = 'push' | 'rise' | 'handheld' | 'pull' | 'lower' | 'diagonal' | 'tilt' | 'slide'
type StageCameraMove = 'slide' | 'rise' | 'float' | 'handheld'

/** Movimentos cinematográficos, vivos e realistas para cantor/cantora: com dolly-in e pull-back controlados, sem órbita/arco ao redor do rosto. */
const SINGER_MOVES: Record<SingerCameraMove, (pace: string, side: string) => string> = {
  push: (pace) => `a ${pace}, controlled dolly-in glides forward a few centimeters during the phrase, gently tightening the shot while keeping the full head, face and shoulders comfortably framed`,
  pull: (pace) => `a ${pace}, measured dolly-out eases back a few centimeters as the phrase opens, gently widening the breathing room while keeping the face sharp and expressive`,
  handheld: (pace) => `an intimate, ${pace} live-concert handheld camera breathes organically with the musical pulse, drifting subtly forward on the emotional swell`,
  rise: (pace) => `a ${pace} vertical crane rise lifts smoothly from chest height to eye level, opening depth behind`,
  lower: (pace) => `a ${pace} vertical crane descent eases gently down to eye level, settling naturally with the emotional release`,
  float: (pace) => `a ${pace} fluid Steadicam floats smoothly forward a few centimeters while lifting subtly with the phrasing, weightless and cinematic`,
  sway: (pace) => `a ${pace} shoulder-mounted handheld cinema camera rides the live groove with crisp presence, leaning subtly into the beat`,
  slide: (pace, side) => `a ${pace} straight slider track glides a few centimeters ${side} along the front plane, keeping the front perspective natural`,
}
const SINGER_FALLBACK_POOL: readonly SingerCameraMove[] = ['push', 'handheld', 'rise', 'pull', 'float', 'lower', 'sway', 'slide']

/** Repertório cinematográfico e realista para banda: dolly-in/out controlados, grua vertical, handheld ao vivo, Steadicam diagonal, tilt heroico e slider reto. */
const BAND_MOVES: Record<BandCameraMove, (pace: string, side: string) => string> = {
  push: (pace) => `a ${pace}, controlled dolly-in pushes smoothly toward the working hands and instrument, building intensity on the phrase`,
  rise: (pace) => `a ${pace} vertical crane rise sweeps smoothly up from the working hands on the instrument to the musician face`,
  handheld: (pace) => `a ${pace} live-concert handheld camera pulses organically with the beat, leaning into the musical accents`,
  pull: (pace) => `a ${pace}, measured dolly-out pulls back from the instrument to reveal the musician leaning into the full upper-body groove`,
  lower: (pace) => `a ${pace} vertical crane descent sweeps cleanly from the musician gaze straight down onto the working hands`,
  diagonal: (pace, side) => `a ${pace} diagonal Steadicam sweep pushes gently forward and ${side} across the instrument with live concert momentum`,
  tilt: (pace) => `a ${pace} low-angle camera glides gently forward while tilting up toward the musician riding the swell under stage light`,
  slide: (pace, side) => `a ${pace} straight slider track glides cleanly ${side} along the instrument with subtle forward energy`,
}
const BAND_POOL: readonly BandCameraMove[] = ['push', 'rise', 'handheld', 'pull', 'lower', 'diagonal', 'tilt', 'slide']
const BAND_NON_SLIDE_POOL: readonly BandCameraMove[] = ['rise', 'push', 'handheld', 'pull', 'lower', 'diagonal', 'tilt']

const STAGE_MOVES: Record<StageCameraMove, (pace: string, side: string) => string> = {
  slide: (pace, side) => `a ${pace} straight slider move glides ${side}`,
  rise: (pace) => `a ${pace} vertical crane move rises smoothly`,
  float: (pace, side) => `a ${pace} Steadicam move floats gently ${side}, smooth and weightless`,
  handheld: (pace) => `a ${pace} handheld move breathes with the music`,
}

/** Movimentos da 2.0.162–2.0.176 (orbitais/parallax): mantidos só para reconhecer vídeos já pagos sem cobrar de novo. */
type LegacyOrbitalMove = 'slide' | 'arc' | 'rise' | 'float' | 'handheld'
const LEGACY_ORBITAL_MOVES: Record<LegacyOrbitalMove, (pace: string, side: string, subject: string) => string> = {
  slide: (pace, side) => `a ${pace} slider move travels ${side}, the background gliding behind in soft parallax`,
  arc: (pace, side, subject) => `a ${pace} arc curves a few degrees ${side} around ${subject}, the background turning gently behind`,
  rise: (pace) => `a ${pace} crane move rises smoothly, the background shifting gently behind`,
  float: (pace, side) => `a ${pace} Steadicam move floats ${side}, smooth and weightless`,
  handheld: (pace) => `a ${pace} handheld move breathes with the music`,
}
function legacyOrbitalCameraMove(asked: string, seed: string, subject: string, pool: readonly LegacyOrbitalMove[] = ['slide', 'arc', 'rise', 'float']): string {
  const named: [RegExp, LegacyOrbitalMove][] = [
    [/\b(?:arc|orbit\w*|circl\w*|curv\w*)\b/i, 'arc'],
    [/\b(?:slid\w*|lateral\w*|sideways|sidestep|drift\w*|track\w*|pan|glid\w*|travel\w*)\b/i, 'slide'],
    [/\b(?:ris\w*|rais\w*|lift\w*|tilt\w*|crane)\b/i, 'rise'],
    [/\b(?:handheld|sway\w*)\b/i, 'handheld'],
    [/\b(?:steadicam|float\w*)\b/i, 'float'],
  ]
  const pick = seedHash(seed + ':camera')
  const move = (INWARD.test(asked) ? undefined : named.find(([words]) => words.test(asked))?.[1]) ?? pool[pick % pool.length]!
  const pace = /\b(?:fast|quick\w*|energetic|confident\w*|decisive\w*|driving|rhythmic)\b/i.test(asked) ? 'confident' : 'slow'
  const side = Math.floor(pick / pool.length) % 2 ? 'from left to right' : 'from right to left'
  return `Camera: ${LEGACY_ORBITAL_MOVES[move](pace, side, subject)}, always at the same distance from ${subject}.`
}

const paceOf = (asked: string) => (/\b(?:fast|quick\w*|energetic|confident\w*|decisive\w*|driving|rhythmic|living|responsive|dynamic|alive)\b/i.test(asked) ? 'confident' : 'slow')
const sideOf = (pick: number, divisor: number) => (Math.floor(pick / divisor) % 2 ? 'from left to right' : 'from right to left')

function stageCameraMove(asked: string, seed: string, subject: string, pool: readonly StageCameraMove[]): string {
  const pick = seedHash(seed + ':camera')
  const move = pool[pick % pool.length]!
  return `Camera: ${STAGE_MOVES[move](paceOf(asked), sideOf(pick, pool.length))}, keeping ${subject} at the same distance.`
}

// "as his eyes lift" fala de quem está em cena, não da câmera.
const legacyCameraOnly = (text: string) => text.replace(/\b(?:as|while|until|when)\b[^.;]*/gi, '')
const cameraOnly = (text: string) => legacyCameraOnly(text).split(';')[0] ?? ''

function namedSingerMove(asked: string): SingerCameraMove | undefined {
  if (!asked.trim() || ORBITAL.test(asked)) return undefined
  if (/\b(?:pull(?:s|ing)?[- ]?back|dolly[- ]?out|zoom\w*\s+out|ease\s+back|wid\w*|retreat\w*)\b/i.test(asked)) return 'pull'
  if (/\b(?:steadicam|float\w*|hover\w*)\b/i.test(asked)) return 'float'
  if (/\b(?:push(?:es|ing)?(?:-in)?|dolly[- ]?in|slow\s+dolly|zoom\w*|ease\s+(?:forward|in)|move\s+in|glide\s+forward|forward|inward|advanc\w*|approach\w*)\b/i.test(asked)) return 'push'
  if (/\b(?:descent|descend\w*|drop\w*|lower\w*|settl\w*\s+down|tilt\w*\s+down)\b/i.test(asked)) return 'lower'
  if (/\b(?:ris\w*|rais\w*|lift\w*|jib|crane|tilt\w*\s+up)\b/i.test(asked)) return 'rise'
  if (/\b(?:shoulder[- ]?rig|shoulder[- ]?mounted|sway\w*)\b/i.test(asked)) return 'sway'
  if (/\b(?:handheld|breath\w*)\b/i.test(asked)) return 'handheld'
  if (/\b(?:slid\w*|lateral\w*|sideways|sidestep|drift\w*|track\w*|pan|glid\w*|travel\w*)\b/i.test(asked)) return 'slide'
  return undefined
}

function singerMoveSlot(p: PreviewProject, s: PreviewScene, asked: string): { move: SingerCameraMove; pick: number } {
  const list = Array.isArray(p.scenes) ? p.scenes.filter((x) => x.track === 'singer').sort((a, b) => a.start - b.start || a.id.localeCompare(b.id)) : []
  const idx = list.findIndex((x) => x.id === s.id)
  if (idx < 0) {
    const pick = seedHash(s.id + ':camera')
    return { move: namedSingerMove(asked) ?? SINGER_FALLBACK_POOL[pick % SINGER_FALLBACK_POOL.length]!, pick }
  }
  const base = seedHash((p.id || 'preview') + ':singer-cam')
  let prev: SingerCameraMove | undefined
  for (let i = 0; i <= idx; i += 1) {
    const item = list[i]!
    const itemAsked = cameraOnly(item.motion.map((m) => m.camera).join(' ').trim() || item.videoPrompt || '')
    const wanted = namedSingerMove(itemAsked)
    const fallback = SINGER_FALLBACK_POOL[(base + i) % SINGER_FALLBACK_POOL.length]!
    let chosen: SingerCameraMove = wanted ?? fallback
    // Evita duas cenas vizinhas do cantor repetindo o mesmo movimento (especialmente slider/drift seguido).
    if (chosen === prev) {
      const alt = SINGER_FALLBACK_POOL[(base + i + 1) % SINGER_FALLBACK_POOL.length]!
      chosen = alt === prev ? SINGER_FALLBACK_POOL[(base + i + 2) % SINGER_FALLBACK_POOL.length]! : alt
    }
    prev = chosen
  }
  return { move: prev!, pick: base + idx }
}

function singerCamera(p: PreviewProject, s: PreviewScene, text: string): string {
  const asked = cameraOnly(text)
  const { move, pick } = singerMoveSlot(p, s, asked)
  return `Camera: ${SINGER_MOVES[move](paceOf(asked), sideOf(pick, SINGER_FALLBACK_POOL.length))}.`
}

const LEGACY_BAND_CAMERA = /^(?:short tracking move bridging the vocal transition|low lateral tracking|slow push toward instrument|short arc around the instrument|gentle drift with natural movement of air and light|smooth cinematic(?: cutaway| camera)? motion(?:\s+bridging the transition|\s+during instrumental passage)?)\.?$/i
const BAND_UNIQUE_REVEAL = /\b(?:reveal\w*|past\s+(?:his|her|their|the)\s+shoulder|over\s+the\s+shoulder|through\s+the)\b/i

function bandMoveFamily(asked: string): BandCameraMove | 'arc' | 'other' {
  const clean = cameraOnly(asked)
  if (!clean.trim()) return 'other'
  if (/\b(?:slider\s+push|parallel\s+to)\b/i.test(clean)) return 'slide'
  if (/\b(?:push(?:es|ing)?(?:-in)?|dolly[- ]?in|ease\s+forward|move\s+in)\b/i.test(clean)) return 'push'
  if (/\b(?:pull(?:s|ing)?[- ]?back|dolly[- ]?out|ease\s+back|retreat\w*)\b/i.test(clean)) return 'pull'
  if (/\b(?:descent|descend\w*|drop\w*|lower\w*|tilt\w*\s+down)\b/i.test(clean)) return 'lower'
  if (/\b(?:crane|jib|ris\w*|lift\w*)\b/i.test(clean)) return 'rise'
  if (/\b(?:tilt\w*\s+up|upward\s+tilt)\b/i.test(clean)) return 'tilt'
  if (/\b(?:diagonal|sweep\w*|steadicam)\b/i.test(clean)) return 'diagonal'
  if (/\b(?:handheld|sway\w*|breath\w*)\b/i.test(clean)) return 'handheld'
  if (/\b(?:arc|orbit\w*|circl\w*)\b/i.test(clean)) return 'arc'
  if (/\b(?:slid\w*|lateral\w*|sideways|drift\w*|track\w*|glid\w*|pan)\b/i.test(clean)) return 'slide'
  return 'other'
}

function bandCameraMove(p: PreviewProject, s: PreviewScene, asked: string, avoidSlide = false): string {
  const pool = avoidSlide ? BAND_NON_SLIDE_POOL : BAND_POOL
  const list = Array.isArray(p.scenes) ? p.scenes.filter((x) => x.track === 'band').sort((a, b) => a.start - b.start || a.id.localeCompare(b.id)) : []
  const idx = list.findIndex((x) => x.id === s.id)
  const pick = idx >= 0 ? seedHash((p.id || 'preview') + ':band-cam') + idx : seedHash(s.id + ':band-cam')
  const move = pool[pick % pool.length]!
  return `Camera: ${BAND_MOVES[move](paceOf(asked), sideOf(pick, pool.length))}.`
}

/** Em projetos já gerados com vários sliders/arcos seguidos na banda, diversifica a câmera nas cenas repetidas preservando o gesto. */
function isRepetitiveBandCamera(p: PreviewProject, s: PreviewScene, camText: string): boolean {
  const clean = cameraOnly(camText).trim()
  if (!clean || BAND_UNIQUE_REVEAL.test(clean)) return false
  const fam = bandMoveFamily(clean)
  if (fam !== 'slide' && fam !== 'arc') return false
  const list = Array.isArray(p.scenes) ? p.scenes.filter((x) => x.track === 'band').sort((a, b) => a.start - b.start || a.id.localeCompare(b.id)) : []
  const idx = list.findIndex((x) => x.id === s.id)
  if (idx <= 0) return false
  const recent: string[] = []
  for (let i = 0; i <= idx; i += 1) {
    const item = list[i]!
    const text = item.motion.map((m) => m.camera).join(' ').trim() || item.videoPrompt || ''
    const c = cameraOnly(text).trim()
    const f = LEGACY_BAND_CAMERA.test(c) || stillCamera(text) ? 'replaced' : bandMoveFamily(c)
    const repeated = (f === 'slide' || f === 'arc') && recent.slice(-2).includes(f)
    if (i === idx) return repeated
    recent.push(repeated ? 'replaced' : f)
  }
  return false
}

const STILL_CAMERA = /^(?:the )?(?:camera[:,]?\s*)?(?:(?:is|stays?|remains?) )?(?:hold|lock|locked|stay|still|static|fixed|planted|steady(?=\s+(?:on|shot|frame|camera|lens|angle|as|while)\b|[,.;!?]|$)|keep (?:the )?(?:[\w-]+ ){0,4}(?:camera|frame|shot)\b[^,.]*\b(?:fixed|still|locked|planted|steady))\b|\b(?:camera hold|camera (?:is )?locked|tripod|rack focus|completely still)\b/i
const THEN_MOVES = /\bwith\b[^.;]*\b(?:drift|push(?:-in)?|pull(?:-back)?|handheld|sway|slide|dolly|movement)\b|\b(?:and|then|before)\s+(?:\w+ly\s+)?(?:slid|eas|drift|push|track|glid|pan|tilt|ris|lift|mov|doll|pull|creep|descend|lower)(?:e|es|ing|s|y)?\b/i
/** "Hold the angle with a slow push-in" se move; "Hold the crane fixed" não. "Steady short arc" se move. */
const stillCamera = (text: string) => STILL_CAMERA.test(text.trim()) && !THEN_MOVES.test(cameraOnly(text))
/** O gesto que vinha na mesma frase da câmera: "Keep the camera fixed as the stick lands" ou "...; his hand taps". */
function gestureOf(text: string): string {
  const afterSemi = text.includes(';') ? text.split(';').slice(1).join(';').trim() : ''
  const afterConj = text.match(/\b(?:(?:as|while|when)\s+|and\s+(?=let\b))(.+)$/i)?.[1]?.trim() ?? ''
  const gesture = afterConj || afterSemi
  return gesture && sentence(gesture.charAt(0).toUpperCase() + gesture.slice(1))
}
const sentences = (text: string) => text.split(/(?<=[.!?])\s+/).filter((part) => key(part))
/** Câmera da 2.0.161, que ficava parada quando o pedido era aproximar: só serve para reconhecer vídeos já pagos. */
function heldSingerCamera(text: string, who: string): string {
  const asked = cameraOnly(text)
  const distance = `at the same distance from ${who} for the whole take`
  if (!INWARD.test(asked)) {
    if (/\b(?:slid\w*|lateral\w*|sideways|sidestep|drift\w*|arc|orbit\w*|track\w*|pan)\b/i.test(asked)) return `Camera: slides gently sideways, ${distance}.`
    if (/\b(?:ris\w*|rais\w*|lift\w*|tilt\w*|crane)\b/i.test(asked)) return `Camera: rises a few centimeters, ${distance}.`
    if (/\b(?:handheld|sway\w*)\b/i.test(asked)) return `Camera: light handheld sway, ${distance}.`
  }
  return `Camera: steady on a tripod, ${distance}.`
}
const sentence = (text: string) => { const clean = text.trim(); return !clean || /[.!?]$/.test(clean) ? clean : clean + '.' }
const key = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Uma direção só, do começo ao fim da cena: não precisa dos segundos. */
const coversScene = (s: Pick<PreviewScene, 'motion' | 'start' | 'end'>) => s.motion.length === 1 && s.motion[0].start < 0.05 && s.motion[0].end >= s.end - s.start - 0.05

/** A cena em inglês, sem as frases fixas do Atlas. */
function englishScene(p: PreviewProject, original: PreviewScene) {
  const names = p.layouts.find((l) => l.id === original.layoutId)?.entities.map((e) => e.name) ?? []
  const english = (text: string) => englishOnly(names.filter((n) => n.includes('·')).reduce((out, name) => out.replaceAll(name, stageNameInEnglish(name)), text), names)
  const s = {
    ...original,
    // O título é sempre em português e nunca descreve o vídeo.
    videoPrompt: english(original.videoPrompt) || english(original.imagePrompt),
    motion: original.motion.map((m) => ({ ...m, camera: english(m.camera), action: english(m.action) })).filter((m) => m.camera || m.action),
  }
  return { ...s, written: REPEATED.reduce((text, rule) => text.replace(rule, ''), s.videoPrompt).replace(LIGHTS, '') }
}

/** Troca a câmera parada (ou genérica/repetitiva na banda) por `move` e guarda o gesto da mesma frase. Sem câmera nenhuma na cena, `move` entra. */
function withMovingCamera(s: ReturnType<typeof englishScene>, move: string, replaceCamera: (part: string) => boolean = stillCamera): ReturnType<typeof englishScene> {
  const replaced = s.motion.flatMap((m) => sentences(m.camera)).filter(replaceCamera).map(key)
  const written = sentences(s.written).flatMap((part) => replaced.includes(key(part)) ? []
    : replaceCamera(part) && (LEGACY_BAND_CAMERA.test(part.trim()) || /\b(?:camera|frame|framing|shot|angle|composition|diagonal|tripod|crane|focus|slider|drift|tracking|arc|push)\b/i.test(part)) ? [gestureOf(part)] : [part]).join(' ')
  const motion = s.motion.map((m) => {
    const parts = sentences(m.camera)
    if (!parts.some(replaceCamera)) return m
    const kept = parts.filter((part) => !replaceCamera(part)).map(sentence)
    const action = [...parts.filter(replaceCamera).map(gestureOf), m.action].filter(Boolean).join(' ')
    return { ...m, camera: [move, ...kept].join(' ').replace(/\.$/, ''), action }
  })
  const moves = motion.some((m) => m.camera) || /\b(?:camera|dolly|crane|jib|handheld|slider|steadicam|tracking|push-in|pull-back|pan|tilt|orbit|lateral|drift|slide|arc)\b/i.test(written)
  return { ...s, motion, written: moves ? written : `${move} ${written}` }
}

const PHOTO_STILL_PREFIX = /^Photorealistic\s+(?:live\s+)?concert(?:\s+DVD)?\s+(?:frame|still)[^.]*\.\s*/gi

/** O que a cena pede, em inglês, com câmera e ação ditas uma vez só. */
function sceneDirection(p: PreviewProject, original: PreviewScene, fallback: string, move = '', opts: { replaceCamera?: (part: string) => boolean; cameraFirst?: boolean; stripPhotoPrefix?: boolean; stripWardrobe?: boolean } = {}): string {
  const read = englishScene(p, original), s = move ? withMovingCamera(read, move, opts.replaceCamera) : read, { written } = s
  const cleanAction = (text: string) => {
    const base = opts.stripPhotoPrefix ? text.replace(PHOTO_STILL_PREFIX, '').trim() : text.trim()
    return opts.stripWardrobe ? stripWardrobeAndIdentityDescriptions(base) : base
  }
  const whole = coversScene(s)
  const motion = whole
    ? (() => {
      const actText = cleanAction(s.motion[0].action)
      const actPart = actText && `Action: ${sentence(actText)}`
      const camPart = s.motion[0].camera && sentence(/^camera\b/i.test(s.motion[0].camera) ? s.motion[0].camera : `Camera: ${s.motion[0].camera}`)
      return opts.cameraFirst ? [camPart, actPart] : [actPart, camPart]
    })()
    : s.motion.map((m) => `${m.start.toFixed(2)}–${m.end.toFixed(2)}s: ${sentence([m.camera, cleanAction(m.action)].filter(Boolean).join('; '))}`)
  const said = key(motion.join(' '))
  const extra = written.split(/(?<=[.!?])\s+/).map((part) => cleanAction(part)).filter((part) => key(part) && !said.includes(key(part)))
  return [...motion, ...extra.map(sentence)].filter(Boolean).join(' ') || fallback
}

const fallbackCamera = (s: PreviewScene) => beatStage(s) ? 'Camera: locked on a tripod.' : crowdSinging(s) ? 'Camera: gentle handheld sway.' : 'Camera: very slow, steady push-in.'
/** O texto da cena como saía até a 2.0.160: serve para reconhecer vídeos já pagos. */
export const formerSceneDirection = (p: PreviewProject, s: PreviewScene) => sceneDirection(p, s, fallbackCamera(s))

/** O texto do cantor como saía na 2.0.161 e 2.0.162–2.0.176 (sem resgate de gesto): só reconhece vídeos já pagos. */
function legacySingerDirection(p: PreviewProject, original: PreviewScene, who: string, camera: (text: string, who: string, seed: string) => string): string {
  const s = englishScene(p, original), seen = new Set<string>()
  const timed = !coversScene(s)
  const cameras = new Set(s.motion.map((m) => key(m.camera)))
  const acting = (text: string) => text.split(/(?<=[.!?])\s+/).filter((part) => !cameras.has(key(part)))
    .flatMap((part) => dropClauses(withoutNegatives(part), FRAMING).split(/(?<=[.!?])\s+/))
    .filter((part) => key(part).split(' ').length > 2 && !seen.has(key(part)) && seen.add(key(part))).map(sentence).join(' ')
  const actions = s.motion.map((m) => { const text = acting(m.action); return text && timed ? `${m.start.toFixed(2)}–${m.end.toFixed(2)}s: ${text}` : text })
  const action = [...actions, acting(s.written)].filter(Boolean).join(' ')
  return [action && `Action: ${action}`, camera(s.motion.map((m) => m.camera).join(' ').trim() || s.written, who, original.id)].filter(Boolean).join(' ')
}

/** O texto da cena como saía na 2.0.161, com câmera parada: também só reconhece vídeos já pagos. */
export const heldSceneDirections = (p: PreviewProject, s: PreviewScene): string[] => s.track === 'singer'
  ? ['the singer', 'the singers'].map((who) => legacySingerDirection(p, s, who, heldSingerCamera))
  : [withoutNegatives(formerSceneDirection(p, s))]

/** O texto da cena como saía na 2.0.162–2.0.176 (câmera orbital no cantor e banda sem diversificação): só reconhece vídeos já pagos. */
export function orbitalSceneDirections(p: PreviewProject, s: PreviewScene): string[] {
  if (s.track === 'singer') {
    const cam = (text: string, who: string, seed: string) => legacyOrbitalCameraMove(legacyCameraOnly(text), seed, who)
    return ['the singer', 'the singers'].map((who) => legacySingerDirection(p, s, who, cam))
  }
  const [subject, pool]: [string, LegacyOrbitalMove[]?] = beatStage(s) ? ['the stage', ['slide', 'rise']] : crowdSinging(s) ? ['the audience', ['slide', 'float', 'handheld']] : s.track === 'band' ? ['the musician'] : ['the subject']
  const base = withoutNegatives(sceneDirection(p, s, '', legacyOrbitalCameraMove('', s.id, subject, pool)))
  // Instrumentos folk recém-reconhecidos antes viravam "(musician)" nos vídeos já pagos.
  const alt = base.replace(/\((?:frame drum|hand drum|bowed Nordic lyre|Nordic lyre|harp|mandolin|lute)\)/g, '(musician)')
  return alt === base ? [base] : [base, alt]
}

/** Tira só referências de microfone/borda/lente embutidas numa frase de atuação, preservando gestos, olhar e postura do cantor. */
function stripSingerFraming(text: string): string {
  return text
    .replace(/,?\s*(?:both\s+)?(?:face\s+and\s+)?(?:mouths?|lips)\s+(?:sharp|large|clearly\s+visible|readable|unobstructed)[^.;]*/gi, '')
    .replace(/\b(?:at|on|beside|toward|towards|into|near|above|below)\s+(?:the|their|his|her)\s+(?:(?:exact|assigned|matte|dark|black|graphite|silver|chrome|vintage|stage|vocal|handheld|wired|wireless)\s+){0,4}(?:microphone|mic)(?:\s+(?:grille|stand|shaft|line))?(?:\s+on\s+(?:its|a|the)\s+(?:[\w-]+\s+){0,3}stand)?\b/gi, '')
    .replace(/\b(?:out\s+of|into|in|within|across|at\s+the\s+(?:[\w-]+\s+){0,2}edge\s+of)\s+(?:the\s+)?frame\b/gi, '')
    .replace(/\b(?:away\s+from|toward|towards|into|at|past|off)\s+the\s+(?:camera|lens)\b/gi, '')
    .replace(/\b(?:his|her|their)\s+lips\s+(?:clearly\s+)?(?:forming|shaping|parting|moving|opening)[^,.;]*?(?=\s+(?:while|as|and)\b|[,.]|$)/gi, '')
    .replace(/\s*,\s*(?=[,.;!?]|$)/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

/** Do plano cantado ficam o gesto (inclusive o que veio na frase de movimento), o olhar e a luz; o quadro é o da imagem e a câmera não orbita. */
function singerDirection(p: PreviewProject, original: PreviewScene): string {
  const s = englishScene(p, original), seen = new Set<string>()
  const timed = !coversScene(s)
  const cameras = new Set(s.motion.map((m) => key(m.camera)))
  const acting = (text: string) => stripWardrobeAndIdentityDescriptions(text).split(/(?<=[.!?])\s+/).filter((part) => !cameras.has(key(part)))
    .flatMap((part) => dropClauses(withoutNegatives(stripSingerFraming(part)), FRAMING).split(/(?<=[.!?])\s+/))
    // Um nome solto é o que restou de "Fulano, rosto e boca grandes".
    .filter((part) => key(part).split(' ').length > 2 && !seen.has(key(part)) && seen.add(key(part))).map(sentence).join(' ')
  const actions = s.motion.map((m) => {
    const rescued = acting(sentences(m.camera).map(gestureOf).filter(Boolean).join(' '))
    const body = acting(m.action)
    const text = [rescued, body].filter(Boolean).join(' ')
    return text && timed ? `${m.start.toFixed(2)}–${m.end.toFixed(2)}s: ${text}` : text
  })
  const fallbackRescued = !s.motion.length ? acting(sentences(s.written).map(gestureOf).filter(Boolean).join(' ')) : ''
  const action = [fallbackRescued, ...actions, acting(s.written)].filter(Boolean).join(' ')
  const cam = singerCamera(p, original, s.motion.map((m) => m.camera).join(' ').trim() || s.written)
  return [action && `Action: ${action}`, cam].filter(Boolean).join(' ')
}

/** Quem está em cena vem do palco. Só pelas palavras do plano, uma baterista descrita com "strumming" virava violonista. */
function sceneMusician(p: PreviewProject, s: PreviewScene): StageEntity | undefined {
  const layout = p.layouts.find((l) => l.id === s.layoutId)
  const musicians = layout?.entities.filter((e) => e.kind === 'musician') ?? []
  const text = [s.title, s.videoPrompt, s.imagePrompt, ...s.motion.map((m) => m.action)].join(' ').toLowerCase()
  const only = (test: (name: string) => boolean) => { const found = musicians.filter((e) => test(e.name)); return found.length === 1 ? found[0] : undefined }
  const words = ` ${key(text)} `
  const camera = layout?.cameras.find((c) => c.id === s.cameraId)?.name
  return only((name) => text.includes(name.toLowerCase()))
    ?? only((name) => { const first = key(name.split(/[·(—]/)[0]); return first.length > 1 && words.includes(` ${first} `) })
    ?? only((name) => stageDetailCameraName(name) === camera)
}

interface Playing { mode: LtxPerformanceMode; name?: string; how?: string; blown?: boolean }
function playing(name: string): Playing | null {
  const english = instrumentEnglish(name) ?? undefined
  if (english === 'electric bass') return { mode: 'bass' }
  if (english === 'Nordic lyre' || english === 'harp') {
    return { mode: 'other_instrument', name: english, how: 'Fingers pluck individual strings cleanly in rhythm with the audible notes, releasing each string smoothly while the opposite hand steadies the wooden frame. The frame and strings keep their shape.' }
  }
  switch (instrumentOf(name)) {
    case 'drums': return { mode: 'drums' }
    case 'electric': return { mode: 'electric_guitar' }
    case 'violin': return { mode: 'violin', name: english }
    case 'guitar': return { mode: 'acoustic_guitar', name: english }
    case 'accordion': return { mode: 'other_instrument', name: english, how: 'The bellows open and close in long, continuous strokes driven by the left arm, changing direction with the musical phrase; the right-hand fingers run over the keyboard while the left-hand fingers press the bass buttons. The folds of the bellows stay even and keep their shape.' }
    case 'keys': return { mode: 'other_instrument', name: english, how: 'Both hands stay on the keys with relaxed, curved fingers: each audible note or chord presses its keys down and releases them, the wrists travelling sideways as the melody moves. The keys keep their shape and position.' }
    case 'percussion': return { mode: 'other_instrument', name: english, how: 'Palms, fingers or the padded beater strike the drumhead cleanly on each audible hit and rebound right away, shoulders loose and moving with the groove.' }
    case 'sax': return { mode: 'other_instrument', name: english, blown: true, how: 'The lips stay sealed on the mouthpiece while notes sound, the chest rises with quick breaths between phrases, and the fingers or slide change with each audible note.' }
    default: return null
  }
}

/** O que se mexe em volta do cantor nos ângulos novos, sempre longe da boca. */
const AROUND: Partial<Record<NonNullable<PreviewScene['angle']>, string>> = {
  through: 'The soft foreground shape stays along its edge of the picture, clear of the face.',
  turned: "The singer keeps the face turned to this side from the first second to the last, and everything beyond moves softly.",
  crowd: "The soft raised hands and phones along the bottom edge sway with the music and stay below the singer's face.",
  edge: "The hands of the front row reach up and sway gently, always below the singer's face.",
}

/** Texto do vídeo que vai para o ComfyUI: o quadro (no canto), a atuação guiada pelo áudio, a cena e o que se mantém. Só frases afirmativas. */
export function buildPreviewComfyPrompt(p: PreviewProject, s: PreviewScene, preset?: string): string {
  const join = (...parts: string[]) => parts.filter(Boolean).join('\n')
  if (beatStage(s)) {
    const direction = withoutNegatives(sceneDirection(p, s, '', stageCameraMove(s.videoPrompt, s.id, 'the stage', ['slide', 'rise']), { stripWardrobe: true }))
    const lights = withoutNegatives(sentence(s.videoPrompt.match(LIGHTS)?.[0] ?? beatLightsPrompt(null)))
    return join(
      lights, direction,
      'The whole distant stage stays in frame, small and at the same distance, for the entire shot. The tiny performers move naturally and the crowd sways gently with the music.',
      // Aqui a luz é o que muda: pedir para preservá-la a deixaria parada.
      `The supplied opening frame comes to life in one continuous take: the same place, stage, performers and crowd, ${KEPT}. In the scene, only the brightness and sweep of the stage lights change, following the music, while the camera keeps its gentle move.`,
      REAL_FOOTAGE,
    )
  }
  if (crowdSinging(s)) {
    const direction = withoutNegatives(sceneDirection(p, s, '', stageCameraMove(s.videoPrompt, s.id, 'the audience', ['slide', 'float', 'handheld']), { stripWardrobe: true }))
    return join(
      'The audience members already in the frame sing along together with the vocals heard in the provided audio: natural mouths opening and closing in time with the words, varied expressions, relaxed jaws. When the vocals pause, the crowd closes their mouths and sways. Any performer on stage stays distant or out of focus.',
      direction, FRAME, REAL_FOOTAGE,
    )
  }
  const duration = s.end - s.start
  const hints = [s.title, s.videoPrompt, s.imagePrompt].join(' ')
  const musician = s.track === 'band' ? sceneMusician(p, s) : undefined
  const part: Playing | null = s.track === 'band'
    ? musician
      ? playing(musician.name) ?? { mode: 'other_instrument', name: instrumentEnglish(musician.name) ?? undefined }
      : { mode: inferInstrumentLtxMode([englishOnly(hints)]) }
    : null
  const mode = part ? part.mode : (s.track === 'singer' && s.voice ? s.voice === 'both' : /\b(dueto|duet)\b/i.test(hints)) ? 'duet' : /\b(fala|spoken|speech|narration)\b/i.test(hints) ? 'speech' : 'singing'
  const vocals = (p.captions ?? []).filter((c) => c.start < s.end && c.end > s.start).map((c) => ({ startSec: Math.max(0, c.start - s.start), endSec: Math.min(duration, c.end - s.start) }))
  const act = buildSpecializedLtxPerformancePrompt({
    mode, workflowPreset: normalizeLtxVersion(preset), generationDurationSec: duration, instrumentName: part?.name,
    vocalIntervals: s.track === 'singer' ? (vocals.length ? vocals : [{ startSec: 0, endSec: duration }]) : [],
    experimentalIncludeLyrics: false,
  }).performanceDirective
  if (s.track === 'singer') {
    const many = mode === 'duet', who = many ? 'the singers' : 'the singer'
    return join(
      `One continuous cinema take starting directly on the supplied opening frame, staying on the opening side of ${who}. ${many ? 'The singers keep' : 'The singer keeps'} the full head, face and shoulders comfortably framed throughout with controlled, realistic optical scale, the same place behind, and the exact same face, hair and clothes as the opening frame.`,
      act, singerDirection(p, s), (s.angle && AROUND[s.angle]) ?? '', FRAME, REAL_FOOTAGE,
    )
  }
  const rawCam = s.motion.map((m) => m.camera).join(' ').trim() || s.videoPrompt || ''
  const repetitive = isRepetitiveBandCamera(p, s, rawCam)
  const replaceBandCamera = (partText: string) => stillCamera(partText) || LEGACY_BAND_CAMERA.test(cameraOnly(partText).trim()) || (repetitive && (bandMoveFamily(partText) === 'slide' || bandMoveFamily(partText) === 'arc'))
  const bandDirection = withoutNegatives(sceneDirection(p, s, '', bandCameraMove(p, s, rawCam, repetitive), { replaceCamera: replaceBandCamera, cameraFirst: true, stripPhotoPrefix: true, stripWardrobe: true }))
  return join(
    part?.blown ? act.replace('plays with a relaxed, closed mouth', 'blows into the instrument') : act,
    part?.how ?? '', bandDirection,
    part ? 'Hands and arms stay in natural physical contact with the instrument throughout the take.' : '',
    FRAME, REAL_FOOTAGE,
  )
}
