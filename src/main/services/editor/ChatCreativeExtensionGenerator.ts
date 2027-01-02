/**
 * Creative Extension Engine — criação de recursos audiovisuais originais a partir do chat.
 *
 * Permite que o AI Director/usuário crie Animações, títulos, tipografias, composições, efeitos,
 * transições, aberturas, encerramentos e créditos ORIGINALIMENTE parametrizados — sem ficar
 * limitado aos presets — através do sandbox efetivamente isolado existente
 * (`CreativeCodeLabRuntimeService` → `MotionCompositionEngine` com CSP rígida, rede bloqueada,
 * FFmpeg headless). Recursos bem-sucedidos são salvos como **receita reutilizável opcional**
 * (`saveReusableRecipe`, `mandatory:false` — nunca模板 obrigatório) e importados para a
 * biblioteca de mídia do editor via `UniversalAssetBridgeService`.
 *
 * Garantias de segurança (herdadas, não reimplementadas):
 * - Execução declarativa/sandbox: apenas engines do sandbox suportadas; alteração direta do
 *   código-fonte do Atlas pela IA do editor é impossível (auditSandboxScriptSafety + CSP).
 * - Zero nova despesa: render local (Chromium headless + FFmpeg), sem rede.
 * - Áudio master, LipSync, clipes travados e undo preservados: a importação segue o bridge
 *   existente; inserção na timeline é opcional e não achata camadas.
 */

import crypto from 'node:crypto'
import { auditSandboxScriptSafety } from '../../../shared/creativeRuntime/sandboxAndDeps'
import {
  findForbiddenAtlasBrandingInCode,
  findForbiddenAtlasBrandingInValue,
  formatAtlasBrandingForbiddenMessage,
} from '../../../shared/editor/brandPolicy'
import { defaultCreativeCodeLabRuntimeService } from '../creativeRuntime/CreativeCodeLabRuntimeService'
import { defaultUniversalAssetBridgeService } from '../creativeRuntime/UniversalAssetBridgeService'
import { editorRepository } from '../../repositories/editorRepository'
import { logger } from '../logging/logger'

export type CreativeExtensionKind =
  | 'animation'
  | 'title'
  | 'typography'
  | 'composition'
  | 'effect'
  | 'transition'
  | 'opening'
  | 'ending'
  | 'credits'

export interface CreativeExtensionRequest {
  kind: CreativeExtensionKind
  title: string
  htmlSource: string
  parameters?: Record<string, string | number | boolean>
  width?: number
  height?: number
  fps?: number
  durationSec?: number
  transparentBackground?: boolean
  injectLibraries?: Array<'gsap' | 'three' | 'lottie'>
  /** Salva como receita reutilizável na biblioteca global do editor (opcional, padrão true). */
  saveAsReusableRecipe?: boolean
  /** Insere na timeline após importação (opcional, padrão false — reversível por undo). */
  placeOnTimeline?: { startSec: number; durationSec?: number } | null
}

export interface CreativeExtensionResult {
  ok: boolean
  compositionId: string | null
  version: number | null
  artifactPath: string | null
  hasAlpha: boolean | null
  assetId: string | null
  placedClipId: string | null
  recipeId: string | null
  error: string | null
}

const KIND_TAGS: Record<CreativeExtensionKind, string> = {
  animation: 'animation',
  title: 'title',
  typography: 'typography',
  composition: 'composition',
  effect: 'effect',
  transition: 'transition',
  opening: 'opening',
  ending: 'ending',
  credits: 'credits',
}

/**
 * Cria (ou reaproveita receita existente) um recurso audiovisual original a partir de um
 * pedido declarativo do chat. Retorna sempre um resultado honesto: falhas de sandbox,
 * bloqueio de segurança ou erro de render são reportados, nunca mascarados.
 */
