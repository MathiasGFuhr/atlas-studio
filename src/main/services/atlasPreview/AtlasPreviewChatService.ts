import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type {
  PreviewAiAction,
  PreviewAiAppliedAction,
  PreviewAiChatMessage,
  PreviewAiChatSnapshot,
  PreviewAiProvider,
  PreviewAiProviderStatus,
  PreviewAiSendInput,
  PreviewAiSendResult,
} from '../../../shared/atlasPreview/chat'
import { PreviewAiActionSchema } from '../../../shared/atlasPreview/chat'
import {
  toSceneDraft,
  resolvePreviewVideoEngine,
  trackLabel,
  type PreviewProject,
  type PreviewReference,
  type PreviewScene,
  type PreviewTrack,
  type SceneDraft,
  type StageLayout,
} from '../../../shared/atlasPreview/contracts'
import { captionsInRange } from '../../../shared/atlasPreview/captions'
import type { AntigravityService } from '../antigravity/AntigravityService'
import type { ClaudeService } from '../claude/ClaudeService'
import type { CodexRuntimeManager } from '../codex/CodexRuntimeManager'
import type { CodexService } from '../codex/CodexService'
import { applyPreviewBatchMutation, getPreviewProjectDir, syncPreview } from './AtlasPreviewService'

export interface PreviewChatRuntimeDeps {
  claudeService?: Pick<ClaudeService, 'getStatus' | 'runAuthorizedPrompt'> | null
  codexService?: Pick<CodexService, 'runChatPrompt'> | null
  runtimeManager?: Pick<CodexRuntimeManager, 'getStatus'> | null
  antigravityService?: Pick<AntigravityService, 'getStatus' | 'runAiStudioStructuredStep'> | null
}

const MAX_MESSAGES = 40
const MAX_PROMPT_HISTORY = 10
const MAX_ACTIONS_PER_TURN = 24
const AI_TIMEOUT_MS = 90_000
const ROUND2 = (v: number) => Math.round(v * 100) / 100

function formatClock(sec: number): string {
  const s = Math.max(0, sec)
  const mins = Math.floor(s / 60)
  const rem = (s % 60).toFixed(2).padStart(5, '0')
  return `${String(mins).padStart(2, '0')}:${rem}`
}

function norm(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function chatFile(previewId: string): string {
  return path.join(getPreviewProjectDir(previewId), 'chat.json')
}

function readMessages(previewId: string): PreviewAiChatMessage[] {
  try {
    const file = chatFile(previewId)
    if (!fs.existsSync(file)) return []
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is PreviewAiChatMessage => {
        if (!item || typeof item !== 'object') return false
        const m = item as Partial<PreviewAiChatMessage>
        return (
          typeof m.id === 'string' &&
          (m.role === 'user' || m.role === 'assistant') &&
          typeof m.text === 'string' &&
          typeof m.createdAt === 'string'
        )
      })
      .slice(-MAX_MESSAGES)
  } catch {
    return []
  }
}

