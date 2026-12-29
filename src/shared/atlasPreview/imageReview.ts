/** Apontamentos sobre as imagens da montagem. A aprovação é sempre da pessoa; a produção automática pode refazer o que saiu com defeito. */
export const FRAME_PROBLEMS = {
  face: 'Rosto diferente da referência',
  outfit: 'Roupa diferente da referência',
  band: 'Músicos ou instrumentos diferentes da referência',
  place: 'Cenário diferente da referência',
  position: 'Posição diferente da pedida',
  backs: 'Cantor ou banda de costas para a plateia',
  script: 'Não mostra o que o texto pede',
  pose: 'Pose artificial',
  mouth: 'Boca escondida para o LipSync',
  anatomy: 'Mãos ou anatomia erradas',
  framing: 'Enquadramento repetido',
} as const
export type FrameProblem = keyof typeof FRAME_PROBLEMS
/** Correção usada quando a IA aponta o defeito sem dizer o que mudar no texto. */
export const DEFAULT_FIX: Record<FrameProblem, string> = {
  face: 'Reproduce the exact face, hair and beard of the attached performer reference.',
  outfit: 'Reproduce the exact outfit of the attached performer reference.',
  band: 'Show only the exact musicians and instruments of the attached band reference.',
  place: 'Keep the exact location, set and lighting of the attached set reference.',
  position: 'Place every person exactly where the spatial layout indicates.',
  backs: 'MANDATORY STAGE ORIENTATION FIX: the singer and every band member face forward toward the audience, NEVER with their backs to the crowd. Remove all audience, crowd, spectators, bleachers, stands and seating behind the singer and band; behind their backs show ONLY the solid dark rear stage backdrop, backline equipment and out-of-focus concert lighting.',
  script: 'Show exactly the action and subject described above.',
  pose: 'Natural relaxed body language, candid and never posed.',
  mouth: 'Keep the camera angle, with the whole singing mouth visible and unobstructed.',
  anatomy: 'Anatomically correct hands, fingers and limbs, with an intact instrument.',
  framing: 'Use a clearly different shot size, camera angle and body pose from the other scenes.',
}
/** Trecho do texto a trocar; vazio, o texto novo entra no fim. */
export interface PromptFix { replace: string; with: string }
export interface FrameFlag { sceneId: string; problem: FrameProblem; note: string; fix?: PromptFix }
export interface FrameLookalikes { pairs: { sceneIds: [string, string] }[]; unreadable: string[] }
export interface PreviewImageReview extends FrameLookalikes {
  checked: number
  /** Imagem conferida em cada cena: apontamento de imagem já trocada é descartado. */
  images: Record<string, string>
  /** Ausente quando só a conferência local foi feita. */
  ai?: { provider: string; flags: FrameFlag[] }
}

export const MAX_IMAGE_RETRIES = 2
/** Total de imagens refeitas pela IA numa montagem: uma a cada 6 s de música, de 10 a 60. */
export const extraImageLimit = (duration: number): number => Math.min(60, Math.max(10, Math.round(duration / 6)))

/** Resultado da conferência automática de uma imagem. */
export interface ImageReviewMark {
  imageId: string
  retries: number
  /** `redo`: espera a vez de ser refeita. `sent`: a nova foi pedida. `person`: a decisão é da pessoa. */
  state: 'ok' | 'redo' | 'sent' | 'person'
  notes: string[]
  fixes?: PromptFix[]
  /** Versão do texto que a produção automática escreveu; outra versão é edição de alguém. */
  inputRevision?: number
  /** Texto de antes da correção, devolvido se a nova imagem não sair. */
  previousPrompt?: string
  /** Imagem escolhida pela pessoa: a IA não confere nem refaz. */
  byPerson?: boolean
}
type ReviewKind = 'references' | 'scenes'
/** Conferência automática da montagem; ausente quando desligada e em produções anteriores a ela. */
export interface PreviewAutoReview {
  limit: number
  used: number
  references: Record<string, ImageReviewMark>
  scenes: Record<string, ImageReviewMark>
  checking?: { kind: ReviewKind; done: number; total: number }
  failures?: number
  /** Motivo de uma etapa ter seguido sem conferência. */
  skipped?: Partial<Record<ReviewKind, string>>
}

export function applyPromptFixes(prompt: string, fixes: readonly PromptFix[], max = 8000): string {
  return fixes.reduce((text, fix) => {
    const parts = fix.replace.trim() ? text.split(fix.replace) : []
    if (parts.length === 2) {
      const swapped = parts.join(fix.with)
      if (swapped.length <= max) return swapped
    }
    const extra = ' ' + fix.with.trim()
    return text.trimEnd().slice(0, max - extra.length) + extra
  }, prompt)
}
