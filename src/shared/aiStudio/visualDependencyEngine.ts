import type { SingerIdentityGateResult } from './singerIdentityLock'
export type VisualDependencyChainKind =
  | 'singer_chain'
  | 'band_chain'
  | 'architecture_chain'
  | 'narrative_character_chain'
  | 'vehicles_and_props_chain'

export type VisualReferenceNodeKind =
  | 'permanent_singer_identity'
  | 'singer_wardrobe'
  | 'singer_character_sheet'
  | 'permanent_band_identity'
  | 'musician_wardrobe'
  | 'band_ensemble'
  | 'primary_architecture'
  | 'complementary_architecture'
  | 'stage_master_composition'
  | 'narrative_character_identity'
  | 'narrative_character_wardrobe'
  | 'vehicle_or_prop'

export type VisualReferenceRoleCategory =
  | 'permanent_identity'
  | 'permanent_band_sheet'
  | 'singer_look'
  | 'singer_sheet'
  | 'band_member_look'
  | 'band_ensemble'
  | 'microphone'
  | 'scenario_primary'
  | 'scenario_perspective'
  | 'stage_wide_shot'
  | 'complementary_ref'

export type VisualReferenceLifecycleStatus =
  | 'permanent_registered'
  | 'planned'
  | 'generated_pending_human_review'
  | 'revision_required'
  | 'approved'
  | 'rejected'

export interface ReferenceSourceProvenance {
  sourceRefId: string
  sourceNodeKind: VisualReferenceNodeKind
  localPath: string
  sha256: string
  version: number
  uploadRightsConsented: boolean
}

export interface GeneratedReferenceVersionEntry {
  version: number
  localPath: string
  relativePath: string | null
  sha256: string
  fileSize: number
  mimeType: string
  flowImageMetaId: string | null
  externalJobId: string | null
  flowProjectId: string | null
  modelUsed: string | null
  promptUsed: string
  creditsUsed: number | null
  sourceOrigins: ReferenceSourceProvenance[]
  generatedAt: string
}

export interface StaleUpstreamNotice {
  upstreamRefId: string
  previousBoundVersion: number
  latestUpstreamVersion: number
  latestUpstreamSha256: string
  flaggedAt: string
  reason: string
}

export interface PilotQcAcceptanceRecord {
  /** Sempre restrito ao piloto experimental isolado — NUNCA equivale a aprovação humana definitiva. */
  accepted: true
  mode: 'pilot_qc_accepted'
  acceptedAt: string
  authorizationId: string
  qcReportPath: string
  verifiedSha256: string
  verifiedVersion: number
  criticalDefectsCount: 0
  notes: string
}

export type ReferenceVisualQcCheckCategory =
  | 'facial_identity'
  | 'tattoos_and_anatomy'
  | 'wardrobe_bible_fidelity'
  | 'official_instruments'
  | 'custom_microphone'
  | 'scenario_architecture'
  | 'four_perspectives_continuity'
  | 'stage_master_positioning'
  | 'artifacts_and_unwanted_characters'

export type ReferenceVisualQcObservationStatus =
  | 'verified_match'
  | 'incorrect'
  | 'missing'
  | 'occluded'
  | 'partially_visible'
  | 'not_verifiable_at_angle'
  | 'incompatible_with_reference'

export type ReferenceVisualQcDefectClass =
  | 'critical_identity_defect'
  | 'critical_continuity_defect'
  | 'technical_incompatibility'
  | 'relevant_aesthetic_divergence'
  | 'minor_aesthetic_divergence'
  | 'non_verifiable_feature'

export type ReferenceVisualQcApprovalTier =
  | 'approved_clean'
  | 'approved_with_aesthetic_caveats'
  | 'rejected'

export interface ReferenceVisualQcFeatureObservation {
  feature: string
  status: ReferenceVisualQcObservationStatus
  severity: 'info' | 'warning' | 'blocking'
  /** Classificação cinematográfica em 6 níveis (separa defeito crítico de divergência estética ou não verificável). */
  defectClass?: ReferenceVisualQcDefectClass
  notes: string
}

export interface ReferenceVisualQcCriterionResult {
  category: ReferenceVisualQcCheckCategory
  applicable: boolean
  passed: boolean
  /** Classificação semântica granular para diferenciar erro factual de oclusão/ângulo. */
  observationStatus?: ReferenceVisualQcObservationStatus
  notes: string
}

export interface ReferenceVisualQcReport {
  inspectedAt: string
  inspectedVersion: number
  inspectedSha256: string
  decision: 'approved' | 'rejected'
  /** Classificação inteligente em 3 níveis (nunca mascarando defeitos críticos como ressalva estética). */
  approvalTier?: ReferenceVisualQcApprovalTier
  /** True quando há ao menos um defeito crítico de identidade, continuidade ou incompatibilidade técnica. */
  hasCriticalDefects?: boolean
  /** Divergências estéticas relevantes/menores sem bloqueio crítico, elegíveis para aprovação com ressalvas. */
  aestheticCaveats?: string[]
  /** Avaliação qualitativa do impacto real no resultado cinematográfico final (complementa a nota numérica). */
  cinematicImpactAssessment?: string
  overallScore: number
  summary: string
  rejectionReasons: string[]
  checkedCriteria: ReferenceVisualQcCriterionResult[]
  /** Observações detalhadas por característica (diferencia erro, ausência, oclusão, ângulo e incompatibilidade). */
  featureObservations?: ReferenceVisualQcFeatureObservation[]
  /** Perfil de finalidade da referência usado na rubrica adaptativa de QC. */
  purposeProfile?: string
  recommendedPromptPatch?: string | null
  recommendedIngredientAdjustments?: string[]
  inspectedBy: 'antigravity_multimodal_qc' | 'codex_multimodal_qc' | 'claude_multimodal_qc'
  attemptNumber: number
  /** Porta de identidade do cantor (CharacterSheet oficial > look). Presente quando a referência contém o cantor. */
  singerIdentityGate?: SingerIdentityGateResult | null
  /**
   * O AVALIADOR falhou (Antigravity desconectado, timeout, JSON inválido): a imagem NÃO foi avaliada.
   * A decisão continua 'rejected' (fail-closed, nunca aprova), mas a falha é de infraestrutura: a mesma imagem
   * deve ser reavaliada, sem regenerar e sem consumir tentativa artística.
   */
  evaluatorFailure?: boolean
}

const CRITICAL_QC_DEFECT_CLASSES = new Set<ReferenceVisualQcDefectClass>([
  'critical_identity_defect',
  'critical_continuity_defect',
  'technical_incompatibility',
])

const ALWAYS_CRITICAL_QC_CATEGORIES = new Set<ReferenceVisualQcCheckCategory>([
  'facial_identity',
  'tattoos_and_anatomy',
  'wardrobe_bible_fidelity',
  'official_instruments',
  'custom_microphone',
  'stage_master_positioning',
  'artifacts_and_unwanted_characters',
])

const STRUCTURAL_SCENARIO_CRITICAL_RE =
  /m[uú]sicos?\s+(?:inventad|no\s+palco)|palco\s+(?:ocupado|com\s+pessoas)|est[aá]dio|arena|igreja|pain[eé]is?\s+(?:errad|faltando|ausent)|2[ºo]\s*balc[aã]o\s+vazio|balc[aã]o\s+vazio|l[aá]bio\s+curvo|duplica|espelha|deforma|colagem|split[-\s]?screen/i

/**
 * Inspeciona um relatório de QC (novo 6-níveis ou legado) para separar de forma determinística
 * defeitos críticos (identidade, anatomia, continuidade estrutural, incompatibilidade técnica)
 * de divergências estéticas / de enquadramento elegíveis para aprovação humana com ressalvas.
 */
export function inspectReferenceCriticalDefects(
  report: ReferenceVisualQcReport | null | undefined,
): {
  hasCriticalDefects: boolean
  criticalReasons: string[]
  aestheticCaveats: string[]
  canApproveWithAestheticCaveats: boolean
} {
  if (!report) {
    return {
      hasCriticalDefects: false,
      criticalReasons: [],
      aestheticCaveats: [],
      canApproveWithAestheticCaveats: true,
    }
  }
  if (report.evaluatorFailure) {
    return {
      hasCriticalDefects: true,
      criticalReasons: ['Falha técnica do avaliador de QC — imagem ainda não avaliada visualmente.'],
      aestheticCaveats: [],
      canApproveWithAestheticCaveats: false,
    }
  }

  const criticalReasons: string[] = []
  const aestheticCaveats: string[] = [...(report.aestheticCaveats ?? [])]

  if (report.singerIdentityGate && !report.singerIdentityGate.passed) {
    criticalReasons.push(
      ...(report.singerIdentityGate.reasons.length > 0
        ? report.singerIdentityGate.reasons
        : ['Falha na porta de identidade oficial do cantor.']),
    )
  }

  for (const obs of report.featureObservations ?? []) {
    if (obs.defectClass) {
      if (CRITICAL_QC_DEFECT_CLASSES.has(obs.defectClass)) {
        criticalReasons.push(`${obs.feature} [${obs.defectClass}]: ${obs.notes}`)
      } else if (
        obs.defectClass === 'relevant_aesthetic_divergence' ||
        obs.defectClass === 'minor_aesthetic_divergence'
      ) {
        aestheticCaveats.push(`${obs.feature}: ${obs.notes}`)
      }
      continue
    }
    // Compatibilidade com relatórios v2 anteriores (antes do campo `defectClass`)
    if (
      obs.severity === 'blocking' &&
      (obs.status === 'incorrect' || obs.status === 'missing' || obs.status === 'incompatible_with_reference')
    ) {
      const isNonCriticalScenarioAesthetic =
        (report.purposeProfile === 'primary_architecture_empty_stage' ||
          report.purposeProfile === 'complementary_architecture_perspective') &&
        !STRUCTURAL_SCENARIO_CRITICAL_RE.test(`${obs.feature} ${obs.notes}`)
      if (isNonCriticalScenarioAesthetic) {
        aestheticCaveats.push(`${obs.feature}: ${obs.notes}`)
      } else {
        criticalReasons.push(`${obs.feature} [${obs.status}]: ${obs.notes}`)
      }
    }
  }

  for (const c of report.checkedCriteria ?? []) {
    if (!c.applicable || c.passed) continue
    if (ALWAYS_CRITICAL_QC_CATEGORIES.has(c.category)) {
      const msg = `${c.category}: ${c.notes}`
      if (!criticalReasons.some((r) => r.includes(c.notes))) {
        criticalReasons.push(msg)
      }
    } else if (
      (c.category === 'scenario_architecture' || c.category === 'four_perspectives_continuity') &&
      STRUCTURAL_SCENARIO_CRITICAL_RE.test(c.notes)
    ) {
      criticalReasons.push(`${c.category}: ${c.notes}`)
    } else if (c.category === 'scenario_architecture' || c.category === 'four_perspectives_continuity') {
      if (!aestheticCaveats.some((a) => a.includes(c.notes))) {
        aestheticCaveats.push(`${c.category}: ${c.notes}`)
      }
    }
  }

  const hasCriticalDefects = report.hasCriticalDefects === true || criticalReasons.length > 0
  return {
    hasCriticalDefects,
    criticalReasons: [...new Set(criticalReasons)],
    aestheticCaveats: [...new Set(aestheticCaveats)],
    canApproveWithAestheticCaveats: !hasCriticalDefects,
  }
}

