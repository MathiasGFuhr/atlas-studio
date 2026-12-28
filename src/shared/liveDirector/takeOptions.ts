/**
 * Três direções de take para um bloco longo de canto, sempre sobre a mesma imagem aprovada.
 * A escolha é só uma frase no prompt de vídeo: não cria geração nem custo por si.
 */
export type LiveTakeOptionId = 'sustain' | 'approach' | 'stage'

export const LIVE_TAKE_OPTIONS: ReadonlyArray<{ id: LiveTakeOptionId; label: string; purpose: string; direction: string }> = [
  {
    id: 'sustain',
    label: 'Sustentado',
    purpose: 'Segura a emoção: câmera quase parada no enquadramento da imagem.',
    direction: 'Take direction: the camera holds the framing of the first frame in the same place with an almost imperceptible push-in; the singer breathes before strong phrases and closes the eyes on held notes; mouth stays fully visible, no cuts.',
  },
  {
    id: 'approach',
    label: 'Aproximação',
    purpose: 'Cresce com a música: avanço lento até o rosto e depois sustenta.',
    direction: 'Take direction: in the same place, one slow continuous push-in from the first frame toward the face as the voice builds, then hold the close framing; mouth stays fully visible, no cuts.',
  },
  {
    id: 'stage',
    label: 'Presença no palco',
    purpose: 'Situa no show: leve deslocamento lateral, o corpo se volta à banda e retorna.',
    direction: 'Take direction: in the same place, a gentle lateral camera drift keeps the face close while the singer turns the shoulders toward the band and returns to the microphone; mouth stays fully visible, no cuts.',
  },
]

/** A partir deste tempo um único movimento cansa e vale escolher a função do take. */
export const LIVE_TAKE_MIN_SECONDS = 15
const PROMPT_LIMIT = 4200

export const offersLiveTakeOptions = (scene: { requiresLipSync: boolean; durationSec: number }) =>
  scene.requiresLipSync && scene.durationSec >= LIVE_TAKE_MIN_SECONDS

export const liveTakeOptionId = (videoPrompt: string): LiveTakeOptionId | null =>
  LIVE_TAKE_OPTIONS.find((option) => videoPrompt.includes(option.direction))?.id ?? null

export function applyLiveTakeOption(videoPrompt: string, id: LiveTakeOptionId | null): string {
  const clean = LIVE_TAKE_OPTIONS.reduce((text, option) => text.replace(option.direction, ''), videoPrompt).trimEnd()
  const option = LIVE_TAKE_OPTIONS.find((item) => item.id === id)
  if (!option) return clean
  return `${clean.slice(0, PROMPT_LIMIT - option.direction.length - 1).trimEnd()} ${option.direction}`
}
