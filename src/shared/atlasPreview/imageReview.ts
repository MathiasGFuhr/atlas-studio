/** Apontamentos sobre as imagens da montagem. Informam a aprovação; nada é aprovado nem refeito sozinho. */
export const FRAME_PROBLEMS = {
  face: 'Rosto diferente da referência',
  pose: 'Pose artificial',
  mouth: 'Boca escondida para o LipSync',
  anatomy: 'Mãos ou anatomia erradas',
  framing: 'Enquadramento repetido',
} as const
export type FrameProblem = keyof typeof FRAME_PROBLEMS
export interface FrameFlag { sceneId: string; problem: FrameProblem; note: string }
export interface FrameLookalikes { pairs: { sceneIds: [string, string] }[]; unreadable: string[] }
export interface PreviewImageReview extends FrameLookalikes {
  checked: number
  /** Imagem conferida em cada cena: apontamento de imagem já trocada é descartado. */
  images: Record<string, string>
  /** Ausente quando só a conferência local foi feita. */
  ai?: { provider: string; flags: FrameFlag[] }
}