export interface VisualReferenceDependencyNode {
  refId: string
  bracketTag: string | null
  label: string
  chainKind: VisualDependencyChainKind
  nodeKind: VisualReferenceNodeKind
  /**
   * Identificador canônico da pessoa, arquitetura, banda ou objeto representado.
   * Impede que duas referências da mesma entidade existam sem relação ancestral direta no DAG.
   */
  entityKey: string
  /** Pais diretos obrigatórios no DAG antes de permitir a geração deste nó. */
  upstreamRefIds: string[]
  /** Referências derivadas que dependem diretamente deste nó. */
  dependentRefIds: string[]
  /** Cenas (ex.: V01..V26, B01..B12) que dependem deste nó. */
  dependentSceneIds: string[]
  status: VisualReferenceLifecycleStatus
  visuallyApprovedByHuman: boolean
  lockedByHuman: boolean
  /**
   * Aceite experimental restrito (§2.1): permite apenas uso derivado em piloto isolado com QC registrado
   * e sem defeitos críticos. Jamais altera `visuallyApprovedByHuman`, `lockedByHuman` ou `status = 'approved'`.
   */
  pilotQcAcceptance?: PilotQcAcceptanceRecord | null
  /** Aprovação concedida pelo agente de QC visual multimodal no modo autônomo (auditoria separada da aprovação humana). */
  autoApprovedByVisualQc?: boolean
  /** Trava de produção efetiva: true tanto para aprovação humana quanto para aprovação automática do QC Visual IA. */
  lockedForProduction?: boolean
  /** Origem auditável da aprovação vigente (jamais falsifica aprovação humana quando aprovada pela IA). */
  approvalSource?: 'human' | 'autonomous_ai_qc' | 'permanent_official' | null
  /** Modalidade da aprovação humana (limpa vs com ressalvas estéticas sem defeitos críticos). */
  humanApprovalMode?: 'approved' | 'approved_with_aesthetic_caveats' | null
  /** Ressalvas estéticas explicitamente aceitas pelo proprietário na aprovação (jamais mascaram defeitos críticos). */
  approvedAestheticCaveats?: string[]
  /** Versão da Bíblia Visual sincronizada seletivamente após aprovação explícita desta referência. */
  visualBibleSyncedVersion?: number | null
  /** True quando esta referência aprovada é a fonte de verdade visual para todas as imagens dependentes. */
  authoritativeVisualTruth?: boolean
  /** Último relatório de inspeção visual real emitido pelo agente de controle de qualidade. */
  latestVisualQc?: ReferenceVisualQcReport | null
  /** Histórico cronológico das inspeções visuais desta referência. */
  qcHistory?: ReferenceVisualQcReport[]
  currentVersion: number
  currentLocalPath: string | null
  currentRelativePath: string | null
  currentSha256: string | null
  currentFileSize: number | null
  currentMimeType: string | null
  flowImageMetaId: string | null
  /** Modelo de imagem efetivamente utilizado na última versão gerada desta referência (ex.: Nano Banana Pro ou Nano Banana 2.1). */
  lastModelUsed?: string | null
  externalJobId: string | null
  sourceOrigins: ReferenceSourceProvenance[]
  versionHistory: GeneratedReferenceVersionEntry[]
  /** Prompt profissional preparado dinamicamente pelos especialistas para geração no Google Flow. */
  plannedPrompt?: string | null
  /** Resumo em português do objetivo visual deste nó para revisão humana. */
  plannedPromptPtSummary?: string | null
  /** Regras de continuidade visual específicas para este nó. */
  continuityRules?: string[]
  /** Proporção recomendada para geração desta referência. */
  aspectRatio?: '16:9' | '9:16' | '1:1' | null
  /** Modelo previsto no Google Flow (ex.: Nano Banana Pro). */
  plannedModel?: string | null
  /** Estimativa de créditos Google Flow para gerar esta imagem (não cobrado até autorização). */
  estimatedCredits?: number | null
  /** Categoria funcional da referência na direção de arte. */
  roleCategory?: VisualReferenceRoleCategory | null
  /** Nível de prioridade no Grafo Inteligente P06 (permanente, indispensável inicial, opcional ou reservado ao Editor). */
  referenceTier?: 'permanent_existing' | 'indispensable_initial' | 'optional' | 'deferred_to_editor' | null
  /** Justificativa autoral da IA para a existência desta referência. */
  justification?: string | null
  /** Unidades de performance do Mapa P05 (ex.: PERF-01) que consomem esta referência. */
  linkedPerformanceIds?: string[]
  /** Quando true, referência reservada para o Editor com IA sem bloquear P07/P08. */
  deferredToEditor?: boolean
  /**
   * Sinalização não-destrutiva quando qualquer ancestral sofre atualização:
   * NUNCA apaga nem sobrescreve arquivos aprovados/gerados; apenas sinaliza necessidade de revisão.
   */
  staleUpstream: boolean
  staleNotices: StaleUpstreamNotice[]
  updatedAt: string
}

export interface DependentSceneInvalidationState {
  sceneId: string
  requiredRefIds: string[]
  staleUpstream: boolean
  staleReferenceIds: string[]
  approvedMaterialPreserved: boolean
  lastFlaggedAt: string | null
  reason: string | null
}

export interface VisualDependencyGraphState {
  projectId: string
  runId: string
  schemaVersion: '1.0.0'
  nodes: Record<string, VisualReferenceDependencyNode>
  scenes: Record<string, DependentSceneInvalidationState>
  updatedAt: string
}

/**
 * Determina se um nó do grafo é uma referência visual gerável indispensável que bloqueia
 * o avanço da P06 para o planejamento do Storyboard (P07).
 * - Identidades permanentes já registradas (`permanent_*`) NÃO bloqueiam.
 * - Referências opcionais sob demanda (`referenceTier === 'optional'`) e reservadas ao Editor
 *   (`deferredToEditor === true` ou `referenceTier === 'deferred_to_editor'`) NÃO bloqueiam P07/P08.
 */
export function isRequiredInitialReferenceNode(
  node: Pick<VisualReferenceDependencyNode, 'nodeKind' | 'status' | 'referenceTier' | 'deferredToEditor'>,
): boolean {
  if (
    node.nodeKind === 'permanent_singer_identity' ||
    node.nodeKind === 'permanent_band_identity' ||
    node.status === 'permanent_registered' ||
    node.referenceTier === 'permanent_existing' ||
    node.deferredToEditor === true ||
    node.referenceTier === 'optional' ||
    node.referenceTier === 'deferred_to_editor'
  ) {
    return false
  }
  return true
}

/**
 * Determina se um nó do grafo pode ser vinculado como ingrediente de cena no Storyboard (P07):
 * - Identidades permanentes registradas são sempre utilizáveis.
 * - Referências opcionais/reservadas ao Editor que ainda estão `planned` (sem arquivo gerado)
 *   NÃO devem ser atribuídas automaticamente às cenas do Storyboard até serem geradas sob demanda.
 */
export function isReferenceNodeUsableInStoryboard(
  node: Pick<
    VisualReferenceDependencyNode,
    'nodeKind' | 'status' | 'referenceTier' | 'deferredToEditor' | 'currentVersion' | 'currentLocalPath'
  >,
): boolean {
  if (
    node.nodeKind === 'permanent_singer_identity' ||
    node.nodeKind === 'permanent_band_identity' ||
    node.status === 'permanent_registered'
  ) {
    return true
  }
  if (node.status === 'approved') {
    return true
  }
  const isNonBlockingTier =
    node.deferredToEditor === true ||
    node.referenceTier === 'optional' ||
    node.referenceTier === 'deferred_to_editor'
  if (isNonBlockingTier && (node.status === 'planned' || !node.currentLocalPath || (node.currentVersion ?? 0) < 1)) {
    return false
  }
  return node.status !== 'planned' && node.status !== 'rejected'
}

export interface DependencyValidationIssue {
  code:
    | 'CYCLE_DETECTED'
    | 'MISSING_UPSTREAM_NODE'
    | 'INDEPENDENT_SAME_ENTITY_FORBIDDEN'
    | 'INVALID_CHAIN_TOPOLOGY'
  refId: string
  message: string
}

export interface GenerationReadinessCheckResult {
  ready: boolean
  refId: string
  errorCode?:
    | 'NODE_NOT_FOUND'
    | 'PERMANENT_ASSET_NOT_GENERATABLE'
    | 'UPSTREAM_NOT_GENERATED'
    | 'UPSTREAM_NOT_APPROVED'
    | 'UPSTREAM_FILE_MISSING'
    | 'LOCKED_BY_HUMAN'
    | 'EDIT_BASE_NOT_AVAILABLE'
  message: string
  missingUpstreamRefIds: string[]
  requiredIngredientSources: ReferenceSourceProvenance[]
}

export interface GenerationReadinessOptions {
  /**
   * Edição seletiva: envia a versão atual da PRÓPRIA referência como imagem-base (ingrediente primário),
   * preservando rosto, cenário e demais características em vez de reconstruir a identidade do zero.
   */
  editExistingVersion?: boolean
  /** Quando `false`, envia apenas a base de edição (sem ingredientes ancestrais). Padrão: `true`. */
  includeUpstreamIngredients?: boolean
  /**
   * Referências JÁ APROVADAS (ex.: perspectivas irmãs do mesmo cenário) anexadas como ingredientes extras.
   * Ignora as que não estão aprovadas ou não existem em disco; nunca inclui a própria referência.
   */
  additionalApprovedRefIds?: string[]
  /**
   * Quando `true` (lote automático Etapa 4C), só libera a referência derivada se todas as dependências
   * não permanentes já estiverem aprovadas (pelo usuário no modo guiado ou pelo agente QC visual no modo autônomo).
   */
  requireApprovedUpstreams?: boolean
  /**
   * Quando `true` junto com `requireApprovedUpstreams`, aceita ancestral com `pilotQcAcceptance` válido
   * (0 defeitos críticos, hash e versão íntegros) em piloto experimental isolado — sem jamais alterar
   * `visuallyApprovedByHuman`, `lockedByHuman` ou `status = 'approved'`.
   */
  allowPilotQcAcceptedUpstreams?: boolean
}

const EXPECTED_ALLOWED_PARENTS: Record<VisualReferenceNodeKind, VisualReferenceNodeKind[]> = {
  permanent_singer_identity: [],
  singer_wardrobe: ['permanent_singer_identity'],
  singer_character_sheet: ['permanent_singer_identity', 'singer_wardrobe'],
  permanent_band_identity: [],
  // O look individual de um integrante pode derivar do look coletivo da banda aprovado nesta produção.
  musician_wardrobe: ['permanent_band_identity', 'band_ensemble'],
  band_ensemble: ['permanent_band_identity', 'musician_wardrobe'],
  primary_architecture: [],
  complementary_architecture: ['primary_architecture', 'stage_master_composition'],
  stage_master_composition: [
    'permanent_singer_identity',
    'singer_wardrobe',
    'singer_character_sheet',
    'permanent_band_identity',
    'musician_wardrobe',
    'band_ensemble',
    'primary_architecture',
    'complementary_architecture',
    'vehicle_or_prop',
  ],
  narrative_character_identity: [],
  narrative_character_wardrobe: ['narrative_character_identity'],
  vehicle_or_prop: ['vehicle_or_prop'],
}

function getAncestors(
  nodes: Record<string, VisualReferenceDependencyNode>,
  refId: string,
  visited = new Set<string>(),
): Set<string> {
  const node = nodes[refId]
  if (!node) return visited
  for (const parentId of node.upstreamRefIds) {
    if (visited.has(parentId)) continue
    visited.add(parentId)
    getAncestors(nodes, parentId, visited)
  }
  return visited
}

/**
 * Valida integridade estrutural da árvore/DAG de dependências visuais (Seção 2 da PoC-4A):
 * 1. Ausência de nós pais órfãos e ausência de ciclos (ordenação topológica).
 * 2. Respeito à hierarquia obrigatória das 5 cadeias:
 *    - Identidade permanente cantor → figurino → Character Sheet → cenas
 *    - Identidade permanente músicos → figurinos individuais → banda coletiva → cenas
 *    - Arquitetura principal → perspectivas complementares → cenas
 *    - Identidade personagens narrativos → figurinos → cenas narrativas
 *    - Veículos e objetos → cenas dependentes
 * 3. Proibição de geração independente quando dois nós representam a mesma pessoa, arquitetura ou objeto (`entityKey`).
 */
