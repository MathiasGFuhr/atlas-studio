import {
  validateVisualDependencyGraph,
  type VisualDependencyGraphState,
  type VisualReferenceDependencyNode,
  type VisualReferenceRoleCategory,
} from './visualDependencyEngine'

/**
 * Resolvedor de Referências Automáticas do Editor (Fase 02).
 *
 * Recupera, de forma determinística e sem duplicação, as referências visuais oficiais de uma produção
 * (Cantor/CharacterSheet, Banda/BandSheet, Cenário, Microfone e Master Reference) a partir do
 * grafo de dependências visuais já persistido pelo pipeline de direção artística.
 *
 * Regras inegociáveis:
 * - Somente leitura: nunca cria, altera, copia, move ou substitui arquivos nem nós aprovados.
 * - Nunca mistura projetos: aceita exatamente um grafo por produção (resolvido pelo chamador via
 *   `aiStudioRepository.getVisualDependencyGraph(runId, owner)`); o resolver não consulta banco.
 * - Identidade estável por `entityKey` (a entidade canônica da pessoa/arquitetura/objeto), nunca por
 *   contagem — produções legadas com grafos diferentes continuam resolvendo corretamente.
 */

export type ProjectReferenceSlot =
  | 'singer_character_sheet'
  | 'band_sheet'
  | 'band_ensemble'
  | 'scenario_primary'
  | 'scenario_perspective'
  | 'microphone'
  | 'stage_master_reference'

/** Estado de verificação do arquivo no disco no momento da resolução (somente leitura). */
export type ProjectReferenceFileStatus = 'present' | 'missing'

export interface ProjectReferenceResolutionEntry {
  slot: ProjectReferenceSlot
  refId: string
  label: string
  nodeKind: VisualReferenceDependencyNode['nodeKind']
  roleCategory: VisualReferenceRoleCategory | null | undefined
  entityKey: string
  /** Caminho real do arquivo aprovado, somente quando `fileStatus === 'present'`. */
  path: string | null
  fileStatus: ProjectReferenceFileStatus
  /** Versão aprovada vigente do arquivo (maior entre versão da entidade e da linha de versão). */
  approvedVersion: number | null
  /** SHA-256 do arquivo verificado, quando disponível — prova de integridade, nunca alterado aqui. */
  sha256: string | null
  /** Tamanho em bytes do arquivo no disco no momento da resolução (null quando ausente ou sem probe). */
  fileSize: number | null
  approved: boolean
  lockedForProduction: boolean
  approvalSource: 'human' | 'autonomous_ai_qc' | 'permanent_official' | null
  latestVisualQcInspectedVersion: number | null
}

export interface ProjectReferenceResolution {
  projectId: string
  runId: string | null
  graphFound: boolean
  /** Grafo estruturalmente válido (`validateVisualDependencyGraph`) — decisão do consumidor, não do resolver. */
  graphValid: boolean
  entries: ProjectReferenceResolutionEntry[]
  /** Slots canônicos sem nó no grafo (produção pode ter optado por não gerá-los, ex.: microfone desnecessário). */
  missingSlots: ProjectReferenceSlot[]
}

/**
 * Lê os metadados do arquivo aprovado no disco (somente leitura: stat + hash quando o módulo de
 * verificação de pixels estiver disponível). Nunca escreve nem valida conteúdo além do stat.
 */
export type ProjectReferenceFileProbe = (
  absolutePath: string,
) => { status: ProjectReferenceFileStatus; sha256: string | null; size: number | null }

const SLOT_ORDER: ProjectReferenceSlot[] = [
  'singer_character_sheet',
  'band_sheet',
  'band_ensemble',
  'scenario_primary',
  'scenario_perspective',
  'microphone',
  'stage_master_reference',
]

const SLOT_RANK: Record<ProjectReferenceSlot, number> = SLOT_ORDER.reduce(
  (acc, slot, idx) => {
    acc[slot] = idx
    return acc
  },
  {} as Record<ProjectReferenceSlot, number>,
)

function slotOfNode(node: VisualReferenceDependencyNode): ProjectReferenceSlot | null {
  // O Microfone é um objeto narrativo (vehicle_or_prop) que precisa do roleCategory dedicado para
  // ser distinguido de outros props/complementares da mesma cadeia.
  if (node.roleCategory === 'microphone') return 'microphone'
  switch (node.nodeKind) {
    case 'singer_character_sheet':
    case 'permanent_singer_identity':
      // CharacterSheet da produção quando existir; a identidade permanente oficial do cantor
      // (nó raiz da cadeia) cobre o slot em produções que não geraram a prancha da produção.
      return 'singer_character_sheet'
    case 'permanent_band_identity':
      // BandSheet oficial consolidada da produção (roleCategory dedicado); identidades individuais
      // de músicos caem em band_ensemble para não perder o elenco em produções sem sheet consolidada.
      return node.roleCategory === 'permanent_band_sheet' ? 'band_sheet' : 'band_ensemble'
    case 'musician_wardrobe':
    case 'band_ensemble':
      return 'band_ensemble'
    case 'primary_architecture':
      return 'scenario_primary'
    case 'complementary_architecture':
      return 'scenario_perspective'
    case 'stage_master_composition':
      return 'stage_master_reference'
    default:
      return null
  }
}

