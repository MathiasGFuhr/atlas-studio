import { useCallback, useEffect, useMemo, useState, type DragEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check, CheckCircle2, ClipboardPaste, Copy, Eraser, FileUp, Layers, Workflow } from 'lucide-react'
import { MUSIC_FLOW_STUDIO_PATH } from '@shared/workspaceCapabilities'
import { splitFlowPromptsByLipsyncImages, type LipsyncSceneImageState } from '@shared/flowPromptProgress'
import type { LipSyncSceneImagesSnapshot } from '@shared/lipSyncRefs'
import { parseFlowPromptsForImport } from '@shared/scenePromptImport'
import type { Project } from '@shared/types'
import { Button } from '../components/Button'
import { PageHeader } from '../components/PageHeader'
import { PageShell } from '../components/PageShell'
import { useToast } from '../components/Toast'
import { useOptionalActiveProject } from '../hooks/useActiveProject'
import { getAtlasApi } from '../lib/api'
import { environmentBreadcrumb } from '../lib/environments'
import {
  onFlowSourceChanged,
  readFlowSource,
  readLipsyncProjectId,
  writeFlowSource,
  writeLipsyncProjectId,
} from '../lib/flowPromptSource'
import { cn } from '../lib/utils'

/** Rede de segurança de baixa frequência caso o sistema de arquivos (ex.: pasta de rede) perca um evento do watcher nativo. */
const LIPSYNC_FALLBACK_SYNC_MS = 15_000

function sceneLabel(number: number): string {
  return `Cena ${String(number).padStart(2, '0')}`
}

/**
 * Extrai os prompts FLOW — IMAGEM de um documento de direção e deixa copiar cena a cena para colar no
 * Google Flow. Conforme as imagens chegam no projeto da aba Lipsync, o prompt daquela cena sai da lista.
 */
