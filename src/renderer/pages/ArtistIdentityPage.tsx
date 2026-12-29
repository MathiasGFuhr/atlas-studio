import { ArtisticMetadataFields } from '../components/editor/ArtisticMetadataFields'
import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowLeft,
  Brain,
  CheckCircle2,
  Columns2,
  Crop,
  Guitar,
  History,
  ImagePlus,
  Images,
  Layers,
  Loader2,
  Lock,
  Mic2,
  Palette,
  Plus,
  Save,
  ScanSearch,
  Scissors,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  Upload,
  UserCheck,
  Users,
  XCircle,
} from 'lucide-react'
import type {
  ArtistBandMember,
  ArtistEquipmentReference,
  ArtistFormationType,
  ArtistIdentityProfile,
  ArtistProductionEvaluation,
  ArtistReferenceRole,
  ArtistTattooSpec,
  CharacterSheetSemanticCategory,
  ExtractedSheetCropItem,
  NormalizedSheetCropBox,
} from '@shared/aiStudio/types'
import type { ArtistIdentityWorkspaceSnapshot } from '@shared/aiStudio/ipcTypes'
import {
  PERMANENT_IDENTITY_ELEMENTS,
  REFERENCE_WARDROBE_POLICY,
  SUGGESTED_CONSOLIDATED_SHEET_FILENAMES,
  VARIABLE_PRODUCTION_ELEMENTS,
} from '@shared/aiStudio/artistIdentityContinuity'
import { getSemanticCategoryMeta } from '@shared/aiStudio/characterSheetSemanticAnalyzer'
import { PageShell } from '../components/PageShell'
import { PageHeader } from '../components/PageHeader'
import { Card } from '../components/Card'
import { Button } from '../components/Button'
import { Input } from '../components/Input'
import { Textarea } from '../components/Textarea'
import { Select } from '../components/Select'
import { ConfirmDialog } from '../components/Modal'
import { AtlasAiSelect } from '../components/AtlasAiSelect'
import { useAtlasAiProviders } from '../hooks/useAtlasAiProviders'
import { useToast } from '../components/Toast'
import { getAtlasApi } from '../lib/api'
import { ImageZoomCompareModal, LocalImageThumb } from '../components/aiStudio/AiStudioMediaPreview'
import { ManualSheetCropModal } from '../components/aiStudio/ManualSheetCropModal'

type IdentityTab =
  | 'pranchas'
  | 'identidade'
  | 'banda'
  | 'referencias'
  | 'equipamentos'
  | 'historico'
  | 'preferencias'

const FORMATION_OPTIONS: Array<{ value: ArtistFormationType; label: string }> = [
  { value: 'solo', label: 'Artista Solo' },
  { value: 'duo', label: 'Dupla Musical' },
  { value: 'band', label: 'Banda Completa' },
  { value: 'ensemble', label: 'Conjunto / Grupo Acústico' },
  { value: 'variable', label: 'Formação Variável por Produção' },
]

const TATTOO_SIDE_OPTIONS: Array<{ value: ArtistTattooSpec['anatomicalSide']; label: string }> = [
  { value: 'left', label: 'Lado anatômico esquerdo' },
  { value: 'right', label: 'Lado anatômico direito' },
  { value: 'center', label: 'Centro / Medial' },
  { value: 'bilateral', label: 'Bilateral (ambos os lados)' },
]

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

