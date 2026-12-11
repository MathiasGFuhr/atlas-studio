import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { AiStudioIpcStoryboardScene } from '../../../shared/aiStudio/ipcTypes'
import {
  MANUAL_FLOW_INGREDIENTS_FOLDER,
  MANUAL_FLOW_BROLL_FOLDER,
  MANUAL_FLOW_LIPSYNC_FOLDER,
  MANUAL_FLOW_PROMPTS_SHEET,
  MANUAL_FLOW_REFERENCES_FOLDER,
  MANUAL_FLOW_ROOT_FOLDER,
  MANUAL_FLOW_SCENES_FOLDER,
  buildManualFlowKitMarkdown,
  buildManualFlowKitReadme,
  buildManualFlowFolderSheet,
  manualFlowSlotFileName,
  buildManualFlowReferenceSheet,
  manualFlowReferenceFolderName,
  manualFlowSceneFolderName,
  pad2,
  resolveManualFlowSceneStatus,
  safeKitName,
  type ManualFlowKit,
  type ManualFlowKitExportResult,
  type ManualFlowFolderScan,
  type ManualFlowFolderSceneMatch,
  type ManualFlowKitIngredient,
  type ManualFlowKitReference,
  type ManualFlowKitScene,
  type ManualFlowReferenceFolderMatch,
} from '../../../shared/aiStudio/manualFlowKit'
import { resolveStoryboardSceneCategory, type StoryboardSceneCategory } from '../../../shared/aiStudio/storyboardEngine'
import { normalizeAiStudioGenerationMode, type AiStudioRun, type AiStudioSceneAssetRecord } from '../../../shared/aiStudio/types'
import type {
  VisualDependencyGraphState,
  VisualReferenceDependencyNode,
} from '../../../shared/aiStudio/visualDependencyEngine'

/** Resultado mínimo do planejamento de ingredientes do Flow usado pelo kit (subconjunto de `prepareSceneFrameDispatchPlan`). */
export type ManualFlowScenePlan =
  | {
      allowed: true
      boundPrompt: string
      ingredients: ManualFlowKitIngredient[]
      warnings: string[]
    }
  | { allowed: false; message: string }

export interface BuildManualFlowKitInput {
  run: Pick<
    AiStudioRun,
    'id' | 'aspectRatio' | 'imageModel' | 'brollModel' | 'sceneGenerationMode' | 'referenceGenerationMode'
  >
  projectName: string
  projectFolderPath: string | null
  scenes: AiStudioIpcStoryboardScene[]
  assets: AiStudioSceneAssetRecord[]
  graph: VisualDependencyGraphState | null
  /** Mesmo planejamento de ingredientes do lote automático, sem nenhuma submissão ao Flow. */
  planScene: (scene: AiStudioIpcStoryboardScene, sceneCode: string, category: StoryboardSceneCategory) => ManualFlowScenePlan
  now?: () => Date
}

function asStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw.map((v) => String(v ?? '').trim()).filter(Boolean)
}

export function resolveKitSceneCode(scene: AiStudioIpcStoryboardScene, category: StoryboardSceneCategory): string {
  const fromAttr = typeof scene.attributes?.sceneId === 'string' ? scene.attributes.sceneId.trim() : ''
  if (fromAttr) return fromAttr
  const prefix = category === 'NARRATIVE_BROLL' ? 'B' : category === 'INSTRUMENTAL_PERFORMANCE' ? 'I' : 'V'
  return `${prefix}${pad2(scene.sceneNumber)}`
}

/** Corte de áudio da janela de geração criado pelo storyboard em `01_Audio` (mesma convenção do lote LTX). */
export function findSceneAudioCut(projectFolderPath: string | null, sceneNumber: number): string | null {
  if (!projectFolderPath) return null
  const audioDir = path.join(path.resolve(projectFolderPath), '01_Audio')
  if (!fs.existsSync(audioDir)) return null
  const direct = path.join(audioDir, `${pad2(sceneNumber)}_scene_${pad2(sceneNumber)}_gen.wav`)
  if (fs.existsSync(direct)) return direct
  const rx = new RegExp(`^0?${sceneNumber}[_-].*\\.wav$`, 'i')
  const matched = fs.readdirSync(audioDir).find((f) => rx.test(f))
  return matched ? path.join(audioDir, matched) : null
}

