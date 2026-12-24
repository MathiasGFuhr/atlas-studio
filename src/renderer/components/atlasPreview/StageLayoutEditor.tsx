import { useEffect, useState } from 'react'
import { Lock, Plus, Save, Unlock, Upload } from 'lucide-react'
import { STAGE_NAME_MAX_LENGTH, type PreviewReference, type StageCamera, type StageEntity, type StageLayout, type Vec3 } from '../../../shared/atlasPreview/contracts'
import { projectEntities, guideColor } from '../../../shared/atlasPreview/stageGeometry'
import { Field, Button, NumberInput, ReferencePicker } from './controls'
import { StageMap } from './StageMap'
import { stageMapItems } from './stageMapPresentation'
export function StageLayoutEditor({layout,references,busy,unsaved,onSave,onImport,onDraft}:{
  layout:StageLayout;references:PreviewReference[];busy:boolean
  onSave:(draft:StageLayout,apply:boolean)=>Promise<void>;onImport:(role:PreviewReference['role'])=>void;
  /** Mapa com mudanças ainda não salvas, guardado fora do editor para sobreviver à troca de aba. */
  unsaved:StageLayout|null;onDraft:(draft:StageLayout|null)=>void
}){
  const [draft,setDraft]=useState(()=>unsaved??structuredClone(layout))
  const [selected,setSelected]=useState(draft.cameras[0].id)
  const [view,setView]=useState(draft.cameras[0].id)
  const [apply,setApply]=useState(true)
  const [role,setRole]=useState<PreviewReference['role']>('stage')
  const dirty=JSON.stringify(layout)!==JSON.stringify(draft)
  useEffect(()=>{onDraft(dirty?draft:null)},[dirty,draft,onDraft])
  const item=[...draft.entities,...draft.cameras].find(i=>i.id===selected)
  const cam=draft.cameras.find(c=>c.id===view)??draft.cameras[0]
  const cameraSelected=item&&'target' in item?item:null
  const entitySelected=item&&'kind' in item?item:null
  const savedLockedIds=new Set([...layout.entities,...layout.cameras].filter(e=>e.locked).map(e=>e.id))
  const mapItems=stageMapItems(draft)
  function changeEntity(id:string,patch:Partial<StageEntity>){setDraft(d=>({...d,entities:d.entities.map(e=>e.id===id?{...e,...patch}:e)}))}
  function changeCamera(id:string,patch:Partial<StageCamera>){setDraft(d=>({...d,cameras:d.cameras.map(c=>c.id===id?{...c,...patch}:c)}))}
  function select(id:string){setSelected(id);if(draft.cameras.some(c=>c.id===id))setView(id)}
  function moveMapItem(id:string,position:Vec3){
    if(busy||savedLockedIds.has(id))return
    const entity=draft.entities.find(e=>e.id===id), camera=draft.cameras.find(c=>c.id===id)
    if(entity&&!entity.locked)changeEntity(id,{position})
    else if(camera&&!camera.locked)changeCamera(id,{position})
  }
  function add(kind:StageEntity['kind']|'camera'){
    const id=crypto.randomUUID()
    if(kind==='camera'){setDraft(d=>({...d,cameras:[...d.cameras,{id,name:'Nova câmera',position:{x:0,y:-6,z:1.6},target:{x:0,y:1,z:1.2},fov:48,locked:false,photoRefId:null}]}));setView(id)}
    else setDraft(d=>({...d,entities:[...d.entities,{id,name:({singer:'Cantor',musician:'Músico',instrument:'Instrumento',prop:'Objeto',audience:'Plateia'})[kind],kind,position:{x:0,y:0,z:0},height:kind==='prop'?1:1.7,rotation:180,locked:false,referenceIds:[]}]}))
    setSelected(id)
  }
  function coords(label:string,value:Vec3,onChange:(v:Vec3)=>void){return <div><div className="ap-caption">{label}</div><div className="ap-coordinates">{(['x','y','z'] as const).map(axis=><Field key={axis} label={axis.toUpperCase()}><NumberInput step=".1" value={value[axis]} onCommit={n=>onChange({...value,[axis]:n})}/></Field>)}</div></div>}
  return <div className="ap-stage-layout">
    <section className="ap-panel ap-stage-map"><div className="ap-panel-head"><div><h2>Cenário e câmeras</h2><p>Arraste os músicos e as câmeras no mapa e salve.</p></div><div className="ap-stage-toolbar">{dirty&&<Button secondary disabled={busy} onClick={()=>setDraft(structuredClone(layout))}>Descartar mudanças</Button>}<Button onClick={()=>void onSave(draft,apply)} disabled={busy||!dirty}><Save size={15}/> Salvar mapa</Button></div></div>
      <div className="ap-stage-toolbar">{(['singer','musician','instrument','prop','audience','camera'] as const).map((kind,i)=><Button key={kind} disabled={busy} secondary onClick={()=>add(kind)}><Plus size={13}/>{['Cantor','Músico','Instrumento','Objeto','Plateia','Câmera'][i]}</Button>)}</div>
      <StageMap layout={draft} selected={selected} view={view} busy={busy} savedLockedIds={savedLockedIds} onSelect={select} onMove={moveMapItem}/>
      <label className="ap-check"><input type="checkbox" checked={apply} onChange={e=>setApply(e.target.checked)}/> Aplicar o novo mapa a todas as cenas destravadas (mantém a imagem anterior para revisão)</label>
    </section>
    <aside className="ap-panel ap-inspector">
      <h2>Visão da câmera</h2>
      <Field label="Nome do cenário"><input disabled={busy} maxLength={STAGE_NAME_MAX_LENGTH} value={draft.name} onChange={e=>setDraft(d=>({...d,name:e.target.value}))}/></Field>
      <div className="ap-coordinates"><Field label="Largura (m)"><NumberInput disabled={busy} min="3" max="40" value={draft.width} onCommit={n=>setDraft(d=>({...d,width:n}))}/></Field><Field label="Profundidade (m)"><NumberInput disabled={busy} min="3" max="40" value={draft.depth} onCommit={n=>setDraft(d=>({...d,depth:n}))}/></Field></div>
      <select aria-label="Câmera de visualização" value={cam.id} onChange={e=>setView(e.target.value)}>{draft.cameras.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select>
      <svg className="ap-perspective" viewBox="0 0 320 180" role="img" aria-label="Projeção da câmera a partir do mapa"><rect width="320" height="180" fill="#131d28"/><path d="M0 100 H320 V180 H0Z" fill="#253241"/>{projectEntities(draft,cam).map(({entity,base,top,size})=><g key={entity.id}><title>{entity.name}</title><rect x={base.x*320-Math.max(3,size*21)} y={Math.min(top.y,base.y)*180} width={Math.max(6,size*42)} height={Math.max(4,size*180)} rx="4" fill={guideColor(draft,entity)} fillOpacity=".65" stroke={entity.id===selected?'#ff9479':undefined} strokeWidth="2"/></g>)}</svg>
      {entitySelected&&<p className="ap-perspective-selection"><span>{mapItems.find(i=>i.id===entitySelected.id)?.code}</span> {entitySelected.name}</p>}
      <p className="ap-caption">Guia geométrico, não uma fotografia. O Flow recebe essa referência junto às imagens de identidade.</p>
      <Field label="Item selecionado"><select value={selected} onChange={e=>select(e.target.value)}>{[...draft.entities,...draft.cameras].map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</select></Field>
      {item&&<><div className="ap-stage-toolbar"><Button secondary disabled={busy} onClick={()=>cameraSelected?changeCamera(item.id,{locked:!item.locked}):changeEntity(item.id,{locked:!item.locked})}>{item.locked?<Lock size={14}/>:<Unlock size={14}/>} {item.locked?'Destravar':'Travar'}</Button><Button secondary disabled={item.locked||busy||('target' in item&&draft.cameras.length===1)} onClick={()=>{setDraft(d=>({...d,entities:d.entities.filter(e=>e.id!==item.id),cameras:d.cameras.filter(c=>c.id!==item.id)}));setSelected(draft.cameras.find(c=>c.id!==item.id)?.id??draft.cameras[0].id)}}>Remover</Button></div>
      {item.locked===false&&[...layout.entities,...layout.cameras].some(e=>e.id===item.id&&e.locked)&&<p className="ap-caption">Salve o mapa para confirmar o destravamento antes de mover o item.</p>}
      <fieldset disabled={item.locked||busy||[...layout.entities,...layout.cameras].some(e=>e.id===item.id&&e.locked)} className="ap-fieldset">
        <Field label="Nome"><input maxLength={STAGE_NAME_MAX_LENGTH} value={item.name} onChange={e=>cameraSelected?changeCamera(item.id,{name:e.target.value}):changeEntity(item.id,{name:e.target.value})}/></Field>
        {coords('Posição em metros',item.position,position=>cameraSelected?changeCamera(item.id,{position}):changeEntity(item.id,{position}))}
        {cameraSelected&&<>{coords('Alvo da câmera',cameraSelected.target,target=>changeCamera(item.id,{target}))}<Field label="Campo de visão vertical (°)"><NumberInput min="15" max="110" value={cameraSelected.fov} onCommit={n=>changeCamera(item.id,{fov:n})}/></Field><Field label="Referência fotográfica da câmera"><select value={cameraSelected.photoRefId??''} onChange={e=>changeCamera(item.id,{photoRefId:e.target.value||null})}><option value="">Nenhuma</option>{references.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></Field></>}
        {entitySelected&&<><div className="ap-coordinates"><Field label="Altura (m)"><NumberInput step=".1" min=".1" value={entitySelected.height} onCommit={n=>changeEntity(item.id,{height:n})}/></Field><Field label="Rotação (°)"><NumberInput value={entitySelected.rotation} onCommit={n=>changeEntity(item.id,{rotation:n})}/></Field></div><ReferencePicker references={references} selected={entitySelected.referenceIds} onChange={referenceIds=>changeEntity(item.id,{referenceIds})}/></>}
      </fieldset></>}
      <Field label="Referência geral do cenário"><select value={draft.backdropRefId??''} onChange={e=>setDraft(d=>({...d,backdropRefId:e.target.value||null}))}><option value="">Nenhuma</option>{references.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
      <div className="ap-stage-toolbar"><select aria-label="Tipo de referência" value={role} onChange={e=>setRole(e.target.value as typeof role)}>{[['singer','Cantor'],['band','Banda'],['stage','Cenário'],['object','Objeto'],['camera','Câmera']].map(([v,l])=><option key={v} value={v}>{l}</option>)}</select><Button secondary disabled={busy} onClick={()=>onImport(role)}><Upload size={14}/> Importar</Button></div>
    </aside>
  </div>
}
