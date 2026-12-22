import type { ButtonHTMLAttributes, ReactNode } from 'react'
import type { PreviewReference } from '../../../shared/atlasPreview/contracts'
export function Button({secondary,children,className='',...props}:ButtonHTMLAttributes<HTMLButtonElement>&{secondary?:boolean;children:ReactNode}){
  return <button type="button" {...props} className={'ap-button '+(secondary?'ap-secondary ':'')+className}>{children}</button>
}
export function Field({label,children}:{label:string;children:ReactNode}){return <label className="ap-field"><span>{label}</span>{children}</label>}
export function ReferencePicker({references,selected,onChange}:{references:PreviewReference[];selected:string[];onChange:(ids:string[])=>void}){
  return <div className="ap-reference-picker"><div className="ap-caption">Referências vinculadas</div>{references.length===0?<p className="ap-caption">Importe referências no StageSheet.</p>:references.map(r=><label key={r.id} className="ap-reference"><input type="checkbox" checked={selected.includes(r.id)} onChange={e=>onChange(e.target.checked?[...selected,r.id]:selected.filter(id=>id!==r.id))}/><img src={r.url} alt=""/><span>{r.name}</span></label>)}</div>
}