function nodeDepth(graph: VisualDependencyGraphState, refId: string, seen = new Set<string>()): number {
  if (seen.has(refId)) return 0
  seen.add(refId)
  const node = graph.nodes[refId]
  if (!node || node.upstreamRefIds.length === 0) return 0
  return 1 + Math.max(...node.upstreamRefIds.map((up) => nodeDepth(graph, up, seen)))
}

function isNodeApproved(node: VisualReferenceDependencyNode): boolean {
  return node.status === 'approved' || node.status === 'permanent_registered' || node.lockedForProduction === true
}

/** Referências que o usuário precisa gerar à mão: as planejadas pela direção de arte (com prompt), em ordem de dependência. */
export function buildManualFlowKitReferences(graph: VisualDependencyGraphState | null): ManualFlowKitReference[] {
  if (!graph) return []
  const nodes = Object.values(graph.nodes).filter(
    (n) => n.status !== 'permanent_registered' && Boolean(n.plannedPrompt?.trim()),
  )
  nodes.sort(
    (a, b) => nodeDepth(graph, a.refId) - nodeDepth(graph, b.refId) || a.label.localeCompare(b.label, 'pt-BR'),
  )
  return nodes.map((node, index) => ({
    refId: node.refId,
    label: node.label,
    nodeKind: node.nodeKind,
    bracketTag: node.bracketTag,
    prompt: node.plannedPrompt?.trim() ?? '',
    promptSummaryPt: node.plannedPromptPtSummary?.trim() ?? '',
    aspectRatio: node.aspectRatio ?? null,
    upstream: node.upstreamRefIds.map((upId) => {
      const up = graph.nodes[upId]
      const localPath = up?.currentLocalPath && fs.existsSync(up.currentLocalPath) ? up.currentLocalPath : null
      return { refId: upId, label: up?.label ?? upId, localPath }
    }),
    hasImage: Boolean(node.currentLocalPath && fs.existsSync(node.currentLocalPath)),
    approved: isNodeApproved(node),
    folderName: manualFlowReferenceFolderName(index, node.label),
  }))
}

