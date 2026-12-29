import { describe, expect, it } from 'vitest'
import { addDetailCameras, automaticScenes, directAutomaticScene, type AutomaticScene } from '../../main/services/atlasPreview/automaticDirection'
import type { FlowMusicPlan } from '../flowMusic'
import type { PreviewAutomaticConfig, PreviewProject, PreviewScene } from './contracts'
import { hasPortuguese } from './promptLanguage'
import { defaultStage } from './stageGeometry'
import { buildPreviewVideoPrompt } from './videoProduction'

const BAND = [['Bia', 'Bateria'], ['Rui', 'Contrabaixo'], ['Ana', 'Sanfona'], ['Leo', 'Guitarra'], ['Zé', 'Violão'], ['Gil', 'Teclado'], ['Iva', 'Violino'], ['Nil', 'Trompete'], ['Edu', 'Viola caipira']].map(([name, instrument]) => ({ name, instrument }))
let n = 0
const layout = defaultStage(() => `c${++n}`, ['Marcos'], BAND)
addDetailCameras(layout, true)
const config: PreviewAutomaticConfig = { formation: 'solo', secondaryChannelId: null, withBand: true, presentation: 'show', audience: true, brief: '', engine: 'flow' }
const parts = ['Intro', 'Intro', 'Verso', 'Verso', 'Refrão', 'Refrão', 'Verso', 'Verso', 'Refrão', 'Refrão', 'Solo']
const sung = (s: string) => s === 'Verso' || s === 'Refrão'
const captions = parts.flatMap((s, i) => (sung(s) ? [{ start: i * 7 + 0.3, end: i * 7 + 6.7, text: 'Na estrada de terra' }] : []))
const project = { id: 'pv', duration: parts.length * 7, captions, layouts: [layout], layoutId: layout.id } as unknown as PreviewProject
const plan = {
  durationSec: project.duration, bpm: 100, captions,
  cuts: parts.map((s, i) => ({ sceneNumber: i + 1, editStartSec: i * 7, editEndSec: i * 7 + 7, intervalClass: sung(s) ? 'lead_vocal' : 'instrumental', requiresLipSync: sung(s), section: s, label: s, editorialLyricExcerpt: '' })),
} as unknown as FlowMusicPlan
const all = automaticScenes(project, plan, config, layout)
const prompt = (scene: AutomaticScene, shot: string, motion: string, musician = '') =>
  buildPreviewVideoPrompt(project, { ...directAutomaticScene(scene, { track: scene.draft.track, title: 'Cena', shot, motion, musician }, config, layout).draft, id: 's' } as unknown as PreviewScene, 'ltx-2.3-hq-a')
const count = (text: string, part: string) => text.split(part).length - 1
const of = (test: (s: AutomaticScene) => boolean) => all.find(test)!
/** A câmera nunca fica parada: pedido do usuário em 28/12/2026. */
const STILL = /tripod|camera locked|lock the camera|locked on|\bstatic\b|\bfixed\b|camera hold|\bhold (?:the|still)\b|rack focus/i
const MOVING = /Camera: [^.]*\b(?:slider|arc|crane|Steadicam|handheld)\b[^.]*same distance/

