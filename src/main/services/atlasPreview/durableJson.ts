import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES'])
const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4))

function sleepSync(ms: number): void {
  Atomics.wait(SLEEP_BUFFER, 0, 0, ms)
}

function renameSyncWithRetry(from: string, to: string): void {
  let lastError: unknown
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      fs.renameSync(from, to)
      return
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code
      if (!code || !RETRY_CODES.has(code) || attempt === 5) {
        lastError = err
        break
      }
      sleepSync(20 * (attempt + 1))
    }
  }
  throw lastError
}

function writeTextAtomicFsync(target: string, text: string): void {
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const tmp = `${target}.${randomUUID()}.tmp`
  let fd: number | null = null
  try {
    fd = fs.openSync(tmp, 'w')
    fs.writeFileSync(fd, text, 'utf8')
    fs.fsyncSync(fd)
    fs.closeSync(fd)
    fd = null
    renameSyncWithRetry(tmp, target)
  } catch (err) {
    if (fd !== null) {
      try { fs.closeSync(fd) } catch { /* ignore */ }
    }
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp) } catch { /* ignore */ }
    throw err
  }
}

function readValidJsonText<T>(file: string, validate?: (value: unknown) => value is T): { text: string; value: T } {
  const buf = fs.readFileSync(file)
  if (!buf.length || buf.includes(0)) {
    throw new SyntaxError(`Arquivo JSON vazio ou corrompido com bytes nulos: ${path.basename(file)}`)
  }
  const text = buf.toString('utf8')
  const parsed = JSON.parse(text) as unknown
  if (validate && !validate(parsed)) {
    throw new Error(`Conteúdo JSON inválido em ${path.basename(file)}`)
  }
  return { text, value: parsed as T }
}

export const backupPathFor = (target: string): string => `${target}.bak`

export const hasDurableJson = (target: string): boolean => fs.existsSync(target) || fs.existsSync(backupPathFor(target))

/**
 * Grava JSON com `fsync` no arquivo temporário antes do `rename`, evitando arquivos preenchidos com zeros
 * em quedas repentinas no Windows/NTFS.
 */
export function writeJsonFsync(target: string, value: unknown): void {
  writeTextAtomicFsync(target, JSON.stringify(value, null, 2))
}

/**
 * Grava JSON crítico com `fsync` e cópia `.bak` sincronizada em disco:
 * - Se já existe um arquivo válido, preserva-o em `.bak` antes de trocar o principal (sem nunca sobrescrever
 *   um `.bak` saudável com bytes corrompidos).
 * - Na primeira gravação, cria também o `.bak` já sincronizado.
 */
export function writeJsonDurable(target: string, value: unknown): void {
  const text = JSON.stringify(value, null, 2)
  const backup = backupPathFor(target)
  let updatedBackupFromPrevious = false
  if (fs.existsSync(target)) {
    try {
      const previous = readValidJsonText<unknown>(target)
      writeTextAtomicFsync(backup, previous.text)
      updatedBackupFromPrevious = true
    } catch {
      /* arquivo atual corrompido: preserva o .bak existente sem sobrescrevê-lo */
    }
  }
  writeTextAtomicFsync(target, text)
  if (!updatedBackupFromPrevious && !fs.existsSync(backup)) {
    writeTextAtomicFsync(backup, text)
  }
}

/**
 * Lê JSON crítico; se o arquivo principal sumiu ou ficou zerado/corrompido, recupera automaticamente da cópia
 * `.bak` válida e reescreve o principal com `fsync`.
 */
export function readJsonDurable<T>(target: string, validate?: (value: unknown) => value is T): T {
  let primaryError: unknown
  try {
    return readValidJsonText<T>(target, validate).value
  } catch (err) {
    primaryError = err
  }
  const backup = backupPathFor(target)
  if (!fs.existsSync(backup)) throw primaryError
  try {
    const recovered = readValidJsonText<T>(backup, validate)
    try {
      writeTextAtomicFsync(target, recovered.text)
    } catch {
      /* leitura continua mesmo se o disco estiver somente leitura */
    }
    return recovered.value
  } catch {
    throw primaryError
  }
}

/** Leitura tolerante com fallback automático para `.bak`; devolve `null` se nenhum dos dois for utilizável. */
export function tryReadJsonDurable<T>(target: string, validate?: (value: unknown) => value is T): T | null {
  try {
    return readJsonDurable<T>(target, validate)
  } catch {
    return null
  }
}
