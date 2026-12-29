/**
 * Fase 2 — Serviço de Descoberta Dinâmica do Atlas Creative Toolkit + Extensão MCP.
 *
 * Sonda capacidades reais do ambiente local (FFmpeg compilado, bibliotecas do runtime,
 * serviços externos autorizados, servidores MCP e adaptadores dinâmicos) sem depender
 * de rebuild do Editor nem de chamadas pagas.
 */

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { ATLAS_MCP_TOOL_DESCRIPTORS, type AtlasMcpToolDescriptor, type ToolResultEnvelope } from '../../../shared/aiStudio/contracts'
import {
  CreativeToolkitRegistry,
  validateCreativeAdapterSafety,
  type CreativeExternalServiceStatus,
  type CreativeLibraryStatus,
  type CreativeMcpServerStatus,
  type CreativeRenderEngineStatus,
  type CreativeToolAdapter,
  type CreativeToolDescriptor,
  type CreativeToolDiscoveryQuery,
  type CreativeToolkitSnapshot,
} from '../../../shared/creativeEngine/capabilityRegistry'
import { resolveFfmpegPath } from '../audio/ffmpeg'
import { defaultCreativeRuntimeService } from '../creativeRuntime/CreativeRuntimeService'
import { defaultStockMediaSecretStore } from './stockMediaSecretStore'

export interface CreativeMcpExtensionProvider {
  listDescriptors: () => AtlasMcpToolDescriptor[]
  canHandle: (toolName: string) => boolean
  execute: (
    toolName: string,
    rawInput: unknown,
    authContext?: { authenticatedUserId: string; authVerified: boolean },
  ) => Promise<ToolResultEnvelope>
}

export interface CreativeToolkitProbeOptions {
  /** Pula sonda de processo externo em testes unitários para execução instantânea. */
  skipBinaryProbes?: boolean
  ffmpegPathOverride?: string
  hyperframesPocDirOverride?: string
  env?: NodeJS.ProcessEnv
  externalServiceOverrides?: Partial<Record<string, { authorized?: boolean; configured?: boolean }>>
  extraMcpServers?: CreativeMcpServerStatus[]
}

