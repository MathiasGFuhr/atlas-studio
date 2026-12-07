import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, Lock, Maximize2, ShieldAlert, X } from 'lucide-react'
import {
  inspectReferenceCriticalDefects,
  type VisualReferenceDependencyNode,
} from '@shared/aiStudio/visualDependencyEngine'
import { LocalImageThumb } from './AiStudioMediaPreview'

export interface ReferenceApprovalConfirmPayload {
  approvalMode: 'approved' | 'approved_with_aesthetic_caveats'
  allowRevisionOverride?: boolean
  humanNote: string
  aestheticCaveats?: string[]
  syncVisualBibleNote?: string
}

interface ReferenceApprovalModalProps {
  node: VisualReferenceDependencyNode | null
  busy?: boolean
  onClose: () => void
  onZoom?: (node: VisualReferenceDependencyNode) => void
  onConfirm: (payload: ReferenceApprovalConfirmPayload) => Promise<void> | void
}

export function ReferenceApprovalModal({
  node,
  busy = false,
  onClose,
  onZoom,
  onConfirm,
}: ReferenceApprovalModalProps) {
  const [humanNote, setHumanNote] = useState('')
  const [syncBible, setSyncBible] = useState(false)
  const [syncBibleNote, setSyncBibleNote] = useState('')
  const [submitError, setSubmitError] = useState<string | null>(null)

  const defectAudit = useMemo(
    () => inspectReferenceCriticalDefects(node?.latestVisualQc),
    [node?.latestVisualQc],
  )

  useEffect(() => {
    setHumanNote('')
    setSyncBible(false)
    setSyncBibleNote('')
    setSubmitError(null)
  }, [node?.refId, node?.currentVersion])

  useEffect(() => {
    if (!node) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [node, busy, onClose])

  if (!node) return null

  const isRevision = node.status === 'revision_required' || node.status === 'rejected'
  const isHumanOverride = isRevision && defectAudit.hasCriticalDefects
  const isAestheticCaveats = isRevision && !defectAudit.hasCriticalDefects
  const minNoteLength = isHumanOverride ? 10 : 5
  const trimmedNote = humanNote.trim()
  const trimmedSyncNote = syncBibleNote.trim()
  const noteTooShort = trimmedNote.length < minNoteLength
  const syncNoteTooShort = isAestheticCaveats && syncBible && trimmedSyncNote.length < 5
  const canConfirm = !busy && !noteTooShort && !syncNoteTooShort

  async function handleSubmit() {
    if (!canConfirm) return
    setSubmitError(null)
    try {
      if (isHumanOverride) {
        await onConfirm({
          approvalMode: 'approved',
          allowRevisionOverride: true,
          humanNote: trimmedNote,
        })
      } else if (isAestheticCaveats) {
        await onConfirm({
          approvalMode: 'approved_with_aesthetic_caveats',
          humanNote: trimmedNote,
          aestheticCaveats: defectAudit.aestheticCaveats,
          syncVisualBibleNote: syncBible ? trimmedSyncNote : undefined,
        })
      } else {
        await onConfirm({
          approvalMode: 'approved',
          humanNote: trimmedNote,
        })
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="reference-approval-modal-title"
      data-testid="reference-approval-modal"
      data-approval-variant={isHumanOverride ? 'human_override' : isAestheticCaveats ? 'aesthetic_caveats' : 'standard'}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={() => {
        if (!busy) onClose()
      }}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border-strong bg-card shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabeçalho */}
        <div className="flex items-start justify-between gap-3 border-b border-border-soft bg-topbar px-5 py-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              {isHumanOverride ? (
                <ShieldAlert className="h-4 w-4 shrink-0 text-danger" />
              ) : isAestheticCaveats ? (
                <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
              ) : (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />
              )}
              <h2 id="reference-approval-modal-title" className="text-sm font-semibold text-text">
                {isHumanOverride
                  ? 'Decisão humana explícita (sobrepor alerta crítico do QC)'
                  : isAestheticCaveats
                    ? 'Aprovar referência com ressalvas estéticas'
                    : 'Aprovar e travar referência'}
              </h2>
            </div>
            <p className="truncate text-xs text-muted">
              {node.label} · <span className="font-mono">{node.refId}</span> · v{node.currentVersion}
              {node.lastModelUsed ? ` · ${node.lastModelUsed}` : ''}
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Fechar modal de aprovação"
            className="rounded-lg p-1.5 text-muted transition-colors hover:bg-hover hover:text-text disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Corpo com rolagem interna */}
        <div className="space-y-4 overflow-y-auto px-5 py-4 text-xs">
          {/* Prévia visual rápida + botão ampliar/comparar */}
          {node.currentLocalPath ? (
            <div className="flex flex-col gap-3 rounded-xl border border-border-soft bg-elevated/50 p-3 sm:flex-row sm:items-center">
              <div className="h-24 w-40 shrink-0 overflow-hidden rounded-lg border border-border-soft bg-[#090e13]">
                <LocalImageThumb
                  key={`${node.refId}-${node.currentSha256 ?? node.currentVersion}-${node.currentLocalPath}`}
                  filePath={node.currentLocalPath}
                  alt={node.label}
                  thumbWidth={320}
                  className="h-full w-full object-contain"
                />
              </div>
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${
                      isHumanOverride
                        ? 'border border-danger/35 bg-danger-subtle text-danger'
                        : isAestheticCaveats
                          ? 'border border-warning/35 bg-warning/10 text-warning'
                          : 'border border-success/35 bg-success/10 text-success'
                    }`}
                  >
                    {isHumanOverride
                      ? 'Alerta crítico do QC · não mascarável como ressalva'
                      : isAestheticCaveats
                        ? '0 defeitos críticos · divergência estética'
                        : 'Pronta para aprovação visual'}
                  </span>
                  {node.latestVisualQc ? (
                    <span className="tabular-nums text-muted">
                      Score QC: <strong className="text-text">{node.latestVisualQc.overallScore}/100</strong>
                    </span>
                  ) : null}
                </div>
                {node.latestVisualQc?.summary ? (
                  <p className="line-clamp-3 leading-relaxed text-muted">{node.latestVisualQc.summary}</p>
                ) : null}
                {onZoom ? (
                  <button
                    type="button"
                    onClick={() => onZoom(node)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border-soft bg-input px-2.5 py-1 text-xs font-medium text-text hover:border-border-strong hover:bg-hover"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                    Ampliar / comparar antes de confirmar
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Alertas do QC conforme classificação real */}
          {isHumanOverride ? (
            <div className="space-y-2 rounded-xl border border-danger/35 bg-danger-subtle/40 p-3.5">
              <div className="font-semibold text-danger">
                Alertas críticos registrados pelo QC automático (bloqueados para ressalva estética):
              </div>
              {defectAudit.criticalReasons.length > 0 ? (
                <ul className="space-y-1 text-text/90">
                  {defectAudit.criticalReasons.slice(0, 4).map((reason, idx) => (
                    <li key={idx} className="leading-relaxed">
                      • {reason}
                    </li>
                  ))}
                </ul>
              ) : null}
              <p className="text-muted">
                Defeitos críticos não são mascarados como divergência estética. Caso você tenha inspecionado a imagem diretamente e decida aprová-la como diretor criativo, registre abaixo sua justificativa explícita para auditoria.
              </p>
            </div>
          ) : null}

          {isAestheticCaveats ? (
            <div className="space-y-2 rounded-xl border border-warning/35 bg-warning/5 p-3.5">
              <div className="font-semibold text-text">
                Ressalvas estéticas identificadas (nenhum defeito crítico de identidade, anatomia ou estrutura):
              </div>
              {defectAudit.aestheticCaveats.length > 0 ? (
                <ul className="space-y-1 text-muted">
                  {defectAudit.aestheticCaveats.map((cav, idx) => (
                    <li key={idx} className="leading-relaxed">
                      • {cav}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted">
                  A imagem cumpre a integridade estrutural e pode ser aprovada como fonte de verdade visual para os nós dependentes.
                </p>
              )}
            </div>
          ) : null}

          {/* Justificativa humana obrigatória — nunca pré-preenchida nem fabricada */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="ref-approval-note-input" className="font-medium text-text">
                {isHumanOverride
                  ? 'Justificativa explícita da decisão humana (obrigatória)'
                  : isAestheticCaveats
                    ? 'Nota de aprovação humana com ressalvas estéticas (obrigatória)'
                    : 'Nota de aprovação humana (obrigatória)'}
              </label>
              <span
                className={`tabular-nums ${noteTooShort ? 'text-warning' : 'text-success'}`}
                data-testid="approval-note-counter"
              >
                {trimmedNote.length} / mín. {minNoteLength} caracteres
              </span>
            </div>
            <textarea
              id="ref-approval-note-input"
              data-testid="approval-note-input"
              rows={3}
              value={humanNote}
              onChange={(e) => setHumanNote(e.target.value)}
              disabled={busy}
              placeholder={
                isHumanOverride
                  ? 'Descreva sua inspeção visual direta (ex.: Inspecionei Caio Look V3 em alta resolução — rosto, violão e tatuagem do antebraço direito estão fiéis na escala do plano).'
                  : isAestheticCaveats
                    ? 'Descreva sua decisão visual (ex.: Arquitetura do teatro íntegra; aprovo os guarda-corpos dourados e o enquadramento da v2 como fonte de verdade visual).'
                    : 'Confirme brevemente a aprovação visual desta versão.'
              }
              className="w-full rounded-lg border border-border-soft bg-input p-2.5 text-xs text-text placeholder:text-muted-2 focus:border-accent focus:outline-none"
            />
          </div>

          {/* Atualização seletiva da Bíblia Visual (apenas no fluxo com ressalvas estéticas, sem defeito crítico) */}
          {isAestheticCaveats ? (
            <div className="space-y-2 rounded-xl border border-border-soft bg-elevated/50 p-3">
              <label className="flex cursor-pointer items-start gap-2.5 text-xs text-text">
                <input
                  type="checkbox"
                  data-testid="approval-sync-bible-checkbox"
                  checked={syncBible}
                  disabled={busy}
                  onChange={(e) => setSyncBible(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 accent-accent"
                />
                <span>
                  <strong>Atualizar seletivamente a Bíblia Visual (cria v+1 preservando v1 e proveniência)</strong>
                  <span className="mt-0.5 block text-muted">
                    Anexa a adaptação visual aprovada à Bíblia Visual sem apagar o restante do documento e marca esta imagem como fonte de verdade para os dependentes.
                  </span>
                </span>
              </label>
              {syncBible ? (
                <div className="space-y-1 pt-1">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="ref-approval-sync-bible-input" className="font-medium text-muted">
                      Ajuste seletivo a registrar na Bíblia Visual (obrigatório quando marcado)
                    </label>
                    <span className={`tabular-nums ${syncNoteTooShort ? 'text-warning' : 'text-success'}`}>
                      {trimmedSyncNote.length} / mín. 5 caracteres
                    </span>
                  </div>
                  <textarea
                    id="ref-approval-sync-bible-input"
                    data-testid="approval-sync-bible-input"
                    rows={2}
                    value={syncBibleNote}
                    disabled={busy}
                    onChange={(e) => setSyncBibleNote(e.target.value)}
                    placeholder="Ex.: Manter guarda-corpos em metal dourado claro e ponto de vista do 1º balcão da v2 como arquitetura oficial dos dependentes."
                    className="w-full rounded-lg border border-border-soft bg-input p-2.5 text-xs text-text placeholder:text-muted-2 focus:border-accent focus:outline-none"
                  />
                </div>
              ) : null}
            </div>
          ) : null}

          {submitError ? (
            <div
              data-testid="approval-modal-error"
              className="rounded-lg border border-danger/40 bg-danger-subtle/60 px-3 py-2 text-xs text-danger"
            >
              {submitError}
            </div>
          ) : null}
        </div>

        {/* Rodapé de confirmação */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-soft bg-topbar px-5 py-3.5">
          <span className="text-xs text-muted">
            Trava esta versão (`authoritativeVisualTruth`) e desbloqueia dependentes prontos no grafo.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="rounded-lg border border-border-soft bg-elevated px-3 py-1.5 text-xs font-medium text-muted hover:bg-hover hover:text-text disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="button"
              data-testid={
                isHumanOverride
                  ? 'confirm-human-override-approval'
                  : isAestheticCaveats
                    ? 'confirm-aesthetic-caveats-approval'
                    : 'confirm-standard-approval'
              }
              disabled={!canConfirm}
              onClick={() => void handleSubmit()}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                isHumanOverride
                  ? 'bg-danger text-white hover:bg-danger/90'
                  : 'bg-accent text-slate-950 hover:bg-accent/90'
              }`}
            >
              <Lock className="h-3.5 w-3.5" />
              {busy
                ? 'Salvando aprovação...'
                : isHumanOverride
                  ? 'Confirmar decisão humana e travar'
                  : isAestheticCaveats
                    ? 'Confirmar aprovação com ressalvas'
                    : 'Confirmar aprovação e travar'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