export function buildManualFlowKit(input: BuildManualFlowKitInput): ManualFlowKit {
  const { run } = input
  const sceneMode = normalizeAiStudioGenerationMode(run.sceneGenerationMode)
  const referenceMode = normalizeAiStudioGenerationMode(run.referenceGenerationMode)
  const assetsFor = (sceneNumber: number, role: AiStudioSceneAssetRecord['assetRole']) =>
    input.assets.filter(
      (a) => a.sceneNumber === sceneNumber && a.assetRole === role && a.approvalStatus !== 'rejected' && fs.existsSync(a.localPath),
    )

  let nextLipsyncSlot = 1
  let nextBrollSlot = 1
  const scenes: ManualFlowKitScene[] = [...input.scenes]
    .sort((a, b) => a.sceneNumber - b.sceneNumber)
    .map((scene) => {
      const category = resolveStoryboardSceneCategory(scene)
      const sceneCode = resolveKitSceneCode(scene, category)
      const isBroll = category === 'NARRATIVE_BROLL'
      const plan = input.planScene(scene, sceneCode, category)
      const warnings: string[] = []
      let imagePrompt = (scene.flowPrompt || '').trim()
      let ingredients: ManualFlowKitIngredient[] = []
      if (plan.allowed) {
        imagePrompt = plan.boundPrompt.trim() || imagePrompt
        ingredients = plan.ingredients
        warnings.push(...plan.warnings)
      } else {
        warnings.push(`Ingredientes não resolvidos: ${plan.message}`)
      }
      if (!imagePrompt) warnings.push('Cena sem prompt de imagem no storyboard.')

      const frames = assetsFor(scene.sceneNumber, 'frame_image')
      const frameImported = frames.length > 0
      const frameApproved = frames.some((a) => a.approvalStatus === 'approved')
      const videoImported = assetsFor(scene.sceneNumber, 'broll_video').length > 0
      const lipsyncDone = assetsFor(scene.sceneNumber, 'lipsync_video').length > 0
      const folderName = manualFlowSceneFolderName({ sceneNumber: scene.sceneNumber, sceneCode, isBroll })
      const slot = isBroll ? nextBrollSlot++ : nextLipsyncSlot++
      const slotFolder = isBroll ? MANUAL_FLOW_BROLL_FOLDER : MANUAL_FLOW_LIPSYNC_FOLDER

      return {
        sceneNumber: scene.sceneNumber,
        sceneCode,
        category,
        isBroll,
        requiresLipSync: scene.requiresLipSync,
        musicalSection: String(scene.attributes?.musicalSection ?? scene.attributes?.section ?? '').trim(),
        lyricExcerpt: String(scene.attributes?.lyricExcerpt ?? scene.attributes?.lyrics ?? '').trim(),
        editStartSec: scene.editStartSec,
        editEndSec: scene.editEndSec,
        genStartSec: scene.genStartSec,
        genEndSec: scene.genEndSec,
        imagePrompt,
        videoPrompt: isBroll ? (scene.veoPrompt || '').trim() : '',
        lipsyncPrompt: isBroll ? '' : (scene.ltxPrompt || scene.flowPrompt || '').trim(),
        ingredients,
        warnings,
        folderName,
        slot,
        saveAs: `${slotFolder}\\${manualFlowSlotFileName(slot)}`,
        videoSaveAs: isBroll ? `${slotFolder}\\${manualFlowSlotFileName(slot, 'mp4')}` : null,
        audioCutPath: isBroll ? null : findSceneAudioCut(input.projectFolderPath, scene.sceneNumber),
        frameImported,
        frameApproved,
        videoImported,
        status: resolveManualFlowSceneStatus({ isBroll, frameImported, frameApproved, videoImported, lipsyncDone }),
      }
    })

  return {
    runId: run.id,
    projectName: input.projectName,
    generatedAt: (input.now?.() ?? new Date()).toISOString(),
    sceneGenerationMode: sceneMode,
    referenceGenerationMode: referenceMode,
    aspectRatio: run.aspectRatio,
    imageModel: run.imageModel ?? '',
    brollModel: run.brollModel ?? '',
    scenes,
    references: referenceMode === 'manual_flow' ? buildManualFlowKitReferences(input.graph) : [],
    defaultExportFolder: input.projectFolderPath
      ? path.join(path.resolve(input.projectFolderPath), MANUAL_FLOW_ROOT_FOLDER)
      : null,
  }
}

function copyInto(src: string, destDir: string, fileName: string): boolean {
  if (!src || !fs.existsSync(src)) return false
  fs.mkdirSync(destDir, { recursive: true })
  fs.copyFileSync(src, path.join(destDir, fileName))
  return true
}

function writeText(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text.endsWith('\n') ? text : `${text}\n`, 'utf8')
}

/**
 * Grava o kit em disco. Só escreve/atualiza os arquivos do próprio kit (prompts, fichas, cópias de referências e
 * áudios); imagens e vídeos que o usuário já salvou nas pastas das cenas nunca são apagados nem sobrescritos.
 */
