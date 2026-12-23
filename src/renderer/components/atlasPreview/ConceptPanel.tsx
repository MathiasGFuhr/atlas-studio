import { useEffect, useRef, useState } from 'react'
import { Loader2, RefreshCw, Send, Trash2, Undo2 } from 'lucide-react'
import { conceptOutdated } from '../../../shared/atlasPreview/concept'
import type { PreviewConceptIdea } from '../../../shared/atlasPreview/contracts'
import { composeVoiceAndText, type VoiceAudioMeta } from '../../../shared/voice/voiceInput'
import { useVoiceConversation } from '../../hooks/useVoiceConversation'
import { useVoiceRecorder } from '../../hooks/useVoiceRecorder'
import { getAtlasApi } from '../../lib/api'
import { VoiceAudioPlayer } from '../voice/VoiceAudioPlayer'
import { VoiceErrorNotice, VoiceRecordButton, VoiceRecordingBar } from '../voice/VoiceComposerControls'
import { VoiceConversationButton, VoiceConversationPanel } from '../voice/VoiceConversation'
import { Button, Field } from './controls'
import { conceptErrorText, type PreviewConceptState } from './usePreviewConcept'

type TextKey = Exclude<keyof PreviewConceptIdea, 'moments'>
const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

export const conceptStageText = { music: 'Ouvindo e analisando a música…', idea: 'Escrevendo a ideia do clipe…' }

function ideaFields(concept: Pick<PreviewConceptState, 'config'>, singer: string): { key: TextKey; label: string; max: number }[] {
  const { formation, withBand, audience } = concept.config
  return [
    { key: 'story', label: 'O que vai acontecer', max: 1500 },
    { key: 'mood', label: 'Sentimento e energia', max: 500 },
    { key: 'wardrobeSinger', label: `Roupa · ${singer}`, max: 700 },
    ...(formation === 'duo' ? [{ key: 'wardrobeSecond' as const, label: 'Roupa · segundo cantor', max: 700 }] : []),
    ...(withBand ? [{ key: 'wardrobeBand' as const, label: 'Roupa · banda', max: 700 }] : []),
    { key: 'scenery', label: 'Cenário', max: 900 },
    { key: 'props', label: 'Microfone e objetos de cena', max: 500 },
    { key: 'lighting', label: 'Luz', max: 500 },
    { key: 'palette', label: 'Cores', max: 300 },
    { key: 'camera', label: 'Jeito de filmar', max: 600 },
    ...(audience ? [{ key: 'audience' as const, label: 'Plateia', max: 500 }] : []),
  ]
}

export function ConceptPanel({ concept, singer, disabled }: { concept: PreviewConceptState; singer: string; disabled: boolean }) {
  const { idea, stage } = concept
  const locked = disabled || stage !== null
  if (!idea) return null

  const outdated = conceptOutdated(concept.ideaConfig, concept.config)
  const askSafely = (text?: string) => void concept.ask(text).catch((e) => concept.setError(conceptErrorText(e)))

  return (
    <section className="ap-panel" aria-label="Ideia do clipe">
      <div className="ap-panel-head">
        <div>
          <h2>Ideia do clipe</h2>
          <p>Mude qualquer texto aqui ou converse com a IA. A prévia será gerada com o que estiver escrito.</p>
        </div>
        <div className="ap-stage-toolbar">
          {concept.previous && <Button secondary disabled={locked} onClick={concept.undo}><Undo2 size={14} /> Voltar à anterior</Button>}
          <Button secondary disabled={locked} onClick={() => askSafely()}><RefreshCw size={14} /> Outra ideia</Button>
        </div>
      </div>
      {outdated && (
        <div className="ap-reconcile-box" role="status">
          <div><strong>Você mudou as escolhas depois desta ideia</strong><p>Peça à IA para adaptar, ou ajuste os textos à mão.</p></div>
          <Button secondary disabled={locked} onClick={() => askSafely('Adapte a ideia às escolhas atuais de apresentação, formação, banda e plateia.')}>Adaptar a ideia</Button>
        </div>
      )}
      <div className="ap-concept">
        <div className="ap-concept-fields">
          <Field label="Nome da ideia"><input maxLength={120} disabled={locked} value={idea.title} onChange={(e) => concept.changeIdea({ title: e.target.value })} /></Field>
          {ideaFields(concept, singer).map((f) => (
            <Field key={f.key} label={f.label}>
              <textarea rows={2} maxLength={f.max} disabled={locked} value={idea[f.key]} onChange={(e) => concept.changeIdea({ [f.key]: e.target.value })} />
            </Field>
          ))}
          {idea.moments.length > 0 && (
            <div className="ap-concept-moments">
              <h3>Momentos da música</h3>
              <ol>
                {idea.moments.map((m, i) => {
                  const change = (patch: Partial<typeof m>) => concept.changeIdea({ moments: idea.moments.map((old, n) => (n === i ? { ...old, ...patch } : old)) })
                  const when = `${clock(m.start)} a ${clock(m.end)}`
                  return (
                    <li key={`${m.start}-${m.end}-${i}`}>
                      <span className="ap-time">{when}</span>
                      <div>
                        <input aria-label={`Nome do momento de ${when}`} maxLength={80} disabled={locked} value={m.title} onChange={(e) => change({ title: e.target.value })} />
                        <textarea aria-label={`O que aparece de ${when}`} rows={2} maxLength={400} disabled={locked} value={m.idea} onChange={(e) => change({ idea: e.target.value })} />
                      </div>
                      <Button secondary disabled={locked} aria-label={`Remover momento de ${when}`} title="Remover momento" onClick={() => concept.changeIdea({ moments: idea.moments.filter((_, n) => n !== i) })}><Trash2 size={13} /></Button>
                    </li>
                  )
                })}
              </ol>
            </div>
          )}
        </div>
        <ConceptChat concept={concept} disabled={disabled} />
      </div>
      {concept.basis.length > 0 && <p className="ap-caption">Base da ideia: {concept.basis.join(', ')}{concept.provider ? ` · ${concept.provider}` : ''}</p>}
    </section>
  )
}

