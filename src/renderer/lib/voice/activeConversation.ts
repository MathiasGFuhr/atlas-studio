/** Só um microfone por vez no app: abrir a conversa ou gravar em um chat encerra a conversa dos outros. */
let active: { owner: object; stop: () => void } | null = null

export function claimVoiceConversation(owner: object, stop: () => void): void {
  const previous = active
  active = { owner, stop }
  if (previous && previous.owner !== owner) previous.stop()
}

export function releaseVoiceConversation(owner: object): void {
  if (active?.owner === owner) active = null
}

export function stopActiveVoiceConversation(): void {
  active?.stop()
}
