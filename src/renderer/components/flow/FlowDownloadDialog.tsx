import { useEffect, useState } from 'react'
import { Download, FolderOpen } from 'lucide-react'
import {
  commonFlowDownloadChoices,
  type FlowAssetDownloadQuality,
  type FlowDownloadKind,
  type FlowProjectDownloadOptions,
} from '@shared/flowAssetDownload'
import { Button } from '../Button'
import { Modal } from '../Modal'
import { useToast } from '../Toast'
import { getAtlasApi } from '../../lib/api'

export function FlowDownloadDialog({ assetIds, onClose }: { assetIds: string[]; onClose: () => void }) {
  const api = getAtlasApi()
  const { push } = useToast()
  const [options, setOptions] = useState<FlowProjectDownloadOptions | null>(null)
  const [imageQuality, setImageQuality] = useState<FlowAssetDownloadQuality>('saved')
  const [videoQuality, setVideoQuality] = useState<FlowAssetDownloadQuality>('saved')
  const [replaceExisting, setReplaceExisting] = useState(false)
  const [confirmedPaidUpscale, setConfirmedPaidUpscale] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void api.flowVideo.getDownloadOptions({ assetIds }).then((result) => {
      if (cancelled) return
      if (!result.items.length) throw new Error('Não há mídias disponíveis para download.')
      setOptions(result)
      const localDefault = (kind: FlowDownloadKind) =>
        commonFlowDownloadChoices(result.items, kind).find((choice) => choice.quality !== 'saved' && !choice.remoteQuality)?.quality ?? 'saved'
      // Em lotes, a qualidade salva de cada cena pode ser diferente.
      if (result.items.length === 1) {
        setImageQuality(localDefault('image'))
        setVideoQuality(localDefault('video'))
      }
    }).catch((err: unknown) => {
      if (!cancelled) setError(err instanceof Error ? err.message : String(err))
    })
    return () => { cancelled = true }
  }, [api, assetIds])

  const images = commonFlowDownloadChoices(options?.items ?? [], 'image')
  const videos = commonFlowDownloadChoices(options?.items ?? [], 'video')
  const existing = (options?.items ?? []).flatMap((item) => item.existingFiles.map((file) => item.kind === 'video' ? 'videos/' + file : file))
  const paid = Boolean(videos.find((choice) => choice.quality === videoQuality)?.requiresCreditConfirmation)
  const folders = [...new Set((options?.items ?? []).map((item) => item.destinationFolder))]
  const single = options?.items.length === 1 ? options.items[0] : null

  async function download() {
    if (!options || busy) return
    setBusy(true)
    setError(null)
    try {
      const result = await api.flowVideo.downloadProjectAssets({
        assetIds, imageQuality, videoQuality, replaceExisting, confirmedPaidUpscale,
      })
      push(result.exportedFiles.length === 1 ? `Salvo em ${result.exportedFiles[0]}` : `${result.exportedFiles.length} arquivos salvos na pasta do projeto.`, 'success')
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      // Um lote pode ter gravado algumas cenas antes do erro. Atualiza colisões e opções.
      const updated = await api.flowVideo.getDownloadOptions({ assetIds }).catch(() => null)
      if (updated?.items.length) {
        setOptions(updated)
        setReplaceExisting(false)
        setConfirmedPaidUpscale(false)
        if (!commonFlowDownloadChoices(updated.items, 'image').some((choice) => choice.quality === imageQuality)) setImageQuality('saved')
        if (!commonFlowDownloadChoices(updated.items, 'video').some((choice) => choice.quality === videoQuality)) setVideoQuality('saved')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      title={single ? `Baixar ${single.kind === 'image' ? 'imagem' : 'vídeo'} · Cena ${single.sceneNumber}` : 'Baixar mídias do projeto'}
      onClose={() => { if (!busy) onClose() }}
      footer={<>
        <Button variant="secondary" disabled={busy} onClick={onClose}>Cancelar</Button>
        <Button variant="primary" icon={<Download className="h-4 w-4" />} disabled={!options || busy || (existing.length > 0 && !replaceExisting) || (paid && !confirmedPaidUpscale)} onClick={() => void download()}>
          {busy ? 'Baixando…' : options && options.items.length > 1 ? `Baixar ${options.items.length} arquivos` : 'Baixar'}
        </Button>
      </>}
    >
      <div className="space-y-4 text-sm text-text">
        {!options && !error && <p className="text-muted">Consultando resolução, modelo e plano do Flow…</p>}
        {options && <>
          <div className="rounded-lg border border-border-soft bg-elevated/50 p-3 text-xs space-y-1">
            <p><span className="text-muted">Plano do Flow:</span> {options.planName ?? 'Não informado pelo provedor'}</p>
            {single && <p><span className="text-muted">Modelo:</span> {single.model ?? 'Não informado'}</p>}
            {single?.resolution && <p><span className="text-muted">Arquivo atual:</span> {single.resolution} px</p>}
          </div>
          {images.length > 0 && <label className="block space-y-1.5">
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
          {busy && <p role="status" className="text-xs text-muted">Aguardando o download. Ampliações no Flow podem demorar alguns minutos por arquivo.</p>}
        </>}
        {error && <p role="alert" className="rounded-lg border border-danger/40 bg-danger-subtle p-3 text-xs text-danger">{error}</p>}
      </div>
    </Modal>
  )
}