function ConceptChat({ concept, disabled }: { concept: PreviewConceptState; disabled: boolean }) {
  const [input, setInput] = useState('')
  const inputRef = useRef(input)
  inputRef.current = input
  const threadRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const voice = useVoiceRecorder()
  const sending = concept.stage !== null
  const locked = disabled || sending

  useEffect(() => {
    const el = threadRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [concept.messages.length, sending])

  async function send(raw: string, audio: VoiceAudioMeta | null = null) {
    const text = raw.trim().slice(0, 4000)
    if (!text) return
    setInput('')
    try {
      await concept.ask(text, audio)
    } catch (e) {
      setInput(text)
      concept.setError(conceptErrorText(e))
    }
  }
  const sendRef = useRef(send)
  sendRef.current = send

  const conversation = useVoiceConversation({
    scopeKey: 'preview-concept',
    send: async (text, audio) => {
      if (disabled) throw new Error('Aguarde a operação atual terminar e tente de novo.')
      const snap = await concept.ask(text.slice(0, 4000), audio)
      return { text: snap.messages.filter((m) => m.role === 'assistant').at(-1)?.text ?? '' }
    },
  })

  async function stopToEdit() {
    const res = await voice.stopAndTranscribe()
    if (!res) return
    setInput((prev) => composeVoiceAndText(prev, res.text))
    // Vira texto editável: a gravação não é mais necessária.
    if (res.audioPath) void getAtlasApi().voice.deleteClip(res.audioPath).catch(() => undefined)
    textareaRef.current?.focus()
  }
  async function sendRecording() {
    const res = await voice.stopAndTranscribe()
    if (!res) return
    const audio = res.audioPath ? { path: res.audioPath, durationSec: res.durationSec, ...(res.mimeType ? { mimeType: res.mimeType } : {}) } : null
    await sendRef.current(composeVoiceAndText(inputRef.current, res.text), audio)
  }

  return (
    <aside className="ap-chat ap-concept-chat" aria-label="Conversa sobre a ideia">
      <h3>Converse sobre a ideia</h3>
      <div className="ap-chat-thread" ref={threadRef}>
        {concept.messages.map((m) => (
          <div key={m.id} className={'ap-chat-msg ap-chat-msg-' + m.role}>
            <div className="ap-chat-msg-head"><span>{m.role === 'user' ? 'Você' : 'Diretor IA'}</span></div>
            {m.voiceAudio ? <VoiceAudioPlayer audio={m.voiceAudio} variant="bubble" /> : null}
            <p className="ap-chat-msg-text">{m.text}</p>
          </div>
        ))}
        {concept.stage && <p className="ap-chat-empty" role="status"><Loader2 size={14} className="ap-spin" /> {conceptStageText[concept.stage]}</p>}
      </div>
      <form className="ap-chat-composer" onSubmit={(e) => { e.preventDefault(); if (!locked) void send(input) }}>
        <VoiceErrorNotice message={voice.error} onDismiss={voice.clearError} />
        <VoiceRecordingBar
          status={voice.status} elapsedSec={voice.elapsedSec} levels={voice.levels} compact canSendDirect={!locked}
          onCancel={voice.cancelRecording} onStopToEdit={() => void stopToEdit()} onSendDirect={() => void sendRecording()}
        />
        <VoiceConversationPanel conversation={conversation} />
        <textarea
          ref={textareaRef} rows={2} maxLength={4000} aria-label="Mensagem sobre a ideia" value={input} disabled={locked}
          placeholder="Ex.: troca o chapéu, deixa o cenário à noite…"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              if (!locked && !voice.isActive) void send(input)
            }
          }}
        />
        <div className="ap-chat-composer-actions">
          {!voice.isActive && !conversation.isActive ? <>
            <VoiceRecordButton size="icon" disabled={locked} onClick={() => void voice.startRecording()} />
            <VoiceConversationButton conversation={conversation} disabled={locked} />
          </> : null}
          <Button secondary type="submit" disabled={locked || voice.isActive || !input.trim()}><Send size={14} /> Enviar</Button>
        </div>
      </form>
    </aside>
  )
}

/** Depois de iniciada a produção, a ideia aprovada fica só para consulta. */
export function ApprovedConcept({ idea, singer, config }: { idea: PreviewConceptIdea; singer: string; config: PreviewConceptState['config'] }) {
  return (
    <details className="ap-panel ap-concept-approved">
      <summary>Ideia aprovada: {idea.title}</summary>
      <dl>
        {ideaFields({ config }, singer).filter((f) => idea[f.key]).map((f) => <div key={f.key}><dt>{f.label}</dt><dd>{idea[f.key]}</dd></div>)}
        {idea.moments.map((m, i) => <div key={i}><dt>{clock(m.start)} a {clock(m.end)}{m.title ? ` · ${m.title}` : ''}</dt><dd>{m.idea}</dd></div>)}
      </dl>
    </details>
  )
}
