import { useEffect, useState } from 'react'
import { Download, FolderOpen } from 'lucide-react'
import {
  commonFlowDownloadChoices,
  resolveFlowDownloadPlan,
  type FlowAssetDownloadQuality,
  type FlowDeclaredPlan,
  type FlowDownloadKind,
  type FlowProjectDownloadOptions,
} from '@shared/flowAssetDownload'
import { Button } from '../Button'
import { Modal } from '../Modal'
import { useToast } from '../Toast'
import { getAtlasApi } from '../../lib/api'
import type { FlowVideoBatch } from '@shared/flowVideo'

const PLAN_KEY = 'atlas.flow.declared-download-plan.v1'
export function readDeclaredPlan(): FlowDeclaredPlan | null {
  try { const value = localStorage.getItem(PLAN_KEY); return ['free', 'plus', 'pro', 'ultra'].includes(value ?? '') ? value as FlowDeclaredPlan : null } catch { return null }
}

export function FlowDownloadDialog({ projectId, assetIds, onClose, approval, onApproved, bulkImage4k = false, remainingImagesOnly = false, onDeclaredPlanChange, onQueued }: {
  projectId: string; assetIds: string[]; onClose: () => void
  bulkImage4k?: boolean
  remainingImagesOnly?: boolean
  onDeclaredPlanChange?: (plan: FlowDeclaredPlan | null) => void
  onQueued?: () => void | Promise<void>
  approval?: { sceneId: string; assetId: string } | null
  onApproved?: (batch: FlowVideoBatch | null) => void
}) {
  const api = getAtlasApi()
  const { push } = useToast()
  const [declaredPlan, setDeclaredPlan] = useState<FlowDeclaredPlan | null>(readDeclaredPlan)
  const [approvedNow, setApprovedNow] = useState(false)
  const awaitingApproval = Boolean(approval && !approvedNow)
  const [options, setOptions] = useState<FlowProjectDownloadOptions | null>(null)
  const [imageQuality, setImageQuality] = useState<FlowAssetDownloadQuality>('saved')
  const [videoQuality, setVideoQuality] = useState<FlowAssetDownloadQuality>('saved')
  const [replaceExisting, setReplaceExisting] = useState(false)
  const [confirmedPaidUpscale, setConfirmedPaidUpscale] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setOptions(null); setError(null)
    void api.flowVideo.getDownloadOptions({ assetIds, declaredPlan }).then((result) => {
      if (cancelled) return
      if (remainingImagesOnly) {
        result = { ...result, items: result.items.filter(item => item.kind === 'image' && item.existingFiles.length === 0 && item.approvalStatus !== 'rejected') }
      }
      if (!result.items.length) throw new Error(remainingImagesOnly ? 'Nenhuma imagem restante disponível. Os arquivos que já estão na pasta foram preservados.' : 'Não há mídias disponíveis para download.')
      setOptions(result)
      const localDefault = (kind: FlowDownloadKind) =>
        commonFlowDownloadChoices(result.items, kind).find((choice) => choice.quality !== 'saved' && !choice.remoteQuality)?.quality ?? 'saved'
      // Em lotes, a qualidade salva de cada cena pode ser diferente.
      const imageChoices = commonFlowDownloadChoices(result.items, 'image')
      const preferred = ['4k', '2k', '1k'].find(quality => imageChoices.some(c => c.quality === quality)) as FlowAssetDownloadQuality | undefined
      setImageQuality(bulkImage4k ? '4k' : (awaitingApproval || remainingImagesOnly) ? preferred ?? localDefault('image') : (imageChoices.some(c => c.quality === '4k') && result.items.length === 1 ? '4k' : localDefault('image')))
      setVideoQuality(result.items.length === 1 ? localDefault('video') : 'saved')
    }).catch((err: unknown) => {
      if (!cancelled) setError(err instanceof Error ? err.message : String(err))
    })
    return () => { cancelled = true }
  }, [api, assetIds, declaredPlan, bulkImage4k, awaitingApproval, remainingImagesOnly])

  const images = commonFlowDownloadChoices(options?.items ?? [], 'image')
  const videos = commonFlowDownloadChoices(options?.items ?? [], 'video')
  const existing = (options?.items ?? []).flatMap(item => {
    const choice = item.choices.find(option => option.quality === (item.kind === 'image' ? imageQuality : videoQuality))
    return item.existingFiles.filter(file => choice?.remoteQuality || file !== item.currentNumberedFile).map(file => item.kind === 'video' ? 'videos/' + file : file)
  })
  const paid = Boolean(videos.find((choice) => choice.quality === videoQuality)?.requiresCreditConfirmation)
  const unapproved = Boolean(options?.items.some(item => item.kind === 'image' && item.approvalStatus !== undefined && item.approvalStatus !== 'approved'))
  const pendingIds = options?.items.filter(item => item.kind === 'image' && item.approvalStatus === 'pending').map(item => item.assetId) ?? []
  const rejected = Boolean(options?.items.some(item => item.kind === 'image' && item.approvalStatus === 'rejected'))
  const bulkAvailable = !bulkImage4k || Boolean(options && resolveFlowDownloadPlan(options.planName, declaredPlan).plan === 'ultra' && images.some(choice => choice.quality === '4k'))
  function changePlan(value: string) {
    const plan = value === 'auto' ? null : value as FlowDeclaredPlan
    try { if (plan) localStorage.setItem(PLAN_KEY, plan); else localStorage.removeItem(PLAN_KEY) } catch { /* preference is optional */ }
    setDeclaredPlan(plan); onDeclaredPlanChange?.(plan); setConfirmedPaidUpscale(false); setReplaceExisting(false)
  }
  const folders = [...new Set((options?.items ?? []).map((item) => item.destinationFolder))]
  const single = options?.items.length === 1 ? options.items[0] : null

  async function approve() {
    if (!approval || approvedNow) return
    const batch = await api.flowVideo.approveSceneImage(approval)
    if (!batch) throw new Error('Não foi possível aprovar a imagem.')
    setApprovedNow(true)
    onApproved?.(batch)
  }

  async function approveOnly() {
    if (!awaitingApproval || busy) return
    setBusy(true); setError(null)
    try { await approve(); push('Imagem aprovada. Você poderá baixar depois.', 'success'); onClose() }
    catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setBusy(false) }
  }

  async function download() {
    if (!options || busy || !bulkAvailable || rejected) return
    setBusy(true)
    setError(null)
    try {
      const result = await api.flowVideo.enqueueProjectDownloads({
        projectId, assetIds: remainingImagesOnly ? options.items.map(item => item.assetId) : assetIds, imageQuality, videoQuality, replaceExisting: !remainingImagesOnly && replaceExisting, confirmedPaidUpscale, declaredPlan,
        bulkImage4k, remainingImagesOnly,
        approvePendingImageIds: (bulkImage4k || remainingImagesOnly) ? pendingIds : awaitingApproval && approval ? [approval.assetId] : [],
      })
      const message = result.queued
        ? `${result.queued} download(s) na fila. Você pode continuar trabalhando.${result.alreadyQueued ? ` ${result.alreadyQueued} já estava(m) na fila.` : ''}`
        : 'Os downloads selecionados já estão na fila.'
      const summary = remainingImagesOnly ? `${result.queued} download(s) na fila. ${result.alreadyQueued || 0} já na fila; ${(result.skippedExisting ?? 0) + assetIds.length - options.items.length} já existentes; ${result.skippedUnavailable || 0} indisponíveis. ` : message
      push(summary, 'success')
      await onQueued?.()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally { setBusy(false) }
  }

  return (
    <Modal
      open
      title={remainingImagesOnly ? 'Baixar imagens restantes' : bulkImage4k ? 'Baixar todas em 4K' : awaitingApproval ? `Aprovar imagem${single ? ` · Cena ${single.sceneNumber}` : ''}` : single ? `Baixar ${single.kind === 'image' ? 'imagem' : 'vídeo'} · Cena ${single.sceneNumber}` : 'Baixar mídias do projeto'}
      onClose={() => { if (!busy) onClose() }}
      footer={<>
        <Button variant="secondary" disabled={busy} onClick={onClose}>Cancelar</Button>
        {awaitingApproval && <Button variant="secondary" disabled={busy} onClick={() => void approveOnly()}>Aprovar sem baixar</Button>}
        <Button variant="primary" icon={<Download className="h-4 w-4" />} disabled={!options || busy || !bulkAvailable || rejected || (unapproved && !bulkImage4k && !remainingImagesOnly && !awaitingApproval && !approvedNow) || (existing.length > 0 && !replaceExisting) || (paid && !confirmedPaidUpscale)} onClick={() => void download()}>
          {busy ? 'Enfileirando…' : remainingImagesOnly ? `${pendingIds.length ? 'Aprovar e baixar' : 'Baixar'} ${options?.items.length ?? 0} restantes` : bulkImage4k ? (pendingIds.length ? 'Aprovar prévias e baixar em 4K' : 'Baixar todas em 4K') : awaitingApproval ? 'Aprovar e baixar' : options && options.items.length > 1 ? `Baixar ${options.items.length} arquivos` : 'Baixar'}
        </Button>
      </>}
    >
      <div className="space-y-4 text-sm text-text">
        {!options && !error && <p className="text-muted">Consultando resolução, modelo e plano do Flow…</p>}
        {options && <>
          <div className="rounded-lg border border-border-soft bg-elevated/50 p-3 text-xs space-y-1">
            <p><span className="text-muted">Plano do Flow:</span> {options.planName ?? 'Não informado pelo provedor'} {options.planSource === 'declared' && <span className="text-muted">· informado por você</span>}</p>
            {options.planSource !== 'provider' && <label className="block space-y-1 pt-2">
              <span className="font-semibold">Informe seu plano se o Flow não identificar automaticamente</span>
              <select aria-label="Plano da conta Flow" className="w-full rounded-lg border border-border bg-elevated px-3 py-2 text-sm" value={declaredPlan ?? 'auto'} disabled={busy} onChange={e => changePlan(e.target.value)}>
                <option value="auto">Detectar automaticamente</option><option value="free">Gratuito</option><option value="plus">Google AI Plus</option><option value="pro">Google AI Pro</option><option value="ultra">Google AI Ultra (4K e 8K quando compatível)</option>
              </select>
            </label>}
            {single && <p><span className="text-muted">Modelo:</span> {single.model ?? 'Não informado'}</p>}
            {single?.resolution && <p><span className="text-muted">{single.previewOnly ? 'Prévia atual:' : 'Arquivo atual:'}</span> {single.resolution} px</p>}
          </div>
          {images.length > 0 && !bulkImage4k && <label className="block space-y-1.5">
            <span className="text-xs font-semibold">Resolução das imagens</span>
            <select className="w-full rounded-lg border border-border bg-elevated px-3 py-2 text-sm" disabled={busy} value={imageQuality} onChange={(e) => setImageQuality(e.target.value as FlowAssetDownloadQuality)}>
              {images.map((choice) => <option key={choice.quality} value={choice.quality}>{choice.label}</option>)}
            </select>
          </label>}
          {videos.length > 0 && <label className="block space-y-1.5">
            <span className="text-xs font-semibold">Resolução dos vídeos</span>
            <select className="w-full rounded-lg border border-border bg-elevated px-3 py-2 text-sm" disabled={busy} value={videoQuality} onChange={(e) => { setVideoQuality(e.target.value as FlowAssetDownloadQuality); setConfirmedPaidUpscale(false) }}>
              {videos.map((choice) => <option key={choice.quality} value={choice.quality}>{choice.label}</option>)}
            </select>
          </label>}
          {awaitingApproval && <p className="text-xs text-muted">A imagem permanecerá como prévia até você confirmar. A versão final será salva com o número da cena na pasta do projeto.</p>}
          {unapproved && !bulkImage4k && !remainingImagesOnly && !awaitingApproval && !approvedNow && <p className="text-xs text-caution">Aprove as imagens antes de baixar.</p>}
          {remainingImagesOnly && <div className="space-y-1.5 text-xs">
            <p className="font-semibold">{options.items.length} imagens restantes</p>
            {assetIds.length > options.items.length && <p className="text-muted">{assetIds.length - options.items.length} imagens ignoradas: já existentes na pasta ou indisponíveis.</p>}
            {pendingIds.length > 0 && <p className="text-muted">Ao confirmar, {pendingIds.length} prévias selecionadas serão aprovadas para download.</p>}
            <p className="text-muted">Arquivos já baixados ou na fila não serão baixados novamente nem substituídos.</p>
          </div>}
          {bulkImage4k && <div className="space-y-1.5 text-xs">
            <p className="font-semibold">{options.items.length} imagens · 4K Flow</p>
            {pendingIds.length > 0 && <p className="text-muted">Ao confirmar, as {pendingIds.length} prévias selecionadas serão aprovadas para download. As demais versões não serão alteradas.</p>}
            {!bulkAvailable && <p role="alert" className="text-caution">4K indisponível para o plano ou modelo de pelo menos uma cena. Nenhuma resolução inferior será baixada automaticamente.</p>}
          </div>}
          {rejected && <p role="alert" className="text-caution text-xs">Uma das imagens foi rejeitada. Revise a seleção antes de baixar.</p>}
          <p className="text-xs text-muted">As opções de ampliação dependem do modelo, da resolução original e do plano. O Flow confirma a disponibilidade ao baixar.</p>
          <div className="space-y-1.5 rounded-lg border border-border-soft p-3">
            <p className="flex items-center gap-1.5 text-xs font-semibold"><FolderOpen className="h-4 w-4" /> Destino</p>
            {folders.map((folder) => <p key={folder} className="break-all font-mono text-xs text-muted">{folder}</p>)}
            <p className="text-xs text-muted">{single ? `Nome: ${single.sceneNumber} + extensão do arquivo` : 'Cada arquivo recebe o número exato da cena e sua extensão.'}</p>
          </div>
          {paid && <label className="flex items-start gap-2 rounded-lg border border-caution/40 p-3 text-xs">
            <input type="checkbox" checked={confirmedPaidUpscale} disabled={busy} onChange={(e) => setConfirmedPaidUpscale(e.target.checked)} />
            <span>Confirmo a ampliação de vídeo, que pode consumir créditos do Flow.</span>
          </label>}
          {existing.length > 0 && <label className="flex items-start gap-2 rounded-lg border border-caution/40 p-3 text-xs">
            <input type="checkbox" checked={replaceExisting} disabled={busy} onChange={(e) => setReplaceExisting(e.target.checked)} />
            <span>Substituir {existing.length} arquivo(s) com o mesmo número e guardar cópias anteriores. <span className="block mt-1 break-words text-muted">{existing.slice(0, 8).join(', ')}{existing.length > 8 ? '…' : ''}</span></span>
          </label>}
          <p className="text-xs text-muted">Os downloads continuam em segundo plano. Acompanhe na aba Downloads, sem manter esta janela aberta.</p>
        </>}
        {error && <p role="alert" className="rounded-lg border border-danger/40 bg-danger-subtle p-3 text-xs text-danger">{error}</p>}
      </div>
    </Modal>
  )
}
