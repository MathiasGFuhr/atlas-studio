import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Lock, Save, Sparkles, Trash2, Undo2, Unlock, Upload } from 'lucide-react'
import { STAGE_NAME_MAX_LENGTH, type PreviewReference, type StageCamera, type StageEntity, type StageLayout, type Vec3 } from '../../../shared/atlasPreview/contracts'
import { cameraSubject, frameShot } from '../../../shared/atlasPreview/cameraRig'
import { Button, Field, NumberInput } from './controls'
import { ChatRequestStatus } from './ChatRequests'
import { CameraMonitors } from './stage3d/CameraMonitors'
import { CameraControls, EntityControls, NameField } from './StageControls'
import { StageMap } from './StageMap'
import type { PreviewAiChatSession } from './usePreviewAiChat'

type Editor = {
  layout: StageLayout; references: PreviewReference[]; busy: boolean
  onSave: (draft: StageLayout, apply: boolean) => Promise<void>; onImport: (role: PreviewReference['role']) => void
  /** Mapa com mudanças ainda não salvas, guardado fora do editor para sobreviver à troca de aba. */
  unsaved: StageLayout | null; onDraft: (draft: StageLayout | null) => void
}
const KINDS: [StageEntity['kind'], string][] = [['singer', 'Cantor'], ['musician', 'Músico'], ['instrument', 'Instrumento'], ['prop', 'Objeto'], ['audience', 'Plateia']]
const ROLES: [PreviewReference['role'], string][] = [['singer', 'Cantor'], ['band', 'Banda'], ['stage', 'Cenário'], ['object', 'Objeto'], ['camera', 'Câmera']]

/** Palco e câmeras: o editor recomeça a cada mapa salvo; o pedido à IA e o "desfazer" dela ficam aqui fora. */
export function StageStudio({ aiAllowed, chat, onAiAllowed, onRestore, ...editor }: Editor & {
  aiAllowed: boolean; chat: PreviewAiChatSession; onAiAllowed: (allowed: boolean) => void; onRestore: (layoutId: string) => Promise<void>
}) {
  const { layout, busy, unsaved } = editor
  const [text, setText] = useState(''), [asked, setAsked] = useState<number | null>(null), [before, setBefore] = useState<string | null>(null)
  const [view, setView] = useState(layout.cameras[0].id)
  const last = useRef(layout), mine = useRef(false)
  const working = chat.jobs.some((j) => j.status !== 'failed')
  useEffect(() => {
    if (last.current.id === layout.id) return
    // A IA pode mexer em várias câmeras no mesmo pedido: desfazer volta para antes do pedido inteiro.
    if (!mine.current && JSON.stringify(last.current.cameras) !== JSON.stringify(layout.cameras)) setBefore(last.current.id)
    last.current = layout
  }, [layout])
  const own = async (action: () => Promise<void>) => { mine.current = true; setBefore(null); setAsked(null); try { await action() } finally { mine.current = false } }
  const noAi = !chat.loading && !chat.effectiveProvider
  const blocked = busy || working || noAi || chat.loading || unsaved !== null
  const current = layout.cameras.find((c) => c.id === view) ?? layout.cameras[0]
  function request(message: string) {
    if (blocked || !message.trim()) return
    setAsked(chat.messages.length); setBefore(null); setText('')
    void chat.submit(message, null)
  }
  const reply = asked !== null && !working ? chat.messages.slice(asked).filter((m) => m.role === 'assistant').at(-1) : undefined
  const ai = <section className="ap-panel ap-cam-ai" aria-label="IA nas câmeras">
    <label className="ap-switch"><input type="checkbox" role="switch" checked={aiAllowed} disabled={busy || working} onChange={(e) => onAiAllowed(e.target.checked)} /><span><strong>A IA pode mexer nas câmeras</strong>{aiAllowed ? 'Aqui e no Chat IA. Câmera travada continua no lugar.' : 'Desligado: só você cria, move e remove câmeras.'}</span></label>
    {aiAllowed && <form className="ap-request" onSubmit={(e) => { e.preventDefault(); request(`Palco e câmeras, estou na câmera "${current.name}": ${text.trim()}`) }}>
      <Field label="O que mudar nas câmeras?"><textarea rows={2} value={text} disabled={busy || noAi} placeholder="Ex.: um close do sanfoneiro pela esquerda" onChange={(e) => setText(e.target.value)} /></Field>
      <div className="ap-stage-toolbar"><Button secondary type="submit" disabled={blocked || !text.trim()}><Sparkles size={14} /> Pedir à IA</Button>
        <Button secondary disabled={blocked} onClick={() => request('Arrume todas as câmeras destravadas do palco para esta música: planos diferentes entre si, sem ninguém na frente, com close, plano médio, corpo inteiro e palco inteiro. Mude só as câmeras.')}>Arrumar todas</Button></div>
      {noAi ? <p className="ap-hint">Conecte o Codex, o Claude ou o Antigravity nas Configurações para usar a IA.</p> : unsaved !== null && <p className="ap-hint">Salve ou descarte suas mudanças antes de pedir à IA.</p>}
      {chat.error && <p role="alert" className="ap-error">{chat.error}</p>}
      {asked !== null && chat.jobs.map((job) => <ChatRequestStatus key={job.id} job={job} chat={chat} />)}
      {reply && <p className="ap-request-reply" role="status">{reply.text}</p>}
    </form>}
    {before && !working && <div className="ap-notice-line" role="status"><p><strong>A IA mudou as câmeras.</strong></p><Button secondary disabled={busy || unsaved !== null} onClick={() => void own(() => onRestore(before))}><Undo2 size={14} /> Voltar como estava</Button></div>}
  </section>
  return <StageEditor key={layout.id} {...editor} busy={busy || working} startView={view} onViewChange={setView} ai={ai} onSave={(draft, apply) => own(() => editor.onSave(draft, apply))} />
}

