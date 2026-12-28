import fs from 'node:fs'
import path from 'node:path'
import { displayImage, type PreviewReference, type PreviewReferenceJob, type PreviewScene } from '../../../shared/atlasPreview/contracts'
import type { ProjectCatalogCoverKind } from '../../../shared/projectCatalogCover'
import { backupPathFor, tryReadJsonDurable } from '../atlasPreview/durableJson'

export type MontageCover = { filePath: string; kind: ProjectCatalogCoverKind }
type MontagePlan = {
  sourceProjectId?: string
  updatedAt?: string
  scenes?: PreviewScene[]
  references?: PreviewReference[]
  automation?: { references?: PreviewReferenceJob[] }
}
type Montage = { sourceProjectId: string; updatedAt: string; covers: MontageCover[] }

/** O catálogo se atualiza sozinho: cada plano só é lido de novo quando o arquivo muda. */
const cache = new Map<string, { signature: string; montage: Montage | null }>()

function montageCovers(plan: MontagePlan): MontageCover[] {
  const references = plan.references ?? []
  const jobs = plan.automation?.references ?? []
  // A referência em uso é a da criação automática; versões anteriores continuam na lista.
  const current = (key: string, matches: (reference: PreviewReference) => boolean): PreviewReference | undefined => {
    const id = jobs.find((job) => job.key === key)?.referenceId
    return references.find((reference) => reference.id === id) ?? [...references].reverse().find(matches)
  }
  const covers: MontageCover[] = []
  // A cena do cantor mostra o look e o cenário deste vídeo na mesma imagem.
  for (const scene of plan.scenes ?? []) {
    const image = scene.track === 'singer' && scene.images?.length ? displayImage(scene) : undefined
    if (image?.path) covers.push({ filePath: image.path, kind: 'scene' })
  }
  const stage = current('stage', (reference) => reference.role === 'stage' && !/^plateia/i.test(reference.name))
  if (stage?.path) covers.push({ filePath: stage.path, kind: 'scenario' })
  // A ficha do cantor (CharacterSheet) fica de fora: ela se repete em todos os vídeos dele.
  const look = current('singer', (reference) => reference.role === 'singer' && /^look\b/i.test(reference.name))
  if (look?.path) covers.push({ filePath: look.path, kind: 'outfit' })
  return covers
}

function readMontage(file: string): Montage | null {
  try {
    const stat = fs.existsSync(file) ? fs.statSync(file) : fs.existsSync(backupPathFor(file)) ? fs.statSync(backupPathFor(file)) : null
    if (!stat) { cache.delete(file); return null }
    const bakStat = fs.existsSync(backupPathFor(file)) ? fs.statSync(backupPathFor(file)) : null
    const signature = `${stat.mtimeMs}:${stat.size}:${bakStat?.mtimeMs ?? 0}:${bakStat?.size ?? 0}`
    const cached = cache.get(file)
    if (cached?.signature === signature) return cached.montage
    const plan = tryReadJsonDurable<MontagePlan>(file)
    if (!plan) { cache.delete(file); return null }
    const montage = typeof plan.sourceProjectId === 'string'
      ? { sourceProjectId: plan.sourceProjectId, updatedAt: String(plan.updatedAt ?? ''), covers: montageCovers(plan) }
      : null
    cache.set(file, { signature, montage })
    return montage
  } catch {
    cache.delete(file)
    return null
  }
}

/** Imagens da montagem mais recente de cada projeto, da que melhor identifica o vídeo para a menos. */
export function previewMontageCovers(previewRoot: string): Map<string, MontageCover[]> {
  const newest = new Map<string, Montage>()
  let folders: fs.Dirent[] = []
  try { folders = fs.readdirSync(previewRoot, { withFileTypes: true }) } catch { /* nenhuma montagem criada ainda */ }
  for (const folder of folders) {
    if (!folder.isDirectory()) continue
    const montage = readMontage(path.join(previewRoot, folder.name, 'plan.json'))
    if (!montage) continue
    const previous = newest.get(montage.sourceProjectId)
    if (!previous || montage.updatedAt >= previous.updatedAt) newest.set(montage.sourceProjectId, montage)
  }
  return new Map([...newest].map(([projectId, montage]) => [projectId, montage.covers]))
}