const CORE_CREATIVE_TOOLS: CreativeToolDescriptor[] = [
  {
    id: 'atlas.timeline.native_editor',
    name: 'Atlas Native Timeline Engine',
    domain: 'timeline',
    providerKind: 'atlas_native',
    available: true,
    capabilities: [
      'multi_track_editing',
      'split_and_punch_in',
      'lipsync_sync_offset_protection',
      'parametric_color_grading',
      'manual_edit_preservation',
      'undo_redo_and_versions',
      'otio_interchange_export',
    ],
    inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, operations: { type: 'array' } } },
    outputSchema: { type: 'object', properties: { timeline: { type: 'object' }, appliedCount: { type: 'number' } } },
    dependencies: ['editorRepository', 'timelineOps'],
    permissions: ['read_project', 'write_timeline'],
    limitations: ['Preserva áudio master travado e clipes bloqueados pelo usuário.'],
    costModel: { kind: 'free_local', note: 'Execução 100% local no Editor nativo.', requiresExplicitAuthorization: false },
    license: 'Atlas Studio Proprietary',
  },
  {
    id: 'atlas.media.ffmpeg_intelligence',
    name: 'Atlas Media Intelligence (FFmpeg Real)',
    domain: 'visual_analysis',
    providerKind: 'atlas_native',
    available: true,
    capabilities: [
      'frame_extraction',
      'contact_sheet_generation',
      'signalstats_exposure_contrast_color',
      'blur_detection',
      'freeze_detection',
      'scene_cut_detection',
      'camera_motion_estimation',
      'visual_continuity_audit',
      'take_comparison',
    ],
    inputSchema: { type: 'object', properties: { videoPath: { type: 'string' }, timestampsSec: { type: 'array' } } },
    outputSchema: { type: 'object', properties: { metrics: { type: 'object' }, contactSheetPath: { type: 'string' } } },
    dependencies: ['ffmpeg-static'],
    permissions: ['read_project', 'read_media', 'write_project_assets'],
    limitations: ['Usa ffmpeg.exe empacotado sem depender de ffprobe.exe.'],
    costModel: { kind: 'free_local', note: 'Análise 100% local via FFmpeg.', requiresExplicitAuthorization: false },
    license: 'GPLv3 (external child process boundary)',
  },
  {
    id: 'atlas.music.acoustic_intelligence',
    name: 'Atlas Music Intelligence Engine',
    domain: 'music_analysis',
    providerKind: 'atlas_native',
    available: true,
    capabilities: [
      'bpm_and_beat_grid',
      'downbeats_and_phrases',
      'energy_arc_and_crescendos',
      'vocal_vs_instrumental_dynamics',
      'chorus_bridge_climax_detection',
      'whisper_word_timestamps_reuse',
    ],
    inputSchema: { type: 'object', properties: { audioPath: { type: 'string' }, trackId: { type: 'string' } } },
    outputSchema: { type: 'object', properties: { bpm: { type: 'number' }, sections: { type: 'array' }, energyArc: { type: 'array' } } },
    dependencies: ['acousticEngine', 'faster-whisper (reuso)'],
    permissions: ['read_project', 'read_media'],
    limitations: ['Nunca reexecuta Whisper se legendas validadas já existirem.'],
    costModel: { kind: 'free_local', note: 'Motor acústico determinístico em TypeScript puro.', requiresExplicitAuthorization: false },
    license: 'Atlas Studio Proprietary / MIT (faster-whisper)',
  },
  {
    id: 'atlas.research.cinematographic_web',
    name: 'Cinematographic Web Research Engine',
    domain: 'research',
    providerKind: 'external_service',
    available: true,
    capabilities: [
      'cinematographic_reference_research',
      'music_video_language_analysis',
      'color_and_editing_technique_lookup',
      'untrusted_data_sanitization',
      'provenance_logging',
    ],
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, musicalStyle: { type: 'string' } } },
    outputSchema: { type: 'object', properties: { references: { type: 'array' }, extractedPrinciples: { type: 'array' } } },
    dependencies: ['node:fetch (sandboxed read-only)'],
    permissions: ['network_readonly'],
    limitations: ['Todo conteúdo externo é tratado estritamente como dado não confiável, jamais como instrução.'],
    costModel: { kind: 'free_external_api', note: 'Pesquisa aberta somente leitura sem custo pago.', requiresExplicitAuthorization: false },
    license: 'Atlas Studio Proprietary',
  },
  {
    id: 'atlas.stock.licensed_footage_engine',
    name: 'Stock Footage Engine (Pexels · Pixabay · Wikimedia · Local)',
    domain: 'stock_media',
    providerKind: 'external_service',
    available: true,
    capabilities: [
      'stock_footage_search',
      'preview_inspection',
      'commercial_license_verification',
      'attribution_provenance_ledger',
      'authorized_download_and_import',
      'personal_library_indexing',
    ],
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, mediaKind: { type: 'string' }, sources: { type: 'array' } } },
    outputSchema: { type: 'object', properties: { candidates: { type: 'array' }, licenseRecords: { type: 'array' } } },
    dependencies: ['Pexels API', 'Pixabay API', 'Wikimedia Commons API', 'Local Personal Libraries'],
    permissions: ['network_readonly', 'stock_download', 'write_project_assets'],
    limitations: ['Rejeita origens desconhecidas, conteúdo protegido sem licença ou ripping do YouTube.'],
    costModel: { kind: 'free_external_api', note: 'APIs gratuitas oficiais licenciadas + acervo local.', requiresExplicitAuthorization: false },
    license: 'Pexels License / Pixabay License / CC0·CC-BY·PD',
  },
  {
    id: 'atlas.generation.google_flow_expansion',
    name: 'Google Flow Creative Scene Expansion',
    domain: 'media_generation',
    providerKind: 'atlas_mcp',
    available: true,
    capabilities: [
      'create_complementary_scene',
      'create_custom_opening_or_climax',
      'create_visual_metaphor_or_transition_bridge',
      'reuse_existing_flow_remote_project',
      'async_non_blocking_queue',
      'text_to_video_direct_broll',
      'image_to_video_new_frame_with_qc',
      'image_to_video_existing_ref_reuse',
      'autonomous_two_phase_reconciliation_and_timeline_insert',
    ],
    inputSchema: {
      type: 'object',
      properties: {
        editorProjectId: { type: 'string' },
        runId: { type: 'string' },
        quantityMode: { type: 'string', enum: ['intelligent', 'custom', 'broad_creative'] },
        customCount: { type: 'number' },
        proposals: { type: 'array' },
      },
    },
    outputSchema: { type: 'object', properties: { session: { type: 'object' }, summary: { type: 'object' } } },
    dependencies: ['FlowSceneAndBrollService', 'FlowDispatchGovernor', 'CinematicExpansionOrchestrator', 'ai_studio_flow_project_bindings'],
    permissions: ['read_project', 'write_project_assets', 'paid_flow_generation'],
    limitations: ['Reutiliza o projeto remoto Flow da produção; sem duplicação de projeto e sem fallback pago silencioso.'],
    costModel: { kind: 'metered_credits', note: 'Consome créditos da conta Google Flow autorizada.', requiresExplicitAuthorization: true },
    license: 'Google Flow Official Terms',
  },
  {
    id: 'atlas.generation.comfyui_expansion',
    name: 'ComfyUI Creative Workflow Expansion (RunPod Managed)',
    domain: 'media_generation',
    providerKind: 'atlas_mcp',
    available: true,
    capabilities: [
      'lipsync_ltx23_preserved',
      'motion_transfer_and_control',
      'upscaling_and_restoration',
      'frame_interpolation',
      'masking_and_segmentation',
      'character_consistency_refinement',
    ],
    inputSchema: { type: 'object', properties: { runId: { type: 'string' }, workflowId: { type: 'string' }, inputAssetPath: { type: 'string' } } },
    outputSchema: { type: 'object', properties: { jobId: { type: 'string' }, estimatedHourlyUsd: { type: 'number' } } },
    dependencies: ['ComfyMultiProjectQueueCoordinator', 'Ltx23PodProvisioningService'],
    permissions: ['read_project', 'write_project_assets', 'paid_comfy_gpu'],
    limitations: ['Preserva LTX-2.3 HQ-A/Original, teto absoluto de US$ 1,11/h por Pod e encerramento automático.'],
    costModel: { kind: 'metered_usd', note: 'GPU RunPod sob teto absoluto de US$ 1,11/h com autorização prévia.', requiresExplicitAuthorization: true },
    license: 'ComfyUI GPLv3 (remoto) / Atlas RunPod Manager',
  },
  {
    id: 'atlas.composition.creative_code_lab',
    name: 'Atlas Creative Code Lab (Isolated Programmable Compositions)',
    domain: 'composition',
    providerKind: 'atlas_native',
    available: true,
    capabilities: [
      'authorial_transitions',
      'double_exposure_and_animated_masks',
      'kinetic_typography',
      'audio_reactive_graphics',
      'atmospheric_particles_and_depth',
      'photo_animation_ken_burns_parallax',
      'custom_intros_and_outros',
      'reusable_effect_recipes_with_anti_repeat',
    ],
    inputSchema: { type: 'object', properties: { recipe: { type: 'object' }, durationSec: { type: 'number' }, previewOnly: { type: 'boolean' } } },
    outputSchema: { type: 'object', properties: { outputPath: { type: 'string' }, sourceDir: { type: 'string' }, inspected: { type: 'boolean' } } },
    dependencies: ['Electron Sandbox / Deterministic SVG-Canvas-FFmpeg Engine', 'gsap'],
    permissions: ['read_project', 'write_project_assets', 'sandboxed_code_exec'],
    limitations: ['Execução estritamente isolada sem Node/rede/escrita fora do diretório autorizado da produção.'],
    costModel: { kind: 'free_local', note: 'Renderização 100% local em sandbox isolado.', requiresExplicitAuthorization: false },
    license: 'Atlas Studio Proprietary / Apache-2.0 (HyperFrames DSL)',
  },
  {
    id: 'atlas.composition.hyperframes_engine',
    name: 'HyperFrames Declarative Motion Engine',
    domain: 'rendering',
    providerKind: 'library_runtime',
    available: true,
    capabilities: [
      'cinematic_title_alpha_webm',
      'lower_third_alpha_webm',
      'srt_word_spotlight_captions',
      'real_fft_audio_visualizer',
      'editorial_end_credits',
      'parameterized_reusable_compositions',
    ],
    inputSchema: { type: 'object', properties: { templateId: { type: 'string' }, variables: { type: 'object' }, durationSec: { type: 'number' } } },
    outputSchema: { type: 'object', properties: { overlayPath: { type: 'string' }, format: { type: 'string' }, sha256: { type: 'string' } } },
    dependencies: ['hyperframesPoC DSL', 'ffmpeg-static (libvpx-vp9 alpha)'],
    permissions: ['read_project', 'write_project_assets', 'sandboxed_code_exec'],
    limitations: ['Renderização complementar ao Remotion via Electron Sandbox/FFmpeg.'],
    costModel: { kind: 'free_local', note: 'Renderização determinística local com cache por SHA-256.', requiresExplicitAuthorization: false },
    license: 'Apache-2.0',
  },
  {
    id: 'atlas.composition.remotion_video_engine',
    name: 'Remotion React Video Engine (TSX + Multi-clip + Alpha)',
    domain: 'composition',
    providerKind: 'library_runtime',
    available: true,
    capabilities: [
      'programmatic_video_editing',
      'react_tsx_compositions',
      'multiclip_video_assembly',
      'transition_series',
      'kinetic_lyrics_and_captions',
      'audio_reactive_visualizers',
      'transparent_alpha_overlays',
      'picture_in_picture_and_split_screen',
    ],
    inputSchema: { type: 'object', properties: { compositionId: { type: 'string' }, tsxSource: { type: 'string' }, durationSec: { type: 'number' }, mediaBindings: { type: 'array' } } },
    outputSchema: { type: 'object', properties: { outputPath: { type: 'string' }, editorAssetId: { type: 'string' }, sha256: { type: 'string' } } },
    dependencies: ['remotion (isolated envs/remotion)', '@remotion/bundler', '@remotion/renderer', 'ffmpeg-static'],
    permissions: ['read_project', 'write_project_assets', 'sandboxed_code_exec'],
    limitations: ['Execução isolada sem acesso à rede externa nem módulos Node privilegiados; mídias restritas ao projeto atual.'],
    costModel: { kind: 'free_local', note: 'Renderização 100% local isolada em React/TSX.', requiresExplicitAuthorization: false },
    license: 'Remotion License (Free for individuals & teams <=3)',
  },
  {
    id: 'atlas.memory.artist_cinematic_memory',
    name: 'Atlas Artist Cinematic Memory & Originality Guard',
    domain: 'memory_originality',
    providerKind: 'atlas_native',
    available: true,
    capabilities: [
      'artist_timeline_history_analysis',
      'repetition_pattern_detection',
      'artist_identity_vs_repetition_distinction',
      'anti_template_originality_brief',
    ],
    inputSchema: { type: 'object', properties: { artistId: { type: 'string' }, candidateTimeline: { type: 'object' } } },
    outputSchema: { type: 'object', properties: { repetitionAlerts: { type: 'array' }, originalityBrief: { type: 'object' } } },
    dependencies: ['CinematicMemoryStore'],
    permissions: ['read_project'],
    limitations: ['Preserva identidade do artista sem impor efeitos artificiais quando simplicidade for melhor.'],
    costModel: { kind: 'free_local', note: 'Armazenamento atômico local por artista.', requiresExplicitAuthorization: false },
    license: 'Atlas Studio Proprietary',
  },
  {
    id: 'atlas.lab.montage_experiments_and_qc',
    name: 'Montage Laboratory, Autonomous Refinement & Professional QC',
    domain: 'experimentation',
    providerKind: 'atlas_native',
    available: true,
    capabilities: [
      'ab_variant_generation',
      'low_res_segment_preview_render',
      'multi_criteria_artistic_comparison',
      'bounded_refinement_cycle',
      'seventeen_point_professional_qc',
    ],
    inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, sectionRange: { type: 'object' }, maxCycles: { type: 'number' } } },
    outputSchema: { type: 'object', properties: { winnerVariantId: { type: 'string' }, qcScorecard: { type: 'object' } } },
    dependencies: ['ffmpeg-static', 'MediaIntelligenceService'],
    permissions: ['read_project', 'write_timeline', 'write_project_assets'],
    limitations: ['Ciclos limitados (sem loops infinitos) usando prévias curtas em vez de re-renders completos.'],
    costModel: { kind: 'free_local', note: 'Prévias proxies locais rápidas.', requiresExplicitAuthorization: false },
    license: 'Atlas Studio Proprietary',
  },
]

