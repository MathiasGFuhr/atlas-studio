import { useMemo, useState } from 'react'
import {
  ArrowRight,
  BookOpen,
  Camera,
  Check,
  CheckCircle2,
  Compass,
  ExternalLink,
  Eye,
  Lightbulb,
  MapPin,
  Mic,
  Music,
  Palette,
  RefreshCw,
  Shirt,
  Sparkles,
  Sun,
} from 'lucide-react'
import type { AiStudioIpcWorkspaceSnapshot } from '@shared/aiStudio/ipcTypes'
import type { CreativeConceptProposal } from '@shared/aiStudio/types'
import { getAtlasApi } from '../../../lib/api'
import {
  StudioButton,
  StudioCollapsible,
  StudioEmptyState,
  StudioModal,
  StudioPanel,
  StudioStatusBadge,
} from './studioDesign'
import { translateProductionFormat } from './studioDomain'

type BibleSectionId =
  | 'concept'
  | 'scenography'
  | 'wardrobe'
  | 'instruments'
  | 'microphone'
  | 'lighting'
  | 'palette'
  | 'staging'
  | 'photography'
  | 'continuity'

const BIBLE_SECTIONS: Array<{ id: BibleSectionId; label: string; icon: typeof Palette }> = [
  { id: 'concept', label: 'Conceito artístico', icon: Sparkles },
  { id: 'scenography', label: 'Cenografia', icon: MapPin },
  { id: 'wardrobe', label: 'Figurinos', icon: Shirt },
  { id: 'instruments', label: 'Instrumentos', icon: Music },
  { id: 'microphone', label: 'Microfone', icon: Mic },
  { id: 'lighting', label: 'Iluminação', icon: Sun },
  { id: 'palette', label: 'Paleta cromática', icon: Palette },
  { id: 'staging', label: 'Posicionamento', icon: Compass },
  { id: 'photography', label: 'Fotografia', icon: Camera },
  { id: 'continuity', label: 'Continuidade', icon: CheckCircle2 },
]

