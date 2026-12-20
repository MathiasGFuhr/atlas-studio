import { NEURAL_KNOWLEDGE_FORMATS,type NeuralKnowledgeQuery,type NeuralKnowledgeSnapshot } from '../../../shared/neural/contracts'
import { resolveAudiovisualFormat } from '../../../shared/creativeEngine/audiovisualFormat'
import { CostPolicyGate } from '../../../shared/costPolicy/costPolicyGate'
import { inMemoryQuotaLedger } from '../../../shared/costPolicy'
import { audiovisualResearchSources } from '../creativeEngine/audiovisualResearchSources'
import { requireNeuralEnabled } from './NeuralAccessPolicy'

/** Biblioteca técnica offline reaproveita as lentes e referências curadas existentes.
 * Não consulta páginas, não baixa vídeos, não injeta conteúdo e não classifica web como grátis. */
export function readNeuralKnowledge(authenticatedOwner:unknown,input:NeuralKnowledgeQuery):NeuralKnowledgeSnapshot{
  requireNeuralEnabled(authenticatedOwner,input.expectedAccountId)
  if(!NEURAL_KNOWLEDGE_FORMATS.includes(input.format))throw new Error('Formato não suportado.')
  const format=resolveAudiovisualFormat({selection:{requestedFormat:input.format}})
  const sources=audiovisualResearchSources(format,input.format==='album').map(source=>({title:source.title,url:source.url,domain:source.domain,principles:source.extractedPrinciples,accessMode:'source_found' as const}))
  const decision=new CostPolicyGate(inMemoryQuotaLedger()).decide('search_cinematographic_references')
  return {title:format.primary??input.format,direction:format.direction,review:format.review,sources,
    onlineResearch:{available:false,classification:decision.classification,reason:decision.allowed?'O adapter online ainda exige validação e autorização específica.':'Pesquisa genérica bloqueada pela política de custos. A consulta pública delimitada, quando autorizada, fica em Aprendizado pela web.'}}
}
