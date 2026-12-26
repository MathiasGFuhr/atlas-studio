import { useState } from 'react'
import { Check, Loader2, MessageSquare, RefreshCw, Send } from 'lucide-react'
import { PREVIEW_TRACKS, resolvePreviewVideoEngine, sceneLabel, toSceneDraft, trackLabel, type PreviewScene, type PreviewTrack, type SceneDraft } from '../../../shared/atlasPreview/contracts'
import { Button, Field, thumbUrl } from './controls'
import { lastSceneReply, sceneRequestPhase } from './sceneRequest'
import type { PreviewAiChatSession } from './usePreviewAiChat'

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

/** Pedido em palavras simples, na mesma conversa do Chat IA. `stay` mantém o painel aberto para mostrar o resultado nele. */
export function SceneRequest({ chat, disabled, label, stay = false, onOpenChat }: { chat: PreviewAiChatSession; disabled: boolean; label: string; stay?: boolean; onOpenChat: () => void }) {
  const noAi = !chat.loading && !chat.effectiveProvider
  const locked = disabled || chat.sending || chat.loading || noAi
  const send = () => {
    if (locked || !chat.input.trim()) return
    void chat.submit(chat.input)
    if (!stay) onOpenChat()
  }
  return (
    <form className="ap-request" onSubmit={(e) => { e.preventDefault(); send() }}>
      <Field label={label}>
        <textarea rows={3} value={chat.input} disabled={locked} placeholder="Ex.: mais de perto, luz mais quente…" onChange={(e) => chat.setInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} />
      </Field>
      {noAi && <p className="ap-hint">Conecte o Codex, o Claude ou o Antigravity nas Configurações para pedir mudanças.</p>}
      {stay && chat.error && <p role="alert" className="ap-error">{chat.error}</p>}
      <div className="ap-stage-toolbar">
        <Button secondary type="submit" disabled={locked || !chat.input.trim()}><Send size={14} /> Pedir mudança</Button>
        <button type="button" className="ap-link" onClick={onOpenChat}><MessageSquare size={13} /> {chat.messages.length ? 'Ver a conversa' : 'Falar por voz'}</button>
      </div>
    </form>
  )
}

interface SceneInspectorProps {
  draft: SceneDraft
  scene: PreviewScene | undefined
  busy: boolean
  /** Gerar continua possível enquanto a criação automática trabalha nas outras cenas. */
  generateBusy: boolean
  chat: PreviewAiChatSession
  chatDisabled: boolean
  onOpenChat: () => void
  onChange: (draft: SceneDraft) => void
  onSave: () => void
  onDiscard: () => void
  onCancel: () => void
  onGenerate: () => void
  onChoose: (imageId: string) => void
  onUnlock: () => void
  /** Imagem sem confirmação do Flow: consultar de novo ou liberar depois de conferir. */
  onReconcile: () => void
  /** Separado de `busy`: com a criação parada a cena não é editável, mas precisa poder ser conferida. */
  reconcileBusy: boolean
  onRelease: () => void
}

