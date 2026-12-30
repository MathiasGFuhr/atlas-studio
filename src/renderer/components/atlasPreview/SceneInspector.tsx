import { useState } from 'react'
import { Check, Loader2, MessageSquare, RefreshCw, Send } from 'lucide-react'
import { PREVIEW_LANES, resolvePreviewVideoEngine, sceneLabel, sceneLane, toSceneDraft, type PreviewProject, type PreviewScene, type SceneDraft } from '../../../shared/atlasPreview/contracts'
import { defaultReferencesForLane, normalizeSelectedReferences, sameReferenceSelection } from '../../../shared/atlasPreview/sceneReferences'
import { previewVideoLabel, type PreviewVideoScene } from '../../../shared/atlasPreview/videoProduction'
import { Button, Field, thumbUrl } from './controls'
import { ChatRequestStatus } from './ChatRequests'
import { RememberRule } from './RememberRule'
import { SceneReferencesPicker } from './SceneReferencesPicker'
import { lastSceneAsk, lastSceneReply, sceneCreating, sceneRequestPhase, sceneRequestProblem } from './sceneRequest'
import type { PreviewAiChatSession } from './usePreviewAiChat'

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

/** Pedido em palavras simples, na mesma conversa do Chat IA. `stay` mantém o painel aberto para mostrar o resultado nele. */
export function SceneRequest({ chat, disabled, label, stay = false, onOpenChat, onBeforeSubmit }: { chat: PreviewAiChatSession; disabled: boolean; label: string; stay?: boolean; onOpenChat: () => void; onBeforeSubmit?: () => Promise<boolean> }) {
  const [preparing, setPreparing] = useState(false)
  const noAi = !chat.loading && !chat.effectiveProvider
  const locked = disabled || preparing || chat.loading || noAi
  const send = async () => {
    const text = chat.input.trim()
    if (locked || !text) return
    if (onBeforeSubmit) {
      setPreparing(true)
      try {
        const ok = await onBeforeSubmit()
        if (!ok) return
      } finally {
        setPreparing(false)
      }
    }
    void chat.submit(text)
    if (!stay) onOpenChat()
  }
  return (
    <form className="ap-request" onSubmit={(e) => { e.preventDefault(); void send() }}>
      <Field label={label}>
        <textarea rows={3} value={chat.input} disabled={locked} placeholder="Ex.: mais de perto, luz mais quente…" onChange={(e) => chat.setInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send() } }} />
      </Field>
      {noAi && <p className="ap-hint">Conecte o Codex, o Claude ou o Antigravity nas Configurações para pedir mudanças.</p>}
      {stay && chat.error && <p role="alert" className="ap-error">{chat.error}</p>}
      <div className="ap-stage-toolbar">
        <Button secondary type="submit" disabled={locked || !chat.input.trim()}>{preparing ? <Loader2 size={14} className="ap-spin" /> : <Send size={14} />} Pedir mudança</Button>
        <button type="button" className="ap-link" onClick={onOpenChat}><MessageSquare size={13} /> {chat.messages.length ? 'Ver a conversa' : 'Falar por voz'}</button>
      </div>
    </form>
  )
}

interface SceneInspectorProps {
  project: PreviewProject
  draft: SceneDraft
  scene: PreviewScene | undefined
  busy: boolean
  /** Gerar continua possível enquanto a criação automática trabalha nas outras cenas. */
  generateBusy: boolean
  chat: PreviewAiChatSession
  chatDisabled: boolean
  /** Por que nenhuma cena pode mudar agora (vídeos em produção, visual em preparo). */
  blocked?: string
  onOpenChat: () => void
  /** Salva referências marcadas na cena antes de enviar o pedido ao Chat IA. */
  onBeforeChatSubmit?: () => Promise<boolean>
  /** Dupla: quem canta nesta cena. */
  singing?: string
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
  /** Cena nova num trecho vazio: fecha o espaço com as vizinhas. `possible` falso quando elas não alcançam. */
  gap?: { possible: boolean; onClose: () => void }
  /** Vídeo desta cena na produção atual; permite reenviar LipSync para o final da fila enquanto o ComfyUI roda. */
  videoScene?: PreviewVideoScene
  comfyRunning?: boolean
  canRequeueLipSync?: boolean
  requeueBusy?: boolean
  onRequeueLipSync?: () => void
}

