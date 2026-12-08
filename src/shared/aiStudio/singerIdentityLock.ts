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

export const VISUAL_IDENTITY_PRIORITY_HIERARCHY = [
  '1. Official CharacterSheet / BandSheet (identity authority)',
  '2. Permanent physical traits of the artist / musicians (face, hair, beard/clean-shaven, eyes, tattoos, proportions, official instruments)',
  '3. Production look (wardrobe and styling ONLY)',
  '4. Scenario and architecture',
  '5. Composition and framing',
  '6. Camera angle and lens',
  '7. Lighting and color palette',
] as const

/** Nós de referência cuja imagem contém o cantor. */
export const SINGER_REFERENCE_NODE_KINDS = new Set<string>([
  'singer_wardrobe',
  'singer_character_sheet',
  'stage_master_composition',
])

/** Nós de referência cuja imagem contém músicos oficiais / banda. */
export const MUSICIAN_REFERENCE_NODE_KINDS = new Set<string>([
  'musician_wardrobe',
  'band_ensemble',
  'stage_master_composition',
])

export function referenceNodeInvolvesSinger(nodeKind: string | null | undefined): boolean {
  return SINGER_REFERENCE_NODE_KINDS.has(String(nodeKind ?? ''))
}

export function referenceNodeInvolvesMusician(nodeKind: string | null | undefined): boolean {
  return MUSICIAN_REFERENCE_NODE_KINDS.has(String(nodeKind ?? ''))
}

const LOCK_MARKER = 'OFFICIAL SINGER IDENTITY LOCK'
const MUSICIAN_LOCK_MARKER = 'OFFICIAL MUSICIAN IDENTITY LOCK'

function isCleanShavenOrNoBeard(beard: string): boolean {
  return /^(none|no\s+beard|no\s+facial\s+hair|clean[-\s]?shaven|sem\s+barba|nenhuma)\b/i.test(beard.trim())
}

/**
 * Cláusula de identidade (inglês, para o Google Flow) colocada NO INÍCIO do prompt. Sem traços extraídos,
 * ainda assim fixa a hierarquia completa de 7 níveis: CharacterSheet oficial > traços permanentes > look > cenário > composição > ângulo > iluminação.
 * 100% genérica para qualquer artista (homem, mulher, com ou sem barba, com ou sem tatuagens).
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
        isCleanShavenOrNoBeard(t.beard)
          ? 'facial hair: none (clean-shaven / no beard — do NOT add facial hair)'
          : `beard: ${t.beard}`,
        `eyes: ${t.eyes}`,
        t.neckTattoo.anatomicalSide !== 'none' && t.neckTattoo.description
          ? `neck mark/tattoo: ${t.neckTattoo.description} ONLY on the artist's anatomical ${side} side of the neck (viewer's ${side === 'left' ? 'right' : 'left'} when facing the camera), never mirrored; when that side of the neck is turned away from the camera the tattoo is simply not visible — never move it to the other side and never mirror the image`
          : 'neck: clean skin with NO neck tattoo (do NOT invent any tattoo)',
        t.armTattoos.length > 0
          ? `arm tattoos (show them whenever the forearms are visible, never mirrored): ${t.armTattoos.join('; ')}`
          : '',
      ].filter(Boolean)
    : []
  return [
    `${LOCK_MARKER} (highest priority, overrides any other description in this prompt):`,
    `${input.stageName} must be the exact same person as in the attached OFFICIAL CharacterSheet — same face, head shape, hair length and texture, facial hair (or clean-shaven skin), eye color, skin tone, tattoos/marks and body proportions.`,
    ...(traitLines.length > 0 ? [`Official traits — ${traitLines.join('; ')}.`] : []),
    'Mandatory hierarchy: 1) Official CharacterSheet > 2) Permanent traits > 3) Production look (wardrobe ONLY) > 4) Scenario > 5) Composition > 6) Camera angle > 7) Lighting.',
    'The production look reference defines ONLY wardrobe, styling, color palette and atmosphere; never take face, hair, beard or body from it.',
    'If any other text in this prompt conflicts with the official CharacterSheet (for example different hair, beard, or marks), the official CharacterSheet wins.',
  ].join(' ')
}

export interface MusicianIdentityLockMember {
  name: string
  musicalRole?: string | null
  officialInstrument?: string | null
  physicalCharacteristics?: string | null
}

/**
 * Cláusula de identidade para músicos oficiais e banda (genérica para qualquer formação/artista).
 * Garante a mesma hierarquia estrita: CharacterSheet/BandSheet oficial + instrumento oficial > look > cenário > iluminação.
 */
