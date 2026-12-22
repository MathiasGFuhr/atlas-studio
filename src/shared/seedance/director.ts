/** Seedance takes use the original audio as guidance; generation time is not an edit guarantee. */
export const SEEDANCE_ROLES = ['singer', 'co_singer', 'band', 'stage', 'microphone', 'audience'] as const
export type SeedanceRole = typeof SEEDANCE_ROLES[number]
export const SEEDANCE_ROLE_LABELS: Record<SeedanceRole, string> = {
  singer: 'CharacterSheet · cantor',
  co_singer: 'CharacterSheet · 2º cantor',
  band: 'CharacterSheet · banda',
  stage: 'Cenário',
  microphone: 'Microfone',
  audience: 'Plateia vista do palco',
}
export const SEEDANCE_FORMATS = ['show', 'clip', 'acoustic'] as const
export type SeedanceFormat = typeof SEEDANCE_FORMATS[number]
export const SEEDANCE_FORMAT_LABELS: Record<SeedanceFormat, string> = {
  show: 'Show ao vivo',
  clip: 'Clipe musical',
  acoustic: 'Gravação acústica',
}
export const SEEDANCE_VOCALIST_FOCUSES = ['both', 'primary', 'secondary'] as const
export type SeedanceVocalistFocus = typeof SEEDANCE_VOCALIST_FOCUSES[number]
export const SEEDANCE_VOCALIST_LABELS: Record<SeedanceVocalistFocus, string> = {
  both: 'Dupla junta',
  primary: '1º cantor',
  secondary: '2º cantor',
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
  approvedAssetId?: string | null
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
  vocalist?: SeedanceVocalistFocus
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
  sourceAudioPath?: string
  projectFolderPath?: string | null
  directory: string
  references: SeedanceReference[]
  scenes: SeedanceScene[]
  flowProjectId: string | null
  flowBatchId: string | null
  createdAt: string
}
export type SeedanceWorkspace = { plan: SeedancePlan | null; references: SeedanceReferenceState[]; progress: string | null }
export type SeedanceSendToFlowInput = {
  projectId: string
  role?: SeedanceRole
  autoStart?: boolean
}
export type SeedanceSendToFlowResult = {
  workspace: SeedanceWorkspace
  batchId: string
  flowProjectId: string
  sceneCount: number
  startedCount: number
  autoStartError: string | null
  skippedNotes: string[]
}
export type SeedanceSyncFlowResult = {
  workspace: SeedanceWorkspace
  syncedCount: number
}
export type SeedanceProductionOptions = {
  audience?: boolean
  withBand?: boolean
  duo?: boolean
  format?: SeedanceFormat
  secondaryChannelId?: string | null
}
export type SeedanceAnalyzeInput = SeedanceProductionOptions & {
  projectId: string
  audioPath: string
  brief: string
  language: 'pt' | 'en' | 'es' | 'auto'
}
export type SeedanceUpdateConfigInput = {
  projectId: string
  brief: string
  audience: boolean
  withBand: boolean
  duo: boolean
  format: SeedanceFormat
  secondaryChannelId?: string | null
}
export type SeedanceArtContext = SeedanceProductionOptions & {
  artist: string
  secondaryArtist?: string
  brief: string
  identity: string
  secondaryIdentity?: string
  band: string
  equipment: string
  musicalStyle?: string
  productionKey?: string
}
export const hasAudience = (c: SeedanceProductionOptions) => c.audience !== false
export const hasBand = (c: SeedanceProductionOptions) => c.withBand !== false
export const isDuo = (c: SeedanceProductionOptions) => c.duo === true
export const isAcoustic = (c: SeedanceProductionOptions) => c.format === 'acoustic'
export const availableSeedanceRoles = (c: SeedanceProductionOptions) =>
  SEEDANCE_ROLES.filter(r => (r !== 'co_singer' || isDuo(c)) && (r !== 'audience' || hasAudience(c)) && (r !== 'band' || hasBand(c)))
export const availableSeedanceShots = (c: SeedanceProductionOptions) =>
  SEEDANCE_SHOTS.filter(s => (hasAudience(c) || (s !== 'crowd' && s !== 'interaction')) && (hasBand(c) || s !== 'band'))

export function seedanceRoleLabel(role: SeedanceRole, c?: Partial<SeedanceArtContext>): string {
  if (role === 'singer' && c && isDuo(c)) {
    return c.artist?.trim() ? `CharacterSheet · 1º cantor (${c.artist.trim()})` : 'CharacterSheet · 1º cantor'
  }
  if (role === 'co_singer') {
    return c?.secondaryArtist?.trim() ? `CharacterSheet · 2º cantor (${c.secondaryArtist.trim()})` : SEEDANCE_ROLE_LABELS.co_singer
  }
  if (role === 'audience' && c && isAcoustic(c)) return 'Plateia intimista'
  return SEEDANCE_ROLE_LABELS[role]
}

