import { useMemo, useState } from 'react'
import {
  Check,
  FolderOpen,
  ImagePlus,
  Plug,
  Plus,
  RefreshCw,
  ShieldCheck,
  Tag,
  Trash2,
  X,
} from 'lucide-react'
import type { FlowBridgeStatus, FlowProjectSnapshot, FlowReferenceTag } from '@shared/flowStudio'
import type {
  FlowImageApprovalStatus,
  FlowImageRefType,
  FlowProjectImageItem,
  FlowProviderCapabilities,
} from '@shared/flowVideo'
import type { Project } from '@shared/types'
import { Button } from '../Button'
import { ConfirmDialog } from '../Modal'
import { useToast } from '../Toast'
import { getAtlasApi } from '../../lib/api'
import { cn } from '../../lib/utils'
import { atlasFlowMediaUrl } from './flowDesignHelpers'
import type { FlowMediaViewerItem } from './MediaViewer'

export function FlowReferencesPanel({
  projectId,
  snapshot,
  images,
  allProjects,
  capabilities,
  bridgeStatus,
  onSnapshotChange,
  onImagesReload,
  onPreviewMedia,
  onOpenExtensionModal,
}: {
  projectId: string
  snapshot: FlowProjectSnapshot | null
  images: FlowProjectImageItem[]
  allProjects: Project[]
  capabilities: FlowProviderCapabilities | null
  bridgeStatus: FlowBridgeStatus | null
  onSnapshotChange: (next: FlowProjectSnapshot | null) => void
  onImagesReload: () => Promise<void>
  onPreviewMedia: (item: FlowMediaViewerItem) => void
  onOpenExtensionModal: () => void
}) {
  const api = getAtlasApi()
  const { push, pushError } = useToast()

  const [addingTag, setAddingTag] = useState(false)
  const [newTagName, setNewTagName] = useState('')
  const [copyFromId, setCopyFromId] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [importingFolder, setImportingFolder] = useState(false)
  const [confirmAutoApproval, setConfirmAutoApproval] = useState(false)
  const [savingAutoApproval, setSavingAutoApproval] = useState(false)
  const autoApproval = Boolean(snapshot?.autoApproveFolderReferences)

  const tags = snapshot?.tags ?? []
  const otherProjects = useMemo(
    () => allProjects.filter((p) => p.id !== projectId),
    [allProjects, projectId],
  )

  async function handleCreateTag() {
    if (!newTagName.trim()) return
    try {
      const next = await api.flowStudio.upsertTag({
        projectId,
        name: newTagName.trim(),
      })
      onSnapshotChange(next)
      setNewTagName('')
      setAddingTag(false)
      await onImagesReload()
      push('Tag criada.', 'success')
    } catch (error) {
      pushError(error, 'Não foi possível criar a tag.')
    }
  }

  async function handleAddTagImages(tag: FlowReferenceTag) {
    try {
      const picked = await api.dialog.selectImages({ projectId, title: 'Selecionar referências do projeto' })
      if (!picked || picked.length === 0) return
      const next = await api.flowStudio.upsertTag({
        projectId,
        name: tag.name,
        alias: tag.alias,
        imagePaths: [...tag.imagePaths, ...picked],
      })
      onSnapshotChange(next)
      await onImagesReload()
      push(`Referência adicionada em [${tag.name}].`, 'success')
    } catch (error) {
      pushError(error, 'Não foi possível adicionar imagem.')
    }
  }

  async function handleRemoveTagImage(tag: FlowReferenceTag, imgPath: string) {
    try {
      const next = await api.flowStudio.upsertTag({
        projectId,
        name: tag.name,
        alias: tag.alias,
        imagePaths: tag.imagePaths.filter((p) => p !== imgPath),
      })
      onSnapshotChange(next)
      await onImagesReload()
    } catch (error) {
      pushError(error, 'Não foi possível remover a imagem.')
    }
  }

  async function handleRemoveTag(tag: FlowReferenceTag) {
    try {
      const next = await api.flowStudio.removeTag({ projectId, tagId: tag.id })
      onSnapshotChange(next)
      await onImagesReload()
    } catch (error) {
      pushError(error, 'Não foi possível remover a tag.')
    }
  }

  async function handleSyncFolder() {
    setSyncing(true)
    try {
      const next = await api.flowStudio.syncFolder(projectId)
      onSnapshotChange(next)
      await onImagesReload()
      push('Pasta do projeto escaneada e referências atualizadas.', 'success')
    } catch (error) {
      pushError(error, 'Não foi possível escanear a pasta.')
    } finally {
      setSyncing(false)
    }
  }

  async function changeAutoApproval(enabled: boolean) {
    if (savingAutoApproval) return
    setSavingAutoApproval(true)
    try {
      const next = await api.flowStudio.setFolderAutoApproval({ projectId, enabled })
      onSnapshotChange(next)
      await onImagesReload()
      setConfirmAutoApproval(false)
      push(enabled ? 'Aprovação automática ativada para esta pasta.' : 'Aprovação automática desativada para novas referências.', 'success')
    } catch (error) {
      pushError(error, 'Não foi possível alterar a aprovação automática.')
    } finally {
      setSavingAutoApproval(false)
    }
  }

  async function handleImportFolder() {
    if (importingFolder) return
    setImportingFolder(true)
    try {
      const result = await api.flowVideo.importReferenceFolder(projectId)
      if (!result) return
      onSnapshotChange(result.snapshot)
      await onImagesReload()
      if (!result.imported && !result.alreadyRegistered) {
        push('Nenhuma imagem PNG, JPG ou WebP encontrada na pasta.')
      } else {
        push(`${result.imported} novas referências · ${result.alreadyRegistered} já cadastradas.`, 'success')
      }
    } catch (error) {
      pushError(error, 'Não foi possível importar as referências da pasta.')
    } finally {
      setImportingFolder(false)
    }
  }

  async function handleCopyFromProject(sourceProjectId: string) {
    if (!sourceProjectId) return
    try {
      const next = await api.flowStudio.copyTagsFromProject({
        sourceProjectId,
        targetProjectId: projectId,
      })
      onSnapshotChange(next)
      setCopyFromId('')
      await onImagesReload()
      push('Referências copiadas para este projeto.', 'success')
    } catch (error) {
      pushError(error, 'Falha ao copiar referências.')
    }
  }

  async function updateMeta(
    item: FlowProjectImageItem,
    patch: {
      approvalStatus?: FlowImageApprovalStatus
      reusable?: boolean
      type?: FlowImageRefType
      uploadRightsConsented?: boolean
    },
  ) {
    try {
      await api.flowVideo.updateImageMeta({ imageId: item.id, patch })
      await onImagesReload()
    } catch (error) {
      pushError(error, 'Não foi possível atualizar a referência.')
    }
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 px-5 py-6 lg:px-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-text">Referências do projeto</h2>
          <p className="text-xs text-muted">
            Referências identificadas na pasta são cadastradas automaticamente. Ative a aprovação da pasta para autorizar o uso de novas referências no Flow sem importar uma por uma.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            icon={<Plug className="h-3.5 w-3.5" />}
            onClick={onOpenExtensionModal}
            className="h-8 px-2.5 text-xs"
          >
            {bridgeStatus?.extensionConnected ? 'Ponte Chrome conectada' : 'Ponte Chrome (opcional)'}
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={importingFolder}
            icon={<FolderOpen className="h-3.5 w-3.5" />}
            onClick={() => void handleImportFolder()}
            className="h-8 px-3 text-xs"
            title="Importar todas as imagens PNG, JPG e WebP da pasta selecionada. Tags reconhecidas serão agrupadas automaticamente."
          >
            {importingFolder ? 'Importando…' : 'Importar pasta'}
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={!snapshot?.projectFolderPath || syncing}
            icon={<RefreshCw className={cn('h-3.5 w-3.5', syncing && 'animate-spin')} />}
            onClick={() => void handleSyncFolder()}
            className="h-8 px-3 text-xs"
          >
            Buscar na pasta
          </Button>
        </div>
      </div>

      {/* Tags / Shortcuts */}
      <section className="space-y-3 rounded-xl border border-border-soft bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Tag className="h-4 w-4 text-muted" />
            <h3 className="text-xs font-semibold text-muted">
              Atalhos por Tag ([cantor], [banda], [cenario], [microfone])
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {otherProjects.length > 0 && (
              <select
                value={copyFromId}
                onChange={(e) => {
                  const val = e.target.value
                  setCopyFromId(val)
                  if (val) void handleCopyFromProject(val)
                }}
                className="h-8 rounded-lg border border-border-soft bg-input px-2.5 text-xs text-muted outline-none focus:border-accent"
              >
                <option value="">Copiar tags de outro projeto…</option>
                {otherProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}

            {addingTag ? (
              <div className="flex items-center gap-1.5">
                <input
                  value={newTagName}
                  onChange={(e) => setNewTagName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleCreateTag()
                    if (e.key === 'Escape') setAddingTag(false)
                  }}
                  placeholder="ex: personagem"
                  autoFocus
                  className="h-8 w-36 rounded-lg border border-border bg-input px-2.5 text-xs text-text outline-none focus:border-accent"
                />
                <Button type="button" variant="primary" onClick={() => void handleCreateTag()} className="h-8 px-3 text-xs">
                  Criar
                </Button>
                <button
                  type="button"
                  onClick={() => setAddingTag(false)}
                  className="rounded-lg p-1.5 text-muted hover:bg-hover"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <Button
                type="button"
                variant="secondary"
                icon={<Plus className="h-3.5 w-3.5" />}
                onClick={() => setAddingTag(true)}
                className="h-8 px-3 text-xs"
              >
                Nova tag
              </Button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {tags.map((tag) => (
            <div
              key={tag.id}
              className="flex flex-col gap-2.5 rounded-xl border border-border-soft bg-topbar/75 p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-semibold text-accent">[{tag.name}]</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void handleAddTagImages(tag)}
                    className="inline-flex items-center gap-1 rounded-md border border-border-soft bg-elevated px-2 py-1 text-xs text-text hover:bg-hover"
                  >
                    <ImagePlus className="h-3 w-3" /> Foto
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRemoveTag(tag)}
                    className="rounded p-1 text-muted hover:bg-danger/12 hover:text-danger"
                    title="Remover tag"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {tag.imagePaths.length === 0 ? (
                <button
                  type="button"
                  onClick={() => void handleAddTagImages(tag)}
                  className="flex h-16 items-center justify-center rounded-lg border border-dashed border-border text-xs text-muted transition hover:border-accent/50 hover:text-text"
                >
                  + Adicionar imagem
                </button>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {tag.imagePaths.map((imgPath) => {
                    const url = atlasFlowMediaUrl(imgPath)
                    return (
                      <div
                        key={imgPath}
                        className="group relative h-14 w-14 overflow-hidden rounded-lg border border-border-soft bg-cinema-stage"
                      >
                        {url && (
                          <button
                            type="button"
                            onClick={() =>
                              onPreviewMedia({
                                kind: 'image',
                                title: `[${tag.name}]`,
                                filePath: imgPath,
                              })
                            }
                            className="h-full w-full"
                          >
                            <img src={url} alt={tag.name} className="h-full w-full object-cover" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleRemoveTagImage(tag, imgPath)}
                          className="absolute right-0.5 top-0.5 rounded-full bg-topbar/90 p-0.5 text-ivory opacity-0 transition group-hover:opacity-100"
                          title="Remover foto"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Unified Images Registry with Consent & Approval */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-muted">
            Mídias registradas no projeto ({images.length})
          </h3>
          <button type="button" disabled={!snapshot?.folderExists || savingAutoApproval}
            onClick={() => autoApproval ? void changeAutoApproval(false) : setConfirmAutoApproval(true)}
            aria-pressed={autoApproval}
            title={autoApproval ? 'Desativar aprovação automática de novas referências (as autorizações existentes são mantidas)' : 'Autorizar referências identificadas na pasta vinculada'}
            className={cn('inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs transition-colors disabled:opacity-50',
              autoApproval ? 'border-accent/30 bg-accent/10 text-accent' : 'border-border bg-elevated text-muted hover:text-text')}>
            <ShieldCheck className="h-3.5 w-3.5" />
            {autoApproval ? 'Aprovação automática ativa' : 'Ativar aprovação automática'}
          </button>
        </div>

        {images.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-card/60 p-10 text-center text-xs text-muted">
            Nenhuma referência ou imagem aprovada cadastrada neste projeto ainda.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {images.map((item) => {
              const url = atlasFlowMediaUrl(item.localPath, 360)
              return (
                <div
                  key={item.id}
                  className="flex flex-col gap-2 rounded-xl border border-border-soft bg-card p-3"
                >
                  <button
                    type="button"
                    onClick={() =>
                      onPreviewMedia({
                        kind: 'image',
                        title: item.name,
                        filePath: item.localPath,
                        subtitle: `${item.type} · ${item.origin}`,
                      })
                    }
                    className="relative aspect-video overflow-hidden rounded-lg bg-cinema-stage"
                  >
                    {url && <img src={url} alt={item.name} loading="lazy" decoding="async" className="h-full w-full object-cover" />}
                    {!item.exists && (
                      <span className="absolute inset-0 flex items-center justify-center bg-black/75 text-xs text-danger">
                        Arquivo ausente no disco
                      </span>
                    )}
                  </button>

                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-ivory">{item.name}</p>
                    <p className="truncate text-xs text-muted-2">
                      {item.tagKey ? `[${item.tagKey}] · ` : ''}
                      {item.origin}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <select
                      aria-label={`Aprovação de ${item.name}`}
                      value={item.approvalStatus}
                      onChange={(e) =>
                        void updateMeta(item, {
                          approvalStatus: e.target.value as FlowImageApprovalStatus,
                        })
                      }
                      className="rounded-md border border-border-soft bg-input px-2 py-0.5 text-xs text-text outline-none"
                    >
                      <option value="approved">Aprovada</option>
                      <option value="pending">Pendente</option>
                      <option value="rejected">Rejeitada</option>
                    </select>

                    <button
                      type="button"
                      onClick={() => void updateMeta(item, { reusable: !item.reusable })}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium transition',
                        item.reusable
                          ? 'bg-accent/15 text-accent'
                          : 'bg-elevated text-muted',
                      )}
                    >
                      {item.reusable && <Check className="h-3 w-3" />}
                      Reúso
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        void updateMeta(item, {
                          uploadRightsConsented: !item.uploadRightsConsented,
                        })
                      }
                      title="Autorizar ou revogar envio desta referência ao Google Flow"
                      className={cn(
                        'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium transition',
                        item.uploadRightsConsented
                          ? 'bg-accent/15 text-accent'
                          : 'bg-caution/15 text-caution',
                      )}
                    >
                      <ShieldCheck className="h-3 w-3" />
                      {item.uploadRightsConsented ? 'Direitos ✓' : 'Autorizar upload'}
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>
      <ConfirmDialog open={confirmAutoApproval} title="Autorizar referências da pasta"
        message={`Você autoriza o uso no Flow das referências identificadas em ${snapshot?.projectFolderPath ?? 'esta pasta'} e nas subpastas de referências, incluindo futuras imagens com tags. Cenas numeradas, rejeições e decisões anteriores de revogação não são autorizadas automaticamente. Adicione somente imagens que você tem direito de enviar.`}
        confirmLabel="Ativar aprovação automática" onConfirm={() => changeAutoApproval(true)} onClose={() => setConfirmAutoApproval(false)} />
    </div>
  )
}
