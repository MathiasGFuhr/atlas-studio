import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { AiStudioDestinationFolderValidation } from '../../../shared/aiStudio/ipcTypes'
import { AI_STUDIO_SUBDIRS } from '../../../shared/aiStudio/types'

export type StorageHealthStatus = 'healthy' | 'warning_low_space' | 'critical_insufficient'

export interface StoragePreflightReport {
  targetDir: string
  driveLetter: string | null
  discouragedDrive: boolean
  discouragedDriveReason: string | null
  freeBytes: number | null
  totalBytes: number | null
  freeGb: number | null
  totalGb: number | null
  status: StorageHealthStatus
  warningMessage: string | null
  canProceedSafely: boolean
}

export interface ProductionStorageBreakdown {
  runId: string
  projectId: string
  projectName: string
  projectFolderPath: string | null
  existsOnDisk: boolean
  audioBytes: number
  referencesBytes: number
  framesBytes: number
  videosBytes: number
  editorBytes: number
  exportsBytes: number
  tempAndCacheBytes: number
  otherBytes: number
  totalBytes: number
}

export interface StorageCleanupSuggestion {
  id: string
  runId: string
  projectName: string
  category: 'render_temp' | 'cache' | 'superseded_preview'
  path: string
  reclaimableBytes: number
  reason: string
  /** Garantia obrigatória (Seção 10): limpeza é sempre sugestão — nunca executada automaticamente! */
  requiresExplicitUserApproval: true
  preservesApprovedMediaAndVersions: true
}

export interface StorageOverviewReport {
  checkedAt: string
  primaryStorageDir: string
  preflight: StoragePreflightReport
  totalUsedByProductionsBytes: number
  productions: ProductionStorageBreakdown[]
  cleanupSuggestions: StorageCleanupSuggestion[]
  totalReclaimableSuggestedBytes: number
  /** Garantia explícita: zero arquivos excluídos automaticamente. */
  autoDeletedFilesCount: 0
}

const DEFAULT_WARN_FREE_GB = 5.0
const DEFAULT_CRITICAL_FREE_GB = 1.5

function extractWindowsDriveLetter(targetPath: string): string | null {
  const m = path.resolve(targetPath).match(/^([A-Za-z]):[\\/]/)
  return m ? m[1]!.toUpperCase() : null
}

function findNearestExistingDirectory(targetPath: string): string {
  let cur = path.resolve(targetPath)
  for (let i = 0; i < 16; i += 1) {
    if (fs.existsSync(cur)) {
      try {
        return fs.statSync(cur).isDirectory() ? cur : path.dirname(cur)
      } catch {
        return path.dirname(cur)
      }
    }
    const parent = path.dirname(cur)
    if (parent === cur) break
    cur = parent
  }
  return process.cwd()
}

function measureDirBytesBounded(dirPath: string, maxFiles = 5000): number {
  if (!dirPath || !fs.existsSync(dirPath)) return 0
  let total = 0
  let seen = 0
  const stack: string[] = [dirPath]
  while (stack.length > 0 && seen < maxFiles) {
    const cur = stack.pop()!
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true })
    } catch {
      continue
    }
    for (const ent of entries) {
      if (seen >= maxFiles) break
      const full = path.join(cur, ent.name)
      if (ent.isDirectory()) {
        stack.push(full)
      } else if (ent.isFile()) {
        seen += 1
        try {
          total += fs.statSync(full).size
        } catch {
          /* ignore race */
        }
      }
    }
  }
  return total
}

/**
 * Avalia espaço livre real em disco e adequação do volume antes de iniciar/armazenar uma produção (Seção 10).
 * - Considera o SSD principal D: e C: saudáveis; alerta contra gravar no HD legado E: com falha S.M.A.R.T.
 * - Permite injeção de `overrideFreeBytes` apenas para testes automatizados de falta de espaço.
 */
