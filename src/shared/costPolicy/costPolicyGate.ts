/**
 * Microetapa 01.3 — Núcleo decisório do CostPolicyGate (Fase 01 — Zero-Cost Engine).
 *
 * Separação de responsabilidades (preserva a 01.2):
 * - `classify.ts` responde "quanto custa" (classificação auditável).
 * - Este módulo responde "pode executar agora?" — decisão financeira estrita.
 *
 * Regras obrigatórias implementadas:
 * - `local_free`: permitido mediante classificação confiável (evidência `backend`).
 * - `quota_included` / `free_metered`: exigem evidência `backend` VÁLIDA, NÃO EXPIRADA e
 *   NÃO CONTRADITÓRIA, além de ausência de cobrança adicional comprovada.
 * - `paid` / `unknown`: bloqueados permanentemente (ZC-01). Nenhuma autorização criativa
 *   altera isso — autorização financeira é eixo separado e nunca remove a restrição.
 * - Evidência ausente, expirada ou contraditória: bloqueio fail-closed.
 * - Declarações de IA/operador nunca bastam para classificação favorável: sem fonte
 *   `backend`, a operação permanece em postura bloqueante.
 *
 * Puro, sem Electron, determinístico com relógio injetável — mesmo padrão de
 * `flowCreditLedger.ts`. NENHUM consumidor de produção é ligado nesta microetapa.
 */

import { resolveClassificationPolicy } from './classify'
import { KNOWN_LOCAL_FREE_OPERATIONS, KNOWN_OPERATION_COST } from './index'
import type { CostClassification, CostEvidenceInput, CostEvidenceSource } from './types'

/** Unidade financeira: nunca misturada — orçamento de créditos não cobre USD. */
export type FinancialUnit = 'credits' | 'usd'

/** Autorização financeira explícita do usuário (nunca implícita, nunca via IA). */
export interface FinancialAuthorization {
  unit: FinancialUnit
  /** Total autorizado (não gasto). 0 = nada autorizado nesta unidade. */
  authorized: number
  /** Já consumido dentro desta autorização (contábil; a prova real fica no ledger do Flow). */
  spent: number
}

export type FinancialAuthorizationMap = Partial<Record<FinancialUnit, FinancialAuthorization>>

/** Franquia/franja de uma operação, comprovada por backend, com validade temporal. */
export interface QuotaEvidence {
  /** Operação a que a franquia pertence (chave do registro; espelha o parâmetro de `setQuota`). */
  operation: string
  /** Unidade da franquia (créditos do provedor, chamadas, etc.). */
  unit: FinancialUnit
  /** Uso já consumido contra esta franquia. */
  consumed: number
  /** Limite franqueado. `Infinity` = sem limite mensurável declarado pelo backend. */
  limit: number
  /** instantânea > janela > absoluta: a primeira que esgota bloqueia. */
  windowMs?: number
  /** Quando a medição foi feita (para expiração). */
  observedAtMs: number
  /** TTL da evidência; expirada ⇒ bloqueio fail-closed. */
  expiresAtMs: number
}

export type CostPolicyGateOptions = {
  /** Relógio injetável (determinístico em testes). */
  now?: () => number
  /** TTL padrão para evidências de franquia que não declaram `expiresAtMs` próprio. */
  evidenceTtlMs?: number
}

export const DEFAULT_EVIDENCE_TTL_MS = 10 * 60_000

export type CostPolicyBlockCode =
  | 'unknown_cost_fail_closed'
  | 'paid_blocked_permanently'
  | 'no_valid_evidence'
  | 'evidence_expired'
  | 'evidence_contradictory'
  | 'untrusted_declaration'
  | 'quota_exhausted'
  | 'no_financial_authorization'
  | 'over_financial_budget'

export type CostPolicyDecision =
  | {
      allowed: true
      operation: string
      classification: CostClassification
      /** Como o gate decidiu liberar. Autorização financeira NÃO aparece como permissão de segurança. */
      basis: 'free_local' | 'quota_included' | 'free_metered'
      /** Unidade financeira comprometida pela operação (franquia). `null` quando local_free. */
      financialUnit: FinancialUnit | null
      /** Uso restante na franquia após este consumo, quando comprovado. `Infinity` = ilimitado. */
      remainingQuota: number
      reason: string
    }
  | {
      allowed: false
      operation: string
      classification: CostClassification
      code: CostPolicyBlockCode
      reason: string
    }

/**
 * Registro auditável de decisão. O motivo é estruturado (código + classificação); nenhum
 * segredo, token ou payload de credencial entra aqui (ZC-07).
 */
export interface CostPolicyDecisionLogEntry {
  atMs: number
  decision: CostPolicyDecision
}