describe('texto que vai para o ComfyUI', () => {
  it('palco + luzes: a batida vem primeiro e nada manda manter a luz', () => {
    const text = prompt(of((s) => !!s.draft.stageLights), 'Extreme wide shot from the back of the crowd, tiny glowing stage', 'Camera locked on a tripod')
    expect(text).toMatch(/^The stage lights play in time with the music/)
    expect(text).toContain('about 100 pulses per minute')
    expect(count(text, 'The stage lights play in time')).toBe(1)
    expect(text).not.toMatch(/(same|preserve)[^.]*\b(light|lighting)\b/i)
    expect(text).toMatch(/only the brightness and sweep of the stage lights change/i)
    expect(text).not.toMatch(STILL)
    expect(text).toMatch(MOVING)
  })
  it('cantor: o quadro da imagem vem primeiro e a ação aparece uma vez só', () => {
    const text = prompt(of((s) => s.draft.track === 'singer'), 'Tight 85mm portrait, eyes closed on the high note', 'Slow dolly-in')
    expect(text).toMatch(/^One continuous take[\s\S]*VOCAL PERFORMANCE PRIORITY/)
    expect(count(text, 'yes closed on the high note')).toBe(1)
    expect(text).not.toMatch(/LTX-2\.3/)
    expect(text).toContain('Prioritize audible voice in')
    expect(text.length).toBeLessThan(2200)
  })
  it('o instrumento é o do músico no palco, mesmo com palavras de outro na cena', () => {
    const band = of((s) => s.draft.track === 'band')
    const by = (name: string) => prompt(band, 'Three-quarter 65mm shot, hands strumming the guitar hard under warm light', 'Slow push-in', name)
    for (const [name, start] of [['Bia', 'DRUMS'], ['Rui', 'BASS'], ['Leo', 'ELECTRIC GUITAR'], ['Zé', 'ACOUSTIC GUITAR'], ['Iva', 'VIOLIN']]) expect(by(name).startsWith(start)).toBe(true)
    expect(by('Ana')).toMatch(/\(accordion\)[\s\S]*bellows open and close/)
    expect(by('Gil')).toMatch(/\(stage keyboard\)[\s\S]*on the keys/)
    expect(by('Edu')).toContain('ten-string acoustic guitar')
    expect(by('Nil')).toMatch(/\(trumpet\)[\s\S]*sealed on the mouthpiece/)
    expect(by('Nil')).not.toContain('mouth closed')
  })
  it('plateia: o canto vem primeiro e não sobra ordem de cena sem canto', () => {
    const text = prompt(of((s) => !!s.draft.singing), 'Medium-close shot inside the crowd, four friends arm in arm', 'Gentle handheld sway')
    expect(text).toMatch(/^The audience members already in the frame sing along/)
    expect(text).not.toMatch(/non-vocal|Starting camera/i)
  })
})

describe('sempre em inglês no ComfyUI', () => {
  const PT = /[ãõçáéíóúâêô]|\b(câmera|cantor|violão|bateria|sanfona|devagar|rosto|refrão|cena|olhos|palco)\b/i
  const base = (over: Partial<PreviewScene>) => ({ ...of((s) => s.draft.track === 'singer').draft, id: 's', ...over }) as unknown as PreviewScene
  const text = (over: Partial<PreviewScene>) => buildPreviewVideoPrompt(project, base(over), 'ltx-2.3-hq-a')
  it('texto, movimento e título em português não chegam ao LipSync', () => {
    const out = text({ title: 'Cena do refrão', videoPrompt: 'Câmera se aproxima devagar do rosto. Slow dolly-in on the face.', imagePrompt: 'Cantor de olhos fechados no palco', motion: [{ start: 0, end: 2, camera: 'Zoom lento', action: 'O cantor abre os braços' }] })
    expect(out).toContain('Camera: ')
    expect(out).not.toMatch(PT)
    expect(out).not.toContain('Zoom lento')
  })
  it('cena só com descrição em português recebe um movimento seguro em inglês', () => {
    const out = text({ title: 'Cena do refrão', videoPrompt: '', imagePrompt: 'Cantor de olhos fechados no palco', motion: [] })
    expect(out).toMatch(MOVING)
    expect(out).not.toMatch(PT)
  })
  it('nome com acento não derruba a frase inglesa, e o instrumento sai em inglês', () => {
    const out = prompt(of((s) => s.draft.track === 'band'), 'Tight 85mm shot of the hands under warm light', 'Slow push-in', 'Zé')
    expect(out).toContain('Focused strictly on Zé (acoustic guitar)')
    expect(out).not.toMatch(/Violão/)
  })
  it('reconhece português e deixa inglês em paz', () => {
    for (const pt of ['Câmera parada', 'Zoom lento no rosto', 'luz quente', 'Baterista de lado', 'O cantor sorri']) expect(hasPortuguese(pt)).toBe(true)
    for (const en of ['Slow dolly-in', 'Camera locked on a tripod', 'Rack focus', 'Zé smiles at the crowd; a door opens', 'No camera move, as a leaf falls']) expect(hasPortuguese(en, ['Zé · Violão'])).toBe(false)
  })
})

