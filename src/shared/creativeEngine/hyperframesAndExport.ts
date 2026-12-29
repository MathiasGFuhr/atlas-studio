/**
 * Fase 6 — Integração HyperFrames (Apache-2.0, zero Remotion), Color Grade Paramétrico FFmpeg/CSS,
 * Serializador Nativo OpenTimelineIO (.otio) e Matriz de Bibliotecas Validadas.
 */

import type { EditorHyperFramesSlotContract } from '../editor/progressiveEdit'
import { clipDuration, isEffectClip, isPlaceholderClip, isTextClip } from '../editor/timelineOps'
import type { EditorAsset, EditorClipColorGrade, EditorTimeline } from '../editor/types'
import type { CreativeCodeLabRecipe } from './creativeCodeLab'

export interface ValidatedLibraryDecision {
  id: string
  name: string
  url: string
  license: string
  windowsElectronCompat: 'excellent' | 'good' | 'heavy_optional' | 'incompatible'
  decision: 'adopted' | 'native_ts_adapted' | 'optional_host_adapter' | 'rejected'
  rationale: string
}

export const VALIDATED_CREATIVE_LIBRARIES_MATRIX: ValidatedLibraryDecision[] = [
  {
    id: 'hyperframes',
    name: 'HyperFrames',
    url: 'https://github.com/heygen-com/hyperframes',
    license: 'Apache-2.0',
    windowsElectronCompat: 'excellent',
    decision: 'adopted',
    rationale: 'DSL declarativa HTML/CSS/SVG/data-composition-variables + clock determinístico + WebM VP9 alpha sem Remotion e sem embutir Puppeteer/sharp.',
  },
  {
    id: 'gsap',
    name: 'GSAP',
    url: 'https://gsap.com/',
    license: 'GSAP Standard No-Charge License',
    windowsElectronCompat: 'excellent',
    decision: 'adopted',
    rationale: 'Já instalado no Atlas (3.15.1); timelines determinísticas para tipografia cinética e motion graphics.',
  },
  {
    id: 'ffmpeg',
    name: 'FFmpeg 6.1.1 Essentials (ffmpeg-static)',
    url: 'https://ffmpeg.org/',
    license: 'GPLv3 (external child process)',
    windowsElectronCompat: 'excellent',
    decision: 'adopted',
    rationale: 'Motor principal de renderização, composição alpha (-c:v libvpx-vp9), cor paramétrica e Media Intelligence sem ffprobe.',
  },
  {
    id: 'opentimelineio',
    name: 'OpenTimelineIO (.otio Schema)',
    url: 'https://opentimelineio.readthedocs.io/',
    license: 'Apache-2.0',
    windowsElectronCompat: 'excellent',
    decision: 'native_ts_adapted',
    rationale: 'Serializador .otio implementado nativamente em TypeScript (zero dependência C++/Python) para intercâmbio editável.',
  },
  {
    id: 'threejs',
    name: 'Three.js',
    url: 'https://threejs.org/',
    license: 'MIT',
    windowsElectronCompat: 'good',
    decision: 'optional_host_adapter',
    rationale: 'Permissiva e compatível via WebGL em Electron; carregada sob demanda apenas quando composições 3D complexas justificarem o bundle.',
  },
  {
    id: 'blender',
    name: 'Blender CLI',
    url: 'https://www.blender.org/',
    license: 'GPLv3 (external child process)',
    windowsElectronCompat: 'heavy_optional',
    decision: 'optional_host_adapter',
    rationale: 'Descoberto dinamicamente se instalado pelo usuário no PATH; jamais exigido no instalador padrão.',
  },
  {
    id: 'opencv-pyscenedetect-moviepy',
    name: 'OpenCV / PySceneDetect / MoviePy',
    url: 'https://opencv.org/',
    license: 'Apache-2.0 / BSD-3 / MIT',
    windowsElectronCompat: 'heavy_optional',
    decision: 'optional_host_adapter',
    rationale: 'Evita >250 MB de DLLs Python/C++ no instalador; 95%+ já entregue nativamente via FFmpeg (scdet, blurdetect, signalstats, vidstabdetect).',
  },
  {
    id: 'essentia',
    name: 'Essentia',
    url: 'https://essentia.upf.edu/',
    license: 'GNU AGPLv3',
    windowsElectronCompat: 'incompatible',
    decision: 'rejected',
    rationale: 'Licença AGPLv3 incompatível com distribuição comercial do Atlas; motor acousticEngine.ts cobre análise musical localmente.',
  },
  {
    id: 'remotion',
    name: 'Remotion',
    url: 'https://www.remotion.dev/',
    license: 'Remotion License (Free for individuals & teams <=3)',
    windowsElectronCompat: 'good',
    decision: 'adopted',
    rationale: 'Instalado em ambiente Node isolado (envs/remotion) para edição programável de vídeos em React/TSX pelo Diretor IA do Editor.',
  },
]

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}

