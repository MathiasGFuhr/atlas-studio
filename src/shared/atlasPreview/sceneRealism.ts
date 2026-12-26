import type { PreviewAutomaticConfig } from './contracts'

/** Vai no envio de toda imagem, de qualquer faixa, escrita pela IA, pelo Chat ou à mão. */
export const REALISM_PROMPT = '\nREALISM: this is a real photograph taken on location with a real cinema camera and lens. Real materials with wear and small imperfections, natural skin with pores and texture, correct anatomy and hands, true physical scale, believable weight and gravity. Light comes only from sources that exist in the place, with natural contrast, exposure and color. Nothing that could not physically happen in front of a camera. No CGI, 3D render, illustration, painting, plastic or airbrushed skin, neon glow without a source, floating objects, surreal scale, fantasy elements or glossy stock-photo look.'

/** O mesmo para o movimento do vídeo. */
export const REALISM_MOTION = 'Real camera footage: natural speed, weight and physics; faces, hands, instruments and objects keep their shape for the whole shot. No morphing, no warping, nothing appearing or disappearing.'

/** Só o videoclipe com história pode citar banda e cantor no B-roll; show, estúdio e acústico não. */
export const brollMayShowPerformance = (presentation: PreviewAutomaticConfig['presentation'] | undefined) => presentation === 'clip'

const BAND_THINGS = /\b(guitars?|guitarists?|drums?|drum ?kits?|drumsticks?|drummers?|snares?|cymbals?|bass guitars?|double bass|bassists?|keyboards?|pianos?|accordions?|violins?|fiddles?|cellos?|saxophones?|trumpets?|harmonicas?|tambourines?|ukuleles?|banjos?|mandolins?|musical instruments?|instruments?|microphones?|mics?|mic stands?|amplifiers?|amps?|stage monitors?|mixing (?:console|desk)s?|soundboards?|band|bandmates?|musicians?|singers?|vocalists?|performers?|stages?|backstage|spotlights?|light beams?|beams? of light|viol[ãa]o|guitarra|bateria|sanfona|microfone|palco|banda|cantora?)\b/i
/** Pessoas, instrumentos e equipamento do show pertencem às faixas Banda e LipSync, nunca ao B-roll. */
export const mentionsPerformance = (text: string) => BAND_THINGS.test(text)

/** Última barreira do B-roll, no envio da imagem. */
export const BROLL_PROMPT = '\nB-ROLL LOCK: this is a cutaway of the real world around the song, not of the performance. The band and the singer are not here: no singer, no musicians, no body parts of them, no musical instruments, no microphones, no amplifiers, no stage equipment and no stage view. If the attached set photo shows any of these, ignore them completely: use that photo only for time of day, light, color and materials.'
