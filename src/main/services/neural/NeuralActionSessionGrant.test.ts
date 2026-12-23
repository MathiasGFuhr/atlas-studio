import { test } from 'vitest'
import assert from 'node:assert/strict'
import { NeuralActionSessionGrant } from './NeuralActionSessionGrant'
const session = { owner: 'owner-a', fingerprint: 'fingerprint-a' }

test('session opt-in: initial OFF and reboot OFF, same owner/token only', () => {
  const first = new NeuralActionSessionGrant()
  assert.equal(first.current(session.owner), null)
  assert.throws(() => first.assert(session))
  const id = first.completeEnable(first.beginEnable(), session)
  assert.equal(first.assert(session), id)
  assert.equal(first.current('owner-b'), null)
  assert.equal(new NeuralActionSessionGrant().current(session.owner), null)
  first.observe({ ...session, fingerprint: 'refresh' })
  assert.equal(first.current(session.owner), null)
})

test('revoke, logout and expiration invalidate generation', () => {
  let now = 10
  const state = new NeuralActionSessionGrant(() => now)
  const a = state.completeEnable(state.beginEnable(), session)
  state.revoke()
  const b = state.completeEnable(state.beginEnable(), session)
  assert.notEqual(a, b)
  state.observe(null)
  assert.equal(state.current(session.owner), null)
  state.completeEnable(state.beginEnable(), session)
  now += 30 * 60_000
  assert.equal(state.current(session.owner), null)
})

test('concurrent disable or enable invalidates pending disk init', () => {
  const state = new NeuralActionSessionGrant()
  const first = state.beginEnable()
  state.revoke()
  assert.throws(() => state.completeEnable(first, session))
  const next = state.beginEnable()
  const last = state.beginEnable()
  assert.throws(() => state.completeEnable(next, session))
  assert.ok(state.completeEnable(last, session))
})
