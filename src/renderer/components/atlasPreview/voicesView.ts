import type { PreviewAutomaticConfig } from '../../../shared/atlasPreview/contracts'
import type { PreviewVoiceNames, PreviewVoiceSnapshot } from '../../../shared/atlasPreview/voices'

/** Motivo que impede criar as imagens, ou null quando está liberado. */
export function voicesBlock(config: PreviewAutomaticConfig, voices: PreviewVoiceSnapshot | null): string | null {
  // No solo a lista só melhora as cenas da plateia: espera a escuta em andamento, sem exigir conferência.
  if (config.formation !== 'duo') return config.audience && voices?.status === 'listening' && !voices.secondaryChannelId ? 'O Atlas ainda está ouvindo onde a plateia canta.' : null
  if (!voices || voices.status === 'idle') return 'Falta descobrir quem canta cada trecho.'
  if (voices.secondaryChannelId !== config.secondaryChannelId) return 'O segundo cantor mudou. Ouça a música de novo.'
  if (voices.status === 'failed') return 'Falta descobrir quem canta cada trecho.'
  if (voices.status === 'listening') return 'O Antigravity ainda está ouvindo a música.'
  return voices.status === 'review' ? 'Confira quem canta cada trecho.' : null
}

/** Primeiro nome, quando ele basta para distinguir os dois. */
export function buttonNames(primary: string, secondary: string): PreviewVoiceNames {
  const first = (name: string) => name.trim().split(/\s+/)[0]
  return first(primary).toLowerCase() === first(secondary).toLowerCase() ? { primary, secondary } : { primary: first(primary), secondary: first(secondary) }
}
