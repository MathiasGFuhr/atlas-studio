import type { NeuralChatMemoryProposal, NeuralChatProvider } from '@shared/neural/contracts'
import type { getAtlasApi } from '../../lib/api'

type LiveDirectorApiClient = ReturnType<typeof getAtlasApi>

export interface VisualStudyImageItem {
  path: string
  name: string
  dataUrl: string | null
}

export interface LiveDirectorVisualStudyState {
  open: boolean
  images: VisualStudyImageItem[]
  note: string
  scope: 'user' | 'artist'
  proposals: NeuralChatMemoryProposal[]
  summary: string
  savedIds: Record<string, true>
  running: boolean
  error: string
  feedback: string
}

const DEFAULT_STUDY_STATE: LiveDirectorVisualStudyState = {
  open: false,
  images: [],
  note: '',
  scope: 'user',
  proposals: [],
  summary: '',
  savedIds: {},
  running: false,
  error: '',
  feedback: '',
}

const stateByProject = new Map<string, LiveDirectorVisualStudyState>()
const listeners = new Set<() => void>()

function keyFor(projectId: string): string {
  return projectId.trim() || '__global__'
}

function notify(): void {
  for (const listener of listeners) {
    try {
      listener()
    } catch {
      /* listener isolado */
    }
  }
}

export function getVisualStudyState(projectId: string): LiveDirectorVisualStudyState {
  return stateByProject.get(keyFor(projectId)) ?? DEFAULT_STUDY_STATE
}

export function updateVisualStudyState(
  projectId: string,
  updater: (prev: LiveDirectorVisualStudyState) => LiveDirectorVisualStudyState,
): LiveDirectorVisualStudyState {
  const key = keyFor(projectId)
  const prev = stateByProject.get(key) ?? DEFAULT_STUDY_STATE
  const next = updater(prev)
  stateByProject.set(key, next)
  notify()
  return next
}

export function subscribeVisualStudy(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Executa o Estudo Visual (Visão IA) fora do ciclo de vida do componente React,
 * preservando a execução em andamento e os cartões extraídos mesmo se o usuário
 * fechar o painel lateral do Atlas Neural ou trocar de aba durante a análise.
 */
export async function runVisualStudyInBackground(params: {
  projectId: string
  accountId: string
  api: LiveDirectorApiClient
}): Promise<void> {
  const current = getVisualStudyState(params.projectId)
  if (current.running || current.images.length === 0) return

  const imagePaths = current.images.map((img) => img.path)
  const note = current.note.trim()

  updateVisualStudyState(params.projectId, (prev) => ({
    ...prev,
    open: true,
    running: true,
    error: '',
    feedback: '',
    proposals: [],
    summary: '',
    savedIds: {},
  }))

  try {
    const chatSnap = await params.api.neural.getChat({ expectedAccountId: params.accountId })
    const readyProvider = chatSnap.providers.find((p) => p.ready)?.id as NeuralChatProvider | undefined
    if (!readyProvider) {
      throw new Error('Conecte Codex, Claude ou Antigravity nas Configurações para estudar imagens com Visão IA.')
    }
    const result = await params.api.neural.sendChat({
      expectedAccountId: params.accountId,
      mode: 'ai',
      provider: readyProvider,
      scope: 'user',
      targetId: null,
      text: note,
      action: 'chat',
      imagePaths,
    })
    const assistant = [...result.chat.messages].reverse().find((m) => m.role === 'assistant')
    const proposals = assistant?.proposals ?? []
    updateVisualStudyState(params.projectId, (prev) => ({
      ...prev,
      open: true,
      running: false,
      summary: assistant?.text ?? 'Estudo visual concluído.',
      proposals,
      images: [],
      feedback: proposals.length === 0 ? 'A IA analisou as imagens — revise o resumo abaixo.' : '',
    }))
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Não foi possível analisar as imagens de exemplo.'
    updateVisualStudyState(params.projectId, (prev) => ({
      ...prev,
      running: false,
      error: message,
    }))
  }
}

export function resetVisualStudyStoreForTests(): void {
  stateByProject.clear()
  listeners.clear()
}
