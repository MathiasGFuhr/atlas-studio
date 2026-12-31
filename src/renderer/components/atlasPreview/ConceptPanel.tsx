import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Loader2, RefreshCw, Send, Trash2, Undo2 } from 'lucide-react'
import { conceptOutdated } from '../../../shared/atlasPreview/concept'
import type { PreviewConceptIdea } from '../../../shared/atlasPreview/contracts'
import { isFree } from '../../../shared/atlasPreview/presentations'
import { composeVoiceAndText, type VoiceAudioMeta } from '../../../shared/voice/voiceInput'
import { useVoiceConversation } from '../../hooks/useVoiceConversation'
import { useVoiceRecorder } from '../../hooks/useVoiceRecorder'
import { getAtlasApi } from '../../lib/api'
import { VoiceAudioPlayer } from '../voice/VoiceAudioPlayer'
import { VoiceErrorNotice, VoiceRecordButton, VoiceRecordingBar } from '../voice/VoiceComposerControls'
import { VoiceConversationButton, VoiceConversationPanel } from '../voice/VoiceConversation'
import { Button } from './controls'
import { conceptErrorText, type PreviewConceptState } from './usePreviewConcept'

type TextKey = Exclude<keyof PreviewConceptIdea, 'moments' | 'objects' | 'places'>
const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

export const conceptStageText = { music: 'Ouvindo e analisando a música…', idea: 'Escrevendo a ideia do clipe…' }

function ideaFields(concept: Pick<PreviewConceptState, 'config'>, singer: string, hasPlaces: boolean): { key: TextKey; label: string; max: number }[] {
  const { formation, withBand, audience, presentation } = concept.config
  const free = isFree(presentation)
  return [
    { key: 'story', label: 'O que vai acontecer', max: 1500 },
    ...(free ? [{ key: 'format' as const, label: 'Formato do clipe', max: 80 }] : []),
    { key: 'mood', label: 'Sentimento e energia', max: 500 },
    { key: 'wardrobeSinger', label: `Roupa · ${singer}`, max: 1000 },
    ...(formation === 'duo' ? [{ key: 'wardrobeSecond' as const, label: 'Roupa · segundo cantor', max: 1000 }] : []),
    ...(withBand ? [{ key: 'wardrobeBand' as const, label: 'Roupa · banda', max: 1800 }] : []),
    // Com lugares próprios, o que vale é o texto de cada um.
    ...(free && hasPlaces ? [] : [{ key: 'scenery' as const, label: 'Cenário', max: 900 }]),
    { key: 'props', label: free ? 'Objetos de cena' : 'Microfone e objetos de cena', max: 500 },
    { key: 'lighting', label: 'Luz', max: 500 },
    { key: 'palette', label: 'Cores', max: 300 },
    { key: 'camera', label: 'Jeito de filmar', max: 600 },
    ...(audience ? [{ key: 'audience' as const, label: 'Plateia', max: 500 }] : []),
  ]
}

const TRECHOS: readonly [RegExp, string][] = [
  [/intro|abertura/i, 'intro'], [/pr[ée].?refr/i, 'pre'], [/refr/i, 'refrao'], [/verso|estrofe/i, 'verso'],
  [/ponte|bridge/i, 'ponte'], [/solo|instrumental/i, 'solo'], [/final|encerra|outro/i, 'final'], [/fala/i, 'fala'],
]
const trechoOf = (title: string): string | undefined => TRECHOS.find(([test]) => test.test(title))?.[1]

/** Texto para ler; vira campo só quando a pessoa pede para mudar. */
function EditableText({ label, value, max, locked, short, onChange }: { label: string; value: string; max: number; locked: boolean; short: boolean; onChange: (value: string) => void }) {
  const [editing, setEditing] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const close = () => { setEditing(false); requestAnimationFrame(() => button.current?.focus()) }
  return (
    <div className="ap-idea-text">
      <div className="ap-idea-text-head">
        <h3>{label}</h3>
        <button ref={button} type="button" className="ap-link" disabled={locked} aria-expanded={editing} aria-label={`${editing ? 'Concluir' : 'Mudar'}: ${label}`} onClick={() => (editing ? close() : setEditing(true))}>{editing ? 'Pronto' : 'Mudar'}</button>
      </div>
      {editing
        ? <textarea autoFocus aria-label={label} rows={3} maxLength={max} disabled={locked} value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close() } }} />
        : <p className={short ? 'ap-idea-short' : undefined}>{value.trim() || 'Ainda sem texto.'}</p>}
    </div>
  )
}

