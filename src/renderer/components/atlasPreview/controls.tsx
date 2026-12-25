import { useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react'
import type { PreviewReference } from '../../../shared/atlasPreview/contracts'
export function Button({secondary,children,className='',...props}:ButtonHTMLAttributes<HTMLButtonElement>&{secondary?:boolean;children:ReactNode}){
  return <button type="button" {...props} className={'ap-button '+(secondary?'ap-secondary ':'')+className}>{children}</button>
}
/** Miniatura em cache do próprio Atlas; endereços de outra origem seguem como estão. */
export const thumbUrl=(url:string,width=360):string=>url.startsWith('atlas-media:')?`${url}&w=${width}`:url
export function Field({label,children}:{label:string;children:ReactNode}){return <label className="ap-field"><span>{label}</span>{children}</label>}
/** Campo numérico que deixa apagar e digitar "-" sem virar 0: só entrega números completos. */
export function NumberInput({value,onCommit,...props}:Omit<InputHTMLAttributes<HTMLInputElement>,'value'|'onChange'|'type'>&{value:number;onCommit:(value:number)=>void}){
  const [typed,setTyped]=useState<string|null>(null)
  return <input {...props} type="number" value={typed??String(value)} onBlur={()=>setTyped(null)} onChange={e=>{const raw=e.target.value;setTyped(raw);if(raw.trim()&&Number.isFinite(Number(raw)))onCommit(Number(raw))}}/>
}
export function ReferencePicker({references,selected,onChange}:{references:PreviewReference[];selected:string[];onChange:(ids:string[])=>void}){
  return <div className="ap-reference-picker"><div className="ap-caption">Referências vinculadas</div>{references.length===0?<p className="ap-caption">Importe referências no StageSheet.</p>:references.map(r=><label key={r.id} className="ap-reference"><input type="checkbox" checked={selected.includes(r.id)} onChange={e=>onChange(e.target.checked?[...selected,r.id]:selected.filter(id=>id!==r.id))}/><img src={r.url} alt=""/><span>{r.name}</span></label>)}</div>
}
