/** Seedance takes use the original audio as guidance; generation time is not an edit guarantee. */
export const SEEDANCE_ROLES = ['singer', 'band', 'stage', 'microphone', 'audience'] as const
export type SeedanceRole = typeof SEEDANCE_ROLES[number]
export const SEEDANCE_ROLE_LABELS: Record<SeedanceRole, string> = {
  singer: 'CharacterSheet · cantor', band: 'CharacterSheet · banda', stage: 'Cenário',
  microphone: 'Microfone', audience: 'Plateia vista do palco',
}
export const SEEDANCE_SHOTS = ['vocal', 'crowd', 'band', 'stage', 'rear', 'detail', 'interaction', 'lights'] as const
export type SeedanceShot = typeof SEEDANCE_SHOTS[number]
export const SEEDANCE_SHOT_LABELS: Record<SeedanceShot, string> = {
  vocal: 'Performance vocal', crowd: 'Plateia', band: 'Banda', stage: 'Plano geral',
  rear: 'Cantor de costas', detail: 'Detalhe', interaction: 'Interação com a plateia', lights: 'Iluminação e atmosfera',
}
export type SeedanceReference = {
  role: SeedanceRole
  prompt: string
  sourcePath: string | null
  filePath: string | null
  sceneId: string | null
}
export type SeedanceReferenceState = SeedanceReference & {
  previewPath: string | null
  assetId: string | null
  status: string
  error: string | null
}
export type SeedanceWindow = {
  startSec: number
  endSec: number
  vocal: boolean
  lyric: string
  section: string
  energy?: 'quiet' | 'medium' | 'high'
  trend?: 'rising' | 'falling' | 'steady'
  accentSec?: number[]
}
export type SeedanceScene = SeedanceWindow & {
  id: string
  durationSec: number
  generationSec: number
  shot: SeedanceShot
  references: SeedanceRole[]
  prompt: string
  audioPath: string
  videoPath: string | null
}
export type SeedancePlan = {
  id: string
  projectId: string
  title: string
  artist: string
  brief: string
  artContext: SeedanceArtContext
  durationSec: number
  bpm: number | null
  analysisWarning: string | null
  masterPath: string
  directory: string
  references: SeedanceReference[]
  scenes: SeedanceScene[]
  flowProjectId: string | null
  flowBatchId: string | null
  createdAt: string
}
export type SeedanceWorkspace = { plan: SeedancePlan | null; references: SeedanceReferenceState[]; progress: string | null }
export type SeedanceProductionOptions = { audience?: boolean; withBand?: boolean; format?: 'show' | 'clip' }
export type SeedanceAnalyzeInput = SeedanceProductionOptions & { projectId: string; audioPath: string; brief: string; language: 'pt' | 'en' | 'es' | 'auto' }
export type SeedanceArtContext = SeedanceProductionOptions & { artist: string; brief: string; identity: string; band: string; equipment: string; musicalStyle?: string; productionKey?: string }
export const hasAudience = (c: SeedanceProductionOptions) => c.audience !== false
export const hasBand = (c: SeedanceProductionOptions) => c.withBand !== false
export const availableSeedanceRoles = (c: SeedanceProductionOptions) => SEEDANCE_ROLES.filter(r => (r !== 'audience' || hasAudience(c)) && (r !== 'band' || hasBand(c)))
export const availableSeedanceShots = (c: SeedanceProductionOptions) => SEEDANCE_SHOTS.filter(s => (hasAudience(c) || (s !== 'crowd' && s !== 'interaction')) && (hasBand(c) || s !== 'band'))
function seed(c: SeedanceArtContext, key: string) {
  let h = 2166136261
  const input = [c.artist, c.productionKey, c.musicalStyle, c.brief, key].join('|')
  for (let i = 0; i < input.length; i++) h = Math.imul(h ^ input.charCodeAt(i), 16777619)
  return h >>> 0
}

const roundMs = (n: number) => Math.round(n * 1000) / 1000
/**
 * Fit musical boundaries to contiguous 8–15s editorial windows. The natural cut engine
 * may emit tiny rests; don't submit those as isolated videos. Extremely short songs
 * can have a shorter editorial window but provider duration always stays 8–15s.
 */
