import { useEffect,useRef,useState } from 'react'
import type { NeuralMemoryScope,NeuralTransferExport } from '../../../shared/neural/contracts'
import { getAtlasApi } from '../../lib/api'
import { useConfirm } from '../../hooks/useConfirm'
const btn='rounded-lg border border-border px-3 py-2 text-body-sm text-text hover:bg-hover disabled:opacity-50'
export function NeuralMemoryTransferPanel({accountId,scope,targetId,label,onUpdated}:{accountId:string;scope:NeuralMemoryScope;targetId:string|null;label:string;onUpdated:()=>void}){
  const api=getAtlasApi()
  const {confirm,dialog}=useConfirm()
  const [exported,setExported]=useState<NeuralTransferExport|null>(null)
  const [input,setInput]=useState('')
  const [busy,setBusy]=useState(false)
  const [status,setStatus]=useState('')
  const alive=useRef(true)
  useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
  const base={expectedAccountId:accountId,scope,targetId}
  async function prepare(offset=0){
    if(busy)return
    setBusy(true);setStatus('');setExported(null)
    try{const next=await api.neural.exportMemory({...base,offset});if(alive.current)setExported(next)}
    catch{if(alive.current)setStatus('Não foi possível exportar este escopo.')}
    finally{if(alive.current)setBusy(false)}
  }
  async function importFile(){
    if(busy||!input.trim())return
    if(!await confirm({title:'Importar memórias?',details:[{label:'Destino',value:label}],message:'As memórias novas entram aguardando a sua revisão.',confirmLabel:'Importar'}))return
    setBusy(true);setStatus('')
    try{
      const r=await api.neural.importMemory({...base,json:input})
      if(alive.current){setStatus(r.created+' candidatas criadas · '+r.duplicates+' duplicadas · '+r.conflicts+' conflitos · '+r.failed+' falhas');setInput('');onUpdated()}
    }catch{if(alive.current)setStatus('Pacote inválido ou não autorizado. Confira formato, escopo e limite.')}
    finally{if(alive.current)setBusy(false)}
  }
  async function exportObsidianVault(){
    if(busy)return
    setBusy(true);setStatus('')
    try{
      const vaultFolderPath=await api.dialog.selectFolder()
      if(!alive.current||!vaultFolderPath)return
      const res=await api.neural.exportObsidianMarkdown({...base,vaultFolderPath})
      if(alive.current)setStatus(res.exportedCount+' nota(s) Markdown (.md com frontmatter YAML e wikilinks) gravadas em Atlas Neural dentro do Vault Obsidian.')
    }catch{if(alive.current)setStatus('Não foi possível exportar notas para o Vault Obsidian.')}
    finally{if(alive.current)setBusy(false)}
  }
  function download(){
    if(!exported)return
    const url=URL.createObjectURL(new Blob([exported.json],{type:'application/json'}))
    const link=document.createElement('a');link.href=url;link.download='atlas-neural-memorias.json';link.click()
    setTimeout(()=>URL.revokeObjectURL(url),1000)
  }
  return <details className="mt-4 rounded-lg border border-border p-3">
    {dialog}
    <summary className="cursor-pointer text-body font-medium text-text">Transferir memórias · {label}</summary>
    <p className="mt-3 text-body-sm text-muted">Exporte somente confirmadas em pacotes locais de até 20 regras. Importe em outro escopo como candidatas; nenhuma confirmação via arquivo. Regras da pesquisa web ficam fora deste formato, que ainda não preserva fontes.</p>
    <div className="mt-3 flex flex-wrap gap-2">
      <button className={btn} type="button" disabled={busy} onClick={()=>void prepare()}>Preparar exportação JSON</button>
      <button className={btn} type="button" disabled={busy} onClick={()=>void exportObsidianVault()}>Exportar para Vault Obsidian (.md)</button>
    </div>
    {exported&&<div className="mt-2">
      <p className="text-body-sm text-muted">{exported.exported} memórias no pacote · {exported.omitted} não exportáveis</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button className={btn} type="button" onClick={download}>Salvar JSON</button>
        {exported.nextOffset!==null&&<button className={btn} type="button" disabled={busy} onClick={()=>void prepare(exported.nextOffset!)}>Próximo pacote</button>}
      </div>
    </div>}
    <label className="mt-4 block text-body-sm text-muted">Abrir pacote JSON local
      <input className="mt-2 block w-full text-body-sm text-text" type="file" accept=".json,application/json" disabled={busy} onChange={e=>{
        const file=e.target.files?.[0];if(!file)return
        if(file.size>240000){setStatus('Arquivo muito grande.');return}
        void file.text().then(text=>{if(alive.current){if(text.length<=60000)setInput(text);else setStatus('Pacote muito grande.')}}).catch(()=>{if(alive.current)setStatus('Não foi possível ler o arquivo.')})
      }}/>
    </label>
    <label className="mt-3 block text-body-sm text-muted">Ou cole o conteúdo do pacote
      <textarea value={input} maxLength={60000} rows={4} disabled={busy} onChange={e=>setInput(e.target.value)} className="mt-1 w-full rounded-lg border border-border bg-input p-2 text-body-sm text-text"/>
    </label>
    <button className={btn+' mt-2'} type="button" disabled={busy||!input.trim()} onClick={()=>void importFile()}>Importar candidatas</button>
    {status&&<p role="status" className="mt-3 text-body-sm text-muted">{status}</p>}
  </details>
}