/**
 * Compila `EditorClipColorGrade` paramétrico em cadeia real de filtros FFmpeg 6.1.1
 * (`exposure`, `eq`, `colortemperature`, `colorbalance`).
 */
export function buildParametricColorGradeFfmpegFilters(
  grade: EditorClipColorGrade | null | undefined,
): string[] {
  if (!grade) return []
  const filters: string[] = []

  if (typeof grade.exposure === 'number' && Number.isFinite(grade.exposure) && Math.abs(grade.exposure) > 0.005) {
    filters.push(`exposure=exposure=${clamp(grade.exposure, -1.5, 1.5).toFixed(3)}`)
  }

  const eqParts: string[] = []
  if (typeof grade.contrast === 'number' && Number.isFinite(grade.contrast) && Math.abs(grade.contrast - 1) > 0.005) {
    eqParts.push(`contrast=${clamp(grade.contrast, 0.5, 1.8).toFixed(3)}`)
  }
  if (typeof grade.saturation === 'number' && Number.isFinite(grade.saturation) && Math.abs(grade.saturation - 1) > 0.005) {
    eqParts.push(`saturation=${clamp(grade.saturation, 0, 2.2).toFixed(3)}`)
  }
  if (typeof grade.brightness === 'number' && Number.isFinite(grade.brightness) && Math.abs(grade.brightness) > 0.005) {
    eqParts.push(`brightness=${clamp(grade.brightness, -0.4, 0.4).toFixed(3)}`)
  }
  if (typeof grade.gamma === 'number' && Number.isFinite(grade.gamma) && Math.abs(grade.gamma - 1) > 0.005) {
    eqParts.push(`gamma=${clamp(grade.gamma, 0.5, 1.8).toFixed(3)}`)
  }
  if (eqParts.length > 0) {
    filters.push(`eq=${eqParts.join(':')}`)
  }

  if (
    typeof grade.temperature === 'number' &&
    Number.isFinite(grade.temperature) &&
    Math.abs(grade.temperature - 6500) >= 80
  ) {
    filters.push(`colortemperature=temperature=${Math.round(clamp(grade.temperature, 3200, 9500))}`)
  }

  const cbParts: string[] = []
  if (grade.shadows) {
    if (Math.abs(grade.shadows.r) > 0.005) cbParts.push(`rs=${clamp(grade.shadows.r, -0.3, 0.3).toFixed(3)}`)
    if (Math.abs(grade.shadows.g) > 0.005) cbParts.push(`gs=${clamp(grade.shadows.g, -0.3, 0.3).toFixed(3)}`)
    if (Math.abs(grade.shadows.b) > 0.005) cbParts.push(`bs=${clamp(grade.shadows.b, -0.3, 0.3).toFixed(3)}`)
  }
  if (grade.highlights) {
    if (Math.abs(grade.highlights.r) > 0.005) cbParts.push(`rh=${clamp(grade.highlights.r, -0.3, 0.3).toFixed(3)}`)
    if (Math.abs(grade.highlights.g) > 0.005) cbParts.push(`gh=${clamp(grade.highlights.g, -0.3, 0.3).toFixed(3)}`)
    if (Math.abs(grade.highlights.b) > 0.005) cbParts.push(`bh=${clamp(grade.highlights.b, -0.3, 0.3).toFixed(3)}`)
  }
  if (cbParts.length > 0) {
    filters.push(`colorbalance=${cbParts.join(':')}`)
  }

  return filters
}

