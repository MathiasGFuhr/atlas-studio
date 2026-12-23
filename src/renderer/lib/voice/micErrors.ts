/** Tira o prefixo do Electron das mensagens que atravessam o IPC. */
export function cleanVoiceError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : String(err ?? '')
  return raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '').trim() || fallback
}

export function friendlyMicError(err: unknown): string {
  const name = err instanceof Error ? err.name : ''
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Permissão de microfone negada. Libere o acesso ao microfone nas configurações de privacidade do Windows.'
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'Nenhum microfone encontrado neste computador. Conecte um microfone e tente novamente.'
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'O microfone está ocupado por outro aplicativo. Feche o outro programa ou troque o dispositivo padrão do Windows.'
  }
  if (name === 'AbortError' || name === 'SecurityError') {
    return 'Não foi possível iniciar o microfone neste momento. Tente novamente.'
  }
  return cleanVoiceError(err, 'Não foi possível gravar ou transcrever o áudio.')
}
