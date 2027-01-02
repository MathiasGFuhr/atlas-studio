/**
 * Fase 8 — Extensão MCP Plugável do Atlas Creative Runtime (Seção 22).
 *
 * Implementa `CreativeMcpExtensionProvider` para acoplar ao `AtlasMcpStdioServer` e ao
 * `atlasCentralBroker` sem duplicar nenhum servidor MCP nem nenhuma das 36 tools existentes.
 */

import crypto from 'node:crypto'
import { resolveCompositionRole } from './titleOverlayQuality'
import fs from 'node:fs'
import { resolveProductionCreativeWorkspace } from './runtimePaths'
import { applyDesignedWatermark } from '../editor/videoWatermark'
import { WATERMARK_LAYOUTS } from '../../../shared/editor/watermarkDesign'
import { EDITOR_WATERMARK_CORNERS } from '../../../shared/editor/types'
import os from 'node:os'
import path from 'node:path'
import { getUserDataPath } from '../../paths'
import type { AtlasMcpToolDescriptor, McpImageContentBlock, ToolResultEnvelope } from '../../../shared/aiStudio/contracts'
import type { ExecutionAuthContext } from '../aiStudio/AtlasToolsExecutor'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { persistentProductionQueueStore } from '../aiStudio/PersistentProductionQueueStore'
import {
  resolveLinkedProductionRun,
  resolveProductionFlowProject,
  sceneImagesAsExpansionReferences,
} from '../aiStudio/productionDossier'
import {
  summarizeExpansionSessionOperationalState,
  type BrollExpansionQuantityMode,
  type DirectorProposedExpansionScene,
} from '../../../shared/creativeEngine/cinematicExpansion'
import { inspectPublicVimeoReference, searchPublicVimeoReferences } from '../creativeEngine/vimeoResearchReference'
import { CinematographicResearchService } from '../creativeEngine/CinematographicResearchService'
import type { StockMediaCandidate, StockSourceId } from '../../../shared/creativeEngine/stockAndResearch'
import { sanitizeStockSecretFromText } from '../../../shared/creativeEngine/stockMediaConfig'
import {
  defaultCreativeToolkitService,
  type CreativeMcpExtensionProvider,
  type CreativeToolkitService,
} from '../creativeEngine/CreativeToolkitService'
import {
  defaultCinematicExpansionOrchestrator,
  type CinematicExpansionOrchestrator,
  type ExpansionReferenceImage,
} from '../creativeEngine/CinematicExpansionOrchestrator'
import {
  defaultStockFootageEngineService,
  type StockFootageEngineService,
} from '../creativeEngine/StockFootageEngineService'
import {
  defaultStockMediaSecretStore,
  type StockMediaSecretStore,
} from '../creativeEngine/stockMediaSecretStore'
import { editorRepository } from '../../repositories/editorRepository'
import { getEditorMusicalMap, groundEditorBrollProposals } from '../editor/editorMusicalMap'
import { projectRepository } from '../../repositories/projectRepository'
import { defaultCreativeRuntimeService, type CreativeRuntimeService } from './CreativeRuntimeService'
import { defaultDependencyManagerService, type DependencyManagerService } from './DependencyManagerService'
import { defaultVisionAndMusicWorkerService, type VisionAndMusicWorkerService } from './VisionAndMusicWorkerService'
import { defaultNeuralMediaWorkerService, type NeuralMediaWorkerService } from './NeuralMediaWorkerService'
import { defaultCreativeCodeLabRuntimeService, type CreativeCodeLabRuntimeService } from './CreativeCodeLabRuntimeService'
import { REMOTION_RENDER_LIMITS } from '../../../shared/creativeRuntime/remotion'
import { defaultRemotionCompositionEngine, type RemotionCompositionEngine } from './RemotionCompositionEngine'
import { defaultUniversalAssetBridgeService, type UniversalAssetBridgeService } from './UniversalAssetBridgeService'
import { defaultTypographyAndResourcesService, type TypographyAndResourcesService } from './TypographyAndResourcesService'
import { defaultBlenderHeadlessService, type BlenderHeadlessService } from './BlenderHeadlessService'
import { defaultDynamicMcpManagerService, type DynamicMcpManagerService } from './DynamicMcpManagerService'
import { defaultCreativeJobQueueService, type CreativeJobQueueService } from './CreativeJobQueueService'
import { defaultFfmpegCompositionEngine, type FfmpegCompositionEngine } from './FfmpegCompositionEngine'
import { validateContainedPath } from '../security/networkAndPathGuards'
import { EDITOR_ATLAS_FLOW_TOOLS, executeEditorAtlasFlowTool } from '../editor/EditorAtlasFlowService'
import { ATLAS_BRANDING_FORBIDDEN_CODE, isAtlasBrandingForbiddenError } from '../../../shared/editor/brandPolicy'

/** Campos de `DirectorProposedExpansionScene` que o modelo precisa conhecer para propor cenas. */
const EXPANSION_PROPOSALS_SCHEMA = {
  type: 'array',
  description:
    'Cenas propostas por você. Para planejar exatamente estas, use quantityMode "custom" e customCount igual ao número de itens.',
  items: {
    type: 'object',
    required: ['artisticPurpose', 'category', 'creativeRationale', 'musicalSection', 'suggestedTimestampSec', 'desiredTimelineDurationSec', 'videoPrompt'],
    properties: {
      artisticPurpose: { type: 'string' },
      category: {
        type: 'string',
        enum: ['narrative', 'symbolic', 'ambient', 'instrumental', 'non_vocal_performance', 'continuity', 'opening_closing', 'authorial'],
      },
      creativeRationale: { type: 'string', description: 'Ligação da cena com a letra e com os planos vizinhos.' },
      musicalSection: { type: 'string' },
      suggestedTimestampSec: { type: 'number' },
      desiredTimelineDurationSec: { type: 'number' },
      videoPrompt: { type: 'string', description: 'Ação, câmera e luz do plano, sem canto nem texto na tela.' },
      imagePrompt: { type: 'string' },
      requiredReferenceIds: {
        type: 'array',
        items: { type: 'string' },
        description:
          'refId da imagem já criada que será o quadro inicial do vídeo (ex.: "frame:V07"). Liste com create_contact_sheet { storyboardFrames: true }.',
      },
      requiresIdentityContinuity: { type: 'boolean', description: 'true quando o cantor ou a banda aparecem.' },
      preserveStageMap: { type: 'boolean' },
      reservationId: { type: 'string' },
      placeholderClipId: { type: 'string' },
    },
  },
}

