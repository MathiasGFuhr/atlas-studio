import { useSyncExternalStore } from 'react'
import type { EditorTimeline } from '@shared/editor/types'
import type { ShortDirection } from '@shared/editor/shortDirection'
import type { ShortsPublicationDraft } from '@shared/shorts'
import { getAtlasApi } from './api'

export type AutomaticShort = {
  key: string
  range: { start: number; end: number }
  /** Direção própria deste Short. */
  direction?: ShortDirection
  path: string | null
  draft: ShortsPublicationDraft | null
  date: string
  status: 'pending' | 'rendering' | 'review' | 'exporting' | 'copy' | 'ready' | 'failed' | 'scheduled' | 'discarded'
  preview?: { id: string; url: string }
  outroLanguage?: { label: string; fromChannel: boolean }
  error?: string
  copyError?: string
}
type Batch = { items: AutomaticShort[]; running: boolean; /** Preenchido quando a direção foi feita sem IA. */ notice?: string | null }

/** Vive fora da tela: minimizar a janela ou sair do Editor não interrompe a criação nem perde as prévias. */
const EMPTY: Batch = { items: [], running: false }
const batches = new Map<string, Batch>()
const listeners = new Set<() => void>()
const deciding = new Set<string>()
const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
export const LOCAL_COPY_NOTICE = 'Texto local; revise ou gere novamente com IA.'

const read = (projectId: string) => batches.get(projectId) ?? EMPTY
function write(projectId: string, next: Batch) {
  batches.set(projectId, next)
  for (const listener of listeners) listener()
}
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export const useAutomaticShorts = (projectId: string): Batch => useSyncExternalStore(subscribe, () => read(projectId))

export function patchAutomaticShort(projectId: string, key: string, value: Partial<AutomaticShort>) {
  const batch = read(projectId)
  write(projectId, { ...batch, items: batch.items.map((item) => (item.key === key ? { ...item, ...value } : item)) })
}

export function resetAutomaticShorts(projectId: string) {
  if (!read(projectId).running) write(projectId, EMPTY)
}

/** `timeline` é a montagem do momento do clique: editar enquanto os Shorts são criados não muda os próximos. */
export async function generateAutomaticShorts(input: {
  projectId: string
  timeline: EditorTimeline
  count: 2 | 3
  begin: () => Promise<void>
}): Promise<{ ready: number; failed: number } | null> {
  const { projectId, timeline, count, begin } = input
  if (read(projectId).running) return null
  const patch = (key: string, value: Partial<AutomaticShort>) => patchAutomaticShort(projectId, key, value)
  let batch: AutomaticShort[] = []
  write(projectId, { items: [], running: true })
  let ready = 0
  try {
    await begin()
    const plan = await getAtlasApi().editor.directShorts({ projectId, timeline, count })
    if (!plan.shorts.length) throw new Error('A montagem não tem um trecho com imagem suficiente para um Short.')
    batch = plan.shorts.map(({ start, end, direction }, i) => ({ key: String(i + 1), range: { start, end }, direction, path: null, draft: null, date: '', status: 'pending' }))
    write(projectId, { items: batch, running: true, notice: plan.notice })
    for (const { key, range, direction } of batch) {
      patch(key, { status: 'rendering' })
      try {
        const result = await getAtlasApi().editor.makeShort({ projectId, startSec: range.start, endSec: range.end, resolution: 1080, preview: true, timeline, direction })
        if (!result.preview) throw new Error('A prévia do Short não foi criada.')
        patch(key, { status: 'review', preview: result.preview, outroLanguage: result.outroLanguage })
        ready++
      } catch (error) {
        patch(key, { status: 'failed', error: message(error) })
      }
    }
  } catch (error) {
    if (!batch.length) throw error
    const current = read(projectId)
    write(projectId, { ...current, items: current.items.map((item) => (item.status === 'pending' ? { ...item, status: 'failed', error: message(error) } : item)) })
  } finally {
    write(projectId, { ...read(projectId), running: false })
  }
  return { ready, failed: batch.length - ready }
}

export async function discardAutomaticShort(projectId: string, item: AutomaticShort) {
  const preview = item.preview
  if (!preview || deciding.has(preview.id)) return
  deciding.add(preview.id)
  patchAutomaticShort(projectId, item.key, { status: 'discarded', preview: undefined, error: undefined })
  try {
    await getAtlasApi().editor.discardShort(preview.id)
  } catch {
    /* a prévia sai na próxima abertura */
  } finally {
    deciding.delete(preview.id)
  }
}

export async function approveAutomaticShort(projectId: string, item: AutomaticShort) {
  const preview = item.preview
  if (!preview || deciding.has(preview.id)) return
  deciding.add(preview.id)
  const api = getAtlasApi()
  const patch = (value: Partial<AutomaticShort>) => patchAutomaticShort(projectId, item.key, value)
  patch({ status: 'exporting', error: undefined })
  let exported = false
  try {
    const result = await api.editor.approveShort(preview.id)
    exported = true
    patch({ path: result.outputPath, preview: undefined })
    const p = result.publication
    if (!p) throw new Error(result.publicationError || 'Arquivo salvo, mas o cadastro não foi preparado.')
    patch({ status: 'copy' })
    let copyError: string | undefined
    try {
      if (!p.channelId) throw new Error('Cantor não vinculado.')
      await api.shorts.regenerateCopy({ jobId: p.jobId, clipId: p.clipId, channelId: p.channelId, fields: 'all' })
    } catch (error) {
      copyError = message(error)
    }
    const draft = await api.shorts.publicationDraft(p.jobId, p.clipId)
    patch({ draft, date: draft.existing?.scheduledDate ?? '', status: 'ready', copyError: copyError ?? (draft.copySource === 'ai' ? undefined : LOCAL_COPY_NOTICE) })
  } catch (error) {
    patch({ status: exported ? 'failed' : 'review', error: message(error) })
  } finally {
    deciding.delete(preview.id)
  }
}
