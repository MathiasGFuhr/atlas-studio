import type {
  AiStudioDeferredFlowReferenceEntry,
  ArtistBandMember,
  ArtistIdentityProfile,
  ArtistReferenceOrigin,
  FlowReferenceIngredientType,
} from './types'
import {
  normalizeArtistIdentityProfile,
  resolveBandConsolidatedSheetAsset,
  resolveMusicianCanonicalOfficialAsset,
  resolveSingerCanonicalOfficialAsset,
} from './artistIdentityContinuity'
import type {
  ReferenceSourceProvenance,
  VisualDependencyGraphState,
  VisualReferenceDependencyNode,
  VisualReferenceNodeKind,
} from './visualDependencyEngine'

/**
 * Limite padrão de ingredientes aceitos pelo Google Flow (Nano Banana Pro / geração de imagem).
 * Pode ser reduzido dinamicamente caso o modelo/provedor informe um teto menor (ex.: Veo 3 = 3).
 */
export const DEFAULT_FLOW_IMAGE_MAX_INGREDIENTS = 10

export type SceneIngredientCategory =
  | 'singer_solo'
  | 'musician_solo'
  | 'band_full'
  | 'singer_with_band'
  | 'broll'

export interface SceneMandatoryCheckItem {
  requirement: string
  required: boolean
  satisfied: boolean
  matchedRefIds: string[]
  missingReason?: string
}

export interface SceneMandatoryIngredientAudit {
  category: SceneIngredientCategory
  passed: boolean
  requiresVisualIdentity: boolean
  checks: SceneMandatoryCheckItem[]
  missingRequirements: string[]
}

export interface SelectedFlowIngredient {
  refId: string
  /** Alias canônico entre colchetes correspondente ao ingrediente real carregado no Google Flow (ex.: [cantor], [microfone]). */
  alias: string
  label: string
  fileName: string
  sourceNodeKind: VisualReferenceNodeKind | 'official_artist_asset'
  ingredientType: FlowReferenceIngredientType
  origin: ArtistReferenceOrigin | 'project_derived'
  localPath: string
  expectedSha256: string | null
  version: number
  hierarchyPriority: number
  mandatoryOfficialIdentity: boolean
  selectionReason: string
}

export interface FlowIngredientSelectionResult {
  selected: SelectedFlowIngredient[]
  deferredByLimit: AiStudioDeferredFlowReferenceEntry[]
  warnings: string[]
  maxIngredientsApplied: number
  officialIdentityPreserved: boolean
  resolvedSceneCategory?: SceneIngredientCategory
  mandatoryAudit?: SceneMandatoryIngredientAudit
}

