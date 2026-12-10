/**
 * Planejamento dos looks da banda por produção.
 *
 * Regra: cada vídeo tem UM look coletivo da banda (`band_ensemble`), criado só a partir da BandSheet oficial.
 * O look individual de um integrante (`musician_wardrobe`) só existe quando alguma performance mostra esse
 * integrante sem o resto da banda, e ele herda a roupa do look coletivo aprovado (mesmas peças e cores).
 */

/** Palavras que indicam a banda inteira (ou parte dela) em vez de um integrante específico. */
const GROUP_TOKENS = new Set(['banda', 'band', 'grupo', 'group', 'todos', 'ensemble', 'musicos', 'musicians', 'integrantes'])

export function normalizePersonToken(raw: string): string {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function firstNameIsUnique(memberNorm: string, allMembersNorm: string[]): string | null {
  const first = memberNorm.split(' ')[0] ?? ''
  if (first.length < 3) return null
  return allMembersNorm.filter((o) => (o.split(' ')[0] ?? '') === first).length === 1 ? first : null
}

/** Verdadeiro quando o texto (participante, label ou refId) cita o integrante pelo nome completo ou pelo primeiro nome único. */
export function textMentionsBandMember(text: string, memberName: string, allMemberNames: string[]): boolean {
  const hay = normalizePersonToken(text)
  const memberNorm = normalizePersonToken(memberName)
  if (!hay || !memberNorm) return false
  if (hay === memberNorm || hay.includes(memberNorm)) return true
  const first = firstNameIsUnique(memberNorm, allMemberNames.map(normalizePersonToken))
  return first ? hay.split(' ').includes(first) : false
}

/** Integrantes citados na lista de participantes de uma cena/performance (sem repetir). */
export function matchBandMemberNames(participants: string[], memberNames: string[]): string[] {
  const matched: string[] = []
  for (const name of memberNames) {
    if (participants.some((p) => textMentionsBandMember(p, name, memberNames)) && !matched.includes(name)) {
      matched.push(name)
    }
  }
  return matched
}

/**
 * O integrante que aparece SOZINHO (sem o resto da banda) nesta cena, ou `null`. O cantor pode estar junto:
 * o que conta é haver exatamente um integrante da banda e nenhuma menção à banda como grupo.
 */
export function soloBandMemberName(participants: string[], memberNames: string[]): string | null {
  if (memberNames.length === 0 || participants.length === 0) return null
  const mentionsGroup = participants.some((p) =>
    normalizePersonToken(p)
      .split(' ')
      .some((tok) => GROUP_TOKENS.has(tok)),
  )
  if (mentionsGroup) return null
  const matched = matchBandMemberNames(participants, memberNames)
  return matched.length === 1 ? matched[0]! : null
}

/** Integrantes que têm pelo menos uma performance sozinhos: só eles precisam de look individual. */
export function collectSoloBandMemberNames(
  units: Array<{ participants?: string[] | null }>,
  memberNames: string[],
): Set<string> {
  const solo = new Set<string>()
  for (const unit of units) {
    const name = soloBandMemberName(unit.participants ?? [], memberNames)
    if (name) solo.add(name)
  }
  return solo
}