export function buildMusicianIdentityLockClause(input: {
  members: MusicianIdentityLockMember[]
  bandLabel?: string | null
}): string {
  const memberList = input.members
    .filter((m) => m.name?.trim())
    .map((m) => {
      const role = m.musicalRole?.trim() ? ` (${m.musicalRole.trim()})` : ''
      const instr = m.officialInstrument?.trim() ? ` playing official ${m.officialInstrument.trim()}` : ''
      const phys = m.physicalCharacteristics?.trim() ? ` — permanent traits: ${m.physicalCharacteristics.trim()}` : ''
      return `${m.name.trim()}${role}${instr}${phys}`
    })
  const subjectDesc =
    memberList.length > 0
      ? memberList.join('; ')
      : input.bandLabel?.trim() || 'the official band musicians'
  return [
    `${MUSICIAN_LOCK_MARKER} (highest priority for band/musicians, overrides wardrobe and scenario):`,
    `Preserve the exact individual facial identity, hair, age, body proportions, permanent marks and official instruments of ${subjectDesc} strictly from their attached OFFICIAL Musician CharacterSheet / BandSheet.`,
    'Mandatory hierarchy: 1) Official Musician CharacterSheet / BandSheet > 2) Permanent musician traits & official instruments > 3) Production look (wardrobe ONLY) > 4) Scenario > 5) Composition > 6) Camera angle > 7) Lighting.',
    'Never swap musician faces, never invent unlisted band members, and never replace their official instrument model/finish.',
  ].join(' ')
}

export function applyMusicianIdentityLock(
  prompt: string,
  input: { members: MusicianIdentityLockMember[]; bandLabel?: string | null },
): string {
  const clause = buildMusicianIdentityLockClause(input)
  const body = stripMusicianIdentityLock(prompt)
  if (hasSingerIdentityLock(body)) {
    const idx = body.indexOf('\n\n')
    if (idx >= 0) {
      return `${body.slice(0, idx)}\n\n${clause}\n\n${body.slice(idx + 2).trim()}`.trim()
    }
  }
  return `${clause}\n\n${body}`.trim()
}

export function stripMusicianIdentityLock(prompt: string): string {
  const text = String(prompt ?? '')
  const markerIdx = text.indexOf(MUSICIAN_LOCK_MARKER)
  if (markerIdx < 0) return text.trim()
  const before = text.slice(0, markerIdx).trim()
  const afterStart = text.indexOf('\n\n', markerIdx)
  const after = afterStart >= 0 ? text.slice(afterStart + 2).trim() : ''
  return [before, after].filter(Boolean).join('\n\n').trim()
}

export function hasMusicianIdentityLock(prompt: string): boolean {
  return String(prompt ?? '').includes(MUSICIAN_LOCK_MARKER)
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
  additionalProperties: false,
  properties: {
    status: { type: 'string', enum: ['match', 'mismatch', 'not_visible'] },
    note: { type: 'string' },
  },
  required: ['status', 'note'],
}

