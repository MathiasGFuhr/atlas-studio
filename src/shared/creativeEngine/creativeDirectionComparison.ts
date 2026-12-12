import { z } from 'zod'

const directionText = z.string().trim().min(1).max(2_000)

const proposalSchema = z.object({
  id: z.string().trim().min(1).max(80),
  concept: directionText,
  audiovisualFormat: z.string().trim().min(1).max(240).optional(),
  musicEvidence: directionText,
  lyricEvidence: directionText,
  briefingEvidence: directionText,
  opening: directionText,
  development: directionText,
  climax: directionText,
  ending: directionText,
  execution: directionText,
})

const comparisonSchema = z.object({
  alternatives: z.array(proposalSchema).min(2),
  selectedId: z.string().min(1),
  rationale: directionText,
  historicalComparison: directionText,
}).superRefine(({ alternatives, selectedId }, ctx) => {
  if (new Set(alternatives.map((item) => item.id)).size !== alternatives.length ||
      !alternatives.some((item) => item.id === selectedId)) {
    ctx.addIssue({ code: 'custom', message: 'Os IDs devem ser únicos e a opção escolhida precisa existir.' })
  }
  for (const field of ['opening', 'development', 'ending'] as const) {
    const normalized = alternatives.map((item) => item[field].normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim())
    if (new Set(normalized).size < 2) {
      ctx.addIssue({ code: 'custom', path: ['alternatives', field], message: 'Registre alternativas distintas.' })
    }
  }
})

export type CreativeDirectionComparison = z.infer<typeof comparisonSchema>
export const creativeDirectionComparisonJsonSchema = z.toJSONSchema(comparisonSchema, { target: 'draft-7' })

export function verifyCreativeDirectionComparison(value: unknown): CreativeDirectionComparison | null {
  const result = comparisonSchema.safeParse(value)
  return result.success ? result.data : null
}