const ffmpegCapabilitiesMemo = new Map<
  string,
  { available: boolean; filters: string[]; versionLine: string }
>()

function probeFfmpegCapabilities(ffmpegPath: string, skip: boolean): {
  available: boolean
  filters: string[]
  versionLine: string
} {
  if (skip) {
    return {
      available: true,
      filters: ['xfade', 'signalstats', 'blurdetect', 'freezedetect', 'scdet', 'vidstabdetect', 'tile', 'lut3d', 'curves', 'colortemperature', 'colorbalance', 'exposure'],
      versionLine: 'ffmpeg-static (probe skipped in unit test)',
    }
  }
  const memoized = ffmpegCapabilitiesMemo.get(ffmpegPath)
  if (memoized) return memoized
  try {
    const versionOut = execFileSync(ffmpegPath, ['-version'], {
      timeout: 5000,
      windowsHide: true,
      encoding: 'utf8',
    })
    const filtersOut = execFileSync(ffmpegPath, ['-hide_banner', '-filters'], {
      timeout: 5000,
      windowsHide: true,
      encoding: 'utf8',
    })
    const interesting = [
      'xfade',
      'signalstats',
      'blurdetect',
      'freezedetect',
      'scdet',
      'vidstabdetect',
      'tile',
      'lut3d',
      'curves',
      'colortemperature',
      'colorbalance',
      'exposure',
      'zoompan',
      'overlay',
      'drawtext',
    ]
    const filters = interesting.filter((f) => new RegExp(`\\b${f}\\b`).test(filtersOut))
    const result = {
      available: true,
      filters,
      versionLine: versionOut.split(/\r?\n/)[0]?.trim() || 'ffmpeg',
    }
    ffmpegCapabilitiesMemo.set(ffmpegPath, result)
    return result
  } catch {
    return { available: false, filters: [], versionLine: 'unavailable' }
  }
}

