/** Manual/no-MCP requests use the same native Atlas Flow tools as the agent. */
import type { DirectorProposedExpansionScene } from '../../../shared/creativeEngine/cinematicExpansion'
import type { ProjectReferenceResolution } from '../../../shared/aiStudio/projectReferenceResolver'
import type { EditorAtlasFlowSceneContext } from '../../../shared/editor/editorChatTurn'
import { resolveEditorProjectReferences } from './EditorAiDirectorService'
import { editorRepository } from '../../repositories/editorRepository'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { resolveLinkedProductionRun } from '../aiStudio/productionDossier'
import { executeEditorAtlasFlowTool, getPendingEditorAtlasFlowPlan } from './EditorAtlasFlowService'
import type { ProductionCreativeFreedomPermissions } from '../../../shared/creativeEngine/sessionContracts'

/** Pedido de criação interpretado do texto livre do usuário (sem receita criativa fixa). */
export interface ChatVisualRequest {
  /** Texto original do usuário (preservado no registro). */
  userText: string
  /** Quantas cenas o usuário pediu (null = decidir pela inteligência musical). */
  requestedCount: number | null
  /** Se o pedido menciona identidade do cantor/cena com o artista. */
  requiresSingerIdentity: boolean
  /** Se o pedido menciona banda/elenco. */
  requiresBandIdentity: boolean
  /** Se o pedido menciona cenário/local/palco. */
  requiresScenario: boolean
  /** Prompts/ideias extraídas do texto (o usuário é soberano; nada é inventado aqui). */
  proposals: DirectorProposedExpansionScene[]
}

export interface ChatFlowDispatchResult {
  ok: boolean
  /** Sessão de expansão criada/reutilizada (mesmo store das expansões cinematográficas). */
  sessionId: string | null
  /** Referência(s) aprovada(s) resolvida(s) e verificadas em disco (Fase 02). */
  references: Array<{ refId: string; path: string; label?: string }>
  /** Planejamento registrado (planOnly nesta etapa: sem consumo de crédito). */
  plannedCount: number
  planOnly: boolean
  /** Franquia/política aplicada (nunca escala modalidade da produção). */
  modalityPolicy: 'auto' | 'free_only' | 'allow_paid'
  error: string | null
}

const COUNT_RE = /(\d+)\s*(?:cena|planos|imagens|shots|takes|b-?rolls?|videos?|clipes?)/i
const SINGER_RE = /\b(cantor|cantora|artista|voz|vocal|character\s*sheet|prancha)\b/i
const BAND_RE = /\b(banda|banda completa|músicos?|musicista|elenco|ensemble)\b/i
const SCENARIO_RE = /\b(cen[áa]rio|palco|local|ambienta[çc][aã]o|arquitetura|cityscape|rua|est[úu]dio)\b/i

/**
 * Interpreta um pedido livre do usuário em propostas estruturadas de expansão.
 * Função pura e determinística — a interpretação criativa fina continua sendo do AI Director;
 * aqui apenas convertemos a intenção textual em propostas que o motor existente consome.
 */
export function interpretChatVisualRequest(userText: string): ChatVisualRequest {
  const text = String(userText ?? '').trim()
  const countMatch = text.match(COUNT_RE)
  const requestedCount = countMatch ? Math.max(1, Math.min(30, Number(countMatch[1]))) : null
  const proposals: DirectorProposedExpansionScene[] = []
  if (text) {
    proposals.push({
      artisticPurpose: text.slice(0, 400),
      category: 'authorial',
      creativeRationale: 'Pedido direto do usuário pelo chat do editor (Integração Criativa com Flow).',
      musicalSection: 'chat',
      suggestedTimestampSec: 0,
      desiredTimelineDurationSec: 8,
      videoPrompt: text.slice(0, 1200),
      imagePrompt: text.slice(0, 1200),
      requiresIdentityContinuity: SINGER_RE.test(text),
      preserveStageMap: SCENARIO_RE.test(text),
      requiredReferenceIds: [],
      insertionStrategy: 'new_broll_layer',
    })
  }
  return {
    userText: text,
    requestedCount,
    requiresSingerIdentity: SINGER_RE.test(text),
    requiresBandIdentity: BAND_RE.test(text),
    requiresScenario: SCENARIO_RE.test(text),
    proposals,
  }
}

/** Resolve as referências aprovadas da produção vinculada (Fase 02) para uso no dispatch. */
export function resolveApprovedReferencesForDispatch(projectId: string): Array<{ refId: string; path: string; label?: string }> {
  try {
    const project = editorRepository.getProject(projectId)
    if (!project) return []
    const resolution: ProjectReferenceResolution | null = resolveEditorProjectReferences(project)
    if (!resolution) return []
    const refs: Array<{ refId: string; path: string; label?: string }> = []
    const seen = new Set<string>()
    for (const entry of resolution.entries) {
      if (!entry.path || seen.has(entry.path)) continue
      seen.add(entry.path)
      refs.push({ refId: entry.refId, path: entry.path, label: entry.label })
    }
    return refs
  } catch {
    return []
  }
}

