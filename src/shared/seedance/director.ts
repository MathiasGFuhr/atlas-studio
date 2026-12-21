/** Seedance takes use the original audio as guidance; generation time is not an edit guarantee. */
export const SEEDANCE_ROLES = ['singer', 'band', 'stage', 'microphone', 'audience'] as const
export type SeedanceRole = typeof SEEDANCE_ROLES[number]
export const SEEDANCE_ROLE_LABELS: Record<SeedanceRole, string> = {
  singer: 'CharacterSheet · cantor', band: 'CharacterSheet · banda', stage: 'Cenário',
  microphone: 'Microfone', audience: 'Plateia vista do palco',
}
export type SeedanceShot = 'vocal' | 'crowd' | 'band' | 'stage' | 'rear' | 'detail'
export const SEEDANCE_SHOT_LABELS: Record<SeedanceShot, string> = {
  vocal: 'Performance vocal', crowd: 'Plateia', band: 'Banda', stage: 'Plano geral',
  rear: 'Cantor de costas', detail: 'Detalhe',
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
export type SeedanceAnalyzeInput = { projectId: string; audioPath: string; brief: string; language: 'pt' | 'en' | 'es' | 'auto' }
export type SeedanceArtContext = { artist: string; brief: string; identity: string; band: string; equipment: string }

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

const continuity = (context: SeedanceArtContext) => [
  `Production: live concert by ${context.artist}. Art direction: ${context.brief || 'premium realistic indoor concert, coherent stage and practical lighting'}.`,
  'Photorealistic live concert photography, believable human anatomy, true optical depth, natural skin texture and fabric, physically plausible rigging, practical stage lighting and controlled haze.',
  'Maintain the exact approved identity, clothing, musicians, instruments, microphone, venue geometry, stage arrangement and lighting palette throughout. No invented musicians, costumes, logos or stage elements.',
].join(' ')

export function seedanceReferencePrompts(context: SeedanceArtContext): Record<SeedanceRole, string> {
  const common = continuity(context)
  return {
    singer: `${common} Create one clean production CharacterSheet for the lead vocalist, using the supplied official identity photo/CharacterSheet as identity authority. ${context.identity} Full body front, three-quarter, side and back, plus a sharp face close-up, all of the SAME person wearing one refined concert outfit; identical facial features, age, skin, hair, proportions, distinguishing marks and accessories. Neutral unobtrusive background, calibrated soft light, no text or duplicate performers in a panel, no collage bleeding.`,
    band: `${common} Create a professional full-body band identity sheet with the exact musicians and their correct instruments from the official BandSheet. ${context.band} One clearly separated portrait/standing view for each actual member, consistent faces and one coordinated show outfit each; preserve identity and instrument assignment, no invented member, no duplicated musician or instrument. Neutral set with even photographic light.`,
    stage: `${common} Wide frontal establishing photograph of the EMPTY concert stage from front-of-house, showing the actual complete stage floor, drum riser, instrument positions, LED wall, truss architecture, lighting fixtures and side access. Realistic premium venue; no performers and no audience in this image. Strong readable geometry, 16:9, camera at believable eye height. Preserve the set as the master spatial reference.`,
    microphone: `${common} Photorealistic product reference of one concert vocal microphone on neutral black backdrop: side and three-quarter views, textured metal grille, matte body and realistic dimensions. ${context.equipment} Match the official equipment if supplied; no hands, cable tangles, illegible text, or alternate models.`,
    audience: `${common} Use the approved stage reference as spatial authority. Camera positioned ON the concert stage looking OUT into the packed auditorium, stage edge or monitors visible low in foreground, crowd FACING the stage/camera with realistic varied faces and hands, seating and balconies consistent with the venue, practical light spilling from stage toward audience. No performer in front of the camera; absolutely no audience on stage or facing away from the stage; documentary concert photography, 16:9.`,
  }
}

const shots: Record<SeedanceShot, Array<{ lens: string; move: string; action: string }>> = {
  vocal: [
    { lens: '85mm medium close-up', move: 'slow controlled dolly toward the vocalist, tiny lateral arc', action: 'lead singer performs the audible phrase, mouth visible only while singing, authentic breath and facial expression, microphone naturally positioned' },
    { lens: '50mm three-quarter medium', move: 'smooth shoulder-height orbit from front to three-quarter', action: 'singer shapes the phrase with a single restrained free-hand gesture, grounded posture' },
    { lens: '70mm waist-up performance', move: 'subtle crane rise into a steady framing on the singer', action: 'vocalist delivers the emotional line naturally, eyes and hands responding to phrasing' },
    { lens: '100mm tight front-of-house telephoto', move: 'slow push-in with controlled focus breathing, no sudden zoom', action: 'vocalist projects a sustained phrase with believable breath support and closes the mouth only at the real pause' },
    { lens: '40mm low stage-side medium close-up', move: 'restrained tracking toward an eye-level finish', action: 'artist performs the last expressive phrase with natural chest movement and attention toward the audience' },
  ],
  crowd: [
    { lens: '35mm stage-to-audience medium-wide', move: 'gentle lateral slider along the stage edge', action: 'diverse audience members facing the stage, swaying, raising hands or applauding naturally; no readable mouths in foreground' },
    { lens: '85mm selective-focus reaction portrait', move: 'slow rack focus between two distinct attendees', action: 'authentic quiet emotional reaction, blinking and breathing, subtle warm light on faces' },
    { lens: '24mm elevated audience wide', move: 'deliberate crane ascent over the front rows, facing out from stage', action: 'crowd moves organically together, different individuals at different phases, no duplicated faces or synchronized clones' },
  ],
  band: [
    { lens: '50mm drummer-side medium', move: 'short slider around the side of the kit, with cymbal foreground parallax', action: 'actual drummer strikes kit and cymbals with physically correct alternating hands; musician remains on assigned riser' },
    { lens: '70mm over-shoulder guitar/keys', move: 'glide past the instrument into a medium profile', action: 'actual musician plays appropriate frets or keys with plausible rhythmic motion and correct fingering' },
    { lens: '35mm low side-stage band shot', move: 'controlled tracking past two musicians with practical depth', action: 'band members perform together using their assigned instruments without changing positions or adding players' },
  ],
  stage: [
    { lens: '24mm front-of-house wide', move: 'slow vertical jib reveal of real stage and lighting rig', action: 'light cues evolve with musical energy, crowd silhouettes in foreground, singers remain small and unidentifiable at mouth level' },
    { lens: '32mm balcony wide', move: 'smooth diagonal crane drift, stable horizon', action: 'complete concert architecture and believable live performance, no new set or changed screen art' },
  ],
  rear: [
    { lens: '35mm over-the-shoulder from behind singer', move: 'slow arc along the rear of the vocalist', action: 'singer looks toward crowd, gently acknowledges them; mouth is not visible, audience faces stage' },
    { lens: '50mm side-stage tracking', move: 'track with performer from rear three-quarter without crossing stage geometry', action: 'singer gestures or walks a few natural steps, microphone and costume unchanged, face never in readable singing close-up' },
  ],
  detail: [
    { lens: '100mm macro instrument detail', move: 'small controlled slider with shallow focus', action: 'close detail of real strings vibrating and hands playing, believable finger joints' },
    { lens: '70mm low stage detail', move: 'slow tilt from monitors and instrument cable to practical stage light', action: 'subtle moving pools of light and real haze, no abstract morphing' },
  ],
}
const refsForShot: Record<SeedanceShot, SeedanceRole[]> = {
  vocal: ['singer', 'stage', 'microphone'], crowd: ['audience', 'stage'], band: ['band', 'stage'],
  stage: ['stage', 'audience', 'singer', 'band'], rear: ['singer', 'stage', 'audience', 'microphone'], detail: ['band', 'stage'],
}

export function directSeedanceScenes(windows: SeedanceWindow[], context: SeedanceArtContext): Omit<SeedanceScene, 'audioPath' | 'videoPath'>[] {
  const vocalCandidates = windows.map((w, i) => ({ w, i })).filter(({ w }) => w.vocal)
  // Select the first and last vocal windows, and evenly spaced strong vocal moments.
  const priority = new Set<number>()
  const count = Math.min(5, vocalCandidates.length)
  for (let j = 0; j < count; j++) {
    const item = vocalCandidates[Math.round(j * (vocalCandidates.length - 1) / Math.max(1, count - 1))]
    if (item) priority.add(item.i)
  }
  const order: SeedanceShot[] = ['stage', 'crowd', 'band', 'rear', 'crowd', 'detail', 'band', 'stage', 'crowd', 'rear', 'band', 'detail']
  const used: Partial<Record<SeedanceShot, number>> = {}
  let brollIndex = 0
  return windows.map((window, i) => {
    const shot: SeedanceShot = priority.has(i) ? 'vocal' : order[brollIndex++ % order.length]!
    const variation = used[shot] ?? 0
    used[shot] = variation + 1
    return directSeedanceShot(window, context, shot, variation, String(i + 1).padStart(3, '0'))
  })
}


export function directSeedanceShot(window: SeedanceWindow, context: SeedanceArtContext, shot: SeedanceShot, variation: number, id: string): Omit<SeedanceScene, 'audioPath' | 'videoPath'> {
  const detail = shots[shot][variation % shots[shot].length]!
  const references = refsForShot[shot]
  const durationSec = roundMs(window.endSec - window.startSec)
  const generationSec = Math.max(8, Math.min(15, Math.ceil(durationSec - 0.00001)))
  const assignment = references.map((role, j) => `@Image${j + 1} = ${SEEDANCE_ROLE_LABELS[role]}`).join('; ')
  const prompt = [
    `Seedance 2.0 • ${generationSec}s • 16:9. One coherent cinematic live-concert take, no montage or abrupt cuts.`,
    `References: ${assignment}. @Audio1 = exact supplied excerpt of the original song. Use it to guide timing, intensity and movement; never replace or reinterpret the song.`,
    continuity(context),
    `Musical section: ${window.section}. Camera: ${detail.lens}; ${detail.move}. Performance: ${detail.action}.`,
    shot === 'vocal' ? `Match the audible words, syllables, pauses and mouth closures precisely; do not invent lyrics, hum or sing between phrases. ${window.lyric ? `Lyric context (audio is authoritative): ${window.lyric}` : ''}` : 'Keep all lead-vocal mouths outside readable close-ups; use authentic musical reactions without miming unrelated lyrics.',
    'Natural motion blur, stable handheld/gimbal character, practical lens response and no warping, face morphs, extra fingers, crowd inversion, teleportation, jump cuts, text overlays or artificial camera acceleration. Finish with a usable steady editorial handle.',
  ].join('\n')
  return { ...window, id, durationSec, generationSec, shot, references: [...references], prompt }
}
