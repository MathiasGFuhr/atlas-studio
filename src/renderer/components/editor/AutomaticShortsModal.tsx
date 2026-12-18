import { useRef, useState } from 'react'
import { CalendarDays, Check, Loader2, Smartphone, Sparkles } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import type { EditorTimeline } from '@shared/editor/types'
import type { ShortsPublicationDraft } from '@shared/shorts'
import { planAutomaticShorts } from '@shared/editor/automaticShorts'
import { shortPublicationPath } from '@shared/shortsPublication'
import { Modal } from '../Modal'
import { Button } from '../Button'
import { getAtlasApi } from '../../lib/api'
import { useToast } from '../Toast'
import { notifyVideosChanged } from '../../lib/videoEvents'

type Item={key:string;range:{start:number;end:number};path:string|null;draft:ShortsPublicationDraft|null;date:string;status:'pending'|'rendering'|'copy'|'ready'|'failed'|'scheduled';error?:string;copyError?:string}
const time=(n:number)=>Math.floor(n/60)+':'+String(Math.floor(n%60)).padStart(2,'0')
export function AutomaticShortsModal({open,projectId,timeline,onClose,onBegin,onEnd,percent}:{open:boolean;projectId:string;timeline:EditorTimeline;onClose:()=>void;onBegin:()=>Promise<void>;onEnd:()=>void;percent:number|null}){
  const api=getAtlasApi(),navigate=useNavigate(),{push,pushError}=useToast()
  const [count,setCount]=useState<2|3>(3),[items,setItems]=useState<Item[]>([]),[running,setRunning]=useState(false),[saving,setSaving]=useState(false)
  const lock=useRef(false)
  const planned=planAutomaticShorts(timeline,count)
  const patch=(key:string,value:Partial<Item>)=>setItems(old=>old.map(i=>i.key===key?{...i,...value}:i))
  async function prepare(){
    if(lock.current||!planned.length)return
    lock.current=true;setRunning(true)
    const batch:Item[]=planned.map((r,i)=>({key:String(i+1),range:r,path:null,draft:null,date:'',status:'pending'}))
    setItems(batch)
    try{
      await onBegin()
      for(const item of batch){
        patch(item.key,{status:'rendering'})
        try{
          const result=await api.editor.makeShort({projectId,startSec:item.range.start,endSec:item.range.end,resolution:1080})
          patch(item.key,{path:result.outputPath})
          if(!result.publication)throw new Error(result.publicationError||'Arquivo salvo, mas o cadastro não foi preparado.')
          const p=result.publication
          patch(item.key,{status:'copy'})
          let copyError:string|undefined
          try{if(!p.channelId)throw new Error('Cantor não vinculado.')
            await api.shorts.regenerateCopy({jobId:p.jobId,clipId:p.clipId,channelId:p.channelId,fields:'all'})
          }catch(error){copyError=error instanceof Error?error.message:String(error)}
          const draft=await api.shorts.publicationDraft(p.jobId,p.clipId)
          patch(item.key,{draft,date:draft.existing?.scheduledDate??'',status:'ready',copyError:copyError??(draft.copySource==='ai'?undefined:'Texto local; revise ou gere novamente com IA.')})
        }catch(error){patch(item.key,{status:'failed',error:error instanceof Error?error.message:String(error)})}
      }
    }catch(error){pushError(error,'Não foi possível preparar os Shorts.')
      setItems(old=>old.map(i=>i.status==='pending'?{...i,status:'failed',error:'Preparação interrompida.'}:i))
    }finally{setRunning(false);lock.current=false;onEnd()}
  }
  async function regenerate(item:Item){
    const d=item.draft
    const channelId=d?.channelId
    if(!d||!channelId||lock.current)return
    lock.current=true;setSaving(true)
    try{await api.shorts.regenerateCopy({jobId:d.jobId,clipId:d.clipId,channelId,fields:'all'});const next=await api.shorts.publicationDraft(d.jobId,d.clipId);patch(item.key,{draft:next,copyError:next.copySource==='ai'?undefined:'Texto local; revise ou gere novamente com IA.'})}
    catch(error){patch(item.key,{copyError:error instanceof Error?error.message:String(error)})}
    finally{lock.current=false;setSaving(false)}
  }
  async function schedule(){
    if(lock.current)return
    const ready=items.filter(i=>i.status==='ready'&&i.draft?.channelId&&i.date)
    if(!ready.length)return
    lock.current=true;setSaving(true)
    let done=0
    try{
      for(const item of ready){
        const d=item.draft!
        try{await api.shorts.schedulePublication({jobId:d.jobId,clipId:d.clipId,channelId:d.channelId!,scheduledDate:item.date,title:d.title,description:d.description})
          patch(item.key,{status:'scheduled',error:undefined});done++
        }catch(error){patch(item.key,{error:error instanceof Error?error.message:String(error)})}
      }
      if(done){notifyVideosChanged();push(done+' Short(s) cadastrado(s) no calendário.','success')}
    }finally{lock.current=false;setSaving(false)}
  }
  const busy=running||saving
  return <Modal open={open} title="Shorts automáticos" onClose={()=>{if(!busy)onClose()}} footer={<>
    <Button variant="secondary" disabled={busy} onClick={onClose}>{items.length?'Fechar':'Cancelar'}</Button>
    {items.length===0?<Button disabled={busy||!planned.length} icon={<Sparkles className="h-4 w-4"/>} onClick={()=>void prepare()}>Gerar {planned.length||''} Shorts</Button>:<Button icon={<CalendarDays className="h-4 w-4"/>} disabled={busy||!items.some(i=>i.status==='ready'&&i.draft?.channelId&&i.date)} onClick={()=>void schedule()}>Cadastrar datas selecionadas</Button>}
  </>}>
    <div className="space-y-4">
      {!items.length?<><p className="text-sm text-muted">O Atlas seleciona trechos distintos da montagem, gera os vídeos verticais, prepara título e descrição e salva na pasta Shorts do projeto.</p>
        <div className="flex items-center gap-2"><span className="text-xs text-muted">Quantidade</span>{([2,3] as const).map(n=><Button key={n} variant={count===n?'primary':'secondary'} onClick={()=>setCount(n)}>{n} Shorts</Button>)}</div>
        <div className="space-y-2">{planned.map((r,i)=><div key={i} className="flex items-center justify-between rounded-lg border border-border-soft bg-elevated p-3 text-sm"><span className="flex items-center gap-2"><Smartphone className="h-4 w-4 text-accent"/> Short {i+1}</span><span className="font-mono text-xs text-muted">{time(r.start)} – {time(r.end)}</span></div>)}</div>
        {planned.length<count&&<p className="text-xs text-warning">A montagem tem conteúdo suficiente para {planned.length} trecho(s) distintos com pelo menos 12 segundos e boa cobertura de imagem.</p>}
      </>:items.map(item=><div key={item.key} className="space-y-2 rounded-xl border border-border-soft bg-elevated/50 p-3">
        <div className="flex items-center justify-between gap-2"><span className="text-sm font-semibold">Short {item.key} · {time(item.range.start)} – {time(item.range.end)}</span>
          <span className="flex items-center gap-1 text-xs text-muted">{item.status==='scheduled'?<><Check className="h-4 w-4 text-success"/> Cadastrado</>:item.status==='rendering'?<><Loader2 className="h-4 w-4 animate-spin"/> {percent??0}%</>:item.status==='copy'?'Gerando textos…':item.status==='ready'?'Pronto para agendar':item.status==='failed'?'Revisar':'Na fila'}</span></div>
        {item.draft&&<><input aria-label={'Título do Short '+item.key} maxLength={100} disabled={busy||item.status==='scheduled'} value={item.draft.title} onChange={e=>patch(item.key,{draft:{...item.draft!,title:e.target.value}})} className="w-full rounded-lg border border-border-soft bg-bg p-2 text-sm"/>
          <textarea aria-label={'Descrição do Short '+item.key} disabled={busy||item.status==='scheduled'} value={item.draft.description} rows={3} onChange={e=>patch(item.key,{draft:{...item.draft!,description:e.target.value}})} className="w-full rounded-lg border border-border-soft bg-bg p-2 text-xs"/>
          {item.copyError&&<div className="text-xs text-warning">IA indisponível: revise o texto local. <Button variant="ghost" className="h-7 px-1 text-xs" disabled={busy||!item.draft.channelId||item.status==='scheduled'} onClick={()=>void regenerate(item)}>Tentar IA novamente</Button></div>}
          {item.draft.channelId?<label className="flex flex-wrap items-center gap-2 text-xs text-muted">Data de publicação<input type="date" aria-label={'Data do Short '+item.key} disabled={busy||item.status==='scheduled'} value={item.date} onChange={e=>patch(item.key,{date:e.target.value})} className="rounded-lg border border-border-soft bg-bg p-2 text-sm text-text"/></label>:<Button variant="secondary" disabled={busy} onClick={()=>navigate(shortPublicationPath(item.draft!.jobId,item.draft!.clipId,null))}>Escolher cantor e data</Button>}
        </>}
        {item.path&&<p className="break-all text-xs text-muted">{item.path}</p>}{item.error&&<p role="alert" className="break-words text-xs text-danger">{item.error}</p>}
      </div>)}
      {items.length>0&&!busy&&<p className="text-xs text-muted">Os arquivos gerados ficam no projeto de Shorts mesmo sem data. Cadastrar uma data não publica no YouTube.</p>}
    </div>
  </Modal>
}
