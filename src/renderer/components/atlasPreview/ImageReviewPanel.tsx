import { useState, type ReactNode } from 'react'
import { ArrowRight, Loader2, ScanEye, Sparkles } from 'lucide-react'
import { displayImage, formatPreviewError, type PreviewProject, type PreviewScene } from '../../../shared/atlasPreview/contracts'
import { FRAME_PROBLEMS, type PreviewImageReview } from '../../../shared/atlasPreview/imageReview'
import { Button } from './controls'
import { autoReviewSummary, reviewFindings } from './imageReviewFindings'
import { getAtlasApi } from '../../lib/api'

/** Conferência antes de aprovar: o que a produção automática deixou para a pessoa e a revisão pedida por ela, que só aponta. */
export function ImageReviewPanel({project,aiPicker,beforeAiReview,onFocusScene}:{project:PreviewProject;aiPicker?:ReactNode;beforeAiReview?:()=>Promise<void>;onFocusScene:(s:PreviewScene)=>void}){
  const [report,setReport]=useState<PreviewImageReview|null>(null)
  const [running,setRunning]=useState<'local'|'ai'|null>(null)
  const [error,setError]=useState('')
  if(!project.scenes.some(s=>displayImage(s)))return null
  async function review(withAi:boolean){
    setRunning(withAi?'ai':'local');setError('')
    try{
      if(withAi)await beforeAiReview?.()
      setReport(await getAtlasApi().atlasPreview.reviewImages(project.id,withAi))
    }
    catch(e){setError(formatPreviewError(e))}
    finally{setRunning(null)}
  }
  const auto=report?null:autoReviewSummary(project)
  const findings=report?reviewFindings(project,report):auto?.findings??[]
  return <section className="ap-readiness" aria-label="Conferência das imagens">
    <div className="ap-panel-head"><div><h2>Conferir as imagens</h2><p>{report?`${report.checked} imagens conferidas${report.ai?` · revisão visual por ${report.ai.provider||'IA'}`:''}`:auto?.text??'Procura imagens repetidas antes de aprovar. A revisão com IA usa a IA escolhida.'}</p></div>
      <div className="ap-stage-toolbar">
        {aiPicker}
        <Button secondary disabled={!!running} onClick={()=>void review(false)}>{running==='local'?<Loader2 size={14} className="ap-spin"/>:<ScanEye size={14}/>} Procurar repetidas</Button>
        <Button secondary disabled={!!running} onClick={()=>void review(true)}>{running==='ai'?<Loader2 size={14} className="ap-spin"/>:<Sparkles size={14}/>} Revisar com IA</Button>
      </div>
    </div>
    {error&&<p role="alert" className="ap-error">{error}</p>}
    {report&&!findings.length&&<p role="status">{report.ai?'Nenhum problema apontado.':'Nenhuma imagem repetida.'}</p>}
    {findings.length>0&&<ul className="ap-readiness-list">
      {findings.map((f,i)=><li key={`${f.scene.id}-${i}`}><span><strong>{f.scene.title}</strong><small>{f.problem?`${FRAME_PROBLEMS[f.problem]} · ${f.note}`:f.note}</small></span><Button secondary aria-label={`Ver cena ${f.scene.title}`} onClick={()=>onFocusScene(f.scene)}>Ver cena <ArrowRight size={13}/></Button></li>)}
    </ul>}
  </section>
}