export function checkStoragePreflight(
  targetDir: string,
  opts: {
    warnFreeGb?: number
    criticalFreeGb?: number
    overrideFreeBytes?: number
    overrideTotalBytes?: number
  } = {},
): StoragePreflightReport {
  const resolved = path.resolve(targetDir)
  const driveLetter = extractWindowsDriveLetter(resolved)
  const discouragedDrive = driveLetter === 'E'
  const discouragedDriveReason = discouragedDrive
    ? 'O disco legado E: está desaconselhado para produções do Atlas Studio; utilize o SSD principal D: ou outro volume saudável.'
    : null

  let freeBytes: number | null = typeof opts.overrideFreeBytes === 'number' ? opts.overrideFreeBytes : null
  let totalBytes: number | null = typeof opts.overrideTotalBytes === 'number' ? opts.overrideTotalBytes : null

  if (freeBytes === null && typeof fs.statfsSync === 'function') {
    try {
      const probeDir = findNearestExistingDirectory(resolved)
      const stat = fs.statfsSync(probeDir)
      freeBytes = Number(stat.bavail) * Number(stat.bsize)
      totalBytes = Number(stat.blocks) * Number(stat.bsize)
    } catch {
      freeBytes = null
      totalBytes = null
    }
  }

  const freeGb = freeBytes != null ? Number((freeBytes / (1024 ** 3)).toFixed(2)) : null
  const totalGb = totalBytes != null ? Number((totalBytes / (1024 ** 3)).toFixed(2)) : null
  const warnGb = opts.warnFreeGb ?? DEFAULT_WARN_FREE_GB
  const critGb = opts.criticalFreeGb ?? DEFAULT_CRITICAL_FREE_GB

  let status: StorageHealthStatus = 'healthy'
  let warningMessage: string | null = discouragedDriveReason

  if (freeGb != null && freeGb < critGb) {
    status = 'critical_insufficient'
    warningMessage = `Espaço crítico em disco (${freeGb.toFixed(2)} GB livres em ${driveLetter ?? resolved}; mínimo seguro ${critGb} GB). Libere espaço ou selecione outro diretório antes de iniciar.`
  } else if (freeGb != null && freeGb < warnGb) {
    status = 'warning_low_space'
    warningMessage = `Espaço em disco baixo (${freeGb.toFixed(2)} GB livres em ${driveLetter ?? resolved}; recomendado >= ${warnGb} GB para frames, vídeos LTX e exportações).`
  }

  return {
    targetDir: resolved,
    driveLetter,
    discouragedDrive,
    discouragedDriveReason,
    freeBytes,
    totalBytes,
    freeGb,
    totalGb,
    status,
    warningMessage,
    canProceedSafely: status !== 'critical_insufficient',
  }
}

/**
 * Mede o uso real de disco de uma produção separado por categoria (áudios, referências, frames, vídeos,
 * editor, exportações e temporários/cache) e gera sugestões de limpeza estritamente NÃO-DESTRUTIVAS.
 */