function writeMessages(previewId: string, messages: PreviewAiChatMessage[]): void {
  const target = chatFile(previewId)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const tmp = `${target}.${randomUUID()}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(messages.slice(-MAX_MESSAGES), null, 2), 'utf8')
  fs.renameSync(tmp, target)
}

export function listPreviewAiProviders(deps: PreviewChatRuntimeDeps = {}): PreviewAiProviderStatus[] {
  const codexStatus = deps.runtimeManager?.getStatus()
  const claudeStatus = deps.claudeService?.getStatus()
  const antigravityStatus = deps.antigravityService?.getStatus()
  return [
    {
      id: 'codex',
      label: 'Codex',
      ready: Boolean(deps.codexService && codexStatus?.connected && codexStatus?.authenticated),
      message: !deps.codexService
        ? 'Indisponível nesta sessão'
        : codexStatus?.connected && codexStatus?.authenticated
          ? 'Conectado'
          : codexStatus?.message || 'Desconectado',
    },
    {
      id: 'claude',
      label: 'Claude',
      ready: Boolean(deps.claudeService && claudeStatus?.connected && claudeStatus.activeModality !== 'none'),
      message: !deps.claudeService
        ? 'Indisponível nesta sessão'
        : claudeStatus?.connected && claudeStatus.activeModality !== 'none'
          ? 'Conectado'
          : claudeStatus?.message || 'Desconectado',
    },
    {
      id: 'antigravity',
      label: 'Antigravity',
      ready: Boolean(deps.antigravityService && antigravityStatus?.connected && antigravityStatus?.authenticated),
      message: !deps.antigravityService
        ? 'Indisponível nesta sessão'
        : antigravityStatus?.connected && antigravityStatus?.authenticated
          ? 'Conectado'
          : antigravityStatus?.message || 'Desconectado',
    },
  ]
}

export function getPreviewChat(
  previewId: string,
  deps: PreviewChatRuntimeDeps = {},
): PreviewAiChatSnapshot {
  syncPreview(previewId)
  return {
    previewId,
    providers: listPreviewAiProviders(deps),
    messages: readMessages(previewId),
  }
}

export function clearPreviewChat(
  previewId: string,
  deps: PreviewChatRuntimeDeps = {},
): PreviewAiChatSnapshot {
  syncPreview(previewId)
  writeMessages(previewId, [])
  return {
    previewId,
    providers: listPreviewAiProviders(deps),
    messages: [],
  }
}

const PREVIEW_AI_RESPONSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['reply', 'actions'],
  properties: {
    reply: { type: 'string' },
    actions: {
      type: 'array',
      maxItems: MAX_ACTIONS_PER_TURN,
      items: {
        type: 'object',
        additionalProperties: true,
        required: ['kind'],
        properties: {
          kind: {
            type: 'string',
            enum: [
              'add_scene',
              'update_scene',
              'move_scene',
              'delete_scene',
              'split_scene',
              'bridge_lipsync_seams',
              'clear_non_vocal_singer',
              'mark_regenerate',
            ],
          },
        },
      },
    },
  },
} as const

function buildPreviewDirectorPrompt(params: {
  project: PreviewProject
  history: PreviewAiChatMessage[]
  userText: string
  playheadSec: number | null
  selectedSceneId: string | null
}): string {
  const { project, history, userText, playheadSec, selectedSceneId } = params
  const layout = project.layouts.find((l) => l.id === project.layoutId) ?? project.layouts[0]
  const sortedScenes = [...project.scenes].sort((a, b) => a.start - b.start || a.track.localeCompare(b.track))
  const selectedScene = selectedSceneId ? project.scenes.find((s) => s.id === selectedSceneId) ?? null : null

  const scenesSummary = sortedScenes.length
    ? sortedScenes
        .slice(0, 120)
        .map((s, idx) => {
          const cam = layout?.cameras.find((c) => c.id === s.cameraId)?.name ?? 'câmera padrão'
          const flags = [
            s.locked ? 'TRAVADA' : null,
            s.images.length ? `${s.images.length} img` : 'sem img',
            s.generation?.status && ['queued', 'running', 'uncertain'].includes(s.generation.status)
              ? `gerando:${s.generation.status}`
              : null,
          ]
            .filter(Boolean)
            .join(', ')
          const promptPreview = s.imagePrompt.replace(/\s+/g, ' ').slice(0, 120)
          return `${idx + 1}. id="${s.id}" | faixa=${s.track} (${trackLabel(s.track)}) | ${s.start.toFixed(2)}s–${s.end.toFixed(2)}s (${formatClock(s.start)}–${formatClock(s.end)}) | "${s.title}" | cam="${cam}" | [${flags}]${promptPreview ? ` | prompt="${promptPreview}"` : ''}`
        })
        .join('\n')
    : '(timeline ainda vazia)'

  const captionsSummary = (project.captions ?? []).length
    ? (project.captions ?? [])
        .slice(0, 90)
        .map((c) => `- ${c.start.toFixed(2)}s–${c.end.toFixed(2)}s (${formatClock(c.start)}): ${c.text}`)
        .join('\n')
    : '(sem legenda sincronizada)'

  const camerasSummary = layout
    ? layout.cameras.map((c) => `- id="${c.id}" | "${c.name}" (fov ${c.fov})`).join('\n')
    : '(sem câmeras)'

  const refsSummary = project.references.length
    ? project.references.map((r) => `- id="${r.id}" | role=${r.role} | "${r.name}"`).join('\n')
    : '(sem referências cadastradas)'

  const recentChat = history
    .slice(-MAX_PROMPT_HISTORY)
    .map((m) => `${m.role === 'user' ? 'Diretor' : 'IA'}: ${m.text.slice(0, 400)}`)
    .join('\n')

  const autoBrief = project.automation?.config
    ? `Apresentação: ${project.automation.config.presentation} | Formação: ${project.automation.config.formation} | Com banda: ${project.automation.config.withBand ? 'sim' : 'não'} | Com plateia: ${project.automation.config.audience ? 'sim' : 'não'} | Brief: ${project.automation.config.brief || '(padrão)'}`
    : `Modo: ${project.mode}`

  return [
    'Você é o Diretor de Montagem IA integrado dentro do Atlas Preview (timeline de pré-visualização de videoclipes do Atlas Studio).',
    'O motor de vídeo de toda cena na faixa Banda (band) é obrigatoriamente comfy. As imagens de referência continuam sendo geradas pelo Flow.',
    'Você PODE editar diretamente a timeline devolvendo ações estruturadas em JSON. Responda sempre em português do Brasil claro e direto.',
    '',
    `Projeto: "${project.name}" | Canal/Artista: ${project.channelName ?? '—'} | Duração total: ${project.duration.toFixed(2)}s (${formatClock(project.duration)})`,
    autoBrief,
    playheadSec != null
      ? `Posição atual da agulha (playhead): ${playheadSec.toFixed(2)}s (${formatClock(playheadSec)}) — quando o usuário disser "aqui", "na agulha" ou "nesse ponto", use este tempo!`
      : 'Posição atual da agulha: não informada.',
    selectedScene
      ? `Cena selecionada agora: id="${selectedScene.id}" | faixa=${selectedScene.track} | ${selectedScene.start.toFixed(2)}s–${selectedScene.end.toFixed(2)}s | "${selectedScene.title}" — quando o usuário disser "essa cena", "aqui", "refaz ela", "move ela", refira-se a este sceneId!`
      : 'Nenhuma cena selecionada no momento.',
    '',
    'REGRAS OBRIGATÓRIAS DE DIREÇÃO E TIMELINE:',
    '1. Faixas válidas: "broll" (B-roll, topo), "audience" (Plateia), "band" (Banda), "singer" (LipSync, base). Faixas acima cobrem faixas abaixo durante a reprodução.',
    '2. REGRA VOCAL ESTRITA: NUNCA coloque faixa "singer" (LipSync) em intervalos sem voz cantada na Legenda. Onde não há canto, use "band", "audience" ou "broll".',
    '3. Prompts de imagem (`imagePrompt`) e vídeo (`videoPrompt`) devem ser escritos em INGLÊS cinematográfico fotorealista consistente com o universo visual do projeto. Em cenas NÃO vocais (`broll`, `audience`, `band`), inclua SEMPRE "STRICT NON-VOCAL SHOT: DO NOT depict the lead singer singing or speaking at a vocal microphone" e NUNCA anexe referências `singer`/`object` (microfone) nem `Palco completo · frontal`. Em cenas vocais (`singer`), use enquadramento fechado de LipSync (70mm–85mm chest-up / face close-up, rosto e boca grandes e legíveis).',
    '4. Cenas de cobertura (`audience`, `band`, `broll`) sobre canto funcionam melhor cruzando a emenda (troca) entre duas cenas consecutivas de `singer` (ex.: ~1,4s antes até ~1,4s depois da troca) em vez de ficar no meio de um único clipe de LipSync — a menos que o usuário peça explicitamente um tempo exato.',
    '5. Nunca sobreponha duas cenas na MESMA faixa e nunca altere cenas marcadas como TRAVADA ou gerando. Respeite [0, duração]. Use `autoFitOverlap: true` quando adicionar ou mover cenas para ajustar limpo caso encoste numa cena vizinha.',
    '6. Você NÃO gasta créditos nem dispara o Flow sozinho: ao criar uma cena nova ou refazer o prompt (`imagePrompt`) de uma cena, marque `"requestGenerate": true` na ação (ou use `mark_regenerate`) para exibir o botão de confirmação 1-clique "Gerar imagem no Flow" ao usuário.',
    '7. Se o usuário só fizer uma pergunta ou pedir sugestões sem editar nada, devolva `"actions": []`.',
    '',
    'AÇÕES DISPONÍVEIS NO ARRAY "actions":',
    '- {"kind":"add_scene","track":"audience|band|broll|singer","title":"título curto em PT","start":15.46,"end":18.8,"imagePrompt":"prompt em inglês","videoPrompt":"movimento em inglês","cameraName":"opcional","referenceRoles":["audience","stage"],"autoFitOverlap":true,"requestGenerate":true}',
    '- {"kind":"update_scene","sceneId":"id-da-cena","title":"opcional","track":"opcional","start":10,"end":14,"imagePrompt":"opcional","videoPrompt":"opcional","cameraName":"opcional","referenceRoles":["band","stage"],"locked":false,"autoFitOverlap":true,"requestGenerate":true}',
    '- {"kind":"move_scene","sceneId":"id-da-cena","start":20,"end":24,"shiftSec":2,"track":"opcional","autoFitOverlap":true} (use start/end OU shiftSec; preserva imagem aprovada se mantiver mesma faixa)',
    '- {"kind":"delete_scene","sceneId":"id-da-cena"}',
    '- {"kind":"split_scene","sceneId":"id-da-cena","atSec":25.0,"secondTitle":"opcional","secondImagePrompt":"opcional","requestGenerateSecond":false}',
    '- {"kind":"bridge_lipsync_seams","preferredTracks":["audience","band","broll"],"bridgeDurationSec":2.8,"repositionExistingMidClipOverlays":true}',
    '- {"kind":"clear_non_vocal_singer","replacementTrack":"band|broll|audience"}',
    '- {"kind":"mark_regenerate","sceneIds":["id1"]}',
    '',
    '=== CÂMERAS DO STAGESHEET ===',
    camerasSummary,
    '',
    '=== REFERÊNCIAS VISUAIS DO PROJETO ===',
    refsSummary,
    '',
    '=== LEGENDA SINCRONIZADA DA MÚSICA ===',
    captionsSummary,
    '',
    '=== CENAS ATUAIS NA TIMELINE ===',
    scenesSummary,
    '',
    ...(recentChat ? ['=== CONVERSA RECENTE ===', recentChat, ''] : []),
    `PEDIDO ATUAL DO DIRETOR:\n${userText}`,
    '',
    'FORMATO DE SAÍDA: responda SOMENTE com JSON válido no formato {"reply":"explicação curta e clara em português do que foi feito na timeline","actions":[...]}.',
  ].join('\n')
}

export function parsePreviewAiReply(raw: string | Record<string, unknown>): {
  reply: string
  actions: PreviewAiAction[]
  parseErrors: string[]
} {
  let obj: Record<string, unknown> | null = null
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    obj = raw
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim()
    const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed)?.[1]?.trim()
    const candidates = [fenced, trimmed].filter((v): v is string => Boolean(v))
    for (const candidate of candidates) {
      try {
        const parsed = JSON.parse(candidate) as unknown
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          obj = parsed as Record<string, unknown>
          break
        }
      } catch {
        const start = candidate.indexOf('{')
        const end = candidate.lastIndexOf('}')
        if (start >= 0 && end > start) {
          try {
            const parsed = JSON.parse(candidate.slice(start, end + 1)) as unknown
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              obj = parsed as Record<string, unknown>
              break
            }
          } catch {
            /* fallback para texto puro */
          }
        }
      }
    }
  }

  const rawText = typeof raw === 'string' ? raw.trim() : ''
  const replyCandidate =
    typeof obj?.reply === 'string'
      ? obj.reply.trim()
      : typeof obj?.message === 'string'
        ? obj.message.trim()
        : ''
  const reply = (replyCandidate || rawText || 'Não recebi resposta da IA nesta tentativa.').slice(0, 6000)

  const rawActions = Array.isArray(obj?.actions) ? obj.actions.slice(0, MAX_ACTIONS_PER_TURN) : []
  const actions: PreviewAiAction[] = []
  const parseErrors: string[] = []
  for (const item of rawActions) {
    const parsed = PreviewAiActionSchema.safeParse(item)
    if (parsed.success) {
      actions.push(parsed.data)
    } else {
      parseErrors.push(parsed.error.issues[0]?.message ?? 'Ação inválida ignorada.')
    }
  }
  return { reply, actions, parseErrors }
}

async function runPreviewAiProvider(
  provider: PreviewAiProvider,
  prompt: string,
  deps: PreviewChatRuntimeDeps,
): Promise<string | Record<string, unknown>> {
  const status = listPreviewAiProviders(deps).find((item) => item.id === provider)
  if (!status?.ready) {
    throw new Error(`${status?.label ?? provider} não está conectado. Conecte em Configurações antes de usar o Chat IA.`)
  }
  if (provider === 'codex') {
    return deps.codexService!.runChatPrompt(prompt, undefined, undefined, {
      sandboxMode: 'read-only',
      ignoreUserConfig: true,
    })
  }
  if (provider === 'claude') {
    const result = await deps.claudeService!.runAuthorizedPrompt({
      prompt,
      explicitUserAuthorization: true,
      disallowedTools: ['Bash', 'Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch'],
      timeoutMs: AI_TIMEOUT_MS,
    })
    return result.structuredOutput ?? result.text
  }
  return deps.antigravityService!.runAiStudioStructuredStep({
    schemaFile: 'atlas-preview-chat-schema.json',
    schema: PREVIEW_AI_RESPONSE_SCHEMA,
    prompt,
    invalidMessage: 'O Antigravity não devolveu uma resposta válida para o Chat do Atlas Preview.',
    timeoutMs: AI_TIMEOUT_MS,
    enforceTimeout: true,
    fallbackOnProseAfterExhausted: ({ rawText }) => ({ reply: rawText.trim(), actions: [] }),
  })
}

function resolveCameraId(
  layout: StageLayout,
  track: PreviewTrack,
  cameraId?: string,
  cameraName?: string,
  fallbackCameraId?: string,
): string {
  if (cameraId && layout.cameras.some((c) => c.id === cameraId)) return cameraId
  if (cameraName) {
    const q = norm(cameraName)
    const exact = layout.cameras.find((c) => norm(c.name) === q)
    if (exact) return exact.id
    const partial = layout.cameras.find((c) => norm(c.name).includes(q) || q.includes(norm(c.name)))
    if (partial) return partial.id
  }
  if (fallbackCameraId && layout.cameras.some((c) => c.id === fallbackCameraId)) return fallbackCameraId
  if (track === 'audience') {
    const aud = layout.cameras.find((c) => /plateia|audience|revers/i.test(c.name))
    if (aud) return aud.id
  }
  if (track === 'singer') {
    const singerEnt = layout.entities.find((e) => e.kind === 'singer')
    if (singerEnt) {
      const close = layout.cameras.find((c) => norm(c.name).includes(norm(singerEnt.name)))
      if (close) return close.id
    }
  }
  return layout.cameras[0]!.id
}

function findReferenceByRoleOrName(
  project: PreviewProject,
  want: 'singer' | 'band' | 'stage' | 'object' | 'camera' | 'audience',
): PreviewReference | undefined {
  if (want === 'audience') {
    const byAuto = project.automation?.references.find((r) => r.key === 'audience')?.referenceId
    if (byAuto) return project.references.find((r) => r.id === byAuto)
    return project.references.find((r) => /plateia|audience/i.test(r.name))
  }
  if (want === 'stage') {
    const byAuto = project.automation?.references.find((r) => r.key === 'stage')?.referenceId
    if (byAuto) return project.references.find((r) => r.id === byAuto)
    return project.references.find((r) => r.role === 'stage' && !/plateia|audience/i.test(r.name)) ?? project.references.find((r) => r.role === 'stage')
  }
  const byAuto = project.automation?.references.find((r) => r.key === want)?.referenceId
  if (byAuto) return project.references.find((r) => r.id === byAuto)
  return project.references.find((r) => r.role === want)
}

function resolveReferenceIds(
  project: PreviewProject,
  track: PreviewTrack,
  explicitIds?: string[],
  roles?: Array<'singer' | 'band' | 'stage' | 'object' | 'camera' | 'audience'>,
  fallbackIds?: string[],
): string[] {
  const validSet = new Set(project.references.map((r) => r.id))
  const isForbiddenForNonVocal = (refId: string) => {
    if (track === 'singer') return false
    const ref = project.references.find((r) => r.id === refId)
    if (!ref) return true
    if (ref.role === 'singer' || ref.role === 'object' || ref.role === 'camera') return true
    return /character\s*sheet|cantor|dupla|microfone|palco completo/i.test(ref.name)
  }

  let picked: string[] = []
  if (explicitIds && explicitIds.length > 0) {
    picked = explicitIds.filter((id) => validSet.has(id) && !isForbiddenForNonVocal(id))
  } else if (roles && roles.length > 0) {
    picked = roles
      .map((r) => findReferenceByRoleOrName(project, r)?.id)
      .filter((id): id is string => typeof id === 'string' && !isForbiddenForNonVocal(id))
  } else if (fallbackIds && fallbackIds.length > 0) {
    picked = fallbackIds.filter((id) => validSet.has(id) && !isForbiddenForNonVocal(id))
  }

  if (picked.length === 0) {
    const defaultRoles: Array<'singer' | 'band' | 'stage' | 'object' | 'camera' | 'audience'> =
      track === 'singer'
        ? ['singer', 'camera', 'object']
        : track === 'audience'
          ? ['audience', 'stage']
          : track === 'band'
            ? ['band', 'stage']
            : ['stage']
    picked = defaultRoles
      .map((r) => findReferenceByRoleOrName(project, r)?.id)
      .filter((id): id is string => typeof id === 'string' && !isForbiddenForNonVocal(id))
  }

  return [...new Set(picked)].slice(0, 3)
}

function enforceVocalPromptSafety(track: PreviewTrack, imagePrompt: string): string {
  const trimmed = imagePrompt.trim()
  if (!trimmed) return ''
  if (track !== 'singer' && !/STRICT NON-VOCAL SHOT/i.test(trimmed)) {
    return `${trimmed} STRICT NON-VOCAL SHOT: DO NOT depict the lead singer singing or speaking at a vocal microphone in this frame; no singing lips and no oversized floating props.`.slice(0, 8000)
  }
  return trimmed.slice(0, 8000)
}

function fitNonOverlappingInterval(
  scenes: PreviewScene[],
  track: PreviewTrack,
  rawStart: number,
  rawEnd: number,
  duration: number,
  excludeId?: string,
  autoFit = true,
): { start: number; end: number } | null {
  const clampedStart = ROUND2(Math.max(0, Math.min(duration - 0.1, rawStart)))
  const clampedEnd = ROUND2(Math.max(clampedStart + 0.1, Math.min(duration, rawEnd)))
  const sameTrack = scenes
    .filter((s) => s.track === track && s.id !== excludeId)
    .sort((a, b) => a.start - b.start)

  const overlaps = (a: number, b: number) =>
    sameTrack.some((s) => s.start < b - 0.001 && s.end > a + 0.001)

  if (!overlaps(clampedStart, clampedEnd)) {
    return { start: clampedStart, end: clampedEnd }
  }
  if (!autoFit) return null

  const wantDur = clampedEnd - clampedStart
  // 1) Tenta aparar dentro da lacuna livre que contém o início pedido
  let start = clampedStart
  let end = clampedEnd
  for (const s of sameTrack) {
    if (s.end <= start + 0.001) continue
    if (s.start >= end - 0.001) break
    if (s.start <= start && s.end > start) {
      start = ROUND2(s.end)
    } else if (s.start > start && s.start < end) {
      end = ROUND2(s.start)
    }
  }
  if (end - start >= 0.4 && !overlaps(start, end)) {
    return { start, end }
  }

  // 2) Tenta deslocar para a lacuna livre mais próxima na mesma faixa
  const gaps: Array<{ start: number; end: number }> = []
  let cursor = 0
  for (const s of sameTrack) {
    if (s.start - cursor >= 0.5) gaps.push({ start: ROUND2(cursor), end: ROUND2(s.start) })
    cursor = Math.max(cursor, s.end)
  }
  if (duration - cursor >= 0.5) gaps.push({ start: ROUND2(cursor), end: ROUND2(duration) })

  let best: { start: number; end: number; dist: number } | null = null
  for (const g of gaps) {
    const len = Math.min(wantDur, g.end - g.start)
    if (len < 0.5) continue
    const candidateStart = ROUND2(Math.max(g.start, Math.min(g.end - len, clampedStart)))
    const candidateEnd = ROUND2(candidateStart + len)
    const dist = Math.abs(candidateStart - clampedStart)
    if (dist <= 6 && (!best || dist < best.dist)) {
      best = { start: candidateStart, end: candidateEnd, dist }
    }
  }
  return best ? { start: best.start, end: best.end } : null
}

function isSceneBusy(scene: PreviewScene): boolean {
  return ['queued', 'running', 'uncertain'].includes(scene.generation?.status ?? '')
}

function resolveTargetScene(
  project: PreviewProject,
  rawId: string,
  selectedSceneId: string | null,
): PreviewScene | undefined {
  const direct = project.scenes.find((s) => s.id === rawId)
  if (direct) return direct
  if (/^(selected|atual|selecionada|current)$/i.test(rawId.trim()) && selectedSceneId) {
    return project.scenes.find((s) => s.id === selectedSceneId)
  }
  const indexMatch = /^#?(\d+)$/.exec(rawId.trim())
  if (indexMatch) {
    const sorted = [...project.scenes].sort((a, b) => a.start - b.start || a.track.localeCompare(b.track))
    return sorted[Number(indexMatch[1]) - 1]
  }
  const q = norm(rawId)
  return project.scenes.find((s) => norm(s.title) === q || norm(s.title).includes(q))
}

export function executePreviewAiActions(params: {
  project: PreviewProject
  actions: PreviewAiAction[]
  selectedSceneId: string | null
  helpers: {
    validateScene: (d: SceneDraft, excludeId?: string) => void
    makeScene: (d: SceneDraft) => PreviewScene
    stage: (layoutId: string) => StageLayout
  }
}): {
  changed: boolean
  applied: PreviewAiAppliedAction[]
  recommendedGenerateSceneIds: string[]
  focusSceneId: string | null
  seekSec: number | null
} {
  const { project, actions, selectedSceneId, helpers } = params
  const layout = helpers.stage(project.layoutId)
  const applied: PreviewAiAppliedAction[] = []
  const regenIds = new Set<string>()
  let changed = false
  let focusSceneId: string | null = null
  let seekSec: number | null = null

  for (const action of actions) {
    try {
      if (action.kind === 'add_scene') {
        const fitted = fitNonOverlappingInterval(
          project.scenes,
          action.track,
          action.start,
          action.end,
          project.duration,
          undefined,
          action.autoFitOverlap ?? true,
        )
        if (!fitted) {
          applied.push({
            kind: action.kind,
            status: 'skipped',
            summary: `Sem espaço livre em ${trackLabel(action.track)} entre ${formatClock(action.start)} e ${formatClock(action.end)}.`,
            error: 'Intervalo ocupado nessa faixa.',
          })
          continue
        }
        const cameraId = resolveCameraId(layout, action.track, action.cameraId, action.cameraName)
        const referenceIds = resolveReferenceIds(project, action.track, action.referenceIds, action.referenceRoles)
        const imagePrompt = enforceVocalPromptSafety(action.track, action.imagePrompt)
        const videoPrompt =
          action.videoPrompt?.trim() ||
          (action.track === 'singer'
            ? 'Subtle cinematic dolly-in. Sing precisely in sync with the original audio; keep mouth clearly visible.'
            : 'Smooth cinematic camera motion. Pure non-vocal cutaway; no singing, no vocal lip movement.')
        const draft: SceneDraft = {
          track: action.track,
          title: action.title.slice(0, 160),
          start: fitted.start,
          end: fitted.end,
          imagePrompt,
          videoPrompt: videoPrompt.slice(0, 8000),
          engine: resolvePreviewVideoEngine(action.track, action.engine ?? (action.track === 'singer' ? 'comfy' : 'flow')),
          layoutId: layout.id,
          cameraId,
          referenceIds,
          motion: action.motion ?? [],
          locked: false,
        }
        helpers.validateScene(draft)
        const created = helpers.makeScene(draft)
        created.exactReferences = referenceIds.length > 0
        project.scenes.push(created)
        changed = true
        focusSceneId = created.id
        seekSec = created.start
        if (action.requestGenerate !== false && imagePrompt) {
          regenIds.add(created.id)
        }
        applied.push({
          kind: action.kind,
          status: 'applied',
          sceneId: created.id,
          track: created.track,
          start: created.start,
          end: created.end,
          summary: `Criada "${created.title}" em ${trackLabel(created.track)} (${formatClock(created.start)}–${formatClock(created.end)})`,
        })
      } else if (action.kind === 'update_scene') {
        const target = resolveTargetScene(project, action.sceneId, selectedSceneId)
        if (!target) {
          applied.push({ kind: action.kind, status: 'skipped', summary: `Cena "${action.sceneId}" não encontrada.`, error: 'Cena inexistente.' })
          continue
        }
        if (isSceneBusy(target)) {
          applied.push({ kind: action.kind, status: 'skipped', sceneId: target.id, summary: `"${target.title}" está gerando no Flow; aguarde terminar.`, error: 'Cena em geração.' })
          continue
        }
        const onlyUnlocking = target.locked && action.locked === false && action.title == null && action.imagePrompt == null && action.start == null && action.end == null && action.track == null
        if (target.locked && !onlyUnlocking) {
          applied.push({ kind: action.kind, status: 'skipped', sceneId: target.id, summary: `"${target.title}" está travada; destrave antes de editar.`, error: 'Cena travada.' })
          continue
        }
        const nextTrack = action.track ?? target.track
        const fitted = fitNonOverlappingInterval(
          project.scenes,
          nextTrack,
          action.start ?? target.start,
          action.end ?? target.end,
          project.duration,
          target.id,
          action.autoFitOverlap ?? true,
        )
        if (!fitted) {
          applied.push({ kind: action.kind, status: 'skipped', sceneId: target.id, summary: `Sem espaço livre para "${target.title}" em ${trackLabel(nextTrack)}.`, error: 'Conflito de intervalo.' })
          continue
        }
        const nextLayout = helpers.stage(target.layoutId)
        const nextCameraId =
          action.cameraId || action.cameraName
            ? resolveCameraId(nextLayout, nextTrack, action.cameraId, action.cameraName, target.cameraId)
            : target.cameraId
        const nextRefIds =
          action.referenceIds || action.referenceRoles || nextTrack !== target.track
            ? resolveReferenceIds(project, nextTrack, action.referenceIds, action.referenceRoles, target.referenceIds)
            : target.referenceIds
        const nextImagePrompt =
          action.imagePrompt != null
            ? enforceVocalPromptSafety(nextTrack, action.imagePrompt)
            : nextTrack !== target.track
              ? enforceVocalPromptSafety(nextTrack, target.imagePrompt)
              : target.imagePrompt
        const nextDraft: SceneDraft = {
          ...toSceneDraft(target),
          track: nextTrack,
          title: (action.title ?? target.title).slice(0, 160),
          start: fitted.start,
          end: fitted.end,
          imagePrompt: nextImagePrompt,
          videoPrompt: (action.videoPrompt ?? target.videoPrompt).slice(0, 8000),
          engine: resolvePreviewVideoEngine(nextTrack, action.engine ?? target.engine),
          cameraId: nextCameraId,
          referenceIds: nextRefIds,
          motion: action.motion ?? target.motion,
          locked: action.locked ?? target.locked,
        }
        helpers.validateScene(nextDraft, target.id)
        const visualChanged =
          nextDraft.track !== target.track ||
          nextDraft.imagePrompt !== target.imagePrompt ||
          nextDraft.cameraId !== target.cameraId ||
          JSON.stringify(nextDraft.referenceIds) !== JSON.stringify(target.referenceIds)
        Object.assign(target, nextDraft)
        if (visualChanged) {
          target.inputRevision += 1
          target.exactReferences = nextRefIds.length > 0
          if (action.requestGenerate !== false && nextDraft.imagePrompt) {
            regenIds.add(target.id)
          }
        } else if (action.requestGenerate === true && nextDraft.imagePrompt) {
          regenIds.add(target.id)
        }
        changed = true
        focusSceneId = target.id
        seekSec = target.start
        applied.push({
          kind: action.kind,
          status: 'applied',
          sceneId: target.id,
          track: target.track,
          start: target.start,
          end: target.end,
          summary: `Atualizada "${target.title}" (${trackLabel(target.track)} · ${formatClock(target.start)}–${formatClock(target.end)})`,
        })
      } else if (action.kind === 'move_scene') {
        const target = resolveTargetScene(project, action.sceneId, selectedSceneId)
        if (!target) {
          applied.push({ kind: action.kind, status: 'skipped', summary: `Cena "${action.sceneId}" não encontrada.`, error: 'Cena inexistente.' })
          continue
        }
        if (target.locked || isSceneBusy(target)) {
          applied.push({ kind: action.kind, status: 'skipped', sceneId: target.id, summary: `"${target.title}" está travada ou gerando.`, error: 'Bloqueada.' })
          continue
        }
        const dur = target.end - target.start
        let wantStart = target.start
        let wantEnd = target.end
        if (typeof action.shiftSec === 'number') {
          wantStart = target.start + action.shiftSec
          wantEnd = target.end + action.shiftSec
        } else {
          if (typeof action.start === 'number') wantStart = action.start
          wantEnd = typeof action.end === 'number' ? action.end : wantStart + dur
        }
        const nextTrack = action.track ?? target.track
        const fitted = fitNonOverlappingInterval(
          project.scenes,
          nextTrack,
          wantStart,
          wantEnd,
          project.duration,
          target.id,
          action.autoFitOverlap ?? true,
        )
        if (!fitted) {
          applied.push({ kind: action.kind, status: 'skipped', sceneId: target.id, summary: `Sem espaço livre para mover "${target.title}" em ${trackLabel(nextTrack)}.`, error: 'Conflito de intervalo.' })
          continue
        }
        const trackChanged = nextTrack !== target.track
        const nextDraft: SceneDraft = {
          ...toSceneDraft(target),
          track: nextTrack,
          engine: resolvePreviewVideoEngine(nextTrack, target.engine),
          start: fitted.start,
          end: fitted.end,
          ...(trackChanged
            ? {
                referenceIds: resolveReferenceIds(project, nextTrack, undefined, undefined, target.referenceIds),
                imagePrompt: enforceVocalPromptSafety(nextTrack, target.imagePrompt),
              }
            : {}),
        }
        helpers.validateScene(nextDraft, target.id)
        Object.assign(target, nextDraft)
        if (trackChanged) target.inputRevision += 1
        changed = true
        focusSceneId = target.id
        seekSec = target.start
        applied.push({
          kind: action.kind,
          status: 'applied',
          sceneId: target.id,
          track: target.track,
          start: target.start,
          end: target.end,
          summary: `Reposicionada "${target.title}" para ${formatClock(target.start)}–${formatClock(target.end)} (${trackLabel(target.track)})`,
        })
      } else if (action.kind === 'delete_scene') {
        const target = resolveTargetScene(project, action.sceneId, selectedSceneId)
        if (!target) {
          applied.push({ kind: action.kind, status: 'skipped', summary: `Cena "${action.sceneId}" não encontrada.`, error: 'Cena inexistente.' })
          continue
        }
        if (target.locked || isSceneBusy(target)) {
          applied.push({ kind: action.kind, status: 'skipped', sceneId: target.id, summary: `"${target.title}" está travada ou gerando e não foi excluída.`, error: 'Bloqueada.' })
          continue
        }
        project.scenes = project.scenes.filter((s) => s.id !== target.id)
        regenIds.delete(target.id)
        changed = true
        seekSec = target.start
        applied.push({
          kind: action.kind,
          status: 'applied',
          track: target.track,
          start: target.start,
          end: target.end,
          summary: `Excluída "${target.title}" (${formatClock(target.start)}–${formatClock(target.end)})`,
        })
      } else if (action.kind === 'split_scene') {
        const target = resolveTargetScene(project, action.sceneId, selectedSceneId)
        if (!target) {
          applied.push({ kind: action.kind, status: 'skipped', summary: `Cena "${action.sceneId}" não encontrada.`, error: 'Cena inexistente.' })
          continue
        }
        if (target.locked || isSceneBusy(target)) {
          applied.push({ kind: action.kind, status: 'skipped', sceneId: target.id, summary: `"${target.title}" está travada ou gerando.`, error: 'Bloqueada.' })
          continue
        }
        const splitAt = ROUND2(action.atSec)
        if (splitAt <= target.start + 0.25 || splitAt >= target.end - 0.25) {
          applied.push({ kind: action.kind, status: 'skipped', sceneId: target.id, summary: `Ponto de corte ${formatClock(splitAt)} fora do intervalo de "${target.title}".`, error: 'Fora do intervalo.' })
          continue
        }
        const origEnd = target.end
        target.end = splitAt
        const secondDraft: SceneDraft = {
          ...toSceneDraft(target),
          title: (action.secondTitle ?? `${target.title} (parte 2)`).slice(0, 160),
          start: splitAt,
          end: origEnd,
          imagePrompt: action.secondImagePrompt
            ? enforceVocalPromptSafety(target.track, action.secondImagePrompt)
            : target.imagePrompt,
          videoPrompt: action.secondVideoPrompt ?? target.videoPrompt,
          motion: [],
          locked: false,
        }
        helpers.validateScene(secondDraft)
        const second = helpers.makeScene(secondDraft)
        second.exactReferences = target.exactReferences
        project.scenes.push(second)
        changed = true
        focusSceneId = second.id
        seekSec = splitAt
        if (action.requestGenerateSecond !== false && secondDraft.imagePrompt) {
          regenIds.add(second.id)
        }
        applied.push({
          kind: action.kind,
          status: 'applied',
          sceneId: second.id,
          track: second.track,
          start: second.start,
          end: second.end,
          summary: `Dividida "${target.title}" em ${formatClock(splitAt)}`,
        })
      } else if (action.kind === 'bridge_lipsync_seams') {
        const singers = project.scenes
          .filter((s) => s.track === 'singer')
          .sort((a, b) => a.start - b.start)
        const seams: Array<{ seam: number; left: PreviewScene; right: PreviewScene }> = []
        for (let i = 0; i < singers.length - 1; i += 1) {
          const left = singers[i]!
          const right = singers[i + 1]!
          if (Math.abs(right.start - left.end) <= 0.35) {
            seams.push({ seam: ROUND2(left.end), left, right })
          }
        }
        const bridgeDur = action.bridgeDurationSec ?? 2.8
        const movedOrAdded: string[] = []

        if (action.repositionExistingMidClipOverlays !== false) {
          // Move coberturas existentes (Plateia/Banda/B-roll) que estão presas no meio de um único LipSync para a emenda mais próxima!
          const overlays = project.scenes
            .filter((s) => s.track !== 'singer' && !s.locked && !isSceneBusy(s))
            .filter((ov) =>
              singers.some((sg) => ov.start >= sg.start - 0.05 && ov.end <= sg.end + 0.05),
            )
          for (const ov of overlays) {
            const ovMid = (ov.start + ov.end) / 2
            const nearest = seams
              .map((item) => ({ item, dist: Math.abs(item.seam - ovMid) }))
              .sort((a, b) => a.dist - b.dist)[0]
            if (!nearest || nearest.dist > 6) continue
            const half = Math.min((ov.end - ov.start) / 2, bridgeDur / 2)
            const targetStart = ROUND2(Math.max(0, nearest.item.seam - half))
            const targetEnd = ROUND2(Math.min(project.duration, nearest.item.seam + half))
            const fitted = fitNonOverlappingInterval(project.scenes, ov.track, targetStart, targetEnd, project.duration, ov.id, false)
            if (fitted && fitted.start < nearest.item.seam - 0.2 && fitted.end > nearest.item.seam + 0.2) {
              ov.start = fitted.start
              ov.end = fitted.end
              changed = true
              movedOrAdded.push(ov.id)
              focusSceneId = ov.id
              seekSec = ov.start
            }
          }
        }

        // Preenche emendas LipSync→LipSync que ainda ficaram sem nenhuma cobertura cruzando a troca
        const preferred = action.preferredTracks?.length ? action.preferredTracks : (['audience', 'band', 'broll'] as const)
        let createdIdx = 0
        for (const item of seams) {
          const alreadyBridged = project.scenes.some(
            (s) => s.track !== 'singer' && s.start < item.seam - 0.15 && s.end > item.seam + 0.15,
          )
          if (alreadyBridged) continue
          const halfBefore = Math.min(bridgeDur / 2, Math.max(0.55, (item.left.end - item.left.start) * 0.35))
          const halfAfter = Math.min(bridgeDur / 2, Math.max(0.55, (item.right.end - item.right.start) * 0.35))
          const a = ROUND2(Math.max(0, item.seam - halfBefore))
          const b = ROUND2(Math.min(project.duration, item.seam + halfAfter))
          const track = preferred[createdIdx % preferred.length]!
          const fitted = fitNonOverlappingInterval(project.scenes, track, a, b, project.duration, undefined, false)
          if (!fitted) continue
          const cameraId = resolveCameraId(layout, track)
          const referenceIds = resolveReferenceIds(project, track)
          const title = track === 'audience' ? 'Plateia · transição' : track === 'band' ? 'Banda · transição' : 'Detalhe de palco · transição'
          const imagePrompt = enforceVocalPromptSafety(
            track,
            track === 'audience'
              ? 'Photorealistic cinematic live concert audience cutaway facing the stage, emotionally engaged and applauding under warm stage spill lights.'
              : track === 'band'
                ? 'Photorealistic cinematic live concert band performance close-up on musician and instrument under warm stage lights, excluding the lead singer.'
                : 'Photorealistic atmospheric stage lighting beam and architectural set detail cutaway, no singer singing.',
          )
          const draft: SceneDraft = {
            track,
            title,
            start: fitted.start,
            end: fitted.end,
            imagePrompt,
            videoPrompt: 'Smooth cinematic cutaway motion bridging the transition. Pure non-vocal cutaway; no singing, no vocal lip movement.',
            engine: resolvePreviewVideoEngine(track, 'flow'),
            layoutId: layout.id,
            cameraId,
            referenceIds,
            motion: [],
            locked: false,
          }
          helpers.validateScene(draft)
          const created = helpers.makeScene(draft)
          created.exactReferences = referenceIds.length > 0
          project.scenes.push(created)
          regenIds.add(created.id)
          movedOrAdded.push(created.id)
          createdIdx += 1
          changed = true
          focusSceneId = created.id
          seekSec = created.start
        }

        applied.push({
          kind: action.kind,
          status: movedOrAdded.length > 0 ? 'applied' : 'skipped',
          summary:
            movedOrAdded.length > 0
              ? `${movedOrAdded.length} cena(s) de cobertura posicionada(s) sobre as trocas de LipSync`
              : 'Todas as trocas de LipSync já possuem cobertura.',
        })
      } else if (action.kind === 'clear_non_vocal_singer') {
        const captions = project.captions ?? []
        if (captions.length === 0) {
          applied.push({
            kind: action.kind,
            status: 'skipped',
            summary: 'Sem legenda sincronizada carregada para conferir trechos sem canto.',
          })
          continue
        }
        const replacement = action.replacementTrack ?? 'band'
        let converted = 0
        for (const s of project.scenes) {
          if (s.track !== 'singer' || s.locked || isSceneBusy(s)) continue
          const hasLyrics = captionsInRange(captions, s.start, s.end).length > 0
          if (hasLyrics) continue
          const fitted = fitNonOverlappingInterval(project.scenes, replacement, s.start, s.end, project.duration, s.id, false)
          const targetTrack: PreviewTrack = fitted ? replacement : 'broll'
          const finalFit = fitNonOverlappingInterval(project.scenes, targetTrack, s.start, s.end, project.duration, s.id, false)
          if (!finalFit) continue
          s.track = targetTrack
          s.title = targetTrack === 'band' ? 'Banda · instrumental' : targetTrack === 'audience' ? 'Plateia · instrumental' : 'B-roll · instrumental'
          s.referenceIds = resolveReferenceIds(project, targetTrack)
          s.exactReferences = s.referenceIds.length > 0
          s.cameraId = resolveCameraId(helpers.stage(s.layoutId), targetTrack)
          s.imagePrompt = enforceVocalPromptSafety(
            targetTrack,
            targetTrack === 'band'
              ? 'Photorealistic cinematic live concert band performance shot focused on musicians playing instruments on stage, excluding the lead singer.'
              : targetTrack === 'audience'
                ? 'Photorealistic cinematic live concert audience reacting emotionally to instrumental music, closed mouths and NO singing, facing the stage.'
                : 'Photorealistic atmospheric stage lighting and set detail shot during instrumental passage.',
          )
          s.videoPrompt = 'Smooth cinematic motion during instrumental passage. Pure non-vocal cutaway; no singing, no vocal lip movement.'
          s.engine = resolvePreviewVideoEngine(targetTrack, 'flow')
          s.inputRevision += 1
          regenIds.add(s.id)
          converted += 1
          changed = true
          focusSceneId = s.id
          seekSec = s.start
        }
        applied.push({
          kind: action.kind,
          status: converted > 0 ? 'applied' : 'skipped',
          summary:
            converted > 0
              ? `${converted} cena(s) de LipSync sem canto convertida(s) para ${trackLabel(replacement)}`
              : 'Nenhuma cena de LipSync sem canto encontrada.',
        })
      } else if (action.kind === 'mark_regenerate') {
        const matched: string[] = []
        for (const rawId of action.sceneIds) {
          const target = resolveTargetScene(project, rawId, selectedSceneId)
          if (target && !target.locked && !isSceneBusy(target) && target.imagePrompt.trim()) {
            regenIds.add(target.id)
            matched.push(target.title)
          }
        }
        applied.push({
          kind: action.kind,
          status: matched.length > 0 ? 'applied' : 'skipped',
          summary:
            matched.length > 0
              ? `Pronta(s) para gerar imagem no Flow: ${matched.join(', ')}`
              : 'Nenhuma cena elegível para regeneração encontrada.',
        })
      }
    } catch (err) {
      applied.push({
        kind: action.kind,
        status: 'skipped',
        summary: `Ação "${action.kind}" não aplicada.`,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  return {
    changed,
    applied,
    recommendedGenerateSceneIds: [...regenIds],
    focusSceneId,
    seekSec,
  }
}

export async function sendPreviewChat(
  input: PreviewAiSendInput,
  deps: PreviewChatRuntimeDeps = {},
): Promise<PreviewAiSendResult> {
  const currentProject = syncPreview(input.previewId)
  if (currentProject.revision !== input.revision) {
    throw new Error('A montagem mudou antes do envio. Tente novamente.')
  }
  const providers = listPreviewAiProviders(deps)
  const chosenProvider: PreviewAiProvider | undefined = input.provider
    ? providers.find((p) => p.id === input.provider && p.ready)?.id
    : providers.find((p) => p.ready)?.id
  if (!chosenProvider) {
    throw new Error(
      'Nenhum provedor de IA (Codex, Claude ou Antigravity) está conectado. Conecte em Configurações para usar o Chat do Atlas Preview.',
    )
  }

  const history = readMessages(input.previewId)
  const userMessage: PreviewAiChatMessage = {
    id: randomUUID(),
    role: 'user',
    text: input.text.trim(),
    createdAt: new Date().toISOString(),
  }

  const prompt = buildPreviewDirectorPrompt({
    project: currentProject,
    history,
    userText: userMessage.text,
    playheadSec: input.playheadSec ?? null,
    selectedSceneId: input.selectedSceneId ?? null,
  })

  const raw = await runPreviewAiProvider(chosenProvider, prompt, deps)
  const parsed = parsePreviewAiReply(raw)

  let updatedProject = syncPreview(input.previewId)
  let appliedActions: PreviewAiAppliedAction[] = []
  let recommendedGenerateSceneIds: string[] = []
  let focusSceneId: string | null = null
  let seekSec: number | null = null

  if (parsed.actions.length > 0) {
    const mutated = applyPreviewBatchMutation(
      input.previewId,
      updatedProject.revision,
      (working, helpers) => {
        const res = executePreviewAiActions({
          project: working,
          actions: parsed.actions,
          selectedSceneId: input.selectedSceneId ?? null,
          helpers,
        })
        return { changed: res.changed, result: res }
      },
    )
    updatedProject = mutated.project
    appliedActions = mutated.result.applied
    recommendedGenerateSceneIds = mutated.result.recommendedGenerateSceneIds
    focusSceneId = mutated.result.focusSceneId
    seekSec = mutated.result.seekSec
  }

  const assistantMessage: PreviewAiChatMessage = {
    id: randomUUID(),
    role: 'assistant',
    text: parsed.reply,
    createdAt: new Date().toISOString(),
    provider: chosenProvider,
    ...(appliedActions.length > 0 ? { actions: appliedActions } : {}),
    ...(recommendedGenerateSceneIds.length > 0 ? { recommendedGenerateSceneIds } : {}),
  }

  const nextMessages = [...history, userMessage, assistantMessage].slice(-MAX_MESSAGES)
  writeMessages(input.previewId, nextMessages)

  return {
    project: updatedProject,
    snapshot: {
      previewId: input.previewId,
      providers: listPreviewAiProviders(deps),
      messages: nextMessages,
    },
    appliedCount: appliedActions.filter((a) => a.status === 'applied').length,
    focusSceneId,
    seekSec,
  }
}
