import { describe,expect,it } from 'vitest'
import { beginNeuralBrokerAudit,observeNeuralBrokerAdmission,observeNeuralBrokerGrant,observeNeuralBrokerRevocation } from './NeuralBrokerEffectAudit'
describe('Auditoria Neural de efeitos do broker',()=>{
  it('não confunde ausência de chamadas com evidência',()=>{
    const audit=beginNeuralBrokerAudit('editor1','a','turn1')!
    try{
      expect(audit.snapshot().status).toBe('no_evidence')
      observeNeuralBrokerGrant('editor1','a','secret')
      expect(audit.snapshot().status).toBe('uncertain')
      observeNeuralBrokerRevocation('editor1','secret')
      expect(audit.snapshot().status).toBe('no_evidence')
    }finally{audit.close()}
  })
  it('revogação não encerra o handler; só operações locais liquidadas contam',()=>{
    const audit=beginNeuralBrokerAudit('editor2','a','turn2')!
    try{
      observeNeuralBrokerGrant('editor2','a','secret')
      const finish=observeNeuralBrokerAdmission('editor2','a','secret','timeline_apply_patch',false)
      observeNeuralBrokerRevocation('editor2','secret')
      expect(audit.snapshot()).toMatchObject({status:'uncertain',openSessions:0,outstanding:1})
      finish(true);finish(true)
      expect(audit.snapshot()).toEqual({status:'local_broker_only',sessions:1,openSessions:0,admitted:1,outstanding:0,uncertain:0})
      expect(JSON.stringify(audit.snapshot())).not.toContain('secret')
    }finally{audit.close()}
  })
  it.each(['atlas_flow_create','render_timeline_proxy','stock_acquire_and_import','future_tool'])('efeito não comprovado %s continua incerto mesmo após sucesso',name=>{
    const audit=beginNeuralBrokerAudit('editor3','a','turn3')!
    try{
      observeNeuralBrokerGrant('editor3','a','secret')
      observeNeuralBrokerAdmission('editor3','a','secret',name,false)(true)
      observeNeuralBrokerRevocation('editor3','secret')
      expect(audit.snapshot()).toMatchObject({status:'uncertain',uncertain:1})
    }finally{audit.close()}
  })
  it('owner divergente, grant não observado, falha local e competição não liberam evidência',()=>{
    const audit=beginNeuralBrokerAudit('editor4','a','turn4')!
    try{
      expect(beginNeuralBrokerAudit('editor4','a','other')).toBeNull()
      observeNeuralBrokerGrant('editor4','b','unknown')
      observeNeuralBrokerAdmission('editor4','a','unknown','get_timeline',false)(true)
      observeNeuralBrokerGrant('editor4','a','own')
      observeNeuralBrokerAdmission('editor4','a','own','get_timeline',false)(false)
      observeNeuralBrokerRevocation('editor4','own')
      expect(audit.snapshot()).toMatchObject({status:'uncertain',uncertain:4})
      observeNeuralBrokerGrant('other-editor','a','other')
      expect(audit.snapshot().sessions).toBe(1)
    }finally{audit.close()}
  })
})
