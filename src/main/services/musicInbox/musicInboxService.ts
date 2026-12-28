import fs from 'node:fs'
import path from 'node:path'
import {
  DONE_FOLDER_NAME,
  INBOX_AUDIO_EXTENSIONS,
  INBOX_FOLDER_NAME,
  type MusicInboxFolder,
  type MusicInboxItem,
  type MusicInboxSnapshot,
} from '../../../shared/musicInbox'
import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { musicInboxRepository, type MusicInboxRecord } from '../../repositories/musicInboxRepository'

export type MusicInboxDeps = {
  importTrack: (filePath: string, projectId: string, channelId: string) => Promise<{ id: string; duration: number }>
  /** Há vídeo final exportado para este projeto? */
  isExported: (projectId: string) => boolean
  removeProject: (projectId: string) => void | Promise<void>
  now?: () => number
}

/** Tempo sem mudanças para considerar o download terminado. */
const SETTLE_MS = 4000

const extensions = new Set<string>(INBOX_AUDIO_EXTENSIONS)
const samePath = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()

function isDirectory(folder: string | null | undefined): folder is string {
  if (!folder?.trim()) return false
  try {
    return fs.statSync(folder).isDirectory()
  } catch {
    return false
  }
}

/** Áudios soltos em "A fazer" e um nível de subpastas (uma por música). */
function audioFiles(folder: string, depth = 1): string[] {
  const found: string[] = []
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const full = path.join(folder, entry.name)
    if (entry.isDirectory() && depth > 0) found.push(...audioFiles(full, depth - 1))
    else if (entry.isFile() && extensions.has(path.extname(entry.name).toLowerCase())) found.push(full)
  }
  return found
}

function freeFilePath(target: string): string {
  const { dir, name, ext } = path.parse(target)
  let candidate = target
  for (let i = 2; fs.existsSync(candidate); i += 1) candidate = path.join(dir, `${name} (${i})${ext}`)
  return candidate
}

/** "A fazer/…/x.mp3" → "Prontos/…/x.mp3", sem sobrescrever. Devolve o caminho em que o arquivo ficou. */
function moveToDone(filePath: string): string {
  if (!fs.existsSync(filePath)) return filePath
  let inbox = path.dirname(filePath)
  if (path.basename(inbox) !== INBOX_FOLDER_NAME) inbox = path.dirname(inbox)
  if (path.basename(inbox) !== INBOX_FOLDER_NAME) return filePath
  const relative = path.relative(inbox, filePath)
  const target = freeFilePath(path.join(path.dirname(inbox), DONE_FOLDER_NAME, relative))
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.renameSync(filePath, target)
  const emptied = path.dirname(filePath)
  if (!samePath(emptied, inbox) && !fs.readdirSync(emptied).length) fs.rmdirSync(emptied)
  return target
}

