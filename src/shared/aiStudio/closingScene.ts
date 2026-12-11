/**
 * Cena final própria de cada clipe ("Encerramento").
 *
 * Todo vídeo termina numa cena criada pela IA para aquela música (conceito, letra e fim emocional),
 * nunca num modelo fixo igual para todos. A cena é um B-roll do storyboard: no modo automático o
 * Flow gera; no modo manual ela aparece em "Criar no Flow". A frase final e os créditos (artista e
 * banda) entram discretos por cima dessa cena, sem emblema nem fundo preto fixos.
 */
import type { StoryboardSceneSpec } from './storyboardEngine'

/** Abaixo disso (vinhetas, testes curtos) o clipe não ganha cena nem créditos de encerramento. */
export const CLOSING_SCENE_MIN_MASTER_SEC = 45
export const CLOSING_SCENE_MIN_SEC = 4
/** Alvo de duração: cabe num vídeo do Flow (até 8 s) mesmo se a cena anterior for absorvida. */
export const CLOSING_SCENE_TARGET_SEC = 7
export const CLOSING_SCENE_MAX_SEC = 8.2
/** Uma cena cortada para abrir espaço precisa manter pelo menos isto; senão é absorvida pelo encerramento. */
const MIN_TRIMMED_SCENE_SEC = 1

export interface ClosingSceneDirection {
  flowPrompt: string
  veoPrompt: string
  finalMessage: string
  finalSubMessage: string
  qcCriteria: string[]
  source: 'ai' | 'fallback'
}

export interface ClosingSceneAttributes {
  closingScene: true
  closingMessage: string
  closingSubMessage: string
  closingDirectionSource: 'ai' | 'fallback'
}

const round3 = (v: number) => Math.round(v * 1000) / 1000

/**
 * Janela da cena final: começa depois da última linha cantada (quando o fim é instrumental),
 * com no máximo ~7 s e no mínimo 4 s, sempre terminando no fim exato do áudio master.
 */
export function planClosingSceneWindow(input: {
  masterDurationSec: number
  lastVocalEndSec: number | null
}): { startSec: number; endSec: number } | null {
  const dur = input.masterDurationSec
  if (!Number.isFinite(dur) || dur < CLOSING_SCENE_MIN_MASTER_SEC) return null
  const afterVocals = input.lastVocalEndSec != null && Number.isFinite(input.lastVocalEndSec) ? input.lastVocalEndSec : 0
  let start = Math.max(afterVocals, dur - CLOSING_SCENE_TARGET_SEC)
  start = Math.min(start, dur - CLOSING_SCENE_MIN_SEC)
  return { startSec: round3(Math.max(0, start)), endSec: round3(dur) }
}

/**
 * Abre espaço para a cena final no fim do storyboard (cenas em ordem cronológica): corta a cena que
 * cruza o início do encerramento e remove as que caem dentro dele. Uma sobra menor que 1 s é
 * absorvida pelo encerramento, desde que ele continue cabendo num vídeo do Flow.
 * Performances preservam a janela de geração (só o corte de edição encolhe); B-rolls encolhem junto.
 */