export function inspectProductionStorage(input: {
  runId: string
  projectId: string
  projectName: string
  projectFolderPath: string | null
}): {
  breakdown: ProductionStorageBreakdown
  suggestions: StorageCleanupSuggestion[]
} {
  const folder = input.projectFolderPath?.trim() ? path.resolve(input.projectFolderPath) : null
  const existsOnDisk = Boolean(folder && fs.existsSync(folder))

  if (!folder || !existsOnDisk) {
    return {
      breakdown: {
        runId: input.runId,
        projectId: input.projectId,
        projectName: input.projectName,
        projectFolderPath: folder,
        existsOnDisk: false,
        audioBytes: 0,
        referencesBytes: 0,
        framesBytes: 0,
        videosBytes: 0,
        editorBytes: 0,
        exportsBytes: 0,
        tempAndCacheBytes: 0,
        otherBytes: 0,
        totalBytes: 0,
      },
      suggestions: [],
    }
  }

  const audioBytes = measureDirBytesBounded(path.join(folder, '01_Audio'))
  const referencesBytes = measureDirBytesBounded(path.join(folder, '04_Referencias'))
  const framesBytes =
    measureDirBytesBounded(path.join(folder, '06_Imagens')) +
    measureDirBytesBounded(path.join(folder, '06_Frames'))
  const videosBytes = measureDirBytesBounded(path.join(folder, '07_Videos'))
  const editorBytes = measureDirBytesBounded(path.join(folder, '08_Editor'))

  const renderTmpDir = path.join(folder, '09_Exportacao', '_render_tmp')
  const cacheDir = path.join(folder, '_cache')
  const renderTmpBytes = measureDirBytesBounded(renderTmpDir)
  const cacheBytes = measureDirBytesBounded(cacheDir)
  const tempAndCacheBytes = renderTmpBytes + cacheBytes

  const exportsRawBytes = measureDirBytesBounded(path.join(folder, '09_Exportacao'))
  const exportsBytes = Math.max(0, exportsRawBytes - renderTmpBytes)

  const totalBytes = measureDirBytesBounded(folder)
  const accounted =
    audioBytes + referencesBytes + framesBytes + videosBytes + editorBytes + exportsBytes + tempAndCacheBytes
  const otherBytes = Math.max(0, totalBytes - accounted)

  const suggestions: StorageCleanupSuggestion[] = []
  if (renderTmpBytes > 0) {
    suggestions.push({
      id: `cleanup:${input.runId}:render_tmp`,
      runId: input.runId,
      projectName: input.projectName,
      category: 'render_temp',
      path: renderTmpDir,
      reclaimableBytes: renderTmpBytes,
      reason: 'Arquivos temporários de renderização intermediária em 09_Exportacao/_render_tmp (seguro remover após revisão).',
      requiresExplicitUserApproval: true,
      preservesApprovedMediaAndVersions: true,
    })
  }
  if (cacheBytes > 0) {
    suggestions.push({
      id: `cleanup:${input.runId}:cache`,
      runId: input.runId,
      projectName: input.projectName,
      category: 'cache',
      path: cacheDir,
      reclaimableBytes: cacheBytes,
      reason: 'Cache temporário local da produção.',
      requiresExplicitUserApproval: true,
      preservesApprovedMediaAndVersions: true,
    })
  }

  return {
    breakdown: {
      runId: input.runId,
      projectId: input.projectId,
      projectName: input.projectName,
      projectFolderPath: folder,
      existsOnDisk: true,
      audioBytes,
      referencesBytes,
      framesBytes,
      videosBytes,
      editorBytes,
      exportsBytes,
      tempAndCacheBytes,
      otherBytes,
      totalBytes,
    },
    suggestions,
  }
}

function findNearestExistingAncestorOrNull(targetPath: string): string | null {
  let cur = path.resolve(targetPath)
  for (let i = 0; i < 32; i += 1) {
    if (fs.existsSync(cur)) {
      try {
        return fs.statSync(cur).isDirectory() ? cur : null
      } catch {
        return null
      }
    }
    const parent = path.dirname(cur)
    if (parent === cur) break
    cur = parent
  }
  return null
}

function probeDirectoryWritable(dirPath: string): { writable: boolean; reason: string | null } {
  const probeFile = path.join(dirPath, `.atlas-write-probe-${crypto.randomUUID().slice(0, 12)}.tmp`)
  let created = false
  try {
    const fd = fs.openSync(probeFile, 'wx')
    created = true
    fs.closeSync(fd)
    fs.unlinkSync(probeFile)
    created = false
    return { writable: true, reason: null }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { writable: false, reason: msg }
  } finally {
    if (created) {
      try {
        fs.unlinkSync(probeFile)
      } catch {
        /* ignore cleanup */
      }
    }
  }
}

/**
 * Valida uma pasta de destino de produção quanto a:
 * 1) validade do caminho (não é arquivo, ancestral/unidade acessível);
 * 2) permissão real de escrita/remoção não-destrutiva;
 * 3) espaço livre disponível em disco;
 * 4) preservação integral do áudio master original (arquivos gerados sempre em subpastas 01_Audio..10_Controle).
 */
