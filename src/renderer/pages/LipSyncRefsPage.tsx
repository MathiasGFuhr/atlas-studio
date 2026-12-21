import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  Clapperboard,
  ClipboardPaste,
  Copy,
  FolderInput,
  FolderPlus,
  ImagePlus,
  LayoutGrid,
  Library,
  Mic2,
  MoreHorizontal,
  Music2,
  Pause,
  Play,
  Plus,
  Replace,
  Trash2,
  Users,
} from 'lucide-react'
import type {
  InstrumentalChoice,
  LipSyncFolderScan,
  LipSyncRef,
  LipSyncSubject,
} from '@shared/lipSyncRefs'
import {
  LIPSYNC_SUBJECT_LABEL,
  applyInstrumentalChoices,
  comfyDurationSeconds,
  joinPromptTexts,
  lastLipSyncFolderSceneNumber,
  resolveInstrumentalChoice,
  reuseOpenProjectForFolder,
  scenesNeedingAutoInstrumentPrompt,
  scenesNeedingInstrument,
} from '@shared/lipSyncRefs'
import { findProjectByFolder } from '@shared/activeProjects'
import { COMFY_DOWNLOAD_SUBDIR, planComfyScenes } from '@shared/comfy'
import type { CustomPrompt } from '@shared/quickPrompts'
import {
  inspectScenePromptsForImport,
  looksLikeDirectionDoc,
  looksLikeFlowDirectionDoc,
  parseFlowPromptsForImport,
  parseScenePromptsForImport,
  stripLeadingSubtitleLines,
  type ScenePromptImportMode,
} from '@shared/scenePromptImport'
import { formatNumberedSceneTexts } from '@shared/songLyrics'
import type { Channel, Project } from '@shared/types'
import { PageHeader } from '../components/PageHeader'
import { PageShell } from '../components/PageShell'
import { Button } from '../components/Button'
import { ConfirmDialog, Modal } from '../components/Modal'
import { SavedPromptPicker } from '../components/SavedPromptPicker'
import { useOptionalActiveProject } from '../hooks/useActiveProject'
import { useComfyQueue } from '../hooks/useComfyQueue'
import { ComfyRunpodBar } from '../components/lipsync/ComfyRunpodBar'
import { LipSyncActionsMenu } from '../components/lipsync/LipSyncActionsMenu'
import {
  EMPTY_PROJECT_FORM,
  ProjectEditorModal,
  folderNameFromPath,
  type ProjectFormValues,
} from '../components/ProjectEditorModal'
import { getAtlasApi } from '../lib/api'
import { useToast } from '../components/Toast'
import { environmentBreadcrumb } from '../lib/environments'
import { notifyProjectsChanged, onProjectsChanged } from '../lib/projectEvents'
import {
  canAutoImportFlowSource,
  readFlowSource,
  readLipsyncProjectId,
  writeFlowSource,
  writeLipsyncProjectId,
} from '../lib/flowPromptSource'
import {
  clearDismissedInstrumentalScene,
  markInstrumentalScenesDismissed,
  readDismissedInstrumentalScenes,
  readSavedInstrumentalChoices,
  writeSavedInstrumentalChoice,
  writeSavedInstrumentalChoices,
} from '../lib/instrumentalChoices'
import { ApplyAllScenesPromptModal } from '../components/lipsync/ApplyAllScenesPromptModal'
import { InstrumentalScenesModal } from '../components/lipsync/InstrumentalScenesModal'
import { NumberedPromptsModal } from '../components/lipsync/NumberedPromptsModal'
import { cn } from '../lib/utils'

type SavedPromptTarget = { kind: 'scene'; id: string } | { kind: 'all' }

type Draft = {
  label: string
  prompt: string
  lyrics: string
  projectId: string
}

function toDraft(source: {
  label: string
  prompt: string
  lyrics?: string
  projectId: string | null
}): Draft {
  return {
    label: source.label,
    prompt: source.prompt,
    lyrics: source.lyrics ?? '',
    projectId: source.projectId ?? '',
  }
}

function isDirty(item: LipSyncRef, draft: Draft): boolean {
  return (
    draft.label !== item.label ||
    draft.prompt !== item.prompt ||
    draft.lyrics !== item.lyrics ||
    draft.projectId !== (item.projectId ?? '')
  )
}

function sceneNumber(index: number): string {
  return String(index + 1).padStart(2, '0')
}

/** URL atlas-media para ouvir um áudio local no modal de instrumento. */
function atlasAudioUrl(filePath: string | null | undefined): string | null {
  const value = filePath?.trim()
  if (!value) return null
  return `atlas-media://local/?p=${encodeURIComponent(value)}`
}

function folderExcerptByScene(scan: LipSyncFolderScan): Map<number, string> {
  const excerpts = new Map<number, string>()
  for (const excerpt of scan.excerpts ?? []) {
    const text = excerpt.text.trim()
    if (text) excerpts.set(excerpt.number, text)
  }
  for (const audio of scan.audios) {
    if (typeof audio.excerpt === 'string' && audio.excerpt.trim()) excerpts.set(audio.number, audio.excerpt.trim())
  }
  return excerpts
}

/** ComfyUI do documento de direção; o `prompt.txt` da pasta da cena passa por cima. */
function folderPromptByScene(scan: LipSyncFolderScan): Map<number, string> {
  const prompts = new Map<number, string>()
  const doc = scan.directionDoc?.text ?? ''
  if (doc && looksLikeDirectionDoc(doc)) {
    for (const entry of parseScenePromptsForImport(doc)) {
      const text = entry.text.trim()
      if (text) prompts.set(entry.number, text)
    }
  }
  for (const prompt of scan.prompts ?? []) {
    const text = stripLeadingSubtitleLines(prompt.text)
    if (text) prompts.set(prompt.number, text)
  }
  return prompts
}

function normalizeFolderPath(value: string): string {
  return value.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

/** Detecta o canal/cantor pela pasta vinculada ao canal ou pelo nome da pasta pai. */
function inferChannelIdFromFolder(folder: string, list: Channel[]): string | null {
  const target = normalizeFolderPath(folder)
  if (!target) return null
  let bestByPath: { id: string; len: number } | null = null
  for (const channel of list) {
    const channelFolder = channel.folderPath ? normalizeFolderPath(channel.folderPath) : ''
    if (!channelFolder) continue
    if (target === channelFolder || target.startsWith(`${channelFolder}/`)) {
      if (!bestByPath || channelFolder.length > bestByPath.len) {
        bestByPath = { id: channel.id, len: channelFolder.length }
      }
    }
  }
  if (bestByPath) return bestByPath.id

  const parts = target.split('/').filter(Boolean)
  const parentName = parts.length >= 2 ? parts[parts.length - 2] : ''
  if (!parentName) return null
  const byParentName = list.find((channel) => channel.name.trim().toLowerCase() === parentName)
  return byParentName?.id ?? null
}

function isFolderScanEmpty(scan: LipSyncFolderScan): boolean {
  return (
    scan.matches.length === 0 &&
    scan.audios.length === 0 &&
    (scan.excerpts?.length ?? 0) === 0 &&
    (scan.prompts?.length ?? 0) === 0 &&
    !scan.directionDoc
  )
}

type PendingInstrumentalImport = {
  scan: LipSyncFolderScan
  replaceExisting: boolean
  projectId: string | null
  queue: LipSyncRef[]
  quiet?: boolean
  /** Cenas que já têm imagem ou áudio: o último passo pergunta se substitui. */
  hasConflicts: boolean
  numbers: number[]
  choices: Record<number, InstrumentalChoice>
  presetSubjects?: Record<number, LipSyncSubject>
}

function splitSavedScanChoices(
  scan: LipSyncFolderScan,
  numbers: number[],
  savedChoices: Record<number, InstrumentalChoice>,
): {
  resolvedScan: LipSyncFolderScan
  resolvedSubjects: Record<number, LipSyncSubject>
  unansweredNumbers: number[]
  unansweredChoices: Record<number, InstrumentalChoice>
} {
  const preApplied = applyInstrumentalChoices(scan, savedChoices)
  const unansweredNumbers = numbers.filter(
    (number) => !resolveInstrumentalChoice(savedChoices[number] ?? { presetIds: [], custom: '' }),
  )
  const unansweredChoices = Object.fromEntries(
    unansweredNumbers.map((number) => [
      number,
      savedChoices[number] ?? { presetIds: [], custom: '' },
    ]),
  )
  return {
    resolvedScan: preApplied.scan,
    resolvedSubjects: preApplied.subjects,
    unansweredNumbers,
    unansweredChoices,
  }
}

/** Modal de instrumento para cenas já na fila sem trecho de letra. */
type PendingSceneInstruments = {
  projectId: string
  folderPath: string | null
  numbers: number[]
  itemIdsByNumber: Record<number, string>
  initialSubjects: Record<number, LipSyncSubject>
  choices: Record<number, InstrumentalChoice>
}

type SceneInstrumentSaveEntry = {
  projectId: string
  folderPath: string | null
  number: number
  itemId: string
  initialSubject: LipSyncSubject
  choice: InstrumentalChoice
}

/** Cenas com áudio e sem letra (para abertura manual do botão “Escolher instrumento”). */
function emptyLyricSceneNumbers(
  queue: LipSyncRef[],
  draftMap: Record<string, Draft>,
): number[] {
  return queue
    .map((item, index) => ({ item, number: index + 1 }))
    .filter(({ item }) => {
      if (!item.audioPath.trim()) return false
      const lyrics = (draftMap[item.id]?.lyrics ?? item.lyrics).trim()
      return !lyrics
    })
    .map(({ number }) => number)
}

function formatAudioClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const total = Math.floor(seconds)
  const minutes = Math.floor(total / 60)
  const secs = total % 60
  return `${minutes}:${String(secs).padStart(2, '0')}`
}

const TEXT_SOFT_LIMIT = 2000
const STORYBOARD_THUMB_SIZE = 72

type SceneMenuState = {
  id: string
  top: number
  left: number
  flip: boolean
}

function formatSeconds(value: number): string {
  return `${value.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s`
}

function countClass(length: number): string {
  return length > TEXT_SOFT_LIMIT ? 'text-warning' : 'text-muted-2'
}

function SceneThumb({ src, alt, eager = false }: { src: string | null; alt: string; eager?: boolean }) {
  if (src) {
    return (
      <img
        src={src}
        alt={alt}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        draggable={false}
        className="h-full w-full object-cover"
      />
    )
  }
  return (
    <div className="flex h-full w-full items-center justify-center bg-bg/30 text-muted-2">
      <ImagePlus className="h-4 w-4" aria-hidden />
    </div>
  )
}

type SceneRowProps = {
  item: LipSyncRef
  number: string
  name: string
  selected: boolean
  isPlaying: boolean
  onSelect: (id: string) => void
  onTogglePlay: (id: string) => void
  onOpenMenu: (id: string, anchor: HTMLButtonElement) => void
}

/** Memoizada: editar o prompt de uma cena não re-renderiza as demais linhas. */
const SceneListRow = memo(function SceneListRow({
  item,
  number,
  name,
  selected,
  isPlaying,
  onSelect,
  onTogglePlay,
  onOpenMenu,
}: SceneRowProps) {
  const hasAudio = Boolean(item.audioUrl || item.audioPath.trim())
  return (
    <li id={`lipsync-scene-${item.id}`}>
      <div
        className={cn(
          'flex items-center gap-1 rounded-xl border px-1.5 py-1.5',
          selected ? 'border-accent bg-accent/10' : 'border-transparent hover:bg-hover',
        )}
      >
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
          aria-current={selected ? 'true' : undefined}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onSelect(item.id)}
        >
          <div className="h-14 w-11 shrink-0 overflow-hidden rounded-md border border-border-soft bg-cinema-stage">
            <SceneThumb src={item.imageThumbUrl ?? item.imageDataUrl} alt={name} />
          </div>
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline gap-1.5">
              <span
                className={cn(
                  'font-mono text-xs font-semibold tabular-nums',
                  selected ? 'text-accent' : 'text-muted-2',
                )}
              >
                {number}
              </span>
              <span className="truncate text-xs font-medium text-ivory">{name}</span>
            </span>
            <span className="mt-0.5 flex items-center gap-1 text-xs text-muted">
              {item.subject === 'band' ? (
                <Users className="h-3 w-3" aria-hidden />
              ) : (
                <Mic2 className="h-3 w-3" aria-hidden />
              )}
              {LIPSYNC_SUBJECT_LABEL[item.subject]}
              {item.audioDuration !== null ? (
                <span className="ml-1.5 inline-flex items-center gap-0.5 font-mono tabular-nums" title="Áudio da cena">
                  <Music2 className="h-3 w-3" aria-hidden />
                  {formatSeconds(item.audioDuration)}
                </span>
              ) : null}
            </span>
          </span>
        </button>
        {hasAudio ? (
          <button
            type="button"
            className={cn(
              'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors',
              isPlaying
                ? 'bg-accent/15 text-accent hover:bg-accent/25'
                : 'text-muted hover:bg-hover hover:text-text',
            )}
            aria-label={isPlaying ? `Pausar trecho da cena ${number}` : `Ouvir trecho da cena ${number}`}
            title={isPlaying ? 'Pausar trecho' : 'Ouvir trecho'}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onTogglePlay(item.id)}
          >
            {isPlaying ? (
              <Pause className="h-3.5 w-3.5" fill="currentColor" />
            ) : (
              <Play className="h-3.5 w-3.5" fill="currentColor" />
            )}
          </button>
        ) : null}
        <button
          type="button"
          data-scene-menu-button
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-text"
          aria-label={`Opções da cena ${number}`}
          onClick={(event) => onOpenMenu(item.id, event.currentTarget)}
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>
      </div>
    </li>
  )
})

const StoryboardItem = memo(function StoryboardItem({
  item,
  number,
  name,
  selected,
  width,
  onSelect,
}: Omit<SceneRowProps, 'onOpenMenu' | 'isPlaying' | 'onTogglePlay'> & { width: number }) {
  return (
    <button
      id={`lipsync-board-${item.id}`}
      type="button"
      className="shrink-0 text-left"
      style={{ width }}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onSelect(item.id)}
    >
      <div
        className={cn(
          'aspect-[3/4] overflow-hidden rounded-lg border-2 bg-cinema-stage',
          selected ? 'border-accent' : 'border-border-soft',
        )}
      >
        <SceneThumb src={item.imageThumbUrl ?? item.imageDataUrl} alt={name} />
      </div>
      <p className="mt-1 truncate text-xs text-muted">
        <span className={cn('mr-1 font-mono font-semibold tabular-nums', selected ? 'text-accent' : 'text-muted-2')}>
          {number}
        </span>
        {name}
      </p>
    </button>
  )
})