export function fitClosingSceneWindow(
  scenes: StoryboardSceneSpec[],
  window: { startSec: number; endSec: number },
  formatAudioWindowLabel: (genStart: number, genEnd: number, syncOffset: number) => string,
): { kept: StoryboardSceneSpec[]; startSec: number; droppedSceneNumbers: number[] } {
  let start = window.startSec
  const kept: StoryboardSceneSpec[] = []
  const dropped: number[] = []
  const ordered = [...scenes].sort((a, b) => a.editStartSec - b.editStartSec)
  for (const sc of ordered) {
    if (sc.editEndSec <= start + 0.001) {
      kept.push(sc)
      continue
    }
    if (sc.editStartSec >= start - 0.001) {
      dropped.push(sc.sceneNumber)
      continue
    }
    const remaining = start - sc.editStartSec
    const absorbable = window.endSec - sc.editStartSec <= CLOSING_SCENE_MAX_SEC
    if (remaining < MIN_TRIMMED_SCENE_SEC && absorbable) {
      start = sc.editStartSec
      dropped.push(sc.sceneNumber)
      continue
    }
    const trimmed: StoryboardSceneSpec = { ...sc, editEndSec: round3(start), editDurationSec: round3(remaining) }
    if (sc.category === 'NARRATIVE_BROLL') {
      trimmed.genStartSec = trimmed.editStartSec
      trimmed.genEndSec = trimmed.editEndSec
      trimmed.generationDurationSec = round3(Math.max(0.5, trimmed.genEndSec - trimmed.genStartSec))
      trimmed.syncOffsetSec = 0
      trimmed.audioWindowLabel = formatAudioWindowLabel(trimmed.genStartSec, trimmed.genEndSec, 0)
    }
    kept.push(trimmed)
  }
  return { kept, startSec: round3(start), droppedSceneNumbers: dropped }
}

export function isClosingSceneAttributes(attributes: unknown): boolean {
  return Boolean(attributes && typeof attributes === 'object' && (attributes as Record<string, unknown>).closingScene === true)
}

export function readClosingSceneMessage(
  attributes: unknown,
): { finalMessage: string; finalSubMessage: string } | null {
  if (!isClosingSceneAttributes(attributes)) return null
  const a = attributes as Record<string, unknown>
  const finalMessage = String(a.closingMessage ?? '').trim()
  if (!finalMessage) return null
  return { finalMessage, finalSubMessage: String(a.closingSubMessage ?? '').trim() }
}

const clip = (raw: string | null | undefined, max: number) => {
  const s = String(raw ?? '').replace(/\s+/g, ' ').trim()
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s
}

/**
 * Reserva quando a IA não responde: ainda única do vídeo, porque nasce do conceito, do fim
 * planejado (ato final), do ambiente da Bíblia Visual e da última linha da letra.
 */
export function buildFallbackClosingDirection(input: {
  songTitle: string
  conceptTitle?: string | null
  outroIntent?: string | null
  environment?: string | null
  lighting?: string | null
  palette?: string[] | null
  lastLyricLine?: string | null
}): ClosingSceneDirection {
  const title = clip(input.songTitle, 80) || 'esta canção'
  const env = clip(input.environment, 320)
  const outro = clip(input.outroIntent, 280)
  const lighting = clip(input.lighting, 200)
  const palette = (input.palette ?? []).map((p) => clip(p, 40)).filter(Boolean).slice(0, 4).join(', ')
  const scene = [
    `Final closing shot of the music video "${title}"`,
    outro ? `visualizing the ending: ${outro}` : 'a quiet symbolic resolution of the story',
    env ? `set in ${env}` : '',
    lighting ? `lighting: ${lighting}` : 'soft natural evening light',
    palette ? `palette: ${palette}` : '',
    'wide contemplative composition with calm negative space in the lower third for end credits',
    'no people singing, no musicians playing instruments, no text, no logos',
    'photorealistic, clean air, cinematic depth of field',
  ]
    .filter(Boolean)
    .join(', ')
  const lyric = clip(input.lastLyricLine, 120)
  return {
    flowPrompt: `${scene}.`,
    veoPrompt: `${scene}. Very slow steady push-in or gentle drift, natural subtle motion only (wind, light shifting), the image settles into stillness at the end.`,
    finalMessage: lyric ? `“${lyric}”` : `Que “${title}” continue ecoando em você.`,
    finalSubMessage: 'Obrigado por assistir até o fim.',
    qcCriteria: [
      'Mesmo ambiente, paleta e luz do restante do clipe',
      'Sem pessoas cantando nem músicos tocando',
      'Espaço calmo no terço inferior para os créditos',
      'Sem textos, logos ou marcas d’água na imagem',
    ],
    source: 'fallback',
  }
}
