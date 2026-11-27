const WELCOME_SHOWN_KEY = 'atlas.welcomeShown'
const PREMIERE_KEY = 'atlas.premiere.v2.0'
const LEGACY_PREMIERE_KEYS = ['atlas.premiere.v2']

function localDateKey(now = new Date()) {
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function shouldShowWelcome() {
  try {
    return localStorage.getItem(WELCOME_SHOWN_KEY) !== localDateKey()
  } catch {
    return true
  }
}

export function markWelcomeShownToday() {
  try {
    localStorage.setItem(WELCOME_SHOWN_KEY, localDateKey())
  } catch {
    /* sem localStorage a animação pode voltar na próxima abertura */
  }
}

export function shouldShowPremiereV2() {
  try {
    for (const key of LEGACY_PREMIERE_KEYS) localStorage.removeItem(key)
    return localStorage.getItem(PREMIERE_KEY) !== '1'
  } catch {
    return true
  }
}

export function markPremiereV2Seen() {
  try {
    localStorage.setItem(PREMIERE_KEY, '1')
  } catch {
    /* sem storage, a cena pode voltar ao reiniciar o app */
  }
}
