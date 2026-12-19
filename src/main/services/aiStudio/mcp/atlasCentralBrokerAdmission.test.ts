import { describe, expect, it } from 'vitest'
import { isBrokerGrantCurrent, type BrokerSessionGrant } from './atlasCentralBroker'
describe('Broker — checagem de autorização na admissão',()=>{
  it('nega revogação, substituição do grant e expiração durante recebimento do corpo',()=>{
    const original:BrokerSessionGrant={token:'test-token',authenticatedUserId:'test-owner',expiresAtMs:10}
    expect(isBrokerGrantCurrent(original,original,9)).toBe(true)
    expect(isBrokerGrantCurrent(original,undefined,9)).toBe(false)
    expect(isBrokerGrantCurrent(original,{...original},9)).toBe(false)
    expect(isBrokerGrantCurrent(original,original,10)).toBe(false)
  })
})
