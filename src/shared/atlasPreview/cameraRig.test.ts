import { describe, expect, it } from 'vitest'
import { StageLayoutSchema } from './contracts'
import { defaultStage, projectPoint } from './stageGeometry'
import { instrumentOf } from './instruments'
import { cameraDistance, cameraSubject, fovForLens, frameShot, horizontalFov, lensMm, LENSES, orbitCamera, panCamera, setDistance } from './cameraRig'

const layout = () => { let n = 0; return defaultStage(() => `i${++n}`, ['Marcos'], [{ name: 'Zé', instrument: 'Violão' }, { name: 'Léo', instrument: 'Bateria' }, { name: 'Rui', instrument: 'Baixo' }]) }

describe('câmera do palco', () => {
  it('lente em mm vai e volta', () => {
    for (const mm of LENSES) expect(lensMm(fovForLens(mm))).toBe(mm)
    expect(fovForLens(400)).toBe(15)
    expect(horizontalFov(48)).toBeCloseTo(76.7, 0)
  })
  it('gira e aproxima sem perder o alvo nem a distância', () => {
    const camera = layout().cameras[0]
    const turned = orbitCamera(camera, 90, 0.5)
    expect(turned.target).toEqual(camera.target)
    expect(cameraDistance(turned)).toBeCloseTo(cameraDistance(camera), 1)
    expect(turned.position.z).toBeCloseTo(2.2)
    expect(cameraDistance(setDistance(camera, 3))).toBeCloseTo(3, 1)
  })
  it('virar para a direita leva o alvo para a direita, e para baixo ele para no chão', () => {
    const camera = layout().cameras[0]
    expect(panCamera(camera, 10, 0).target.x).toBeGreaterThan(0.5)
    expect(panCamera(camera, 0, -70).target.z).toBe(0)
    expect(panCamera(camera, 10, 0).position).toEqual(camera.position)
  })
  it('close mostra o rosto grande; plano inteiro mostra dos pés à cabeça', () => {
    const l = layout(), singer = l.entities[0]
    const at = (c: typeof l.cameras[0], z: number) => projectPoint({ ...singer.position, z }, c)!.y
    const close = frameShot(l, l.cameras[0], singer, 'close', 'front')
    expect(lensMm(close.fov)).toBe(75)
    expect(at(close, 1.75)).toBeGreaterThan(0)
    expect(at(close, 1)).toBeGreaterThan(1)
    const full = frameShot(l, l.cameras[0], singer, 'full', 'front')
    expect(at(full, 1.75)).toBeGreaterThan(0)
    expect(at(full, 0)).toBeLessThan(1)
    expect(full.position.y).toBeLessThan(0)
    expect(frameShot(l, l.cameras[0], singer, 'full', 'left').position.x).toBeLessThan(0)
    expect(frameShot(l, l.cameras[0], singer, 'full', 'back').position.y).toBeGreaterThan(0)
  })
  it('palco inteiro cabe no quadro e desvia de quem está na frente', () => {
    const l = layout(), wide = frameShot(l, l.cameras[0], undefined, 'stage', 'front')
    for (const e of l.entities) { const p = projectPoint(e.position, wide)!; expect(p.x).toBeGreaterThan(0); expect(p.x).toBeLessThan(1) }
    const drummer = l.entities.find((e) => e.name.startsWith('Léo'))!
    const shot = frameShot(l, l.cameras[0], drummer, 'full', 'front')
    expect(Math.abs(shot.position.x - drummer.position.x)).toBeGreaterThan(0.4)
    expect(cameraSubject(l, shot)?.id).toBe(drummer.id)
    expect(() => StageLayoutSchema.parse({ ...l, cameras: [wide, shot] })).not.toThrow()
  })
  it('reconhece o instrumento pelo nome, sem confundir violão com violino nem guitarra com guitar', () => {
    const names = { 'Zé · Violão acústico': 'guitar', 'Bia · Violino': 'violin', 'Rui · Baixo elétrico': 'electric', 'Lia · Guitarra': 'electric', 'Ana · Sanfona': 'accordion', 'Léo · Bateria': 'drums', 'Hank · Bateria acústica com surdo e tambores': 'drums', 'Eirik · Tambor de moldura nórdico': 'percussion', 'Liv · Tagelharpa nórdica': 'violin', 'Harald · Lira nórdica': 'guitar', 'Caio · Teclado': 'keys', 'Bruno · Viola caipira': 'guitar', 'Marcos Lima': null }
    for (const [name, kind] of Object.entries(names)) expect([name, instrumentOf(name)]).toEqual([name, kind])
  })
})
