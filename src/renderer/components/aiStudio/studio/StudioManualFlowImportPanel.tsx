import { useMemo, useState } from 'react'
import { CheckCircle2, FolderInput, FolderSearch, Video } from 'lucide-react'
import type {
  ManualFlowFolderScan,
  ManualFlowKit,
} from '@shared/aiStudio/manualFlowKit'
import { pad2 } from '@shared/aiStudio/manualFlowKit'
import { getAtlasApi } from '../../../lib/api'
import { LocalImageThumb } from '../AiStudioMediaPreview'
import { StudioButton, StudioPanel, StudioStatusBadge } from './studioDesign'

const FOLDER_STORAGE_PREFIX = 'atlas.aiStudio.manualFlowFolder.'

function loadRememberedFolder(runId: string): string | null {
  try {
    return window.localStorage.getItem(FOLDER_STORAGE_PREFIX + runId)
  } catch {
    return null
  }
}

function rememberFolder(runId: string, folder: string) {
  try {
    window.localStorage.setItem(FOLDER_STORAGE_PREFIX + runId, folder)
  } catch {
    /* ignora falha de armazenamento local */
  }
}

function fileName(p: string | null): string {
  return p ? (p.split(/[\\/]/).pop() ?? p) : ''
}

/**
 * Volta do Flow: o Atlas casa os arquivos com as cenas pelo número ou código e importa (aprovados, pois foram
 * escolhidos pelo usuário). O envio das performances ao ComfyUI fica na Produção de Mídia.
 */