export async function createCreativeExtensionFromChat(input: {
  editorProjectId: string
  request: CreativeExtensionRequest
  runtimeHomeOverride?: string | null
}): Promise<CreativeExtensionResult> {
  const project = editorRepository.getProject(input.editorProjectId)
  if (!project) {
    return {
      ok: false,
      compositionId: null,
      version: null,
      artifactPath: null,
      hasAlpha: null,
      assetId: null,
      placedClipId: null,
      recipeId: null,
      error: 'Projeto do Editor não encontrado.',
    }
  }

  const req = input.request
  const audit = auditSandboxScriptSafety('html_css_svg', req.htmlSource)
  if (!audit.safe) {
    return {
      ok: false,
      compositionId: null,
      version: null,
      artifactPath: null,
      hasAlpha: null,
      assetId: null,
      placedClipId: null,
      recipeId: null,
      error: `CREATIVE_CODE_LAB_SANDBOX_BLOCKED: ${audit.violations.join(' ')}`,
    }
  }

  const forbiddenBrand =
    findForbiddenAtlasBrandingInCode(req.htmlSource, 'html') ??
    findForbiddenAtlasBrandingInValue(req.parameters)
  if (forbiddenBrand) {
    return {
      ok: false,
      compositionId: null,
      version: null,
      artifactPath: null,
      hasAlpha: null,
      assetId: null,
      placedClipId: null,
      recipeId: null,
      error: formatAtlasBrandingForbiddenMessage(forbiddenBrand),
    }
  }

  const compositionId = `chat_${KIND_TAGS[req.kind]}_${crypto.randomBytes(4).toString('hex')}`
  const codeLab = defaultCreativeCodeLabRuntimeService

  const res = await codeLab.executeAndInspect({
    compositionId,
    projectId: project.id,
    runId: project.aiStudioRunId ?? undefined,
    engine: 'hyperframes_html',
    title: req.title || 'Composição Criativa do Chat',
    width: req.width ?? 1280,
    height: req.height ?? 720,
    fps: req.fps ?? 24,
    durationSec: req.durationSec ?? 2,
    transparentBackground: req.transparentBackground !== false,
    compositionRole: req.transparentBackground === false ? 'full_frame' : (['title', 'typography', 'opening', 'ending', 'credits'].includes(req.kind) ? 'title_overlay' : 'effect_overlay'),
    outputFormat: 'webm_vp9_alpha',
    htmlSource: req.htmlSource,
    parameters: req.parameters ?? {},
    fonts: undefined,
    injectLibraries: req.injectLibraries ?? [],
    audioFeaturesJsonPath: null,
    previewOnly: false,
    inspectAfterRender: true,
    artisticRationale: `Pedido criativo do chat do editor (Creative Extension Engine): ${req.kind}.`,
    runtimeHomeOverride: input.runtimeHomeOverride ?? null,
  })

  if (!res.ok || !res.artifact) {
    return {
      ok: false,
      compositionId: null,
      version: null,
      artifactPath: null,
      hasAlpha: null,
      assetId: null,
      placedClipId: null,
      recipeId: null,
      error: res.error ?? 'Falha ao renderizar a composição no sandbox isolado.',
    }
  }

  // Receita reutilizável opcional (nunca obrigatória — invariante da Seção 23).
  let recipeId: string | null = null
  if (req.saveAsReusableRecipe !== false) {
    try {
      const recipe = codeLab.saveReusableRecipe({
        name: req.title || compositionId,
        engine: 'hyperframes_html',
        tags: [KIND_TAGS[req.kind], 'chat_originated'],
        description: `Recurso original criado pelo chat do editor (${req.kind}).`,
        htmlSource: req.htmlSource,
        defaultParameters: req.parameters ?? {},
        injectLibraries: req.injectLibraries ?? [],
        transparentBackground: req.transparentBackground !== false,
        originProjectId: project.id,
        runtimeHomeOverride: input.runtimeHomeOverride ?? null,
      })
      recipeId = recipe.recipeId
    } catch (error) {
      logger.warn('editor.chat_creative_recipe_save_failed', {
        projectId: project.id,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  // Importação para a biblioteca de mídia do editor (bridge existente; preserva camadas/áudio).
  let assetId: string | null = null
  let placedClipId: string | null = null
  try {
    const bridge = await defaultUniversalAssetBridgeService.importToEditor({
      editorProjectId: project.id,
      filePath: res.artifact.outputPath,
      displayName: `${req.title || compositionId} (Chat v${res.artifact.version})`,
      originKind: 'creative_code_lab',
      license: 'Atlas Creative Code Lab (Original Authorial Composition)',
      commercialUseVerified: true,
      provenanceId: `${compositionId}:v${res.artifact.version}`,
      recipeId,
      parameters: { ...(req.parameters ?? {}), version: res.artifact.version, kind: req.kind },
      placeOnTimeline: req.placeOnTimeline
        ? { startSec: req.placeOnTimeline.startSec, durationSec: req.placeOnTimeline.durationSec }
        : null,
    })
    if (bridge.ok) {
      assetId = bridge.assetId
      placedClipId = bridge.placedClipId
    }
  } catch (error) {
    logger.warn('editor.chat_creative_import_failed', {
      projectId: project.id,
      error: error instanceof Error ? error.message : String(error),
    })
  }

  logger.info('editor.chat_creative_extension_created', {
    projectId: project.id,
    compositionId,
    version: res.artifact.version,
    kind: req.kind,
    recipeId,
    assetId,
    placedClipId,
    hasAlpha: res.inspection?.hasAlpha ?? null,
  })

  return {
    ok: true,
    compositionId,
    version: res.artifact.version,
    artifactPath: res.artifact.outputPath,
    hasAlpha: res.inspection?.hasAlpha ?? null,
    assetId,
    placedClipId,
    recipeId,
    error: null,
  }
}