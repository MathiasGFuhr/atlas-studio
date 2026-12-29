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
const STAGE_MOVING = /Camera: [^.]*\b(?:slider|crane|Steadicam|handheld)\b[^.]*same distance/
const SINGER_MOVING = /Camera: [^.]*\b(?:dolly-in|dolly-out|slider|crane|Steadicam|handheld)\b/
const BAND_MOVING = /Camera: [^.]*\b(?:dolly-in|dolly-out|push-in|pull-back|crane|Steadicam|handheld|slider|tilt)\b/
const ORBITAL = /\barc\b|orbit|circl|around the singer|turning gently behind|gliding behind in soft parallax/i

describe('texto que vai para o ComfyUI', () => {
  it('palco + luzes: a batida vem primeiro e nada manda manter a luz', () => {
    const text = prompt(of((s) => !!s.draft.stageLights), 'Extreme wide shot from the back of the crowd, tiny glowing stage', 'Camera locked on a tripod')
    expect(text).toMatch(/^The stage lights play in time with the music/)
    expect(text).toContain('about 100 pulses per minute')
    expect(count(text, 'The stage lights play in time')).toBe(1)
    expect(text).not.toMatch(/(same|preserve)[^.]*\b(light|lighting)\b/i)
    expect(text).toMatch(/only the brightness and sweep of the stage lights change/i)
    expect(text).not.toMatch(STILL)
    expect(text).toMatch(STAGE_MOVING)
  })
  it('cantor: o quadro da imagem vem primeiro e a ação aparece uma vez só', () => {
    const text = prompt(of((s) => s.draft.track === 'singer'), 'Tight 85mm portrait, eyes closed on the high note', 'Slow dolly-in')
    expect(text).toMatch(/^One continuous cinema take[\s\S]*VOCAL PERFORMANCE PRIORITY/)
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
    expect(out).toMatch(SINGER_MOVING)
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

describe('o cantor mantém escala controlada sem corte para close extremo na boca', () => {
  // Bloqueia palavras de corte para close/lente/microfone; dolly-in e dolly-out controlados são permitidos na linha Camera:.
  const EXTREME_CLOSE = /close-?ups?|portrait|\d+ ?mm|grille|large|crash[- ]?zoom|\blens\b|pull focus/i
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
  it.each(REAL)('"%s" não vira close extremo na boca', (camera, action) => {
    const text = scene(camera, action)
    expect(text).not.toMatch(EXTREME_CLOSE)
    expect(text).toContain('full head, face and shoulders comfortably framed')
    expect(text).not.toMatch(STILL)
    expect(text).toMatch(SINGER_MOVING)
  })
  it('guarda o gesto e o olhar da cena', () => {
    const text = scene('Slow dolly-in', 'A 65 mm chest-up frame catches STONEHOUND singing. He lets one shoulder settle and turns an open palm inward. His eyes rest on the front row, away from the lens.')
    expect(text).toContain('He lets one shoulder settle')
    expect(text).toContain('His eyes rest on the front row.')
  })
  it('não sobra nome solto nem a câmera repetida como ação, mas resgata o gesto do cantor', () => {
    const withGesture = scene('Lift gently to eye level as the palm turns in', 'STONEHOUND, face and mouth large and clearly visible at the exact microphone')
    expect(withGesture).not.toContain('STONEHOUND')
    expect(withGesture).not.toContain('Lift gently')
    expect(withGesture).toContain('Action: The palm turns in.')
    const noGesture = scene('Lift gently to eye level', 'STONEHOUND, face and mouth large and clearly visible at the exact microphone')
    expect(noGesture).not.toContain('STONEHOUND')
    expect(noGesture).not.toContain('Lift gently')
    expect(noGesture).not.toContain('Action:')
  })
  it('preserva atuação física mesmo quando a frase cita microfone ou borda do quadro', () => {
    const text = scene(
      'Slow lateral drift maintaining equal distance from Yrsa as her shoulder settles into the questions',
      'Three-quarter 75mm chest-up close-up. Yrsa answers at the matte graphite handheld microphone on its straight stand, dropping one free hand calmly down out of frame between phrases as she leans slightly forward on the dry questions, eyes steady in neutral light.',
    )
    expect(text).toContain('Her shoulder settles into the questions.')
    expect(text).toContain('dropping one free hand calmly down')
    expect(text).toContain('leans slightly forward')
    expect(text).not.toMatch(EXTREME_CLOSE)
  })
  it('movimento do cantor evita órbita/arco e entrega dolly-in/out controlados, grua, handheld, Steadicam e slider reto', () => {
    expect(scene('Slow dolly-in', '')).toMatch(/Camera: [^.]*controlled dolly-in[^.]*comfortably framed/)
    expect(scene('Measured pull-back opening with the chorus', '')).toMatch(/Camera: [^.]*measured dolly-out/)
    expect(scene('Subtle lateral slide', '')).toMatch(/Camera: [^.]*straight slider track/)
    expect(scene('Short arc around the performer', '')).not.toMatch(ORBITAL)
    expect(scene('Short arc around the performer', '')).toMatch(SINGER_MOVING)
    expect(scene('Orbit slowly around the vocalist', '')).not.toMatch(ORBITAL)
    expect(scene('Rise a few centimeters to his eye line as his chin lifts', '')).toMatch(/Camera: [^.]*vertical crane rise/)
    expect(scene('Slow crane descent settling softly at eye level', '')).toMatch(/Camera: [^.]*vertical crane descent/)
    expect(scene('Living handheld with a clear rhythmic pulse', '')).toMatch(/Camera: [^.]*handheld/)
    expect(scene('Controlled shoulder-rig sway riding the beat', '')).toMatch(/Camera: [^.]*shoulder-mounted handheld/)
  })
  it('sem movimento gravado, dolly-in escrito no texto vira aproximação controlada e guarda a atuação', () => {
    const text = scene('', '', { videoPrompt: 'Slow dolly-in on the face. He closes his eyes.', motion: [] })
    expect(text).not.toMatch(EXTREME_CLOSE)
    expect(text).toMatch(/Camera: [^.]*controlled dolly-in/)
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
  it.each(['Subtle rack focus', 'Keep the camera fixed at pedal height as the linkage travels forward and the spring brings it back', 'Lock the camera on the impact point through the strike, rebound and first oscillations of the rim', 'Camera locked on a tripod', 'Short tracking move bridging the vocal transition'])('banda: "%s" ganha movimento variado', (camera) => {
    const text = build('band', camera)
    expect(text).not.toMatch(STILL)
    expect(text).not.toMatch(/impact point|pedal height|bridging the vocal transition/)
    expect(text).toMatch(BAND_MOVING)
  })
  it('banda com "Steady short arc" preserva o movimento sem confundir com câmera parada', () => {
    const text = build('band', 'Steady short arc leftward at waist height as Liv draws a long, sustained bow stroke')
    expect(text).toContain('Steady short arc leftward at waist height')
  })
  it('banda com sliders seguidos em projeto antigo diversifica a câmera mantendo o gesto', () => {
    const base = of((s) => s.draft.track === 'band').draft
    const scenes = Array.from({ length: 6 }, (_, i) => ({
      ...base,
      id: `band-${i}`,
      start: i * 5,
      end: i * 5 + 3.3,
      engine: 'comfy' as const,
      videoPrompt: `Slow lateral slider glide leftward as the musician shifts into phrase ${i + 1}.`,
      motion: [{ start: 0, end: 3.3, camera: `Slow lateral slider glide leftward as the musician shifts into phrase ${i + 1}`, action: 'Hands on the fretboard under amber light.' }],
    })) as unknown as PreviewScene[]
    const proj = { ...project, scenes } as PreviewProject
    const outputs = scenes.map((s) => buildPreviewVideoPrompt(proj, s, 'ltx-2.3-hq-a'))
    const cameras = outputs.map((o) => o.match(/Camera: [^.]*/)![0])
    expect(new Set(cameras).size).toBeGreaterThanOrEqual(4)
    outputs.forEach((o, i) => expect(o).toContain(`shifts into phrase ${i + 1}`))
  })
  it('instrumentos nórdicos/folk não viram baixo elétrico por conter "baixo" no texto', () => {
    let k = 0
    const folkLayout = defaultStage(() => `f${++k}`, ['Yrsa'], [
      { name: 'Liv', instrument: 'Tagelharpa nórdica de madeira escura com arco' },
      { name: 'Harald', instrument: 'Lira nórdica artesanal de madeira escura' },
      { name: 'Eirik', instrument: 'Tambor de moldura nórdico e baqueta acolchoada' },
    ])
    addDetailCameras(folkLayout, false)
    const folkProject = { ...project, layouts: [folkLayout], layoutId: folkLayout.id } as unknown as PreviewProject
    const bandBase = of((s) => s.draft.track === 'band').draft
    const check = (who: string) => buildPreviewVideoPrompt(folkProject, {
      ...bandBase, id: who, layoutId: folkLayout.id, cameraId: folkLayout.cameras[0]!.id,
      title: `Cena de ${who}`, imagePrompt: `Ângulo baixo para ${who} tocando no palco`, videoPrompt: 'Slow crane lift', motion: [{ start: 0, end: 3, camera: 'Slow crane lift', action: `${who} plays steadily` }],
    } as unknown as PreviewScene, 'ltx-2.3-hq-a')
    expect(check('Liv')).toMatch(/^VIOLIN INSTRUMENTAL PRIORITY \(bowed Nordic lyre\)/)
    expect(check('Harald')).toMatch(/^INSTRUMENTAL PERFORMANCE PRIORITY \(Nordic lyre\)/)
    expect(check('Harald')).toContain('pluck individual strings')
    expect(check('Eirik')).toMatch(/^INSTRUMENTAL PERFORMANCE PRIORITY \(frame drum\)/)
    expect(check('Eirik')).not.toContain('kick pedal')
  })
  it.each(['Hold the elevated frame with the stage and the rise of the track fully in view', 'Hold the crane fixed at its elevated mark for the full shot', 'Keep the distant low camera fixed on the entire wall and deck'])('palco de longe: "%s" ganha movimento', (camera) => {
    const base = of((s) => !!s.draft.stageLights).draft
    const text = buildPreviewVideoPrompt(project, { ...base, id: 's', videoPrompt: `${camera}.`, motion: [{ start: 0, end: base.end - base.start, camera, action: '' }] } as unknown as PreviewScene, 'ltx-2.3-hq-a')
    expect(text).not.toMatch(STILL)
    expect(text).toMatch(STAGE_MOVING)
  })
  it('movimento que a banda já tem continua como foi escrito', () => {
    const text = build('band', 'Slide a few centimeters past his shoulder to reveal the pick, then hold across the sustained passage')
    expect(text).toContain('Slide a few centimeters past his shoulder')
    expect(text).not.toMatch(BAND_MOVING)
  })
  it('frase que segura o ângulo mas já tem movimento fica inteira', () => {
    for (const camera of ['Hold one continuous photorealistic 65mm concert shot, with a restrained straight push-in', 'Hold the three-quarter angle and ease forward a few centimeters at chest height', 'Hold one steady three-quarter shot for the full riff with slight natural camera drift']) {
      const text = build('band', camera)
      expect(text).toContain(camera)
      expect(text).not.toMatch(STAGE_MOVING)
    }
  })
  it('o gesto escrito junto com a câmera parada continua na cena', () => {
    const text = build('band', 'Keep the camera fixed as the stick lands and leaves the cymbal edge trembling')
    expect(text).toContain('The stick lands and leaves the cymbal edge trembling.')
    expect(build('band', '', { motion: [{ start: 1, end: 2, camera: 'Hold the frame as the stick lands', action: '' }] })).toMatch(/Camera: a slow [^;]+; The stick lands\./)
    expect(text).toMatch(BAND_MOVING)
    expect(build('band', "Hold the frame and let Marcus's eyes drop to the fretboard")).toContain("Let Marcus's eyes drop to the fretboard.")
    expect(build('band', 'Slow slide', { videoPrompt: 'Hold the camera low. Let the pick lift clear and the strings settle in the locked frame.' })).toContain('Let the pick lift clear')
  })
  it('cenas diferentes ganham movimentos diferentes (sem órbita no cantor), e a mesma cena sempre o mesmo', () => {
    const move = (id: string) => build('singer', 'Gentle camera hold', { id }).match(/Camera: [^.]*/)![0]
    const moves = Array.from({ length: 24 }, (_, i) => move(`cena-${i}`))
    expect(new Set(moves).size).toBeGreaterThan(4)
    expect(move('cena-3')).toBe(moves[3])
    for (const m of moves) expect(m).not.toMatch(ORBITAL)
  })
  it('cenas vizinhas do cantor nunca repetem o mesmo movimento e nunca orbitam', () => {
    const base = of((s) => s.draft.track === 'singer').draft
    const scenes = Array.from({ length: 12 }, (_, i) => ({
      ...base, id: `sg-${i}`, start: i * 6, end: i * 6 + 5,
      videoPrompt: 'Slow arc around the performer.',
      motion: [{ start: 0, end: 5, camera: 'Slow arc around the performer as he tilts his chin', action: '' }],
    })) as unknown as PreviewScene[]
    const proj = { ...project, scenes } as PreviewProject
    const cameras = scenes.map((s) => buildPreviewVideoPrompt(proj, s, 'ltx-2.3-hq-a').match(/Camera: [^.]*/)![0])
    cameras.forEach((cam, i) => {
      expect(cam).not.toMatch(ORBITAL)
      if (i > 0) expect(cam).not.toBe(cameras[i - 1])
    })
    expect(new Set(cameras).size).toBeGreaterThanOrEqual(5)
  })
  it('o ritmo do pedido chega à câmera', () => {
    expect(build('singer', 'Energetic handheld camera with the beat')).toMatch(/Camera: an intimate, confident/)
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

describe('figurino antigo em motion ou videoPrompt nunca vaza para o LipSync nem para vídeos Flow', () => {
  it('remove roupa antiga e ficha de identidade no ComfyUI do cantor mantendo a atuação e a luz', () => {
    const base = of((s) => s.draft.track === 'singer').draft
    const out = buildPreviewVideoPrompt(
      project,
      {
        ...base,
        id: 'cena-17',
        imagePrompt: 'Match STONEHOUND appearance to the attached burgundy Look sheet.',
        videoPrompt: 'Very slow dolly-in. Preserve the exact position, identity and appearance in the frame.',
        motion: [
          {
            start: 0,
            end: base.end - base.start,
            camera: 'Very slow dolly-in',
            action:
              'The pale banked wooden track picks up a steady violet wash farther back. Catch him mid-word. Preserve his mature facial features, thick mustache, two gray forelocks, and natural skin texture. He wears the approved lime-green ribbed silk pullover with its short stand collar and small white ceramic brooch. Soft bounced white side light keeps his eyes clear.',
          },
        ],
      } as unknown as PreviewScene,
      'ltx-2.3-hq-a',
    )
    expect(out).not.toMatch(/lime-green|pullover|brooch|mustache|forelocks|skin texture|stand collar/i)
    expect(out).toContain('Catch him mid-word.')
    expect(out).toContain('Soft bounced white side light keeps his eyes clear.')
    expect(out).toContain('exact same face, hair and clothes as the opening frame')
  })

  it('remove roupa antiga no ComfyUI da banda preservando instrumento, alça e luz', () => {
    const base = of((s) => s.draft.track === 'band').draft
    const out = buildPreviewVideoPrompt(
      project,
      {
        ...base,
        id: 'cena-1-band',
        title: 'A primeira palhetada de Leo',
        videoPrompt: 'Gentle drift with natural movement of air and light.',
        motion: [
          {
            start: 0,
            end: base.end - base.start,
            camera: 'Gentle drift with natural movement of air and light',
            action:
              'Leo is already striking the strings of his tobacco sunburst Les Paul with a brown leather strap. Match his face, hair, and build to the official band reference. He wears the violet high-collar quarter-zip sweatshirt. Lime-green light traces the bridge.',
          },
        ],
      } as unknown as PreviewScene,
      'ltx-2.3-hq-a',
    )
    expect(out).not.toMatch(/sweatshirt|quarter-zip|official band reference|high-collar/i)
    expect(out).toContain('tobacco sunburst Les Paul with a brown leather strap')
    expect(out).toContain('Lime-green light traces the bridge.')
  })

  it('remove roupa antiga em cena Flow com referência de cantor, mas preserva objetos em B-roll vazio', () => {
    const projWithRefs = {
      ...project,
      references: [{ id: 'ref-singer', name: 'Look', role: 'singer', path: 'x.jpg', url: 'atlas-media://x' }],
    } as unknown as PreviewProject
    const livingScene = {
      ...of((s) => s.draft.track === 'broll').draft,
      id: 'living-1',
      engine: 'flow' as const,
      referenceIds: ['ref-singer'],
      videoPrompt: 'Slow Steadicam follow.',
      motion: [
        {
          start: 0,
          end: 4,
          camera: 'Slow Steadicam follow',
          action: 'He walks past the window. He wears the approved lime-green ribbed silk pullover with a white ceramic brooch.',
        },
      ],
    } as unknown as PreviewScene
    const livingPrompt = buildPreviewVideoPrompt(projWithRefs, livingScene)
    expect(livingPrompt).not.toMatch(/lime-green|pullover|brooch/i)
    expect(livingPrompt).toContain('He walks past the window.')

    const emptyBroll = {
      ...livingScene,
      id: 'empty-broll',
      referenceIds: [],
      motion: [{ start: 0, end: 4, camera: 'Slow drift', action: 'Dusty leather boots standing beside an old wooden porch door.' }],
    } as unknown as PreviewScene
    expect(buildPreviewVideoPrompt(projWithRefs, emptyBroll)).toContain('Dusty leather boots')
  })
})
