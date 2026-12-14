import type { ClaudeCliHelpFlags } from './claude'
import { formatEffortLabel } from './resolveRunConfig'
import type { AgentReasoningEffort } from './types'

export type AgentModality = 'text' | 'image' | 'audio' | 'video'

export type AgentMediaDelivery = 'workspace-files' | 'image-flag' | 'api-vision' | 'none'

export interface AgentCapabilities {
  supportsText: boolean
  supportsImages: boolean
  supportsAudio: boolean
  supportsVideo: boolean
  mediaDelivery: AgentMediaDelivery
  evidence: string[]
}

export interface CliCapabilityFlags {
  addDir: boolean
  imageFlag: boolean
}

export const TEXT_ONLY_CAPABILITIES: AgentCapabilities = {
  supportsText: true,
  supportsImages: false,
  supportsAudio: false,
  supportsVideo: false,
  mediaDelivery: 'none',
  evidence: ['Nenhuma evidência de mídia nativa no CLI ou no catálogo do modelo.'],
}

const MODALITY_ALIASES: Record<string, AgentModality> = {
  text: 'text',
  image: 'image',
  images: 'image',
  vision: 'image',
  audio: 'audio',
  sound: 'audio',
  video: 'video',
  videos: 'video',
}

export function parseCliCapabilityFlags(help: string): CliCapabilityFlags {
  const text = String(help || '')
  return {
    addDir: /--add-dir\b/i.test(text),
    imageFlag: /--image\b/i.test(text),
  }
}

export function parseInputModalities(value: unknown): AgentModality[] | null {
  const raw = collectModalityTokens(value)
  if (raw == null) return null
  const seen = new Set<AgentModality>()
  for (const token of raw) {
    const mapped = MODALITY_ALIASES[token]
    if (mapped) seen.add(mapped)
  }
  if (seen.size === 0) return null
  return [...seen]
}

function collectModalityTokens(value: unknown): string[] | null {
  if (value == null) return null
  if (typeof value === 'string') {
    const parts = value
      .split(/[,\s|/]+/)
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean)
    return parts.length > 0 ? parts : null
  }
  if (Array.isArray(value)) {
    const parts = value
      .map((item) => String(item ?? '').trim().toLowerCase())
      .filter(Boolean)
    return parts.length > 0 ? parts : null
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>
    for (const key of ['input_modalities', 'inputModalities', 'modalities', 'supported_modalities', 'supportedModalities']) {
      if (record[key] != null) return collectModalityTokens(record[key])
    }
  }
  return null
}

export function extractModelModalities(entry: Record<string, unknown>): AgentModality[] | null {
  return (
    parseInputModalities(entry.input_modalities) ??
    parseInputModalities(entry.inputModalities) ??
    parseInputModalities(entry.modalities) ??
    parseInputModalities(entry.supported_modalities) ??
    parseInputModalities(entry.supportedModalities) ??
    parseInputModalities(entry.supported_input_modalities)
  )
}

/**
 * Extrai flags reais do `claude --help` (MCP, esforço de raciocínio, aliases de modelo, modo bare,
 * limites de orçamento e streaming JSON) sem presumir capacidades ausentes.
 */