export function writeManualFlowKit(kit: ManualFlowKit, folderPath: string): ManualFlowKitExportResult {
  const root = path.resolve(folderPath)
  fs.mkdirSync(root, { recursive: true })
  writeText(path.join(root, 'LEIA-ME.txt'), buildManualFlowKitReadme(kit))
  writeText(path.join(root, 'roteiro_prompts.md'), buildManualFlowKitMarkdown(kit))

  let copiedReferenceImages = 0
  // O áudio de cada performance vai direto ao ComfyUI pelo Atlas: o kit não copia mais cortes para o usuário.
  const copiedAudioCuts = 0

  for (const ref of kit.references) {
    const dir = path.join(root, MANUAL_FLOW_REFERENCES_FOLDER, ref.folderName)
    writeText(path.join(dir, 'prompt.txt'), ref.prompt)
    writeText(path.join(dir, 'REFERENCIA.txt'), buildManualFlowReferenceSheet(ref))
    ref.upstream.forEach((up, i) => {
      if (!up.localPath) return
      const ext = path.extname(up.localPath) || '.png'
      if (copyInto(up.localPath, path.join(dir, 'referencias'), `${i + 1} - ${safeKitName(up.label, 48)}${ext}`)) {
        copiedReferenceImages++
      }
    })
  }

  // Uma pasta só por tipo: `Lipsync` (performances) e `Broll` (B-rolls feitos à mão), cada uma com a lista de
  // prompts e cada ingrediente uma única vez em `_ingredientes`.
  const groups = [
    { folder: MANUAL_FLOW_LIPSYNC_FOLDER, kind: 'performance' as const, scenes: kit.scenes.filter((s) => !s.isBroll) },
    { folder: MANUAL_FLOW_BROLL_FOLDER, kind: 'broll' as const, scenes: kit.scenes.filter((s) => s.isBroll) },
  ].filter((g) => g.scenes.length > 0)
  for (const group of groups) {
    const dir = path.join(root, group.folder)
    writeText(path.join(dir, MANUAL_FLOW_PROMPTS_SHEET), buildManualFlowFolderSheet(kit.scenes, group.kind))
    const copied = new Set<string>()
    for (const ing of group.scenes.flatMap((s) => s.ingredients)) {
      if (copied.has(ing.localPath)) continue
      copied.add(ing.localPath)
      const ext = path.extname(ing.localPath) || '.png'
      const alias = ing.alias.replace(/[[\]]/g, '')
      if (copyInto(ing.localPath, path.join(dir, MANUAL_FLOW_INGREDIENTS_FOLDER), `${safeKitName(alias, 24)} - ${safeKitName(ing.label, 40)}${ext}`)) {
        copiedReferenceImages++
      }
    }
  }

  return {
    folderPath: root,
    sceneFolders: groups.length,
    referenceFolders: kit.references.length,
    copiedReferenceImages,
    copiedAudioCuts,
    kit,
  }
}

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp'])
const VIDEO_EXT = new Set(['.mp4', '.mov', '.webm', '.m4v'])

/** Número da cena no início do nome (`01`, `1`, `01 - V01 lipsync`, `03_broll.mp4`); `null` se não houver. */
export function leadingSceneNumber(name: string): number | null {
  const m = /^0*(\d{1,3})(?=$|[\s._-])/.exec(name.trim())
  if (!m) return null
  const n = Number(m[1])
  return Number.isInteger(n) && n > 0 ? n : null
}

/** Código de cena no início do nome (`V01`, `b3`, `I02 - banda`), normalizado como `V1`. */
export function leadingSceneCode(name: string): string | null {
  const m = /^([a-z]{1,2})0*(\d{1,3})(?=$|[\s._-])/i.exec(name.trim())
  return m ? `${m[1]!.toUpperCase()}${Number(m[2])}` : null
}

function normalizeSceneCode(code: string): string | null {
  return leadingSceneCode(code)
}

function pickMedia(dir: string, exts: Set<string>, preferredBase: string): string | null {
  let entries: fs.Dirent[] = []
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return null
  }
  const files = entries
    .filter((e) => e.isFile() && exts.has(path.extname(e.name).toLowerCase()))
    .map((e) => path.join(dir, e.name))
  if (files.length === 0) return null
  const preferred = files.find((f) => path.basename(f, path.extname(f)).toLowerCase() === preferredBase)
  if (preferred) return preferred
  // Sem o nome combinado: o arquivo mais recente da pasta (o último que o usuário baixou do Flow).
  return files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0] ?? null
}