function normalizePathKey(filePath: string): string {
  return String(filePath ?? '')
    .trim()
    .replace(/\//g, '\\')
    .replace(/\\+/g, '\\')
    .toLowerCase()
}

function extractFileName(filePath: string): string {
  const clean = String(filePath ?? '').trim()
  const parts = clean.split(/[\\/]+/).filter(Boolean)
  return parts[parts.length - 1] ?? clean
}

function toSlug(raw: string): string {
  return String(raw ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
}

/**
 * Vincula um nó do grafo (ex.: `perm-musico-caio_moreira` ou `ref-banda-01-caio_moreira`)
 * ao cadastro oficial do músico correspondente em `artistProfile.bandMembers`.
 */
export function matchBandMemberForNode(
  node: Pick<VisualReferenceDependencyNode, 'refId' | 'label' | 'entityKey' | 'bracketTag'> | null | undefined,
  profile: ArtistIdentityProfile | null | undefined,
): ArtistBandMember | null {
  if (!node || !profile?.bandMembers?.length) return null
  const norm = normalizeArtistIdentityProfile(profile)

  // 1. Match exato por entityKey (`person:<channel>:member:<memberId>`)
  const entityMatch = /:member:([^:\s]+)$/i.exec(node.entityKey ?? '')
  if (entityMatch?.[1]) {
    const token = entityMatch[1].toLowerCase()
    const byId = norm.bandMembers.find(
      (m) => m.id.toLowerCase() === token || toSlug(m.name) === token,
    )
    if (byId) return byId
  }

  // 2. Match por slug em refId / bracketTag / label
  const refLower = toSlug(node.refId)
  const tagLower = toSlug((node.bracketTag ?? '').replace(/^\[|\]$/g, ''))
  const labelLower = toSlug(node.label)

  for (const m of norm.bandMembers) {
    const nameSlug = toSlug(m.name)
    if (!nameSlug) continue
    if (
      refLower.endsWith(`_${nameSlug}`) ||
      refLower === nameSlug ||
      tagLower === nameSlug ||
      labelLower.includes(nameSlug)
    ) {
      return m
    }
  }

  // 3. Fallback por primeiro nome distinto (somente se único)
  for (const m of norm.bandMembers) {
    const first = toSlug(m.name).split('_')[0] ?? ''
    if (first.length < 3) continue
    const sameFirstCount = norm.bandMembers.filter((o) => toSlug(o.name).startsWith(`${first}_`) || toSlug(o.name) === first).length
    if (sameFirstCount === 1 && (refLower.includes(first) || labelLower.includes(first))) {
      return m
    }
  }

  return null
}

function inferIngredientTypeForGraphNode(node: VisualReferenceDependencyNode): FlowReferenceIngredientType {
  switch (node.nodeKind) {
    case 'permanent_singer_identity':
      return 'singer_character_sheet'
    case 'permanent_band_identity':
      return node.roleCategory === 'permanent_band_sheet' || node.refId === 'perm-banda-sheet'
        ? 'band_sheet_consolidated'
        : 'musician_character_sheet'
    case 'singer_wardrobe':
      return 'singer_production_look'
    case 'singer_character_sheet':
      return 'singer_production_sheet'
    case 'musician_wardrobe':
      return 'musician_production_look'
    case 'band_ensemble':
      return 'band_ensemble_production'
    case 'stage_master_composition':
      return 'stage_wide_master'
    case 'primary_architecture':
      return 'scenario_primary'
    case 'complementary_architecture':
      return 'scenario_perspective'
    case 'vehicle_or_prop':
      return 'production_microphone_or_prop'
    default:
      return 'other_derived'
  }
}

function normalizeBracketTag(raw: string): string {
  const clean = toSlug(String(raw ?? '').replace(/^\[|\]$/g, ''))
  return `[${clean || 'referencia'}]`
}

/**
 * Resolve o alias canônico entre colchetes correspondente ao ingrediente real
 * enviado ao Google Flow (ex.: [cantor], [cantor_character_sheet], [microfone],
 * [cenario_persp_1], [plano_geral_palco], [banda]).
 */
export function resolveCanonicalIngredientAlias(input: {
  refId: string
  ingredientType: FlowReferenceIngredientType
  graphNode?: Pick<VisualReferenceDependencyNode, 'refId' | 'bracketTag' | 'label' | 'roleCategory'> | null
  label?: string
}): string {
  const rawTag = input.graphNode?.bracketTag?.trim()
  if (rawTag) {
    return normalizeBracketTag(rawTag)
  }

  switch (input.ingredientType) {
    case 'singer_character_sheet':
    case 'singer_primary_official':
      return '[cantor_character_sheet_oficial]'
    case 'singer_face_reinforcement':
      return '[cantor_reforco_facial]'
    case 'singer_production_look':
      return '[cantor]'
    case 'singer_production_sheet':
      return '[cantor_character_sheet]'
    case 'band_sheet_consolidated':
      return '[banda_sheet_oficial]'
    case 'band_ensemble_production':
      return '[banda]'
    case 'stage_wide_master':
      return '[plano_geral_palco]'
    case 'scenario_primary':
      return '[cenario_principal]'
    case 'musician_character_sheet':
    case 'musician_body_instrument_crop': {
      const memberSlug = toSlug(input.refId.replace(/^perm-musico-|^ref-banda-\d+-/i, ''))
      return `[${memberSlug ? `${memberSlug}_character_sheet` : 'musico_character_sheet'}]`
    }
    case 'musician_face_reinforcement': {
      const memberSlug = toSlug(input.refId.replace(/^reinforce-face-/i, ''))
      return `[${memberSlug ? `${memberSlug}_reforco_facial` : 'musico_reforco_facial'}]`
    }
    case 'musician_production_look': {
      const memberSlug = toSlug(input.refId.replace(/^ref-banda-\d+-/i, ''))
      return `[${memberSlug || 'musico'}]`
    }
    case 'official_instrument': {
      const instSlug = toSlug(input.refId.replace(/^instrument-/i, ''))
      return `[${instSlug ? `instrumento_${instSlug}` : 'instrumento_oficial'}]`
    }
    case 'official_microphone':
      return '[microfone_oficial]'
    case 'production_microphone_or_prop': {
      const combined = `${input.refId} ${input.label ?? ''} ${input.graphNode?.label ?? ''}`.toLowerCase()
      if (input.graphNode?.roleCategory === 'microphone' || /microfone|microphone|condenser/.test(combined)) {
        return '[microfone]'
      }
      return normalizeBracketTag(input.refId.replace(/^ref-/, ''))
    }
    case 'scenario_perspective':
      return normalizeBracketTag(input.refId.replace(/^ref-/, ''))
    default:
      return normalizeBracketTag(input.refId.replace(/^ref-/, ''))
  }
}

function isMicrophoneNode(
  node: Pick<VisualReferenceDependencyNode, 'refId' | 'label' | 'roleCategory' | 'bracketTag' | 'nodeKind'> | null | undefined,
): boolean {
  if (!node) return false
  if (node.roleCategory === 'microphone') return true
  // Nós de figurino/identidade/palco/arquitetura frequentemente mencionam "microfone" no rótulo
  // descritivo (ex.: "Look oficial de palco de Daniel com sobrecamisa e microfone"), mas NÃO são
  // nós independentes de prop de microfone (BUG-P08-06).
  if (node.nodeKind && node.nodeKind !== 'vehicle_or_prop') return false
  const blob = `${node.refId} ${node.label} ${node.bracketTag ?? ''}`.toLowerCase()
  return /microfone|microphone|condenser/.test(blob)
}

function normalizePersonToken(raw: string): string {
  return String(raw ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function matchBandMembersFromParticipants(
  participants: string[],
  profile: ArtistIdentityProfile | null,
): ArtistBandMember[] {
  if (!profile?.bandMembers?.length || !participants.length) return []
  const matched: ArtistBandMember[] = []
  const seen = new Set<string>()
  const normParticipants = participants.map(normalizePersonToken).filter(Boolean)

  for (const member of profile.bandMembers) {
    const memberNorm = normalizePersonToken(member.name)
    if (!memberNorm) continue
    const first = memberNorm.split(' ')[0] ?? ''
    const uniqueFirst =
      first.length >= 3 &&
      profile.bandMembers.filter((o) => normalizePersonToken(o.name).split(' ')[0] === first).length === 1

    const hit = normParticipants.some(
      (p) =>
        p === memberNorm ||
        p.includes(memberNorm) ||
        memberNorm.includes(p) ||
        (uniqueFirst && p.split(' ').includes(first)),
    )
    if (hit && !seen.has(member.id)) {
      seen.add(member.id)
      matched.push(member)
    }
  }
  return matched
}

export interface SelectFlowIngredientsInput {
  targetKind: 'reference_image' | 'scene_frame'
  targetRefId: string
  targetNodeKind?: VisualReferenceNodeKind
  graph: VisualDependencyGraphState
  artistProfile: ArtistIdentityProfile | null
  rawUpstreamSources: ReferenceSourceProvenance[]
  editExistingVersion?: boolean
  promptText?: string
  /** Categoria do storyboard para classificação precisa de ingredientes obrigatórios em `scene_frame`. */
  sceneCategory?: 'VOCAL_PERFORMANCE' | 'INSTRUMENTAL_PERFORMANCE' | 'NARRATIVE_BROLL'
  /** Include the approved stage layout in solo performance frames, without replacing identity. */
  stagePlacementRequired?: boolean
  /** Participantes planejados da cena (ex.: ["Daniel de Jesus"], ["Caio Moreira"], banda completa). */
  participants?: string[]
  /** Instrumentos planejados na cena. */
  instruments?: string[]
  /** Indica explicitamente se o microfone é utilizado na cena (opcional; inferido automaticamente quando omitido). */
  usesMicrophone?: boolean
  /** Limite máximo efetivo de ingredientes aceitos pelo Google Flow nesta chamada. */
  maxIngredients?: number
  /** Quando true, inclui recorte facial como reforço complementar mesmo havendo CharacterSheet completo. */
  includeComplementaryFaceReinforcement?: boolean
  fileExistsFn?: (localPath: string) => boolean
}

/**
 * Seletor universal e auditável de ingredientes enviados ao Google Flow (Hierarquia Obrigatória):
 *
 * 1. Gerações individuais:
 *    - Cantor: obrigatoriamente CharacterSheet oficial completo.
 *    - Músico: prioritariamente CharacterSheet individual completo; recortes faciais apenas como
 *      reforço complementar ou fallback quando não houver CharacterSheet individual cadastrado.
 * 2. Gerações coletivas:
 *    - Banda completa (`band_ensemble`): BandSheet oficial consolidada + novos figurinos aprovados dos integrantes.
 *    - Palco completo (`stage_master_composition`) e cenas coletivas (`scene_frame` com cantor + banda):
 *      identidade oficial do cantor + BandSheet consolidada + looks aprovados + plano geral aprovado (`ref-plano-geral-palco`) + cenário/microfone.
 * 3. Continuidade por produção:
 *    - Combina referências permanentes com looks, cenário, instrumentos e microfone da produção sem copiar roupas das pranchas permanentes.
 * 4. Limite de ingredientes do Flow:
 *    - Seleciona por relevância sem NUNCA descartar silenciosamente a identidade oficial e registra tudo em `deferredByLimit` + `warnings`.
 */
export function selectFlowIngredientsWithHierarchy(
  input: SelectFlowIngredientsInput,
): FlowIngredientSelectionResult {
  const fileExists = input.fileExistsFn ?? (() => true)
  const maxIngredients = Math.max(
    1,
    Math.floor(input.maxIngredients ?? DEFAULT_FLOW_IMAGE_MAX_INGREDIENTS),
  )
  const targetNode = input.graph.nodes[input.targetRefId] ?? null
  const targetNodeKind = input.targetNodeKind ?? targetNode?.nodeKind
  const normProfile = input.artistProfile ? normalizeArtistIdentityProfile(input.artistProfile) : null

  const candidates: Array<SelectedFlowIngredient & { insertionOrder: number }> = []
  const warnings: string[] = []
  let seq = 0

  const addCandidate = (
    item: Omit<SelectedFlowIngredient, 'fileName' | 'alias'> & { alias?: string },
  ) => {
    const cleanPath = item.localPath?.trim()
    if (!cleanPath || !fileExists(cleanPath)) return
    const graphNode = input.graph.nodes[item.refId] ?? null
    const alias =
      item.alias?.trim() ||
      resolveCanonicalIngredientAlias({
        refId: item.refId,
        ingredientType: item.ingredientType,
        graphNode,
        label: item.label,
      })
    candidates.push({
      ...item,
      alias,
      localPath: cleanPath,
      fileName: extractFileName(cleanPath),
      insertionOrder: seq++,
    })
  }

  const addFromGraphSource = (
    src: ReferenceSourceProvenance,
    opts: {
      priority: number
      mandatoryOfficialIdentity: boolean
      selectionReason: string
      overrideType?: FlowReferenceIngredientType
      overrideOrigin?: ArtistReferenceOrigin | 'project_derived'
      overrideLabel?: string
    },
  ) => {
    const node = input.graph.nodes[src.sourceRefId]
    const inferredType =
      opts.overrideType ??
      (node ? inferIngredientTypeForGraphNode(node) : 'other_derived')
    const isPerm =
      src.sourceNodeKind === 'permanent_singer_identity' ||
      src.sourceNodeKind === 'permanent_band_identity'
    addCandidate({
      refId: src.sourceRefId,
      label: opts.overrideLabel ?? node?.label ?? src.sourceRefId,
      sourceNodeKind: src.sourceNodeKind,
      ingredientType: inferredType,
      origin: opts.overrideOrigin ?? (isPerm ? 'user_official' : 'project_derived'),
      localPath: src.localPath,
      expectedSha256: src.sha256 || null,
      version: src.version,
      hierarchyPriority: opts.priority,
      mandatoryOfficialIdentity: opts.mandatoryOfficialIdentity,
      selectionReason: opts.selectionReason,
    })
  }

  const isNodeUsableForScene = (n: VisualReferenceDependencyNode | null | undefined): boolean => {
    if (!n || !n.currentLocalPath || !fileExists(n.currentLocalPath)) return false
    if (n.status === 'revision_required' || n.status === 'rejected' || n.staleUpstream) return false
    const isPerm =
      n.nodeKind === 'permanent_singer_identity' ||
      n.nodeKind === 'permanent_band_identity' ||
      n.status === 'permanent_registered'
    return isPerm || n.status === 'approved' || Boolean(n.pilotQcAcceptance?.accepted)
  }

  const findApprovedNodeByKind = (kind: VisualReferenceNodeKind): VisualReferenceDependencyNode | null => {
    const nodes = Object.values(input.graph.nodes).filter(
      (n) => n.nodeKind === kind && isNodeUsableForScene(n),
    )
    return nodes[0] ?? null
  }

  const findApprovedMicrophoneNode = (): VisualReferenceDependencyNode | null => {
    return (
      Object.values(input.graph.nodes).find(
        (n) => isMicrophoneNode(n) && isNodeUsableForScene(n),
      ) ?? null
    )
  }

  const findApprovedMusicianLookNode = (member: ArtistBandMember): VisualReferenceDependencyNode | null => {
    return (
      Object.values(input.graph.nodes).find(
        (n) =>
          n.nodeKind === 'musician_wardrobe' &&
          isNodeUsableForScene(n) &&
          matchBandMemberForNode(n, normProfile)?.id === member.id,
      ) ?? null
    )
  }

  const addApprovedGraphNode = (
    node: VisualReferenceDependencyNode | null,
    opts: {
      priority: number
      mandatoryOfficialIdentity: boolean
      selectionReason: string
      overrideType?: FlowReferenceIngredientType
    },
  ) => {
    if (!node || !node.currentLocalPath || !isNodeUsableForScene(node)) return
    const isPerm =
      node.nodeKind === 'permanent_singer_identity' ||
      node.nodeKind === 'permanent_band_identity' ||
      node.status === 'permanent_registered'
    addCandidate({
      refId: node.refId,
      label: node.label,
      sourceNodeKind: node.nodeKind,
      ingredientType: opts.overrideType ?? inferIngredientTypeForGraphNode(node),
      origin: isPerm ? 'user_official' : 'project_derived',
      localPath: node.currentLocalPath,
      expectedSha256: node.currentSha256 ?? null,
      version: node.currentVersion,
      hierarchyPriority: opts.priority,
      mandatoryOfficialIdentity: opts.mandatoryOfficialIdentity,
      selectionReason: opts.selectionReason,
    })
  }

  const singerOfficial = normProfile ? resolveSingerCanonicalOfficialAsset(normProfile, fileExists) : null
  const bandSheetOfficial = normProfile ? resolveBandConsolidatedSheetAsset(normProfile, fileExists) : null

  // =========================================================================
  // MODO A: GERAÇÃO DE REFERÊNCIA DO GRAFO (`reference_image`)
  // =========================================================================
  if (input.targetKind === 'reference_image') {
    if (targetNodeKind === 'singer_wardrobe' || targetNodeKind === 'singer_character_sheet') {
      // 1. Cantor: obrigatoriamente CharacterSheet oficial completo
      if (singerOfficial) {
        const permSingerNode = Object.values(input.graph.nodes).find(
          (n) => n.nodeKind === 'permanent_singer_identity',
        )
        addCandidate({
          refId: permSingerNode?.refId ?? 'perm-cantor-oficial',
          label: singerOfficial.label,
          sourceNodeKind: 'permanent_singer_identity',
          ingredientType: singerOfficial.ingredientType,
          origin: 'user_official',
          localPath: singerOfficial.localPath,
          expectedSha256:
            permSingerNode &&
            permSingerNode.currentLocalPath &&
            normalizePathKey(permSingerNode.currentLocalPath) === normalizePathKey(singerOfficial.localPath)
              ? permSingerNode.currentSha256 ?? null
              : null,
          version: permSingerNode?.currentVersion ?? 1,
          hierarchyPriority: 1,
          mandatoryOfficialIdentity: true,
          selectionReason: singerOfficial.selectionReason,
        })
      } else {
        for (const src of input.rawUpstreamSources.filter((s) => s.sourceNodeKind === 'permanent_singer_identity')) {
          addFromGraphSource(src, {
            priority: 1,
            mandatoryOfficialIdentity: true,
            overrideType: 'singer_character_sheet',
            selectionReason: 'Identidade permanente do cantor registrada no grafo.',
          })
        }
      }

      // Base de edição seletiva e/ou look aprovado do cantor (para singer_character_sheet)
      for (const src of input.rawUpstreamSources) {
        if (src.sourceNodeKind === 'permanent_singer_identity') continue
        const isEditSelf = Boolean(input.editExistingVersion && src.sourceRefId === input.targetRefId)
        addFromGraphSource(src, {
          priority: isEditSelf ? 2 : 2,
          mandatoryOfficialIdentity: false,
          overrideType: isEditSelf ? 'edit_base_version' : undefined,
          selectionReason: isEditSelf
            ? 'Versão atual da referência usada como base de edição seletiva.'
            : 'Look inédito da produção combinado com o CharacterSheet oficial do cantor.',
        })
      }

      // Reforço facial opcional do cantor (nunca substitui CharacterSheet)
      if (
        input.includeComplementaryFaceReinforcement &&
        normProfile?.primaryOfficialImagePath &&
        singerOfficial &&
        normalizePathKey(normProfile.primaryOfficialImagePath) !== normalizePathKey(singerOfficial.localPath)
      ) {
        addCandidate({
          refId: 'reinforce-cantor-face',
          label: `Reforço Facial Complementar — ${normProfile.stageName}`,
          sourceNodeKind: 'official_artist_asset',
          ingredientType: 'singer_face_reinforcement',
          origin: 'user_official',
          localPath: normProfile.primaryOfficialImagePath,
          expectedSha256: null,
          version: 1,
          hierarchyPriority: 8,
          mandatoryOfficialIdentity: false,
          selectionReason: 'Reforço facial complementar opcional (secundário ao CharacterSheet completo).',
        })
      }
    } else if (targetNodeKind === 'musician_wardrobe') {
      // 2. Músico individual: PRIORITARIAMENTE seu CharacterSheet individual completo!
      const member = matchBandMemberForNode(targetNode, normProfile)
      const musicianOfficial =
        member && normProfile
          ? resolveMusicianCanonicalOfficialAsset(member, normProfile, fileExists)
          : null

      if (musicianOfficial && member) {
        const permMusicianNode = input.rawUpstreamSources.find(
          (s) => s.sourceNodeKind === 'permanent_band_identity',
        )
        const sameAsGraphPerm =
          permMusicianNode &&
          normalizePathKey(permMusicianNode.localPath) === normalizePathKey(musicianOfficial.localPath)
        addCandidate({
          refId: permMusicianNode?.sourceRefId ?? `perm-musico-${toSlug(member.name)}`,
          label: musicianOfficial.label,
          sourceNodeKind: 'permanent_band_identity',
          ingredientType: musicianOfficial.ingredientType,
          origin: 'user_official',
          localPath: musicianOfficial.localPath,
          expectedSha256: sameAsGraphPerm ? permMusicianNode.sha256 : null,
          version: permMusicianNode?.version ?? 1,
          hierarchyPriority: 1,
          mandatoryOfficialIdentity: true,
          selectionReason: musicianOfficial.selectionReason,
        })

        // Instrumento oficial do músico (quando cadastrado como imagem própria separada)
        if (
          member.instrumentReferenceImagePath &&
          normalizePathKey(member.instrumentReferenceImagePath) !== normalizePathKey(musicianOfficial.localPath)
        ) {
          addCandidate({
            refId: `instrument-${member.id}`,
            label: `Instrumento Oficial — ${member.name}: ${member.officialInstrument || member.instrument}`,
            sourceNodeKind: 'official_artist_asset',
            ingredientType: 'official_instrument',
            origin: 'user_official',
            localPath: member.instrumentReferenceImagePath,
            expectedSha256: null,
            version: 1,
            hierarchyPriority: 3,
            mandatoryOfficialIdentity: false,
            selectionReason: 'Referência oficial do instrumento do músico.',
          })
        }

        // Recorte facial apenas como reforço complementar (se explicitamente solicitado OU se não há CharacterSheet e estamos usando recorte de corpo)
        const faceReinforcementPath = member.extractedFaceCropPath || member.primaryImagePath
        const needsFaceComplement =
          Boolean(faceReinforcementPath) &&
          normalizePathKey(faceReinforcementPath!) !== normalizePathKey(musicianOfficial.localPath) &&
          (input.includeComplementaryFaceReinforcement === true ||
            musicianOfficial.ingredientType === 'musician_body_instrument_crop')
        if (needsFaceComplement && faceReinforcementPath) {
          addCandidate({
            refId: `reinforce-face-${member.id}`,
            label: `Reforço Facial Complementar — ${member.name}`,
            sourceNodeKind: 'official_artist_asset',
            ingredientType: 'musician_face_reinforcement',
            origin: 'user_official',
            localPath: faceReinforcementPath,
            expectedSha256: null,
            version: 1,
            hierarchyPriority: musicianOfficial.isFullSheet ? 7 : 4,
            mandatoryOfficialIdentity: false,
            selectionReason: musicianOfficial.isFullSheet
              ? 'Recorte facial complementar secundário ao CharacterSheet individual completo.'
              : 'Recorte facial complementar pareado ao recorte corpo+instrumento (sem CharacterSheet individual).',
          })
        }
      } else {
        for (const src of input.rawUpstreamSources.filter((s) => s.sourceNodeKind === 'permanent_band_identity')) {
          addFromGraphSource(src, {
            priority: 1,
            mandatoryOfficialIdentity: true,
            selectionReason: 'Identidade permanente do músico registrada no grafo.',
          })
        }
      }

      // Base de edição seletiva e demais dependências explícitas no grafo (ex.: BandSheet consolidada).
      // Jamais descartar silenciosamente `perm-banda-sheet` quando vinculado no grafo de um músico individual
      // em geração completa; em edição localizada (`editExistingVersion: true`), quando já existem o
      // CharacterSheet oficial do músico + a imagem base atual da versão, focar estritamente nesses dois
      // ingredientes (com exclusão auditada explícita da BandSheet coletiva) para não diluir a edição cirúrgica.
      const addedMusicianOfficialPathKey = musicianOfficial
        ? normalizePathKey(musicianOfficial.localPath)
        : null
      const hasLocalizedEditSelfBase = Boolean(
        input.editExistingVersion &&
          input.rawUpstreamSources.some((s) => s.sourceRefId === input.targetRefId),
      )
      for (const src of input.rawUpstreamSources) {
        if (
          src.sourceNodeKind === 'permanent_band_identity' &&
          addedMusicianOfficialPathKey &&
          normalizePathKey(src.localPath) === addedMusicianOfficialPathKey
        ) {
          continue
        }
        const srcNode = input.graph.nodes[src.sourceRefId]
        const isConsolidatedBandSheet =
          src.sourceNodeKind === 'permanent_band_identity' &&
          (srcNode?.roleCategory === 'permanent_band_sheet' || src.sourceRefId === 'perm-banda-sheet')
        if (src.sourceNodeKind === 'permanent_band_identity' && !isConsolidatedBandSheet) {
          continue
        }
        if (isConsolidatedBandSheet && hasLocalizedEditSelfBase && musicianOfficial) {
          warnings.push(
            `Edição localizada (${input.targetRefId}): "${src.sourceRefId}" (BandSheet coletiva) dispensada explicitamente para manter foco estrito em CharacterSheet oficial do músico + imagem base atual.`,
          )
          continue
        }
        const isEditSelf = Boolean(input.editExistingVersion && src.sourceRefId === input.targetRefId)
        const isBandProductionLook = srcNode?.nodeKind === 'band_ensemble'
        addFromGraphSource(src, {
          priority: isEditSelf || isBandProductionLook ? 2 : isConsolidatedBandSheet ? 3 : 5,
          mandatoryOfficialIdentity: false,
          overrideType: isEditSelf
            ? 'edit_base_version'
            : isConsolidatedBandSheet
              ? 'band_sheet_consolidated'
              : undefined,
          selectionReason: isEditSelf
            ? 'Versão atual do músico usada como base de edição seletiva.'
            : isBandProductionLook
              ? 'Look da banda aprovado nesta produção: o integrante veste exatamente a mesma roupa.'
              : isConsolidatedBandSheet
                ? 'BandSheet oficial consolidada vinculada explicitamente no grafo como reforço de postura, escala e instrumento.'
                : 'Dependência derivada vinculada no grafo.',
        })
      }
    } else if (targetNodeKind === 'band_ensemble') {
      // 3. Banda completa: BandSheet oficial consolidada + novos figurinos aprovados dos integrantes!
      if (bandSheetOfficial) {
        const permBandSheetNode = Object.values(input.graph.nodes).find(
          (n) =>
            n.nodeKind === 'permanent_band_identity' &&
            (n.roleCategory === 'permanent_band_sheet' ||
              n.refId === 'perm-banda-sheet' ||
              (n.currentLocalPath &&
                normalizePathKey(n.currentLocalPath) === normalizePathKey(bandSheetOfficial.localPath))),
        )
        addCandidate({
          refId: permBandSheetNode?.refId ?? 'perm-banda-sheet',
          label: bandSheetOfficial.label,
          sourceNodeKind: 'permanent_band_identity',
          ingredientType: 'band_sheet_consolidated',
          origin: 'user_official',
          localPath: bandSheetOfficial.localPath,
          expectedSha256:
            permBandSheetNode &&
            permBandSheetNode.currentLocalPath &&
            normalizePathKey(permBandSheetNode.currentLocalPath) === normalizePathKey(bandSheetOfficial.localPath)
              ? permBandSheetNode.currentSha256 ?? null
              : null,
          version: permBandSheetNode?.currentVersion ?? 1,
          hierarchyPriority: 1,
          mandatoryOfficialIdentity: true,
          selectionReason:
            'BandSheet oficial consolidada da banda (identidade coletiva obrigatória para todos os integrantes e instrumentos).',
        })
      }

      // Novos figurinos individuais aprovados dos integrantes nesta produção (prioridade 2)
      const musicianLookSources = input.rawUpstreamSources.filter(
        (s) => s.sourceNodeKind === 'musician_wardrobe',
      )
      musicianLookSources.forEach((src, idx) => {
        addFromGraphSource(src, {
          priority: 2 + idx * 0.01,
          mandatoryOfficialIdentity: false,
          overrideType: 'musician_production_look',
          selectionReason:
            'Novo figurino aprovado do integrante nesta produção (combina identidade da BandSheet com o look inédito da Bíblia Visual).',
        })
      })

      // Base de edição seletiva da própria banda (se houver)
      for (const src of input.rawUpstreamSources) {
        if (input.editExistingVersion && src.sourceRefId === input.targetRefId) {
          addFromGraphSource(src, {
            priority: 2,
            mandatoryOfficialIdentity: false,
            overrideType: 'edit_base_version',
            selectionReason: 'Versão atual da composição da banda para edição seletiva.',
          })
        }
      }

      // Se NÃO houver BandSheet consolidada cadastrada, inclui os CharacterSheets individuais dos músicos como identidade oficial obrigatória!
      if (!bandSheetOfficial) {
        const permBandSources = input.rawUpstreamSources.filter(
          (s) => s.sourceNodeKind === 'permanent_band_identity',
        )
        permBandSources.forEach((src, idx) => {
          const node = input.graph.nodes[src.sourceRefId]
          const member = matchBandMemberForNode(node, normProfile)
          const resolved =
            member && normProfile
              ? resolveMusicianCanonicalOfficialAsset(member, normProfile, fileExists)
              : null
          if (resolved) {
            addCandidate({
              refId: src.sourceRefId,
              label: resolved.label,
              sourceNodeKind: 'permanent_band_identity',
              ingredientType: resolved.ingredientType,
              origin: 'user_official',
              localPath: resolved.localPath,
              expectedSha256:
                normalizePathKey(src.localPath) === normalizePathKey(resolved.localPath) ? src.sha256 : null,
              version: src.version,
              hierarchyPriority: 1 + idx * 0.01,
              mandatoryOfficialIdentity: true,
              selectionReason: `${resolved.selectionReason} (BandSheet consolidada não cadastrada).`,
            })
          } else {
            addFromGraphSource(src, {
              priority: 1 + idx * 0.01,
              mandatoryOfficialIdentity: true,
              selectionReason: 'Identidade permanente individual do músico (sem BandSheet consolidada).',
            })
          }
        })
      }
    } else if (targetNodeKind === 'stage_master_composition') {
      // 4. Plano Geral do Palco (Cantor + Banda + Cenário + Microfone):
      // Identidade oficial do cantor + BandSheet (se banda) + looks aprovados + cenário + microfone
      const hasBandInGraph =
        input.rawUpstreamSources.some(
          (s) =>
            s.sourceNodeKind === 'band_ensemble' ||
            s.sourceNodeKind === 'musician_wardrobe' ||
            s.sourceNodeKind === 'permanent_band_identity',
        ) || (normProfile?.bandMembers?.length ?? 0) > 0

      if (singerOfficial) {
        const permSingerNode = Object.values(input.graph.nodes).find(
          (n) => n.nodeKind === 'permanent_singer_identity',
        )
        addCandidate({
          refId: permSingerNode?.refId ?? 'perm-cantor-oficial',
          label: singerOfficial.label,
          sourceNodeKind: 'permanent_singer_identity',
          ingredientType: singerOfficial.ingredientType,
          origin: 'user_official',
          localPath: singerOfficial.localPath,
          expectedSha256:
            permSingerNode?.currentLocalPath &&
            normalizePathKey(permSingerNode.currentLocalPath) === normalizePathKey(singerOfficial.localPath)
              ? permSingerNode.currentSha256 ?? null
              : null,
          version: permSingerNode?.currentVersion ?? 1,
          hierarchyPriority: 1,
          mandatoryOfficialIdentity: true,
          selectionReason: 'Identidade oficial do cantor (CharacterSheet) preservada no plano geral do palco.',
        })
      }

      if (hasBandInGraph && bandSheetOfficial) {
        const permBandSheetNode = Object.values(input.graph.nodes).find(
          (n) => n.roleCategory === 'permanent_band_sheet' || n.refId === 'perm-banda-sheet',
        )
        addCandidate({
          refId: permBandSheetNode?.refId ?? 'perm-banda-sheet',
          label: bandSheetOfficial.label,
          sourceNodeKind: 'permanent_band_identity',
          ingredientType: 'band_sheet_consolidated',
          origin: 'user_official',
          localPath: bandSheetOfficial.localPath,
          expectedSha256:
            permBandSheetNode?.currentLocalPath &&
            normalizePathKey(permBandSheetNode.currentLocalPath) === normalizePathKey(bandSheetOfficial.localPath)
              ? permBandSheetNode.currentSha256 ?? null
              : null,
          version: permBandSheetNode?.currentVersion ?? 1,
          hierarchyPriority: 2,
          mandatoryOfficialIdentity: true,
          selectionReason: 'BandSheet consolidada garantindo fidelidade coletiva dos músicos no plano geral.',
        })
      }

      // Ingredientes de produção aprovados (cenário, look do cantor, banda completa, microfone)
      for (const src of input.rawUpstreamSources) {
        if (src.sourceNodeKind === 'permanent_singer_identity') {
          if (!singerOfficial) {
            addFromGraphSource(src, {
              priority: 1,
              mandatoryOfficialIdentity: true,
              selectionReason: 'Identidade permanente do cantor registrada no grafo.',
            })
          }
          continue
        }
        const priorityByKind: Partial<Record<VisualReferenceNodeKind, number>> = {
          primary_architecture: 2,
          singer_wardrobe: 2,
          singer_character_sheet: 2,
          band_ensemble: 3,
          musician_wardrobe: 3,
          permanent_band_identity: 4,
          vehicle_or_prop: 5,
          complementary_architecture: 6,
        }
        const isEditSelf = Boolean(input.editExistingVersion && src.sourceRefId === input.targetRefId)
        const srcNode = input.graph.nodes[src.sourceRefId]
        const isBandSheetDuplicate =
          src.sourceNodeKind === 'permanent_band_identity' &&
          (srcNode?.roleCategory === 'permanent_band_sheet' || src.sourceRefId === 'perm-banda-sheet') &&
          Boolean(bandSheetOfficial)
        if (isBandSheetDuplicate) continue
        addFromGraphSource(src, {
          priority: isEditSelf ? 2 : (priorityByKind[src.sourceNodeKind] ?? 6),
          mandatoryOfficialIdentity: false,
          overrideType: isEditSelf ? 'edit_base_version' : undefined,
          selectionReason: isEditSelf
            ? 'Versão atual do plano geral para edição seletiva.'
            : src.sourceNodeKind === 'permanent_band_identity'
              ? 'Ficha individual oficial do músico complementar à BandSheet (prioridade hierárquica 4).'
              : `Referência aprovada da produção combinada no plano geral do palco (${src.sourceNodeKind}).`,
        })
      }
    } else {
      // 5. Demais referências (cenário principal, 4 perspectivas, microfone, props, narrativa)
      input.rawUpstreamSources.forEach((src, idx) => {
        const isPerm =
          src.sourceNodeKind === 'permanent_singer_identity' ||
          src.sourceNodeKind === 'permanent_band_identity'
        const isEditSelf = Boolean(input.editExistingVersion && src.sourceRefId === input.targetRefId)
        addFromGraphSource(src, {
          priority: isPerm ? 1 : isEditSelf ? 2 : 3 + idx * 0.01,
          mandatoryOfficialIdentity: isPerm,
          overrideType: isEditSelf ? 'edit_base_version' : undefined,
          selectionReason: isEditSelf
            ? 'Versão atual usada como base de edição seletiva.'
            : 'Dependência visual direta registrada no grafo da produção.',
        })
      })
    }
  }

  let resolvedSceneCategory: SceneIngredientCategory | undefined
  let sceneUsesMicrophone = false
  let sceneHasSingerInBroll = false
  let sceneHasBandInBroll = false
  let sceneMusicianSoloMember: ArtistBandMember | null = null

  if (input.targetKind === 'scene_frame') {
    // =========================================================================
    // MODO B: GERAÇÃO DE FRAME DE CENA (`scene_frame` — 5 categorias oficiais)
    //   1. singer_solo      — CANTOR INDIVIDUAL
    //   2. musician_solo    — MÚSICO INDIVIDUAL
    //   3. band_full        — BANDA COMPLETA
    //   4. singer_with_band — CANTOR COM BANDA
    //   5. broll            — B-ROLL
    // =========================================================================
    const promptLower = (input.promptText ?? '').toLowerCase()
    const participants = (input.participants ?? []).map((p) => String(p ?? '').trim()).filter(Boolean)
    const instruments = (input.instruments ?? []).map((x) => String(x ?? '').trim()).filter(Boolean)

    const singerNameNorm = normProfile?.stageName ? normalizePersonToken(normProfile.stageName) : ''
    const singerInParticipants = participants.some((p) => {
      const pn = normalizePersonToken(p)
      if (!pn) return false
      if (singerNameNorm && (pn === singerNameNorm || pn.includes(singerNameNorm) || singerNameNorm.includes(pn))) {
        return true
      }
      return /\b(cantor|vocalista|singer|lead\s+vocal)\b/i.test(pn)
    })
    const bandWordInParticipants = participants.some((p) =>
      /\b(banda|band|ensemble|musicos|músicos)\b/i.test(p),
    )

    const membersFromParticipants = matchBandMembersFromParticipants(participants, normProfile)
    const membersFromSources: ArtistBandMember[] = []
    for (const src of input.rawUpstreamSources) {
      if (src.sourceNodeKind === 'musician_wardrobe' || src.sourceNodeKind === 'permanent_band_identity') {
        const node = input.graph.nodes[src.sourceRefId]
        if (node?.roleCategory === 'permanent_band_sheet' || node?.refId === 'perm-banda-sheet') continue
        const m = matchBandMemberForNode(node, normProfile)
        if (m && !membersFromSources.some((x) => x.id === m.id)) {
          membersFromSources.push(m)
        }
      }
    }
    const featuredMembers: ArtistBandMember[] = []
    for (const m of [...membersFromParticipants, ...membersFromSources]) {
      if (!featuredMembers.some((x) => x.id === m.id)) {
        featuredMembers.push(m)
      }
    }

    const singerSources = input.rawUpstreamSources.filter(
      (s) =>
        s.sourceNodeKind === 'permanent_singer_identity' ||
        s.sourceNodeKind === 'singer_wardrobe' ||
        s.sourceNodeKind === 'singer_character_sheet',
    )
    const bandEnsembleSources = input.rawUpstreamSources.filter(
      (s) => s.sourceNodeKind === 'band_ensemble',
    )
    const musicianLookSources = input.rawUpstreamSources.filter(
      (s) => s.sourceNodeKind === 'musician_wardrobe',
    )
    const individualPermMusicianSources = input.rawUpstreamSources.filter((s) => {
      if (s.sourceNodeKind !== 'permanent_band_identity') return false
      const n = input.graph.nodes[s.sourceRefId]
      return n?.roleCategory !== 'permanent_band_sheet' && s.sourceRefId !== 'perm-banda-sheet'
    })

    const hasSingerCue =
      input.sceneCategory === 'VOCAL_PERFORMANCE' ||
      singerInParticipants ||
      singerSources.length > 0 ||
      /\[cantor/i.test(promptLower) ||
      (Boolean(singerNameNorm) && normalizePersonToken(input.promptText ?? '').includes(singerNameNorm))

    const hasFullBandCue =
      bandEnsembleSources.length > 0 ||
      bandWordInParticipants ||
      featuredMembers.length >= 2 ||
      musicianLookSources.length >= 2 ||
      /\[banda\b/i.test(promptLower)

    const hasSingleMusicianCue =
      !hasFullBandCue &&
      (featuredMembers.length === 1 ||
        musicianLookSources.length === 1 ||
        individualPermMusicianSources.length === 1)

    const hasUsableBandIdentityForScene =
      Boolean(bandSheetOfficial) ||
      Object.values(input.graph.nodes).some(
        (n) =>
          (n.roleCategory === 'permanent_band_sheet' ||
            n.nodeKind === 'permanent_band_identity' ||
            n.nodeKind === 'band_ensemble') &&
          isNodeUsableForScene(n),
      )

    const isTightExtremeFaceCloseUp =
      /\b(extreme\s+close[-\s]?up|macro\s+close[-\s]?up|tight\s+close[-\s]?up\s+on\s+(?:face|eyes|lips))\b/i.test(
        promptLower,
      )

    const vocalSceneShowsStageOrInstrumentsDepth =
      hasSingerCue &&
      hasUsableBandIdentityForScene &&
      !isTightExtremeFaceCloseUp &&
      (input.rawUpstreamSources.some(
        (s) => s.sourceNodeKind === 'stage_master_composition' || s.sourceNodeKind === 'band_ensemble',
      ) ||
        /\b(stage|palco|band|banda|musicians?|m[uú]sicos?|drums?|drum\s*kit|bateria|piano|organ|hammond|keyboard|teclado|guitar|viol[aã]o|bass|baixo|amp(?:lifier)?s?|riser|live[_\s-]?show|concert|est[aá]dio|stadium|\[plano_geral_palco\]|\[banda\])\b/i.test(
          promptLower,
        ))

    if (input.sceneCategory === 'NARRATIVE_BROLL') {
      resolvedSceneCategory = 'broll'
      sceneHasSingerInBroll = singerInParticipants || singerSources.length > 0 || /\[cantor/i.test(promptLower)
      sceneHasBandInBroll =
        hasFullBandCue ||
        featuredMembers.length > 0 ||
        musicianLookSources.length > 0 ||
        input.rawUpstreamSources.some((s) => s.sourceNodeKind === 'stage_master_composition')
    } else if (
      hasSingerCue &&
      (hasFullBandCue || hasSingleMusicianCue || vocalSceneShowsStageOrInstrumentsDepth)
    ) {
      resolvedSceneCategory = 'singer_with_band'
    } else if (hasSingerCue) {
      resolvedSceneCategory = 'singer_solo'
    } else if (hasFullBandCue) {
      resolvedSceneCategory = 'band_full'
    } else if (hasSingleMusicianCue) {
      resolvedSceneCategory = 'musician_solo'
      sceneMusicianSoloMember = featuredMembers[0] ?? null
    } else if (input.sceneCategory === 'INSTRUMENTAL_PERFORMANCE') {
      resolvedSceneCategory = 'band_full'
    } else {
      resolvedSceneCategory = 'broll'
    }

    const approvedMicNode = findApprovedMicrophoneNode()
    const officialMicAsset =
      normProfile?.referenceMicrophones?.find(
        (m) => m.referenceImagePath && fileExists(m.referenceImagePath),
      ) ?? null
    const micExplicitlyNegated = /\b(without\s+(?:a\s+)?mic(?:rophone)?|no\s+microphone|sem\s+microfone|a\s+cappella)\b/i.test(
      promptLower,
    )
    const micMentionedInScene =
      input.rawUpstreamSources.some((s) => isMicrophoneNode(input.graph.nodes[s.sourceRefId])) ||
      /\b(microphone|microfone|condenser|shockmount|pedestal|mic\b)\b/i.test(promptLower) ||
      instruments.some((x) => /microfone|microphone|mic/i.test(x))
    sceneUsesMicrophone =
      input.usesMicrophone !== undefined
        ? input.usesMicrophone
        : !micExplicitlyNegated &&
          (micMentionedInScene ||
            ((resolvedSceneCategory === 'singer_solo' || resolvedSceneCategory === 'singer_with_band') &&
              Boolean(approvedMicNode || officialMicAsset)))

    const addSingerOfficialSheet = (priority: number) => {
      const permSingerNode = Object.values(input.graph.nodes).find(
        (n) => n.nodeKind === 'permanent_singer_identity',
      )
      if (singerOfficial) {
        addCandidate({
          refId: permSingerNode?.refId ?? 'perm-cantor-oficial',
          alias: '[cantor_character_sheet_oficial]',
          label: singerOfficial.label,
          sourceNodeKind: 'permanent_singer_identity',
          ingredientType: singerOfficial.ingredientType,
          origin: 'user_official',
          localPath: singerOfficial.localPath,
          expectedSha256:
            permSingerNode?.currentLocalPath &&
            normalizePathKey(permSingerNode.currentLocalPath) === normalizePathKey(singerOfficial.localPath)
              ? permSingerNode.currentSha256 ?? null
              : null,
          version: permSingerNode?.currentVersion ?? 1,
          hierarchyPriority: priority,
          mandatoryOfficialIdentity: true,
          selectionReason: 'CharacterSheet oficial completo do cantor (obrigatório para fidelidade física).',
        })
      } else if (permSingerNode && isNodeUsableForScene(permSingerNode)) {
        addApprovedGraphNode(permSingerNode, {
          priority,
          mandatoryOfficialIdentity: true,
          overrideType: 'singer_character_sheet',
          selectionReason: 'Identidade permanente oficial do cantor registrada no grafo.',
        })
      }
    }

    const addBandOfficialSheet = (priority: number, mandatory: boolean) => {
      const permBandSheetNode = Object.values(input.graph.nodes).find(
        (n) => n.roleCategory === 'permanent_band_sheet' || n.refId === 'perm-banda-sheet',
      )
      if (bandSheetOfficial) {
        addCandidate({
          refId: permBandSheetNode?.refId ?? 'perm-banda-sheet',
          alias: '[banda_sheet_oficial]',
          label: bandSheetOfficial.label,
          sourceNodeKind: 'permanent_band_identity',
          ingredientType: 'band_sheet_consolidated',
          origin: 'user_official',
          localPath: bandSheetOfficial.localPath,
          expectedSha256:
            permBandSheetNode?.currentLocalPath &&
            normalizePathKey(permBandSheetNode.currentLocalPath) === normalizePathKey(bandSheetOfficial.localPath)
              ? permBandSheetNode.currentSha256 ?? null
              : null,
          version: permBandSheetNode?.currentVersion ?? 1,
          hierarchyPriority: priority,
          mandatoryOfficialIdentity: mandatory,
          selectionReason: 'BandSheet oficial consolidada (identidade coletiva obrigatória da banda).',
        })
      } else if (permBandSheetNode && isNodeUsableForScene(permBandSheetNode)) {
        addApprovedGraphNode(permBandSheetNode, {
          priority,
          mandatoryOfficialIdentity: mandatory,
          overrideType: 'band_sheet_consolidated',
          selectionReason: 'BandSheet permanente registrada no grafo.',
        })
      }
    }

    const addMusicianOfficialAssets = (
      member: ArtistBandMember,
      priority: number,
      mandatory: boolean,
    ) => {
      if (!normProfile) return
      const resolved = resolveMusicianCanonicalOfficialAsset(member, normProfile, fileExists)
      const permMusicianNode = Object.values(input.graph.nodes).find(
        (n) =>
          n.nodeKind === 'permanent_band_identity' &&
          n.roleCategory !== 'permanent_band_sheet' &&
          matchBandMemberForNode(n, normProfile)?.id === member.id,
      )
      if (resolved) {
        addCandidate({
          refId: permMusicianNode?.refId ?? `perm-musico-${toSlug(member.name)}`,
          label: resolved.label,
          sourceNodeKind: 'permanent_band_identity',
          ingredientType: resolved.ingredientType,
          origin: 'user_official',
          localPath: resolved.localPath,
          expectedSha256:
            permMusicianNode?.currentLocalPath &&
            normalizePathKey(permMusicianNode.currentLocalPath) === normalizePathKey(resolved.localPath)
              ? permMusicianNode.currentSha256 ?? null
              : null,
          version: permMusicianNode?.currentVersion ?? 1,
          hierarchyPriority: priority,
          mandatoryOfficialIdentity: mandatory,
          selectionReason: resolved.selectionReason,
        })
      } else if (permMusicianNode && isNodeUsableForScene(permMusicianNode)) {
        addApprovedGraphNode(permMusicianNode, {
          priority,
          mandatoryOfficialIdentity: mandatory,
          overrideType: 'musician_character_sheet',
          selectionReason: `CharacterSheet permanente individual de ${member.name}.`,
        })
      }

      // Instrumento oficial separado do músico, quando cadastrado
      if (member.instrumentReferenceImagePath && fileExists(member.instrumentReferenceImagePath)) {
        addCandidate({
          refId: `instrument-${member.id}`,
          label: `Instrumento Oficial — ${member.name}: ${member.officialInstrument || member.instrument}`,
          sourceNodeKind: 'official_artist_asset',
          ingredientType: 'official_instrument',
          origin: 'user_official',
          localPath: member.instrumentReferenceImagePath,
          expectedSha256: null,
          version: 1,
          hierarchyPriority: priority + 1.5,
          mandatoryOfficialIdentity: false,
          selectionReason: `Instrumento oficial cadastrado para ${member.name}.`,
        })
      } else if (normProfile.referenceInstruments?.length) {
        const instSlug = normalizePersonToken(member.officialInstrument || member.instrument)
        const matchedEq = normProfile.referenceInstruments.find((eq) => {
          if (!eq.referenceImagePath || !fileExists(eq.referenceImagePath)) return false
          const eqBlob = normalizePersonToken(`${eq.name} ${eq.category} ${eq.ownerRole ?? ''}`)
          return Boolean(instSlug && (eqBlob.includes(instSlug) || instSlug.includes(normalizePersonToken(eq.name))))
        })
        if (matchedEq?.referenceImagePath) {
          addCandidate({
            refId: `instrument-${matchedEq.id}`,
            label: `Instrumento Oficial — ${matchedEq.name}`,
            sourceNodeKind: 'official_artist_asset',
            ingredientType: 'official_instrument',
            origin: 'user_official',
            localPath: matchedEq.referenceImagePath,
            expectedSha256: null,
            version: 1,
            hierarchyPriority: priority + 1.5,
            mandatoryOfficialIdentity: false,
            selectionReason: `Instrumento oficial "${matchedEq.name}" vinculado ao cadastro do artista.`,
          })
        }
      }
    }

    const isElevatedAuditoriumOrEmptyTheaterPrimaryArch = (
      node: VisualReferenceDependencyNode | null | undefined,
    ): boolean => {
      if (!node || node.nodeKind !== 'primary_architecture') return false
      const blob = `${node.refId} ${node.label} ${node.bracketTag ?? ''}`
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
      return /\b(teatro|theater|theatre|auditorio|auditorium|balcao|balcoes|balcony|plateia|ferradura|horseshoe|palco\s+vazio|empty\s+stage|teatro[-_\s]frontal)\b/.test(
        blob,
      )
    }
    const approvedStageMasterForOnStagePerf =
      input.targetKind === 'scene_frame' && resolvedSceneCategory !== 'broll'
        ? findApprovedNodeByKind('stage_master_composition')
        : null
    const promptRequestsWideAuditoriumReverse =
      /\b(wide\s+(?:auditorium|balcony|hall|establishing|reverse)|from\s+the\s+balcony|upper\s+balcony\s+view|empty\s+auditorium)\b/i.test(
        promptLower,
      )
    // BUG-P08-09: Em cenas de performance SOBRE O PALCO (`VOCAL_PERFORMANCE` / `INSTRUMENTAL_PERFORMANCE`),
    // quando já existe um `stage_master_composition` aprovado (ex.: `ref-p06-palco-completo_v1`),
    // NÃO anexar junto um `primary_architecture` de teatro/auditório/balcão com palco vazio
    // (ex.: `ref-p06-teatro-frontal_v2`), que força o gerador a colar o artista no balcão acima da plateia
    // ou esvaziar instrumentos no fundo. O `stage_master_composition` já embute a arquitetura aprovada na escala do palco.
    const shouldSkipWideTheaterPrimaryArch = (
      node: VisualReferenceDependencyNode | null | undefined,
    ): boolean =>
      Boolean(
        approvedStageMasterForOnStagePerf &&
          !promptRequestsWideAuditoriumReverse &&
          isElevatedAuditoriumOrEmptyTheaterPrimaryArch(node),
      )

    const addApprovedScenarioFallbackIfMissing = (priority: number) => {
      const hasLinkedScenario = input.rawUpstreamSources.some(
        (s) =>
          s.sourceNodeKind === 'complementary_architecture' ||
          (s.sourceNodeKind === 'primary_architecture' &&
            !shouldSkipWideTheaterPrimaryArch(input.graph.nodes[s.sourceRefId])),
      )
      if (!hasLinkedScenario) {
        const primary = findApprovedNodeByKind('primary_architecture')
        if (primary && !shouldSkipWideTheaterPrimaryArch(primary)) {
          addApprovedGraphNode(primary, {
            priority,
            mandatoryOfficialIdentity: false,
            selectionReason: 'Cenário principal aprovado incluído automaticamente para continuidade espacial.',
          })
        } else if (approvedStageMasterForOnStagePerf) {
          addApprovedGraphNode(approvedStageMasterForOnStagePerf, {
            priority,
            mandatoryOfficialIdentity: false,
            selectionReason:
              'Plano geral aprovado de palco (stage_master_composition) usado como arquitetura em escala de palco (evita conflito de perspectiva de balcão/palco vazio).',
          })
        }
      }
    }

    const addApprovedMicrophoneIfUsed = (priority: number) => {
      if (!sceneUsesMicrophone) return
      const linkedMic = input.rawUpstreamSources.find((s) => isMicrophoneNode(input.graph.nodes[s.sourceRefId]))
      if (linkedMic) {
        addFromGraphSource(linkedMic, {
          priority,
          mandatoryOfficialIdentity: false,
          overrideType: 'production_microphone_or_prop',
          selectionReason: 'Microfone aprovado vinculado à cena.',
        })
      } else if (approvedMicNode) {
        addApprovedGraphNode(approvedMicNode, {
          priority,
          mandatoryOfficialIdentity: false,
          overrideType: 'production_microphone_or_prop',
          selectionReason: 'Microfone aprovado da produção incluído automaticamente.',
        })
      } else if (officialMicAsset?.referenceImagePath) {
        addCandidate({
          refId: `mic-${officialMicAsset.id}`,
          alias: '[microfone]',
          label: `Microfone Oficial — ${officialMicAsset.name}`,
          sourceNodeKind: 'official_artist_asset',
          ingredientType: 'official_microphone',
          origin: 'user_official',
          localPath: officialMicAsset.referenceImagePath,
          expectedSha256: null,
          version: 1,
          hierarchyPriority: priority,
          mandatoryOfficialIdentity: false,
          selectionReason: 'Microfone oficial cadastrado no perfil do artista.',
        })
      }
    }

    // A close/solo still needs the physical layout even when its planned references only include a look
    // and a camera perspective. Prefer it over optional repetitions, never over mandatory identity.
    if (input.stagePlacementRequired && approvedStageMasterForOnStagePerf &&
        (resolvedSceneCategory === 'singer_solo' || resolvedSceneCategory === 'musician_solo')) {
      addApprovedGraphNode(approvedStageMasterForOnStagePerf, {
        priority: 3.6,
        mandatoryOfficialIdentity: false,
        selectionReason: 'Plano geral aprovado como âncora da posição física no piso do palco, sem copiar o enquadramento.',
      })
    }

    if (resolvedSceneCategory === 'singer_solo') {
      // CANTOR INDIVIDUAL:
      // 1. CharacterSheet oficial completo do cantor
      addSingerOfficialSheet(1)
      // 2. Look aprovado da produção
      const approvedLook = findApprovedNodeByKind('singer_wardrobe')
      if (approvedLook) {
        addApprovedGraphNode(approvedLook, {
          priority: 2,
          mandatoryOfficialIdentity: false,
          selectionReason: 'Look aprovado do cantor nesta produção (obrigatório para CANTOR INDIVIDUAL).',
        })
      }
      // 3. Prancha de continuidade com o novo figurino
      const approvedSheet = findApprovedNodeByKind('singer_character_sheet')
      if (approvedSheet) {
        addApprovedGraphNode(approvedSheet, {
          priority: 2.1,
          mandatoryOfficialIdentity: false,
          selectionReason: 'Prancha de continuidade do cantor com o novo figurino (obrigatória para CANTOR INDIVIDUAL).',
        })
      }
      // 4. Cenário ou perspectiva correspondente à câmera
      addApprovedScenarioFallbackIfMissing(3.2)
      // 5. Microfone aprovado, quando utilizado
      addApprovedMicrophoneIfUsed(3.5)
    } else if (resolvedSceneCategory === 'musician_solo') {
      // MÚSICO INDIVIDUAL:
      // 1. CharacterSheet individual completo (+ instrumento oficial quando cadastrado)
      if (sceneMusicianSoloMember) {
        addMusicianOfficialAssets(sceneMusicianSoloMember, 1, true)
        // 2. Look aprovado da produção do músico
        const lookNode = findApprovedMusicianLookNode(sceneMusicianSoloMember)
        if (lookNode) {
          addApprovedGraphNode(lookNode, {
            priority: 2,
            mandatoryOfficialIdentity: false,
            selectionReason: `Look aprovado de ${sceneMusicianSoloMember.name} nesta produção (obrigatório para MÚSICO INDIVIDUAL).`,
          })
        }
      } else {
        for (const src of individualPermMusicianSources) {
          addFromGraphSource(src, {
            priority: 1,
            mandatoryOfficialIdentity: true,
            overrideType: 'musician_character_sheet',
            selectionReason: 'CharacterSheet individual do músico vinculado à cena.',
          })
        }
      }
      // 3. Perspectiva correspondente do cenário
      addApprovedScenarioFallbackIfMissing(3.2)
    } else if (resolvedSceneCategory === 'band_full') {
      // BANDA COMPLETA:
      // 1. BandSheet oficial (ou CharacterSheets individuais se não houver BandSheet)
      if (bandSheetOfficial) {
        addBandOfficialSheet(1, true)
      } else {
        featuredMembers.forEach((m, i) => addMusicianOfficialAssets(m, 1 + i * 0.05, true))
      }
      // 2. Banda harmonizada com os novos figurinos
      const approvedBandEnsemble = findApprovedNodeByKind('band_ensemble')
      if (approvedBandEnsemble) {
        addApprovedGraphNode(approvedBandEnsemble, {
          priority: 2,
          mandatoryOfficialIdentity: false,
          selectionReason: 'Banda harmonizada com os novos figurinos (obrigatória para BANDA COMPLETA).',
        })
      }
      // 3. Plano geral da produção
      const approvedStageWide = findApprovedNodeByKind('stage_master_composition')
      if (approvedStageWide) {
        addApprovedGraphNode(approvedStageWide, {
          priority: 2.2,
          mandatoryOfficialIdentity: false,
          selectionReason: 'Plano geral aprovado da produção (obrigatório para BANDA COMPLETA).',
        })
      }
      // 4. Cenário aprovado
      addApprovedScenarioFallbackIfMissing(3.2)
      // 5. Músicos em destaque (ex.: dupla de violonistas em I01) — preserva looks e sheets individuais dentro do teto
      featuredMembers.forEach((m, i) => {
        const lookNode = findApprovedMusicianLookNode(m)
        if (lookNode) {
          addApprovedGraphNode(lookNode, {
            priority: 3.4 + i * 0.05,
            mandatoryOfficialIdentity: false,
            selectionReason: `Look aprovado do músico em destaque (${m.name}).`,
          })
        }
        if (bandSheetOfficial) {
          addMusicianOfficialAssets(m, 4.2 + i * 0.05, false)
        }
      })
    } else if (resolvedSceneCategory === 'singer_with_band') {
      // CANTOR COM BANDA:
      // 1. CharacterSheet oficial do cantor
      addSingerOfficialSheet(1)
      // 2. BandSheet oficial (e CharacterSheet individual quando há 1 músico específico contracenando)
      if (bandSheetOfficial) {
        addBandOfficialSheet(1.1, true)
      }
      if (featuredMembers.length === 1) {
        addMusicianOfficialAssets(featuredMembers[0]!, 1.2, !bandSheetOfficial)
      } else if (!bandSheetOfficial) {
        const fallbackMembers =
          featuredMembers.length > 0
            ? featuredMembers
            : (normProfile?.bandMembers ?? []).filter((m) => m.activeInDefaultLineup !== false).slice(0, 3)
        if (fallbackMembers.length > 0) {
          fallbackMembers.forEach((m, i) => addMusicianOfficialAssets(m, 1.2 + i * 0.05, true))
        } else {
          Object.values(input.graph.nodes)
            .filter((n) => n.nodeKind === 'permanent_band_identity' && isNodeUsableForScene(n))
            .slice(0, 2)
            .forEach((n, i) =>
              addApprovedGraphNode(n, {
                priority: 1.2 + i * 0.05,
                mandatoryOfficialIdentity: true,
                overrideType: 'musician_character_sheet',
                selectionReason: 'Identidade permanente de músico cadastrada no grafo.',
              }),
            )
        }
      }
      // 3. Look aprovado do cantor
      const approvedSingerLook = findApprovedNodeByKind('singer_wardrobe')
      if (approvedSingerLook) {
        addApprovedGraphNode(approvedSingerLook, {
          priority: 2,
          mandatoryOfficialIdentity: false,
          selectionReason: 'Look aprovado do cantor (obrigatório para CANTOR COM BANDA).',
        })
      }
      // 4. Banda harmonizada com os novos figurinos
      const approvedBandEnsemble = findApprovedNodeByKind('band_ensemble')
      if (approvedBandEnsemble) {
        addApprovedGraphNode(approvedBandEnsemble, {
          priority: 2.2,
          mandatoryOfficialIdentity: false,
          selectionReason: 'Banda harmonizada com os novos figurinos (obrigatória para CANTOR COM BANDA).',
        })
      }
      // 5. Plano geral aprovado com todos posicionados
      const approvedStageWide = findApprovedNodeByKind('stage_master_composition')
      if (approvedStageWide) {
        addApprovedGraphNode(approvedStageWide, {
          priority: 2.4,
          mandatoryOfficialIdentity: false,
          selectionReason: 'Plano geral aprovado com cantor e banda posicionados (obrigatório para CANTOR COM BANDA).',
        })
      }
      // 6. Microfone aprovado (obrigatório quando utilizado — priorizado antes de reforços secundários!)
      addApprovedMicrophoneIfUsed(2.45)
      // 7. Cenário / perspectiva da câmera (obrigatório)
      // BUG-P08-09: Quando o `primary_architecture` é plano amplo vazio de teatro/balcão e há
      // `stage_master_composition` aprovado, evitar anexar o teatro frontal vazio.
      const firstLinkedScenario = input.rawUpstreamSources.find(
        (s) =>
          s.sourceNodeKind === 'complementary_architecture' ||
          (s.sourceNodeKind === 'primary_architecture' &&
            !shouldSkipWideTheaterPrimaryArch(input.graph.nodes[s.sourceRefId])),
      )
      if (firstLinkedScenario) {
        addFromGraphSource(firstLinkedScenario, {
          priority: 2.5,
          mandatoryOfficialIdentity: false,
          selectionReason: 'Perspectiva principal de cenário vinculada à cena (obrigatória para CANTOR COM BANDA).',
        })
      } else {
        addApprovedScenarioFallbackIfMissing(2.5)
      }
      // 8. Look individual de músico específico contracenando (reforço de continuidade dentro do teto)
      featuredMembers.forEach((m, i) => {
        const lookNode = findApprovedMusicianLookNode(m)
        if (lookNode) {
          addApprovedGraphNode(lookNode, {
            priority: 3.2 + i * 0.05,
            mandatoryOfficialIdentity: false,
            selectionReason: `Look aprovado do músico participante (${m.name}).`,
          })
        }
      })
      // 9. Prancha de continuidade do cantor (reforço adicional quando couber no teto)
      const approvedSingerSheet = findApprovedNodeByKind('singer_character_sheet')
      if (approvedSingerSheet) {
        addApprovedGraphNode(approvedSingerSheet, {
          priority: 3.4,
          mandatoryOfficialIdentity: false,
          selectionReason: 'Prancha de continuidade do cantor com novo figurino.',
        })
      }
    } else {
      // B-ROLL: apenas referências relevantes à narrativa e continuidade daquela cena;
      // se o B-roll inclui explicitamente o cantor ou a banda (ex.: plano geral de abertura/fechamento),
      // garante a identidade oficial correspondente para nunca descaracterizá-los.
      if (sceneHasSingerInBroll) {
        addSingerOfficialSheet(1)
      }
      if (sceneHasBandInBroll) {
        addBandOfficialSheet(1.1, true)
      }
    }

    // Referências explicitamente vinculadas à cena (preserva perspectivas da câmera, props, etc.)
    input.rawUpstreamSources.forEach((src, idx) => {
      // BUG-P08-09: Em performance sobre o palco com `stage_master_composition` aprovado,
      // não injetar `primary_architecture` de teatro/balcão vazio em conflito de escala.
      if (shouldSkipWideTheaterPrimaryArch(input.graph.nodes[src.sourceRefId])) {
        return
      }
      const node = input.graph.nodes[src.sourceRefId]
      const isBandSheetSrc =
        node?.roleCategory === 'permanent_band_sheet' ||
        src.sourceRefId === 'perm-banda-sheet' ||
        (Boolean(bandSheetOfficial) &&
          normalizePathKey(src.localPath) === normalizePathKey(bandSheetOfficial!.localPath))

      // BUG-P08-13: Em MÚSICO INDIVIDUAL (`musician_solo`), quando o músico já possui CharacterSheet individual
      // selecionado, NÃO anexar a BandSheet coletiva de 5 integrantes (que polui o close solo com figurinos pretos
      // legados e força enquadramento aberto de corpo inteiro).
      if (resolvedSceneCategory === 'musician_solo' && isBandSheetSrc) {
        const hasIndividualMusicianCandidate = candidates.some(
          (c) =>
            c.ingredientType === 'musician_character_sheet' ||
            c.ingredientType === 'musician_body_instrument_crop',
        )
        if (hasIndividualMusicianCandidate) {
          return
        }
        addFromGraphSource(src, {
          priority: 5.5 + idx * 0.01,
          mandatoryOfficialIdentity: false,
          overrideType: 'band_sheet_consolidated',
          selectionReason: 'BandSheet vinculada como fallback de continuidade em cena de músico individual sem ficha própria.',
        })
        return
      }

      const priorityByKind: Partial<Record<VisualReferenceNodeKind, number>> = {
        permanent_singer_identity: 1,
        permanent_band_identity: resolvedSceneCategory === 'band_full' && !isBandSheetSrc ? 4.3 : 1.1,
        singer_wardrobe: 2,
        singer_character_sheet: 2.1,
        band_ensemble: 2.2,
        stage_master_composition: resolvedSceneCategory === 'musician_solo' ? 5.2 : 2.3,
        musician_wardrobe: resolvedSceneCategory === 'musician_solo' ? 2 : 3.4,
        complementary_architecture: 2.4,
        primary_architecture: 2.45,
        vehicle_or_prop: isMicrophoneNode(node) ? 2.5 : 3.8,
      }
      const isPermMandatory =
        src.sourceNodeKind === 'permanent_singer_identity' ||
        (src.sourceNodeKind === 'permanent_band_identity' &&
          (resolvedSceneCategory === 'musician_solo' || isBandSheetSrc))
      addFromGraphSource(src, {
        priority: (priorityByKind[src.sourceNodeKind] ?? 5) + idx * 0.01,
        mandatoryOfficialIdentity: isPermMandatory,
        selectionReason: 'Referência vinculada e aprovada para a cena.',
      })
    })
  }

  // =========================================================================
  // DEDUPLICAÇÃO POR CAMINHO (preserva a entrada de maior prioridade / obrigatória)
  // =========================================================================
  const bestByPath = new Map<string, SelectedFlowIngredient & { insertionOrder: number }>()
  for (const cand of candidates) {
    const key = normalizePathKey(cand.localPath)
    const prev = bestByPath.get(key)
    if (!prev) {
      bestByPath.set(key, cand)
      continue
    }
    const candBetter =
      (cand.mandatoryOfficialIdentity && !prev.mandatoryOfficialIdentity) ||
      (cand.mandatoryOfficialIdentity === prev.mandatoryOfficialIdentity &&
        cand.hierarchyPriority < prev.hierarchyPriority)
    if (candBetter) {
      bestByPath.set(key, cand)
    }
  }

  const ordered = [...bestByPath.values()].sort((a, b) => {
    if (a.mandatoryOfficialIdentity !== b.mandatoryOfficialIdentity) {
      return a.mandatoryOfficialIdentity ? -1 : 1
    }
    if (a.hierarchyPriority !== b.hierarchyPriority) {
      return a.hierarchyPriority - b.hierarchyPriority
    }
    return a.insertionOrder - b.insertionOrder
  })

  // =========================================================================
  // APLICAÇÃO DO LIMITE DE INGREDIENTES DO GOOGLE FLOW SEM DESCARTAR IDENTIDADE OFICIAL
  // =========================================================================
  const selected: SelectedFlowIngredient[] = []
  const deferredByLimit: AiStudioDeferredFlowReferenceEntry[] = []
  const usedAliases = new Set<string>()

  const mandatoryCount = ordered.filter((c) => c.mandatoryOfficialIdentity).length
  let officialIdentityPreserved = true

  for (const item of ordered) {
    const { insertionOrder: _drop, ...cleanBase } = item
    if (selected.length < maxIngredients) {
      // Garantir alias único entre os ingredientes efetivamente selecionados
      let uniqueAlias = cleanBase.alias
      if (usedAliases.has(uniqueAlias.toLowerCase())) {
        const inner = uniqueAlias.replace(/^\[|\]$/g, '')
        let suffix = 2
        while (usedAliases.has(`[${inner}_${suffix}]`.toLowerCase())) {
          suffix += 1
        }
        uniqueAlias = `[${inner}_${suffix}]`
      }
      usedAliases.add(uniqueAlias.toLowerCase())
      selected.push({ ...cleanBase, alias: uniqueAlias })
    } else {
      if (item.mandatoryOfficialIdentity) {
        officialIdentityPreserved = false
      }
      deferredByLimit.push({
        refId: item.refId,
        label: item.label,
        fileName: item.fileName,
        ingredientType: item.ingredientType,
        origin: item.origin,
        originalPath: item.localPath,
        mandatoryOfficialIdentity: item.mandatoryOfficialIdentity,
        deferReason: item.mandatoryOfficialIdentity
          ? `Limite técnico do Google Flow (${maxIngredients} ingredientes) excedido mesmo após priorizar identidades oficiais (${mandatoryCount} obrigatórias).`
          : `Priorizado fora do teto de ${maxIngredients} ingredientes do Google Flow; identidades oficiais e referências mais relevantes foram mantidas.`,
      })
    }
  }

  if (deferredByLimit.length > 0) {
    const deferredNames = deferredByLimit.map((d) => `${d.label} [${d.ingredientType}]`).join('; ')
    if (!officialIdentityPreserved) {
      warnings.push(
        `OFFICIAL_IDENTITY_EXCEEDS_FLOW_CAP: O limite de ${maxIngredients} ingredientes do Google Flow foi insuficiente para todas as identidades oficiais obrigatórias. Itens adiados: ${deferredNames}.`,
      )
    } else {
      warnings.push(
        `FLOW_INGREDIENT_LIMIT_APPLIED: Selecionados os ${selected.length} ingredientes mais relevantes (preservando 100% da identidade oficial). Adiados pelo limite (${maxIngredients}): ${deferredNames}.`,
      )
    }
  }

  // =========================================================================
  // AUDITORIA OBRIGATÓRIA POR CATEGORIA (somente para `scene_frame`)
  // =========================================================================
  let mandatoryAudit: SceneMandatoryIngredientAudit | undefined
  if (input.targetKind === 'scene_frame' && resolvedSceneCategory) {
    const graphNodes = Object.values(input.graph.nodes)
    const isInitialOrActiveGraphNode = (n: VisualReferenceDependencyNode) =>
      n.referenceTier == null ||
      n.referenceTier === 'indispensable_initial' ||
      n.referenceTier === 'permanent_existing' ||
      isNodeUsableForScene(n)
    const hasGraphKind = (kind: VisualReferenceNodeKind) =>
      graphNodes.some((n) => n.nodeKind === kind && isInitialOrActiveGraphNode(n))
    const hasGraphMic =
      graphNodes.some((n) => isMicrophoneNode(n) && isInitialOrActiveGraphNode(n)) ||
      Boolean(
        normProfile?.referenceMicrophones?.some(
          (m) => Boolean(m.referenceImagePath) && fileExists(m.referenceImagePath!),
        ),
      )

    const matchSelected = (pred: (s: SelectedFlowIngredient) => boolean) =>
      selected.filter(pred).map((s) => s.refId)

    const singerSheetIds = matchSelected(
      (s) => s.ingredientType === 'singer_character_sheet' || s.ingredientType === 'singer_primary_official',
    )
    const singerLookIds = matchSelected((s) => s.ingredientType === 'singer_production_look')
    const singerContinuitySheetIds = matchSelected((s) => s.ingredientType === 'singer_production_sheet')
    const musicianSheetIds = matchSelected(
      (s) =>
        s.ingredientType === 'musician_character_sheet' ||
        s.ingredientType === 'musician_body_instrument_crop',
    )
    const musicianLookIds = matchSelected((s) => s.ingredientType === 'musician_production_look')
    const bandSheetIds = matchSelected((s) => s.ingredientType === 'band_sheet_consolidated')
    const bandEnsembleIds = matchSelected((s) => s.ingredientType === 'band_ensemble_production')
    const stageWideIds = matchSelected((s) => s.ingredientType === 'stage_wide_master')
    const scenarioIds = matchSelected(
      (s) =>
        s.ingredientType === 'scenario_perspective' ||
        s.ingredientType === 'scenario_primary' ||
        (resolvedSceneCategory !== 'broll' && s.ingredientType === 'stage_wide_master'),
    )
    const micIds = matchSelected(
      (s) =>
        s.ingredientType === 'official_microphone' ||
        (s.ingredientType === 'production_microphone_or_prop' &&
          isMicrophoneNode(input.graph.nodes[s.refId])),
    )
    const instrumentIds = matchSelected((s) => s.ingredientType === 'official_instrument')

    const checks: SceneMandatoryCheckItem[] = []
    const pushCheck = (
      requirement: string,
      required: boolean,
      matchedRefIds: string[],
      missingReason: string,
    ) => {
      checks.push({
        requirement,
        required,
        satisfied: !required || matchedRefIds.length > 0,
        matchedRefIds,
        ...(!required || matchedRefIds.length > 0 ? {} : { missingReason }),
      })
    }

    if (resolvedSceneCategory === 'singer_solo') {
      pushCheck(
        'CharacterSheet oficial completo do cantor',
        true,
        singerSheetIds,
        'CharacterSheet oficial completo do cantor ausente ou indisponível em disco.',
      )
      pushCheck(
        'Look aprovado da produção do cantor',
        hasGraphKind('singer_wardrobe'),
        singerLookIds,
        'Look aprovado do cantor (singer_wardrobe) ausente ou ainda não aprovado.',
      )
      pushCheck(
        'Prancha de continuidade com o novo figurino',
        hasGraphKind('singer_character_sheet'),
        singerContinuitySheetIds,
        'Prancha de continuidade do cantor com o novo figurino (singer_character_sheet) ausente ou não aprovada.',
      )
      pushCheck(
        'Cenário ou perspectiva correspondente à câmera',
        hasGraphKind('primary_architecture') || hasGraphKind('complementary_architecture'),
        scenarioIds,
        'Cenário principal ou perspectiva arquitetônica aprovada ausente para a cena.',
      )
      pushCheck(
        'Microfone aprovado',
        sceneUsesMicrophone && hasGraphMic,
        micIds,
        'Microfone aprovado ausente para cena vocal que utiliza microfone.',
      )
    } else if (resolvedSceneCategory === 'musician_solo') {
      pushCheck(
        'CharacterSheet individual completo do músico',
        true,
        musicianSheetIds,
        'CharacterSheet individual oficial do músico ausente ou indisponível em disco.',
      )
      pushCheck(
        'Look aprovado da produção do músico',
        hasGraphKind('musician_wardrobe'),
        musicianLookIds,
        'Look aprovado do músico nesta produção ausente ou não aprovado.',
      )
      const hasRegisteredInstrumentFile = Boolean(
        sceneMusicianSoloMember?.instrumentReferenceImagePath &&
          fileExists(sceneMusicianSoloMember.instrumentReferenceImagePath),
      )
      pushCheck(
        'Instrumento oficial do músico',
        hasRegisteredInstrumentFile,
        instrumentIds,
        'Imagem de referência do instrumento oficial do músico ausente.',
      )
      pushCheck(
        'Perspectiva correspondente do cenário',
        hasGraphKind('primary_architecture') || hasGraphKind('complementary_architecture'),
        scenarioIds,
        'Perspectiva do cenário aprovada ausente para a cena do músico.',
      )
    } else if (resolvedSceneCategory === 'band_full') {
      const hasBandSheetRegistered = Boolean(bandSheetOfficial || graphNodes.some((n) => n.roleCategory === 'permanent_band_sheet' || n.refId === 'perm-banda-sheet'))
      pushCheck(
        'BandSheet oficial da banda',
        true,
        hasBandSheetRegistered ? bandSheetIds : [...bandSheetIds, ...musicianSheetIds],
        'BandSheet oficial (ou CharacterSheets individuais dos músicos) ausente em disco.',
      )
      pushCheck(
        'Banda harmonizada com os novos figurinos',
        hasGraphKind('band_ensemble'),
        bandEnsembleIds,
        'Referência aprovada da banda harmonizada com os novos figurinos (band_ensemble) ausente.',
      )
      pushCheck(
        'Cenário aprovado',
        hasGraphKind('primary_architecture') || hasGraphKind('complementary_architecture'),
        scenarioIds,
        'Cenário ou perspectiva arquitetônica aprovada ausente para a cena da banda.',
      )
      pushCheck(
        'Plano geral aprovado da produção',
        hasGraphKind('stage_master_composition'),
        stageWideIds,
        'Plano geral aprovado da produção (stage_master_composition) ausente para cena de banda completa.',
      )
    } else if (resolvedSceneCategory === 'singer_with_band') {
      pushCheck(
        'CharacterSheet oficial completo do cantor',
        true,
        singerSheetIds,
        'CharacterSheet oficial completo do cantor ausente em disco.',
      )
      pushCheck(
        'Look aprovado do cantor',
        hasGraphKind('singer_wardrobe'),
        singerLookIds,
        'Look aprovado do cantor nesta produção ausente.',
      )
      pushCheck(
        'BandSheet oficial / identidade dos músicos',
        true,
        [...bandSheetIds, ...musicianSheetIds],
        'BandSheet oficial ou CharacterSheet do músico participante ausente em disco.',
      )
      const hasBandEnsembleNode = hasGraphKind('band_ensemble')
      const featuredMembersInScene = matchBandMembersFromParticipants(
        (input.participants ?? []).map((p) => String(p ?? '').trim()).filter(Boolean),
        normProfile,
      )
      const featuredMemberHasWardrobeNode = featuredMembersInScene.some((m) =>
        graphNodes.some(
          (n) =>
            n.nodeKind === 'musician_wardrobe' &&
            isInitialOrActiveGraphNode(n) &&
            matchBandMemberForNode(n, normProfile)?.id === m.id,
        ),
      )
      // BUG-P08-05: Quando a produção adota `stage_master_composition` (ex.: ref-p06-palco-completo)
      // com todos os integrantes harmonizados no palco em vez de um nó `band_ensemble` separado, e um
      // `musician_wardrobe` existe apenas para outro take solo (ex.: Caio em I01), cenas vocais sem
      // músico específico contracenando são integralmente atendidas pelo plano geral aprovado da banda.
      const requireSeparateBandOrFeaturedLook =
        hasBandEnsembleNode ||
        featuredMemberHasWardrobeNode ||
        (hasGraphKind('musician_wardrobe') && !hasGraphKind('stage_master_composition'))
      pushCheck(
        'Banda harmonizada ou look dos músicos participantes',
        requireSeparateBandOrFeaturedLook,
        [
          ...bandEnsembleIds,
          ...musicianLookIds,
          ...(!hasBandEnsembleNode && !featuredMemberHasWardrobeNode ? stageWideIds : []),
        ],
        'Referência aprovada da banda harmonizada ou look do músico participante ausente.',
      )
      pushCheck(
        'Plano geral aprovado com todos posicionados',
        hasGraphKind('stage_master_composition'),
        stageWideIds,
        'Plano geral aprovado da produção (stage_master_composition) ausente para cena de cantor com banda.',
      )
      pushCheck(
        'Cenário ou perspectiva aprovada',
        hasGraphKind('primary_architecture') || hasGraphKind('complementary_architecture'),
        scenarioIds,
        'Cenário ou perspectiva aprovada ausente.',
      )
      pushCheck(
        'Microfone aprovado',
        sceneUsesMicrophone && hasGraphMic,
        micIds,
        'Microfone aprovado ausente para cena com cantor e microfone.',
      )
    } else {
      // B-ROLL
      pushCheck(
        'Referências narrativas/continuidade relevantes da cena',
        input.rawUpstreamSources.length > 0,
        selected.map((s) => s.refId),
        'Nenhuma referência narrativa/continuidade resolvida para este B-roll.',
      )
      if (sceneHasSingerInBroll) {
        pushCheck(
          'CharacterSheet oficial do cantor (presente no B-roll)',
          true,
          singerSheetIds,
          'B-roll inclui o cantor, mas o CharacterSheet oficial está ausente.',
        )
      }
      if (sceneHasBandInBroll) {
        pushCheck(
          'BandSheet oficial da banda (presente no B-roll)',
          Boolean(bandSheetOfficial || graphNodes.some((n) => n.roleCategory === 'permanent_band_sheet')),
          [...bandSheetIds, ...musicianSheetIds],
          'B-roll inclui a banda, mas a BandSheet oficial está ausente.',
        )
      }
    }

    const missingRequirements = checks
      .filter((c) => c.required && !c.satisfied)
      .map((c) => c.missingReason ?? `Obrigatório ausente: ${c.requirement}`)

    mandatoryAudit = {
      category: resolvedSceneCategory,
      passed: missingRequirements.length === 0 && officialIdentityPreserved,
      requiresVisualIdentity:
        resolvedSceneCategory !== 'broll' || sceneHasSingerInBroll || sceneHasBandInBroll,
      checks,
      missingRequirements,
    }
  }

  return {
    selected,
    deferredByLimit,
    warnings,
    maxIngredientsApplied: maxIngredients,
    officialIdentityPreserved,
    ...(resolvedSceneCategory ? { resolvedSceneCategory } : {}),
    ...(mandatoryAudit ? { mandatoryAudit } : {}),
  }
}
