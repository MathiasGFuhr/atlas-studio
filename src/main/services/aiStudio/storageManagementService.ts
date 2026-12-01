import fs from 'node:fs'
import path from 'node:path'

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
 * - Prioriza volumes saudáveis e alerta contra gravar produções volumosas no disco D:.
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
  const discouragedDrive = driveLetter === 'D'
  const discouragedDriveReason = discouragedDrive
    ? 'O disco D: está reservado/desaconselhado para novos arquivos volumosos; prefira um volume saudável como C:\\Projetos ou outro SSD configurado.'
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
