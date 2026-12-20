import { describe,expect,it } from 'vitest'
import { beginNeuralBrokerAudit,observeNeuralBrokerAdmission,observeNeuralBrokerGrant,observeNeuralBrokerRevocation } from './NeuralBrokerEffectAudit'
describe('Auditoria Neural de efeitos do broker',()=>{
  it('não confunde ausência de chamadas com evidência',()=>{
    const audit=beginNeuralBrokerAudit('editor1','a','turn1')!
    try{
      expect(audit.snapshot().status).toBe('no_evidence')
      observeNeuralBrokerGrant('editor1','a','secret','turn1')
      expect(audit.snapshot().status).toBe('uncertain')
      observeNeuralBrokerRevocation('editor1','secret')
      expect(audit.snapshot().status).toBe('no_evidence')
    }finally{audit.close()}
  })
  it('revogação não encerra o handler; só operações locais liquidadas contam',()=>{
    const audit=beginNeuralBrokerAudit('editor2','a','turn2')!
    try{
      observeNeuralBrokerGrant('editor2','a','secret','turn2')
      const finish=observeNeuralBrokerAdmission('editor2','a','secret','timeline_apply_patch',false,'turn2')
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
      observeNeuralBrokerGrant('editor3','a','secret','turn3')
      observeNeuralBrokerAdmission('editor3','a','secret',name,false,'turn3')(true)
      observeNeuralBrokerRevocation('editor3','secret')
      expect(audit.snapshot()).toMatchObject({status:'uncertain',uncertain:1})
    }finally{audit.close()}
  })
  it('não atribui grant de turno anterior ou sem vínculo explícito ao turno atual',()=>{
    const audit=beginNeuralBrokerAudit('editor-turn','a','current')!
    try{
      observeNeuralBrokerGrant('editor-turn','a','old','previous')
      observeNeuralBrokerAdmission('editor-turn','a','old','get_timeline',false,'previous')(true)
      observeNeuralBrokerRevocation('editor-turn','old')
      observeNeuralBrokerGrant('editor-turn','a','untagged')
      observeNeuralBrokerGrant('editor-turn','a','current-grant','current')
      observeNeuralBrokerAdmission('editor-turn','a','current-grant','get_timeline',false,'previous')(true)
      observeNeuralBrokerRevocation('editor-turn','current-grant')
      expect(audit.snapshot()).toMatchObject({status:'uncertain',sessions:1,admitted:2,openSessions:0,uncertain:4})
      expect(JSON.stringify(audit.snapshot())).not.toContain('current-grant')
    }finally{audit.close()}
  })
  it('owner divergente, grant não observado, falha local e competição não liberam evidência',()=>{
    const audit=beginNeuralBrokerAudit('editor4','a','turn4')!
    try{
      expect(beginNeuralBrokerAudit('editor4','a','other')).toBeNull()
      observeNeuralBrokerGrant('editor4','b','unknown','turn4')
      observeNeuralBrokerAdmission('editor4','a','unknown','get_timeline',false,'turn4')(true)
      observeNeuralBrokerGrant('editor4','a','own','turn4')
      observeNeuralBrokerAdmission('editor4','a','own','get_timeline',false,'turn4')(false)
      observeNeuralBrokerRevocation('editor4','own')
      expect(audit.snapshot()).toMatchObject({status:'uncertain',uncertain:4})
      observeNeuralBrokerGrant('other-editor','a','other')
      expect(audit.snapshot().sessions).toBe(1)
    }finally{audit.close()}
  })
})
