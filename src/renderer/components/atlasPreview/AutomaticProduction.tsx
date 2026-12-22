import { useEffect, useState } from 'react'
import { Check, Image, Loader2, Pause, Play, Sparkles } from 'lucide-react'
import type { Channel } from '../../../shared/types'
import { automationRunning, displayImage, type PreviewAutomaticConfig, type PreviewProject } from '../../../shared/atlasPreview/contracts'
import { getAtlasApi } from '../../lib/api'
import { Button, Field } from './controls'

const labels={analyzing:'Analisando a música',references:'Criando as referências',frames:'Gerando frames na timeline',review:'Revisão manual',paused:'Produção pausada',failed:'Geração interrompida'}
const statuses={waiting:'Aguardando referências',queued:'Na fila',running:'Gerando imagem…',ready:'Pronta',failed:'Falhou',uncertain:'Verificar no Flow'}
export function AutomaticProduction({p,busy,onStart,onPause,onResume,onFinish,onTimeline}:{p:PreviewProject;busy:boolean;onStart:(c:PreviewAutomaticConfig)=>void;onPause:()=>void;onResume:()=>void;onFinish:()=>void;onTimeline:()=>void}){
  const a=p.automation
  const layout=p.layouts.find(l=>l.id===p.layoutId)!
  const [config,setConfig]=useState<PreviewAutomaticConfig>(a?.config??{formation:layout.entities.filter(e=>e.kind==='singer').length>1?'duo':'solo',secondaryChannelId:null,withBand:layout.entities.some(e=>e.kind==='musician'),presentation:'show',audience:true,brief:'',engine:'flow'})
  const [channels,setChannels]=useState<Channel[]>([])
  const [channelsError,setChannelsError]=useState('')
  const [expanded,setExpanded]=useState<string|null>(null)
  useEffect(()=>{let alive=true;getAtlasApi().channels.list({channelType:'music'}).then(v=>{if(alive)setChannels(v)}).catch(e=>{if(alive)setChannelsError(String(e))});return()=>{alive=false}},[])
  const change=(v:Partial<PreviewAutomaticConfig>)=>setConfig(old=>({...old,...v}))
  const ready=p.scenes.filter(s=>displayImage(s)?.inputRevision===s.inputRevision).length
  const editExists=p.scenes.some(s=>s.locked||s.inputRevision!==1||s.images.length||s.generation||s.imagePrompt||s.videoPrompt||s.referenceIds.length||s.motion.length||!/^Corte \d+$/.test(s.title))
  const running=automationRunning(a)&&!a?.interrupted
  return <div className="ap-auto">
    {!a?<section className="ap-panel">
      <div className="ap-panel-head"><h2>Produção automática</h2></div>
      <p className="ap-caption">O Atlas analisa a música, gera um universo visual consistente e monta os frames. Você revisa tudo antes de gerar vídeos.</p>
      <div className="ap-auto-config">
        <Field label="Tipo de apresentação"><select value={config.presentation} onChange={e=>{const presentation=e.target.value as PreviewAutomaticConfig['presentation'];change({presentation,audience:presentation==='show'})}} disabled={busy}><option value="show">Show ao vivo</option><option value="studio">Estúdio</option><option value="acoustic">Acústico</option><option value="clip">Videoclipe</option></select></Field>
        <Field label="Formação"><select value={config.formation} disabled={busy} onChange={e=>change({formation:e.target.value as PreviewAutomaticConfig['formation'],secondaryChannelId:null})}><option value="solo">Cantor solo</option><option value="duo">Dupla / participação</option></select></Field>
        {config.formation==='duo'&&<Field label="Segundo cantor"><select value={config.secondaryChannelId??''} disabled={busy} onChange={e=>change({secondaryChannelId:e.target.value||null})}><option value="">Selecione o cantor</option>{channels.filter(c=>c.id!==p.sourceChannelId&&c.name!==p.channelName).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select>{channelsError&&<small>{channelsError}</small>}</Field>}
        {config.withBand&&<Field label="Motor de vídeo da Banda"><select value="comfy" disabled aria-label="Motor de vídeo da Banda (fixo)"><option value="comfy">ComfyUI (fixo)</option></select></Field>}
        <Field label="Motor de vídeo da Plateia / B-roll"><select value={config.engine} disabled={busy} onChange={e=>change({engine:e.target.value as PreviewAutomaticConfig['engine']})}><option value="flow">Atlas Flow</option><option value="comfy">ComfyUI</option></select></Field>
      </div>
      <div className="ap-stage-toolbar"><label className="ap-check"><input type="checkbox" checked={config.withBand} disabled={busy} onChange={e=>change({withBand:e.target.checked})}/> Com banda</label><label className="ap-check"><input type="checkbox" checked={config.audience} disabled={busy} onChange={e=>change({audience:e.target.checked})}/> Com plateia</label></div>
      <Field label="Direção artística / estilo visual"><textarea rows={4} placeholder="Ex.: show country gospel ao ar livre, tarde ensolarada, figurino elegante e palco de madeira; abertura com um detalhe da luz…" maxLength={2500} disabled={busy} value={config.brief} onChange={e=>change({brief:e.target.value})}/></Field>
      <div className="ap-auto-checklist">{['CharacterSheet de cada cantor',...(config.withBand?['BandSheet da banda']:[]),'Microfone e pedestal','Cenário vazio','Palco frontal, lateral e reverso',...(config.audience?['Plateia vista do palco']:[]),'Frames sincronizados com a música'].map(v=><span key={v}><Check size={14}/>{v}</span>)}</div>
      {editExists&&<p className="ap-caption">Este Preview já tem direção manual. Crie outro Preview para iniciar a produção automática sem perder as cenas.</p>}
      <Button disabled={busy||editExists||config.formation==='duo'&&!config.secondaryChannelId} onClick={()=>onStart(config)}><Sparkles size={16}/>{busy?'Preparando…':'Gerar prévia completa'}</Button>
      <p className="ap-caption">As imagens serão geradas no Flow, três por vez. Para vídeos, Banda sempre usa ComfyUI; a escolha de motor vale para Plateia e B-roll.</p>
    </section>:<>
      <section className="ap-panel">
        <div className="ap-panel-head"><div><h2>{a.interrupted?'Produção interrompida · retome quando quiser':labels[a.status]}</h2><p>{a.references.filter(r=>r.status==='ready').length}/{a.references.length} referências · {ready}/{p.scenes.length} frames</p></div><div className="ap-stage-toolbar">
        {running?<Button secondary disabled={busy} onClick={onPause}><Pause size={15}/> Pausar novos envios</Button>:a.status!=='review'&&<><Button disabled={busy} onClick={onResume}><Play size={15}/> Retomar produção</Button><Button secondary disabled={busy} onClick={onFinish}>Encerrar e editar</Button></>}
        <Button secondary onClick={onTimeline}><Play size={15}/> Abrir timeline</Button></div></div>
        <div className="ap-auto-progress"><div><span>Referências</span><progress max={Math.max(1,a.references.length)} value={a.references.filter(r=>r.status==='ready').length}/></div><div><span>Frames</span><progress max={Math.max(1,p.scenes.length)} value={ready}/></div></div>
        {a.error&&<p className="ap-error">{a.error}</p>}
        <p className="ap-caption">{a.status==='review'?'Revise a montagem, altere prompts e regenere somente as cenas necessárias. Nenhum vídeo foi gerado.':'A geração continua mesmo ao abrir a timeline. Pausar impede novos envios; tarefas já enviadas podem terminar.'}</p>
      </section>
      <section className="ap-panel"><h2>Referências da produção</h2>
        <div className="ap-auto-refs">{a.references.map(j=>{
          const ref=p.references.find(r=>r.id===j.referenceId)
          return <article className="ap-auto-ref" key={j.key}>
            {ref?<button className="ap-auto-ref-image" onClick={()=>setExpanded(ref.id)} aria-label={'Ampliar '+j.title}><img src={ref.url} alt={j.title}/></button>:<div className="ap-auto-ref-image ap-auto-placeholder">{['queued','running'].includes(j.status)?<Loader2 size={24} className="ap-spin"/>:<Image size={25}/>}</div>}
            <div><strong>{j.title}</strong><span>{statuses[j.status]}</span>{j.error&&<small>{j.error}</small>}</div>
          </article>
        })}</div>
      </section>
      {expanded&&<div className="ap-ref-overlay" role="dialog" aria-modal="true" aria-label="Referência ampliada" onClick={()=>setExpanded(null)}><div><Button secondary onClick={()=>setExpanded(null)}>Fechar</Button><img src={p.references.find(r=>r.id===expanded)?.url} alt="Referência ampliada"/></div></div>}
    </>}
  </div>
}
