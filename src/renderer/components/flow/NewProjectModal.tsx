import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, FolderOpen, RefreshCw, Unplug } from 'lucide-react'
import type {
  FlowPilotProjectSummary,
  FlowProviderCapabilities,
  FlowVideoBatchFlowProjectMode,
} from '@shared/flowVideo'
import type { Project } from '@shared/types'
import { Button } from '../Button'
import { Modal } from '../Modal'
import { useToast } from '../Toast'
import { getAtlasApi } from '../../lib/api'
import { cn } from '../../lib/utils'

export function NewProjectModal({
  open,
  capabilities,
  onClose,
  onCreated,
}: {
  open: boolean
  capabilities: FlowProviderCapabilities | null
  onClose: () => void
  onCreated: (project: Project) => void
}) {
  const api = getAtlasApi()
  const { push, pushError } = useToast()

  const [name, setName] = useState('')
  const [defaultRoot, setDefaultRoot] = useState('')
  const [customFolder, setCustomFolder] = useState<string | null>(null)
  const [autoApproveFolderReferences, setAutoApproveFolderReferences] = useState(false)
  const [flowMode, setFlowMode] = useState<FlowVideoBatchFlowProjectMode>('unspecified')
  const [flowProjectId, setFlowProjectId] = useState('')
  const [flowNewTitle, setFlowNewTitle] = useState('')
  const [flowProjects, setFlowProjects] = useState<FlowPilotProjectSummary[]>([])
  const [loadingFlowProjects, setLoadingFlowProjects] = useState(false)
  const [validationError, setValidationError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const submittingRef = useRef(false)

  useEffect(() => {
    if (!open) return
    setName('')
    setCustomFolder(null)
    setAutoApproveFolderReferences(false)
    setFlowMode('unspecified')
    setFlowProjectId('')
    setFlowNewTitle('')
    setValidationError(null)
    setSaving(false)
    submittingRef.current = false
    setFlowProjects(capabilities?.flowProjects ?? [])

    void api.flowVideo
      .getDefaultProjectRoot()
      .then((root) => setDefaultRoot(root))
      .catch(() => setDefaultRoot(''))
  }, [open, api, capabilities])

  const effectiveFolderPreview = customFolder
    ? customFolder
    : defaultRoot
      ? `${defaultRoot}${name.trim() ? `\\${name.trim()}` : ''}`
      : 'Pasta padrão do Atlas'

  const flowAuthenticated = Boolean(
    capabilities && !capabilities.isMock && capabilities.connected && capabilities.authenticated,
  )

  async function handlePickFolder() {
    try {
      const picked = await api.dialog.selectFolder({
        title: 'Selecionar pasta do projeto Atlas Flow',
        defaultPath: customFolder || defaultRoot || undefined,
      })
      if (picked) setCustomFolder(picked)
    } catch (error) {
      pushError(error, 'Não foi possível selecionar a pasta.')
    }
  }

  async function handleRefreshFlowProjects() {
    setLoadingFlowProjects(true)
    try {
      const list = await api.flowVideo.listFlowProjects()
      setFlowProjects(list)
      if (list.length > 0 && !flowProjectId) {
        setFlowProjectId(list[0]!.id)
      }
    } catch (error) {
      pushError(error, 'Não foi possível consultar projetos reais do Google Flow.')
    } finally {
      setLoadingFlowProjects(false)
    }
  }

  async function handleSubmit() {
    if (submittingRef.current || saving) return
    const cleanName = name.trim()
    if (!cleanName) {
      setValidationError('Informe o nome do projeto.')
      return
    }
    if (flowMode === 'existing' && !flowProjectId) {
      setValidationError('Selecione um projeto existente do Google Flow ou escolha "Definir depois".')
      return
    }

    submittingRef.current = true
    setSaving(true)
    setValidationError(null)
    try {
      const selectedRemote = flowProjects.find((p) => p.id === flowProjectId)
      const created = await api.flowVideo.createFlowProject({
        name: cleanName,
        autoApproveFolderReferences,
        projectFolderPath: customFolder ?? defaultRoot ?? null,
        useDefaultRoot: !customFolder,
        flowProjectMode: flowMode,
        flowProjectId: flowMode === 'existing' ? flowProjectId : null,
        flowProjectTitle:
          flowMode === 'create_new'
            ? flowNewTitle.trim() || cleanName
            : flowMode === 'existing'
              ? selectedRemote?.title ?? flowProjectId
              : null,
      })
      push('Projeto criado no Atlas Flow.', 'success')
      onCreated(created)
      onClose()
    } catch (error) {
      pushError(error, 'Não foi possível criar o projeto.')
    } finally {
      submittingRef.current = false
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      title="Novo projeto"
      size="md"
      onClose={() => {
        if (!saving) onClose()
      }}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="secondary" disabled={saving} onClick={onClose}>
            Cancelar
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={saving}
            onClick={() => void handleSubmit()}
          >
            {saving ? 'Criando…' : 'Criar projeto'}
          </Button>
        </div>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void handleSubmit()
        }}
        className="space-y-4 text-sm"
      >
        <div>
          <label htmlFor="flow-new-project-name" className="mb-1.5 block text-xs font-medium text-muted">
            Nome do projeto
          </label>
          <input
            id="flow-new-project-name"
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              if (validationError) setValidationError(null)
            }}
            placeholder="Ex.: Clipe Noite Urbana"
            autoFocus
            className="w-full rounded-lg border border-border-soft bg-input px-3.5 py-2.5 text-sm text-text placeholder:text-muted-2 focus:border-accent focus:outline-none"
          />
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-medium text-muted">Pasta local</label>
          <div className="flex items-center gap-2 rounded-lg border border-border-soft bg-topbar/75 px-3 py-2">
            <FolderOpen className="h-4 w-4 shrink-0 text-muted-2" />
            <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted" title={effectiveFolderPreview}>
              {effectiveFolderPreview}
            </span>
            <Button
              type="button"
              variant="secondary"
              onClick={() => void handlePickFolder()}
              className="h-8 rounded-lg px-2.5 text-xs"
            >
              Alterar
            </Button>
          </div>
          {customFolder && (
            <button
              type="button"
              onClick={() => setCustomFolder(null)}
              className="mt-1 text-xs text-muted hover:text-text"
            >
              Voltar para pasta padrão do Atlas
            </button>
          )}
        </div>

        <label className="flex items-start gap-2.5 rounded-lg border border-border-soft bg-topbar/60 p-3 text-xs text-text">
          <input type="checkbox" checked={autoApproveFolderReferences} onChange={(event) => setAutoApproveFolderReferences(event.target.checked)} className="mt-0.5 accent-accent" />
          <span><span className="block font-medium">Aprovar automaticamente referências da pasta</span>
            <span className="mt-1 block text-muted">Autorizo o uso no Flow de imagens de referência identificadas nesta pasta, inclusive novas imagens. Cenas numeradas não são autorizadas por essa opção.</span>
          </span>
        </label>

        {/* Google Flow link & real session status */}
        <div className="space-y-2.5 rounded-xl border border-border-soft bg-topbar/60 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-ivory">Vínculo com Google Flow</span>
            {flowAuthenticated ? (
              <span className="inline-flex items-center gap-1 text-xs text-accent">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Sessão conectada
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-xs text-caution">
                <Unplug className="h-3 w-3" />
                Vínculo pendente
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
            {(
              [
                { id: 'unspecified', label: 'Definir depois' },
                { id: 'existing', label: 'Projeto existente' },
                { id: 'create_new', label: 'Criar no Flow' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFlowMode(opt.id)}
                className={cn(
                  'rounded-lg border px-2.5 py-2 text-xs font-medium transition',
                  flowMode === opt.id
                    ? 'border-accent/50 bg-accent/12 text-accent'
                    : 'border-border-soft bg-card text-muted hover:text-text',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {flowMode === 'unspecified' && (
            <p className="text-xs leading-relaxed text-muted">
              {flowAuthenticated
                ? 'O projeto nasce localmente e o destino no Google Flow poderá ser escolhido antes da geração.'
                : 'Projeto local primeiro: você pode trabalhar, organizar prompts e referências sem estar autenticado no FlowPilot.'}
            </p>
          )}

          {flowMode === 'existing' && (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <select
                  value={flowProjectId}
                  onChange={(e) => setFlowProjectId(e.target.value)}
                  disabled={!flowAuthenticated || flowProjects.length === 0}
                  className="min-w-0 flex-1 rounded-lg border border-border-soft bg-input px-2.5 py-1.5 text-xs text-text outline-none focus:border-accent disabled:opacity-50"
                >
                  {flowProjects.length === 0 ? (
                    <option value="">
                      {flowAuthenticated
                        ? 'Nenhum projeto encontrado na sessão'
                        : 'Conecte o FlowPilot para listar projetos reais'}
                    </option>
                  ) : (
                    <>
                      <option value="">Selecione um projeto do Google Flow…</option>
                      {flowProjects.map((fp) => (
                        <option key={fp.id} value={fp.id}>
                          {fp.title || fp.id}
                        </option>
                      ))}
                    </>
                  )}
                </select>
                {flowAuthenticated && (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={loadingFlowProjects}
                    onClick={() => void handleRefreshFlowProjects()}
                    className="h-8 px-2 text-xs"
                    title="Atualizar lista de projetos do FlowPilot"
                  >
                    <RefreshCw className={cn('h-3.5 w-3.5', loadingFlowProjects && 'animate-spin')} />
                  </Button>
                )}
              </div>
              {!flowAuthenticated && (
                <p className="text-xs text-caution">
                  FlowPilot desconectado ou sem login Google. Escolha &ldquo;Definir depois&rdquo; para criar localmente agora.
                </p>
              )}
            </div>
          )}

          {flowMode === 'create_new' && (
            <div>
              <input
                value={flowNewTitle}
                onChange={(e) => setFlowNewTitle(e.target.value)}
                placeholder={name.trim() || 'Nome do projeto a criar no Google Flow'}
                className="w-full rounded-lg border border-border-soft bg-input px-3 py-1.5 text-xs text-text placeholder:text-muted-2 focus:border-accent focus:outline-none"
              />
              <p className="mt-1 text-xs text-muted">
                Será criado explicitamente no Google Flow na primeira geração autenticada.
              </p>
            </div>
          )}
        </div>

        {validationError && (
          <p role="alert" className="rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
            {validationError}
          </p>
        )}
      </form>
    </Modal>
  )
}