export function validateVisualDependencyGraph(
  graph: VisualDependencyGraphState,
): { valid: boolean; topologicalOrder: string[]; issues: DependencyValidationIssue[] } {
  const issues: DependencyValidationIssue[] = []
  const nodeIds = Object.keys(graph.nodes)

  // 1. Verificar existência de pais e regras de cadeia
  for (const node of Object.values(graph.nodes)) {
    for (const parentId of node.upstreamRefIds) {
      if (!graph.nodes[parentId]) {
        issues.push({
          code: 'MISSING_UPSTREAM_NODE',
          refId: node.refId,
          message: `A referência "${node.refId}" depende de "${parentId}", que não existe no grafo.`,
        })
      }
    }

    const parentNodes = node.upstreamRefIds
      .map((id) => graph.nodes[id])
      .filter((n): n is VisualReferenceDependencyNode => Boolean(n))

    if (node.nodeKind === 'singer_wardrobe') {
      if (!parentNodes.some((p) => p.nodeKind === 'permanent_singer_identity')) {
        issues.push({
          code: 'INVALID_CHAIN_TOPOLOGY',
          refId: node.refId,
          message: `Figurino do cantor ("${node.refId}") exige vínculo obrigatório com a identidade permanente do cantor.`,
        })
      }
    } else if (node.nodeKind === 'singer_character_sheet') {
      const hasPerm = parentNodes.some((p) => p.nodeKind === 'permanent_singer_identity')
      const hasWardrobe = parentNodes.some((p) => p.nodeKind === 'singer_wardrobe')
      if (!hasPerm || !hasWardrobe) {
        issues.push({
          code: 'INVALID_CHAIN_TOPOLOGY',
          refId: node.refId,
          message: `Character Sheet do cantor ("${node.refId}") exige AMBOS os pais: identidade permanente e figurino gerado.`,
        })
      }
    } else if (node.nodeKind === 'musician_wardrobe') {
      if (!parentNodes.some((p) => p.nodeKind === 'permanent_band_identity')) {
        issues.push({
          code: 'INVALID_CHAIN_TOPOLOGY',
          refId: node.refId,
          message: `Figurino individual de músico ("${node.refId}") exige identidade permanente dos músicos.`,
        })
      }
    } else if (node.nodeKind === 'band_ensemble') {
      // O look coletivo nasce da BandSheet oficial (fluxo atual) ou, em grafos antigos, dos looks individuais.
      const hasMusicians = parentNodes.some((p) => p.nodeKind === 'musician_wardrobe')
      const hasPermanentBand = parentNodes.some((p) => p.nodeKind === 'permanent_band_identity')
      if (!hasMusicians && !hasPermanentBand) {
        issues.push({
          code: 'INVALID_CHAIN_TOPOLOGY',
          refId: node.refId,
          message: `Composição coletiva da banda ("${node.refId}") exige a identidade permanente oficial da banda (BandSheet) como dependência prévia.`,
        })
      }
    } else if (node.nodeKind === 'complementary_architecture') {
      if (!parentNodes.some((p) => p.nodeKind === 'primary_architecture')) {
        issues.push({
          code: 'INVALID_CHAIN_TOPOLOGY',
          refId: node.refId,
          message: `Perspectiva arquitetônica complementar ("${node.refId}") deve derivar da arquitetura principal.`,
        })
      }
    } else if (node.nodeKind === 'stage_master_composition') {
      const hasScenario = parentNodes.some((p) => p.nodeKind === 'primary_architecture')
      const hasSinger = parentNodes.some(
        (p) =>
          p.nodeKind === 'singer_wardrobe' ||
          p.nodeKind === 'singer_character_sheet' ||
          p.nodeKind === 'permanent_singer_identity',
      )
      if (!hasScenario || !hasSinger) {
        issues.push({
          code: 'INVALID_CHAIN_TOPOLOGY',
          refId: node.refId,
          message: `Plano geral de palco ("${node.refId}") deve depender do cenário principal e do look do cantor.`,
        })
      }
    } else if (node.nodeKind === 'narrative_character_wardrobe') {
      if (!parentNodes.some((p) => p.nodeKind === 'narrative_character_identity')) {
        issues.push({
          code: 'INVALID_CHAIN_TOPOLOGY',
          refId: node.refId,
          message: `Figurino de personagem narrativo ("${node.refId}") deve derivar da identidade do personagem narrativo.`,
        })
      }
    }

    const allowedKinds = EXPECTED_ALLOWED_PARENTS[node.nodeKind]
    for (const p of parentNodes) {
      if (!allowedKinds.includes(p.nodeKind)) {
        issues.push({
          code: 'INVALID_CHAIN_TOPOLOGY',
          refId: node.refId,
          message: `Relação de dependência inválida: "${node.nodeKind}" ("${node.refId}") não pode depender diretamente de "${p.nodeKind}" ("${p.refId}").`,
        })
      }
    }
  }

  // 2. Ordenação topológica (Kahn) para detectar ciclos
  const inDegree = new Map<string, number>()
  const childrenMap = new Map<string, string[]>()
  for (const id of nodeIds) {
    inDegree.set(id, 0)
    childrenMap.set(id, [])
  }
  for (const node of Object.values(graph.nodes)) {
    for (const parentId of node.upstreamRefIds) {
      if (!graph.nodes[parentId]) continue
      inDegree.set(node.refId, (inDegree.get(node.refId) ?? 0) + 1)
      childrenMap.get(parentId)!.push(node.refId)
    }
  }

  const queue: string[] = []
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id)
  }
  const topologicalOrder: string[] = []
  while (queue.length > 0) {
    const current = queue.shift()!
    topologicalOrder.push(current)
    for (const child of childrenMap.get(current) ?? []) {
      const nextDeg = (inDegree.get(child) ?? 1) - 1
      inDegree.set(child, nextDeg)
      if (nextDeg === 0) queue.push(child)
    }
  }

  if (topologicalOrder.length !== nodeIds.length) {
    for (const [id, deg] of inDegree.entries()) {
      if (deg > 0) {
        issues.push({
          code: 'CYCLE_DETECTED',
          refId: id,
          message: `Ciclo de dependência detectado envolvendo a referência "${id}".`,
        })
      }
    }
  }

  // 3. Regra anti-fragmentação de entidade: nós com o mesmo entityKey não podem ser independentes!
  const byEntity = new Map<string, VisualReferenceDependencyNode[]>()
  for (const node of Object.values(graph.nodes)) {
    const key = node.entityKey.trim()
    if (!key) continue
    const list = byEntity.get(key) ?? []
    list.push(node)
    byEntity.set(key, list)
  }

  for (const [entityKey, group] of byEntity.entries()) {
    if (group.length <= 1) continue
    // Deve existir um único ancestral raiz para esta entidade do qual todos os demais descendem
    const rootsInGroup = group.filter((candidate) => {
      const ancestors = getAncestors(graph.nodes, candidate.refId)
      return !group.some((other) => other.refId !== candidate.refId && ancestors.has(other.refId))
    })
    if (rootsInGroup.length > 1) {
      for (const extraRoot of rootsInGroup.slice(1)) {
        issues.push({
          code: 'INDEPENDENT_SAME_ENTITY_FORBIDDEN',
          refId: extraRoot.refId,
          message: `Geração independente proibida: "${extraRoot.refId}" representa a mesma entidade ("${entityKey}") que "${rootsInGroup[0]!.refId}" sem vínculo de dependência.`,
        })
      }
    }
  }

  return {
    valid: issues.length === 0,
    topologicalOrder,
    issues,
  }
}

/**
 * Verifica se uma referência derivada pode ser gerada agora e resolve automaticamente
 * todos os arquivos de origem reais (`ingredients`), IDs, hashes SHA-256 e versões.
 */
export function checkReferenceGenerationReadiness(
  graph: VisualDependencyGraphState,
  refId: string,
  fileExistsFn: (localPath: string) => boolean = () => true,
  options: GenerationReadinessOptions = {},
): GenerationReadinessCheckResult {
  const node = graph.nodes[refId]
  if (!node) {
    return {
      ready: false,
      refId,
      errorCode: 'NODE_NOT_FOUND',
      message: `Referência "${refId}" não encontrada no motor de dependências visuais.`,
      missingUpstreamRefIds: [],
      requiredIngredientSources: [],
    }
  }

  if (
    node.nodeKind === 'permanent_singer_identity' ||
    node.nodeKind === 'permanent_band_identity'
  ) {
    return {
      ready: false,
      refId,
      errorCode: 'PERMANENT_ASSET_NOT_GENERATABLE',
      message: `"${refId}" é um ativo de identidade permanente cadastrado e não deve ser sobrescrito por geração.`,
      missingUpstreamRefIds: [],
      requiredIngredientSources: [],
    }
  }

  if (node.lockedByHuman) {
    return {
      ready: false,
      refId,
      errorCode: 'LOCKED_BY_HUMAN',
      message: `A referência "${refId}" está bloqueada (locked) pelo usuário e não pode ser regenerada sem desbloqueio explícito.`,
      missingUpstreamRefIds: [],
      requiredIngredientSources: [],
    }
  }

  const missingUpstreamRefIds: string[] = []
  const missingFiles: string[] = []
  const requiredIngredientSources: ReferenceSourceProvenance[] = []

  if (options.editExistingVersion) {
    if (
      node.currentVersion < 1 ||
      !node.currentLocalPath ||
      !node.currentSha256 ||
      node.status === 'planned' ||
      !fileExistsFn(node.currentLocalPath)
    ) {
      return {
        ready: false,
        refId,
        errorCode: 'EDIT_BASE_NOT_AVAILABLE',
        message: `Edição seletiva impossível para "${refId}": versão atual inexistente, sem hash ou ausente no disco.`,
        missingUpstreamRefIds: [],
        requiredIngredientSources: [],
      }
    }
    // A versão atual (ex.: v1) é a imagem-base soberana da edição e permanece intacta no disco e no histórico.
    requiredIngredientSources.push({
      sourceRefId: node.refId,
      sourceNodeKind: node.nodeKind,
      localPath: node.currentLocalPath,
      sha256: node.currentSha256,
      version: node.currentVersion,
      uploadRightsConsented: true,
    })
  }

  const upstreamIdsToResolve = options.includeUpstreamIngredients === false ? [] : node.upstreamRefIds

  const unapprovedUpstreamRefIds: string[] = []
  for (const parentId of upstreamIdsToResolve) {
    const parent = graph.nodes[parentId]
    if (
      !parent ||
      parent.status === 'planned' ||
      parent.status === 'rejected' ||
      parent.status === 'revision_required' ||
      !parent.currentLocalPath ||
      !parent.currentSha256
    ) {
      missingUpstreamRefIds.push(parentId)
      continue
    }
    const isPermanentParent =
      parent.nodeKind === 'permanent_singer_identity' ||
      parent.nodeKind === 'permanent_band_identity' ||
      parent.status === 'permanent_registered'
    const hasValidPilotQcAcceptance = Boolean(
      options.allowPilotQcAcceptedUpstreams &&
        parent.pilotQcAcceptance?.accepted &&
        parent.pilotQcAcceptance.criticalDefectsCount === 0 &&
        parent.pilotQcAcceptance.verifiedSha256 === parent.currentSha256 &&
        parent.pilotQcAcceptance.verifiedVersion === parent.currentVersion,
    )
    if (options.requireApprovedUpstreams && !isPermanentParent && parent.status !== 'approved' && !hasValidPilotQcAcceptance) {
      unapprovedUpstreamRefIds.push(parentId)
      continue
    }
    if (!fileExistsFn(parent.currentLocalPath)) {
      missingFiles.push(`${parentId} (${parent.currentLocalPath})`)
      continue
    }
    requiredIngredientSources.push({
      sourceRefId: parent.refId,
      sourceNodeKind: parent.nodeKind,
      localPath: parent.currentLocalPath,
      sha256: parent.currentSha256,
      version: parent.currentVersion,
      uploadRightsConsented: true,
    })
  }

  for (const extraId of options.additionalApprovedRefIds ?? []) {
    const extra = graph.nodes[extraId]
    if (
      !extra ||
      extraId === refId ||
      extra.status !== 'approved' ||
      !extra.currentLocalPath ||
      !extra.currentSha256 ||
      !fileExistsFn(extra.currentLocalPath) ||
      requiredIngredientSources.some((s) => s.sourceRefId === extraId)
    ) {
      continue
    }
    requiredIngredientSources.push({
      sourceRefId: extra.refId,
      sourceNodeKind: extra.nodeKind,
      localPath: extra.currentLocalPath,
      sha256: extra.currentSha256,
      version: extra.currentVersion,
      uploadRightsConsented: true,
    })
  }

  if (missingUpstreamRefIds.length > 0) {
    return {
      ready: false,
      refId,
      errorCode: 'UPSTREAM_NOT_GENERATED',
      message: `Geração bloqueada para "${refId}": a(s) referência(s) ancestral(is) obrigatória(s) [${missingUpstreamRefIds.join(', ')}] ainda não foram geradas.`,
      missingUpstreamRefIds,
      requiredIngredientSources: [],
    }
  }

  if (unapprovedUpstreamRefIds.length > 0) {
    return {
      ready: false,
      refId,
      errorCode: 'UPSTREAM_NOT_APPROVED',
      message: `Geração aguardando aprovação da(s) dependência(s) [${unapprovedUpstreamRefIds.join(', ')}] antes de liberar "${refId}".`,
      missingUpstreamRefIds: unapprovedUpstreamRefIds,
      requiredIngredientSources: [],
    }
  }

  if (missingFiles.length > 0) {
    return {
      ready: false,
      refId,
      errorCode: 'UPSTREAM_FILE_MISSING',
      message: `Geração bloqueada para "${refId}": arquivo(s) físico(s) de origem ausentes no disco: ${missingFiles.join(', ')}.`,
      missingUpstreamRefIds: [],
      requiredIngredientSources: [],
    }
  }

  return {
    ready: true,
    refId,
    message: `Referência "${refId}" pronta para geração com ${requiredIngredientSources.length} arquivo(s) de origem vinculado(s).`,
    missingUpstreamRefIds: [],
    requiredIngredientSources,
  }
}

/**
 * Registra uma nova versão efetivamente gerada para uma referência no grafo:
 * - Nunca aprova nem trava automaticamente em nome do usuário (`status: 'generated_pending_human_review'`, `lockedByHuman: false`).
 * - Registra arquivos de origem, IDs, hashes SHA-256, versões e dependências.
 * - Caso já existissem referências filhas geradas ou cenas dependentes, propaga sinalização
 *   NÃO-DESTRUTIVA (`staleUpstream = true`) sem sobrescrever materiais existentes ou aprovados!
 */
