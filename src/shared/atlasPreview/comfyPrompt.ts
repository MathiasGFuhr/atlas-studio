import { buildSpecializedLtxPerformancePrompt, inferInstrumentLtxMode, normalizeLtxVersion, type LtxPerformanceMode } from '../aiStudio/ltxPerformancePromptEngine'
import { dropClauses, withoutNegatives } from '../aiStudio/affirmativePrompt'
import { beatStage, crowdSinging, stageDetailCameraName, type PreviewProject, type PreviewScene, type StageEntity } from './contracts'
import { instrumentEnglish, instrumentOf } from './instruments'
import { englishOnly, stageNameInEnglish } from './promptLanguage'
import { beatLightsPrompt } from './sceneRealism'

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
const FRAME = `Bring the supplied opening frame to life in one continuous take: the same faces, wardrobe, instruments, objects, set and light, ${KEPT}.`
const REAL_FOOTAGE = 'Real camera footage: natural speed, weight and physics; faces, hands, instruments and objects keep their shape and stay present for the whole shot.'

/**
 * Tamanho de plano, lente, boca e microfone descrevem a foto, que já está pronta. Repetidos no vídeo, o LTX
 * corta para um close que a imagem não tem, e nesse corte troca o rosto e o lugar.
 */
const FRAMING = /\b(?:\d+ ?mm|close|close-?ups?|tight|portraits?|frames?|framed|framing|shots?|chest-up|waist-up|lens|macro|profile|three-quarter|composition|foreground|large|detail|mouth|lips?|lipsync|jaw|teeth|grille|microphones?|mic|camera|dolly|push(?:es|ing)?(?:-in)?|zoom\w*|pull(?:s|ing)?|focus|tripod|handheld|pan|tilt|slide|drift|arc|orbit|approach\w*|synchroni\w+|audio)\b/i
const INWARD = /\b(?:push\w*|dolly|zoom\w*|close|closer|closing|inward|forward|advanc\w*|approach\w*|toward|towards|in on|move in|ease in|glide in|crawl)\b/i
/** O movimento pedido vira um dos que mantêm a distância: aproximar é o que levava o quadro até a boca. */
function singerCamera(text: string, who: string): string {
  // "as his eyes lift" fala do cantor, não da câmera.
  const asked = text.replace(/\b(?:as|while|until|when)\b[^.;]*/gi, '')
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

/** O que a cena pede, em inglês, com câmera e ação ditas uma vez só. */
function sceneDirection(p: PreviewProject, original: PreviewScene, fallback: string): string {
  const s = englishScene(p, original), { written } = s
  const whole = coversScene(s)
  const motion = whole
    ? [s.motion[0].action && `Action: ${sentence(s.motion[0].action)}`, s.motion[0].camera && sentence(/^camera\b/i.test(s.motion[0].camera) ? s.motion[0].camera : `Camera: ${s.motion[0].camera}`)]
    : s.motion.map((m) => `${m.start.toFixed(2)}–${m.end.toFixed(2)}s: ${sentence([m.camera, m.action].filter(Boolean).join('; '))}`)
  const said = key(motion.join(' '))
  const extra = written.split(/(?<=[.!?])\s+/).map((part) => part.trim()).filter((part) => key(part) && !said.includes(key(part)))
  return [...motion, ...extra.map(sentence)].filter(Boolean).join(' ') || fallback
}

const fallbackCamera = (s: PreviewScene) => beatStage(s) ? 'Camera: locked on a tripod.' : crowdSinging(s) ? 'Camera: gentle handheld sway.' : 'Camera: very slow, steady push-in.'
/** O texto da cena como saía até a 2.0.160: serve para reconhecer vídeos já pagos. */
export const formerSceneDirection = (p: PreviewProject, s: PreviewScene) => sceneDirection(p, s, fallbackCamera(s))

/** Do plano cantado ficam só o gesto, o olhar e a luz; o quadro é o da imagem. */
function singerDirection(p: PreviewProject, original: PreviewScene, who: string): string {
  const s = englishScene(p, original), seen = new Set<string>()
  const timed = !coversScene(s)
  const cameras = new Set(s.motion.map((m) => key(m.camera)))
  const acting = (text: string) => text.split(/(?<=[.!?])\s+/).filter((part) => !cameras.has(key(part)))
    .flatMap((part) => dropClauses(withoutNegatives(part), FRAMING).split(/(?<=[.!?])\s+/))
    // Um nome solto é o que restou de "Fulano, rosto e boca grandes".
    .filter((part) => key(part).split(' ').length > 2 && !seen.has(key(part)) && seen.add(key(part))).map(sentence).join(' ')
  const actions = s.motion.map((m) => { const text = acting(m.action); return text && timed ? `${m.start.toFixed(2)}–${m.end.toFixed(2)}s: ${text}` : text })
  const action = [...actions, acting(s.written)].filter(Boolean).join(' ')
  return [action && `Action: ${action}`, singerCamera(s.motion.map((m) => m.camera).join(' ').trim() || s.written, who)].filter(Boolean).join(' ')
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
  switch (instrumentOf(name)) {
    case 'drums': return { mode: 'drums' }
    case 'electric': return { mode: 'electric_guitar' }
    case 'violin': return { mode: 'violin', name: english }
    case 'guitar': return { mode: 'acoustic_guitar', name: english }
    case 'accordion': return { mode: 'other_instrument', name: english, how: 'The bellows open and close in long, continuous strokes driven by the left arm, changing direction with the musical phrase; the right-hand fingers run over the keyboard while the left-hand fingers press the bass buttons. The folds of the bellows stay even and keep their shape.' }
    case 'keys': return { mode: 'other_instrument', name: english, how: 'Both hands stay on the keys with relaxed, curved fingers: each audible note or chord presses its keys down and releases them, the wrists travelling sideways as the melody moves. The keys keep their shape and position.' }
    case 'percussion': return { mode: 'other_instrument', name: english, how: 'Palms and fingers strike the skin exactly on each audible hit and rebound at once, alternating hands, with the shoulders loose and moving with the groove.' }
    case 'sax': return { mode: 'other_instrument', name: english, blown: true, how: 'The lips stay sealed on the mouthpiece while notes sound, the chest rises with quick breaths between phrases, and the fingers or slide change with each audible note.' }
    default: return null
  }
}

/** Texto do vídeo que vai para o ComfyUI: o quadro (no canto), a atuação guiada pelo áudio, a cena e o que se mantém. Só frases afirmativas. */
export function buildPreviewComfyPrompt(p: PreviewProject, s: PreviewScene, preset?: string): string {
  const direction = withoutNegatives(formerSceneDirection(p, s))
  const join = (...parts: string[]) => parts.filter(Boolean).join('\n')
  if (beatStage(s)) {
    const lights = withoutNegatives(sentence(s.videoPrompt.match(LIGHTS)?.[0] ?? beatLightsPrompt(null)))
    return join(
      lights, direction,
      'The whole distant stage stays in frame, small and at the same distance, for the entire shot. The tiny performers move naturally and the crowd sways gently with the music.',
      // Aqui a luz é o que muda: pedir para preservá-la a deixaria parada.
      `Bring the supplied opening frame to life in one continuous take: the same place, stage, performers, crowd and framing, ${KEPT}. Only the brightness and sweep of the stage lights change, following the music.`,
      REAL_FOOTAGE,
    )
  }
  if (crowdSinging(s)) {
    return join(
      'The audience members already in the frame sing along together with the vocals heard in the provided audio: natural mouths opening and closing in time with the words, varied expressions, relaxed jaws. When the vocals pause, the crowd closes their mouths and sways. Any performer on stage stays distant or out of focus.',
      direction, FRAME, REAL_FOOTAGE,
    )
  }
  const duration = s.end - s.start
  const hints = [s.title, s.videoPrompt, s.imagePrompt].join(' ')
  const musician = s.track === 'band' ? sceneMusician(p, s) : undefined
  const part = s.track === 'band' ? (musician && playing(musician.name)) ?? { mode: inferInstrumentLtxMode([hints]) } as Playing : null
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
      `One continuous take that starts on the supplied opening frame and keeps its composition to the end. ${many ? 'The singers stay' : 'The singer stays'} the same size in the picture from the first second to the last, with the same space around ${many ? 'their' : 'the'} head and shoulders and the same background in view. Same face, hair and clothes as the opening frame throughout.`,
      act, singerDirection(p, s, who), FRAME, REAL_FOOTAGE,
    )
  }
  return join(
    part?.blown ? act.replace('plays with a relaxed, closed mouth', 'blows into the instrument') : act,
    part?.how ?? '', direction,
    part ? 'The hands stay in real contact with the instrument for the whole shot.' : '',
    FRAME, REAL_FOOTAGE,
  )
}
