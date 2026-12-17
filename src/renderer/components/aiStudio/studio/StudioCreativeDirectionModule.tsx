import { useEffect, useMemo, useRef, useState } from 'react'
import { LiveElapsedClock } from './LiveElapsedClock'
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Camera,
  Check,
  CheckCircle2,
  Compass,
  Eye,
  Lightbulb,
  Loader2,
  Lock,
  MapPin,
  Mic,
  Music,
  Palette,
  PenLine,
  RefreshCw,
  Save,
  Shirt,
  Sparkles,
  Sun,
} from 'lucide-react'
import type { AiStudioIpcWorkspaceSnapshot } from '@shared/aiStudio/ipcTypes'
import type { CreativeConceptProposal } from '@shared/aiStudio/types'
import {
  MAX_USER_CREATIVE_NOTES_CHARS,
  normalizeUserCreativeNotes,
} from '@shared/aiStudio/userCreativeDirectives'
import { getAtlasApi } from '../../../lib/api'
import {
  StudioButton,
  StudioEmptyState,
  StudioModal,
  StudioPanel,
  StudioProgressBar,
  StudioStatusBadge,
} from './studioDesign'
import {
  CONCEPT_SWITCH_CONFIRMATION_MESSAGE,
  findActiveOperation,
  getRecentOperationStatus,
  resolveEffectiveConceptLock,
  translateProductionFormat,
} from './studioDomain'
import { StudioCoverageMapPanel } from './StudioCoverageMapPanel'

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

const BIBLE_SECTIONS: Array<{ id: BibleSectionId; num: string; label: string; icon: typeof Palette }> = [
  { id: 'concept', num: '01', label: 'Conceito artístico', icon: Sparkles },
  { id: 'scenography', num: '02', label: 'Cenografia', icon: MapPin },
  { id: 'wardrobe', num: '03', label: 'Figurinos', icon: Shirt },
  { id: 'instruments', num: '04', label: 'Instrumentos', icon: Music },
  { id: 'microphone', num: '05', label: 'Microfone', icon: Mic },
  { id: 'lighting', num: '06', label: 'Iluminação', icon: Sun },
  { id: 'palette', num: '07', label: 'Paleta cromática', icon: Palette },
  { id: 'staging', num: '08', label: 'Posicionamento', icon: Compass },
  { id: 'photography', num: '09', label: 'Fotografia', icon: Camera },
  { id: 'continuity', num: '10', label: 'Continuidade', icon: CheckCircle2 },
]

const ROMAN_NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI']