export class CreativeToolkitService {
  readonly registry = new CreativeToolkitRegistry()
  private cachedSnapshot: { at: number; snapshot: CreativeToolkitSnapshot } | null = null
  private readonly probeOpts: CreativeToolkitProbeOptions

  constructor(opts: CreativeToolkitProbeOptions = {}) {
    this.probeOpts = opts
    for (const tool of CORE_CREATIVE_TOOLS) {
      this.registry.registerTool(tool)
    }
  }

  registerCustomAdapter(adapter: CreativeToolAdapter): void {
    this.registry.registerAdapter(adapter)
    this.cachedSnapshot = null
  }

  unregisterCustomAdapter(id: string): boolean {
    const removed = this.registry.unregisterAdapter(id)
    if (removed) this.cachedSnapshot = null
    return removed
  }

  discover(query: CreativeToolDiscoveryQuery = {}): CreativeToolDescriptor[] {
    this.getSnapshot()
    return this.registry.discover(query)
  }

  getSnapshot(opts: { forceRefresh?: boolean } = {}): CreativeToolkitSnapshot {
    const now = Date.now()
    if (!opts.forceRefresh && this.cachedSnapshot && now - this.cachedSnapshot.at < 120_000) {
      return this.cachedSnapshot.snapshot
    }

    const env = this.probeOpts.env ?? process.env
    const ffmpegPath = this.probeOpts.ffmpegPathOverride ?? resolveFfmpegPath()
    const ffmpegProbe = probeFfmpegCapabilities(ffmpegPath, Boolean(this.probeOpts.skipBinaryProbes))
    const hfPocDir = this.probeOpts.hyperframesPocDirOverride ?? env.ATLAS_HYPERFRAMES_DIR?.trim() ?? ''
    const hasHyperframesPoc = Boolean(hfPocDir && fs.existsSync(hfPocDir))

    // ATLAS-QA-024: sincroniza disponibilidade real com CreativeRuntimeService (sem hardcode contraditório)
    let runtimeResources: ReturnType<typeof defaultCreativeRuntimeService.getSnapshot>['resources'] = []
    try {
      runtimeResources = defaultCreativeRuntimeService.getSnapshot({
        skipExternalProbes: Boolean(this.probeOpts.skipBinaryProbes),
      }).resources
    } catch {
      runtimeResources = []
    }
    const threeRes = runtimeResources.find((r) => r.id === 'three-webgl-shaders' || r.id === 'three-js')
    const remotionRes = runtimeResources.find((r) => r.id === 'remotion-video-engine')
    const blenderRes = runtimeResources.find((r) => r.id === 'blender-headless' || r.id === 'blender-cli')
    const opencvRes = runtimeResources.find((r) => r.id === 'opencv-vision' || r.id === 'opencv-python')
    const scenedetectRes = runtimeResources.find((r) => r.id === 'pyscenedetect')
    const musicAdvRes = runtimeResources.find((r) => r.id === 'music-intelligence-advanced')
    const hasThreeInstalled = Boolean(threeRes?.maturity.installed)
    const hasRemotionInstalled = Boolean(remotionRes?.maturity.installed)
    const hasBlenderInstalled = Boolean(blenderRes?.maturity.installed)
    const pyPresentNames = [
      opencvRes?.maturity.installed ? `OpenCV ${opencvRes.installedVersion ?? ''}`.trim() : null,
      scenedetectRes?.maturity.installed ? `PySceneDetect ${scenedetectRes.installedVersion ?? ''}`.trim() : null,
      musicAdvRes?.installedVersion?.includes('librosa') ? musicAdvRes.installedVersion : null,
    ].filter((v): v is string => Boolean(v))
    const hasPythonVisionInstalled = pyPresentNames.length > 0

    const libraries: CreativeLibraryStatus[] = [
      {
        id: 'ffmpeg-static',
        name: 'FFmpeg 6.1.1 Essentials',
        version: ffmpegProbe.versionLine,
        license: 'GPLv3 (external child process)',
        commercialSafe: true,
        installed: ffmpegProbe.available,
        runtimeKind: 'binary',
        role: 'Renderização, composição alpha VP9/ProRes, cor paramétrica, xfade e Media Intelligence',
        limitations: ['Não empacota ffprobe.exe; toda sondagem usa ffmpeg.exe diretamente.'],
      },
      {
        id: 'hyperframes-dsl',
        name: 'HyperFrames Declarative Motion Contract',
        version: '0.10.10 (DSL + Electron Sandbox)',
        license: 'Apache-2.0',
        commercialSafe: true,
        installed: true,
        runtimeKind: 'electron_builtin',
        role: 'Composições declarativas HTML/CSS/SVG/GSAP/Canvas com canal alpha e variáveis tipadas',
        limitations: hasHyperframesPoc
          ? ['CLI PoC também disponível localmente para QA/lint.']
          : ['Executa via Electron Sandbox/FFmpeg sem exigir CLI externa nem Puppeteer.'],
      },
      {
        id: 'remotion',
        name: 'Remotion React Video Engine',
        version: hasRemotionInstalled ? (remotionRes?.installedVersion ?? '4.0.552') : null,
        license: 'Remotion License (Free for individuals & <=3-person teams)',
        commercialSafe: true,
        installed: hasRemotionInstalled,
        runtimeKind: 'node_npm',
        role: 'Edição programável de vídeos em React/TSX com mídias reais do projeto, TransitionSeries, legendas cinéticas e alpha VP9',
        limitations: hasRemotionInstalled
          ? ['Instalado em ambiente Node isolado (envs/remotion) com rede externa bloqueada durante o render.']
          : ['Disponível para instalação isolada em 1 clique em Configurações → Creative Toolkit.'],
      },
      {
        id: 'gsap',
        name: 'GSAP (GreenSock Animation Platform)',
        version: '3.15.1',
        license: 'GSAP Standard No-Charge License',
        commercialSafe: true,
        installed: true,
        runtimeKind: 'node_npm',
        role: 'Timeline determinística de motion graphics e tipografia cinética',
        limitations: ['Não redistribuir como ferramenta concorrente de autoria de animação.'],
      },
      {
        id: 'pixi-js',
        name: 'PixiJS + pixi-filters + gl-transitions',
        version: '8.23.0 / 6.1.5 / 3.2.0',
        license: 'MIT',
        commercialSafe: true,
        installed: true,
        runtimeKind: 'node_npm',
        role: 'Preview GPU em tempo real de shaders, filtros e transições GLSL',
        limitations: ['Exportação final sempre compilada de forma determinística pelo pipeline FFmpeg/Sandbox.'],
      },
      {
        id: 'opentimelineio-spec',
        name: 'OpenTimelineIO (.otio) Native Serializer',
        version: 'Schema 0.16 (TS nativo)',
        license: 'Apache-2.0',
        commercialSafe: true,
        installed: true,
        runtimeKind: 'spec_native',
        role: 'Exportação e intercâmbio editável de timelines sem dependência Python/C++',
        limitations: ['Cobertura focada em trilhas, clipes, marcadores e efeitos de videoclipes.'],
      },
      {
        id: 'three-js',
        name: 'Three.js (WebGL 3D)',
        version: hasThreeInstalled ? (threeRes?.installedVersion ?? 'local') : null,
        license: 'MIT',
        commercialSafe: true,
        installed: hasThreeInstalled,
        runtimeKind: 'node_npm',
        role: 'Elementos 3D programáveis no Creative Code Lab (opcional)',
        limitations: hasThreeInstalled
          ? ['Instalado no runtime isolado do Atlas Studio e pronto para composições WebGL 3D.']
          : ['Não instalado no runtime local; composições 3D leves usam Canvas/CSS3D/SVG até instalação explícita.'],
      },
      {
        id: 'blender',
        name: 'Blender CLI',
        version: hasBlenderInstalled ? (blenderRes?.installedVersion ?? 'local') : null,
        license: 'GPLv3 (external child process)',
        commercialSafe: true,
        installed: hasBlenderInstalled,
        runtimeKind: 'binary',
        role: 'Renderização 3D cinematográfica opcional quando instalado no host',
        limitations: hasBlenderInstalled
          ? ['Blender detectado no ambiente local para renderizações 3D headless.']
          : ['Não instalado no host atual; opcional e descoberto dinamicamente se presente no PATH.'],
      },
      {
        id: 'opencv-pyscenedetect-librosa-moviepy',
        name: 'OpenCV / PySceneDetect / Librosa (Python isolado)',
        version: hasPythonVisionInstalled ? pyPresentNames.join(' · ') : null,
        license: 'Apache-2.0 / BSD-3 / ISC',
        commercialSafe: true,
        installed: hasPythonVisionInstalled,
        runtimeKind: 'python_optional',
        role: 'Adaptadores Python de visão computacional e análise musical no venv isolado do Creative Runtime',
        limitations: hasPythonVisionInstalled
          ? [`Disponível no venv isolado do Creative Runtime (${pyPresentNames.join(', ')}).`]
          : ['Ausentes no runtime Python local; fallback nativo FFmpeg + acousticEngine TS permanece operacional.'],
      },
    ]

    const renderEngines: CreativeRenderEngineStatus[] = [
      {
        id: 'ffmpeg_native_exporter',
        name: 'Atlas FFmpeg Timeline Exporter',
        available: ffmpegProbe.available,
        alphaSupport: true,
        formats: ['mp4', 'mov-alpha', 'webm-vp9-alpha'],
        hardwareMode: 'CPU libx264/libvpx-vp9 determinístico',
        notes: `Filtros críticos confirmados: ${ffmpegProbe.filters.join(', ') || 'nenhum'}.`,
      },
      {
        id: 'creative_code_lab_sandbox',
        name: 'Creative Code Lab & HyperFrames Sandbox Renderer',
        available: ffmpegProbe.available,
        alphaSupport: true,
        formats: ['webm-vp9-alpha', 'mp4', 'png-preview'],
        hardwareMode: 'Electron Offscreen Sandbox / Deterministic SVG+FFmpeg',
        notes: 'Isolamento com sandbox:true, nodeIntegration:false, rede bloqueada e jail de pasta.',
      },
      {
        id: 'remotion_react_renderer',
        name: 'Remotion React TSX Video Renderer',
        available: Boolean(remotionRes?.installState === 'ready'),
        alphaSupport: true,
        formats: ['mp4', 'webm-vp9-alpha', 'mov-prores4444'],
        hardwareMode: 'Isolated Node Worker (@remotion/bundler + @remotion/renderer) + Chromium',
        notes: hasRemotionInstalled
          ? `Remotion ${remotionRes?.installedVersion ?? '4.0.552'} pronto em envs/remotion com acesso seguro aos ativos do projeto.`
          : 'Disponível para preparação isolada em envs/remotion.',
      },
      {
        id: 'atlas_motion_2d',
        name: 'AtlasMotion 2D Title Engine (338+ modelos)',
        available: true,
        alphaSupport: true,
        formats: ['mov-qtrle'],
        hardwareMode: 'Canvas 2D determinístico',
        notes: 'Preservado integralmente como motor rápido complementar.',
      },
    ]

    const mcpToolNames = ATLAS_MCP_TOOL_DESCRIPTORS.map((d) => d.name)
    const creativeMcpToolNames = this.createMcpExtension().listDescriptors().map((d) => d.name)
    const mcps: CreativeMcpServerStatus[] = [
      {
        id: 'atlas-ai-studio-mcp',
        name: 'Atlas AI Studio & Editor MCP (Central Broker Single-Writer)',
        transport: 'ipc_named_pipe',
        connected: true,
        toolCount: mcpToolNames.length + creativeMcpToolNames.length,
        tools: [...mcpToolNames, ...creativeMcpToolNames],
        securityBoundary: 'Named Pipe local + Bearer Auth + ownership por usuário + Zod v4 + Path Jail',
      },
      ...(this.probeOpts.extraMcpServers ?? []),
    ]

    const ov = this.probeOpts.externalServiceOverrides ?? {}
    let stockSnap: ReturnType<typeof defaultStockMediaSecretStore.getSnapshot> | null = null
    if (!this.probeOpts.env) {
      try {
        stockSnap = defaultStockMediaSecretStore.getSnapshot()
      } catch {
        stockSnap = null
      }
    }
    const pexelsConfigured =
      ov.pexels?.configured ??
      Boolean(stockSnap?.pexels.configured || env.PEXELS_API_KEY?.trim())
    const pixabayConfigured =
      ov.pixabay?.configured ??
      Boolean(stockSnap?.pixabay.configured || env.PIXABAY_API_KEY?.trim())
    const wikimediaEnabled =
      ov.wikimedia_commons?.authorized ?? (stockSnap ? stockSnap.wikimediaCommons.enabled : true)
    const personalLibCount = stockSnap?.personalLibraries.length ?? 0

    const externalServices: CreativeExternalServiceStatus[] = [
      {
        id: 'pexels',
        name: 'Pexels Official API',
        category: 'stock',
        authorized: ov.pexels?.authorized ?? pexelsConfigured,
        configured: pexelsConfigured,
        requiresExplicitCostApproval: false,
        termsNote: 'Pexels License: gratuito para uso comercial; requer chave oficial de API e atribuição recomendada.',
        limitations: [
          pexelsConfigured
            ? stockSnap?.pexels.lastTest?.rateLimit?.remaining != null
              ? `Credencial segura ativa (${stockSnap.pexels.lastTest.rateLimit.remaining}/${stockSnap.pexels.lastTest.rateLimit.limit ?? '?'} req restantes).`
              : 'Credencial segura ativa em Configurações → Bancos de mídia.'
            : 'Sem PEXELS_API_KEY configurada em Configurações → Bancos de mídia; usa fontes alternativas.',
        ],
      },
      {
        id: 'pixabay',
        name: 'Pixabay Official API',
        category: 'stock',
        authorized: ov.pixabay?.authorized ?? pixabayConfigured,
        configured: pixabayConfigured,
        requiresExplicitCostApproval: false,
        termsNote: 'Pixabay Content License: gratuito para uso comercial; requer PIXABAY_API_KEY oficial e respeito ao rate-limit/cache 24h.',
        limitations: [
          pixabayConfigured
            ? 'Credencial segura ativa com cache local obrigatório de 24h.'
            : 'Sem PIXABAY_API_KEY configurada em Configurações → Bancos de mídia; permanece inativo sem erro fatal.',
        ],
      },
      {
        id: 'wikimedia_commons',
        name: 'Wikimedia Commons Official MediaWiki API',
        category: 'stock',
        authorized: wikimediaEnabled,
        configured: ov.wikimedia_commons?.configured ?? wikimediaEnabled,
        requiresExplicitCostApproval: false,
        termsNote: 'Aceita apenas obras verificadas CC0, Public Domain ou CC-BY (com atribuição obrigatória registrada); bloqueia CC-NC/ND/desconhecidas.',
        limitations: [
          wikimediaEnabled
            ? 'Consulta pública ativa (não exige API Key); valida licença comercial e atribuição por item.'
            : 'Desativada pelo usuário em Configurações → Bancos de mídia.',
        ],
      },
      {
        id: 'personal_stock_library',
        name: 'Bibliotecas Pessoais Locais do Usuário',
        category: 'stock',
        authorized: ov.personal_stock_library?.authorized ?? true,
        configured: ov.personal_stock_library?.configured ?? (personalLibCount > 0 || !stockSnap),
        requiresExplicitCostApproval: false,
        termsNote: 'Mídias autorais/licenciadas cadastradas localmente pelo próprio usuário.',
        limitations: [
          personalLibCount > 0
            ? `${personalLibCount} pasta(s) cadastrada(s) no Acervo Pessoal.`
            : 'Indexação restrita às pastas explicitamente cadastradas em Configurações → Bancos de mídia.',
        ],
      },
      {
        id: 'google_flow',
        name: 'Google Flow (Expansão Criativa)',
        category: 'media_generation',
        authorized: ov.google_flow?.authorized ?? false,
        configured: ov.google_flow?.configured ?? true,
        requiresExplicitCostApproval: true,
        termsNote: 'Reutiliza projeto remoto e fila existente da produção; nunca cria projeto duplicado nem faz fallback pago silencioso.',
        limitations: ['Requer autorização financeira ativa na produção e FlowPilot conectado.'],
      },
      {
        id: 'comfyui_runpod',
        name: 'ComfyUI / RunPod (Expansão Criativa)',
        category: 'media_generation',
        authorized: ov.comfyui_runpod?.authorized ?? false,
        configured: ov.comfyui_runpod?.configured ?? Boolean(env.RUNPOD_API_KEY?.trim()),
        requiresExplicitCostApproval: true,
        termsNote: 'Preserva LTX-2.3 HQ-A/Original, 1 GPU por produção elegível, teto US$ 1,11/h e teardown automático.',
        limitations: ['Novos workflows exigem validação técnica de compatibilidade antes de uso em produção.'],
      },
    ]

    this.registry.setRuntimeInventory({ mcps, libraries, renderEngines, externalServices })
    const snapshot = this.registry.snapshot()
    this.cachedSnapshot = { at: now, snapshot }
    return snapshot
  }