function fileSha256(file: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

/**
 * Lê a pasta devolvida do Flow e casa cada arquivo com a cena pelo número. Aceita a estrutura do kit
 * (`01 - V01 lipsync/imagem.png`, `.../video.mp4`), pastas só com o número (`01/`) e arquivos soltos na raiz
 * (`01.png`, `3.mp4`). A pasta da cena tem prioridade sobre arquivos soltos; a subpasta `referencias` é ignorada.
 */
export function scanManualFlowFolder(input: {
  folderPath: string
  scenes: Array<{ sceneNumber: number; sceneCode: string; isBroll: boolean }>
  assets: AiStudioSceneAssetRecord[]
}): ManualFlowFolderScan {
  const selected = path.resolve(input.folderPath)
  if (!fs.existsSync(selected) || !fs.statSync(selected).isDirectory()) {
    throw new Error(`Pasta não encontrada: ${selected}`)
  }
  // Aceita a própria `00_Flow` (lê a subpasta `Cenas`) ou diretamente a pasta das cenas.
  const root = resolveSubfolderIfPresent(selected, MANUAL_FLOW_SCENES_FOLDER)
  const known = new Map(input.scenes.map((s) => [s.sceneNumber, s]))
  const byCode = new Map<string, number>()
  for (const s of input.scenes) {
    const code = normalizeSceneCode(s.sceneCode)
    if (code) byCode.set(code, s.sceneNumber)
  }
  /** Número da cena pelo nome: `01 ...` (número) ou `V01 ...` (código do storyboard). */
  const sceneOf = (name: string): number | null => {
    const n = leadingSceneNumber(name)
    if (n !== null) return n
    const code = leadingSceneCode(name)
    return code ? (byCode.get(code) ?? null) : null
  }
  const found = new Map<number, { image: string | null; video: string | null }>()
  const unknownEntries: string[] = []
  const slot = (n: number) => {
    const cur = found.get(n) ?? { image: null, video: null }
    found.set(n, cur)
    return cur
  }

  // Pastas únicas: em `Lipsync`, `01.png` é a 1ª performance do clipe; em `Broll`, `01.png` e `01.mp4` são o 1º
  // B-roll. O código da cena também vale (`V01.png`, `B02.mp4`).
  const singleFolders = [
    { name: MANUAL_FLOW_LIPSYNC_FOLDER, broll: false },
    { name: MANUAL_FLOW_BROLL_FOLDER, broll: true },
  ].map((f) => ({
    ...f,
    order: [...input.scenes].filter((s) => s.isBroll === f.broll).sort((a, b) => a.sceneNumber - b.sceneNumber),
  }))
  const singleDirs: string[] = []
  for (const folder of singleFolders) {
    const dir = path.basename(selected).toLowerCase() === folder.name.toLowerCase() ? selected : path.join(selected, folder.name)
    singleDirs.push(dir)
    let files: fs.Dirent[] = []
    try {
      files = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile())
    } catch {
      files = []
    }
    for (const entry of files.sort((a, b) => a.name.localeCompare(b.name))) {
      const ext = path.extname(entry.name).toLowerCase()
      const isImage = IMAGE_EXT.has(ext)
      const isVideo = VIDEO_EXT.has(ext)
      if (!isImage && !isVideo) continue
      const base = path.basename(entry.name, ext)
      const slotNumber = leadingSceneNumber(base)
      const code = slotNumber === null ? leadingSceneCode(base) : null
      const sceneNumber =
        slotNumber !== null ? (folder.order[slotNumber - 1]?.sceneNumber ?? null) : code ? (byCode.get(code) ?? null) : null
      const scene = sceneNumber === null ? undefined : known.get(sceneNumber)
      if (!scene || scene.isBroll !== folder.broll || (isVideo && !scene.isBroll)) {
        unknownEntries.push(`${folder.name}/${entry.name}`)
        continue
      }
      const target = slot(scene.sceneNumber)
      if (isImage && !target.image) target.image = path.join(dir, entry.name)
      if (isVideo && !target.video) target.video = path.join(dir, entry.name)
    }
  }

  const entries = singleDirs.includes(root) ? [] : fs.readdirSync(root, { withFileTypes: true })
  for (const entry of entries.filter((e) => e.isDirectory())) {
    const n = sceneOf(entry.name)
    if (n === null) continue
    if (!known.has(n)) {
      unknownEntries.push(entry.name)
      continue
    }
    const dir = path.join(root, entry.name)
    const cur = slot(n)
    cur.image = cur.image ?? pickMedia(dir, IMAGE_EXT, 'imagem')
    cur.video = cur.video ?? pickMedia(dir, VIDEO_EXT, 'video')
  }
  // Arquivos soltos, nomeados pelo número ou pelo código da cena: na pasta das cenas e na raiz de `00_Flow`.
  const looseDirs = (root === selected ? [root] : [root, selected]).filter((d) => !singleDirs.includes(d))
  for (const dir of looseDirs) {
    const files = dir === root ? entries.filter((e) => e.isFile()) : fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile())
    for (const entry of files) {
      const ext = path.extname(entry.name).toLowerCase()
      const isImage = IMAGE_EXT.has(ext)
      const isVideo = VIDEO_EXT.has(ext)
      if (!isImage && !isVideo) continue
      const n = sceneOf(path.basename(entry.name, ext))
      if (n === null) continue
      if (!known.has(n)) {
        unknownEntries.push(entry.name)
        continue
      }
      const cur = slot(n)
      const full = path.join(dir, entry.name)
      if (isImage && !cur.image) cur.image = full
      if (isVideo && !cur.video) cur.video = full
    }
  }

  const shaByRole = (sceneNumber: number, role: AiStudioSceneAssetRecord['assetRole']) =>
    new Set(input.assets.filter((a) => a.sceneNumber === sceneNumber && a.assetRole === role).map((a) => a.sha256))

  const matches: ManualFlowFolderSceneMatch[] = []
  const missingSceneNumbers: number[] = []
  for (const scene of [...input.scenes].sort((a, b) => a.sceneNumber - b.sceneNumber)) {
    const hit = found.get(scene.sceneNumber)
    // Vídeo só faz sentido no B-roll: performances ganham vídeo no ComfyUI.
    const videoPath = scene.isBroll ? (hit?.video ?? null) : null
    const imagePath = hit?.image ?? null
    if (!imagePath && !videoPath) {
      missingSceneNumbers.push(scene.sceneNumber)
      continue
    }
    matches.push({
      sceneNumber: scene.sceneNumber,
      sceneCode: scene.sceneCode,
      isBroll: scene.isBroll,
      imagePath,
      videoPath,
      imageAlreadyImported: imagePath ? shaByRole(scene.sceneNumber, 'frame_image').has(fileSha256(imagePath)) : false,
      videoAlreadyImported: videoPath ? shaByRole(scene.sceneNumber, 'broll_video').has(fileSha256(videoPath)) : false,
    })
  }
  return { folderPath: root, matches, missingSceneNumbers, unknownEntries }
}

