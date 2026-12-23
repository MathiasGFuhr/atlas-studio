import { randomUUID } from 'node:crypto'

export type NeuralActionSession = { owner: string; fingerprint: string }
type Grant = NeuralActionSession & { id: string; expiresAt: number }
const SESSION_TTL_MS = 30 * 60_000

/** Capability kept only in Electron main memory. Reboot, identity/token change,
 * timeout, explicit disable or main shutdown all remove it; never saved to app_settings. */
export class NeuralActionSessionGrant {
  private grant: Grant | null = null
  private transition = 0
  constructor(private readonly now: () => number = Date.now) {}

  revoke(): void {
    this.grant = null
    this.transition++
  }

  observe(session: NeuralActionSession | null): void {
    const g = this.grant
    if (g && (!session || session.owner !== g.owner || session.fingerprint !== g.fingerprint || this.now() >= g.expiresAt)) {
      this.revoke()
    }
  }

  /** A concurrent explicit revocation invalidates an in-flight enable, including disk init. */
  beginEnable(): number {
    this.revoke()
    return this.transition
  }

  completeEnable(ticket: number, session: NeuralActionSession): string {
    if (ticket !== this.transition || !session.owner || !session.fingerprint) throw new Error('action_consent_changed')
    const id = randomUUID()
    this.grant = { ...session, id, expiresAt: this.now() + SESSION_TTL_MS }
    this.transition++
    return id
  }

  current(owner: string): string | null {
    if (this.grant && this.now() >= this.grant.expiresAt) this.revoke()
    return this.grant?.owner === owner ? this.grant.id : null
  }

  assert(session: NeuralActionSession): string {
    this.observe(session)
    const id = this.current(session.owner)
    if (!id) throw new Error('Ações locais não autorizadas nesta sessão. Ative novamente no Atlas Neural.')
    return id
  }
}

// One process-wide grant; no persistence and no renderer access.
export const neuralActionSessionGrant = new NeuralActionSessionGrant()