export function partitionSeedanceWindows(durationSec: number, natural: SeedanceWindow[]): SeedanceWindow[] {
  if (!Number.isFinite(durationSec) || durationSec <= 0) throw new Error('Duração musical inválida.')
  const total = roundMs(durationSec)
  const count = Math.max(1, Math.ceil(total / 15), Math.min(Math.floor(total / 8), Math.round(total / 12)))
  const min = Math.min(8, total / count)
  const boundaries = natural.map(cut => roundMs(cut.endSec)).filter(t => t > 0 && t < total)
  const results: SeedanceWindow[] = []
  let start = 0
  for (let index = 0; index < count; index += 1) {
    const remaining = count - index - 1
    const lower = Math.max(start + min, total - remaining * 15)
    const upper = Math.min(start + 15, total - remaining * min)
    const target = (total - start) / (remaining + 1) + start
    const options = boundaries.filter(t => t >= lower - 0.000001 && t <= upper + 0.000001)
    const chosen = options.sort((a, b) => Math.abs(a - target) - Math.abs(b - target))[0]
    const end = remaining === 0 ? total : roundMs(chosen ?? Math.max(lower, Math.min(upper, target)))
    const overlaps = natural.filter(c => Math.min(end, c.endSec) - Math.max(start, c.startSec) > 0.05)
    const vocalSeconds = overlaps.filter(c => c.vocal).reduce((sum, c) => sum + Math.max(0, Math.min(end, c.endSec) - Math.max(start, c.startSec)), 0)
    results.push({
      startSec: start, endSec: end, vocal: vocalSeconds >= Math.min(2, (end - start) / 3),
      lyric: [...new Set(overlaps.map(c => c.lyric.trim()).filter(Boolean))].join(' ').slice(0, 450),
      section: overlaps.find(c => c.vocal)?.section || overlaps[0]?.section || 'Trecho musical',
    })
    start = end
  }
  return results
}

/** Measured relative dynamics and observed accents, not invented beats. */
export function profileSeedanceWindows(windows: SeedanceWindow[], a: { energy: number[]; frameDuration: number; onsets: number[] }): SeedanceWindow[] {
  if (!Number.isFinite(a.frameDuration) || a.frameDuration <= 0) return windows
  const sorted = a.energy.filter(Number.isFinite).sort((x, y) => x - y)
  if (!sorted.length) return windows
  const low = sorted[Math.floor((sorted.length - 1) * .2)]!
  const range = sorted[Math.floor((sorted.length - 1) * .85)]! - low
  const avg = (v: number[]) => v.length ? v.reduce((sum, x) => sum + x, 0) / v.length : 0
  return windows.map(w => {
    const f = a.energy.slice(Math.floor(w.startSec / a.frameDuration), Math.ceil(w.endSec / a.frameDuration)).filter(Number.isFinite)
    if (!f.length) return w
    const level = range > 1e-9 ? (avg(f) - low) / range : .5
    const n = Math.max(1, Math.floor(f.length / 3))
    const d = avg(f.slice(-n)) - avg(f.slice(0, n))
    const accents = a.onsets.filter(t => t > w.startSec + .7 && t < w.endSec - .7).map(t => roundMs(t - w.startSec))
    return { ...w, energy: level < .25 ? 'quiet' : level > .72 ? 'high' : 'medium',
      trend: range > 1e-9 && d > range * .18 ? 'rising' : range > 1e-9 && d < -range * .18 ? 'falling' : 'steady',
      accentSec: accents.length <= 3 ? accents : [accents[0]!, accents[Math.floor(accents.length / 2)]!, accents.at(-1)!] }
  })
}