function resolveSubfolderIfPresent(root: string, sub: string): string {
  const candidate = path.join(root, sub)
  try {
    return fs.statSync(candidate).isDirectory() ? candidate : root
  } catch {
    return root
  }
}

/**
 * Lê `00_Flow/Referencias` (ou a pasta indicada) e casa cada subpasta com a referência pelo nome que o kit criou
 * (`R03 - Banda — look da produção`). Aceita também a pasta renomeada só com o nome da referência, sem o `R03 - `.
 * Usa `imagem.png` (ou a imagem mais recente da pasta); a subpasta `referencias` com os ingredientes é ignorada.
 */
export function scanManualFlowReferenceFolder(input: {
  folderPath: string
  references: Array<Pick<ManualFlowKitReference, 'refId' | 'label' | 'folderName'>>
  graph: VisualDependencyGraphState | null
}): ManualFlowReferenceFolderMatch[] {
  const root = resolveSubfolderIfPresent(path.resolve(input.folderPath), MANUAL_FLOW_REFERENCES_FOLDER)
  let entries: fs.Dirent[] = []
  try {
    entries = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory())
  } catch {
    return []
  }
  const norm = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
  const matches: ManualFlowReferenceFolderMatch[] = []
  for (const ref of input.references) {
    const byName = entries.find((e) => norm(e.name) === norm(ref.folderName))
    const byLabel = entries.find((e) => norm(e.name.replace(/^R\d+\s*-\s*/i, '')) === norm(safeKitName(ref.label, 48)))
    const entry = byName ?? byLabel
    if (!entry) continue
    const imagePath = pickMedia(path.join(root, entry.name), IMAGE_EXT, 'imagem')
    if (!imagePath) continue
    const node = input.graph?.nodes[ref.refId]
    const knownShas = new Set(
      [node?.currentSha256, ...(node?.versionHistory ?? []).map((v) => v.sha256)].filter((x): x is string => Boolean(x)),
    )
    matches.push({
      refId: ref.refId,
      label: ref.label,
      folderName: entry.name,
      imagePath,
      alreadyImported: knownShas.has(fileSha256(imagePath)),
    })
  }
  return matches
}

export function asKitStringList(raw: unknown): string[] {
  return asStringList(raw)
}