export const CREATIVE_RUNTIME_MCP_TOOL_DESCRIPTORS: AtlasMcpToolDescriptor[] = [
  ...EDITOR_ATLAS_FLOW_TOOLS,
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
    description:
      'Executa e renderiza uma composição criativa programável versionada (HTML/CSS/SVG/GSAP/Three.js/GLSL) em Chromium headless isolado frame-a-frame. O motor avança cada quadro chamando `window.__ATLAS_SEEK__(frame, timeSec, progress)` (onde `frame` é 0..frameCount-1, `timeSec` é segundos e `progress` é 0..1) e também avança automaticamente animações CSS/Web Animations e GSAP. Para títulos sobre vídeo use compositionRole=title_overlay, fundo totalmente transparente fora das letras/elementos pequenos; sem placas grandes, manchas ou gradientes de tela e com sombras discretas. Se o controle alfa reprovar, corrija e renderize outra versão antes de importar. Cartela de fundo intencional: full_frame; efeitos independentes: effect_overlay. PROIBIDO inserir "Atlas", "Atlas IA", "Atlas AI" ou "Atlas Studio" em textos visíveis do vídeo. Preserva v1/v2 editáveis, importa automaticamente em editor_assets (retornando `editorAssetId`) e devolve prévia visual do quadro central em bloco MCP { type: "image" } (G6 / T50).',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['compositionId', 'projectId', 'engine', 'title', 'htmlSource'],
      properties: {
        compositionId: { type: 'string' },
        projectId: { type: 'string' },
        editorProjectId: { type: 'string' },
        runId: { type: 'string' },
        engine: { type: 'string', enum: ['hyperframes_html', 'gsap_svg_lottie', 'three_webgl_shader'] },
        title: { type: 'string' },
        htmlSource: {
          type: 'string',
          description:
            'HTML/CSS/SVG/JS autocontido (sem rede externa). Defina `window.__ATLAS_SEEK__ = (frame, timeSec, progress) => { ... }` para posicionar a animação de forma determinística em cada quadro (`progress` de 0 a 1). Também há acesso a `window.__ATLAS_META__` (`width`, `height`, `fps`, `durationSec`, `frameCount`) e `window.__ATLAS_PARAMS__`.',
        },
        width: { type: 'number' },
        height: { type: 'number' },
        fps: { type: 'number' },
        durationSec: {
          type: 'number',
          description: 'Duração em segundos. O render é frame-a-frame em Chromium CPU: prefira 3 a 10 s em 1920x1080@24fps, dentro do limite de 4 min por render.',
        },
        transparentBackground: { type: 'boolean', description: 'Obrigatório true para lettering/título sobre a cena; não crie manchas ou fundos de contraste. Para cartelas intencionais use full_frame.' },
        compositionRole: { type: 'string', enum: ['title_overlay', 'effect_overlay', 'full_frame'], description: 'title_overlay para títulos, créditos ou lower thirds transparentes; full_frame somente para fundo intencional; effect_overlay para outros efeitos.' },
        outputFormat: { type: 'string', enum: ['webm_vp9_alpha', 'mp4_h264', 'mov_prores4444', 'png_sequence'] },
        version: { type: 'number' },
        injectLibraries: { type: 'array', items: { type: 'string', enum: ['gsap', 'three', 'lottie'] } },
        fonts: { type: 'array', items: { type: 'object' } },
        audioFeaturesJsonPath: { type: 'string' },
        artisticRationale: { type: 'string' },
        parameters: { type: 'object' },
        previewOnly: { type: 'boolean' },
        autoImportToEditor: { type: 'boolean' },
      },
    },
  },
  {
    name: 'render_remotion_video',
    description:
      'Compila e renderiza uma composição React/TSX com o motor oficial Remotion (remotion, @remotion/transitions, @remotion/shapes, @remotion/paths, @remotion/noise, @remotion/motion-blur, @remotion/media-utils, @remotion/captions, @remotion/layout-utils) em processo Node isolado local. Pode combinar mídias reais do projeto via `mediaBindings` (acessadas com `staticFile(props.atlas.media.<alias>)` em `<OffthreadVideo>`, `<Img>`, `<Audio>`), usar legendas/batidas do projeto injetadas em `props.atlas.captions` e `props.atlas.beats`, gerar MP4 H.264 completo ou WebM VP9 com canal alfa real (`transparentBackground: true`), validar qualidade alfa de títulos, importar automaticamente no Editor (`editorAssetId`), posicionar na timeline (`placeOnTimeline`) e retornar prévia visual em `mcpImages`. PROIBIDO inserir "Atlas", "Atlas IA", "Atlas AI" ou "Atlas Studio" em textos visíveis do vídeo.',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['compositionId', 'projectId', 'title', 'tsxSource', 'durationSec'],
      properties: {
        compositionId: {
          type: 'string',
          description: 'Identificador estável da composição (ex.: "abertura_remotion", "letra_refrao_1", "split_dueto"). Reutilizar o mesmo ID cria v2, v3… preservando histórico.',
        },
        projectId: { type: 'string' },
        editorProjectId: { type: 'string' },
        runId: { type: 'string' },
        title: { type: 'string' },
        tsxSource: {
          type: 'string',
          description:
            'Código React/TSX do componente principal (use `export default function Main(props) { ... }` ou `export const Main = ...`). Imports permitidos: `remotion`, `@remotion/*`, `react`, `./*`. Use `useCurrentFrame()`, `useVideoConfig()`, `interpolate()`, `spring()`, `Sequence`, `Series`, `AbsoluteFill`, `OffthreadVideo`, `Img`, `Audio`, `staticFile(props.atlas.media.<alias>)`. Sem rede externa nem módulos Node.',
        },
        extraFiles: {
          type: 'object',
          description: `Opcional: mapa de até ${REMOTION_RENDER_LIMITS.maxExtraFiles} arquivos auxiliares dentro de \`src/\` (ex.: \`{ "SceneA.tsx": "..." }\`).`,
        },
        inputProps: {
          type: 'object',
          description: 'Props JSON entregues ao componente. O Atlas injeta automaticamente `props.atlas` (`meta`, `media`, `captions`, `beats`, `fonts`).',
        },
        mediaBindings: {
          type: 'array',
          description: `Até ${REMOTION_RENDER_LIMITS.maxMediaBindings} mídias reais do projeto para usar dentro da composição Remotion via \`staticFile(props.atlas.media.<alias>)\`.`,
          items: {
            type: 'object',
            required: ['alias'],
            properties: {
              alias: { type: 'string', description: 'Nome curto usado em props.atlas.media.<alias> (ex.: "clipA", "cantor", "capa").' },
              assetId: { type: 'string', description: 'ID do asset no projeto do Editor (preferencial).' },
              filePath: { type: 'string', description: 'Caminho autorizado dentro da pasta do projeto (alternativa a assetId).' },
            },
          },
        },
        includeProjectTiming: { type: 'boolean', description: 'Padrão true: injeta legendas e seções musicais do projeto em props.atlas.' },
        width: { type: 'number', description: 'Largura em pixels (padrão 1920; para Shorts 9:16 use 1080).' },
        height: { type: 'number', description: 'Altura em pixels (padrão 1080; para Shorts 9:16 use 1920).' },
        fps: { type: 'number', description: 'FPS da composição (padrão 24).' },
        durationSec: { type: 'number', description: `Duração em segundos (${REMOTION_RENDER_LIMITS.minDurationSec} a ${REMOTION_RENDER_LIMITS.maxDurationSec}s, máximo ${REMOTION_RENDER_LIMITS.maxFrameCount} frames).` },
        transparentBackground: { type: 'boolean', description: 'true para overlays transparentes (títulos, lower thirds, gráficos sobre o vídeo); false para cenas/edições completas opacas.' },
        compositionRole: { type: 'string', enum: ['title_overlay', 'effect_overlay', 'full_frame'] },
        outputFormat: { type: 'string', enum: ['mp4_h264', 'webm_vp9_alpha', 'mov_prores4444'] },
        includeAudio: { type: 'boolean', description: 'Incluir áudio na saída (padrão true para mp4 opaco, false para overlays transparentes).' },
        version: { type: 'number' },
        previewOnly: { type: 'boolean', description: 'Render rápido em 50% de escala e até 15fps para testar antes do render final.' },
        artisticRationale: { type: 'string' },
        autoImportToEditor: { type: 'boolean', description: 'Padrão true: importa automaticamente na biblioteca do Editor e retorna editorAssetId.' },
        placeOnTimeline: {
          type: 'object',
          description: 'Opcional: já posiciona o vídeo renderizado na timeline sem apagar camadas existentes.',
          properties: {
            trackName: { type: 'string' },
            startSec: { type: 'number' },
            durationSec: { type: 'number' },
            replaceClipId: { type: 'string' },
          },
        },
      },
    },
  },
  {
    name: 'list_remotion_compositions',
    description: 'Lista todas as composições Remotion (e suas versões v1, v2…) salvas no projeto atual do Editor.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['projectId'],
      properties: {
        projectId: { type: 'string' },
        editorProjectId: { type: 'string' },
        runId: { type: 'string' },
      },
    },
  },
  {
    name: 'get_remotion_composition',
    description: 'Lê o código TSX, arquivos auxiliares, inputProps, bindings de mídia e prévia visual de uma composição Remotion existente para editar e gerar nova versão.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['projectId', 'compositionId'],
      properties: {
        projectId: { type: 'string' },
        editorProjectId: { type: 'string' },
        runId: { type: 'string' },
        compositionId: { type: 'string' },
        version: { type: 'number' },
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
    name: 'create_video_watermark',
    description:
      "Refaz a marca d'água deste vídeo: o logotipo do próprio artista com o nome da música abaixo, em um tom só, PNG transparente. O Atlas já cria uma sozinho quando o vídeo chega; só chame se o usuário pedir outra marca ou se o canto, o tamanho ou o nome da música precisarem mudar. PROIBIDO colocar 'Atlas', 'Atlas IA', 'Atlas AI' ou 'Atlas Studio' na marca d'água. Substitui a marca atual e guarda um ponto de retorno.",
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['editorProjectId'],
      properties: {
        editorProjectId: { type: 'string' },
        layout: {
          type: 'string', enum: [...WATERMARK_LAYOUTS],
          description: 'Omita para usar o logotipo do artista. As demais são composições só de letra: cinema (maiúsculas largas), serif (serifa fina), poster (condensada forte), masthead (serifa em duas linhas).',
        },
        artistName: { type: 'string', description: 'Só se o nome do cantor cadastrado não servir.' },
        songTitle: { type: 'string', description: 'Só o nome da música, sem código, versão ou nome de projeto. Padrão: o nome cadastrado. Texto vazio deixa só o artista.' },
        corner: { type: 'string', enum: [...EDITOR_WATERMARK_CORNERS] },
        scale: { type: 'number', description: 'Fração da largura do quadro, de 0.05 a 0.45.' },
        opacity: { type: 'number', description: 'De 0.2 a 1.' },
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
    description: 'Prepara projeto .blend editável e renderiza cena 3D em Blender Headless (ou recomenda Three.js se ausente). PROIBIDO colocar "Atlas", "Atlas IA", "Atlas AI" ou "Atlas Studio" em textos 3D do vídeo.',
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
    name: 'inspect_public_vimeo_reference',
    description: 'Consulta metadados e a miniatura publicada de um vídeo público do Vimeo pelo oEmbed. Recebe um link canônico de vídeo e devolve evidência de referência, sem liberar mídia ou afirmar que assistiu ao vídeo.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: { type: 'object', required: ['url'], properties: { url: { type: 'string', maxLength: 160 } } },
  },
  {
    name: 'search_cinematographic_references',
    description: 'Pesquisa referências audiovisuais e técnicas por consulta autoral na Wikipédia, no Wikimedia Commons ou no catálogo público Vimeo (quando a credencial do Atlas está configurada). Retorna links e dados textuais sanitizados. Use termos públicos e indique o idioma.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['query', 'language'],
      properties: {
        query: { type: 'string', minLength: 1, maxLength: 250 },
        source: { type: 'string', enum: ['wikipedia', 'wikimedia_commons', 'vimeo'] },
        language: { type: 'string', enum: ['pt', 'en', 'es', 'fr', 'it', 'de'] },
      },
    },
  },
  {
    name: 'stock_search_media',
    description:
      'Pesquisa paginada de vídeos ou imagens licenciadas comercialmente em bancos de mídia autorizados (Pexels, Pixabay, Wikimedia Commons, Acervo Pessoal), registrando candidateId no servidor para inspeção visual e aquisição segura.',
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
        perPage: { type: 'number' },
        page: { type: 'number' },
        includeLowRelevance: { type: 'boolean' },
      },
    },
  },
  {
    name: 'stock_preview',
    description:
      'Baixa miniaturas de um ou mais candidatos registrados em stock_search_media e retorna visualização real em blocos MCP { type: "image" } para inspeção visual antes do download de vídeos (G5 / T45).',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        candidateId: { type: 'string' },
        candidateIds: { type: 'array', items: { type: 'string' } },
        editorProjectId: { type: 'string' },
        cols: { type: 'number' },
        tileWidth: { type: 'number' },
        maxCandidates: { type: 'number' },
      },
    },
  },
  {
    name: 'stock_contact_sheet',
    description:
      'Gera folha de contato visual (JPEG + bloco MCP { type: "image" }) com miniaturas de múltiplos candidateIds retornados por stock_search_media para curadoria visual real sem depender do top-1 textual (G5 / T45).',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['candidateIds'],
      properties: {
        candidateIds: { type: 'array', items: { type: 'string' } },
        editorProjectId: { type: 'string' },
        cols: { type: 'number' },
        tileWidth: { type: 'number' },
        maxCandidates: { type: 'number' },
      },
    },
  },
  {
    name: 'stock_acquire_and_import',
    description:
      'Resolve o candidateId oficial registrado pelo servidor em stock_search_media, valida licença comercial e host de download, baixa com deduplicação SHA-256, grava STOCK_PROVENANCE_LEDGER.json e importa em editor_assets (sem inserir automaticamente na timeline, salvo se placeOnTimeline for solicitado).',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['editorProjectId', 'narrativePurpose'],
      properties: {
        candidateId: { type: 'string' },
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
      'Consulta o ledger STOCK_PROVENANCE_LEDGER.json de uma produção (por editorProjectId ou destinationDir) com licenças, autores, hashes SHA-256 e atribuições obrigatórias para inspeção ou Release Studio.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        editorProjectId: { type: 'string' },
        destinationDir: { type: 'string' },
      },
    },
  },
  {
    name: 'expansion_plan_cinematic_brolls',
    description:
      'Analisa a música, timeline, Bíblia Visual e memória do artista para planejar e persistir solicitações estruturadas de novos B-rolls cinematográficos no Google Flow (SEMPRE planOnly=true; nunca dispara gerações remotas).',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['editorProjectId'],
      properties: {
        editorProjectId: { type: 'string' },
        runId: { type: 'string' },
        quantityMode: { type: 'string', enum: ['intelligent', 'custom', 'broad_creative'] },
        customCount: { type: 'number' },
        allowFlowNewImages: { type: 'boolean' },
        allowFlowBrollVideos: { type: 'boolean' },
        selectedVideoModel: { type: 'string' },
        flowModalityPolicy: { type: 'string', enum: ['auto', 'free_only', 'allow_paid'] },
        proposals: EXPANSION_PROPOSALS_SCHEMA,
      },
    },
  },
  {
    name: 'expansion_request_flow_broll',
    description:
      'Solicita e enfileira assincronamente novos B-rolls cinematográficos autorizados na fila global do Google Flow (reutilizando o projeto remoto da produção, sem fallback pago silencioso).',
    readOnly: false,
    paidExternal: true,
    inputJsonSchema: {
      type: 'object',
      required: ['editorProjectId'],
      properties: {
        editorProjectId: { type: 'string' },
        runId: { type: 'string' },
        quantityMode: { type: 'string', enum: ['intelligent', 'custom', 'broad_creative'] },
        customCount: { type: 'number' },
        allowFlowNewImages: { type: 'boolean' },
        selectedVideoModel: { type: 'string' },
        flowModalityPolicy: { type: 'string', enum: ['auto', 'free_only', 'allow_paid'] },
        proposals: EXPANSION_PROPOSALS_SCHEMA,
      },
    },
  },
  {
    name: 'expansion_get_session_status',
    description:
      'Consulta o estado operacional real (planejadas, aguardando, gerando confirmadas no Flow, em inspeção QC, aprovadas e importadas) de uma sessão de expansão cinematográfica sem porcentagens fictícias.',
    readOnly: true,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        editorProjectId: { type: 'string' },
        runId: { type: 'string' },
      },
    },
  },
  {
    name: 'expansion_reconcile_and_import',
    description:
      'Executa a Fase B da expansão cinematográfica: reconcilia resultados concluídos no Flow, valida via Universal Asset Bridge e importa em editor_assets (e opcionalmente na timeline quando placeOnTimeline=true), preservando áudio master, syncOffsetSec, legendas e edições manuais.',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['sessionId'],
      properties: {
        sessionId: { type: 'string' },
        placeOnTimeline: { type: 'boolean' },
      },
    },
  },
  {
    name: 'expansion_control_session',
    description:
      'Pausa, retoma ou cancela com segurança uma sessão de expansão cinematográfica sem corromper o projeto original nem descartar mídias já aprovadas.',
    readOnly: false,
    paidExternal: false,
    inputJsonSchema: {
      type: 'object',
      required: ['sessionId', 'action'],
      properties: {
        sessionId: { type: 'string' },
        action: { type: 'string', enum: ['pause', 'resume', 'cancel'] },
      },
    },
  },
]

