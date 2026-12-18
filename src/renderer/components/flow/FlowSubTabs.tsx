import { useMemo, useState } from 'react'
import {
  Check,
  Download,
  Eye,
  FileJson,
  FolderOpen,
  Image as ImageIcon,
  Search,
} from 'lucide-react'
import type {
  FlowImageApprovalStatus,
  FlowImageRefType,
  FlowProjectImageItem,
  FlowVideoWorkspaceSnapshot,
} from '@shared/flowVideo'
import type { Project } from '@shared/types'
import { Button } from '../Button'
import { useToast } from '../Toast'
import { getAtlasApi } from '../../lib/api'
import { cn } from '../../lib/utils'
import { Film } from 'lucide-react'
import { atlasFlowMediaUrl } from './flowDesignHelpers'
import type { FlowMediaPreviewTarget } from './FlowMediaPreviewModal'
import { selectedFlowBatchAssetIds, type FlowDownloadTask } from '@shared/flowAssetDownload'

export function FlowProjectsSubTab({
  projects,
  activeProjectId,
  onSelectProject,
  onOpenTab,
}: {
  projects: Project[]
  activeProjectId: string
  onSelectProject: (projectId: string) => void
  onOpenTab: (tab: 'images' | 'videos') => void
}) {
  const api = getAtlasApi()
  const { pushError } = useToast()

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-text">Projetos no Atlas Flow</h2>
          <p className="text-xs text-muted">
            Selecione o projeto ativo para sincronizar referências da aba Images e gerenciar lotes na aba Vídeos.
          </p>
        </div>
      </div>

      {projects.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border-soft bg-card/40 p-10 text-center text-sm text-muted">
          Nenhum projeto encontrado no Atlas Flow. Crie um novo projeto na aba Flow para começar.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {projects.map((p) => {
            const isActive = p.id === activeProjectId
            return (
              <div
                key={p.id}
                className={cn(
                  'flex flex-col justify-between gap-3 rounded-2xl border p-4 transition',
                  isActive
                    ? 'border-accent/60 bg-accent/10'
                    : 'border-border-soft bg-card/60 hover:border-border',
                )}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="truncate text-sm font-semibold text-text">{p.name}</h3>
                    {isActive && (
                      <span className="rounded-md bg-accent px-2 py-0.5 text-xs font-semibold text-on-accent">
                        Ativo
                      </span>
                    )}
                  </div>
                  {p.channelName && <p className="mt-0.5 text-xs text-muted">{p.channelName}</p>}
                  <p className="mt-2 truncate font-mono text-xs text-muted-2" title={p.projectFolderPath ?? ''}>
                    {p.projectFolderPath || 'Pasta raiz não vinculada'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant={isActive ? 'secondary' : 'primary'}
                    onClick={() => {
                      onSelectProject(p.id)
                      onOpenTab('videos')
                    }}
                  >
                    Abrir Vídeos
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      onSelectProject(p.id)
                      onOpenTab('images')
                    }}
                  >
                    Images
                  </Button>
                  {p.projectFolderPath && (
                    <Button
                      type="button"
                      variant="ghost"
                      icon={<FolderOpen className="h-3.5 w-3.5" />}
                      onClick={() =>
                        void api.system.openPath(p.projectFolderPath!).catch((e) => pushError(e, 'Falha ao abrir pasta.'))
                      }
                    >
                      Pasta
                    </Button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export function FlowDownloadsSubTab({
  workspace,
  onPreviewMedia,
  onDownloadAssets,
  downloadTasks = [],
  onRetryDownload,
}: {
  onRetryDownload?: (assetId: string) => void
  downloadTasks?: FlowDownloadTask[]
  workspace: FlowVideoWorkspaceSnapshot | null
  onPreviewMedia: (target: FlowMediaPreviewTarget) => void
  onDownloadAssets: (assetIds: string[]) => void
}) {
  const api = getAtlasApi()
  const { push, pushError } = useToast()
  const [exportingBatchId, setExportingBatchId] = useState<string | null>(null)
  const [visibleAssetsCount, setVisibleAssetsCount] = useState(36)

  if (!workspace) {
    return (
      <div className="rounded-2xl border border-dashed border-border-soft p-8 text-center text-sm text-muted">
        Selecione um projeto para visualizar e exportar os arquivos gerados.
      </div>
    )
  }

  const allAssets = workspace.batches.flatMap((batch) =>
    batch.scenes.flatMap((scene) =>
      scene.assets.map((asset) => ({
        batch,
        scene,
        asset,
      })),
    ),
  )

  // Exportação de cópias com metadados continua disponível separadamente do download numerado.
  async function exportArchive(batchId: string) {
    setExportingBatchId(batchId)
    try {
      const result = await api.flowVideo.exportBatch({ batchId, includeMetadata: true })
      if (result) push(`Arquivo de exportação: ${result.exportedFiles.length} mídia(s) e JSON(s).`, 'success')
    } catch (error) {
      pushError(error, 'Falha ao exportar cópia do lote.')
    } finally { setExportingBatchId(null) }
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-5 px-5 py-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-text">Downloads e Exportação</h2>
          <p className="text-xs text-muted">
            Baixe imagens, vídeos ou as versões selecionadas de um lote na resolução disponível.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {workspace.batches.map((b) => (
            <div key={b.id} className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="secondary"
              disabled={selectedFlowBatchAssetIds(b).length === 0}
              icon={<Download className="h-3.5 w-3.5" />}
              onClick={() => onDownloadAssets(selectedFlowBatchAssetIds(b))}
              className="h-8 px-3 text-xs"
            >
              {`Baixar ${b.title}`}
            </Button>
            <Button type="button" variant="ghost" disabled={exportingBatchId !== null || !selectedFlowBatchAssetIds(b).length}
              icon={<FileJson className="h-3.5 w-3.5" />} onClick={() => void exportArchive(b.id)} className="h-8 px-2 text-xs">
              {exportingBatchId === b.id ? 'Exportando…' : 'Cópia + JSON'}
            </Button>
            </div>
          ))}
        </div>
      </div>

      {downloadTasks.length > 0 && (
        <section aria-label="Fila de downloads" className="space-y-2 rounded-xl border border-border-soft bg-card p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-text">Fila de downloads</h3>
            <span role="status" className="text-xs tabular-nums text-muted">
              {downloadTasks.filter(task => task.status === 'completed').length} salvos · {downloadTasks.filter(task => task.status === 'running' || task.status === 'queued').length} em andamento · {downloadTasks.filter(task => task.status === 'failed').length} falhas
            </span>
          </div>
          <div className="max-h-72 overflow-y-auto divide-y divide-border-soft">
            {[...downloadTasks].sort((a, b) => ['running', 'queued', 'failed', 'completed'].indexOf(a.status) - ['running', 'queued', 'failed', 'completed'].indexOf(b.status)).map(task => (
              <div key={task.id} className="flex flex-wrap items-start justify-between gap-2 px-1 py-2 text-xs">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-text">Cena {String(task.sceneNumber).padStart(2, '0')} · {task.kind === 'image' ? 'Imagem' : 'Vídeo'} · {task.quality === 'saved' ? 'Arquivo salvo' : task.quality.toUpperCase()}</p>
                  {task.filePath && <p title={task.filePath} className="mt-0.5 truncate text-muted">{task.filePath}</p>}
                  {task.error && <p className="mt-0.5 break-words text-danger">{task.error}</p>}
                </div>
                <span className={cn('shrink-0 font-medium', task.status === 'failed' ? 'text-danger' : task.status === 'completed' ? 'text-success' : task.status === 'running' ? 'text-info' : 'text-muted')}>
                  {task.status === 'queued' ? 'Na fila' : task.status === 'running' ? 'Baixando…' : task.status === 'completed' ? 'Salvo' : 'Falhou'}
                </span>
                {task.status === 'failed' && <button type="button" onClick={() => onRetryDownload ? onRetryDownload(task.assetId) : onDownloadAssets([task.assetId])} className="text-accent hover:underline">Tentar novamente</button>}
              </div>
            ))}
          </div>
        </section>
      )}

      {allAssets.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card/60 p-10 text-center text-xs text-muted">
          Nenhum arquivo de imagem ou vídeo gerado neste projeto ainda.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {allAssets.slice(0, visibleAssetsCount).map(({ batch, scene, asset }) => {
              const isImage = asset.kind === 'generated_image'
              const url = atlasFlowMediaUrl(asset.filePath, isImage ? 360 : undefined)
              const kindLabel =
                asset.kind === 'generated_image'
                  ? 'Imagem gerada'
                  : asset.kind === 'animated_video'
                    ? 'Vídeo animado'
                    : 'Vídeo direto'
              return (
                <div
                  key={asset.id}
                  className="flex flex-col gap-2.5 rounded-xl border border-border-soft bg-card p-3"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-ivory">
                      {batch.title} · Cena {String(scene.sceneNumber).padStart(2, '0')} · v{asset.version}
                    </span>
                    <div className="flex items-center gap-1">
                      <span className="rounded border border-border-soft bg-elevated px-2 py-0.5 text-xs text-muted">{kindLabel}</span>
                      {asset.isMock && (
                        <span className="rounded border border-caution/30 bg-caution/15 px-1.5 py-0.5 text-xs font-semibold text-caution">
                          SIMULADO
                        </span>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      onPreviewMedia({
                        kind: isImage ? 'image' : 'video',
                        title: `Cena ${String(scene.sceneNumber).padStart(2, '0')} · ${kindLabel}`,
                        filePath: asset.filePath,
                        isMock: asset.isMock,
                        asset,
                        sceneId: scene.id,
                      })
                    }
                    className="relative aspect-video overflow-hidden rounded-lg border border-border-soft bg-cinema-stage"
                  >
                    {isImage ? (
                      url && (
                        <img
                          src={url}
                          alt={kindLabel}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover"
                        />
                      )
                    ) : (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 text-xs text-muted">
                        <Film className="h-5 w-5 text-muted/80" />
                        <span>{kindLabel} · Abrir prévia</span>
                      </div>
                    )}
                  </button>

                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-xs text-muted-2" title={asset.filePath}>
                      {asset.filePath}
                    </span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        type="button"
                        variant="secondary"
                        icon={<Download className="h-3.5 w-3.5" />}
                        onClick={() => onDownloadAssets([asset.id])}
                      >
                        Baixar
                      </Button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
          {visibleAssetsCount < allAssets.length && (
            <div className="flex justify-center pt-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setVisibleAssetsCount((n) => Math.min(allAssets.length, n + 48))}
              >
                Carregar mais downloads ({allAssets.length - visibleAssetsCount} restantes)
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  )
}

export function FlowLibrarySubTab({
  workspace,
  onWorkspaceChange,
  onPreviewMedia,
}: {
  workspace: FlowVideoWorkspaceSnapshot | null
  onWorkspaceChange: (next: FlowVideoWorkspaceSnapshot) => void
  onPreviewMedia: (target: FlowMediaPreviewTarget) => void
}) {
  const api = getAtlasApi()
  const { pushError } = useToast()
  const [query, setQuery] = useState('')
  const [typeFilter, setTypeFilter] = useState<'all' | FlowImageRefType>('all')
  const [approvalFilter, setApprovalFilter] = useState<'all' | FlowImageApprovalStatus>('all')
  const [visibleLibCount, setVisibleLibCount] = useState(36)

  const filteredImages = useMemo(() => {
    const imgs = workspace?.images ?? []
    const q = query.trim().toLowerCase()
    return imgs.filter((img) => {
      if (typeFilter !== 'all' && img.type !== typeFilter) return false
      if (approvalFilter !== 'all' && img.approvalStatus !== approvalFilter) return false
      if (q && !img.name.toLowerCase().includes(q) && !(img.tagKey ?? '').toLowerCase().includes(q)) return false
      return true
    })
  }, [workspace, query, typeFilter, approvalFilter])

  if (!workspace) {
    return (
      <div className="rounded-2xl border border-dashed border-border-soft p-8 text-center text-sm text-muted">
        Selecione um projeto para abrir a Biblioteca de Mídias.
      </div>
    )
  }

  async function updateMeta(
    image: FlowProjectImageItem,
    patch: { approvalStatus?: FlowImageApprovalStatus; reusable?: boolean; type?: FlowImageRefType },
  ) {
    try {
      await api.flowVideo.updateImageMeta({ imageId: image.id, patch })
      const next = await api.flowVideo.getWorkspace({ projectId: workspace!.projectId })
      if (next) onWorkspaceChange(next)
    } catch (error) {
      pushError(error, 'Não foi possível atualizar a mídia.')
    }
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-5 px-5 py-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-text">Biblioteca de Mídias</h2>
          <p className="text-xs text-muted">
            Mídias aprovadas e reutilizáveis sincronizadas entre Imagens, Referências e Vídeos.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar na biblioteca…"
              className="h-8 rounded-lg border border-border-soft bg-input py-1.5 pl-8 pr-3 text-xs text-text outline-none focus:border-accent"
            />
          </div>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'all' | FlowImageRefType)}
            className="h-8 rounded-lg border border-border-soft bg-input px-2.5 py-1.5 text-xs text-text outline-none"
          >
            <option value="all">Todos os tipos</option>
            <option value="cantor">Cantor</option>
            <option value="banda">Banda</option>
            <option value="cenario">Cenário</option>
            <option value="microfone">Microfone</option>
            <option value="personagem">Personagem</option>
            <option value="objeto">Objeto</option>
            <option value="imagem_aprovada">Imagem aprovada</option>
          </select>
          <select
            value={approvalFilter}
            onChange={(e) => setApprovalFilter(e.target.value as 'all' | FlowImageApprovalStatus)}
            className="h-8 rounded-lg border border-border-soft bg-input px-2.5 py-1.5 text-xs text-text outline-none"
          >
            <option value="all">Todos os estados</option>
            <option value="approved">Aprovadas</option>
            <option value="pending">Pendentes</option>
            <option value="rejected">Rejeitadas</option>
          </select>
        </div>
      </div>

      {filteredImages.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card/60 p-10 text-center text-xs text-muted">
          <ImageIcon className="mx-auto mb-2 h-6 w-6 text-muted-2" />
          Nenhuma imagem encontrada para este filtro.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {filteredImages.slice(0, visibleLibCount).map((img) => {
              const thumb = atlasFlowMediaUrl(img.localPath, 360)
              return (
                <div key={img.id} className="flex flex-col gap-2 rounded-xl border border-border-soft bg-card p-3">
                  <button
                    type="button"
                    onClick={() =>
                      onPreviewMedia({
                        kind: 'image',
                        title: img.name,
                        filePath: img.localPath,
                        subtitle: `${img.type} · ${img.origin}`,
                      })
                    }
                    className="group relative aspect-video overflow-hidden rounded-lg border border-border-soft bg-cinema-stage"
                  >
                    {thumb && (
                      <img
                        src={thumb}
                        alt={img.name}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover"
                      />
                    )}
                    <span className="absolute right-2 top-2 rounded bg-topbar/90 p-1 text-ivory opacity-0 transition group-hover:opacity-100">
                      <Eye className="h-3.5 w-3.5" />
                    </span>
                  </button>

                  <div>
                    <p className="truncate text-xs font-semibold text-ivory">{img.name}</p>
                    <p className="text-xs text-muted-2">
                      Origem: {img.origin} {img.fileHash ? `· #${img.fileHash}` : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <select
                      value={img.approvalStatus}
                      onChange={(e) =>
                        void updateMeta(img, { approvalStatus: e.target.value as FlowImageApprovalStatus })
                      }
                      className="rounded-md border border-border-soft bg-input px-2 py-0.5 text-xs text-text"
                    >
                      <option value="approved">Aprovada</option>
                      <option value="pending">Pendente</option>
                      <option value="rejected">Rejeitada</option>
                    </select>

                    <button
                      type="button"
                      onClick={() => void updateMeta(img, { reusable: !img.reusable })}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium transition',
                        img.reusable
                          ? 'border-accent/40 bg-accent/15 text-accent'
                          : 'border-border-soft bg-topbar text-muted',
                      )}
                    >
                      {img.reusable && <Check className="h-3 w-3" />}
                      Reutilizável
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
          {visibleLibCount < filteredImages.length && (
            <div className="flex justify-center pt-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setVisibleLibCount((n) => Math.min(filteredImages.length, n + 48))}
              >
                Carregar mais mídias ({filteredImages.length - visibleLibCount} restantes)
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
