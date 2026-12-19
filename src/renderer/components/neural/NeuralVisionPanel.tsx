import { useEffect,useState } from 'react'
import { Film } from 'lucide-react'
import type { NeuralVisionSnapshot } from '../../../shared/neural/contracts'
import { getAtlasApi } from '../../lib/api'
const btn='rounded-lg border border-border px-3 py-2 text-body-sm text-text hover:bg-hover disabled:opacity-50'
export function NeuralVisionPanel({accountId,enabled,busy,toggle}:{accountId:string;enabled:boolean;busy:boolean;toggle:()=>void}){
  const api=getAtlasApi()
  const [data,setData]=useState<NeuralVisionSnapshot|null>(null)
  const [editor,setEditor]=useState('')
  const [offset,setOffset]=useState(0)
  const [reload,setReload]=useState(0)
  const [error,setError]=useState('')
  useEffect(()=>{
    let current=true;setData(null);setError('')
    if(enabled)void api.neural.getVisionCatalog({expectedAccountId:accountId,...(editor?{editorProjectId:editor}:{}),offset}).then(next=>{if(current)setData(next)}).catch(()=>{if(current)setError('Não foi possível consultar o inventário autorizado.')})
    return()=>{current=false}
  },[accountId,api,enabled,editor,offset,reload])
  return <section aria-labelledby="neural-vision-title" className="mt-5 max-w-4xl rounded-2xl bg-card p-5 sm:p-7">
    <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0 flex-1">
      <h2 id="neural-vision-title" className="flex items-center gap-3 text-title font-semibold text-text"><Film className="h-5 w-5" aria-hidden="true"/>Neural Vision · Inventário</h2>
      <p className="mt-2 text-body-sm text-muted">Consulta os metadados registrados de mídias dos projetos autorizados. Não lê frames, não analisa o vídeo nem envia arquivos.</p>
      </div><button className={btn} disabled={busy} type="button" onClick={toggle}>{enabled?'Desativar Vision':'Ativar inventário'}</button></div>
    {enabled&&<div className="mt-4">
      {error&&<p role="alert" className="text-body-sm text-danger">{error}</p>}
      {!data&&!error&&<p role="status" className="text-body-sm text-muted">Consultando inventário…</p>}
      <button type="button" className={btn+' mb-3'} onClick={()=>setReload(n=>n+1)}>Atualizar</button>
      {data&&<>
        {data.editors.length===0?<p className="text-body-sm text-muted">Nenhum Editor com vínculo comprovado.</p>:<label className="block text-body-sm text-muted">Projeto
          <select className="mt-1 w-full rounded-lg border border-border bg-input p-2 text-body text-text" value={data.selectedEditorId??''} onChange={e=>{setEditor(e.target.value);setOffset(0)}}>{data.editors.map(p=><option value={p.id} key={p.id}>{p.name}</option>)}</select>
        </label>}
        <p className="mt-3 text-body-sm text-muted">{data.total} mídias registradas · inspeção física não realizada</p>
        <ul className="mt-2 max-h-72 divide-y divide-border-soft overflow-auto">{data.assets.map(asset=><li key={asset.id} className="py-3"><p className="break-words text-body-sm font-medium text-text">{asset.name}</p><p className="text-body-sm text-muted">{asset.kind}{asset.durationSec!==null?' · '+asset.durationSec.toFixed(1)+' s':''}{asset.width&&asset.height?' · '+asset.width+' × '+asset.height:''}{asset.fps?' · '+asset.fps.toFixed(1)+' fps':''} · {asset.hasAudio?'Áudio registrado':'Sem áudio registrado'}</p></li>)}</ul>
        <div className="mt-2 flex gap-2">{offset>0&&<button className={btn} type="button" onClick={()=>setOffset(Math.max(0,offset-40))}>Anterior</button>}{data.nextOffset!==null&&<button type="button" className={btn} onClick={()=>setOffset(data.nextOffset!)}>Próxima</button>}</div>
      </>}
    </div>}
  </section>
}