/** Cena escolhida: pedir mudança, refazer a imagem e trocar a versão. Tempo e faixa mudam na linha do tempo. */
export function SceneInspector({ draft, scene, busy, generateBusy, chat, chatDisabled, onOpenChat, onChange, onSave, onDiscard, onCancel, onGenerate, onChoose, onUnlock, onReconcile, onRelease, reconcileBusy }: SceneInspectorProps) {
  const dirty = scene ? JSON.stringify(toSceneDraft(scene)) !== JSON.stringify(draft) : true
  const [showText, setShowText] = useState(dirty || !scene?.images.length)
  const locked = !!scene?.locked
  const working = ['queued', 'running', 'uncertain'].includes(scene?.generation?.status ?? '')
  const uncertain = scene?.generation?.status === 'uncertain'
  const reply = scene ? lastSceneReply(chat.messages, scene) : null
  const phase = scene ? sceneRequestPhase(scene, { writing: chat.pending?.sceneId === scene.id, typed: dirty, replied: !!reply }) : 'first'
  const canGenerate = phase === 'first' || phase === 'ready'
  const update = (patch: Partial<SceneDraft>) => { const next = { ...draft, ...patch }; onChange({ ...next, engine: resolvePreviewVideoEngine(next) }) }
  const text = <Field label="O que aparece na imagem"><textarea rows={scene ? 8 : 5} maxLength={8000} disabled={locked || busy} placeholder="Ex.: baterista de lado, luz quente…" value={draft.imagePrompt} onChange={(e) => update({ imagePrompt: e.target.value })} /></Field>
  return (
    <aside className="ap-side" aria-label={scene ? 'Cena escolhida' : 'Nova cena'}>
      <div className="ap-side-head">
        <div><h2>{scene ? draft.title : 'Nova cena'}</h2><p>{clock(draft.start)} a {clock(draft.end)} · {trackLabel(draft.track)}{scene ? ` · ${sceneLabel(scene)}` : ''}</p></div>
        <button type="button" className="ap-link" onClick={onCancel}>Fechar</button>
      </div>
      {scene?.generation?.error && !uncertain && <p className="ap-error">{scene.generation.error}</p>}
      {!scene ? <>
        {text}
        <Field label="Faixa"><select value={draft.track} disabled={busy} onChange={(e) => update({ track: e.target.value as PreviewTrack })}>{PREVIEW_TRACKS.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
        <Button secondary disabled={busy} onClick={onSave}>Adicionar cena</Button>
      </> : <>
        {locked
          ? <div className="ap-notice-line"><p><strong>Cena travada.</strong> Destrave para mudar.</p><Button secondary disabled={busy} onClick={onUnlock}>Destravar</Button></div>
          : <SceneRequest chat={chat} disabled={chatDisabled} label="O que mudar nesta cena?" stay onOpenChat={onOpenChat} />}
        {!locked && !working && <div className={'ap-request-state ap-request-' + phase} role="status">
          {phase === 'writing' ? <p><Loader2 size={14} className="ap-spin" /> A IA está escrevendo o novo texto desta cena…</p>
            : phase === 'ready' ? <p><Check size={14} /> <strong>Texto novo pronto.</strong> Gere a cena quando quiser.</p>
              : phase === 'unchanged' ? <p><strong>A IA não mudou o texto desta cena.</strong> Diga de outro jeito o que você quer ver.</p>
                : phase === 'ask' ? <p>Não gostou? Peça a mudança. O botão é liberado quando a IA terminar o novo texto.</p>
                  : null}
          {reply && (phase === 'ready' || phase === 'unchanged') && <p className="ap-request-reply">{reply.text}</p>}
        </div>}
        {uncertain && <div className="ap-notice-line" role="region" aria-label="Imagem sem confirmação">
          <p><strong>O Atlas não conseguiu confirmar esta imagem no Flow.</strong> Ela pode ter sido criada lá. Confira de novo ou libere a cena para gerar outra.</p>
          <div className="ap-stage-toolbar"><Button secondary disabled={reconcileBusy} onClick={onReconcile}><RefreshCw size={14} /> Conferir no Flow</Button><Button secondary disabled={reconcileBusy} onClick={onRelease}>Já conferi, liberar</Button></div>
        </div>}
        {!locked && !uncertain && <Button secondary={!canGenerate || working} disabled={generateBusy || (dirty && busy) || working || !canGenerate || !draft.imagePrompt.trim()} onClick={onGenerate}>{working ? <Loader2 size={14} className="ap-spin" /> : <RefreshCw size={14} />} {working ? 'Criando…' : scene.images.length ? 'Gerar a nova cena' : 'Gerar a cena'}</Button>}
        {scene.images.length > 0 && <div className="ap-versions" role="group" aria-label="Versões da imagem">{[...scene.images].reverse().map((i, n) => {
          const inUse = i.id === scene.chosenImageId, usable = i.inputRevision === scene.inputRevision
          const name = inUse ? 'Em uso' : usable ? 'Usar esta' : 'Versão antiga'
          return <button key={i.id} type="button" aria-pressed={inUse} disabled={inUse || !usable || busy || dirty || locked} title={!inUse && usable && dirty ? 'Descarte ou use o texto novo antes de trocar a versão' : undefined} aria-label={`${name}: imagem ${scene.images.length - n}`} onClick={() => onChoose(i.id)}><img src={thumbUrl(i.url)} alt="" /><span>{inUse && <Check size={12} />} {name}</span></button>
        })}</div>}
        <button type="button" className="ap-link" aria-expanded={showText} onClick={() => setShowText((v) => !v)}>{showText ? 'Esconder o texto da cena' : 'Ver o texto completo da cena'}</button>
        {showText && text}
        {showText && !locked && !canGenerate && !working && phase !== 'writing' && <button type="button" className="ap-link" disabled={generateBusy || (dirty && busy) || !draft.imagePrompt.trim()} onClick={onGenerate}>Gerar outra com este mesmo texto</button>}
        {dirty && !locked && <div className="ap-stage-toolbar"><span className="ap-hint">Texto ainda não usado.</span><button type="button" className="ap-link" disabled={busy} onClick={onDiscard}>Descartar mudanças</button></div>}
      </>}
    </aside>
  )
}
