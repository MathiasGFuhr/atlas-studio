import type { StoryboardSceneCategory } from './storyboardEngine'
import type { AiStudioGenerationMode } from './types'

/**
 * Kit de prompts do modo manual do Clipe com IA.
 *
 * O Atlas faz análise, direção, referências e storyboard; o usuário gera no Google Flow à mão a partir deste kit.
 * Cada cena traz o prompt de imagem já vinculado aos ingredientes (as imagens de referência que devem ser anexadas
 * no Flow), o prompt de vídeo (B-roll) ou de performance (ComfyUI LTX), a janela de áudio e os nomes de arquivo
 * esperados na volta.
 */

export interface ManualFlowKitIngredient {
  refId: string
  /** Alias citado no prompt, ex.: `[cantor]`. */
  alias: string
  label: string
  fileName: string
  localPath: string
  mandatory: boolean
}

export type ManualFlowKitSceneStatus = 'needs_image' | 'needs_video' | 'ready_for_comfy' | 'done'

export interface ManualFlowKitScene {
  sceneNumber: number
  /** Código da cena no storyboard (V01, I02, B03...). */
  sceneCode: string
  category: StoryboardSceneCategory
  /** Performance (vocal ou instrumental) segue para o ComfyUI; B-roll é vídeo do Flow. */
  isBroll: boolean
  /** Cena final própria do clipe (B-roll único desta música; a frase final e os créditos vão por cima). */
  isClosing?: boolean
  requiresLipSync: boolean
  musicalSection: string
  lyricExcerpt: string
  editStartSec: number
  editEndSec: number
  genStartSec: number
  genEndSec: number
  /** Prompt de imagem pronto para o Flow, com a trava de identidade e os aliases dos ingredientes. */
  imagePrompt: string
  /** Prompt de vídeo do Flow (somente B-roll). */
  videoPrompt: string
  /** Prompt do ComfyUI LTX (somente performances). */
  lipsyncPrompt: string
  ingredients: ManualFlowKitIngredient[]
  warnings: string[]
  /** Posição na pasta única da cena (`Lipsync` para performances, `Broll` para B-rolls); 1 = primeira do clipe. */
  slot: number
  /** Onde salvar a imagem, relativo a `00_Flow`: `Lipsync\03.png` ou `Broll\02.png`. */
  saveAs: string
  /** Onde salvar o vídeo do Flow (só B-roll): `Broll\02.mp4`. */
  videoSaveAs: string | null
  frameImported: boolean
  frameApproved: boolean
  videoImported: boolean
  status: ManualFlowKitSceneStatus
}

export interface ManualFlowKitReference {
  refId: string
  label: string
  nodeKind: string
  bracketTag: string | null
  prompt: string
  promptSummaryPt: string
  aspectRatio: string | null
  /** Referências já existentes que devem ser anexadas no Flow ao gerar esta (pais no grafo visual). */
  upstream: Array<{ refId: string; label: string; localPath: string | null }>
  hasImage: boolean
  approved: boolean
  folderName: string
}

export interface ManualFlowKit {
  runId: string
  projectName: string
  generatedAt: string
  sceneGenerationMode: AiStudioGenerationMode
  referenceGenerationMode: AiStudioGenerationMode
  aspectRatio: string
  imageModel: string
  brollModel: string
  scenes: ManualFlowKitScene[]
  /** Preenchido apenas quando as referências também são manuais. */
  references: ManualFlowKitReference[]
  defaultExportFolder: string | null
}

export interface ManualFlowKitExportResult {
  folderPath: string
  sceneFolders: number
  referenceFolders: number
  copiedReferenceImages: number
  copiedAudioCuts: number
  kit: ManualFlowKit
}

/** Uma cena encontrada na pasta que o usuário devolveu do Flow. */
export interface ManualFlowFolderSceneMatch {
  sceneNumber: number
  sceneCode: string
  isBroll: boolean
  /** Imagem do Flow (frame inicial). */
  imagePath: string | null
  /** Vídeo do Flow (somente B-roll). */
  videoPath: string | null
  imageAlreadyImported: boolean
  videoAlreadyImported: boolean
}

