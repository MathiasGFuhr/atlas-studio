/**
 * Hierarquia de identidade do cantor (prioridade máxima sobre look, roupa e composição).
 *
 * Fonte de verdade: a CharacterSheet OFICIAL atual do cantor. Os traços em texto do cadastro
 * (`immutablePhysicalTraits`/`facialIdentityNotes`) podem estar desatualizados em relação à prancha
 * (ex.: "barba curta" num artista de barba cheia) e por isso NUNCA prevalecem sobre a imagem.
 *
 * Ordem obrigatória: 1) CharacterSheet oficial (rosto, cabelo, barba, olhos, tatuagens, corpo);
 * 2) look da produção (somente roupa, styling, paleta e atmosfera); 3) perspectivas, plano geral e
 * referências narrativas (somente espaço/composição).
 */

export type OfficialSingerIdentityTraits = {
  /** SHA-256 da CharacterSheet oficial da qual os traços foram extraídos. */
  sheetSha256: string
  faceSummary: string
  hair: string
  beard: string
  eyes: string
  neckTattoo: { description: string; anatomicalSide: 'left' | 'right' | 'none' }
  armTattoos: string[]
  extractedAt: string
  extractedBy: string
}

/** Nós de referência cuja imagem contém o cantor. */
export const SINGER_REFERENCE_NODE_KINDS = new Set<string>([
  'singer_wardrobe',
  'singer_character_sheet',
  'stage_master_composition',
])

export function referenceNodeInvolvesSinger(nodeKind: string | null | undefined): boolean {
  return SINGER_REFERENCE_NODE_KINDS.has(String(nodeKind ?? ''))
}

const LOCK_MARKER = 'OFFICIAL SINGER IDENTITY LOCK'

/**
 * Cláusula de identidade (inglês, para o Google Flow) colocada NO INÍCIO do prompt. Sem traços extraídos,
 * ainda assim fixa a hierarquia: CharacterSheet oficial > look > composição.
 */
export function buildSingerIdentityLockClause(input: {
  stageName: string
  traits: OfficialSingerIdentityTraits | null
}): string {
  const t = input.traits
  const side = t?.neckTattoo.anatomicalSide === 'right' ? 'right' : 'left'
  const traitLines = t
    ? [
        `face: ${t.faceSummary}`,
        `hair: ${t.hair}`,
        `beard: ${t.beard}`,
        `eyes: ${t.eyes}`,
        t.neckTattoo.anatomicalSide !== 'none'
          ? `neck tattoo: ${t.neckTattoo.description} ONLY on his anatomical ${side} side of the neck (viewer's ${side === 'left' ? 'right' : 'left'} when he faces the camera); when that side of his neck is turned away from the camera the tattoo is simply not visible — never move it to the other side and never mirror the image`
          : '',
        t.armTattoos.length > 0
          ? `arm tattoos (show them whenever the forearms are visible): ${t.armTattoos.join('; ')}`
          : '',
      ].filter(Boolean)
    : []
  return [
    `${LOCK_MARKER} (highest priority, overrides any other description in this prompt):`,
    `${input.stageName} must be the exact same person as in the attached OFFICIAL CharacterSheet — same face, head shape, hair length and texture, beard fullness, eye color, skin, tattoos and body.`,
    ...(traitLines.length > 0 ? [`Official traits — ${traitLines.join('; ')}.`] : []),
    'The production look reference defines ONLY wardrobe, styling, color palette and atmosphere; never take his face, hair, beard or body from it.',
    'If any other text in this prompt conflicts with the official CharacterSheet (for example a shorter beard or different hair), the official CharacterSheet wins.',
  ].join(' ')
}

/** Prefixa a trava de identidade ao prompt (idempotente: substitui uma trava anterior). */
export function applySingerIdentityLock(
  prompt: string,
  input: { stageName: string; traits: OfficialSingerIdentityTraits | null },
): string {
  const clause = buildSingerIdentityLockClause(input)
  const body = stripSingerIdentityLock(prompt)
  return `${clause}\n\n${body}`.trim()
}

export function stripSingerIdentityLock(prompt: string): string {
  const text = String(prompt ?? '')
  if (!text.startsWith(LOCK_MARKER)) return text.trim()
  const idx = text.indexOf('\n\n')
  return idx >= 0 ? text.slice(idx + 2).trim() : ''
}

export function hasSingerIdentityLock(prompt: string): boolean {
  return String(prompt ?? '').startsWith(LOCK_MARKER)
}

// ---------------------------------------------------------------------------------------------
// QC de identidade
// ---------------------------------------------------------------------------------------------

export type SingerIdentityTraitKey = 'hair' | 'beard' | 'eyes' | 'neckCrossTattoo' | 'armTattoos'

export const SINGER_IDENTITY_TRAIT_KEYS: SingerIdentityTraitKey[] = ['hair', 'beard', 'eyes', 'neckCrossTattoo', 'armTattoos']

/** Mínimo de semelhança facial geral para aprovar qualquer imagem do cantor. */
export const SINGER_IDENTITY_MIN_LIKENESS = 85

const traitCheckSchema = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['match', 'mismatch', 'not_visible'] },
    note: { type: 'string' },
  },
  required: ['status', 'note'],
}

/** Fragmento de schema JSON exigido do agente de QC quando a imagem contém o cantor. */
export const SINGER_IDENTITY_QC_SCHEMA = {
  type: 'object',
  properties: {
    likenessScore: { type: 'number' },
    compositionLookScore: { type: 'number' },
    hair: traitCheckSchema,
    beard: traitCheckSchema,
    eyes: traitCheckSchema,
    neckCrossTattoo: traitCheckSchema,
    armTattoos: traitCheckSchema,
    summary: { type: 'string' },
  },
  required: ['likenessScore', 'compositionLookScore', 'hair', 'beard', 'eyes', 'neckCrossTattoo', 'armTattoos', 'summary'],
}

