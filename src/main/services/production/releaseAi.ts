import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { getUserDataPath } from '../../paths'
import type { NeuralChatRuntimeDeps } from '../neural/NeuralChatService'
import { isNeuralEnabled } from '../neural/NeuralAccessPolicy'
import { resolveNeuralOwner } from '../neural/NeuralIdentity'
import { retrieveChatNeuralContext } from '../neural/NeuralRetrievalService'
import { prepareVisionImageBatch } from '../aiStudio/visionDerivativeHelper'
import type { FreeModelChatMessage, FreeModelUserContentPart } from '../aiModels/ModelServiceManager'
import { AI_PROVIDERS, type AiTaskId } from '../../../shared/aiModels/contracts'
import {
  isFreeAtlasAiProvider,
  type AtlasAiProviderId,
  type AtlasAiProviderOption,
} from '../../../shared/ai/providers'
import {
  getAtlasAiProvidersSnapshot,
  listAtlasAiProviders,
  providerSupportsNativeWebSearch,
  readDefaultAtlasAiProvider,
} from './atlasAiCatalog'
import type { ReleaseResearchExample } from '../../../shared/releasePackage'

export { getAtlasAiProvidersSnapshot, listAtlasAiProviders, providerSupportsNativeWebSearch }

const TIMEOUT_MS = 8 * 60_000
const FREE_MODEL_TIMEOUT_MS = 90_000
const MAX_FREE_VISION_IMAGES = 10
const MAX_SINGLE_FREE_IMAGE_BYTES = 750_000

/** Memórias revisadas do usuário. Neural desligado significa apenas gerar sem elas. */
export async function neuralReleaseMemories(projectId: string, userText: string): Promise<{ block: string; count: number }> {
  try {
    const owner = await resolveNeuralOwner()
    const found = owner && isNeuralEnabled(owner) ? retrieveChatNeuralContext(owner, { scope: 'project', targetId: projectId, userText }) : null
    return { block: found?.block ?? '', count: found?.selected.length ?? 0 }
  } catch { return { block: '', count: 0 } }
}

export function parseReleaseJson(raw: string | Record<string, unknown>): Record<string, unknown> {
  if (typeof raw !== 'string') return raw
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
  const start = cleaned.indexOf('{'), end = cleaned.lastIndexOf('}')
  try {
    const value: unknown = JSON.parse(cleaned.slice(start, end + 1))
    if (start >= 0 && value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  } catch { /* mensagem única abaixo */ }
  throw new Error('A IA respondeu fora do formato esperado. Tente novamente.')
}

const NO_AI = 'Conecte uma IA (Codex, Claude, Antigravity ou Modelos gratuitos) em Configurações.'
function resolveReleaseAiProvider(
  deps: NeuralChatRuntimeDeps,
  options: { provider?: AtlasAiProviderId | null; webSearch?: boolean; hasImages?: boolean } = {},
): AtlasAiProviderOption {
  const all = listAtlasAiProviders(deps)
  const ready = all.filter((p) => p.ready)
  if (options.provider) {
    const chosen = all.find((p) => p.id === options.provider)
    if (!chosen?.ready) {
      throw new Error(`${chosen?.label ?? options.provider} não está disponível agora (${chosen?.detail || 'desconectado'}). Conecte em Configurações ou escolha outra IA.`)
    }
    if (options.webSearch && !chosen.supportsNativeWebSearch) {
      throw new Error(`${chosen.label} não suporta pesquisa nativa na web. Escolha o Codex ou o Claude (CLI).`)
    }
    return chosen
  }

  const configuredDefault = readDefaultAtlasAiProvider()
  if (configuredDefault) {
    const def = all.find((p) => p.id === configuredDefault)
    if (def?.ready && (!options.webSearch || def.supportsNativeWebSearch)) {
      return def
    }
  }

  if (options.webSearch) {
    const webProvider = ready.find((p) => p.supportsNativeWebSearch)
    if (!webProvider) throw new Error('Conecte o Codex ou o Claude (CLI) em Configurações para pesquisar na web.')
    return webProvider
  }

  const provider = (options.hasImages ? ready.find((p) => p.supportsVision) : null) ?? ready[0]
  if (!provider) throw new Error(NO_AI)
  return provider
}

/** Para antes de gastar qualquer coisa quando não há IA para responder. */
export function assertReleaseAiReady(deps: NeuralChatRuntimeDeps, provider?: AtlasAiProviderId | null): void {
  resolveReleaseAiProvider(deps, { provider })
}

function encodeImageDataUrl(filePath: string): string | null {
  try {
    const stat = fs.statSync(filePath)
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_SINGLE_FREE_IMAGE_BYTES) return null
    const ext = path.extname(filePath).toLowerCase()
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg'
    return `data:${mime};base64,${fs.readFileSync(filePath).toString('base64')}`
  } catch {
    return null
  }
}

