/**
 * Escala do layout em telas grandes (Visual Renaissance, Etapa 3 — problema R1: a 2560/3840 px com 100 % de escala do
 * Windows a interface virava uma coluna pequena e microtexto ilegível).
 *
 * Recebe a largura do conteúdo da janela em DIP (pixels independentes de dispositivo — já considera a escala do Windows)
 * e devolve o fator de zoom do Chromium (`webContents.setZoomFactor`). Esse zoom redimensiona a viewport (vh/vw continuam
 * corretos), ao contrário de CSS `zoom`, que multiplica as unidades de viewport e estoura modais.
 *
 * Um 4K com escala de 200 % chega aqui como 1920 DIP → 1×. Só telas grandes com escala baixa ampliam.
 * A largura efetiva nunca fica abaixo de ~2000 px CSS, então nada que cabe em 1920 deixa de caber.
 */
export const LAYOUT_ZOOM_STEPS: ReadonlyArray<{ minWidth: number; factor: number }> = [
  { minWidth: 3400, factor: 1.75 },
  { minWidth: 2880, factor: 1.5 },
  { minWidth: 2400, factor: 1.25 },
]

export function layoutZoomFactor(contentWidthDip: number): number {
  if (!Number.isFinite(contentWidthDip) || contentWidthDip <= 0) return 1
  for (const step of LAYOUT_ZOOM_STEPS) {
    if (contentWidthDip >= step.minWidth) return step.factor
  }
  return 1
}
