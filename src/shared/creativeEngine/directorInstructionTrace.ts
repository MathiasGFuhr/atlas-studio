import type { DirectorToolExecutionRecord } from './sessionContracts'

export const DIRECTOR_INSTRUCTION_STATES = [
  'pending', 'planning', 'executing', 'waiting_tool', 'waiting_authorization',
  'validating', 'correcting', 'completed', 'not_applicable', 'blocked',
  'recoverable_failure', 'final_failure',
] as const

export type DirectorInstructionState = typeof DIRECTOR_INSTRUCTION_STATES[number]

export interface DirectorInstruction {
  id: string
  sourceLine: number
  original: string
  interpretation: string | null
  requiredTools: string[]
  dependencies: string[]
  state: DirectorInstructionState
  evidence: DirectorToolExecutionRecord[]
  result: string | null
  validation: string | null
  limitation: string | null
}

export const instructionResultsSchema = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      id: { type: 'string' },
      sourceQuote: { type: 'string' },
      interpretation: { type: 'string' },
      requiredTools: { type: 'array', items: { type: 'string' } },
      dependencies: { type: 'array', items: { type: 'string' } },
      state: { type: 'string', enum: DIRECTOR_INSTRUCTION_STATES },
      evidenceIds: { type: 'array', items: { type: 'string' } },
      result: { type: 'string' },
      validation: { type: 'string' },
      limitation: { type: 'string' },
    },
    required: ['id', 'sourceQuote', 'interpretation', 'state'],
  },
} as const

export function registerDirectorInstructions(briefing: string): DirectorInstruction[] {
  return briefing.split(/\r\n|\n|\r/).flatMap((original, index) => {
    const line = original.trim()
    if (!line || /^#{1,6}\s|^[-*_]{3,}$|^\|?[ :|-]+\|$/.test(line)) return []
    const sourceLine = index + 1
    return [{
      id: `L${sourceLine}`, sourceLine, original, interpretation: null, requiredTools: [],
      dependencies: [], state: 'pending', evidence: [], result: null, validation: null, limitation: null,
    }]
  })
}

const stringList = (value: unknown): string[] =>
  Array.isArray(value) ? Array.from(new Set(value.filter((item): item is string => typeof item === 'string' && Boolean(item.trim())))) : []
const presentText = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null

export function resolveDirectorInstructions(
  instructions: DirectorInstruction[],
  reports: unknown,
  receipts: readonly DirectorToolExecutionRecord[],
): DirectorInstruction[] {
  const ids = new Set(instructions.map((instruction) => instruction.id))
  const replies = new Map<string, Record<string, unknown>>()
  const ambiguous = new Set<string>()
  for (const item of Array.isArray(reports) ? reports : []) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const reply = item as Record<string, unknown>
    if (typeof reply.id !== 'string' || !ids.has(reply.id)) continue
    if (replies.has(reply.id)) ambiguous.add(reply.id)
    replies.set(reply.id, reply)
  }
  const byRequestId = new Map(receipts.filter((receipt) => receipt.requestId).map((receipt) => [receipt.requestId, receipt]))
  return instructions.map((instruction) => {
    const reply = replies.get(instruction.id)
    if (!reply || ambiguous.has(instruction.id) || presentText(reply.sourceQuote) !== instruction.original.trim()) return instruction
    const interpretation = presentText(reply.interpretation)
    if (!interpretation) return instruction
    const evidence = stringList(reply.evidenceIds).flatMap((id) => {
      const receipt = byRequestId.get(id)
      return receipt ? [receipt] : []
    })
    const requiredTools = stringList(reply.requiredTools)
    const dependencies = stringList(reply.dependencies).filter((id) => id !== instruction.id && ids.has(id))
    const result = presentText(reply.result)
    const validation = presentText(reply.validation)
    let limitation = presentText(reply.limitation)
    let state = DIRECTOR_INSTRUCTION_STATES.find((option) => option === reply.state) ?? 'pending'
    if (state === 'completed' && (
      !result || !validation || requiredTools.length === 0 ||
      !requiredTools.every((toolName) => evidence.some((receipt) => receipt.status === 'ok' && receipt.outcome === 'ok' && receipt.toolName === toolName))
    )) {
      state = 'validating'
      limitation ??= 'A sessão ainda não tem recibos de sucesso para todas as ferramentas declaradas, com resultado e validação editorial.'
    }
    if (state === 'not_applicable' && !limitation) state = 'pending'
    return { ...instruction, interpretation, requiredTools, dependencies, state, evidence, result, validation, limitation }
  })
}