const showLooks = [
  'Elegant concert theatre, layered horizontal LED bars, warm amber key and deep midnight-blue rim, camera-accessible stage edge and natural skin tones.',
  'Contemporary indoor arena, broad central performance deck, vertical LED columns, ivory spotlights, copper accents and cool indigo rim, realistic depth and sightlines.',
  'Premium music hall, tiered stage, carefully spaced practical floor lights, neutral face light, teal and gold backlight, dimensional shadows and controlled haze.',
  'Cinematic black-box concert venue, open floor, asymmetric architectural lighting towers, tungsten-white keys, desaturated violet and steel-blue depth.',
  'Inviting modern auditorium, warm wood accents and elegant overhead fixtures, soft-white key, bronze highlights and navy shadows.',
]
const privateLooks = [
  'Intimate recording studio, acoustic timber panels, warm tungsten practicals, softly lit neutral textures and genuine depth.',
  'Black-box performance set, matte charcoal architecture, warm ivory light and cool indigo rim, minimal tasteful scenery.',
  'Cinematic music-film set, textured backdrop, motivated soft main light, gold practicals and subtle desaturated palette.',
  'Elegant unplugged room, aged timber textures, natural window-like side light, neutral face light and bronze reflections.',
  'Contemporary studio performance space, layered scenic flats, muted teal shadows and precise amber practicals.',
]
export function seedanceVisualDirection(c: SeedanceArtContext) {
  const looks = hasAudience(c) ? showLooks : privateLooks
  return [
    `Artist: ${c.artist}. ${c.format === 'clip' ? 'Authentic cinematic performance music video on a coherent real-world set' : 'Premium professionally filmed live concert in one believable venue'}. Art direction: ${c.brief.trim() || looks[seed(c, 'look') % looks.length]}. Fixed production configuration below overrides conflicting brief details.`,
    c.musicalStyle?.trim() ? `Registered musical identity: ${c.musicalStyle.trim().slice(0, 500)}. Adapt gestures, photography and wardrobe to it, without changing approved references.` : '',
    hasBand(c) ? 'Use only the actual approved band, correct instruments and established positions.' : 'Solo performer only; no backing musicians or invented instruments.',
    hasAudience(c) ? 'A real audience in its designated seating/floor area facing the stage; show it in appropriate wide, reverse and reaction shots; never spectators onstage.' : 'No audience or spectators, including reflections or silhouettes.',
    'The approved references determine exact faces, wardrobe, stage/set architecture, screen artwork, equipment, fixture positions, palette and spatial geography; never redesign between shots. Real skin, fabric, optics, physics and practical stage lighting. Vary illumination intensity with music, not the rig.',
  ].filter(Boolean).join(' ')
}

export function seedanceReferencePrompts(c: SeedanceArtContext): Record<SeedanceRole, string> {
  const common = seedanceVisualDirection(c) + ' This is a reference asset only: obey the subject-specific composition below.'
  return {
    singer: `${common} Create a professional CharacterSheet using the official artist identity image. ${c.identity} One consistent concert outfit, full body front, three-quarter, side and back plus a sharp face close-up. Same face, hair, age, skin, body, distinguishing marks and accessories. Individually separated views, neutral unobtrusive backdrop, calibrated soft light, realistic hands, no other person or text.`,
    band: `${common} Create an exact BandSheet from the supplied official sheet. ${c.band || 'Preserve the supplied lineup exactly'}. One clearly separated full-body portrait per real musician with their assigned instrument, coordinated but individual wardrobe, recognizable face and accurate instrument scale. No vocalist, spectators, duplicated or invented members; neutral photographic light.`,
    stage: `${common} Establish the EMPTY performance set in a 24–28mm frontal wide photograph, floor and entrances visible, ${hasBand(c) ? 'correct instrument positions and risers, ' : 'credible solo performance space, '}actual lighting rig and practical fixtures, realistic cables and monitors, coherent screen artwork if requested. Readable spatial landmarks, no performers or spectators in this asset, 16:9, real exposure.`,
    microphone: `${common} Professional product reference of the exact vocal microphone. ${c.equipment || 'One distinctive premium microphone with coherent finish, no invented readable brand.'} Side and three-quarter view, accurate grille mesh, body proportions and materials, neutral backdrop, soft side light, no hands or alternative models.`,
    audience: `${common} Camera physically ON the approved stage facing OUT into the auditorium. Stage edge/monitors low in foreground, aisle and venue geometry consistent with the master stage. Believable varied faces and ages, appropriate clothing, staggered spontaneous gestures, practical stage illumination spilling onto faces from behind camera, natural depth. All looking toward the artist, no performer in front, no spectators onstage or cloned faces, match attendance in brief, 16:9 documentary photography.`,
  }
}

