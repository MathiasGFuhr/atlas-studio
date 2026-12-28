import { type PreviewPresentation, tellsStory } from './presentations'

/** Vai no envio de toda imagem, de qualquer faixa, escrita pela IA, pelo Chat ou à mão. */
export const REALISM_PROMPT = '\nREALISM: this is a real photograph taken on location with a real cinema camera and lens. Real materials with wear and small imperfections, natural skin with pores and texture, correct anatomy and hands, true physical scale, believable weight and gravity. Light comes only from sources that exist in the place, with natural contrast, exposure and color. Nothing that could not physically happen in front of a camera. No CGI, 3D render, illustration, painting, plastic or airbrushed skin, neon glow without a source, floating objects, surreal scale, fantasy elements or glossy stock-photo look.'

/** O mesmo para o movimento do vídeo. */
export const REALISM_MOTION = 'Real camera footage: natural speed, weight and physics; faces, hands, instruments and objects keep their shape for the whole shot. No morphing, no warping, nothing appearing or disappearing.'

/** Só o clipe musical com história pode citar banda e cantor no B-roll; os outros tipos não. */
export const brollMayShowPerformance = (presentation: PreviewPresentation | undefined) => tellsStory(presentation)

const BAND_THINGS = /\b(guitars?|guitarists?|drums?|drum ?kits?|drumsticks?|drummers?|snares?|cymbals?|bass guitars?|double bass|bassists?|keyboards?|pianos?|accordions?|violins?|fiddles?|cellos?|saxophones?|trumpets?|harmonicas?|tambourines?|ukuleles?|banjos?|mandolins?|musical instruments?|instruments?|microphones?|mics?|mic stands?|amplifiers?|amps?|stage monitors?|mixing (?:console|desk)s?|soundboards?|band|bandmates?|musicians?|singers?|vocalists?|performers?|stages?|backstage|spotlights?|light beams?|beams? of light|viol[ãa]o|guitarra|bateria|sanfona|microfone|palco|banda|cantora?)\b/i
/** Pessoas, instrumentos e equipamento do show pertencem às faixas Banda e LipSync, nunca ao B-roll. */
export const mentionsPerformance = (text: string) => BAND_THINGS.test(text)

/** Última barreira do B-roll, no envio da imagem. */
export const BROLL_PROMPT = '\nB-ROLL LOCK: this is a cutaway of the real world around the song, not of the performance. The band and the singer are not here: no singer, no musicians, no body parts of them, no musical instruments, no microphones, no amplifiers, no stage equipment and no stage view. If the attached set photo shows any of these, ignore them completely: use that photo only for time of day, light, color and materials.'

/** Mais rápido que isto a luz vira estrobo: música acelerada pulsa a cada duas batidas. */
const MAX_PULSES_PER_MINUTE = 150
/** Como as luzes seguem a música. O ComfyUI ouve o trecho; o andamento ajuda a acertar o passo. */
export function beatLightsPrompt(bpm: number | null | undefined): string {
  let rate = bpm && bpm >= 40 && bpm <= 260 ? bpm : null
  while (rate && rate > MAX_PULSES_PER_MINUTE) rate /= 2
  return `The stage lights play in time with the music in the provided audio: on each strong drum hit the beams and wash swell brighter together, then ease down until the next hit${rate ? `, about ${Math.round(rate)} pulses per minute, one every ${(60 / rate).toFixed(2)} seconds` : ''}. Quiet passages keep the lights low and steady. Smooth concert lighting, never a strobe or a full blackout`
}

/** Palco de longe: única exceção em que o B-roll do show mostra o palco, com o elenco pequeno demais para ter rosto. */
export const stageFarPrompt = (audience: boolean) => `\nSTAGE FROM AFAR: the camera is far away${audience ? ', at the very back of the audience area' : ' from the stage'}, looking at the whole stage, which is small in the distance. It is exactly the same stage, set, backdrop, lighting rig and place as in the attached photos, seen from much farther away. The performers are tiny figures at their own positions on the stage floor, with the same clothes and instruments, no readable faces. ${audience ? 'The space between camera and stage is packed with people seen from behind, all facing the stage: no empty seats, nobody facing the camera, no crowd behind the performers.' : 'No audience anywhere.'} The stage lights are the brightest thing in the frame, with visible beams in light haze. No close or medium framing.`