/** Fragmento de schema JSON exigido do agente de QC quando a imagem contém o cantor. */
export const SINGER_IDENTITY_QC_SCHEMA = {
  type: 'object',
  additionalProperties: false,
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
 * geral ficar abaixo do mínimo, se o bloco estiver ausente/inválido, ou se qualquer traço facial/pescoço
 * bloqueante (`hair`, `beard`, `eyes`, `neckCrossTattoo`) divergir.
 *
 * BUG-P08-15 (decisão explícita de produto): `armTattoos` (detalhes finos de tatuagens de braços/antebraços)
 * é mantido apenas como telemetria informativa e NÃO reprova o frame — modelos generativos nunca reproduzem
 * traços/inscrições microscópicos em antebraços rotacionados com 100% de fidelidade pixel a pixel.
 */
export function evaluateSingerIdentityGate(
  raw: unknown,
  minLikeness = SINGER_IDENTITY_MIN_LIKENESS,
  options?: { traits?: OfficialSingerIdentityTraits | null },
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
    // BUG-P08-15: `armTattoos` nunca é bloqueante para aprovação do frame.
    if (status === 'mismatch' && key !== 'armTattoos') failedTraits.push(key)
  }
  const reasons: string[] = []
  if (identityScore == null) {
    reasons.push('Reprovada: avaliação de identidade do cantor ausente ou inválida (fail-closed).')
  } else if (identityScore < minLikeness) {
    reasons.push(
      `Reprovada: rosto não corresponde ao CharacterSheet oficial (semelhança ${identityScore}/100, mínimo ${minLikeness}).`,
    )
  }
  const traits = options?.traits ?? null
  for (const key of failedTraits) {
    const note = checks[key].note
    let reasonText = TRAIT_REASON[key]
    // Mensagem genérica para artistas sem tatuagem de cruz no pescoço (não hardcodar traço específico do Daniel).
    if (key === 'neckCrossTattoo' && traits) {
      if (traits.neckTattoo.anatomicalSide === 'none' || !/cross|cruz/i.test(traits.neckTattoo.description)) {
        reasonText =
          traits.neckTattoo.anatomicalSide === 'none'
            ? 'marca ou tatuagem indevida no pescoço (inexistente na prancha oficial)'
            : 'tatuagem ou marca permanente no pescoço ausente ou no lado anatômico incorreto'
      }
    } else if (key === 'beard' && traits && isCleanShavenOrNoBeard(traits.beard)) {
      reasonText = 'barba/pelos faciais incompatíveis com a identidade oficial (sem barba na prancha)'
    }
    reasons.push(`Reprovada: ${reasonText}${note ? ` — ${note}` : ''}.`)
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

/** Instruções do bloco de identidade para o prompt do agente de QC (português, 100% genérico para qualquer artista). */
export function buildSingerIdentityQcInstructions(input: {
  stageName: string
  traits: OfficialSingerIdentityTraits | null
}): string {
  const t = input.traits
  const neckDesc = t
    ? t.neckTattoo.anatomicalSide === 'none'
      ? 'sem tatuagem no pescoço (reprovar se inventar tatuagem)'
      : `${t.neckTattoo.description} (lado anatômico ${t.neckTattoo.anatomicalSide})`
    : 'conforme CharacterSheet oficial (se não houver tatuagem no pescoço, verificar ausência)'
  return [
    `=== BLOCO OBRIGATÓRIO: IDENTIDADE DO CANTOR (${input.stageName}) — PRIORIDADE MÁXIMA ===`,
    'Hierarquia inegociável: 1) CharacterSheet oficial > 2) Traços permanentes > 3) Look da produção (só roupa) > 4) Cenário > 5) Composição > 6) Ângulo > 7) Iluminação.',
    'A autoridade é a imagem da CharacterSheet OFICIAL anexada (tipo singer_character_sheet / permanent). Textos de cadastro, prompt usado e o look da produção NÃO definem o rosto: se divergirem da prancha oficial, vale a prancha.',
    t
      ? `Traços oficiais extraídos da prancha: rosto: ${t.faceSummary}; cabelo: ${t.hair}; barba/rosto: ${t.beard}; olhos: ${t.eyes}; pescoço: ${neckDesc}; braços: ${t.armTattoos.join('; ') || 'sem tatuagens registradas'}.`
      : 'Extraia os traços diretamente da CharacterSheet oficial anexada.',
    'Preencha `singerIdentity`:',
    '- `likenessScore` (0-100): semelhança facial GERAL com a prancha oficial (formato do rosto, nariz, olhos, testa, idade, proporções). Seja rigoroso: outra pessoa parecida não passa de 70.',
    '- `compositionLookScore` (0-100): qualidade da composição, luz e fidelidade do figurino (SEPARADO da identidade; nota alta aqui NUNCA compensa identidade incorreta).',
    '- `hair`, `beard`, `eyes`, `neckCrossTattoo` (marca/tatuagem do pescoço conforme a prancha — se o artista não possui tatuagem no pescoço, `match` quando limpo e `mismatch` se inventada): `status` = `match` | `mismatch` | `not_visible` + `note` objetiva. Comprimento/volume do cabelo e densidade da barba contam. Para artistas sem barba, `beard` = `match` se limpo ou `mismatch` se houver barba indevida. Tatuagem do pescoço no lado errado ou espelhada = `mismatch`; lado anatômico da tatuagem virado para longe da câmera (tatuagem corretamente oculta) = `not_visible`.',
    '- `armTattoos`: APENAS INFORMATIVO / NÃO BLOQUEANTE! Preencha `status` e `note` apenas para registro, mas NUNCA reprove o frame nem marque `artistDecharacterized: true` por variações nos traços, sombreamento, palavras ou desenhos de tatuagens dos braços/antebraços (braços cobertos = `not_visible`).',
    `Uma imagem com composição, luz e roupa excelentes mas identidade divergente DEVE ser reprovada. Mínimo de semelhança: ${SINGER_IDENTITY_MIN_LIKENESS}.`,
  ].join('\n')
}

export const MUSICIAN_IDENTITY_QC_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    likenessScore: { type: 'number' },
    compositionLookScore: { type: 'number' },
    instrumentMatch: traitCheckSchema,
    facialMatch: traitCheckSchema,
    summary: { type: 'string' },
  },
  required: ['likenessScore', 'compositionLookScore', 'instrumentMatch', 'facialMatch', 'summary'],
}