/** Conservative classification for the older structured/manual input contract.
 * Outside-location intent must be explicit; no automatic performer attachments.
 */
export function inferEditorFlowSceneContext(text: string, sameStage = false, identity = false): EditorAtlasFlowSceneContext {
  if (/\b(plateia|p[úu]blico|audience|crowd|f[ãa]s?)\b/i.test(text)) return 'audience'
  if (identity || /\[(cantor|cantora|banda)\]|\b(cantor|cantora|banda|vocalista|singer|performer|m[úu]sicos?|guitarrista|baterista|baixista|tecladista|violonista|pianista|violinista|instrumentista|percussionista|guitarist|drummer|bassist)\b/i.test(text)) return 'performance'
  if (!sameStage && /\b(outro local|fora do show|fora do palco|fora do festival|cena independente|outro ambiente|different location|outside the venue|independent scene|standalone location)\b/i.test(text)) return 'independent'
  return 'venue'
}

/** One canonical backend contract, also usable by the older structured director without MCP.
 * Existing links are resolved only by production ID or exact folder; no fuzzy match.
 */
export async function dispatchStructuredEditorAtlasFlow(input: { projectId: string; ownerUserId?: string; scenes: Array<Record<string,unknown>>; planOnly: boolean }): Promise<ChatFlowDispatchResult> {
  const fail=(error:string):ChatFlowDispatchResult=>({ok:false,sessionId:null,references:[],plannedCount:0,planOnly:true,modalityPolicy:'free_only',error})
  const p=editorRepository.getProject(input.projectId)
  if(!p) return fail('Projeto do Editor não encontrado.')
  let owner=input.ownerUserId || 'local_default'
  try { owner=input.ownerUserId || resolveLinkedProductionRun(p)?.ownerUserId || (p.musicProjectId && aiStudioRepository.getProjectOwnerUserId(p.musicProjectId)) || owner } catch { /* independent project */ }
  const auth={authVerified:true,authenticatedUserId:owner,editorDirectionContext:{editorProjectId:p.id,getAudiovisualFormat:()=>undefined}}
  let result=await executeEditorAtlasFlowTool(input.planOnly?'atlas_flow_plan':'atlas_flow_create',{scenes:input.scenes},auth)
  if(result.status!=='ok' && /atlas_flow_link/i.test(result.error?.message || '')) {
    const linked=await executeEditorAtlasFlowTool('atlas_flow_link',{create:true},auth)
    if(linked.status==='ok') {
      result=await executeEditorAtlasFlowTool(input.planOnly?'atlas_flow_plan':'atlas_flow_create',{scenes:input.scenes},auth)
    }
  }
  if(result.status!=='ok')return fail(result.error?.message || 'Atlas Flow não confirmou a operação.')
  const data=result.data as {id?:string;references?:Array<{id:string;name:string}>}
  const plan=input.planOnly?getPendingEditorAtlasFlowPlan(p.id):null
  return {ok:true,sessionId:data.id??null,references:plan?[...new Map(plan.scenes.flatMap(s=>s.references).map(r=>[r.id,{refId:r.id,path:'',label:r.name}])).values()]:(data.references??[]).map(r=>({refId:r.id,path:'',label:r.name})),
    plannedCount:input.scenes.length,planOnly:input.planOnly,modalityPolicy:'free_only',error:null}
}

export async function dispatchChatVisualRequest(input: {
  projectId: string; userText: string; liveDispatch?: boolean; planOnly?: boolean
  creativeFreedom?: Partial<ProductionCreativeFreedomPermissions> | null
}): Promise<ChatFlowDispatchResult> {
  const interpretation=interpretChatVisualRequest(input.userText)
  const fail=(error:string):ChatFlowDispatchResult=>({ok:false,sessionId:null,references:[],plannedCount:0,planOnly:true,modalityPolicy:'free_only',error})
  if(!interpretation.userText)return fail('Pedido vazio.')
  const planOnly=input.planOnly===true || process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS==='1' || input.liveDispatch!==true
  const count=interpretation.requestedCount??1
  const imageOnly=/\b(somente imagens?|apenas imagens?|crie (?:uma|\d+) imagens?)\b/i.test(interpretation.userText)
  const sceneContext=inferEditorFlowSceneContext(interpretation.userText,interpretation.requiresScenario,interpretation.requiresSingerIdentity||interpretation.requiresBandIdentity)
  const tags=[...(interpretation.requiresSingerIdentity?['[cantor]']:[]),...(interpretation.requiresBandIdentity?['[banda]']:[])]
  const scenes=Array.from({length:count},(_,i)=>{
    const prompt=[interpretation.userText,...(sceneContext==='performance'?tags:[]),...(count>1?[`Take ${i+1} de ${count}: enquadramento distinto, continuidade visual.`]:[])].join(' ')
    return {mode:imageOnly?'image_only':'direct_video',sceneContext,...(imageOnly?{imagePrompt:prompt}:{videoPrompt:prompt})}
  })
  return dispatchStructuredEditorAtlasFlow({projectId:input.projectId,scenes,planOnly})
}
