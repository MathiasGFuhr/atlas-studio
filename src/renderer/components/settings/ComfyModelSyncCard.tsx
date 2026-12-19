import { useEffect, useRef, useState } from 'react'
import { ArrowUpToLine, Cloud, FolderOpen, RefreshCw } from 'lucide-react'
import type { ModelSyncStatus, ModelSyncVolume } from '@shared/comfyModelSync'
import { getAtlasApi } from '../../lib/api'
import { Button } from '../Button'
import { Input } from '../Input'
import { useToast } from '../Toast'

const bytes = (n: number) => n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)} GB` : `${(n / 1024 ** 2).toFixed(1)} MB`

export function ComfyModelSyncCard({ onUseVolume, apiKeyConfigured }: { onUseVolume: (volume: ModelSyncVolume) => void; apiKeyConfigured: boolean }) {
  const api = getAtlasApi()
  const { push, pushError } = useToast()
  const [folder, setFolder] = useState('')
  const [volumes, setVolumes] = useState<ModelSyncVolume[]>([])
  const [volumeId, setVolumeId] = useState('')
  const [credentials, setCredentials] = useState(false)
  const [accessKey, setAccessKey] = useState('')
  const [secret, setSecret] = useState('')
  const [status, setStatus] = useState<ModelSyncStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [compared, setCompared] = useState('')
  const lock = useRef(false)
  useEffect(() => {
    let live = true
    api.comfy.getRunpodS3Status().then(s => { if (live) setCredentials(s.configured) }).catch(() => {})
    const poll = () => api.comfy.getModelSyncStatus().then(s => {
      if (!live) return
      setStatus(s)
      if (s.plan) { setFolder(old => old || s.plan!.localFolder); setVolumeId(old => old || s.plan!.volume.id) }
    }).catch(() => {})
    void poll()
    const timer = window.setInterval(poll, 1000)
    return () => { live = false; window.clearInterval(timer) }
  }, [api])
  const plan = status?.plan ?? null
  const transferring = status?.phase === 'uploading'
  const locked = busy || transferring || status?.phase === 'planning'
  const matching = !!plan && plan.volume.id === volumeId && plan.localFolder === folder
  const same = plan?.files.filter(f => f.status === 'same_size').length ?? 0
  const conflict = plan?.files.filter(f => f.status === 'conflict') ?? []
  const missing = plan?.files.filter(f => f.status === 'new').length ?? 0
  const selected = volumes.find(v => v.id === volumeId) ?? (plan?.volume.id === volumeId ? plan.volume : null)
  async function run(action: () => Promise<void>) {
    if (lock.current) return
    lock.current = true; setBusy(true)
    try { await action() } catch (error) { pushError(error, 'Não foi possível sincronizar os modelos.') }
    finally { lock.current = false; setBusy(false) }
  }
  return <section className="space-y-4 rounded-xl border border-border-soft bg-surface p-4" data-testid="comfy-model-sync">
    <header className="flex items-start gap-3">
      <div className="rounded-lg bg-accent/10 p-2 text-accent"><Cloud className="h-5 w-5" /></div>
      <div><h3 className="text-sm font-semibold text-text">Biblioteca de modelos · PC → RunPod</h3><p className="mt-1 text-xs leading-relaxed text-muted">Envie os modelos do seu ComfyUI para um Network Volume persistente, sem iniciar uma GPU. Outros computadores podem reutilizar esse volume.</p></div>
    </header>
    {!apiKeyConfigured && <p className="text-xs text-caution">Salve a chave API RunPod antes de consultar os volumes.</p>}
    <div className="space-y-2 rounded-lg border border-border-soft p-3">
      <p className="text-xs font-medium text-text">Credenciais S3 do RunPod {credentials && <span className="text-success">· configuradas</span>}</p>
      {!credentials && <p className="text-xs text-muted">Use uma chave S3 da sua conta (não é a chave API principal).</p>}
      <div className="grid gap-2 sm:grid-cols-2"><Input label="Access Key" value={accessKey} onChange={e => setAccessKey(e.target.value)} autoComplete="off" disabled={locked} /><Input label="Secret Key" type="password" value={secret} onChange={e => setSecret(e.target.value)} autoComplete="off" disabled={locked} /></div>
      <Button variant="secondary" disabled={locked || !accessKey.trim() || !secret.trim()} onClick={() => void run(async () => {
        const response = await api.comfy.saveRunpodS3Credentials({ accessKeyId: accessKey.trim(), secretAccessKey: secret.trim() })
        setCredentials(response.configured); setAccessKey(''); setSecret(''); setCompared(''); setConfirmed(false)
        push('Credenciais S3 salvas.', 'success')
      })}>Salvar credenciais S3</Button>
    </div>
    <div className="grid gap-3 md:grid-cols-2">
      <div className="space-y-2"><p className="text-xs font-medium text-text">Pasta de modelos</p><div className="flex items-center gap-2"><Button variant="secondary" disabled={locked} icon={<FolderOpen className="h-4 w-4" />} onClick={() => void run(async () => {
        const selectedFolder = await api.comfy.selectModelSyncFolder()
        if (selectedFolder) { setFolder(selectedFolder); setCompared(''); setConfirmed(false); setStatus(await api.comfy.getModelSyncStatus()) }
      })}>Escolher pasta</Button><span className="min-w-0 truncate text-xs text-muted" title={folder}>{folder || 'ComfyUI/models'}</span></div></div>
      <div className="space-y-2"><p className="text-xs font-medium text-text">Network Volume de destino</p><div className="flex items-center gap-2">
        <select aria-label="Network Volume" className="min-w-0 flex-1 rounded-md border border-border bg-input px-2 py-2 text-xs" value={volumeId} disabled={locked} onChange={e => { setVolumeId(e.target.value); setCompared(''); setConfirmed(false) }}>
          <option value="">Selecione um volume</option>{selected && !volumes.some(v => v.id === selected.id) && <option value={selected.id}>{selected.name} · {selected.dataCenter}</option>}{volumes.map(v => <option key={v.id} value={v.id}>{v.name} · {v.dataCenter} ({v.size ?? '?'} GB)</option>)}
        </select>
        <Button variant="secondary" icon={<RefreshCw className="h-4 w-4" />} disabled={locked || !apiKeyConfigured} onClick={() => void run(async () => {
          const list = await api.comfy.listModelSyncVolumes(); setVolumes(list)
          if (!list.length) push('Nenhum Network Volume compatível com S3 nesta conta.')
          if (!volumeId && list.length) setVolumeId(list[0]!.id)
        })}>Listar</Button>
      </div></div>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="secondary" disabled={locked || !credentials || !folder || !volumeId} onClick={() => void run(async () => {
        const result = await api.comfy.prepareModelSync(volumeId)
        setStatus(await api.comfy.getModelSyncStatus()); setCompared(result.id); setConfirmed(false)
      })}>Comparar arquivos</Button>
      {selected && <Button variant="ghost" disabled={locked} onClick={() => { onUseVolume(selected); push('Volume selecionado. Salve as configurações para aplicar.', 'success') }}>Usar este volume no próximo ComfyUI</Button>}
    </div>
    {matching && plan && <div className="space-y-3 rounded-lg border border-border-soft bg-input/30 p-3">
      <p className="break-all text-xs text-muted">Destino: /workspace/{plan.prefix}</p>
      <div className="grid grid-cols-3 gap-2">
        <div><p className="text-lg font-semibold tabular-nums">{missing}</p><p className="text-xs text-muted">Novos · {bytes(plan.uploadBytes)}</p></div>
        <div><p className="text-lg font-semibold text-success tabular-nums">{same}</p><p className="text-xs text-muted">Mesmo nome e tamanho</p></div>
        <div><p className="text-lg font-semibold text-caution tabular-nums">{conflict.length}</p><p className="text-xs text-muted">Conflitos preservados</p></div>
      </div>
      <p className="text-xs text-muted">Arquivos existentes não são enviados novamente. O tamanho igual não comprova o conteúdo; o Atlas verifica a integridade dos modelos LTX conhecidos ao provisionar.</p>
      {conflict.length > 0 && <details className="text-xs text-caution"><summary className="cursor-pointer">Ver arquivos com tamanho diferente (não serão substituídos)</summary><ul className="mt-2 max-h-36 space-y-1 overflow-auto">{conflict.map(f => <li key={f.relativePath} className="break-all">{f.relativePath} · PC {bytes(f.sizeBytes)} / RunPod {bytes(f.remoteSizeBytes ?? 0)}</li>)}</ul></details>}
      {transferring && <div role="status" className="space-y-1"><p className="truncate text-xs text-muted" title={status.currentFile ?? ''}>{status.currentFile ?? 'Preparando transferência'}</p><progress className="h-2 w-full accent-accent" max={plan.uploadBytes || 1} value={status.transferredBytes} /><p className="text-xs text-muted">{status.completedFiles}/{missing} arquivos · {bytes(status.transferredBytes)} / {bytes(plan.uploadBytes)}</p></div>}
      {!transferring && status?.phase === 'idle' && compared === plan.id && missing > 0 && <label className="flex items-start gap-2 text-xs text-muted"><input type="checkbox" className="mt-0.5 accent-accent" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} /> Autorizo enviar {bytes(plan.uploadBytes)} ao volume existente, que possui custo de armazenamento. Não alterarei os mesmos arquivos durante o envio.</label>}
      <div className="flex flex-wrap gap-2">
        {transferring ? <Button variant="secondary" onClick={() => void api.comfy.cancelModelSync().catch(error => pushError(error, 'Não foi possível cancelar.'))}>Cancelar transferência</Button> : <Button disabled={locked || !confirmed || compared !== plan.id || status?.phase !== 'idle' || !missing} icon={<ArrowUpToLine className="h-4 w-4" />} onClick={() => void run(async () => {
          setConfirmed(false); setCompared('')
          const result = await api.comfy.startModelSync(plan.id); setStatus(result)
          if (result.phase === 'completed') push('Modelos sincronizados.', 'success')
        })}>Sincronizar modelos</Button>}
      </div>
    </div>}
    {!!status?.message && <p role="status" className={`text-xs ${status.phase === 'error' ? 'text-caution' : 'text-muted'}`}>{status.message}</p>}
    <p className="text-xs text-muted">A transferência direta usa Network Volumes com S3. O LipSync automático usa o disco do próprio Pod e não monta volumes externos.</p>
  </section>
}