export interface ManualFlowFolderScan {
  folderPath: string
  matches: ManualFlowFolderSceneMatch[]
  /** Cenas do storyboard sem nenhum arquivo na pasta. */
  missingSceneNumbers: number[]
  /** Arquivos/pastas numerados cujo número não existe no storyboard. */
  unknownEntries: string[]
}

/** Imagem encontrada na pasta de uma referência dentro de `00_Flow/Referencias`. */
export interface ManualFlowReferenceFolderMatch {
  refId: string
  label: string
  folderName: string
  imagePath: string
  /** O mesmo arquivo (SHA-256) já é uma versão desta referência. */
  alreadyImported: boolean
}

export interface ManualFlowFolderImportResult {
  scan: ManualFlowFolderScan
  importedFrames: number
  importedVideos: number
  skippedAlreadyImported: number
  errors: Array<{ sceneNumber: number; message: string }>
}

/** Arquivos que o usuário salva dentro da pasta da cena ao voltar do Flow. */
export const MANUAL_FLOW_KIT_FRAME_FILE = 'imagem.png'
/** Pasta do usuário na raiz do projeto: o Atlas grava os prompts aqui e importa sozinho o que aparecer. */
export const MANUAL_FLOW_ROOT_FOLDER = '00_Flow'
export const MANUAL_FLOW_REFERENCES_FOLDER = 'Referencias'
/** Pasta única das performances: o usuário salva as imagens numeradas na ordem do clipe (01.png, 02.png...). */
export const MANUAL_FLOW_LIPSYNC_FOLDER = 'Lipsync'
/** Pasta única dos B-rolls feitos à mão: `01.png` e `01.mp4`, `02.png` e `02.mp4`... */
export const MANUAL_FLOW_BROLL_FOLDER = 'Broll'
export const MANUAL_FLOW_PROMPTS_SHEET = 'PROMPTS.txt'
export const MANUAL_FLOW_INGREDIENTS_FOLDER = '_ingredientes'

export function pad2(n: number): string {
  return String(Math.max(0, Math.trunc(n))).padStart(2, '0')
}