export function parseClaudeCliCapabilities(helpText: string): ClaudeCliHelpFlags {
  const text = String(helpText || '')
  const effortBlock = text.match(/--effort[\s\S]{0,260}?\(([^)]+)\)/i)?.[1] ?? ''
  const rawLevels = effortBlock
    .split(/[,\s|/]+/)
    .map((token) => token.trim().toLowerCase())
    .filter((token) => /^(minimal|low|medium|high|xhigh|max)$/.test(token))
  const seenEfforts = new Set<string>()
  const effortLevels: AgentReasoningEffort[] = []
  for (const level of rawLevels) {
    if (seenEfforts.has(level)) continue
    seenEfforts.add(level)
    effortLevels.push({ id: level, label: formatEffortLabel(level) })
  }

  const modelBlock = text.match(/--model[\s\S]{0,320}?\(e\.g\.([^)]+)\)/i)?.[1] ?? ''
  const modelAliases = [...modelBlock.matchAll(/['"]([a-z0-9._-]+)['"]/gi)]
    .map((m) => m[1]!.toLowerCase())
    .filter((v, idx, arr) => arr.indexOf(v) === idx)

  return {
    addDir: /--add-dir\b/i.test(text),
    mcpConfig: /--mcp-config\b/i.test(text),
    strictMcpConfig: /--strict-mcp-config\b/i.test(text),
    allowedTools: /--allowed-?tools\b/i.test(text),
    disallowedTools: /--disallowed-?tools\b/i.test(text),
    streamJson: /--output-format[\s\S]{0,180}stream-json/i.test(text) || /stream-json/i.test(text),
    includePartialMessages: /--include-partial-messages\b/i.test(text),
    jsonSchema: /--json-schema\b/i.test(text),
    bareMode: /--bare\b/i.test(text),
    maxBudgetUsd: /--max-budget-usd\b/i.test(text),
    effortLevels,
    modelAliases,
  }
}

/**
 * Capacidades reais, sem fingir visão de vídeo.
 *
 * Antigravity/agy: docs oficiais aceitam imagem e vídeo no prompt interativo;
 * no modo headless a entrega é `--add-dir` + caminho no prompt — não há `--video`.
 * Codex: `--image` é documentado; vídeo só conta se o catálogo listar a modalidade.
 * Claude: suporta texto e imagens (via Anthropic Messages API ou arquivos locais com `--add-dir` no CLI);
 * não presume ingestão nativa de vídeo MP4 ou áudio bruto — vídeos entram via frames, contact sheets e métricas.
 */
export function resolveAgentCapabilities(input: {
  provider: 'codex' | 'antigravity' | 'claude'
  modelId?: string | null
  modalities?: AgentModality[] | null
  cli?: CliCapabilityFlags
  claudeModality?: 'claude_cli' | 'anthropic_api' | 'none'
}): AgentCapabilities {
  const cli: CliCapabilityFlags = input.cli ?? { addDir: false, imageFlag: false }
  const evidence: string[] = []
  const modalities = input.modalities?.length ? [...new Set(input.modalities)] : null
  const has = (modality: AgentModality) => Boolean(modalities?.includes(modality))
  const known = modalities != null

  let supportsImages = false
  let supportsAudio = false
  let supportsVideo = false
  let mediaDelivery: AgentMediaDelivery = 'none'

  if (known) {
    supportsImages = has('image')
    supportsAudio = has('audio')
    supportsVideo = has('video')
    evidence.push(`Catálogo do modelo declara modalidades: ${modalities.join(', ')}.`)
  }

  if (cli.imageFlag) {
    mediaDelivery = 'image-flag'
    if (!known) supportsImages = true
    evidence.push('O CLI expõe a flag `--image` para anexar imagens.')
  }

  if (cli.addDir) {
    mediaDelivery = 'workspace-files'
    evidence.push('O CLI expõe `--add-dir`, então o agente pode ler arquivos locais do workspace.')
  }

  if (input.provider === 'antigravity') {
    if (cli.addDir && !known) {
      // Stack Gemini do Antigravity: mídia entra como arquivo no workspace, não como flag nativa.
      supportsImages = true
      supportsAudio = true
      supportsVideo = true
      evidence.push(
        'Antigravity documenta anexos de imagem (PNG/JPEG/WebP/…) e vídeo (MP4/MOV/WebM/AVI). No modo print, o arquivo é referenciado no prompt com `--add-dir`.',
      )
    } else if (!cli.addDir && !known) {
      evidence.push(
        'Help do `agy` não listou `--add-dir`; sem evidência de como entregar o arquivo de vídeo em modo headless.',
      )
    }
    if (known && !supportsVideo && cli.addDir) {
      evidence.push('O modelo atual não lista vídeo nas modalidades. Fallback: frames + áudio + transcrição.')
    }
  }

  if (input.provider === 'codex') {
    if (!known) {
      supportsVideo = false
      supportsAudio = false
      if (!cli.imageFlag) supportsImages = false
      evidence.push(
        'Codex CLI documenta `--image`. Não há evidência oficial de ingestão nativa de vídeo neste app; não assumir que o modelo “assiste” ao MP4.',
      )
    }
  }

  if (input.provider === 'claude') {
    if (!known) {
      supportsVideo = false
      supportsAudio = false
      if (input.claudeModality === 'anthropic_api') {
        supportsImages = true
        mediaDelivery = 'api-vision'
        evidence.push(
          'Anthropic Messages API suporta visão nativa de imagens (JPEG/PNG/WebP/GIF). Vídeos e áudio são entregues via frames, contact sheets e métricas locais do Atlas Editor MCP.',
        )
      } else if (cli.addDir) {
        supportsImages = true
        mediaDelivery = 'workspace-files'
        evidence.push(
          'Claude Code CLI com `--add-dir` inspeciona imagens e contact sheets locais autorizadas. Não presume ingestão nativa de vídeo MP4 ou WAV bruto.',
        )
      } else {
        supportsImages = false
        mediaDelivery = 'none'
        evidence.push(
          'Claude sem API ativa nem `--add-dir` detectado: operando em fallback textual com métricas estruturadas.',
        )
      }
    } else if (!supportsVideo) {
      evidence.push(
        'Claude não declara ingestão nativa de vídeo MP4; inspeção audiovisual usa frames, contact sheets e métricas locais do Atlas.',
      )
    }
  }

  if (!supportsImages && !supportsAudio && !supportsVideo && evidence.length === 0) {
    evidence.push('Nenhuma evidência de mídia nativa.')
  }

  return {
    supportsText: true,
    supportsImages,
    supportsAudio,
    supportsVideo,
    mediaDelivery,
    evidence,
  }
}

export function capabilitiesEqual(a: AgentCapabilities, b: AgentCapabilities): boolean {
  return (
    a.supportsText === b.supportsText &&
    a.supportsImages === b.supportsImages &&
    a.supportsAudio === b.supportsAudio &&
    a.supportsVideo === b.supportsVideo &&
    a.mediaDelivery === b.mediaDelivery
  )
}
