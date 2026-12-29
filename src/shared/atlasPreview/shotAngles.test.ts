import { describe, expect, it } from 'vitest'
import { SceneDraftSchema, StageLayoutSchema, toSceneDraft, type PreviewScene } from './contracts'
import { lensMm } from './cameraRig'
import { cameraPrompt, detailCamera, freshAngle, HIDES_PARTNER, sceneAngle, sceneCamera, SHOT_ANGLES, SINGER_ANGLES, spreadAngles, type ShotAngle } from './shotAngles'
import { cameraFacesHouse, defaultStage, projectPoint, stageWithSecondSinger } from './stageGeometry'

let n = 0
const id = () => `i${++n}`
const stage = (duo = false) => {
  const base = defaultStage(id, ['Marcos'], [{ name: 'Zé', instrument: 'Violão' }, { name: 'Léo', instrument: 'Bateria' }, { name: 'Rui', instrument: 'Baixo' }])
  const l = duo ? stageWithSecondSinger(base, 'Livia', id) : base
  for (const e of l.entities.filter((x) => x.kind !== 'prop')) l.cameras.push({ id: id(), locked: false, photoRefId: null, ...detailCamera(e) })
  return l
}
const close = (l: ReturnType<typeof stage>, name: string) => l.cameras.find((c) => c.name.startsWith('Close · ' + name))!.id
const angles = Object.keys(SHOT_ANGLES) as ShotAngle[]