describe('o cantor fica do tamanho que está na imagem aprovada', () => {
  // Textos reais de cenas que saíram com zoom na boca, outro lugar ou outro rosto (28/12/2026).
  const CLOSER = /close-?ups?|portrait|\d+ ?mm|grille|large|push|dolly|zoom|closer|inward|\blens\b|pull focus/i
  const scene = (camera: string, action: string, over: Partial<PreviewScene> = {}) => {
    const base = of((s) => s.draft.track === 'singer').draft
    return buildPreviewVideoPrompt(project, { ...base, id: 's', videoPrompt: `${camera}. Preserve the exact position, identity and appearance in the frame.`, motion: [{ start: 0, end: base.end - base.start, camera, action }], ...over } as unknown as PreviewScene, 'ltx-2.3-hq-a')
  }
  const REAL: [string, string][] = [
    ['Gentle camera hold', 'Expressive three-quarter 75mm close portrait of Artur Dornelles, face and mouth large and clearly visible at their exact microphone'],
    ['Dolly in a few centimeters during the phrase, keeping his lips and the edge of the microphone sharp as his head settles', 'A 75 mm close-up holds STONEHOUND. He opens one palm at jacket height.'],
    ['Hold the camera in place and pull focus gently from the rim of the grille to his face as his eyes lift', "A 75 mm close-up from a slightly higher front angle sets the microphone grille low at the edge of the frame, clear of STONEHOUND's mouth. A green curtain fold sits behind his cheek in the cream spill."],
    ['Push in along the microphone line', 'STONEHOUND, face and mouth large and clearly visible at the exact microphone.'],
    ['Ease forward a few centimeters with restrained handheld movement', 'His shoulders settle.'],
    ['Slow dolly-in', ''],
  ]
  it.each(REAL)('"%s" não vira close', (camera, action) => {
    const text = scene(camera, action)
    expect(text).not.toMatch(CLOSER)
    expect(text).toContain('the same size in the picture')
    expect(text).not.toMatch(STILL)
    expect(text).toMatch(MOVING)
  })
  it('guarda o gesto e o olhar da cena', () => {
    const text = scene('Slow dolly-in', 'A 65 mm chest-up frame catches STONEHOUND singing. He lets one shoulder settle and turns an open palm inward. His eyes rest on the front row, away from the lens.')
    expect(text).toContain('He lets one shoulder settle')
    expect(text).toContain('His eyes rest on the front row.')
  })
  it('não sobra nome solto nem a câmera repetida como ação', () => {
    const text = scene('Lift gently to eye level as the palm turns in', 'STONEHOUND, face and mouth large and clearly visible at the exact microphone')
    expect(text).not.toContain('STONEHOUND')
    expect(text).not.toContain('Lift gently')
    expect(text).not.toContain('Action:')
  })
  it('movimento de lado e de altura continua, sempre à mesma distância', () => {
    expect(scene('Subtle lateral slide', '')).toMatch(/Camera: [^.]*slider[^.]*same distance/)
    expect(scene('Short arc around the performer', '')).toMatch(/Camera: [^.]*arc[^.]*same distance/)
    expect(scene('Rise a few centimeters to his eye line as his chin lifts', '')).toMatch(/Camera: [^.]*crane[^.]*same distance/)
    expect(scene('Living handheld with a clear rhythmic pulse', '')).toMatch(/Camera: [^.]*handheld[^.]*same distance/)
  })
  it('sem movimento gravado, a câmera escrita no texto também não aproxima', () => {
    const text = scene('', '', { videoPrompt: 'Slow dolly-in on the face. He closes his eyes.', motion: [] })
    expect(text).not.toMatch(CLOSER)
    expect(text).toContain('He closes his eyes.')
  })
})

