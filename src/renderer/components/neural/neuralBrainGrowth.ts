/**
 * Calcula quanto da malha de filamentos anatômicos do cérebro 3D deve estar tecido
 * a partir da quantidade real de memórias do usuário.
 *
 * - 0 memórias: 0% (apenas o contorno fantasma minimalista).
 * - ~16 memórias: ~39% tecido ao redor das memórias reais.
 * - ~40 memórias: ~68% tecido.
 * - ~120+ memórias: ~96–100% formando o cérebro completo de linhas luminosas.
 */
export function computeBrainLineCoverage(memoryCount: number): number {
  if (!Number.isFinite(memoryCount) || memoryCount <= 0) return 0
  return Math.min(1, 0.08 + (1 - Math.exp(-memoryCount / 38)) * 0.92)
}

/** Porcentagem inteira legível (0–100%) de formação do cérebro neural. */
export function computeBrainFormationPercent(memoryCount: number): number {
  return Math.round(computeBrainLineCoverage(memoryCount) * 100)
}
