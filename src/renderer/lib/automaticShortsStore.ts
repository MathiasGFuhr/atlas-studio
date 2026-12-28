import { useSyncExternalStore } from 'react'
import type { EditorMakeShortResult, EditorTimeline } from '@shared/editor/types'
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
  status: 'directing' | 'pending' | 'rendering' | 'review' | 'exporting' | 'copy' | 'ready' | 'failed' | 'scheduled' | 'discarded'
  preview?: { id: string; url: string }
  outroLanguage?: { label: string }
  /** Como este Short foi montado. */
  edit?: EditorMakeShortResult['edit']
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

export const readAutomaticShorts = (projectId: string) => batches.get(projectId) ?? EMPTY
const read = readAutomaticShorts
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

async function render(projectId: string, timeline: EditorTimeline, item: Pick<AutomaticShort, 'key' | 'range' | 'direction'>, notes?: string) {
  const { key, range, direction } = item
  patchAutomaticShort(projectId, key, { status: 'rendering' })
  const result = await getAtlasApi().editor.makeShort({ projectId, startSec: range.start, endSec: range.end, resolution: 1080, preview: true, timeline, direction, notes })
  if (!result.preview) throw new Error('A prévia do Short não foi criada.')
  patchAutomaticShort(projectId, key, { status: 'review', preview: result.preview, outroLanguage: result.outroLanguage, edit: result.edit, error: undefined })
}

/** Um Short em um trecho escolhido: o marcado na régua ou, com `redo`, outra montagem de um que já existe. */
export async function createShortFromRange(input: {
  projectId: string
  timeline: EditorTimeline
  range: { start: number; end: number }
  notes?: string
  redo?: AutomaticShort
  begin: () => Promise<void>
}): Promise<boolean> {
  const { projectId, timeline, range, notes, redo, begin } = input
  const batch = read(projectId)
  if (batch.running || (redo?.preview && deciding.has(redo.preview.id))) return false
  const key = redo?.key ?? String(Math.max(0, ...batch.items.map((item) => Number(item.key))) + 1)
  const old = redo?.preview
  const fresh: AutomaticShort = { key, range, path: null, draft: null, date: '', status: 'directing' }
  write(projectId, { ...batch, running: true, items: redo ? batch.items.map((item) => (item.key === key ? fresh : item)) : [fresh, ...batch.items] })
  try {
    await begin()
    const plan = await getAtlasApi().editor.directShorts({ projectId, timeline, count: 1, range, notes })
    const direction = plan.shorts[0]?.direction
    if (!direction) throw new Error('Não foi possível dirigir este trecho.')
    patchAutomaticShort(projectId, key, { direction })
    await render(projectId, timeline, { key, range, direction }, notes)
    if (old) void getAtlasApi().editor.discardShort(old.id).catch(() => undefined)
    return true
  } catch (error) {
    // A versão anterior continua valendo quando a nova não sai.
    patchAutomaticShort(projectId, key, redo ? { ...redo, error: message(error) } : { status: 'failed', error: message(error) })
    return false
  } finally {
    write(projectId, { ...read(projectId), running: false })
  }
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
    for (const item of batch) {
      try {
        await render(projectId, timeline, item)
        ready++
      } catch (error) {
        patch(item.key, { status: 'failed', error: message(error) })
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