function splitLinesOrCommas(raw: string): string[] {
  return raw
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

/** Uma instância por artista: o perfil de um nunca é salvo no outro ao navegar pelo histórico. */
export function ArtistIdentityPage() {
  const { id } = useParams<{ id: string }>()
  return <ArtistIdentityView key={id} channelId={id} />
}

function ArtistIdentityView({ channelId }: { channelId: string | undefined }) {
  const navigate = useNavigate()
  const api = getAtlasApi()
  const { push, pushError } = useToast()

  const [workspace, setWorkspace] = useState<ArtistIdentityWorkspaceSnapshot | null>(null)
  const [draft, setDraft] = useState<ArtistIdentityProfile | null>(null)
  const [dirty, setDirty] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [uploadingKey, setUploadingKey] = useState<string | null>(null)
  const [interpretingSheet, setInterpretingSheet] = useState<'character_sheet' | 'band_sheet' | null>(null)
  const [savingManualCrop, setSavingManualCrop] = useState(false)
  const [manualCropModal, setManualCropModal] = useState<{
    open: boolean
    sheetRole: 'character_sheet' | 'band_sheet'
    initialEditCrop?: ExtractedSheetCropItem | null
  }>({ open: false, sheetRole: 'character_sheet', initialEditCrop: null })
  const [expectedPosesInput, setExpectedPosesInput] = useState<string>('auto')
  const [expectedBandCountInput, setExpectedBandCountInput] = useState<string>('auto')
  const [activeTab, setActiveTab] = useState<IdentityTab>('pranchas')

  // Estado de confirmação explícita para substituir/remover CharacterSheet ou BandSheet permanentes
  const [pendingSheetAction, setPendingSheetAction] = useState<{
    kind: 'replace' | 'remove'
    role: 'character_sheet' | 'band_sheet' | 'musician_character_sheet'
    memberId?: string | null
    memberName?: string
    localPath?: string
  } | null>(null)

  // Modal de zoom / comparação
  const [zoomModal, setZoomModal] = useState<{
    open: boolean
    title: string
    primaryPath: string | null
    primaryLabel?: string
    secondaryPath?: string | null
    secondaryLabel?: string
  }>({ open: false, title: '', primaryPath: null })

  // Formulários rápidos auxiliares
  const [newTattooDesc, setNewTattooDesc] = useState('')
  const [newTattooLocation, setNewTattooLocation] = useState('')
  const [newTattooSide, setNewTattooSide] = useState<ArtistTattooSpec['anatomicalSide']>('left')
  const [newTattooNotes, setNewTattooNotes] = useState('')

  const [newMemberName, setNewMemberName] = useState('')
  const [newMemberRole, setNewMemberRole] = useState('')
  const [newMemberInstrument, setNewMemberInstrument] = useState('')

  const [newInstName, setNewInstName] = useState('')
  const [newInstCategory, setNewInstCategory] = useState('Violão / Cordas')
  const [newInstDesc, setNewInstDesc] = useState('')

  const [newMicName, setNewMicName] = useState('')
  const [newMicCategory, setNewMicCategory] = useState('Dinâmico')
  const [newMicDesc, setNewMicDesc] = useState('')

  const [newDurablePref, setNewDurablePref] = useState('')

  const [newEvalTitle, setNewEvalTitle] = useState('')
  const [newEvalWardrobe, setNewEvalWardrobe] = useState('')
  const [newEvalScenario, setNewEvalScenario] = useState('')
  const [newEvalRating, setNewEvalRating] = useState<number>(5)
  const [newEvalNotes, setNewEvalNotes] = useState('')
  const sheetAi = useAtlasAiProviders({ scopeKey: 'artist-sheet', requireVision: true })

  const loadWorkspace = useCallback(async () => {
    if (!channelId) return
    setLoading(true)
    try {
      const snap = await api.aiStudio.getArtistIdentity(channelId)
      setWorkspace(snap)
      setDraft(snap.profile)
      setDirty(false)
    } catch (error) {
      pushError(error, 'Não foi possível carregar a identidade visual do artista.')
    } finally {
      setLoading(false)
    }
  }, [api, channelId, pushError])

  useEffect(() => {
    void loadWorkspace()
  }, [loadWorkspace])

  function updateDraft(updater: (prev: ArtistIdentityProfile) => ArtistIdentityProfile) {
    setDraft((prev) => {
      if (!prev) return prev
      setDirty(true)
      return updater(prev)
    })
  }

  async function saveDraft(customDraft?: ArtistIdentityProfile, silent = false): Promise<ArtistIdentityWorkspaceSnapshot | null> {
    const target = customDraft ?? draft
    if (!target || !channelId) return null
    setSaving(true)
    try {
      const saved = await api.aiStudio.saveArtistIdentity({
        channelId,
        stageName: target.stageName.trim() || workspace?.channel.name || 'Artista',
        formationType: target.formationType,
        primaryOfficialImagePath: target.primaryOfficialImagePath,
        permanentCharacterSheetPath: target.permanentCharacterSheetPath,
        permanentBandSheetPath: target.permanentBandSheetPath,
        facialReferencePaths: target.facialReferencePaths,
        bodyReferencePaths: target.bodyReferencePaths,
        bandGroupReferencePaths: target.bandGroupReferencePaths,
        facialIdentityNotes: target.facialIdentityNotes,
        bodyAndAgeNotes: target.bodyAndAgeNotes,
        immutablePhysicalTraits: target.immutablePhysicalTraits,
        distinctiveMarks: target.distinctiveMarks,
        tattoos: target.tattoos,
        musicalIdentity: target.musicalIdentity,
        artisticMetadata: target.artisticMetadata,
        wardrobePreferences: target.wardrobePreferences,
        referenceInstruments: target.referenceInstruments,
        referenceMicrophones: target.referenceMicrophones,
        bandMembers: target.bandMembers,
        durablePreferences: target.durablePreferences,
        productionEvaluations: target.productionEvaluations,
      })
      setWorkspace(saved)
      setDraft(saved.profile)
      setDirty(false)
      if (!silent) push('Identidade visual permanente salva com sucesso.', 'success')
      return saved
    } catch (error) {
      pushError(error, 'Falha ao salvar identidade visual do artista.')
      return null
    } finally {
      setSaving(false)
    }
  }

  async function handlePickAndUpload(params: {
    role: ArtistReferenceRole
    memberId?: string | null
    equipmentId?: string | null
    label?: string
    explicitUserCharacterSheetReplace?: boolean
    explicitUserBandSheetReplace?: boolean
  }) {
    if (!channelId) return
    const file = await api.dialog.selectImage()
    if (!file) return

    // Se houver alterações não salvas (ex.: músico/instrumento recém-criado), salva antes de anexar a imagem
    if (dirty && draft) {
      const ok = await saveDraft(draft, true)
      if (!ok) return
    }

    const busyKey = `${params.role}:${params.memberId ?? ''}:${params.equipmentId ?? ''}`
    setUploadingKey(busyKey)
    try {
      const updated = await api.aiStudio.uploadArtistIdentityImage({
        channelId,
        sourceFilePath: file,
        role: params.role,
        memberId: params.memberId ?? null,
        equipmentId: params.equipmentId ?? null,
        label: params.label,
        explicitUserCharacterSheetReplace: params.explicitUserCharacterSheetReplace,
        explicitUserBandSheetReplace: params.explicitUserBandSheetReplace,
        autoInterpretSheet: params.role === 'character_sheet' || params.role === 'band_sheet',
      })
      setWorkspace(updated)
      setDraft(updated.profile)
      setDirty(false)
      if (params.role === 'character_sheet') {
        const count = updated.profile.characterSheetAnalysis?.crops.length ?? 0
        push(
          count > 0
            ? `CharacterSheet importada em qualidade original e ${count} recorte(s) extraído(s) automaticamente.`
            : 'CharacterSheet oficial importada em alta resolução.',
          'success',
        )
      } else if (params.role === 'band_sheet') {
        const count = updated.profile.bandSheetAnalysis?.detectedSubjectsCount ?? 0
        push(
          count > 0
            ? `BandSheet importada em qualidade original e ${count} integrante(s) identificado(s) automaticamente.`
            : 'BandSheet oficial importada em alta resolução.',
          'success',
        )
      } else {
        push('Referência oficial importada em alta resolução.', 'success')
      }
    } catch (error) {
      pushError(error, 'Falha ao importar imagem de referência.')
    } finally {
      setUploadingKey(null)
    }
  }

  async function handleInterpretSheet(
    sheetRole: 'character_sheet' | 'band_sheet',
    opts?: { useSemanticVision?: boolean },
  ) {
    if (!channelId) return
    if (dirty && draft) {
      const ok = await saveDraft(draft, true)
      if (!ok) return
    }
    const rawCount = sheetRole === 'character_sheet' ? expectedPosesInput : expectedBandCountInput
    const expectedCount = rawCount === 'auto' ? null : Number(rawCount)
    setInterpretingSheet(sheetRole)
    try {
      const updated = await api.aiStudio.interpretArtistSheet({
        channelId,
        sheetRole,
        expectedCount: Number.isFinite(expectedCount) ? expectedCount : null,
        useSemanticVision: opts?.useSemanticVision,
        ...(opts?.useSemanticVision && sheetAi.provider ? { provider: sheetAi.provider } : {}),
      })
      setWorkspace(updated)
      setDraft(updated.profile)
      setDirty(false)
      if (sheetRole === 'character_sheet') {
        const rep = updated.profile.characterSheetAnalysis
        const c = rep?.crops.length ?? 0
        const rej = rep?.rejectedCropsCount ?? 0
        if (c > 0) {
          push(
            `CharacterSheet interpretada: ${c} recorte(s) semântico(s) validado(s)${rej > 0 ? ` (${rej} inválido(s) bloqueado(s))` : ''}.`,
            'success',
          )
        } else {
          push(
            'A prancha não pôde ser separada automaticamente com segurança. Utilize a ferramenta de Recorte Manual.',
            'error',
          )
        }
      } else {
        const m = updated.profile.bandSheetAnalysis?.detectedSubjectsCount ?? 0
        push(`BandSheet interpretada: ${m} integrante(s) extraído(s) e organizados sem alterar o arquivo original.`, 'success')
      }
    } catch (error) {
      pushError(error, 'Falha ao interpretar prancha oficial.')
    } finally {
      setInterpretingSheet(null)
    }
  }

  async function handleSaveManualCrop(payload: {
    cropBox: NormalizedSheetCropBox
    semanticCategory: CharacterSheetSemanticCategory
    label: string
    replaceCropId?: string | null
    memberId?: string | null
  }) {
    if (!channelId) return
    setSavingManualCrop(true)
    try {
      const updated = await api.aiStudio.saveManualSheetCrop({
        channelId,
        sheetRole: manualCropModal.sheetRole,
        cropBox: payload.cropBox,
        semanticCategory: payload.semanticCategory,
        label: payload.label,
        replaceCropId: payload.replaceCropId ?? null,
        memberId: payload.memberId ?? null,
      })
      setWorkspace(updated)
      setDraft(updated.profile)
      setDirty(false)
      setManualCropModal({ open: false, sheetRole: manualCropModal.sheetRole, initialEditCrop: null })
      push('Recorte manual salvo em alta resolução (prancha original preservada).', 'success')
    } catch (error) {
      pushError(error, 'Falha ao salvar recorte manual.')
    } finally {
      setSavingManualCrop(false)
    }
  }

  async function handleRemoveExtractedCrop(
    sheetRole: 'character_sheet' | 'band_sheet',
    cropId: string,
  ) {
    if (!channelId) return
    try {
      const updated = await api.aiStudio.removeExtractedSheetCrop({
        channelId,
        sheetRole,
        cropId,
      })
      setWorkspace(updated)
      setDraft(updated.profile)
      setDirty(false)
      push('Recorte removido (prancha original preservada).', 'success')
    } catch (error) {
      pushError(error, 'Falha ao remover recorte extraído.')
    }
  }

  async function handleRemoveImage(params: {
    role: ArtistReferenceRole
    localPath: string
    memberId?: string | null
    equipmentId?: string | null
    explicitUserCharacterSheetReplace?: boolean
    explicitUserBandSheetReplace?: boolean
  }) {
    if (!channelId) return
    try {
      const updated = await api.aiStudio.removeArtistReferenceImage({
        channelId,
        ...params,
      })
      setWorkspace(updated)
      setDraft(updated.profile)
      setDirty(false)
      push('Referência desvinculada do perfil (arquivo original preservado).', 'success')
    } catch (error) {
      pushError(error, 'Falha ao desvincular referência.')
    }
  }

  async function executePendingSheetAction() {
    if (!pendingSheetAction) return
    const action = pendingSheetAction
    setPendingSheetAction(null)
    if (action.kind === 'replace') {
      await handlePickAndUpload({
        role: action.role,
        memberId: action.memberId,
        explicitUserCharacterSheetReplace: action.role !== 'band_sheet',
        explicitUserBandSheetReplace: action.role === 'band_sheet',
      })
    } else if (action.kind === 'remove' && action.localPath) {
      await handleRemoveImage({
        role: action.role,
        localPath: action.localPath,
        memberId: action.memberId,
        explicitUserCharacterSheetReplace: action.role !== 'band_sheet',
        explicitUserBandSheetReplace: action.role === 'band_sheet',
      })
    }
  }

  function addTattoo() {
    if (!newTattooDesc.trim() || !newTattooLocation.trim()) {
      push('Informe descrição e localização anatômica da tatuagem.', 'error')
      return
    }
    const item: ArtistTattooSpec = {
      id: makeId('tattoo'),
      description: newTattooDesc.trim(),
      anatomicalLocation: newTattooLocation.trim(),
      anatomicalSide: newTattooSide,
      visibilityNotes: newTattooNotes.trim() || undefined,
      neverMirror: true,
      referenceImagePath: null,
    }
    updateDraft((prev) => ({
      ...prev,
      tattoos: [...(prev.tattoos ?? []), item],
    }))
    setNewTattooDesc('')
    setNewTattooLocation('')
    setNewTattooNotes('')
  }

  function addBandMember() {
    if (!newMemberName.trim()) {
      push('Informe o nome do integrante.', 'error')
      return
    }
    const instrument = newMemberInstrument.trim() || newMemberRole.trim() || 'Instrumento'
    const member: ArtistBandMember = {
      id: makeId('bm'),
      name: newMemberName.trim(),
      musicalRole: newMemberRole.trim() || instrument,
      instrument,
      officialInstrument: instrument,
      instrumentReferenceImagePath: null,
      primaryImagePath: null,
      characterSheetPath: null,
      characterSheetLocked: false,
      physicalCharacteristics: '',
      tattoos: [],
      wardrobePreferences: '',
      basePhotoPaths: [],
      additionalReferencePaths: [],
      activeInDefaultLineup: true,
      notes: '',
    }
    updateDraft((prev) => {
      const nextMembers = [...prev.bandMembers, member]
      const nextFormation =
        prev.formationType === 'solo'
          ? nextMembers.length === 1
            ? 'duo'
            : 'band'
          : prev.formationType
      return { ...prev, formationType: nextFormation, bandMembers: nextMembers }
    })
    setNewMemberName('')
    setNewMemberRole('')
    setNewMemberInstrument('')
  }

  function addEquipment(kind: 'instrument' | 'microphone') {
    const name = kind === 'instrument' ? newInstName.trim() : newMicName.trim()
    const category = kind === 'instrument' ? newInstCategory.trim() : newMicCategory.trim()
    const description = kind === 'instrument' ? newInstDesc.trim() : newMicDesc.trim()
    if (!name) {
      push(`Informe o nome do ${kind === 'instrument' ? 'instrumento' : 'microfone'}.`, 'error')
      return
    }
    const item: ArtistEquipmentReference = {
      id: makeId(kind === 'instrument' ? 'inst' : 'mic'),
      kind,
      name,
      category: category || (kind === 'instrument' ? 'Instrumento' : 'Microfone'),
      description,
      referenceImagePath: null,
      isPrimary:
        kind === 'instrument'
          ? (draft?.referenceInstruments?.length ?? 0) === 0
          : (draft?.referenceMicrophones?.length ?? 0) === 0,
    }
    updateDraft((prev) =>
      kind === 'instrument'
        ? { ...prev, referenceInstruments: [...(prev.referenceInstruments ?? []), item] }
        : { ...prev, referenceMicrophones: [...(prev.referenceMicrophones ?? []), item] },
    )
    if (kind === 'instrument') {
      setNewInstName('')
      setNewInstDesc('')
    } else {
      setNewMicName('')
      setNewMicDesc('')
    }
  }

  function addProductionEvaluation() {
    if (!newEvalTitle.trim()) {
      push('Informe o nome da produção avaliada.', 'error')
      return
    }
    const item: ArtistProductionEvaluation = {
      id: makeId('eval'),
      productionTitle: newEvalTitle.trim(),
      wardrobeSummary: newEvalWardrobe.trim(),
      scenarioSummary: newEvalScenario.trim() || undefined,
      rating: newEvalRating,
      notes: newEvalNotes.trim(),
      createdAt: new Date().toISOString(),
    }
    updateDraft((prev) => ({
      ...prev,
      productionEvaluations: [item, ...(prev.productionEvaluations ?? [])],
    }))
    setNewEvalTitle('')
    setNewEvalWardrobe('')
    setNewEvalScenario('')
    setNewEvalNotes('')
  }

  async function handleReviewMemory(memoryId: string, decision: 'confirmed' | 'dismissed' | 'deleted') {
    if (!channelId) return
    try {
      const updated = await api.aiStudio.reviewArtistMemory({ channelId, memoryId, decision })
      setWorkspace(updated)
      push('Memória artística atualizada.', 'success')
    } catch (error) {
      pushError(error, 'Falha ao atualizar memória artística.')
    }
  }

  if (loading && !draft) {
    return (
      <PageShell>
        <div className="flex h-80 flex-col items-center justify-center gap-3 text-sm text-muted">
          <Loader2 className="h-6 w-6 animate-spin text-accent" />
          Carregando identidade visual permanente...
        </div>
      </PageShell>
    )
  }

  if (!workspace || !draft) {
    return (
      <PageShell>
        <Card className="flex flex-col items-center py-14 text-center">
          <AlertTriangle className="h-8 w-8 text-warning" />
          <p className="mt-3 text-sm font-semibold text-text">Artista não encontrado</p>
          <Button className="mt-4" variant="secondary" onClick={() => navigate('/canais')}>
            Voltar para Canais / Artistas
          </Button>
        </Card>
      </PageShell>
    )
  }

  const readiness = workspace.readiness
  const blockingIssues = readiness.items.filter((i) => i.severity === 'error')
  const warningIssues = readiness.items.filter((i) => i.severity === 'warning')

  const sheetsCount =
    (draft.permanentCharacterSheetPath ? 1 : 0) + (draft.permanentBandSheetPath ? 1 : 0)
  const isSolo = (draft.formationType ?? 'solo') === 'solo'

  const tabs: Array<{ id: IdentityTab; label: string; icon: typeof UserCheck; badge?: string }> = [
    {
      id: 'pranchas',
      label: 'Pranchas Oficiais',
      icon: Layers,
      badge: isSolo
        ? draft.permanentCharacterSheetPath
          ? '1/1 Solo'
          : 'Pendente'
        : `${sheetsCount}/2`,
    },
    { id: 'identidade', label: 'Identidade & Tatuagens', icon: UserCheck },
    {
      id: 'banda',
      label: 'Banda & Integrantes',
      icon: Users,
      badge: String(draft.bandMembers.length),
    },
    {
      id: 'referencias',
      label: 'Referências Extras',
      icon: Images,
      badge: String(
        (draft.facialReferencePaths?.length ?? 0) +
          (draft.bodyReferencePaths?.length ?? 0) +
          (draft.bandGroupReferencePaths?.length ?? 0),
      ),
    },
    {
      id: 'equipamentos',
      label: 'Instrumentos & Microfones',
      icon: Guitar,
      badge: String(
        (draft.referenceInstruments?.length ?? 0) + (draft.referenceMicrophones?.length ?? 0),
      ),
    },
    {
      id: 'historico',
      label: 'Histórico de Figurinos',
      icon: History,
      badge: String(
        workspace.productionHistory.length + (draft.productionEvaluations?.length ?? 0),
      ),
    },
    { id: 'preferencias', label: 'Preferências Artísticas', icon: Palette },
  ]

  return (
    <PageShell>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Button
          variant="ghost"
          className="h-9 px-3 text-xs"
          icon={<ArrowLeft className="h-4 w-4" />}
          onClick={() => navigate('/canais')}
        >
          Voltar para Canais / Artistas
        </Button>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium ${
              readiness.readyForPaidGeneration
                ? 'border-success/35 bg-success/12 text-success'
                : 'border-caution/35 bg-caution/12 text-caution'
            }`}
          >
            {readiness.readyForPaidGeneration ? (
              <ShieldCheck className="h-3.5 w-3.5" />
            ) : (
              <AlertTriangle className="h-3.5 w-3.5" />
            )}
            {readiness.readyForPaidGeneration
              ? 'Pronto para Google Flow (referências oficiais vinculadas)'
              : `${blockingIssues.length} pendência(s) obrigatória(s) antes de gerar`}
          </span>

          <Button
            icon={saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            disabled={saving}
            onClick={() => void saveDraft()}
          >
            {saving ? 'Salvando...' : dirty ? 'Salvar alterações *' : 'Salvar identidade'}
          </Button>
        </div>
      </div>

      <PageHeader
        breadcrumb={`Atlas / Artistas / ${workspace.channel.name} / Identidade Visual`}
        title={`Identidade visual — ${draft.stageName || workspace.channel.name}`}
        subtitle="Duas pranchas definem o artista: a do cantor e a da banda. O Atlas tira os recortes de cada pessoa sozinho e nunca altera os arquivos originais."
      />

      {/* Alertas de prontidão pré-geração */}
      {blockingIssues.length > 0 || warningIssues.length > 0 ? (
        <div className="mb-5 space-y-2">
          {blockingIssues.map((item, idx) => (
            <div
              key={`err-${idx}`}
              className="flex items-start gap-2.5 rounded-lg border border-danger/35 bg-danger/10 px-4 py-3 text-xs text-danger"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
              <div>
                <strong className="font-semibold">Referência obrigatória ausente:</strong> {item.message}
              </div>
            </div>
          ))}
          {warningIssues.map((item, idx) => (
            <div
              key={`warn-${idx}`}
              className="flex items-start gap-2.5 rounded-lg border border-caution/30 bg-caution/10 px-4 py-2.5 text-xs text-caution"
            >
              <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-caution" />
              <div>{item.message}</div>
            </div>
          ))}
        </div>
      ) : null}

      {/* Navegação por abas da identidade visual */}
      <div className="mb-6 flex flex-wrap gap-1 border-b border-border-soft">
        {tabs.map((tab) => {
          const Icon = tab.icon
          const active = activeTab === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 border-b-2 px-3.5 py-2.5 text-xs font-medium transition-colors ${
                active
                  ? 'border-accent text-ivory'
                  : 'border-transparent text-muted hover:border-border-strong hover:text-text'
              }`}
            >
              <Icon className={`h-3.5 w-3.5 ${active ? 'text-accent' : ''}`} />
              <span>{tab.label}</span>
              {tab.badge ? (
                <span
                  className={`rounded px-1.5 py-0.5 text-xs font-semibold tabular-nums ${
                    active ? 'bg-accent/15 text-accent' : 'bg-elevated text-muted'
                  }`}
                >
                  {tab.badge}
                </span>
              ) : null}
            </button>
          )
        })}
      </div>

      {/* ABA 1: IDENTIDADE PERMANENTE */}
      {activeTab === 'identidade' ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <Card className="flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-text">Imagem Principal Oficial</h3>
                  <p className="mt-0.5 text-xs text-muted">
                    Prioridade absoluta sobre imagens criadas pela IA no Google Flow.
                  </p>
                </div>
                <span className="rounded-md border border-success/30 bg-success/10 px-2 py-0.5 text-xs font-medium text-success">
                  Oficial #1
                </span>
              </div>

              <LocalImageThumb
                filePath={draft.primaryOfficialImagePath || draft.permanentCharacterSheetPath}
                alt={`Foto principal oficial de ${draft.stageName}`}
                thumbWidth={360}
                emptyLabel="Nenhuma foto principal oficial cadastrada (envie a CharacterSheet na aba Pranchas Oficiais)"
                className="h-64 w-full cursor-zoom-in rounded-xl border border-border object-cover"
                onClick={
                  draft.primaryOfficialImagePath
                    ? () =>
                        setZoomModal({
                          open: true,
                          title: `Imagem Principal Oficial — ${draft.stageName}`,
                          primaryPath: draft.primaryOfficialImagePath ?? null,
                          primaryLabel: 'Foto Oficial Principal (Prioridade Absoluta)',
                          secondaryPath: draft.permanentCharacterSheetPath ?? null,
                          secondaryLabel: draft.permanentCharacterSheetPath
                            ? 'CharacterSheet Permanente'
                            : undefined,
                        })
                    : undefined
                }
              />

              <div className="flex flex-wrap gap-2">
                <Button
                  className="h-9 flex-1 text-xs"
                  icon={<Upload className="h-3.5 w-3.5" />}
                  disabled={uploadingKey === 'primary_official::'}
                  onClick={() =>
                    void handlePickAndUpload({
                      role: 'primary_official',
                      label: `Imagem principal oficial — ${draft.stageName}`,
                    })
                  }
                >
                  {draft.primaryOfficialImagePath ? 'Substituir foto oficial' : 'Adicionar foto oficial'}
                </Button>
                {draft.primaryOfficialImagePath ? (
                  <Button
                    variant="ghost"
                    className="h-9 px-3 text-xs"
                    icon={<Trash2 className="h-3.5 w-3.5" />}
                    onClick={() =>
                      void handleRemoveImage({
                        role: 'primary_official',
                        localPath: draft.primaryOfficialImagePath!,
                      })
                    }
                  >
                    Desvincular
                  </Button>
                ) : null}
              </div>
            </Card>

            <Card className="flex flex-col gap-4 lg:col-span-2">
              <h3 className="text-sm font-semibold text-text">Dados Permanentes do Artista</h3>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <Input
                  label="Nome artístico"
                  value={draft.stageName}
                  onChange={(e) => updateDraft((p) => ({ ...p, stageName: e.target.value }))}
                  placeholder="Ex.: Daniel de Jesus"
                />
                <Select
                  label="Formação musical"
                  value={draft.formationType ?? 'solo'}
                  onChange={(e) =>
                    updateDraft((p) => ({
                      ...p,
                      formationType: e.target.value as ArtistFormationType,
                    }))
                  }
                  options={FORMATION_OPTIONS}
                />
              </div>

              <Textarea
                label="Identidade facial imutável (estrutura do rosto, olhos, cabelo, barba, idade aparente)"
                rows={3}
                value={draft.facialIdentityNotes}
                onChange={(e) =>
                  updateDraft((p) => ({ ...p, facialIdentityNotes: e.target.value }))
                }
                placeholder="Descreva traços faciais permanentes que nunca mudam entre produções..."
              />

              <Textarea
                label="Características corporais imutáveis (compleição física, postura, estatura)"
                rows={2}
                value={draft.bodyAndAgeNotes}
                onChange={(e) =>
                  updateDraft((p) => ({ ...p, bodyAndAgeNotes: e.target.value }))
                }
                placeholder="Ex.: Compleição média-forte natural, postura serena e contida..."
              />

              <Textarea
                label="Resumo de marcas permanentes / características físicas imutáveis adicionais"
                rows={2}
                value={draft.immutablePhysicalTraits ?? ''}
                onChange={(e) =>
                  updateDraft((p) => ({ ...p, immutablePhysicalTraits: e.target.value }))
                }
                placeholder="Detalhes complementares imutáveis da aparência..."
              />
            </Card>
          </div>

          {/* Tatuagens e localizações anatômicas */}
          <Card className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-text">
                  Tatuagens e Localizações Anatômicas ({draft.tattoos?.length ?? 0})
                </h3>
                <p className="mt-0.5 text-xs text-muted">
                  Todas as tatuagens cadastradas ativam automaticamente a proteção anti-espelhamento e verificação de lateralidade anatômica.
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-md border border-info/30 bg-info/10 px-2.5 py-1 text-xs font-medium text-info">
                <Lock className="h-3.5 w-3.5" />
                Proibido espelhar horizontalmente
              </span>
            </div>

            <div className="space-y-2.5">
              {(draft.tattoos ?? []).map((tattoo) => (
                <div
                  key={tattoo.id}
                  className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-border-soft bg-topbar/60 p-3.5"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-ivory">{tattoo.description}</span>
                      <span className="rounded border border-border-soft bg-elevated px-2 py-0.5 text-xs font-medium text-muted">
                        {tattoo.anatomicalLocation}
                      </span>
                      <span className="rounded border border-info/30 bg-info/10 px-2 py-0.5 text-xs font-medium text-info">
                        {TATTOO_SIDE_OPTIONS.find((o) => o.value === tattoo.anatomicalSide)?.label ??
                          tattoo.anatomicalSide}
                      </span>
                      {tattoo.neverMirror ? (
                        <span className="rounded border border-success/30 bg-success/10 px-2 py-0.5 text-xs text-success">
                          Sem espelhamento
                        </span>
                      ) : null}
                    </div>
                    {tattoo.visibilityNotes ? (
                      <p className="text-xs text-muted">{tattoo.visibilityNotes}</p>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      className="h-8 px-2.5 text-xs"
                      icon={<ImagePlus className="h-3.5 w-3.5" />}
                      onClick={() =>
                        void handlePickAndUpload({
                          role: 'tattoo',
                          equipmentId: tattoo.id,
                          label: `Tatuagem — ${tattoo.anatomicalLocation}`,
                        })
                      }
                    >
                      {tattoo.referenceImagePath ? 'Trocar foto' : 'Foto'}
                    </Button>
                    <Button
                      variant="ghost"
                      className="h-8 px-2.5 text-xs text-danger"
                      icon={<Trash2 className="h-3.5 w-3.5" />}
                      onClick={() =>
                        updateDraft((prev) => ({
                          ...prev,
                          tattoos: (prev.tattoos ?? []).filter((t) => t.id !== tattoo.id),
                        }))
                      }
                    >
                      Remover
                    </Button>
                  </div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-3 rounded-xl border border-dashed border-border p-3.5 md:grid-cols-4">
              <Input
                label="Descrição da tatuagem"
                value={newTattooDesc}
                onChange={(e) => setNewTattooDesc(e.target.value)}
                placeholder="Ex.: Cruz preta minimalista"
              />
              <Input
                label="Localização anatômica"
                value={newTattooLocation}
                onChange={(e) => setNewTattooLocation(e.target.value)}
                placeholder="Ex.: Lado esquerdo do pescoço"
              />
              <Select
                label="Lateralidade anatômica"
                value={newTattooSide}
                onChange={(e) =>
                  setNewTattooSide(e.target.value as ArtistTattooSpec['anatomicalSide'])
                }
                options={TATTOO_SIDE_OPTIONS}
              />
              <div className="flex items-end">
                <Button className="h-10 w-full text-xs" icon={<Plus className="h-4 w-4" />} onClick={addTattoo}>
                  Adicionar tatuagem
                </Button>
              </div>
              <div className="md:col-span-4">
                <Input
                  label="Observação de visibilidade (opcional)"
                  value={newTattooNotes}
                  onChange={(e) => setNewTattooNotes(e.target.value)}
                  placeholder="Ex.: Manter gola afastada quando o pescoço estiver visível; nunca espelhar."
                />
              </div>
            </div>
          </Card>

          {/* Separação Permanente vs Produção */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Card className="space-y-2.5 border-success/25">
              <h4 className="flex items-center gap-2 text-xs font-semibold text-success">
                <Lock className="h-3.5 w-3.5" />
                Elementos Permanentes (salvos aqui)
              </h4>
              <ul className="space-y-1.5 text-xs text-muted">
                {PERMANENT_IDENTITY_ELEMENTS.map((item) => (
                  <li key={item} className="flex items-center gap-2">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />
                    {item}
                  </li>
                ))}
              </ul>
            </Card>
            <Card className="space-y-2.5 border-info/25">
              <h4 className="flex items-center gap-2 text-xs font-semibold text-info">
                <Sparkles className="h-3.5 w-3.5" />
                Elementos Variáveis por Produção (nunca sobrescrevem o artista)
              </h4>
              <ul className="grid grid-cols-1 gap-1.5 text-xs text-muted sm:grid-cols-2">
                {VARIABLE_PRODUCTION_ELEMENTS.map((item) => (
                  <li key={item} className="flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-info" />
                    {item}
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </div>
      ) : null}

      {/* ABA 1 (PADRÃO): PRANCHAS OFICIAIS CONSOLIDADAS (CharacterSheet + BandSheet) */}
      {activeTab === 'identidade' && draft && (
        <Card className="space-y-3">
          <h2 className="text-sm font-semibold text-text">Metadados para títulos e créditos</h2>
          <ArtisticMetadataFields artistProfile metadata={draft.artisticMetadata}
            onChange={(artisticMetadata) => updateDraft((draft) => ({ ...draft, artisticMetadata }))} />
        </Card>
      )}
      {activeTab === 'pranchas' ? (
        <div className="space-y-6">
          {/* Banner de Política Definitiva das Duas Pranchas + Figurinos Inéditos */}
          <Card className="border-border-strong bg-topbar/75">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-gold/35 bg-gold/10 px-2.5 py-0.5 text-xs font-medium text-gold">
                    <Sparkles className="h-3.5 w-3.5" />
                    Duas pranchas por artista
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-md border border-success/30 bg-success/10 px-2.5 py-0.5 text-xs font-medium text-success">
                    <Lock className="h-3 w-3" />
                    Originais preservados
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-ivory">
                  Envie só as duas pranchas — você <strong>não precisa</strong> separar fotos de cada integrante.
                </p>
                <p className="text-xs leading-relaxed text-muted">
                  <strong className="text-text">Figurinos:</strong> {REFERENCE_WARDROBE_POLICY.ruleSummary}
                </p>
                {/* Visual Renaissance (H9): regra de nome de arquivo é detalhe — qualquer nome é aceito. */}
                <details className="text-xs text-muted">
                  <summary className="cursor-pointer select-none hover:text-text">Nomes de arquivo sugeridos</summary>
                  <p className="mt-1.5">
                    <code className="rounded border border-border-soft bg-elevated px-1.5 py-0.5 text-text">{SUGGESTED_CONSOLIDATED_SHEET_FILENAMES.characterSheet}</code> e{' '}
                    <code className="rounded border border-border-soft bg-elevated px-1.5 py-0.5 text-text">{SUGGESTED_CONSOLIDATED_SHEET_FILENAMES.bandSheet}</code> — qualquer
                    nome é aceito; a função da imagem vem do espaço onde ela é enviada.
                  </p>
                </details>
              </div>
              <div className="w-60 shrink-0">
                <Select
                  label="Formação musical"
                  value={draft.formationType ?? 'solo'}
                  onChange={(e) =>
                    updateDraft((p) => ({
                      ...p,
                      formationType: e.target.value as ArtistFormationType,
                    }))
                  }
                  options={FORMATION_OPTIONS}
                />
              </div>
            </div>
          </Card>

          {/* PRANCHA 1: CharacterSheet Permanente do Cantor */}
          <Card className="space-y-4">
            <div className="flex flex-col gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex h-6 w-6 items-center justify-center rounded-md border border-info/35 bg-info/12 font-mono text-xs font-semibold text-info">
                    01
                  </span>
                  <h3 className="font-display text-xl leading-snug text-ivory">
                    Prancha do Cantor — CharacterSheet ({draft.stageName})
                  </h3>
                  <span className="inline-flex items-center gap-1 rounded-md border border-success/30 bg-success/10 px-2.5 py-0.5 text-xs font-medium text-success">
                    <Lock className="h-3 w-3" />
                    Protegida contra substituição automática
                  </span>
                </div>
                <p className="mt-1 text-xs text-muted">
                  Prancha completa do cantor: rosto, corpo, ângulos e tatuagens. O Atlas extrai os recortes e mantém o original intacto.
                </p>
              </div>

              <div className="flex flex-wrap items-end gap-2">
                {draft.permanentCharacterSheetPath ? (
                  <div className="w-28">
                    <Select
                      label="Vistas"
                      value={expectedPosesInput}
                      onChange={(e) => setExpectedPosesInput(e.target.value)}
                      options={[
                        { value: 'auto', label: 'Auto' },
                        { value: '2', label: '2 vistas' },
                        { value: '3', label: '3 vistas' },
                        { value: '4', label: '4 vistas' },
                      ]}
                    />
                  </div>
                ) : null}
                {draft.permanentCharacterSheetPath ? (
                  <>
                    <Button
                      variant="secondary"
                      icon={
                        interpretingSheet === 'character_sheet' ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <ScanSearch className="h-4 w-4" />
                        )
                      }
                      disabled={interpretingSheet !== null}
                      onClick={() => void handleInterpretSheet('character_sheet')}
                    >
                      {interpretingSheet === 'character_sheet'
                        ? 'Interpretando...'
                        : 'Interpretar & Extrair'}
                    </Button>
                    <AtlasAiSelect
                      providers={sheetAi.providers}
                      loading={sheetAi.loading}
                      label="IA de Visão"
                      requireVision
                      compact
                      value={sheetAi.provider}
                      onChange={sheetAi.setProvider}
                      disabled={interpretingSheet !== null}
                    />
                    <Button
                      variant="secondary"
                      icon={<Brain className="h-4 w-4" />}
                      disabled={interpretingSheet !== null}
                      onClick={() =>
                        void handleInterpretSheet('character_sheet', { useSemanticVision: true })
                      }
                    >
                      Visão Semântica IA
                    </Button>
                    <Button
                      variant="secondary"
                      icon={<Crop className="h-4 w-4" />}
                      disabled={interpretingSheet !== null}
                      onClick={() =>
                        setManualCropModal({
                          open: true,
                          sheetRole: 'character_sheet',
                          initialEditCrop: null,
                        })
                      }
                    >
                      Recorte Manual
                    </Button>
                  </>
                ) : null}
                <Button
                  variant={draft.permanentCharacterSheetPath ? 'secondary' : 'primary'}
                  icon={
                    uploadingKey === 'character_sheet::' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Upload className="h-4 w-4" />
                    )
                  }
                  disabled={uploadingKey === 'character_sheet::' || interpretingSheet !== null}
                  onClick={() => {
                    if (draft.permanentCharacterSheetPath) {
                      setPendingSheetAction({
                        kind: 'replace',
                        role: 'character_sheet',
                      })
                    } else {
                      void handlePickAndUpload({
                        role: 'character_sheet',
                        label: `CharacterSheet permanente — ${draft.stageName}`,
                        explicitUserCharacterSheetReplace: true,
                      })
                    }
                  }}
                >
                  {draft.permanentCharacterSheetPath
                    ? 'Substituir prancha...'
                    : 'Enviar CharacterSheet'}
                </Button>
                {draft.permanentCharacterSheetPath ? (
                  <Button
                    variant="ghost"
                    className="text-danger"
                    icon={<Trash2 className="h-4 w-4" />}
                    onClick={() =>
                      setPendingSheetAction({
                        kind: 'remove',
                        role: 'character_sheet',
                        localPath: draft.permanentCharacterSheetPath!,
                      })
                    }
                  >
                    Remover
                  </Button>
                ) : null}
              </div>
            </div>

            <LocalImageThumb
              filePath={draft.permanentCharacterSheetPath}
              alt={`CharacterSheet permanente de ${draft.stageName}`}
              thumbWidth={1080}
              emptyLabel="Nenhuma CharacterSheet enviada ainda. Clique em 'Enviar CharacterSheet' acima (qualquer nome de arquivo é aceito)."
              className="max-h-[460px] w-full cursor-zoom-in rounded-xl border border-border-soft bg-cinema-stage object-contain"
              onClick={
                draft.permanentCharacterSheetPath
                  ? () =>
                      setZoomModal({
                        open: true,
                        title: `CharacterSheet Permanente — ${draft.stageName}`,
                        primaryPath: draft.permanentCharacterSheetPath ?? null,
                        primaryLabel: 'CharacterSheet Original (Intacta)',
                        secondaryPath: draft.primaryOfficialImagePath ?? null,
                        secondaryLabel: draft.primaryOfficialImagePath
                          ? 'Recorte Facial / Foto Principal'
                          : undefined,
                      })
                  : undefined
              }
            />

            {/* Avisos / bloqueio de recortes inválidos + atalho direto para Recorte Manual */}
            {draft.characterSheetAnalysis &&
            (draft.characterSheetAnalysis.warnings.length > 0 ||
              (draft.characterSheetAnalysis.rejectedCropsCount ?? 0) > 0 ||
              draft.characterSheetAnalysis.crops.length === 0) ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-caution/35 bg-caution/10 px-4 py-3 text-xs text-caution">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-caution" />
                    Validação automática de recortes
                  </div>
                  {draft.characterSheetAnalysis.warnings.map((w, idx) => (
                    <p key={`cs-warn-${idx}`} className="text-xs text-text-soft">
                      {w}
                    </p>
                  ))}
                  {(draft.characterSheetAnalysis.rejectedCropsCount ?? 0) > 0 ? (
                    <p className="text-xs text-text-soft">
                      {draft.characterSheetAnalysis.rejectedCropsCount} região(ões) reprovada(s) pelo validador (ex.: legenda ou múltiplos quadros) foram bloqueadas e NÃO serão enviadas ao Google Flow.
                    </p>
                  ) : null}
                </div>
                <Button
                  variant="secondary"
                  className="h-8 shrink-0 text-xs"
                  icon={<Crop className="h-3.5 w-3.5" />}
                  onClick={() =>
                    setManualCropModal({
                      open: true,
                      sheetRole: 'character_sheet',
                      initialEditCrop: null,
                    })
                  }
                >
                  Abrir Recorte Manual
                </Button>
              </div>
            ) : null}

            {/* Recortes semânticos validados da CharacterSheet (agrupados por categoria) */}
            {draft.characterSheetAnalysis && draft.characterSheetAnalysis.crops.length > 0 ? (
              <div className="space-y-4 rounded-xl border border-border-soft bg-topbar/60 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-ivory">
                    <Scissors className="h-3.5 w-3.5 text-info" />
                    Recortes Semânticos Validados ({draft.characterSheetAnalysis.crops.length})
                    {draft.characterSheetAnalysis.ocrUsed ? (
                      <span className="rounded-md border border-success/30 bg-success/10 px-2 py-0.5 text-xs font-medium text-success">
                        OCR espacial ativo
                      </span>
                    ) : null}
                    {draft.characterSheetAnalysis.visionAiUsed ? (
                      <span className="rounded-md border border-gold/30 bg-gold/10 px-2 py-0.5 text-xs font-medium text-gold">
                        Visão Semântica IA
                      </span>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                    <span
                      title={`Original: ${draft.characterSheetAnalysis.sourceWidth}×${draft.characterSheetAnalysis.sourceHeight}px`}
                    >
                      Original preservado
                    </span>
                    <Button
                      variant="secondary"
                      className="h-8 px-2.5 text-xs"
                      icon={<Crop className="h-3.5 w-3.5" />}
                      onClick={() =>
                        setManualCropModal({
                          open: true,
                          sheetRole: 'character_sheet',
                          initialEditCrop: null,
                        })
                      }
                    >
                      + Recorte manual
                    </Button>
                  </div>
                </div>

                {(
                  [
                    { key: 'face', title: 'Rosto, Ângulos, Close & Expressões' },
                    { key: 'detail', title: 'Detalhes Faciais & Cabelo' },
                    { key: 'tattoo', title: 'Tatuagens (Localização Anatômica)' },
                    { key: 'body', title: 'Corpo (Frontal, Lateral & Traseiro)' },
                  ] as const
                ).map((grp) => {
                  const groupItems = draft.characterSheetAnalysis!.crops.filter(
                    (c) => getSemanticCategoryMeta(c.semanticCategory).group === grp.key,
                  )
                  if (groupItems.length === 0) return null
                  return (
                    <div key={grp.key} className="space-y-2">
                      <div className="flex items-center justify-between text-xs font-semibold text-muted">
                        <span>
                          {grp.title} ({groupItems.length})
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                        {groupItems.map((crop) => (
                          <div
                            key={crop.id}
                            className="flex flex-col gap-1.5 rounded-lg border border-border-soft bg-card p-2"
                          >
                            <LocalImageThumb
                              filePath={crop.cropPath}
                              alt={crop.label}
                              thumbWidth={360}
                              className="h-28 w-full cursor-zoom-in rounded bg-cinema-stage object-contain"
                              onClick={() =>
                                setZoomModal({
                                  open: true,
                                  title: crop.label,
                                  primaryPath: crop.cropPath,
                                  primaryLabel: `${crop.label} (${crop.pixelBox.width}×${crop.pixelBox.height}px)`,
                                  secondaryPath: draft.permanentCharacterSheetPath ?? null,
                                  secondaryLabel: 'CharacterSheet Original',
                                })
                              }
                            />
                            <div className="truncate text-xs font-medium text-ivory" title={crop.label}>
                              {crop.label}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                              <span
                                className={`rounded px-1.5 py-0.5 font-medium ${
                                  crop.origin === 'manual_user_crop'
                                    ? 'bg-accent/15 text-accent'
                                    : crop.origin === 'auto_vision_ai'
                                      ? 'bg-gold/15 text-gold'
                                      : 'bg-success/15 text-success'
                                }`}
                              >
                                {crop.origin === 'manual_user_crop'
                                  ? 'Manual'
                                  : crop.origin === 'auto_vision_ai'
                                    ? 'Visão IA'
                                    : 'Validado'}
                              </span>
                              <span className="font-mono text-xs tabular-nums text-muted">
                                {crop.pixelBox.width}×{crop.pixelBox.height}
                              </span>
                            </div>
                            <div className="mt-auto flex items-center justify-between gap-1 border-t border-border-soft pt-1.5 text-xs">
                              <button
                                type="button"
                                className="text-info hover:underline"
                                onClick={() =>
                                  setManualCropModal({
                                    open: true,
                                    sheetRole: 'character_sheet',
                                    initialEditCrop: crop,
                                  })
                                }
                              >
                                Ajustar
                              </button>
                              <button
                                type="button"
                                className="text-danger hover:underline"
                                onClick={() =>
                                  void handleRemoveExtractedCrop('character_sheet', crop.id)
                                }
                              >
                                Remover
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : null}

            {draft.permanentCharacterSheetPath ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-soft bg-topbar/60 px-3.5 py-2 text-xs text-muted">
                {/* Visual Renaissance (H9): o nome do arquivo basta; o caminho completo fica na dica. */}
                <span className="truncate font-mono text-xs" title={draft.permanentCharacterSheetPath}>
                  {draft.permanentCharacterSheetPath.split(/[\\/]/).pop()}
                </span>
                {draft.primaryOfficialImagePath ? (
                  <Button
                    variant="secondary"
                    className="h-8 px-3 text-xs"
                    icon={<Columns2 className="h-3.5 w-3.5" />}
                    onClick={() =>
                      setZoomModal({
                        open: true,
                        title: `Comparar Identidade — ${draft.stageName}`,
                        primaryPath: draft.permanentCharacterSheetPath ?? null,
                        primaryLabel: 'CharacterSheet Original',
                        secondaryPath: draft.primaryOfficialImagePath ?? null,
                        secondaryLabel: 'Imagem Principal / Recorte Facial',
                      })
                    }
                  >
                    Comparar com recorte principal
                  </Button>
                ) : null}
              </div>
            ) : null}
          </Card>

          {/* PRANCHA 2: BandSheet Permanente da Banda */}
          <Card className="space-y-4">
            <div className="flex flex-col gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex h-6 w-6 items-center justify-center rounded-md border border-gold/35 bg-gold/12 font-mono text-xs font-semibold text-gold">
                    02
                  </span>
                  <h3 className="font-display text-xl leading-snug text-ivory">
                    Prancha da Banda — BandSheet ({draft.bandMembers.length} integrante{draft.bandMembers.length === 1 ? '' : 's'})
                  </h3>
                  {draft.permanentBandSheetPath ? (
                    <span className="inline-flex items-center gap-1 rounded-md border border-success/30 bg-success/10 px-2.5 py-0.5 text-xs font-medium text-success">
                      <Lock className="h-3 w-3" />
                      Protegida contra substituição automática
                    </span>
                  ) : isSolo ? (
                    <span className="rounded-md border border-border-soft bg-elevated px-2.5 py-0.5 text-xs text-muted">
                      Opcional para Artista Solo
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 text-xs text-muted">
                  Prancha da banda com rostos, instrumentos, nomes e funções (dupla ou banda de qualquer tamanho). O Atlas lê os nomes e tira um recorte limpo de cada músico.
                </p>
              </div>

              <div className="flex flex-wrap items-end gap-2">
                {draft.permanentBandSheetPath ? (
                  <div className="w-32">
                    <Select
                      label="Integrantes"
                      value={expectedBandCountInput}
                      onChange={(e) => setExpectedBandCountInput(e.target.value)}
                      options={[
                        { value: 'auto', label: 'Auto' },
                        { value: '2', label: '2 (Dupla)' },
                        { value: '3', label: '3 músicos' },
                        { value: '4', label: '4 músicos' },
                        { value: '5', label: '5 músicos' },
                        { value: '6', label: '6 músicos' },
                        { value: '7', label: '7 músicos' },
                        { value: '8', label: '8 músicos' },
                      ]}
                    />
                  </div>
                ) : null}
                {draft.permanentBandSheetPath ? (
                  <>
                    <Button
                      variant="secondary"
                      icon={
                        interpretingSheet === 'band_sheet' ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <ScanSearch className="h-4 w-4" />
                        )
                      }
                      disabled={interpretingSheet !== null}
                      onClick={() => void handleInterpretSheet('band_sheet')}
                    >
                      {interpretingSheet === 'band_sheet'
                        ? 'Interpretando...'
                        : 'Interpretar Banda & Extrair'}
                    </Button>
                    <Button
                      variant="secondary"
                      icon={<Crop className="h-4 w-4" />}
                      disabled={interpretingSheet !== null}
                      onClick={() =>
                        setManualCropModal({
                          open: true,
                          sheetRole: 'band_sheet',
                          initialEditCrop: null,
                        })
                      }
                    >
                      Recorte Manual
                    </Button>
                  </>
                ) : null}
                <Button
                  variant={draft.permanentBandSheetPath ? 'secondary' : 'primary'}
                  icon={
                    uploadingKey === 'band_sheet::' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Upload className="h-4 w-4" />
                    )
                  }
                  disabled={uploadingKey === 'band_sheet::' || interpretingSheet !== null}
                  onClick={() => {
                    if (draft.permanentBandSheetPath) {
                      setPendingSheetAction({
                        kind: 'replace',
                        role: 'band_sheet',
                      })
                    } else {
                      void handlePickAndUpload({
                        role: 'band_sheet',
                        label: `BandSheet permanente — ${draft.stageName}`,
                        explicitUserBandSheetReplace: true,
                      })
                    }
                  }}
                >
                  {draft.permanentBandSheetPath
                    ? 'Substituir BandSheet...'
                    : 'Enviar BandSheet'}
                </Button>
                {draft.permanentBandSheetPath ? (
                  <Button
                    variant="ghost"
                    className="text-danger"
                    icon={<Trash2 className="h-4 w-4" />}
                    onClick={() =>
                      setPendingSheetAction({
                        kind: 'remove',
                        role: 'band_sheet',
                        localPath: draft.permanentBandSheetPath!,
                      })
                    }
                  >
                    Remover
                  </Button>
                ) : null}
              </div>
            </div>

            <LocalImageThumb
              filePath={draft.permanentBandSheetPath}
              alt={`BandSheet permanente de ${draft.stageName}`}
              thumbWidth={1080}
              emptyLabel={
                isSolo
                  ? "Artista configurado como Solo. Caso forme dupla ou banda, clique em 'Enviar BandSheet' acima."
                  : "Nenhuma BandSheet enviada ainda. Clique em 'Enviar BandSheet' acima para extrair automaticamente todos os integrantes."
              }
              className="max-h-[460px] w-full cursor-zoom-in rounded-xl border border-border-soft bg-cinema-stage object-contain"
              onClick={
                draft.permanentBandSheetPath
                  ? () =>
                      setZoomModal({
                        open: true,
                        title: `BandSheet Permanente — ${draft.stageName}`,
                        primaryPath: draft.permanentBandSheetPath ?? null,
                        primaryLabel: 'BandSheet Original (Intacta)',
                      })
                  : undefined
              }
            />

            {/* Integrantes e recortes extraídos automaticamente da BandSheet */}
            {draft.bandSheetAnalysis && draft.bandSheetAnalysis.crops.length > 0 ? (
              <div className="space-y-4 rounded-xl border border-border-soft bg-topbar/60 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-ivory">
                    <Scissors className="h-3.5 w-3.5 text-gold" />
                    Integrantes & Recortes Extraídos Automaticamente ({draft.bandSheetAnalysis.detectedSubjectsCount} músico{draft.bandSheetAnalysis.detectedSubjectsCount === 1 ? '' : 's'})
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                    <span title={`Original: ${draft.bandSheetAnalysis.sourceWidth}×${draft.bandSheetAnalysis.sourceHeight}px`}>
                      Original preservado
                    </span>
                    {draft.bandSheetAnalysis.ocrUsed ? (
                      <span className="rounded-md border border-success/30 bg-success/10 px-2 py-0.5 text-xs font-medium text-success">
                        Nomes lidos da prancha
                      </span>
                    ) : null}
                    <Button
                      variant="secondary"
                      className="h-8 px-2.5 text-xs"
                      onClick={() => setActiveTab('banda')}
                    >
                      Editar detalhes da banda
                    </Button>
                  </div>
                </div>

                {/* Conjunto limpo sem faixa de legenda */}
                {(() => {
                  const ens = draft.bandSheetAnalysis?.crops.find(
                    (c) => c.kind === 'band_ensemble_clean',
                  )
                  if (!ens) return null
                  return (
                    <div className="space-y-1.5">
                      <div className="text-xs font-medium text-muted">
                        Conjunto da Banda (recorte limpo sem legendas — seguro para o Google Flow)
                      </div>
                      <LocalImageThumb
                        filePath={ens.cropPath}
                        alt={ens.label}
                        thumbWidth={1080}
                        className="max-h-48 w-full cursor-zoom-in rounded-lg border border-border-soft bg-cinema-stage object-contain"
                        onClick={() =>
                          setZoomModal({
                            open: true,
                            title: ens.label,
                            primaryPath: ens.cropPath,
                            primaryLabel: `Conjunto Limpo (${ens.pixelBox.width}×${ens.pixelBox.height}px)`,
                            secondaryPath: draft.permanentBandSheetPath ?? null,
                            secondaryLabel: 'BandSheet Original',
                          })
                        }
                      />
                    </div>
                  )
                })()}

                {/* Grid dos integrantes individuais extraídos */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                  {draft.bandMembers.map((member, idx) => (
                    <div
                      key={`bs-card-${member.id}`}
                      className="flex flex-col gap-2 rounded-lg border border-border-soft bg-card p-2.5"
                    >
                      <div className="grid grid-cols-2 gap-1.5">
                        <LocalImageThumb
                          filePath={member.extractedFaceCropPath || member.primaryImagePath}
                          alt={`Rosto — ${member.name}`}
                          thumbWidth={360}
                          emptyLabel="Rosto"
                          className="h-24 w-full cursor-zoom-in rounded bg-cinema-stage object-cover"
                          onClick={
                            member.extractedFaceCropPath || member.primaryImagePath
                              ? () =>
                                  setZoomModal({
                                    open: true,
                                    title: `${member.name} — Rosto Limpo (Sem Legenda)`,
                                    primaryPath:
                                      member.extractedFaceCropPath || member.primaryImagePath || null,
                                    primaryLabel: 'Recorte Facial Limpo',
                                    secondaryPath: member.extractedBodyInstrumentCropPath ?? null,
                                    secondaryLabel: member.extractedBodyInstrumentCropPath
                                      ? 'Recorte Corpo + Instrumento'
                                      : undefined,
                                  })
                              : undefined
                          }
                        />
                        <LocalImageThumb
                          filePath={member.extractedBodyInstrumentCropPath}
                          alt={`Corpo e instrumento — ${member.name}`}
                          thumbWidth={360}
                          emptyLabel="Instrumento"
                          className="h-24 w-full cursor-zoom-in rounded bg-cinema-stage object-cover"
                          onClick={
                            member.extractedBodyInstrumentCropPath
                              ? () =>
                                  setZoomModal({
                                    open: true,
                                    title: `${member.name} — Corpo & Instrumento`,
                                    primaryPath: member.extractedBodyInstrumentCropPath ?? null,
                                    primaryLabel: 'Recorte Corpo + Instrumento',
                                    secondaryPath: member.extractedFaceCropPath ?? null,
                                    secondaryLabel: 'Recorte Facial Limpo',
                                  })
                              : undefined
                          }
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="rounded border border-gold/30 bg-gold/10 px-1.5 py-0.5 font-mono text-xs font-semibold text-gold">
                            #{idx + 1}
                          </span>
                          <strong className="truncate text-xs text-ivory">{member.name}</strong>
                        </div>
                        <div className="mt-0.5 truncate text-xs text-accent">
                          {member.musicalRole || member.instrument}
                        </div>
                        <div className="truncate text-xs text-muted">
                          {member.officialInstrument || member.instrument}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {draft.permanentBandSheetPath ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-soft bg-topbar/60 px-3.5 py-2 text-xs text-muted">
                <span className="truncate font-mono text-xs" title={draft.permanentBandSheetPath}>
                  {draft.permanentBandSheetPath.split(/[\\/]/).pop()}
                </span>
              </div>
            ) : null}
          </Card>

          {/* Versões anteriores preservadas */}
          {(draft.permanentCharacterSheetHistory?.length ?? 0) > 0 ||
          (draft.permanentBandSheetHistory?.length ?? 0) > 0 ? (
            <Card className="space-y-3">
              <h4 className="text-sm font-semibold text-text">
                Versões Anteriores das Pranchas Preservadas (
                {(draft.permanentCharacterSheetHistory?.length ?? 0) +
                  (draft.permanentBandSheetHistory?.length ?? 0)}
                )
              </h4>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                {[
                  ...(draft.permanentCharacterSheetHistory ?? []),
                  ...(draft.permanentBandSheetHistory ?? []),
                ].map((hist) => (
                  <div
                    key={hist.id}
                    className="space-y-2 rounded-xl border border-border bg-elevated p-3"
                  >
                    <LocalImageThumb
                      filePath={hist.localPath}
                      alt={hist.label}
                      thumbWidth={360}
                      className="h-36 w-full cursor-zoom-in rounded-lg object-cover"
                      onClick={() =>
                        setZoomModal({
                          open: true,
                          title: hist.label,
                          primaryPath:
                            hist.role === 'band_sheet'
                              ? (draft.permanentBandSheetPath ?? hist.localPath)
                              : (draft.permanentCharacterSheetPath ?? hist.localPath),
                          primaryLabel: 'Prancha Atual',
                          secondaryPath: hist.localPath,
                          secondaryLabel: `Versão anterior (${hist.replacedAt?.slice(0, 10) ?? ''})`,
                        })
                      }
                    />
                    <div className="text-xs text-muted">
                      {hist.label} · Substituído em{' '}
                      {hist.replacedAt ? new Date(hist.replacedAt).toLocaleDateString('pt-BR') : '—'}
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          ) : null}
        </div>
      ) : null}

      {/* ABA 3: REFERÊNCIAS OFICIAIS */}
      {activeTab === 'referencias' ? (
        <div className="space-y-6">
          {(
            [
              {
                role: 'facial' as const,
                title: 'Referências Faciais Oficiais',
                desc: 'Close-ups, ângulos frontais, 3/4 e perfis oficiais fornecidos pelo usuário.',
                paths: draft.facialReferencePaths ?? [],
              },
              {
                role: 'body' as const,
                title: 'Referências Corporais Oficiais',
                desc: 'Fotos de corpo médio/inteiro demonstrando postura, proporções e tatuagens.',
                paths: draft.bodyReferencePaths ?? [],
              },
              {
                role: 'band_group' as const,
                title: 'Referências Oficiais da Banda em Conjunto',
                desc: 'Fotos oficiais do conjunto musical para coerência coletiva no palco.',
                paths: draft.bandGroupReferencePaths ?? [],
              },
            ] as const
          ).map((section) => (
            <Card key={section.role} className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-text">
                    {section.title} ({section.paths.length})
                  </h3>
                  <p className="mt-0.5 text-xs text-muted">{section.desc}</p>
                </div>
                <Button
                  variant="secondary"
                  className="h-9 text-xs"
                  icon={<ImagePlus className="h-3.5 w-3.5" />}
                  onClick={() =>
                    void handlePickAndUpload({
                      role: section.role,
                      label: `${section.title} — ${draft.stageName}`,
                    })
                  }
                >
                  Adicionar imagem oficial
                </Button>
              </div>

              {section.paths.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted">
                  Nenhuma imagem cadastrada nesta categoria. Clique em &ldquo;Adicionar imagem oficial&rdquo; para importar diretamente.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  {section.paths.map((imgPath, idx) => (
                    <div
                      key={`${section.role}-${idx}-${imgPath}`}
                      className="flex flex-col gap-2 rounded-xl border border-border bg-elevated p-2.5"
                    >
                      <LocalImageThumb
                        filePath={imgPath}
                        alt={`${section.title} #${idx + 1}`}
                        thumbWidth={360}
                        className="h-40 w-full cursor-zoom-in rounded-lg object-cover"
                        onClick={() =>
                          setZoomModal({
                            open: true,
                            title: `${section.title} #${idx + 1}`,
                            primaryPath: imgPath,
                            primaryLabel: 'Referência Oficial do Usuário',
                          })
                        }
                      />
                      <div className="flex items-center justify-between gap-2">
                        <span className="rounded border border-success/30 bg-success/10 px-1.5 py-0.5 text-xs font-medium text-success">
                          Oficial
                        </span>
                        <Button
                          variant="ghost"
                          className="h-8 px-2 text-xs text-danger"
                          icon={<Trash2 className="h-3 w-3" />}
                          onClick={() =>
                            void handleRemoveImage({ role: section.role, localPath: imgPath })
                          }
                        >
                          Remover
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          ))}
        </div>
      ) : null}

      {/* ABA 4: BANDA & INTEGRANTES */}
      {activeTab === 'banda' ? (
        <div className="space-y-6">
          <Card className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-text">
                  Formação Musical & Integrantes da Banda ({draft.bandMembers.length})
                </h3>
                <p className="mt-0.5 text-xs text-muted">
                  Suporta artistas solo (0 integrantes), duplas, bandas completas e formações variáveis. Cada músico possui identidade e CharacterSheet independentes.
                </p>
              </div>
              <div className="w-60">
                <Select
                  label="Formação do artista"
                  value={draft.formationType ?? 'solo'}
                  onChange={(e) =>
                    updateDraft((p) => ({
                      ...p,
                      formationType: e.target.value as ArtistFormationType,
                    }))
                  }
                  options={FORMATION_OPTIONS}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 rounded-xl border border-dashed border-border p-3.5 md:grid-cols-4">
              <Input
                label="Nome do músico"
                value={newMemberName}
                onChange={(e) => setNewMemberName(e.target.value)}
                placeholder="Ex.: Felipe Rocha"
              />
              <Input
                label="Função musical"
                value={newMemberRole}
                onChange={(e) => setNewMemberRole(e.target.value)}
                placeholder="Ex.: Baterista"
              />
              <Input
                label="Instrumento oficial"
                value={newMemberInstrument}
                onChange={(e) => setNewMemberInstrument(e.target.value)}
                placeholder="Ex.: Bateria acústica madeira natural"
              />
              <div className="flex items-end">
                <Button
                  className="h-10 w-full text-xs"
                  icon={<Plus className="h-4 w-4" />}
                  onClick={addBandMember}
                >
                  Adicionar integrante
                </Button>
              </div>
            </div>
          </Card>

          {draft.bandMembers.length === 0 ? (
            <Card className="py-10 text-center text-xs text-muted">
              Este artista está configurado como <strong>Artista Solo</strong> (nenhum integrante cadastrado). Adicione músicos acima caso forme uma dupla ou banda.
            </Card>
          ) : (
            <div className="space-y-4">
              {draft.bandMembers.map((member, mIdx) => (
                <Card key={member.id} className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                    <div className="flex items-center gap-2">
                      <span className="flex h-6 w-6 items-center justify-center rounded-md border border-accent/30 bg-accent/12 font-mono text-xs font-semibold text-accent">
                        {mIdx + 1}
                      </span>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-sm font-semibold text-text">{member.name}</h4>
                          {member.extractedFaceCropPath ? (
                            <span className="inline-flex items-center gap-1 rounded-md border border-gold/30 bg-gold/10 px-2 py-0.5 text-xs font-medium text-gold">
                              <Scissors className="h-3 w-3" />
                              Extraído da BandSheet
                            </span>
                          ) : null}
                        </div>
                        <p className="text-xs text-muted">
                          {member.musicalRole || member.instrument} · Instrumento:{' '}
                          {member.officialInstrument || member.instrument}
                        </p>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      className="h-8 px-2.5 text-xs text-danger"
                      icon={<Trash2 className="h-3.5 w-3.5" />}
                      onClick={() =>
                        updateDraft((prev) => ({
                          ...prev,
                          bandMembers: prev.bandMembers.filter((m) => m.id !== member.id),
                        }))
                      }
                    >
                      Remover integrante
                    </Button>
                  </div>

                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                    {/* Foto principal + CharacterSheet individual */}
                    <div className="space-y-3">
                      <div className="space-y-2">
                        <div className="text-xs font-medium text-muted">Imagem Principal Individual</div>
                        <LocalImageThumb
                          filePath={member.primaryImagePath}
                          alt={`Foto principal de ${member.name}`}
                          thumbWidth={360}
                          emptyLabel="Sem foto individual (envie a BandSheet na aba Pranchas Oficiais)"
                          className="h-40 w-full cursor-zoom-in rounded-xl border border-border object-cover"
                          onClick={
                            member.primaryImagePath
                              ? () =>
                                  setZoomModal({
                                    open: true,
                                    title: `${member.name} — Imagem Principal`,
                                    primaryPath: member.primaryImagePath ?? null,
                                  })
                              : undefined
                          }
                        />
                        <div className="flex gap-2">
                          <Button
                            variant="secondary"
                            className="h-8 flex-1 text-xs"
                            icon={<Upload className="h-3 w-3" />}
                            onClick={() =>
                              void handlePickAndUpload({
                                role: 'musician_primary',
                                memberId: member.id,
                                label: `Foto principal — ${member.name}`,
                              })
                            }
                          >
                            {member.primaryImagePath ? 'Substituir' : 'Adicionar foto'}
                          </Button>
                          {member.primaryImagePath ? (
                            <Button
                              variant="ghost"
                              className="h-8 px-2 text-xs text-danger"
                              onClick={() =>
                                void handleRemoveImage({
                                  role: 'musician_primary',
                                  memberId: member.id,
                                  localPath: member.primaryImagePath!,
                                })
                              }
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          ) : null}
                        </div>
                      </div>

                      <div className="space-y-2 border-t border-border pt-3">
                        <div className="flex items-center justify-between text-xs font-medium text-muted">
                          <span>CharacterSheet Individual</span>
                          {member.characterSheetPath ? (
                            <span className="inline-flex items-center gap-1 text-xs text-success">
                              <Lock className="h-3 w-3" /> Protegido
                            </span>
                          ) : null}
                        </div>
                        <LocalImageThumb
                          filePath={member.characterSheetPath}
                          alt={`CharacterSheet de ${member.name}`}
                          thumbWidth={360}
                          emptyLabel="Opcional (ou use a BandSheet consolidada)"
                          className="h-32 w-full cursor-zoom-in rounded-xl border border-border object-cover"
                          onClick={
                            member.characterSheetPath
                              ? () =>
                                  setZoomModal({
                                    open: true,
                                    title: `${member.name} — CharacterSheet Individual`,
                                    primaryPath: member.characterSheetPath ?? null,
                                  })
                              : undefined
                          }
                        />
                        <div className="flex gap-2">
                          <Button
                            variant="secondary"
                            className="h-8 flex-1 text-xs"
                            icon={<Layers className="h-3 w-3" />}
                            onClick={() => {
                              if (member.characterSheetPath) {
                                setPendingSheetAction({
                                  kind: 'replace',
                                  role: 'musician_character_sheet',
                                  memberId: member.id,
                                  memberName: member.name,
                                })
                              } else {
                                void handlePickAndUpload({
                                  role: 'musician_character_sheet',
                                  memberId: member.id,
                                  label: `CharacterSheet — ${member.name}`,
                                  explicitUserCharacterSheetReplace: true,
                                })
                              }
                            }}
                          >
                            {member.characterSheetPath ? 'Substituir Sheet...' : 'Adicionar Sheet'}
                          </Button>
                          {member.characterSheetPath ? (
                            <Button
                              variant="ghost"
                              className="h-8 px-2 text-xs text-danger"
                              onClick={() =>
                                setPendingSheetAction({
                                  kind: 'remove',
                                  role: 'musician_character_sheet',
                                  memberId: member.id,
                                  memberName: member.name,
                                  localPath: member.characterSheetPath!,
                                })
                              }
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    {/* Campos detalhados do músico */}
                    <div className="space-y-3 lg:col-span-2">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <Input
                          label="Nome"
                          value={member.name}
                          onChange={(e) =>
                            updateDraft((prev) => ({
                              ...prev,
                              bandMembers: prev.bandMembers.map((m) =>
                                m.id === member.id ? { ...m, name: e.target.value } : m,
                              ),
                            }))
                          }
                        />
                        <Input
                          label="Função musical"
                          value={member.musicalRole ?? ''}
                          onChange={(e) =>
                            updateDraft((prev) => ({
                              ...prev,
                              bandMembers: prev.bandMembers.map((m) =>
                                m.id === member.id ? { ...m, musicalRole: e.target.value } : m,
                              ),
                            }))
                          }
                        />
                        <Input
                          label="Instrumento oficial"
                          value={member.officialInstrument ?? member.instrument}
                          onChange={(e) =>
                            updateDraft((prev) => ({
                              ...prev,
                              bandMembers: prev.bandMembers.map((m) =>
                                m.id === member.id
                                  ? {
                                      ...m,
                                      instrument: e.target.value,
                                      officialInstrument: e.target.value,
                                    }
                                  : m,
                              ),
                            }))
                          }
                        />
                      </div>

                      <Textarea
                        label="Características físicas permanentes do músico"
                        rows={2}
                        value={member.physicalCharacteristics ?? ''}
                        onChange={(e) =>
                          updateDraft((prev) => ({
                            ...prev,
                            bandMembers: prev.bandMembers.map((m) =>
                              m.id === member.id
                                ? { ...m, physicalCharacteristics: e.target.value }
                                : m,
                            ),
                          }))
                        }
                        placeholder="Ex.: Cabelos grisalhos curtos, cavanhaque, tatuagens nos antebraços..."
                      />

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <Textarea
                          label="Preferências de figurino do músico"
                          rows={2}
                          value={member.wardrobePreferences ?? ''}
                          onChange={(e) =>
                            updateDraft((prev) => ({
                              ...prev,
                              bandMembers: prev.bandMembers.map((m) =>
                                m.id === member.id
                                  ? { ...m, wardrobePreferences: e.target.value }
                                  : m,
                              ),
                            }))
                          }
                          placeholder="Ex.: Camisa jeans fosca ou camiseta neutra, sem estampas..."
                        />
                        <Textarea
                          label="Notas de palco / continuidade"
                          rows={2}
                          value={member.notes ?? ''}
                          onChange={(e) =>
                            updateDraft((prev) => ({
                              ...prev,
                              bandMembers: prev.bandMembers.map((m) =>
                                m.id === member.id ? { ...m, notes: e.target.value } : m,
                              ),
                            }))
                          }
                          placeholder="Ex.: Posição habitual ao fundo centro-direito..."
                        />
                      </div>

                      {/* Foto do instrumento + referências visuais adicionais do músico */}
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-elevated p-3">
                        <div className="text-xs text-muted">
                          <strong>Referências adicionais:</strong>{' '}
                          {member.additionalReferencePaths?.length ?? 0} foto(s) ·{' '}
                          <strong>Foto do instrumento:</strong>{' '}
                          {member.instrumentReferenceImagePath ? 'Cadastrada' : 'Opcional'}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            variant="secondary"
                            className="h-8 px-2.5 text-xs"
                            icon={<Guitar className="h-3.5 w-3.5" />}
                            onClick={() =>
                              void handlePickAndUpload({
                                role: 'instrument',
                                memberId: member.id,
                                label: `Instrumento — ${member.name}`,
                              })
                            }
                          >
                            {member.instrumentReferenceImagePath
                              ? 'Trocar foto do instrumento'
                              : 'Foto do instrumento'}
                          </Button>
                          <Button
                            variant="secondary"
                            className="h-8 px-2.5 text-xs"
                            icon={<ImagePlus className="h-3.5 w-3.5" />}
                            onClick={() =>
                              void handlePickAndUpload({
                                role: 'musician_additional',
                                memberId: member.id,
                                label: `Referência adicional — ${member.name}`,
                              })
                            }
                          >
                            + Ref. visual adicional
                          </Button>
                        </div>
                      </div>

                      {(member.additionalReferencePaths?.length ?? 0) > 0 ||
                      member.instrumentReferenceImagePath ? (
                        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                          {member.instrumentReferenceImagePath ? (
                            <div className="rounded-lg border border-border bg-elevated p-1.5 space-y-1">
                              <LocalImageThumb
                                filePath={member.instrumentReferenceImagePath}
                                alt={`Instrumento de ${member.name}`}
                                thumbWidth={360}
                                className="h-24 w-full cursor-zoom-in rounded object-cover"
                                onClick={() =>
                                  setZoomModal({
                                    open: true,
                                    title: `Instrumento — ${member.name}`,
                                    primaryPath: member.instrumentReferenceImagePath ?? null,
                                  })
                                }
                              />
                              <div className="flex items-center justify-between text-xs text-muted">
                                <span>Instrumento</span>
                                <button
                                  type="button"
                                  className="text-danger hover:underline"
                                  onClick={() =>
                                    void handleRemoveImage({
                                      role: 'instrument',
                                      memberId: member.id,
                                      localPath: member.instrumentReferenceImagePath!,
                                    })
                                  }
                                >
                                  Remover
                                </button>
                              </div>
                            </div>
                          ) : null}
                          {(member.additionalReferencePaths ?? []).map((extraPath, eIdx) => (
                            <div
                              key={`${member.id}-extra-${eIdx}`}
                              className="rounded-lg border border-border bg-elevated p-1.5 space-y-1"
                            >
                              <LocalImageThumb
                                filePath={extraPath}
                                alt={`Ref adicional ${eIdx + 1} de ${member.name}`}
                                thumbWidth={360}
                                className="h-24 w-full cursor-zoom-in rounded object-cover"
                                onClick={() =>
                                  setZoomModal({
                                    open: true,
                                    title: `${member.name} — Referência #${eIdx + 1}`,
                                    primaryPath: extraPath,
                                  })
                                }
                              />
                              <div className="flex items-center justify-between text-xs text-muted">
                                <span>Extra #{eIdx + 1}</span>
                                <button
                                  type="button"
                                  className="text-danger hover:underline"
                                  onClick={() =>
                                    void handleRemoveImage({
                                      role: 'musician_additional',
                                      memberId: member.id,
                                      localPath: extraPath,
                                    })
                                  }
                                >
                                  Remover
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {/* ABA 5: INSTRUMENTOS & MICROFONES */}
      {activeTab === 'equipamentos' ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Instrumentos de Referência */}
          <Card className="space-y-4">
            <div className="flex items-center gap-2">
              <Guitar className="h-4 w-4 text-muted" />
              <div>
                <h3 className="text-sm font-semibold text-text">
                  Instrumentos de Referência ({draft.referenceInstruments?.length ?? 0})
                </h3>
                <p className="text-xs text-muted">
                  Instrumentos oficiais usados pelo artista/banda para manter fidelidade visual.
                </p>
              </div>
            </div>

            <div className="space-y-3">
              {(draft.referenceInstruments ?? []).map((inst) => (
                <div
                  key={inst.id}
                  className="flex gap-3 rounded-xl border border-border bg-elevated p-3"
                >
                  <div className="w-24 shrink-0">
                    <LocalImageThumb
                      filePath={inst.referenceImagePath}
                      alt={inst.name}
                      thumbWidth={360}
                      emptyLabel="Sem foto"
                      className="h-20 w-24 cursor-zoom-in rounded-lg object-cover"
                      onClick={
                        inst.referenceImagePath
                          ? () =>
                              setZoomModal({
                                open: true,
                                title: `Instrumento — ${inst.name}`,
                                primaryPath: inst.referenceImagePath ?? null,
                              })
                          : undefined
                      }
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <strong className="truncate text-sm text-text">{inst.name}</strong>
                      <span className="rounded border border-border-soft bg-topbar px-1.5 py-0.5 text-xs text-muted">
                        {inst.category}
                      </span>
                    </div>
                    <p className="text-xs text-muted">{inst.description || 'Sem descrição'}</p>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <Button
                        variant="secondary"
                        className="h-8 px-2.5 text-xs"
                        icon={<Upload className="h-3 w-3" />}
                        onClick={() =>
                          void handlePickAndUpload({
                            role: 'instrument',
                            equipmentId: inst.id,
                            label: `Instrumento — ${inst.name}`,
                          })
                        }
                      >
                        {inst.referenceImagePath ? 'Trocar foto' : 'Enviar foto'}
                      </Button>
                      <Button
                        variant="ghost"
                        className="h-8 px-2.5 text-xs text-danger"
                        onClick={() =>
                          updateDraft((prev) => ({
                            ...prev,
                            referenceInstruments: (prev.referenceInstruments ?? []).filter(
                              (i) => i.id !== inst.id,
                            ),
                          }))
                        }
                      >
                        Remover
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-3 rounded-xl border border-dashed border-border p-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Input
                  label="Nome do instrumento"
                  value={newInstName}
                  onChange={(e) => setNewInstName(e.target.value)}
                  placeholder="Ex.: Violão aço Sunburst fosco"
                />
                <Input
                  label="Categoria"
                  value={newInstCategory}
                  onChange={(e) => setNewInstCategory(e.target.value)}
                  placeholder="Violão / Guitarra / Bateria / Baixo"
                />
              </div>
              <Input
                label="Detalhes visuais (madeira, cor, acabamento)"
                value={newInstDesc}
                onChange={(e) => setNewInstDesc(e.target.value)}
                placeholder="Ex.: Corpo dreadnought madeira natural fosca, sem logos..."
              />
              <Button
                className="h-9 w-full text-xs"
                icon={<Plus className="h-3.5 w-3.5" />}
                onClick={() => addEquipment('instrument')}
              >
                Adicionar instrumento de referência
              </Button>
            </div>
          </Card>

          {/* Microfones de Referência */}
          <Card className="space-y-4">
            <div className="flex items-center gap-2">
              <Mic2 className="h-4 w-4 text-muted" />
              <div>
                <h3 className="text-sm font-semibold text-text">
                  Microfones de Referência ({draft.referenceMicrophones?.length ?? 0})
                </h3>
                <p className="text-xs text-muted">
                  Microfone padrão do artista. Microfones personalizados de uma produção específica ficam isolados na produção.
                </p>
              </div>
            </div>

            <div className="space-y-3">
              {(draft.referenceMicrophones ?? []).map((mic) => (
                <div
                  key={mic.id}
                  className="flex gap-3 rounded-xl border border-border bg-elevated p-3"
                >
                  <div className="w-24 shrink-0">
                    <LocalImageThumb
                      filePath={mic.referenceImagePath}
                      alt={mic.name}
                      thumbWidth={360}
                      emptyLabel="Sem foto"
                      className="h-20 w-24 cursor-zoom-in rounded-lg object-cover"
                      onClick={
                        mic.referenceImagePath
                          ? () =>
                              setZoomModal({
                                open: true,
                                title: `Microfone — ${mic.name}`,
                                primaryPath: mic.referenceImagePath ?? null,
                              })
                          : undefined
                      }
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <strong className="truncate text-sm text-text">{mic.name}</strong>
                      <span className="rounded border border-border-soft bg-topbar px-1.5 py-0.5 text-xs text-muted">
                        {mic.category}
                      </span>
                    </div>
                    <p className="text-xs text-muted">{mic.description || 'Sem descrição'}</p>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <Button
                        variant="secondary"
                        className="h-8 px-2.5 text-xs"
                        icon={<Upload className="h-3 w-3" />}
                        onClick={() =>
                          void handlePickAndUpload({
                            role: 'microphone',
                            equipmentId: mic.id,
                            label: `Microfone — ${mic.name}`,
                          })
                        }
                      >
                        {mic.referenceImagePath ? 'Trocar foto' : 'Enviar foto'}
                      </Button>
                      <Button
                        variant="ghost"
                        className="h-8 px-2.5 text-xs text-danger"
                        onClick={() =>
                          updateDraft((prev) => ({
                            ...prev,
                            referenceMicrophones: (prev.referenceMicrophones ?? []).filter(
                              (i) => i.id !== mic.id,
                            ),
                          }))
                        }
                      >
                        Remover
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-3 rounded-xl border border-dashed border-border p-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Input
                  label="Nome do microfone"
                  value={newMicName}
                  onChange={(e) => setNewMicName(e.target.value)}
                  placeholder="Ex.: Dinâmico preto fosco em pedestal reto"
                />
                <Input
                  label="Tipo / Categoria"
                  value={newMicCategory}
                  onChange={(e) => setNewMicCategory(e.target.value)}
                  placeholder="Dinâmico / Condensador / Vintage"
                />
              </div>
              <Input
                label="Detalhes visuais e posicionamento"
                value={newMicDesc}
                onChange={(e) => setNewMicDesc(e.target.value)}
                placeholder="Ex.: Posicionado abaixo do queixo, sem obstruir lábios em LipSync..."
              />
              <Button
                className="h-9 w-full text-xs"
                icon={<Plus className="h-3.5 w-3.5" />}
                onClick={() => addEquipment('microphone')}
              >
                Adicionar microfone de referência
              </Button>
            </div>
          </Card>
        </div>
      ) : null}

      {/* ABA 6: HISTÓRICO DE FIGURINOS, PRODUÇÕES & AUDITORIA FLOW */}
      {activeTab === 'historico' ? (
        <div className="space-y-6">
          {/* Produções automáticas registradas */}
          <Card className="space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-text">
                Histórico de Produções & Figurinos por Obra ({workspace.productionHistory.length})
              </h3>
              <p className="mt-0.5 text-xs text-muted">
                Cada produção mantém seus próprios cenários e figurinos sem alterar a identidade permanente acima.
              </p>
            </div>

            {workspace.productionHistory.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted">
                Nenhuma produção do Clipe com IA registrada ainda para este artista.
              </div>
            ) : (
              <div className="space-y-3">
                {workspace.productionHistory.map((prod) => (
                  <div
                    key={prod.projectId}
                    className="rounded-xl border border-border bg-elevated p-4 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <strong className="text-sm text-text">{prod.projectName}</strong>
                        <span className="ml-2 text-xs text-muted">
                          {new Date(prod.createdAt).toLocaleDateString('pt-BR')}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-xs">
                        {prod.productionState ? (
                          <span className="rounded-md border border-border-soft bg-card px-2 py-0.5 text-text">
                            {prod.productionState}
                          </span>
                        ) : null}
                        <span className="rounded-md border border-success/30 bg-success/10 px-2 py-0.5 text-success">
                          {prod.referencesSentCount} ref(s) auditadas no Flow
                        </span>
                      </div>
                    </div>

                    {Object.keys(prod.wardrobeByRole).length > 0 ? (
                      <div className="space-y-1 text-xs">
                        <div className="font-medium text-muted">Figurinos da produção (Bíblia Visual):</div>
                        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                          {Object.entries(prod.wardrobeByRole).map(([role, look]) => (
                            <div key={role} className="rounded-md border border-border-soft bg-topbar/60 px-2.5 py-1.5 text-muted">
                              <strong className="text-text">{role}:</strong> {look}
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : prod.wardrobeLooks.length > 0 ? (
                      <div className="text-xs text-muted">
                        <strong>Figurinos:</strong> {prod.wardrobeLooks.join(' · ')}
                      </div>
                    ) : null}

                    {prod.locations.length > 0 ? (
                      <div className="text-xs text-muted">
                        <strong>Cenários da produção:</strong> {prod.locations.join(' · ')}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* Avaliações manuais de produções */}
          <Card className="space-y-4">
            <h3 className="text-sm font-semibold text-text">
              Avaliações & Notas de Produções ({draft.productionEvaluations?.length ?? 0})
            </h3>
            <div className="grid grid-cols-1 gap-3 rounded-xl border border-dashed border-border p-3.5 md:grid-cols-2">
              <Input
                label="Título da produção"
                value={newEvalTitle}
                onChange={(e) => setNewEvalTitle(e.target.value)}
                placeholder="Ex.: Barulho Que Ele Fez"
              />
              <Select
                label="Avaliação"
                value={String(newEvalRating)}
                onChange={(e) => setNewEvalRating(Number(e.target.value))}
                options={[
                  { value: '5', label: '5 ★ — Excelente' },
                  { value: '4', label: '4 ★ — Muito boa' },
                  { value: '3', label: '3 ★ — Satisfatória' },
                  { value: '2', label: '2 ★ — Precisa ajustes' },
                  { value: '1', label: '1 ★ — Reprovada' },
                ]}
              />
              <Input
                label="Resumo do figurino utilizado"
                value={newEvalWardrobe}
                onChange={(e) => setNewEvalWardrobe(e.target.value)}
                placeholder="Ex.: Sobrecamisa oliva mangas compridas abotoadas..."
              />
              <Input
                label="Cenário utilizado (opcional)"
                value={newEvalScenario}
                onChange={(e) => setNewEvalScenario(e.target.value)}
                placeholder="Ex.: Casarão comunitário / Alpendre"
              />
              <div className="md:col-span-2">
                <Textarea
                  label="Observações artísticas / aprendizado"
                  rows={2}
                  value={newEvalNotes}
                  onChange={(e) => setNewEvalNotes(e.target.value)}
                  placeholder="O que funcionou bem nesta produção e o que melhorar nas próximas..."
                />
              </div>
              <div className="md:col-span-2 flex justify-end">
                <Button
                  className="h-9 text-xs"
                  icon={<Plus className="h-3.5 w-3.5" />}
                  onClick={addProductionEvaluation}
                >
                  Registrar avaliação
                </Button>
              </div>
            </div>

            {(draft.productionEvaluations ?? []).length > 0 ? (
              <div className="space-y-2.5">
                {(draft.productionEvaluations ?? []).map((ev) => (
                  <div
                    key={ev.id}
                    className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border bg-elevated p-3"
                  >
                    <div className="space-y-1 text-xs">
                      <div className="flex items-center gap-2">
                        <strong className="text-sm text-text">{ev.productionTitle}</strong>
                        {ev.rating ? (
                          <span className="inline-flex items-center gap-1 rounded-md border border-gold/30 bg-gold/10 px-2 py-0.5 text-xs font-semibold tabular-nums text-gold">
                            <Star className="h-3 w-3 fill-gold" /> {ev.rating}/5
                          </span>
                        ) : null}
                      </div>
                      {ev.wardrobeSummary ? (
                        <div className="text-muted">
                          <strong>Figurino:</strong> {ev.wardrobeSummary}
                        </div>
                      ) : null}
                      {ev.scenarioSummary ? (
                        <div className="text-muted">
                          <strong>Cenário:</strong> {ev.scenarioSummary}
                        </div>
                      ) : null}
                      {ev.notes ? <p className="text-muted">{ev.notes}</p> : null}
                    </div>
                    <Button
                      variant="ghost"
                      className="h-8 px-2.5 text-xs text-danger"
                      onClick={() =>
                        updateDraft((prev) => ({
                          ...prev,
                          productionEvaluations: (prev.productionEvaluations ?? []).filter(
                            (x) => x.id !== ev.id,
                          ),
                        }))
                      }
                    >
                      Remover
                    </Button>
                  </div>
                ))}
              </div>
            ) : null}
          </Card>

          {/* Auditoria de Referências Enviadas ao Google Flow */}
          <Card className="space-y-3">
            <h3 className="text-sm font-semibold text-text">
              Auditoria de Ingredientes Enviados ao Google Flow ({workspace.recentGenerationAudits.length})
            </h3>
            {workspace.recentGenerationAudits.length === 0 ? (
              <p className="text-xs text-muted">
                Nenhuma geração auditada registrada ainda para este artista. Todas as futuras gerações no Google Flow registrarão exatamente quais referências oficiais foram enviadas.
              </p>
            ) : (
              <div className="space-y-2">
                {workspace.recentGenerationAudits.map((audit) => (
                  <div
                    key={audit.id}
                    className="rounded-xl border border-border bg-elevated p-3 text-xs space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-text">
                        {audit.targetKind === 'scene_frame' ? 'Frame de Cena' : 'Referência'}:{' '}
                        {audit.targetRefOrSceneId}
                      </span>
                      <span className="text-xs tabular-nums text-muted">
                        {new Date(audit.createdAt).toLocaleString('pt-BR')}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {audit.referencesSent.map((ref, idx) => (
                        <span
                          key={`${audit.id}-${idx}`}
                          className={`rounded-md border px-2 py-0.5 text-xs font-medium ${
                            ref.origin === 'user_official'
                              ? 'border-success/30 bg-success/10 text-success'
                              : 'border-info/30 bg-info/10 text-info'
                          }`}
                        >
                          {ref.origin === 'user_official' ? 'Oficial' : 'Derivada'}: {ref.refId} (
                          {ref.originalSha256.slice(0, 8)})
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      ) : null}

      {/* ABA 7: PREFERÊNCIAS ARTÍSTICAS & MEMÓRIA */}
      {activeTab === 'preferencias' ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card className="space-y-4">
              <h3 className="text-sm font-semibold text-text">Identidade Musical e Artística</h3>
              <Input
                label="Gêneros musicais (separados por vírgula)"
                value={(draft.musicalIdentity?.genres ?? []).join(', ')}
                onChange={(e) =>
                  updateDraft((prev) => ({
                    ...prev,
                    musicalIdentity: {
                      ...(prev.musicalIdentity ?? {
                        genres: [],
                        vocalProfile: '',
                        artisticPersona: '',
                        visualSignature: '',
                        avoidVisualElements: [],
                      }),
                      genres: splitLinesOrCommas(e.target.value),
                    },
                  }))
                }
                placeholder="Ex.: Country Gospel, Worship Acústico, Folk Brasileiro"
              />
              <Input
                label="Perfil vocal"
                value={draft.musicalIdentity?.vocalProfile ?? ''}
                onChange={(e) =>
                  updateDraft((prev) => ({
                    ...prev,
                    musicalIdentity: {
                      ...(prev.musicalIdentity ?? {
                        genres: [],
                        vocalProfile: '',
                        artisticPersona: '',
                        visualSignature: '',
                        avoidVisualElements: [],
                      }),
                      vocalProfile: e.target.value,
                    },
                  }))
                }
                placeholder="Ex.: Barítono grave, interpretação contida e verdadeira"
              />
              <Textarea
                label="Persona artística / presença de palco"
                rows={2}
                value={draft.musicalIdentity?.artisticPersona ?? ''}
                onChange={(e) =>
                  updateDraft((prev) => ({
                    ...prev,
                    musicalIdentity: {
                      ...(prev.musicalIdentity ?? {
                        genres: [],
                        vocalProfile: '',
                        artisticPersona: '',
                        visualSignature: '',
                        avoidVisualElements: [],
                      }),
                      artisticPersona: e.target.value,
                    },
                  }))
                }
              />
              <Textarea
                label="Assinatura visual e cinematográfica desejada"
                rows={2}
                value={draft.musicalIdentity?.visualSignature ?? ''}
                onChange={(e) =>
                  updateDraft((prev) => ({
                    ...prev,
                    musicalIdentity: {
                      ...(prev.musicalIdentity ?? {
                        genres: [],
                        vocalProfile: '',
                        artisticPersona: '',
                        visualSignature: '',
                        avoidVisualElements: [],
                      }),
                      visualSignature: e.target.value,
                    },
                  }))
                }
              />
              <Input
                label="Elementos visuais a evitar (separados por vírgula)"
                value={(draft.musicalIdentity?.avoidVisualElements ?? []).join(', ')}
                onChange={(e) =>
                  updateDraft((prev) => ({
                    ...prev,
                    musicalIdentity: {
                      ...(prev.musicalIdentity ?? {
                        genres: [],
                        vocalProfile: '',
                        artisticPersona: '',
                        visualSignature: '',
                        avoidVisualElements: [],
                      }),
                      avoidVisualElements: splitLinesOrCommas(e.target.value),
                    },
                  }))
                }
                placeholder="Ex.: Neon artificial, brilho HDR exagerado, bastidores de camarim"
              />
            </Card>

            <Card className="space-y-4">
              <h3 className="text-sm font-semibold text-text">Preferências Duradouras de Figurino</h3>
              <p className="text-xs text-muted">
                Diretrizes gerais de gosto do artista. Cada música continua criando seu próprio figurino inédito.
              </p>
              <Input
                label="Estilos preferidos (separados por vírgula)"
                value={(draft.wardrobePreferences?.preferredStyles ?? []).join(', ')}
                onChange={(e) =>
                  updateDraft((prev) => ({
                    ...prev,
                    wardrobePreferences: {
                      ...(prev.wardrobePreferences ?? {
                        preferredStyles: [],
                        preferredFabricsAndPalette: [],
                        avoidStyles: [],
                        notes: '',
                      }),
                      preferredStyles: splitLinesOrCommas(e.target.value),
                    },
                  }))
                }
                placeholder="Ex.: Casual rústico contemporâneo, sobreposições sóbrias"
              />
              <Input
                label="Tecidos e paleta preferidos (separados por vírgula)"
                value={(draft.wardrobePreferences?.preferredFabricsAndPalette ?? []).join(', ')}
                onChange={(e) =>
                  updateDraft((prev) => ({
                    ...prev,
                    wardrobePreferences: {
                      ...(prev.wardrobePreferences ?? {
                        preferredStyles: [],
                        preferredFabricsAndPalette: [],
                        avoidStyles: [],
                        notes: '',
                      }),
                      preferredFabricsAndPalette: splitLinesOrCommas(e.target.value),
                    },
                  }))
                }
                placeholder="Ex.: Algodão fosco, linho rústico, tons terrosos, azul petróleo"
              />
              <Input
                label="Estilos / peças a evitar (separados por vírgula)"
                value={(draft.wardrobePreferences?.avoidStyles ?? []).join(', ')}
                onChange={(e) =>
                  updateDraft((prev) => ({
                    ...prev,
                    wardrobePreferences: {
                      ...(prev.wardrobePreferences ?? {
                        preferredStyles: [],
                        preferredFabricsAndPalette: [],
                        avoidStyles: [],
                        notes: '',
                      }),
                      avoidStyles: splitLinesOrCommas(e.target.value),
                    },
                  }))
                }
                placeholder="Ex.: Logotipos grandes, brilho sintético, estampas chamativas"
              />
              <Textarea
                label="Observações gerais de figurino"
                rows={3}
                value={draft.wardrobePreferences?.notes ?? ''}
                onChange={(e) =>
                  updateDraft((prev) => ({
                    ...prev,
                    wardrobePreferences: {
                      ...(prev.wardrobePreferences ?? {
                        preferredStyles: [],
                        preferredFabricsAndPalette: [],
                        avoidStyles: [],
                        notes: '',
                      }),
                      notes: e.target.value,
                    },
                  }))
                }
              />
            </Card>
          </div>

          {/* Diretrizes duradouras */}
          <Card className="space-y-3">
            <h3 className="text-sm font-semibold text-text">
              Diretrizes Artísticas Duradouras ({draft.durablePreferences.length})
            </h3>
            <div className="space-y-2">
              {draft.durablePreferences.map((pref, idx) => (
                <div
                  key={`pref-${idx}`}
                  className="flex items-center justify-between gap-2 rounded-xl border border-border bg-elevated px-3 py-2 text-xs text-text"
                >
                  <span>{pref}</span>
                  <Button
                    variant="ghost"
                    className="h-8 px-2.5 text-xs text-danger"
                    onClick={() =>
                      updateDraft((prev) => ({
                        ...prev,
                        durablePreferences: prev.durablePreferences.filter((_, i) => i !== idx),
                      }))
                    }
                  >
                    Remover
                  </Button>
                </div>
              ))}
            </div>
            <div className="flex gap-2">
              <div className="flex-1">
                <Input
                  value={newDurablePref}
                  onChange={(e) => setNewDurablePref(e.target.value)}
                  placeholder="Nova diretriz permanente para todas as produções deste artista..."
                />
              </div>
              <Button
                className="h-10 px-4 text-xs"
                icon={<Plus className="h-3.5 w-3.5" />}
                onClick={() => {
                  if (!newDurablePref.trim()) return
                  updateDraft((prev) => ({
                    ...prev,
                    durablePreferences: [...prev.durablePreferences, newDurablePref.trim()],
                  }))
                  setNewDurablePref('')
                }}
              >
                Adicionar
              </Button>
            </div>
          </Card>

          {/* Memórias artísticas (escopo artist) */}
          <Card className="space-y-3">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-text">
              <Brain className="h-4 w-4 text-muted" />
              Memória Artística Persistente ({workspace.artistMemories.length})
            </h3>
            {workspace.artistMemories.length === 0 ? (
              <p className="text-xs text-muted">
                Nenhuma memória artística registrada para este artista ainda.
              </p>
            ) : (
              <div className="space-y-2">
                {workspace.artistMemories.map((m) => (
                  <div
                    key={m.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-elevated px-3 py-2.5 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="rounded border border-accent/30 bg-accent/12 px-1.5 py-0.5 text-xs font-semibold uppercase text-accent">
                          {m.category}
                        </span>
                        <strong className="text-text">{m.memoryKey}</strong>
                        <span className="text-muted">({m.status})</span>
                      </div>
                      <div className="mt-1 truncate font-mono text-xs text-muted">
                        {JSON.stringify(m.memoryValue)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {m.status !== 'confirmed' ? (
                        <Button
                          variant="secondary"
                          className="h-8 px-2.5 text-xs"
                          icon={<CheckCircle2 className="h-3 w-3" />}
                          onClick={() => void handleReviewMemory(m.id, 'confirmed')}
                        >
                          Confirmar
                        </Button>
                      ) : null}
                      {m.status !== 'dismissed' ? (
                        <Button
                          variant="ghost"
                          className="h-8 px-2.5 text-xs"
                          icon={<XCircle className="h-3 w-3" />}
                          onClick={() => void handleReviewMemory(m.id, 'dismissed')}
                        >
                          Descartar
                        </Button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      ) : null}

      <ConfirmDialog
        open={Boolean(pendingSheetAction)}
        title={
          pendingSheetAction?.role === 'band_sheet'
            ? pendingSheetAction.kind === 'remove'
              ? 'Remover BandSheet permanente?'
              : 'Substituir BandSheet permanente?'
            : pendingSheetAction?.kind === 'remove'
              ? 'Remover CharacterSheet permanente?'
              : 'Substituir CharacterSheet permanente?'
        }
        message={
          pendingSheetAction?.role === 'band_sheet'
            ? pendingSheetAction.kind === 'remove'
              ? 'Tem certeza que deseja desvincular a BandSheet permanente da banda? O arquivo original permanecerá preservado em disco.'
              : 'A BandSheet permanente nunca é substituída automaticamente. Ao confirmar, você escolherá a nova prancha oficial da banda e a versão anterior será preservada no histórico.'
            : pendingSheetAction?.kind === 'remove'
              ? `Tem certeza que deseja desvincular o CharacterSheet permanente${pendingSheetAction.memberName ? ` de ${pendingSheetAction.memberName}` : ''}? O arquivo original permanecerá preservado em disco.`
              : `O CharacterSheet permanente${pendingSheetAction?.memberName ? ` de ${pendingSheetAction.memberName}` : ''} nunca é substituído automaticamente. Ao confirmar, você escolherá o novo arquivo oficial e a versão anterior será preservada no histórico.`
        }
        confirmLabel={
          pendingSheetAction?.kind === 'remove'
            ? 'Confirmar remoção'
            : pendingSheetAction?.role === 'band_sheet'
              ? 'Escolher nova BandSheet'
              : 'Escolher novo CharacterSheet'
        }
        onConfirm={() => void executePendingSheetAction()}
        onClose={() => setPendingSheetAction(null)}
      />

      <ImageZoomCompareModal
        open={zoomModal.open}
        title={zoomModal.title}
        primaryPath={zoomModal.primaryPath}
        primaryLabel={zoomModal.primaryLabel}
        secondaryPath={zoomModal.secondaryPath}
        secondaryLabel={zoomModal.secondaryLabel}
        onClose={() => setZoomModal({ open: false, title: '', primaryPath: null })}
      />

      <ManualSheetCropModal
        open={manualCropModal.open}
        sheetRole={manualCropModal.sheetRole}
        sourcePath={
          manualCropModal.sheetRole === 'character_sheet'
            ? (draft.permanentCharacterSheetPath ?? null)
            : (draft.permanentBandSheetPath ?? null)
        }
        sourceWidth={
          manualCropModal.sheetRole === 'character_sheet'
            ? draft.characterSheetAnalysis?.sourceWidth
            : draft.bandSheetAnalysis?.sourceWidth
        }
        sourceHeight={
          manualCropModal.sheetRole === 'character_sheet'
            ? draft.characterSheetAnalysis?.sourceHeight
            : draft.bandSheetAnalysis?.sourceHeight
        }
        existingCrops={
          manualCropModal.sheetRole === 'character_sheet'
            ? (draft.characterSheetAnalysis?.crops ?? [])
            : (draft.bandSheetAnalysis?.crops ?? [])
        }
        bandMembers={draft.bandMembers}
        initialEditCrop={manualCropModal.initialEditCrop}
        saving={savingManualCrop}
        onSave={handleSaveManualCrop}
        onClose={() =>
          setManualCropModal({
            open: false,
            sheetRole: manualCropModal.sheetRole,
            initialEditCrop: null,
          })
        }
      />
    </PageShell>
  )
}