/**
 * Estado de franquia por operação: apenas o backend o escreve. Uma operação ausente daqui
 * nunca é tratada como franqueada — permanece `unknown`/bloqueante.
 */
export type QuotaLedger = {
  /** Registra (ou substitui) a evidência de franquia de uma operação. Só chamada com dados de backend. */
  setQuota(operation: string, evidence: QuotaEvidence): void
  /** Consome 1 unidade da franquia após envio comprovado. Idempotente por `idempotencyKey`. */
  consumeQuota(input: { operation: string; unit: FinancialUnit; idempotencyKey?: string; atMs?: number }): void
  /** Evidência registrada atual (para decisão e auditoria). */
  getQuota(operation: string): QuotaEvidence | undefined
  /** Chaves de consumo já aplicadas (anti-duplicação em retry/reconciliação — ZC-04). */
  seenConsumptionKeys(): string[]
  /**
   * Evidências financeiras de backend já registradas na sessão/consumidor, consultadas em CADA
   * decisão. É a fonte de verdade da classificação: sem ela, o gate dependeria apenas de
   * declarações por chamada (arriscadas). Consumidor sem override recebe um registro vazio —
   * nunca uma fonte global compartilhada implícita.
   */
  getBackendEvidences(): readonly CostEvidenceInput[]
  /**
   * Registra evidência financeira de BACKEND para a decisão (não apenas franquia). O chamador
   * é responsável por só chamar com dados comprovados do contrato do app; o gate valida
   * `declaredSource === 'backend'` em tempo de decisão (01.3) — entrada forjada não libera.
   */
  recordBackendEvidence(evidence: CostEvidenceInput): void
}

export function inMemoryQuotaLedger(initial?: QuotaEvidence[]): QuotaLedger {
  const quotas = new Map<string, QuotaEvidence>()
  const backendEvidences: CostEvidenceInput[] = []
  const consumedKeys = new Set<string>()
  if (initial) for (const q of initial) quotas.set(q.operation, q)
  return {
    setQuota(operation, evidence) {
      quotas.set(operation, evidence)
    },
    consumeQuota({ operation, unit, idempotencyKey, atMs }) {
      if (idempotencyKey) {
        if (consumedKeys.has(idempotencyKey)) return
        consumedKeys.add(idempotencyKey)
      }
      const q = quotas.get(operation)
      if (!q || q.unit !== unit) return
      q.consumed += 1
      q.observedAtMs = atMs ?? q.observedAtMs
    },
    getQuota(operation) {
      return quotas.get(operation)
    },
    seenConsumptionKeys() {
      return Array.from(consumedKeys)
    },
    getBackendEvidences() {
      return backendEvidences
    },
    recordBackendEvidence(evidence) {
      if (!evidence || typeof evidence !== 'object') return
      backendEvidences.push(evidence)
    },
  }
}

/**
 * Decide se uma operação pode ser despachada agora.
 *
 * Ordem de avaliação (fail-closed em cada etapa):
 * 1. Classificação composta das evidências registradas + do registro conhecido (01.2).
 * 2. Declarações não-backend não criam permissão: operação favorável SÓ por backend passa.
 * 3. `paid`/`unknown` → bloqueio permanente, independentemente de qualquer autorização.
 * 4. `quota_included`/`free_metered` → exigem franquia válida (não expirada, não contraditória,
 *    não esgotada) e, para `quota_included`, cobertura orçamentária do usuário quando a unidade
 *    tem valor financeiro distinto.
 * 5. `local_free` → liberação; a liberação financeira não autoriza nada além do custo zero.
 */
