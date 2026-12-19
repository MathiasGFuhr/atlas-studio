import { useCallback,useEffect,useRef,useState } from 'react'
import { Film } from 'lucide-react'
import type { NeuralVisionSnapshot,NeuralVisionInspection } from '../../../shared/neural/contracts'
import { getAtlasApi } from '../../lib/api'
const btn='rounded-lg border border-border px-3 py-2 text-body-sm text-text hover:bg-hover disabled:opacity-50'
export function NeuralVisionPanel({accountId,enabled,busy,toggle}:{accountId:string;enabled:boolean;busy:boolean;toggle:()=>void}){
  const api=getAtlasApi()
  const [data,setData]=useState<NeuralVisionSnapshot|null>(null)
  const [editor,setEditor]=useState('')
  const [offset,setOffset]=useState(0)
  const [reload,setReload]=useState(0)
  const [error,setError]=useState('')
  const [inspection,setInspection]=useState<NeuralVisionInspection|null>(null)
  const [inspecting,setInspecting]=useState<string|null>(null)
  const [inspectionError,setInspectionError]=useState('')
  const epoch=useRef(0)
  const invalidate=useCallback(()=>{epoch.current++},[])
  useEffect(()=>{
    let current=true;setData(null);setError('');setInspection(null);setInspectionError('');setInspecting(null);invalidate()
    if(enabled)void api.neural.getVisionCatalog({expectedAccountId:accountId,...(editor?{editorProjectId:editor}:{}),offset}).then(next=>{if(current)setData(next)}).catch(()=>{if(current)setError('Não foi possível consultar o inventário autorizado.')})
    return()=>{current=false;invalidate()}
  },[accountId,api,enabled,editor,offset,reload,invalidate])
  const inspect=async(assetId:string)=>{
    if(!enabled||!data?.selectedEditorId||inspecting)return
    const request=++epoch.current
    setInspecting(assetId);setInspection(null);setInspectionError('')
    try{
      const result=await api.neural.inspectVideo({expectedAccountId:accountId,editorProjectId:data.selectedEditorId,assetId,confirmLocalInspection:true})
      if(epoch.current===request)setInspection(result)
    }catch{
      if(epoch.current===request)setInspectionError('Amostra indisponível. Verifique a autorização, o arquivo MP4/MOV de até 64 MiB, a pasta gerenciada e o espaço temporário.')
    }finally{if(epoch.current===request)setInspecting(null)}
  }
  return <section aria-labelledby="neural-vision-title" className="mt-5 max-w-4xl rounded-2xl bg-card p-5 sm:p-7">
    <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0 flex-1">
      <h2 id="neural-vision-title" className="flex items-center gap-3 text-title font-semibold text-text"><Film className="h-5 w-5" aria-hidden="true"/>Neural Vision · Inventário</h2>
      <p className="mt-2 text-body-sm text-muted">Consulte os metadados registrados dos projetos autorizados. A amostra opcional decodifica até 8 segundos do vídeo no próprio computador; não usa IA externa.</p>
      </div><button className={btn} disabled={busy} type="button" onClick={toggle}>{enabled?'Desativar Vision':'Ativar inventário'}</button></div>
    {enabled&&<div className="mt-4">
      {error&&<p role="alert" className="text-body-sm text-danger">{error}</p>}
      {!data&&!error&&<p role="status" className="text-body-sm text-muted">Consultando inventário…</p>}
      <button type="button" className={btn+' mb-3'} onClick={()=>setReload(n=>n+1)}>Atualizar</button>
      {data&&<>
        {data.editors.length===0?<p className="text-body-sm text-muted">Nenhum Editor com vínculo comprovado.</p>:<label className="block text-body-sm text-muted">Projeto
          <select className="mt-1 w-full rounded-lg border border-border bg-input p-2 text-body text-text" value={data.selectedEditorId??''} onChange={e=>{setEditor(e.target.value);setOffset(0)}}>{data.editors.map(p=><option value={p.id} key={p.id}>{p.name}</option>)}</select>
        </label>}
        <p className="mt-3 text-body-sm text-muted">{data.total} mídias registradas · metadados do inventário</p>
        <p className="mt-1 text-body-sm text-muted">Amostra manual: MP4/MOV gerenciado de até 64 MiB, cópia temporária removida após a leitura. Nenhuma memória é criada.</p>
        {inspectionError&&<p role="alert" className="mt-2 text-body-sm text-danger">{inspectionError}</p>}
        <ul className="mt-2 max-h-96 divide-y divide-border-soft overflow-auto">{data.assets.map(asset=><li key={asset.id} className="py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1"><p className="break-words text-body-sm font-medium text-text">{asset.name}</p><p className="text-body-sm text-muted">{asset.kind}{asset.durationSec!==null?' · '+asset.durationSec.toFixed(1)+' s':''}{asset.width&&asset.height?' · '+asset.width+' × '+asset.height:''}{asset.fps?' · '+asset.fps.toFixed(1)+' fps':''} · {asset.hasAudio?'Áudio registrado':'Sem áudio registrado'}</p></div>
            {asset.kind==='video'&&<button type="button" className={btn+' min-h-9 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent'} disabled={busy||inspecting!==null} onClick={()=>void inspect(asset.id)}>{inspecting===asset.id?'Analisando…':'Analisar amostra local'}</button>}
          </div>
          {inspection?.assetId===asset.id&&<div role="status" className="mt-3 rounded-lg bg-elevated p-3 text-body-sm text-text">
            <p className="font-medium">{inspection.sampleCount} quadros amostrados · {inspection.firstSampleSec.toFixed(2)}–{inspection.lastSampleSec.toFixed(2)} s</p>
            <dl className="mt-2 grid grid-cols-3 gap-x-3 gap-y-1 tabular-nums">
              <div><dt className="text-muted">Luma média</dt><dd>{inspection.meanLuma.toFixed(1)}</dd></div>
              <div><dt className="text-muted">Contraste Y</dt><dd>{inspection.contrastSpread.toFixed(1)}</dd></div>
              <div><dt className="text-muted">Saturação média</dt><dd>{inspection.meanSaturation.toFixed(1)}</dd></div>
            </dl>
            <p className="mt-2 text-body-sm text-muted">Métricas técnicas da amostra (YUV de 8 bits), não avaliação artística nem análise integral do vídeo.</p>
          </div>}
        </li>)}</ul>
        <div className="mt-2 flex gap-2">{offset>0&&<button className={btn} type="button" onClick={()=>setOffset(Math.max(0,offset-40))}>Anterior</button>}{data.nextOffset!==null&&<button type="button" className={btn} onClick={()=>setOffset(data.nextOffset!)}>Próxima</button>}</div>
      </>}
    </div>}
  </section>
}
