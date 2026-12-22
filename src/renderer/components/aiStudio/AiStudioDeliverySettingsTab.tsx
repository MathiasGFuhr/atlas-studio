import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Activity,
  Brain,
  CheckCircle2,
  Download,
  ExternalLink,
  Film,
  Loader2,
  RefreshCw,
  Settings2,
  ShieldAlert,
  Trash2,
  XCircle,
} from 'lucide-react'
import type {
  AiStudioIpcProvidersHealth,
  AiStudioIpcWorkspaceSnapshot,
} from '@shared/aiStudio/ipcTypes'
import { DEFAULT_AI_STUDIO_IMAGE_MODEL } from '@shared/aiStudio/flowImageModels'
import { formatFlowModalityCostLabel } from '@shared/aiStudio/flowAccountCapabilities'
import { getAtlasApi } from '../../lib/api'
import { useFlowAccountCapabilities } from '../../lib/flowAccountCapabilitiesStore'
import { FlowAccountCapabilitiesPanel } from './FlowAccountCapabilitiesPanel'
import { InternalProcessMonitorList } from '../InternalProcessMonitor'

export function AiStudioDeliverySettingsTab({
  snapshot,
  onSnapshotChange,
  onNotify,
}: {
  snapshot: AiStudioIpcWorkspaceSnapshot
  onSnapshotChange: (next: AiStudioIpcWorkspaceSnapshot) => void
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
}) {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const [health, setHealth] = useState<AiStudioIpcProvidersHealth | null>(null)
  const [checkingHealth, setCheckingHealth] = useState(false)
  const [assembling, setAssembling] = useState(false)
  const [exporting, setExporting] = useState<'preview' | 'final' | null>(null)
  const [lastExportPath, setLastExportPath] = useState<string | null>(null)
  const [windowStart, setWindowStart] = useState('7.46')
  const [windowEnd, setWindowEnd] = useState('43.84')

  const resolvePreset = (raw?: string | null): 'ltx-2.3-hq-a' | 'ltx-2.3-hq-b' | 'ltx-2.3-hq-c' | 'ltx-2.3' => {
    const norm = (raw ?? '').trim().toLowerCase()
    if (norm === 'ltx-2.3' || norm === 'ltx-2.3-original' || norm === 'original') return 'ltx-2.3'
    if (norm === 'ltx-2.3-hq-b' || norm === 'hq-b') return 'ltx-2.3-hq-b'
    if (norm === 'ltx-2.3-hq-c' || norm === 'hq-c') return 'ltx-2.3-hq-c'
    return 'ltx-2.3-hq-a'
  }
  const [ltxPreset, setLtxPreset] = useState<'ltx-2.3-hq-a' | 'ltx-2.3-hq-b' | 'ltx-2.3-hq-c' | 'ltx-2.3'>(
    resolvePreset(snapshot.run.lipsyncWorkflowPreset),
  )
  const [imageModel, setImageModel] = useState(snapshot.run.imageModel || DEFAULT_AI_STUDIO_IMAGE_MODEL)
  const [brollModel, setBrollModel] = useState(snapshot.run.brollModel || '')

  const {
    capabilities: accountCaps,
    loading: loadingAccountCaps,
    refreshingInBackground: refreshingAccountBg,
    imageModelsResponse: flowImageModels,
    refresh: refreshFlowAccount,
  } = useFlowAccountCapabilities({
    selectedImageModelId: snapshot.run.imageModel || DEFAULT_AI_STUDIO_IMAGE_MODEL,
  })
  const isImageGenActive =
    snapshot.referenceBatch?.status === 'running' ||
    snapshot.asyncJobs.some(
      (j) =>
        j.toolName === 'flow_generate_image' &&
        (j.status === 'queued' ||
          j.status === 'running' ||
          j.status === 'awaiting_provider' ||
          j.status === 'downloading' ||
          j.status === 'reconciling'),
    )

  useEffect(() => {
    setLtxPreset(resolvePreset(snapshot.run.lipsyncWorkflowPreset))
  }, [snapshot.run.lipsyncWorkflowPreset])

  useEffect(() => {
    setImageModel(snapshot.run.imageModel || DEFAULT_AI_STUDIO_IMAGE_MODEL)
  }, [snapshot.run.imageModel])

  useEffect(() => {
    setBrollModel(snapshot.run.brollModel || '')
  }, [snapshot.run.brollModel])

  async function refreshHealth(forceFlowRefresh = false) {
    setCheckingHealth(true)
    try {
      // Execução sequencial controlada: se solicitado refresh explícito, atualiza Flow primeiro e depois saúde geral sem corrida paralela
      if (forceFlowRefresh) {
        await refreshFlowAccount({
          trigger: 'manual_refresh',
          forceRefresh: true,
          allowStaleWhileRevalidate: false,
        })
      }
      const h = await api.aiStudio.checkProvidersHealth()
      setHealth(h)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setCheckingHealth(false)
    }
  }

  useEffect(() => {
    void refreshHealth(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function handleAssemble(isolatedRevision: boolean) {
    setAssembling(true)
    try {
      const res = await api.aiStudio.assembleNativeTimeline({
        runId: snapshot.run.id,
        isolatedRevision,
        windowStartSec: isolatedRevision ? Number(windowStart) || 0 : undefined,
        windowEndSec: isolatedRevision ? Number(windowEnd) || undefined : undefined,
      })
      onSnapshotChange(res.snapshot)
      onNotify(
        `Timeline montada no Editor nativo (v${res.timelineVersion} · ${res.realClipsCount} clipe(s) reais, ${res.placeholderClipsCount} placeholder(s)).`,
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setAssembling(false)
    }
  }

  async function handleExport(kind: 'preview_experimental' | 'final_approved') {
    setExporting(kind === 'preview_experimental' ? 'preview' : 'final')
    try {
      const res = await api.aiStudio.exportLocalPreview({
        runId: snapshot.run.id,
        exportKind: kind,
        windowStartSec: Number(windowStart) || 0,
        windowEndSec: Number(windowEnd) || undefined,
      })
      setLastExportPath(res.outputPath)
      onNotify(`Vídeo renderizado com sucesso em ${res.relativePath}`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setExporting(null)
    }
  }

  async function handleSaveSettings() {
    try {
      const next = await api.aiStudio.updateRunSettings({
        runId: snapshot.run.id,
        lipsyncWorkflowPreset: ltxPreset,
        imageModel,
        brollModel,
      })
      onSnapshotChange(next)
      onNotify('Configurações da execução salvas (sem alterar presets do modo manual).')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  async function handleReviewMemory(memoryId: string, decision: 'confirmed' | 'dismissed' | 'deleted') {
    try {
      const next = await api.aiStudio.reviewMemory({
        runId: snapshot.run.id,
        memoryId,
        decision,
      })
      onSnapshotChange(next)
      onNotify(`Memória atualizada (${decision}).`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Edição & Entrega */}
      <section className="rounded-2xl border border-white/10 bg-[#0b1216] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-white">
              <Film className="h-4 w-4 text-emerald-400" />
              Editor Nativo & Exportação
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Áudio master WAV original travado e vídeo/B-roll mutados. Preview local separado da entrega
              final aprovada.
            </p>
          </div>

          {snapshot.editorProject ? (
            <button
              type="button"
              onClick={() => navigate(`/editor/${snapshot.editorProject!.id}`)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Abrir no Editor nativo
            </button>
          ) : null}
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded-xl border border-white/10 bg-black/30 p-4">
            <div className="text-xs font-semibold text-white">Janela de montagem / preview (segundos)</div>
            <div className="mt-2 flex items-center gap-2">
              <input
                value={windowStart}
                onChange={(e) => setWindowStart(e.target.value)}
                className="w-24 rounded-lg border border-white/10 bg-black px-2.5 py-1.5 text-xs text-white"
              />
              <span className="text-xs text-slate-500">até</span>
              <input
                value={windowEnd}
                onChange={(e) => setWindowEnd(e.target.value)}
                className="w-24 rounded-lg border border-white/10 bg-black px-2.5 py-1.5 text-xs text-white"
              />
              <button
                type="button"
                disabled={assembling}
                onClick={() => void handleAssemble(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
              >
                {assembling ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                Montar revisão isolada
              </button>
            </div>
            {snapshot.editorProject ? (
              <div className="mt-3 text-xs text-slate-400">
                Editor ativo: <strong className="text-slate-200">{snapshot.editorProject.name}</strong> · v
                {snapshot.editorProject.version} · {snapshot.editorProject.clipCount} clipes ·{' '}
                {snapshot.editorProject.trackCount} faixas
              </div>
            ) : null}
          </div>

          <div className="rounded-xl border border-white/10 bg-black/30 p-4">
            <div className="text-xs font-semibold text-white">Exportação MP4 Local</div>
            <div className="mt-2.5 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={exporting !== null}
                onClick={() => void handleExport('preview_experimental')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500/20 px-3.5 py-2 text-xs font-semibold text-sky-200 hover:bg-sky-500/30 disabled:opacity-50"
              >
                {exporting === 'preview' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                Exportar preview local
              </button>
              <button
                type="button"
                disabled={exporting !== null}
                onClick={() => void handleExport('final_approved')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
              >
                {exporting === 'final' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                Exportar final aprovado
              </button>
            </div>
            <p className="mt-2 text-[11px] text-slate-400">
              <ShieldAlert className="mr-1 inline h-3 w-3 text-amber-400" />
              A exportação final é bloqueada enquanto houver placeholders ou referências apenas aceitas em
              modo piloto.
            </p>
            {lastExportPath ? (
              <button
                type="button"
                onClick={() => void api.system.openPath(lastExportPath)}
                className="mt-2 inline-flex items-center gap-1 text-xs text-emerald-400 hover:underline"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Abrir último MP4 exportado
              </button>
            ) : null}
          </div>
        </div>
      </section>

      {/* Perfil Dinâmico da Conta Google Flow (Modelos, Custos e Benefícios Reais) */}
      <FlowAccountCapabilitiesPanel
        capabilities={accountCaps}
        loading={loadingAccountCaps}
        refreshingInBackground={refreshingAccountBg}
        onRefresh={() =>
          void refreshFlowAccount({
            trigger: 'manual_refresh',
            forceRefresh: true,
            allowStaleWhileRevalidate: false,
          })
        }
      />

      {/* Saúde dos Provedores & Configurações por Execução */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-white/10 bg-[#0b1216] p-5">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
              <Activity className="h-4 w-4 text-emerald-400" />
              Saúde dos Provedores (Somente Leitura)
            </h2>
            <button
              type="button"
              onClick={() => void refreshHealth(true)}
              disabled={checkingHealth}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-slate-300 hover:bg-white/10"
            >
              <RefreshCw className={`h-3 w-3 ${checkingHealth ? 'animate-spin' : ''}`} />
              Diagnosticar
            </button>
          </div>

          {health ? (
            <div className="mt-3 space-y-2.5 text-xs">
              <div className="rounded-xl border border-white/10 bg-black/30 p-3">
                <div className="flex items-center justify-between">
                  <strong className="text-white">Google Flow / FlowPilot</strong>
                  <span className={health.flowPilot.healthy ? 'text-emerald-400' : 'text-amber-300'}>
                    {health.flowPilot.healthy ? 'Online' : 'Offline / Iniciando sob demanda'}
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-slate-400">
                  Compat: {health.flowPilot.compatRevision || 'padrão'} · Saldo:{' '}
                  {health.flowPilot.flowBalanceCredits ?? '—'} créd · {health.flowPilot.imageModels.length} img /{' '}
                  {health.flowPilot.videoModels.length} vídeo
                </div>
              </div>

              <div className="rounded-xl border border-white/10 bg-black/30 p-3">
                <div className="flex items-center justify-between">
                  <strong className="text-white">ComfyUI / RunPod</strong>
                  <span className={health.runpodComfy.pod || health.runpodComfy.comfyDirectUrlAvailable ? 'text-emerald-400' : 'text-slate-400'}>
                    {health.runpodComfy.pod
                      ? `${health.runpodComfy.pod.name} (${health.runpodComfy.pod.status})`
                      : health.runpodComfy.comfyDirectUrlAvailable
                        ? 'URL direta ativa'
                        : 'Sem pod ativo'}
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-slate-400">
                  Chave RunPod: {health.runpodComfy.runpodApiKeyAvailable ? 'disponível' : 'indisponível'} ·
                  Leases Watchdog: {health.runpodComfy.watchdogLeases.length}
                </div>
                {health.runpodComfy.ltx25VolumePlan ? (
                  <div className="mt-1.5 rounded-lg border border-emerald-500/20 bg-emerald-500/[0.05] px-2.5 py-1.5 text-[11px] text-emerald-200">
                    <div>
                      <strong>LTX-2.3 ({health.runpodComfy.ltx25VolumePlan.volumePlan.dockerImage}):</strong>{' '}
                      {health.runpodComfy.ltx25VolumePlan.volumePlan.modelsCount} modelos públicos (
                      {health.runpodComfy.ltx25VolumePlan.volumePlan.modelsTotalGib} GiB) · Volume planejado:{' '}
                      {health.runpodComfy.ltx25VolumePlan.volumePlan.recommendedSizeGb} GB (~US${' '}
                      {health.runpodComfy.ltx25VolumePlan.volumePlan.estimatedMonthlyUsdRecommended.toFixed(2)}/mês)
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-400">
                      Network Volumes ativos: {health.runpodComfy.ltx25VolumePlan.existingNetworkVolumes.length} ·
                      Datacenters compatíveis: {health.runpodComfy.ltx25VolumePlan.recommendedDataCenters.slice(0, 3).map((d) => d.id).join(', ') || 'consultar'}
                    </div>
                  </div>
                ) : null}
                {health.runpodComfy.error ? (
                  <div className="mt-1 text-[11px] text-amber-300">{health.runpodComfy.error}</div>
                ) : null}
              </div>

              <div className="rounded-xl border border-white/10 bg-black/30 p-3">
                <div className="flex items-center justify-between">
                  <strong className="text-white">Antigravity MCP</strong>
                  <span className="text-emerald-400">Ativo</span>
                </div>
                <div className="mt-1 text-[11px] text-slate-400">{health.antigravity.note}</div>
              </div>
            </div>
          ) : null}
        </section>

        <section className="rounded-2xl border border-white/10 bg-[#0b1216] p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
            <Settings2 className="h-4 w-4 text-emerald-400" />
            Configurações desta Execução (Isoladas do Modo Manual)
          </h2>
          <div className="mt-3 space-y-3 text-xs">
            <label className="block text-slate-300">
              Perfil Lipsync ComfyUI (por produção — futuras gerações e regenerações)
              <select
                value={ltxPreset}
                onChange={(e) => setLtxPreset(resolvePreset(e.target.value))}
                className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-white"
              >
                <option value="ltx-2.3-hq-a">LTX-2.3 High Quality HQ-A · 1600×896 (Padrão aprovado · ComfyUI 0.44.0 / CUDA 12.8 · 48 GB+ VRAM FP8)</option>
                <option value="ltx-2.3-hq-b">LTX-2.3 HQ-B Cinematic · 1920×1088 (Full HD+ · 48 GB+ VRAM FP8)</option>
                <option value="ltx-2.3-hq-c">LTX-2.3 HQ-C Ultra Cinematic DEV · 1600×896 (Experimental · 30 steps · 48 GB+ VRAM FP8)</option>
                <option value="ltx-2.3">LTX-2.3 Original · 1280×704 (Referência Positiva · LipSync validado)</option>
              </select>
              <span className="mt-1 block text-[10px] text-slate-400">
                Alterar o preset afeta apenas próximas gerações e regenerações desta produção; mídias anteriores permanecem intactas.
              </span>
            </label>
            <label className="block text-slate-300">
              Modelo de Imagem Google Flow
              <select
                value={imageModel}
                disabled={isImageGenActive}
                onChange={(e) => setImageModel(e.target.value)}
                title={
                  isImageGenActive
                    ? 'Bloqueado enquanto há lote ou geração de imagem em andamento.'
                    : 'Selecionar modelo de imagem Google Flow para esta produção'
                }
                className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-white disabled:opacity-50"
              >
                {(
                  flowImageModels?.models ?? [
                    {
                      id: 'Nano Banana Pro',
                      label: 'Nano Banana Pro',
                      estimatedCredits: null,
                      creditsSource: 'unknown' as const,
                      pricingStatus: 'unknown' as const,
                      availableInFlow: false,
                    },
                    {
                      id: 'Nano Banana 2.1',
                      label: 'Nano Banana 2.1',
                      estimatedCredits: null,
                      creditsSource: 'unknown' as const,
                      pricingStatus: 'unknown' as const,
                      availableInFlow: false,
                    },
                  ]
                ).map((m) => (
                  <option
                    key={m.id}
                    value={m.id}
                    disabled={Boolean(flowImageModels?.discoveredLive && !m.availableInFlow)}
                  >
                    {m.label} —{' '}
                    {m.pricingStatus === 'confirmed_free'
                      ? '0 créd./img (gratuito confirmado)'
                      : m.pricingStatus === 'confirmed_paid' && m.estimatedCredits != null
                        ? `${m.estimatedCredits} créd./img (FlowPilot)`
                        : 'Custo desconhecido (verificar FlowPilot)'}
                    {flowImageModels?.discoveredLive && !m.availableInFlow
                      ? ' [Indisponível nesta conta]'
                      : ''}
                  </option>
                ))}
              </select>
              {isImageGenActive ? (
                <span className="mt-1 block text-[11px] text-amber-300">
                  Alteração bloqueada durante lote/geração em andamento.
                </span>
              ) : null}
            </label>
            <label className="block text-slate-300">
              Modelo de Vídeo / B-roll (Google Flow — conforme benefícios da sua conta)
              {accountCaps?.discoveredLive && accountCaps.videoModels.length > 0 ? (
                <select
                  value={brollModel}
                  onChange={(e) => setBrollModel(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-white"
                >
                  <option value="">Selecionar modelo de vídeo disponível na conta...</option>
                  {brollModel &&
                  !accountCaps.videoModels.some(
                    (vm) => vm.id.toLowerCase() === brollModel.toLowerCase(),
                  ) ? (
                    <option value={brollModel} disabled>
                      {brollModel} [Indisponível nesta conta]
                    </option>
                  ) : null}
                  {accountCaps.videoModels.map((vm) => (
                    <option key={vm.id} value={vm.id}>
                      {vm.label} — {formatFlowModalityCostLabel(vm)}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  value={brollModel}
                  onChange={(e) => setBrollModel(e.target.value)}
                  placeholder="Conecte o FlowPilot para listar modelos reais da sua conta"
                  className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-white"
                />
              )}
              <span className="mt-1 block text-[11px] text-slate-400">
                Download padrão: <strong>Original (0 cr. de upscale confirmado)</strong>. Upscale 1080p/4K exige
                autorização explícita na aba Cenas & Jobs e nunca há fallback automático de gratuito para pago.
              </span>
            </label>
            <button
              type="button"
              onClick={() => void handleSaveSettings()}
              className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              Salvar preferências da execução
            </button>
          </div>
        </section>
      </div>

      {/* Memória Pessoal / Artista / Projeto */}
      <section className="rounded-2xl border border-white/10 bg-[#0b1216] p-5">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
          <Brain className="h-4 w-4 text-emerald-400" />
          Memórias Aprendidas — Usuário, Artista e Projeto ({snapshot.memories.length})
        </h2>
        <div className="mt-3 space-y-2 text-xs">
          {snapshot.memories.map((m) => (
            <div
              key={m.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/30 px-3 py-2.5"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] uppercase text-emerald-300">
                    {m.scope}
                  </span>
                  <span className="font-semibold text-white">{m.memoryKey}</span>
                  <span className="text-[11px] text-slate-400">({m.status})</span>
                </div>
                <div className="mt-0.5 truncate text-[11px] text-slate-400">
                  {JSON.stringify(m.memoryValue)}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {m.status !== 'confirmed' ? (
                  <button
                    type="button"
                    onClick={() => void handleReviewMemory(m.id, 'confirmed')}
                    className="inline-flex items-center gap-1 rounded bg-emerald-500/20 px-2 py-1 text-[11px] text-emerald-300 hover:bg-emerald-500/30"
                  >
                    <CheckCircle2 className="h-3 w-3" />
                    Confirmar
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => void handleReviewMemory(m.id, 'dismissed')}
                  className="inline-flex items-center gap-1 rounded bg-white/5 px-2 py-1 text-[11px] text-slate-300 hover:bg-white/10"
                >
                  <XCircle className="h-3 w-3" />
                  Descartar
                </button>
                <button
                  type="button"
                  onClick={() => void handleReviewMemory(m.id, 'deleted')}
                  className="inline-flex items-center gap-1 rounded bg-rose-500/15 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/25"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </div>
          ))}
          {snapshot.memories.length === 0 ? (
            <div className="text-xs text-slate-500">Nenhuma preferência/memória registrada neste escopo.</div>
          ) : null}
        </div>
      </section>
      {/* Monitor em Tempo Real de Processos e Agentes Silenciosos */}
      <section className="rounded-2xl border border-white/10 bg-[#0b1216] p-5">
        <InternalProcessMonitorList compact maxItems={12} />
      </section>
    </div>
  )
}
