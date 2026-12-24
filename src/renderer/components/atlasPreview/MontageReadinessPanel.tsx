import { Check, AlertCircle, ArrowRight, Scissors, Wrench } from 'lucide-react'
import type { PreviewProject, PreviewScene } from '../../../shared/atlasPreview/contracts'
import { inspectPreviewMontage, planHiddenTrims, planShortGapRepairs, type PreviewGap } from '../../../shared/atlasPreview/timeline'
import { Button } from './controls'

export function formatApprovalTime(seconds:number){
  const ms=Math.max(0,Math.round(seconds*1000))
  return `${Math.floor(ms/60000).toString().padStart(2,'0')}:${Math.floor(ms/1000%60).toString().padStart(2,'0')}.${(ms%1000).toString().padStart(3,'0')}`
}

/** LipSync e banda atrás de outra faixa: aparece antes dos vídeos, enquanto tirar ainda economiza. */
export function HiddenLipSyncPanel({trims,busy,onTrim}:{trims:ReturnType<typeof planHiddenTrims>;busy:boolean;onTrim:()=>void}){
  if(!trims.length)return null
  const seconds=Math.round(trims.reduce((n,t)=>n+t.seconds,0))
  return <section className="ap-panel" aria-label="LipSync escondido">
    <div className="ap-panel-head"><div><h2>{seconds} s de vídeo que ninguém vai ver</h2><p>{trims.length===1?'1 cena tem':`${trims.length} cenas têm`} LipSync ou banda atrás de outra faixa. Tire antes de gerar os vídeos.</p></div>
      <Button secondary disabled={busy} onClick={onTrim}><Scissors size={14}/> Tirar o escondido</Button></div>
  </section>
}

export function MontageReadinessPanel({p,busy,check,repairs,onApproveFrames,onRepair,onFocusScene,onFocusGap}:{p:PreviewProject;busy:boolean;check:ReturnType<typeof inspectPreviewMontage>;repairs:ReturnType<typeof planShortGapRepairs>;onApproveFrames:()=>void;onRepair:()=>void;onFocusScene:(s:PreviewScene)=>void;onFocusGap:(gap:PreviewGap)=>void}){
  if(!p.scenes.length||check.ready&&p.approvedRevision===p.revision)return null
  // Frames só esperando o "ok" do usuário não são problema: o botão resolve todos de uma vez.
  const onlyApproval=check.canApproveDisplayed&&!check.gaps.length&&!check.processing.length&&!check.missing.length
  const calm=check.ready||onlyApproval
  const issues=[...check.processing.map(s=>({s,label:'Geração pendente'})),...check.missing.map(s=>({s,label:s.images.some(i=>i.inputRevision===s.inputRevision)?'Escolha o frame da revisão atual':'Frame ausente ou desatualizado'})),...check.unapproved.map(s=>({s,label:'Frame para aprovar'}))]
  return <section className="ap-panel ap-montage-readiness" aria-label="Verificação da montagem">
    <div className="ap-panel-head">
      <div className="ap-readiness-heading"><span className={calm?'ap-readiness-ok':'ap-readiness-warning'}>{calm?<Check size={17}/>:<AlertCircle size={17}/>}</span><div><h2>{check.ready?'Montagem pronta para aprovação':onlyApproval?'Falta só a sua aprovação dos frames':'Pendências da montagem'}</h2><p>{check.approvedCount}/{p.scenes.length} frames aprovados · {check.gaps.length?`${check.gaps.length} ${check.gaps.length===1?'lacuna':'lacunas'} na timeline`:'Música totalmente coberta'}</p></div></div>
      <div className="ap-stage-toolbar">
        {check.canApproveDisplayed&&<Button secondary={!onlyApproval} disabled={busy} onClick={onApproveFrames}><Check size={14}/> Aprovar frames exibidos ({check.unapproved.length})</Button>}
        {repairs.length>0&&<Button secondary disabled={busy} onClick={onRepair}><Wrench size={14}/> Ajustar lacunas curtas ({repairs.length})</Button>}
      </div>
    </div>
    {check.ready?<p>Clique em <strong>Aprovar montagem</strong> no topo para liberar a preparação dos vídeos.</p>:<>
      {check.gaps.length>0&&<div className="ap-readiness-list" aria-label="Lacunas na montagem">{check.gaps.map(g=>{
        const repair=repairs.find(r=>r.gap.start===g.start&&r.gap.end===g.end)
        return <div className="ap-readiness-row" key={`${g.start}-${g.end}`}><span><strong className="ap-gap-time">{formatApprovalTime(g.start)} – {formatApprovalTime(g.end)}</strong><small>{((g.end-g.start)*1000<1000?`${Math.round((g.end-g.start)*1000)} ms`:`${(g.end-g.start).toFixed(3)} s`)} sem imagem{repair?' · Ajuste curto disponível':''}</small></span><Button secondary onClick={()=>onFocusGap(g)}>Ir ao trecho <ArrowRight size={13}/></Button></div>
      })}</div>}
      {issues.length>0&&<details className="ap-readiness-details" open={!onlyApproval}><summary>{onlyApproval?'Conferir frame por frame':`Frames pendentes (${issues.length})`}</summary><div className="ap-readiness-list" aria-label="Frames pendentes">{issues.map(({s,label})=><div className="ap-readiness-row" key={s.id}><span><strong>{s.title}</strong><small>{formatApprovalTime(s.start)} · {label}</small></span><Button secondary onClick={()=>onFocusScene(s)}>Ver cena <ArrowRight size={13}/></Button></div>)}</div></details>}
      {repairs.length>0&&<p className="ap-caption">O ajuste estende cenas vizinhas destravadas em até 250 ms, sem gerar imagens nem movimentar os outros cortes.</p>}
      {check.gaps.length>repairs.length&&<p className="ap-caption">Nos demais espaços, vá ao trecho e estenda uma cena ou crie uma nova.</p>}
    </>}
  </section>
}