type ShotSpec = [lens: string, opening: string, motion: string, end: string]
const shots: Record<SeedanceShot, ShotSpec[]> = {
  vocal: [
    ['85mm intimate eye-level close-up','Hold the face in clean three-quarter light as the phrase starts','Dolly slowly inward with slight lateral parallax; one natural free-hand gesture and authentic breathing','Hold eyes and microphone steady through the audible last syllable'],
    ['50mm waist-up stage-side medium','Artist grounded in the approved position with realistic mic distance','Glide a short arc toward three-quarter; reveal true stage depth and natural weight transfer','Settle on a readable expressive singing face'],
    ['70mm low three-quarter portrait','Frame performer with a motivated rim from the existing rig','Raise the camera subtly as the vocal phrase develops; shoulders and hands respond naturally','Hold a clean chest-up composition'],
    ['100mm front-of-house telephoto','Find the performer through a soft edge occlusion','Reveal eyes and mic with a compact slider move, asymmetric expression and breath','Allow a natural pause if audible'],
    ['40mm mobile medium frontal','Start from a grounded posture','Track one or two real steps with a readable face and natural clothes movement','Decelerate as artist plants their feet'],
  ],
  crowd: [
    ['35mm stage-to-audience medium-wide','Reveal front rows facing performer from actual stage edge','Slide along stage lip; people sway or lift hands at slightly different moments','Hold an authentic group reaction with venue depth'],
    ['85mm selective focus audience portrait','Find two distinct attendees looking toward the stage','Rack focus between a genuinely emotional face and a nearby companion; natural blinks and smiles','Hold a quiet reaction in reflected stage light'],
    ['24mm elevated reverse wide','Use stage edge as spatial anchor','Rise over front rows to reveal actual aisles and distant seating; staggered audience movement','Hold venue scale without changing crowd density'],
    ['50mm audience-level lateral documentary','Frame foreground shoulders and an authentic reaction beyond','Track along a real aisle; individuals follow the artist and react to audible music','Finish on a natural unobstructed group'],
  ],
  band: [
    ['50mm instrument-side medium','Find one approved musician with their assigned instrument recognizable','Slide around instrument edge with realistic hardware parallax and plausible rhythmic technique','Land on the musician concentrating on the performance'],
    ['70mm over-shoulder musician','Show hands and correct instrument geometry from behind player','Glide from playing technique toward profile; realistic grip and joints','Hold the player listening to the ensemble'],
    ['35mm side-stage ensemble','Show approved band in established positions with layered depth','Track past players; a passing glance or tiny shared musical cue when plausible','Finish in a stable ensemble composition'],
    ['85mm compressed instrument action','Choose the real featured player from BandSheet','Focus on attack, sustain and recovery of the hands; preserve instrument geometry','Rack focus to the musician’s expression'],
  ],
  stage: [
    ['24mm front-of-house establishing wide','Frame full approved architecture, floor, rig and artist placement','Jib rise revealing true stage depth and venue scale; existing fixtures respond to musical energy','Hold the full balanced event composition'],
    ['32mm elevated oblique wide','Use a physically believable elevated camera position','Glide diagonally across the performance space, stable horizon and exact screen art','Settle on the whole performance'],
    ['28mm low wide from side access','Reveal practical fixture or monitor at frame edge','Float outward revealing actual artist and band placement, realistic light parallax','Hold the complete performance set'],
  ],
  rear: [
    ['35mm behind artist, over shoulder','Shoulder and microphone anchor foreground, looking out across the real performance space','Arc gently behind artist as the free hand makes one expressive gesture','Hold the true spatial relationship with the venue'],
    ['50mm rear three-quarter tracking','Artist stands in correct position, face turned away','Follow a few plausible steps along unobstructed floor; no readable singing mouth','Settle as the artist looks outward'],
  ],
  detail: [
    ['100mm macro close detail','Start on the exact microphone body and hand grip away from mouth','Slider across realistic grille and fabric texture; natural small grip adjustment','Hold a clean textured focal plane'],
    ['70mm low physical set detail','Frame actual floor and a monitor or practical fixture','Tilt from real material into existing light and haze; no morphing objects','Hold the dimensional set'],
    ['85mm sleeve and gesture insert','Tight frame on approved sleeve and free hand','Follow subtle hand and fabric movement with music, optical focus pull','Hold as gesture relaxes'],
  ],
  interaction: [
    ['35mm stage-edge reverse','Artist in near rear/profile foreground, front-row spectators in their proper area','Track short step toward stage edge and a natural open-handed acknowledgment; spectators respond individually','Hold shared moment with no readable singing mouth'],
    ['50mm audience-facing over shoulder','Shoulder and microphone visible, audience facing stage','Glide as artist gives one natural wave, heart gesture, blown kiss or open hand of gratitude ONLY if authentic to style and music; spectators react at different times','Settle on crowd response from behind artist'],
    ['40mm oblique artist-and-audience wide','Frame artist and crowd in separate physically correct spaces','Follow a short stage-edge movement respecting actual geometry; natural expressions and applause only if appropriate','Hold both sides of the shared event'],
  ],
  lights: [
    ['35mm atmospheric wide','Locate approved physical fixtures and objects they illuminate','Glide through existing haze and changing light pools; beams originate from actual fixtures','Hold real exposure and layered depth'],
    ['70mm compressed lighting insert','Frame existing fixture or architectural detail with real texture','Pan or tilt toward another existing light layer, natural highlight rolloff','Hold a believable light composition'],
  ],
}
const shotRoles: Record<SeedanceShot, SeedanceRole[]> = {
  vocal: ['singer', 'stage', 'microphone', 'band'], crowd: ['audience', 'stage'], band: ['band', 'stage', 'singer'],
  stage: ['stage', 'singer', 'band', 'audience', 'microphone'], rear: ['singer', 'stage', 'audience', 'microphone', 'band'],
  detail: ['singer', 'stage', 'microphone'], interaction: ['singer', 'stage', 'audience', 'microphone', 'band'], lights: ['stage'],
}
function sectionKind(w: SeedanceWindow) {
  if (/intro|abertura|introdução/i.test(w.section)) return 'intro'
  if (/refr|chorus|hook|climax/i.test(w.section)) return 'chorus'
  if (/instrument|solo|interl[uú]dio/i.test(w.section) && !w.vocal) return 'instrumental'
  if (/outro|final|encerramento/i.test(w.section)) return 'outro'
  return 'verse'
}
function musicalDirection(w: SeedanceWindow) {
  const kind = sectionKind(w)
  const energy = kind === 'outro' ? 'Follow the real ending and decay; do not invent a finale or applause.'
    : kind === 'chorus' || w.energy === 'high' ? 'Higher intensity: organic confident performance, responsive camera, stronger existing lights; never frantic movement.'
      : kind === 'intro' || w.energy === 'quiet' ? 'Restrained passage: longer holds, subtle gestures, soft motivated lighting, no forced applause.'
        : 'Nuanced mid-energy phrasing, measured movement and restrained light.'
  const trend = w.trend === 'rising' ? 'Build intensity gradually.' : w.trend === 'falling' ? 'Ease movement and lights as the sound relaxes.' : 'Let the audio guide evolving intensity.'
  const accents = w.accentSec?.length ? `Detected audio accents around ${w.accentSec.map(t => t.toFixed(1) + 's').join(', ')} into excerpt: subtle gestures or light cues only, no compulsory cuts.` : ''
  return [energy, trend, accents].filter(Boolean).join(' ')
}
function instrumentDirection(c: SeedanceArtContext, variation: number) {
  const n = c.band.toLowerCase()
  const options: string[] = []
  if (/bater|drum|percuss/.test(n)) options.push('Approved drummer/percussionist: realistic stick rebound, independent limb timing and audible accents.')
  if (/guitarr|guitar|violão|violao/.test(n)) options.push('Approved guitar player: correct string/fret geometry, economical fretting and picking, natural shoulder movement.')
  if (/baix|bass/.test(n)) options.push('Approved bass player: realistic fingerboard and controlled plucking, following the groove.')
  if (/teclad|keyboard|piano|organ/.test(n)) options.push('Approved keyboard player: distinct key presses, hand spacing and natural wrists.')
  if (/sax|trompet|trumpet|brass|sopro/.test(n)) options.push('Approved wind player: correct contact, breathing and fingering on the actual instrument.')
  return options.length ? options[((variation % options.length) + options.length) % options.length]! : 'Choose a real player and instrument from BandSheet; do not guess missing instruments.'
}
function spatial(shot: SeedanceShot, c: SeedanceArtContext) {
  const crowdVisible = ['stage', 'crowd', 'rear', 'interaction'].includes(shot)
  return [
    hasAudience(c) ? crowdVisible ? 'Audience MUST be clearly visible in its own area, facing the stage; no spectators onstage or mirrored venue.' : 'Do not force spectators into this framing. Any visible crowd stays in designated area, never onstage behind artist.' : 'No audience, spectators, applause, audience gestures or imagined crowd silhouettes.',
    hasBand(c) ? 'Visible band members remain at approved stations with assigned instruments; never invent musicians.' : 'No backing musicians on or off the set.',
    shot === 'stage' ? 'Show full approved stage, actual artist placement and band if present; for live audience use foreground heads/seating or a physically correct diagonal view.'
      : shot === 'vocal' ? 'Vocalist is the focal subject; band if visible is softly out of focus.' : shot === 'crowd' ? 'Audience is the focal subject; preserve true reverse geometry.'
        : shot === 'rear' || shot === 'interaction' ? 'Preserve the exact microphone and orientation; do not mirror the stage.' : shot === 'band' ? `Official lineup: ${c.band || 'follow BandSheet'}. Musicians and instruments are the subjects.` : 'Frame physical details only, no unrelated subjects.',
  ].join(' ')
}
export function directSeedanceScenes(windows: SeedanceWindow[], c: SeedanceArtContext): Omit<SeedanceScene, 'audioPath' | 'videoPath'>[] {
  const vocal = windows.map((w, i) => ({w, i})).filter(({w}) => w.vocal)
  const priority = new Set<number>()
  const minBroll = Math.min(Math.max(0, windows.length - 1), hasAudience(c) && hasBand(c) ? 3 : hasAudience(c) || hasBand(c) ? 2 : 1)
  const count = Math.min(5, vocal.length, windows.length - minBroll)
  for (let j = 0; j < count; j++) {
    const target = j * (vocal.length - 1) / Math.max(1, count - 1)
    const selected = vocal.map((v, k) => ({...v,k})).filter(v => !priority.has(v.i))
      .sort((a,b) => Math.abs(a.k-target) - Math.abs(b.k-target) - (j > 0 && j < count-1 ? (Number(sectionKind(a.w)==='chorus') - Number(sectionKind(b.w)==='chorus')) * .55 : 0))[0]
    if (selected) priority.add(selected.i)
  }
  const available = availableSeedanceShots(c).filter(s => s !== 'vocal')
  const coverage = (['stage', ...(hasAudience(c) ? ['crowd'] : []), ...(hasBand(c) ? ['band'] : []), ...(hasAudience(c) ? ['interaction'] : []), 'rear','detail','lights'] as SeedanceShot[]).slice(0, windows.length - priority.size)
  const used: Partial<Record<SeedanceShot, number>> = {}
  let prev: SeedanceShot | null = null
  let prevBroll: SeedanceShot | null = null
  let broll = 0
  return windows.map((w, i) => {
    let shot: SeedanceShot = 'vocal'
    if (!priority.has(i)) {
      const remaining = coverage.filter(s => !used[s])
      const candidates = remaining.length >= windows.length - priority.size - broll && remaining.length ? available.filter(s => remaining.includes(s)) : available
      const section = sectionKind(w)
      shot = candidates.map(s => {
        const musical = section === 'intro' || section === 'outro' ? (s === 'stage' || s === 'lights' ? 4 : 0)
          : section === 'instrumental' ? (s === 'band' || s === 'detail' ? 5 : 0)
            : section === 'chorus' || w.energy === 'high' ? (['crowd','interaction','stage','band'].includes(s) ? 4 : 0) : (['rear','detail','crowd'].includes(s) ? 2 : 0)
        return {s, score: musical + (!used[s] ? 5 : -(used[s] ?? 0)*2) + (s === 'stage' && !broll ? 9 : 0) - (s === prev ? 12 : s === prevBroll ? 5 : 0) + seed(c, `${i}:${s}`)%1024/1024*3}
      }).sort((a,b) => b.score-a.score)[0]!.s
      prevBroll = shot; broll++
    }
    const variation = seed(c, shot)%shots[shot].length + (used[shot] ?? 0)
    used[shot] = (used[shot] ?? 0)+1; prev=shot
    return directSeedanceShot(w,c,shot,variation,String(i+1).padStart(3,'0'))
  })
}
export function directSeedanceShot(w: SeedanceWindow, c: SeedanceArtContext, shot: SeedanceShot, variation: number, id: string): Omit<SeedanceScene, 'audioPath' | 'videoPath'> {
  if (!availableSeedanceShots(c).includes(shot)) throw new Error('Esta tomada não pertence à configuração de produção.')
  const [lens, opening, motion, end] = shots[shot][((variation%shots[shot].length)+shots[shot].length)%shots[shot].length]!
  const references = shotRoles[shot].filter(r => availableSeedanceRoles(c).includes(r))
  const durationSec = roundMs(w.endSec-w.startSec)
  const generationSec = Math.max(8, Math.min(15, Math.ceil(durationSec-.00001)))
  const middle = Math.round(generationSec*.76)
  const roles: Record<SeedanceRole,string> = {singer:'exact artist identity and wardrobe',stage:'approved stage geometry and lighting',band:'exact band lineup and instruments',microphone:'exact microphone',audience:'reverse audience geography and appearance'}
  const assignment = references.map((r,j) => `@Image${j+1} = ${roles[r]}`).join('; ')
  const prompt = [
    `Seedance 2.0 | ${generationSec}s | 16:9 | Photorealistic continuous cinematic performance take, no abrupt cuts.`,
    `References: ${assignment}. @Audio1 = exact original excerpt, authoritative musical timing. Preserve the actual performance; no invented lyrics, voices or sound events.`,
    seedanceVisualDirection(c),
    `Musical section: ${w.section}. ${musicalDirection(w)}`,
    `Camera: ${lens}; natural shutter, professional stabilized movement and optical depth. 0–2s: ${opening}. 2–${middle}s: ${motion}. ${middle}–${generationSec}s: ${end}.`,
    spatial(shot,c),
    shot === 'band' ? instrumentDirection(c,variation) : '',
    shot === 'crowd' && sectionKind(w)==='chorus' ? 'Credible shared refrain: some attendees quietly mouth audible words or lift hands at different times, no added crowd vocal track or cloned movement.' : '',
    shot === 'vocal' ? `Align mouth shapes, breaths, rests and syllable timing with @Audio1, never generic miming. ${w.lyric ? `Lyric context (audio authoritative): ${w.lyric}` : ''}` : 'No readable lead-vocal mouth; physical gestures follow real audio rather than random miming.',
    'Natural micro-expressions, weight, hand anatomy, instrument mechanics, true optical parallax and stable exposure. No face morphing, cloned people, teleportation, extra limbs, text overlays or artificial zoom. Finish with a clean editorial handle.',
  ].filter(Boolean).join('\n')
  return { ...w, id, durationSec, generationSec, shot, references, prompt }
}