/** Remove caracteres inválidos em nomes de pasta do Windows e espaços sobrando. */
export function safeKitName(raw: string, max = 60): string {
  const cleaned = Array.from(String(raw ?? ''))
    .map((ch) => (ch.charCodeAt(0) < 32 ? ' ' : ch))
    .join('')
    .replace(/[<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '')
  return cleaned.slice(0, max).trim() || 'item'
}

export function manualFlowReferenceFolderName(index: number, label: string): string {
  return `R${pad2(index + 1)} - ${safeKitName(label, 48)}`
}

export function resolveManualFlowSceneStatus(input: {
  isBroll: boolean
  frameImported: boolean
  frameApproved: boolean
  videoImported: boolean
  lipsyncDone: boolean
}): ManualFlowKitSceneStatus {
  if (input.isBroll) return input.videoImported ? 'done' : input.frameImported ? 'needs_video' : 'needs_image'
  if (input.lipsyncDone) return 'done'
  return input.frameImported ? 'ready_for_comfy' : 'needs_image'
}

/**
 * Cena que ainda pede trabalho no Flow: falta a imagem, ou o vídeo no B-roll. Performance com imagem já está na
 * Produção de Mídia (prompt do ComfyUI preenchido) e sai da lista do Flow para o usuário não se perder.
 */
export function isManualFlowSceneToGenerate(scene: Pick<ManualFlowKitScene, 'status'>): boolean {
  return scene.status === 'needs_image' || scene.status === 'needs_video'
}

/**
 * Status da cena no modo manual a partir dos assets dela. É a única regra usada pelo kit (main), pelo contador da aba
 * "Criar no Flow" e pelo card "Cenas", para os três nunca discordarem. Asset reprovado não conta; o B-roll com vídeo
 * importado está pronto mesmo sem imagem (vídeo feito direto no Flow).
 */
export function resolveManualFlowSceneStatusFromAssets(
  isBroll: boolean,
  assets: ReadonlyArray<{ assetRole: string; approvalStatus: string }>,
): ManualFlowKitSceneStatus {
  const live = assets.filter((a) => a.approvalStatus !== 'rejected')
  const frames = live.filter((a) => a.assetRole === 'frame_image')
  return resolveManualFlowSceneStatus({
    isBroll,
    frameImported: frames.length > 0,
    frameApproved: frames.some((a) => a.approvalStatus === 'approved'),
    videoImported: live.some((a) => a.assetRole === 'broll_video'),
    lipsyncDone: live.some((a) => a.assetRole === 'lipsync_video'),
  })
}

export function formatKitTimecode(totalSec: number): string {
  const safe = Math.max(0, Number.isFinite(totalSec) ? totalSec : 0)
  const m = Math.floor(safe / 60)
  const s = safe - m * 60
  return `${m}:${s.toFixed(2).padStart(5, '0')}`
}

function sceneHeader(scene: ManualFlowKitScene): string[] {
  const kind = scene.isBroll ? 'B-roll (vídeo no Flow)' : scene.requiresLipSync ? 'Performance vocal (lipsync no ComfyUI)' : 'Performance instrumental (ComfyUI)'
  const lines = [
    `CENA ${pad2(scene.sceneNumber)} · ${scene.sceneCode} · ${kind}`,
    `Trecho: ${formatKitTimecode(scene.editStartSec)} – ${formatKitTimecode(scene.editEndSec)} (${(scene.editEndSec - scene.editStartSec).toFixed(1)} s)`,
  ]
  if (scene.musicalSection.trim()) lines.push(`Seção: ${scene.musicalSection.trim()}`)
  if (scene.lyricExcerpt.trim()) lines.push(`Letra: ${scene.lyricExcerpt.trim().replace(/\s*\n\s*/g, ' / ')}`)
  return lines
}

/**
 * Prompt do Flow com o número da lista na frente (`03 - ...`). O Flow nomeia o arquivo baixado a partir do prompt,
 * então o arquivo já chega como `03_...png` e o Atlas casa pelo número, sem o usuário precisar renomear.
 */
export function numberManualFlowPrompt(slot: number, prompt: string): string {
  const text = prompt.trim()
  if (!text) return ''
  const prefix = `${pad2(slot)} - `
  return text.startsWith(prefix) ? text : `${prefix}${text}`
}

/** Nome do arquivo numerado na pasta única (`03.png`, `03.mp4`). */
export function manualFlowSlotFileName(slot: number, ext: 'png' | 'mp4' = 'png'): string {
  return `${pad2(slot)}.${ext}`
}

/**
 * `PROMPTS.txt` da pasta única (`Lipsync` ou `Broll`): as cenas na ordem, cada uma com o número do arquivo a salvar,
 * o trecho, os ingredientes a anexar (em `_ingredientes`) e os prompts.
 */
export function buildManualFlowFolderSheet(scenes: ManualFlowKitScene[], kind: 'performance' | 'broll'): string {
  const list = scenes.filter((s) => (kind === 'broll' ? s.isBroll : !s.isBroll)).sort((a, b) => a.slot - b.slot)
  const lines =
    kind === 'broll'
      ? [
          'B-ROLL · UMA PASTA SÓ',
          '',
          'Para cada item: gere a imagem no Flow e salve AQUI; depois gere o vídeo a partir dela e salve aqui também.',
          'Cada prompt já começa com o número da lista (01 - ...), e o Flow usa esse começo no nome do arquivo:',
          'pode salvar com o nome que vier, sem renomear. O Atlas importa sozinho e o B-roll entra na edição.',
          `Os ingredientes para anexar no Flow estão na pasta "${MANUAL_FLOW_INGREDIENTS_FOLDER}".`,
        ]
      : [
          'PERFORMANCES (LIPSYNC E BANDA) · UMA PASTA SÓ',
          '',
          'Gere cada imagem no Flow e salve AQUI, nesta pasta. Cada prompt já começa com o número da lista (01 - ...)',
          'e o Flow usa esse começo no nome do arquivo: pode salvar com o nome que vier, sem renomear.',
          'O Atlas importa sozinho e a imagem vai para Produção de Mídia com o prompt do ComfyUI já preenchido.',
          `Os ingredientes para anexar no Flow estão na pasta "${MANUAL_FLOW_INGREDIENTS_FOLDER}".`,
        ]
  for (const scene of list) {
    const label = scene.isBroll ? 'B-roll' : scene.requiresLipSync ? 'Lipsync' : 'Banda'
    const files = scene.isBroll
      ? `${manualFlowSlotFileName(scene.slot)} + ${manualFlowSlotFileName(scene.slot, 'mp4')}`
      : manualFlowSlotFileName(scene.slot)
    lines.push('', '='.repeat(60))
    lines.push(
      `${files} · ${scene.sceneCode} · ${label} · ${formatKitTimecode(scene.editStartSec)} – ${formatKitTimecode(scene.editEndSec)}`,
    )
    if (scene.musicalSection.trim()) lines.push(`Seção: ${scene.musicalSection.trim()}`)
    if (scene.lyricExcerpt.trim()) lines.push(`Letra: ${scene.lyricExcerpt.trim().replace(/\s*\n\s*/g, ' / ')}`)
    if (scene.ingredients.length > 0) {
      lines.push(`Anexe: ${scene.ingredients.map((i) => `${i.alias} ${i.label}${i.mandatory ? ' (obrigatório)' : ''}`).join(', ')}`)
    }
    if (scene.isBroll) {
      lines.push('', 'IMAGEM:', scene.imagePrompt.trim() || '(cena sem prompt de imagem)')
      lines.push('', 'VÍDEO:', scene.videoPrompt.trim() || '(cena sem prompt de vídeo)')
    } else {
      lines.push('', scene.imagePrompt.trim() || '(cena sem prompt de imagem)')
    }
    for (const w of scene.warnings) lines.push(`! ${w}`)
  }
  return `${lines.join('\n').trimEnd()}\n`
}

export function buildManualFlowReferenceSheet(ref: ManualFlowKitReference): string {
  const lines = [`REFERÊNCIA ${ref.bracketTag ?? ''} ${ref.label}`.replace(/\s+/g, ' ').trim()]
  if (ref.promptSummaryPt.trim()) lines.push(`Objetivo: ${ref.promptSummaryPt.trim()}`)
  if (ref.aspectRatio) lines.push(`Proporção: ${ref.aspectRatio}`)
  if (ref.upstream.length > 0) {
    lines.push('', 'Anexe no Flow as referências das quais esta depende (pasta "referencias"):')
    for (const up of ref.upstream) lines.push(`   - ${up.label}${up.localPath ? '' : ' (ainda sem imagem: gere-a antes)'}`)
  }
  lines.push(
    '',
    'Prompt: prompt.txt',
    `Salve a imagem gerada nesta pasta como "${MANUAL_FLOW_KIT_FRAME_FILE}": o Atlas importa sozinho e ela aparece no card desta referência para você aprovar.`,
  )
  return `${lines.join('\n')}\n`
}

/** `LEIA-ME.txt` da raiz do kit. */
export function buildManualFlowKitReadme(kit: ManualFlowKit): string {
  const performances = kit.scenes.filter((s) => !s.isBroll).length
  const brolls = kit.scenes.length - performances
  const lines = [
    `KIT DE PROMPTS · ${kit.projectName}`,
    `Gerado pelo Atlas em ${kit.generatedAt}`,
    `Proporção ${kit.aspectRatio} · Modelo de imagem sugerido: ${kit.imageModel || 'padrão da conta'}${kit.brollModel ? ` · Vídeo: ${kit.brollModel}` : ''}`,
    '',
    `${kit.scenes.length} cena(s): ${performances} performance(s) para o ComfyUI e ${brolls} B-roll(s) no Flow.`,
    '',
    'COMO USAR',
  ]
  let step = 1
  if (kit.references.length > 0) {
    lines.push(
      `${step++}. Comece pela pasta "${MANUAL_FLOW_REFERENCES_FOLDER}": gere cada referência no Flow, na ordem R01, R02..., e salve a imagem na pasta dela como "${MANUAL_FLOW_KIT_FRAME_FILE}". O Atlas importa sozinho; aprove no card da tela de Referências.`,
    )
  }
  lines.push(
    `${step++}. Performances (lipsync e banda): abra "${MANUAL_FLOW_LIPSYNC_FOLDER}\\${MANUAL_FLOW_PROMPTS_SHEET}", gere cada imagem no Flow e salve na própria pasta "${MANUAL_FLOW_LIPSYNC_FOLDER}". Cada prompt começa com o número da lista (01 - ...) e o arquivo baixado já vem com esse número no nome: não precisa renomear.`,
    `${step++}. B-roll feito por você (se houver): abra "${MANUAL_FLOW_BROLL_FOLDER}\\${MANUAL_FLOW_PROMPTS_SHEET}", gere a imagem e depois o vídeo no Flow e salve na pasta "${MANUAL_FLOW_BROLL_FOLDER}". Imagem e vídeo do mesmo B-roll levam o mesmo número no começo do prompt (e do arquivo). Se a IA do editor cria os B-rolls, esta pasta não aparece.`,
    `${step++}. Com o Atlas aberto nesta produção, tudo o que você salvar aqui é importado sozinho: as performances ficam prontas para o ComfyUI com o prompt de lipsync já preenchido e os B-rolls entram na edição.`,
    '',
    'O arquivo "roteiro_prompts.md" reúne todos os prompts num único lugar, se preferir copiar por lá.',
  )
  return `${lines.join('\n')}\n`
}

/** Todos os prompts num único Markdown: primeiro cantor e banda, depois os B-rolls, cada grupo na ordem do clipe. */
export function buildManualFlowKitMarkdown(kit: ManualFlowKit): string {
  const out: string[] = [`# Kit de prompts · ${kit.projectName}`, '']
  if (kit.references.length > 0) {
    out.push('## Referências visuais', '')
    for (const ref of kit.references) {
      out.push(`### ${ref.folderName}`, '')
      if (ref.upstream.length > 0) out.push(`Anexar: ${ref.upstream.map((u) => u.label).join(', ')}`, '')
      out.push('```', ref.prompt.trim(), '```', '')
    }
  }
  // Cantor e banda nunca ficam junto com os B-rolls: cada grupo tem a sua seção e a sua pasta.
  const groups = [
    { title: `## Cantor e banda · pasta ${MANUAL_FLOW_LIPSYNC_FOLDER}`, scenes: kit.scenes.filter((s) => !s.isBroll) },
    { title: `## B-roll · pasta ${MANUAL_FLOW_BROLL_FOLDER}`, scenes: kit.scenes.filter((s) => s.isBroll) },
  ].filter((g) => g.scenes.length > 0)
  for (const group of groups) {
    out.push(group.title, '')
    for (const scene of group.scenes) {
      out.push(`### ${scene.isBroll ? `${scene.saveAs} + ${scene.videoSaveAs}` : scene.saveAs}`, '')
      out.push(...sceneHeader(scene).slice(1).map((l) => `- ${l}`), '')
      if (scene.ingredients.length > 0) {
        out.push(`Ingredientes: ${scene.ingredients.map((i) => `${i.alias} ${i.label}`).join(', ')}`, '')
      }
      out.push('**Imagem (Flow)**', '', '```', scene.imagePrompt.trim(), '```', '')
      if (scene.isBroll) {
        out.push('**Vídeo (Flow)**', '', '```', scene.videoPrompt.trim(), '```', '')
      } else {
        out.push('**Performance (ComfyUI)**', '', '```', scene.lipsyncPrompt.trim(), '```', '')
      }
      for (const w of scene.warnings) out.push(`> ⚠ ${w}`, '')
    }
  }
  return `${out.join('\n').trim()}\n`
}
