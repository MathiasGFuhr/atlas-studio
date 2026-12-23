import { describe,it } from 'vitest'
import assert from 'node:assert/strict'
import { makeProductionInventory,parseProductionProposalReply,productionProposalPrompt } from './NeuralProductionProposal'
import type { NeuralProductionOption } from '../../../shared/neural/productionActions'

const options:NeuralProductionOption[]=[
  {action:{kind:'generate_flow_reference',runId:'secret-run-id',referenceId:'raw-ref-id'},label:'Cenário',detail:'1 imagem condicionada a cotação 0'},
  {action:{kind:'schedule_short',jobId:'private-job-id',clipId:'private-clip-id',title:'Clip',description:'texto',scheduledDate:'2026-12-25'},label:'Short',detail:'Agenda local'},
]
const inventory=makeProductionInventory(options)
describe('Atlas Neural production model suggestions',()=>{
  it('uses synthetic references only, no internal coordinates or raw paths in prompt',()=>{
    const prompt=productionProposalPrompt('Planejar produção',inventory,[])
    for(const secret of ['secret-run-id','raw-ref-id','private-job-id','private-clip-id'])assert.ok(!prompt.includes(secret))
    assert.ok(prompt.includes('P01'));assert.ok(prompt.includes('P02'))
  })
  it('maps exactly one known option to scoped action; never executes',()=>{
    assert.deepEqual(parseProductionProposalReply({reply:'Sugiro gerar o cenário',actions:[{ref:'P01'}]},inventory)?.actions[0].action,options[0].action)
  })
  it('rejects unknown refs, freeform tool names, cost override, raw IDs and duplicate actions',()=>{
    for(const a of [[{ref:'P99'}],[{kind:'runpod_start',podId:'p'}],[{ref:'P01',maxCredits:0}],[options[0].action],[{ref:'P01'},{ref:'P01'}]])
      assert.equal(parseProductionProposalReply({reply:'x',actions:a},inventory),null)
  })
  it('permits bounded editorial draft and valid short schedule by synthetic ref',()=>{
    const result=parseProductionProposalReply({reply:'Revisar',actions:[
      {kind:'save_publication_draft',title:'Song',description:'Descrição',tags:['gospel'],notes:''},
      {kind:'schedule_short',ref:'P02',title:'Short',description:'Descrição',scheduledDate:'2026-12-26'}
    ]},inventory)
    assert.equal(result?.actions[0].action.kind,'save_publication_draft')
    assert.deepEqual(result?.actions[1].action,{kind:'schedule_short',jobId:'private-job-id',clipId:'private-clip-id',scheduledDate:'2026-12-26',title:'Short',description:'Descrição'})
  })
  it('rejects malicious extra fields and malformed output as a whole',()=>{
    const good={ref:'P01'}
    for(const v of [{reply:'x',actions:[good,{kind:'schedule_video',title:'x',description:'',scheduledDate:'2026-02-31'}]},
      {reply:'x',actions:[good],execute:true},'not json',{reply:'x',actions:[good,{ref:'P02'},{ref:'P01'},{ref:'P02'}]}])
      assert.equal(parseProductionProposalReply(v,inventory),null)
  })
})