function StageEditor({ layout, references, busy, unsaved, startView, ai, onViewChange, onSave, onImport, onDraft }: Editor & { startView: string; ai: ReactNode; onViewChange: (id: string) => void }) {
  const [draft, setDraft] = useState(() => unsaved ?? structuredClone(layout))
  const [view, setViewId] = useState(() => (draft.cameras.find((c) => c.id === startView) ?? draft.cameras[0]).id)
  const [selected, setSelected] = useState(view)
  const [apply, setApply] = useState(true), [grid, setGrid] = useState(true)
  const [role, setRole] = useState<PreviewReference['role']>('stage')
  const [past, setPast] = useState<StageLayout[]>([])
  const gesture = useRef({ step: '', at: 0 })
  const dirty = JSON.stringify(layout) !== JSON.stringify(draft)
  useEffect(() => { onDraft(dirty ? draft : null) }, [dirty, draft, onDraft])
  const savedLockedIds = new Set([...layout.entities, ...layout.cameras].filter((e) => e.locked).map((e) => e.id))
  const all = [...draft.entities, ...draft.cameras]
  const frozen = (id: string) => savedLockedIds.has(id) || !!all.find((i) => i.id === id)?.locked
  const camera = draft.cameras.find((c) => c.id === selected), entity = draft.entities.find((e) => e.id === selected), item = camera ?? entity

  /** Mudanças seguidas do mesmo gesto viram um passo só no desfazer. */
  function change(next: (d: StageLayout) => StageLayout, step = '') {
    const now = Date.now(), same = step !== '' && gesture.current.step === step && now - gesture.current.at < 900
    gesture.current = { step, at: now }
    if (!same) setPast((list) => [...list.slice(-49), draft])
    setDraft(next)
  }
  function undo() {
    const previous = past.at(-1)
    if (!previous) return
    gesture.current = { step: '', at: 0 }
    setPast(past.slice(0, -1)); setDraft(previous)
    if (![...previous.entities, ...previous.cameras].some((i) => i.id === selected)) setSelected(previous.cameras[0].id)
    if (!previous.cameras.some((c) => c.id === view)) show(previous.cameras[0].id)
  }
  const show = (id: string) => { setViewId(id); onViewChange(id) }
  const select = (id: string) => { setSelected(id); if (draft.cameras.some((c) => c.id === id)) show(id) }
  const changeEntity = (id: string, patch: Partial<StageEntity>, step?: string) => change((d) => ({ ...d, entities: d.entities.map((e) => (e.id === id ? { ...e, ...patch } : e)) }), step && id + step)
  const changeCamera = (id: string, patch: Partial<StageCamera>, step?: string) => change((d) => ({ ...d, cameras: d.cameras.map((c) => (c.id === id ? { ...c, ...patch } : c)) }), step && id + step)
  function moveMapItem(id: string, position: Vec3, part: 'position' | 'target') {
    if (busy || frozen(id)) return
    if (draft.cameras.some((c) => c.id === id)) changeCamera(id, { [part]: position }, part)
    else changeEntity(id, { position }, 'position')
  }
  function addCamera() {
    const id = crypto.randomUUID(), base = draft.cameras.find((c) => c.id === view) ?? draft.cameras[0]
    const made = frameShot(draft, { ...base, id, name: `Câmera ${draft.cameras.length + 1}`, locked: false, photoRefId: null }, cameraSubject(draft, base), 'medium', 'right')
    change((d) => ({ ...d, cameras: [...d.cameras, made] })); setSelected(id); show(id)
  }
  function addEntity(kind: StageEntity['kind']) {
    const id = crypto.randomUUID(), crowd = kind === 'audience'
    change((d) => ({ ...d, entities: [...d.entities, { id, name: KINDS.find(([k]) => k === kind)![1], kind, position: { x: 0, y: crowd ? -Math.min(6, d.depth / 2 - 1) : 1.5, z: 0 }, height: kind === 'prop' ? 1 : 1.7, rotation: crowd ? 0 : 180, locked: false, referenceIds: [] }] }))
    setSelected(id)
  }
  function remove(id: string) {
    const left = draft.cameras.filter((c) => c.id !== id)
    change((d) => ({ ...d, entities: d.entities.filter((e) => e.id !== id), cameras: d.cameras.filter((c) => c.id !== id) }))
    const next = left.find((c) => c.id === view) ?? left[0]
    setSelected(next.id); show(next.id)
  }
  return <div className="ap-stage-studio">
    <header className="ap-stage-bar">
      <label className="ap-check"><input type="checkbox" checked={apply} onChange={(e) => setApply(e.target.checked)} /> Usar também nas cenas já criadas (as imagens delas ficam para refazer)</label>
      <div className="ap-stage-toolbar"><Button secondary disabled={busy || !past.length} onClick={undo}><Undo2 size={15} /> Desfazer</Button>{dirty && <Button secondary disabled={busy} onClick={() => change(() => structuredClone(layout))}>Descartar</Button>}
        <Button disabled={busy || !dirty} onClick={() => void onSave(draft, apply)}><Save size={15} /> Salvar palco</Button></div>
    </header>
    <div className="ap-stage-main">
      <CameraMonitors layout={draft} view={view} frozen={frozen} busy={busy} grid={grid} onGrid={setGrid} onView={select} onAdd={addCamera} onCamera={(c, step) => { if (selected !== c.id) setSelected(c.id); changeCamera(c.id, c, step) }} />
      {ai}
    </div>
    <aside className="ap-stage-side">
      <StageMap layout={draft} selected={selected} view={view} busy={busy} savedLockedIds={savedLockedIds} onSelect={select} onMove={moveMapItem} />
      <div className="ap-stage-pick"><select aria-label="Item selecionado" value={selected} onChange={(e) => select(e.target.value)}><optgroup label="Câmeras">{draft.cameras.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup><optgroup label="No palco">{draft.entities.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</optgroup></select>
        <select aria-label="Adicionar ao palco" value="" disabled={busy || draft.entities.length >= 80} onChange={(e) => addEntity(e.target.value as StageEntity['kind'])}><option value="" disabled>Adicionar…</option>{KINDS.map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}</select></div>
      {item && <section className="ap-panel ap-stage-item" aria-label={item.name}>
        <div className="ap-panel-head"><h2>{item.name}</h2><div className="ap-stage-toolbar">
          <button type="button" className="ap-icon-button" disabled={busy} aria-pressed={item.locked} title={item.locked ? 'Destravar' : 'Travar no lugar'} aria-label={item.locked ? 'Destravar' : 'Travar no lugar'} onClick={() => (camera ? changeCamera(item.id, { locked: !item.locked }) : changeEntity(item.id, { locked: !item.locked }))}>{item.locked ? <Lock size={15} /> : <Unlock size={15} />}</button>
          <button type="button" className="ap-icon-button" disabled={busy || frozen(item.id) || (!!camera && draft.cameras.length === 1)} title="Remover" aria-label="Remover" onClick={() => remove(item.id)}><Trash2 size={15} /></button></div></div>
        {!item.locked && savedLockedIds.has(item.id) && <p className="ap-hint">Salve o palco para confirmar o destravamento antes de mexer.</p>}
        <fieldset disabled={busy || frozen(item.id)} className="ap-fieldset">
          {camera ? <CameraControls key={camera.id} layout={draft} camera={camera} references={references} onChange={(c, step) => changeCamera(c.id, c, step)} /> : entity && <EntityControls key={entity.id} entity={entity} references={references} onChange={(patch, step) => changeEntity(entity.id, patch, step)} />}
          <NameField value={item.name} onChange={(name) => (camera ? changeCamera(item.id, { name }, 'name') : changeEntity(item.id, { name }, 'name'))} />
        </fieldset>
      </section>}
      <details className="ap-fold"><summary>Tamanho e fotos do cenário</summary><div className="ap-fieldset">
        <Field label="Nome do cenário"><input disabled={busy} maxLength={STAGE_NAME_MAX_LENGTH} value={draft.name} onChange={(e) => { const name = e.target.value; change((d) => ({ ...d, name }), 'stage-name') }} /></Field>
        <div className="ap-coordinates"><Field label="Largura (m)"><NumberInput disabled={busy} min="3" max="40" value={draft.width} onCommit={(width) => change((d) => ({ ...d, width }), 'width')} /></Field><Field label="Profundidade (m)"><NumberInput disabled={busy} min="3" max="40" value={draft.depth} onCommit={(depth) => change((d) => ({ ...d, depth }), 'depth')} /></Field></div>
        <Field label="Foto geral do cenário"><select disabled={busy} value={draft.backdropRefId ?? ''} onChange={(e) => { const backdropRefId = e.target.value || null; change((d) => ({ ...d, backdropRefId })) }}><option value="">Nenhuma</option>{references.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
        <div className="ap-stage-pick"><select aria-label="Tipo de foto" value={role} onChange={(e) => setRole(e.target.value as typeof role)}>{ROLES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><Button secondary disabled={busy} onClick={() => onImport(role)}><Upload size={14} /> Importar foto</Button></div>
      </div></details>
    </aside>
  </div>
}
