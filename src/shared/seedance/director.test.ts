import { describe, expect, it } from 'vitest'
import { availableSeedanceRoles, availableSeedanceShots, directSeedanceScenes, directSeedanceShot, partitionSeedanceWindows, profileSeedanceWindows, seedanceFormatLabel, seedanceFormationLabel, seedanceReferencePrompts, seedanceRoleLabel, seedanceShotLabel, seedanceVisualDirection, seedanceVocalistLabel, SEEDANCE_ROLES, type SeedanceArtContext } from './director'

const art: SeedanceArtContext = { artist: 'Artista de teste', brief: 'amber theatre', identity: 'same face', band: 'four musicians', equipment: 'black microphone' }
describe('Seedance director', () => {
  it('covers the full original audio with contiguous 8–15s takes', () => {
    for (const duration of [8, 15, 15.5, 16, 22.001, 30.002, 60, 183.82, 300, 317.907]) {
      const windows = partitionSeedanceWindows(duration, [{startSec: 0, endSec: duration, vocal: true, lyric: 'test', section: 'chorus'}])
      expect(windows[0].startSec).toBe(0)
      expect(windows.at(-1)?.endSec).toBeCloseTo(duration, 3)
      const scenes = directSeedanceScenes(windows, art)
      for (const [i, scene] of scenes.entries()) {
        if (i) expect(scene.startSec).toBe(windows[i - 1].endSec)
        expect(scene.generationSec).toBeGreaterThanOrEqual(8)
        expect(scene.generationSec).toBeLessThanOrEqual(15)
        expect(scene.durationSec).toBeLessThanOrEqual(15)
        if (duration >= 16) expect(scene.durationSec).toBeGreaterThanOrEqual(8)
      }
      expect(scenes.filter(s => s.shot === 'vocal').length).toBeLessThanOrEqual(5)
    }
  })
  it('selects natural boundaries and keeps distinct reference-specific shots', () => {
    const natural = Array.from({ length: 25 }, (_, i) => ({ startSec: i * 12, endSec: (i + 1) * 12, vocal: i % 4 !== 0, lyric: 'test', section: 'verse' }))
    const windows = partitionSeedanceWindows(300, natural)
    const scenes = directSeedanceScenes(windows, art)
    expect(scenes.filter(s => s.shot === 'vocal')).toHaveLength(5)
    expect(new Set(scenes.map(s => s.shot)).size).toBeGreaterThanOrEqual(5)
    const vocal = scenes.find(s => s.shot === 'vocal')!
    expect(vocal.references).toEqual(['singer', 'stage', 'microphone', 'band'])
    expect(vocal.prompt).toContain('@Audio1')
    expect(vocal.prompt).toContain('syllable timing')
    expect(scenes.find(s => s.shot === 'crowd')?.prompt).toContain('stage')
    expect(Object.keys(seedanceReferencePrompts(art))).toEqual(SEEDANCE_ROLES)
  })

  const fullShow = Array.from({ length: 24 }, (_, i) => ({startSec:i*12,endSec:(i+1)*12,vocal:i%5!==0,lyric:'test',section:i===0?'intro':i===23?'outro':i%3===0?'chorus':'verse'}))
  it('covers the audience, actual band, reverse shots, interaction and lighting with timed directions', () => {
    const scenes = directSeedanceScenes(fullShow, art)
    expect(new Set(scenes.map(s=>s.shot))).toEqual(new Set(availableSeedanceShots(art)))
    expect(scenes[0].shot).toBe('stage')
    for (const s of scenes.filter(s=>['stage','crowd','rear','interaction'].includes(s.shot))) {
      expect(s.references).toContain('audience'); expect(s.prompt).toContain('Audience MUST be clearly visible')
    }
    expect(scenes.every(s=>s.references.includes('stage') && s.prompt.includes('0–2s:') && s.prompt.includes('lighting'))).toBe(true)
    expect(scenes.filter(s=>s.shot==='vocal')).toHaveLength(5)
    const short = directSeedanceScenes(fullShow.slice(0,4).map(s=>({...s,vocal:true})),art)
    expect(new Set(short.map(s=>s.shot))).toEqual(new Set(['vocal','stage','crowd','band']))
  })
  it('excludes crowd and band when absent', () => {
    const c = {...art,format:'clip' as const,audience:false,withBand:false,brief:'private acoustic studio'}
    expect(availableSeedanceRoles(c)).toEqual(['singer','stage','microphone'])
    expect(directSeedanceScenes(fullShow,c).every(s=>!s.references.includes('band') && !s.references.includes('audience') && s.prompt.includes('No audience or spectators') && s.prompt.includes('Solo performer only'))).toBe(true)
    expect(()=>directSeedanceShot(fullShow[0],c,'crowd',0,'001')).toThrow()
    expect(()=>directSeedanceShot(fullShow[0],c,'band',0,'001')).toThrow()
  })
  it('keeps its own design and does not override explicit brief', () => {
    const a = {...art,brief:'',productionKey:'A'}, b={...a,productionKey:'B'}
    expect(directSeedanceScenes(fullShow,a)).toEqual(directSeedanceScenes(fullShow,a))
    expect(directSeedanceScenes(fullShow,a)).not.toEqual(directSeedanceScenes(fullShow,b))
    expect(seedanceVisualDirection({...a,brief:'emerald stage no smoke'})).toContain('emerald stage no smoke')
  })
  it('uses measured energy and onsets', () => {
    const w = [0,1,2].map(i=>({startSec:i*10,endSec:(i+1)*10,vocal:false,lyric:'',section:'verse'}))
    const p=profileSeedanceWindows(w,{frameDuration:1,energy:[...Array(10).fill(.1),...Array(5).fill(.2),...Array(15).fill(.9)],onsets:[2,5,12,15,18,24]})
    expect(p[0].energy).toBe('quiet'); expect(p[1].trend).toBe('rising'); expect(p[1].accentSec).toEqual([2,5,8]); expect(p[2].energy).toBe('high')
    expect(directSeedanceShot(p[1],art,'lights',0,'002').prompt).toContain('2.0s, 5.0s, 8.0s')
    expect(directSeedanceShot(w[0],art,'lights',0,'001').prompt).not.toContain('Detected audio accents')
  })
  it('directs authentic technique only for known instruments', () => {
    const c={...art,band:'Ana: bateria; Luis: guitarra; João: baixo; Maria: teclado; Pedro: sanfona'}
    const takes=fullShow.slice(0,5).map((w,i)=>directSeedanceShot(w,c,'band',i,String(i)))
    expect(takes[0].prompt).toContain('stick or hand rebound');expect(takes[1].prompt).toContain('fretting and picking');expect(takes[2].prompt).toContain('controlled plucking');expect(takes[3].prompt).toContain('distinct key presses');expect(takes[4].prompt).toContain('accordion player')
  })
  it('supports vocal duo formation with dedicated co-singer reference and vocalist focus', () => {
    const duoCtx: SeedanceArtContext = {
      ...art,
      artist: 'Lucas',
      secondaryArtist: 'Mateus',
      secondaryIdentity: 'bearded tenor with warm smile',
      duo: true,
      withBand: false,
      audience: true,
      format: 'show',
    }
    expect(availableSeedanceRoles(duoCtx)).toEqual(['singer', 'co_singer', 'stage', 'microphone', 'audience'])
    expect(seedanceFormationLabel(duoCtx)).toBe('Somente dupla')
    expect(seedanceFormationLabel({ ...duoCtx, withBand: true })).toBe('Dupla e banda')
    expect(seedanceRoleLabel('singer', duoCtx)).toBe('CharacterSheet · 1º cantor (Lucas)')
    expect(seedanceRoleLabel('co_singer', duoCtx)).toBe('CharacterSheet · 2º cantor (Mateus)')
    expect(seedanceShotLabel('rear', duoCtx)).toBe('Dupla de costas')
    expect(seedanceVocalistLabel('both', duoCtx)).toBe('Dupla junta')
    expect(seedanceVocalistLabel('secondary', duoCtx)).toBe('2º cantor (Mateus)')

    const refs = seedanceReferencePrompts(duoCtx)
    expect(refs.singer).toContain('FIRST lead vocalist of the duo (Lucas)')
    expect(refs.co_singer).toContain('SECOND lead vocalist of the duo (Mateus)')
    expect(refs.co_singer).toContain('bearded tenor with warm smile')

    const scenes = directSeedanceScenes(fullShow, duoCtx)
    const vocals = scenes.filter(s => s.shot === 'vocal')
    expect(vocals).toHaveLength(5)
    expect(new Set(vocals.map(s => s.vocalist))).toEqual(new Set(['primary', 'secondary', 'both']))

    const bothTake = directSeedanceShot(fullShow[3], duoCtx, 'vocal', 0, '004', 'both')
    expect(bothTake.vocalist).toBe('both')
    expect(bothTake.references).toEqual(['singer', 'co_singer', 'stage', 'microphone'])
    expect(bothTake.prompt).toContain('@Image1 = exact first vocalist identity and wardrobe')
    expect(bothTake.prompt).toContain('@Image2 = exact second vocalist identity and wardrobe')
    expect(bothTake.prompt).toContain('first vocalist camera-left')

    const primaryTake = directSeedanceShot(fullShow[1], duoCtx, 'vocal', 0, '002', 'primary')
    expect(primaryTake.references).toEqual(['singer', 'stage', 'microphone'])
    expect(primaryTake.prompt).toContain('First vocalist (Lucas) is the sole focal subject')

    const secondaryTake = directSeedanceShot(fullShow[2], duoCtx, 'vocal', 0, '003', 'secondary')
    expect(secondaryTake.references).toEqual(['co_singer', 'stage', 'microphone'])
    expect(secondaryTake.prompt).toContain('Second vocalist (Mateus) is the sole focal subject')

    const stageTake = directSeedanceShot(fullShow[0], duoCtx, 'stage', 0, '001')
    expect(stageTake.references).toContain('singer')
    expect(stageTake.references).toContain('co_singer')
  })
  it('supports acoustic recording format with intimate aesthetics for solo and duo', () => {
    const acousticDuo: SeedanceArtContext = {
      ...art,
      artist: 'Lucas',
      secondaryArtist: 'Mateus',
      brief: '',
      duo: true,
      withBand: false,
      audience: false,
      format: 'acoustic',
    }
    expect(seedanceFormatLabel('acoustic')).toBe('Gravação acústica')
    expect(availableSeedanceRoles(acousticDuo)).toEqual(['singer', 'co_singer', 'stage', 'microphone'])
    const direction = seedanceVisualDirection(acousticDuo)
    expect(direction).toContain('acoustic live-session recording')
    expect(direction).toContain('Vocal duo: Lucas and Mateus')
    expect(direction).toContain('no arena lasers, harsh strobes')
    expect(direction).toContain('No audience or spectators')

    const refPrompts = seedanceReferencePrompts(acousticDuo)
    expect(refPrompts.stage).toContain('EMPTY intimate acoustic recording set')
    expect(refPrompts.stage).toContain('two lead vocalists')
    expect(refPrompts.singer).toContain('acoustic session outfit')

    const scenes = directSeedanceScenes(fullShow, acousticDuo)
    expect(scenes.every(s => s.prompt.includes('intimate acoustic live-session take'))).toBe(true)
    expect(scenes.every(s => !s.references.includes('band') && !s.references.includes('audience'))).toBe(true)

    const acousticWithAudience: SeedanceArtContext = { ...acousticDuo, audience: true, withBand: true }
    expect(seedanceRoleLabel('audience', acousticWithAudience)).toBe('Plateia intimista')
    expect(seedanceReferencePrompts(acousticWithAudience).audience).toContain('intimate seated/gathered audience')
    expect(seedanceReferencePrompts(acousticWithAudience).band).toContain('authentic acoustic/unplugged instruments')
  })
})
