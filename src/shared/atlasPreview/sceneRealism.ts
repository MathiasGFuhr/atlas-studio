import { isFree, type PreviewPresentation, tellsStory } from './presentations'

/** Vai no envio de toda imagem, de qualquer faixa, escrita pela IA, pelo Chat ou à mão. */
export const REALISM_PROMPT = '\nREALISM: this is a real photograph taken on location with a real cinema camera and lens. Real materials with wear and small imperfections, natural skin with pores and texture, correct anatomy and hands, true physical scale, believable weight and gravity. Light comes only from sources that exist in the place, with natural contrast, exposure and color. Nothing that could not physically happen in front of a camera. No CGI, 3D render, illustration, painting, plastic or airbrushed skin, neon glow without a source, floating objects, surreal scale, fantasy elements or glossy stock-photo look.'

/** O mesmo para o movimento do vídeo. */
export const REALISM_MOTION = 'Real camera footage: natural speed, weight and physics; faces, hands, instruments and objects keep their shape for the whole shot. No morphing, no warping, nothing appearing or disappearing.'

/** Só o clipe musical com história pode citar banda e cantor no B-roll; os outros tipos não. */
export const brollMayShowPerformance = (presentation: PreviewPresentation | undefined) => tellsStory(presentation)

/**
 * Equipamento musical do B-roll. O palco, o lugar e a luz do show NÃO entram aqui: proibi-los
 * deixava o B-roll de show sem o que filmar e a IA inventava cadeira, bota e carta no meio do concerto.
 */
const BAND_GEAR = /\b(musical instruments?|instruments?|microphones?|mics?|mic stands?|amplifiers?|amps?|stage monitors?|mixing (?:console|desk)s?|soundboards?|guitars?|guitarists?|drums?|drum ?kits?|drumsticks?|drummers?|snares?|cymbals?|bass guitars?|bassists?|keyboards?|pianos?|accordions?|violins?|fiddles?|cellos?|saxophones?|trumpets?|harmonicas?|tambourines?|ukuleles?|banjos?|mandolins?|viol[ãa]o|guitarra|bateria|sanfona|microfone)\b/i
export const mentionsBandGear = (text: string) => BAND_GEAR.test(text)

/**
 * B-roll de show, DVD, estúdio ou acústico: o lugar e a luz do próprio show, sem gente.
 * Antes disso o B-roll só podia filmar o mundo fora da apresentação, o que num concerto
 * não existe — e o texto pedia objetos soltos ("cadeira", "bota") que não têm nada a ver.
 */
export function brollRepertoire(presentation: PreviewPresentation | undefined): string {
  if (isFree(presentation)) {
    return 'o mundo deste clipe: os lugares da ideia em escala de cinema, a natureza, a arquitetura, os objetos e os acontecimentos que o verso pede'
  }
  if (tellsStory(presentation)) {
    return 'o mundo da letra, fora da apresentação: lugares, objetos e natureza que o verso cita, ancorados na foto de cenário do lugar principal'
  }
  const places: Partial<Record<PreviewPresentation, string>> = {
    show: 'o lugar do show e a luz dele: a fachada e a portaria com luz vazando, o teto e a estrutura do galpão, o rig de luz e os fachos atravessando a fumaça, o fundo do palco, o piso riscado de praticáveis, a cortina, os cabos no chão, cases de turnê empilhados, as marcas de fita no piso do palco',
    dvd: 'o lugar do show e a luz dele: a fachada e a marquise, o teto e a estrutura do teatro, o rig de luz e os fachos atravessando a fumaça, o fundo do palco desenhado para esta gravação, o piso de praticáveis, a cortina, cabos, cases de turnê e as marcas de fita no chão',
    studio: 'a sala real desta sessão: os painéis acústicos da parede, a janela da cabine, o chão de madeira, os cabos no chão, a luz do abajur e a sombra que ela desenha, o vidro fosco, o relógio da parede',
    acoustic: 'a sala real desta sessão: madeira, painéis acústicos, a janela, o chão, a luz natural que entra e a sombra que ela muda enquanto a música anda',
    solo: 'o lugar marcante escolhido para este clipe: arquitetura, materiais, a luz real da hora e o que o tempo fez ali',
  }
  const place = places[presentation ?? 'show'] ?? places.show!
  return `${place} — nunca um objeto solto (cadeira, bota, carta, xícara) e nunca outra locação`
}

/** Última barreira do B-roll, no envio da imagem: o lugar e a luz do show ficam, gente e equipamento não. */
export function brollLockPrompt(presentation: PreviewPresentation | undefined): string {
  if (tellsStory(presentation)) return ''
  return '\nB-ROLL LOCK: this is a cutaway of THIS show\'s own place and its light, not of the performers. The singer and the musicians are not in this frame: no faces, no people, no hands, no body parts, no silhouettes. No musical instruments, no microphones, no amplifiers and no mixing desk. The place itself is the subject: its architecture, ceiling, doors, marquee, backdrop, stage floor, risers, cables, tour cases, the lighting rig and the beams crossing the haze, exactly as they appear in the attached set photo and its real time of day, light, color and materials. Never invent another location, and never place an object that is not in that photo.'
}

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
