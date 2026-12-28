import { buildSpecializedLtxPerformancePrompt, inferInstrumentLtxMode, normalizeLtxVersion, type LtxPerformanceMode } from '../aiStudio/ltxPerformancePromptEngine'
import { beatStage, crowdSinging, stageDetailCameraName, type PreviewProject, type PreviewScene, type StageEntity } from './contracts'
import { instrumentEnglish, instrumentOf } from './instruments'
import { englishOnly, stageNameInEnglish } from './promptLanguage'
import { beatLightsPrompt, REALISM_MOTION } from './sceneRealism'

/** Frases fixas do Atlas que o texto de atuação já diz melhor; repetidas, só tiram peso do principal. */
const REPEATED = [
  /Preserve the exact position, identity and appearance in the frame\.?/gi,
  /Sing or speak precisely in sync with the original audio; keep mouth clearly visible\.?/gi,
  /Pure non-vocal[^.]*\.?/gi,
  /The crowd sings along naturally with the vocals\.?/gi,
  /The camera stays far from the stage\.?/gi,
]
const LIGHTS = /The stage lights play in time with the music[\s\S]*?full blackout\.?/i

const FRAME = 'Animate the exact approved first frame in one continuous shot: same faces, wardrobe, instruments, objects, set and light. No new people or objects.'
const sentence = (text: string) => { const clean = text.trim(); return !clean || /[.!?]$/.test(clean) ? clean : clean + '.' }
const key = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** O que a cena pede, em inglês, com câmera e ação ditas uma vez só. */
function sceneDirection(p: PreviewProject, original: PreviewScene, fallback: string): string {
  const names = p.layouts.find((l) => l.id === original.layoutId)?.entities.map((e) => e.name) ?? []
  const english = (text: string) => englishOnly(names.filter((n) => n.includes('·')).reduce((out, name) => out.replaceAll(name, stageNameInEnglish(name)), text), names)
  const s = {
    ...original,
    // O título é sempre em português e nunca descreve o vídeo.
    videoPrompt: english(original.videoPrompt) || english(original.imagePrompt),
    motion: original.motion.map((m) => ({ ...m, camera: english(m.camera), action: english(m.action) })).filter((m) => m.camera || m.action),
  }
  const written = REPEATED.reduce((text, rule) => text.replace(rule, ''), s.videoPrompt).replace(LIGHTS, '')
  const whole = s.motion.length === 1 && s.motion[0].start < 0.05 && s.motion[0].end >= s.end - s.start - 0.05
  const motion = whole
    ? [s.motion[0].action && `Action: ${sentence(s.motion[0].action)}`, s.motion[0].camera && sentence(/^camera\b/i.test(s.motion[0].camera) ? s.motion[0].camera : `Camera: ${s.motion[0].camera}`)]
    : s.motion.map((m) => `${m.start.toFixed(2)}–${m.end.toFixed(2)}s: ${sentence([m.camera, m.action].filter(Boolean).join('; '))}`)
  const said = key(motion.join(' '))
  const extra = written.split(/(?<=[.!?])\s+/).map((part) => part.trim()).filter((part) => key(part) && !said.includes(key(part)))
  return [...motion, ...extra.map(sentence)].filter(Boolean).join(' ') || fallback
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

/** Texto do vídeo que vai para o ComfyUI: primeiro a atuação guiada pelo áudio, depois a cena, por fim o que não muda. */
export function buildPreviewComfyPrompt(p: PreviewProject, s: PreviewScene, preset?: string): string {
  const direction = sceneDirection(p, s, beatStage(s) ? 'Camera: locked on a tripod.' : crowdSinging(s) ? 'Camera: gentle handheld sway.' : 'Camera: very slow, steady push-in.')
  const join = (...parts: string[]) => parts.filter(Boolean).join('\n')
  if (beatStage(s)) {
    const lights = sentence(s.videoPrompt.match(LIGHTS)?.[0] ?? beatLightsPrompt(null))
    return join(
      lights, direction,
      'The whole distant stage stays in frame for the entire shot, never pushing in to the performers. The tiny performers move naturally and the crowd sways gently with the music.',
      // Aqui a luz é o que muda: pedir para preservá-la a deixaria parada.
      'Animate the exact approved first frame in one continuous shot: same place, stage, performers, crowd and framing. Only the brightness and sweep of the stage lights change, following the music. No new people or objects.',
      REALISM_MOTION,
    )
  }
  if (crowdSinging(s)) {
    return join(
      'The audience members already in the frame sing along together with the vocals heard in the provided audio: natural mouths opening and closing in time with the words, varied expressions, no exaggerated jaws. When the vocals pause, the crowd closes their mouths and sways. Any performer on stage stays distant or out of focus.',
      direction, FRAME, REALISM_MOTION,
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
  return join(
    part?.blown ? act.replace('keeps the mouth closed and focused', 'only blows into the instrument') : act,
    part?.how ?? '', direction,
    part ? 'The hands stay in real contact with the instrument for the whole shot.' : 'Follow only the camera move described, slowly and smoothly. ' + (s.angle === 'medium' || s.angle === 'low' ? 'Keep the waist-up shot size: the face stays sharp' : 'The face stays large and sharp') + ', with the mouth always unobstructed.',
    FRAME, REALISM_MOTION,
  )
}