export type SingerIdentityGateResult = {
  passed: boolean
  identityScore: number
  compositionLookScore: number | null
  failedTraits: SingerIdentityTraitKey[]
  /** Motivos explícitos em português (um por falha). */
  reasons: string[]
  /** Motivo curto para o card da interface. */
  reasonShort: string | null
  checks: Record<SingerIdentityTraitKey, { status: 'match' | 'mismatch' | 'not_visible'; note: string }>
  minLikeness: number
}

const TRAIT_REASON: Record<SingerIdentityTraitKey, string> = {
  hair: 'cabelo incompatível com a identidade oficial',
  beard: 'barba incompatível com a identidade oficial',
  eyes: 'olhos incompatíveis com a identidade oficial',
  neckCrossTattoo: 'tatuagem da cruz no pescoço ausente ou no lado incorreto',
  armTattoos: 'tatuagens dos braços ausentes ou incorretas',
}

function clampScore(v: unknown): number | null {
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(n)) return null
  return Math.max(0, Math.min(100, Math.round(n)))
}

/**
 * Porta de aprovação da identidade do cantor, decidida em CÓDIGO (não pelo modelo): reprova se a semelhança
 * geral ficar abaixo do mínimo, se o bloco estiver ausente/inválido, ou se qualquer traço visível divergir.
 * Traço não visível (ex.: braços cobertos pela jaqueta) não reprova.
 */
export function evaluateSingerIdentityGate(
  raw: unknown,
  minLikeness = SINGER_IDENTITY_MIN_LIKENESS,
): SingerIdentityGateResult {
  const block = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const identityScore = clampScore(block.likenessScore)
  const compositionLookScore = clampScore(block.compositionLookScore)
  const checks = {} as SingerIdentityGateResult['checks']
  const failedTraits: SingerIdentityTraitKey[] = []
  for (const key of SINGER_IDENTITY_TRAIT_KEYS) {
    const c = (block[key] && typeof block[key] === 'object' ? block[key] : {}) as Record<string, unknown>
    const statusRaw = String(c.status ?? '')
    const status = statusRaw === 'match' || statusRaw === 'not_visible' ? statusRaw : 'mismatch'
    checks[key] = { status, note: String(c.note ?? '').trim() }
    if (status === 'mismatch') failedTraits.push(key)
  }
  const reasons: string[] = []
  if (identityScore == null) {
    reasons.push('Reprovada: avaliação de identidade do cantor ausente ou inválida (fail-closed).')
  } else if (identityScore < minLikeness) {
    reasons.push(
      `Reprovada: rosto não corresponde ao CharacterSheet oficial (semelhança ${identityScore}/100, mínimo ${minLikeness}).`,
    )
  }
  for (const key of failedTraits) {
    const note = checks[key].note
    reasons.push(`Reprovada: ${TRAIT_REASON[key]}${note ? ` — ${note}` : ''}.`)
  }
  const passed = reasons.length === 0
  return {
    passed,
    identityScore: identityScore ?? 0,
    compositionLookScore,
    failedTraits,
    reasons,
    reasonShort: passed ? null : reasons[0]!.replace(/\s—.*$/, '').replace(/\.$/, ''),
    checks,
    minLikeness,
  }
}

/** Instruções do bloco de identidade para o prompt do agente de QC (português). */
export function buildSingerIdentityQcInstructions(input: {
  stageName: string
  traits: OfficialSingerIdentityTraits | null
}): string {
  const t = input.traits
  return [
    `=== BLOCO OBRIGATÓRIO: IDENTIDADE DO CANTOR (${input.stageName}) — PRIORIDADE MÁXIMA ===`,
    'A autoridade é a imagem da CharacterSheet OFICIAL anexada (tipo singer_character_sheet / permanent). Textos de cadastro, prompt usado e o look da produção NÃO definem o rosto: se divergirem da prancha oficial, vale a prancha.',
    t
      ? `Traços oficiais extraídos da prancha: rosto: ${t.faceSummary}; cabelo: ${t.hair}; barba: ${t.beard}; olhos: ${t.eyes}; pescoço: ${t.neckTattoo.description} (lado anatômico ${t.neckTattoo.anatomicalSide}); braços: ${t.armTattoos.join('; ') || 'sem tatuagens registradas'}.`
      : 'Extraia os traços diretamente da CharacterSheet oficial anexada.',
    'Preencha `singerIdentity`:',
    '- `likenessScore` (0-100): semelhança facial GERAL com a prancha oficial (formato do rosto, nariz, olhos, testa, idade). Seja rigoroso: outra pessoa parecida não passa de 70.',
    '- `compositionLookScore` (0-100): qualidade da composição, luz e fidelidade do figurino (separado da identidade).',
    '- `hair`, `beard`, `eyes`, `neckCrossTattoo`, `armTattoos`: `status` = `match` | `mismatch` | `not_visible` + `note` objetiva. Comprimento/volume do cabelo e densidade da barba contam. Tatuagem do pescoço no lado errado ou espelhada = `mismatch`; lado anatômico esquerdo do pescoço virado para longe da câmera (tatuagem corretamente oculta) = `not_visible`. Braços cobertos = `not_visible`.',
    `Uma imagem com composição, luz e roupa excelentes mas identidade divergente DEVE ser reprovada. Mínimo de semelhança: ${SINGER_IDENTITY_MIN_LIKENESS}.`,
  ].join('\n')
}