export function seedanceShotLabel(shot: SeedanceShot, c?: SeedanceProductionOptions): string {
  if (shot === 'rear' && c && isDuo(c)) return 'Dupla de costas'
  return SEEDANCE_SHOT_LABELS[shot]
}

export function seedanceFormatLabel(format?: SeedanceFormat): string {
  return SEEDANCE_FORMAT_LABELS[format ?? 'show'] ?? SEEDANCE_FORMAT_LABELS.show
}

export function seedanceFormationLabel(c: SeedanceProductionOptions): string {
  if (isDuo(c)) return hasBand(c) ? 'Dupla e banda' : 'Somente dupla'
  return hasBand(c) ? 'Cantor(a) e banda' : 'Somente cantor(a)'
}

export function seedanceVocalistLabel(focus: SeedanceVocalistFocus, c?: Partial<SeedanceArtContext>): string {
  if (focus === 'primary' && c?.artist?.trim()) return `1º cantor (${c.artist.trim()})`
  if (focus === 'secondary' && c?.secondaryArtist?.trim()) return `2º cantor (${c.secondaryArtist.trim()})`
  return SEEDANCE_VOCALIST_LABELS[focus]
}

function seed(c: SeedanceArtContext, key: string) {
  let h = 2166136261
  const input = [c.artist, c.secondaryArtist, c.productionKey, c.musicalStyle, c.format, isDuo(c) ? 'duo' : 'solo', c.brief, key].join('|')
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
const acousticAudienceLooks = [
  'Intimate unplugged acoustic session room, warm natural timber walls, soft tungsten filament bulbs and amber practicals, close seated guests around a low wood-floored performance area, natural skin tones and shallow cinematic depth.',
  'Cozy wooden acoustic theatre, warm amber key and soft ivory rim, textured rugs on the performance floor, acoustic baffles, closely gathered listeners in warm low light with zero arena trusses or heavy concert fog.',
  'Refined rustic acoustic lounge, aged timber and brick textures, warm pendant filament lamps, intimate tables and seated guests facing the performance area, organic bokeh and genuine room atmosphere.',
  'Contemporary live acoustic studio with invited audience, warm mahogany diffusers, motivated soft overhead practicals, natural shadows and tactile close-range documentary feel.',
]
const acousticPrivateLooks = [
  'Intimate acoustic recording studio, warm cedar timber panels, patterned studio rug, tungsten practicals and soft window-like side light, natural wood grain and authentic room depth.',
  'Warm unplugged living-room session, aged hardwood floor, acoustic guitar stands, soft golden practical lamps, natural skin tones, gentle shadows and unhurried documentary intimacy.',
  'Classic live-room acoustic studio, warm timber acoustic diffusers, amber practical key, soft neutral fill, coiled studio cables and genuine tactile textures with no artificial concert haze.',
  'Refined wooden veranda or rustic studio at dusk, warm filament lights, deep organic shadows, soft amber highlights on wood and natural fabric, authentic unplugged recording atmosphere.',
]

export function seedanceVisualDirection(c: SeedanceArtContext) {
  const looks = isAcoustic(c)
    ? (hasAudience(c) ? acousticAudienceLooks : acousticPrivateLooks)
    : (hasAudience(c) ? showLooks : privateLooks)
  const artistHeader = isDuo(c)
    ? (c.secondaryArtist?.trim()
      ? `Vocal duo: ${c.artist} and ${c.secondaryArtist.trim()}.`
      : `Vocal duo: ${c.artist} (two distinct lead vocalists).`)
    : `Artist: ${c.artist}.`
  const formatLine = isAcoustic(c)
    ? 'Intimate authentic acoustic live-session recording (unplugged aesthetic) with organic acoustics, tactile real-world textures, warm motivated lighting and close emotional presence'
    : c.format === 'clip'
      ? 'Authentic cinematic performance music video on a coherent real-world set'
      : 'Premium professionally filmed live concert in one believable venue'
  const formationLine = isDuo(c)
    ? hasBand(c)
      ? 'Two distinct lead vocalists performing together as a cohesive vocal duo (stable left/right positions, natural musical chemistry and vocal harmony, never merging faces or swapping identities), accompanied only by the actual approved band, correct instruments and established positions.'
      : 'Vocal duo only (two distinct lead vocalists performing together in stable left/right positions with natural shared glances and vocal harmony, never merging faces or swapping identities); no backing musicians or invented instruments.'
    : hasBand(c)
      ? 'Use only the actual approved band, correct instruments and established positions.'
      : 'Solo performer only; no backing musicians or invented instruments.'
  const audienceLine = hasAudience(c)
    ? isAcoustic(c)
      ? 'A real intimate audience seated or gathered closely in its designated listening area facing the performance space; show it in appropriate close, reverse and reaction shots; never spectators inside the performance area or stadium bleachers.'
      : 'A real audience in its designated seating/floor area facing the stage; show it in appropriate wide, reverse and reaction shots; never spectators onstage.'
    : 'No audience or spectators, including reflections or silhouettes.'
  const lightingLine = isAcoustic(c)
    ? 'The approved references determine exact faces, wardrobe, acoustic room/set architecture, instruments, equipment, fixture positions, palette and spatial geography; never redesign between shots. Real skin, wood, fabric, optics, physics and warm motivated practical lighting (no arena lasers, harsh strobes or synthetic stage smoke). Vary illumination nuance gently with the music, not the fixtures.'
    : 'The approved references determine exact faces, wardrobe, stage/set architecture, screen artwork, equipment, fixture positions, palette and spatial geography; never redesign between shots. Real skin, fabric, optics, physics and practical stage lighting. Vary illumination intensity with music, not the rig.'

  return [
    `${artistHeader} ${formatLine}. Art direction: ${c.brief.trim() || looks[seed(c, 'look') % looks.length]}. Fixed production configuration below overrides conflicting brief details.`,
    c.musicalStyle?.trim() ? `Registered musical identity: ${c.musicalStyle.trim().slice(0, 500)}. Adapt gestures, photography and wardrobe to it, without changing approved references.` : '',
    formationLine,
    audienceLine,
    lightingLine,
  ].filter(Boolean).join(' ')
}

export function seedanceReferencePrompts(c: SeedanceArtContext): Record<SeedanceRole, string> {
  const common = seedanceVisualDirection(c) + ' This is a reference asset only: obey the subject-specific composition below.'
  const outfit = isAcoustic(c) ? 'acoustic session' : c.format === 'clip' ? 'music video' : 'concert'
  const singerSubject = isDuo(c)
    ? `Create a professional CharacterSheet for the FIRST lead vocalist of the duo (${c.artist}) using the official artist identity image.`
    : 'Create a professional CharacterSheet using the official artist identity image.'
  const coSingerSubject = `Create a professional CharacterSheet for the SECOND lead vocalist of the duo${c.secondaryArtist?.trim() ? ` (${c.secondaryArtist.trim()})` : ''} using the official identity image.`
  const stageLayout = isAcoustic(c)
    ? hasBand(c)
      ? 'approved acoustic band stations, natural wood acoustics, rugs, seats/stands and warm practical lamps, '
      : isDuo(c)
        ? 'credible intimate acoustic performance space arranged for two lead vocalists (close performance marks, stools/chairs or acoustic stands if appropriate), '
        : 'credible intimate acoustic performance space for a solo performer, '
    : hasBand(c)
      ? 'correct instrument positions and risers, '
      : isDuo(c)
        ? 'credible performance space arranged for two lead vocalists, '
        : 'credible solo performance space, '
  const stagePrompt = isAcoustic(c)
    ? `${common} Establish the EMPTY intimate acoustic recording set in a 24–28mm frontal wide photograph, warm floor/rugs and room entrances visible, ${stageLayout}warm motivated practical lighting fixtures, realistic studio cables and acoustic details. Readable spatial landmarks, no performers or spectators in this asset, 16:9, real exposure.`
    : `${common} Establish the EMPTY performance set in a 24–28mm frontal wide photograph, floor and entrances visible, ${stageLayout}actual lighting rig and practical fixtures, realistic cables and monitors, coherent screen artwork if requested. Readable spatial landmarks, no performers or spectators in this asset, 16:9, real exposure.`
  const micDefault = isAcoustic(c)
    ? 'One distinctive studio condenser or classic acoustic-session vocal microphone with coherent finish, no invented readable brand.'
    : 'One distinctive premium microphone with coherent finish, no invented readable brand.'
  const micHeader = isDuo(c)
    ? 'Professional product reference of the exact vocal microphone model used by the duo.'
    : 'Professional product reference of the exact vocal microphone.'
  const audiencePrompt = isAcoustic(c)
    ? `${common} Camera physically positioned AT the acoustic performance space facing OUT toward the intimate seated/gathered audience. Subtle foreground edge/stand, room walls and warm practical lighting consistent with the master acoustic set. Believable varied faces and ages, natural appropriate attire, attentive warm expressions and staggered organic gestures, warm ambient room illumination spilling onto faces from behind camera, shallow documentary depth. All looking toward the performance space, no performers in front, no spectators inside the performance area or cloned faces, no arena bleachers, match attendance in brief, 16:9 documentary photography.`
    : `${common} Camera physically ON the approved stage facing OUT into the auditorium. Stage edge/monitors low in foreground, aisle and venue geometry consistent with the master stage. Believable varied faces and ages, appropriate clothing, staggered spontaneous gestures, practical stage illumination spilling onto faces from behind camera, natural depth. All looking toward the artist, no performer in front, no spectators onstage or cloned faces, match attendance in brief, 16:9 documentary photography.`

  return {
    singer: `${common} ${singerSubject} ${c.identity} One consistent ${outfit} outfit, full body front, three-quarter, side and back plus a sharp face close-up. Same face, hair, age, skin, body, distinguishing marks and accessories. Individually separated views, neutral unobtrusive backdrop, calibrated soft light, realistic hands, no other person or text.`,
    co_singer: `${common} ${coSingerSubject} ${c.secondaryIdentity || 'Preserve the supplied second vocalist identity exactly.'} One consistent ${outfit} outfit harmoniously coordinated with the first vocalist without copying the exact same clothing, full body front, three-quarter, side and back plus a sharp face close-up. Same face, hair, age, skin, body, distinguishing marks and accessories. Individually separated views, neutral unobtrusive backdrop, calibrated soft light, realistic hands, no other person or text.`,
    band: `${common} Create an exact BandSheet from the supplied official sheet. ${c.band || 'Preserve the supplied lineup exactly'}. ${isAcoustic(c) ? 'Keep authentic acoustic/unplugged instruments exactly as registered (never invent extra instruments). ' : ''}One clearly separated full-body portrait per real musician with their assigned instrument, coordinated but individual ${outfit} wardrobe, recognizable face and accurate instrument scale. ${isDuo(c) ? 'No lead vocalists' : 'No vocalist'}, spectators, duplicated or invented members; neutral photographic light.`,
    stage: stagePrompt,
    microphone: `${common} ${micHeader} ${c.equipment || micDefault} Side and three-quarter view, accurate grille mesh, body proportions and materials, neutral backdrop, soft side light, no hands or alternative models.`,
    audience: audiencePrompt,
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

const acousticShots: Record<SeedanceShot, ShotSpec[]> = {
  vocal: [
    ['85mm intimate acoustic eye-level close-up','Hold the singer in soft warm three-quarter studio light as the phrase opens','Slow subtle dolly-in with shallow optical depth, genuine breathing and calm expressive presence','Hold eyes and microphone steady through the audible last syllable'],
    ['50mm warm acoustic medium portrait','Vocalist seated or standing naturally in the approved acoustic mark with authentic mic distance','Gentle lateral slider arc revealing timber/room textures and organic body phrasing','Settle on a warm readable singing expression'],
    ['75mm organic three-quarter close','Frame vocalist with motivated warm tungsten rim from existing room practicals','Slow unhurried glide following chest breath, subtle nod and natural posture','Hold a clean chest-up acoustic portrait'],
    ['40mm intimate session medium','Start from a grounded relaxed acoustic posture in the real room','Small smooth camera push as phrasing deepens, revealing natural fabric and room depth','Decelerate smoothly as the line settles'],
  ],
  crowd: [
    ['50mm intimate reverse audience medium','Reveal nearby seated guests facing the acoustic performance space in warm ambient light','Slow slider glide across attentive faces, soft smiles and gentle swaying at staggered times','Hold an authentic close-knit room reaction'],
    ['85mm shallow-focus listener portrait','Find two distinct guests listening closely toward the performers','Gentle focus pull between an emotionally moved face and a nearby companion; natural blinks','Hold a quiet reaction in warm room glow'],
    ['35mm warm acoustic room reverse','Use foreground acoustic stand or room edge as spatial anchor','Smooth gentle pan revealing nearby tables/chairs and attentive audience facing the performance area','Hold intimate room scale without changing density'],
  ],
  band: [
    ['50mm intimate acoustic instrument medium','Find one approved acoustic musician with their exact instrument recognizable','Slow slider around wood body/hardware with tactile parallax and genuine rhythmic playing','Land on the musician immersed in the acoustic groove'],
    ['75mm over-shoulder acoustic hands','Show fretting/picking or percussion hands and authentic instrument geometry from behind player','Gentle glide from hand technique toward focused profile; realistic grip and finger timing','Hold the player listening closely to the room'],
    ['35mm warm acoustic ensemble medium','Show approved acoustic players in established seats/marks with layered room depth','Unhurried lateral move across musicians; subtle natural musical glances when plausible','Finish in a cohesive acoustic room frame'],
    ['85mm compressed acoustic action close','Choose the real featured acoustic player from BandSheet','Focus on string vibration, pick/finger attack or gentle percussion dynamics with authentic anatomy','Rack focus cleanly to the player’s expression'],
  ],
  stage: [
    ['28mm intimate acoustic room establishing wide','Frame full approved acoustic architecture, rugs/wood floor, warm practicals and exact artist placement','Slow cinematic push-in revealing genuine room warmth, depth and authentic acoustic layout','Hold the complete balanced unplugged session frame'],
    ['35mm oblique warm acoustic wide','Use a physically grounded room-corner camera height','Gentle diagonal slider move across the acoustic space with stable horizon and warm practical glow','Settle on the full intimate performance'],
    ['24mm natural low-angle room wide','Reveal warm timber floor, acoustic stand or practical lamp at frame edge','Smooth float revealing real performer placement and natural acoustic spacing','Hold the coherent acoustic set'],
  ],
  rear: [
    ['40mm intimate over-shoulder rear','Performer shoulder and microphone anchor foreground, looking into the warm acoustic room','Gentle arc behind performer showing authentic posture and subtle rhythmic sway','Hold the true intimate spatial geometry of the room'],
    ['50mm quiet rear three-quarter','Performer anchored in approved acoustic mark, face turned away','Unhurried lateral move along natural room sightlines; no readable singing mouth','Settle softly into the warm room depth'],
  ],
  detail: [
    ['100mm macro acoustic microphone detail','Start on the exact vocal microphone grille, shockmount or stand away from mouth','Slow slider across metallic mesh, wood textures and warm practical bokeh','Hold a crisp tactile focal plane'],
    ['85mm intimate acoustic wood and hands insert','Frame approved sleeve, free hand or acoustic instrument body in warm side light','Follow subtle rhythmic movement with organic shallow focus pull','Hold cleanly as the gesture softens'],
    ['70mm warm room texture insert','Frame natural timber floor, studio rug, cable or warm filament lamp','Gentle tilt from physical room texture into soft motivated tungsten glow; no morphing objects','Hold the warm acoustic detail'],
  ],
  interaction: [
    ['40mm intimate room-edge reverse','Performer in near rear/profile foreground, nearby seated guests facing the performance area','Gentle slider as artist shares a warm appreciative smile or open hand toward close listeners; guests respond naturally','Hold shared intimate moment with no readable singing mouth'],
    ['50mm close over-shoulder audience glance','Shoulder and microphone in soft foreground, attentive guests bathed in warm ambient light','Subtle lateral move capturing a genuine appreciative nod or quiet wave only if authentic to the music; staggered organic smiles','Settle on the intimate crowd warmth from behind performer'],
  ],
  lights: [
    ['50mm warm practical lamp and wood wide','Locate approved practical tungsten lamps, timber walls and warm light pools','Unhurried slow glide across natural shadows and soft motivated highlights without synthetic haze','Hold rich organic exposure and room depth'],
    ['85mm tactile tungsten light insert','Frame existing practical bulb, acoustic baffle or warm backlit texture','Subtle pan toward another natural room highlight with creamy optical rolloff','Hold a calm warm acoustic composition'],
  ],
}

const duoVocalShowShots: ShotSpec[] = [
  ['50mm balanced duo medium two-shot','Frame both approved vocalists at their established stage marks (first vocalist camera-left, second camera-right)','Glide a short arc preserving clear faces, mic distances and natural vocal chemistry','Settle cleanly on both expressive singing faces'],
  ['65mm oblique stage-side duo','Open across the closer vocalist to reveal the partner singing clearly in harmony','Track smoothly into a balanced shared medium as both voices meet with natural eye contact','Hold both performers cleanly framed with true stage depth'],
  ['40mm frontal duo medium','Both vocalists grounded in approved positions with realistic mic handling','Gentle push-in following natural weight transfer, breathing and coordinated phrasing','Decelerate smoothly as the phrase resolves'],
  ['85mm compressed duo harmony portrait','Frame both vocalists close enough to feel the harmony while keeping distinct unblended faces','Minimal lateral parallax across eyes and microphones as voices blend','Hold both faces steady through the audible last syllable'],
]

const duoVocalAcousticShots: ShotSpec[] = [
  ['50mm intimate acoustic duo two-shot','Frame both approved vocalists side by side in warm practical light (first vocalist camera-left, second camera-right)','Slow subtle lateral dolly capturing shared glances, organic breathing and acoustic harmony','Settle cleanly on both expressive faces and microphones'],
  ['65mm oblique acoustic duo over-shoulder','Soft foreground shoulder of one vocalist leading to the partner singing clearly in warm light','Gentle arc into a balanced two-shot as both voices harmonize, natural posture and tactile room depth','Hold both vocalists grounded in the warm acoustic space'],
  ['40mm warm unplugged session duo medium','Both vocalists comfortably anchored in their established acoustic marks','Slow push-in as the vocal phrasing deepens; authentic eye contact and micro-smiles between lines','Hold the intimate duo framing steadily'],
  ['75mm close acoustic duo harmony portrait','Find both singers angled subtly toward each other around their microphones','Gentle slider glide revealing genuine vocal chemistry, warm timber bokeh and authentic breathing','Rest cleanly through the audible last syllable'],
]

const shotRoles: Record<SeedanceShot, SeedanceRole[]> = {
  vocal: ['singer', 'co_singer', 'stage', 'microphone', 'band'],
  crowd: ['audience', 'stage'],
  band: ['band', 'stage', 'singer', 'co_singer'],
  stage: ['stage', 'singer', 'co_singer', 'band', 'audience', 'microphone'],
  rear: ['singer', 'co_singer', 'stage', 'audience', 'microphone', 'band'],
  detail: ['singer', 'stage', 'microphone'],
  interaction: ['singer', 'co_singer', 'stage', 'audience', 'microphone', 'band'],
  lights: ['stage'],
}

function sectionKind(w: SeedanceWindow) {
  if (/intro|abertura|introdução/i.test(w.section)) return 'intro'
  if (/refr|chorus|hook|climax/i.test(w.section)) return 'chorus'
  if (/instrument|solo|interl[uú]dio/i.test(w.section) && !w.vocal) return 'instrumental'
  if (/outro|final|encerramento/i.test(w.section)) return 'outro'
  return 'verse'
}
function musicalDirection(w: SeedanceWindow, c: SeedanceArtContext) {
  const kind = sectionKind(w)
  const energy = kind === 'outro' ? 'Follow the real ending and decay; do not invent a finale or applause.'
    : kind === 'chorus' || w.energy === 'high'
      ? isAcoustic(c)
        ? 'Warmer emotional peak: fuller acoustic projection, gentle responsive camera push and subtly richer practical light; never frantic concert movement.'
        : 'Higher intensity: organic confident performance, responsive camera, stronger existing lights; never frantic movement.'
      : kind === 'intro' || w.energy === 'quiet' ? 'Restrained passage: longer holds, subtle gestures, soft motivated lighting, no forced applause.'
        : 'Nuanced mid-energy phrasing, measured movement and restrained light.'
  const trend = w.trend === 'rising' ? 'Build intensity gradually.' : w.trend === 'falling' ? 'Ease movement and lights as the sound relaxes.' : 'Let the audio guide evolving intensity.'
  const accents = w.accentSec?.length ? `Detected audio accents around ${w.accentSec.map(t => t.toFixed(1) + 's').join(', ')} into excerpt: subtle gestures or light cues only, no compulsory cuts.` : ''
  return [energy, trend, accents].filter(Boolean).join(' ')
}
function instrumentDirection(c: SeedanceArtContext, variation: number) {
  const n = c.band.toLowerCase()
  const options: string[] = []
  if (/bater|drum|percuss|caj[oó]n/.test(n)) options.push('Approved drummer/percussionist: realistic stick or hand rebound, independent limb timing and audible accents.')
  if (/guitarr|guitar|violão|violao|viola/.test(n)) options.push('Approved guitar player: correct string/fret geometry, economical fretting and picking, natural shoulder movement.')
  if (/baix|bass/.test(n)) options.push('Approved bass player: realistic fingerboard and controlled plucking, following the groove.')
  if (/teclad|keyboard|piano|organ/.test(n)) options.push('Approved keyboard player: distinct key presses, hand spacing and natural wrists.')
  if (/sanfon|acordeon|accordion/.test(n)) options.push('Approved accordion player: authentic bellows expansion/compression, realistic treble/bass fingering and shoulder posture.')
  if (/violin|cello|rabeca|cordas|strings/.test(n)) options.push('Approved string player: natural bow contact, realistic wrist angle and accurate left-hand fingering.')
  if (/sax|trompet|trumpet|brass|sopro/.test(n)) options.push('Approved wind player: correct contact, breathing and fingering on the actual instrument.')
  return options.length ? options[((variation % options.length) + options.length) % options.length]! : 'Choose a real player and instrument from BandSheet; do not guess missing instruments.'
}
function spatial(shot: SeedanceShot, c: SeedanceArtContext, vocalist?: SeedanceVocalistFocus) {
  const duo = isDuo(c)
  const acoustic = isAcoustic(c)
  const crowdVisible = ['stage', 'crowd', 'rear', 'interaction'].includes(shot)
  const audienceRule = hasAudience(c)
    ? crowdVisible
      ? acoustic
        ? 'Audience MUST be clearly visible in its intimate seating/listening area facing the performance space; no spectators inside the performance area or mirrored room.'
        : 'Audience MUST be clearly visible in its own area, facing the stage; no spectators onstage or mirrored venue.'
      : 'Do not force spectators into this framing. Any visible crowd stays in designated area, never onstage behind artist.'
    : 'No audience, spectators, applause, audience gestures or imagined crowd silhouettes.'
  const bandRule = hasBand(c)
    ? 'Visible band members remain at approved stations with assigned instruments; never invent musicians.'
    : 'No backing musicians on or off the set.'

  let focusRule: string
  if (shot === 'stage') {
    focusRule = duo
      ? `Show full approved ${acoustic ? 'acoustic set' : 'stage'}, both approved vocalists in their established left/right positions (first vocalist camera-left, second camera-right) and band if present${hasAudience(c) ? '; for live audience use foreground heads/seating or a physically correct diagonal view' : ''}.`
      : `Show full approved ${acoustic ? 'acoustic set' : 'stage'}, actual artist placement and band if present; for live audience use foreground heads/seating or a physically correct diagonal view.`
  } else if (shot === 'vocal') {
    if (duo) {
      if (vocalist === 'primary') {
        focusRule = `First vocalist (${c.artist}) is the sole focal subject locked to @Image1; keep facial identity distinct and never morph into the duo partner.${hasBand(c) ? ' Band if visible is softly out of focus.' : ''}`
      } else if (vocalist === 'secondary') {
        focusRule = `Second vocalist (${c.secondaryArtist?.trim() || 'second duo vocalist'}) is the sole focal subject locked to @Image1; keep facial identity distinct and never morph into the duo partner.${hasBand(c) ? ' Band if visible is softly out of focus.' : ''}`
      } else {
        focusRule = `Both approved vocalists of the duo are focal subjects in stable positions (first vocalist camera-left locked to @Image1, second vocalist camera-right locked to @Image2), never swapping sides or blending faces.${hasBand(c) ? ' Band if visible is softly out of focus.' : ''}`
      }
    } else {
      focusRule = 'Vocalist is the focal subject; band if visible is softly out of focus.'
    }
  } else if (shot === 'crowd') {
    focusRule = 'Audience is the focal subject; preserve true reverse geometry.'
  } else if (shot === 'rear' || shot === 'interaction') {
    focusRule = duo
      ? `Preserve both vocalists in their stable left/right positions, exact microphones and room orientation; do not mirror the ${acoustic ? 'acoustic set' : 'stage'}.`
      : `Preserve the exact microphone and orientation; do not mirror the ${acoustic ? 'acoustic set' : 'stage'}.`
  } else if (shot === 'band') {
    focusRule = `Official lineup: ${c.band || 'follow BandSheet'}. Musicians and instruments are the subjects.`
  } else {
    focusRule = 'Frame physical details only, no unrelated subjects.'
  }
  return [audienceRule, bandRule, focusRule].join(' ')
}

function assignDuoVocalFocuses(windows: SeedanceWindow[], vocalIndices: number[]): Map<number, SeedanceVocalistFocus> {
  const sorted = [...vocalIndices].sort((a, b) => a - b)
  const map = new Map<number, SeedanceVocalistFocus>()
  if (sorted.length === 0) return map
  if (sorted.length === 1) {
    map.set(sorted[0]!, 'both')
    return map
  }
  if (sorted.length === 2) {
    map.set(sorted[0]!, sectionKind(windows[sorted[0]!]!) === 'chorus' ? 'both' : 'primary')
    map.set(sorted[1]!, 'both')
    return map
  }
  const nonChorus: number[] = []
  for (let idx = 0; idx < sorted.length; idx += 1) {
    const winIdx = sorted[idx]!
    const kind = sectionKind(windows[winIdx]!)
    if (kind === 'chorus' || idx === sorted.length - 1) {
      map.set(winIdx, 'both')
    } else {
      nonChorus.push(winIdx)
    }
  }
  // Guarantee at least one primary, one secondary and one both across 3+ vocal takes.
  if (nonChorus.length >= 2) {
    nonChorus.forEach((winIdx, k) => {
      map.set(winIdx, k % 2 === 0 ? 'primary' : 'secondary')
    })
  } else {
    map.set(sorted[0]!, 'primary')
    map.set(sorted[1]!, 'secondary')
    for (let k = 2; k < sorted.length; k += 1) map.set(sorted[k]!, 'both')
  }
  return map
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
  const duoFocuses = isDuo(c) ? assignDuoVocalFocuses(windows, [...priority]) : new Map<number, SeedanceVocalistFocus>()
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
    const pool = selectShotPool(shot, c, duoFocuses.get(i))
    const variation = seed(c, shot)%pool.length + (used[shot] ?? 0)
    used[shot] = (used[shot] ?? 0)+1; prev=shot
    return directSeedanceShot(w, c, shot, variation, String(i+1).padStart(3,'0'), duoFocuses.get(i))
  })
}

function selectShotPool(shot: SeedanceShot, c: SeedanceArtContext, vocalist?: SeedanceVocalistFocus): ShotSpec[] {
  if (shot === 'vocal' && isDuo(c) && (vocalist ?? 'both') === 'both') {
    return isAcoustic(c) ? duoVocalAcousticShots : duoVocalShowShots
  }
  return isAcoustic(c) ? acousticShots[shot] : shots[shot]
}

function resolveShotReferences(shot: SeedanceShot, c: SeedanceArtContext, variation: number, vocalist?: SeedanceVocalistFocus): SeedanceRole[] {
  const allowed = availableSeedanceRoles(c)
  if (shot === 'vocal' && isDuo(c)) {
    const focus = vocalist ?? 'both'
    const base: SeedanceRole[] = focus === 'primary'
      ? ['singer', 'stage', 'microphone', 'band']
      : focus === 'secondary'
        ? ['co_singer', 'stage', 'microphone', 'band']
        : ['singer', 'co_singer', 'stage', 'microphone', 'band']
    return base.filter(r => allowed.includes(r))
  }
  if (shot === 'detail' && isDuo(c)) {
    const lead: SeedanceRole = Math.abs(variation) % 2 === 1 ? 'co_singer' : 'singer'
    return ([lead, 'stage', 'microphone'] as SeedanceRole[]).filter(r => allowed.includes(r))
  }
  return shotRoles[shot].filter(r => allowed.includes(r))
}

export function directSeedanceShot(
  w: SeedanceWindow,
  c: SeedanceArtContext,
  shot: SeedanceShot,
  variation: number,
  id: string,
  vocalist?: SeedanceVocalistFocus,
): Omit<SeedanceScene, 'audioPath' | 'videoPath'> {
  if (!availableSeedanceShots(c).includes(shot)) throw new Error('Esta tomada não pertence à configuração de produção.')
  const resolvedVocalist = isDuo(c) && shot === 'vocal' ? (vocalist ?? 'both') : undefined
  const pool = selectShotPool(shot, c, resolvedVocalist)
  const [lens, opening, motion, end] = pool[((variation % pool.length) + pool.length) % pool.length]!
  const references = resolveShotReferences(shot, c, variation, resolvedVocalist)
  const durationSec = roundMs(w.endSec-w.startSec)
  const generationSec = Math.max(8, Math.min(15, Math.ceil(durationSec-.00001)))
  const middle = Math.round(generationSec*.76)
  const roles: Record<SeedanceRole,string> = {
    singer: isDuo(c) ? 'exact first vocalist identity and wardrobe' : 'exact artist identity and wardrobe',
    co_singer: 'exact second vocalist identity and wardrobe',
    stage: isAcoustic(c) ? 'approved acoustic set geometry and warm lighting' : 'approved stage geometry and lighting',
    band: isAcoustic(c) ? 'exact acoustic band lineup and instruments' : 'exact band lineup and instruments',
    microphone: 'exact microphone',
    audience: isAcoustic(c) ? 'reverse intimate audience geography and appearance' : 'reverse audience geography and appearance',
  }
  const assignment = references.map((r,j) => `@Image${j+1} = ${roles[r]}`).join('; ')
  const headerTone = isAcoustic(c)
    ? 'Photorealistic continuous intimate acoustic live-session take, no abrupt cuts.'
    : 'Photorealistic continuous cinematic performance take, no abrupt cuts.'
  const vocalDirective = shot === 'vocal'
    ? resolvedVocalist === 'both'
      ? `Align mouth shapes, vocal harmonies, breaths, rests and syllable timing with @Audio1 for the singing vocalist(s) of the duo, never generic miming. ${w.lyric ? `Lyric context (audio authoritative): ${w.lyric}` : ''}`
      : `Align mouth shapes, breaths, rests and syllable timing with @Audio1, never generic miming. ${w.lyric ? `Lyric context (audio authoritative): ${w.lyric}` : ''}`
    : 'No readable lead-vocal mouth; physical gestures follow real audio rather than random miming.'
  const prompt = [
    `Seedance 2.0 | ${generationSec}s | 16:9 | ${headerTone}`,
    `References: ${assignment}. @Audio1 = exact original excerpt, authoritative musical timing. Preserve the actual performance; no invented lyrics, voices or sound events.`,
    seedanceVisualDirection(c),
    `Musical section: ${w.section}. ${musicalDirection(w, c)}`,
    `Camera: ${lens}; natural shutter, professional stabilized movement and optical depth. 0–2s: ${opening}. 2–${middle}s: ${motion}. ${middle}–${generationSec}s: ${end}.`,
    spatial(shot, c, resolvedVocalist),
    shot === 'band' ? instrumentDirection(c, variation) : '',
    shot === 'crowd' && sectionKind(w)==='chorus' ? 'Credible shared refrain: some attendees quietly mouth audible words or lift hands at different times, no added crowd vocal track or cloned movement.' : '',
    vocalDirective,
    'Natural micro-expressions, weight, hand anatomy, instrument mechanics, true optical parallax and stable exposure. No face morphing, cloned people, teleportation, extra limbs, text overlays or artificial zoom. Finish with a clean editorial handle.',
  ].filter(Boolean).join('\n')
  return { ...w, id, durationSec, generationSec, shot, ...(resolvedVocalist ? { vocalist: resolvedVocalist } : {}), references, prompt }
}