const HANDLED_NAMES = new Set(CREATIVE_RUNTIME_MCP_TOOL_DESCRIPTORS.map((d) => d.name))

export function createCreativeRuntimeMcpExtension(deps: {
  runtimeService?: CreativeRuntimeService
  toolkitService?: CreativeToolkitService
  dependencyManager?: DependencyManagerService
  visionWorker?: VisionAndMusicWorkerService
  neuralWorker?: NeuralMediaWorkerService
  codeLab?: CreativeCodeLabRuntimeService
  remotionEngine?: RemotionCompositionEngine
  assetBridge?: UniversalAssetBridgeService
  typography?: TypographyAndResourcesService
  blender?: BlenderHeadlessService
  mcpManager?: DynamicMcpManagerService
  jobs?: CreativeJobQueueService
  ffmpeg?: FfmpegCompositionEngine
  stockEngine?: StockFootageEngineService
  stockSecretStore?: StockMediaSecretStore
  expansionOrchestrator?: CinematicExpansionOrchestrator
  runtimeHomeOverride?: string | null
} = {}): CreativeMcpExtensionProvider {
  const runtimeService = deps.runtimeService ?? defaultCreativeRuntimeService
  const toolkitService = deps.toolkitService ?? defaultCreativeToolkitService
  const dependencyManager = deps.dependencyManager ?? defaultDependencyManagerService
  const visionWorker = deps.visionWorker ?? defaultVisionAndMusicWorkerService
  const neuralWorker = deps.neuralWorker ?? defaultNeuralMediaWorkerService
  const codeLab = deps.codeLab ?? defaultCreativeCodeLabRuntimeService
  const remotionEngine = deps.remotionEngine ?? defaultRemotionCompositionEngine
  const assetBridge = deps.assetBridge ?? defaultUniversalAssetBridgeService
  const typography = deps.typography ?? defaultTypographyAndResourcesService
  const blender = deps.blender ?? defaultBlenderHeadlessService
  const mcpManager = deps.mcpManager ?? defaultDynamicMcpManagerService
  const jobs = deps.jobs ?? defaultCreativeJobQueueService
  const ffmpeg = deps.ffmpeg ?? defaultFfmpegCompositionEngine
  const stockEngine = deps.stockEngine ?? defaultStockFootageEngineService
  const stockSecretStore = deps.stockSecretStore ?? defaultStockMediaSecretStore
  const expansionOrchestrator = deps.expansionOrchestrator ?? defaultCinematicExpansionOrchestrator
  const homeOverride = deps.runtimeHomeOverride ?? null

  /**
   * Destino de mídia processada: só o nome (ou caminho relativo) vai para a pasta criativa da produção.
   * Nunca sobrescreve um arquivo existente, porque estas ferramentas também são usadas pela IA do Editor.
   */
  const newMediaOutputPath = (requested: unknown, projectId: unknown): string => {
    const raw = String(requested ?? '').trim()
    if (!raw) return raw
    const target = path.isAbsolute(raw)
      ? raw
      : path.join(
          resolveProductionCreativeWorkspace(runtimeService.ensureLayout(homeOverride), String(projectId ?? 'default'), 'media'),
          path.basename(raw.replace(/\\/g, '/')),
        )
    if (!fs.existsSync(target)) return target
    const parsed = path.parse(target)
    return path.join(parsed.dir, `${parsed.name}-${crypto.randomUUID().slice(0, 8)}${parsed.ext}`)
  }

  const collectAuthorizedRoots = (
    includePersonalLibraries = false,
    projectId?: string,
  ): string[] => {
    const roots: string[] = []
    try {
      const runtimeHome = runtimeService.getSnapshot({
        runtimeHomeOverride: homeOverride,
        skipExternalProbes: true,
      }).runtimeHome
      if (runtimeHome) roots.push(runtimeHome)
    } catch {
      /* ignore */
    }
    try {
      const ud = getUserDataPath()
      if (ud) roots.push(ud)
    } catch {
      /* ignore */
    }
    const ws = process.env.ATLAS_WORKSPACE_ROOT?.trim()
    if (ws) roots.push(ws)
    if (projectId && projectId !== 'default') {
      try {
        const musicProj = projectRepository.get(projectId)
        if (musicProj?.projectFolderPath) roots.push(path.resolve(musicProj.projectFolderPath))
        const edProj = editorRepository.getProject(projectId) ?? editorRepository.findByMusicProjectId(projectId)
        if (edProj?.musicProjectId) {
          const linked = projectRepository.get(edProj.musicProjectId)
          if (linked?.projectFolderPath) roots.push(path.resolve(linked.projectFolderPath))
        }
      } catch {
        /* testes sem DB inicializado */
      }
    }
    if (includePersonalLibraries) {
      for (const lib of stockEngine.listPersonalLibraries()) {
        if (lib.rootDir) roots.push(lib.rootDir)
      }
    }
    return [...new Set(roots)]
  }

  return {
    listDescriptors: () => CREATIVE_RUNTIME_MCP_TOOL_DESCRIPTORS,
    canHandle: (toolName: string) => HANDLED_NAMES.has(toolName),
    execute: async (
      toolName: string,
      rawInput: unknown,
      authContext?: ExecutionAuthContext,
    ): Promise<ToolResultEnvelope> => {
      const requestId = `crt_${crypto.randomUUID().slice(0, 8)}`
      const input = (rawInput && typeof rawInput === 'object' ? rawInput : {}) as Record<string, unknown>
      const effectiveOwnerUserId =
        authContext?.authenticatedUserId?.trim() ||
        (typeof input.ownerUserId === 'string' && input.ownerUserId.trim() ? input.ownerUserId.trim() : 'local_default')

      try {
        if (EDITOR_ATLAS_FLOW_TOOLS.some(tool => tool.name === toolName)) return await executeEditorAtlasFlowTool(toolName, input, authContext)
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
            if (manifest) {
              return { status: 'ok', requestId, data: manifest }
            }
            const toolkitTool = toolkitService.registry.discover().find((tool) => tool.id === id)
            if (toolkitTool) {
              return { status: 'ok', requestId, data: toolkitTool }
            }
            return {
              status: 'fatal_error',
              requestId,
              error: {
                code: 'RESOURCE_NOT_FOUND',
                message: `Recurso não encontrado: ${id}. Use discover_tools ou creative_discover_capabilities para consultar os IDs disponíveis.`,
              },
            }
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
            const videoPath = String(input.videoPath ?? '').trim()
            const projectId = String(input.projectId ?? 'default')
            const allowedReadRoots = collectAuthorizedRoots(true, projectId)
            const pathCheck = validateContainedPath(videoPath, allowedReadRoots)
            if (!pathCheck.allowed) {
              return {
                status: 'fatal_error',
                requestId,
                error: {
                  code: 'PATH_OUTSIDE_AUTHORIZED_ROOTS',
                  message: pathCheck.reason ?? 'Caminho de vídeo fora dos diretórios autorizados.',
                },
              }
            }
            const [probe, cv] = await Promise.all([
              ffmpeg.probeMedia(pathCheck.resolvedPath ?? videoPath),
              visionWorker.inspectVideoOpenCv({
                videoPath: pathCheck.resolvedPath ?? videoPath,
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
              outputMaskPath: newMediaOutputPath(input.outputMaskPath, input.projectId),
              projectId: String(input.projectId ?? 'default'),
              maxFrames: typeof input.maxFrames === 'number' ? input.maxFrames : 90,
              authorizedReadRoots: collectAuthorizedRoots(true, String(input.projectId ?? 'default')),
              authorizedOutputRoots: collectAuthorizedRoots(false),
              runtimeHomeOverride: homeOverride,
            })
            return { status: 'ok', requestId, data: res }
          }

          case 'estimate_depth': {
            const res = await neuralWorker.estimateDepthAndParallax({
              inputPath: String(input.inputPath ?? ''),
              outputDepthPath: newMediaOutputPath(input.outputDepthPath, input.projectId),
              outputParallaxVideoPath:
                typeof input.outputParallaxVideoPath === 'string' ? newMediaOutputPath(input.outputParallaxVideoPath, input.projectId) : null,
              projectId: String(input.projectId ?? 'default'),
              authorizedReadRoots: collectAuthorizedRoots(true, String(input.projectId ?? 'default')),
              authorizedOutputRoots: collectAuthorizedRoots(false),
              runtimeHomeOverride: homeOverride,
            })
            return { status: 'ok', requestId, data: res }
          }

          case 'upscale_media': {
            const res = await neuralWorker.upscaleAndRestore({
              inputPath: String(input.inputPath ?? ''),
              outputPath: newMediaOutputPath(input.outputPath, input.projectId),
              scale: input.scale === 4 ? 4 : 2,
              projectId: String(input.projectId ?? 'default'),
              authorizedReadRoots: collectAuthorizedRoots(true, String(input.projectId ?? 'default')),
              authorizedOutputRoots: collectAuthorizedRoots(false),
              runtimeHomeOverride: homeOverride,
            })
            return { status: 'ok', requestId, data: res }
          }

          case 'interpolate_video': {
            const res = await neuralWorker.interpolateVideo({
              videoPath: String(input.videoPath ?? ''),
              outputPath: newMediaOutputPath(input.outputPath, input.projectId),
              multiplier: input.multiplier === 4 ? 4 : input.multiplier === 3 ? 3 : 2,
              isVocalPerformance: Boolean(input.isVocalPerformance),
              lipSyncValidated: Boolean(input.lipSyncValidated),
              projectId: String(input.projectId ?? 'default'),
              authorizedReadRoots: collectAuthorizedRoots(true, String(input.projectId ?? 'default')),
              authorizedOutputRoots: collectAuthorizedRoots(false),
              runtimeHomeOverride: homeOverride,
            })
            return { status: 'ok', requestId, data: res }
          }

          case 'execute_creative_code': {
            const projectId = String(input.projectId ?? '').trim() || 'default'
            const explicitEditorProjectId =
              typeof input.editorProjectId === 'string' && input.editorProjectId.trim()
                ? input.editorProjectId.trim()
                : ''
            // Verifica propriedade básica do projeto quando banco está disponível
            let resolvedEditorProject: ReturnType<typeof editorRepository.getProject> = null
            try {
              resolvedEditorProject = explicitEditorProjectId
                ? editorRepository.getProject(explicitEditorProjectId)
                : editorRepository.getProject(projectId) ?? editorRepository.findByMusicProjectId(projectId)
              const projectOwner =
                resolvedEditorProject?.musicProjectId
                  ? aiStudioRepository.getProjectOwnerUserId(resolvedEditorProject.musicProjectId)
                  : null
              if (
                authContext?.authenticatedUserId &&
                projectOwner &&
                projectOwner !== authContext.authenticatedUserId
              ) {
                return {
                  status: 'fatal_error',
                  requestId,
                  error: {
                    code: 'PROJECT_ACCESS_DENIED',
                    message: 'Projeto do Editor não pertence ao usuário autenticado desta sessão.',
                  },
                }
              }
            } catch {
              /* testes unitários sem DB */
            }

            const allowedLibs = new Set(['gsap', 'three', 'lottie'])
            const injectLibraries = Array.isArray(input.injectLibraries)
              ? (input.injectLibraries
                  .map((l) => String(l).trim())
                  .filter((l) => allowedLibs.has(l)) as Array<'gsap' | 'three' | 'lottie'>)
              : undefined
            const fonts = Array.isArray(input.fonts)
              ? (input.fonts.filter((f) => f && typeof f === 'object') as Array<{
                  family: string
                  filePath: string
                  weight?: string
                  style?: string
                }>)
              : undefined
            const parameters = (input.parameters && typeof input.parameters === 'object'
              ? input.parameters
              : {}) as Record<string, string | number | boolean>

            const role = resolveCompositionRole({ role: input.compositionRole, title: String(input.title ?? ''), compositionId: String(input.compositionId ?? ''), transparentBackground: typeof input.transparentBackground === 'boolean' ? input.transparentBackground : undefined })
            const wantsTransparentBg = typeof input.transparentBackground === 'boolean' ? input.transparentBackground : role === 'title_overlay'
            const resolvedOutputFormat = String(
              input.outputFormat ?? (wantsTransparentBg ? 'webm_vp9_alpha' : 'mp4_h264'),
            ) as never

            const res = await codeLab.executeAndInspect({
              compositionId: String(input.compositionId ?? `comp_${Date.now()}`),
              projectId,
              runId: typeof input.runId === 'string' && input.runId.trim() ? input.runId.trim() : undefined,
              engine: String(input.engine ?? 'hyperframes_html') as never,
              title: String(input.title ?? 'Composição Criativa'),
              width: typeof input.width === 'number' ? input.width : 1280,
              height: typeof input.height === 'number' ? input.height : 720,
              fps: typeof input.fps === 'number' ? input.fps : 24,
              durationSec: typeof input.durationSec === 'number' ? input.durationSec : 2,
              transparentBackground: wantsTransparentBg,
              compositionRole: role,
              outputFormat: resolvedOutputFormat,
              htmlSource: String(input.htmlSource ?? ''),
              parameters,
              fonts,
              injectLibraries,
              audioFeaturesJsonPath:
                typeof input.audioFeaturesJsonPath === 'string' && input.audioFeaturesJsonPath.trim()
                  ? input.audioFeaturesJsonPath.trim()
                  : null,
              version: typeof input.version === 'number' ? input.version : undefined,
              artisticRationale: typeof input.artisticRationale === 'string' ? input.artisticRationale : undefined,
              previewOnly: Boolean(input.previewOnly),
              runtimeHomeOverride: homeOverride,
            })

            let bridgeResult: Awaited<ReturnType<UniversalAssetBridgeService['importToEditor']>> | null = null
            if (
              res.ok &&
              res.artifact &&
              input.autoImportToEditor !== false &&
              !input.previewOnly &&
              res.artifact.outputFormat !== 'png_sequence' &&
              resolvedEditorProject
            ) {
              try {
                bridgeResult = await assetBridge.importToEditor({
                  editorProjectId: resolvedEditorProject.id,
                  filePath: res.artifact.outputPath,
                  displayName: `${String(input.title ?? res.artifact.compositionId)} (Code Lab v${res.artifact.version})`,
                  originKind: 'creative_code_lab',
                  license: 'Atlas Creative Code Lab (Original Authorial Composition)',
                  commercialUseVerified: true,
                  provenanceId: `${res.artifact.compositionId}:v${res.artifact.version}`,
                  recipeId: res.artifact.compositionId,
                  parameters: {
                    ...parameters,
                    version: res.artifact.version,
                    engine: res.artifact.engine,
                    htmlPath: res.artifact.htmlPath,
                    parametersPath: res.artifact.parametersPath,
                    manifestPath: res.artifact.manifestPath,
                  },
                  placeOnTimeline: null,
                })
              } catch {
                /* mantém artefato renderizado acessível */
              }
            }

            const MAX_CREATIVE_MCP_IMAGES_RAW_BYTES = 550_000
            const mcpImages: McpImageContentBlock[] = []
            if (res.artifact?.previewFramePath && fs.existsSync(res.artifact.previewFramePath)) {
              try {
                const rawPng = fs.readFileSync(res.artifact.previewFramePath)
                if (rawPng.byteLength > 0 && rawPng.byteLength <= MAX_CREATIVE_MCP_IMAGES_RAW_BYTES) {
                  mcpImages.push({
                    mimeType: 'image/png',
                    dataBase64: rawPng.toString('base64'),
                    label: `Creative Code Lab ${res.artifact.compositionId} v${res.artifact.version} (${res.artifact.width}x${res.artifact.height})`,
                  })
                }
              } catch {
                /* ignora erro de leitura da prévia */
              }
            }

            const brandForbidden = !res.ok && isAtlasBrandingForbiddenError(res.error)
            return {
              status: res.ok
                ? 'ok'
                : brandForbidden || res.error?.startsWith('TITLE_ALPHA_')
                  ? 'retryable_error'
                  : 'fatal_error',
              requestId,
              data: {
                ...res,
                editorAssetId: bridgeResult?.ok ? bridgeResult.assetId : null,
                bridgeResult,
              },
              mcpImages,
              ...(res.ok
                ? {}
                : {
                    error: {
                      code: brandForbidden ? ATLAS_BRANDING_FORBIDDEN_CODE : 'CODE_LAB_FAILED',
                      message: res.error || 'Falha na execução.',
                    },
                  }),
            }
          }

          case 'render_remotion_video': {
            const projectId = String(input.projectId ?? '').trim() || 'default'
            const explicitEditorProjectId =
              typeof input.editorProjectId === 'string' && input.editorProjectId.trim()
                ? input.editorProjectId.trim()
                : ''
            let resolvedEditorProject: ReturnType<typeof editorRepository.getProject> = null
            try {
              resolvedEditorProject = explicitEditorProjectId
                ? editorRepository.getProject(explicitEditorProjectId)
                : editorRepository.getProject(projectId) ?? editorRepository.findByMusicProjectId(projectId)
              const projectOwner = resolvedEditorProject?.musicProjectId
                ? aiStudioRepository.getProjectOwnerUserId(resolvedEditorProject.musicProjectId)
                : null
              if (
                authContext?.authenticatedUserId &&
                projectOwner &&
                projectOwner !== authContext.authenticatedUserId
              ) {
                return {
                  status: 'fatal_error',
                  requestId,
                  error: {
                    code: 'PROJECT_ACCESS_DENIED',
                    message: 'Projeto do Editor não pertence ao usuário autenticado desta sessão.',
                  },
                }
              }
            } catch {
              /* testes unitários sem DB */
            }

            const storageProjectId = resolvedEditorProject?.id ?? projectId
            const mediaBindings = Array.isArray(input.mediaBindings)
              ? (input.mediaBindings
                  .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object'))
                  .map((b) => ({
                    alias: String(b.alias ?? '').trim(),
                    ...(typeof b.assetId === 'string' && b.assetId.trim() ? { assetId: b.assetId.trim() } : {}),
                    ...(typeof b.filePath === 'string' && b.filePath.trim() ? { filePath: b.filePath.trim() } : {}),
                  }))
                  .filter((b) => Boolean(b.alias)))
              : undefined

            const extraFiles =
              input.extraFiles && typeof input.extraFiles === 'object' && !Array.isArray(input.extraFiles)
                ? Object.fromEntries(
                    Object.entries(input.extraFiles as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')]),
                  )
                : undefined

            const placeOnTimelineRaw =
              input.placeOnTimeline && typeof input.placeOnTimeline === 'object' && !Array.isArray(input.placeOnTimeline)
                ? (input.placeOnTimeline as Record<string, unknown>)
                : null
            const placeOnTimeline =
              placeOnTimelineRaw && typeof placeOnTimelineRaw.startSec === 'number'
                ? {
                    startSec: placeOnTimelineRaw.startSec,
                    ...(typeof placeOnTimelineRaw.durationSec === 'number'
                      ? { durationSec: placeOnTimelineRaw.durationSec }
                      : {}),
                    ...(typeof placeOnTimelineRaw.trackName === 'string' && placeOnTimelineRaw.trackName.trim()
                      ? { trackName: placeOnTimelineRaw.trackName.trim() }
                      : {}),
                    ...(typeof placeOnTimelineRaw.replaceClipId === 'string' && placeOnTimelineRaw.replaceClipId.trim()
                      ? { replaceClipId: placeOnTimelineRaw.replaceClipId.trim() }
                      : {}),
                  }
                : null

            const aspect = resolvedEditorProject?.timeline.aspect
            const defaultWidth = aspect === '9:16' ? 1080 : aspect === '1:1' ? 1080 : 1920
            const defaultHeight = aspect === '9:16' ? 1920 : aspect === '1:1' ? 1080 : 1080
            const defaultFps = resolvedEditorProject?.timeline.fps || 24

            const res = await remotionEngine.renderComposition(
              {
                compositionId: String(input.compositionId ?? `remotion_${Date.now()}`),
                projectId: storageProjectId,
                editorProjectId: resolvedEditorProject?.id ?? (explicitEditorProjectId || undefined),
                runId: typeof input.runId === 'string' && input.runId.trim() ? input.runId.trim() : undefined,
                title: String(input.title ?? 'Composição Remotion'),
                tsxSource: String(input.tsxSource ?? ''),
                extraFiles,
                inputProps:
                  input.inputProps && typeof input.inputProps === 'object' && !Array.isArray(input.inputProps)
                    ? (input.inputProps as Record<string, unknown>)
                    : undefined,
                mediaBindings,
                includeProjectTiming: input.includeProjectTiming !== false,
                width: typeof input.width === 'number' ? input.width : defaultWidth,
                height: typeof input.height === 'number' ? input.height : defaultHeight,
                fps: typeof input.fps === 'number' ? input.fps : defaultFps,
                durationSec: typeof input.durationSec === 'number' ? input.durationSec : 4,
                transparentBackground:
                  typeof input.transparentBackground === 'boolean' ? input.transparentBackground : undefined,
                compositionRole:
                  input.compositionRole === 'title_overlay' ||
                  input.compositionRole === 'effect_overlay' ||
                  input.compositionRole === 'full_frame'
                    ? input.compositionRole
                    : undefined,
                outputFormat:
                  input.outputFormat === 'mp4_h264' ||
                  input.outputFormat === 'webm_vp9_alpha' ||
                  input.outputFormat === 'mov_prores4444'
                    ? input.outputFormat
                    : undefined,
                includeAudio: typeof input.includeAudio === 'boolean' ? input.includeAudio : undefined,
                version: typeof input.version === 'number' ? input.version : undefined,
                previewOnly: Boolean(input.previewOnly),
                artisticRationale: typeof input.artisticRationale === 'string' ? input.artisticRationale : undefined,
                autoImportToEditor: input.autoImportToEditor !== false,
                placeOnTimeline,
                runtimeHomeOverride: homeOverride,
              },
              {
                authorizedInputRoots: collectAuthorizedRoots(true, projectId),
              },
            )

            const MAX_REMOTION_MCP_IMAGES_RAW_BYTES = 550_000
            const mcpImages: McpImageContentBlock[] = []
            let remainingPreviewRawBytes = MAX_REMOTION_MCP_IMAGES_RAW_BYTES
            const previewCandidates = [
              {
                filePath: res.manifest?.previewStripPath,
                mimeType: 'image/jpeg' as const,
                label: `Remotion ${res.manifest?.compositionId} v${res.manifest?.version} — tira 3 quadros (15%, 50%, 85%)`,
              },
              {
                filePath: res.manifest?.previewFramePath,
                mimeType: 'image/png' as const,
                label: `Remotion ${res.manifest?.compositionId} v${res.manifest?.version} — quadro central (${res.manifest?.width}x${res.manifest?.height})`,
              },
            ]
            for (const cand of previewCandidates) {
              if (!cand.filePath || !fs.existsSync(cand.filePath)) continue
              try {
                const raw = fs.readFileSync(cand.filePath)
                if (raw.byteLength > 0 && raw.byteLength <= remainingPreviewRawBytes) {
                  remainingPreviewRawBytes -= raw.byteLength
                  mcpImages.push({
                    mimeType: cand.mimeType,
                    dataBase64: raw.toString('base64'),
                    label: cand.label,
                  })
                }
              } catch {
                /* ignora leitura de prévia */
              }
            }

            const brandForbidden = !res.ok && isAtlasBrandingForbiddenError(res.error)
            const isRetryable = Boolean(
              brandForbidden ||
                (res.error &&
                  (res.error.startsWith('TITLE_ALPHA_') ||
                    res.error.startsWith('REMOTION_RENDER_FAILED') ||
                    res.error.startsWith('REMOTION_SANDBOX_BLOCKED'))),
            )

            return {
              status: res.ok ? 'ok' : isRetryable ? 'retryable_error' : 'fatal_error',
              requestId,
              data: res,
              mcpImages,
              ...(res.ok
                ? {}
                : {
                    error: {
                      code: brandForbidden ? ATLAS_BRANDING_FORBIDDEN_CODE : 'REMOTION_RENDER_ERROR',
                      message: res.error || 'Falha no render Remotion.',
                    },
                  }),
            }
          }

          case 'list_remotion_compositions': {
            const projectId = String(input.projectId ?? '').trim() || 'default'
            const explicitEditorProjectId =
              typeof input.editorProjectId === 'string' && input.editorProjectId.trim()
                ? input.editorProjectId.trim()
                : ''
            let storageProjectId = explicitEditorProjectId || projectId
            try {
              const ed = explicitEditorProjectId
                ? editorRepository.getProject(explicitEditorProjectId)
                : editorRepository.getProject(projectId) ?? editorRepository.findByMusicProjectId(projectId)
              if (ed) storageProjectId = ed.id
            } catch {
              /* sem DB */
            }
            const items = remotionEngine.listCompositions({
              projectId: storageProjectId,
              runId: typeof input.runId === 'string' && input.runId.trim() ? input.runId.trim() : undefined,
              runtimeHomeOverride: homeOverride,
              includePreviewUrl: false,
            })
            const compositions = items.map(({ previewUrl: _previewUrl, ...rest }) => rest)
            return {
              status: 'ok',
              requestId,
              data: { count: compositions.length, compositions },
            }
          }

          case 'get_remotion_composition': {
            const projectId = String(input.projectId ?? '').trim() || 'default'
            const compositionId = String(input.compositionId ?? '').trim()
            if (!compositionId) {
              return {
                status: 'fatal_error',
                requestId,
                error: { code: 'INVALID_COMPOSITION_ID', message: 'Informe compositionId para inspecionar a composição Remotion.' },
              }
            }
            const explicitEditorProjectId =
              typeof input.editorProjectId === 'string' && input.editorProjectId.trim()
                ? input.editorProjectId.trim()
                : ''
            let storageProjectId = explicitEditorProjectId || projectId
            try {
              const ed = explicitEditorProjectId
                ? editorRepository.getProject(explicitEditorProjectId)
                : editorRepository.getProject(projectId) ?? editorRepository.findByMusicProjectId(projectId)
              if (ed) storageProjectId = ed.id
            } catch {
              /* sem DB */
            }
            const detail = remotionEngine.getComposition({
              projectId: storageProjectId,
              runId: typeof input.runId === 'string' && input.runId.trim() ? input.runId.trim() : undefined,
              compositionId,
              version: typeof input.version === 'number' ? input.version : undefined,
              runtimeHomeOverride: homeOverride,
              includePreviewUrl: false,
            })
            if (!detail) {
              return {
                status: 'fatal_error',
                requestId,
                error: { code: 'REMOTION_COMPOSITION_NOT_FOUND', message: `Composição Remotion "${compositionId}" não encontrada.` },
              }
            }
            const MAX_REMOTION_GET_MCP_IMAGE_RAW_BYTES = 550_000
            const mcpImages: McpImageContentBlock[] = []
            const previewCandidates = [
              {
                filePath: detail.manifest.previewFramePath,
                mimeType: 'image/png' as const,
                label: `Remotion ${detail.manifest.compositionId} v${detail.manifest.version}`,
              },
              {
                filePath: detail.manifest.previewStripPath,
                mimeType: 'image/jpeg' as const,
                label: `Remotion ${detail.manifest.compositionId} v${detail.manifest.version} — tira 3 quadros`,
              },
            ]
            for (const cand of previewCandidates) {
              if (!cand.filePath || !fs.existsSync(cand.filePath)) continue
              try {
                const raw = fs.readFileSync(cand.filePath)
                if (raw.byteLength > 0 && raw.byteLength <= MAX_REMOTION_GET_MCP_IMAGE_RAW_BYTES) {
                  mcpImages.push({
                    mimeType: cand.mimeType,
                    dataBase64: raw.toString('base64'),
                    label: cand.label,
                  })
                  break
                }
              } catch {
                /* ignore */
              }
            }
            return {
              status: 'ok',
              requestId,
              data: {
                manifest: detail.manifest,
                tsxSource: detail.tsxSource,
                extraFiles: detail.extraFiles,
                inputProps: detail.inputProps,
                versions: detail.versions,
              },
              mcpImages,
            }
          }

          case 'import_external_asset': {
            const rawFilePath = String(input.filePath ?? '').trim()
            const allowedImportRoots = collectAuthorizedRoots(true, String(input.projectId ?? input.editorProjectId ?? 'default'))
            const pathCheck = validateContainedPath(rawFilePath, allowedImportRoots)
            if (!pathCheck.allowed) {
              return {
                status: 'fatal_error',
                requestId,
                error: {
                  code: 'PATH_CONTAINMENT_BLOCKED',
                  message: `Importação bloqueada: ${pathCheck.reason || 'caminho fora das raízes autorizadas.'}`,
                },
              }
            }
            const res = await assetBridge.importToEditor({
              editorProjectId: String(input.editorProjectId ?? ''),
              filePath: pathCheck.resolvedPath,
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

          case 'create_video_watermark': {
            const editorProjectId = String(input.editorProjectId ?? '').trim()
            const scoped = authContext?.editorDirectionContext?.editorProjectId
            if (scoped && scoped !== editorProjectId) {
              return { status: 'fatal_error', requestId, error: { code: 'EDITOR_PROJECT_OUT_OF_SCOPE', message: 'Esta sessão só edita o projeto aberto no Editor.' } }
            }
            const oneOf = <T extends string>(value: unknown, options: readonly T[]) => options.find((item) => item === value)
            const within = (value: unknown, min: number, max: number) =>
              typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : undefined
            try {
              const applied = await applyDesignedWatermark(editorProjectId, {
                requestId,
                layout: oneOf(input.layout, WATERMARK_LAYOUTS),
                artistName: typeof input.artistName === 'string' ? input.artistName : undefined,
                songTitle: typeof input.songTitle === 'string' ? input.songTitle.trim() || null : undefined,
                corner: oneOf(input.corner, EDITOR_WATERMARK_CORNERS),
                scale: within(input.scale, 0.05, 0.45),
                opacity: within(input.opacity, 0.2, 1),
              })
              return { status: 'ok', requestId, data: {
                watermarkId: applied.watermark.id, assetId: applied.asset.id, design: applied.design,
                corner: applied.watermark.corner, currentVersion: applied.timelineVersion,
              } }
            } catch (err) {
              const message = err instanceof Error ? err.message : String(err)
              if (isAtlasBrandingForbiddenError(message)) {
                return { status: 'retryable_error', requestId, error: { code: ATLAS_BRANDING_FORBIDDEN_CODE, message } }
              }
              throw err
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
              subtitleText: typeof input.subtitleText === 'string' ? input.subtitleText : undefined,
              width: typeof input.width === 'number' ? input.width : 1280,
              height: typeof input.height === 'number' ? input.height : 720,
              fps: typeof input.fps === 'number' ? input.fps : 24,
              durationSec: typeof input.durationSec === 'number' ? input.durationSec : 2,
              previewOnly: input.previewOnly !== false,
              artisticRationale: String(input.artisticRationale ?? 'Composição 3D sob demanda'),
              runtimeHomeOverride: homeOverride,
            })
            if (!res.ok && isAtlasBrandingForbiddenError(res.error)) {
              return {
                status: 'retryable_error',
                requestId,
                data: res,
                error: { code: ATLAS_BRANDING_FORBIDDEN_CODE, message: res.error || 'Marca Atlas proibida no vídeo.' },
              }
            }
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
            // Retorna apenas metadados públicos (zero API Keys / zero segredos brutos)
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

          case 'inspect_public_vimeo_reference': {
            const url = typeof input.url === 'string' ? input.url.trim() : ''
            if (!/^https:\/\/(?:www\.)?vimeo\.com\/\d{1,12}\/?$/.test(url)) {
              return { status: 'fatal_error', requestId, error: { code: 'INVALID_VIMEO_REFERENCE', message: 'Forneça o link público no formato https://vimeo.com/ID.' } }
            }
            try {
              const { reference, image } = await inspectPublicVimeoReference(url)
              return { status: 'ok', requestId, data: reference, ...(image ? { mcpImages: [image] } : {}) }
            } catch {
              return { status: 'retryable_error', requestId, error: { code: 'VIMEO_REFERENCE_UNAVAILABLE', message: 'O Vimeo oEmbed não entregou uma referência pública válida nesta consulta.' } }
            }
          }

          case 'search_cinematographic_references': {
            const query = typeof input.query === 'string' ? input.query.trim() : ''
            const language = input.language
            if (!query || query.length > 250 || typeof language !== 'string' || !/^(pt|en|es|fr|it|de)$/.test(language)) {
              return { status: 'fatal_error', requestId, error: { code: 'INVALID_RESEARCH_QUERY', message: 'Informe uma consulta de até 250 caracteres e um idioma suportado.' } }
            }
            if (input.source === 'vimeo') {
              const token = process.env.ATLAS_VIMEO_ACCESS_TOKEN?.trim()
              if (!token) return { status: 'needs_approval', requestId, error: {
                code: 'VIMEO_SEARCH_AUTH_REQUIRED', message: 'A busca pelo catálogo Vimeo requer credencial no processo principal do Atlas.'
              } }
              try {
                const report = await searchPublicVimeoReferences({ query, token })
                if (report.references.length > 0) return { status: 'ok', requestId, data: report }
                return { status: 'retryable_error', requestId, data: report, error: {
                  code: 'RESEARCH_NO_VERIFIED_RESULTS', message: 'O catálogo Vimeo não retornou vídeos públicos para a consulta.'
                } }
              } catch {
                return { status: 'retryable_error', requestId, error: {
                  code: 'VIMEO_SEARCH_UNAVAILABLE', message: 'A consulta ao catálogo Vimeo falhou. Verifique a autorização e a disponibilidade do provedor.'
                } }
              }
            }
            if (input.source !== undefined && input.source !== 'wikipedia' && input.source !== 'wikimedia_commons') {
              return { status: 'fatal_error', requestId, error: { code: 'INVALID_RESEARCH_SOURCE', message: 'Fonte de pesquisa indisponível.' } }
            }
            const report = await new CinematographicResearchService().searchReferences({ query, language, limit: 6, source: input.source })
            if (report.references.length === 0) {
              return { status: 'retryable_error', requestId, data: report, error: { code: 'RESEARCH_NO_VERIFIED_RESULTS', message: report.limitations.join(' ') } }
            }
            return { status: 'ok', requestId, data: report }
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
            const requestedLimit =
              typeof input.perPage === 'number'
                ? input.perPage
                : typeof input.limitPerSource === 'number'
                  ? input.limitPerSource
                  : 10
            const limitPerSource = Math.max(1, Math.min(40, Math.floor(requestedLimit)))
            const page = typeof input.page === 'number' && Number.isFinite(input.page) && input.page >= 1 ? Math.floor(input.page) : 1
            const includeLowRelevance = input.includeLowRelevance !== false
            const result = await stockEngine.search({
              query,
              mediaKind,
              sources,
              preferredAspect:
                input.preferredAspect === '9:16' || input.preferredAspect === '1:1'
                  ? input.preferredAspect
                  : '16:9',
              minDurationSec: typeof input.minDurationSec === 'number' ? input.minDurationSec : undefined,
              limitPerSource,
              page,
              includeLowRelevance,
            })
            return {
              status: 'ok',
              requestId,
              data: {
                query,
                mediaKind,
                page: result.page,
                perPage: result.perPage,
                totalResults: result.totalResults,
                hasNextPage: result.hasNextPage,
                candidates: result.candidates.map((c) => ({
                  candidateId: c.candidateId,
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

          case 'stock_preview':
          case 'stock_contact_sheet': {
            const idsFromArray = Array.isArray(input.candidateIds)
              ? input.candidateIds.map((x) => String(x).trim()).filter(Boolean)
              : []
            const singleId = typeof input.candidateId === 'string' && input.candidateId.trim() ? [input.candidateId.trim()] : []
            const candidateIds = Array.from(new Set([...singleId, ...idsFromArray]))
            if (candidateIds.length === 0) {
              return {
                status: 'fatal_error',
                requestId,
                error: {
                  code: 'INVALID_CANDIDATE_IDS',
                  message: 'Informe candidateId ou candidateIds retornados por stock_search_media.',
                },
              }
            }
            const editorProjectId = String(input.editorProjectId ?? 'default').trim() || 'default'
            const safePreviewDir = path.join(
              runtimeService.getSnapshot({ runtimeHomeOverride: homeOverride, skipExternalProbes: true }).runtimeHome,
              'projects',
              editorProjectId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48),
            )
            const sheet = await stockEngine.buildCandidatesContactSheet({
              candidateIds,
              outputDir: safePreviewDir,
              cols: typeof input.cols === 'number' ? input.cols : undefined,
              tileWidth: typeof input.tileWidth === 'number' ? input.tileWidth : undefined,
              maxCandidates: typeof input.maxCandidates === 'number' ? input.maxCandidates : 6,
            })
            const mcpImages: McpImageContentBlock[] = []
            if (sheet.sheetBase64Jpeg) {
              mcpImages.push({
                mimeType: 'image/jpeg',
                dataBase64: sheet.sheetBase64Jpeg,
                label: `Stock contact sheet (${sheet.thumbnails.filter((t) => t.ok).length} miniaturas)`,
              })
            }
            const okCount = sheet.thumbnails.filter((t) => t.ok).length
            return {
              status: okCount > 0 ? 'ok' : 'fatal_error',
              requestId,
              data: {
                contactSheetPath: sheet.contactSheetPath,
                requestedCount: candidateIds.length,
                renderedCount: okCount,
                thumbnails: sheet.thumbnails,
                inspectionNote:
                  'Inspecione visualmente os quadros antes de decidir qual candidateId baixar com stock_acquire_and_import.',
              },
              mcpImages,
              ...(okCount > 0
                ? {}
                : {
                    error: {
                      code: 'STOCK_PREVIEW_EMPTY',
                      message: 'Nenhuma miniatura válida pôde ser baixada/gerada para os candidateIds informados.',
                    },
                  }),
            }
          }

          case 'stock_acquire_and_import': {
            const rawCandidate =
              input.candidate && typeof input.candidate === 'object'
                ? (input.candidate as StockMediaCandidate)
                : undefined
            const rawCandidateId =
              typeof input.candidateId === 'string' && input.candidateId.trim()
                ? input.candidateId.trim()
                : rawCandidate?.origin && rawCandidate?.id
                  ? `${rawCandidate.origin}:${rawCandidate.id}`
                  : ''
            const editorProjectId = String(input.editorProjectId ?? '').trim()
            const narrativePurpose = String(input.narrativePurpose ?? '').trim() || 'Apoio visual licenciado'
            if (!rawCandidateId || !editorProjectId) {
              return {
                status: 'fatal_error',
                requestId,
                error: {
                  code: 'INVALID_SCHEMA',
                  message: 'Parâmetros candidateId (de stock_search_media) e editorProjectId são obrigatórios.',
                },
              }
            }

            // G5 / P12-G5-02: resolve SEMPRE o candidato canônico registrado no servidor (nunca confia em downloadUrl/licença forjados pelo cliente!)
            let candidate: StockMediaCandidate | null = stockEngine.getRegisteredCandidate(rawCandidateId)
            if (!candidate && rawCandidate?.origin === 'personal_library' && typeof rawCandidate.downloadUrl === 'string') {
              const libRoots = stockEngine.listPersonalLibraries().map((l) => l.rootDir)
              const check = validateContainedPath(rawCandidate.downloadUrl, libRoots)
              if (check.allowed && fs.existsSync(check.resolvedPath)) {
                candidate = {
                  ...rawCandidate,
                  origin: 'personal_library',
                  downloadUrl: check.resolvedPath,
                  url: check.resolvedPath,
                  license: 'Personal Library (User Owned)',
                  commercialUseAllowed: true,
                  attributionRequired: false,
                }
              }
            }
            if (!candidate) {
              return {
                status: 'fatal_error',
                requestId,
                error: {
                  code: 'CANDIDATE_NOT_REGISTERED',
                  message: `Candidato "${rawCandidateId}" não foi encontrado no registro server-side de stock_search_media. Execute stock_search_media primeiro e use o candidateId oficial retornado (downloadUrl arbitrário é bloqueado).`,
                },
              }
            }

            let safeProjDir: string
            if (typeof input.destinationDir === 'string' && input.destinationDir.trim()) {
              const destCheck = validateContainedPath(
                input.destinationDir.trim(),
                collectAuthorizedRoots(false, editorProjectId),
              )
              if (!destCheck.allowed) {
                return {
                  status: 'fatal_error',
                  requestId,
                  error: {
                    code: 'PATH_CONTAINMENT_BLOCKED',
                    message: `Diretório de destino bloqueado: ${destCheck.reason || 'caminho fora das raízes autorizadas.'}`,
                  },
                }
              }
              safeProjDir = destCheck.resolvedPath
            } else {
              safeProjDir = path.join(
                runtimeService.getSnapshot({ runtimeHomeOverride: homeOverride, skipExternalProbes: true }).runtimeHome,
                'projects',
                editorProjectId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48),
              )
            }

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

            // Aplica color grading sugerido no clipe recém-inserido sem tocar em áudio master ou LipSync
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
                candidateId: rawCandidateId,
                editorAssetId: bridgeResult.assetId ?? null,
                placedOnTimeline: Boolean(bridgeResult.placedClipId),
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
            let resolvedLedgerDir = ''
            const rawDestDir = String(input.destinationDir ?? '').trim()
            const rawEdId = String(input.editorProjectId ?? '').trim()
            if (rawDestDir) {
              const ledgerDirCheck = validateContainedPath(rawDestDir, collectAuthorizedRoots(false, rawEdId || undefined))
              if (!ledgerDirCheck.allowed) {
                return {
                  status: 'fatal_error',
                  requestId,
                  error: {
                    code: 'PATH_CONTAINMENT_BLOCKED',
                    message: `Consulta de ledger bloqueada: ${ledgerDirCheck.reason || 'caminho fora das raízes autorizadas.'}`,
                  },
                }
              }
              resolvedLedgerDir = ledgerDirCheck.resolvedPath
            } else if (rawEdId) {
              resolvedLedgerDir = path.join(
                runtimeService.getSnapshot({ runtimeHomeOverride: homeOverride, skipExternalProbes: true }).runtimeHome,
                'projects',
                rawEdId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48),
              )
            } else {
              return {
                status: 'fatal_error',
                requestId,
                error: { code: 'INVALID_PATH', message: 'Informe editorProjectId ou destinationDir para consultar o ledger.' },
              }
            }
            const entries = stockEngine.readProvenanceLedger(resolvedLedgerDir)
            const requiredAttributions = entries
              .filter((e) => e.attributionRequired)
              .map((e) => e.attributionText)
            return {
              status: 'ok',
              requestId,
              data: {
                destinationDir: resolvedLedgerDir,
                count: entries.length,
                entries,
                requiredAttributions,
              },
            }
          }

          case 'expansion_plan_cinematic_brolls':
          case 'expansion_request_flow_broll': {
            const editorProjectId = String(input.editorProjectId ?? '').trim()
            const project = editorRepository.getProject(editorProjectId)
            if (!project) {
              return {
                status: 'fatal_error',
                requestId,
                error: { code: 'EDITOR_PROJECT_NOT_FOUND', message: `Projeto do Editor não encontrado: ${editorProjectId}` },
              }
            }
            const isDispatchCall = toolName === 'expansion_request_flow_broll'
            if (isDispatchCall && process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS === '1') {
              return {
                status: 'fatal_error',
                requestId,
                error: {
                  code: 'PAID_TOOLS_FORBIDDEN',
                  message: 'Expansão remota no Google Flow bloqueada pela política ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1.',
                },
              }
            }

            // G5 / P12-G5-07: resolver runId, projeto Flow vinculado, modalidade autorizada, Bíblia Visual e referências aprovadas direto do SQLite!
            let linkedRun: ReturnType<typeof aiStudioRepository.getRun> = null
            try {
              const requestedRunId =
                typeof input.runId === 'string' && input.runId.trim()
                  ? input.runId.trim()
                  : project.aiStudioRunId?.trim() || ''
              if (requestedRunId) {
                linkedRun = aiStudioRepository.getRun(requestedRunId)
              }
              linkedRun ??= resolveLinkedProductionRun(project, effectiveOwnerUserId)
            } catch {
              /* testes sem tabelas ai_studio inicializadas */
            }

            const resolvedRunId = linkedRun?.id ?? (typeof input.runId === 'string' && input.runId.trim() ? input.runId.trim() : project.aiStudioRunId ?? null)
            let explicitFlowProjectId: string | null = null
            const approvedReferencePaths: ExpansionReferenceImage[] = []
            let visualPalette: string | undefined
            let stageMapSummary: string | null = null
            let artistRules: string[] = []
            let runPolicyModality: 'auto' | 'free_only' | 'allow_paid' | null = null
            let runVideoModel: string | null = null
            let runImageModel: string | null = null

            if (linkedRun) {
              const cfg = (linkedRun.productionConfig ?? {}) as Record<string, unknown>
              const rawMod = String(cfg.flowModality ?? cfg.flowModalityPolicy ?? '').trim().toLowerCase()
              if (rawMod === 'free_only' || rawMod === 'free') {
                runPolicyModality = 'free_only'
              } else if (rawMod === 'allow_paid' || rawMod === 'paid') {
                runPolicyModality = 'allow_paid'
              }
              if (typeof cfg.brollModel === 'string' && cfg.brollModel.trim()) {
                runVideoModel = cfg.brollModel.trim()
              }
              runVideoModel ??= linkedRun.brollModel?.trim() || null
              if (typeof cfg.imageModel === 'string' && cfg.imageModel.trim()) {
                runImageModel = cfg.imageModel.trim()
              }
              runImageModel ??= linkedRun.imageModel?.trim() || null
              try {
                const binding = persistentProductionQueueStore.getFlowProjectBinding(linkedRun.id)
                if (binding?.flowProjectId?.trim()) {
                  explicitFlowProjectId = binding.flowProjectId.trim()
                }
              } catch {
                /* ignore */
              }
              try {
                const graphWrap = aiStudioRepository.getVisualDependencyGraph(linkedRun.id, linkedRun.ownerUserId || effectiveOwnerUserId)
                if (graphWrap) {
                  if (!explicitFlowProjectId && graphWrap.flowProjectId?.trim()) {
                    explicitFlowProjectId = graphWrap.flowProjectId.trim()
                  }
                  for (const node of Object.values(graphWrap.graph.nodes ?? {})) {
                    const isUsable =
                      node.status === 'approved' ||
                      node.status === 'permanent_registered' ||
                      Boolean(node.visuallyApprovedByHuman) ||
                      Boolean(node.lockedForProduction)
                    if (isUsable && node.currentLocalPath && fs.existsSync(node.currentLocalPath)) {
                      approvedReferencePaths.push({
                        refId: node.refId,
                        path: node.currentLocalPath,
                        label: node.label,
                      })
                    }
                  }
                }
              } catch {
                /* ignore */
              }
              try {
                const bible = aiStudioRepository.getLatestVisualBible(linkedRun.id)
                if (bible) {
                  if (Array.isArray(bible.materialsAndPalette) && bible.materialsAndPalette.length > 0) {
                    visualPalette = bible.materialsAndPalette.join(', ')
                  }
                  stageMapSummary = bible.stagePositionsRule || bible.geographyAndFloorPlan || null
                  artistRules = [...(bible.continuityRules ?? []), ...(bible.cameraRules ?? [])].slice(0, 12)
                }
              } catch {
                /* ignore */
              }
            }

            // Imagens das cenas já criadas no Clipe com IA: quadro inicial quando a proposta cita o refId.
            approvedReferencePaths.push(...sceneImagesAsExpansionReferences(linkedRun, project))
            if (!explicitFlowProjectId) {
              explicitFlowProjectId = resolveProductionFlowProject(linkedRun, project)?.id ?? null
            }

            // Jamais permitir que chamada MCP escale modalidade `free_only` da produção para `allow_paid`!
            const requestedModality =
              input.flowModalityPolicy === 'free_only' || input.flowModalityPolicy === 'allow_paid'
                ? input.flowModalityPolicy
                : 'auto'
            const effectiveFlowModalityPolicy: 'auto' | 'free_only' | 'allow_paid' =
              runPolicyModality === 'free_only'
                ? 'free_only'
                : requestedModality !== 'auto'
                  ? requestedModality
                  : runPolicyModality ?? 'auto'

            const allowFlowBrollVideos = isDispatchCall ? true : input.allowFlowBrollVideos !== false
            const allowFlowNewImages =
              typeof input.allowFlowNewImages === 'boolean' ? input.allowFlowNewImages : allowFlowBrollVideos
            const quantityMode: BrollExpansionQuantityMode =
              input.quantityMode === 'custom' || input.quantityMode === 'broad_creative'
                ? input.quantityMode
                : Array.isArray(input.proposals) && input.proposals.length > 0 && !input.quantityMode
                  ? 'custom' // cenas já definidas: não completa com cenas genéricas
                  : 'intelligent'
            const customCount =
              typeof input.customCount === 'number'
                ? input.customCount
                : quantityMode === 'custom' && Array.isArray(input.proposals)
                  ? input.proposals.length
                  : null
            const assets = editorRepository.listAssets(project.id)
            const proposals = Array.isArray(input.proposals)
              ? (input.proposals as DirectorProposedExpansionScene[])
              : undefined
            let resolvedBaseDir = homeOverride
            if (!resolvedBaseDir) {
              try {
                resolvedBaseDir = path.join(getUserDataPath(), 'editor', 'expansion-mcp')
              } catch {
                resolvedBaseDir = path.join(os.tmpdir(), 'atlas-expansion-mcp')
              }
            }
            const outputRootDir = path.join(
              resolvedBaseDir,
              'workspaces',
              `exp_${project.id.slice(0, 16)}`,
            )
            const musicTiming = await getEditorMusicalMap(project, assets)
            const session = await expansionOrchestrator.planAndLaunchExpansion({
              productionId: project.musicProjectId || project.id,
              runId: resolvedRunId,
              editorProjectId: project.id,
              ownerUserId: effectiveOwnerUserId,
              projectName: project.musicName || project.name,
              artistId: project.channelId || project.channelName || 'default_artist',
              artistName: project.channelName || '',
              genreOrStyle: project.name,
              lyricsSummary: linkedRun?.officialLyrics || musicTiming.captions.map((caption) => caption.text).join('\n').slice(0, 2400),
              visualPalette,
              stageMapSummary,
              artistRules,
              approvedReferencePaths,
              explicitFlowProjectId,
              providerUsed: 'mcp_director',
              modelUsed: null,
              timeline: project.timeline,
              assets,
              musicalMap: musicTiming.map,
              continuity: {
                analyzedClipsCount: project.timeline.clips.length,
                realMediaInspectedCount: 0,
                continuityScore: 85,
                issues: [],
                visualRepetitionRate: 0.3,
              },
              brief: {
                briefId: `mcp-brief-${Date.now().toString(36)}`,
                musicName: project.musicName || project.name,
                artistName: project.channelName || '',
                visualLanguage: `Direção cinematográfica autoral para ${project.name}`,
                emotionalIntent: 'Narrativa visual orgânica guiada pela música',
                narrativeStrategy: 'Combinar performances protegidas e novos B-rolls autorais.',
                editingRhythm: {
                  cadenceDescription: 'Ritmo cinematográfico orgânico',
                  targetShotDurationSec: { min: 2.5, max: 5.5 },
                  restraintPreferred: false,
                  avoidMechanicalBeatCutting: true,
                },
                photographicTreatment: {
                  lookDescription: visualPalette ?? 'Natural cinematográfico',
                  baseColorGrade: { exposure: 0, contrast: 1.04, saturation: 0.98, temperature: 5600 },
                  climaxColorGrade: { exposure: 0.06, contrast: 1.08, saturation: 1.04, temperature: 5400 },
                  bridgeColorGrade: { exposure: -0.04, contrast: 1.02, saturation: 0.92, temperature: 5800 },
                },
                cutBehavior: 'Cortes motivados por emoção e narrativa.',
                continuityStrategy: 'Preservar geografia do cenário e identidade.',
                graphicElements: {
                  approach: 'Tipografia minimalista sob demanda',
                  useCustomCodeLab: false,
                  useHyperFramesAlpha: false,
                  typographyMood: 'editorial_minimal',
                  avoidTemplateIds: [],
                },
                openingStrategy: { kind: 'atmospheric_landscape_slow_burn', description: 'Estabelecimento atmosférico' },
                climaxConstruction: { kind: 'parallel_narrative_convergence', description: 'Convergência narrativa no clímax' },
                endingStrategy: { kind: 'lingering_visual_silence_fade', description: 'Encerramento contemplativo' },
                stockMediaNeeds: [],
                flowExpansionOpportunities: [],
                researchPrinciplesApplied: [],
                memoryDifferentiationNotes: [],
              },
              memoryDiagnosis: {
                artistId: project.channelId || 'default_artist',
                analyzedProductionsCount: 0,
                identityAnchorsToPreserve: [],
                repetitionAlerts: [],
                avoidRepeatingEffects: [],
                avoidRepeatingTransitions: [],
                avoidRepeatingTitleTemplates: [],
                avoidRepeatingOpeningPatterns: [],
                avoidRepeatingEndingPatterns: [],
                simplicityPermitted: true,
                summary: 'Planejamento MCP.',
              },
              directorProposals: proposals ? groundEditorBrollProposals(proposals, musicTiming) : undefined,
              allowFlowNewImages,
              allowFlowBrollVideos,
              quantityMode,
              customCount,
              selectedVideoModel:
                typeof input.selectedVideoModel === 'string' && input.selectedVideoModel.trim()
                  ? input.selectedVideoModel.trim()
                  : runVideoModel || 'Veo 3.1 - Lite [Lower Priority]',
              selectedImageModel: runImageModel,
              flowModalityPolicy: effectiveFlowModalityPolicy,
              outputRootDir,
              // P12-G5-07: `expansion_plan_cinematic_brolls` SEMPRE roda com `planOnly: true` (nunca dispara Flow!).
              planOnly: isDispatchCall ? false : true,
              // P12-G5-09: Em modo Agent Workspace via MCP, importa em `editor_assets` para inspeção visual e inserção via `timeline_apply_patch`.
              autoInsertIntoTimeline: false,
            })
            return {
              status: 'ok',
              requestId,
              data: {
                session,
                summary: summarizeExpansionSessionOperationalState(session),
                resolvedContext: {
                  runId: resolvedRunId,
                  explicitFlowProjectId,
                  effectiveFlowModalityPolicy,
                  approvedReferencePathsCount: approvedReferencePaths.length,
                  planOnlyEnforced: !isDispatchCall,
                  autoInsertIntoTimeline: false,
                },
              },
            }
          }

          case 'expansion_get_session_status': {
            const sessionId = typeof input.sessionId === 'string' ? input.sessionId.trim() : ''
            const editorProjectId = typeof input.editorProjectId === 'string' ? input.editorProjectId.trim() : ''
            const runId = typeof input.runId === 'string' ? input.runId.trim() : ''
            const session = sessionId
              ? expansionOrchestrator.getSession(sessionId)
              : editorProjectId
                ? expansionOrchestrator.getLatestSessionForEditorProject(editorProjectId)
                : runId
                  ? expansionOrchestrator.getLatestSessionForRun(runId)
                  : null
            return {
              status: 'ok',
              requestId,
              data: {
                session,
                summary: summarizeExpansionSessionOperationalState(session),
                queueWaitReasons: expansionOrchestrator.getSessionQueueWaitReasons(session),
              },
            }
          }

          case 'expansion_reconcile_and_import': {
            const sessionId = String(input.sessionId ?? '').trim()
            if (!sessionId) {
              return {
                status: 'fatal_error',
                requestId,
                error: { code: 'INVALID_SESSION_ID', message: 'Informe sessionId para reconciliar a expansão.' },
              }
            }
            const existingSession = expansionOrchestrator.getSession(sessionId)
            const importToAssetsOnly =
              input.placeOnTimeline === true
                ? false
                : existingSession?.autoInsertIntoTimeline === false
            const res = await expansionOrchestrator.reconcileApprovedExpansionsIntoEditor({
              sessionId,
              importToAssetsOnly,
            })
            return {
              status: res.session ? 'ok' : 'fatal_error',
              requestId,
              data: {
                ...res,
                importToAssetsOnly,
                summary: summarizeExpansionSessionOperationalState(res.session),
              },
              ...(res.session ? {} : { error: { code: 'EXPANSION_SESSION_NOT_FOUND', message: `Sessão ${sessionId} não encontrada.` } }),
            }
          }

          case 'expansion_control_session': {
            const sessionId = String(input.sessionId ?? '').trim()
            const action = String(input.action ?? '').trim()
            if (!sessionId || !['pause', 'resume', 'cancel'].includes(action)) {
              return {
                status: 'fatal_error',
                requestId,
                error: { code: 'INVALID_INPUT', message: 'Informe sessionId e action (pause|resume|cancel).' },
              }
            }
            const nextSession =
              action === 'pause'
                ? expansionOrchestrator.pauseSession(sessionId)
                : action === 'cancel'
                  ? expansionOrchestrator.cancelSession(sessionId)
                  : expansionOrchestrator.resumeSession({ sessionId }).session
            return {
              status: nextSession ? 'ok' : 'fatal_error',
              requestId,
              data: {
                session: nextSession,
                summary: summarizeExpansionSessionOperationalState(nextSession),
              },
              ...(nextSession ? {} : { error: { code: 'EXPANSION_SESSION_NOT_FOUND', message: `Sessão ${sessionId} não encontrada.` } }),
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
