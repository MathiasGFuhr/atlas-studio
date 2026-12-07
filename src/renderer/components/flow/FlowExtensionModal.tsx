import { useState } from 'react'
import { Check, Copy, ExternalLink, FolderOpen, RefreshCw } from 'lucide-react'
import type { FlowBridgeStatus } from '@shared/flowStudio'
import { Button } from '../Button'
import { Modal } from '../Modal'
import { useToast } from '../Toast'
import { getAtlasApi } from '../../lib/api'

export function FlowExtensionModal({
  open,
  status,
  onClose,
  onStatusChange,
}: {
  open: boolean
  status: FlowBridgeStatus | null
  onClose: () => void
  onStatusChange: (next: FlowBridgeStatus) => void
}) {
  const api = getAtlasApi()
  const { push, pushError } = useToast()
  const [copiedToken, setCopiedToken] = useState(false)
  const [copiedPath, setCopiedPath] = useState(false)

  async function copyToken() {
    if (!status?.token) return
    try {
      await api.system.copyText(status.token)
      setCopiedToken(true)
      window.setTimeout(() => setCopiedToken(false), 1600)
      push('Token copiado. Cole na extensão no Chrome.', 'success')
    } catch (error) {
      pushError(error, 'Não foi possível copiar o token.')
    }
  }

  async function copyExtensionPath() {
    if (!status?.extensionDir) return
    try {
      await api.system.copyText(status.extensionDir)
      setCopiedPath(true)
      window.setTimeout(() => setCopiedPath(false), 1600)
      push('Caminho da extensão copiado.', 'success')
    } catch (error) {
      pushError(error, 'Não foi possível copiar o caminho.')
    }
  }

  async function openExtensionFolder() {
    try {
      await api.flowStudio.openExtensionFolder()
    } catch (error) {
      pushError(error, 'Não foi possível abrir a pasta da extensão.')
    }
  }

  async function regenerateToken() {
    try {
      const next = await api.flowStudio.regenerateToken()
      onStatusChange(next)
      push('Novo token gerado. Atualize na extensão do Chrome.', 'success')
    } catch (error) {
      pushError(error, 'Não foi possível gerar novo token.')
    }
  }

  return (
    <Modal
      open={open}
      title="Conectar Extensão Atlas Flow LipSync"
      size="lg"
      onClose={onClose}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Fechar
          </Button>
        </div>
      }
    >
      <div className="space-y-4 text-sm">
        <div className="rounded-xl border border-border-soft bg-bg/50 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                Status da ponte local
              </p>
              <p className="mt-0.5 text-sm font-medium text-text">
                {status?.extensionConnected
                  ? `Extensão conectada · Porta ${status.port}`
                  : status?.running
                    ? `Atlas pronto na porta ${status.port} · aguardando extensão`
                    : 'Ponte local indisponível'}
              </p>
            </div>
            <span
              className={
                status?.extensionConnected
                  ? 'rounded-full bg-accent/15 px-2.5 py-1 text-xs font-semibold text-accent'
                  : 'rounded-full bg-elevated px-2.5 py-1 text-xs font-medium text-muted'
              }
            >
              {status?.extensionConnected ? 'Conectada' : 'Desconectada'}
            </span>
          </div>
        </div>

        <div className="space-y-2 rounded-xl border border-border-soft bg-card/50 p-3.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">
            1. Carregar a extensão no Google Chrome (1 única vez)
          </p>
          <ol className="list-decimal space-y-1.5 pl-4 text-xs text-muted">
            <li>
              Abra <code className="rounded bg-elevated px-1.5 py-0.5 text-text">chrome://extensions</code> no
              Google Chrome e ative o <strong>Modo do desenvolvedor</strong> no canto superior direito.
            </li>
            <li>
              Clique em <strong>Carregar sem compactação</strong> e selecione a pasta abaixo:
            </li>
          </ol>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <code className="min-w-0 flex-1 truncate rounded-lg border border-border bg-topbar px-2.5 py-1.5 font-mono text-xs text-text">
              {status?.extensionDir || 'extensions/atlas-flow-lipsync/dist'}
            </code>
            <Button
              type="button"
              variant="secondary"
              icon={copiedPath ? <Check className="h-3.5 w-3.5 text-accent" /> : <Copy className="h-3.5 w-3.5" />}
              onClick={() => void copyExtensionPath()}
            >
              Copiar
            </Button>
            <Button
              type="button"
              variant="secondary"
              icon={<FolderOpen className="h-3.5 w-3.5" />}
              onClick={() => void openExtensionFolder()}
            >
              Abrir pasta
            </Button>
          </div>
        </div>

        <div className="space-y-2 rounded-xl border border-border-soft bg-card/50 p-3.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">
            2. Conectar a extensão ao Atlas Studio
          </p>
          <p className="text-xs text-muted">
            Clique no ícone da extensão <strong>Atlas Flow LipSync</strong> no Chrome para abrir o painel lateral,
            cole o token abaixo (porta <strong>{status?.port ?? 47821}</strong>) e clique em <strong>Salvar e conectar</strong>.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-lg border border-border bg-bg/60 px-2.5 py-1.5 font-mono text-xs text-text">
              {status?.token || '—'}
            </code>
            <Button
              type="button"
              variant="primary"
              icon={copiedToken ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              onClick={() => void copyToken()}
            >
              {copiedToken ? 'Copiado' : 'Copiar token'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              icon={<RefreshCw className="h-3.5 w-3.5" />}
              onClick={() => void regenerateToken()}
            >
              Novo token
            </Button>
          </div>
        </div>

        <div className="space-y-2 rounded-xl border border-border-soft bg-card/50 p-3.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">
            3. Usar no Google Flow
          </p>
          <p className="text-xs text-muted">
            Abra seu projeto no Google Flow, deixe selecionado <strong>Imagem · 3 versões</strong>, abra o painel lateral
            da extensão e clique em <strong>Iniciar Fila</strong>. Depois marque as melhores (<strong>#1, #2, #3…</strong>)
            e baixe tudo em 4K direto na pasta raiz da música.
          </p>
          <div className="pt-1">
            <Button
              type="button"
              variant="secondary"
              icon={<ExternalLink className="h-3.5 w-3.5" />}
              onClick={() => void api.system.openPath('https://labs.google/fx/tools/flow')}
            >
              Abrir Google Flow no Chrome
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
