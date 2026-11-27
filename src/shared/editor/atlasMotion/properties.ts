import {
  ATLAS_MOTION_PRESET_FORMAT,
  ATLAS_MOTION_PRESET_VERSION,
  type AtlasMotionModelMeta,
  type AtlasMotionModelOptions,
  type AtlasMotionPresetFile,
  type AtlasMotionProperties,
  type AtlasMotionSavedPreset,
} from './types'

export const ATLAS_MOTION_DEFAULTS: AtlasMotionProperties = {
  title: 'Depois do Último Amém',
  detail: '01',
  artist: 'DANIEL DE JESUS',
  credit: 'OFFICIAL MUSIC VIDEO',
  titleColor: '#f5e9d6',
  artistColor: '#ffffff',
  creditColor: '#ddd5c8',
  accent: '#bc986b',
  font: '',
  scale: 1,
  x: 0,
  y: 0,
  opacity: 1,
  duration: 7,
  showGraphics: true,
  graphicsOpacity: 1,
  useBackdropMedia: true,
}

export const ATLAS_MOTION_LIMITS = {
  scale: { min: 0.25, max: 2.5 },
  x: { min: -960, max: 960 },
  y: { min: -1600, max: 1600 },
  opacity: { min: 0, max: 1 },
  duration: { min: 0.2, max: 120 },
  graphicsOpacity: { min: 0, max: 1 },
  titleMaxLength: 160,
  artistMaxLength: 120,
  creditMaxLength: 120,
  detailMaxLength: 12,
} as const

export const ATLAS_MOTION_FONTS: ReadonlyArray<{ id: string; label: string; value: string }> = [
  { id: 'model', label: 'Original do modelo', value: '' },
  { id: 'georgia', label: 'Georgia (Serif)', value: 'Georgia, serif' },
  { id: 'instrument', label: 'Instrument Serif', value: '"Instrument Serif", Georgia, serif' },
  { id: 'times', label: 'Times New Roman', value: 'Times New Roman, serif' },
  { id: 'palatino', label: 'Palatino Linotype', value: '"Palatino Linotype", Georgia, serif' },
  { id: 'inter', label: 'Inter (Sans)', value: 'Inter, "Segoe UI", Arial, sans-serif' },
  { id: 'arial', label: 'Arial', value: 'Arial, sans-serif' },
  { id: 'arial-black', label: 'Arial Black', value: '"Arial Black", Arial, sans-serif' },
  { id: 'impact', label: 'Impact (Condensada)', value: 'Impact, Arial Narrow, sans-serif' },
  { id: 'trebuchet', label: 'Trebuchet MS', value: '"Trebuchet MS", Arial, sans-serif' },
  { id: 'courier', label: 'Courier New (Mono)', value: 'Courier New, monospace' },
  { id: 'brush', label: 'Brush Script', value: 'Brush Script MT, Georgia, serif' },
]

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.min(max, Math.max(min, num))
}

function normalizeHexColor(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim()
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toLowerCase()
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const r = trimmed[1]
    const g = trimmed[2]
    const b = trimmed[3]
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase()
  }
  return fallback
}

function normalizeText(value: unknown, maxLength: number, fallback: string): string {
  if (typeof value !== 'string') return fallback
  return value.slice(0, maxLength)
}

export function defaultPropertiesForModel(
  modelOptions?: AtlasMotionModelOptions | null,
): AtlasMotionProperties {
  return normalizeMotionProperties(modelOptions ?? {}, ATLAS_MOTION_DEFAULTS)
}

