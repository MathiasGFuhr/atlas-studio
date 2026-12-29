import { ArrowRight, Scissors, Wrench } from 'lucide-react'
import type { PreviewScene } from '../../../shared/atlasPreview/contracts'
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
  return <section className="ap-tip" aria-label="Economia nos vídeos">
    <p><strong>Dá para economizar {seconds} s de vídeo.</strong> {trims.length===1?'1 cena tem':`${trims.length} cenas têm`} um pedaço escondido atrás de outra, que ninguém vai ver.</p>
    <Button secondary disabled={busy} onClick={onTrim}><Scissors size={14}/> Tirar o escondido</Button>
  </section>
}

/** Lista completa do que falta, para quem prefere resolver item por item. */
export function MontageReadinessPanel({total,busy,check,repairs,onApproveFrames,onRepair,onFocusScene,onFocusGap}:{total:number;busy:boolean;check:ReturnType<typeof inspectPreviewMontage>;repairs:ReturnType<typeof planShortGapRepairs>;onApproveFrames:()=>void;onRepair:()=>void;onFocusScene:(s:PreviewScene)=>void;onFocusGap:(gap:PreviewGap)=>void}){
  const missingLabel=(s:PreviewScene)=>s.generation?.status==='failed'?`Falhou${s.generation.error?` · ${s.generation.error}`:''}`:s.generation?.status==='cancelled'?'Cancelada':s.images.some(i=>i.inputRevision===s.inputRevision)?'Escolha a imagem':'Sem imagem atual'
  const issues=[...check.processing.map(s=>({s,label:s.generation?.status==='uncertain'?'Conferir no Flow':'Sendo criada'})),...check.missing.map(s=>({s,label:missingLabel(s)})),...check.unapproved.map(s=>({s,label:'Falta aprovar'}))]
  return <section className="ap-readiness" id="ap-readiness" aria-label="Tudo o que falta">
    <div className="ap-panel-head"><div><h2>Tudo o que falta</h2><p>{check.approvedCount} de {total} imagens aprovadas</p></div>
      <div className="ap-stage-toolbar">
        {check.canApproveDisplayed&&<Button secondary disabled={busy} onClick={onApproveFrames}>Aprovar só as imagens ({check.unapproved.length})</Button>}
        {repairs.length>0&&<Button secondary disabled={busy} onClick={onRepair}><Wrench size={14}/> Fechar espaços curtos ({repairs.length})</Button>}
      </div>
    </div>
    <ul className="ap-readiness-list">
      {check.gaps.map(g=><li key={`${g.start}-${g.end}`}><span><strong>Trecho sem imagem</strong><small>{formatApprovalTime(g.start)} a {formatApprovalTime(g.end)}{repairs.some(r=>r.gap.start===g.start&&r.gap.end===g.end)?' · dá para fechar sem criar imagem':''}</small></span><Button secondary aria-label={`Ir ao trecho de ${formatApprovalTime(g.start)}`} onClick={()=>onFocusGap(g)}>Ir ao trecho <ArrowRight size={13}/></Button></li>)}
      {issues.map(({s,label})=><li key={s.id}><span><strong>{s.title}</strong><small>{formatApprovalTime(s.start)} · {label}</small></span><Button secondary aria-label={`Ver cena ${s.title}`} onClick={()=>onFocusScene(s)}>Ver cena <ArrowRight size={13}/></Button></li>)}
    </ul>
  </section>
}
