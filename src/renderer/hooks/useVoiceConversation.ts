import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { VoiceAudioMeta } from '@shared/voice/voiceInput'
import { getAtlasApi } from '../lib/api'
import { openMicCapture } from '../lib/voice/micCapture'
import { createSpeechOutput } from '../lib/voice/speechOutput'
import {
  VoiceConversationController,
  type VoiceConversationReply,
} from '../lib/voice/VoiceConversationController'

export interface UseVoiceConversationOptions {
  /** Envia a fala à IA deste chat e devolve a resposta. Deve rejeitar quando o envio falha. */
  send: (text: string, audio: VoiceAudioMeta | null) => Promise<VoiceConversationReply>
  /** Conversa e tela atuais. Quando muda, a conversa por voz termina e o microfone é liberado. */
  scopeKey: string
  approvalPending?: boolean
}

/** Conversa falada contínua, igual em todos os chats de IA: ouvir, transcrever, enviar, ler a resposta e ouvir de novo. */
export function useVoiceConversation(options: UseVoiceConversationOptions) {
  const latest = useRef(options)
  latest.current = options

  const [controller] = useState(
    () =>
      new VoiceConversationController({
        status: () => getAtlasApi().voice.status(),
        transcribe: (request) => getAtlasApi().voice.transcribe(request),
        deleteClip: (path) => getAtlasApi().voice.deleteClip(path),
        send: (text, audio) => latest.current.send(text, audio),
        approvalPending: () => latest.current.approvalPending === true,
        openMic: openMicCapture,
        speech: createSpeechOutput((request) => getAtlasApi().voice.speak(request)),
      }),
  )
  const state = useSyncExternalStore(controller.subscribe, controller.getState, controller.getState)

  // A limpeza roda ao trocar de conversa ou de tela e ao desmontar o painel.
  useEffect(() => () => controller.stop(), [controller, options.scopeKey])

  const returnFocusRef = useRef(false)
  return { controller, state, isActive: state.phase !== 'off', returnFocusRef }
}