function inferFreeTaskId(name: string): Exclude<AiTaskId, 'provider.test'> {
  if (name.startsWith('release-') || name.startsWith('thumb-')) return 'atlas.release'
  if (name.startsWith('short') || name.startsWith('widescreen-')) return 'atlas.shorts'
  if (name.startsWith('compilation-')) return 'atlas.compilations'
  if (name.startsWith('preview-')) return 'atlas.preview'
  if (name.startsWith('neural-')) return 'atlas.neural'
  if (name.startsWith('live-')) return 'atlas.live_director'
  if (name.startsWith('music-')) return 'atlas.music'
  if (name.startsWith('title-') || name.startsWith('quick-prompt-')) return 'atlas.tools'
  return 'atlas.operation'
}

async function runWithFreeModel(
  deps: NeuralChatRuntimeDeps,
  providerId: Exclude<AtlasAiProviderId, 'codex' | 'claude' | 'antigravity'>,
  request: { name: string; schema: object; prompt: string; images: string[]; taskId?: Exclude<AiTaskId, 'provider.test'> },
): Promise<{ data: Record<string, unknown>; provider: string; modelUsed?: string | null; imagesAttachedCount?: number }> {
  const hub = deps.aiModelsHub
  if (!hub) {
    throw new Error('Modelos gratuitos não estão disponíveis nesta sessão. Escolha outra IA.')
  }
  const schemaText = JSON.stringify(request.schema)
  const promptText = `${request.prompt}\n\nFORMATO DA RESPOSTA: devolva APENAS um único objeto JSON válido seguindo exatamente este schema, sem markdown e sem texto fora do JSON:\n${schemaText}`

  const encodedImages = request.images
    .slice(0, MAX_FREE_VISION_IMAGES)
    .map(encodeImageDataUrl)
    .filter((url): url is string => Boolean(url))

  const userContent: string | FreeModelUserContentPart[] = encodedImages.length
    ? [
        { type: 'text', text: promptText },
        ...encodedImages.map((url): FreeModelUserContentPart => ({ type: 'image_url', image_url: { url } })),
      ]
    : promptText

  const systemMessage: FreeModelChatMessage = {
    role: 'system',
    content: 'Você é um assistente do Atlas Studio. Responda exclusivamente com um único objeto JSON válido conforme o schema solicitado, sem blocos de código markdown nem texto extra.',
  }
  const messages: FreeModelChatMessage[] = [
    systemMessage,
    { role: 'user', content: userContent },
  ]
  const taskId = request.taskId ?? inferFreeTaskId(request.name)

  const first = await hub.completeChatWithFailover({
    preferredProvider: providerId,
    taskId,
    dataClass: 'internal',
    messages,
    maxTokens: 4096,
    temperature: 0.3,
    timeoutMs: FREE_MODEL_TIMEOUT_MS,
  })
  if (!first.ok || !first.content?.trim()) {
    throw new Error(first.message || 'O modelo gratuito não conseguiu responder agora. Escolha outra IA ou tente novamente.')
  }
  const usedLabel = `${AI_PROVIDERS[first.providerUsed].name} (Grátis)`
  try {
    return {
      data: parseReleaseJson(first.content),
      provider: usedLabel,
      modelUsed: first.modelUsed ?? null,
      imagesAttachedCount: encodedImages.length,
    }
  } catch {
    // 1 tentativa cirúrgica de correção de JSON no mesmo provedor antes de falhar.
    const repair = await hub.completeChatWithFailover({
      preferredProvider: first.providerUsed,
      taskId,
      dataClass: 'internal',
      messages: [
        systemMessage,
        {
          role: 'user',
          content: `Corrija e devolva SOMENTE o objeto JSON válido conforme o schema abaixo (sem explicações nem crases).\n\nSCHEMA:\n${schemaText}\n\nRESPOSTA ANTERIOR:\n${first.content.slice(0, 12_000)}`,
        },
      ],
      maxTokens: 4096,
      temperature: 0.1,
      timeoutMs: FREE_MODEL_TIMEOUT_MS,
    })
    if (repair.ok && repair.content?.trim()) {
      return {
        data: parseReleaseJson(repair.content),
        provider: `${AI_PROVIDERS[repair.providerUsed].name} (Grátis)`,
        modelUsed: repair.modelUsed ?? first.modelUsed ?? null,
        imagesAttachedCount: encodedImages.length,
      }
    }
    throw new Error(`${usedLabel} respondeu fora do formato JSON esperado. Tente novamente ou troque de IA.`)
  }
}

/**
 * Motor unificado de chamadas estruturadas do Atlas Studio (somente leitura, sem ferramentas do Atlas).
 * Suporta Codex, Claude, Antigravity e todos os Modelos gratuitos (incluindo rodízio automático).
 */