function IdeaMoments({ concept, idea, locked }: { concept: PreviewConceptState; idea: PreviewConceptIdea; locked: boolean }) {
  const [picked, setPicked] = useState<number | null>(null)
  if (!idea.moments.length) return null
  const moment = picked === null ? undefined : idea.moments[picked]
  const when = (m: { start: number; end: number }) => `${clock(m.start)} a ${clock(m.end)}`
  const change = (patch: Partial<PreviewConceptIdea['moments'][number]>) => concept.changeIdea({ moments: idea.moments.map((old, n) => (n === picked ? { ...old, ...patch } : old)) })
  return (
    <section className="ap-idea-moments" aria-label="Momentos da música">
      <h3>O que acontece em cada momento da música</h3>
      <div className="ap-moment-strip">
        {idea.moments.map((m, i) => (
          <button
            key={`${m.start}-${m.end}-${i}`} type="button" aria-pressed={i === picked} aria-label={`${when(m)}: ${m.title || 'momento sem nome'}`} title={`${when(m)} · ${m.title}`}
            data-trecho={trechoOf(m.title)} style={{ flexGrow: Math.max(1, m.end - m.start) }} onClick={() => setPicked(i === picked ? null : i)}
          >{m.title || clock(m.start)}</button>
        ))}
      </div>
      {moment ? (
        <div className="ap-moment-open">
          <div className="ap-idea-text-head"><span className="ap-time">{when(moment)}</span><button type="button" className="ap-link" disabled={locked} aria-label={`Remover momento de ${when(moment)}`} onClick={() => { concept.changeIdea({ moments: idea.moments.filter((_, n) => n !== picked) }); setPicked(null) }}><Trash2 size={13} /> Remover</button></div>
          <input aria-label={`Nome do momento de ${when(moment)}`} maxLength={80} disabled={locked} value={moment.title} onChange={(e) => change({ title: e.target.value })} />
          <textarea aria-label={`O que aparece de ${when(moment)}`} rows={3} maxLength={400} disabled={locked} value={moment.idea} onChange={(e) => change({ idea: e.target.value })} />
        </div>
      ) : <p className="ap-hint">Clique num momento para ler ou mudar.</p>}
    </section>
  )
}

function IdeaPlaces({ concept, idea, locked }: { concept: PreviewConceptState; idea: PreviewConceptIdea; locked: boolean }) {
  const places = idea.places ?? []
  if (!places.length || !isFree(concept.config.presentation)) return null
  return (
    <section className="ap-idea-moments" aria-label="Lugares do clipe">
      <h3>{places.length > 1 ? 'Lugares do clipe' : 'Lugar do clipe'}</h3>
      <div className="ap-idea-facts">
        {places.map((place, i) => (
          <div key={place.name}>
            <EditableText short={false} label={place.name} value={place.look} max={500} locked={locked} onChange={(look) => concept.changeIdea({ places: places.map((old, n) => (n === i ? { ...old, look } : old)) })} />
            {places.length > 1 && <button type="button" className="ap-link" disabled={locked} aria-label={`Remover lugar: ${place.name}`} onClick={() => concept.changeIdea({ places: places.filter((_, n) => n !== i) })}><Trash2 size={13} /> Remover</button>}
          </div>
        ))}
      </div>
      <p className="ap-hint">Cada lugar ganha uma imagem no Visual, para sair igual em todas as cenas. Para trocar um deles, peça na conversa.</p>
    </section>
  )
}

function IdeaObjects({ concept, idea, locked }: { concept: PreviewConceptState; idea: PreviewConceptIdea; locked: boolean }) {
  const objects = idea.objects ?? []
  if (!objects.length) return null
  return (
    <section className="ap-idea-moments" aria-label="Objetos que se repetem">
      <h3>Objetos que aparecem em mais de uma cena</h3>
      <div className="ap-idea-facts">
        {objects.map((o, i) => (
          <div key={o.name}>
            <EditableText short={false} label={o.name} value={o.look} max={400} locked={locked} onChange={(look) => concept.changeIdea({ objects: objects.map((old, n) => (n === i ? { ...old, look } : old)) })} />
            <button type="button" className="ap-link" disabled={locked} aria-label={`Remover objeto: ${o.name}`} onClick={() => concept.changeIdea({ objects: objects.filter((_, n) => n !== i) })}><Trash2 size={13} /> Remover</button>
          </div>
        ))}
      </div>
      <p className="ap-hint">Cada um ganha uma imagem no Visual, para sair igual em todas as cenas. Para incluir outro, peça na conversa.</p>
    </section>
  )
}

const MAIN_TEXTS: readonly TextKey[] = ['format', 'wardrobeSinger', 'scenery', 'lighting', 'camera']

