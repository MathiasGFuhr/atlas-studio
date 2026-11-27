import { useMemo, useState } from 'react'
import {
  Check,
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
      const picked = await api.dialog.selectImages()
      if (!picked || picked.length === 0) return
      const next = await api.flowStudio.upsertTag({
        projectId,
        name: tag.name,
        alias: tag.alias,
        imagePaths: [...tag.imagePaths, ...picked],
      })
      onSnapshotChange(next)
      await onImagesReload()
      push(`Imagem adicionada em [${tag.name}].`, 'success')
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
            Fonte única compartilhada entre Imagens e Vídeos sem reupload. Direitos de upload permanecem desativados por padrão até autorização explícita.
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
      <section className="space-y-3 rounded-2xl border border-white/[0.06] bg-[#10151c] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Tag className="h-4 w-4 text-accent" />
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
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
                className="h-8 rounded-lg border border-white/[0.08] bg-[#090c10] px-2.5 text-xs text-muted outline-none focus:border-accent"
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
                  className="h-8 w-36 rounded-lg border border-white/[0.1] bg-[#090c10] px-2.5 text-xs text-text outline-none focus:border-accent"
                />
                <Button type="button" variant="primary" onClick={() => void handleCreateTag()} className="h-8 px-3 text-xs">
                  Criar
                </Button>
                <button
                  type="button"
                  onClick={() => setAddingTag(false)}
                  className="rounded-lg p-1.5 text-muted hover:bg-white/[0.06]"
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
              className="flex flex-col gap-2.5 rounded-xl border border-white/[0.06] bg-[#0b0f15] p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-semibold text-accent">[{tag.name}]</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void handleAddTagImages(tag)}
                    className="inline-flex items-center gap-1 rounded-md bg-white/[0.05] px-2 py-1 text-[11px] text-text hover:bg-white/[0.1]"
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
                  className="flex h-16 items-center justify-center rounded-lg border border-dashed border-white/[0.08] text-[11px] text-muted-2 transition hover:border-accent/50 hover:text-text"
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
                        className="group relative h-14 w-14 overflow-hidden rounded-lg border border-white/[0.08] bg-black/50"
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
                          className="absolute right-0.5 top-0.5 rounded-full bg-black/80 p-0.5 text-white opacity-0 transition group-hover:opacity-100"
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
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
            Mídias registradas no projeto ({images.length})
          </h3>
          {capabilities?.requiresUploadRightsConsent && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-accent/10 px-2.5 py-1 text-[11px] text-accent">
              <ShieldCheck className="h-3.5 w-3.5" />
              acceptUploadRights=false por padrão · Autorize por referência
            </span>
          )}
        </div>

        {images.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/[0.08] bg-[#10151c]/50 p-10 text-center text-xs text-muted">
            Nenhuma referência ou imagem aprovada cadastrada neste projeto ainda.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {images.map((item) => {
              const url = atlasFlowMediaUrl(item.localPath, 360)
              return (
                <div
                  key={item.id}
                  className="flex flex-col gap-2 rounded-2xl border border-white/[0.06] bg-[#10151c] p-3"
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
                    className="relative aspect-video overflow-hidden rounded-xl bg-black/50"
                  >
                    {url && <img src={url} alt={item.name} loading="lazy" decoding="async" className="h-full w-full object-cover" />}
                    {!item.exists && (
                      <span className="absolute inset-0 flex items-center justify-center bg-black/75 text-[11px] text-danger">
                        Arquivo ausente no disco
                      </span>
                    )}
                  </button>

                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-text">{item.name}</p>
                    <p className="truncate text-[10.5px] text-muted-2">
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
                      className="rounded-md border border-white/[0.08] bg-[#090c10] px-2 py-0.5 text-[10.5px] text-text outline-none"
                    >
                      <option value="approved">Aprovada</option>
                      <option value="pending">Pendente</option>
                      <option value="rejected">Rejeitada</option>
                    </select>

                    <button
                      type="button"
                      onClick={() => void updateMeta(item, { reusable: !item.reusable })}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-medium transition',
                        item.reusable
                          ? 'bg-accent/15 text-accent'
                          : 'bg-white/[0.05] text-muted',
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
                      title="Consentimento explícito de direitos para upload no Google Flow"
                      className={cn(
                        'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-medium transition',
                        item.uploadRightsConsented
                          ? 'bg-accent/15 text-accent'
                          : 'bg-amber-500/15 text-amber-300',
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
    </div>
  )
}
