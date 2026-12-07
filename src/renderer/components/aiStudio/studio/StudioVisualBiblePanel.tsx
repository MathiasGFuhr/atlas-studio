import { useState } from 'react'
import {
  AlertTriangle,
  Building2,
  Camera,
  CheckCircle2,
  Compass,
  Edit3,
  Eye,
  Home,
  Layers,
  Mic,
  Palette,
  Shirt,
  Users,
} from 'lucide-react'
import type { AiStudioIpcWorkspaceSnapshot } from '@shared/aiStudio/ipcTypes'
import { resolveRunReferenceImageModel } from '@shared/aiStudio/types'
import type { VisualBibleEditPatch } from '@shared/aiStudio/visualBible'
import { getAtlasApi } from '../../../lib/api'
import {
  StudioButton,
  StudioModal,
  StudioPanel,
  StudioStatusBadge,
} from './studioDesign'
import { LocalImageThumb } from '../AiStudioMediaPreview'

function extractHexFromLabel(text: string): string | null {
  const m = text.match(/#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/)
  return m ? `#${m[1].toUpperCase()}` : null
}

type BibleTabId = 'identity' | 'wardrobe' | 'stage' | 'audience_home' | 'graph_plan'

export function StudioVisualBiblePanel({
  snapshot,
  onSnapshotChange,
  onNotify,
}: {
  snapshot: AiStudioIpcWorkspaceSnapshot
  onSnapshotChange: (next: AiStudioIpcWorkspaceSnapshot) => void
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
}) {
  const api = getAtlasApi()
  const bible = snapshot.visualBible
  const dossier = bible?.p06Dossier ?? null

  const [tab, setTab] = useState<BibleTabId>('identity')
  const [editOpen, setEditOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editSummary, setEditSummary] = useState('')
  const [editLighting, setEditLighting] = useState('')
  const [editMovementZone, setEditMovementZone] = useState('')
  const [editAudienceNote, setEditAudienceNote] = useState('')
  const [editDomesticNote, setEditDomesticNote] = useState('')
  const [editHumanNote, setEditHumanNote] = useState('')

  if (!bible || !dossier) return null

  const refStrat = dossier.referenceStrategy
  const authPlan = refStrat.generationAuthorizationPlan
  const liveRefModel = resolveRunReferenceImageModel(snapshot.run) || authPlan.plannedModel
  const graphNodesList = Object.values(snapshot.dependencyGraph?.graph.nodes ?? {})
  const generatedGraphCount = graphNodesList.filter(
    (n) =>
      n.nodeKind !== 'permanent_singer_identity' &&
      n.nodeKind !== 'permanent_band_identity' &&
      Boolean(n.currentLocalPath),
  ).length
  const liveIndispensableNodes = graphNodesList.filter(
    (n) =>
      n.nodeKind !== 'permanent_singer_identity' &&
      n.nodeKind !== 'permanent_band_identity' &&
      (n.referenceTier === 'indispensable_initial' || n.nodeKind === 'stage_master_composition'),
  )

  function openEditModal() {
    if (!dossier) return
    setEditSummary(dossier.visualConceptSummary)
    setEditLighting(dossier.lightingDirection)
    setEditMovementZone(dossier.stageSpatialMap.singerAllowedMovementZone)
    setEditAudienceNote(dossier.audiencePlan.spatialDistribution)
    setEditDomesticNote(dossier.domesticContinuity.editorResolutionGuidance)
    setEditHumanNote('')
    setEditOpen(true)
  }

  async function handleSaveEdit() {
    if (!dossier || saving) return
    setSaving(true)
    try {
      const patch: VisualBibleEditPatch = {
        visualConceptSummary: editSummary.trim(),
        lightingDirection: editLighting.trim(),
        stageSpatialMap: {
          singerAllowedMovementZone: editMovementZone.trim(),
        },
        audiencePlan: {
          spatialDistribution: editAudienceNote.trim(),
        },
        domesticContinuity: {
          editorResolutionGuidance: editDomesticNote.trim(),
        },
        humanEditNote: editHumanNote.trim() || null,
      }
      const next = await api.aiStudio.updateVisualBible({
        runId: snapshot.run.id,
        patch,
      })
      onSnapshotChange(next)
      setEditOpen(false)
      onNotify(
        `Bíblia Visual atualizada para v${next.visualBible?.version ?? (bible?.version ?? 1) + 1} sem reiniciar a produção.`,
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <StudioPanel
      title={
        <span className="inline-flex flex-wrap items-center gap-2">
          <Palette className="h-4 w-4 text-gold" />
          <span className="font-display text-[20px] font-normal text-ivory">
            Dossiê Visual Multimodal (P06) — {dossier.approvedConceptTitle}
          </span>
          <StudioStatusBadge compact label={`v${bible.version}`} tone="neutral" />
          {dossier.provenance.realVisionExecuted ? (
            <StudioStatusBadge
              compact
              label={`Visão real · ${dossier.provenance.inspectedImages.length} pranchas`}
              tone="success"
            />
          ) : null}
        </span>
      }
      subtitle={`${dossier.provenance.provider.toUpperCase()} · ${dossier.provenance.canonicalModel || 'padrão'} — Identidade observada nas pranchas oficiais, banda, figurinos inéditos, arquitetura, mapa do palco e grafo de referências.`}
      actions={
        <StudioButton variant="subtle" size="xs" onClick={openEditModal}>
          <Edit3 className="h-3.5 w-3.5" />
          Ajustar Bíblia (v{bible.version + 1})
        </StudioButton>
      }
    >
      <div className="space-y-4" data-testid="visual-bible-p06-panel">
        {/* Barra unificada do Grafo de 5 níveis */}
        <div className="grid grid-cols-2 divide-y divide-border-soft overflow-hidden rounded-xl border border-border-soft bg-bg/55 sm:grid-cols-3 lg:grid-cols-5 lg:divide-x lg:divide-y-0">
          <div className="p-3.5">
            <div className="text-xs text-muted">A. Permanentes</div>
            <div className="mt-1 text-[20px] font-semibold leading-none tabular-nums text-text">
              {refStrat.permanentCanonicalSheetsCount} / {refStrat.permanentExistingCount}
            </div>
            <div className="mt-1 text-xs text-muted-2">Pranchas / mídias</div>
          </div>

          <div className="p-3.5">
            <div className="text-xs font-medium text-accent">B. Indispensáveis (P06)</div>
            <div className="mt-1 text-[20px] font-semibold leading-none tabular-nums text-ivory">
              {refStrat.indispensableInitialRefs.length}
            </div>
            <div className="mt-1 text-xs text-muted-2">Antes dos first-frames</div>
          </div>

          <div className="p-3.5">
            <div className="text-xs text-muted">C. Opcionais</div>
            <div className="mt-1 text-[20px] font-semibold leading-none tabular-nums text-text">
              {refStrat.optionalRefs.length}
            </div>
            <div className="mt-1 text-xs text-muted-2">Não bloqueiam P07/P08</div>
          </div>

          <div className="p-3.5">
            <div className="text-xs text-muted">D. Editor (P11/P12)</div>
            <div className="mt-1 text-[20px] font-semibold leading-none tabular-nums text-text">
              {refStrat.deferredToEditorRefs.length}
            </div>
            <div className="mt-1 text-xs text-muted-2">B-rolls reservados</div>
          </div>

          <div className="p-3.5">
            <div className="text-xs text-muted">E. First-frames (P08)</div>
            <div className="mt-1 text-[20px] font-semibold leading-none tabular-nums text-text">
              {refStrat.p08PerformanceFirstFramesContract.performanceCount}
            </div>
            <div className="mt-1 text-xs text-muted-2">Separados das refs</div>
          </div>
        </div>

        {/* Status honesto de validação vs autorização pendente no Flow */}
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border-soft bg-bg/50 px-3.5 py-2.5 text-xs text-muted">
          {authPlan.visualBibleFullyValidated ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0 text-caution" />
          )}
          <span className="text-text">{authPlan.validationStatusReason}</span>
        </div>

        {/* Navegação arquitetônica em linha */}
        <div className="flex flex-wrap gap-1 border-b border-border-soft">
          {(
            [
              { id: 'identity', label: 'Identidade & Banda', icon: Eye },
              { id: 'wardrobe', label: 'Figurinos & Instrumentos', icon: Shirt },
              { id: 'stage', label: 'Teatro, Palco & Câmeras', icon: Compass },
              { id: 'audience_home', label: 'Plateia & Casa (Editor)', icon: Home },
              { id: 'graph_plan', label: 'Grafo 5 Níveis & Plano Flow', icon: Layers },
            ] as const
          ).map((item) => {
            const Icon = item.icon
            const active = tab === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-medium transition-colors ${
                  active
                    ? 'border-accent text-ivory'
                    : 'border-transparent text-muted hover:text-text'
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${active ? 'text-accent' : 'text-muted-2'}`} />
                {item.label}
              </button>
            )
          })}
        </div>

        {/* Aba 1: Identidade observada + 5 Músicos */}
        {tab === 'identity' ? (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              <div className="rounded-xl border border-border-soft bg-elevated/35 p-3.5 space-y-2">
                <div className="font-semibold text-text">
                  Identidade Permanente — {dossier.singerIdentity.stageName} (Observada nos pixels)
                </div>
                <p className="text-muted">
                  <strong className="text-text">Rosto:</strong> {dossier.singerIdentity.permanentIdentity.facialStructure}
                </p>
                <p className="text-muted">
                  <strong className="text-text">Olhos / Cabelo / Barba:</strong>{' '}
                  {dossier.singerIdentity.permanentIdentity.eyes} · {dossier.singerIdentity.permanentIdentity.hair} ·{' '}
                  {dossier.singerIdentity.permanentIdentity.beard}
                </p>
                <p className="text-muted">
                  <strong className="text-text">Proporções:</strong>{' '}
                  {dossier.singerIdentity.permanentIdentity.bodyBuildAndProportions}
                </p>
                <div className="space-y-1">
                  <div className="font-medium text-text">Tatuagens e lateralidade (NUNCA espelhar):</div>
                  <ul className="list-disc pl-4 space-y-1 text-muted">
                    {dossier.singerIdentity.permanentIdentity.visibleTattoosAndLaterality.map((t, idx) => (
                      <li key={idx}>
                        <strong className="text-text">{t.anatomicalLocation} ({t.anatomicalSide}):</strong>{' '}
                        {t.description}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="rounded-xl border border-border-soft bg-elevated/35 p-3.5 space-y-2">
                <div className="font-semibold text-text">Identidade da Produção & Pranchas Analisadas</div>
                <p className="text-muted">
                  <strong className="text-text">Presença em palco:</strong>{' '}
                  {dossier.singerIdentity.productionIdentity.postureAndStagePresence}
                </p>
                <p className="text-muted">
                  <strong className="text-text">Interação com luz:</strong>{' '}
                  {dossier.singerIdentity.productionIdentity.lightingInteraction}
                </p>
                <p className="text-muted">
                  <strong className="text-text">Regra anti-cópia de roupa:</strong>{' '}
                  {dossier.singerIdentity.productionIdentity.referenceClothingExcludedNote}
                </p>
                <div className="border-t border-border-soft pt-3">
                  <div className="mb-2 font-medium text-text">
                    Pranchas oficiais inspecionadas ({dossier.provenance.inspectedImages.length})
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    {dossier.provenance.inspectedImages.map((img, i) => (
                      <div
                        key={i}
                        className="overflow-hidden rounded-lg border border-border-soft bg-card"
                      >
                        {img.localPath ? (
                          <div className="aspect-[16/10] w-full overflow-hidden bg-night">
                            <LocalImageThumb
                              filePath={img.localPath}
                              alt={img.subjectName}
                              thumbWidth={280}
                              className="h-full w-full object-cover"
                            />
                          </div>
                        ) : null}
                        <div className="px-2.5 py-2">
                          <p className="truncate font-medium text-text">{img.subjectName}</p>
                          <p className="mt-0.5 truncate tabular-nums text-muted-2">
                            {img.dimensions ?? 'orig'} · {Math.round(img.sizeBytes / 1024)} KB
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="font-semibold text-text">
                Contratos Individuais da Banda ({dossier.musicianContracts.length} integrantes oficiais)
              </div>
              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 lg:grid-cols-3">
                {dossier.musicianContracts.map((m) => (
                  <div
                    key={m.memberId}
                    className="rounded-xl border border-border-soft bg-elevated/35 p-3 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-text">{m.name}</span>
                      <StudioStatusBadge compact label={m.musicalRole} tone="neutral" />
                    </div>
                    <div className="text-accent font-medium">{m.officialInstrument}</div>
                    <p className="text-muted">{m.observedPhysicalTraits}</p>
                    <p className="text-muted">
                      <strong className="text-text">Instrumento observado:</strong> {m.observedInstrumentDetails}
                    </p>
                    <p className="text-muted">
                      <strong className="text-text">Assinatura visual:</strong> {m.observedHeadwearOrSignature}
                    </p>
                    <p className="text-muted">
                      <strong className="text-text">Posição:</strong> {m.stagePositionSummary}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : null}

        {/* Aba 2: Figurinos & Microfone/Instrumentos */}
        {tab === 'wardrobe' ? (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {dossier.wardrobeSpecs.map((w, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-border-soft bg-elevated/35 p-3.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-text">{w.subjectName}</span>
                    <StudioStatusBadge compact label={w.subjectRole} tone="info" />
                  </div>
                  <p className="text-muted">
                    <strong className="text-text">Peças:</strong> {w.pieces.join(' · ')}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {w.colors.map((colorLabel, cIdx) => {
                      const hex = extractHexFromLabel(colorLabel)
                      return (
                        <span
                          key={cIdx}
                          className="inline-flex items-center gap-1.5 rounded-md border border-border-soft bg-card px-2 py-1 text-xs text-text"
                        >
                          {hex ? (
                            <span
                              className="h-3 w-3 shrink-0 rounded-sm border border-white/20"
                              style={{ backgroundColor: hex }}
                            />
                          ) : null}
                          <span>{colorLabel}</span>
                        </span>
                      )
                    })}
                  </div>
                  <p className="text-muted">
                    <strong className="text-text">Materiais:</strong> {w.materials.join(', ')}
                  </p>
                  <p className="text-muted">
                    <strong className="text-text">Caimento & Calçados:</strong> {w.fitAndSilhouette} · {w.footwear}
                  </p>
                  <p className="text-muted">
                    <strong className="text-text">Gola & Tatuagens:</strong> {w.collarAndTattooVisibility}
                  </p>
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-border-soft bg-elevated/35 p-3.5 space-y-2">
              <div className="inline-flex items-center gap-1.5 font-semibold text-text">
                <Mic className="h-3.5 w-3.5 text-accent" />
                Microfone e Instrumentos Oficiais
              </div>
              <p className="text-muted">
                <strong className="text-text">Microfone do cantor:</strong>{' '}
                {dossier.microphoneAndInstruments.singerMicrophone.modelAndFinish} —{' '}
                {dossier.microphoneAndInstruments.singerMicrophone.lipSyncClearanceRule}
              </p>
              <p className="text-muted">
                <strong className="text-text">Timbres do Style sem músico cadastrado:</strong>{' '}
                {dossier.microphoneAndInstruments.unattributedStyleTimbresRule}
              </p>
            </div>
          </div>
        ) : null}

        {/* Aba 3: Arquitetura do Teatro, Mapa do Palco & Câmeras */}
        {tab === 'stage' ? (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-border-soft bg-elevated/35 p-3.5 space-y-2">
              <div className="inline-flex items-center gap-1.5 font-semibold text-text">
                <Building2 className="h-3.5 w-3.5 text-accent" />
                {dossier.theaterArchitecture.venueTitle}
              </div>
              <p className="text-muted">{dossier.theaterArchitecture.architecturalConcept}</p>
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2 text-muted">
                <p><strong className="text-text">Dimensões & Profundidade:</strong> {dossier.theaterArchitecture.stageDimensionsAndDepth}</p>
                <p><strong className="text-text">Boca de Cena:</strong> {dossier.theaterArchitecture.prosceniumAndStageLip}</p>
                <p><strong className="text-text">Ferradura:</strong> {dossier.theaterArchitecture.horseshoeSeatingGeometry}</p>
                <p><strong className="text-text">Dois Balcões:</strong> {dossier.theaterArchitecture.balconyLevelsSpec}</p>
                <p><strong className="text-text">Painéis de Madeira:</strong> {dossier.theaterArchitecture.verticalWoodPanelsSpec}</p>
                <p><strong className="text-text">Iluminação & Rig:</strong> {dossier.theaterArchitecture.lightingRigAndFixtures}</p>
              </div>
            </div>

            <div className="rounded-xl border border-border-soft bg-elevated/35 p-3.5 space-y-2">
              <div className="font-semibold text-text">Mapa Espacial do Palco (Coordenadas)</div>
              <p className="text-muted">
                <strong className="text-text">Sistema:</strong> {dossier.stageSpatialMap.coordinateSystemDefinition}
              </p>
              <p className="text-muted">
                <strong className="text-text">Orientação plateia × anatômica:</strong>{' '}
                {dossier.stageSpatialMap.audiencePovVsAnatomicalNote}
              </p>
              <p className="text-muted">
                <strong className="text-text">Zona permitida do cantor:</strong>{' '}
                {dossier.stageSpatialMap.singerAllowedMovementZone}
              </p>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-border-soft text-muted-2">
                      <th className="py-1.5 pr-3">Artista</th>
                      <th className="py-1.5 pr-3">Eixo X (Plateia Esq→Dir)</th>
                      <th className="py-1.5 pr-3">Eixo Y (Boca→Fundo)</th>
                      <th className="py-1.5 pr-3">Orientação</th>
                      <th className="py-1.5">Movimentação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-soft/60 text-muted">
                    {[dossier.stageSpatialMap.singerInitialPosition, ...dossier.stageSpatialMap.musicianPositions].map(
                      (pos, idx) => (
                        <tr key={idx}>
                          <td className="py-1.5 pr-3 font-medium text-text">{pos.subjectName}</td>
                          <td className="py-1.5 pr-3">{pos.xFromAudienceLeftToRight}</td>
                          <td className="py-1.5 pr-3">{pos.yFromStageLipToBack}</td>
                          <td className="py-1.5 pr-3">{pos.facingOrientation}</td>
                          <td className="py-1.5">{pos.movementAllowance}</td>
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-xl border border-border-soft bg-elevated/35 p-3.5 space-y-2">
              <div className="inline-flex items-center gap-1.5 font-semibold text-text">
                <Camera className="h-3.5 w-3.5 text-accent" />
                Mapa de Câmeras ({dossier.cameraMap.perspectives.length} perspectivas)
              </div>
              <p className="text-muted">{dossier.cameraMap.cinematographicLanguageSummary}</p>
              <p className="text-muted">
                <strong className="text-text">Regra LipSync:</strong> {dossier.cameraMap.lipSyncFramingAndMicClearanceRule}
              </p>
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                {dossier.cameraMap.perspectives.map((cam) => (
                  <div key={cam.cameraId} className="rounded-lg border border-border-soft bg-input/50 p-2.5 space-y-1">
                    <div className="font-medium text-text">
                      {cam.cameraId} — {cam.label}
                    </div>
                    <p className="text-muted">{cam.cameraPositionInTheater} · {cam.opticalFeelAndFraming}</p>
                    <p className="text-muted"><strong className="text-text">Uso:</strong> {cam.eligibleUsage}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : null}

        {/* Aba 4: Plateia & Continuidade Doméstica */}
        {tab === 'audience_home' ? (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 text-xs">
            <div className="rounded-xl border border-border-soft bg-elevated/35 p-3.5 space-y-2">
              <div className="inline-flex items-center gap-1.5 font-semibold text-text">
                <Users className="h-3.5 w-3.5 text-accent" />
                Planejamento da Plateia ({dossier.audiencePlan.estimatedHeadcountRange})
              </div>
              <p className="text-muted"><strong className="text-text">Distribuição:</strong> {dossier.audiencePlan.spatialDistribution}</p>
              <p className="text-muted"><strong className="text-text">Balcões & Primeiras Fileiras:</strong> {dossier.audiencePlan.balconyOccupancy} · {dossier.audiencePlan.frontRowsAndAisles}</p>
              <p className="text-muted"><strong className="text-text">Falas × Refrões:</strong> {dossier.audiencePlan.behaviorDuringSpokenSections} | {dossier.audiencePlan.behaviorDuringChoruses}</p>
              <p className="text-muted"><strong className="text-text">Visual × Master:</strong> {dossier.audiencePlan.visualAudienceVsMasterAudioDistinction}</p>
            </div>

            <div className="rounded-xl border border-border-soft bg-elevated/35 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-text">
                  <Home className="h-3.5 w-3.5 text-accent" />
                  Continuidade Doméstica (Reservada ao Editor)
                </span>
                <StudioStatusBadge compact label="Não bloqueante" tone="neutral" />
              </div>
              <p className="text-muted"><strong className="text-text">Personagens:</strong> {dossier.domesticContinuity.charactersSpec}</p>
              <p className="text-muted"><strong className="text-text">Residência & Mesa/Cadeira Vazia:</strong> {dossier.domesticContinuity.residenceGeometry} · {dossier.domesticContinuity.tableAndEmptyChairSpec}</p>
              <p className="text-muted"><strong className="text-text">Celular & Objetos:</strong> {dossier.domesticContinuity.cellphoneAndPropsSpec}</p>
              <p className="text-muted"><strong className="text-text">Orientação ao Editor (P11/P12):</strong> {dossier.domesticContinuity.editorResolutionGuidance}</p>
            </div>
          </div>
        ) : null}

        {/* Aba 5: Grafo 5 Níveis, Plano de Geração Flow & Proveniência */}
        {tab === 'graph_plan' ? (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-accent/30 bg-accent-subtle/15 p-3.5 space-y-2">
              <div className="font-semibold text-text">
                Plano de Referências Indispensáveis ({Math.max(authPlan.indispensableNewImagesCount, liveIndispensableNodes.length)} imagem(ns))
              </div>
              <p className="text-muted">
                Modelo ativo da produção: <strong className="text-text">{liveRefModel}</strong> · Modalidade:{' '}
                <strong className="text-text">{snapshot.run.productionConfig?.flowModality ?? authPlan.flowModality}</strong> · Geradas até o momento:{' '}
                <strong className="text-text">{generatedGraphCount}</strong> · {authPlan.creditsEstimateNote}
              </p>
              {liveIndispensableNodes.some((n) => n.nodeKind === 'stage_master_composition') ? (
                <div className="rounded-lg border border-accent/35 bg-card p-2.5 text-[11px] text-muted">
                  <strong className="text-text">Stage Master Composition incluída no grafo indispensável:</strong>{' '}
                  {liveIndispensableNodes
                    .filter((n) => n.nodeKind === 'stage_master_composition')
                    .map((n) => `${n.refId} (${n.label})`)
                    .join(', ')}
                </div>
              ) : null}
              <div className="space-y-2">
                {refStrat.indispensableInitialRefs.map((r) => (
                  <div key={r.refId} className="rounded-lg border border-border-soft bg-card p-2.5 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-text">
                        {r.refId} {r.bracketTag} — {r.label}
                      </span>
                      <StudioStatusBadge compact label={`${r.aspectRatio} · Indispensável`} tone="active" />
                    </div>
                    <p className="text-muted"><strong className="text-text">Finalidade:</strong> {r.justification}</p>
                    <p className="text-muted"><strong className="text-text">Ingredientes:</strong> {r.upstreamRefIds.join(', ') || 'nenhum'} ({r.ingredientStrategyNote})</p>
                    <p className="text-muted"><strong className="text-text">Performances vinculadas:</strong> {r.linkedPerformanceIds.join(', ') || 'todas as performances'}</p>
                  </div>
                ))}
              </div>
            </div>

            {refStrat.deferredToEditorRefs.length > 0 || refStrat.optionalRefs.length > 0 ? (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="rounded-xl border border-border-soft bg-elevated/35 p-3 space-y-1.5">
                  <div className="font-semibold text-text">C. Opcionais ({refStrat.optionalRefs.length})</div>
                  {refStrat.optionalRefs.length === 0 ? (
                    <p className="text-muted">Nenhuma referência opcional adicional.</p>
                  ) : (
                    refStrat.optionalRefs.map((r) => (
                      <div key={r.refId} className="text-muted">
                        <strong className="text-text">{r.refId}</strong>: {r.label} — {r.justification}
                      </div>
                    ))
                  )}
                </div>
                <div className="rounded-xl border border-border-soft bg-elevated/35 p-3 space-y-1.5">
                  <div className="font-semibold text-text">D. Reservadas ao Editor ({refStrat.deferredToEditorRefs.length})</div>
                  {refStrat.deferredToEditorRefs.length === 0 ? (
                    <p className="text-muted">Catalogadas na continuidade doméstica/editorial.</p>
                  ) : (
                    refStrat.deferredToEditorRefs.map((r) => (
                      <div key={r.refId} className="text-muted">
                        <strong className="text-text">{r.refId}</strong>: {r.label} — {r.justification}
                      </div>
                    ))
                  )}
                </div>
              </div>
            ) : null}

            <div className="rounded-xl border border-border-soft bg-input/50 p-3 text-muted space-y-1">
              <div className="font-medium text-text">Proveniência e Versionamento</div>
              <div>
                Provedor: <strong className="text-text">{dossier.provenance.provider}</strong> ({dossier.provenance.canonicalModel || 'padrão'}) ·
                Transporte multimodal: <strong className="text-text">{dossier.provenance.multimodalTransportUsed}</strong> ·
                Tempo: <strong className="text-text">{(dossier.provenance.durationMs / 1000).toFixed(1)}s</strong> ·
                Edições manuais: <strong className="text-text">{dossier.provenance.humanEditsCount}</strong>
              </div>
              {dossier.provenance.humanInterventions.length > 0 ? (
                <ul className="list-disc pl-4 pt-1 space-y-0.5">
                  {dossier.provenance.humanInterventions.map((h, i) => (
                    <li key={i}>
                      <strong className="text-text">v{h.version}</strong> ({h.actor}): {h.summary}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      {/* Modal de revisão localizada sem reiniciar a produção */}
      <StudioModal
        open={editOpen}
        maxWidth="max-w-2xl"
        title={`Ajustar Bíblia Visual (v${bible.version} → v${bible.version + 1})`}
        subtitle="Salva uma nova versão preservando v1 original recuperável, sem reiniciar a produção."
        onClose={() => {
          if (!saving) setEditOpen(false)
        }}
        footer={
          <div className="flex justify-end gap-2">
            <StudioButton variant="subtle" size="sm" disabled={saving} onClick={() => setEditOpen(false)}>
              Cancelar
            </StudioButton>
            <StudioButton variant="primary" size="sm" loading={saving} onClick={() => void handleSaveEdit()}>
              Salvar v{bible.version + 1}
            </StudioButton>
          </div>
        }
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-medium text-text">Resumo do conceito visual</label>
            <textarea
              rows={2}
              value={editSummary}
              onChange={(e) => setEditSummary(e.target.value)}
              className="w-full rounded-lg border border-border-soft bg-input p-2 text-xs text-text focus:border-accent"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-text">Direção de iluminação</label>
            <textarea
              rows={2}
              value={editLighting}
              onChange={(e) => setEditLighting(e.target.value)}
              className="w-full rounded-lg border border-border-soft bg-input p-2 text-xs text-text focus:border-accent"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-text">Zona permitida de movimentação do cantor</label>
            <textarea
              rows={2}
              value={editMovementZone}
              onChange={(e) => setEditMovementZone(e.target.value)}
              className="w-full rounded-lg border border-border-soft bg-input p-2 text-xs text-text focus:border-accent"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-text">Distribuição espacial da plateia</label>
            <textarea
              rows={2}
              value={editAudienceNote}
              onChange={(e) => setEditAudienceNote(e.target.value)}
              className="w-full rounded-lg border border-border-soft bg-input p-2 text-xs text-text focus:border-accent"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-text">Orientação da narrativa doméstica (Editor)</label>
            <textarea
              rows={2}
              value={editDomesticNote}
              onChange={(e) => setEditDomesticNote(e.target.value)}
              className="w-full rounded-lg border border-border-soft bg-input p-2 text-xs text-text focus:border-accent"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-text">Nota da revisão artística (opcional)</label>
            <input
              type="text"
              value={editHumanNote}
              onChange={(e) => setEditHumanNote(e.target.value)}
              placeholder="Ex.: Ajuste pontual na luz dos balcões ou zona do cantor"
              className="w-full rounded-lg border border-border-soft bg-input px-2.5 py-1.5 text-xs text-text focus:border-accent"
            />
          </div>
        </div>
      </StudioModal>
    </StudioPanel>
  )
}
