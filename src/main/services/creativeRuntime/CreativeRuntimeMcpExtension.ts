/**
 * Fase 8 — Extensão MCP Plugável do Atlas Creative Runtime (Seção 22).
 *
 * Implementa `CreativeMcpExtensionProvider` para acoplar ao `AtlasMcpStdioServer` e ao
 * `atlasCentralBroker` sem duplicar nenhum servidor MCP nem nenhuma das 36 tools existentes.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { AtlasMcpToolDescriptor, ToolResultEnvelope } from '../../../shared/aiStudio/contracts'
import type { StockMediaCandidate, StockSourceId } from '../../../shared/creativeEngine/stockAndResearch'
import { sanitizeStockSecretFromText } from '../../../shared/creativeEngine/stockMediaConfig'
import type { CreativeMcpExtensionProvider } from '../creativeEngine/CreativeToolkitService'
import {
  defaultStockFootageEngineService,
  type StockFootageEngineService,
} from '../creativeEngine/StockFootageEngineService'
import {
  defaultStockMediaSecretStore,
  type StockMediaSecretStore,
} from '../creativeEngine/stockMediaSecretStore'
import { editorRepository } from '../../repositories/editorRepository'
import { defaultCreativeRuntimeService, type CreativeRuntimeService } from './CreativeRuntimeService'
import { defaultDependencyManagerService, type DependencyManagerService } from './DependencyManagerService'
import { defaultVisionAndMusicWorkerService, type VisionAndMusicWorkerService } from './VisionAndMusicWorkerService'
import { defaultNeuralMediaWorkerService, type NeuralMediaWorkerService } from './NeuralMediaWorkerService'
import { defaultCreativeCodeLabRuntimeService, type CreativeCodeLabRuntimeService } from './CreativeCodeLabRuntimeService'
import { defaultUniversalAssetBridgeService, type UniversalAssetBridgeService } from './UniversalAssetBridgeService'
import { defaultTypographyAndResourcesService, type TypographyAndResourcesService } from './TypographyAndResourcesService'
import { defaultBlenderHeadlessService, type BlenderHeadlessService } from './BlenderHeadlessService'
import { defaultDynamicMcpManagerService, type DynamicMcpManagerService } from './DynamicMcpManagerService'
import { defaultCreativeJobQueueService, type CreativeJobQueueService } from './CreativeJobQueueService'
import { defaultFfmpegCompositionEngine, type FfmpegCompositionEngine } from './FfmpegCompositionEngine'

export const CREATIVE_RUNTIME_MCP_TOOL_DESCRIPTORS: AtlasMcpToolDescriptor[] = [
  {
    name: 'discover_tools',
    description: 'Descobre dinamicamente ferramentas, bibliotecas, modelos, MCPs e motores criativos disponíveis no Atlas Creative Runtime.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        category: { type: 'string' },
        capability: { type: 'string' },
        onlyReady: { type: 'boolean' },
        freeOnly: { type: 'boolean' },
      },
    },
  },
  {
    name: 'get_tool_capabilities',
    description: 'Retorna o manifesto completo, licenças, requisitos, limitações e capacidades de um recurso criativo específico.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['resourceId'],
      properties: { resourceId: { type: 'string' } },
    },
  },
  {
    name: 'prepare_dependency',
    description: 'Prepara e valida sob demanda uma dependência aprovada em ambiente isolado compartilhado (reutilizando entre produções).',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['dependencyId'],
      properties: {
        dependencyId: { type: 'string' },
        projectId: { type: 'string' },
        runId: { type: 'string' },
        allowInstall: { type: 'boolean' },
      },
    },
  },
  {
    name: 'inspect_video',
    description: 'Inspeciona tecnicamente e visualmente um vídeo usando OpenCV + FFprobe (nitidez, contraste, exposição, movimento e rostos).',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['videoPath', 'projectId'],
      properties: {
        videoPath: { type: 'string' },
        projectId: { type: 'string' },
        sampleCount: { type: 'number' },
      },
    },
  },
  {
    name: 'compare_takes',
    description: 'Compara dois ou mais takes de vídeo quanto a nitidez, contraste, exposição, movimento e duração técnica.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['videoPaths', 'projectId'],
      properties: {
        videoPaths: { type: 'array', items: { type: 'string' } },
        projectId: { type: 'string' },
      },
    },
  },
  {
    name: 'detect_scenes',
    description: 'Detecta cortes, transições e limites de planos em um vídeo utilizando PySceneDetect.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['videoPath', 'projectId'],
      properties: {
        videoPath: { type: 'string' },
        projectId: { type: 'string' },
        threshold: { type: 'number' },
        adaptive: { type: 'boolean' },
      },
    },
  },
  {
    name: 'track_subject',
    description: 'Rastreia o sujeito principal (rosto/cantor/objeto) ao longo do vídeo com OpenCV e estabilidade temporal.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['videoPath', 'projectId'],
      properties: {
        videoPath: { type: 'string' },
        projectId: { type: 'string' },
        maxFrames: { type: 'number' },
      },
    },
  },
  {
    name: 'analyze_music_advanced',
    description: 'Executa análise musical complementar via Librosa (BPM, batidas, downbeats, onsets, energia, pausas e marcadores artísticos).',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['audioPath', 'projectId'],
      properties: {
        audioPath: { type: 'string' },
        projectId: { type: 'string' },
        maxDurationSec: { type: 'number' },
      },
    },
  },
  {
    name: 'segment_video',
    description: 'Segmenta o sujeito/cantor com máscara alfa temporal consistente (Apache-2.0) para composição em camadas.',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['videoPath', 'outputMaskPath', 'projectId'],
      properties: {
        videoPath: { type: 'string' },
        outputMaskPath: { type: 'string' },
        projectId: { type: 'string' },
        maxFrames: { type: 'number' },
      },
    },
  },
  {
    name: 'estimate_depth',
    description: 'Gera mapa de profundidade com Depth Anything V2 Small (Apache-2.0) e vídeo opcional de paralaxe 2.5D.',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['inputPath', 'outputDepthPath', 'projectId'],
      properties: {
        inputPath: { type: 'string' },
        outputDepthPath: { type: 'string' },
        outputParallaxVideoPath: { type: 'string' },
        projectId: { type: 'string' },
      },
    },
  },
  {
    name: 'upscale_media',
    description: 'Restaura e amplia resolução de imagem/frame preservando identidade facial e textura natural com inspeção comparativa.',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['inputPath', 'outputPath', 'projectId'],
      properties: {
        inputPath: { type: 'string' },
        outputPath: { type: 'string' },
        scale: { type: 'number' },
        projectId: { type: 'string' },
      },
    },
  },
  {
    name: 'interpolate_video',
    description: 'Interpola quadros para fluidez/slow-motion em B-rolls preservando duração (bloqueia vocais sem validação LipSync).',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['videoPath', 'outputPath', 'projectId'],
      properties: {
        videoPath: { type: 'string' },
        outputPath: { type: 'string' },
        multiplier: { type: 'number' },
        isVocalPerformance: { type: 'boolean' },
        lipSyncValidated: { type: 'boolean' },
        projectId: { type: 'string' },
      },
    },
  },
  {
    name: 'execute_creative_code',
    description: 'Executa e renderiza uma composição criativa programável (HyperFrames/GSAP/SVG/Three.js/GLSL) em sandbox isolado com inspeção.',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['compositionId', 'projectId', 'engine', 'title', 'htmlSource'],
      properties: {
        compositionId: { type: 'string' },
        projectId: { type: 'string' },
        engine: { type: 'string' },
        title: { type: 'string' },
        htmlSource: { type: 'string' },
        width: { type: 'number' },
        height: { type: 'number' },
        fps: { type: 'number' },
        durationSec: { type: 'number' },
        transparentBackground: { type: 'boolean' },
        outputFormat: { type: 'string' },
        parameters: { type: 'object' },
        previewOnly: { type: 'boolean' },
      },
    },
  },
  {
    name: 'import_external_asset',
    description: 'Valida em 10 passos e importa automaticamente qualquer mídia/composição no Atlas Editor via Universal Asset Bridge.',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['editorProjectId', 'filePath', 'originKind'],
      properties: {
        editorProjectId: { type: 'string' },
        filePath: { type: 'string' },
        originKind: { type: 'string' },
        license: { type: 'string' },
        commercialUseVerified: { type: 'boolean' },
        placeOnTimeline: { type: 'object' },
      },
    },
  },
  {
    name: 'recommend_and_prepare_typography',
    description: 'Recomenda fontes cinematográficas sem repetição e prepara fontes Google Fonts (SIL OFL) isoladamente sem alterar o Windows.',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['musicalStyle', 'emotionalMood'],
      properties: {
        musicalStyle: { type: 'string' },
        emotionalMood: { type: 'string' },
        recentlyUsedFamilies: { type: 'array', items: { type: 'string' } },
        prepareFont: { type: 'boolean' },
      },
    },
  },
  {
    name: 'render_blender_scene',
    description: 'Prepara projeto .blend editável e renderiza cena 3D em Blender Headless (ou recomenda Three.js se ausente).',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['sceneId', 'projectId', 'archetype', 'artisticRationale'],
      properties: {
        sceneId: { type: 'string' },
        projectId: { type: 'string' },
        archetype: { type: 'string' },
        titleText: { type: 'string' },
        artisticRationale: { type: 'string' },
        previewOnly: { type: 'boolean' },
      },
    },
  },
  {
    name: 'list_mcp_servers',
    description: 'Lista servidores MCP conectados, capacidades descobertas e auditoria de segurança do Dynamic MCP Manager.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_creative_job_status',
    description: 'Consulta ou cancela jobs criativos persistentes de longa duração sem bloquear a sessão de IA.',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        jobId: { type: 'string' },
        projectId: { type: 'string' },
        cancel: { type: 'boolean' },
      },
    },
  },
  {
    name: 'stock_list_sources',
    description:
      'Lista os bancos de mídia externos e acervo pessoal disponíveis para o Diretor Criativo (Pexels, Pixabay, Wikimedia Commons e pastas locais), limites observados e políticas de licença, sem expor credenciais.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: { type: 'object', properties: {} },
  },
  {
    name: 'stock_search_media',
    description:
      'Pesquisa vídeos ou imagens licenciadas comercialmente em bancos de mídia autorizados (Pexels, Pixabay, Wikimedia Commons, Acervo Pessoal), filtrando por licença comercial e relevância cinematográfica.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['query'],
      properties: {
        query: { type: 'string' },
        mediaKind: { type: 'string', enum: ['video', 'image'] },
        sources: { type: 'array', items: { type: 'string' } },
        preferredAspect: { type: 'string', enum: ['16:9', '9:16', '1:1'] },
        minDurationSec: { type: 'number' },
        limitPerSource: { type: 'number' },
      },
    },
  },
  {
    name: 'stock_acquire_and_import',
    description:
      'Valida licença comercial, baixa com deduplicação SHA-256 e inspeção técnica, grava STOCK_PROVENANCE_LEDGER.json, importa no Editor via Universal Asset Bridge e posiciona opcionalmente na timeline preservando áudio master e LipSync.',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['candidate', 'editorProjectId', 'narrativePurpose'],
      properties: {
        candidate: { type: 'object' },
        editorProjectId: { type: 'string' },
        destinationDir: { type: 'string' },
        productionId: { type: 'string' },
        narrativePurpose: { type: 'string' },
        targetPaletteHint: { type: 'string' },
        verifyTechnicalIntegrity: { type: 'boolean' },
        placeOnTimeline: {
          type: 'object',
          properties: {
            trackName: { type: 'string' },
            startSec: { type: 'number' },
            durationSec: { type: 'number' },
            inPointSec: { type: 'number' },
            fit: { type: 'string', enum: ['contain', 'cover'] },
            opacity: { type: 'number' },
            applyRecommendedColorGrade: { type: 'boolean' },
          },
        },
      },
    },
  },
  {
    name: 'stock_get_provenance_ledger',
    description:
      'Consulta o ledger STOCK_PROVENANCE_LEDGER.json de uma produção com licenças, autores, hashes SHA-256 e atribuições obrigatórias para inspeção ou Release Studio.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['destinationDir'],
      properties: {
        destinationDir: { type: 'string' },
      },
    },
  },
]

const HANDLED_NAMES = new Set(CREATIVE_RUNTIME_MCP_TOOL_DESCRIPTORS.map((d) => d.name))

export function createCreativeRuntimeMcpExtension(deps: {
  runtimeService?: CreativeRuntimeService
  dependencyManager?: DependencyManagerService
  visionWorker?: VisionAndMusicWorkerService
  neuralWorker?: NeuralMediaWorkerService
  codeLab?: CreativeCodeLabRuntimeService
  assetBridge?: UniversalAssetBridgeService
  typography?: TypographyAndResourcesService
  blender?: BlenderHeadlessService
  mcpManager?: DynamicMcpManagerService
  jobs?: CreativeJobQueueService
  ffmpeg?: FfmpegCompositionEngine
  stockEngine?: StockFootageEngineService
  stockSecretStore?: StockMediaSecretStore
  runtimeHomeOverride?: string | null
} = {}): CreativeMcpExtensionProvider {
  const runtimeService = deps.runtimeService ?? defaultCreativeRuntimeService
  const dependencyManager = deps.dependencyManager ?? defaultDependencyManagerService
  const visionWorker = deps.visionWorker ?? defaultVisionAndMusicWorkerService
  const neuralWorker = deps.neuralWorker ?? defaultNeuralMediaWorkerService
  const codeLab = deps.codeLab ?? defaultCreativeCodeLabRuntimeService
  const assetBridge = deps.assetBridge ?? defaultUniversalAssetBridgeService
  const typography = deps.typography ?? defaultTypographyAndResourcesService
  const blender = deps.blender ?? defaultBlenderHeadlessService
  const mcpManager = deps.mcpManager ?? defaultDynamicMcpManagerService
  const jobs = deps.jobs ?? defaultCreativeJobQueueService
  const ffmpeg = deps.ffmpeg ?? defaultFfmpegCompositionEngine
  const stockEngine = deps.stockEngine ?? defaultStockFootageEngineService
  const stockSecretStore = deps.stockSecretStore ?? defaultStockMediaSecretStore
  const homeOverride = deps.runtimeHomeOverride ?? null

  return {
    listDescriptors: () => CREATIVE_RUNTIME_MCP_TOOL_DESCRIPTORS,
    canHandle: (toolName: string) => HANDLED_NAMES.has(toolName),
    execute: async (toolName: string, rawInput: unknown): Promise<ToolResultEnvelope> => {
      const requestId = `crt_${crypto.randomUUID().slice(0, 8)}`
      const input = (rawInput && typeof rawInput === 'object' ? rawInput : {}) as Record<string, unknown>

      try {
        switch (toolName) {
          case 'discover_tools': {
            const resources = runtimeService.discoverResources(
              {
                category: typeof input.category === 'string' ? (input.category as never) : undefined,
                capability: typeof input.capability === 'string' ? input.capability : undefined,
                onlyReady: Boolean(input.onlyReady),
                freeOnly: Boolean(input.freeOnly),
                includeUnavailable: true,
              },
              { runtimeHomeOverride: homeOverride, skipExternalProbes: true },
            )
            return { status: 'ok', requestId, data: { count: resources.length, resources } }
          }

          case 'get_tool_capabilities': {
            const id = String(input.resourceId ?? '').trim()
            const manifest = runtimeService.getResourceCapabilities(id, {
              runtimeHomeOverride: homeOverride,
              skipExternalProbes: true,
            })
            if (!manifest) {
              return { status: 'fatal_error', requestId, error: { code: 'RESOURCE_NOT_FOUND', message: `Recurso não encontrado: ${id}` } }
            }
            return { status: 'ok', requestId, data: manifest }
          }

          case 'prepare_dependency': {
            const result = await dependencyManager.prepareDependency({
              dependencyId: String(input.dependencyId ?? ''),
              projectId: typeof input.projectId === 'string' ? input.projectId : undefined,
              runId: typeof input.runId === 'string' ? input.runId : undefined,
              allowInstall: input.allowInstall !== false,
              runtimeHomeOverride: homeOverride,
            })
            return {
              status: result.ok ? 'ok' : 'fatal_error',
              requestId,
              data: result,
              ...(result.ok ? {} : { error: { code: result.error || 'PREPARE_FAILED', message: result.validationDetail } }),
            }
          }

          case 'inspect_video': {
            const videoPath = String(input.videoPath ?? '')
            const projectId = String(input.projectId ?? 'default')
            const [probe, cv] = await Promise.all([
              ffmpeg.probeMedia(videoPath),
              visionWorker.inspectVideoOpenCv({
                videoPath,
                projectId,
                sampleCount: typeof input.sampleCount === 'number' ? input.sampleCount : 8,
                runtimeHomeOverride: homeOverride,
              }),
            ])
            return { status: 'ok', requestId, data: { technical: probe, visual: cv } }
          }

          case 'compare_takes': {
            const paths = Array.isArray(input.videoPaths) ? input.videoPaths.map(String) : []
            const projectId = String(input.projectId ?? 'default')
            const analyses = []
            for (const p of paths.slice(0, 6)) {
              const cv = await visionWorker.inspectVideoOpenCv({
                videoPath: p,
                projectId,
                sampleCount: 6,
                runtimeHomeOverride: homeOverride,
              })
              const score =
                Math.min(100, cv.summary.meanSharpness * 0.4) +
                Math.min(40, cv.summary.meanContrast * 0.8) +
                (cv.summary.likelyBlurry ? -25 : 15)
              analyses.push({
                videoPath: p,
                score: Math.round(score * 100) / 100,
                summary: cv.summary,
                durationSec: cv.durationSec,
              })
            }
            analyses.sort((a, b) => b.score - a.score)
            return {
              status: 'ok',
              requestId,
              data: { winner: analyses[0] ?? null, rankedTakes: analyses },
            }
          }

          case 'detect_scenes': {
            const res = await visionWorker.detectScenesPySceneDetect({
              videoPath: String(input.videoPath ?? ''),
              projectId: String(input.projectId ?? 'default'),
              threshold: typeof input.threshold === 'number' ? input.threshold : 27,
              adaptive: Boolean(input.adaptive),
              runtimeHomeOverride: homeOverride,
            })
            return { status: 'ok', requestId, data: res }
          }

          case 'track_subject': {
            const res = await visionWorker.trackSubjectOpenCv({
              videoPath: String(input.videoPath ?? ''),
              projectId: String(input.projectId ?? 'default'),
              maxFrames: typeof input.maxFrames === 'number' ? input.maxFrames : 120,
              runtimeHomeOverride: homeOverride,
            })
            return { status: 'ok', requestId, data: res }
          }

          case 'analyze_music_advanced': {
            const res = await visionWorker.analyzeMusicAdvanced({
              audioPath: String(input.audioPath ?? ''),
              projectId: String(input.projectId ?? 'default'),
              maxDurationSec: typeof input.maxDurationSec === 'number' ? input.maxDurationSec : null,
              runtimeHomeOverride: homeOverride,
            })
            return { status: 'ok', requestId, data: res }
          }

          case 'segment_video': {
            const res = await neuralWorker.segmentVideo({
              videoPath: String(input.videoPath ?? ''),
              outputMaskPath: String(input.outputMaskPath ?? ''),
              projectId: String(input.projectId ?? 'default'),
              maxFrames: typeof input.maxFrames === 'number' ? input.maxFrames : 90,
              runtimeHomeOverride: homeOverride,
            })
            return { status: 'ok', requestId, data: res }
          }

          case 'estimate_depth': {
            const res = await neuralWorker.estimateDepthAndParallax({
              inputPath: String(input.inputPath ?? ''),
              outputDepthPath: String(input.outputDepthPath ?? ''),
              outputParallaxVideoPath:
                typeof input.outputParallaxVideoPath === 'string' ? input.outputParallaxVideoPath : null,
              projectId: String(input.projectId ?? 'default'),
              runtimeHomeOverride: homeOverride,
            })
            return { status: 'ok', requestId, data: res }
          }

          case 'upscale_media': {
            const res = await neuralWorker.upscaleAndRestore({
              inputPath: String(input.inputPath ?? ''),
              outputPath: String(input.outputPath ?? ''),
              scale: input.scale === 4 ? 4 : 2,
              projectId: String(input.projectId ?? 'default'),
              runtimeHomeOverride: homeOverride,
            })
            return { status: 'ok', requestId, data: res }
          }

          case 'interpolate_video': {
            const res = await neuralWorker.interpolateVideo({
              videoPath: String(input.videoPath ?? ''),
              outputPath: String(input.outputPath ?? ''),
              multiplier: input.multiplier === 4 ? 4 : input.multiplier === 3 ? 3 : 2,
              isVocalPerformance: Boolean(input.isVocalPerformance),
              lipSyncValidated: Boolean(input.lipSyncValidated),
              projectId: String(input.projectId ?? 'default'),
              runtimeHomeOverride: homeOverride,
            })
            return { status: 'ok', requestId, data: res }
          }

          case 'execute_creative_code': {
            const res = await codeLab.executeAndInspect({
              compositionId: String(input.compositionId ?? `comp_${Date.now()}`),
              projectId: String(input.projectId ?? 'default'),
              engine: (String(input.engine ?? 'hyperframes_html') as never),
              title: String(input.title ?? 'Composição Criativa'),
              width: typeof input.width === 'number' ? input.width : 1280,
              height: typeof input.height === 'number' ? input.height : 720,
              fps: typeof input.fps === 'number' ? input.fps : 24,
              durationSec: typeof input.durationSec === 'number' ? input.durationSec : 2,
              transparentBackground: Boolean(input.transparentBackground),
              outputFormat: (String(input.outputFormat ?? 'webm_vp9_alpha') as never),
              htmlSource: String(input.htmlSource ?? ''),
              parameters: (input.parameters && typeof input.parameters === 'object'
                ? input.parameters
                : {}) as Record<string, string | number | boolean>,
              previewOnly: Boolean(input.previewOnly),
              runtimeHomeOverride: homeOverride,
            })
            return {
              status: res.ok ? 'ok' : 'fatal_error',
              requestId,
              data: res,
              ...(res.ok ? {} : { error: { code: 'CODE_LAB_FAILED', message: res.error || 'Falha na execução.' } }),
            }
          }

          case 'import_external_asset': {
            const res = await assetBridge.importToEditor({
              editorProjectId: String(input.editorProjectId ?? ''),
              filePath: String(input.filePath ?? ''),
              originKind: (String(input.originKind ?? 'creative_code_lab') as never),
              license: typeof input.license === 'string' ? input.license : undefined,
              commercialUseVerified: Boolean(input.commercialUseVerified),
              placeOnTimeline:
                input.placeOnTimeline && typeof input.placeOnTimeline === 'object'
                  ? (input.placeOnTimeline as never)
                  : null,
            })
            return {
              status: res.ok ? 'ok' : 'fatal_error',
              requestId,
              data: res,
              ...(res.ok ? {} : { error: { code: 'ASSET_BRIDGE_FAILED', message: res.error || 'Falha na importação.' } }),
            }
          }

          case 'recommend_and_prepare_typography': {
            const rec = typography.recommendTypographyForSong({
              musicalStyle: String(input.musicalStyle ?? ''),
              emotionalMood: String(input.emotionalMood ?? ''),
              recentlyUsedFamilies: Array.isArray(input.recentlyUsedFamilies)
                ? input.recentlyUsedFamilies.map(String)
                : [],
            })
            let prepared = null
            if (input.prepareFont) {
              prepared = await typography.prepareFontIsolated({
                fontId: rec.primary.id,
                runtimeHomeOverride: homeOverride,
              })
            }
            return { status: 'ok', requestId, data: { recommendation: rec, preparedFont: prepared } }
          }

          case 'render_blender_scene': {
            const res = await blender.prepareAndRenderScene({
              sceneId: String(input.sceneId ?? 'scene3d'),
              projectId: String(input.projectId ?? 'default'),
              archetype: (String(input.archetype ?? '3d_extruded_title') as never),
              titleText: typeof input.titleText === 'string' ? input.titleText : undefined,
              width: typeof input.width === 'number' ? input.width : 1280,
              height: typeof input.height === 'number' ? input.height : 720,
              fps: typeof input.fps === 'number' ? input.fps : 24,
              durationSec: typeof input.durationSec === 'number' ? input.durationSec : 2,
              previewOnly: input.previewOnly !== false,
              artisticRationale: String(input.artisticRationale ?? 'Composição 3D sob demanda'),
              runtimeHomeOverride: homeOverride,
            })
            return { status: 'ok', requestId, data: res }
          }

          case 'list_mcp_servers': {
            return {
              status: 'ok',
              requestId,
              data: {
                servers: mcpManager.listServers(),
                ecosystemAudit: mcpManager.getEvaluatedEcosystemAudit(),
              },
            }
          }

          case 'get_creative_job_status': {
            const jobId = typeof input.jobId === 'string' ? input.jobId.trim() : ''
            if (jobId && input.cancel) {
              const cancelled = jobs.cancelJob(jobId, homeOverride)
              return { status: 'ok', requestId, data: { jobId, cancelled, job: jobs.getJob(jobId, homeOverride) } }
            }
            if (jobId) {
              return { status: 'ok', requestId, data: { job: jobs.getJob(jobId, homeOverride) } }
            }
            const list = jobs.listJobs({
              projectId: typeof input.projectId === 'string' ? input.projectId : undefined,
              runtimeHomeOverride: homeOverride,
            })
            return { status: 'ok', requestId, data: { jobs: list } }
          }

          case 'stock_list_sources': {
            const snap = stockSecretStore.getSnapshot()
            return {
              status: 'ok',
              requestId,
              data: {
                sources: [
                  {
                    id: 'pexels',
                    name: snap.pexels.name,
                    available: snap.pexels.configured,
                    requiresApiKey: true,
                    licenseSummary: snap.pexels.licenseSummary,
                    attributionPolicy: snap.pexels.attributionPolicy,
                    rateLimit: snap.pexels.lastTest?.rateLimit ?? stockEngine.getLastObservedRateLimit('pexels'),
                    lastState: snap.pexels.lastTest?.state ?? (snap.pexels.configured ? 'valid' : 'not_configured'),
                  },
                  {
                    id: 'pixabay',
                    name: snap.pixabay.name,
                    available: snap.pixabay.configured,
                    requiresApiKey: true,
                    licenseSummary: snap.pixabay.licenseSummary,
                    attributionPolicy: snap.pixabay.attributionPolicy,
                    cachePolicy: snap.pixabay.cachePolicy,
                    rateLimit: snap.pixabay.lastTest?.rateLimit ?? stockEngine.getLastObservedRateLimit('pixabay'),
                    lastState: snap.pixabay.lastTest?.state ?? (snap.pixabay.configured ? 'valid' : 'not_configured'),
                  },
                  {
                    id: 'wikimedia_commons',
                    name: 'Wikimedia Commons',
                    available: snap.wikimediaCommons.enabled,
                    requiresApiKey: false,
                    licenseSummary: snap.wikimediaCommons.licenseSummary,
                    attributionPolicy: snap.wikimediaCommons.attributionPolicy,
                    lastState: snap.wikimediaCommons.enabled
                      ? (snap.wikimediaCommons.lastTest?.state ?? 'valid')
                      : 'disabled',
                  },
                  {
                    id: 'personal_library',
                    name: 'Acervo Pessoal Local',
                    available: snap.personalLibraries.length > 0 || stockEngine.listPersonalLibraries().length > 0,
                    requiresApiKey: false,
                    librariesCount: Math.max(snap.personalLibraries.length, stockEngine.listPersonalLibraries().length),
                  },
                ],
              },
            }
          }

          case 'stock_search_media': {
            const query = String(input.query ?? '').trim()
            if (!query) {
              return {
                status: 'fatal_error',
                requestId,
                error: { code: 'INVALID_QUERY', message: 'Informe o parâmetro query para pesquisar mídias.' },
              }
            }
            const mediaKind = input.mediaKind === 'image' ? 'image' : 'video'
            const allowedIds: StockSourceId[] = ['pexels', 'pixabay', 'wikimedia_commons', 'personal_library']
            const sources = Array.isArray(input.sources)
              ? input.sources
                  .map((s) => String(s) as StockSourceId)
                  .filter((s) => allowedIds.includes(s))
              : undefined
            const result = await stockEngine.search({
              query,
              mediaKind,
              sources,
              preferredAspect:
                input.preferredAspect === '9:16' || input.preferredAspect === '1:1'
                  ? input.preferredAspect
                  : '16:9',
              minDurationSec: typeof input.minDurationSec === 'number' ? input.minDurationSec : undefined,
              limitPerSource: typeof input.limitPerSource === 'number' ? input.limitPerSource : 5,
            })
            return {
              status: 'ok',
              requestId,
              data: {
                query,
                mediaKind,
                candidates: result.candidates.map((c) => ({
                  candidate: {
                    ...c.candidate,
                    previewUrl: sanitizeStockSecretFromText(c.candidate.previewUrl),
                    url: sanitizeStockSecretFromText(c.candidate.url),
                    downloadUrl: sanitizeStockSecretFromText(c.candidate.downloadUrl),
                  },
                  licenseApproved: c.licenseCheck.approved,
                  requiresAttribution: c.licenseCheck.requiresAttribution,
                  relevanceScore: c.relevance.score,
                  relevanceReason: c.relevance.reason,
                })),
                rejectedCount: result.rejectedCount,
                sourceDiagnostics: result.sourceDiagnostics.map((d) => ({
                  ...d,
                  note: sanitizeStockSecretFromText(d.note),
                })),
              },
            }
          }

          case 'stock_acquire_and_import': {
            const candidate = input.candidate as StockMediaCandidate | undefined
            const editorProjectId = String(input.editorProjectId ?? '').trim()
            const narrativePurpose = String(input.narrativePurpose ?? '').trim() || 'Apoio visual licenciado'
            if (!candidate || typeof candidate !== 'object' || !editorProjectId) {
              return {
                status: 'fatal_error',
                requestId,
                error: {
                  code: 'INVALID_SCHEMA',
                  message: 'Parâmetros candidate e editorProjectId são obrigatórios.',
                },
              }
            }
            const safeProjDir =
              typeof input.destinationDir === 'string' && input.destinationDir.trim()
                ? path.resolve(input.destinationDir.trim())
                : path.join(
                    runtimeService.getSnapshot({ runtimeHomeOverride: homeOverride, skipExternalProbes: true }).runtimeHome,
                    'projects',
                    editorProjectId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48),
                  )

            const acquired = await stockEngine.acquireLicensedCandidate({
              candidate,
              destinationDir: safeProjDir,
              narrativePurpose,
              targetPaletteHint: typeof input.targetPaletteHint === 'string' ? input.targetPaletteHint : undefined,
              productionId: typeof input.productionId === 'string' ? input.productionId : editorProjectId,
              verifyTechnicalIntegrity: input.verifyTechnicalIntegrity !== false,
            })

            const rawPlace =
              input.placeOnTimeline && typeof input.placeOnTimeline === 'object'
                ? (input.placeOnTimeline as Record<string, unknown>)
                : null

            const bridgeResult = await assetBridge.importToEditor({
              editorProjectId,
              filePath: acquired.localFilePath,
              displayName: `${candidate.title} (Stock ${candidate.origin})`,
              originKind: 'stock_licensed',
              license: acquired.provenance.license,
              commercialUseVerified: acquired.provenance.commercialUseAllowed,
              provenanceId: acquired.provenance.provenanceId,
              placeOnTimeline: rawPlace
                ? {
                    trackName:
                      typeof rawPlace.trackName === 'string' && rawPlace.trackName.trim()
                        ? rawPlace.trackName.trim()
                        : 'B-roll Stock Licenciado',
                    startSec: typeof rawPlace.startSec === 'number' ? rawPlace.startSec : 0,
                    durationSec: typeof rawPlace.durationSec === 'number' ? rawPlace.durationSec : undefined,
                    inPointSec: typeof rawPlace.inPointSec === 'number' ? rawPlace.inPointSec : 0,
                    fit: rawPlace.fit === 'contain' ? 'contain' : 'cover',
                    opacity: typeof rawPlace.opacity === 'number' ? rawPlace.opacity : 1,
                  }
                : null,
            })

            if (
              bridgeResult.ok &&
              bridgeResult.placedClipId &&
              rawPlace?.applyRecommendedColorGrade !== false
            ) {
              try {
                const proj = editorRepository.getProject(editorProjectId)
                if (proj) {
                  const nextTimeline = {
                    ...proj.timeline,
                    clips: proj.timeline.clips.map((c) =>
                      c.id === bridgeResult.placedClipId && !c.locked
                        ? { ...c, colorGrade: acquired.recommendedColorGrade }
                        : c,
                    ),
                  }
                  editorRepository.updateProject(editorProjectId, { timeline: nextTimeline })
                }
              } catch {
                /* mantém importação concluída */
              }
            }

            return {
              status: bridgeResult.ok ? 'ok' : 'fatal_error',
              requestId,
              data: {
                acquired: {
                  localFilePath: acquired.localFilePath,
                  sha256: acquired.sha256,
                  fileSizeBytes: acquired.fileSizeBytes,
                  deduplicatedFromCache: acquired.deduplicatedFromCache,
                  technicalValidation: acquired.technicalValidation,
                  recommendedColorGrade: acquired.recommendedColorGrade,
                  ledgerPath: acquired.ledgerPath,
                },
                provenance: acquired.provenance,
                bridgeResult,
              },
              ...(bridgeResult.ok
                ? {}
                : { error: { code: 'STOCK_IMPORT_FAILED', message: bridgeResult.error || 'Falha ao importar mídia.' } }),
            }
          }

          case 'stock_get_provenance_ledger': {
            const destDir = String(input.destinationDir ?? '').trim()
            if (!destDir) {
              return {
                status: 'fatal_error',
                requestId,
                error: { code: 'INVALID_PATH', message: 'Informe destinationDir para consultar o ledger.' },
              }
            }
            const entries = stockEngine.readProvenanceLedger(destDir)
            const requiredAttributions = entries
              .filter((e) => e.attributionRequired)
              .map((e) => e.attributionText)
            return {
              status: 'ok',
              requestId,
              data: {
                count: entries.length,
                entries,
                requiredAttributions,
              },
            }
          }

          default:
            return {
              status: 'fatal_error',
              requestId,
              error: { code: 'UNKNOWN_TOOL', message: `Ferramenta desconhecida: ${toolName}` },
            }
        }
      } catch (error) {
        return {
          status: 'fatal_error',
          requestId,
          error: {
            code: 'CREATIVE_RUNTIME_TOOL_ERROR',
            message: error instanceof Error ? error.message : String(error),
          },
        }
      }
    },
  }
}

export function ensureLocalArtifactReadable(filePath: string): boolean {
  try {
    return fs.existsSync(path.resolve(filePath))
  } catch {
    return false
  }
}
