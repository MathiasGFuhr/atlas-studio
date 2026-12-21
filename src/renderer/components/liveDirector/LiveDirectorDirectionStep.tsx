import { useState } from 'react'
import {
  ArrowRight,
  BrainCircuit,
  Camera,
  Check,
  Clapperboard,
  FileText,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
  Wand2,
} from 'lucide-react'
import {
  assembleLiveDirectorLtxPrompt,
  LIVE_DIRECTOR_BROLL_LABELS,
  LIVE_DIRECTOR_MIC_RIG_LABELS,
  LIVE_DIRECTOR_SINGER_INSTRUMENT_LABELS,
  resolveLiveDirectorPerformanceRig,
  type LiveDirectorBrollEngine,
  type LiveDirectorBrollKind,
  type LiveDirectorLayerAScene,
  type LiveDirectorLayerBScene,
  type LiveDirectorLtxReferenceSheet,
  type LiveDirectorMicRig,
  type LiveDirectorProjectPlan,
  type LiveDirectorSingerInstrument,
  type LiveDirectorWorkspaceSnapshot,
} from '@shared/liveDirector/contracts'
import { AttentionLine } from '../aiStudio/studio/studioScoreParts'
import { TwoLayerTimeline } from './TwoLayerTimeline'

const fieldCls =
  'min-h-9 w-full rounded-lg border border-border-soft bg-input px-3 py-2 text-body-sm text-text placeholder:text-muted-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'
const btnPrimaryCls =
  'inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-accent px-4 text-body-sm font-semibold text-on-accent transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'
const btnSecondaryCls =
  'inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-elevated px-3 text-body-sm font-medium text-text transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'