function parsePaletteEntry(raw: string): { hex: string | null; label: string; detail: string | null } {
  const match = raw.match(/#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/)
  const hex = match ? `#${match[1].toUpperCase()}` : null
  const withoutHex = hex
    ? raw.replace(match![0], '').replace(/^[\s—–\-:·•()]+|[\s—–\-:·•()]+$/g, '')
    : raw.trim()
  const splitParts = withoutHex.split(/\s*[—–:·]\s+|\s+-\s+/)
  if (splitParts.length >= 2) {
    return {
      hex,
      label: splitParts[0].replace(/^[\s·•\-—–:]+/, '').trim() || (hex ?? raw),
      detail: splitParts
        .slice(1)
        .join(' · ')
        .replace(/^[\s·•\-—–:]+/, '')
        .trim(),
    }
  }
  return { hex, label: withoutHex || (hex ?? raw), detail: null }
}

export function StudioCreativeDirectionModule({
  snapshot,
  onSnapshotChange,
  onNotify,
  onOpenReferences,
  onOpenMusic,
}: {
  snapshot: AiStudioIpcWorkspaceSnapshot
  onSnapshotChange: (next: AiStudioIpcWorkspaceSnapshot) => void
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
  onOpenReferences: () => void
  onOpenMusic?: () => void
}) {
  const api = getAtlasApi()

  const [generatingConcepts, setGeneratingConcepts] = useState(false)
  const [approvingId, setApprovingId] = useState<string | null>(null)
  const [runningArtDirection, setRunningArtDirection] = useState(false)
  const [savingNotes, setSavingNotes] = useState(false)
  const [detailConcept, setDetailConcept] = useState<CreativeConceptProposal | null>(null)
  const [switchTargetConcept, setSwitchTargetConcept] = useState<CreativeConceptProposal | null>(null)
  const [activeBibleSection, setActiveBibleSection] = useState<BibleSectionId>('concept')
  const savedNotes = useMemo(
    () => normalizeUserCreativeNotes(snapshot.run.userCreativeNotes),
    [snapshot.run.userCreativeNotes],
  )
  const [draftNotes, setDraftNotes] = useState<string>(savedNotes)
  const lastSyncedNotesRef = useRef<{ runId: string; notes: string }>({
    runId: snapshot.run.id,
    notes: savedNotes,
  })
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    const prev = lastSyncedNotesRef.current
    if (prev.runId !== snapshot.run.id || prev.notes !== savedNotes) {
      lastSyncedNotesRef.current = { runId: snapshot.run.id, notes: savedNotes }
      setDraftNotes(savedNotes)
    }
  }, [snapshot.run.id, savedNotes])

  const activeConceptsOp = useMemo(
    () => findActiveOperation(snapshot, 'creative_concepts'),
    [snapshot],
  )
  const recentConceptsOp = useMemo(
    () => getRecentOperationStatus(snapshot, 'creative_concepts'),
    [snapshot],
  )
  const activeArtDirectionOp = useMemo(
    () => findActiveOperation(snapshot, 'art_direction'),
    [snapshot],
  )
  const activeCoverageOp = useMemo(
    () => findActiveOperation(snapshot, 'coverage_map'),
    [snapshot],
  )
  const recentArtDirectionOp = useMemo(
    () => getRecentOperationStatus(snapshot, 'art_direction'),
    [snapshot],
  )
  const isConceptsRunning = generatingConcepts || Boolean(activeConceptsOp)
  const isConceptsStillProcessing =
    activeConceptsOp?.stage === 'ai_still_processing' ||
    activeConceptsOp?.stage === 'recovering_concepts' ||
    activeConceptsOp?.stage === 'retrying_concepts'
  const definitiveConceptsError =
    !isConceptsRunning &&
    snapshot.run.productionState !== 'paused' &&
    ((recentConceptsOp?.status === 'failed' && recentConceptsOp.errorMessage) ||
      (snapshot.run.productionState === 'failed' &&
        (snapshot.run.lastCheckpointStep === 'music_analysis_ok_concepts_failed' ||
          snapshot.run.lastCheckpointStep === 'concepts_incomplete') &&
        snapshot.run.errorMessage) ||
      null)
  const isArtDirectionRunning = runningArtDirection || Boolean(activeArtDirectionOp)
  const isArtDirectionWaitingCoverage = !isArtDirectionRunning && Boolean(activeCoverageOp)
  const conceptLock = useMemo(
    () => resolveEffectiveConceptLock(snapshot, isArtDirectionRunning || Boolean(approvingId)),
    [snapshot, isArtDirectionRunning, approvingId],
  )
  const isConceptHardLocked = conceptLock.mode === 'locked_in_progress'
  const isConceptLockedWithDependents = conceptLock.mode === 'locked_with_dependents'

  const concepts = useMemo(
    () => [...snapshot.concepts].sort((a, b) => a.slotIndex - b.slotIndex),
    [snapshot.concepts],
  )
  const approvedConcept = useMemo(
    () => concepts.find((c) => c.id === snapshot.run.approvedConceptId) ?? null,
    [concepts, snapshot.run.approvedConceptId],
  )
  const bible = snapshot.visualBible
  const refsCount = Object.keys(snapshot.dependencyGraph?.graph.nodes ?? {}).length
  const normalizedDraftNotes = useMemo(() => normalizeUserCreativeNotes(draftNotes), [draftNotes])
  const hasUnsavedNotes = normalizedDraftNotes !== savedNotes

  async function handleSaveCreativeNotes() {
    if (savingNotes || isConceptHardLocked || !hasUnsavedNotes) return
    setSavingNotes(true)
    try {
      const next = await api.aiStudio.updateRunSettings({
        runId: snapshot.run.id,
        userCreativeNotes: normalizedDraftNotes,
      })
      lastSyncedNotesRef.current = { runId: snapshot.run.id, notes: normalizedDraftNotes }
      onSnapshotChange(next)
      if (mountedRef.current) {
        onNotify(
          normalizedDraftNotes
            ? approvedConcept
              ? 'Ideia salva. Clique em "Aplicar na Bíblia Visual" ou gere novas opções para incorporá-la com continuidade.'
              : 'Ideia salva! Ela será mantida com continuidade nos conceitos, Bíblia Visual, referências e cenas.'
            : 'Diretriz criativa limpa.',
        )
      }
    } catch (err) {
      if (mountedRef.current) {
        onNotify(err instanceof Error ? err.message : String(err), 'error')
      }
    } finally {
      if (mountedRef.current) setSavingNotes(false)
    }
  }

  async function handleGenerateConcepts(forceRegenerate = false) {
    if (isConceptsRunning) return
    setGeneratingConcepts(true)
    try {
      const next = await api.aiStudio.generateCreativeConcepts({
        runId: snapshot.run.id,
        forceRegenerate: forceRegenerate || hasUnsavedNotes,
        ...(hasUnsavedNotes ? { userCreativeNotes: normalizedDraftNotes } : {}),
      })
      if (hasUnsavedNotes) {
        lastSyncedNotesRef.current = { runId: snapshot.run.id, notes: normalizedDraftNotes }
      }
      onSnapshotChange(next)
      if (mountedRef.current) {
        onNotify(`${next.concepts.length} propostas de conceito criativo prontas para comparação.`)
      }
    } catch (err) {
      if (mountedRef.current) {
        onNotify(err instanceof Error ? err.message : String(err), 'error')
      }
    } finally {
      if (mountedRef.current) setGeneratingConcepts(false)
    }
  }

  async function handleApproveConcept(
    concept: CreativeConceptProposal,
    confirmCascadeInvalidation = false,
  ) {
    if (snapshot.run.approvedConceptId === concept.id) return
    if (isConceptHardLocked) {
      onNotify(conceptLock.reasonMessage, 'error')
      return
    }
    if (isConceptLockedWithDependents && !confirmCascadeInvalidation) {
      setDetailConcept(null)
      setSwitchTargetConcept(concept)
      return
    }
    if (approvingId || isArtDirectionRunning) return
    setApprovingId(concept.id)
    setSwitchTargetConcept(null)
    try {
      if (hasUnsavedNotes) {
        await api.aiStudio.updateRunSettings({
          runId: snapshot.run.id,
          userCreativeNotes: normalizedDraftNotes,
        })
        lastSyncedNotesRef.current = { runId: snapshot.run.id, notes: normalizedDraftNotes }
      }
      const next = await api.aiStudio.approveConcept({
        runId: snapshot.run.id,
        conceptId: concept.id,
        humanNote: confirmCascadeInvalidation
          ? `Troca explícita de conceito confirmada pelo diretor para "${concept.title}" com invalidação dos artefatos derivados anteriores.`
          : `Conceito "${concept.title}" selecionado pelo diretor.`,
        confirmCascadeInvalidation,
      })
      onSnapshotChange(next)
      if (mountedRef.current) {
        setDetailConcept(null)
        onNotify(
          confirmCascadeInvalidation
            ? snapshot.run.autonomyLevel === 'step_by_step'
              ? `Conceito alterado para "${concept.title}". Artefatos derivados anteriores foram invalidados. Gere o Mapa de Cobertura antes da Bíblia Visual.`
              : `Conceito alterado para "${concept.title}". Artefatos derivados anteriores foram invalidados e a nova Bíblia Visual foi gerada.`
            : snapshot.run.autonomyLevel === 'step_by_step'
              ? `Conceito "${concept.title}" selecionado e salvo. Próximo passo: Mapa de Cobertura.`
              : `Conceito "${concept.title}" aprovado para a produção.`,
        )
      }
    } catch (err) {
      if (mountedRef.current) {
        onNotify(err instanceof Error ? err.message : String(err), 'error')
      }
    } finally {
      if (mountedRef.current) setApprovingId(null)
    }
  }

  async function handleRunArtDirection(forceRegenerate = false) {
    if (isArtDirectionRunning) return
    setRunningArtDirection(true)
    try {
      const next = await api.aiStudio.runArtDirection({
        runId: snapshot.run.id,
        forceRegenerate: forceRegenerate || hasUnsavedNotes,
        ...(hasUnsavedNotes ? { userCreativeNotes: normalizedDraftNotes } : {}),
      })
      if (hasUnsavedNotes) {
        lastSyncedNotesRef.current = { runId: snapshot.run.id, notes: normalizedDraftNotes }
      }
      onSnapshotChange(next)
      if (mountedRef.current) {
        onNotify('Bíblia Visual e mapa de referências atualizados com continuidade.')
      }
    } catch (err) {
      if (mountedRef.current) {
        onNotify(err instanceof Error ? err.message : String(err), 'error')
      }
    } finally {
      if (mountedRef.current) setRunningArtDirection(false)
    }
  }

  if (snapshot.musicStructureReview?.needsConfirmation) {
    return (
      <StudioPanel title="Confirme a estrutura da música">
        <p className="text-sm text-muted">Revise os trechos na aba Música para iniciar a direção criativa.</p>
        <StudioButton variant="primary" size="sm" className="mt-3" onClick={onOpenMusic}>
          Revisar estrutura
        </StudioButton>
      </StudioPanel>
    )
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Conceitos Criativos — Tratamentos de Direção */}
      <StudioPanel
        title={
          <span className="inline-flex flex-wrap items-center gap-2">
            <Lightbulb className="h-4 w-4 text-gold" />
            <span>Tratamentos de direção criativa ({concepts.length})</span>
          </span>
        }
        subtitle="Compare os caminhos autorais gerados para a música e defina a direção oficial do videoclipe."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StudioButton
              variant="subtle"
              size="xs"
              loading={isConceptsRunning}
              disabled={isConceptsRunning || isConceptHardLocked}
              title={isConceptHardLocked ? conceptLock.reasonMessage : undefined}
              onClick={() => void handleGenerateConcepts(concepts.length > 0)}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {concepts.length > 0 ? 'Gerar novas opções' : 'Gerar conceitos'}
            </StudioButton>
            {approvedConcept ? (
              <StudioButton
                variant={bible ? 'secondary' : 'primary'}
                size="xs"
                loading={isArtDirectionRunning}
                disabled={isArtDirectionRunning || isConceptHardLocked}
                title={isConceptHardLocked ? conceptLock.reasonMessage : undefined}
                onClick={() => void handleRunArtDirection(Boolean(bible))}
              >
                <Sparkles className="h-3.5 w-3.5" />
                {isArtDirectionRunning
                  ? 'Gerando Bíblia Visual...'
                  : bible
                    ? 'Atualizar Bíblia Visual'
                    : 'Gerar Bíblia Visual e Referências'}
              </StudioButton>
            ) : null}
          </div>
        }
      >
        <div
          data-testid="director-idea-composer"
          className="mb-4 rounded-xl border border-border-soft bg-bg/55 p-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <PenLine className="h-3.5 w-3.5 text-gold" />
              <label
                htmlFor={`director-idea-input-${snapshot.run.id}`}
                className="text-xs font-medium text-text"
              >
                Sua ideia ou detalhe obrigatório para o projeto (opcional)
              </label>
            </div>
            <div className="flex items-center gap-2">
              {hasUnsavedNotes ? (
                <StudioStatusBadge compact label="Não salvo" tone="warning" />
              ) : savedNotes ? (
                <StudioStatusBadge compact label="Diretriz ativa" tone="success" />
              ) : null}
            </div>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Escreva qualquer elemento que você queira adicionar — figurino, acessório, cenário, clima ou cena. A IA incorpora e mantém continuidade nos conceitos, Bíblia Visual, referências e cenas do clipe.
          </p>
          <textarea
            id={`director-idea-input-${snapshot.run.id}`}
            data-testid="director-idea-textarea"
            rows={2}
            maxLength={MAX_USER_CREATIVE_NOTES_CHARS}
            disabled={isConceptHardLocked || isConceptsRunning || isArtDirectionRunning || savingNotes}
            value={draftNotes}
            onChange={(e) => setDraftNotes(e.target.value)}
            placeholder="Ex.: colocar um boné preto no cantor durante todo o clipe, chuva no último refrão, cenário mais intimista em galpão de madeira..."
            className="mt-2.5 w-full resize-y rounded-lg border border-border-soft bg-card/80 px-3 py-2 text-xs leading-relaxed text-text placeholder:text-muted-2 focus:border-accent/60 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
          />
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted-2">
              {isConceptHardLocked
                ? 'Edição travada enquanto a geração de referências visuais está em andamento.'
                : approvedConcept
                  ? 'Ao aplicar na Bíblia Visual, os prompts das referências e futuras cenas já herdam esta diretriz.'
                  : 'Você pode salvar antes de escolher um tratamento ou gerar novas opções já com esta ideia.'}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {hasUnsavedNotes ? (
                <StudioButton
                  variant="subtle"
                  size="xs"
                  testId="btn-save-director-idea"
                  loading={savingNotes}
                  disabled={isConceptHardLocked || savingNotes || isConceptsRunning || isArtDirectionRunning}
                  onClick={() => void handleSaveCreativeNotes()}
                >
                  <Save className="h-3.5 w-3.5" />
                  Salvar ideia
                </StudioButton>
              ) : null}
              {!isConceptHardLocked && (normalizedDraftNotes.length > 0 || hasUnsavedNotes) ? (
                approvedConcept ? (
                  <StudioButton
                    variant="secondary"
                    size="xs"
                    testId="btn-apply-idea-bible"
                    loading={isArtDirectionRunning}
                    disabled={isArtDirectionRunning || isConceptsRunning || savingNotes}
                    onClick={() => void handleRunArtDirection(true)}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Aplicar na Bíblia Visual
                  </StudioButton>
                ) : (
                  <StudioButton
                    variant="secondary"
                    size="xs"
                    testId="btn-generate-concepts-with-idea"
                    loading={isConceptsRunning}
                    disabled={isConceptsRunning || savingNotes}
                    onClick={() => void handleGenerateConcepts(true)}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    {concepts.length > 0 ? 'Gerar opções com esta ideia' : 'Gerar conceitos com esta ideia'}
                  </StudioButton>
                )
              ) : null}
            </div>
          </div>
        </div>

        {isConceptsRunning && concepts.length === 0 ? (
          <div
            data-testid="concepts-generating-state"
            data-concepts-stage={activeConceptsOp?.stage || 'generating_concepts'}
            className="mx-auto flex max-w-2xl flex-col items-center gap-3 rounded-xl border border-accent/30 bg-accent/8 p-5 text-center"
          >
            <Loader2 className="h-5 w-5 animate-spin text-accent" />
            <div className="space-y-1">
              <div className="flex flex-wrap items-center justify-center gap-2 text-sm font-semibold text-text">
                <span>
                  {activeConceptsOp?.stage === 'ai_still_processing'
                    ? 'A IA continua processando os conceitos criativos'
                    : activeConceptsOp?.stage === 'recovering_concepts'
                      ? 'Recuperando resposta completa da IA'
                      : activeConceptsOp?.stage === 'retrying_concepts'
                        ? 'Retomando geração dos conceitos criativos'
                        : 'Gerando propostas de conceito criativo'}
                </span>
                {isConceptsStillProcessing ? (
                  <StudioStatusBadge compact pulsing label="Em andamento na IA" tone="active" />
                ) : null}
              </div>
              <p className="text-xs text-muted">
                {activeConceptsOp?.stageLabel ||
                  'Pesquisando referências e criando 3 conceitos criativos originais...'}
              </p>
            </div>
            <StudioProgressBar
              percent={activeConceptsOp?.percent ?? null}
              indeterminate={activeConceptsOp?.percent == null}
              tone="active"
              size="sm"
            />
            <p className="text-[11px] text-muted-2">
              {isConceptsStillProcessing
                ? 'A análise musical já está preservada. O Atlas continua acompanhando esta solicitação e avançará automaticamente assim que a resposta completa chegar.'
                : 'O processamento continua normalmente no Atlas mesmo se você abrir outra produção ou navegar pelo app.'}
            </p>
          </div>
        ) : concepts.length === 0 ? (
          <div className="space-y-3">
            {definitiveConceptsError ? (
              <div
                data-testid="concepts-definitive-error"
                className="flex items-start gap-2 rounded-lg border border-warning/35 bg-warning-subtle/35 px-3.5 py-2.5 text-xs text-warning"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{definitiveConceptsError}</span>
              </div>
            ) : null}
            <StudioEmptyState
              icon={<Compass className="h-5 w-5 text-muted" />}
              title="Nenhum conceito criativo gerado ainda"
              description={
                definitiveConceptsError
                  ? 'A análise musical já foi preservada. Você pode retomar exclusivamente a geração dos 3 conceitos criativos.'
                  : 'Execute a análise musical ou gere as propostas de direção criativa para receber opções autorais alinhadas à letra e ao estilo da música.'
              }
              action={
                <StudioButton
                  variant="primary"
                  loading={isConceptsRunning}
                  disabled={isConceptsRunning}
                  onClick={() => void handleGenerateConcepts(false)}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {definitiveConceptsError ? 'Retomar geração dos conceitos' : 'Gerar propostas de conceito'}
                </StudioButton>
              }
            />
          </div>
        ) : (
          <div className="space-y-3.5">
            {isConceptsRunning ? (
              <div
                data-testid="concepts-updating-banner"
                className="flex flex-col gap-2 rounded-xl border border-accent/30 bg-accent/8 p-3.5 text-xs"
              >
                <div className="flex items-center gap-2 font-medium text-text">
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
                  <span>
                    {activeConceptsOp?.stageLabel || 'A IA está gerando novas propostas de conceito criativo...'}
                  </span>
                </div>
                <StudioProgressBar
                  percent={activeConceptsOp?.percent ?? null}
                  indeterminate={activeConceptsOp?.percent == null}
                  tone="active"
                  size="xs"
                />
              </div>
            ) : null}
            {conceptLock.locked ? (
              <div
                data-testid="concept-lock-banner"
                data-lock-mode={conceptLock.mode}
                className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs ${
                  isConceptHardLocked
                    ? 'border-accent/35 bg-accent-subtle/40 text-text'
                    : 'border-border-soft bg-bg/60 text-muted'
                }`}
              >
                <Lock
                  className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                    isConceptHardLocked ? 'text-accent' : 'text-gold'
                  }`}
                />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="font-medium text-text">{conceptLock.statusLabel}</div>
                  <p className="text-xs leading-relaxed text-muted">
                    {conceptLock.reasonMessage}
                  </p>
                </div>
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {concepts.map((concept, idx) => {
                const isSelected = snapshot.run.approvedConceptId === concept.id
                const displayOptionNumber = concept.slotIndex >= 1 ? concept.slotIndex : idx + 1
                const roman = ROMAN_NUMERALS[displayOptionNumber - 1] ?? String(displayOptionNumber)
                const summaryText =
                  concept.artisticConcept?.trim() || concept.summaryScript?.trim() || ''
                const mainScenario =
                  concept.creativeDossier?.venueAndArchitecture?.trim() ||
                  concept.locations.slice(0, 2).join(' · ') ||
                  'A definir na Bíblia Visual'
                const audienceSummary =
                  concept.creativeDossier?.audiencePlan?.sizeAndProfile?.trim() || null

                return (
                  <article
                    key={concept.id}
                    className={`relative flex flex-col overflow-hidden rounded-xl border p-5 transition-colors ${
                      isSelected
                        ? 'border-accent/65 bg-card'
                        : isConceptHardLocked
                          ? 'border-border-soft bg-bg/40 opacity-70'
                          : 'border-border-soft bg-bg/55 hover:border-border'
                    }`}
                  >
                    {isSelected ? (
                      <span
                        aria-hidden
                        className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-accent via-gold/80 to-accent/40"
                      />
                    ) : null}

                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs font-medium text-gold">
                          <span className="font-display text-sm normal-case tracking-normal text-gold-hi">
                            Tratamento {roman}
                          </span>
                          <span className="text-muted-2">·</span>
                          <span className="truncate text-muted">
                            {translateProductionFormat(concept.format)}
                          </span>
                        </div>
                        <h4 className="mt-1.5 font-display text-[22px] font-normal leading-[1.18] tracking-[-0.01em] text-ivory">
                          {concept.title}
                        </h4>
                      </div>
                      {isSelected ? (
                        <StudioStatusBadge
                          compact
                          label={conceptLock.locked ? 'Oficial' : 'Selecionado'}
                          tone={isConceptHardLocked ? 'active' : 'success'}
                        />
                      ) : null}
                    </div>

                    <p className="mt-3 line-clamp-5 text-[13px] leading-[1.6] text-muted">
                      {summaryText}
                    </p>

                    <dl className="mt-4 space-y-2 border-t border-border-soft/80 pt-3.5 text-xs">
                      <div className="flex items-start gap-2.5">
                        <dt className="w-[74px] shrink-0 text-muted-2">Local</dt>
                        <dd className="line-clamp-2 text-text">{mainScenario}</dd>
                      </div>
                      {audienceSummary ? (
                        <div className="flex items-start gap-2.5">
                          <dt className="w-[74px] shrink-0 text-muted-2">Plateia</dt>
                          <dd className="line-clamp-2 text-text">{audienceSummary}</dd>
                        </div>
                      ) : null}
                      <div className="flex items-start gap-2.5">
                        <dt className="w-[74px] shrink-0 text-muted-2">Luz & Câmera</dt>
                        <dd className="line-clamp-2 text-text">
                          {concept.creativeDossier?.lightingDirection ||
                            concept.cinematographyLanguage ||
                            'Fotografia cinematográfica'}
                        </dd>
                      </div>
                    </dl>

                    <div className="mt-auto flex items-center justify-between gap-2 border-t border-border-soft/70 pt-3.5 mt-4">
                      <StudioButton
                        variant="subtle"
                        size="xs"
                        onClick={() => setDetailConcept(concept)}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Ver dossiê
                      </StudioButton>
                      {isSelected ? (
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                            isConceptHardLocked ? 'text-accent' : 'text-success'
                          }`}
                        >
                          {conceptLock.locked ? (
                            <Lock className="h-3.5 w-3.5" />
                          ) : (
                            <Check className="h-3.5 w-3.5" />
                          )}
                          {conceptLock.locked ? 'Em uso na produção' : 'Conceito ativo'}
                        </span>
                      ) : isConceptHardLocked ? (
                        <StudioButton
                          variant="subtle"
                          size="xs"
                          disabled
                          testId="btn-select-concept-locked"
                          title={conceptLock.reasonMessage}
                          onClick={() => onNotify(conceptLock.reasonMessage, 'error')}
                        >
                          <Lock className="h-3 w-3" />
                          Bloqueado
                        </StudioButton>
                      ) : isConceptLockedWithDependents ? (
                        <StudioButton
                          variant="subtle"
                          size="xs"
                          testId="btn-switch-concept"
                          loading={approvingId === concept.id}
                          disabled={Boolean(approvingId)}
                          title="Exige confirmação explícita e invalida os artefatos derivados do conceito atual."
                          onClick={() => void handleApproveConcept(concept, false)}
                        >
                          <Lock className="h-3 w-3" />
                          Trocar conceito...
                        </StudioButton>
                      ) : (
                        <StudioButton
                          variant="primary"
                          size="xs"
                          loading={approvingId === concept.id}
                          disabled={Boolean(approvingId)}
                          onClick={() => void handleApproveConcept(concept, false)}
                        >
                          Selecionar
                        </StudioButton>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>
          </div>
        )}
      </StudioPanel>

      {/* Mapa Inteligente de Cobertura Cinematográfica (P05) */}
      <StudioCoverageMapPanel
        snapshot={snapshot}
        onSnapshotChange={onSnapshotChange}
        onNotify={onNotify}
      />

      {/* Bíblia Visual Organizada por Seções */}
      <StudioPanel
        title={
          <span className="inline-flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-muted" />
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
        {isArtDirectionRunning && !bible ? (
          <div
            data-testid="visual-bible-generating-state"
            className="mx-auto flex max-w-2xl flex-col items-center gap-3 rounded-xl border border-accent/35 bg-accent/8 p-6 text-center"
          >
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-accent/35 bg-accent/15 text-accent">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
            <div className="space-y-1">
              <div className="text-sm font-semibold text-text">
                Gerando Bíblia Visual e mapa de referências
              </div>
              <p className="text-xs text-muted">
                {activeArtDirectionOp?.stageLabel ||
                  'Gerando Bíblia Visual (cenografia, figurinos, iluminação e continuidade)...'}
              </p>
            </div>
            <div className="w-full max-w-md">
              <StudioProgressBar
                percent={activeArtDirectionOp?.percent ?? null}
                indeterminate={activeArtDirectionOp?.percent == null}
                tone="active"
                size="md"
              />
            </div>
            <p className="text-xs tabular-nums text-muted-2">
              Tempo decorrido: <LiveElapsedClock startedAt={activeArtDirectionOp?.startedAt} /> · Processamento independente da tela aberta — você pode voltar à Central de Produções ou abrir outro projeto sem interromper.
            </p>
          </div>
        ) : !bible ? (
          <div className="space-y-3">
            {recentArtDirectionOp?.status === 'failed' && recentArtDirectionOp.errorMessage ? (
              <div className="rounded-lg border border-warning/35 bg-warning-subtle/35 px-3.5 py-2.5 text-xs text-warning">
                Última tentativa de geração da Bíblia Visual falhou: {recentArtDirectionOp.errorMessage}
              </div>
            ) : null}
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
                    loading={isArtDirectionRunning}
                    disabled={isArtDirectionRunning || isArtDirectionWaitingCoverage}
                    title={
                      isArtDirectionWaitingCoverage
                        ? 'Aguarde o Mapa de Cobertura concluir para gerar a Bíblia Visual'
                        : undefined
                    }
                    onClick={() => void handleRunArtDirection(false)}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Gerar Bíblia Visual
                  </StudioButton>
                ) : undefined
              }
            />
          </div>
        ) : (
          <div className="space-y-4">
            {isArtDirectionRunning ? (
              <div
                data-testid="visual-bible-updating-banner"
                className="flex flex-col gap-2 rounded-xl border border-accent/30 bg-accent/8 p-3.5 text-xs"
              >
                <div className="flex items-center gap-2 font-medium text-text">
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
                  <span>
                    {activeArtDirectionOp?.stageLabel || 'Atualizando Bíblia Visual em segundo plano...'}
                  </span>
                </div>
                <StudioProgressBar
                  percent={activeArtDirectionOp?.percent ?? null}
                  indeterminate={activeArtDirectionOp?.percent == null}
                  tone="active"
                  size="xs"
                />
              </div>
            ) : null}
            {/* Lookbook editorial da Bíblia Visual — estrutura limpa sem aninhamento de caixas */}
            <div className="flex flex-col overflow-hidden rounded-xl border border-border-soft bg-bg/55 lg:flex-row">
              {/* Índice lateral numerado (01–10) */}
              <nav
                aria-label="Seções da Bíblia Visual"
                className="flex shrink-0 flex-row gap-1 overflow-x-auto border-b border-border-soft bg-topbar/50 p-2 lg:w-[232px] lg:flex-col lg:overflow-visible lg:border-b-0 lg:border-r lg:p-2.5"
              >
                {BIBLE_SECTIONS.map((sec) => {
                  const Icon = sec.icon
                  const active = sec.id === activeBibleSection
                  return (
                    <button
                      key={sec.id}
                      type="button"
                      onClick={() => setActiveBibleSection(sec.id)}
                      className={`relative flex shrink-0 items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                        active
                          ? 'bg-elevated font-medium text-ivory'
                          : 'text-muted hover:bg-hover/50 hover:text-text'
                      }`}
                    >
                      {active ? (
                        <span
                          aria-hidden
                          className="hidden lg:block absolute left-0 top-1/2 h-4 w-[2.5px] -translate-y-1/2 rounded-r bg-accent"
                        />
                      ) : null}
                      <span className="w-4 shrink-0 font-mono text-xs tabular-nums text-muted-2">
                        {sec.num}
                      </span>
                      <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-accent' : 'text-muted-2'}`} />
                      <span className="truncate">{sec.label}</span>
                    </button>
                  )
                })}
              </nav>

              {/* Palco de leitura editorial */}
              <div className="min-w-0 flex-1 p-5 sm:p-6">
                {activeBibleSection === 'concept' ? (
                  <div className="max-w-3xl space-y-4">
                    <div className="border-b border-border-soft/80 pb-3">
                      <p className="text-xs font-medium text-gold">
                        Capítulo 01 · Direção Artística
                      </p>
                      <h4 className="mt-1 font-display text-[24px] leading-tight text-ivory">
                        Conceito artístico consolidado
                      </h4>
                    </div>
                    <p className="whitespace-pre-line text-[13px] leading-[1.7] text-text/90">
                      {bible.visualConceptSummary ||
                        approvedConcept?.artisticConcept ||
                        approvedConcept?.summaryScript ||
                        'Resumo artístico integrado aos prompts de referência.'}
                    </p>
                    {approvedConcept?.musicalJustification ? (
                      <div className="border-l-2 border-gold/60 pl-4 text-[13px]">
                        <div className="text-xs font-medium text-gold">
                          Justificativa musical · {approvedConcept.title}
                        </div>
                        <p className="mt-1.5 leading-relaxed text-muted">
                          {approvedConcept.musicalJustification}
                        </p>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {activeBibleSection === 'scenography' ? (
                  <div className="max-w-3xl space-y-4">
                    <div className="border-b border-border-soft/80 pb-3">
                      <p className="text-xs font-medium text-gold">
                        Capítulo 02 · Espaço Físico
                      </p>
                      <h4 className="mt-1 font-display text-[24px] leading-tight text-ivory">
                        Cenografia e planta baixa
                      </h4>
                    </div>
                    <p className="whitespace-pre-line text-[13px] leading-[1.7] text-text/90">
                      {bible.geographyAndFloorPlan || 'Não especificada.'}
                    </p>
                  </div>
                ) : null}

                {activeBibleSection === 'wardrobe' ? (
                  <div className="space-y-4">
                    <div className="border-b border-border-soft/80 pb-3">
                      <p className="text-xs font-medium text-gold">
                        Capítulo 03 · Vestuário & Texturas
                      </p>
                      <h4 className="mt-1 font-display text-[24px] leading-tight text-ivory">
                        Figurinos exclusivos da produção
                      </h4>
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      {Object.entries(bible.wardrobeByRole ?? {}).map(([role, desc]) => {
                        const swatchMatch = desc.match(/#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g) ?? []
                        return (
                          <div
                            key={role}
                            className="border-t border-border-soft pt-3"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-semibold text-ivory">{role}</span>
                              {swatchMatch.length > 0 ? (
                                <div className="flex items-center gap-1">
                                  {swatchMatch.slice(0, 4).map((hex, i) => (
                                    <span
                                      key={i}
                                      title={hex}
                                      className="h-4 w-4 rounded border border-white/20"
                                      style={{ backgroundColor: hex }}
                                    />
                                  ))}
                                </div>
                              ) : null}
                            </div>
                            <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{desc}</p>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                ) : null}

                {activeBibleSection === 'instruments' ? (
                  <div className="max-w-3xl space-y-4">
                    <div className="border-b border-border-soft/80 pb-3">
                      <p className="text-xs font-medium text-gold">
                        Capítulo 04 · Formação Musical
                      </p>
                      <h4 className="mt-1 font-display text-[24px] leading-tight text-ivory">
                        Instrumentos e formação oficial
                      </h4>
                    </div>
                    <p className="whitespace-pre-line text-[13px] leading-[1.7] text-text/90">
                      {bible.instrumentsAndLineupNote ||
                        approvedConcept?.bandAndMicSetup ||
                        'Instrumentos definidos conforme o cadastro oficial da banda.'}
                    </p>
                  </div>
                ) : null}

                {activeBibleSection === 'microphone' ? (
                  <div className="max-w-3xl space-y-4">
                    <div className="border-b border-border-soft/80 pb-3">
                      <p className="text-xs font-medium text-gold">
                        Capítulo 05 · Captação & LipSync
                      </p>
                      <h4 className="mt-1 font-display text-[24px] leading-tight text-ivory">
                        Microfone e regras de captura vocal
                      </h4>
                    </div>
                    <p className="whitespace-pre-line text-[13px] leading-[1.7] text-text/90">
                      {bible.microphoneSpec ||
                        approvedConcept?.microphoneRequirement ||
                        'Microfone posicionado sem obstruir os lábios do cantor nas cenas de LipSync.'}
                    </p>
                  </div>
                ) : null}

                {activeBibleSection === 'lighting' ? (
                  <div className="max-w-3xl space-y-4">
                    <div className="border-b border-border-soft/80 pb-3">
                      <p className="text-xs font-medium text-gold">
                        Capítulo 06 · Fotometria & Atmosfera
                      </p>
                      <h4 className="mt-1 font-display text-[24px] leading-tight text-ivory">
                        Direção de iluminação
                      </h4>
                    </div>
                    <p className="whitespace-pre-line text-[13px] leading-[1.7] text-text/90">
                      {bible.lightingDirection || 'Iluminação cinematográfica consistente entre todas as câmeras.'}
                    </p>
                  </div>
                ) : null}

                {activeBibleSection === 'palette' ? (
                  <div className="space-y-4">
                    <div className="border-b border-border-soft/80 pb-3">
                      <p className="text-xs font-medium text-gold">
                        Capítulo 07 · Cor & Materialidade
                      </p>
                      <h4 className="mt-1 font-display text-[24px] leading-tight text-ivory">
                        Paleta cromática e materiais
                      </h4>
                    </div>
                    {(() => {
                      const entries = (bible.materialsAndPalette ?? []).map((item) => ({
                        raw: item,
                        ...parsePaletteEntry(item),
                      }))
                      const colorEntries = entries.filter((e) => e.hex)
                      const materialEntries = entries.filter((e) => !e.hex)
                      return (
                        <div className="space-y-5">
                          {colorEntries.length > 0 ? (
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                              {colorEntries.map((swatch, idx) => (
                                <div
                                  key={`${swatch.hex}-${idx}`}
                                  className="overflow-hidden rounded-lg border border-border-soft bg-card"
                                >
                                  <div
                                    className="relative h-14 w-full border-b border-white/10"
                                    style={{ backgroundColor: swatch.hex! }}
                                  >
                                    <span className="absolute bottom-2 right-2 rounded bg-night/80 px-1.5 py-0.5 font-mono text-xs font-medium text-ivory">
                                      {swatch.hex}
                                    </span>
                                  </div>
                                  <div className="p-3">
                                    <p className="text-[13px] font-medium text-text">
                                      {swatch.label}
                                    </p>
                                    {swatch.detail ? (
                                      <p className="mt-0.5 text-xs leading-relaxed text-muted">
                                        {swatch.detail}
                                      </p>
                                    ) : null}
                                  </div>
                                </div>
                              ))}
                            </div>
                          ) : null}

                          {materialEntries.length > 0 ? (
                            <div className="space-y-2">
                              {colorEntries.length > 0 ? (
                                <h5 className="text-xs font-medium text-muted">
                                  Materiais e acabamentos
                                </h5>
                              ) : null}
                              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                                {materialEntries.map((mat, idx) => (
                                  <div
                                    key={idx}
                                    className="rounded-lg border border-border-soft bg-card/70 px-3.5 py-2.5"
                                  >
                                    <p className="text-[13px] font-medium text-text">{mat.label}</p>
                                    {mat.detail ? (
                                      <p className="mt-0.5 text-xs text-muted">{mat.detail}</p>
                                    ) : null}
                                  </div>
                                ))}
                              </div>
                            </div>
                          ) : null}
                        </div>
                      )
                    })()}
                  </div>
                ) : null}

                {activeBibleSection === 'staging' ? (
                  <div className="max-w-3xl space-y-4">
                    <div className="border-b border-border-soft/80 pb-3">
                      <p className="text-xs font-medium text-gold">
                        Capítulo 08 · Bloqueio de Palco
                      </p>
                      <h4 className="mt-1 font-display text-[24px] leading-tight text-ivory">
                        Posicionamento espacial no palco
                      </h4>
                    </div>
                    <p className="whitespace-pre-line text-[13px] leading-[1.7] text-text/90">
                      {bible.stagePositionsRule || 'Posicionamento mantido coerente com o plano geral mestre.'}
                    </p>
                  </div>
                ) : null}

                {activeBibleSection === 'photography' ? (
                  <div className="max-w-3xl space-y-5">
                    <div className="border-b border-border-soft/80 pb-3">
                      <p className="text-xs font-medium text-gold">
                        Capítulo 09 · Direção de Fotografia
                      </p>
                      <h4 className="mt-1 font-display text-[24px] leading-tight text-ivory">
                        Ótica e enquadramentos plausíveis
                      </h4>
                    </div>
                    <ul className="space-y-2 text-[13px] text-text/90">
                      {(bible.plausibleOpticsAndFramings ?? []).map((item, idx) => (
                        <li key={idx} className="flex items-start gap-2.5">
                          <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                          <span className="leading-relaxed">{item}</span>
                        </li>
                      ))}
                    </ul>
                    {(bible.cameraRules?.length ?? 0) > 0 ? (
                      <div className="border-t border-border-soft pt-4">
                        <h5 className="text-xs font-medium text-muted">
                          Regras de câmera
                        </h5>
                        <ul className="mt-2.5 space-y-2 text-[13px] text-muted">
                          {bible.cameraRules.map((rule, idx) => (
                            <li key={idx} className="flex items-start gap-2.5">
                              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />
                              <span className="leading-relaxed">{rule}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {activeBibleSection === 'continuity' ? (
                  <div className="max-w-3xl space-y-4">
                    <div className="border-b border-border-soft/80 pb-3">
                      <p className="text-xs font-medium text-gold">
                        Capítulo 10 · Travas Invariáveis
                      </p>
                      <h4 className="mt-1 font-display text-[24px] leading-tight text-ivory">
                        Regras obrigatórias de continuidade
                      </h4>
                    </div>
                    {(bible.continuityRules?.length ?? 0) > 0 ? (
                      <ul className="divide-y divide-border-soft border-y border-border-soft">
                        {bible.continuityRules!.map((rule, idx) => (
                          <li key={idx} className="flex items-start gap-3 py-2.5 text-[13px] text-text/90">
                            <span className="font-mono text-xs tabular-nums text-gold">
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                            <span className="leading-relaxed">{rule}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-[13px] text-muted">
                        Continuidade de identidade facial, tatuagens, figurinos, instrumentos e palco travada pelas referências oficiais.
                      </p>
                    )}
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        )}
      </StudioPanel>

      {/* Modal de detalhes completos do conceito */}
      <StudioModal
        open={Boolean(detailConcept)}
        onClose={() => setDetailConcept(null)}
        maxWidth="max-w-4xl"
        title={detailConcept?.title ?? 'Detalhes do conceito'}
        subtitle={
          detailConcept
            ? `Opção ${detailConcept.slotIndex >= 1 ? detailConcept.slotIndex : 1} · ${translateProductionFormat(detailConcept.format)}`
            : undefined
        }
        footer={
          detailConcept ? (
            <>
              <span className="text-[11px] text-muted">
                A seleção define a direção artística do clipe.
              </span>
              <div className="flex items-center gap-2">
                <StudioButton variant="ghost" onClick={() => setDetailConcept(null)}>
                  Fechar
                </StudioButton>
                {snapshot.run.approvedConceptId !== detailConcept.id ? (
                  isConceptHardLocked ? (
                    <StudioButton
                      variant="subtle"
                      disabled
                      title={conceptLock.reasonMessage}
                      onClick={() => onNotify(conceptLock.reasonMessage, 'error')}
                    >
                      <Lock className="h-3.5 w-3.5" />
                      Conceito travado
                    </StudioButton>
                  ) : isConceptLockedWithDependents ? (
                    <StudioButton
                      variant="secondary"
                      loading={approvingId === detailConcept.id}
                      onClick={() => void handleApproveConcept(detailConcept, false)}
                    >
                      <Lock className="h-3.5 w-3.5" />
                      Trocar para este conceito...
                    </StudioButton>
                  ) : (
                    <StudioButton
                      variant="primary"
                      loading={approvingId === detailConcept.id}
                      onClick={() => void handleApproveConcept(detailConcept, false)}
                    >
                      Selecionar este conceito
                    </StudioButton>
                  )
                ) : (
                  <StudioStatusBadge
                    label={conceptLock.locked ? 'Conceito travado' : 'Conceito selecionado'}
                    tone={isConceptHardLocked ? 'active' : 'success'}
                  />
                )}
              </div>
            </>
          ) : undefined
        }
      >
        {detailConcept ? (
          <div className="space-y-4 text-xs">
            <div>
              <h4 className="font-semibold text-text">Fundamentação artística e relação com a música</h4>
              <p className="mt-1 whitespace-pre-line leading-relaxed text-muted">
                {detailConcept.artisticConcept || detailConcept.summaryScript}
              </p>
              {detailConcept.creativeDossier?.centralThesis ? (
                <p className="mt-2 whitespace-pre-line leading-relaxed text-text">
                  {detailConcept.creativeDossier.centralThesis}
                </p>
              ) : null}
              {detailConcept.artisticConcept && detailConcept.summaryScript ? (
                <p className="mt-2 whitespace-pre-line leading-relaxed text-muted">
                  {detailConcept.summaryScript}
                </p>
              ) : null}
            </div>

            {detailConcept.creativeDossier ? (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-border-soft bg-elevated/45 p-3">
                    <div className="font-semibold text-text">Identidade cinematográfica & Local/Arquitetura</div>
                    <p className="mt-1 leading-relaxed text-muted">
                      {detailConcept.creativeDossier.cinematographicIdentity}
                    </p>
                    <p className="mt-1.5 leading-relaxed text-text">
                      {detailConcept.creativeDossier.venueAndArchitecture}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border-soft bg-elevated/45 p-3">
                    <div className="font-semibold text-text">Cenografia & Iluminação autoral</div>
                    <p className="mt-1 leading-relaxed text-muted">{detailConcept.creativeDossier.scenography}</p>
                    <p className="mt-1.5 leading-relaxed text-text">
                      {detailConcept.creativeDossier.lightingDirection}
                    </p>
                  </div>
                </div>

                <div className="rounded-lg border border-border-soft bg-elevated/45 p-3 space-y-1.5">
                  <div className="font-semibold text-text">Plano de Plateia e Continuidade Espacial</div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-muted">
                    <div>
                      <strong className="text-text">Perfil e dimensão:</strong>{' '}
                      {detailConcept.creativeDossier.audiencePlan.sizeAndProfile}
                    </div>
                    <div>
                      <strong className="text-text">Posicionamento:</strong>{' '}
                      {detailConcept.creativeDossier.audiencePlan.positioning}
                    </div>
                    <div>
                      <strong className="text-text">Relação palco-plateia:</strong>{' '}
                      {detailConcept.creativeDossier.audiencePlan.stageAudienceRelation}
                    </div>
                    <div>
                      <strong className="text-text">Iluminação do público:</strong>{' '}
                      {detailConcept.creativeDossier.audiencePlan.audienceLighting}
                    </div>
                    <div>
                      <strong className="text-text">Reações naturais:</strong>{' '}
                      {detailConcept.creativeDossier.audiencePlan.naturalReactions}
                    </div>
                    <div>
                      <strong className="text-text">Picos de envolvimento:</strong>{' '}
                      {detailConcept.creativeDossier.audiencePlan.peakMoments}
                    </div>
                    <div>
                      <strong className="text-text">Perspectivas de câmera:</strong>{' '}
                      {detailConcept.creativeDossier.audiencePlan.cameraPerspectives}
                    </div>
                    <div>
                      <strong className="text-text">Continuidade & Áudio:</strong>{' '}
                      {detailConcept.creativeDossier.audiencePlan.spatialContinuity}{' '}
                      {detailConcept.creativeDossier.audiencePlan.audioIntegrityNote}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-border-soft bg-elevated/45 p-3">
                    <div className="font-semibold text-text">Cantor: atuação, fala × canto e movimentação</div>
                    <p className="mt-1 leading-relaxed text-muted">
                      {detailConcept.creativeDossier.singerPerformanceArc}
                    </p>
                    <p className="mt-1.5 leading-relaxed text-text">{detailConcept.artistMovementDirection}</p>
                  </div>
                  <div className="rounded-lg border border-border-soft bg-elevated/45 p-3">
                    <div className="font-semibold text-text">Banda cadastrada e reconciliação com o Style</div>
                    <p className="mt-1 leading-relaxed text-muted">{detailConcept.bandAndMicSetup}</p>
                    <p className="mt-1.5 leading-relaxed text-text">
                      {detailConcept.creativeDossier.bandLineupReconciliation}
                    </p>
                  </div>
                </div>

                <div className="rounded-lg border border-border-soft bg-elevated/45 p-3 space-y-2">
                  <div className="font-semibold text-text">Estrutura dramática (4 atos) & Possibilidades narrativas</div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-muted">
                    <div>
                      <strong className="text-text">Introdução:</strong> {detailConcept.creativeDossier.actStructure.intro}
                    </div>
                    <div>
                      <strong className="text-text">Desenvolvimento:</strong>{' '}
                      {detailConcept.creativeDossier.actStructure.development}
                    </div>
                    <div>
                      <strong className="text-text">Clímax:</strong> {detailConcept.creativeDossier.actStructure.climax}
                    </div>
                    <div>
                      <strong className="text-text">Encerramento:</strong>{' '}
                      {detailConcept.creativeDossier.actStructure.outro}
                    </div>
                  </div>
                  <p className="pt-1 leading-relaxed text-muted">
                    <strong className="text-text">Narrativa híbrida / B-roll:</strong>{' '}
                    {detailConcept.creativeDossier.narrativePossibilities}
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="rounded-lg border border-border-soft bg-elevated/45 p-3">
                    <div className="font-semibold text-text">Desafios técnicos</div>
                    <p className="mt-1 leading-relaxed text-muted">
                      {detailConcept.creativeDossier.technicalChallenges}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border-soft bg-elevated/45 p-3">
                    <div className="font-semibold text-text">Viabilidade de produção</div>
                    <p className="mt-1 leading-relaxed text-muted">
                      {detailConcept.creativeDossier.productionViability}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border-soft bg-elevated/45 p-3">
                    <div className="font-semibold text-text">Potencial de edição</div>
                    <p className="mt-1 leading-relaxed text-muted">
                      {detailConcept.creativeDossier.cinematicEditingPotential}
                    </p>
                  </div>
                </div>
              </>
            ) : (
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
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-border-soft bg-elevated/45 p-3">
                <div className="font-semibold text-text">Linguagem de câmera e LipSync</div>
                <p className="mt-1 leading-relaxed text-muted">{detailConcept.cinematographyLanguage}</p>
                {detailConcept.lipsyncStrategy ? (
                  <p className="mt-1.5 leading-relaxed text-text">{detailConcept.lipsyncStrategy}</p>
                ) : null}
              </div>
              <div className="rounded-lg border border-border-soft bg-elevated/45 p-3">
                <div className="font-semibold text-text">Justificativa musical e montagem</div>
                <p className="mt-1 leading-relaxed text-muted">{detailConcept.musicalJustification}</p>
                {detailConcept.editingStrategy ? (
                  <p className="mt-1.5 leading-relaxed text-text">{detailConcept.editingStrategy}</p>
                ) : null}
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

      {/* Modal de confirmação forte para troca de conceito após geração derivada */}
      <StudioModal
        open={Boolean(switchTargetConcept)}
        testId="modal-confirm-concept-switch"
        maxWidth="max-w-lg"
        title="Confirmar troca de conceito criativo"
        subtitle={
          switchTargetConcept
            ? `${conceptLock.activeConceptTitle ? `"${conceptLock.activeConceptTitle}" → ` : ''}"${switchTargetConcept.title}"`
            : undefined
        }
        onClose={() => {
          if (!approvingId) setSwitchTargetConcept(null)
        }}
        footer={
          switchTargetConcept ? (
            <div className="flex w-full flex-wrap items-center justify-end gap-2">
              <StudioButton
                variant="secondary"
                size="sm"
                disabled={Boolean(approvingId)}
                onClick={() => setSwitchTargetConcept(null)}
              >
                Manter conceito atual
              </StudioButton>
              <StudioButton
                variant="danger"
                size="sm"
                testId="btn-confirm-concept-switch"
                loading={approvingId === switchTargetConcept.id}
                onClick={() => void handleApproveConcept(switchTargetConcept, true)}
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                Confirmar troca e invalidar derivados
              </StudioButton>
            </div>
          ) : undefined
        }
      >
        {switchTargetConcept ? (
          <div className="space-y-3.5 text-xs text-muted">
            <div className="flex items-start gap-2.5 rounded-xl border border-warning/35 bg-warning-subtle/40 p-3 text-text">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <p className="font-medium leading-relaxed">{CONCEPT_SWITCH_CONFIRMATION_MESSAGE}</p>
            </div>

            <div className="rounded-lg border border-border-soft bg-elevated/55 p-3 space-y-1.5">
              <div className="font-semibold text-text">
                Artefatos derivados que serão invalidados para evitar mistura entre conceitos:
              </div>
              <ul className="list-disc space-y-1 pl-4 text-[11px] text-muted">
                {conceptLock.dependents.hasVisualBible ? (
                  <li>
                    Bíblia Visual atual (v{conceptLock.dependents.visualBibleVersion ?? 1})
                  </li>
                ) : null}
                {conceptLock.dependents.referencesCount > 0 ? (
                  <li>
                    {conceptLock.dependents.referencesCount} referência(s) visual(is) derivada(s)
                    {conceptLock.dependents.generatedReferencesCount > 0
                      ? ` (${conceptLock.dependents.generatedReferencesCount} já gerada(s))`
                      : ''}
                  </li>
                ) : null}
                {conceptLock.dependents.scenesCount > 0 ? (
                  <li>
                    Storyboard derivado ({conceptLock.dependents.scenesCount} cenas e{' '}
                    {conceptLock.dependents.promptsCount} prompts sincronizados)
                  </li>
                ) : null}
                {conceptLock.dependents.sceneAssetsCount > 0 ? (
                  <li>
                    {conceptLock.dependents.sceneAssetsCount} mídia(s) de cena derivada(s)
                  </li>
                ) : null}
                {conceptLock.dependents.hasEditorProject ? (
                  <li>Vínculo da timeline de edição derivada do conceito anterior</li>
                ) : null}
              </ul>
            </div>

            <div className="rounded-lg border border-border-soft bg-card/70 px-3 py-2 text-[11px]">
              <strong className="text-text">Preservado intacto:</strong> áudio master, letra alinhada, cortes musicais, propostas de conceito e identidade permanente do artista.
            </div>
          </div>
        ) : null}
      </StudioModal>
    </div>
  )
}
