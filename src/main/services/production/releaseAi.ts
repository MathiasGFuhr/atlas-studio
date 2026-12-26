import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { getUserDataPath } from '../../paths'
import { listNeuralChatProviders, type NeuralChatRuntimeDeps } from '../neural/NeuralChatService'
import { isNeuralEnabled } from '../neural/NeuralAccessPolicy'
import { resolveNeuralOwner } from '../neural/NeuralIdentity'
import { retrieveChatNeuralContext } from '../neural/NeuralRetrievalService'
import { ownerStationGate } from '../security/ownerStationGate'
import { prepareVisionImageBatch } from '../aiStudio/visionDerivativeHelper'
import type { ReleaseResearchExample } from '../../../shared/releasePackage'

const TIMEOUT_MS = 8 * 60_000

/** Memórias revisadas do dono. Neural desligado ou sem permissão significa apenas gerar sem elas. */
export async function neuralReleaseMemories(projectId: string, userText: string): Promise<{ block: string; count: number }> {
  try {
    await ownerStationGate.assertAllowed()
    const owner = await resolveNeuralOwner()
    const found = owner && isNeuralEnabled(owner) ? retrieveChatNeuralContext(owner, { scope: 'project', targetId: projectId, userText }) : null
    return { block: found?.block ?? '', count: found?.selected.length ?? 0 }
  } catch { return { block: '', count: 0 } }
}

export function parseReleaseJson(raw: string | Record<string, unknown>): Record<string, unknown> {
  if (typeof raw !== 'string') return raw
  const start = raw.indexOf('{'), end = raw.lastIndexOf('}')
  try {
    const value: unknown = JSON.parse(raw.slice(start, end + 1))
    if (start >= 0 && value && typeof value === 'object') return value as Record<string, unknown>
  } catch { /* mensagem única abaixo */ }
  throw new Error('A IA respondeu fora do formato esperado. Tente novamente.')
}

const NO_AI = 'Conecte uma IA (Codex, Claude ou Antigravity) em Configurações.'
/** Para antes de gastar qualquer coisa quando não há IA para responder. */
export function assertReleaseAiReady(deps: NeuralChatRuntimeDeps): void {
  if (!listNeuralChatProviders(deps).some(p => p.ready)) throw new Error(NO_AI)
}

/** Mesmos provedores conectados do Chat Neural, somente leitura e sem ferramentas do Atlas. */
export async function runReleaseAi(deps: NeuralChatRuntimeDeps, request: { name: string; schema: object; prompt: string; images?: string[]; webSearch?: boolean }): Promise<{ data: Record<string, unknown>; provider: string }> {
  const ready = listNeuralChatProviders(deps).filter(p => p.ready)
  // A pesquisa só existe no Codex e no Claude pelo CLI.
  const provider = request.webSearch ? ready.find(p => p.id === 'codex' || (p.id === 'claude' && deps.claudeService?.getStatus().activeModality === 'claude_cli')) : ready[0]
  if (!provider) throw new Error(request.webSearch ? 'Conecte o Codex ou o Claude (CLI) em Configurações para pesquisar títulos no YouTube.' : NO_AI)
  const images = request.images?.length
    ? (await prepareVisionImageBatch(request.images, { cacheDir: path.join(getUserDataPath(), 'release-packages', 'vision-cache'), maxLongEdgePx: 960, qscale: 4 })).map(i => i.visionPath)
    : []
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

/** Confere cada vídeo na consulta pública do YouTube e usa o título real; o que não existe é descartado. */
export async function verifyYoutubeExamples(candidates: ReadonlyArray<{ id: string; why: string }>, fetchImpl: typeof fetch = fetch): Promise<ReleaseResearchExample[]> {
  const checked = await Promise.all(candidates.map(async ({ id, why }) => {
    const url = 'https://www.youtube.com/watch?v=' + id
    try {
      const response = await fetchImpl('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(url), { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(8000) })
      if (!response.ok) return null
      const info = await response.json() as { title?: unknown; author_name?: unknown }
      const line = (value: unknown, max: number) => typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : ''
      const title = line(info.title, 160)
      return title ? { title, channel: line(info.author_name, 100), url, why } : null
    } catch { return null }
  }))
  return checked.filter((e): e is ReleaseResearchExample => e !== null)
}