export function validateProductionDestinationFolder(
  targetDir: string,
  opts: {
    audioFilePath?: string | null
    warnFreeGb?: number
    criticalFreeGb?: number
    overrideFreeBytes?: number
    overrideTotalBytes?: number
    overrideWritable?: boolean
  } = {},
): AiStudioDestinationFolderValidation {
  const warnGb = opts.warnFreeGb ?? DEFAULT_WARN_FREE_GB
  const critGb = opts.criticalFreeGb ?? DEFAULT_CRITICAL_FREE_GB
  const subfolders = [...AI_STUDIO_SUBDIRS]
  const raw = String(targetDir ?? '').trim()

  if (!raw || raw.includes('\0')) {
    return {
      targetDir: raw,
      existsOnDisk: false,
      probeDir: '',
      writable: false,
      hasSufficientSpace: false,
      canProceed: false,
      status: 'invalid_path',
      driveLetter: null,
      freeBytes: null,
      totalBytes: null,
      freeGb: null,
      totalGb: null,
      minRequiredGb: critGb,
      recommendedGb: warnGb,
      errorMessage: 'Informe uma pasta de destino válida para a produção.',
      warningMessage: null,
      subfolders,
      masterAudioInsideTarget: false,
      masterAudioPreserved: true,
    }
  }

  const resolved = path.resolve(raw)
  const driveLetter = extractWindowsDriveLetter(resolved)
  let masterAudioInsideTarget = false
  if (opts.audioFilePath?.trim()) {
    try {
      const resolvedAudio = path.resolve(opts.audioFilePath.trim())
      const rel = path.relative(resolved, resolvedAudio)
      masterAudioInsideTarget = Boolean(rel && !rel.startsWith('..') && !path.isAbsolute(rel))
    } catch {
      masterAudioInsideTarget = false
    }
  }

  let existsOnDisk = false
  let probeDir: string | null = null

  if (fs.existsSync(resolved)) {
    try {
      const st = fs.statSync(resolved)
      if (!st.isDirectory()) {
        return {
          targetDir: resolved,
          existsOnDisk: false,
          probeDir: path.dirname(resolved),
          writable: false,
          hasSufficientSpace: false,
          canProceed: false,
          status: 'invalid_path',
          driveLetter,
          freeBytes: null,
          totalBytes: null,
          freeGb: null,
          totalGb: null,
          minRequiredGb: critGb,
          recommendedGb: warnGb,
          errorMessage: 'O caminho selecionado aponta para um arquivo, e não para uma pasta.',
          warningMessage: null,
          subfolders,
          masterAudioInsideTarget,
          masterAudioPreserved: true,
        }
      }
      existsOnDisk = true
      probeDir = resolved
    } catch (err) {
      return {
        targetDir: resolved,
        existsOnDisk: false,
        probeDir: '',
        writable: false,
        hasSufficientSpace: false,
        canProceed: false,
        status: 'not_writable',
        driveLetter,
        freeBytes: null,
        totalBytes: null,
        freeGb: null,
        totalGb: null,
        minRequiredGb: critGb,
        recommendedGb: warnGb,
        errorMessage: `Não foi possível acessar a pasta de destino: ${err instanceof Error ? err.message : String(err)}`,
        warningMessage: null,
        subfolders,
        masterAudioInsideTarget,
        masterAudioPreserved: true,
      }
    }
  } else {
    probeDir = findNearestExistingAncestorOrNull(resolved)
    if (!probeDir) {
      return {
        targetDir: resolved,
        existsOnDisk: false,
        probeDir: '',
        writable: false,
        hasSufficientSpace: false,
        canProceed: false,
        status: 'not_writable',
        driveLetter,
        freeBytes: null,
        totalBytes: null,
        freeGb: null,
        totalGb: null,
        minRequiredGb: critGb,
        recommendedGb: warnGb,
        errorMessage: 'A unidade ou pasta pai informada não existe ou não está acessível no sistema.',
        warningMessage: null,
        subfolders,
        masterAudioInsideTarget,
        masterAudioPreserved: true,
      }
    }
  }

  const writeProbe =
    typeof opts.overrideWritable === 'boolean'
      ? { writable: opts.overrideWritable, reason: opts.overrideWritable ? null : 'Permissão negada (override)' }
      : probeDirectoryWritable(probeDir)

  const preflight = checkStoragePreflight(probeDir, {
    warnFreeGb: warnGb,
    criticalFreeGb: critGb,
    overrideFreeBytes: opts.overrideFreeBytes,
    overrideTotalBytes: opts.overrideTotalBytes,
  })

  const hasSufficientSpace = preflight.status !== 'critical_insufficient'

  if (!writeProbe.writable) {
    return {
      targetDir: resolved,
      existsOnDisk,
      probeDir,
      writable: false,
      hasSufficientSpace,
      canProceed: false,
      status: 'not_writable',
      driveLetter,
      freeBytes: preflight.freeBytes,
      totalBytes: preflight.totalBytes,
      freeGb: preflight.freeGb,
      totalGb: preflight.totalGb,
      minRequiredGb: critGb,
      recommendedGb: warnGb,
      errorMessage:
        'Sem permissão de escrita na pasta de destino selecionada. Escolha outra pasta pelo botão "Personalizar pasta" ou libere permissões no sistema.',
      warningMessage: null,
      subfolders,
      masterAudioInsideTarget,
      masterAudioPreserved: true,
    }
  }

  if (!hasSufficientSpace) {
    return {
      targetDir: resolved,
      existsOnDisk,
      probeDir,
      writable: true,
      hasSufficientSpace: false,
      canProceed: false,
      status: 'insufficient_space',
      driveLetter,
      freeBytes: preflight.freeBytes,
      totalBytes: preflight.totalBytes,
      freeGb: preflight.freeGb,
      totalGb: preflight.totalGb,
      minRequiredGb: critGb,
      recommendedGb: warnGb,
      errorMessage:
        preflight.freeGb != null
          ? `Espaço em disco insuficiente na pasta de destino (${preflight.freeGb.toFixed(2)} GB livres; mínimo seguro de ${critGb} GB). Libere espaço ou personalize outra pasta.`
          : `Espaço em disco insuficiente na pasta de destino (mínimo seguro de ${critGb} GB).`,
      warningMessage: null,
      subfolders,
      masterAudioInsideTarget,
      masterAudioPreserved: true,
    }
  }

  if (preflight.status === 'warning_low_space') {
    return {
      targetDir: resolved,
      existsOnDisk,
      probeDir,
      writable: true,
      hasSufficientSpace: true,
      canProceed: true,
      status: 'warning_low_space',
      driveLetter,
      freeBytes: preflight.freeBytes,
      totalBytes: preflight.totalBytes,
      freeGb: preflight.freeGb,
      totalGb: preflight.totalGb,
      minRequiredGb: critGb,
      recommendedGb: warnGb,
      errorMessage: null,
      warningMessage:
        preflight.freeGb != null
          ? `Espaço disponível baixo (${preflight.freeGb.toFixed(2)} GB livres; recomendado ≥ ${warnGb} GB para frames, vídeos e exportações).`
          : `Espaço disponível abaixo do recomendado (≥ ${warnGb} GB).`,
      subfolders,
      masterAudioInsideTarget,
      masterAudioPreserved: true,
    }
  }

  return {
    targetDir: resolved,
    existsOnDisk,
    probeDir,
    writable: true,
    hasSufficientSpace: true,
    canProceed: true,
    status: 'valid',
    driveLetter,
    freeBytes: preflight.freeBytes,
    totalBytes: preflight.totalBytes,
    freeGb: preflight.freeGb,
    totalGb: preflight.totalGb,
    minRequiredGb: critGb,
    recommendedGb: warnGb,
    errorMessage: null,
    warningMessage: null,
    subfolders,
    masterAudioInsideTarget,
    masterAudioPreserved: true,
  }
}