export function recordGeneratedReferenceInGraph(
  graph: VisualDependencyGraphState,
  input: {
    refId: string
    localPath: string
    relativePath?: string | null
    sha256: string
    fileSize: number
    mimeType: string
    flowImageMetaId?: string | null
    externalJobId?: string | null
    flowProjectId?: string | null
    modelUsed?: string | null
    promptUsed: string
    creditsUsed?: number | null
    sourceOrigins: ReferenceSourceProvenance[]
    generatedAt?: string
  },
): {
  nextGraph: VisualDependencyGraphState
  updatedNode: VisualReferenceDependencyNode
  flaggedDownstreamRefIds: string[]
  flaggedDependentSceneIds: string[]
} {
  const existing = graph.nodes[input.refId]
  if (!existing) {
    throw new Error(`Referência "${input.refId}" não registrada no grafo de dependências.`)
  }
  if (existing.lockedByHuman) {
    throw new Error(
      `Referência "${input.refId}" está bloqueada (locked) pelo usuário; proibido sobrescrever automaticamente.`,
    )
  }

  const now = input.generatedAt ?? new Date().toISOString()
  const hadPriorGeneratedVersion = existing.currentVersion >= 1 && Boolean(existing.currentSha256)
  const previousVersion = existing.currentVersion
  const nextVersion = existing.currentVersion + 1

  const versionEntry: GeneratedReferenceVersionEntry = {
    version: nextVersion,
    localPath: input.localPath,
    relativePath: input.relativePath ?? null,
    sha256: input.sha256,
    fileSize: input.fileSize,
    mimeType: input.mimeType,
    flowImageMetaId: input.flowImageMetaId ?? null,
    externalJobId: input.externalJobId ?? null,
    flowProjectId: input.flowProjectId ?? null,
    modelUsed: input.modelUsed ?? null,
    promptUsed: input.promptUsed,
    creditsUsed: input.creditsUsed ?? null,
    sourceOrigins: input.sourceOrigins,
    generatedAt: now,
  }

  const nextNodes: Record<string, VisualReferenceDependencyNode> = { ...graph.nodes }
  const nextScenes: Record<string, DependentSceneInvalidationState> = { ...graph.scenes }

  // IMPORTANTE: se a referência tinha uma versão anterior aprovada, NÃO sobrescreve automaticamente a aprovação anterior sem revisão;
  // mas como lockedByHuman é false aqui, a nova geração entra em generated_pending_human_review preservando todo o versionHistory intacto!
  const updatedNode: VisualReferenceDependencyNode = {
    ...existing,
    status: 'generated_pending_human_review',
    visuallyApprovedByHuman: false,
    lockedByHuman: false,
    autoApprovedByVisualQc: false,
    lockedForProduction: false,
    approvalSource: null,
    currentVersion: nextVersion,
    currentLocalPath: input.localPath,
    currentRelativePath: input.relativePath ?? null,
    currentSha256: input.sha256,
    currentFileSize: input.fileSize,
    currentMimeType: input.mimeType,
    flowImageMetaId: input.flowImageMetaId ?? existing.flowImageMetaId,
    lastModelUsed: input.modelUsed ?? existing.lastModelUsed ?? null,
    externalJobId: input.externalJobId ?? null,
    sourceOrigins: input.sourceOrigins,
    versionHistory: [...existing.versionHistory, versionEntry],
    staleUpstream: false,
    staleNotices: [],
    updatedAt: now,
  }
  nextNodes[input.refId] = updatedNode

  const flaggedDownstreamRefIds: string[] = []
  const flaggedSceneSet = new Set<string>()

  // Propaga sinalização para descendentes quando uma referência existente é atualizada (v1 -> v2+)
  // ou quando cenas dependentes já estavam vinculadas a uma versão anterior
  if (hadPriorGeneratedVersion) {
    const bfsQueue = [...updatedNode.dependentRefIds]
    const visited = new Set<string>()
    while (bfsQueue.length > 0) {
      const childId = bfsQueue.shift()!
      if (visited.has(childId)) continue
      visited.add(childId)
      const child = nextNodes[childId]
      if (!child) continue

      if (child.currentVersion >= 1) {
        flaggedDownstreamRefIds.push(childId)
        const boundOrigin = child.sourceOrigins.find((s) => s.sourceRefId === input.refId)
        const notice: StaleUpstreamNotice = {
          upstreamRefId: input.refId,
          previousBoundVersion: boundOrigin?.version ?? previousVersion,
          latestUpstreamVersion: nextVersion,
          latestUpstreamSha256: input.sha256,
          flaggedAt: now,
          reason: `Referência ancestral "${input.refId}" foi atualizada da v${previousVersion} para v${nextVersion} (hash ${input.sha256.slice(0, 12)}). Material existente preservado sem sobrescrita automática.`,
        }
        // Preserva integralmente currentLocalPath, status='approved' e lockedByHuman da filha!
        nextNodes[childId] = {
          ...child,
          staleUpstream: true,
          staleNotices: [...child.staleNotices, notice],
          updatedAt: now,
        }
      }

      for (const scId of child.dependentSceneIds) {
        flaggedSceneSet.add(scId)
      }
      for (const grandChild of child.dependentRefIds) {
        bfsQueue.push(grandChild)
      }
    }

    for (const scId of updatedNode.dependentSceneIds) {
      flaggedSceneSet.add(scId)
    }

    for (const scId of flaggedSceneSet) {
      const sc = nextScenes[scId]
      if (!sc) continue
      const mergedStale = [...new Set([...sc.staleReferenceIds, input.refId])]
      nextScenes[scId] = {
        ...sc,
        staleUpstream: true,
        staleReferenceIds: mergedStale,
        approvedMaterialPreserved: true,
        lastFlaggedAt: now,
        reason: `Referência "${input.refId}" atualizada para v${nextVersion}; cena sinalizada para revisão sem sobrescrever materiais aprovados.`,
      }
    }
  }

  return {
    nextGraph: {
      ...graph,
      nodes: nextNodes,
      scenes: nextScenes,
      updatedAt: now,
    },
    updatedNode,
    flaggedDownstreamRefIds,
    flaggedDependentSceneIds: [...flaggedSceneSet].sort(),
  }
}

/**
 * Sinaliza de forma NÃO-DESTRUTIVA que uma referência (ex.: figurino `ref-01-cantor` para ajuste de mangas/tatuagens)
 * requer atualização antes de prosseguir, preservando intacta a versão anterior (`versionHistory` + `currentLocalPath`)
 * e marcando referências derivadas (`ref-02-cantor-character-sheet`) e cenas dependentes (`V03`, etc.) como `staleUpstream = true`.
 */
export function flagReferenceForRevisionInGraph(
  graph: VisualDependencyGraphState,
  input: {
    refId: string
    reason: string
    nowIso?: string
  },
): {
  nextGraph: VisualDependencyGraphState
  updatedNode: VisualReferenceDependencyNode
  flaggedDownstreamRefIds: string[]
  flaggedDependentSceneIds: string[]
} {
  const target = graph.nodes[input.refId]
  if (!target) {
    throw new Error(`Referência "${input.refId}" não encontrada no grafo de dependências.`)
  }
  const now = input.nowIso ?? new Date().toISOString()
  const nextNodes: Record<string, VisualReferenceDependencyNode> = { ...graph.nodes }
  const nextScenes: Record<string, DependentSceneInvalidationState> = { ...graph.scenes }

  nextNodes[input.refId] = {
    ...target,
    status: 'revision_required',
    visuallyApprovedByHuman: false,
    lockedByHuman: false,
    autoApprovedByVisualQc: false,
    lockedForProduction: false,
    approvalSource: null,
    updatedAt: now,
  }

  const flaggedDownstreamRefIds: string[] = []
  const flaggedSceneSet = new Set<string>(target.dependentSceneIds)
  const bfsQueue = [...target.dependentRefIds]
  const visited = new Set<string>()

  while (bfsQueue.length > 0) {
    const childId = bfsQueue.shift()!
    if (visited.has(childId)) continue
    visited.add(childId)
    const child = nextNodes[childId]
    if (!child) continue

    flaggedDownstreamRefIds.push(childId)
    const notice: StaleUpstreamNotice = {
      upstreamRefId: input.refId,
      previousBoundVersion: target.currentVersion,
      latestUpstreamVersion: target.currentVersion,
      latestUpstreamSha256: target.currentSha256 ?? '',
      flaggedAt: now,
      reason: `Referência ancestral "${input.refId}" sinalizada para atualização (${input.reason}). "${childId}" depende da nova versão atualizada; versão anterior preservada em disco.`,
    }
    nextNodes[childId] = {
      ...child,
      staleUpstream: true,
      staleNotices: [...child.staleNotices, notice],
      updatedAt: now,
    }

    for (const scId of child.dependentSceneIds) {
      flaggedSceneSet.add(scId)
    }
    for (const grandChild of child.dependentRefIds) {
      bfsQueue.push(grandChild)
    }
  }

  for (const scId of flaggedSceneSet) {
    const sc = nextScenes[scId]
    if (!sc) continue
    const mergedStale = [...new Set([...sc.staleReferenceIds, input.refId])]
    nextScenes[scId] = {
      ...sc,
      staleUpstream: true,
      staleReferenceIds: mergedStale,
      approvedMaterialPreserved: true,
      lastFlaggedAt: now,
      reason: `Cena aguarda atualização e aprovação humana da referência ancestral "${input.refId}": ${input.reason}`,
    }
  }

  return {
    nextGraph: {
      ...graph,
      nodes: nextNodes,
      scenes: nextScenes,
      updatedAt: now,
    },
    updatedNode: nextNodes[input.refId]!,
    flaggedDownstreamRefIds,
    flaggedDependentSceneIds: [...flaggedSceneSet].sort(),
  }
}

/**
 * Registra a APROVAÇÃO VISUAL HUMANA EXPLÍCITA e o travamento (`locked`) de uma referência gerada,
 * transformando-a em âncora imutável (versão, hash, caminho e linhagem preservados byte a byte).
 * Nunca é chamada automaticamente pela IA: exige `humanAuthorizationNote` fornecido pelo usuário.
 */
export function approveAndLockReferenceInGraph(
  graph: VisualDependencyGraphState,
  input: {
    refId: string
    humanAuthorizationNote: string
    /** Hash SHA-256 real do arquivo em disco, calculado pelo chamador, que deve coincidir com o registrado. */
    diskSha256: string
    approvalMode?: 'approved' | 'approved_with_aesthetic_caveats'
    aestheticCaveats?: string[]
    visualBibleSyncedVersion?: number | null
    /** Permite override humano explícito quando há divergência não-estética já inspecionada (nunca via ressalva estética). */
    allowRevisionOverride?: boolean
    nowIso?: string
  },
): { nextGraph: VisualDependencyGraphState; updatedNode: VisualReferenceDependencyNode } {
  const node = graph.nodes[input.refId]
  if (!node) {
    throw new Error(`Referência "${input.refId}" não encontrada no grafo de dependências.`)
  }
  if (input.humanAuthorizationNote.trim().length < 5) {
    throw new Error('HUMAN_AUTHORIZATION_REQUIRED: aprovação visual exige nota de autorização humana explícita.')
  }
  if (
    node.nodeKind === 'permanent_singer_identity' ||
    node.nodeKind === 'permanent_band_identity'
  ) {
    throw new Error(`"${input.refId}" é identidade permanente já registrada e travada.`)
  }
  if (!node.currentLocalPath || !node.currentSha256 || node.currentVersion < 1) {
    throw new Error(`REFERENCE_NOT_GENERATED: "${input.refId}" ainda não possui arquivo gerado para aprovar.`)
  }
  if (node.staleUpstream) {
    throw new Error(
      `REFERENCE_STALE_OR_REVISION_REQUIRED: "${input.refId}" possui dependência ancestral atualizada e precisa ser revisada.`,
    )
  }

  const approvalMode = input.approvalMode ?? 'approved'
  const defectAudit = inspectReferenceCriticalDefects(node.latestVisualQc)

  // Guardrail obrigatório (Seção 7): ressalvas estéticas JAMAIS podem mascarar defeitos críticos!
  if (approvalMode === 'approved_with_aesthetic_caveats' && defectAudit.hasCriticalDefects) {
    throw new Error(
      `CRITICAL_DEFECTS_CANNOT_BE_MASKED_AS_AESTHETIC_CAVEAT: "${input.refId}" possui defeito(s) crítico(s) (${defectAudit.criticalReasons.slice(0, 2).join(' | ')}) e NÃO pode ser aprovada com ressalvas estéticas. Solicite correção localizada ou regeneração.`,
    )
  }

  if (node.status === 'revision_required' || node.status === 'rejected') {
    const canApproveAestheticOnly =
      !defectAudit.hasCriticalDefects &&
      (approvalMode === 'approved_with_aesthetic_caveats' || input.allowRevisionOverride === true)
    const canApproveExplicitHumanOverride =
      approvalMode === 'approved' &&
      input.allowRevisionOverride === true &&
      input.humanAuthorizationNote.trim().length >= 10
    if (!canApproveAestheticOnly && !canApproveExplicitHumanOverride) {
      throw new Error(
        `REFERENCE_STALE_OR_REVISION_REQUIRED: "${input.refId}" está sinalizada para revisão e não pode ser aprovada sem resolver seus defeitos ou registrar decisão humana explícita (mínimo 10 caracteres).`,
      )
    }
  }

  if (input.diskSha256 !== node.currentSha256) {
    throw new Error(
      `REFERENCE_HASH_MISMATCH: hash em disco (${input.diskSha256.slice(0, 12)}) difere do registrado (${node.currentSha256.slice(0, 12)}).`,
    )
  }
  const now = input.nowIso ?? new Date().toISOString()
  const mergedCaveats =
    approvalMode === 'approved_with_aesthetic_caveats'
      ? [...new Set([...(input.aestheticCaveats ?? []), ...defectAudit.aestheticCaveats].map((s) => s.trim()).filter(Boolean))]
      : []
  const updatedNode: VisualReferenceDependencyNode = {
    ...node,
    status: 'approved',
    visuallyApprovedByHuman: true,
    lockedByHuman: true,
    lockedForProduction: true,
    approvalSource: 'human',
    humanApprovalMode: approvalMode,
    approvedAestheticCaveats: mergedCaveats,
    visualBibleSyncedVersion:
      input.visualBibleSyncedVersion !== undefined
        ? input.visualBibleSyncedVersion
        : (node.visualBibleSyncedVersion ?? null),
    authoritativeVisualTruth: true,
    updatedAt: now,
  }
  return {
    nextGraph: {
      ...graph,
      nodes: { ...graph.nodes, [input.refId]: updatedNode },
      updatedAt: now,
    },
    updatedNode,
  }
}

/**
 * Recupera de forma NÃO destrutiva uma versão anterior preservada em `node.versionHistory`
 * (ex.: voltar de v2 para v1), mantendo todas as versões no histórico, removendo travas
 * anteriores e exigindo nova aprovação visual humana antes de liberar dependentes.
 */
