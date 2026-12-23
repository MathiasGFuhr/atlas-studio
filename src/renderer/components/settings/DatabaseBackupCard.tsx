import { useCallback, useEffect, useState } from 'react'
import { DatabaseBackup, FolderOpen } from 'lucide-react'
import type { DatabaseBackupStatus } from '@shared/types'
import { getAtlasApi } from '../../lib/api'
import { Button } from '../Button'
import { Card } from '../Card'
import { useToast } from '../Toast'

const day = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: 'long', hour: '2-digit', minute: '2-digit' })

export function DatabaseBackupCard() {
  const api = getAtlasApi()
  const { push, pushError } = useToast()
  const [status, setStatus] = useState<DatabaseBackupStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => api.system.getDatabaseBackupStatus().then(setStatus).catch(() => undefined), [api])
  useEffect(() => void load(), [load])

  async function backupNow() {
    setBusy(true)
    try {
      setStatus(await api.system.createDatabaseBackup())
      push('Backup criado.')
    } catch (error) {
      pushError(error, 'Não foi possível criar o backup.')
      await load()
    } finally {
      setBusy(false)
    }
  }

  const size = status?.lastSizeBytes ? `${Math.max(0.1, status.lastSizeBytes / 1_048_576).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB` : ''
  return (
    <Card>
      <div className="mb-4 flex items-center gap-3 border-b border-border-soft pb-3.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-elevated text-muted"><DatabaseBackup aria-hidden className="h-[18px] w-[18px]" /></div>
        <h3 className="text-base font-semibold text-ivory">Backup do banco de dados</h3>
      </div>
      <p className="text-sm text-text">
        {status?.lastAt ? `Último backup: ${day(status.lastAt)} (${size}).` : 'Nenhum backup automático ainda.'}
      </p>
      <p className="mt-1 text-xs leading-relaxed text-muted">
        {status && !status.enabled
          ? 'O backup automático está desligado nas configurações.'
          : 'O Atlas faz uma cópia compactada a cada 3 dias e guarda as 3 mais novas. Vídeos, imagens, músicas e chaves de acesso não entram. As instruções para restaurar estão dentro do arquivo.'}
      </p>
      {status?.error ? <p role="alert" className="mt-2 text-xs text-danger">O último backup falhou: {status.error}</p> : null}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button type="button" variant="primary" disabled={busy || status?.running} onClick={() => void backupNow()}>
          {busy || status?.running ? 'Criando backup…' : 'Fazer backup agora'}
        </Button>
        <Button
          type="button"
          variant="secondary"
          icon={<FolderOpen className="h-3.5 w-3.5" />}
          disabled={!status?.count}
          onClick={() => status && void api.system.openPath(status.folder).catch((error: unknown) => pushError(error, 'Não foi possível abrir a pasta.'))}
        >
          Abrir pasta
        </Button>
      </div>
    </Card>
  )
}