export function StudioManualFlowImportPanel({
  kit,
  runId,
  onImported,
  onNotify,
}: {
  kit: ManualFlowKit
  runId: string
  onImported: () => void | Promise<void>
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
}) {
  const api = getAtlasApi()
  const [folder, setFolder] = useState<string | null>(() => {
    // Pastas lembradas do kit antigo (`05_Prompts/Flow_Manual`) dão lugar à `00_Flow`.
    const remembered = loadRememberedFolder(runId)
    return remembered && !/[\\/]05_Prompts[\\/]Flow_Manual$/i.test(remembered) ? remembered : kit.defaultExportFolder
  })
  const [scan, setScan] = useState<ManualFlowFolderScan | null>(null)
  const [busy, setBusy] = useState<'scan' | 'import' | null>(null)

  const pendingImports = useMemo(
    () =>
      (scan?.matches ?? []).filter(
        (m) => (m.imagePath && !m.imageAlreadyImported) || (m.videoPath && !m.videoAlreadyImported),
      ),
    [scan],
  )

  async function runScan(target: string) {
    setBusy('scan')
    try {
      const result = await api.aiStudio.scanManualFlowFolder({ runId, folderPath: target })
      setScan(result)
      if (result.matches.length === 0) {
        onNotify('Nenhum arquivo numerado de cena encontrado nesta pasta.', 'error')
      }
    } catch (err) {
      setScan(null)
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusy(null)
    }
  }

  async function handlePickFolder() {
    const picked = await api.dialog.selectFolder({
      title: 'Pasta com as imagens e vídeos gerados no Flow',
      defaultPath: folder ?? kit.defaultExportFolder ?? undefined,
    })
    if (!picked) return
    setFolder(picked)
    rememberFolder(runId, picked)
    await runScan(picked)
  }

  async function handleImport() {
    if (!folder || pendingImports.length === 0) return
    setBusy('import')
    try {
      const result = await api.aiStudio.importManualFlowFolder({
        runId,
        folderPath: folder,
        sceneNumbers: pendingImports.map((m) => m.sceneNumber),
      })
      setScan(result.scan)
      const parts = [
        result.importedFrames ? `${result.importedFrames} imagem(ns)` : '',
        result.importedVideos ? `${result.importedVideos} vídeo(s) de B-roll` : '',
      ].filter(Boolean)
      onNotify(
        result.errors.length > 0
          ? `Importado: ${parts.join(' e ') || 'nada'}. Falhas: ${result.errors.map((e) => `cena ${pad2(e.sceneNumber)} (${e.message})`).join('; ')}`
          : `Importado e aprovado: ${parts.join(' e ') || 'nada novo'}.`,
        result.errors.length > 0 ? 'error' : undefined,
      )
      await onImported()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusy(null)
    }
  }

  return (
    <StudioPanel
      testId="kit-import-panel"
      title="Volta do Flow"
      subtitle="O Atlas importa sozinho: performances em 00_Flow\Lipsync (01.png, 02.png... na ordem) e B-rolls em 00_Flow\Broll (01.png e 01.mp4...). As performances seguem para Produção de Mídia com o prompt do ComfyUI já preenchido."
      actions={
        <>
          {folder ? (
            <StudioButton size="xs" variant="subtle" loading={busy === 'scan'} onClick={() => void runScan(folder)}>
              <FolderSearch className="h-3 w-3" />
              Ler de novo
            </StudioButton>
          ) : null}
          <StudioButton size="xs" variant="secondary" disabled={busy !== null} onClick={() => void handlePickFolder()} testId="kit-pick-folder">
            <FolderInput className="h-3 w-3" />
            Selecionar pasta
          </StudioButton>
        </>
      }
    >
      <div className="truncate text-[11px] text-muted" title={folder ?? ''}>
        {folder ? `Pasta: ${folder}` : 'Nenhuma pasta escolhida.'}
      </div>

      {scan ? (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
            <StudioStatusBadge compact tone="info" label={`${scan.matches.length} cena(s) encontrada(s)`} />
            <StudioStatusBadge
              compact
              tone={pendingImports.length > 0 ? 'active' : 'neutral'}
              label={`${pendingImports.length} com arquivo novo`}
            />
            {scan.missingSceneNumbers.length > 0 ? (
              <StudioStatusBadge
                compact
                tone="warning"
                label={`Sem arquivo: ${scan.missingSceneNumbers.map(pad2).join(', ')}`}
              />
            ) : null}
            {scan.unknownEntries.length > 0 ? (
              <span title={scan.unknownEntries.join('\n')}>
                {scan.unknownEntries.length} item(ns) com número fora do storyboard ignorado(s)
              </span>
            ) : null}
          </div>

          {scan.matches.length > 0 ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" data-testid="kit-scan-grid">
              {scan.matches.map((m) => {
                const isNew = (m.imagePath && !m.imageAlreadyImported) || (m.videoPath && !m.videoAlreadyImported)
                return (
                  <div key={m.sceneNumber} className="overflow-hidden rounded-lg border border-border-soft bg-elevated/40">
                    <div className="relative aspect-video bg-[#090e13]">
                      <LocalImageThumb
                        filePath={m.imagePath}
                        alt={`Cena ${m.sceneNumber}`}
                        thumbWidth={320}
                        className="h-full w-full object-cover"
                        emptyLabel="Sem imagem"
                      />
                      <span className="absolute left-1.5 top-1.5 rounded bg-black/65 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-white">
                        {pad2(m.sceneNumber)} · {m.sceneCode}
                      </span>
                    </div>
                    <div className="space-y-1 px-2 py-1.5 text-[10px]">
                      {m.isBroll ? (
                        <div className={`flex items-center gap-1 ${m.videoPath ? 'text-muted' : 'text-warning'}`}>
                          <Video className="h-3 w-3 shrink-0" />
                          <span className="truncate">{m.videoPath ? fileName(m.videoPath) : 'Falta o vídeo'}</span>
                        </div>
                      ) : null}
                      <StudioStatusBadge compact tone={isNew ? 'active' : 'success'} label={isNew ? 'Novo' : 'Já importado'} />
                    </div>
                  </div>
                )
              })}
            </div>
          ) : null}

          <div className="flex justify-end">
            <StudioButton
              size="sm"
              variant="primary"
              disabled={pendingImports.length === 0 || busy !== null}
              loading={busy === 'import'}
              onClick={() => void handleImport()}
              testId="kit-import"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Importar e aprovar {pendingImports.length > 0 ? `(${pendingImports.length})` : ''}
            </StudioButton>
          </div>
        </div>
      ) : null}

    </StudioPanel>
  )
}