export function restoreReferenceVersionInGraph(
  graph: VisualDependencyGraphState,
  input: {
    refId: string
    targetVersion: number
    diskSha256: string
    reason?: string
    nowIso?: string
  },
): {
  nextGraph: VisualDependencyGraphState
  updatedNode: VisualReferenceDependencyNode
  flaggedDownstreamRefIds: string[]
} {
  const node = graph.nodes[input.refId]
  if (!node) {
    throw new Error(`Referência "${input.refId}" não encontrada no grafo de dependências.`)
  }
  if (
    node.nodeKind === 'permanent_singer_identity' ||
    node.nodeKind === 'permanent_band_identity'
  ) {
    throw new Error(`"${input.refId}" é identidade permanente oficial e não suporta restauração de versão.`)
  }
  const targetEntry = node.versionHistory.find((v) => v.version === input.targetVersion)
  if (!targetEntry) {
    throw new Error(`VERSION_NOT_FOUND: versão v${input.targetVersion} não encontrada no histórico de "${input.refId}".`)
  }
  if (targetEntry.sha256 && input.diskSha256 !== targetEntry.sha256) {
    throw new Error(
      `REFERENCE_HASH_MISMATCH: hash em disco (${input.diskSha256.slice(0, 12)}) difere da v${input.targetVersion} (${targetEntry.sha256.slice(0, 12)}).`,
    )
  }

  const now = input.nowIso ?? new Date().toISOString()
  const matchingQc =
    [...(node.qcHistory ?? [])]
      .reverse()
      .find((q) => q.inspectedVersion === targetEntry.version && q.inspectedSha256 === targetEntry.sha256) ?? null

  const updatedNode: VisualReferenceDependencyNode = {
    ...node,
    status: 'generated_pending_human_review',
    visuallyApprovedByHuman: false,
    lockedByHuman: false,
    lockedForProduction: false,
    autoApprovedByVisualQc: false,
    approvalSource: null,
    humanApprovalMode: null,
    approvedAestheticCaveats: [],
    authoritativeVisualTruth: false,
    currentVersion: targetEntry.version,
    currentLocalPath: targetEntry.localPath,
    currentRelativePath: targetEntry.relativePath,
    currentSha256: targetEntry.sha256,
    currentFileSize: targetEntry.fileSize,
    currentMimeType: targetEntry.mimeType,
    flowImageMetaId: targetEntry.flowImageMetaId,
    externalJobId: targetEntry.externalJobId,
    lastModelUsed: targetEntry.modelUsed,
    sourceOrigins: [...targetEntry.sourceOrigins],
    latestVisualQc: matchingQc,
    updatedAt: now,
  }

  const nextNodes: Record<string, VisualReferenceDependencyNode> = {
    ...graph.nodes,
    [input.refId]: updatedNode,
  }
  const flaggedDownstreamRefIds: string[] = []
  for (const depId of node.dependentRefIds) {
    const dep = nextNodes[depId]
    if (!dep || dep.currentVersion < 1) continue
    nextNodes[depId] = {
      ...dep,
      staleUpstream: true,
      staleNotices: [
        ...dep.staleNotices,
        {
          upstreamRefId: input.refId,
          previousBoundVersion: node.currentVersion,
          latestUpstreamVersion: targetEntry.version,
          latestUpstreamSha256: targetEntry.sha256,
          flaggedAt: now,
          reason:
            input.reason?.trim() ||
            `Ancestral "${input.refId}" restaurado para a versão v${targetEntry.version}.`,
        },
      ],
      updatedAt: now,
    }
    flaggedDownstreamRefIds.push(depId)
  }

  return {
    nextGraph: {
      ...graph,
      nodes: nextNodes,
      updatedAt: now,
    },
    updatedNode,
    flaggedDownstreamRefIds,
  }
}

/**
 * Registra modalidade explícita e restrita de uso experimental (`pilot_qc_accepted`, Seção 2.1):
 * - NUNCA modifica `visuallyApprovedByHuman`, `lockedByHuman` ou `status = 'approved'`.
 * - Exige QC registrado, linhagem válida, hash íntegro em disco, autorização ativa e 0 defeitos críticos.
 * - Desligada por padrão em projetos normais e proíbe rotular exportações como produção final aprovada.
 */
export function recordPilotQcAcceptanceInGraph(
  graph: VisualDependencyGraphState,
  input: {
    refId: string
    authorizationId: string
    qcReportPath: string
    diskSha256: string
    criticalDefectsCount: number
    notes: string
    nowIso?: string
  },
): { nextGraph: VisualDependencyGraphState; updatedNode: VisualReferenceDependencyNode } {
  const node = graph.nodes[input.refId]
  if (!node) {
    throw new Error(`Referência "${input.refId}" não encontrada no grafo de dependências.`)
  }
  if (input.criticalDefectsCount > 0) {
    throw new Error(
      `PILOT_QC_CRITICAL_DEFECTS: "${input.refId}" possui ${input.criticalDefectsCount} defeito(s) crítico(s) e não pode receber aceite experimental.`,
    )
  }
  if (!input.authorizationId.trim() || !input.qcReportPath.trim()) {
    throw new Error('PILOT_QC_METADATA_REQUIRED: authorizationId e qcReportPath são obrigatórios.')
  }
  if (!node.currentLocalPath || !node.currentSha256 || node.currentVersion < 1) {
    throw new Error(`REFERENCE_NOT_GENERATED: "${input.refId}" ainda não possui arquivo gerado.`)
  }
  if (node.status === 'revision_required' || node.status === 'rejected' || node.staleUpstream) {
    throw new Error(`REFERENCE_STALE_OR_REVISION_REQUIRED: "${input.refId}" exige revisão antes de uso derivado.`)
  }
  if (input.diskSha256 !== node.currentSha256) {
    throw new Error(
      `REFERENCE_HASH_MISMATCH: hash em disco (${input.diskSha256.slice(0, 12)}) difere do registrado (${node.currentSha256.slice(0, 12)}).`,
    )
  }
  if (node.upstreamRefIds.length > 0 && node.sourceOrigins.length === 0) {
    throw new Error(`REFERENCE_LINEAGE_MISSING: "${input.refId}" não possui linhagem (sourceOrigins) registrada.`)
  }
  const now = input.nowIso ?? new Date().toISOString()
  const updatedNode: VisualReferenceDependencyNode = {
    ...node,
    // Preserva rigorosamente a governança humana: NÃO altera visuallyApprovedByHuman, lockedByHuman ou status!
    pilotQcAcceptance: {
      accepted: true,
      mode: 'pilot_qc_accepted',
      acceptedAt: now,
      authorizationId: input.authorizationId.trim(),
      qcReportPath: input.qcReportPath.trim(),
      verifiedSha256: input.diskSha256,
      verifiedVersion: node.currentVersion,
      criticalDefectsCount: 0,
      notes: input.notes.trim(),
    },
    updatedAt: now,
  }
  return {
    nextGraph: {
      ...graph,
      nodes: { ...graph.nodes, [input.refId]: updatedNode },
      updatedAt: now,
    },
    updatedNode,
  }
}

/**
 * Verifica se um nó de referência está efetivamente aprovado para liberar dependentes
 * (seja prancha permanente, aprovação humana explícita ou aprovação automática pelo QC Visual IA).
 */
export function isReferenceApprovedForProduction(node: VisualReferenceDependencyNode | null | undefined): boolean {
  if (!node) return false
  if (
    node.nodeKind === 'permanent_singer_identity' ||
    node.nodeKind === 'permanent_band_identity' ||
    node.status === 'permanent_registered'
  ) {
    return Boolean(node.currentLocalPath)
  }
  return (
    node.status === 'approved' &&
    Boolean(node.currentLocalPath) &&
    (node.visuallyApprovedByHuman || Boolean(node.autoApprovedByVisualQc))
  )
}

/**
 * Verifica se a versão atual está travada para a produção (por aprovação humana OU por aprovação autônoma da IA).
 */
export function isReferenceLockedForProduction(node: VisualReferenceDependencyNode | null | undefined): boolean {
  if (!node) return false
  return Boolean(
    node.lockedByHuman ||
      node.lockedForProduction ||
      (node.status === 'approved' && node.autoApprovedByVisualQc),
  )
}

/**
 * Registra o veredito real do Agente de Controle de Qualidade Visual Multimodal (Etapa 4C):
 * - Em modo autônomo com `decision === 'approved'`, promove automaticamente o nó para `status: 'approved'`,
 *   trava a versão para a produção (`lockedForProduction: true`) e registra `autoApprovedByVisualQc: true`
 *   e `approvalSource: 'autonomous_ai_qc'` — SEM marcar falsamente como aprovação humana (`visuallyApprovedByHuman: false`,
 *   `lockedByHuman: false`) — liberando imediatamente todas as referências e cenas dependentes sem clique humano.
 * - Preserva integralmente uma aprovação humana pré-existente (`visuallyApprovedByHuman && lockedByHuman`) caso
 *   o usuário tenha aprovado manualmente enquanto o QC estava em execução.
 * - Em caso de reprovação (`decision === 'rejected'`), marca `status: 'revision_required'`, libera a trava de produção,
 *   registra os motivos exatos em `latestVisualQc` / `qcHistory` e aplica o `correctedPrompt` antes de retentar.
 */
export function recordVisualQcEvaluationInGraph(
  graph: VisualDependencyGraphState,
  input: {
    refId: string
    report: ReferenceVisualQcReport
    applyAutonomousApproval: boolean
    correctedPrompt?: string | null
    nowIso?: string
  },
): { nextGraph: VisualDependencyGraphState; updatedNode: VisualReferenceDependencyNode } {
  const node = graph.nodes[input.refId]
  if (!node) {
    throw new Error(`Referência "${input.refId}" não encontrada no grafo de dependências.`)
  }
  const now = input.nowIso ?? input.report.inspectedAt ?? new Date().toISOString()
  const nextHistory = [...(node.qcHistory ?? []), input.report]

  // Se o usuário já aprovou e travou manualmente este nó, preservar integralmente a decisão humana e apenas anexar auditoria QC
  const alreadyLockedByHuman = Boolean(node.visuallyApprovedByHuman && node.lockedByHuman && node.status === 'approved')
  if (alreadyLockedByHuman) {
    const preservedNode: VisualReferenceDependencyNode = {
      ...node,
      lockedForProduction: true,
      approvalSource: 'human',
      latestVisualQc: input.report,
      qcHistory: nextHistory,
      updatedAt: now,
    }
    return {
      nextGraph: {
        ...graph,
        nodes: { ...graph.nodes, [input.refId]: preservedNode },
        updatedAt: now,
      },
      updatedNode: preservedNode,
    }
  }

  let nextStatus: VisualReferenceLifecycleStatus = node.status
  let nextAutoApproved = Boolean(node.autoApprovedByVisualQc)
  let nextLockedForProduction = Boolean(node.lockedForProduction)
  let nextApprovalSource: VisualReferenceDependencyNode['approvalSource'] = node.approvalSource ?? null
  let nextPlannedPrompt = node.plannedPrompt ?? null

  if (input.report.decision === 'approved') {
    if (input.applyAutonomousApproval) {
      nextStatus = 'approved'
      nextAutoApproved = true
      nextLockedForProduction = true
      nextApprovalSource = 'autonomous_ai_qc'
    }
  } else {
    nextStatus = 'revision_required'
    nextAutoApproved = false
    nextLockedForProduction = false
    nextApprovalSource = null
    if (input.correctedPrompt && input.correctedPrompt.trim().length >= 30) {
      nextPlannedPrompt = input.correctedPrompt.trim()
    }
  }

  const updatedNode: VisualReferenceDependencyNode = {
    ...node,
    status: nextStatus,
    visuallyApprovedByHuman: false,
    lockedByHuman: false,
    autoApprovedByVisualQc: nextAutoApproved,
    lockedForProduction: nextLockedForProduction,
    approvalSource: nextApprovalSource,
    latestVisualQc: input.report,
    qcHistory: nextHistory,
    plannedPrompt: nextPlannedPrompt,
    updatedAt: now,
  }

  return {
    nextGraph: {
      ...graph,
      nodes: { ...graph.nodes, [input.refId]: updatedNode },
      updatedAt: now,
    },
    updatedNode,
  }
}

export interface BoundSceneReferenceToken {
  refId: string
  bracketTag: string
  nodeKind: VisualReferenceNodeKind
  localPath: string
  sha256: string
  /**
   * Hash SHA-256 da versão APROVADA registrada no grafo (apenas quando o nó possui `currentSha256`).
   * Permite ao despachante revalidar a integridade em disco antes do envio; ausente em tokens de
   * identidade permanente que não registram hash no nó.
   */
  currentSha256ForComparison?: string
  version: number
  visuallyApprovedByHuman: boolean
  approvedByAutonomousAiQc?: boolean
  pilotQcAcceptedOnly?: boolean
}

export interface SceneGenerationReadinessResult {
  ready: boolean
  sceneId: string
  errorCode?:
    | 'SCENE_NOT_FOUND'
    | 'UPSTREAM_REFERENCE_STALE_OR_REVISION_REQUIRED'
    | 'REFERENCE_NOT_GENERATED'
    | 'REFERENCE_AWAITING_HUMAN_VISUAL_APPROVAL'
    | 'REFERENCE_FILE_MISSING'
  message: string
  unapprovedOrMissingRefIds: string[]
  excludedIrrelevantRefIds: string[]
  boundReferences: BoundSceneReferenceToken[]
  /** `true` quando ao menos uma referência foi aceita via modalidade experimental `pilot_qc_accepted` (proíbe rotular como produção final). */
  usesExperimentalPilotReferences?: boolean
}

/**
 * Verifica a prontidão de uma cena específica (ex.: `V03` na PoC-4B):
 * - Não obriga o carregamento de referências irrelevantes à cena (carrega apenas `pertinentRefIds` ou as referências da cena).
 * - Inclui `ref-02-cantor-character-sheet` apenas quando tecnicamente pertinente (`includeCharacterSheetWhenPertinent`).
 * - Exige que todas as referências efetivamente vinculadas estejam geradas, íntegras em disco,
 *   sem `staleUpstream`/`revision_required` e com aprovação visual humana (`visuallyApprovedByHuman = true`),
 *   OU (estritamente quando `pilotQcDelegation.enabled = true` em workspace isolado sob autorização piloto ativa)
 *   aceite experimental `pilot_qc_accepted` com 0 defeitos críticos e SHA-256 conferido.
 */
