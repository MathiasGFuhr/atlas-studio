import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

interface GenerationLimitPolicy {
  projectId: string
  flowProjectId: string
  maxRequests: number
}

export interface FlowGenerationSubmission {
  projectId: string
  flowProjectId?: string | null
  requestId: string
  kind: 'image' | 'image_edit' | 'video'
}

type LimitErrorCode = 'FLOW_GENERATION_LIMIT_INVALID_POLICY' | 'FLOW_GENERATION_LIMIT_PROJECT_MISMATCH' |
  'FLOW_GENERATION_LIMIT_STORAGE_ERROR' | 'FLOW_GENERATION_LIMIT_REACHED'

export class FlowGenerationLimitError extends Error {
  constructor(readonly code: LimitErrorCode, message: string) {
    super(message)
    this.name = 'FlowGenerationLimitError'
  }
}

function isPolicy(value: unknown): value is GenerationLimitPolicy {
  if (!value || typeof value !== 'object') return false
  const { projectId, flowProjectId, maxRequests } = value as Partial<GenerationLimitPolicy>
  return typeof projectId === 'string' && projectId.length > 0 && projectId === projectId.trim() &&
    typeof flowProjectId === 'string' && flowProjectId.length > 0 && flowProjectId === flowProjectId.trim() &&
    typeof maxRequests === 'number' && Number.isInteger(maxRequests) && maxRequests >= 1 && maxRequests <= 25
}

function readPolicies(root: string): GenerationLimitPolicy[] {
  let raw: string
  try {
    raw = fs.readFileSync(path.join(root, 'policy.json'), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw new FlowGenerationLimitError('FLOW_GENERATION_LIMIT_STORAGE_ERROR', 'Não foi possível ler a política de solicitações do Flow.')
  }

  let value: unknown
  try {
    value = JSON.parse(raw.replace(/^\uFEFF/, ''))
  } catch {
    throw new FlowGenerationLimitError('FLOW_GENERATION_LIMIT_INVALID_POLICY', 'A política de solicitações do Flow contém JSON inválido.')
  }
  if (!Array.isArray(value) || !value.every(isPolicy) ||
    new Set(value.map((policy) => policy.projectId)).size !== value.length ||
    new Set(value.map((policy) => policy.flowProjectId)).size !== value.length) {
    throw new FlowGenerationLimitError('FLOW_GENERATION_LIMIT_INVALID_POLICY', 'A política do Flow exige vínculos únicos e um limite inteiro entre 1 e 25.')
  }
  return value
}

/** Reserva antes do envio. Um arquivo existente ocupa a vaga mesmo após falha ou reinício. */
export function reserveFlowGenerationRequest(root: string, submission: FlowGenerationSubmission): boolean {
  const projectId = submission.projectId.trim()
  const flowProjectId = submission.flowProjectId?.trim()
  const policies = readPolicies(root)
  const policy = policies.find((candidate) => candidate.projectId === projectId || candidate.flowProjectId === flowProjectId)
  if (!policy) return false
  if (policy.projectId !== projectId || policy.flowProjectId !== flowProjectId) {
    throw new FlowGenerationLimitError('FLOW_GENERATION_LIMIT_PROJECT_MISMATCH', 'A geração exige o par de projetos local e remoto previsto na política do Flow.')
  }

  const projectKey = createHash('sha256').update(policy.projectId).digest('hex')
  const slots = path.join(root, 'requests', projectKey)
  const record = JSON.stringify({
    projectId: policy.projectId,
    flowProjectId,
    requestId: submission.requestId,
    kind: submission.kind,
    reservedAt: new Date().toISOString(),
  })
  try {
    fs.mkdirSync(slots, { recursive: true })
    for (let slot = 1; slot <= policy.maxRequests; slot += 1) {
      let fd: number
      try {
        fd = fs.openSync(path.join(slots, `${slot}.json`), 'wx')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue
        throw error
      }
      try {
        fs.writeFileSync(fd, record, 'utf8')
        fs.fsyncSync(fd)
      } finally {
        fs.closeSync(fd)
      }
      return true
    }
  } catch {
    throw new FlowGenerationLimitError('FLOW_GENERATION_LIMIT_STORAGE_ERROR', 'Não foi possível persistir a reserva de uma solicitação ao Flow.')
  }
  throw new FlowGenerationLimitError('FLOW_GENERATION_LIMIT_REACHED', `O projeto atingiu o limite de ${policy.maxRequests} solicitações ao Flow.`)
}