export function inspectAllProductionsStorage(input: {
  primaryStorageDir: string
  runs: Array<{ runId: string; projectId: string; projectName: string; projectFolderPath: string | null }>
  overrideFreeBytes?: number
  overrideTotalBytes?: number
}): StorageOverviewReport {
  const preflight = checkStoragePreflight(input.primaryStorageDir, {
    overrideFreeBytes: input.overrideFreeBytes,
    overrideTotalBytes: input.overrideTotalBytes,
  })
  const productions: ProductionStorageBreakdown[] = []
  const cleanupSuggestions: StorageCleanupSuggestion[] = []
  for (const r of input.runs) {
    const inspected = inspectProductionStorage(r)
    productions.push(inspected.breakdown)
    cleanupSuggestions.push(...inspected.suggestions)
  }
  const totalUsedByProductionsBytes = productions.reduce((sum, p) => sum + p.totalBytes, 0)
  const totalReclaimableSuggestedBytes = cleanupSuggestions.reduce((sum, s) => sum + s.reclaimableBytes, 0)

  return {
    checkedAt: new Date().toISOString(),
    primaryStorageDir: path.resolve(input.primaryStorageDir),
    preflight,
    totalUsedByProductionsBytes,
    productions,
    cleanupSuggestions,
    totalReclaimableSuggestedBytes,
    autoDeletedFilesCount: 0,
  }
}