export function checkSceneGenerationReadiness(
  graph: VisualDependencyGraphState,
  input: {
    sceneId: string
    pertinentRefIds?: string[]
    includeCharacterSheetWhenPertinent?: boolean
    fileExistsFn?: (localPath: string) => boolean
    pilotQcDelegation?: {
      enabled: boolean
      authorizationId: string
      isolatedWorkspaceVerified: boolean
    }
  },
): SceneGenerationReadinessResult {
  const sceneState = graph.scenes[input.sceneId]
  if (!sceneState) {
    return {
      ready: false,
      sceneId: input.sceneId,
      errorCode: 'SCENE_NOT_FOUND',
      message: `Cena "${input.sceneId}" não encontrada no grafo de dependências visuais.`,
      unapprovedOrMissingRefIds: [],
      excludedIrrelevantRefIds: [],
      boundReferences: [],
    }
  }

  const fileExists = input.fileExistsFn ?? (() => true)
  const includeSheet = input.includeCharacterSheetWhenPertinent ?? true
  const pilotAllowed = Boolean(
    input.pilotQcDelegation?.enabled &&
      input.pilotQcDelegation?.isolatedWorkspaceVerified &&
      input.pilotQcDelegation?.authorizationId?.trim(),
  )

  const candidateIds = (input.pertinentRefIds ?? sceneState.requiredRefIds).filter((refId) => {
    if (refId === 'ref-02-cantor-character-sheet' && !includeSheet) {
      return false
    }
    return true
  })
  const selectedSet = new Set(candidateIds)
  const excludedIrrelevantRefIds = Object.keys(graph.nodes).filter(
    (id) =>
      !selectedSet.has(id) &&
      graph.nodes[id]!.nodeKind !== 'permanent_singer_identity' &&
      graph.nodes[id]!.nodeKind !== 'permanent_band_identity',
  )

  const staleOrRevision: string[] = []
  const notGenerated: string[] = []
  const missingFiles: string[] = []
  const awaitingApproval: string[] = []
  const boundReferences: BoundSceneReferenceToken[] = []
  let usesExperimentalPilotReferences = false

  for (const refId of candidateIds) {
    const node = graph.nodes[refId]
    if (!node || !node.currentLocalPath || !node.currentSha256 || node.status === 'planned') {
      notGenerated.push(refId)
      continue
    }
    if (node.status === 'revision_required' || node.status === 'rejected' || node.staleUpstream) {
      staleOrRevision.push(refId)
      continue
    }
    if (!fileExists(node.currentLocalPath)) {
      missingFiles.push(refId)
      continue
    }
    const isPermanentNode =
      node.nodeKind === 'permanent_singer_identity' ||
      node.nodeKind === 'permanent_band_identity' ||
      node.status === 'permanent_registered'
    const humanOk = (node.visuallyApprovedByHuman && node.status === 'approved') || isPermanentNode
    const autonomousAiOk = !humanOk && node.status === 'approved' && Boolean(node.autoApprovedByVisualQc)
    const pilotQcOk =
      !humanOk &&
      !autonomousAiOk &&
      pilotAllowed &&
      Boolean(node.pilotQcAcceptance?.accepted) &&
      node.pilotQcAcceptance?.criticalDefectsCount === 0 &&
      node.pilotQcAcceptance?.verifiedSha256 === node.currentSha256 &&
      node.pilotQcAcceptance?.verifiedVersion === node.currentVersion &&
      node.pilotQcAcceptance?.authorizationId === input.pilotQcDelegation?.authorizationId?.trim()

    if (!humanOk && !autonomousAiOk && !pilotQcOk) {
      awaitingApproval.push(refId)
    }
    if (pilotQcOk) {
      usesExperimentalPilotReferences = true
    }
    boundReferences.push({
      refId: node.refId,
      bracketTag: node.bracketTag ?? `[${node.refId}]`,
      nodeKind: node.nodeKind,
      localPath: node.currentLocalPath,
      sha256: node.currentSha256,
      ...(node.currentSha256 ? { currentSha256ForComparison: node.currentSha256 } : {}),
      version: node.currentVersion,
      visuallyApprovedByHuman: node.visuallyApprovedByHuman,
      ...(autonomousAiOk ? { approvedByAutonomousAiQc: true } : {}),
      ...(pilotQcOk ? { pilotQcAcceptedOnly: true } : {}),
    })
  }

  if (staleOrRevision.length > 0 || (sceneState.staleUpstream && !pilotAllowed)) {
    const combined = [...new Set([...staleOrRevision, ...sceneState.staleReferenceIds])]
    return {
      ready: false,
      sceneId: input.sceneId,
      errorCode: 'UPSTREAM_REFERENCE_STALE_OR_REVISION_REQUIRED',
      message: `Cena "${input.sceneId}" bloqueada: referência(s) [${combined.join(', ')}] sinalizadas para revisão ou dependentes de figurino atualizado.`,
      unapprovedOrMissingRefIds: combined,
      excludedIrrelevantRefIds,
      boundReferences,
    }
  }

  if (notGenerated.length > 0) {
    return {
      ready: false,
      sceneId: input.sceneId,
      errorCode: 'REFERENCE_NOT_GENERATED',
      message: `Cena "${input.sceneId}" bloqueada: referência(s) [${notGenerated.join(', ')}] ainda não foram geradas.`,
      unapprovedOrMissingRefIds: notGenerated,
      excludedIrrelevantRefIds,
      boundReferences: [],
    }
  }

  if (missingFiles.length > 0) {
    return {
      ready: false,
      sceneId: input.sceneId,
      errorCode: 'REFERENCE_FILE_MISSING',
      message: `Cena "${input.sceneId}" bloqueada: arquivo(s) físico(s) ausentes para [${missingFiles.join(', ')}].`,
      unapprovedOrMissingRefIds: missingFiles,
      excludedIrrelevantRefIds,
      boundReferences: [],
    }
  }

  if (awaitingApproval.length > 0) {
    return {
      ready: false,
      sceneId: input.sceneId,
      errorCode: 'REFERENCE_AWAITING_HUMAN_VISUAL_APPROVAL',
      message: `Cena "${input.sceneId}" pronta tecnicamente, porém bloqueada aguardando aprovação visual humana explícita de [${awaitingApproval.join(', ')}].`,
      unapprovedOrMissingRefIds: awaitingApproval,
      excludedIrrelevantRefIds,
      boundReferences,
    }
  }

  return {
    ready: true,
    sceneId: input.sceneId,
    message: usesExperimentalPilotReferences
      ? `Cena "${input.sceneId}" pronta em modalidade experimental (pilot_qc_accepted, pendente de aprovação humana final) com ${boundReferences.length} referência(s) vinculada(s).`
      : `Cena "${input.sceneId}" pronta com ${boundReferences.length} referência(s) aprovada(s) vinculada(s) e ${excludedIrrelevantRefIds.length} referência(s) irrelevantes não carregadas.`,
    unapprovedOrMissingRefIds: [],
    excludedIrrelevantRefIds,
    boundReferences,
    usesExperimentalPilotReferences,
  }
}

/**
 * Constrói o grafo completo de dependências visuais para a produção "Barulho Que Ele Fez"
 * (ou qualquer projeto estruturado com referências permanentes, 18 referências derivadas e cenas).
 */