/** Cena escolhida: pedir mudança, refazer a imagem e trocar a versão. Tempo e faixa mudam na linha do tempo. */
export function SceneInspector({ project, draft, scene, busy, generateBusy, chat, chatDisabled, blocked, onOpenChat, onBeforeChatSubmit, singing, onChange, onSave, onDiscard, onCancel, onGenerate, onChoose, onUnlock, onReconcile, onRelease, reconcileBusy, gap, videoScene, comfyRunning, canRequeueLipSync, requeueBusy, onRequeueLipSync }: SceneInspectorProps) {
  const savedDraft = scene ? toSceneDraft(scene) : null
  const dirty = savedDraft ? JSON.stringify(savedDraft) !== JSON.stringify(draft) : true
  const promptDirty = savedDraft ? draft.imagePrompt !== savedDraft.imagePrompt : true
  const refsDirty = savedDraft ? !sameReferenceSelection(normalizeSelectedReferences(project, draft.referenceIds), normalizeSelectedReferences(project, savedDraft.referenceIds)) : false
  const [showText, setShowText] = useState(promptDirty || !scene?.images.length)
  const locked = !!scene?.locked
  const working = ['queued', 'running', 'uncertain'].includes(scene?.generation?.status ?? '')
  const uncertain = scene?.generation?.status === 'uncertain'
  const reply = scene ? lastSceneReply(chat.messages, scene) : null
  const notSent = scene && reply?.actions?.find((a) => a.kind === 'mark_regenerate' && a.sceneId === scene.id && a.error)?.error
  const problem = scene ? sceneRequestProblem(reply, scene.id) : null
  const jobs = scene ? chat.jobs.filter((j) => j.sceneId === scene.id) : []
  const ask = scene ? lastSceneAsk(chat.messages, chat.jobs, scene.id) : null
  const phase = scene ? sceneRequestPhase(scene, { writing: jobs.some((j) => j.status !== 'failed'), typed: dirty, replied: !!reply }) : 'first'
  const canGenerate = phase === 'first' || phase === 'ready'
  const currentLane = sceneLane(draft)
  const update = (patch: Partial<SceneDraft>) => { const next = { ...draft, ...patch }; onChange({ ...next, engine: resolvePreviewVideoEngine(next) }) }
  const text = <Field label="O que aparece na imagem"><textarea rows={scene ? 8 : 5} maxLength={8000} disabled={locked || busy} placeholder="Ex.: baterista de lado, luz quente…" value={draft.imagePrompt} onChange={(e) => update({ imagePrompt: e.target.value })} /></Field>
  return (
    <aside className="ap-side" aria-label={scene ? 'Cena escolhida' : 'Nova cena'}>
      <div className="ap-side-head">
        <div><h2>{scene ? draft.title : 'Nova cena'}</h2><p>{clock(draft.start)} a {clock(draft.end)} · {currentLane.name}{scene ? ` · ${sceneLabel(scene)}` : ''}</p>{singing && <p>Canta: {singing}</p>}</div>
        <button type="button" className="ap-link" onClick={onCancel}>Fechar</button>
      </div>
      {scene?.generation?.error && !uncertain && <p className="ap-error">{scene.generation.error}</p>}
      {scene && videoScene?.engine === 'comfy' && canRequeueLipSync && onRequeueLipSync && <div className="ap-notice-line" role="region" aria-label="LipSync em andamento">
        <p><strong>{videoScene.status === 'failed' ? 'O LipSync desta cena falhou.' : 'Não gostou do LipSync?'}</strong> Gere de novo usando o ComfyUI que já está rodando — a cena vai para o final da fila e o vídeo anterior fica guardado.</p>
        <Button disabled={requeueBusy} onClick={onRequeueLipSync}>{requeueBusy ? <Loader2 size={14} className="ap-spin" /> : <RefreshCw size={14} />} Gerar LipSync de novo</Button>
      </div>}
      {scene && comfyRunning && videoScene?.engine === 'comfy' && ['queued', 'running'].includes(videoScene.status) && <div className="ap-notice-line" role="status">
        <p><Loader2 size={14} className="ap-spin" /> <strong>{videoScene.video ? 'Novo LipSync no final da fila.' : 'LipSync em andamento.'}</strong> {previewVideoLabel(videoScene)}.</p>
      </div>}
      {!scene ? <>
        {gap && <div className="ap-notice-line">
          <p><strong>Trecho vazio.</strong> {gap.possible ? 'Remova o espaço esticando as cenas ao lado, ou descreva abaixo uma cena nova.' : 'As cenas ao lado não alcançam este trecho. Descreva uma cena nova ou destrave as vizinhas.'}</p>
          {gap.possible && <Button secondary disabled={busy} onClick={gap.onClose}>Remover espaço vazio</Button>}
        </div>}
        {text}
        <Field label="Faixa"><select value={currentLane.id} disabled={busy} onChange={(e) => {
          const lane = PREVIEW_LANES.find((l) => l.id === e.target.value)
          if (!lane) return
          const prevDefaults = defaultReferencesForLane(project, currentLane)
          const keepCustomRefs = !sameReferenceSelection(normalizeSelectedReferences(project, draft.referenceIds), prevDefaults)
          update({
            title: draft.start === 0 ? 'Abertura · ' + lane.name : lane.name,
            track: lane.track,
            singing: lane.singing,
            stageLights: lane.stageLights || undefined,
            ...(keepCustomRefs ? {} : { referenceIds: defaultReferencesForLane(project, lane) }),
          })
        }}>{PREVIEW_LANES.map((l) => <option key={l.id} value={l.id}>{l.track === 'audience' ? `${l.name} (${l.hint})` : l.name}</option>)}</select></Field>
        <SceneReferencesPicker project={project} lane={currentLane} selectedIds={draft.referenceIds} disabled={busy} onChange={(referenceIds) => update({ referenceIds })} />
        <Button secondary disabled={busy} onClick={onSave}>Adicionar cena</Button>
      </> : <>
        {locked
          ? <div className="ap-notice-line"><p><strong>Cena travada.</strong> Destrave para mudar.</p><Button secondary disabled={busy} onClick={onUnlock}>Destravar</Button></div>
          : <>
            {blocked && <div className="ap-notice-line" role="status"><p><strong>Esta cena não pode mudar agora.</strong> {blocked}</p></div>}
            <SceneRequest chat={chat} disabled={chatDisabled || !!blocked} label="O que mudar nesta cena?" stay onOpenChat={onOpenChat} onBeforeSubmit={onBeforeChatSubmit} />
          </>}
        {jobs.map((job) => <div key={job.id} className="ap-request-state"><p className="ap-request-reply">{job.text}</p><ChatRequestStatus job={job} chat={chat} creating={sceneCreating(scene)} /></div>)}
        {!locked && !working && <div className={'ap-request-state ap-request-' + phase} role="status">
          {phase === 'writing' ? <p>A imagem nova começa sozinha em seguida. Pode pedir mudanças em outras cenas enquanto espera.</p>
            : phase === 'ready' ? <p><Check size={14} /> <strong>{!promptDirty && refsDirty ? 'Referências atualizadas.' : 'Texto novo pronto.'}</strong> {!promptDirty && refsDirty ? 'Gere a cena quando quiser ou peça uma mudança acima.' : 'Gere a cena quando quiser.'}</p>
              : phase === 'unchanged' ? <p><strong>{problem ? 'O pedido não entrou nesta cena.' : 'A IA respondeu sem mudar esta cena.'}</strong></p>
                : phase === 'ask' && !blocked ? <p>Não gostou? Peça a mudança e a imagem nova é criada sozinha.</p>
                  : null}
          {(phase === 'ready' || phase === 'first') && notSent && !scene.generation?.error && <p className="ap-error">{notSent}</p>}
          {phase === 'unchanged' && problem && <p className="ap-error">{problem}</p>}
          {reply && (phase === 'ready' || (phase === 'unchanged' && !problem)) && <p className="ap-request-reply">{reply.text}</p>}
        </div>}
        {ask && <RememberRule key={ask} text={ask} project={project} />}
        {uncertain && <div className="ap-notice-line" role="region" aria-label="Imagem sem confirmação">
          <p><strong>O Atlas não conseguiu confirmar esta imagem no Flow.</strong> Ela pode ter sido criada lá. Confira de novo ou libere a cena para gerar outra.</p>
          <div className="ap-stage-toolbar"><Button secondary disabled={reconcileBusy} onClick={onReconcile}><RefreshCw size={14} /> Conferir no Flow</Button><Button secondary disabled={reconcileBusy} onClick={onRelease}>Já conferi, liberar</Button></div>
        </div>}
        <SceneReferencesPicker project={project} lane={currentLane} selectedIds={draft.referenceIds} disabled={locked || busy || working} onChange={(referenceIds) => update({ referenceIds })} />
        {!locked && !uncertain && <Button secondary={!canGenerate || working} disabled={generateBusy || (dirty && busy) || working || !canGenerate || !draft.imagePrompt.trim()} onClick={onGenerate}>{working ? <Loader2 size={14} className="ap-spin" /> : <RefreshCw size={14} />} {working ? 'Criando…' : scene.images.length ? 'Gerar a nova cena' : 'Gerar a cena'}</Button>}
        {scene.images.length > 0 && <div className="ap-versions" role="group" aria-label="Versões da imagem">{[...scene.images].reverse().map((i, n) => {
          const inUse = i.id === scene.chosenImageId, usable = i.inputRevision === scene.inputRevision
          const name = inUse ? (usable ? 'Em uso' : 'Manter esta') : usable ? 'Usar esta' : 'Usar versão antiga'
          return <button key={i.id} type="button" aria-pressed={inUse} disabled={(inUse && usable) || busy || dirty || locked} title={dirty ? 'Descarte ou use o texto novo antes de trocar a versão' : !usable ? 'Feita com um texto anterior desta cena. Usar não gera outra imagem.' : undefined} aria-label={`${name}: imagem ${scene.images.length - n}`} onClick={() => onChoose(i.id)}><img src={thumbUrl(i.url)} alt="" /><span>{inUse && <Check size={12} />} {name}</span></button>
        })}</div>}
        <button type="button" className="ap-link" aria-expanded={showText} onClick={() => setShowText((v) => !v)}>{showText ? 'Esconder o texto da cena' : 'Ver o texto completo da cena'}</button>
        {showText && text}
        {showText && !locked && !canGenerate && !working && phase !== 'writing' && <button type="button" className="ap-link" disabled={generateBusy || (dirty && busy) || !draft.imagePrompt.trim()} onClick={onGenerate}>Gerar outra com este mesmo texto</button>}
        {dirty && !locked && <div className="ap-stage-toolbar"><span className="ap-hint">{promptDirty ? 'Texto ainda não usado.' : 'Referências ainda não salvas.'}</span><button type="button" className="ap-link" disabled={busy} onClick={onSave}>Salvar sem gerar</button><button type="button" className="ap-link" disabled={busy} onClick={onDiscard}>Descartar mudanças</button></div>}
      </>}
    </aside>
  )
}
