/**
 * Abertura cinematográfica "Mergulho": regras de exibição e geometria da transição para a Sala de Estreia.
 *
 * - Exibida UMA vez por perfil (usuário da conta), inclusive para perfis que já existiam antes desta versão.
 * - Marca local por usuário, no mesmo padrão das aberturas anteriores (`welcomeVisibility.ts`): nenhum banco é alterado.
 * - Sem armazenamento disponível, a abertura não é forçada de novo a cada inicialização (falha segura para o usuário).
 */

// 2 = "Mergulho". Subir o número apresenta o filme novo uma vez a quem já viu o anterior.
export const FIRST_EXPERIENCE_VERSION = 2
export const FIRST_EXPERIENCE_REPLAY_EVENT = 'atlas:first-experience-replay'
const SEEN_PREFIX = `atlas.firstExperience.v${FIRST_EXPERIENCE_VERSION}:`
const SOUND_KEY = 'atlas.firstExperience.sound'

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

function storage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

export function firstExperienceKey(userId: string) {
  return `${SEEN_PREFIX}${userId.trim() || 'local'}`
}

export function shouldShowFirstExperience(userId: string, store: StorageLike | null = storage()): boolean {
  if (!store) return false
  try {
    return store.getItem(firstExperienceKey(userId)) == null
  } catch {
    return false
  }
}

export function markFirstExperienceSeen(userId: string, store: StorageLike | null = storage(), now = new Date()) {
  try {
    store?.setItem(firstExperienceKey(userId), now.toISOString())
  } catch {
    /* sem armazenamento: a abertura pode voltar, mas nunca bloqueia o app */
  }
}

export function readIntroSoundEnabled(store: StorageLike | null = storage()): boolean {
  try {
    return store?.getItem(SOUND_KEY) !== 'off'
  } catch {
    return true
  }
}

export function writeIntroSoundEnabled(enabled: boolean, store: StorageLike | null = storage()) {
  try {
    store?.setItem(SOUND_KEY, enabled ? 'on' : 'off')
  } catch {
    /* preferência só desta sessão */
  }
}

export function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

export type Rect = { x: number; y: number; width: number; height: number }

/** Retângulo de uma mídia `object-fit: cover` centralizada no viewport. */
export function coverRect(viewW: number, viewH: number, mediaW: number, mediaH: number): Rect {
  const s = Math.max(viewW / mediaW, viewH / mediaH)
  const width = mediaW * s
  const height = mediaH * s
  return { x: (viewW - width) / 2, y: (viewH - height) / 2, width, height }
}

/** Converte um retângulo nas coordenadas do vídeo (1920×1080) para pixels da tela, com `cover`. */
export function mapMediaRect(rect: Rect, viewW: number, viewH: number, mediaW = 1920, mediaH = 1080): Rect {
  const c = coverRect(viewW, viewH, mediaW, mediaH)
  const s = c.width / mediaW
  return { x: c.x + rect.x * s, y: c.y + rect.y * s, width: rect.width * s, height: rect.height * s }
}

/**
 * Detecta reprodução travada: sem avanço de tempo por mais de `stallMs` enquanto deveria estar tocando.
 * Pura para teste; o componente chama a cada tique com o `currentTime` atual.
 */
export function createStallDetector(stallMs = 1500) {
  let lastTime = -1
  let lastChange = 0
  return (currentTime: number, nowMs: number, playing: boolean): boolean => {
    if (!playing) {
      lastChange = nowMs
      return false
    }
    if (currentTime !== lastTime) {
      lastTime = currentTime
      lastChange = nowMs
      return false
    }
    return nowMs - lastChange > stallMs
  }
}