export function buildBarulhoQueEleFezDependencyGraph(input: {
  projectId: string
  runId: string
  permanentSingerAsset: { localPath: string; sha256: string; fileSize: number }
  permanentBandAsset: { localPath: string; sha256: string; fileSize: number }
  storyboardScenes: Array<{ sceneId: string; plannedReferences: string[] }>
  nowIso?: string
}): VisualDependencyGraphState {
  const now = input.nowIso ?? new Date().toISOString()

  const rawDefs: Array<{
    refId: string
    bracketTag: string | null
    label: string
    chainKind: VisualDependencyChainKind
    nodeKind: VisualReferenceNodeKind
    entityKey: string
    upstreamRefIds: string[]
    permanentFile?: { localPath: string; sha256: string; fileSize: number; mimeType: string }
  }> = [
    // 1. Cadeia do Cantor: Identidade permanente → novo figurino → Character Sheet → cenas
    {
      refId: 'perm-cantor-daniel',
      bracketTag: null,
      label: 'Identidade Permanente — Daniel de Jesus (Foto Oficial)',
      chainKind: 'singer_chain',
      nodeKind: 'permanent_singer_identity',
      entityKey: 'person:daniel_de_jesus',
      upstreamRefIds: [],
      permanentFile: {
        ...input.permanentSingerAsset,
        mimeType: 'image/jpeg',
      },
    },
    {
      refId: 'ref-01-cantor',
      bracketTag: '[cantor]',
      label: 'Daniel de Jesus — Novo Figurino Aprovado (Presença Sem Alarde)',
      chainKind: 'singer_chain',
      nodeKind: 'singer_wardrobe',
      entityKey: 'person:daniel_de_jesus',
      upstreamRefIds: ['perm-cantor-daniel'],
    },
    {
      refId: 'ref-02-cantor-character-sheet',
      bracketTag: '[cantor_character_sheet]',
      label: 'Daniel de Jesus — Character Sheet 3 Ângulos (Identidade Permanente + Figurino Gerado)',
      chainKind: 'singer_chain',
      nodeKind: 'singer_character_sheet',
      entityKey: 'person:daniel_de_jesus',
      upstreamRefIds: ['perm-cantor-daniel', 'ref-01-cantor'],
    },

    // 2. Cadeia da Banda: Identidade permanente → figurinos individuais → composição coletiva → cenas
    {
      refId: 'perm-banda-5-integrantes',
      bracketTag: null,
      label: 'Identidade Permanente — Banda 5 Integrantes (Foto Oficial)',
      chainKind: 'band_chain',
      nodeKind: 'permanent_band_identity',
      entityKey: 'ensemble:banda_daniel_5_integrantes',
      upstreamRefIds: [],
      permanentFile: {
        ...input.permanentBandAsset,
        mimeType: 'image/png',
      },
    },
    {
      refId: 'ref-04-rodrigo-guitarra',
      bracketTag: '[rodrigo_guitarra]',
      label: 'Rodrigo Lima — Figurino Individual + Telecaster Sunburst',
      chainKind: 'band_chain',
      nodeKind: 'musician_wardrobe',
      entityKey: 'person:rodrigo_lima',
      upstreamRefIds: ['perm-banda-5-integrantes'],
    },
    {
      refId: 'ref-05-caio-violao',
      bracketTag: '[caio_violao]',
      label: 'Caio Moreira — Figurino Individual + Violão Sunburst',
      chainKind: 'band_chain',
      nodeKind: 'musician_wardrobe',
      entityKey: 'person:caio_moreira',
      upstreamRefIds: ['perm-banda-5-integrantes'],
    },
    {
      refId: 'ref-06-felipe-bateria',
      bracketTag: '[felipe_bateria]',
      label: 'Felipe Rocha — Figurino Individual + Bateria com Vassourinhas',
      chainKind: 'band_chain',
      nodeKind: 'musician_wardrobe',
      entityKey: 'person:felipe_rocha',
      upstreamRefIds: ['perm-banda-5-integrantes'],
    },
    {
      refId: 'ref-07-lucas-violao',
      bracketTag: '[lucas_violao]',
      label: 'Lucas Ribeiro — Figurino Individual + Chapéu Marrom + Violão Preto',
      chainKind: 'band_chain',
      nodeKind: 'musician_wardrobe',
      entityKey: 'person:lucas_ribeiro',
      upstreamRefIds: ['perm-banda-5-integrantes'],
    },
    {
      refId: 'ref-08-marcelo-baixo',
      bracketTag: '[marcelo_baixo]',
      label: 'Marcelo Alves — Figurino Individual + Boné Preto Liso + Baixo',
      chainKind: 'band_chain',
      nodeKind: 'musician_wardrobe',
      entityKey: 'person:marcelo_alves',
      upstreamRefIds: ['perm-banda-5-integrantes'],
    },
    {
      refId: 'ref-03-banda',
      bracketTag: '[banda]',
      label: 'Composição Coletiva da Banda (5 Integrantes no Arco do Setor B)',
      chainKind: 'band_chain',
      nodeKind: 'band_ensemble',
      entityKey: 'ensemble:banda_daniel_5_integrantes',
      upstreamRefIds: [
        'perm-banda-5-integrantes',
        'ref-04-rodrigo-guitarra',
        'ref-05-caio-violao',
        'ref-06-felipe-bateria',
        'ref-07-lucas-violao',
        'ref-08-marcelo-baixo',
      ],
    },

    // 3. Cadeia de Arquitetura: Arquitetura principal → perspectivas complementares → cenas
    {
      refId: 'ref-09-cenario-alpendre-a',
      bracketTag: '[cenario_alpendre_a]',
      label: 'Arquitetura Principal — Casarão Comunitário (Setor A Alpendre + Fachada Portas-Janela)',
      chainKind: 'architecture_chain',
      nodeKind: 'primary_architecture',
      entityKey: 'architecture:casarao_comunitario',
      upstreamRefIds: [],
    },
    {
      refId: 'ref-10-cenario-salao-b',
      bracketTag: '[cenario_salao_b]',
      label: 'Perspectiva Complementar — Casarão Comunitário (Setor B Salão Contíguo)',
      chainKind: 'architecture_chain',
      nodeKind: 'complementary_architecture',
      entityKey: 'architecture:casarao_comunitario',
      upstreamRefIds: ['ref-09-cenario-alpendre-a'],
    },
    {
      refId: 'ref-11-cenario-soleira-c',
      bracketTag: '[cenario_soleira_c]',
      label: 'Perspectiva Complementar — Casarão Comunitário (Setor C Soleira Porta-Janela)',
      chainKind: 'architecture_chain',
      nodeKind: 'complementary_architecture',
      entityKey: 'architecture:casarao_comunitario',
      upstreamRefIds: ['ref-09-cenario-alpendre-a'],
    },
    {
      refId: 'ref-17-patio-casa-osvaldo',
      bracketTag: '[patio_casa_osvaldo]',
      label: 'Arquitetura Narrativa Principal — Pátio Lateral e Garagem da Casa de Osvaldo',
      chainKind: 'architecture_chain',
      nodeKind: 'primary_architecture',
      entityKey: 'architecture:residencia_osvaldo',
      upstreamRefIds: [],
    },

    // 4. Cadeia de Personagens Narrativos: Identidade → figurino/sheet → imagens narrativas
    {
      refId: 'id-narr-osvaldo',
      bracketTag: null,
      label: 'Identidade Base de Personagem Narrativo — Osvaldo (54 anos)',
      chainKind: 'narrative_character_chain',
      nodeKind: 'narrative_character_identity',
      entityKey: 'person:osvaldo_narrativo',
      upstreamRefIds: [],
    },
    {
      refId: 'ref-13-osvaldo',
      bracketTag: '[osvaldo]',
      label: 'Osvaldo — Figurino Contínuo + Character Sheet Narrativo',
      chainKind: 'narrative_character_chain',
      nodeKind: 'narrative_character_wardrobe',
      entityKey: 'person:osvaldo_narrativo',
      upstreamRefIds: ['id-narr-osvaldo'],
    },
    {
      refId: 'id-narr-camila',
      bracketTag: null,
      label: 'Identidade Base de Personagem Narrativo — Camila (24 anos)',
      chainKind: 'narrative_character_chain',
      nodeKind: 'narrative_character_identity',
      entityKey: 'person:camila_narrativa',
      upstreamRefIds: [],
    },
    {
      refId: 'ref-14-camila',
      bracketTag: '[camila]',
      label: 'Camila — Figurino Contínuo Narrativo',
      chainKind: 'narrative_character_chain',
      nodeKind: 'narrative_character_wardrobe',
      entityKey: 'person:camila_narrativa',
      upstreamRefIds: ['id-narr-camila'],
    },
    {
      refId: 'id-narr-lucia',
      bracketTag: null,
      label: 'Identidade Base de Personagem Narrativo — Lúcia (51 anos)',
      chainKind: 'narrative_character_chain',
      nodeKind: 'narrative_character_identity',
      entityKey: 'person:lucia_narrativa',
      upstreamRefIds: [],
    },
    {
      refId: 'ref-15-lucia',
      bracketTag: '[lucia]',
      label: 'Lúcia — Figurino Contínuo Narrativo',
      chainKind: 'narrative_character_chain',
      nodeKind: 'narrative_character_wardrobe',
      entityKey: 'person:lucia_narrativa',
      upstreamRefIds: ['id-narr-lucia'],
    },

    // 5. Cadeia de Veículos e Objetos Aprovados → cenas dependentes
    {
      refId: 'ref-12-microfone-salao',
      bracketTag: '[microfone_salao]',
      label: 'Objeto de Performance — Microfone Dinâmico Preto Fosco Discreto (Setor B)',
      chainKind: 'vehicles_and_props_chain',
      nodeKind: 'vehicle_or_prop',
      entityKey: 'prop:microfone_salao_b',
      upstreamRefIds: [],
    },
    {
      refId: 'ref-16-van-comunitaria',
      bracketTag: '[van_comunitaria]',
      label: 'Veículo Narrativo — Van Utilitária Comunitária Branca Sem Logotipos',
      chainKind: 'vehicles_and_props_chain',
      nodeKind: 'vehicle_or_prop',
      entityKey: 'vehicle:van_comunitaria_osvaldo',
      upstreamRefIds: [],
    },
    {
      refId: 'ref-18-objetos-narrativos',
      bracketTag: '[objetos_narrativos]',
      label: 'Objetos Narrativos — Chaves da Van, Toalha Bege-Clara e Mochila Escolar',
      chainKind: 'vehicles_and_props_chain',
      nodeKind: 'vehicle_or_prop',
      entityKey: 'prop:kit_objetos_narrativos',
      upstreamRefIds: [],
    },
  ]

  const nodes: Record<string, VisualReferenceDependencyNode> = {}
  const tagToRefId = new Map<string, string>()

  for (const def of rawDefs) {
    const isPerm = Boolean(def.permanentFile)
    if (def.bracketTag) {
      tagToRefId.set(def.bracketTag, def.refId)
    }
    nodes[def.refId] = {
      refId: def.refId,
      bracketTag: def.bracketTag,
      label: def.label,
      chainKind: def.chainKind,
      nodeKind: def.nodeKind,
      entityKey: def.entityKey,
      upstreamRefIds: [...def.upstreamRefIds],
      dependentRefIds: [],
      dependentSceneIds: [],
      status: isPerm ? 'permanent_registered' : 'planned',
      visuallyApprovedByHuman: isPerm,
      lockedByHuman: isPerm,
      currentVersion: isPerm ? 1 : 0,
      currentLocalPath: def.permanentFile?.localPath ?? null,
      currentRelativePath: null,
      currentSha256: def.permanentFile?.sha256 ?? null,
      currentFileSize: def.permanentFile?.fileSize ?? null,
      currentMimeType: def.permanentFile?.mimeType ?? null,
      flowImageMetaId: null,
      externalJobId: null,
      sourceOrigins: [],
      versionHistory: [],
      staleUpstream: false,
      staleNotices: [],
      updatedAt: now,
    }
  }

  for (const node of Object.values(nodes)) {
    for (const parentId of node.upstreamRefIds) {
      if (nodes[parentId] && !nodes[parentId]!.dependentRefIds.includes(node.refId)) {
        nodes[parentId]!.dependentRefIds.push(node.refId)
      }
    }
  }

  const scenes: Record<string, DependentSceneInvalidationState> = {}
  for (const sc of input.storyboardScenes ?? []) {
    const reqRefIds = new Set<string>()
    for (const tag of sc.plannedReferences) {
      const mapped = tagToRefId.get(tag)
      if (mapped) {
        reqRefIds.add(mapped)
        // Toda cena do cantor exige também o Character Sheet consolidado na cadeia Identidade -> Figurino -> Character Sheet -> Cena!
        if (mapped === 'ref-01-cantor') {
          reqRefIds.add('ref-02-cantor-character-sheet')
        }
      }
    }
    const reqList = [...reqRefIds]
    scenes[sc.sceneId] = {
      sceneId: sc.sceneId,
      requiredRefIds: reqList,
      staleUpstream: false,
      staleReferenceIds: [],
      approvedMaterialPreserved: true,
      lastFlaggedAt: null,
      reason: null,
    }
    for (const rId of reqList) {
      if (nodes[rId] && !nodes[rId]!.dependentSceneIds.includes(sc.sceneId)) {
        nodes[rId]!.dependentSceneIds.push(sc.sceneId)
      }
    }
  }

  return {
    projectId: input.projectId,
    runId: input.runId,
    schemaVersion: '1.0.0',
    nodes,
    scenes,
    updatedAt: now,
  }
}

/**
 * Construtor genérico de grafo de dependências visuais a partir do cadastro permanente de QUALQUER artista
 * (solo, dupla, banda completa ou formação variável), respeitando:
 * - Prioridade absoluta às imagens oficiais do usuário (`primaryOfficialImagePath` / `permanentCharacterSheetPath`).
 * - Suporte a artistas solo (sem exigir banda) e a bandas com referências individuais por músico.
 * - Nenhuma substituição automática de identidade permanente.
 */
export function buildArtistProjectDependencyGraph(input: {
  projectId: string
  runId: string
  channelId: string
  stageName: string
  permanentSingerAsset: { localPath: string; sha256: string; fileSize: number; mimeType?: string }
  permanentCharacterSheetAsset?: { localPath: string; sha256: string; fileSize: number; mimeType?: string } | null
  permanentBandAssets?: Array<{
    memberId?: string
    name: string
    musicalRole?: string
    officialInstrument?: string
    localPath: string
    sha256: string
    fileSize: number
    mimeType?: string
  }>
  storyboardScenes?: Array<{ sceneId: string; plannedReferences: string[] }>
  nowIso?: string
}): VisualDependencyGraphState {
  const now = input.nowIso ?? new Date().toISOString()
  const slug = input.stageName
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '') || 'artista'

  const singerPermId = `perm-cantor-${slug}`
  const singerEntityKey = `person:${input.channelId}:${slug}`

  const rawDefs: Array<{
    refId: string
    bracketTag: string | null
    label: string
    chainKind: VisualDependencyChainKind
    nodeKind: VisualReferenceNodeKind
    entityKey: string
    upstreamRefIds: string[]
    permanentFile?: { localPath: string; sha256: string; fileSize: number; mimeType: string }
  }> = [
    {
      refId: singerPermId,
      bracketTag: null,
      label: `Identidade Permanente Oficial — ${input.stageName}`,
      chainKind: 'singer_chain',
      nodeKind: 'permanent_singer_identity',
      entityKey: singerEntityKey,
      upstreamRefIds: [],
      permanentFile: {
        localPath: input.permanentSingerAsset.localPath,
        sha256: input.permanentSingerAsset.sha256,
        fileSize: input.permanentSingerAsset.fileSize,
        mimeType: input.permanentSingerAsset.mimeType ?? 'image/jpeg',
      },
    },
    {
      refId: 'ref-01-cantor',
      bracketTag: '[cantor]',
      label: `${input.stageName} — Figurino desta Produção`,
      chainKind: 'singer_chain',
      nodeKind: 'singer_wardrobe',
      entityKey: singerEntityKey,
      upstreamRefIds: [singerPermId],
    },
    {
      refId: 'ref-02-cantor-character-sheet',
      bracketTag: '[cantor_character_sheet]',
      label: `${input.stageName} — CharacterSheet da Produção (Identidade Permanente + Figurino)`,
      chainKind: 'singer_chain',
      nodeKind: 'singer_character_sheet',
      entityKey: singerEntityKey,
      upstreamRefIds: [singerPermId, 'ref-01-cantor'],
    },
  ]

  const bandAssets = input.permanentBandAssets ?? []
  if (bandAssets.length > 0) {
    const musicianWardrobeIds: string[] = []
    const bandPermIds: string[] = []
    bandAssets.forEach((member, idx) => {
      const mSlug =
        member.name
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_|_$/g, '') || `musico_${idx + 1}`
      const permId = `perm-musico-${mSlug}`
      const refId = `ref-banda-${String(idx + 1).padStart(2, '0')}-${mSlug}`
      const mEntity = `person:${input.channelId}:member:${member.memberId || mSlug}`
      bandPermIds.push(permId)
      musicianWardrobeIds.push(refId)
      rawDefs.push(
        {
          refId: permId,
          bracketTag: null,
          label: `Identidade Permanente Oficial — ${member.name} (${member.musicalRole || member.officialInstrument || 'Músico'})`,
          chainKind: 'band_chain',
          nodeKind: 'permanent_band_identity',
          entityKey: mEntity,
          upstreamRefIds: [],
          permanentFile: {
            localPath: member.localPath,
            sha256: member.sha256,
            fileSize: member.fileSize,
            mimeType: member.mimeType ?? 'image/png',
          },
        },
        {
          refId,
          bracketTag: `[${mSlug}]`,
          label: `${member.name} — Figurino da Produção (${member.officialInstrument || member.musicalRole || 'Músico'})`,
          chainKind: 'band_chain',
          nodeKind: 'musician_wardrobe',
          entityKey: mEntity,
          upstreamRefIds: [permId],
        },
      )
    })

    if (musicianWardrobeIds.length >= 2) {
      rawDefs.push({
        refId: 'ref-03-banda',
        bracketTag: '[banda]',
        label: `Composição Coletiva da Banda (${bandAssets.length} integrante(s))`,
        chainKind: 'band_chain',
        nodeKind: 'band_ensemble',
        entityKey: `ensemble:${input.channelId}:banda`,
        upstreamRefIds: [...bandPermIds, ...musicianWardrobeIds],
      })
    }
  }

  rawDefs.push({
    refId: 'ref-cenario-principal',
    bracketTag: '[cenario]',
    label: 'Arquitetura Principal do Cenário desta Produção',
    chainKind: 'architecture_chain',
    nodeKind: 'primary_architecture',
    entityKey: `architecture:${input.projectId}:principal`,
    upstreamRefIds: [],
  })

  const nodes: Record<string, VisualReferenceDependencyNode> = {}
  const tagToRefId = new Map<string, string>()

  for (const def of rawDefs) {
    const isPerm = Boolean(def.permanentFile)
    if (def.bracketTag) tagToRefId.set(def.bracketTag, def.refId)
    nodes[def.refId] = {
      refId: def.refId,
      bracketTag: def.bracketTag,
      label: def.label,
      chainKind: def.chainKind,
      nodeKind: def.nodeKind,
      entityKey: def.entityKey,
      upstreamRefIds: [...def.upstreamRefIds],
      dependentRefIds: [],
      dependentSceneIds: [],
      status: isPerm ? 'permanent_registered' : 'planned',
      visuallyApprovedByHuman: isPerm,
      lockedByHuman: isPerm,
      currentVersion: isPerm ? 1 : 0,
      currentLocalPath: def.permanentFile?.localPath ?? null,
      currentRelativePath: null,
      currentSha256: def.permanentFile?.sha256 ?? null,
      currentFileSize: def.permanentFile?.fileSize ?? null,
      currentMimeType: def.permanentFile?.mimeType ?? null,
      flowImageMetaId: null,
      externalJobId: null,
      sourceOrigins: [],
      versionHistory: [],
      staleUpstream: false,
      staleNotices: [],
      updatedAt: now,
    }
  }

  for (const node of Object.values(nodes)) {
    for (const parentId of node.upstreamRefIds) {
      if (nodes[parentId] && !nodes[parentId]!.dependentRefIds.includes(node.refId)) {
        nodes[parentId]!.dependentRefIds.push(node.refId)
      }
    }
  }

  const scenes: Record<string, DependentSceneInvalidationState> = {}
  for (const sc of input.storyboardScenes ?? []) {
    const reqRefIds = new Set<string>()
    for (const tag of sc.plannedReferences) {
      const mapped = tagToRefId.get(tag)
      if (mapped) {
        reqRefIds.add(mapped)
        if (mapped === 'ref-01-cantor') reqRefIds.add('ref-02-cantor-character-sheet')
      }
    }
    const reqList = [...reqRefIds]
    scenes[sc.sceneId] = {
      sceneId: sc.sceneId,
      requiredRefIds: reqList,
      staleUpstream: false,
      staleReferenceIds: [],
      approvedMaterialPreserved: true,
      lastFlaggedAt: null,
      reason: null,
    }
    for (const rId of reqList) {
      if (nodes[rId] && !nodes[rId]!.dependentSceneIds.includes(sc.sceneId)) {
        nodes[rId]!.dependentSceneIds.push(sc.sceneId)
      }
    }
  }

  return {
    projectId: input.projectId,
    runId: input.runId,
    schemaVersion: '1.0.0',
    nodes,
    scenes,
    updatedAt: now,
  }
}