export type MusicianIdentityGateResult = {
  passed: boolean
  identityScore: number
  compositionLookScore: number | null
  reasons: string[]
  reasonShort: string | null
  instrumentStatus: 'match' | 'mismatch' | 'not_visible'
  facialStatus: 'match' | 'mismatch' | 'not_visible'
  minLikeness: number
}

export function evaluateMusicianIdentityGate(
  raw: unknown,
  minLikeness = SINGER_IDENTITY_MIN_LIKENESS,
): MusicianIdentityGateResult {
  const block = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const identityScore = clampScore(block.likenessScore)
  const compositionLookScore = clampScore(block.compositionLookScore)
  const readStatus = (field: unknown): { status: 'match' | 'mismatch' | 'not_visible'; note: string } => {
    const obj = (field && typeof field === 'object' ? field : {}) as Record<string, unknown>
    const s = String(obj.status ?? '')
    return {
      status: s === 'match' || s === 'not_visible' ? s : 'mismatch',
      note: String(obj.note ?? '').trim(),
    }
  }
  const facial = readStatus(block.facialMatch)
  const instrument = readStatus(block.instrumentMatch)
  const reasons: string[] = []
  if (identityScore == null) {
    reasons.push('Reprovada: avaliação de identidade dos músicos ausente ou inválida (fail-closed).')
  } else if (identityScore < minLikeness) {
    reasons.push(
      `Reprovada: identidade visual do músico não corresponde à ficha/BandSheet oficial (semelhança ${identityScore}/100, mínimo ${minLikeness}).`,
    )
  }
  if (facial.status === 'mismatch') {
    reasons.push(`Reprovada: rosto/cabelo/porte do músico divergente da ficha oficial${facial.note ? ` — ${facial.note}` : ''}.`)
  }
  if (instrument.status === 'mismatch') {
    reasons.push(`Reprovada: instrumento oficial incorreto ou distorcido${instrument.note ? ` — ${instrument.note}` : ''}.`)
  }
  const passed = reasons.length === 0
  return {
    passed,
    identityScore: identityScore ?? 0,
    compositionLookScore,
    reasons,
    reasonShort: passed ? null : reasons[0]!.replace(/\s—.*$/, '').replace(/\.$/, ''),
    instrumentStatus: instrument.status,
    facialStatus: facial.status,
    minLikeness,
  }
}

export function buildMusicianIdentityQcInstructions(input: {
  members: MusicianIdentityLockMember[]
}): string {
  const summary = input.members
    .filter((m) => m.name?.trim())
    .map((m) => `${m.name.trim()} (${m.musicalRole || 'Músico'} · instrumento oficial: ${m.officialInstrument || 'conforme ficha'})`)
    .join('; ')
  return [
    '=== BLOCO OBRIGATÓRIO: IDENTIDADE INDIVIDUAL DOS MÚSICOS E INSTRUMENTOS OFICIAIS ===',
    `Músicos oficiais esperados: ${summary || 'integrantes oficiais da BandSheet anexada'}.`,
    'Hierarquia inegociável: 1) CharacterSheet/BandSheet oficial dos músicos > 2) Traços permanentes e instrumento oficial > 3) Figurino da produção > 4) Cenário > 5) Composição > 6) Iluminação.',
    'Preencha `musicianIdentity`:',
    '- `likenessScore` (0-100): fidelidade facial e física dos músicos à ficha/BandSheet oficial (separada de luz/composição).',
    '- `compositionLookScore` (0-100): qualidade do cenário, luz e figurino (NUNCA compensa rosto ou instrumento errado).',
    '- `facialMatch`: `match` | `mismatch` | `not_visible` + `note` (NUNCA reprovar por detalhes finos de tatuagens de braço/antebraço ou pequenos pingentes/acessórios).',
    '- `instrumentMatch`: `match` | `mismatch` | `not_visible` + `note` (modelo, acabamento e anatomia geral do instrumento oficial — não reprovar por texto microscópico no headstock ou detalhe minúsculo de tarraxa).',
    `Mínimo de semelhança: ${SINGER_IDENTITY_MIN_LIKENESS}.`,
  ].join('\n')
}