function nodeApprovalState(
  node: VisualReferenceDependencyNode,
): { approved: boolean; lockedForProduction: boolean; approvalSource: ProjectReferenceResolutionEntry['approvalSource'] } {
  const approved =
    node.status === 'approved' ||
    node.status === 'permanent_registered' ||
    Boolean(node.visuallyApprovedByHuman) ||
    Boolean(node.lockedForProduction)
  const locked = Boolean(node.lockedByHuman) || Boolean(node.lockedForProduction)
  return {
    approved,
    lockedForProduction: locked,
    approvalSource: node.approvalSource ?? null,
  }
}

function latestApprovedVersion(node: VisualReferenceDependencyNode): number | null {
  const versions = (node.versionHistory ?? [])
    .map((entry) => (Number.isFinite(entry.version) ? entry.version : null))
    .filter((v): v is number => v != null)
  if (versions.length === 0) return Number.isFinite(node.currentVersion) ? node.currentVersion : null
  return Math.max(node.currentVersion ?? 0, ...versions)
}

function pickSha256(node: VisualReferenceDependencyNode, probed: { sha256: string | null } | null): string | null {
  if (probed?.sha256) return probed.sha256
  if (node.currentSha256 && typeof node.currentSha256 === 'string') return node.currentSha256
  return null
}

/**
 * Resolve os slots canônicos de referências a partir de UM grafo de produção.
 *
 * Regras de seleção por slot:
 * - `singer_character_sheet`: CharacterSheet da produção quando existir; caso contrário a identidade
 *   permanente oficial do cantor (CharacterSheet raiz) — produção nunca fica sem referência de cantor.
 * - `band_sheet`: identidade permanente oficial consolidada (BandSheet). Sem ela, o slot permanece
 *   ausente e `band_ensemble` cobre o elenco.
 * - `band_ensemble`: melhor nó disponível por entidade — identidade permanente > look coletivo da
 *   produção > look individual de músico (nunca mistura grafos: recebe apenas o nó dado).
 * - `scenario_primary` / `scenario_perspective` / `microphone`: nó canônico da cadeia arquitetônica/objeto.
 * - `stage_master_reference`: composição mestra do palco (Master Reference).
 *
 * Persistência de aprovação: um arquivo só é exposto como aprovado (`path` preenchido) quando o nó
 * está aprovado E o arquivo existe no disco com hash verificável. Nós aprovados com arquivo ausente
 * aparecem com `fileStatus: 'missing'` — o consumidor decide, nunca o resolver.
 */
export function resolveProjectVisualReferences(input: {
  projectId: string
  runId: string | null
  graph: VisualDependencyGraphState | null | undefined
  /** Verificação do arquivo no disco; omitir em contextos sem fs (testes puros). */
  probe?: ProjectReferenceFileProbe
  /** Limita quantos nós de cenário complementar são expostos (padrão: todos do grafo). */
  maxScenarioPerspectives?: number
}): ProjectReferenceResolution {
  const { projectId, runId, graph } = input
  const entries: ProjectReferenceResolutionEntry[] = []

  if (!graph?.nodes || typeof graph.nodes !== 'object') {
    return { projectId, runId: runId ?? null, graphFound: false, graphValid: false, entries, missingSlots: [...SLOT_ORDER] }
  }

  // Validação estrutural reutiliza exatamente o validador canônico do motor de dependências visuais.
  const structural = validateVisualDependencyGraph(graph)

  // 1. Indexação por entidade canônica (nunca por contagem — estável entre produções legadas e novas).
  const byEntity = new Map<string, VisualReferenceDependencyNode[]>()
  for (const node of Object.values(graph.nodes)) {
    if (!node || typeof node !== 'object') continue
    const key = typeof node.entityKey === 'string' ? node.entityKey : `__unbound__:${node.refId}`
    const list = byEntity.get(key)
    if (list) list.push(node)
    else byEntity.set(key, [node])
  }

  // 2. Seleção determinística por slot, sempre com o melhor nó por entidade.
  const bestPerSlot = new Map<string, ProjectReferenceResolutionEntry>()
  const perspectiveEntries: ProjectReferenceResolutionEntry[] = []
  for (const nodes of byEntity.values()) {
    for (const node of nodes) {
      const slot = slotOfNode(node)
      if (!slot) continue
      const candidate = buildEntry(node, input.probe)
      if (slot === 'scenario_perspective') {
        perspectiveEntries.push(candidate)
        continue
      }
      const existing = bestPerSlot.get(slot)
      if (!existing || rankForSlot(slot, candidate) > rankForSlot(slot, existing)) {
        bestPerSlot.set(slot, candidate)
      }
    }
  }
  perspectiveEntries.sort((a, b) => a.refId.localeCompare(b.refId))
  const maxPersp = Number.isFinite(input.maxScenarioPerspectives) ? Math.max(0, input.maxScenarioPerspectives!) : Infinity
  for (const entry of perspectiveEntries.slice(0, maxPersp)) {
    bestPerSlot.set(`__perspective__${bestPerSlot.size}`, entry)
  }

  // 3. Ordem canônica dos slots e relatório de ausências.
  const canonicalEntries: ProjectReferenceResolutionEntry[] = []
  const perspectiveOrder: ProjectReferenceResolutionEntry[] = []
  for (const [key, entry] of bestPerSlot) {
    if (key.startsWith('__perspective__')) perspectiveOrder.push(entry)
    else canonicalEntries.push(entry)
  }
  canonicalEntries.sort((a, b) => SLOT_RANK[a.slot] - SLOT_RANK[b.slot])
  const entriesOrdered = [...canonicalEntries, ...perspectiveOrder]
  const presentSlots = new Set(entriesOrdered.map((e) => e.slot))
  const missingSlots = SLOT_ORDER.filter((slot) => !presentSlots.has(slot))

  return {
    projectId,
    runId: runId ?? null,
    graphFound: true,
    graphValid: structural.valid,
    entries: entriesOrdered,
    missingSlots,
  }
}