export interface DynamicProductionGraphNodeSpec {
  refId: string
  bracketTag: string | null
  label: string
  chainKind: VisualDependencyChainKind
  nodeKind: VisualReferenceNodeKind
  roleCategory: VisualReferenceRoleCategory
  entityKey: string
  upstreamRefIds: string[]
  plannedPrompt?: string | null
  plannedPromptPtSummary?: string | null
  continuityRules?: string[]
  aspectRatio?: '16:9' | '9:16' | '1:1' | null
  plannedModel?: string | null
  estimatedCredits?: number | null
  referenceTier?: 'permanent_existing' | 'indispensable_initial' | 'optional' | 'deferred_to_editor' | null
  justification?: string | null
  linkedPerformanceIds?: string[]
  deferredToEditor?: boolean
  permanentFile?: { localPath: string; sha256: string; fileSize: number; mimeType: string }
}

/**
 * Constrói dinamicamente o grafo de dependências visuais de uma produção específica
 * a partir da Direção de Arte e Engenharia de Prompts geradas para o conceito aprovado.
 * Não usa nenhum template fixo de outro projeto.
 */
export function buildDynamicProductionDependencyGraph(input: {
  projectId: string
  runId: string
  nodeSpecs: DynamicProductionGraphNodeSpec[]
  storyboardScenes?: Array<{ sceneId: string; plannedReferences: string[] }>
  nowIso?: string
}): VisualDependencyGraphState {
  const now = input.nowIso ?? new Date().toISOString()
  const nodes: Record<string, VisualReferenceDependencyNode> = {}
  const tagToRefId = new Map<string, string>()

  for (const spec of input.nodeSpecs) {
    const isPerm = Boolean(spec.permanentFile)
    if (spec.bracketTag) {
      tagToRefId.set(spec.bracketTag, spec.refId)
    }
    nodes[spec.refId] = {
      refId: spec.refId,
      bracketTag: spec.bracketTag,
      label: spec.label,
      chainKind: spec.chainKind,
      nodeKind: spec.nodeKind,
      entityKey: spec.entityKey,
      upstreamRefIds: [...spec.upstreamRefIds],
      dependentRefIds: [],
      dependentSceneIds: [],
      status: isPerm ? 'permanent_registered' : 'planned',
      visuallyApprovedByHuman: isPerm,
      lockedByHuman: isPerm,
      currentVersion: isPerm ? 1 : 0,
      currentLocalPath: spec.permanentFile?.localPath ?? null,
      currentRelativePath: null,
      currentSha256: spec.permanentFile?.sha256 ?? null,
      currentFileSize: spec.permanentFile?.fileSize ?? null,
      currentMimeType: spec.permanentFile?.mimeType ?? null,
      flowImageMetaId: null,
      externalJobId: null,
      sourceOrigins: [],
      versionHistory: [],
      plannedPrompt: isPerm ? null : (spec.plannedPrompt ?? null),
      plannedPromptPtSummary: isPerm ? null : (spec.plannedPromptPtSummary ?? null),
      continuityRules: spec.continuityRules ? [...spec.continuityRules] : [],
      aspectRatio: spec.aspectRatio ?? null,
      plannedModel: isPerm ? null : (spec.plannedModel ?? null),
      estimatedCredits: isPerm ? 0 : (spec.estimatedCredits ?? null),
      roleCategory: spec.roleCategory,
      ...(spec.referenceTier ? { referenceTier: spec.referenceTier } : { referenceTier: isPerm ? 'permanent_existing' : 'indispensable_initial' }),
      ...(spec.justification ? { justification: spec.justification } : {}),
      ...(spec.linkedPerformanceIds && spec.linkedPerformanceIds.length > 0 ? { linkedPerformanceIds: [...spec.linkedPerformanceIds] } : {}),
      ...(spec.deferredToEditor ? { deferredToEditor: true } : {}),
      staleUpstream: false,
      staleNotices: [],
      updatedAt: now,
    }
  }

  for (const node of Object.values(nodes)) {
    for (const parentId of node.upstreamRefIds) {
      if (nodes[parentId] && !nodes[parentId]!.dependentRefIds.includes(node.refId)) {
        nodes[parentId]!.dependentRefIds.push(node.refId)
      }
    }
  }

  const scenes: Record<string, DependentSceneInvalidationState> = {}
  for (const sc of input.storyboardScenes ?? []) {
    const reqRefIds = new Set<string>()
    for (const tag of sc.plannedReferences) {
      const mapped = tagToRefId.get(tag)
      if (mapped) {
        reqRefIds.add(mapped)
        if (mapped === 'ref-01-cantor' && nodes['ref-02-cantor-character-sheet']) {
          reqRefIds.add('ref-02-cantor-character-sheet')
        }
      }
    }
    const reqList = [...reqRefIds]
    scenes[sc.sceneId] = {
      sceneId: sc.sceneId,
      requiredRefIds: reqList,
      staleUpstream: false,
      staleReferenceIds: [],
      approvedMaterialPreserved: true,
      lastFlaggedAt: null,
      reason: null,
    }
    for (const rId of reqList) {
      if (nodes[rId] && !nodes[rId]!.dependentSceneIds.includes(sc.sceneId)) {
        nodes[rId]!.dependentSceneIds.push(sc.sceneId)
      }
    }
  }

  return {
    projectId: input.projectId,
    runId: input.runId,
    schemaVersion: '1.0.0',
    nodes,
    scenes,
    updatedAt: now,
  }
}

/**
 * Atualiza o modelo planejado e a estimativa de créditos apenas nos nós que ainda NÃO foram
 * gerados/aprovados (ou que estão marcados para revisão), preservando integralmente imagens
 * existentes, seus modelos efetivamente usados (`lastModelUsed`/`versionHistory[].modelUsed`)
 * e suas travas de aprovação.
 */
export function updatePlannedImageModelInGraph(
  graph: VisualDependencyGraphState,
  input: {
    imageModel: string
    estimatedCreditsPerImage: number | null
    nowIso?: string
  },
): { nextGraph: VisualDependencyGraphState; updatedRefIds: string[] } {
  const cleanModel = input.imageModel.trim()
  const credits =
    input.estimatedCreditsPerImage != null &&
    Number.isFinite(input.estimatedCreditsPerImage) &&
    input.estimatedCreditsPerImage >= 0
      ? Number(input.estimatedCreditsPerImage.toFixed(4))
      : null
  const now = input.nowIso ?? new Date().toISOString()
  const nextNodes: Record<string, VisualReferenceDependencyNode> = { ...graph.nodes }
  const updatedRefIds: string[] = []

  for (const [refId, node] of Object.entries(graph.nodes)) {
    if (
      node.nodeKind === 'permanent_singer_identity' ||
      node.nodeKind === 'permanent_band_identity'
    ) {
      continue
    }
    const alreadyGeneratedAndActive = Boolean(
      node.currentLocalPath &&
        node.status !== 'planned' &&
        node.status !== 'revision_required',
    )
    if (alreadyGeneratedAndActive) {
      continue
    }
    nextNodes[refId] = {
      ...node,
      plannedModel: cleanModel,
      estimatedCredits: credits,
      updatedAt: now,
    }
    updatedRefIds.push(refId)
  }

  if (updatedRefIds.length === 0) {
    return { nextGraph: graph, updatedRefIds }
  }
  return {
    nextGraph: {
      ...graph,
      nodes: nextNodes,
      updatedAt: now,
    },
    updatedRefIds,
  }
}

/**
 * Inclui ou atualiza de forma idempotente a referência indispensável `stage_master_composition`
 * (ex.: `ref-p06-palco-completo`) no grafo de dependências, conectando `dependentRefIds` nos
 * ancestrais e vinculando perspectivas dependentes sem alterar versões já geradas.
 */
export function upsertStageMasterCompositionNodeInGraph(
  graph: VisualDependencyGraphState,
  input: {
    refId: string
    bracketTag: string
    label: string
    entityKey: string
    upstreamRefIds: string[]
    perspectiveDependentRefIds?: string[]
    plannedPrompt: string
    plannedPromptPtSummary: string
    continuityRules: string[]
    plannedModel: string
    estimatedCredits?: number | null
    justification: string
    linkedPerformanceIds?: string[]
    aspectRatio?: '16:9' | '9:16' | '1:1'
    nowIso?: string
  },
): { nextGraph: VisualDependencyGraphState; added: boolean } {
  const now = input.nowIso ?? new Date().toISOString()
  const existing = graph.nodes[input.refId]
  const validUpstreams = [...new Set(input.upstreamRefIds)].filter((id) => Boolean(graph.nodes[id]))
  const nextNodes: Record<string, VisualReferenceDependencyNode> = { ...graph.nodes }

  const perspectiveDeps = (input.perspectiveDependentRefIds ?? []).filter(
    (id) => Boolean(nextNodes[id]) && id !== input.refId,
  )

  const node: VisualReferenceDependencyNode = existing
    ? {
        ...existing,
        bracketTag: input.bracketTag,
        label: input.label,
        chainKind: 'architecture_chain',
        nodeKind: 'stage_master_composition',
        roleCategory: 'stage_wide_shot',
        referenceTier: 'indispensable_initial',
        deferredToEditor: false,
        entityKey: input.entityKey,
        upstreamRefIds: validUpstreams,
        dependentRefIds: [...new Set([...existing.dependentRefIds, ...perspectiveDeps])],
        plannedPrompt: input.plannedPrompt,
        plannedPromptPtSummary: input.plannedPromptPtSummary,
        continuityRules: [...input.continuityRules],
        aspectRatio: input.aspectRatio ?? '16:9',
        plannedModel: input.plannedModel,
        estimatedCredits: input.estimatedCredits ?? null,
        justification: input.justification,
        linkedPerformanceIds: input.linkedPerformanceIds ?? existing.linkedPerformanceIds ?? [],
        updatedAt: now,
      }
    : {
        refId: input.refId,
        bracketTag: input.bracketTag,
        label: input.label,
        chainKind: 'architecture_chain',
        nodeKind: 'stage_master_composition',
        roleCategory: 'stage_wide_shot',
        referenceTier: 'indispensable_initial',
        deferredToEditor: false,
        entityKey: input.entityKey,
        upstreamRefIds: validUpstreams,
        dependentRefIds: [...perspectiveDeps],
        dependentSceneIds: [],
        status: 'planned',
        visuallyApprovedByHuman: false,
        lockedByHuman: false,
        currentVersion: 0,
        currentLocalPath: null,
        currentRelativePath: null,
        currentSha256: null,
        currentFileSize: null,
        currentMimeType: null,
        flowImageMetaId: null,
        externalJobId: null,
        sourceOrigins: [],
        versionHistory: [],
        plannedPrompt: input.plannedPrompt,
        plannedPromptPtSummary: input.plannedPromptPtSummary,
        continuityRules: [...input.continuityRules],
        aspectRatio: input.aspectRatio ?? '16:9',
        plannedModel: input.plannedModel,
        estimatedCredits: input.estimatedCredits ?? null,
        justification: input.justification,
        linkedPerformanceIds: input.linkedPerformanceIds ?? [],
        staleUpstream: false,
        staleNotices: [],
        updatedAt: now,
      }

  nextNodes[input.refId] = node

  for (const upId of validUpstreams) {
    const up = nextNodes[upId]
    if (!up) continue
    if (!up.dependentRefIds.includes(input.refId)) {
      nextNodes[upId] = {
        ...up,
        dependentRefIds: [...up.dependentRefIds, input.refId],
        updatedAt: now,
      }
    }
  }

  for (const depId of perspectiveDeps) {
    const dep = nextNodes[depId]
    if (!dep) continue
    if (!dep.upstreamRefIds.includes(input.refId)) {
      nextNodes[depId] = {
        ...dep,
        upstreamRefIds: [...dep.upstreamRefIds, input.refId],
        updatedAt: now,
      }
    }
  }

  return {
    nextGraph: {
      ...graph,
      nodes: nextNodes,
      updatedAt: now,
    },
    added: !existing,
  }
}