/** Aproximação CSS leve para preview em tempo real do `EditorClipColorGrade`. */
export function buildParametricColorGradeCssFilter(
  grade: EditorClipColorGrade | null | undefined,
): string {
  if (!grade) return ''
  const parts: string[] = []
  const brightness =
    1 + (grade.brightness ?? 0) + (grade.exposure ? grade.exposure * 0.28 : 0)
  if (Math.abs(brightness - 1) > 0.01) {
    parts.push(`brightness(${clamp(brightness, 0.4, 2).toFixed(3)})`)
  }
  if (typeof grade.contrast === 'number' && Math.abs(grade.contrast - 1) > 0.01) {
    parts.push(`contrast(${clamp(grade.contrast, 0.5, 1.8).toFixed(3)})`)
  }
  if (typeof grade.saturation === 'number' && Math.abs(grade.saturation - 1) > 0.01) {
    parts.push(`saturate(${clamp(grade.saturation, 0, 2.2).toFixed(3)})`)
  }
  if (typeof grade.temperature === 'number' && Math.abs(grade.temperature - 6500) >= 150) {
    if (grade.temperature < 6500) {
      const warmth = clamp((6500 - grade.temperature) / 3300, 0, 0.35)
      parts.push(`sepia(${warmth.toFixed(3)})`)
    } else {
      const coolDeg = clamp(((grade.temperature - 6500) / 3000) * 14, 0, 14)
      parts.push(`hue-rotate(${coolDeg.toFixed(1)}deg)`)
    }
  }
  return parts.join(' ')
}

/**
 * Converte um contrato declarativo `EditorHyperFramesSlotContract` em receita executável
 * no Creative Code Lab / HyperFrames Sandbox preservando canal alpha VP9 e parâmetros editáveis.
 */