export function normalizeMotionProperties(
  raw: unknown,
  base: AtlasMotionProperties = ATLAS_MOTION_DEFAULTS,
): AtlasMotionProperties {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const fontRaw = typeof src.font === 'string' ? src.font.trim().slice(0, 120) : base.font
  return {
    title: normalizeText(src.title, ATLAS_MOTION_LIMITS.titleMaxLength, base.title),
    artist: normalizeText(src.artist, ATLAS_MOTION_LIMITS.artistMaxLength, base.artist),
    credit: normalizeText(src.credit, ATLAS_MOTION_LIMITS.creditMaxLength, base.credit),
    detail: normalizeText(src.detail, ATLAS_MOTION_LIMITS.detailMaxLength, base.detail),
    titleColor: normalizeHexColor(src.titleColor, base.titleColor),
    artistColor: normalizeHexColor(src.artistColor, base.artistColor),
    creditColor: normalizeHexColor(src.creditColor, base.creditColor),
    accent: normalizeHexColor(src.accent, base.accent),
    font: fontRaw,
    scale: Math.round(clampNumber(src.scale, ATLAS_MOTION_LIMITS.scale.min, ATLAS_MOTION_LIMITS.scale.max, base.scale) * 1000) / 1000,
    x: Math.round(clampNumber(src.x, ATLAS_MOTION_LIMITS.x.min, ATLAS_MOTION_LIMITS.x.max, base.x)),
    y: Math.round(clampNumber(src.y, ATLAS_MOTION_LIMITS.y.min, ATLAS_MOTION_LIMITS.y.max, base.y)),
    opacity: Math.round(clampNumber(src.opacity, ATLAS_MOTION_LIMITS.opacity.min, ATLAS_MOTION_LIMITS.opacity.max, base.opacity) * 1000) / 1000,
    duration: Math.round(clampNumber(src.duration, ATLAS_MOTION_LIMITS.duration.min, ATLAS_MOTION_LIMITS.duration.max, base.duration) * 1000) / 1000,
    showGraphics: typeof src.showGraphics === 'boolean' ? src.showGraphics : base.showGraphics,
    graphicsOpacity: Math.round(
      clampNumber(
        src.graphicsOpacity,
        ATLAS_MOTION_LIMITS.graphicsOpacity.min,
        ATLAS_MOTION_LIMITS.graphicsOpacity.max,
        base.graphicsOpacity,
      ) * 1000,
    ) / 1000,
    useBackdropMedia:
      typeof src.useBackdropMedia === 'boolean' ? src.useBackdropMedia : base.useBackdropMedia,
  }
}

export function modelSupportsDetail(meta: Pick<AtlasMotionModelMeta, 'id' | 'options'> | null | undefined): boolean {
  if (!meta) return false
  return meta.id === 'V9N09' || typeof meta.options?.detail === 'string'
}

export function modelSupportsBackdropMedia(meta: Pick<AtlasMotionModelMeta, 'id'> | null | undefined): boolean {
  if (!meta) return false
  return meta.id === 'V725'
}

export function modelSupportsGraphics(meta: Pick<AtlasMotionModelMeta, 'id' | 'options'> | null | undefined): boolean {
  return Boolean(meta)
}

export function serializeMotionPresetJson(input: {
  templateId: string
  name?: string
  properties: AtlasMotionProperties
}): string {
  const payload: AtlasMotionPresetFile = {
    format: ATLAS_MOTION_PRESET_FORMAT,
    version: ATLAS_MOTION_PRESET_VERSION,
    ...(input.name?.trim() ? { name: input.name.trim() } : {}),
    templateId: input.templateId,
    properties: input.properties,
  }
  return JSON.stringify(payload, null, 2)
}

export function parseMotionPresetJson(
  jsonText: string,
  resolveModel: (id: string) => AtlasMotionModelMeta | undefined,
): { templateId: string; name?: string; properties: AtlasMotionProperties } {
  let parsed: unknown
  try {
    parsed = JSON.parse(jsonText)
  } catch {
    throw new Error('JSON de personalização inválido.')
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Formato de arquivo inválido.')
  }
  const obj = parsed as Record<string, unknown>
  if (obj.format !== ATLAS_MOTION_PRESET_FORMAT || ![3, 4, 5].includes(Number(obj.version))) {
    throw new Error('Versão ou formato do preset AtlasMotion não suportado.')
  }
  const templateId = typeof obj.templateId === 'string' ? obj.templateId.trim() : ''
  const model = resolveModel(templateId)
  if (!templateId || !model) {
    throw new Error(`Modelo "${templateId || 'desconhecido'}" não encontrado no catálogo.`)
  }
  if (!obj.properties || typeof obj.properties !== 'object') {
    throw new Error('Propriedades ausentes no preset.')
  }
  const base = defaultPropertiesForModel(model.options)
  const properties = normalizeMotionProperties(obj.properties, base)
  const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim().slice(0, 80) : undefined
  return { templateId, name, properties }
}

export function normalizeSavedPresets(
  raw: unknown,
  resolveModel: (id: string) => AtlasMotionModelMeta | undefined,
): AtlasMotionSavedPreset[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: AtlasMotionSavedPreset[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const id = typeof rec.id === 'string' ? rec.id.trim() : ''
    const templateId = typeof rec.templateId === 'string' ? rec.templateId.trim() : ''
    const model = resolveModel(templateId)
    if (!id || seen.has(id) || !model) continue
    seen.add(id)
    const name =
      typeof rec.name === 'string' && rec.name.trim()
        ? rec.name.trim().slice(0, 80)
        : `${model.name} (Personalizado)`
    const base = defaultPropertiesForModel(model.options)
    const properties = normalizeMotionProperties(rec.properties, base)
    const now = new Date().toISOString()
    out.push({
      id,
      name,
      templateId,
      properties,
      createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : now,
      updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : now,
    })
  }
  return out
}