export function ConceptPanel({ concept, singer, disabled, aiPicker }: { concept: PreviewConceptState; singer: string; disabled: boolean; aiPicker?: ReactNode }) {
  const { idea, stage } = concept
  const [showAll, setShowAll] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const locked = disabled || stage !== null
  if (!idea) return null

  const outdated = conceptOutdated(concept.ideaConfig, concept.config)
  const askSafely = (text?: string) => void concept.ask(text).catch((e) => concept.setError(conceptErrorText(e)))
  const fields = ideaFields(concept, singer, Boolean(idea.places?.length))
  const [story, ...others] = fields
  const text = (f: (typeof fields)[number]) => <EditableText key={f.key} short={!showAll && f.key !== 'story'} label={f.label} value={idea[f.key] ?? ''} max={f.max} locked={locked} onChange={(value) => concept.changeIdea({ [f.key]: value })} />

  return (
    <section className="ap-idea" aria-label="Ideia do clipe">
      <div className="ap-idea-main">
        {outdated && (
          <div className="ap-notice-line" role="status">
            <p><strong>Você mudou as escolhas depois desta ideia.</strong> A IA pode adaptar os textos.</p>
            <Button secondary disabled={locked} onClick={() => askSafely('Adapte a ideia às escolhas atuais de apresentação, formação, banda e plateia.')}>Adaptar a ideia</Button>
          </div>
        )}
        <div className="ap-idea-title">
          {renaming
            ? <input autoFocus aria-label="Nome da ideia" maxLength={120} disabled={locked} value={idea.title} onChange={(e) => concept.changeIdea({ title: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') setRenaming(false) }} />
            : <h2>{idea.title || 'Ideia sem nome'}</h2>}
          <button type="button" className="ap-link" disabled={locked} aria-label={renaming ? 'Concluir: nome da ideia' : 'Mudar: nome da ideia'} onClick={() => setRenaming((v) => !v)}>{renaming ? 'Pronto' : 'Mudar nome'}</button>
        </div>
        <div className="ap-idea-story">{story && text(story)}</div>
        <div className="ap-idea-facts">{others.filter((f) => showAll || MAIN_TEXTS.includes(f.key)).map(text)}</div>
        <button type="button" className="ap-link" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
          {showAll ? 'Mostrar só o resumo' : `Ler tudo, com ${others.filter((f) => !MAIN_TEXTS.includes(f.key)).map((f) => f.label.replace(/^Roupa · /, 'roupa da ').replace('roupa da segundo', 'roupa do segundo').toLowerCase()).join(', ')}`}
        </button>
        <IdeaPlaces concept={concept} idea={idea} locked={locked} />
        <IdeaObjects concept={concept} idea={idea} locked={locked} />
        <IdeaMoments concept={concept} idea={idea} locked={locked} />
        {concept.basis.length > 0 && <p className="ap-hint">Base da ideia: {concept.basis.join(', ')}{concept.provider ? ` · ${concept.provider}` : ''}</p>}
      </div>
      <ConceptChat
        concept={concept} disabled={disabled}
        tools={<>
          {aiPicker}
          <Button secondary disabled={locked} onClick={() => askSafely()}><RefreshCw size={14} /> Outra ideia</Button>
          {concept.previous && <Button secondary disabled={locked} onClick={concept.undo}><Undo2 size={14} /> Voltar à anterior</Button>}
        </>}
      />
    </section>
  )
}

function ConceptChat({ concept, disabled, tools }: { concept: PreviewConceptState; disabled: boolean; tools: ReactNode }) {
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
      <h3>Quer mudar algo? É só pedir</h3>
      <div className="ap-stage-toolbar">{tools}</div>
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

/** Depois de iniciada a produção, a ideia aprovada fica visível para consulta e pode ser refeita quando a criação estiver parada. */
export function ApprovedConcept({
  idea,
  singer,
  config,
  canReset = false,
  resetDisabled = false,
  resetHint = '',
  onReset,
}: {
  idea: PreviewConceptIdea
  singer: string
  config: PreviewConceptState['config']
  canReset?: boolean
  resetDisabled?: boolean
  resetHint?: string
  onReset?: () => void
}) {
  return (
    <section className="ap-idea-approved" aria-label="Ideia aprovada">
      <div className="ap-step-intro">
        <div>
          <h2>{idea.title || 'Ideia sem nome'}</h2>
          <p className="ap-hint">
            Esta ideia já virou imagens. Você pode trocar uma referência no Visual, pedir mudanças nas Cenas{canReset ? ' ou refazer a ideia.' : '.'}
            {resetHint ? ` ${resetHint}` : ''}
          </p>
        </div>
        {canReset && onReset && (
          <div className="ap-stage-toolbar">
            <Button secondary disabled={resetDisabled} title={resetHint || 'Voltar para a etapa Ideia e editar ou pedir outra ideia'} onClick={onReset}>
              <RefreshCw size={15} /> Refazer a ideia
            </Button>
          </div>
        )}
      </div>
      <dl>
        {ideaFields({ config }, singer, Boolean(idea.places?.length)).filter((f) => idea[f.key]).map((f) => <div key={f.key} className={f.key === 'story' ? 'ap-idea-wide' : undefined}><dt>{f.label}</dt><dd>{idea[f.key]}</dd></div>)}
        {isFree(config.presentation) && idea.places?.map((place) => place.look && <div key={place.name}><dt>Lugar · {place.name}</dt><dd>{place.look}</dd></div>)}
        {idea.objects?.map((o) => <div key={o.name}><dt>Objeto · {o.name}</dt><dd>{o.look}</dd></div>)}
        {idea.moments.map((m, i) => <div key={i}><dt>{clock(m.start)} a {clock(m.end)}{m.title ? ` · ${m.title}` : ''}</dt><dd>{m.idea}</dd></div>)}
      </dl>
    </section>
  )
}
