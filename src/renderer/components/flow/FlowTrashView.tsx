import { useState } from 'react'
import { Film, RotateCcw, Trash2 } from 'lucide-react'
import type { FlowTrashedAssetItem, FlowTrashedSceneItem } from '@shared/flowVideo'
import { Button } from '../Button'
import { ConfirmDialog } from '../Modal'
import { formatRelativeDate } from '../../lib/utils'
import { atlasFlowMediaUrl } from './flowDesignHelpers'

export function FlowTrashView({
  trashedScenes,
  trashedAssets,
  onRestoreScene,
  onPurgeScene,
  onRestoreAsset,
  onPurgeAsset,
}: {
  trashedScenes: FlowTrashedSceneItem[]
  trashedAssets: FlowTrashedAssetItem[]
  onRestoreScene: (sceneId: string) => Promise<void>
  onPurgeScene: (sceneId: string) => Promise<void>
  onRestoreAsset: (assetId: string) => Promise<void>
  onPurgeAsset: (assetId: string) => Promise<void>
}) {
  const [confirmPurge, setConfirmPurge] = useState<
    | { kind: 'scene'; id: string; label: string }
    | { kind: 'asset'; id: string; label: string }
    | null
  >(null)

  const total = trashedScenes.length + trashedAssets.length

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5 px-5 py-6 lg:px-8">
      <div>
        <h2 className="text-base font-semibold text-text">Lixeira ({total})</h2>
        <p className="text-xs text-muted">
          Cenas e versões removidas do workspace ficam aqui até você restaurar ou excluir definitivamente.
        </p>
      </div>

      {total === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.08] bg-[#10151c]/50 p-12 text-center">
          <Trash2 className="h-6 w-6 text-muted-2" />
          <p className="mt-2 text-xs text-muted">A lixeira deste projeto está vazia.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {trashedScenes.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
                Cenas removidas ({trashedScenes.length})
              </h3>
              <ul className="space-y-2">
                {trashedScenes.map(({ scene, batchTitle, deletedAt }) => (
                  <li
                    key={scene.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#10151c] p-3.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-xs font-medium text-text">
                        <span>
                          {batchTitle} · Cena {String(scene.sceneNumber).padStart(2, '0')}
                        </span>
                        <span className="text-[11px] text-muted-2">
                          removida {formatRelativeDate(deletedAt)}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-muted">
                        {scene.videoPrompt || scene.imagePrompt || scene.motionPrompt || 'Sem prompt'}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        icon={<RotateCcw className="h-3.5 w-3.5" />}
                        onClick={() => void onRestoreScene(scene.id)}
                        className="h-8 px-3 text-xs"
                      >
                        Restaurar
                      </Button>
                      <Button
                        type="button"
                        variant="danger"
                        icon={<Trash2 className="h-3.5 w-3.5" />}
                        onClick={() =>
                          setConfirmPurge({
                            kind: 'scene',
                            id: scene.id,
                            label: `Cena ${String(scene.sceneNumber).padStart(2, '0')}`,
                          })
                        }
                        className="h-8 px-3 text-xs"
                      >
                        Excluir
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {trashedAssets.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
                Mídias removidas ({trashedAssets.length})
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {trashedAssets.map(({ asset, sceneNumber, batchTitle, deletedAt }) => {
                  const url = atlasFlowMediaUrl(asset.filePath, 360)
                  const isImage = asset.kind === 'generated_image'
                  return (
                    <div
                      key={asset.id}
                      className="flex flex-col gap-2.5 rounded-xl border border-white/[0.06] bg-[#10151c] p-3"
                    >
                      <div className="relative aspect-video overflow-hidden rounded-lg bg-black/50">
                        {url &&
                          (isImage ? (
                            <img src={url} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover opacity-80" />
                          ) : (
                            <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-gradient-to-br from-[#0e1520] to-[#080b10] text-muted-2">
                              <Film className="h-5 w-5 text-accent/80" />
                              <span className="text-[10.5px]">Vídeo v{asset.version}</span>
                            </div>
                          ))}
                      </div>
                      <div className="text-xs">
                        <p className="font-medium text-text">
                          {batchTitle} · Cena {String(sceneNumber).padStart(2, '0')} · v{asset.version}
                        </p>
                        <p className="text-[11px] text-muted-2">
                          removida {formatRelativeDate(deletedAt)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="secondary"
                          icon={<RotateCcw className="h-3.5 w-3.5" />}
                          onClick={() => void onRestoreAsset(asset.id)}
                          className="h-8 flex-1 px-2.5 text-xs"
                        >
                          Restaurar
                        </Button>
                        <Button
                          type="button"
                          variant="danger"
                          onClick={() =>
                            setConfirmPurge({
                              kind: 'asset',
                              id: asset.id,
                              label: `Versão v${asset.version} da Cena ${String(sceneNumber).padStart(2, '0')}`,
                            })
                          }
                          className="h-8 px-2.5 text-xs"
                        >
                          Excluir
                        </Button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>
          )}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmPurge)}
        title="Excluir permanentemente"
        message={
          confirmPurge
            ? `Deseja remover "${confirmPurge.label}" definitivamente do registro do Atlas Flow?`
            : ''
        }
        confirmLabel="Excluir definitivamente"
        tone="danger"
        onConfirm={async () => {
          if (!confirmPurge) return
          const target = confirmPurge
          setConfirmPurge(null)
          if (target.kind === 'scene') await onPurgeScene(target.id)
          else await onPurgeAsset(target.id)
        }}
        onClose={() => setConfirmPurge(null)}
      />
    </div>
  )
}