export function LipSyncRefsPage() {
  const api = getAtlasApi()
  const activeProjectCtx = useOptionalActiveProject()
  const { push, pushError } = useToast()
  const [items, setItems] = useState<LipSyncRef[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [channels, setChannels] = useState<Channel[]>([])
  const [attachProjectId, setAttachProjectId] = useState(
    () => activeProjectCtx?.activeProjectId ?? readLipsyncProjectId(),
  )
  // Sincroniza bidirecionalmente com o projeto ativo da barra superior.
  useEffect(() => {
    const globalId = activeProjectCtx?.activeProjectId
    if (globalId !== undefined && globalId !== attachProjectId) {
      setAttachProjectId(globalId)
    }
  }, [activeProjectCtx?.activeProjectId])
  // A aba Flow lê este projeto para tirar da lista os prompts das cenas que já têm imagem aqui.
  useEffect(() => {
    if (!activeProjectCtx) writeLipsyncProjectId(attachProjectId)
  }, [attachProjectId, activeProjectCtx])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [menu, setMenu] = useState<SceneMenuState | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const storyboardRef = useRef<HTMLDivElement>(null)
  const sceneListRef = useRef<HTMLDivElement>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [clearOpen, setClearOpen] = useState(false)
  const [folderImport, setFolderImport] = useState<LipSyncFolderScan | null>(null)
  const [pendingInstrumental, setPendingInstrumental] = useState<PendingInstrumentalImport | null>(null)
  const [pendingSceneInstruments, setPendingSceneInstruments] = useState<PendingSceneInstruments | null>(
    null,
  )
  const promptedEmptyLyricsKeyRef = useRef('')
  const sceneInstrumentSaveTimersRef = useRef<Record<string, number>>({})
  const sceneInstrumentSaveQueueRef = useRef<Record<string, Promise<void>>>({})
  const sceneInstrumentPendingRef = useRef<Record<string, SceneInstrumentSaveEntry>>({})
  const flushSceneInstrumentSavesRef = useRef<() => Promise<void>>(async () => {})
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const itemsRef = useRef(items)
  const draftsRef = useRef(drafts)
  const projectsRef = useRef(projects)
  const channelsRef = useRef(channels)
  const attachProjectIdRef = useRef(attachProjectId)
  itemsRef.current = items
  draftsRef.current = drafts
  projectsRef.current = projects
  channelsRef.current = channels
  attachProjectIdRef.current = attachProjectId
  const comfyQueue = useComfyQueue()
  const [editorOpen, setEditorOpen] = useState(false)
  const [projectForm, setProjectForm] = useState<ProjectFormValues>(EMPTY_PROJECT_FORM)
  const [projectSaving, setProjectSaving] = useState(false)
  const [savedPromptTarget, setSavedPromptTarget] = useState<SavedPromptTarget | null>(null)
  const [allScenesPromptOpen, setAllScenesPromptOpen] = useState(false)
  const [allScenesPrompt, setAllScenesPrompt] = useState('')
  const [numberedPromptsOpen, setNumberedPromptsOpen] = useState(false)
  const [numberedPromptsText, setNumberedPromptsText] = useState('')
  const [numberedPromptsMode, setNumberedPromptsMode] = useState<ScenePromptImportMode>('auto')
  const [focusSceneId, setFocusSceneId] = useState<string | null>(null)
  const sceneAudioRef = useRef<HTMLAudioElement | null>(null)
  const pendingSeekTimeRef = useRef<number | null>(null)
  const loadedAudioSceneIdRef = useRef<string | null>(null)
  const loadedAudioUrlRef = useRef<string | null>(null)
  const [playingSceneId, setPlayingSceneId] = useState<string | null>(null)
  const [loadedAudioSceneId, setLoadedAudioSceneId] = useState<string | null>(null)
  const [loadedAudioUrl, setLoadedAudioUrl] = useState<string | null>(null)
  const [sceneAudioTime, setSceneAudioTime] = useState(0)
  const [sceneAudioDuration, setSceneAudioDuration] = useState(0)

  const refreshSeq = useRef(0)
  const pullSeq = useRef(0)
  const skipAutoPullRef = useRef(false)
  const pushErrorRef = useRef(pushError)
  pushErrorRef.current = pushError

  const refresh = useCallback(async () => {
    const seq = ++refreshSeq.current
    const pending = itemsRef.current.filter((item) => {
      const draft = draftsRef.current[item.id]
      return Boolean(draft && isDirty(item, draft))
    })
    await Promise.all(
      pending.map((item) => {
        const draft = draftsRef.current[item.id]
        return api.lipSyncRefs.update(item.id, {
          label: draft.label,
          prompt: draft.prompt,
          lyrics: draft.lyrics,
          projectId: draft.projectId || null,
        })
      }),
    )

    const [list, projectList, channelList] = await Promise.all([
      api.lipSyncRefs.list({ status: 'active' }),
      api.projects.list({ projectType: 'music' }),
      api.channels.list({ channelType: 'music' }),
    ])
    // Recargas concorrentes: só a resposta mais recente pode aplicar estado.
    if (seq === refreshSeq.current) {
      setProjects(projectList)
      setChannels(channelList)

      setItems(list)
      setDrafts((current) =>
        Object.fromEntries(
          list.map((item) => {
            const previous = current[item.id]
            if (previous && isDirty(item, previous)) {
              if (!previous.projectId && item.projectId) {
                return [item.id, { ...previous, projectId: item.projectId }]
              }
              return [item.id, previous]
            }
            return [item.id, toDraft(item)]
          }),
        ),
      )

      setAttachProjectId((current) => {
        if (current && projectList.some((project) => project.id === current)) return current
        return ''
      })
    }
    return { list, projectList, channelList }
  }, [api])

  useEffect(() => {
    let active = true
    setLoading(true)
    void refresh()
      .catch((error) => {
        if (active) pushError(error, 'Não foi possível carregar as referências.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [pushError, refresh])

  useEffect(() => {
    return onProjectsChanged(() => {
      void api.projects
        .list({ projectType: 'music' })
        .then(setProjects)
        .catch(() => undefined)
    })
  }, [api])

  useEffect(() => {
    return () => {
      void flushSceneInstrumentSavesRef.current()
      const pending = itemsRef.current.filter((item) => {
        const draft = draftsRef.current[item.id]
        return Boolean(draft && isDirty(item, draft))
      })
      for (const item of pending) {
        const draft = draftsRef.current[item.id]
        if (!draft) continue
        void api.lipSyncRefs
          .update(item.id, {
            label: draft.label,
            prompt: draft.prompt,
            lyrics: draft.lyrics,
            projectId: draft.projectId || null,
          })
          .catch((error) =>
            pushErrorRef.current(error, 'Não foi possível salvar uma cena de lipsync ao sair da tela.'),
          )
      }
    }
  }, [api])

  useEffect(() => {
    if (!focusSceneId) return
    const node = document.getElementById(`lipsync-scene-${focusSceneId}`)
    const list = sceneListRef.current
    if (!node || !list) return
    const item = node.getBoundingClientRect()
    const viewport = list.getBoundingClientRect()
    const delta = item.top < viewport.top
      ? item.top - viewport.top
      : Math.max(0, item.bottom - viewport.bottom)
    if (delta) list.scrollBy({ top: delta, behavior: 'smooth' })
    setFocusSceneId(null)
  }, [focusSceneId, items])

  function currentProjectId() {
    return attachProjectIdRef.current || attachProjectId
  }

  const visibleItems = useMemo(
    () => (attachProjectId ? items.filter((item) => item.projectId === attachProjectId) : []),
    [items, attachProjectId],
  )
  const visibleItemsRef = useRef(visibleItems)
  visibleItemsRef.current = visibleItems
  const projectLocked = Boolean(attachProjectId && comfyQueue.activeProjectIds.includes(attachProjectId))

  function canCreateScene() {
    return Boolean(currentProjectId())
  }

  function openCreateProject() {
    const current = projects.find((project) => project.id === attachProjectId)
    setProjectForm({
      ...EMPTY_PROJECT_FORM,
      channelId: current?.channelId ?? '',
    })
    setEditorOpen(true)
    void pickCreateFolder()
  }

  async function pickCreateFolder() {
    const folder = await api.dialog.selectFolder({
      title: 'Pasta do projeto (imagens e áudios da música)',
    })
    if (!folder) return
    const existing = findProjectByFolder(projectsRef.current, folder)
    if (existing) {
      setEditorOpen(false)
      setProjectForm(EMPTY_PROJECT_FORM)
      attachProjectIdRef.current = existing.id
      setAttachProjectId(existing.id)
      activeProjectCtx?.openLipsyncProject(existing.id)
      push(
        `Esta pasta já pertence ao projeto “${existing.name}”. Abrindo o projeto existente para evitar mistura.`,
      )
      return
    }
    const inferredChannelId = inferChannelIdFromFolder(folder, channelsRef.current)
    setProjectForm((current) => ({
      ...current,
      projectFolderPath: folder,
      name: current.name.trim() && current.projectFolderPath ? current.name : folderNameFromPath(folder),
      channelId: inferredChannelId ?? current.channelId,
    }))
  }

  async function updateActiveProjectChannel(nextChannelId: string) {
    const project = projectsRef.current.find((entry) => entry.id === currentProjectId())
    if (!project || projectLocked) return
    const channelId = nextChannelId.trim() || null
    if ((project.channelId ?? null) === channelId) return
    setBusy(true)
    try {
      const updated = await api.projects.update(project.id, { channelId })
      const channelName = channelId
        ? (channelsRef.current.find((entry) => entry.id === channelId)?.name ?? null)
        : null
      const next: Project = updated ?? { ...project, channelId, channelName }
      setProjects((current) => current.map((entry) => (entry.id === next.id ? next : entry)))
      notifyProjectsChanged()
      push(
        channelId
          ? `"${next.name}" vinculado a ${channelName ?? 'cantor'} e sincronizado com o Editor.`
          : `Vínculo de canal/cantor removido de "${next.name}".`,
        'success',
      )
    } catch (error) {
      pushError(error, 'Não foi possível vincular o canal/cantor.')
    } finally {
      setBusy(false)
    }
  }

  async function saveNewProject() {
    const folder = projectForm.projectFolderPath.trim()
    const name = projectForm.name.trim() || folderNameFromPath(folder)
    if (!folder) {
      push('Escolha a pasta do projeto.', 'error')
      return
    }
    if (!name) {
      push('Informe o nome do projeto.', 'error')
      return
    }
    const existingOwner = findProjectByFolder(projectsRef.current, folder)
    if (existingOwner) {
      push(
        `Esta pasta já pertence ao projeto “${existingOwner.name}”. Escolha outra pasta ou abra esse projeto na barra superior.`,
        'error',
      )
      return
    }
    setProjectSaving(true)
    let created: Project | null = null
    try {
      created = await api.projects.create({
        name,
        description: '',
        projectType: 'music',
        channelId: projectForm.channelId || null,
        projectFolderPath: folder,
      })

      notifyProjectsChanged()
      setEditorOpen(false)
      setProjectForm(EMPTY_PROJECT_FORM)
      await refresh()
      attachProjectIdRef.current = created.id
      setAttachProjectId(created.id)
      activeProjectCtx?.openLipsyncProject(created.id)
      push('Projeto criado.', 'success')
    } catch (error) {
      pushError(error, 'Não foi possível criar o projeto.')
    } finally {
      setProjectSaving(false)
    }
  }

  async function addScene() {
    const projectId = currentProjectId()
    if (!projectId) {
      push('Crie um projeto de música para criar a cena.')
      return
    }
    setBusy(true)
    try {
      const created = await api.lipSyncRefs.create({
        projectId,
        subject: 'singer',
      })
      await refresh()
      setSelectedId(created.id)
      setFocusSceneId(created.id)
      push('Cena criada.', 'success')
    } catch (error) {
      pushError(error, 'Não foi possível criar a cena.')
    } finally {
      setBusy(false)
    }
  }

  async function addImages() {
    const projectId = currentProjectId()
    if (!projectId) {
      push('Crie um projeto de música para anexar as imagens.')
      return
    }
    setBusy(true)
    try {
      const paths = await api.dialog.selectImages({ projectId, title: 'Imagens para LipSync' })
      if (paths.length === 0) return
      const created = await api.lipSyncRefs.createMany(paths, projectId, 'singer')
      await refresh()
      if (created[0]) {
        setSelectedId(created[0].id)
        setFocusSceneId(created[0].id)
      }
      push(
        paths.length === 1 ? 'Imagem adicionada.' : `${paths.length} imagens adicionadas.`,
        'success',
      )
    } catch (error) {
      pushError(error, 'Não foi possível anexar as imagens.')
    } finally {
      setBusy(false)
    }
  }

  async function saveItem(id: string): Promise<boolean> {
    const draft = drafts[id]
    if (!draft) return false
    const previousLyrics = itemsRef.current.find((entry) => entry.id === id)?.lyrics ?? ''
    try {
      const updated = await api.lipSyncRefs.update(id, {
        label: draft.label,
        prompt: draft.prompt,
        lyrics: draft.lyrics,
        projectId: draft.projectId || null,
      })
      if (!updated) return false
      if (previousLyrics.trim() && !updated.lyrics.trim()) {
        const sceneIdx = visibleItemsRef.current.findIndex((entry) => entry.id === updated.id)
        if (sceneIdx >= 0) {
          const project = projectsRef.current.find((entry) => entry.id === updated.projectId)
          writeSavedInstrumentalChoice(
            { projectId: updated.projectId, folderPath: project?.projectFolderPath ?? null },
            sceneIdx + 1,
            undefined,
          )
        }
      }
      setItems((current) => current.map((item) => (item.id === id ? updated : item)))
      setDrafts((current) => {
        const latest = current[id]
        // Só substitui o rascunho se o usuário não tiver editado novamente durante o save.
        if (
          latest &&
          (latest.label !== draft.label ||
            latest.prompt !== draft.prompt ||
            latest.lyrics !== draft.lyrics ||
            latest.projectId !== draft.projectId)
        ) {
          return current
        }
        return {
          ...current,
          [id]: toDraft(updated),
        }
      })
      return true
    } catch (error) {
      pushError(error, 'Não foi possível salvar.')
      return false
    }
  }

  async function replaceImage(id: string) {
    const draft = drafts[id]
    const item = items.find((entry) => entry.id === id)
    if (!draft && !item) return
    setBusy(true)
    try {
      const file = await api.dialog.selectImage({ projectId: draft?.projectId || item?.projectId || currentProjectId(), title: 'Selecionar imagem da cena' })
      if (!file) return
      const updated = await api.lipSyncRefs.update(id, {
        imagePath: file,
        label: draft?.label ?? item?.label ?? '',
        prompt: draft?.prompt ?? item?.prompt ?? '',
        lyrics: draft?.lyrics ?? item?.lyrics ?? '',
        projectId: (draft?.projectId ?? item?.projectId) || null,
      })
      if (!updated) return
      setItems((current) => current.map((entry) => (entry.id === id ? updated : entry)))
      setDrafts((current) => ({
        ...current,
        [id]: toDraft(updated),
      }))
      push(item?.imagePath ? 'Imagem trocada.' : 'Imagem adicionada.', 'success')
    } catch (error) {
      pushError(error, 'Não foi possível trocar a imagem.')
    } finally {
      setBusy(false)
    }
  }

  /** Cenas da pasta que já têm a imagem ou o áudio que seria substituído. */
  function countFolderConflicts(scan: LipSyncFolderScan): number {
    const numbers = new Set<number>()
    for (const match of scan.matches) {
      if (visibleItems[match.number - 1]?.imagePath.trim()) numbers.add(match.number)
    }
    for (const audio of scan.audios) {
      if (visibleItems[audio.number - 1]?.audioPath.trim()) numbers.add(audio.number)
    }
    return numbers.size
  }

  function countFolderScenes(scan: LipSyncFolderScan): number {
    return new Set(
      [...scan.matches, ...scan.audios, ...(scan.excerpts ?? []), ...(scan.prompts ?? [])].map(
        (entry) => entry.number,
      ),
    ).size
  }

  function buildPendingSceneInstruments(
    projectId: string,
    queue: LipSyncRef[],
    numbers: number[],
    initialChoices: Record<number, InstrumentalChoice> = {},
  ): PendingSceneInstruments {
    const project = projectsRef.current.find((entry) => entry.id === projectId)
    const folderPath = project?.projectFolderPath?.trim() || null
    const itemIdsByNumber: Record<number, string> = {}
    const initialSubjects: Record<number, LipSyncSubject> = {}
    for (const number of numbers) {
      const item = queue[number - 1]
      if (!item) continue
      itemIdsByNumber[number] = item.id
      initialSubjects[number] = item.subject
    }
    return {
      projectId,
      folderPath,
      numbers,
      itemIdsByNumber,
      initialSubjects,
      choices: initialChoices,
    }
  }

  function persistSceneInstrumentChoice(entry: SceneInstrumentSaveEntry): Promise<void> {
    const prev = sceneInstrumentSaveQueueRef.current[entry.itemId] ?? Promise.resolve()
    const task = prev
      .catch(() => {})
      .then(async () => {
        const item = itemsRef.current.find((candidate) => candidate.id === entry.itemId)
        if (!item) return
        const draft = draftsRef.current[item.id]
        const resolved = resolveInstrumentalChoice(entry.choice)
        const nextLyrics = resolved ? resolved.lyrics : ''
        const nextSubject: LipSyncSubject =
          resolved?.subject === 'band' ? 'band' : entry.initialSubject
        const currentDraftLyrics = draft?.lyrics ?? item.lyrics
        if (
          item.lyrics === nextLyrics &&
          item.subject === nextSubject &&
          currentDraftLyrics === nextLyrics &&
          (!draft || !isDirty(item, draft))
        ) {
          return
        }
        const updated = await api.lipSyncRefs.update(item.id, {
          label: draft?.label ?? item.label,
          prompt: draft?.prompt ?? item.prompt,
          lyrics: nextLyrics,
          projectId: (draft?.projectId || item.projectId) ?? null,
          subject: nextSubject,
        })
        if (!updated) return
        itemsRef.current = itemsRef.current.map((candidate) =>
          candidate.id === updated.id ? updated : candidate,
        )
        const nextDraft = toDraft(updated)
        draftsRef.current = { ...draftsRef.current, [updated.id]: nextDraft }
        setItems((current) =>
          current.map((candidate) => (candidate.id === updated.id ? updated : candidate)),
        )
        setDrafts((current) => ({ ...current, [updated.id]: nextDraft }))
      })
      .catch((error) => {
        pushErrorRef.current(error, 'Não foi possível salvar o instrumento da cena.')
      })
    sceneInstrumentSaveQueueRef.current[entry.itemId] = task
    return task
  }

  async function flushSceneInstrumentSaves(): Promise<void> {
    const timers = sceneInstrumentSaveTimersRef.current
    for (const [itemId, timerId] of Object.entries(timers)) {
      window.clearTimeout(timerId)
      delete timers[itemId]
    }
    const pendingEntries = Object.values(sceneInstrumentPendingRef.current)
    sceneInstrumentPendingRef.current = {}
    for (const entry of pendingEntries) {
      void persistSceneInstrumentChoice(entry)
    }
    await Promise.all(Object.values(sceneInstrumentSaveQueueRef.current))
  }
  flushSceneInstrumentSavesRef.current = flushSceneInstrumentSaves

  async function bindFolderToProject(folder: string, project: Project | undefined): Promise<Project> {
    const folderName = folderNameFromPath(folder) || 'Projeto'
    const inferredChannelId = inferChannelIdFromFolder(folder, channelsRef.current)
    if (!project) {
      const current = projectsRef.current.find((entry) => entry.id === currentProjectId())
      const created = await api.projects.create({
        name: folderName,
        description: '',
        projectType: 'music',
        channelId: inferredChannelId ?? current?.channelId ?? null,
        projectFolderPath: folder,
      })
      notifyProjectsChanged()
      setProjects((currentList) =>
        currentList.some((entry) => entry.id === created.id) ? currentList : [...currentList, created],
      )
      attachProjectIdRef.current = created.id
      setAttachProjectId(created.id)
      activeProjectCtx?.openLipsyncProject(created.id)
      return created
    }
    const patch: { projectFolderPath: string; name: string; channelId?: string | null } = {
      projectFolderPath: folder,
      name: folderName,
    }
    if (!project.channelId && inferredChannelId) {
      patch.channelId = inferredChannelId
    }
    const updated = await api.projects.update(project.id, patch)
    const next = updated ?? { ...project, ...patch }
    setProjects((current) => current.map((entry) => (entry.id === next.id ? next : entry)))
    notifyProjectsChanged()
    return next
  }

  /** O usuário sempre escolhe a pasta; a do projeto só serve de ponto de partida no diálogo. */
  async function importFromFolder() {
    const project = projects.find((entry) => entry.id === currentProjectId())
    const linked =
      project?.projectFolderPath && project.folderExists !== false ? project.projectFolderPath : ''
    setBusy(true)
    try {
      const folder = await api.dialog.selectFolder({
        title: 'Pasta com as imagens e áudios da música',
        projectId: project?.id,
        defaultPath: linked || undefined,
      })
      if (!folder) return
      skipAutoPullRef.current = true
      pullSeq.current += 1
      const scan = await api.lipSyncRefs.scanFolder(folder)
      // Unicidade por pasta: se outro projeto já for dono desta pasta, reutiliza-o em vez de duplicar.
      const existingOwner = findProjectByFolder(projectsRef.current, scan.folder)
      if (existingOwner && existingOwner.id !== project?.id) {
        if (comfyQueue.activeProjectIds.includes(existingOwner.id)) {
          push(
            `Esta pasta já pertence ao projeto “${existingOwner.name}”, que está gerando no ComfyUI agora.`,
            'error',
          )
          return
        }
        attachProjectIdRef.current = existingOwner.id
        setAttachProjectId(existingOwner.id)
        activeProjectCtx?.openLipsyncProject(existingOwner.id)
        push(`Pasta já pertence a “${existingOwner.name}” — abrindo este projeto.`)
      }
      const effectiveProject = existingOwner ?? project
      const currentScenes = effectiveProject
        ? itemsRef.current.filter((item) => item.projectId === effectiveProject.id)
        : []
      const reuseCurrent = Boolean(
        existingOwner ||
          (effectiveProject &&
            reuseOpenProjectForFolder({
              currentFolderPath: effectiveProject.projectFolderPath,
              selectedFolder: scan.folder,
              currentSceneCount: currentScenes.length,
            })),
      )
      const target = await bindFolderToProject(scan.folder, reuseCurrent ? effectiveProject : undefined)
      if (isFolderScanEmpty(scan)) {
        push(
          `${target.name} vinculado à pasta, mas não há 1.png, 1.mp3 nem pasta 01 com áudio ou .txt.`,
          'error',
        )
        return
      }
      const queue = reuseCurrent ? currentScenes : []
      const withoutLyrics = scenesNeedingInstrument(
        scan,
        queue,
        false,
        (item) => draftsRef.current[item.id]?.lyrics ?? item.lyrics,
        (item) => draftsRef.current[item.id]?.prompt ?? item.prompt,
      )
      if (withoutLyrics.length > 0) {
        const savedChoices = readSavedInstrumentalChoices({
          projectId: target.id,
          folderPath: scan.folder,
          numbers: withoutLyrics,
        })
        const dismissed = readDismissedInstrumentalScenes({
          projectId: target.id,
          folderPath: scan.folder,
        })
        const split = splitSavedScanChoices(scan, withoutLyrics, savedChoices)
        const promptableNumbers = split.unansweredNumbers.filter((number) => {
          if (dismissed.numbers.has(number)) return false
          const item = queue[number - 1]
          return !(item && dismissed.itemIds.has(item.id))
        })
        if (promptableNumbers.length > 0) {
          setPendingInstrumental({
            scan: split.resolvedScan,
            replaceExisting: true,
            projectId: target.id,
            queue,
            hasConflicts: reuseCurrent && countFolderConflicts(split.resolvedScan) > 0,
            numbers: promptableNumbers,
            choices: Object.fromEntries(
              promptableNumbers.map((number) => [
                number,
                split.unansweredChoices[number] ?? { presetIds: [], custom: '' },
              ]),
            ),
            presetSubjects: split.resolvedSubjects,
          })
          return
        }
        if (reuseCurrent && countFolderConflicts(split.resolvedScan) > 0) {
          setFolderImport(split.resolvedScan)
          return
        }
        await applyFolderImport(split.resolvedScan, true, {
          projectId: target.id,
          queue,
          subjects: split.resolvedSubjects,
        })
        return
      }
      if (reuseCurrent && countFolderConflicts(scan) > 0) {
        setFolderImport(scan)
        return
      }
      await startFolderImport(scan, true, { projectId: target.id, queue })
    } catch (error) {
      skipAutoPullRef.current = false
      pushError(error, 'Não foi possível ler a pasta.')
    } finally {
      setBusy(false)
    }
  }

  async function startFolderImport(
    scan: LipSyncFolderScan,
    replaceExisting: boolean,
    options?: { projectId?: string | null; queue?: LipSyncRef[]; quiet?: boolean },
  ) {
    const queue = options?.queue ?? visibleItemsRef.current
    const projectId = options?.projectId !== undefined ? options.projectId : currentProjectId() || null
    const numbers = scenesNeedingInstrument(
      scan,
      queue,
      false,
      (item) => draftsRef.current[item.id]?.lyrics ?? item.lyrics,
      (item) => draftsRef.current[item.id]?.prompt ?? item.prompt,
    )
    if (numbers.length === 0) {
      await applyFolderImport(scan, replaceExisting, options)
      return
    }
    const savedChoices = readSavedInstrumentalChoices({
      projectId,
      folderPath: scan.folder,
      numbers,
    })
    const dismissed = readDismissedInstrumentalScenes({
      projectId,
      folderPath: scan.folder,
    })
    const split = splitSavedScanChoices(scan, numbers, savedChoices)
    const promptableNumbers = split.unansweredNumbers.filter((number) => {
      if (dismissed.numbers.has(number)) return false
      const item = queue[number - 1]
      return !(item && dismissed.itemIds.has(item.id))
    })
    if (promptableNumbers.length === 0) {
      await applyFolderImport(split.resolvedScan, replaceExisting, {
        ...options,
        projectId,
        subjects: split.resolvedSubjects,
      })
      return
    }
    if (
      options?.quiet &&
      (pendingInstrumentalRef.current ||
        pendingSceneInstrumentsRef.current ||
        folderImportRef.current)
    ) {
      return
    }
    setFolderImport(null)
    setPendingInstrumental({
      scan: split.resolvedScan,
      replaceExisting,
      projectId,
      queue,
      quiet: options?.quiet,
      hasConflicts: false,
      numbers: promptableNumbers,
      choices: Object.fromEntries(
        promptableNumbers.map((number) => [
          number,
          split.unansweredChoices[number] ?? { presetIds: [], custom: '' },
        ]),
      ),
      presetSubjects: split.resolvedSubjects,
    })
  }

  async function confirmInstrumentalImport(replaceExisting: boolean) {
    const pending = pendingInstrumental
    if (!pending) return
    writeSavedInstrumentalChoices(
      { projectId: pending.projectId, folderPath: pending.scan.folder },
      pending.choices,
    )
    const resolved = applyInstrumentalChoices(pending.scan, pending.choices)
    setPendingInstrumental(null)
    await applyFolderImport(resolved.scan, pending.hasConflicts ? replaceExisting : pending.replaceExisting, {
      projectId: pending.projectId,
      queue: pending.queue,
      quiet: pending.quiet,
      subjects: { ...(pending.presetSubjects ?? {}), ...resolved.subjects },
    })
  }

  function openInstrumentModalForEmptyScenes(onlyNumber?: number) {
    if (pendingInstrumental || pendingSceneInstruments || folderImport) return
    const queue = visibleItemsRef.current
    const numbers =
      onlyNumber != null
        ? emptyLyricSceneNumbers(queue, draftsRef.current).filter((number) => number === onlyNumber)
        : emptyLyricSceneNumbers(queue, draftsRef.current)
    if (numbers.length === 0) return
    const projectId = currentProjectId()
    const project = projectsRef.current.find((entry) => entry.id === projectId)
    const folderPath = project?.projectFolderPath?.trim() || null
    const savedChoices = readSavedInstrumentalChoices({ projectId, folderPath, numbers })
    setPendingSceneInstruments(buildPendingSceneInstruments(projectId, queue, numbers, savedChoices))
  }

  function handleSceneInstrumentChange(number: number, choice: InstrumentalChoice) {
    const current = pendingSceneInstrumentsRef.current
    if (!current) return
    const prevChoice = current.choices[number]
    const nextState: PendingSceneInstruments = {
      ...current,
      choices: { ...current.choices, [number]: choice },
    }
    pendingSceneInstrumentsRef.current = nextState
    setPendingSceneInstruments(nextState)

    writeSavedInstrumentalChoice(
      { projectId: current.projectId, folderPath: current.folderPath },
      number,
      choice,
    )
    const itemId = current.itemIdsByNumber[number]
    if (resolveInstrumentalChoice(choice)) {
      clearDismissedInstrumentalScene(
        { projectId: current.projectId, folderPath: current.folderPath },
        { number, itemId },
      )
    }

    if (!itemId) return
    const entry: SceneInstrumentSaveEntry = {
      projectId: current.projectId,
      folderPath: current.folderPath,
      number,
      itemId,
      initialSubject: current.initialSubjects[number] ?? 'singer',
      choice,
    }
    const existingTimer = sceneInstrumentSaveTimersRef.current[itemId]
    if (existingTimer !== undefined) {
      window.clearTimeout(existingTimer)
      delete sceneInstrumentSaveTimersRef.current[itemId]
    }
    const customChanged = (prevChoice?.custom ?? '') !== choice.custom
    if (customChanged) {
      sceneInstrumentPendingRef.current[itemId] = entry
      sceneInstrumentSaveTimersRef.current[itemId] = window.setTimeout(() => {
        delete sceneInstrumentSaveTimersRef.current[itemId]
        const latest = sceneInstrumentPendingRef.current[itemId]
        delete sceneInstrumentPendingRef.current[itemId]
        if (latest) void persistSceneInstrumentChoice(latest)
      }, 250)
    } else {
      delete sceneInstrumentPendingRef.current[itemId]
      void persistSceneInstrumentChoice(entry)
    }
  }

  function closeSceneInstrumentsModal() {
    if (busy) return
    const current = pendingSceneInstrumentsRef.current
    if (current) {
      const unansweredNumbers = current.numbers.filter(
        (number) => !resolveInstrumentalChoice(current.choices[number] ?? { presetIds: [], custom: '' }),
      )
      const unansweredItemIds = unansweredNumbers
        .map((number) => current.itemIdsByNumber[number])
        .filter((id): id is string => Boolean(id))
      if (unansweredNumbers.length > 0 || unansweredItemIds.length > 0) {
        markInstrumentalScenesDismissed(
          { projectId: current.projectId, folderPath: current.folderPath },
          { numbers: unansweredNumbers, itemIds: unansweredItemIds },
        )
      }
      const remaining = scenesNeedingAutoInstrumentPrompt(
        visibleItemsRef.current,
        (item) => draftsRef.current[item.id],
      ).filter((number) => {
        if (!(number in current.itemIdsByNumber)) return true
        return !resolveInstrumentalChoice(current.choices[number] ?? { presetIds: [], custom: '' })
      })
      promptedEmptyLyricsKeyRef.current =
        remaining.length > 0 ? `${current.projectId}:${remaining.join(',')}` : ''
    }
    void flushSceneInstrumentSaves()
    setPendingSceneInstruments(null)
  }

  async function confirmSceneInstruments() {
    const pending = pendingSceneInstruments
    if (!pending) return
    setBusy(true)
    try {
      for (const number of pending.numbers) {
        const choice = pending.choices[number]
        const resolved = choice ? resolveInstrumentalChoice(choice) : null
        if (!resolved) continue
        const itemId = pending.itemIdsByNumber[number]
        if (!itemId) continue
        if (!sceneInstrumentPendingRef.current[itemId]) {
          sceneInstrumentPendingRef.current[itemId] = {
            projectId: pending.projectId,
            folderPath: pending.folderPath,
            number,
            itemId,
            initialSubject: pending.initialSubjects[number] ?? 'singer',
            choice,
          }
        }
      }
      await flushSceneInstrumentSaves()
      const applied = pending.numbers.filter((number) => {
        const itemId = pending.itemIdsByNumber[number]
        const item = itemId ? itemsRef.current.find((candidate) => candidate.id === itemId) : null
        return Boolean(item?.lyrics.trim())
      }).length
      setPendingSceneInstruments(null)
      if (applied > 0) {
        push(
          applied === 1
            ? 'Instrumento aplicado na cena.'
            : `Instrumento aplicado em ${applied} cenas.`,
          'success',
        )
      }
    } catch (error) {
      pushError(error, 'Não foi possível aplicar o instrumento.')
    } finally {
      setBusy(false)
    }
  }

  /**
   * Imagem e áudio N vão para a cena N. O `.txt` da pasta N vira o trecho.
   * Arquivos além da fila criam cenas, inclusive vazias no meio, para manter a numeração.
   */
  async function applyFolderImport(
    scan: LipSyncFolderScan,
    replaceExisting: boolean,
    options?: {
      projectId?: string | null
      queue?: LipSyncRef[]
      quiet?: boolean
      subjects?: Record<number, LipSyncSubject>
    },
  ) {
    setFolderImport(null)
    const projectId = options?.projectId !== undefined ? options.projectId : currentProjectId() || null
    const queue = options?.queue ?? visibleItemsRef.current
    const scenes = [...queue]
    const byNumber = new Map(scan.matches.map((match) => [match.number, match]))
    const excerpts = folderExcerptByScene(scan)
    const prompts = folderPromptByScene(scan)
    const subjects = options?.subjects ?? {}
    const lastNumber = lastLipSyncFolderSceneNumber(scan)
    const withoutScene: string[] = []
    let applied = 0
    let audiosApplied = 0
    let kept = 0
    let keptAudios = 0
    let created = 0
    let excerptsApplied = 0
    let promptsApplied = 0
    const failed: string[] = []
    setBusy(true)
    try {
      for (const match of scan.matches) {
        const item = queue[match.number - 1]
        if (!item) continue
        if (item.imagePath.trim() && !replaceExisting) {
          kept += 1
          continue
        }
        const draft = draftsRef.current[item.id]
        try {
          await api.lipSyncRefs.update(item.id, {
            imagePath: match.path,
            label: draft?.label ?? item.label,
            prompt: draft?.prompt ?? item.prompt,
            lyrics: draft?.lyrics ?? item.lyrics,
            projectId: projectId || (draft?.projectId ?? item.projectId) || null,
          })
          applied += 1
        } catch {
          failed.push(match.fileName)
        }
      }

      for (let number = queue.length + 1; number <= lastNumber; number += 1) {
        const match = byNumber.get(number)
        try {
          scenes.push(
            await api.lipSyncRefs.create({
              projectId,
              subject: subjects[number] ?? 'singer',
              imagePath: match?.path,
              label: match ? undefined : String(number),
              lyrics: excerpts.get(number),
              prompt: prompts.get(number),
            }),
          )
          if (match) applied += 1
          if (excerpts.get(number)?.trim()) excerptsApplied += 1
          if (prompts.get(number)) promptsApplied += 1
          created += 1
        } catch {
          // Parar aqui: seguir criaria as próximas cenas com o número errado.
          failed.push(match?.fileName ?? `cena ${sceneNumber(number - 1)}`)
          break
        }
      }

      for (const audio of scan.audios) {
        const item = scenes[audio.number - 1]
        if (!item) {
          withoutScene.push(audio.fileName)
          continue
        }
        if (item.audioPath.trim() && !replaceExisting) {
          keptAudios += 1
          continue
        }
        try {
          await api.lipSyncRefs.setAudio(item.id, audio.path)
          audiosApplied += 1
        } catch {
          failed.push(audio.fileName)
        }
      }

      for (const [number, text] of excerpts) {
        const item = scenes[number - 1]
        if (!item || !text) continue
        const draft = draftsRef.current[item.id]
        const current = (draft?.lyrics ?? item.lyrics).trim()
        const subject = subjects[number]
        const writeLyrics = replaceExisting ? current !== text : !current
        const writeSubject = Boolean(subject) && subject !== item.subject && (!current || replaceExisting)
        if (!writeLyrics && !writeSubject) continue
        try {
          const updated = await api.lipSyncRefs.update(item.id, {
            label: draft?.label ?? item.label,
            prompt: draft?.prompt ?? item.prompt,
            lyrics: writeLyrics ? text : (draft?.lyrics ?? item.lyrics),
            projectId: projectId || (draft?.projectId ?? item.projectId) || null,
            ...(writeSubject ? { subject } : {}),
          })
          if (!updated) continue
          scenes[number - 1] = updated
          const previous = draftsRef.current[updated.id] ?? toDraft(updated)
          draftsRef.current = {
            ...draftsRef.current,
            [updated.id]: { ...previous, lyrics: updated.lyrics, projectId: updated.projectId ?? previous.projectId },
          }
          if (writeLyrics) excerptsApplied += 1
        } catch {
          failed.push(`trecho ${sceneNumber(number - 1)}`)
        }
      }

      for (const [number, text] of prompts) {
        const item = scenes[number - 1]
        if (!item) continue
        const draft = draftsRef.current[item.id]
        const current = (draft?.prompt ?? item.prompt).trim()
        if (replaceExisting ? current === text : current) continue
        try {
          const updated = await api.lipSyncRefs.update(item.id, {
            label: draft?.label ?? item.label,
            prompt: text,
            lyrics: draft?.lyrics ?? item.lyrics,
            projectId: projectId || (draft?.projectId ?? item.projectId) || null,
          })
          if (!updated) continue
          scenes[number - 1] = updated
          const previous = draftsRef.current[updated.id] ?? toDraft(updated)
          draftsRef.current = {
            ...draftsRef.current,
            [updated.id]: { ...previous, prompt: updated.prompt, projectId: updated.projectId ?? previous.projectId },
          }
          promptsApplied += 1
        } catch {
          failed.push(`prompt ${sceneNumber(number - 1)}`)
        }
      }
      setDrafts(draftsRef.current)

      // Na abertura automática do projeto não apaga o que o usuário já colou em Preparar cenas.
      // Salva estritamente no escopo deste projectId para nunca sobrescrever outro projeto.
      let flowPrompts = 0
      const doc = scan.directionDoc
      if (doc && projectId && looksLikeFlowDirectionDoc(doc.text)) {
        const currentFlow = readFlowSource(projectId)
        if (currentFlow !== doc.text && (!options?.quiet || canAutoImportFlowSource(projectId))) {
          writeFlowSource(doc.text, projectId)
          flowPrompts = parseFlowPromptsForImport(doc.text).length
        }
      }

      await refresh()

      const changed = applied + audiosApplied + created + excerptsApplied + promptsApplied + flowPrompts
      if (options?.quiet && changed === 0) return

      const parts: string[] = []
      if (scan.matches.length > 0) {
        parts.push(applied === 1 ? '1 imagem aplicada' : `${applied} imagens aplicadas`)
      }
      if (scan.audios.length > 0) {
        parts.push(audiosApplied === 1 ? '1 áudio aplicado' : `${audiosApplied} áudios aplicados`)
      }
      if (excerptsApplied > 0) {
        parts.push(excerptsApplied === 1 ? '1 trecho aplicado' : `${excerptsApplied} trechos aplicados`)
      }
      if (promptsApplied > 0) {
        parts.push(promptsApplied === 1 ? '1 prompt aplicado' : `${promptsApplied} prompts aplicados`)
      }
      if (flowPrompts > 0) {
        parts.push(
          flowPrompts === 1
            ? '1 prompt no preparo de cenas do Atlas Flow'
            : `${flowPrompts} prompts no preparo de cenas do Atlas Flow`,
        )
      }
      if (created > 0) parts.push(created === 1 ? '1 cena criada' : `${created} cenas criadas`)
      if (kept > 0) parts.push(kept === 1 ? '1 card com imagem mantido' : `${kept} cards com imagem mantidos`)
      if (keptAudios > 0) {
        parts.push(keptAudios === 1 ? '1 card com áudio mantido' : `${keptAudios} cards com áudio mantidos`)
      }
      if (withoutScene.length > 0) parts.push(`sem cena: ${withoutScene.join(', ')}`)
      const ignored = [...scan.ignored, ...scan.ignoredAudios]
      if (ignored.length > 0) {
        const shown = ignored.slice(0, 5).join(', ')
        const extra = ignored.length > 5 ? ` e mais ${ignored.length - 5}` : ''
        parts.push(`ignorados: ${shown}${extra}`)
      }
      push(`${parts.join(' · ')}.`, 'success')
      if (failed.length > 0) {
        push(`Não foi possível importar: ${failed.join(', ')}.`, 'error')
      }
    } catch (error) {
      pushError(error, 'Não foi possível puxar as imagens e áudios da pasta.')
    } finally {
      setBusy(false)
    }
  }

  async function pullLinkedFolder(projectId: string) {
    const project = projectsRef.current.find((entry) => entry.id === projectId)
    const folder =
      project?.projectFolderPath && project.folderExists !== false ? project.projectFolderPath.trim() : ''
    if (!folder) return
    if (comfyQueue.activeProjectIds.includes(projectId)) return
    const existingQueue = itemsRef.current.filter((item) => item.projectId === projectId)
    // Shows gerenciados pelo Live Director salvam folhas de referência (1.jpg..5.jpg) na mesma pasta;
    // nunca puxar automaticamente esses arquivos soltos para a fila do RunPod.
    if (existingQueue.some((item) => /^(?:A|B)\d{2}\s*·/.test(item.label))) return
    const seq = ++pullSeq.current
    try {
      const scan = await api.lipSyncRefs.scanFolder(folder, { projectId, autoPull: true })
      if (seq !== pullSeq.current) return
      if (isFolderScanEmpty(scan)) return
      const queue = itemsRef.current.filter((item) => item.projectId === projectId)
      if (queue.some((item) => /^(?:A|B)\d{2}\s*·/.test(item.label))) return
      await startFolderImport(scan, false, { projectId, queue, quiet: true })
    } catch (error) {
      if (seq !== pullSeq.current) return
      pushError(error, 'Não foi possível puxar a pasta deste projeto.')
    }
  }

  useEffect(() => {
    void flushSceneInstrumentSavesRef.current()
    if (loading || !attachProjectId) return
    if (skipAutoPullRef.current) {
      skipAutoPullRef.current = false
      return
    }
    void pullLinkedFolder(attachProjectId)
    // A troca de projeto é o gatilho; a pasta vinculada entra sozinha na fila.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attachProjectId, loading])

  const pendingInstrumentalRef = useRef(pendingInstrumental)
  const pendingSceneInstrumentsRef = useRef(pendingSceneInstruments)
  const folderImportRef = useRef(folderImport)
  pendingInstrumentalRef.current = pendingInstrumental
  pendingSceneInstrumentsRef.current = pendingSceneInstruments
  folderImportRef.current = folderImport

  // Cenas com áudio ainda sem definição (sem letra, sem prompt e não marcadas como banda):
  // abre o modal de instrumento só para cenas novas ainda não respondidas nem dispensadas.
  useEffect(() => {
    if (loading || busy || !attachProjectId) return
    const numbers = scenesNeedingAutoInstrumentPrompt(visibleItems, (item) => drafts[item.id])
    if (numbers.length === 0) {
      promptedEmptyLyricsKeyRef.current = ''
      return
    }
    const key = `${attachProjectId}:${numbers.join(',')}`
    if (promptedEmptyLyricsKeyRef.current === key) return

    const timer = window.setTimeout(() => {
      if (
        pendingInstrumentalRef.current ||
        pendingSceneInstrumentsRef.current ||
        folderImportRef.current
      ) {
        return
      }
      const queue = visibleItemsRef.current
      const latest = scenesNeedingAutoInstrumentPrompt(queue, (item) => draftsRef.current[item.id])
      if (latest.length === 0) return
      const projectId = attachProjectIdRef.current
      const project = projectsRef.current.find((entry) => entry.id === projectId)
      const folderPath = project?.projectFolderPath?.trim() || null
      const savedChoices = readSavedInstrumentalChoices({
        projectId,
        folderPath,
        numbers: latest,
      })
      const dismissed = readDismissedInstrumentalScenes({ projectId, folderPath })
      const unanswered: number[] = []
      for (const number of latest) {
        const choice = savedChoices[number]
        const resolved = choice ? resolveInstrumentalChoice(choice) : null
        const item = queue[number - 1]
        if (resolved && item) {
          void persistSceneInstrumentChoice({
            projectId,
            folderPath,
            number,
            itemId: item.id,
            initialSubject: item.subject,
            choice,
          })
        } else if (
          !dismissed.numbers.has(number) &&
          !(item && dismissed.itemIds.has(item.id))
        ) {
          unanswered.push(number)
        }
      }
      if (unanswered.length === 0) return
      const latestKey = `${projectId}:${unanswered.join(',')}`
      if (promptedEmptyLyricsKeyRef.current === latestKey) return
      promptedEmptyLyricsKeyRef.current = latestKey
      setPendingSceneInstruments(buildPendingSceneInstruments(projectId, queue, unanswered))
    }, 900)

    return () => window.clearTimeout(timer)
  }, [loading, busy, attachProjectId, visibleItems, drafts])

  async function chooseAudio(id: string) {
    const item = items.find((entry) => entry.id === id)
    if (!item) return
    const projectId = drafts[id]?.projectId || item.projectId || attachProjectId
    const project = projects.find((entry) => entry.id === projectId)
    const folder = project?.projectFolderPath?.trim() ?? ''
    setBusy(true)
    try {
      const file = await api.dialog.selectAudio({
        title: 'Áudio desta cena',
        projectId,
        defaultPath: folder || undefined,
      })
      if (!file) return
      const updated = await api.lipSyncRefs.setAudio(id, file)
      if (!updated) return
      setItems((current) => current.map((entry) => (entry.id === id ? updated : entry)))
      push(item.audioPath.trim() ? 'Áudio trocado.' : 'Áudio adicionado.', 'success')
    } catch (error) {
      pushError(error, 'Não foi possível escolher o áudio.')
    } finally {
      setBusy(false)
    }
  }

  async function removeAudio(id: string) {
    setBusy(true)
    try {
      const updated = await api.lipSyncRefs.setAudio(id, '')
      if (updated) {
        setItems((current) => current.map((item) => (item.id === id ? updated : item)))
      }
      push('Áudio removido da cena.', 'success')
    } catch (error) {
      pushError(error, 'Não foi possível remover o áudio.')
    } finally {
      setBusy(false)
    }
  }

  async function removeItem(id: string) {
    setBusy(true)
    try {
      await api.lipSyncRefs.remove(id)
      setItems((current) => current.filter((item) => item.id !== id))
      setDrafts((current) => {
        const next = { ...current }
        delete next[id]
        return next
      })
    } catch (error) {
      pushError(error, 'Não foi possível remover.')
    } finally {
      setBusy(false)
    }
  }

  async function applySavedPrompt(id: string, prompts: CustomPrompt[]) {
    if (prompts.length === 0) return
    const draft = drafts[id]
    const item = items.find((entry) => entry.id === id)
    if (!draft && !item) return
    const next: Draft = {
      label: draft?.label ?? item?.label ?? '',
      prompt: joinPromptTexts(prompts.map((prompt) => prompt.text)),
      lyrics: draft?.lyrics ?? item?.lyrics ?? '',
      projectId: draft?.projectId ?? item?.projectId ?? '',
    }
    setSavedPromptTarget(null)
    setDrafts((current) => ({ ...current, [id]: next }))
    try {
      const updated = await api.lipSyncRefs.update(id, {
        label: next.label,
        prompt: next.prompt,
        lyrics: next.lyrics,
        projectId: next.projectId || null,
      })
      if (!updated) return
      setItems((current) => current.map((entry) => (entry.id === id ? updated : entry)))
      setDrafts((current) => ({
        ...current,
        [id]: toDraft(updated),
      }))
      push(
        prompts.length === 1
          ? `“${prompts[0]?.name ?? 'Prompt'}” aplicado nesta cena.`
          : `${prompts.length} prompts aplicados nesta cena.`,
        'success',
      )
    } catch (error) {
      pushError(error, 'Não foi possível aplicar o prompt salvo.')
    }
  }

  function handleSavedPromptPick(prompts: CustomPrompt[]) {
    if (savedPromptTarget?.kind === 'all') {
      setAllScenesPrompt(joinPromptTexts(prompts.map((prompt) => prompt.text)))
      setSavedPromptTarget(null)
      return
    }
    if (savedPromptTarget?.kind === 'scene') {
      void applySavedPrompt(savedPromptTarget.id, prompts)
    }
  }

  function openAllScenesPrompt() {
    const current = selectedId
      ? (drafts[selectedId]?.prompt ?? items.find((item) => item.id === selectedId)?.prompt ?? '')
      : ''
    setAllScenesPrompt(current)
    setAllScenesPromptOpen(true)
  }

  async function applyPromptToAllScenes() {
    const prompt = allScenesPrompt.trim()
    const targets = visibleItemsRef.current
    if (!prompt || targets.length === 0 || projectLocked) return
    setSavedPromptTarget(null)
    setBusy(true)
    try {
      const updatedList = await Promise.all(
        targets.map((item) => {
          const draft = draftsRef.current[item.id]
          return api.lipSyncRefs.update(item.id, {
            label: draft?.label ?? item.label,
            prompt,
            lyrics: draft?.lyrics ?? item.lyrics,
            projectId: (draft?.projectId ?? item.projectId) || null,
          })
        }),
      )
      const byId = new Map(
        updatedList.filter((entry): entry is LipSyncRef => Boolean(entry)).map((entry) => [entry.id, entry]),
      )
      setItems((current) => current.map((item) => byId.get(item.id) ?? item))
      setDrafts((current) => {
        const next = { ...current }
        for (const updated of byId.values()) {
          next[updated.id] = toDraft(updated)
        }
        return next
      })
      setAllScenesPromptOpen(false)
      setAllScenesPrompt('')
      push(
        targets.length === 1
          ? 'Prompt padrão aplicado na cena.'
          : `Prompt padrão aplicado nas ${targets.length} cenas.`,
        'success',
      )
    } catch (error) {
      pushError(error, 'Não foi possível aplicar o prompt em todas as cenas.')
    } finally {
      setBusy(false)
    }
  }

  function sceneExcerptTexts(): string[] {
    return visibleItems.map((item) => drafts[item.id]?.lyrics ?? item.lyrics ?? '')
  }

  function scenePromptTexts(): string[] {
    return visibleItems.map((item) => drafts[item.id]?.prompt ?? item.prompt ?? '')
  }

  async function copyPrompt(id: string) {
    const draft = drafts[id]
    const item = items.find((entry) => entry.id === id)
    const prompt = (draft?.prompt ?? item?.prompt ?? '').trim()
    const lyrics = (draft?.lyrics ?? item?.lyrics ?? '').trim()
    const text = [prompt, lyrics].filter(Boolean).join('\n\n')
    if (!text) {
      push('Prompt e trecho vazios.')
      return
    }
    try {
      await api.system.copyText(text)
      const message =
        prompt && lyrics ? 'Prompt e trecho copiados.' : lyrics ? 'Trecho copiado.' : 'Prompt copiado.'
      push(message, 'success')
    } catch (error) {
      pushError(error, 'Não foi possível copiar.')
    }
  }

  async function copyNumberedSceneTexts(
    values: string[],
    emptyMessage: string,
    successMessage: string,
    errorMessage: string,
  ) {
    const text = formatNumberedSceneTexts(values)
    if (!text) {
      push(emptyMessage)
      return
    }
    try {
      await api.system.copyText(text)
      push(successMessage, 'success')
    } catch (error) {
      pushError(error, errorMessage)
    }
  }

  async function copyAllExcerpts() {
    await copyNumberedSceneTexts(
      sceneExcerptTexts(),
      'Nenhum trecho nas cenas.',
      'Trechos copiados.',
      'Não foi possível copiar os trechos.',
    )
  }

  async function copyAllPrompts() {
    await copyNumberedSceneTexts(
      scenePromptTexts(),
      'Nenhum prompt nas cenas.',
      'Todos os prompts foram copiados.',
      'Não foi possível copiar os prompts.',
    )
  }

  async function copyParsedNumberedPrompts() {
    const parsed = parseScenePromptsForImport(numberedPromptsText, numberedPromptsMode)
    if (parsed.length === 0) {
      push('Nenhum prompt reconhecido para copiar.')
      return
    }
    const text =
      numberedPromptsMode === 'blank_lines'
        ? parsed.map((entry) => entry.text).join('\n\n')
        : parsed.map((entry) => `${entry.number}- ${entry.text}`).join('\n\n')
    try {
      await api.system.copyText(text)
      push(
        parsed.length === 1 ? 'Prompt copiado.' : `${parsed.length} prompts copiados.`,
        'success',
      )
    } catch (error) {
      pushError(error, 'Não foi possível copiar os prompts.')
    }
  }

  function loadNumberedPromptsText(text: string, originLabel: string) {
    const cleaned = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
    if (!cleaned.trim()) {
      push(`${originLabel} está vazio.`)
      return
    }
    let activeMode = numberedPromptsMode
    let inspected = inspectScenePromptsForImport(cleaned, activeMode)
    if (inspected.entries.length === 0 && activeMode !== 'auto') {
      const autoInspected = inspectScenePromptsForImport(cleaned, 'auto')
      if (autoInspected.entries.length > 0) {
        activeMode = 'auto'
        inspected = autoInspected
        setNumberedPromptsMode('auto')
      }
    }
    setNumberedPromptsText(cleaned)
    const count = inspected.entries.length
    push(
      count === 0
        ? `${originLabel} carregado. Nenhum prompt reconhecido ainda.`
        : count === 1
          ? `${originLabel} · 1 prompt reconhecido.`
          : `${originLabel} · ${count} prompts reconhecidos.`,
      count > 0 ? 'success' : undefined,
    )
  }

  async function pasteNumberedPromptsFromClipboard() {
    try {
      const clipboard = (await api.system.readText()).trim()
      if (!clipboard) {
        push('A área de transferência está vazia.')
        return
      }
      loadNumberedPromptsText(clipboard, 'Texto colado')
    } catch (error) {
      pushError(error, 'Não foi possível ler a área de transferência.')
    }
  }

  async function importNumberedPromptsFromFile() {
    try {
      const activeProject = projects.find((entry) => entry.id === currentProjectId())
      const doc = await api.dialog.selectTextDocument({
        title: 'Documento de prompts ComfyUI',
        projectId: activeProject?.id,
        defaultPath: activeProject?.projectFolderPath ?? undefined,
      })
      if (!doc) return
      loadNumberedPromptsText(doc.text, doc.fileName)
    } catch (error) {
      pushError(error, 'Não foi possível abrir o documento.')
    }
  }

  async function dropNumberedPromptsFile(file: File) {
    if (file.size > 2 * 1024 * 1024) {
      push('O documento passa de 2 MB.', 'error')
      return
    }
    try {
      const text = await file.text()
      loadNumberedPromptsText(text, file.name)
    } catch (error) {
      pushError(error, 'Não foi possível ler o arquivo arrastado.')
    }
  }

  function changeNumberedPromptsMode(nextMode: ScenePromptImportMode) {
    const currentScenePrompts = scenePromptTexts()
    const numberedDefault = formatNumberedSceneTexts(currentScenePrompts, { includeEmpty: true })
    const trimmed = currentScenePrompts.map((value) => value.replace(/\r\n/g, '\n').trim())
    let lastFilled = -1
    for (let i = trimmed.length - 1; i >= 0; i -= 1) {
      if (trimmed[i]) {
        lastFilled = i
        break
      }
    }
    let blankLineDefault: string | null = null
    if (lastFilled < 0) {
      blankLineDefault = ''
    } else {
      const prefix = trimmed.slice(0, lastFilled + 1)
      if (prefix.every((value) => Boolean(value) && !/\n\s*\n/.test(value))) {
        blankLineDefault = prefix.join('\n\n')
      }
    }

    if (
      nextMode === 'blank_lines' &&
      blankLineDefault !== null &&
      numberedPromptsText === numberedDefault
    ) {
      setNumberedPromptsText(blankLineDefault)
    } else if (
      (nextMode === 'numbered' || nextMode === 'auto') &&
      blankLineDefault !== null &&
      numberedPromptsText === blankLineDefault
    ) {
      setNumberedPromptsText(numberedDefault)
    }
    setNumberedPromptsMode(nextMode)
  }

  async function openNumberedPrompts() {
    const currentScenePrompts = scenePromptTexts()
    const current = formatNumberedSceneTexts(currentScenePrompts, { includeEmpty: true })
    const hasExisting = currentScenePrompts.some((entry) => entry.trim().length > 0)
    let next = current
    try {
      const clipboard = (await api.system.readText()).trim()
      if (clipboard) {
        const inspected = inspectScenePromptsForImport(clipboard, 'auto')
        if (
          inspected.format === 'direction' ||
          inspected.format === 'numbered' ||
          (!hasExisting && inspected.format === 'blank_lines' && inspected.entries.length >= 2)
        ) {
          next = clipboard
        }
      }
    } catch {
      /* usa os prompts que já estão nas cenas */
    }
    setNumberedPromptsMode('auto')
    setNumberedPromptsText(next)
    setNumberedPromptsOpen(true)
  }

  async function applyNumberedPrompts() {
    const parsed = parseScenePromptsForImport(numberedPromptsText, numberedPromptsMode)
    const targets = visibleItemsRef.current
    if (parsed.length === 0 || targets.length === 0 || projectLocked) return
    setBusy(true)
    try {
      const updatedList = await Promise.all(
        parsed.map((entry) => {
          const item = targets[entry.number - 1]
          if (!item) return Promise.resolve(null)
          const draft = draftsRef.current[item.id]
          return api.lipSyncRefs.update(item.id, {
            label: draft?.label ?? item.label,
            prompt: entry.text,
            lyrics: draft?.lyrics ?? item.lyrics,
            projectId: (draft?.projectId ?? item.projectId) || null,
          })
        }),
      )
      const byId = new Map(
        updatedList.filter((entry): entry is LipSyncRef => Boolean(entry)).map((entry) => [entry.id, entry]),
      )
      if (byId.size === 0) {
        push('Nenhum número bateu com as cenas da fila.')
        return
      }
      setItems((current) => current.map((item) => byId.get(item.id) ?? item))
      setDrafts((current) => {
        const next = { ...current }
        for (const updated of byId.values()) {
          next[updated.id] = toDraft(updated)
        }
        return next
      })
      setNumberedPromptsOpen(false)
      const skipped = parsed.length - byId.size
      push(
        skipped > 0
          ? `${byId.size} prompts colocados. ${skipped} ficaram de fora: não havia cena com esse número.`
          : byId.size === 1
            ? 'Prompt colocado na cena.'
            : `${byId.size} prompts colocados nas cenas.`,
        'success',
      )
    } catch (error) {
      pushError(error, 'Não foi possível colocar os prompts.')
    } finally {
      setBusy(false)
    }
  }

  const indexById = useMemo(
    () => new Map(visibleItems.map((item, index) => [item.id, index])),
    [visibleItems],
  )

  const selectedItem = visibleItems.find((item) => item.id === selectedId) ?? null
  const selectedDraft = selectedItem ? (drafts[selectedItem.id] ?? toDraft(selectedItem)) : null
  const selectedDirty = Boolean(selectedItem && selectedDraft && isDirty(selectedItem, selectedDraft))
  const selectedNumber =
    selectedItem === null ? '' : sceneNumber(indexById.get(selectedItem.id) ?? 0)
  const attachProject = projects.find((entry) => entry.id === attachProjectId) ?? null
  const selectedProjectId = selectedDraft?.projectId || attachProjectId
  const selectedProject = projects.find((entry) => entry.id === selectedProjectId) ?? null
  const selectedProjectFolder = selectedProject?.projectFolderPath?.trim() ?? ''
  const hasSceneExcerpts = useMemo(
    () => formatNumberedSceneTexts(sceneExcerptTexts()).length > 0,
    [visibleItems, drafts],
  )
  const hasScenePrompts = useMemo(
    () => formatNumberedSceneTexts(scenePromptTexts()).length > 0,
    [visibleItems, drafts],
  )
  const numberedPromptsInspection = useMemo(
    () => inspectScenePromptsForImport(numberedPromptsText, numberedPromptsMode),
    [numberedPromptsText, numberedPromptsMode],
  )
  const numberedPromptCount = numberedPromptsInspection.entries.length
  const menuItem = menu ? (visibleItems.find((item) => item.id === menu.id) ?? null) : null

  useEffect(() => {
    if (!selectedId || !attachProjectId) return
    setDrafts((current) => {
      const item = itemsRef.current.find((entry) => entry.id === selectedId)
      const draft = current[selectedId] ?? (item ? toDraft(item) : null)
      if (!draft || draft.projectId) return current
      return { ...current, [selectedId]: { ...draft, projectId: attachProjectId } }
    })
  }, [selectedId, attachProjectId])

  useEffect(() => {
    setSelectedId((current) => {
      if (visibleItems.length === 0) return null
      if (current && visibleItems.some((item) => item.id === current)) return current
      return visibleItems[0]?.id ?? null
    })
  }, [visibleItems])

  useEffect(() => {
    if (!menu) return
    function onPointerDown(event: PointerEvent) {
      const target = event.target
      if (!(target instanceof Node)) return
      if (menuRef.current?.contains(target)) return
      if (target instanceof Element && target.closest('[data-scene-menu-button]')) return
      setMenu(null)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setMenu(null)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [menu])

  useEffect(() => {
    const board = storyboardRef.current
    const node = selectedId ? document.getElementById(`lipsync-board-${selectedId}`) : null
    if (!board || !node) return
    // Rola apenas o storyboard horizontal; não esconde o cabeçalho ao abrir/trocar cenas.
    const item = node.getBoundingClientRect()
    const viewport = board.getBoundingClientRect()
    const delta = item.left < viewport.left
      ? item.left - viewport.left
      : Math.max(0, item.right - viewport.right)
    if (delta) board.scrollBy({ left: delta })
  }, [selectedId])

  async function changeSubject(id: string, nextSubject: LipSyncSubject) {
    const draft = drafts[id]
    const item = items.find((entry) => entry.id === id)
    if (!item || item.subject === nextSubject) return
    try {
      const updated = await api.lipSyncRefs.update(id, {
        label: draft?.label ?? item.label,
        prompt: draft?.prompt ?? item.prompt,
        lyrics: draft?.lyrics ?? item.lyrics,
        projectId: (draft?.projectId ?? item.projectId) || null,
        subject: nextSubject,
      })
      if (!updated) return
      setItems((current) => current.map((entry) => (entry.id === id ? updated : entry)))
      setDrafts((current) => ({
        ...current,
        [id]: toDraft(updated),
      }))
    } catch (error) {
      pushError(error, 'Não foi possível mudar o tipo da cena.')
    }
  }

  /** Apaga de vez as cenas da fila (imagem, prompt e trecho). Nada é salvo no projeto. */
  async function clearQueue() {
    const ids = visibleItemsRef.current.map((item) => item.id)
    setClearOpen(false)
    if (ids.length === 0) return
    setBusy(true)
    try {
      const results = await Promise.allSettled(ids.map((id) => api.lipSyncRefs.remove(id)))
      const failed = results.filter((result) => result.status === 'rejected')
      const removedSet = new Set(ids)
      // Remove apenas as cenas apagadas (deste projeto), preservando rascunhos de outros projetos.
      itemsRef.current = itemsRef.current.filter((item) => !removedSet.has(item.id))
      const nextDrafts = { ...draftsRef.current }
      for (const removedId of ids) delete nextDrafts[removedId]
      draftsRef.current = nextDrafts
      setItems((current) => current.filter((item) => !removedSet.has(item.id)))
      setDrafts((current) => {
        const cleaned = { ...current }
        for (const removedId of ids) delete cleaned[removedId]
        return cleaned
      })
      await refresh()
      if (failed.length > 0) {
        const reason = (failed[0] as PromiseRejectedResult).reason
        pushError(reason, `${failed.length} de ${ids.length} cenas não puderam ser apagadas.`)
      } else {
        push(ids.length === 1 ? 'Fila limpa: 1 cena apagada.' : `Fila limpa: ${ids.length} cenas apagadas.`, 'success')
      }
    } catch (error) {
      pushError(error, 'Não foi possível limpar a fila.')
    } finally {
      setBusy(false)
    }
  }

  function discardDraft(id: string) {
    const item = items.find((entry) => entry.id === id)
    if (!item) return
    setDrafts((current) => ({ ...current, [id]: toDraft(item) }))
  }

  function patchDraft(id: string, patch: Partial<Draft>) {
    setDrafts((current) => {
      const item = items.find((entry) => entry.id === id)
      const base = current[id] ?? (item ? toDraft(item) : null)
      if (!base) return current
      return { ...current, [id]: { ...base, ...patch } }
    })
  }

  const selectSceneSeqRef = useRef(0)

  async function selectScene(id: string) {
    if (id === selectedId) {
      setMenu(null)
      return
    }
    const seq = ++selectSceneSeqRef.current
    if (selectedId) {
      const currentItem = items.find((entry) => entry.id === selectedId)
      const draft = drafts[selectedId]
      if (currentItem && draft && isDirty(currentItem, draft)) {
        const saved = await saveItem(selectedId)
        if (!saved || seq !== selectSceneSeqRef.current) return
      }
    }
    if (seq !== selectSceneSeqRef.current) return
    setMenu(null)
    setSelectedId(id)
    setFocusSceneId(id)
  }

  function openSceneMenu(id: string, anchor: HTMLButtonElement) {
    if (menu?.id === id) {
      setMenu(null)
      return
    }
    const rect = anchor.getBoundingClientRect()
    const flip = rect.bottom + 160 > window.innerHeight
    setMenu({
      id,
      top: flip ? rect.top - 4 : rect.bottom + 4,
      left: rect.right,
      flip,
    })
  }

  const stopSceneAudio = useCallback(() => {
    const audio = sceneAudioRef.current
    pendingSeekTimeRef.current = null
    loadedAudioSceneIdRef.current = null
    loadedAudioUrlRef.current = null
    if (audio) {
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
    }
    setPlayingSceneId(null)
    setLoadedAudioSceneId(null)
    setLoadedAudioUrl(null)
    setSceneAudioTime(0)
    setSceneAudioDuration(0)
  }, [])

  useEffect(() => {
    stopSceneAudio()
  }, [attachProjectId, stopSceneAudio])

  useEffect(() => {
    if (pendingInstrumental || pendingSceneInstruments) {
      stopSceneAudio()
    }
  }, [pendingInstrumental, pendingSceneInstruments, stopSceneAudio])

  useEffect(() => {
    if (!loadedAudioSceneId) return
    const current = items.find((entry) => entry.id === loadedAudioSceneId)
    const nextUrl = current ? (current.audioUrl ?? atlasAudioUrl(current.audioPath)) : null
    if (!current || !nextUrl || (loadedAudioUrl && nextUrl !== loadedAudioUrl)) {
      stopSceneAudio()
    }
  }, [items, loadedAudioSceneId, loadedAudioUrl, stopSceneAudio])

  useEffect(() => {
    return () => {
      const audio = sceneAudioRef.current
      if (!audio) return
      audio.pause()
      audio.removeAttribute('src')
    }
  }, [])

  async function toggleSceneAudioById(id: string) {
    const item = itemsRef.current.find((entry) => entry.id === id)
    if (!item) return
    const url = item.audioUrl ?? atlasAudioUrl(item.audioPath)
    const audio = sceneAudioRef.current
    if (!url || !audio) return
    try {
      if (playingSceneId === item.id) {
        audio.pause()
        setPlayingSceneId(null)
        return
      }
      if (loadedAudioSceneIdRef.current === item.id && loadedAudioUrlRef.current === url) {
        if (
          audio.ended ||
          (Number.isFinite(audio.duration) && audio.duration > 0 && audio.currentTime >= audio.duration - 0.05)
        ) {
          audio.currentTime = 0
          setSceneAudioTime(0)
        }
        await audio.play()
        setPlayingSceneId(item.id)
        return
      }
      audio.pause()
      pendingSeekTimeRef.current = null
      loadedAudioSceneIdRef.current = item.id
      loadedAudioUrlRef.current = url
      audio.src = url
      audio.currentTime = 0
      audio.load()
      setLoadedAudioSceneId(item.id)
      setLoadedAudioUrl(url)
      setSceneAudioTime(0)
      setSceneAudioDuration(item.audioDuration ?? 0)
      await audio.play()
      setPlayingSceneId(item.id)
    } catch (error) {
      if (loadedAudioSceneIdRef.current !== item.id) return
      if (error instanceof DOMException && error.name === 'AbortError') return
      setPlayingSceneId(null)
      push('Não foi possível reproduzir o áudio desta cena.', 'error')
    }
  }

  function seekSceneAudio(item: LipSyncRef, nextSeconds: number) {
    const url = item.audioUrl ?? atlasAudioUrl(item.audioPath)
    const audio = sceneAudioRef.current
    if (!url || !audio) return
    const clamped = Math.max(0, nextSeconds)
    if (loadedAudioSceneIdRef.current !== item.id || loadedAudioUrlRef.current !== url) {
      audio.pause()
      setPlayingSceneId(null)
      pendingSeekTimeRef.current = clamped
      loadedAudioSceneIdRef.current = item.id
      loadedAudioUrlRef.current = url
      audio.src = url
      audio.load()
      setLoadedAudioSceneId(item.id)
      setLoadedAudioUrl(url)
      setSceneAudioTime(clamped)
      setSceneAudioDuration(item.audioDuration ?? 0)
      return
    }
    const maxDuration =
      Number.isFinite(audio.duration) && audio.duration > 0
        ? audio.duration
        : (item.audioDuration ?? clamped)
    const target = Math.min(clamped, maxDuration)
    audio.currentTime = target
    setSceneAudioTime(target)
  }

  const selectSceneRef = useRef(selectScene)
  const openSceneMenuRef = useRef(openSceneMenu)
  const toggleSceneAudioRef = useRef(toggleSceneAudioById)
  selectSceneRef.current = selectScene
  openSceneMenuRef.current = openSceneMenu
  toggleSceneAudioRef.current = toggleSceneAudioById
  const handleSelectScene = useCallback((id: string) => void selectSceneRef.current(id), [])
  const handleToggleSceneAudio = useCallback((id: string) => void toggleSceneAudioRef.current(id), [])
  const handleOpenSceneMenu = useCallback(
    (id: string, anchor: HTMLButtonElement) => openSceneMenuRef.current(id, anchor),
    [],
  )

  function showAllScenes() {
    storyboardRef.current?.scrollTo({ left: 0, behavior: 'smooth' })
  }

  async function openComfyPanel(refId?: string) {
    const projectId = currentProjectId()
    if (!projectId) {
      push('Crie ou selecione um projeto para gerar.')
      return
    }
    if (projectLocked) {
      const projectBatch = comfyQueue.views.find(view => view.batch.projectId === projectId &&
        (view.batch.status === 'running' || view.batch.status === 'paused'))
      comfyQueue.expand(projectBatch?.batch.id)
      return
    }
    let projectList = projects
    try {
      const refreshed = await refresh()
      if (refreshed) projectList = refreshed.projectList
    } catch (error) {
      pushError(error, 'Não foi possível salvar as cenas antes de enviar.')
      return
    }
    const queue = visibleItemsRef.current
    if (refId && !queue.some((item) => item.id === refId)) {
      push('Essa cena não está na fila deste projeto.')
      return
    }
    const project = projectList.find((entry) => entry.id === projectId)
    const plan = planComfyScenes(
      queue,
      comfyQueue.config?.durationPadding ?? 1,
      refId ? { refIds: [refId] } : undefined,
    )
    const linked = project?.projectFolderPath?.trim() ?? ''
    comfyQueue.openComposer({
      projectId,
      projectName: project?.name ?? 'Projeto',
      sceneCount: plan.scenes.length,
      totalCount: refId ? 1 : queue.length,
      problems: plan.problems,
      outputDir: linked ? `${linked.replace(/[\\/]+$/, '')}\\${COMFY_DOWNLOAD_SUBDIR}` : null,
      refIds: refId ? [refId] : undefined,
    })
  }

  const toolbarButtonClass = 'h-9 px-3 py-0 text-xs'
  const editsDisabled = busy || projectLocked

  return (
    <PageShell className="flex flex-col">
      <PageHeader
        className="mb-4 shrink-0"
        breadcrumb={environmentBreadcrumb('music', 'Lipsync')}
        title="Lipsync"
        subtitle="Separe as cenas do cantor e da banda. Cada cena pode começar pela imagem, pelo prompt de lipsync ou pelo trecho da música."
      />

      {loading ? (
        <p className="flex flex-1 items-center justify-center text-sm text-muted">Carregando…</p>
      ) : !attachProject ? (
        <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-elevated/40 px-6 py-16 text-center">
          <p className="text-sm font-medium text-text">Nenhum projeto LipSync aberto</p>
          <p className="mt-1 max-w-md text-sm text-muted">
            Abra um projeto em + Projetos, puxe a pasta da música ou crie um novo projeto.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            <Button
              type="button"
              variant="secondary"
              icon={<FolderInput className="h-4 w-4" />}
              title="Cria o projeto com o nome da pasta e puxa 1.png, 1.mp3 ou a pasta 01 (áudio, trecho .txt e prompt.txt)"
              onClick={() => void importFromFolder()}
            >
              Puxar da pasta
            </Button>
            <Button type="button" icon={<FolderPlus className="h-4 w-4" />} onClick={openCreateProject}>
              Novo projeto
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-1 flex-col">
          <ComfyRunpodBar
            onGenerate={() => void openComfyPanel()}
            generateDisabled={!attachProjectId}
            isGenerating={projectLocked}
          />
          {projectLocked ? (
            <p className="mb-3 rounded-xl border border-accent/25 bg-accent/10 px-3 py-2 text-xs text-text">
              Geração em andamento. Este projeto está bloqueado para edição. Para abrir outro sem
              interromper a fila, use <strong>Puxar da pasta</strong> ou <strong>Mais ações → Novo projeto</strong>.
            </p>
          ) : null}
          <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2">
              <label className="flex min-w-[13rem] max-w-[27rem] flex-1 items-center gap-2 text-xs text-muted">
                Projeto
                <select
                  value={attachProjectId}
                  onChange={(event) => {
                    const nextId = event.target.value
                    setAttachProjectId(nextId)
                    activeProjectCtx?.openLipsyncProject(nextId)
                  }}
                  title={
                    projects.find((entry) => entry.id === attachProjectId)?.projectFolderPath ??
                    undefined
                  }
                  className="h-9 min-w-0 flex-1 rounded-xl border border-border bg-bg/50 px-2 text-sm text-text focus:border-accent/60 focus:outline-none"
                >
                  {projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.name}
                      {comfyQueue.activeProjectIds.includes(project.id) ? ' (gerando)' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex min-w-[12rem] items-center gap-2 text-xs text-muted">
                Canal/Cantor
                <select
                  value={attachProject?.channelId ?? ''}
                  disabled={!attachProject || busy || projectLocked}
                  onChange={(event) => void updateActiveProjectChannel(event.target.value)}
                  title="Vincula este projeto a um canal/cantor e já cria ou atualiza automaticamente no Editor."
                  className="h-9 min-w-[10rem] rounded-xl border border-border bg-bg/50 px-2 text-sm text-text focus:border-accent/60 focus:outline-none disabled:opacity-50"
                >
                  <option value="">Sem cantor</option>
                  {channels.map((channel) => (
                    <option key={channel.id} value={channel.id}>
                      {channel.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                className={toolbarButtonClass}
                icon={<FolderInput className="h-3.5 w-3.5" />}
                disabled={busy}
                title="Cria um projeto com o nome da pasta escolhida. Não reaproveita outro projeto já feito. 1.png, 1.mp3 ou a pasta 01 viram a cena 1. Na pasta 01, o .txt é o trecho e o prompt.txt é o prompt de lipsync. O documento do ChatGPT (.txt ou .md) na pasta preenche os prompts Comfy das cenas e a preparação de cenas do Atlas Flow."
                onClick={() => void importFromFolder()}
              >
                Puxar da pasta
              </Button>
              <Button
                type="button"
                variant="secondary"
                className={toolbarButtonClass}
                icon={<ClipboardPaste className="h-3.5 w-3.5" />}
                disabled={editsDisabled || visibleItems.length === 0}
                title="Cola ou puxa do PC (.txt/.md) prompts separados por linha em branco, lista numerada ou documento de direção para o Comfy."
                onClick={() => void openNumberedPrompts()}
              >
                Colocar prompts
              </Button>
              <LipSyncActionsMenu
                key={attachProjectId}
                actions={[
                  {
                    label: 'Novo projeto',
                    icon: <FolderPlus className="h-3.5 w-3.5" />,
                    title: 'Cria outro projeto sem interromper a geração no RunPod.',
                    onClick: openCreateProject,
                  },
                  {
                    divider: true,
                    label: 'Copiar todos os prompts',
                    icon: <Copy className="h-3.5 w-3.5" />,
                    disabled: visibleItems.length === 0 || !hasScenePrompts,
                    title: 'Copia os prompts numerados na ordem da fila.',
                    onClick: () => void copyAllPrompts(),
                  },
                  {
                    label: 'Copiar trechos',
                    icon: <Copy className="h-3.5 w-3.5" />,
                    disabled: visibleItems.length === 0 || !hasSceneExcerpts,
                    title: 'Copia os trechos numerados na ordem da fila.',
                    onClick: () => void copyAllExcerpts(),
                  },
                  {
                    divider: true,
                    danger: true,
                    label: 'Limpar fila',
                    icon: <Trash2 className="h-3.5 w-3.5" />,
                    disabled: editsDisabled || visibleItems.length === 0,
                    title: 'Apaga todas as cenas da fila. Nada é salvo.',
                    onClick: () => setClearOpen(true),
                  },
                ]}
              />
            </div>
          </div>

          <div className="flex min-h-[560px] flex-1 gap-3">
            <aside className="flex w-[276px] shrink-0 flex-col overflow-hidden rounded-xl border border-border-soft bg-card">
              <div className="flex items-center justify-between gap-2 border-b border-border-soft bg-topbar/60 px-3 py-2.5">
                <h2 className="text-sm font-semibold text-ivory">
                  Cenas{' '}
                  <span className="font-mono font-medium tabular-nums text-muted">({visibleItems.length})</span>
                </h2>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    title="Anexar imagens"
                    aria-label="Anexar imagens"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-text disabled:opacity-50"
                    disabled={editsDisabled || !canCreateScene()}
                    onClick={() => void addImages()}
                  >
                    <ImagePlus className="h-4 w-4" />
                  </button>
                  <Button
                    type="button"
                    variant="secondary"
                    className="h-8 px-2.5 py-0 text-xs"
                    icon={<Plus className="h-3.5 w-3.5" />}
                    disabled={editsDisabled || !canCreateScene()}
                    onClick={() => void addScene()}
                  >
                    Nova cena
                  </Button>
                </div>
              </div>
              {/* Lista posicionada em absoluto: a altura da coluna segue o card de edição, não o nº de cenas. */}
              <div className="relative min-h-[12rem] flex-1">
                <div
                  ref={sceneListRef}
                  className="absolute inset-0 overflow-y-auto p-2"
                  onScroll={() => setMenu(null)}
                >
                  {visibleItems.length === 0 ? (
                    <p className="px-2 py-8 text-center text-xs leading-relaxed text-muted">
                      Nenhuma cena nesta fila. Puxe a pasta com 1.mp3, 2.mp3… ou crie a primeira à mão.
                    </p>
                  ) : (
                    <ul className="space-y-1">
                      {visibleItems.map((item) => (
                        <SceneListRow
                          key={item.id}
                          item={item}
                          number={sceneNumber(indexById.get(item.id) ?? 0)}
                          name={(drafts[item.id]?.label ?? item.label).trim() || 'Cena sem nome'}
                          selected={item.id === selectedId}
                          isPlaying={playingSceneId === item.id}
                          onSelect={handleSelectScene}
                          onTogglePlay={handleToggleSceneAudio}
                          onOpenMenu={handleOpenSceneMenu}
                        />
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </aside>

            <section className="flex min-w-0 flex-1 flex-col rounded-xl border border-border-soft bg-card">
              {selectedItem && selectedDraft ? (
                <>
                  <div className="flex shrink-0 items-center gap-2 border-b border-border-soft bg-topbar/60 px-4 py-3">
                    <h2 className="font-display text-lg leading-none text-ivory">Editar cena</h2>
                    <span className="rounded-md border border-accent/30 bg-accent/12 px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-accent">
                      #{selectedNumber}
                    </span>
                    <Button
                      type="button"
                      variant="secondary"
                      className="ml-auto h-8 px-3 py-0 text-xs"
                      icon={<Clapperboard className="h-3.5 w-3.5" />}
                      disabled={!attachProjectId}
                      title="Envia só esta cena ao ComfyUI."
                      onClick={() => void openComfyPanel(selectedItem.id)}
                    >
                      Enviar esta cena
                    </Button>
                  </div>
                  <div
                    className={cn(
                      'grid flex-1 grid-cols-1 gap-5 p-5 xl:grid-cols-[minmax(240px,0.8fr)_minmax(0,1.2fr)]',
                      projectLocked && 'pointer-events-none opacity-60',
                    )}
                  >
                    <div className="flex flex-col xl:sticky xl:top-0 xl:self-start">
                      <p className="mb-2 text-xs font-medium text-muted">Imagem da cena</p>
                      <div className="relative h-[360px] overflow-hidden rounded-xl border border-border-soft bg-cinema-stage xl:h-[460px]">
                        {selectedItem.imageDataUrl ? (
                          <SceneThumb
                            src={selectedItem.imagePreviewUrl ?? selectedItem.imageDataUrl}
                            alt={selectedDraft.label || 'Cena de lipsync'}
                            eager
                          />
                        ) : selectedItem.imagePath ? (
                          <div className="flex h-full items-center justify-center px-4 text-center text-sm text-muted">
                            Imagem indisponível
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="flex h-full w-full flex-col items-center justify-center gap-2 text-sm text-muted transition-colors hover:bg-hover hover:text-text disabled:opacity-50"
                            disabled={busy}
                            onClick={() => void replaceImage(selectedItem.id)}
                          >
                            <ImagePlus className="h-6 w-6" />
                            Adicionar imagem
                          </button>
                        )}
                        {selectedItem.imagePath ? (
                          <div className="absolute inset-x-0 bottom-3 flex justify-center">
                            <button
                              type="button"
                              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-topbar/90 px-3 py-1.5 text-xs font-semibold text-ivory transition-colors hover:bg-elevated disabled:opacity-50"
                              disabled={busy}
                              onClick={() => void replaceImage(selectedItem.id)}
                            >
                              <Replace className="h-3.5 w-3.5" />
                              Substituir
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex flex-col gap-4">
                      <div>
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <label className="text-xs font-medium text-muted" htmlFor="lipsync-scene-name">
                            {selectedItem.subject === 'band' ? 'Banda' : 'Cantor'}
                          </label>
                          {selectedItem.subject === 'singer' ? (
                            <button
                              type="button"
                              className="inline-flex items-center gap-1 text-xs text-muted transition-colors hover:text-text"
                              onClick={() => void changeSubject(selectedItem.id, 'band')}
                            >
                              <Plus className="h-3 w-3" />
                              Adicionar banda (opcional)
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="text-xs text-muted transition-colors hover:text-text"
                              onClick={() => void changeSubject(selectedItem.id, 'singer')}
                            >
                              Marcar como cantor
                            </button>
                          )}
                        </div>
                        <input
                          id="lipsync-scene-name"
                          value={selectedDraft.label}
                          onChange={(event) => patchDraft(selectedItem.id, { label: event.target.value })}
                          placeholder={selectedItem.subject === 'band' ? 'Nome da banda' : 'Nome do cantor'}
                          spellCheck={false}
                          className="h-10 w-full rounded-xl border border-border bg-bg/50 px-3 text-sm text-text placeholder:text-muted-2 focus:border-accent/60 focus:outline-none"
                        />
                      </div>

                      <div>
                        <span className="mb-1.5 block text-xs font-medium text-muted">Projeto</span>
                        <div className="flex h-10 items-center justify-between gap-2 rounded-xl border border-border-soft bg-bg/30 px-3 text-sm text-text">
                          <span className="truncate font-medium">
                            {selectedProject?.name || 'Sem projeto'}
                          </span>
                          <span className="shrink-0 text-xs text-muted-2">Isolado neste projeto</span>
                        </div>
                        {selectedProjectFolder ? (
                          <p
                            className="mt-1.5 truncate font-mono text-xs text-muted"
                            title={selectedProjectFolder}
                          >
                            {selectedProjectFolder}
                          </p>
                        ) : (
                          <p className="mt-1.5 text-xs text-muted">
                            Vincule a pasta com “Puxar da pasta”.
                          </p>
                        )}
                      </div>

                      {(() => {
                        const selectedAudioUrl =
                          selectedItem.audioUrl ?? atlasAudioUrl(selectedItem.audioPath)
                        const selectedIsLoaded = loadedAudioSceneId === selectedItem.id
                        const selectedIsPlaying = playingSceneId === selectedItem.id
                        const selectedCurrentTime = selectedIsLoaded ? sceneAudioTime : 0
                        const selectedTotalDuration =
                          selectedIsLoaded && sceneAudioDuration > 0
                            ? sceneAudioDuration
                            : (selectedItem.audioDuration ?? 0)
                        return (
                          <div className="flex flex-col gap-2 rounded-xl border border-border bg-bg/30 px-3 py-2.5">
                            <div className="flex items-center justify-between gap-3">
                              <div className="flex min-w-0 items-center gap-2.5">
                                {selectedAudioUrl ? (
                                  <button
                                    type="button"
                                    onClick={() => void toggleSceneAudioById(selectedItem.id)}
                                    aria-label={
                                      selectedIsPlaying
                                        ? `Pausar trecho da cena ${selectedNumber}`
                                        : `Ouvir trecho da cena ${selectedNumber}`
                                    }
                                    title={selectedIsPlaying ? 'Pausar trecho' : 'Ouvir trecho desta cena'}
                                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent text-on-accent transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                                  >
                                    {selectedIsPlaying ? (
                                      <Pause className="h-3.5 w-3.5" fill="currentColor" />
                                    ) : (
                                      <Play className="h-3.5 w-3.5 translate-x-[0.5px]" fill="currentColor" />
                                    )}
                                  </button>
                                ) : (
                                  <Music2 className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                                )}
                                <div className="min-w-0">
                                  {selectedItem.audioDuration !== null ? (
                                    <p className="truncate text-xs text-text">
                                      Áudio {formatSeconds(selectedItem.audioDuration)}
                                      <span className="text-muted">
                                        {' '}
                                        · envio ao Comfy: {comfyDurationSeconds(selectedItem.audioDuration)} s
                                        {comfyQueue.config?.trimToAudio ? ' · baixa no tempo do áudio' : ''}
                                      </span>
                                    </p>
                                  ) : selectedAudioUrl ? (
                                    <p className="truncate text-xs text-text">Áudio desta cena</p>
                                  ) : (
                                    <p className="text-xs text-muted">
                                      Sem áudio. Use “Puxar da pasta” com 1.mp3, Trecho 1.mp3,
                                      01 - Trecho 1.mp3, pasta 01 ou pasta Trecho 01; ou escolha um arquivo.
                                    </p>
                                  )}
                                  {selectedAudioUrl ? (
                                    <p className="mt-0.5 font-mono text-xs tabular-nums text-muted">
                                      {formatAudioClock(selectedCurrentTime)}
                                      {selectedTotalDuration > 0
                                        ? ` / ${formatAudioClock(selectedTotalDuration)}`
                                        : ''}
                                    </p>
                                  ) : null}
                                </div>
                              </div>
                              <span className="flex shrink-0 items-center gap-3">
                                <button
                                  type="button"
                                  className="text-xs font-medium text-muted transition-colors hover:text-text disabled:opacity-50"
                                  disabled={busy}
                                  title={
                                    selectedItem.audioPath
                                      ? 'Trocar o áudio desta cena por outro arquivo'
                                      : 'Escolher o arquivo de áudio desta cena'
                                  }
                                  onClick={() => void chooseAudio(selectedItem.id)}
                                >
                                  {selectedItem.audioPath ? 'Trocar' : 'Escolher'}
                                </button>
                                {selectedItem.audioPath ? (
                                  <button
                                    type="button"
                                    className="text-xs font-medium text-muted transition-colors hover:text-text disabled:opacity-50"
                                    disabled={busy}
                                    onClick={() => void removeAudio(selectedItem.id)}
                                  >
                                    Remover
                                  </button>
                                ) : null}
                              </span>
                            </div>
                            {selectedAudioUrl && selectedTotalDuration > 0 ? (
                              <input
                                type="range"
                                min={0}
                                max={selectedTotalDuration}
                                step={0.05}
                                value={Math.min(selectedCurrentTime, selectedTotalDuration)}
                                aria-label={`Posição do áudio da cena ${selectedNumber}`}
                                className="atlas-slider w-full"
                                onChange={(event) =>
                                  seekSceneAudio(selectedItem, Number(event.target.value))
                                }
                              />
                            ) : null}
                          </div>
                        )
                      })()}

                      <div className="flex flex-col">
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-muted">Prompt de lipsync desta cena</span>
                          <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
                            <button
                              type="button"
                              className="inline-flex items-center gap-1 text-xs font-semibold text-accent transition-colors hover:text-accent-hover disabled:opacity-40"
                              disabled={editsDisabled || visibleItems.length === 0}
                              title="Cola ou puxa do PC (.txt/.md) prompts separados por linha em branco, lista numerada ou documento de direção para o Comfy."
                              onClick={() => void openNumberedPrompts()}
                            >
                              <ClipboardPaste className="h-3.5 w-3.5" />
                              Colocar lista
                            </button>
                            <button
                              type="button"
                              className="inline-flex items-center gap-1 text-xs font-semibold text-accent transition-colors hover:text-accent-hover disabled:opacity-40"
                              disabled={editsDisabled}
                              onClick={() => setSavedPromptTarget({ kind: 'scene', id: selectedItem.id })}
                            >
                              <Library className="h-3.5 w-3.5" />
                              Usar salvo
                            </button>
                            <button
                              type="button"
                              className="inline-flex items-center gap-1 text-xs font-semibold text-accent transition-colors hover:text-accent-hover disabled:opacity-40"
                              disabled={editsDisabled || visibleItems.length === 0}
                              title="Aplica o mesmo prompt em todas as cenas deste projeto"
                              onClick={openAllScenesPrompt}
                            >
                              <Replace className="h-3.5 w-3.5" />
                              Usar em todas
                            </button>
                          </div>
                        </div>
                        <textarea
                          value={selectedDraft.prompt}
                          onChange={(event) => patchDraft(selectedItem.id, { prompt: event.target.value })}
                          placeholder="Cantando com emoção, olhar para a câmera, iluminação cinematográfica…"
                          spellCheck={false}
                          className="h-32 w-full resize-none overflow-y-auto rounded-xl border border-border bg-bg/50 px-3 py-2 text-sm leading-relaxed text-text placeholder:text-muted-2 focus:border-accent/60 focus:outline-none"
                        />
                        <p className={cn('mt-1 text-right font-mono text-xs tabular-nums', countClass(selectedDraft.prompt.length))}>
                          {selectedDraft.prompt.length}/{TEXT_SOFT_LIMIT}
                        </p>
                      </div>

                      <div className="flex flex-col">
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-muted">
                            Trecho da música desta cena
                          </span>
                          {!selectedDraft.lyrics.trim() && selectedItem.audioPath.trim() ? (
                            <button
                              type="button"
                              className="inline-flex items-center gap-1 text-xs font-semibold text-accent transition-colors hover:text-accent-hover disabled:opacity-40"
                              disabled={editsDisabled || busy}
                              title="Escolher violão, guitarra, banda…"
                              onClick={() =>
                                openInstrumentModalForEmptyScenes(
                                  Number.parseInt(selectedNumber, 10) || undefined,
                                )
                              }
                            >
                              <Music2 className="h-3.5 w-3.5" />
                              Escolher instrumento
                            </button>
                          ) : null}
                        </div>
                        <textarea
                          value={selectedDraft.lyrics}
                          onChange={(event) => patchDraft(selectedItem.id, { lyrics: event.target.value })}
                          placeholder={
                            selectedItem.audioPath.trim()
                              ? 'Sem letra? Escolha o instrumento acima…'
                              : 'Trecho da música desta cena…'
                          }
                          spellCheck={false}
                          className="h-32 w-full resize-none overflow-y-auto rounded-xl border border-border bg-bg/50 px-3 py-2 text-sm leading-relaxed text-text placeholder:text-muted-2 focus:border-accent/60 focus:outline-none"
                        />
                        <div className="mt-1 flex items-center justify-between gap-2">
                          {!selectedDraft.lyrics.trim() && selectedItem.audioPath.trim() ? (
                            <p className="text-xs text-muted">
                              Trechos sem letra usam o seletor de instrumento (violão, guitarra, banda…).
                            </p>
                          ) : (
                            <span />
                          )}
                          <p className={cn('text-right font-mono text-xs tabular-nums', countClass(selectedDraft.lyrics.length))}>
                            {selectedDraft.lyrics.length}/{TEXT_SOFT_LIMIT}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 border-t border-border px-4 py-3">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1.5 justify-self-start rounded-lg px-2 py-1.5 text-xs font-medium text-muted transition-colors hover:bg-hover hover:text-text"
                      onClick={() => void copyPrompt(selectedItem.id)}
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Copiar cena
                    </button>
                    <Button
                      type="button"
                      className="h-9 px-3 py-0 text-xs"
                      icon={<Check className="h-3.5 w-3.5" />}
                      disabled={!selectedDirty}
                      onClick={() => {
                        void saveItem(selectedItem.id).then((ok) => {
                          if (ok) push('Alterações salvas.', 'success')
                        })
                      }}
                    >
                      Salvar alterações
                    </Button>
                    <button
                      type="button"
                      className="justify-self-end rounded-lg px-2 py-1.5 text-xs font-medium text-muted transition-colors hover:bg-hover hover:text-text disabled:opacity-40"
                      disabled={!selectedDirty}
                      title="Descartar alterações desta cena"
                      onClick={() => discardDraft(selectedItem.id)}
                    >
                      Descartar
                    </button>
                  </div>
                </>
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
                  <p className="text-sm font-medium text-text">
                    Nenhuma cena selecionada
                  </p>
                  <p className="mt-1 max-w-sm text-sm text-muted">
                    Crie a cena e comece pela imagem, pelo prompt de lipsync ou pelo trecho da música.
                  </p>
                  <Button
                    type="button"
                    className="mt-5"
                    icon={<Plus className="h-4 w-4" />}
                    disabled={editsDisabled || !canCreateScene()}
                    onClick={() => void addScene()}
                  >
                    Nova cena
                  </Button>
                </div>
              )}
            </section>
          </div>

          <section className="mt-3 shrink-0 rounded-xl border border-border-soft bg-card px-3.5 py-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-ivory">Storyboard da música</h2>
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-muted transition-colors hover:bg-hover hover:text-text"
                onClick={showAllScenes}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                Visualizar todas
              </button>
            </div>
            <div ref={storyboardRef} className="flex items-start gap-2 overflow-x-auto pb-1">
              {visibleItems.map((item) => (
                <StoryboardItem
                  key={item.id}
                  item={item}
                  number={sceneNumber(indexById.get(item.id) ?? 0)}
                  name={(drafts[item.id]?.label ?? item.label).trim() || 'Sem nome'}
                  selected={item.id === selectedId}
                  width={STORYBOARD_THUMB_SIZE}
                  onSelect={handleSelectScene}
                />
              ))}
              <button
                type="button"
                className="flex shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border text-xs font-medium text-muted transition-colors hover:border-accent/40 hover:text-text disabled:opacity-50"
                style={{ width: STORYBOARD_THUMB_SIZE, height: Math.round(STORYBOARD_THUMB_SIZE * (4 / 3)) }}
                disabled={editsDisabled || !canCreateScene()}
                onClick={() => void addScene()}
              >
                <Plus className="h-4 w-4" />
                Nova cena
              </button>
            </div>
          </section>
        </div>
      )}

      <ProjectEditorModal
        open={editorOpen}
        projectType="music"
        channels={channels}
        editing={null}
        form={projectForm}
        saving={projectSaving}
        folderFirst
        onChange={(patch) => setProjectForm((current) => ({ ...current, ...patch }))}
        onPickFolder={() => void pickCreateFolder()}
        onClose={() => {
          setEditorOpen(false)
          setProjectForm(EMPTY_PROJECT_FORM)
        }}
        onSubmit={() => void saveNewProject()}
      />

      <NumberedPromptsModal
        open={numberedPromptsOpen}
        sceneCount={visibleItems.length}
        parsedCount={numberedPromptCount}
        mode={numberedPromptsMode}
        detectedFormat={numberedPromptsInspection.format}
        text={numberedPromptsText}
        applying={busy}
        onModeChange={changeNumberedPromptsMode}
        onChange={setNumberedPromptsText}
        onPasteClipboard={() => void pasteNumberedPromptsFromClipboard()}
        onImportFile={() => void importNumberedPromptsFromFile()}
        onCopyAll={() => void copyParsedNumberedPrompts()}
        onDropFile={(file) => void dropNumberedPromptsFile(file)}
        onClose={() => {
          if (busy) return
          setNumberedPromptsOpen(false)
        }}
        onApply={() => void applyNumberedPrompts()}
      />

      <ApplyAllScenesPromptModal
        open={allScenesPromptOpen}
        sceneCount={visibleItems.length}
        scenesWithPrompt={visibleItems.filter((item) =>
          (drafts[item.id]?.prompt ?? item.prompt).trim(),
        ).length}
        text={allScenesPrompt}
        applying={busy}
        onChange={setAllScenesPrompt}
        onClose={() => {
          if (busy) return
          setAllScenesPromptOpen(false)
          setSavedPromptTarget(null)
        }}
        onOpenSaved={() => setSavedPromptTarget({ kind: 'all' })}
        onApply={() => void applyPromptToAllScenes()}
      />

      <SavedPromptPicker
        open={savedPromptTarget !== null}
        hint={
          savedPromptTarget?.kind === 'all'
            ? 'Marque um ou mais textos. Eles preenchem o prompt padrão, um embaixo do outro. Depois você ainda pode editar e aplicar em todas as cenas.'
            : undefined
        }
        onClose={() => setSavedPromptTarget(null)}
        onPick={handleSavedPromptPick}
      />

      <ConfirmDialog
        open={clearOpen}
        title="Limpar fila de lipsync?"
        message={`${
          visibleItems.length === 1 ? 'A cena da fila será apagada' : `As ${visibleItems.length} cenas da fila serão apagadas`
        } de vez, com imagem, prompt e trecho. Nada é salvo. Os projetos de música continuam.`}
        confirmLabel="Limpar fila"
        onConfirm={() => void clearQueue()}
        onClose={() => setClearOpen(false)}
      />

      <audio
        ref={sceneAudioRef}
        preload="metadata"
        onTimeUpdate={(event) => setSceneAudioTime(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => {
          const el = event.currentTarget
          const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0
          setSceneAudioDuration(dur)
          if (pendingSeekTimeRef.current !== null) {
            const target = dur > 0 ? Math.min(pendingSeekTimeRef.current, dur) : pendingSeekTimeRef.current
            pendingSeekTimeRef.current = null
            el.currentTime = target
            setSceneAudioTime(target)
          }
        }}
        onEnded={() => {
          setPlayingSceneId(null)
          setSceneAudioTime(0)
        }}
        onPause={() => setPlayingSceneId(null)}
        onPlay={() => {
          if (loadedAudioSceneIdRef.current) setPlayingSceneId(loadedAudioSceneIdRef.current)
        }}
      />

      <InstrumentalScenesModal
        numbers={pendingInstrumental?.numbers ?? []}
        choices={pendingInstrumental?.choices ?? {}}
        applying={busy}
        hasConflicts={pendingInstrumental?.hasConflicts ?? false}
        audioUrls={
          pendingInstrumental
            ? Object.fromEntries(
                pendingInstrumental.scan.audios.map((audio) => [
                  audio.number,
                  atlasAudioUrl(audio.path),
                ]),
              )
            : {}
        }
        onChange={(number, choice) =>
          setPendingInstrumental((current) => {
            if (!current) return current
            writeSavedInstrumentalChoice(
              { projectId: current.projectId, folderPath: current.scan.folder },
              number,
              choice,
            )
            return { ...current, choices: { ...current.choices, [number]: choice } }
          })
        }
        onClose={() => {
          if (busy) return
          const current = pendingInstrumentalRef.current
          if (current) {
            const unansweredNumbers = current.numbers.filter(
              (number) => !resolveInstrumentalChoice(current.choices[number] ?? { presetIds: [], custom: '' }),
            )
            const unansweredItemIds = unansweredNumbers
              .map((number) => current.queue[number - 1]?.id)
              .filter((id): id is string => Boolean(id))
            if (unansweredNumbers.length > 0 || unansweredItemIds.length > 0) {
              markInstrumentalScenesDismissed(
                { projectId: current.projectId, folderPath: current.scan.folder },
                { numbers: unansweredNumbers, itemIds: unansweredItemIds },
              )
            }
          }
          setPendingInstrumental(null)
        }}
        onConfirm={(replaceExisting) => void confirmInstrumentalImport(replaceExisting)}
      />

      <InstrumentalScenesModal
        numbers={pendingSceneInstruments?.numbers ?? []}
        choices={pendingSceneInstruments?.choices ?? {}}
        applying={busy}
        hasConflicts={false}
        reason="empty-lyrics"
        audioUrls={
          pendingSceneInstruments
            ? Object.fromEntries(
                pendingSceneInstruments.numbers.map((number) => {
                  const item = visibleItems[number - 1]
                  return [number, item?.audioUrl ?? atlasAudioUrl(item?.audioPath) ?? null]
                }),
              )
            : {}
        }
        onChange={handleSceneInstrumentChange}
        onFlush={() => void flushSceneInstrumentSaves()}
        onClose={closeSceneInstrumentsModal}
        onConfirm={() => void confirmSceneInstruments()}
      />

      <Modal
        open={folderImport !== null}
        title="Substituir imagens e áudios das cenas?"
        onClose={() => setFolderImport(null)}
        footer={
          folderImport ? (
            <>
              <Button variant="secondary" onClick={() => setFolderImport(null)}>
                Cancelar
              </Button>
              <Button variant="secondary" onClick={() => void startFolderImport(folderImport, false)}>
                Só cards vazios
              </Button>
              <Button onClick={() => void startFolderImport(folderImport, true)}>Substituir</Button>
            </>
          ) : null
        }
      >
        {folderImport ? (
          <p className="text-sm leading-relaxed text-muted">
            {(() => {
              const conflicts = countFolderConflicts(folderImport)
              const total = countFolderScenes(folderImport)
              return conflicts === 1
                ? `1 das ${total} cenas encontradas já tem imagem ou áudio.`
                : `${conflicts} das ${total} cenas encontradas já têm imagem ou áudio.`
            })()}{' '}
            O .txt da pasta entra no trecho da cena. O prompt não muda.
            <span className="mt-2 block truncate text-xs text-muted-2" title={folderImport.folder}>
              {folderImport.folder}
            </span>
          </p>
        ) : null}
      </Modal>

      {menu && menuItem ? (
        <div
          ref={menuRef}
          role="menu"
          className="atlas-pop [--pop-origin:top_left] fixed z-50 min-w-[11.5rem] rounded-xl border border-border-soft bg-elevated py-1 shadow-popover"
          style={{
            top: menu.top,
            left: menu.left,
            transform: menu.flip ? 'translate(-100%, -100%)' : 'translateX(-100%)',
          }}
        >
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-text hover:bg-hover disabled:opacity-40"
            disabled={!attachProjectId}
            onClick={() => {
              const id = menuItem.id
              setMenu(null)
              void openComfyPanel(id)
            }}
          >
            <Clapperboard className="h-3.5 w-3.5" />
            Enviar esta cena
          </button>
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-text hover:bg-hover disabled:opacity-40"
            disabled={projectLocked}
            onClick={() => {
              const next = menuItem.subject === 'singer' ? 'band' : 'singer'
              setMenu(null)
              void changeSubject(menuItem.id, next)
            }}
          >
            {menuItem.subject === 'singer' ? <Users className="h-3.5 w-3.5" /> : <Mic2 className="h-3.5 w-3.5" />}
            {menuItem.subject === 'singer' ? 'Marcar como banda' : 'Marcar como cantor'}
          </button>
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-danger hover:bg-danger/10"
            disabled={busy || projectLocked}
            onClick={() => {
              const id = menuItem.id
              setMenu(null)
              void removeItem(id)
            }}
          >
            <Trash2 className="h-3.5 w-3.5" />
            Excluir cena
          </button>
        </div>
      ) : null}
    </PageShell>
  )
}
