import type { EditorAsset, EditorWaveform } from '@shared/editor/types'
import { getAtlasApi } from '../api'

export const EDITOR_ASSET_DRAG_TYPE = 'application/x-atlas-editor-asset'
export const EDITOR_EFFECT_DRAG_TYPE = 'application/x-atlas-editor-effect'
export const EDITOR_TEXT_DRAG_TYPE = 'application/x-atlas-editor-text'
export const EDITOR_MOTION_PRESET_DRAG_TYPE = 'application/x-atlas-editor-motion-preset'

/**
 * Preview de vídeo prioriza o proxy faststart 720p (moov no início, keyframes a cada 0,5s)
 * para abertura instantânea e scrub fluido sem tela preta; vídeos com canal alpha ignoram
 * qualquer proxy `.mp4` legado (opaco) e reproduzem o WebM transparente diretamente.
 * A exportação final sempre usa `sourcePath`.
 */
export function assetPlaybackUrl(
  asset: EditorAsset | undefined,
  clipHasAlpha = false,
): string | null {
  if (!asset) return null
  if (asset.kind === 'video') {
    const isAlpha = Boolean(asset.hasAlpha || clipHasAlpha)
    const proxyIsOpaqueMp4 = Boolean(isAlpha && asset.proxyUrl && /\.mp4(?:[?#]|$)/i.test(asset.proxyUrl))
    return (!proxyIsOpaqueMp4 && asset.proxyUrl) || asset.url || null
  }
  if (asset.kind === 'image' && asset.url) {
    // Monitor de preview renderiza em até 1080p; evita decodificar 4K bruto no preview.
    // A exportação final no processo principal sempre lê `asset.sourcePath` original em resolução nativa.
    return assetThumbDisplayUrl(asset.url, 1080) ?? asset.url
  }
  return asset.url || asset.proxyUrl || null
}

/** URL alternativa (original) caso o proxy/miniatura de preview falhe na decodificação. */
export function assetFallbackPlaybackUrl(
  asset: EditorAsset | undefined,
  clipHasAlpha = false,
): string | null {
  if (!asset) return null
  if (asset.kind === 'video') {
    const primary = assetPlaybackUrl(asset, clipHasAlpha)
    if (primary && asset.url && asset.url !== primary) {
      return asset.url
    }
    return null
  }
  if (asset.kind === 'image' && asset.url) {
    const primary = assetPlaybackUrl(asset)
    return primary && primary !== asset.url ? asset.url : null
  }
  return null
}

/** Miniatura redimensionada via `atlas-media://...&w=` para não saturar o pool HTTP na abertura. */
export function assetThumbDisplayUrl(url: string | null | undefined, width = 360): string | null {
  if (!url) return null
  if (!url.startsWith('atlas-media://') || /[?&]w=\d+/i.test(url)) return url
  return `${url}${url.includes('?') ? '&' : '?'}w=${width}`
}

const MAX_WAVEFORM_CACHE = 50
const waveformCache = new Map<string, Promise<EditorWaveform | null>>()

export function loadWaveform(asset: EditorAsset): Promise<EditorWaveform | null> {
  if (!asset.waveformPath) return Promise.resolve(null)
  const key = `${asset.id}|${asset.waveformPath}`
  let pending = waveformCache.get(key)
  if (pending) {
    // Marca como usado recentemente (LRU)
    waveformCache.delete(key)
    waveformCache.set(key, pending)
    return pending
  }
  pending = getAtlasApi()
    .editor.waveform(asset.id)
    .then((result) => {
      if (!result && waveformCache.get(key) === pending) {
        waveformCache.delete(key)
      }
      return result
    })
    .catch(() => {
      if (waveformCache.get(key) === pending) waveformCache.delete(key)
      return null
    })
  waveformCache.set(key, pending)
  if (waveformCache.size > MAX_WAVEFORM_CACHE) {
    const oldest = waveformCache.keys().next().value
    if (oldest !== undefined) waveformCache.delete(oldest)
  }
  return pending
}

export function dirnameOf(filePath: string): string {
  const index = Math.max(filePath.lastIndexOf('\\'), filePath.lastIndexOf('/'))
  return index > 0 ? filePath.slice(0, index) : filePath
}

export function formatBytes(bytes: number): string {
  if (!(bytes > 0)) return '0 KB'
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}