export function createMusicInbox(deps: MusicInboxDeps) {
  const now = deps.now ?? Date.now
  let errors: string[] = []
  // Arquivo que falhou só é tentado de novo quando mudar (ou ao reabrir o app).
  const rejected = new Map<string, { stamp: string; message: string }>()
  let running: Promise<{ changed: boolean }> | null = null

  function musicChannels() {
    return channelRepository.list({ channelType: 'music' }).filter((channel) => channel.active)
  }

  function finish(record: MusicInboxRecord): void {
    musicInboxRepository.setStatus(record.id, 'done', moveToDone(record.filePath))
    projectRepository.touch(record.projectId)
  }

  async function importFile(file: string, size: number, channelId: string): Promise<void> {
    const project = projectRepository.create({
      name: path.basename(file, path.extname(file)),
      projectType: 'music',
      channelId,
    })
    try {
      const track = await deps.importTrack(file, project.id, channelId)
      musicInboxRepository.create({ channelId, projectId: project.id, trackId: track.id, duration: track.duration, filePath: file, fileSize: size })
    } catch (error) {
      await deps.removeProject(project.id)
      throw error
    }
  }

  async function run(): Promise<{ changed: boolean }> {
    let changed = false
    const failures: string[] = []

    for (const record of musicInboxRepository.list()) {
      if (record.status !== 'todo') continue
      try {
        if (!projectRepository.get(record.projectId)) {
          musicInboxRepository.setStatus(record.id, 'dismissed', record.filePath)
          changed = true
        } else if (deps.isExported(record.projectId)) {
          finish(record)
          changed = true
        }
      } catch (error) {
        failures.push(`${path.basename(record.filePath)}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }

    const seen = new Set<string>()
    for (const channel of musicChannels()) {
      if (!isDirectory(channel.folderPath)) continue
      const inbox = path.join(path.resolve(channel.folderPath), INBOX_FOLDER_NAME)
      if (seen.has(inbox.toLowerCase())) continue
      seen.add(inbox.toLowerCase())
      let files: string[]
      try {
        fs.mkdirSync(inbox, { recursive: true })
        fs.mkdirSync(path.join(path.resolve(channel.folderPath), DONE_FOLDER_NAME), { recursive: true })
        files = audioFiles(inbox)
      } catch (error) {
        failures.push(`${channel.name}: ${error instanceof Error ? error.message : String(error)}`)
        continue
      }
      for (const file of files) {
        let stamp = ''
        try {
          const stat = fs.statSync(file)
          if (!stat.size || now() - stat.mtimeMs < SETTLE_MS) continue
          // Arquivo já movido para "Prontos" tem outro caminho: um download novo com o mesmo nome conta de novo.
          const known = musicInboxRepository.list().some(
            (r) => samePath(r.filePath, file) && (r.status === 'todo' || r.fileSize === stat.size),
          )
          if (known) continue
          stamp = `${stat.size}:${stat.mtimeMs}`
          const failed = rejected.get(file)
          if (failed?.stamp === stamp) {
            failures.push(failed.message)
            continue
          }
          await importFile(file, stat.size, channel.id)
          changed = true
        } catch (error) {
          const message = `${path.basename(file)}: ${error instanceof Error ? error.message : String(error)}`
          if (stamp) rejected.set(file, { stamp, message })
          failures.push(message)
        }
      }
    }
    errors = failures
    return { changed }
  }

  function requireRecord(id: string): MusicInboxRecord {
    const record = musicInboxRepository.list().find((r) => r.id === id && r.status === 'todo')
    if (!record) throw new Error('Música não encontrada em Projetos a fazer.')
    return record
  }

  return {
    /** Lê as pastas. Chamadas simultâneas aproveitam a leitura em andamento. */
    scan(): Promise<{ changed: boolean }> {
      running ??= run().finally(() => {
        running = null
      })
      return running
    },

    snapshot(): MusicInboxSnapshot {
      const channels = channelRepository.list({ channelType: 'music' })
      const names = new Map(channels.map((c) => [c.id, c.name]))
      const items: MusicInboxItem[] = []
      for (const record of musicInboxRepository.list()) {
        const project = projectRepository.get(record.projectId)
        if (!project || record.status === 'dismissed') continue
        items.push({
          id: record.id,
          channelId: record.channelId,
          channelName: names.get(record.channelId) ?? 'Sem cantor',
          name: project.name,
          projectId: record.projectId,
          trackId: record.trackId,
          duration: record.duration,
          status: record.status,
          filePath: record.filePath,
          fileMissing: !fs.existsSync(record.filePath),
          createdAt: record.createdAt,
          doneAt: record.doneAt,
        })
      }
      const folders: MusicInboxFolder[] = musicChannels().map((c) => ({
        channelId: c.id,
        channelName: c.name,
        inboxPath: isDirectory(c.folderPath) ? path.join(path.resolve(c.folderPath), INBOX_FOLDER_NAME) : null,
      }))
      return { items, folders, errors: [...errors] }
    },

    /** O projeto sobe para Projetos e o arquivo vai para "Prontos". */
    markDone(id: string): void {
      finish(requireRecord(id))
    },

    /** Tira da lista e apaga o projeto; o arquivo fica na pasta e não é importado de novo. */
    async dismiss(id: string): Promise<void> {
      const record = requireRecord(id)
      if (projectRepository.get(record.projectId)) await deps.removeProject(record.projectId)
      musicInboxRepository.setStatus(record.id, 'dismissed', record.filePath)
    },
  }
}

export type MusicInbox = ReturnType<typeof createMusicInbox>