export function decide(
  operation: string,
  opts: {
    evidences?: CostEvidenceInput[]
    authorizations?: FinancialAuthorizationMap
    quota?: QuotaEvidence | undefined
    now?: number
  },
  ledger: QuotaLedger | undefined,
  options?: CostPolicyGateOptions,
): CostPolicyDecision {
  const nowMs = options?.now?.() ?? Date.now()
  const op = typeof operation === 'string' ? operation.trim() : ''
  // Registro conhecido da 01.2 (`KNOWN_OPERATION_COST`) entra como base: sem ele, uma operação
  // paga comprovada por contrato classificaria como `unknown` em vez de `paid`.
  // Microetapa 01.4.1: `KNOWN_LOCAL_FREE_OPERATIONS` entra como EVIDÊNCIA de backend adicional
  // (declaredSource:'backend'). A pior classificação continua vencendo — se o contrato do app
  // ou a evidência de sessão disser `paid`/`unknown`, o registro local NÃO reverte.
  const registered = KNOWN_OPERATION_COST[op]
  const evidences: CostEvidenceInput[] = registered ? [registered, ...(opts.evidences ?? [])] : [...(opts.evidences ?? [])]
  const localNote = KNOWN_LOCAL_FREE_OPERATIONS[op]
  if (localNote !== undefined) {
    evidences.push({
      kind: 'backend_evidence',
      operation: op,
      classification: 'local_free',
      declaredSource: 'backend',
      note: localNote,
    })
  }
  // Evidências de backend persistidas no ledger da sessão (ex.: contrato do tool descriptor)
  // entram como base da classificação. Sem elas, o gate só veria declarações por chamada.
  //
  // Filtra-se pela operação da decisão: uma evidência de backend de OUTRA operação não pode,
  // por agregado, mudar a classificação desta — caso contrário uma única evidência `paid`
  // registrada na sessão contaminaria todas as operações (inclusive desconhecidas), e o
  // fail-closed por operação (ZC-01) deixaria de ser avaliável.
  if (ledger) {
    for (const ev of ledger.getBackendEvidences()) {
      if ((ev as { operation?: unknown }).operation === op) {
        evidences.push(ev)
      }
    }
  }
  // A evidência de franquia registrada no ledger É evidência de backend: só entra como tal.
  if (opts.quota) {
    evidences.push({
      kind: 'backend_evidence',
      operation: op,
      classification: 'quota_included',
      unit: opts.quota.unit,
      declaredSource: 'backend',
      note: 'Franquia comprovada por backend registrada no QuotaLedger do gate.',
    })
  }
  const policy = resolveClassificationPolicy(evidences)
  const classification = policy.classification

  const base = { operation: op, classification }

  // 1. Bloqueio permanente: paid e unknown nunca passam, nem com autorização criativa.
  if (classification === 'paid') {
    return { allowed: false, ...base, code: 'paid_blocked_permanently', reason: 'Operação classificada como paga: bloqueio permanente do CostPolicyGate. Autorizações criativas não removem restrição financeira.' }
  }
  if (classification === 'unknown') {
    return { allowed: false, ...base, code: 'unknown_cost_fail_closed', reason: 'Custo não comprovado por fonte backend: bloqueio fail-closed (ZC-01) até verificação.' }
  }

  // 2. Favorável sem prova de backend (só declarações de IA/operador) não libera.
  if (!policy.hasBackendEvidence) {
    return { allowed: false, ...base, code: 'untrusted_declaration', reason: 'Classificação favorável baseada apenas em declaração não-backend: sem fonte confiável, permanece bloqueada.' }
  }

  // 3. local_free: liberação direta.
  // Nota: `paid_external_flag` sem metadado classifica como `unknown` (fail-closed), nunca
  // `local_free` — o caminho de liberação local exige contrato de ferramenta confiável.
  if (classification === 'local_free') {
    return { allowed: true, ...base, basis: 'free_local', financialUnit: null, remainingQuota: Infinity, reason: policy.metadata.reason }
  }

  // 4. quota_included / free_metered: exigem franquia válida.
  const quota = opts.quota ?? ledger?.getQuota(op)
  if (!quota) {
    return { allowed: false, ...base, code: 'no_valid_evidence', reason: `Classificação "${classification}" exige evidência de disponibilidade de franquia; nenhuma registrada para "${op}".` }
  }

  // Evidência expirada: bloqueio fail-closed, não reaproveitamento silencioso.
  if (typeof quota.expiresAtMs !== 'number' || !Number.isFinite(quota.expiresAtMs) || nowMs > quota.expiresAtMs) {
    return { allowed: false, ...base, code: 'evidence_expired', reason: `Evidência de franquia de "${op}" expirada: revalidar antes de qualquer despacho.` }
  }

  // Evidência contraditória: observação futura (relógio inconsistente) ou uso/limite inconsistentes.
  if (
    !Number.isFinite(quota.observedAtMs)
    || quota.observedAtMs > nowMs
    || !Number.isFinite(quota.consumed)
    || quota.consumed < 0
    || !Number.isFinite(quota.limit)
    || quota.limit < 0
    || quota.consumed > quota.limit
  ) {
    return { allowed: false, ...base, code: 'evidence_contradictory', reason: `Evidência de franquia de "${op}" é contraditória ou internamente inconsistente.` }
  }

  // Franquia esgotada: bloqueio; a alternativa correta é humana (esperar renovação legítima), não contornar.
  const remaining = Math.max(0, quota.limit - quota.consumed)
  if (quota.limit !== Infinity && remaining <= 0) {
    return { allowed: false, ...base, code: 'quota_exhausted', reason: `Franquia de "${op}" esgotada (${quota.consumed}/${quota.limit}). Informar o usuário e oferecer alternativas gratuitas elegíveis.` }
  }

  // quota_included exige cobertura orçamentária do usuário para a unidade financeira da franquia:
  // "incluído na assinatura" não pode gerar consumo além do autorizado. free_metered já é limitado
  // pela própria franquia; se houver orçamento declared para essa unidade, ele também vale como teto.
  if (classification === 'quota_included') {
    const auth = opts.authorizations?.[quota.unit]
    if (!auth || auth.authorized <= 0) {
      return { allowed: false, ...base, code: 'no_financial_authorization', reason: `"${op}" consome franquia da unidade "${quota.unit}" sem autorização financeira do usuário; bloqueado.` }
    }
    const budgetRemaining = Math.max(0, auth.authorized - Math.max(0, auth.spent))
    if (quota.limit !== Infinity && remaining > budgetRemaining) {
      return { allowed: false, ...base, code: 'over_financial_budget', reason: `Franquia de "${op}" disponível (${remaining}) excede o orçamento autorizado do usuário (${budgetRemaining} "${quota.unit}").` }
    }
  }

  return {
    allowed: true,
    ...base,
    basis: classification === 'quota_included' ? 'quota_included' : 'free_metered',
    financialUnit: quota.unit,
    remainingQuota: quota.limit === Infinity ? Infinity : remaining - 1,
    reason: `Franquia validada para "${op}": ${quota.consumed}/${quota.limit === Infinity ? '∞' : quota.limit} consumido, evidência dentro da validade.`,
  }
}