export function FlowPromptsPage() {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const activeProject = useOptionalActiveProject()
  const { push, pushError } = useToast()
  const [projects, setProjects] = useState<Project[]>([])
  const [localProjectId, setLocalProjectId] = useState(readLipsyncProjectId)
  const projectId = activeProject ? activeProject.activeProjectId : localProjectId
  const [source, setSource] = useState(() => readFlowSource(projectId))
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [copiedAll, setCopiedAll] = useState(false)
  const [draggingFile, setDraggingFile] = useState(false)
  const [lipsyncScenes, setLipsyncScenes] = useState<LipsyncSceneImageState[]>([])
  const [folderSceneNumbers, setFolderSceneNumbers] = useState<number[]>([])
  const [showDone, setShowDone] = useState(false)

  const projectList = activeProject ? activeProject.projects : projects

  // Recarrega o documento exclusivo do projeto sempre que a aba ativa mudar.
  useEffect(() => {
    setSource(readFlowSource(projectId))
    setCopiedId(null)
    setCopiedAll(false)
  }, [projectId])

  useEffect(() => {
    return onFlowSourceChanged((changedProjectId) => {
      if (!projectId || changedProjectId !== projectId) return
      const latest = readFlowSource(projectId)
      setSource((current) => (current === latest ? current : latest))
    })
  }, [projectId])

  const prompts = useMemo(() => parseFlowPromptsForImport(source), [source])
  const { pending, done } = useMemo(
    () => splitFlowPromptsByLipsyncImages(prompts, lipsyncScenes, folderSceneNumbers),
    [prompts, lipsyncScenes, folderSceneNumbers],
  )
  const doneNumbers = useMemo(() => new Set(done.map((entry) => entry.number)), [done])
  const listed = showDone ? prompts : pending

  useEffect(() => {
    if (activeProject) return
    let active = true
    void api.projects
      .list({ projectType: 'music' })
      .then((list) => {
        if (!active) return
        setProjects(list)
        setLocalProjectId((current) => (current && list.some((p) => p.id === current) ? current : list[0]?.id ?? ''))
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [api, activeProject])

  const applySceneImagesSnapshot = useCallback((snapshot: LipSyncSceneImagesSnapshot) => {
    setLipsyncScenes((current) => {
      const next = snapshot.lipsyncScenes
      const same =
        current.length === next.length && current.every((scene, index) => scene.imagePath === next[index]!.imagePath)
      return same ? current : next
    })
    setFolderSceneNumbers((current) => {
      const next = snapshot.folderSceneNumbers
      const same = current.length === next.length && current.every((n, index) => n === next[index])
      return same ? current : next
    })
  }, [])

  const syncSceneImages = useCallback(async () => {
    if (!projectId) {
      setLipsyncScenes([])
      setFolderSceneNumbers([])
      return
    }
    try {
      if (typeof api.lipSyncRefs.watchSceneImages === 'function') {
        const snapshot = await api.lipSyncRefs.watchSceneImages(projectId)
        applySceneImagesSnapshot(snapshot)
        return
      }
      const refs = await api.lipSyncRefs.list({ projectId, status: 'active' })
      applySceneImagesSnapshot({
        projectId,
        lipsyncScenes: refs.map((ref) => ({ imagePath: ref.imagePath ?? '' })),
        folderSceneNumbers: [],
        readySceneNumbers: refs
          .map((ref, idx) => (ref.imagePath?.trim() ? idx + 1 : 0))
          .filter((n) => n > 0),
      })
    } catch {
      // Lipsync indisponível agora: mantém a última lista conhecida
    }
  }, [api, projectId, applySceneImagesSnapshot])

  // Watcher nativo em tempo real (pasta do projeto + banco do Lipsync) com push IPC instantâneo.
  // Atualiza a lista assim que `1.png` (ou imagem no Lipsync) é salva, sem recarregar nem trocar de aba.
  useEffect(() => {
    let active = true
    void syncSceneImages()
    const unsubscribe =
      typeof api.lipSyncRefs.onSceneImagesChanged === 'function'
        ? api.lipSyncRefs.onSceneImagesChanged((snapshot) => {
            if (!active || !projectId || snapshot.projectId !== projectId) return
            applySceneImagesSnapshot(snapshot)
          })
        : null
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void syncSceneImages()
    }, LIPSYNC_FALLBACK_SYNC_MS)
    const onFocus = () => void syncSceneImages()
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void syncSceneImages()
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      active = false
      unsubscribe?.()
      window.clearInterval(timer)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
      if (typeof api.lipSyncRefs.watchSceneImages === 'function') {
        void api.lipSyncRefs.watchSceneImages(null).catch(() => undefined)
      }
    }
  }, [api, projectId, syncSceneImages, applySceneImagesSnapshot])

  function updateSource(value: string) {
    setSource(value)
    writeFlowSource(value, projectId)
  }

  function applyImportedText(text: string, originLabel: string) {
    const cleaned = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
    if (!cleaned.trim()) {
      push(`${originLabel} está vazio.`)
      return
    }
    updateSource(cleaned)
    const count = parseFlowPromptsForImport(cleaned).length
    push(
      count === 0
        ? `${originLabel} carregado. Nenhum prompt Flow reconhecido ainda.`
        : count === 1
          ? `${originLabel} · 1 prompt Flow reconhecido.`
          : `${originLabel} · ${count} prompts Flow reconhecidos.`,
      count > 0 ? 'success' : undefined,
    )
  }

  async function pasteFromClipboard() {
    try {
      const text = (await api.system.readText()).trim()
      if (!text) {
        push('A área de transferência está vazia.')
        return
      }
      applyImportedText(text, 'Texto colado')
    } catch (error) {
      pushError(error, 'Não foi possível ler a área de transferência.')
    }
  }

  async function importFromFile() {
    try {
      const doc = await api.dialog.selectTextDocument({
        title: 'Documento de prompts Flow',
      })
      if (!doc) return
      applyImportedText(doc.text, doc.fileName)
    } catch (error) {
      pushError(error, 'Não foi possível abrir o documento.')
    }
  }

  function handleDragOver(event: DragEvent<HTMLElement>) {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    if (!draggingFile) setDraggingFile(true)
  }

  function handleDragLeave(event: DragEvent<HTMLElement>) {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
    setDraggingFile(false)
  }

  async function handleDrop(event: DragEvent<HTMLElement>) {
    setDraggingFile(false)
    const file = event.dataTransfer.files?.[0]
    if (!file) return
    event.preventDefault()
    if (file.size > 2 * 1024 * 1024) {
      push('O documento passa de 2 MB.', 'error')
      return
    }
    try {
      const text = await file.text()
      applyImportedText(text, file.name)
    } catch (error) {
      pushError(error, 'Não foi possível ler o arquivo arrastado.')
    }
  }

  async function copyPrompt(number: number, text: string) {
    try {
      await api.system.copyText(text)
      const id = String(number)
      setCopiedId(id)
      window.setTimeout(() => {
        setCopiedId((current) => (current === id ? null : current))
      }, 1600)
      push(`${sceneLabel(number)} copiada.`, 'success')
    } catch (error) {
      pushError(error, 'Não foi possível copiar o prompt.')
    }
  }

  async function copyAllPending() {
    if (pending.length === 0) {
      push('Nenhum prompt Flow faltando.')
      return
    }
    const text = pending.map((entry) => `${entry.number}- ${entry.text}`).join('\n\n')
    try {
      await api.system.copyText(text)
      setCopiedAll(true)
      window.setTimeout(() => setCopiedAll(false), 1600)
      push(
        pending.length === 1 ? 'Prompt Flow copiado.' : `${pending.length} prompts Flow copiados.`,
        'success',
      )
    } catch (error) {
      pushError(error, 'Não foi possível copiar os prompts.')
    }
  }

  function clearAll() {
    updateSource('')
    setCopiedId(null)
  }

  const statusText =
    prompts.length === 0
      ? 'Lista 1- 2- 3- ou documento CENA/CORTE/SCENE + bloco FLOW (.txt ou .md).'
      : pending.length === 0
        ? `Todas as ${prompts.length} cenas já têm imagem no Lipsync.`
        : `${pending.length} de ${prompts.length} prompts faltando · ${done.length} já com imagem no Lipsync.`

  return (
    <PageShell className="flex min-h-0 flex-col">
      <PageHeader
        breadcrumb={environmentBreadcrumb('music', 'Flow')}
        title="Prompts Flow"
        subtitle="Cole ou puxe do PC o documento de direção. Só o bloco FLOW — IMAGEM entra. Quando a imagem da cena chega no Lipsync, o prompt dela sai da lista."
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button type="button" variant="primary" icon={<Workflow className="h-3.5 w-3.5" />} onClick={() => navigate(MUSIC_FLOW_STUDIO_PATH)}>
          Abrir Atlas Flow
        </Button>
        <Button
          type="button"
          variant="secondary"
          icon={<ClipboardPaste className="h-3.5 w-3.5" />}
          onClick={() => void pasteFromClipboard()}
          data-testid="flow-paste-document"
        >
          Colar documento
        </Button>
        <Button
          type="button"
          variant="secondary"
          icon={<FileUp className="h-3.5 w-3.5" />}
          onClick={() => void importFromFile()}
        >
          Puxar do PC
        </Button>
        <Button
          type="button"
          variant="secondary"
          icon={copiedAll ? <Check className="h-3.5 w-3.5 text-accent" /> : <Copy className="h-3.5 w-3.5" />}
          disabled={pending.length === 0}
          onClick={() => void copyAllPending()}
        >
          {copiedAll ? 'Copiados' : 'Copiar os que faltam'}
        </Button>
        <Button
          type="button"
          variant="ghost"
          icon={<Eraser className="h-3.5 w-3.5" />}
          disabled={!source}
          onClick={clearAll}
        >
          Limpar
        </Button>
        <label className="ml-auto flex min-w-[14rem] items-center gap-2 text-xs text-muted">
          Projeto do Lipsync
          <select
            value={projectId}
            onChange={(event) => {
              const nextId = event.target.value
              if (activeProject) {
                activeProject.selectProject(nextId)
              } else {
                setLocalProjectId(nextId)
                writeLipsyncProjectId(nextId)
              }
            }}
            className="h-9 min-w-0 flex-1 rounded-xl border border-border bg-bg/50 px-2 text-sm text-text focus:border-accent/60 focus:outline-none"
            data-testid="flow-lipsync-project"
          >
            {projectList.length === 0 ? <option value="">Nenhum projeto</option> : null}
            {projectList.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted" data-testid="flow-prompts-status">
          {statusText}
        </p>
        {done.length > 0 ? (
          <label className="flex items-center gap-2 text-xs text-muted">
            <input
              type="checkbox"
              checked={showDone}
              onChange={(event) => setShowDone(event.target.checked)}
              className="accent-[var(--color-accent)]"
            />
            Mostrar as que já têm imagem
          </label>
        ) : null}
      </div>

      <div className="grid min-h-0 flex-1 gap-4 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
        <section
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={(event) => void handleDrop(event)}
          className={cn(
            'flex min-h-0 flex-col rounded-2xl border bg-card/50 p-3 transition-colors sm:p-4',
            draggingFile ? 'border-accent bg-accent/5' : 'border-border-soft',
          )}
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-muted" />
              <h2 className="text-sm font-medium text-text">Documento</h2>
            </div>
            <span className="text-[11px] text-muted-2">Cole, digite ou arraste um .txt / .md</span>
          </div>
          <textarea
            value={source}
            onChange={(event) => updateSource(event.target.value)}
            spellCheck={false}
            placeholder={
              'CORTE 01 — Título\nFLOW — IMAGEM\n/closeup /documentary — Photograph…\n\nCORTE 02 — …\nou a lista:\n\n1- prompt da cena 1'
            }
            className="min-h-[280px] flex-1 resize-none rounded-xl border border-border bg-bg/40 px-3 py-2.5 font-mono text-[12px] leading-relaxed text-text placeholder:text-muted-2 focus:border-accent/60 focus:outline-none xl:min-h-0"
          />
        </section>

        <section className="min-h-0 overflow-y-auto">
          {listed.length === 0 ? (
            <div className="flex h-full min-h-[220px] items-center justify-center rounded-2xl border border-dashed border-border-soft px-6 py-10 text-center">
              <p className="max-w-sm text-sm text-muted">
                {prompts.length === 0
                  ? 'Os prompts Flow aparecem aqui, um card por cena, com botão para copiar e colar no Google Flow.'
                  : 'Todas as cenas já têm imagem no Lipsync. Nada faltando para gerar no Flow.'}
              </p>
            </div>
          ) : (
            <ul className="grid grid-cols-1 gap-3" data-testid="flow-prompts-list">
              {listed.map((entry) => {
                const copied = copiedId === String(entry.number)
                const hasImage = doneNumbers.has(entry.number)
                return (
                  <li
                    key={entry.number}
                    className={cn(
                      'rounded-2xl border border-border-soft bg-card/60 p-3 sm:p-4',
                      hasImage && 'opacity-55',
                    )}
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted">
                        {sceneLabel(entry.number)}
                        {hasImage ? (
                          <span className="inline-flex items-center gap-1 normal-case tracking-normal text-accent">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            imagem no Lipsync
                          </span>
                        ) : null}
                      </p>
                      <button
                        type="button"
                        onClick={() => void copyPrompt(entry.number, entry.text)}
                        data-testid={`flow-copy-prompt-${entry.number}`}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs transition',
                          copied ? 'text-accent' : 'text-muted-2 hover:bg-elevated hover:text-text',
                        )}
                      >
                        {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        {copied ? 'Copiado' : 'Copiar'}
                      </button>
                    </div>
                    <pre className="whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed text-text">
                      {entry.text}
                    </pre>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </div>
    </PageShell>
  )
}
