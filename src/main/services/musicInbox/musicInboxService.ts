import fs from 'node:fs'
import path from 'node:path'
import {
  DONE_FOLDER_NAME,
  INBOX_AUDIO_EXTENSIONS,
  INBOX_FOLDER_NAME,
  pendingInboxProjectIds,
  type MusicInboxFolder,
  type MusicInboxItem,
  type MusicInboxSnapshot,
} from '../../../shared/musicInbox'
import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { musicInboxRepository, type MusicInboxRecord } from '../../repositories/musicInboxRepository'
import { freePath, mergeFolder, moveInto, rewriteStoredPaths } from '../storage/folderMove'
import type { PathMove } from '../storage/movedPaths'

export type MusicInboxDeps = {
  importTrack: (filePath: string, projectId: string, channelId: string) => Promise<{ id: string; duration: number }>
  /** Há vídeo final exportado para este projeto? */
  isExported: (projectId: string) => boolean
  removeProject: (projectId: string) => void | Promise<void>
  now?: () => number
  /** Algo ainda grava nesta pasta (exportação, GPU, Flow): ela só muda de lugar depois. */
  isFolderBusy?: (projectId: string, folder: string) => boolean
  /** Pastas com JSON que guardam caminhos completos. */
  jsonRoots?: () => string[]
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

/**
 * "A fazer/…/x.mp3" → "Prontos/…/x.mp3", sem sobrescrever. A subpasta vai inteira (letra, capa),
 * a menos que ainda guarde outra música. Devolve o caminho em que o arquivo ficou.
 */
function moveToDone(filePath: string): string {
  if (!fs.existsSync(filePath)) return filePath
  let inbox = path.dirname(filePath)
  if (path.basename(inbox) !== INBOX_FOLDER_NAME) inbox = path.dirname(inbox)
  if (path.basename(inbox) !== INBOX_FOLDER_NAME) return filePath
  const relative = path.relative(inbox, filePath)
  const target = freePath(path.join(path.dirname(inbox), DONE_FOLDER_NAME, relative))
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.renameSync(filePath, target)
  const folder = path.dirname(filePath)
  if (!samePath(folder, inbox) && !audioFiles(folder, 9).length) {
    // A música já foi: um arquivo aberto em outro programa fica para trás sem desfazer o "pronto".
    try { mergeFolder(folder, path.dirname(target)) } catch { /* fica em "A fazer" */ }
  }
  return target
}

/** Pasta que o Atlas criou para o projeto dentro da pasta do cantor, ao lado de "Prontos". */
function looseProjectFolder(folder: string | null | undefined, singer: string | null | undefined): string | null {
  if (!folder?.trim() || !singer?.trim()) return null
  const full = path.resolve(folder), name = path.basename(full).toLowerCase()
  if (!samePath(path.dirname(full), singer) || [INBOX_FOLDER_NAME, DONE_FOLDER_NAME].some((n) => n.toLowerCase() === name)) return null
  return isDirectory(full) ? full : null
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
    gather(record.id)
  }

  /** A pasta do projeto e a música ficam juntas em "Prontos". Vale também para o que ficou pronto antes desta regra. */
  function gather(recordId: string): boolean {
    const record = musicInboxRepository.list().find((r) => r.id === recordId)
    const project = record && projectRepository.get(record.projectId)
    const singer = record && channelRepository.get(record.channelId)?.folderPath
    const folder = looseProjectFolder(project?.projectFolderPath, singer)
    if (!record || !project || !singer || !folder) return false
    const records = musicInboxRepository.list().filter((r) => r.status !== 'dismissed')
    const users = projectRepository.list({ workspace: 'all' }).filter((p) => p.projectFolderPath)
    const sharing = users.filter((p) => samePath(p.projectFolderPath!, folder)).map((p) => p.id)
    const pending = pendingInboxProjectIds(records)
    if (sharing.some((id) => pending.has(id) || deps.isFolderBusy?.(id, folder))) return false
    const isOthers = (dir: string) => users.some((p) => !sharing.includes(p.id) && samePath(p.projectFolderPath!, dir))
      || records.some((r) => !sharing.includes(r.projectId) && samePath(path.dirname(r.filePath), dir))

    const doneRoot = path.join(path.resolve(singer), DONE_FOLDER_NAME), named = path.join(doneRoot, path.basename(folder))
    const roots = deps.jsonRoots?.() ?? []
    const inward: PathMove[] = []
    let home: string
    try {
      // Primeiro a música entra na pasta grande; só então ela muda, de uma vez. Se o Windows recusar um passo,
      // a pasta continua fora de "Prontos" e a próxima leitura retoma de onde parou.
      const audio = record.filePath, from = path.dirname(audio)
      if (fs.existsSync(audio) && samePath(path.dirname(from), doneRoot) && !isOthers(from) && audioFiles(from, 9).length === 1) mergeFolder(from, folder, inward)
      else if (fs.existsSync(audio) && (samePath(from, doneRoot) || samePath(path.dirname(from), doneRoot))) moveInto(audio, folder, inward)
      if (isDirectory(named) && !isOthers(named)) mergeFolder(named, folder, inward)
      fs.mkdirSync(doneRoot, { recursive: true })
      home = freePath(named, true)
      fs.renameSync(folder, home)
    } catch (error) {
      rewriteStoredPaths(inward, roots)
      if (!['EPERM', 'EBUSY', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
      throw new Error('a pasta do projeto está em uso e ainda não foi para "Prontos". Feche os arquivos abertos dela; o Atlas tenta de novo sozinho.')
    }
    const moves = inward.map((m) => ({ from: m.from, to: path.join(home, path.relative(folder, m.to)) })).filter((m) => m.from !== m.to)
    try {
      rewriteStoredPaths([...moves, { from: folder, to: home }], [...roots, home])
    } catch (error) {
      fs.renameSync(home, folder)
      for (const move of inward.reverse()) {
        fs.mkdirSync(path.dirname(move.from), { recursive: true })
        fs.renameSync(move.to, move.from)
      }
      throw error
    }
    return true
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
      if (record.status === 'dismissed') continue
      try {
        if (record.status === 'done') {
          if (gather(record.id)) changed = true
        } else if (!projectRepository.get(record.projectId)) {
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

    /** O projeto sobe para Projetos e a pasta dele, com a música, vai para "Prontos". */
    markDone(id: string): void {
      try {
        finish(requireRecord(id))
      } catch (error) {
        // A música já está pronta; só a pasta ficou para a próxima leitura.
        if (musicInboxRepository.list().find((r) => r.id === id)?.status !== 'done') throw error
      }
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