/**
 * Fachada stateful do gate: decisão + auditoria + registro de consumo idempotente
 * (retry/reconciliação não duplicam consumo — ZC-04).
 */
export class CostPolicyGate {
  private readonly quotaLedger: QuotaLedger
  private readonly now: () => number
  private readonly ttlMs: number
  private readonly audit: CostPolicyDecisionLogEntry[]

  constructor(quotaLedger?: QuotaLedger, options?: CostPolicyGateOptions) {
    this.quotaLedger = quotaLedger ?? inMemoryQuotaLedger()
    this.now = options?.now ?? (() => Date.now())
    this.ttlMs = options?.evidenceTtlMs ?? DEFAULT_EVIDENCE_TTL_MS
    this.audit = []
  }

  /**
   * Registra evidência financeira de BACKEND (contrato de ferramenta, catálogo) para a decisão.
   * A verificação de `declaredSource === 'backend'` acontece em tempo de `decide()` — entrada
   * forjada pela IA não libera classificação favorável.
   */
  recordBackendEvidence(evidence: CostEvidenceInput): void {
    this.quotaLedger.recordBackendEvidence(evidence)
  }

  /** Evidências de backend persistidas nesta instância (auditoria; somente leitura). */
  backendEvidences(): readonly CostEvidenceInput[] {
    return this.quotaLedger.getBackendEvidences()
  }

  /**
   * Registra evidência de franquia VINDA DO BACKEND. Não há API pública para criar
   * evidência a partir de declaração de IA/operador: isso é impossível por desenho.
   * Sem `expiresAtMs`, aplica-se o TTL padrão — evidencia ausente de validade expira.
   */
  setQuota(operation: string, evidence: QuotaEvidence): void {
    const normalized: QuotaEvidence = {
      ...evidence,
      expiresAtMs: typeof evidence.expiresAtMs === 'number' && Number.isFinite(evidence.expiresAtMs) ? evidence.expiresAtMs : this.now() + this.ttlMs,
    }
    this.quotaLedger.setQuota(operation.trim(), normalized)
  }

  /** Consome franquia após envio COMPROVADO. `idempotencyKey` igual nunca consome duas vezes. */
  consumeQuota(input: { operation: string; unit: FinancialUnit; idempotencyKey?: string }): void {
    this.quotaLedger.consumeQuota({ ...input, atMs: this.now() })
  }

  /** Evidência de franquia registrada para auditoria (só leitura). */
  quotaOf(operation: string): QuotaEvidence | undefined {
    return this.quotaLedger.getQuota(operation.trim())
  }

  /** Chaves de consumo já aplicadas (auditoria de idempotência em retry/reconciliação). */
  seenConsumptionKeys(): string[] {
    return this.quotaLedger.seenConsumptionKeys()
  }

  decide(
    operation: string,
    opts?: { evidences?: CostEvidenceInput[]; authorizations?: FinancialAuthorizationMap },
  ): CostPolicyDecision {
    // `opts.quota` é intencionalmente ignorado aqui: só o backend escreve franquia, via `setQuota`.
    const decision = decide(operation, { evidences: opts?.evidences, authorizations: opts?.authorizations, now: this.now() }, this.quotaLedger, { now: this.now })
    this.audit.push({ atMs: this.now(), decision })
    return decision
  }

  /** Trilha de decisão para auditoria/telemetria (somente leitura; cópia defensiva). */
  auditLog(): readonly CostPolicyDecisionLogEntry[] {
    return this.audit.map((e) => ({ atMs: e.atMs, decision: e.decision }))
  }
}

export type { CostEvidenceSource }