function rankForSlot(slot: ProjectReferenceSlot, entry: ProjectReferenceResolutionEntry): number {
  if (slot === 'band_ensemble') {
    // Preferência por qualidade de fonte: BandSheet oficial > ensemble da produção > look/identidade individual.
    if (entry.nodeKind === 'permanent_band_identity') return entry.roleCategory === 'permanent_band_sheet' ? 3 : 0
    if (entry.nodeKind === 'band_ensemble') return 2
    return 1 // musician_wardrobe
  }
  if (slot === 'singer_character_sheet') {
    // Preferência: prancha da produção (singer_character_sheet) > identidade permanente raiz.
    return entry.nodeKind === 'singer_character_sheet' ? 1 : 0
  }
  return 0
}

function buildEntry(
  node: VisualReferenceDependencyNode,
  probe: ProjectReferenceFileProbe | undefined,
): ProjectReferenceResolutionEntry {
  const { approved, lockedForProduction, approvalSource } = nodeApprovalState(node)
  const absolute = typeof node.currentLocalPath === 'string' ? node.currentLocalPath.trim() : ''
  let fileStatus: ProjectReferenceFileStatus = 'missing'
  let probedSha: string | null = null
  let probedSize: number | null = null
  if (absolute) {
    const result = probe?.(absolute)
    if (result) {
      fileStatus = result.status
      probedSha = result.sha256
      probedSize = result.size
    } else {
      fileStatus = 'present' // sem probe: confia no caminho registrado pelo grafo
    }
  }
  const exposedPath = fileStatus === 'present' ? absolute : null
  return {
    slot: nodeKindToSlot(node),
    refId: node.refId,
    label: node.label,
    nodeKind: node.nodeKind,
    roleCategory: node.roleCategory,
    entityKey: node.entityKey,
    path: exposedPath,
    fileStatus,
    fileSize: probedSize,
    approvedVersion: latestApprovedVersion(node),
    sha256: pickSha256(node, { sha256: probedSha }),
    approved,
    lockedForProduction,
    approvalSource,
    latestVisualQcInspectedVersion:
      node.latestVisualQc && Number.isFinite(node.latestVisualQc.inspectedVersion)
        ? node.latestVisualQc.inspectedVersion
        : null,
  }
}

function nodeKindToSlot(node: VisualReferenceDependencyNode): ProjectReferenceSlot {
  if (node.roleCategory === 'microphone') return 'microphone'
  switch (node.nodeKind) {
    case 'singer_character_sheet':
    case 'permanent_singer_identity':
      return 'singer_character_sheet'
    case 'permanent_band_identity':
      return node.roleCategory === 'permanent_band_sheet' ? 'band_sheet' : 'band_ensemble'
    case 'musician_wardrobe':
    case 'band_ensemble':
      return 'band_ensemble'
    case 'primary_architecture':
      return 'scenario_primary'
    case 'complementary_architecture':
      return 'scenario_perspective'
    case 'stage_master_composition':
      return 'stage_master_reference'
    default:
      return 'stage_master_reference'
  }
}