export function StudioCreativeDirectionModule({
  snapshot,
  onSnapshotChange,
  onNotify,
  onOpenReferences,
}: {
  snapshot: AiStudioIpcWorkspaceSnapshot
  onSnapshotChange: (next: AiStudioIpcWorkspaceSnapshot) => void
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
  onOpenReferences: () => void
}) {
  const api = getAtlasApi()

  const [generatingConcepts, setGeneratingConcepts] = useState(false)
  const [approvingId, setApprovingId] = useState<string | null>(null)
  const [runningArtDirection, setRunningArtDirection] = useState(false)
  const [detailConcept, setDetailConcept] = useState<CreativeConceptProposal | null>(null)
  const [activeBibleSection, setActiveBibleSection] = useState<BibleSectionId>('concept')

  const concepts = useMemo(
    () => [...snapshot.concepts].sort((a, b) => a.slotIndex - b.slotIndex),
    [snapshot.concepts],
  )
  const approvedConcept = useMemo(
    () => concepts.find((c) => c.id === snapshot.run.approvedConceptId) ?? null,
    [concepts, snapshot.run.approvedConceptId],
  )
  const bible = snapshot.visualBible
  const researchSources = snapshot.researchSources ?? []
  const refsCount = Object.keys(snapshot.dependencyGraph?.graph.nodes ?? {}).length

  async function handleGenerateConcepts(forceRegenerate = false) {
    setGeneratingConcepts(true)
    try {
      const next = await api.aiStudio.generateCreativeConcepts({
        runId: snapshot.run.id,
        forceRegenerate,
      })
      onSnapshotChange(next)
      onNotify(`${next.concepts.length} propostas de conceito criativo prontas para comparação.`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setGeneratingConcepts(false)
    }
  }

  async function handleApproveConcept(concept: CreativeConceptProposal) {
    setApprovingId(concept.id)
    try {
      const next = await api.aiStudio.approveConcept({
        runId: snapshot.run.id,
        conceptId: concept.id,
        humanNote: `Conceito "${concept.title}" selecionado pelo diretor.`,
      })
      onSnapshotChange(next)
      setDetailConcept(null)
      onNotify(`Conceito "${concept.title}" aprovado para a produção.`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setApprovingId(null)
    }
  }

  async function handleRunArtDirection(forceRegenerate = false) {
    setRunningArtDirection(true)
    try {
      const next = await api.aiStudio.runArtDirection({
        runId: snapshot.run.id,
        forceRegenerate,
      })
      onSnapshotChange(next)
      onNotify('Bíblia Visual e mapa de referências criados com sucesso.')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setRunningArtDirection(false)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Conceitos Criativos */}
      <StudioPanel
        title={
          <span className="inline-flex items-center gap-2">
            <Lightbulb className="h-4 w-4 text-accent" />
            Propostas de conceito criativo ({concepts.length})
          </span>
        }
        subtitle="Compare de forma objetiva os conceitos gerados pela direção criativa e selecione o caminho oficial do clipe."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StudioButton
              variant="subtle"
              size="xs"
              loading={generatingConcepts}
              onClick={() => void handleGenerateConcepts(concepts.length > 0)}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {concepts.length > 0 ? 'Gerar novas opções' : 'Gerar conceitos'}
            </StudioButton>
            {approvedConcept ? (
              <StudioButton
                variant={bible ? 'secondary' : 'primary'}
                size="xs"
                loading={runningArtDirection}
                onClick={() => void handleRunArtDirection(Boolean(bible))}
              >
                <Sparkles className="h-3.5 w-3.5" />
                {bible ? 'Atualizar Bíblia Visual' : 'Gerar Bíblia Visual e Referências'}
              </StudioButton>
            ) : null}
          </div>
        }
      >
        {concepts.length === 0 ? (
          <StudioEmptyState
            icon={<Compass className="h-5 w-5 text-accent" />}
            title="Nenhum conceito criativo gerado ainda"
            description="Execute a análise musical ou gere as propostas de direção criativa para receber opções autorais alinhadas à letra e ao estilo da música."
            action={
              <StudioButton
                variant="primary"
                loading={generatingConcepts}
                onClick={() => void handleGenerateConcepts(false)}
              >
                <Sparkles className="h-3.5 w-3.5" />
                Gerar propostas de conceito
              </StudioButton>
            }
          />
        ) : (
          <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-3">
            {concepts.map((concept) => {
              const isSelected = snapshot.run.approvedConceptId === concept.id
              const summaryText =
                concept.artisticConcept?.trim() || concept.summaryScript?.trim() || ''
              const mainScenario = concept.locations.slice(0, 2).join(' · ') || 'A definir na Bíblia Visual'
              const vocalScenes = concept.estimatedResources?.vocalScenes ?? 0
              const brollScenes = concept.estimatedResources?.brollScenes ?? 0

              return (
                <article
                  key={concept.id}
                  className={`flex flex-col rounded-xl border p-4 transition-colors ${
                    isSelected
                      ? 'border-accent bg-accent-subtle/30 shadow-card'
                      : 'border-border-soft bg-elevated/40 hover:border-border'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10px] font-medium uppercase tracking-wider text-muted-2">
                        Opção {concept.slotIndex + 1} · {translateProductionFormat(concept.format)}
                      </div>
                      <h4 className="mt-0.5 line-clamp-2 text-sm font-semibold text-text">
                        {concept.title}
                      </h4>
                    </div>
                    {isSelected ? (
                      <StudioStatusBadge compact label="Selecionado" tone="success" />
                    ) : null}
                  </div>

                  <p className="mt-2.5 line-clamp-3 text-xs leading-relaxed text-muted">
                    {summaryText}
                  </p>

                  <dl className="mt-3 space-y-1.5 border-t border-border-soft pt-3 text-[11px]">
                    <div className="flex items-start gap-2">
                      <dt className="w-20 shrink-0 text-muted-2">Cenário:</dt>
                      <dd className="line-clamp-1 text-text">{mainScenario}</dd>
                    </div>
                    <div className="flex items-start gap-2">
                      <dt className="w-20 shrink-0 text-muted-2">Atmosfera:</dt>
                      <dd className="line-clamp-1 text-text">
                        {concept.cinematographyLanguage || 'Fotografia cinematográfica'}
                      </dd>
                    </div>
                    <div className="flex items-start gap-2">
                      <dt className="w-20 shrink-0 text-muted-2">Estratégia:</dt>
                      <dd className="line-clamp-1 text-text">
                        {vocalScenes} performance · {brollScenes} narrativas/B-roll
                      </dd>
                    </div>
                  </dl>

                  <div className="mt-auto flex items-center justify-between gap-2 pt-4">
                    <StudioButton
                      variant="subtle"
                      size="xs"
                      onClick={() => setDetailConcept(concept)}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Ver detalhes
                    </StudioButton>
                    {isSelected ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-success">
                        <Check className="h-3.5 w-3.5" />
                        Conceito ativo
                      </span>
                    ) : (
                      <StudioButton
                        variant="primary"
                        size="xs"
                        loading={approvingId === concept.id}
                        onClick={() => void handleApproveConcept(concept)}
                      >
                        Selecionar
                      </StudioButton>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </StudioPanel>

      {/* Bíblia Visual Organizada por Seções */}
      <StudioPanel
        title={
          <span className="inline-flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-accent" />
            Bíblia Visual da Produção
            {bible ? (
              <StudioStatusBadge compact label={`v${bible.version}`} tone="info" />
            ) : null}
          </span>
        }
        subtitle="Documento de referência artística que orienta figurinos, cenografia, iluminação, lentes e continuidade."
        actions={
          bible && refsCount > 0 ? (
            <StudioButton variant="secondary" size="xs" onClick={onOpenReferences}>
              Abrir galeria de referências ({refsCount})
              <ArrowRight className="h-3.5 w-3.5" />
            </StudioButton>
          ) : undefined
        }
      >
        {!bible ? (
          <StudioEmptyState
            icon={<BookOpen className="h-5 w-5 text-muted" />}
            title="Bíblia Visual ainda não gerada"
            description={
              approvedConcept
                ? `O conceito "${approvedConcept.title}" está selecionado. Gere a Bíblia Visual para definir cenografia, figurinos, microfone e o mapa completo de referências.`
                : 'Selecione primeiro um dos conceitos criativos acima para gerar a Bíblia Visual.'
            }
            action={
              approvedConcept ? (
                <StudioButton
                  variant="primary"
                  loading={runningArtDirection}
                  onClick={() => void handleRunArtDirection(false)}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Gerar Bíblia Visual
                </StudioButton>
              ) : undefined
            }
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Índice lateral das 10 seções da Bíblia */}
            <nav
              aria-label="Seções da Bíblia Visual"
              className="flex flex-row gap-1 overflow-x-auto pb-1 lg:col-span-3 lg:flex-col lg:overflow-visible lg:pb-0"
            >
              {BIBLE_SECTIONS.map((sec) => {
                const Icon = sec.icon
                const active = sec.id === activeBibleSection
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => setActiveBibleSection(sec.id)}
                    className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-left text-xs transition-colors ${
                      active
                        ? 'bg-elevated font-semibold text-accent shadow-card'
                        : 'text-muted hover:bg-hover/50 hover:text-text'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{sec.label}</span>
                  </button>
                )
              })}
            </nav>

            {/* Conteúdo da seção selecionada */}
            <div className="rounded-xl border border-border-soft bg-elevated/35 p-5 lg:col-span-9">
              {activeBibleSection === 'concept' ? (
                <div className="space-y-3">
                  <h4 className="text-sm font-semibold text-text">Conceito artístico consolidado</h4>
                  <p className="whitespace-pre-line text-xs leading-relaxed text-muted">
                    {bible.visualConceptSummary ||
                      approvedConcept?.artisticConcept ||
                      approvedConcept?.summaryScript ||
                      'Resumo artístico integrado aos prompts de referência.'}
                  </p>
                  {approvedConcept ? (
                    <div className="rounded-lg border border-border-soft bg-card/70 p-3 text-xs">
                      <div className="text-[11px] font-semibold text-text">
                        Justificativa musical ({approvedConcept.title})
                      </div>
                      <p className="mt-1 leading-relaxed text-muted">
                        {approvedConcept.musicalJustification}
                      </p>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {activeBibleSection === 'scenography' ? (
                <div className="space-y-3">
                  <h4 className="text-sm font-semibold text-text">Cenografia e planta baixa</h4>
                  <p className="whitespace-pre-line text-xs leading-relaxed text-muted">
                    {bible.geographyAndFloorPlan || 'Não especificada.'}
                  </p>
                </div>
              ) : null}

              {activeBibleSection === 'wardrobe' ? (
                <div className="space-y-3">
                  <h4 className="text-sm font-semibold text-text">Figurinos exclusivos da produção</h4>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {Object.entries(bible.wardrobeByRole ?? {}).map(([role, desc]) => (
                      <div
                        key={role}
                        className="rounded-lg border border-border-soft bg-card/75 p-3"
                      >
                        <div className="text-xs font-semibold text-accent">{role}</div>
                        <p className="mt-1 text-xs leading-relaxed text-muted">{desc}</p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {activeBibleSection === 'instruments' ? (
                <div className="space-y-3">
                  <h4 className="text-sm font-semibold text-text">Instrumentos e formação oficial</h4>
                  <p className="whitespace-pre-line text-xs leading-relaxed text-muted">
                    {bible.instrumentsAndLineupNote ||
                      approvedConcept?.bandAndMicSetup ||
                      'Instrumentos definidos conforme o cadastro oficial da banda.'}
                  </p>
                </div>
              ) : null}

              {activeBibleSection === 'microphone' ? (
                <div className="space-y-3">
                  <h4 className="text-sm font-semibold text-text">Microfone e regras de captura vocal</h4>
                  <p className="whitespace-pre-line text-xs leading-relaxed text-muted">
                    {bible.microphoneSpec ||
                      approvedConcept?.microphoneRequirement ||
                      'Microfone posicionado sem obstruir os lábios do cantor nas cenas de LipSync.'}
                  </p>
                </div>
              ) : null}

              {activeBibleSection === 'lighting' ? (
                <div className="space-y-3">
                  <h4 className="text-sm font-semibold text-text">Direção de iluminação</h4>
                  <p className="whitespace-pre-line text-xs leading-relaxed text-muted">
                    {bible.lightingDirection || 'Iluminação cinematográfica consistente entre todas as câmeras.'}
                  </p>
                </div>
              ) : null}

              {activeBibleSection === 'palette' ? (
                <div className="space-y-3">
                  <h4 className="text-sm font-semibold text-text">Paleta cromática e materiais</h4>
                  <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {(bible.materialsAndPalette ?? []).map((item, idx) => (
                      <li
                        key={idx}
                        className="rounded-lg border border-border-soft bg-card/75 px-3 py-2 text-xs text-text"
                      >
                        {item}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {activeBibleSection === 'staging' ? (
                <div className="space-y-3">
                  <h4 className="text-sm font-semibold text-text">Posicionamento espacial no palco</h4>
                  <p className="whitespace-pre-line text-xs leading-relaxed text-muted">
                    {bible.stagePositionsRule || 'Posicionamento mantido coerente com o plano geral mestre.'}
                  </p>
                </div>
              ) : null}

              {activeBibleSection === 'photography' ? (
                <div className="space-y-4">
                  <div>
                    <h4 className="text-sm font-semibold text-text">Ótica e enquadramentos plausíveis</h4>
                    <ul className="mt-2 space-y-1.5 text-xs text-muted">
                      {(bible.plausibleOpticsAndFramings ?? []).map((item, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  {(bible.cameraRules?.length ?? 0) > 0 ? (
                    <div className="border-t border-border-soft pt-3">
                      <h5 className="text-xs font-semibold text-text">Regras de câmera</h5>
                      <ul className="mt-2 space-y-1.5 text-xs text-muted">
                        {bible.cameraRules.map((rule, idx) => (
                          <li key={idx} className="flex items-start gap-2">
                            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-info" />
                            <span>{rule}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {activeBibleSection === 'continuity' ? (
                <div className="space-y-3">
                  <h4 className="text-sm font-semibold text-text">Regras obrigatórias de continuidade</h4>
                  {(bible.continuityRules?.length ?? 0) > 0 ? (
                    <ul className="space-y-2 text-xs text-muted">
                      {bible.continuityRules!.map((rule, idx) => (
                        <li
                          key={idx}
                          className="rounded-lg border border-border-soft bg-card/75 px-3 py-2 text-text"
                        >
                          {rule}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-muted">
                      Continuidade de identidade facial, tatuagens, figurinos, instrumentos e palco travada pelas referências oficiais.
                    </p>
                  )}
                </div>
              ) : null}
            </div>
          </div>
        )}
      </StudioPanel>

      {/* Fontes de pesquisa audiovisual em painel secundário expansível */}
      {researchSources.length > 0 ? (
        <StudioCollapsible
          title="Fontes de pesquisa audiovisual"
          subtitle="Referências reais consultadas pelos agentes criativos para originalidade semântica."
          badge={
            <StudioStatusBadge
              compact
              label={`${researchSources.length} fonte${researchSources.length > 1 ? 's' : ''}`}
              tone="neutral"
            />
          }
        >
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {researchSources.map((src, idx) => (
              <div
                key={src.id || `${src.url}-${idx}`}
                className="rounded-lg border border-border-soft bg-elevated/40 p-3 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="font-semibold text-text">{src.title}</div>
                  {src.url ? (
                    <button
                      type="button"
                      onClick={() => void api.system.openPath(src.url)}
                      className="shrink-0 text-accent hover:underline"
                      title="Abrir fonte externa"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>
                {src.observation ? (
                  <p className="mt-1.5 text-[11px] leading-relaxed text-muted">{src.observation}</p>
                ) : null}
                {src.originalAdaptation ? (
                  <p className="mt-1 text-[11px] text-accent">
                    Adaptação original: {src.originalAdaptation}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        </StudioCollapsible>
      ) : null}

      {/* Modal de detalhes completos do conceito */}
      <StudioModal
        open={Boolean(detailConcept)}
        onClose={() => setDetailConcept(null)}
        maxWidth="max-w-3xl"
        title={detailConcept?.title ?? 'Detalhes do conceito'}
        subtitle={
          detailConcept
            ? `Opção ${detailConcept.slotIndex + 1} · ${translateProductionFormat(detailConcept.format)}`
            : undefined
        }
        footer={
          detailConcept ? (
            <>
              <span className="text-[11px] text-muted">
                {detailConcept.estimatedResources.vocalScenes} cenas de performance ·{' '}
                {detailConcept.estimatedResources.brollScenes} cenas narrativas/B-roll
              </span>
              <div className="flex items-center gap-2">
                <StudioButton variant="ghost" onClick={() => setDetailConcept(null)}>
                  Fechar
                </StudioButton>
                {snapshot.run.approvedConceptId !== detailConcept.id ? (
                  <StudioButton
                    variant="primary"
                    loading={approvingId === detailConcept.id}
                    onClick={() => void handleApproveConcept(detailConcept)}
                  >
                    Selecionar este conceito
                  </StudioButton>
                ) : (
                  <StudioStatusBadge label="Conceito selecionado" tone="success" />
                )}
              </div>
            </>
          ) : undefined
        }
      >
        {detailConcept ? (
          <div className="space-y-4 text-xs">
            <div>
              <h4 className="font-semibold text-text">Conceito artístico e roteiro resumido</h4>
              <p className="mt-1 whitespace-pre-line leading-relaxed text-muted">
                {detailConcept.artisticConcept || detailConcept.summaryScript}
              </p>
              {detailConcept.artisticConcept && detailConcept.summaryScript ? (
                <p className="mt-2 whitespace-pre-line leading-relaxed text-muted">
                  {detailConcept.summaryScript}
                </p>
              ) : null}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-border-soft bg-elevated/45 p-3">
                <div className="font-semibold text-text">Justificativa musical</div>
                <p className="mt-1 leading-relaxed text-muted">{detailConcept.musicalJustification}</p>
              </div>
              <div className="rounded-lg border border-border-soft bg-elevated/45 p-3">
                <div className="font-semibold text-text">Fotografia e câmera</div>
                <p className="mt-1 leading-relaxed text-muted">{detailConcept.cinematographyLanguage}</p>
              </div>
              <div className="rounded-lg border border-border-soft bg-elevated/45 p-3">
                <div className="font-semibold text-text">Banda e microfone</div>
                <p className="mt-1 leading-relaxed text-muted">{detailConcept.bandAndMicSetup}</p>
              </div>
              <div className="rounded-lg border border-border-soft bg-elevated/45 p-3">
                <div className="font-semibold text-text">Movimentação e montagem</div>
                <p className="mt-1 leading-relaxed text-muted">
                  {detailConcept.artistMovementDirection}
                  {detailConcept.editingStrategy ? ` ${detailConcept.editingStrategy}` : ''}
                </p>
              </div>
            </div>

            {detailConcept.locations.length > 0 ? (
              <div>
                <div className="font-semibold text-text">Locações previstas</div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {detailConcept.locations.map((loc, i) => (
                    <span
                      key={i}
                      className="rounded-md border border-border-soft bg-elevated px-2.5 py-1 text-[11px] text-text"
                    >
                      {loc}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            {detailConcept.wardrobeLooks.length > 0 ? (
              <div>
                <div className="font-semibold text-text">Figurinos previstos</div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {detailConcept.wardrobeLooks.map((look, i) => (
                    <span
                      key={i}
                      className="rounded-md border border-border-soft bg-elevated px-2.5 py-1 text-[11px] text-text"
                    >
                      {look}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </StudioModal>
    </div>
  )
}