export async function runReleaseAi(
  deps: NeuralChatRuntimeDeps,
  request: {
    name: string
    schema: object
    prompt: string
    images?: string[]
    webSearch?: boolean
    provider?: AtlasAiProviderId | null
    taskId?: Exclude<AiTaskId, 'provider.test'>
  },
): Promise<{ data: Record<string, unknown>; provider: string; modelUsed?: string | null; imagesAttachedCount?: number }> {
  const provider = resolveReleaseAiProvider(deps, {
    provider: request.provider,
    webSearch: request.webSearch,
    hasImages: Boolean(request.images?.length),
  })
  const images = request.images?.length
    ? (await prepareVisionImageBatch(request.images, { cacheDir: path.join(getUserDataPath(), 'release-packages', 'vision-cache'), maxLongEdgePx: 960, qscale: 4 })).map(i => i.visionPath)
    : []

  if (isFreeAtlasAiProvider(provider.id)) {
    return runWithFreeModel(deps, provider.id, {
      name: request.name,
      schema: request.schema,
      prompt: request.prompt,
      images,
      taskId: request.taskId,
    })
  }

  const dirs = [...new Set(images.map(i => path.dirname(i)))]
  const listed = images.length ? `${request.prompt}\n\nAbra e examine estas imagens antes de responder:\n${images.map(i => '- ' + i).join('\n')}` : request.prompt
  const json = `\n\nFORMATO DA RESPOSTA: um único objeto JSON válido neste schema, sem texto fora dele:\n${JSON.stringify(request.schema)}`

  if (provider.id === 'codex') {
    // Pasta vazia: a IA não enxerga o código nem os projetos.
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-release-ai-'))
    try {
      const raw = await deps.codexService!.runChatPrompt(request.prompt + json, AbortSignal.timeout(TIMEOUT_MS), dirs.length ? dirs : undefined, {
        sandboxMode: 'read-only', ignoreUserConfig: true, cwd, outputSchema: request.schema,
        ...(images.length ? { imagePaths: images } : {}), ...(request.webSearch ? { webSearch: true } : {}),
      })
      return { data: parseReleaseJson(raw), provider: provider.label }
    } finally { fs.rmSync(cwd, { recursive: true, force: true }) }
  }
  if (provider.id === 'claude') {
    const allowedTools = [...(images.length ? ['Read'] : []), ...(request.webSearch ? ['WebSearch', 'WebFetch'] : [])]
    const result = await deps.claudeService!.runAuthorizedPrompt({
      prompt: listed + json, explicitUserAuthorization: true, timeoutMs: TIMEOUT_MS,
      ...(dirs.length ? { addDirs: dirs } : {}), ...(allowedTools.length ? { allowedTools } : {}),
      disallowedTools: ['Bash', 'Edit', 'Write', 'NotebookEdit', ...(request.webSearch ? [] : ['WebSearch', 'WebFetch'])],
    })
    return { data: parseReleaseJson((result.structuredOutput as Record<string, unknown> | null | undefined) ?? result.text), provider: provider.label }
  }
  const data = await deps.antigravityService!.runAiStudioStructuredStep({
    schemaFile: request.name + '-schema.json', schema: request.schema, prompt: listed, ...(dirs.length ? { allowedImageDirs: dirs } : {}),
    invalidMessage: 'A IA respondeu fora do formato esperado. Tente novamente.', timeoutMs: TIMEOUT_MS, enforceTimeout: true,
  })
  return { data, provider: provider.label }
}

/** Confere cada vídeo ou Short na consulta pública do YouTube e usa o título real; o que não existe é descartado. */
export async function verifyYoutubeExamples(
  candidates: ReadonlyArray<{ id: string; why: string; kind?: 'video' | 'short' }>,
  fetchImpl: typeof fetch = fetch,
): Promise<ReleaseResearchExample[]> {
  const checked = await Promise.all(candidates.map(async ({ id, why, kind }) => {
    const primaryUrl = kind === 'short' ? 'https://www.youtube.com/shorts/' + id : 'https://www.youtube.com/watch?v=' + id
    const fallbackUrl = kind === 'short' ? 'https://www.youtube.com/watch?v=' + id : null
    const fetchOembed = async (targetUrl: string) => {
      const response = await fetchImpl('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(targetUrl), { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(8000) })
      if (!response.ok) return null
      const info = await response.json() as { title?: unknown; author_name?: unknown }
      const line = (value: unknown, max: number) => typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : ''
      const title = line(info.title, 160)
      return title ? { title, channel: line(info.author_name, 100), url: primaryUrl, why } : null
    }
    try {
      const found = await fetchOembed(primaryUrl)
      if (found) return found
      return fallbackUrl ? await fetchOembed(fallbackUrl) : null
    } catch { return null }
  }))
  return checked.filter((e): e is ReleaseResearchExample => e !== null)
}
