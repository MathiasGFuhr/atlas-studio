import { useRef, useState, type PointerEvent } from 'react'
import { Lock, Plus, Save, Unlock, Upload } from 'lucide-react'
import type { PreviewReference, StageCamera, StageEntity, StageLayout, Vec3 } from '../../../shared/atlasPreview/contracts'
import { projectEntities, stageColor, guideColor } from '../../../shared/atlasPreview/stageGeometry'
import { Field, Button, ReferencePicker } from './controls'
export function StageLayoutEditor({layout,references,busy,onSave,onImport}:{
  layout:StageLayout;references:PreviewReference[];busy:boolean
  onSave:(draft:StageLayout,apply:boolean)=>Promise<void>;onImport:(role:PreviewReference['role'])=>void
}){
  const [draft,setDraft]=useState(()=>structuredClone(layout))
  const [selected,setSelected]=useState(draft.cameras[0].id)
  const [view,setView]=useState(draft.cameras[0].id)
  const [apply,setApply]=useState(true)
  const [role,setRole]=useState<PreviewReference['role']>('stage')
  const svg=useRef<SVGSVGElement>(null)
  const drag=useRef<string|null>(null)
  const item=[...draft.entities,...draft.cameras].find(i=>i.id===selected)
  const cam=draft.cameras.find(c=>c.id===view)??draft.cameras[0]
  const cameraSelected=item&&'target' in item?item:null
  const entitySelected=item&&'kind' in item?item:null
  const extent=Math.max(10,draft.width/2+2,draft.depth/2+2)
  const scale=290/extent, center={x:340,y:302}
  const xy=(p:Vec3)=>({x:center.x+p.x*scale,y:center.y-p.y*scale})
  function changeEntity(id:string,patch:Partial<StageEntity>){setDraft(d=>({...d,entities:d.entities.map(e=>e.id===id?{...e,...patch}:e)}))}
  function changeCamera(id:string,patch:Partial<StageCamera>){setDraft(d=>({...d,cameras:d.cameras.map(c=>c.id===id?{...c,...patch}:c)}))}
  function select(id:string){setSelected(id);if(draft.cameras.some(c=>c.id===id))setView(id)}
  function begin(e:PointerEvent<SVGGElement>,id:string,locked:boolean){e.stopPropagation();select(id);if(!locked&&!busy){drag.current=id;svg.current?.setPointerCapture(e.pointerId)}}
  function move(e:PointerEvent<SVGSVGElement>){
    if(!drag.current||!svg.current)return
    const matrix=svg.current.getScreenCTM();if(!matrix)return
    const point=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse())
    const old=[...draft.entities,...draft.cameras].find(i=>i.id===drag.current)
    if(!old||old.locked||[...layout.entities,...layout.cameras].some(e=>e.id===old.id&&e.locked))return
    const position={x:Math.round((point.x-center.x)/scale*10)/10,y:Math.round((center.y-point.y)/scale*10)/10,z:old.position.z}
    if('target' in old)changeCamera(old.id,{position});else changeEntity(old.id,{position})
  }
  function add(kind:StageEntity['kind']|'camera'){
    const id=crypto.randomUUID()
    if(kind==='camera'){setDraft(d=>({...d,cameras:[...d.cameras,{id,name:'Nova câmera',position:{x:0,y:-6,z:1.6},target:{x:0,y:1,z:1.2},fov:48,locked:false,photoRefId:null}]}));setView(id)}
    else setDraft(d=>({...d,entities:[...d.entities,{id,name:({singer:'Cantor',musician:'Músico',instrument:'Instrumento',prop:'Objeto',audience:'Plateia'})[kind],kind,position:{x:0,y:0,z:0},height:kind==='prop'?1:1.7,rotation:180,locked:false,referenceIds:[]}]}))
    setSelected(id)
  }
  function coords(label:string,value:Vec3,onChange:(v:Vec3)=>void){return <div><div className="ap-caption">{label}</div><div className="ap-coordinates">{(['x','y','z'] as const).map(axis=><Field key={axis} label={axis.toUpperCase()}><input type="number" step=".1" value={value[axis]} onChange={e=>onChange({...value,[axis]:Number(e.target.value)})}/></Field>)}</div></div>}
  return <div className="ap-stage-layout">
    <section className="ap-panel ap-stage-map"><div className="ap-panel-head"><div><h2>StageSheet</h2><p>Arraste os músicos e as câmeras. A planta é persistida por revisão.</p></div><Button onClick={()=>void onSave(draft,apply)} disabled={busy||JSON.stringify(layout)===JSON.stringify(draft)}><Save size={15}/> Salvar mapa</Button></div>
      <div className="ap-stage-toolbar">{(['singer','musician','instrument','prop','audience','camera'] as const).map((kind,i)=><Button key={kind} disabled={busy} secondary onClick={()=>add(kind)}><Plus size={13}/>{['Cantor','Músico','Instrumento','Objeto','Plateia','Câmera'][i]}</Button>)}</div>
      <svg ref={svg} viewBox="0 0 680 604" className="ap-map" onPointerMove={move} onPointerUp={()=>drag.current=null} onPointerCancel={()=>drag.current=null} aria-label="Planta superior do palco">
        <defs><pattern id="ap-grid" width={scale} height={scale} patternUnits="userSpaceOnUse" x={center.x} y={center.y}><path d={`M ${scale} 0 L 0 0 0 ${scale}`} fill="none" stroke="#8290a322" strokeWidth="1"/></pattern></defs>
        <rect width="680" height="604" fill="#111821"/><rect width="680" height="604" fill="url(#ap-grid)"/>
        <rect x={center.x-draft.width*scale/2} y={center.y-draft.depth*scale/2} width={draft.width*scale} height={draft.depth*scale} rx="8" stroke="#94a3b855" fill="#7994ab0d"/>
        <text x="340" y="24" textAnchor="middle" fill="#95a7b9" fontSize="12">FUNDO DO CENÁRIO · +Y</text><text x="340" y="590" textAnchor="middle" fill="#95a7b9" fontSize="12">FRENTE / PLATEIA · −Y</text>
        {draft.cameras.map(c=>{const p=xy(c.position),t=xy(c.target);return <g key={c.id}><line x1={p.x} y1={p.y} x2={t.x} y2={t.y} stroke={c.id===view?'#98c5ff':'#94a3b850'} strokeDasharray="6 5"/>{c.id===view&&<circle cx={t.x} cy={t.y} r="7" fill="none" stroke="#98c5ff"/>}<g transform={`translate(${p.x} ${p.y})`} onPointerDown={e=>begin(e,c.id,c.locked)} style={{cursor:c.locked?'pointer':'grab'}}><rect x="-15" y="-10" width="30" height="20" rx="5" fill="#182b42" stroke={selected===c.id?'#fff':'#98c5ff'} strokeWidth="2"/><path d="M 15 -6 L 23 -11 L 23 11 L 15 6" fill="#98c5ff"/><text y="24" fill="#ccd9e7" fontSize="10" textAnchor="middle">{c.name}</text></g></g>})}
        {draft.entities.map(e=>{const p=xy(e.position),color=stageColor[e.kind];return <g key={e.id} transform={`translate(${p.x} ${p.y})`} onPointerDown={v=>begin(v,e.id,e.locked)} style={{cursor:e.locked?'pointer':'grab'}}><circle r="15" fill={color+'30'} stroke={selected===e.id?'white':color} strokeWidth="2"/><line x1="0" y1="0" x2={Math.sin(e.rotation*Math.PI/180)*13} y2={-Math.cos(e.rotation*Math.PI/180)*13} stroke={color} strokeWidth="3"/><text y="28" textAnchor="middle" fill="#e5e7eb" fontSize="11">{e.name}{e.locked?' · 🔒':''}</text></g>})}
      </svg>
      <label className="ap-check"><input type="checkbox" checked={apply} onChange={e=>setApply(e.target.checked)}/> Aplicar o novo mapa a todas as cenas destravadas (mantém a imagem anterior para revisão)</label>
    </section>
    <aside className="ap-panel ap-inspector">
      <h2>Visão da câmera</h2>
      <Field label="Nome do cenário"><input disabled={busy} value={draft.name} onChange={e=>setDraft(d=>({...d,name:e.target.value}))}/></Field>
      <div className="ap-coordinates"><Field label="Largura (m)"><input disabled={busy} type="number" min="3" max="40" value={draft.width} onChange={e=>setDraft(d=>({...d,width:Number(e.target.value)}))}/></Field><Field label="Profundidade (m)"><input disabled={busy} type="number" min="3" max="40" value={draft.depth} onChange={e=>setDraft(d=>({...d,depth:Number(e.target.value)}))}/></Field></div>
      <select aria-label="Câmera de visualização" value={cam.id} onChange={e=>setView(e.target.value)}>{draft.cameras.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select>
      <svg className="ap-perspective" viewBox="0 0 320 180" role="img" aria-label="Projeção da câmera a partir do mapa"><rect width="320" height="180" fill="#131d28"/><path d="M0 100 H320 V180 H0Z" fill="#253241"/>{projectEntities(draft,cam).map(({entity,base,top,size})=><g key={entity.id}><rect x={base.x*320-Math.max(3,size*21)} y={Math.min(top.y,base.y)*180} width={Math.max(6,size*42)} height={Math.max(4,size*180)} rx="4" fill={guideColor(draft,entity)} fillOpacity=".65"/><text x={base.x*320} y={top.y*180-4} textAnchor="middle" fill="white" fontSize="7">{entity.name}</text></g>)}</svg>
      <p className="ap-caption">Guia geométrico, não uma fotografia. O Flow recebe essa referência junto às imagens de identidade.</p>
      <Field label="Item selecionado"><select value={selected} onChange={e=>select(e.target.value)}>{[...draft.entities,...draft.cameras].map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</select></Field>
      {item&&<><div className="ap-stage-toolbar"><Button secondary disabled={busy} onClick={()=>cameraSelected?changeCamera(item.id,{locked:!item.locked}):changeEntity(item.id,{locked:!item.locked})}>{item.locked?<Lock size={14}/>:<Unlock size={14}/>} {item.locked?'Destravar':'Travar'}</Button><Button secondary disabled={item.locked||busy||('target' in item&&draft.cameras.length===1)} onClick={()=>{setDraft(d=>({...d,entities:d.entities.filter(e=>e.id!==item.id),cameras:d.cameras.filter(c=>c.id!==item.id)}));setSelected(draft.cameras.find(c=>c.id!==item.id)?.id??draft.cameras[0].id)}}>Remover</Button></div>
      {item.locked===false&&[...layout.entities,...layout.cameras].some(e=>e.id===item.id&&e.locked)&&<p className="ap-caption">Salve o mapa para confirmar o destravamento antes de mover o item.</p>}
      <fieldset disabled={item.locked||busy||[...layout.entities,...layout.cameras].some(e=>e.id===item.id&&e.locked)} className="ap-fieldset">
        <Field label="Nome"><input value={item.name} onChange={e=>cameraSelected?changeCamera(item.id,{name:e.target.value}):changeEntity(item.id,{name:e.target.value})}/></Field>
        {coords('Posição em metros',item.position,position=>cameraSelected?changeCamera(item.id,{position}):changeEntity(item.id,{position}))}
        {cameraSelected&&<>{coords('Alvo da câmera',cameraSelected.target,target=>changeCamera(item.id,{target}))}<Field label="Campo de visão vertical (°)"><input type="number" min="15" max="110" value={cameraSelected.fov} onChange={e=>changeCamera(item.id,{fov:Number(e.target.value)})}/></Field><Field label="Referência fotográfica da câmera"><select value={cameraSelected.photoRefId??''} onChange={e=>changeCamera(item.id,{photoRefId:e.target.value||null})}><option value="">Nenhuma</option>{references.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></Field></>}
        {entitySelected&&<><div className="ap-coordinates"><Field label="Altura (m)"><input type="number" step=".1" min=".1" value={entitySelected.height} onChange={e=>changeEntity(item.id,{height:Number(e.target.value)})}/></Field><Field label="Rotação (°)"><input type="number" value={entitySelected.rotation} onChange={e=>changeEntity(item.id,{rotation:Number(e.target.value)})}/></Field></div><ReferencePicker references={references} selected={entitySelected.referenceIds} onChange={referenceIds=>changeEntity(item.id,{referenceIds})}/></>}
      </fieldset></>}
      <Field label="Referência geral do cenário"><select value={draft.backdropRefId??''} onChange={e=>setDraft(d=>({...d,backdropRefId:e.target.value||null}))}><option value="">Nenhuma</option>{references.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
      <div className="ap-stage-toolbar"><select aria-label="Tipo de referência" value={role} onChange={e=>setRole(e.target.value as typeof role)}>{[['singer','Cantor'],['band','Banda'],['stage','Cenário'],['object','Objeto'],['camera','Câmera']].map(([v,l])=><option key={v} value={v}>{l}</option>)}</select><Button secondary disabled={busy} onClick={()=>onImport(role)}><Upload size={14}/> Importar</Button></div>
    </aside>
  </div>
}