  /**
   * Cria o provedor plugável de ferramentas MCP do Open Creative Engine para acoplamento
   * direto ao `AtlasMcpStdioServer` e ao `atlasCentralBroker` sem reconstruir o Editor.
   */
  createMcpExtension(extraTools?: CreativeMcpExtensionProvider[]): CreativeMcpExtensionProvider {
    const baseDescriptors: AtlasMcpToolDescriptor[] = [
      {
        name: 'creative_discover_capabilities',
        description:
          'Descobre dinamicamente ferramentas, MCPs, bibliotecas, motores de renderização, serviços externos e adaptadores disponíveis no Atlas Creative Toolkit.',
        readOnly: true,
        paidExternal: false,
        inputJsonSchema: {
          type: 'object',
          properties: {
            domain: { type: 'string' },
            capability: { type: 'string' },
            onlyAvailable: { type: 'boolean' },
            freeOnly: { type: 'boolean' },
          },
        },
      },
      {
        name: 'creative_validate_adapter',
        description:
          'Valida segurança, licenciamento, permissões e custo de uma proposta de adaptador/extensão antes do registro no Creative Toolkit.',
        readOnly: true,
        paidExternal: false,
        inputJsonSchema: {
          type: 'object',
          properties: {
            descriptor: { type: 'object' },
          },
          required: ['descriptor'],
        },
      },
    ]

    const extraList = extraTools ?? []

    return {
      listDescriptors: () => [
        ...baseDescriptors,
        ...extraList.flatMap((provider) => provider.listDescriptors()),
      ],
      canHandle: (toolName: string) =>
        baseDescriptors.some((d) => d.name === toolName) ||
        extraList.some((provider) => provider.canHandle(toolName)),
      execute: async (toolName, rawInput, authContext) => {
        const reqObj =
          rawInput && typeof rawInput === 'object' ? (rawInput as Record<string, unknown>) : {}
        const requestId =
          typeof reqObj.requestId === 'string' && reqObj.requestId.trim()
            ? reqObj.requestId.trim()
            : `creative-req-${Date.now()}`

        if (toolName === 'creative_discover_capabilities') {
          const snapshot = this.getSnapshot()
          const filtered = this.discover({
            domain: typeof reqObj.domain === 'string' ? (reqObj.domain as CreativeToolDiscoveryQuery['domain']) : undefined,
            capability: typeof reqObj.capability === 'string' ? reqObj.capability : undefined,
            onlyAvailable: reqObj.onlyAvailable === true,
            freeOnly: reqObj.freeOnly === true,
          })
          return {
            status: 'ok',
            requestId,
            data: {
              matchedTools: filtered,
              snapshot,
            },
          }
        }

        if (toolName === 'creative_validate_adapter') {
          const desc = reqObj.descriptor as CreativeToolDescriptor | undefined
          if (!desc || typeof desc !== 'object') {
            return {
              status: 'fatal_error',
              requestId,
              error: { code: 'INVALID_SCHEMA', message: 'Campo descriptor obrigatório.' },
            }
          }
          const check = validateCreativeAdapterSafety(desc)
          return {
            status: 'ok',
            requestId,
            data: check,
          }
        }

        for (const provider of extraList) {
          if (provider.canHandle(toolName)) {
            return provider.execute(toolName, rawInput, authContext)
          }
        }

        return {
          status: 'fatal_error',
          requestId,
          error: { code: 'UNKNOWN_TOOL', message: `Ferramenta criativa "${toolName}" não registrada.` },
        }
      },
    }
  }
}

export const defaultCreativeToolkitService = new CreativeToolkitService()

/** Auxiliar para resolver caminho raiz do workspace criativo de forma segura e isolada. */
export function resolveCreativeEngineDataDir(baseDir: string): string {
  const dir = path.resolve(baseDir, 'creative-engine')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}