export function compileHyperFramesSlotToRecipe(
  slot: EditorHyperFramesSlotContract,
  opts: { width?: number; height?: number; fps?: number; accentColor?: string; backgroundColor?: string } = {},
): CreativeCodeLabRecipe {
  const durationSec = Math.max(0.8, Math.min(18, Number((slot.endSec - slot.startSec).toFixed(3))))
  const kindMap: Record<EditorHyperFramesSlotContract['kind'], CreativeCodeLabRecipe['kind']> = {
    cinematic_title: 'cinematic_opening',
    artist_identification: 'kinetic_typography',
    animated_captions: 'kinetic_typography',
    lower_third: 'narrative_overlay',
    bumper_vignette: 'authorial_transition',
    motion_graphics: 'audio_reactive_graphics',
    custom_outro: 'custom_outro',
  }
  const requiresAlpha = slot.kind !== 'custom_outro'
  return {
    recipeId: `hf_${slot.slotId.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
    name: slot.title || slot.slotId,
    kind: kindMap[slot.kind] ?? 'cinematic_opening',
    artisticIntent: `Composição HyperFrames (${slot.kind}) no perfil ${slot.styleProfile}.`,
    durationSec,
    width: opts.width ?? 1280,
    height: opts.height ?? 720,
    fps: opts.fps ?? 24,
    requiresAlpha,
    parameters: {
      slotId: slot.slotId,
      slotKind: slot.kind,
      title: slot.title,
      subtitle: slot.subtitle || slot.artistName,
      artistName: slot.artistName,
      styleProfile: slot.styleProfile,
      accentColor: opts.accentColor ?? '#D8B46E',
      backgroundColor: opts.backgroundColor ?? '#0D1218',
    },
    autoApplyToFutureProductions: false,
  }
}

/**
 * Serializa uma `EditorTimeline` nativa do Atlas para o formato aberto OpenTimelineIO (`.otio` v0.16),
 * preservando trilhas, clipes, offsets, color grading, proveniência e marcadores musicais.
 */
export function exportEditorTimelineToOtio(input: {
  projectName: string
  timeline: EditorTimeline
  assets: readonly EditorAsset[]
}): Record<string, unknown> {
  const fps = input.timeline.fps || 30
  const assetById = new Map(input.assets.map((a) => [a.id, a]))

  const otioTracks = input.timeline.tracks
    .filter((t) => t.kind === 'video' || t.kind === 'audio')
    .map((track) => {
      const clips = input.timeline.clips
        .filter((c) => c.trackId === track.id && !isEffectClip(c) && !isTextClip(c) && !isPlaceholderClip(c))
        .sort((a, b) => a.start - b.start)

      const children: Array<Record<string, unknown>> = []
      let cursor = 0

      for (const clip of clips) {
        if (clip.start > cursor + 0.02) {
          const gapDur = Number((clip.start - cursor).toFixed(3))
          children.push({
            OTIO_SCHEMA: 'Gap.1',
            name: '',
            source_range: {
              OTIO_SCHEMA: 'TimeRange.1',
              start_time: { OTIO_SCHEMA: 'RationalTime.1', value: 0, rate: fps },
              duration: { OTIO_SCHEMA: 'RationalTime.1', value: Math.round(gapDur * fps), rate: fps },
            },
          })
        }

        const asset = assetById.get(clip.assetId)
        const dur = clipDuration(clip)
        children.push({
          OTIO_SCHEMA: 'Clip.1',
          name: asset?.name ?? clip.aiSlot?.sceneId ?? clip.id,
          media_reference: {
            OTIO_SCHEMA: 'ExternalReference.1',
            target_url: asset?.sourcePath ?? clip.assetId,
          },
          source_range: {
            OTIO_SCHEMA: 'TimeRange.1',
            start_time: { OTIO_SCHEMA: 'RationalTime.1', value: Math.round(clip.inPoint * fps), rate: fps },
            duration: { OTIO_SCHEMA: 'RationalTime.1', value: Math.round(dur * fps), rate: fps },
          },
          effects: [
            ...clip.effects.map((e) => ({
              OTIO_SCHEMA: 'Effect.1',
              name: e.id,
              effect_name: e.id,
              metadata: { intensity: e.intensity },
            })),
            ...(clip.colorGrade
              ? [
                  {
                    OTIO_SCHEMA: 'Effect.1',
                    name: clip.colorGrade.lookName ?? 'ParametricColorGrade',
                    effect_name: 'atlas.parametric_color_grade',
                    metadata: clip.colorGrade,
                  },
                ]
              : []),
          ],
          metadata: {
            atlasClipId: clip.id,
            locked: Boolean(clip.locked),
            scale: clip.scale,
            creativeMeta: clip.creativeMeta ?? null,
          },
        })
        cursor = Math.max(cursor, clip.start + dur)
      }

      return {
        OTIO_SCHEMA: 'Track.1',
        name: track.name,
        kind: track.kind === 'audio' ? 'Audio' : 'Video',
        children,
        metadata: { atlasTrackId: track.id, locked: track.locked, muted: track.muted },
      }
    })

  const markers = (input.timeline.musicalCuts ?? []).map((cut) => ({
    OTIO_SCHEMA: 'Marker.1',
    name: cut.label,
    color: cut.kind === 'section' ? 'GOLD' : cut.kind === 'vocal_entry' ? 'GREEN' : 'CYAN',
    marked_range: {
      OTIO_SCHEMA: 'TimeRange.1',
      start_time: { OTIO_SCHEMA: 'RationalTime.1', value: Math.round(cut.timeSec * fps), rate: fps },
      duration: { OTIO_SCHEMA: 'RationalTime.1', value: 1, rate: fps },
    },
    metadata: { kind: cut.kind },
  }))

  return {
    OTIO_SCHEMA: 'Timeline.1',
    name: input.projectName,
    global_start_time: { OTIO_SCHEMA: 'RationalTime.1', value: 0, rate: fps },
    tracks: {
      OTIO_SCHEMA: 'Stack.1',
      name: 'tracks',
      children: otioTracks,
      markers,
    },
    metadata: {
      generator: 'Atlas Studio Open Creative Engine',
      aspect: input.timeline.aspect,
      fps,
    },
  }
}