describe('ângulos de câmera das cenas', () => {
  it('cada ângulo do cantor é uma câmera diferente, na frente do palco, com o rosto no quadro', () => {
    const l = stage(), seen = new Set<string>()
    for (const angle of SINGER_ANGLES) {
      const c = sceneCamera(l, { track: 'singer', cameraId: close(l, 'Marcos'), angle })!
      seen.add(`${c.position.x}|${c.position.y}|${c.position.z}|${c.fov}`)
      const mouth = projectPoint({ x: 0, y: 0, z: 1.55 }, c)!
      expect([angle, mouth.x > 0.2 && mouth.x < 0.8 && mouth.y > 0.05 && mouth.y < 0.8]).toEqual([angle, true])
      expect(projectPoint({ x: 0, y: 0, z: 0.7 }, c)!.y).toBeGreaterThan(1)
      // De trás, com o rosto virado sobre o ombro, é o único que olha para a plateia.
      expect(cameraFacesHouse(c)).toBe(angle === 'turned')
    }
    expect(seen.size).toBe(SINGER_ANGLES.length)
  })
  it('a lente do guia é a mesma que o texto pede', () => {
    const l = stage()
    for (const angle of angles) {
      const c = sceneCamera(l, angle === 'detail' ? { track: 'band', cameraId: close(l, 'Zé'), angle } : { track: 'singer', cameraId: close(l, 'Marcos'), angle })!
      expect(SHOT_ANGLES[angle].shot).toContain(`${lensMm(c.fov)}mm`)
    }
  })
  it('esquerda e direita são lados opostos, e a foto de apoio é a do mesmo lado', () => {
    const l = stage(), at = (angle: ShotAngle) => sceneCamera(l, { track: 'singer', cameraId: close(l, 'Marcos'), angle })!.position.x
    expect(at('left')).toBeLessThan(-1)
    expect(at('right')).toBeGreaterThan(1)
    expect([SHOT_ANGLES.left.photo, SHOT_ANGLES.right.photo]).toEqual(['left', 'right'])
  })
  it('sem ângulo, ou com a câmera mudada à mão, vale a câmera do mapa', () => {
    const l = stage(), cameraId = close(l, 'Marcos'), camera = l.cameras.find((c) => c.id === cameraId)!
    expect(sceneCamera(l, { track: 'singer', cameraId })).toEqual(camera)
    camera.position = { ...camera.position, x: 3 }
    expect(sceneCamera(l, { track: 'singer', cameraId, angle: 'low' })).toEqual(camera)
    expect(sceneAngle(l, { track: 'singer', cameraId, angle: 'low' })).toBeUndefined()
  })
  it('na dupla, a câmera segue quem canta e, juntos, mostra os dois', () => {
    const l = stage(true)
    const livia = sceneCamera(l, { track: 'singer', cameraId: close(l, 'Livia'), angle: 'long', voice: 'secondary' })!
    const face = projectPoint({ x: 1, y: 0, z: 1.55 }, livia)!
    expect(face.x > 0.3 && face.x < 0.5).toBe(true)
    for (const angle of SINGER_ANGLES.filter((a) => !HIDES_PARTNER.includes(a))) {
      const both = sceneCamera(l, { track: 'singer', cameraId: l.cameras[0].id, angle, voice: 'both' })!
      for (const x of [-1, 1]) { const p = projectPoint({ x, y: 0, z: 1.55 }, both)!; expect([angle, p.x > 0.05 && p.x < 0.95]).toEqual([angle, true]) }
    }
  })
  it('cena da banda na câmera geral filma o primeiro músico que o texto cita', () => {
    const l = stage(), scene = { track: 'band', cameraId: l.cameras[1].id, angle: 'left', imagePrompt: 'Léo hits the snare while Zé waits.' } as const
    expect(sceneCamera(l, scene)!.name).toContain('Léo')
    expect(sceneAngle(l, { ...scene, imagePrompt: 'Lights over the stage.' })).toBeUndefined()
  })
  it('detalhe do instrumento é só da banda, e B-roll e plateia não têm ângulo', () => {
    const l = stage(), cameraId = close(l, 'Marcos')
    expect(sceneAngle(l, { track: 'singer', cameraId, angle: 'detail' })).toBeUndefined()
    expect(sceneAngle(l, { track: 'broll', cameraId, angle: 'low' })).toBeUndefined()
    expect(cameraPrompt('broll', undefined, false, true)).toBe('')
  })
  it('o texto do envio pede fundo desfocado e proíbe a banda posando em fila', () => {
    const text = cameraPrompt('singer', 'left', false, true)
    expect(text).toContain(SHOT_ANGLES.left.shot)
    expect(text).toMatch(/shallow depth of field/i)
    expect(text).toMatch(/never lined up/i)
    expect(cameraPrompt('singer', 'left', true, false)).not.toMatch(/stage|microphone|musician/i)
  })
  it('beira do palco e meio da plateia ficam gravados na cena do cantor e nunca na banda', () => {
    const l = stage()
    for (const angle of ['crowd', 'edge'] as const) {
      const c = sceneCamera(l, { track: 'singer', cameraId: close(l, 'Marcos'), angle })!
      expect(cameraFacesHouse(c)).toBe(false); expect(c.position.y).toBeLessThan(angle === 'crowd' ? -3.4 : -1) // o palco acaba 3,4 m à frente do cantor
      expect(sceneAngle(l, { track: 'band', cameraId: close(l, 'Zé'), angle })).toBeUndefined()
    }
    expect(SINGER_ANGLES).not.toContain('crowd'); expect(SINGER_ANGLES).not.toContain('edge')
  })
  it('cada ângulo novo diz o que está em volta conforme o clipe', () => {
    const say = (angle: ShotAngle, story: boolean, band: boolean, crowd: boolean) => cameraPrompt('singer', angle, story, band, crowd)
    expect(say('through', false, true, true)).toMatch(/cymbal|guitar neck/); expect(say('through', true, false, false)).toMatch(/door frame|window/)
    expect(say('turned', false, true, true)).toMatch(/crowd/); expect(say('turned', false, true, false)).not.toMatch(/crowd|audience/)
    expect(say('edge', false, true, true)).toMatch(/replaces the marked microphone position/); expect(say('crowd', false, true, true)).toMatch(/never cross/)
    for (const angle of SINGER_ANGLES) expect(say(angle, true, false, false)).not.toMatch(/stage|microphone|musician|audience|crowd/i)
  })
  it('distribui sem repetir em cenas vizinhas', () => {
    for (const track of ['singer', 'band'] as const) {
      const list = spreadAngles(track, 22, 5)
      list.slice(1).forEach((a, i) => expect(a).not.toBe(list[i]))
      expect(new Set(list).size).toBeGreaterThanOrEqual(6)
    }
    const near = [{ track: 'singer', start: 0, angle: 'left' }, { track: 'singer', start: 20, angle: 'long' }] as const
    expect(['left', 'long']).not.toContain(freshAngle(near, 'singer', 10))
  })
  it('o ângulo fica gravado na cena, e o mapa continua válido', () => {
    const l = stage(), scene = { track: 'singer', title: 'A', start: 0, end: 5, imagePrompt: '', videoPrompt: '', engine: 'comfy', layoutId: l.id, cameraId: close(l, 'Marcos'), referenceIds: [], motion: [], locked: false, angle: 'low' } as unknown as PreviewScene
    expect(SceneDraftSchema.parse(toSceneDraft(scene)).angle).toBe('low')
    expect(toSceneDraft({ ...scene, track: 'broll' }).angle).toBeUndefined()
    expect(() => StageLayoutSchema.parse({ ...l, cameras: [sceneCamera(l, scene)] })).not.toThrow()
  })
})