function fmtTime(sec: number): string {
  const safe = Math.max(0, Math.floor(sec))
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`
}

export interface LiveDirectorDirectionStepProps {
  workspace: LiveDirectorWorkspaceSnapshot | null
  plan: LiveDirectorProjectPlan
  hasMusicPlan: boolean
  providerReady: boolean
  busy: string | null
  extraNotes: string
  selectedScene: { layer: 'A' | 'B'; id: string } | null
  inspectedA: LiveDirectorLayerAScene | null
  inspectedB: LiveDirectorLayerBScene | null
  refineText: string
  onChangeExtraNotes: (val: string) => void
  onSelectScene: (pick: { layer: 'A' | 'B'; id: string }) => void
  onChangeRefineText: (val: string) => void
  onGenerateDirection: () => void
  onRefineScene: () => void
  onUpdatePlanLocal: (next: LiveDirectorProjectPlan) => void
  onPersistPlan: (next: LiveDirectorProjectPlan, okMsg?: string) => void
  onSaveNeuralFromRefine?: (text: string) => void
  onGoToFlow: () => void
}

/**
 * Etapa 3 — Mesa de Direção Multicâmera (Camadas A + B):
 * Barra limpa de travas físicas e drawers recolhíveis (Mesa de Câmeras, Folha LTX, Notas) →
 * Timeline de 2 camadas em destaque → Inspetor split-pane com abas de prompt (Frame Flow | Vídeo LTX-2.3).
 */
export function LiveDirectorDirectionStep({
  workspace,
  plan,
  hasMusicPlan,
  providerReady,
  busy,
  extraNotes,
  selectedScene,
  inspectedA,
  inspectedB,
  refineText,
  onChangeExtraNotes,
  onSelectScene,
  onChangeRefineText,
  onGenerateDirection,
  onRefineScene,
  onUpdatePlanLocal,
  onPersistPlan,
  onSaveNeuralFromRefine,
  onGoToFlow,
}: LiveDirectorDirectionStepProps) {
  const [openDrawer, setOpenDrawer] = useState<'cameras' | 'ltx' | 'notes' | null>(null)
  const [promptTab, setPromptTab] = useState<'frame' | 'video'>('frame')

  const direction = plan.direction
  const stagePrompt = plan.references.find((r) => r.role === 'stage')?.prompt ?? ''
  const resolvedRig = plan.concept ? resolveLiveDirectorPerformanceRig(plan.concept, stagePrompt) : null
  const staleRefsWarning = Boolean(
    direction?.validation.warnings.some((w) => w.includes('ID inexistente')),
  )
  const continuityWarnings = (direction?.validation.warnings ?? []).filter(
    (w) => !w.includes('ID inexistente'),
  )
  const flowBCount = (direction?.layerB ?? []).filter((s) => s.engine === 'atlas_flow').length
  const beatBCount = (direction?.layerB ?? []).length - flowBCount

  const updateSheetField = (key: keyof LiveDirectorLtxReferenceSheet, value: string) => {
    if (!direction?.ltxReferenceSheet) return
    onUpdatePlanLocal({
      ...plan,
      direction: {
        ...direction,
        ltxReferenceSheet: {
          ...direction.ltxReferenceSheet,
          [key]: value,
        },
      },
    })
  }

  const applySheetToAllScenes = () => {
    if (!direction?.ltxReferenceSheet) return
    const currentSheet = direction.ltxReferenceSheet
    const hasBandFlag = Boolean(
      workspace?.artistCast?.formationType === 'band' ||
        workspace?.artistCast?.bandSheetPath ||
        (workspace?.artistCast?.bandMembers.length ?? 0) > 0 ||
        plan.references.some((r) => r.role === 'band'),
    )
    const nextA = direction.layerA.map((s) => ({
      ...s,
      videoPrompt: assembleLiveDirectorLtxPrompt(currentSheet, s.videoPrompt, {
        requiresLipSync: s.requiresLipSync,
        hasBand: hasBandFlag,
      }).slice(0, 4200),
    }))
    const nextB = direction.layerB.map((s) => ({
      ...s,
      videoPrompt: assembleLiveDirectorLtxPrompt(currentSheet, s.videoPrompt, {
        requiresLipSync: false,
        hasBand: hasBandFlag,
      }).slice(0, 4200),
    }))
    onPersistPlan(
      {
        ...plan,
        direction: {
          ...direction,
          ltxReferenceSheet: currentSheet,
          layerA: nextA,
          layerB: nextB,
        },
      },
      'Prompts de vídeo higienizados para LTX-2.3 IA2V (frame único contínuo, sem blocos de colagem).',
    )
  }

  const toggleDrawer = (id: 'cameras' | 'ltx' | 'notes') =>
    setOpenDrawer((curr) => (curr === id ? null : id))

  return (
    <section className="min-w-0 space-y-5">
      {/* Alerta limpo se o roteiro ainda apontar para um Palco com Todos antigo */}
      {staleRefsWarning && (
        <AttentionLine
          tone="caution"
          action="Regerar com novo Palco com Todos"
          onAction={onGenerateDirection}
        >
          Esta direção foi gerada antes das referências e do <strong>Palco com Todos</strong> atuais. Regere para ancorar todos os cortes na banda oficial e nas câmeras fixas.
        </AttentionLine>
      )}

      {/* Cabeçalho compacto de Direção + Travas Físicas + Drawers técnicos recolhíveis */}
      <div className="min-w-0 rounded-2xl bg-card p-5 shadow-card space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 basis-64">
            <h2 className="text-body-lg font-semibold text-text">
              Direção multicâmera em duas camadas
            </h2>
            {direction ? (
              <p className="mt-1 text-body-sm text-muted">
                {direction.showArcSummary}
              </p>
            ) : (
              <p className="mt-1 text-body-sm text-muted">
                Planeja em 1 turno toda a <strong>Camada A (100% LipSync · câmeras fixas)</strong> e a{' '}
                <strong>Camada B (Flow Vídeo + RunPod Áudio 2)</strong> no formato LTX-2.3.
              </p>
            )}
            {(() => {
              const approvedImgs = plan.references.filter((r) => Boolean(r.filePath))
              const hasStageImg = approvedImgs.some((r) => r.role === 'stage')
              return (
                <p className="mt-1.5 text-xs text-muted-2">
                  IA enxerga via visão:{' '}
                  <strong className="text-text">
                    {approvedImgs.length > 0
                      ? `${approvedImgs.length} imagem(ns) aprovada(s)${hasStageImg ? ' (incluindo Palco com Todos)' : ''}`
                      : 'fichas oficiais do elenco'}
                  </strong>{' '}
                  · ficha completa · letra e cortes · travas físicas.
                  {!hasStageImg && (
                    <span className="ml-1 text-caution">
                      (Dica: aprove o “Palco com Todos” antes para a IA ver as posições exatas do palco.)
                    </span>
                  )}
                </p>
              )
            })()}
            {direction && (
              <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted tabular-nums">
                <span>
                  <strong className="text-track-video">{direction.validation.layerACount}</strong> cortes Camada A ({direction.validation.layerACoveragePct}%)
                </span>
                <span aria-hidden="true" className="text-border-strong">·</span>
                <span>
                  <strong className="text-accent">{flowBCount}</strong> B-rolls Flow Vídeo
                </span>
                <span aria-hidden="true" className="text-border-strong">·</span>
                <span>
                  <strong className="text-track-audio">{beatBCount}</strong> B-rolls RunPod Áudio 2
                </span>
                {direction.cameraRig && direction.cameraRig.length > 0 && (
                  <>
                    <span aria-hidden="true" className="text-border-strong">·</span>
                    <span>
                      <strong className="text-text">{direction.cameraRig.length}</strong> câmeras fixas
                    </span>
                  </>
                )}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={direction ? btnSecondaryCls : btnPrimaryCls}
              disabled={Boolean(busy) || !hasMusicPlan || !plan.concept || !providerReady}
              onClick={onGenerateDirection}
            >
              {busy === 'direction' ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Clapperboard className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{direction ? 'Regerar direção' : 'Gerar direção em 2 camadas'}</span>
            </button>
            {direction && (
              <button type="button" className={btnPrimaryCls} onClick={onGoToFlow}>
                <span>Gerar imagens no Flow</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* Barra única de travas físicas + botões discretos dos painéis técnicos */}
        <div className="flex flex-wrap items-end justify-between gap-3 border-t border-border-soft pt-4">
          {plan.concept && resolvedRig ? (
            <div className="grid min-w-0 flex-1 gap-2.5 sm:grid-cols-2 lg:max-w-2xl">
              <label className="min-w-0 text-xs text-muted">
                Microfone travado
                <select
                  aria-label="Microfone travado na direção"
                  className={`${fieldCls} mt-1`}
                  value={resolvedRig.micRig}
                  disabled={Boolean(busy) || resolvedRig.singerInstrument !== 'none'}
                  onChange={(e) => {
                    const nextRig = e.target.value as LiveDirectorMicRig
                    onPersistPlan(
                      {
                        ...plan,
                        concept: {
                          ...plan.concept!,
                          micRig: nextRig,
                          singerInstrument: resolvedRig.singerInstrument,
                        },
                      },
                      'Trava de microfone atualizada — clique em Regerar direção para aplicar.',
                    )
                  }}
                >
                  {Object.entries(LIVE_DIRECTOR_MIC_RIG_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label className="min-w-0 text-xs text-muted">
                Instrumento do cantor
                <select
                  aria-label="Instrumento travado na direção"
                  className={`${fieldCls} mt-1`}
                  value={resolvedRig.singerInstrument}
                  disabled={Boolean(busy)}
                  onChange={(e) => {
                    const nextInst = e.target.value as LiveDirectorSingerInstrument
                    const nextRig: LiveDirectorMicRig =
                      nextInst !== 'none' ? 'stand_fixed' : resolvedRig.micRig
                    onPersistPlan(
                      {
                        ...plan,
                        concept: {
                          ...plan.concept!,
                          singerInstrument: nextInst,
                          micRig: nextRig,
                        },
                      },
                      'Trava de instrumento atualizada — clique em Regerar direção para aplicar.',
                    )
                  }}
                >
                  {Object.entries(LIVE_DIRECTOR_SINGER_INSTRUMENT_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : (
            <p className="text-xs text-muted">Defina o conceito na Etapa 2 para liberar a direção.</p>
          )}

          {/* Abas técnicas recolhíveis — mantêm a tela limpa até você precisar delas */}
          <div className="flex flex-wrap items-center gap-1.5">
            {direction?.cameraRig && direction.cameraRig.length > 0 && (
              <button
                type="button"
                aria-expanded={openDrawer === 'cameras'}
                onClick={() => toggleDrawer('cameras')}
                className={`${btnSecondaryCls} ${openDrawer === 'cameras' ? 'ring-1 ring-accent text-text' : ''}`}
              >
                <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Câmeras ({direction.cameraRig.length})</span>
              </button>
            )}
            {direction?.ltxReferenceSheet && (
              <button
                type="button"
                aria-expanded={openDrawer === 'ltx'}
                onClick={() => toggleDrawer('ltx')}
                className={`${btnSecondaryCls} ${openDrawer === 'ltx' ? 'ring-1 ring-accent text-text' : ''}`}
              >
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Folha LTX</span>
              </button>
            )}
            <button
              type="button"
              aria-expanded={openDrawer === 'notes'}
              onClick={() => toggleDrawer('notes')}
              className={`${btnSecondaryCls} ${openDrawer === 'notes' ? 'ring-1 ring-accent text-text' : ''}`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Nota extra</span>
            </button>
          </div>
        </div>

        {/* Drawer 1: Mesa de Câmeras Fixas */}
        {openDrawer === 'cameras' && direction?.cameraRig && (
          <div className="space-y-3 border-t border-border-soft pt-4">
            {direction.stageBlockingSummary && (
              <p className="text-xs text-muted">
                <strong className="text-text">Mapa fixo do palco:</strong> {direction.stageBlockingSummary}
              </p>
            )}
            <div className="grid min-w-0 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {direction.cameraRig.map((cam) => (
                <div key={cam.id} className="min-w-0 rounded-xl bg-bg p-3">
                  <p className="text-xs font-semibold text-accent">
                    {cam.id} · <span className="text-text">{cam.name}</span>
                  </p>
                  <p className="mt-1 text-xs text-muted">{cam.angleAndBackground}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Drawer 2: Folha de Referência LTX-2.3 (Parte 1 fixa + linha de áudio) */}
        {openDrawer === 'ltx' && direction?.ltxReferenceSheet && (
          <div className="space-y-3 border-t border-border-soft pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted">
                Notas internas de continuidade visual do show (o ComfyUI LTX-2.3 HQ-A recebe apenas prompts de frame único contínuo, sem colagem de 3 painéis).
              </p>
              <button
                type="button"
                className={btnSecondaryCls}
                disabled={Boolean(busy)}
                onClick={applySheetToAllScenes}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Limpar e padronizar prompts (0 tokens)</span>
              </button>
            </div>
            <div className="grid min-w-0 gap-2.5 sm:grid-cols-2">
              <label className="min-w-0 text-xs text-muted">
                Left (Character - Lead Singer)
                <textarea
                  rows={2}
                  className={`${fieldCls} mt-1 text-xs`}
                  value={direction.ltxReferenceSheet.leftSinger}
                  onChange={(e) => updateSheetField('leftSinger', e.target.value)}
                />
              </label>
              <label className="min-w-0 text-xs text-muted">
                Top Right (Band)
                <textarea
                  rows={2}
                  className={`${fieldCls} mt-1 text-xs`}
                  value={direction.ltxReferenceSheet.topRightBand}
                  onChange={(e) => updateSheetField('topRightBand', e.target.value)}
                />
              </label>
              <label className="min-w-0 text-xs text-muted">
                Bottom Right (Setting - Stage)
                <textarea
                  rows={2}
                  className={`${fieldCls} mt-1 text-xs`}
                  value={direction.ltxReferenceSheet.bottomRightStage}
                  onChange={(e) => updateSheetField('bottomRightStage', e.target.value)}
                />
              </label>
              <label className="min-w-0 text-xs text-muted">
                Linha de áudio final (the audio is the song: …)
                <textarea
                  rows={2}
                  className={`${fieldCls} mt-1 text-xs`}
                  value={direction.ltxReferenceSheet.audioLine}
                  onChange={(e) => updateSheetField('audioLine', e.target.value)}
                />
              </label>
            </div>
          </div>
        )}

        {/* Drawer 3: Nota extra opcional antes de regerar */}
        {openDrawer === 'notes' && (
          <div className="border-t border-border-soft pt-4">
            <label className="block text-xs text-muted">
              Nota extra para o Diretor IA (usada ao gerar/regerar)
              <input
                type="text"
                className={`${fieldCls} mt-1`}
                value={extraNotes}
                disabled={Boolean(busy)}
                onChange={(e) => onChangeExtraNotes(e.target.value)}
                placeholder="Ex.: dar destaque à banda no refrão final; fã fazendo coração na ponte…"
              />
            </label>
          </div>
        )}

        {/* Avisos de continuidade (se houver) */}
        {continuityWarnings.length > 0 && (
          <ul className="space-y-1 border-t border-border-soft pt-3 text-xs text-caution">
            {continuityWarnings.slice(0, 4).map((w, i) => (
              <li key={i}>• {w}</li>
            ))}
            {continuityWarnings.length > 4 && (
              <li>• … e mais {continuityWarnings.length - 4} aviso(s) de continuidade</li>
            )}
          </ul>
        )}
      </div>

      {/* Timeline sincronizada de 2 camadas */}
      {direction && (
        <>
          <TwoLayerTimeline
            durationSec={plan.durationSec}
            layerA={direction.layerA}
            layerB={direction.layerB}
            selected={selectedScene}
            onSelect={onSelectScene}
          />

          {/* Inspetor limpo da cena selecionada: Esquerda = controle & continuidade | Direita = prompt em abas */}
          {(inspectedA || inspectedB) && (
            <div className="min-w-0 rounded-2xl bg-card p-5 shadow-card">
              <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,0.88fr)_minmax(0,1.22fr)]">
                {/* Coluna esquerda: cabeçalho da cena + metadados + ajuste cirúrgico */}
                <div className="flex min-w-0 flex-col justify-between gap-4">
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-accent">
                          {inspectedA
                            ? `Camada A · Corte #${inspectedA.cutNumber}${inspectedA.cameraId ? ` · ${inspectedA.cameraId}` : ''} · ${inspectedA.requiresLipSync ? '100% LipSync' : 'Instrumental'}`
                            : `Camada B · B#${inspectedB!.index} · ${inspectedB!.engine === 'atlas_flow' ? 'Atlas Flow Vídeo' : 'RunPod Áudio 2'}`}
                        </p>
                        <h3 className="mt-0.5 text-title font-semibold text-text">
                          {inspectedA ? inspectedA.section : inspectedB!.title}
                        </h3>
                        <p className="text-xs text-muted tabular-nums">
                          {fmtTime(inspectedA ? inspectedA.startSec : inspectedB!.startSec)}–
                          {fmtTime(inspectedA ? inspectedA.endSec : inspectedB!.endSec)} (
                          {(inspectedA ? inspectedA.durationSec : inspectedB!.durationSec).toFixed(1)}s)
                        </p>
                      </div>
                      <button
                        type="button"
                        className={btnSecondaryCls}
                        disabled={
                          Boolean(busy) ||
                          !(inspectedA?.approved || inspectedB?.approved) &&
                            !(inspectedA?.frameImagePath || inspectedB?.frameImagePath)
                        }
                        title={
                          !(inspectedA?.frameImagePath || inspectedB?.frameImagePath)
                            ? 'Gere e aprove o frame desta cena na Etapa 4 (Estúdio Flow) primeiro'
                            : 'Alternar aprovação deste frame'
                        }
                        onClick={() => {
                          if (inspectedA) {
                            if (!inspectedA.approved && !inspectedA.frameImagePath) return
                            const nextA = direction.layerA.map((s) =>
                              s.id === inspectedA.id
                                ? {
                                    ...s,
                                    approved: !s.approved,
                                    frameStatus: !s.approved ? ('approved' as const) : ('pending' as const),
                                  }
                                : s,
                            )
                            onPersistPlan({ ...plan, direction: { ...direction, layerA: nextA } })
                          } else if (inspectedB) {
                            if (!inspectedB.approved && !inspectedB.frameImagePath) return
                            const nextB = direction.layerB.map((s) =>
                              s.id === inspectedB.id
                                ? {
                                    ...s,
                                    approved: !s.approved,
                                    frameStatus: !s.approved ? ('approved' as const) : ('pending' as const),
                                  }
                                : s,
                            )
                            onPersistPlan({ ...plan, direction: { ...direction, layerB: nextB } })
                          }
                        }}
                      >
                        <Check
                          className={`h-3.5 w-3.5 ${inspectedA?.approved || inspectedB?.approved ? 'text-success' : 'text-muted'}`}
                          aria-hidden="true"
                        />
                        <span>{inspectedA?.approved || inspectedB?.approved ? 'Aprovada' : 'Aprovar'}</span>
                      </button>
                    </div>

                    {/* Seletor de Motor + Tipo (apenas na Camada B) */}
                    {inspectedB && (
                      <div className="grid min-w-0 grid-cols-1 gap-2 pt-1 sm:grid-cols-2">
                        <label className="min-w-0 text-xs text-muted">
                          Motor de vídeo
                          <select
                            aria-label="Motor de vídeo da cena Camada B"
                            className={`${fieldCls} mt-1 text-xs`}
                            value={inspectedB.engine}
                            onChange={(e) => {
                              const nextEngine = e.target.value as LiveDirectorBrollEngine
                              const nextB = direction.layerB.map((s) =>
                                s.id === inspectedB.id
                                  ? {
                                      ...s,
                                      engine: nextEngine,
                                      audioSource:
                                        nextEngine === 'comfy_music_broll'
                                          ? ('instrumental_no_vocals' as const)
                                          : ('none' as const),
                                    }
                                  : s,
                              )
                              onPersistPlan({ ...plan, direction: { ...direction, layerB: nextB } })
                            }}
                          >
                            <option value="atlas_flow">Atlas Flow Vídeo (Veo 3)</option>
                            <option value="comfy_music_broll">RunPod (Áudio 2 sem vocal)</option>
                          </select>
                        </label>
                        <label className="min-w-0 text-xs text-muted">
                          Tipo de B-roll
                          <select
                            aria-label="Tipo de B-roll"
                            className={`${fieldCls} mt-1 text-xs`}
                            value={inspectedB.kind}
                            onChange={(e) => {
                              const nextKind = e.target.value as LiveDirectorBrollKind
                              const nextB = direction.layerB.map((s) =>
                                s.id === inspectedB.id
                                  ? {
                                      ...s,
                                      kind: nextKind,
                                      title:
                                        s.title.trim().toLowerCase() === 'plateia cantando' &&
                                        !s.actionDescription
                                          ? LIVE_DIRECTOR_BROLL_LABELS[nextKind]
                                          : s.title,
                                    }
                                  : s,
                              )
                              onPersistPlan({ ...plan, direction: { ...direction, layerB: nextB } })
                            }}
                          >
                            {Object.entries(LIVE_DIRECTOR_BROLL_LABELS).map(([k, v]) => (
                              <option key={k} value={k}>
                                {v}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    )}

                    {/* Lista técnica limpa sem caixas aninhadas */}
                    <dl className="divide-y divide-border-soft border-y border-border-soft text-xs">
                      <div className="py-2">
                        <dt className="text-muted">Posição no palco</dt>
                        <dd className="mt-0.5 break-words text-text">
                          {inspectedA ? inspectedA.stageState : inspectedB!.stageStateSync}
                        </dd>
                      </div>
                      <div className="py-2">
                        <dt className="text-muted">Iluminação</dt>
                        <dd className="mt-0.5 break-words text-text">
                          {inspectedA ? inspectedA.lightingCue : inspectedB!.lightingCueSync}
                        </dd>
                      </div>
                      <div className="py-2">
                        <dt className="text-muted">Câmera / Movimento</dt>
                        <dd className="mt-0.5 break-words text-text">
                          {inspectedA
                            ? `${inspectedA.framing} · ${inspectedA.cameraMotion}`
                            : inspectedB!.cameraMotion}
                        </dd>
                      </div>
                    </dl>
                  </div>

                  {/* Ajuste cirúrgico só desta cena + atalho para ensinar ao Atlas Neural */}
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      className={`${fieldCls} min-w-0 flex-1 basis-44`}
                      value={refineText}
                      disabled={Boolean(busy)}
                      onChange={(e) => onChangeRefineText(e.target.value)}
                      placeholder="Ajustar só esta cena com IA (ex.: aproximar no rosto)…"
                    />
                    <button
                      type="button"
                      className={btnSecondaryCls}
                      disabled={Boolean(busy) || !refineText.trim() || !providerReady}
                      onClick={onRefineScene}
                    >
                      {busy === 'refine' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>Ajustar</span>
                    </button>
                    {onSaveNeuralFromRefine && (
                      <button
                        type="button"
                        className={btnSecondaryCls}
                        disabled={Boolean(busy)}
                        title="Salvar este ajuste como regra permanente no Atlas Neural"
                        onClick={() => onSaveNeuralFromRefine(refineText.trim())}
                      >
                        <BrainCircuit className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                        <span>+ Neural</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Coluna direita: Editor de prompt em abas (largura total legível) */}
                <div className="flex min-w-0 flex-col">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5">
                    <div className="inline-flex max-w-full flex-wrap rounded-lg bg-bg p-0.5">
                      <button
                        type="button"
                        onClick={() => setPromptTab('frame')}
                        className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                          promptTab === 'frame'
                            ? 'bg-elevated text-text'
                            : 'text-muted hover:text-text'
                        }`}
                      >
                        Frame inicial (Atlas Flow)
                      </button>
                      <button
                        type="button"
                        onClick={() => setPromptTab('video')}
                        className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                          promptTab === 'video'
                            ? 'bg-elevated text-text'
                            : 'text-muted hover:text-text'
                        }`}
                      >
                        Vídeo LTX-2.3 (2 partes)
                      </button>
                    </div>
                    <span className="text-xs text-muted-2">Salva ao sair do campo</span>
                  </div>

                  {promptTab === 'frame' ? (
                    <textarea
                      rows={11}
                      aria-label="Prompt do frame (Atlas Flow)"
                      className={`${fieldCls} flex-1 leading-relaxed`}
                      value={inspectedA ? inspectedA.imagePrompt : inspectedB!.imagePrompt}
                      onChange={(e) => {
                        const val = e.target.value
                        if (inspectedA) {
                          const nextA = direction.layerA.map((s) =>
                            s.id === inspectedA.id ? { ...s, imagePrompt: val } : s,
                          )
                          onUpdatePlanLocal({ ...plan, direction: { ...direction, layerA: nextA } })
                        } else if (inspectedB) {
                          const nextB = direction.layerB.map((s) =>
                            s.id === inspectedB.id ? { ...s, imagePrompt: val } : s,
                          )
                          onUpdatePlanLocal({ ...plan, direction: { ...direction, layerB: nextB } })
                        }
                      }}
                      onBlur={() => onPersistPlan(plan)}
                    />
                  ) : (
                    <textarea
                      rows={11}
                      aria-label="Prompt de vídeo LTX-2.3"
                      className={`${fieldCls} flex-1 leading-relaxed`}
                      value={inspectedA ? inspectedA.videoPrompt : inspectedB!.videoPrompt}
                      onChange={(e) => {
                        const val = e.target.value
                        if (inspectedA) {
                          const nextA = direction.layerA.map((s) =>
                            s.id === inspectedA.id ? { ...s, videoPrompt: val } : s,
                          )
                          onUpdatePlanLocal({ ...plan, direction: { ...direction, layerA: nextA } })
                        } else if (inspectedB) {
                          const nextB = direction.layerB.map((s) =>
                            s.id === inspectedB.id ? { ...s, videoPrompt: val } : s,
                          )
                          onUpdatePlanLocal({ ...plan, direction: { ...direction, layerB: nextB } })
                        }
                      }}
                      onBlur={() => onPersistPlan(plan)}
                    />
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  )
}