describe('nenhuma frase negativa vai para o ComfyUI', () => {
  const NEGATIVE = /\b(no|not|never|without|none|nothing|nobody|avoid|don't|doesn't|isn't|excluding|cannot)\b/i
  it('em todas as cenas do ComfyUI', () => {
    const sent = all.map((s) => prompt(s, 'Medium view of the performance, never looking at the lens, no smoke', 'Gentle hold, without shaking', s.draft.track === 'band' ? 'Bia' : ''))
      .concat(BAND.map(({ name }) => prompt(of((s) => s.draft.track === 'band'), 'Hands on the instrument, no singer', 'Slow slide', name)))
    const comfy = sent.filter((text) => /provided audio|supplied audio|audio rhythm/.test(text))
    expect(comfy.length).toBeGreaterThan(12)
    for (const text of comfy) expect(text).not.toMatch(NEGATIVE)
  })
})

describe('a câmera se move como numa filmagem profissional, nunca parada', () => {
  const build = (track: string, camera: string, over: Partial<PreviewScene> = {}) => {
    const base = of((s) => s.draft.track === track).draft
    return buildPreviewVideoPrompt(project, { ...base, id: 's', engine: 'comfy', videoPrompt: `${camera}.`, motion: [{ start: 0, end: base.end - base.start, camera, action: '' }], ...over } as unknown as PreviewScene, 'ltx-2.3-hq-a')
  }
  // Textos reais dos projetos do usuário.
  it.each(['Subtle rack focus', 'Keep the camera fixed at pedal height as the linkage travels forward and the spring brings it back', 'Lock the camera on the impact point through the strike, rebound and first oscillations of the rim', 'Camera locked on a tripod'])('banda: "%s" ganha movimento', (camera) => {
    const text = build('band', camera)
    expect(text).not.toMatch(STILL)
    expect(text).not.toMatch(/impact point|pedal height/)
    expect(text).toMatch(MOVING)
  })
  it.each(['Hold the elevated frame with the stage and the rise of the track fully in view', 'Hold the crane fixed at its elevated mark for the full shot', 'Keep the distant low camera fixed on the entire wall and deck'])('palco de longe: "%s" ganha movimento', (camera) => {
    const base = of((s) => !!s.draft.stageLights).draft
    const text = buildPreviewVideoPrompt(project, { ...base, id: 's', videoPrompt: `${camera}.`, motion: [{ start: 0, end: base.end - base.start, camera, action: '' }] } as unknown as PreviewScene, 'ltx-2.3-hq-a')
    expect(text).not.toMatch(STILL)
    expect(text).toMatch(MOVING)
  })
  it('movimento que a banda já tem continua como foi escrito', () => {
    const text = build('band', 'Slide a few centimeters past his shoulder to reveal the pick, then hold across the sustained passage')
    expect(text).toContain('Slide a few centimeters past his shoulder')
    expect(text).not.toMatch(MOVING)
  })
  it('frase que segura o ângulo mas já tem movimento fica inteira', () => {
    for (const camera of ['Hold one continuous photorealistic 65mm concert shot, with a restrained straight push-in', 'Hold the three-quarter angle and ease forward a few centimeters at chest height', 'Hold one steady three-quarter shot for the full riff with slight natural camera drift']) {
      const text = build('band', camera)
      expect(text).toContain(camera)
      expect(text).not.toMatch(MOVING)
    }
  })
  it('o gesto escrito junto com a câmera parada continua na cena', () => {
    const text = build('band', 'Keep the camera fixed as the stick lands and leaves the cymbal edge trembling')
    expect(text).toContain('The stick lands and leaves the cymbal edge trembling.')
    expect(build('band', '', { motion: [{ start: 1, end: 2, camera: 'Hold the frame as the stick lands', action: '' }] })).toMatch(/distance from the musician; The stick lands\./)
    expect(text).toMatch(MOVING)
    expect(build('band', "Hold the frame and let Marcus's eyes drop to the fretboard")).toContain("Let Marcus's eyes drop to the fretboard.")
    expect(build('band', 'Slow slide', { videoPrompt: 'Hold the camera low. Let the pick lift clear and the strings settle in the locked frame.' })).toContain('Let the pick lift clear')
  })
  it('cenas diferentes ganham movimentos diferentes, e a mesma cena sempre o mesmo', () => {
    const move = (id: string) => build('singer', 'Gentle camera hold', { id }).match(/Camera: [^.]*/)![0]
    const moves = Array.from({ length: 24 }, (_, i) => move(`cena-${i}`))
    expect(new Set(moves).size).toBeGreaterThan(4)
    expect(move('cena-3')).toBe(moves[3])
  })
  it('o ritmo do pedido chega à câmera', () => {
    expect(build('singer', 'Energetic arc around the performer')).toMatch(/Camera: a confident/)
    expect(build('singer', 'Slow lateral drift')).toMatch(/Camera: a slow/)
  })
})

describe('vídeo dos ângulos novos', () => {
  it('diz o que se mexe em volta sem cobrir a boca, e os ângulos antigos não mudam', () => {
    const singer = of((s) => s.draft.track === 'singer')
    const at = (angle?: string) => buildPreviewVideoPrompt(project, { ...singer.draft, id: 's', angle } as unknown as PreviewScene, 'ltx-2.3-hq-a')
    expect(at('left')).toBe(at(undefined))
    expect(at('crowd')).toMatch(/raised hands and phones[^.]*below the singer's face/)
    expect(at('edge')).toMatch(/front row[^.]*below the singer's face/)
    expect(at('turned')).toMatch(/face turned to this side from the first second to the last/)
    expect(at('through')).toMatch(/foreground[^.]*clear of the face/)
  })
})
