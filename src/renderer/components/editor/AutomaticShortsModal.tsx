import { useEffect, useRef, useState } from 'react'
import { CalendarDays, Check, Download, FolderOpen, Loader2, Minus, RefreshCw, Sparkles, ThumbsDown } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import type { EditorTimeline } from '@shared/editor/types'
import { planAutomaticShorts } from '@shared/editor/automaticShorts'
import { shortPublicationPath } from '@shared/shortsPublication'
import { Modal } from '../Modal'
import { Button } from '../Button'
import { getAtlasApi } from '../../lib/api'
import { useToast } from '../Toast'
import { SongLanguageField, useSongLanguage } from './SongLanguageField'
import { approveAutomaticShort, createShortFromRange, discardAutomaticShort, generateAutomaticShorts, LOCAL_COPY_NOTICE, patchAutomaticShort, resetAutomaticShorts, useAutomaticShorts, type AutomaticShort } from '../../lib/automaticShortsStore'
import { notifyVideosChanged } from '../../lib/videoEvents'

const time=(n:number)=>Math.floor(n/60)+':'+String(Math.floor(n%60)).padStart(2,'0')
export function AutomaticShortsModal({open,projectId,timeline,onClose,onBegin,percent,stage}:{open:boolean;projectId:string;timeline:EditorTimeline;onClose:()=>void;onBegin:()=>Promise<void>;percent:number|null;stage:string|null}){
  const api=getAtlasApi(),navigate=useNavigate(),{push,pushError}=useToast()
  const [count,setCount]=useState<2|3>(3),[saving,setSaving]=useState(false),[redoing,setRedoing]=useState<string|null>(null),[notes,setNotes]=useState('')
  const {items,running,notice}=useAutomaticShorts(projectId)
  const lock=useRef(false),visible=useRef(open)
  useEffect(()=>{visible.current=open;return()=>{visible.current=false}},[open])
  const planned=planAutomaticShorts(timeline,count)
  const language=useSongLanguage(projectId,open)
  const patch=(key:string,value:Partial<AutomaticShort>)=>patchAutomaticShort(projectId,key,value)
  async function prepare(){
    let result
    try{result=await generateAutomaticShorts({projectId,timeline,count,begin:onBegin})}
    catch(error){pushError(error,'Não foi possível preparar os Shorts.');return}
    if(!result||visible.current)return
    if(result.ready)push(result.ready===1?'1 Short pronto. Abra os Shorts automáticos no Editor para assistir.':result.ready+' Shorts prontos. Abra os Shorts automáticos no Editor para assistir.','success')
    if(result.failed)push(result.failed===1?'1 Short não foi criado. Veja o motivo nos Shorts automáticos.':result.failed+' Shorts não foram criados. Veja o motivo nos Shorts automáticos.','error')
  }
  function redo(item:AutomaticShort){
    const request=notes.trim()
    setRedoing(null);setNotes('')
    void createShortFromRange({projectId,timeline,range:item.range,notes:request||undefined,redo:item,begin:onBegin})
  }
  async function regenerate(item:AutomaticShort){
    const d=item.draft
    const channelId=d?.channelId
    if(!d||!channelId||lock.current)return
    lock.current=true;setSaving(true)
    try{await api.shorts.regenerateCopy({jobId:d.jobId,clipId:d.clipId,channelId,fields:'all'});const next=await api.shorts.publicationDraft(d.jobId,d.clipId);patch(item.key,{draft:next,copyError:next.copySource==='ai'?undefined:LOCAL_COPY_NOTICE})}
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
  const busy=running||saving||items.some(i=>i.status==='exporting'||i.status==='copy')
  const exportedPath=items.find(i=>i.path)?.path
  async function openFolder(){
    if(!exportedPath)return
    try{await api.system.openPath(exportedPath.replace(/[\\/][^\\/]+$/,''))}catch(error){pushError(error,'Não foi possível abrir a pasta Shorts.')}
  }
  const waiting=items.some(i=>i.status==='review')
  return <Modal open={open} title="Shorts automáticos" onClose={onClose} footer={<>
    <Button variant="secondary" icon={running?<Minus className="h-4 w-4"/>:undefined} onClick={onClose}>{running?'Minimizar':items.length?'Fechar':'Cancelar'}</Button>
    {exportedPath&&<Button variant="secondary" icon={<FolderOpen className="h-4 w-4"/>} onClick={()=>void openFolder()}>Abrir pasta Shorts</Button>}
    {items.length>0&&!busy&&!waiting&&<Button variant="secondary" onClick={()=>resetAutomaticShorts(projectId)}>Gerar outros</Button>}
    {running&&!items.length?null:items.length===0?<Button disabled={busy||!planned.length||language.saving||!language.value?.code} icon={<Sparkles className="h-4 w-4"/>} onClick={()=>void prepare()}>Gerar {planned.length||''} Shorts</Button>:<Button icon={<CalendarDays className="h-4 w-4"/>} disabled={busy||!items.some(i=>i.status==='ready'&&i.draft?.channelId&&i.date)} onClick={()=>void schedule()}>Cadastrar datas selecionadas</Button>}
  </>}>
    <div className="space-y-4">
      {running&&!items.length?<div role="status" className="flex items-start gap-3 py-4"><Loader2 className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-accent"/><div><p className="text-sm font-semibold">A IA está dirigindo os Shorts</p><p className="mt-1 text-xs text-muted">Ela vê as cenas, lê a letra e escolhe o trecho, a abertura e o encerramento de cada um. A montagem dos planos vem em seguida.</p></div></div>:!items.length?<><p className="text-sm text-muted">A IA edita cada Short do zero: escolhe o trecho, monta os planos na batida com cenas do clipe inteiro, anima a letra, escreve a abertura e cria um encerramento próprio. Depois revisa o resultado. Você assiste antes de exportar. Só os aprovados são exportados para a pasta Shorts, com título e descrição.</p>
        <div className="flex items-center gap-2"><span className="text-xs text-muted">Quantidade</span>{([2,3] as const).map(n=><Button key={n} variant={count===n?'primary':'secondary'} onClick={()=>setCount(n)}>{n} Shorts</Button>)}</div>
        <SongLanguageField {...language}/>
        {planned.length<count&&<p className="text-xs text-warning">A montagem tem conteúdo suficiente para {planned.length} trecho(s) distintos com pelo menos 12 segundos e boa cobertura de imagem.</p>}
      </>:items.map(item=><div key={item.key} className="space-y-2 rounded-xl border border-border-soft bg-elevated/50 p-3">
        <div className="flex items-center justify-between gap-2"><span className="text-sm font-semibold">Short {item.key} · {time(item.range.start)} – {time(item.range.end)}</span>
          <span className="flex items-center gap-1 text-xs text-muted">{item.status==='scheduled'?<><Check className="h-4 w-4 text-success"/> Cadastrado</>:item.status==='rendering'?<><Loader2 className="h-4 w-4 animate-spin"/> {percent!=null?percent+'%':'Editando'}</>:item.status==='directing'?<><Loader2 className="h-4 w-4 animate-spin"/> Dirigindo</>:item.status==='review'?'Assista e decida':item.status==='exporting'?'Exportando…':item.status==='discarded'?'Não exportado':item.status==='copy'?'Gerando textos…':item.status==='ready'?'Pronto para agendar':item.status==='failed'?'Revisar':'Na fila'}</span></div>
        {item.direction?.idea&&item.status!=='discarded'&&<p className="text-xs text-muted">{item.direction.idea}</p>}
        {(item.status==='directing'||item.status==='rendering')&&<p role="status" className="text-xs text-muted">{item.status==='directing'?'A IA está vendo as cenas e lendo a letra deste trecho.':stage??'A IA está montando os planos na batida da música...'}</p>}
        {item.status==='review'&&item.preview&&<>
          <video controls preload="metadata" src={item.preview.url} aria-label={'Prévia do Short '+item.key} className="mx-auto block aspect-[9/16] h-[min(52vh,30rem)] rounded-lg bg-bg"/>
          <p className="text-xs text-muted">{[item.edit&&`${item.edit.shots} planos${item.edit.source==='ai'?' montados pela IA':''}${item.edit.revised?', corrigidos na revisão':''}.`,item.outroLanguage&&`Textos em ${item.outroLanguage.label.toLowerCase()}.`].filter(Boolean).join(' ')}</p>
          {item.edit?.source==='local'&&<p className="text-xs text-warning">A IA não montou este Short: {item.edit.notice} O Atlas cortou na batida. Use Refazer para tentar com a IA.</p>}
          {redoing===item.key&&<form className="space-y-2" onFocus={e=>e.currentTarget.scrollIntoView({block:'nearest'})} onSubmit={e=>{e.preventDefault();redo(item)}}>
            <label className="block text-xs text-muted">O que mudar? (opcional)
              <textarea autoFocus rows={2} maxLength={600} value={notes} onChange={e=>setNotes(e.target.value)} placeholder="Ex.: cortes mais rápidos no refrão, mais closes, letra no alto" className="mt-1 w-full rounded-lg border border-border-soft bg-bg p-2 text-sm text-text"/></label>
            <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={()=>setRedoing(null)}>Cancelar</Button><Button type="submit" disabled={busy} icon={<RefreshCw className="h-4 w-4"/>}>Refazer este Short</Button></div>
          </form>}
          <div className="flex flex-wrap justify-end gap-2">{redoing!==item.key&&<Button variant="secondary" disabled={busy} icon={<RefreshCw className="h-4 w-4"/>} onClick={()=>{setNotes('');setRedoing(item.key)}}>Refazer</Button>}<Button variant="secondary" icon={<ThumbsDown className="h-4 w-4"/>} onClick={()=>void discardAutomaticShort(projectId,item)}>Não exportar</Button><Button icon={<Download className="h-4 w-4"/>} onClick={()=>void approveAutomaticShort(projectId,item)}>Exportar este Short</Button></div>
        </>}
        {item.draft&&<><input aria-label={'Título do Short '+item.key} maxLength={100} disabled={busy||item.status==='scheduled'} value={item.draft.title} onChange={e=>patch(item.key,{draft:{...item.draft!,title:e.target.value}})} className="w-full rounded-lg border border-border-soft bg-bg p-2 text-sm"/>
          <textarea aria-label={'Descrição do Short '+item.key} disabled={busy||item.status==='scheduled'} value={item.draft.description} rows={3} onChange={e=>patch(item.key,{draft:{...item.draft!,description:e.target.value}})} className="w-full rounded-lg border border-border-soft bg-bg p-2 text-xs"/>
          {item.copyError&&<div className="text-xs text-warning">IA indisponível: revise o texto local. <Button variant="ghost" className="h-7 px-1 text-xs" disabled={busy||!item.draft.channelId||item.status==='scheduled'} onClick={()=>void regenerate(item)}>Tentar IA novamente</Button></div>}
          {item.draft.channelId?<label className="flex flex-wrap items-center gap-2 text-xs text-muted">Data de publicação<input type="date" aria-label={'Data do Short '+item.key} disabled={busy||item.status==='scheduled'} value={item.date} onChange={e=>patch(item.key,{date:e.target.value})} className="rounded-lg border border-border-soft bg-bg p-2 text-sm text-text"/></label>:<Button variant="secondary" disabled={busy||waiting} title={waiting?'Decida antes sobre os Shorts que ainda não foram exportados':undefined} onClick={()=>navigate(shortPublicationPath(item.draft!.jobId,item.draft!.clipId,null))}>Escolher cantor e data</Button>}
        </>}
        {item.path&&<p className="break-all text-xs text-muted">{item.path}</p>}{item.error&&<p role="alert" className="break-words text-xs text-danger">{item.error}</p>}
      </div>)}
      {notice&&items.length>0&&<p className="text-xs text-warning">A IA não dirigiu estes Shorts: {notice} O Atlas usou trechos, versos e imagens da própria música.</p>}
      {running&&<p className="text-xs text-muted">Pode minimizar e continuar usando o Atlas. A criação segue até o fim e você assiste depois.</p>}
      {items.length>0&&!busy&&<p className="text-xs text-muted">{waiting?'O que você não aprovar não é exportado.':'Os Shorts exportados ficam no projeto de Shorts mesmo sem data. Cadastrar uma data não publica no YouTube.'}</p>}
    </div>
  </Modal>
}
