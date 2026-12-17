/**
 * Creative Extension Engine — composição paramétrica declarativa para pedidos do chat.
 *
 * Converte a intenção textual do usuário em um documento HTML autocontido parametrizado
 * (consumido pelo sandbox isolado `CreativeCodeLabRuntimeService` → `MotionCompositionEngine`).
 * NÃO é uma receita criativa fixa: é um **esqueleto paramétrico** cujos parâmetros (cores,
 * textos, curvas, densidade) vêm do pedido do usuário e podem ser regerados livremente.
 * O documento respeita as mesmas restrições do sandbox (sem rede, sem acesso a arquivos).
 */

import type { CreativeExtensionKind } from '../../main/services/editor/ChatCreativeExtensionGenerator'

export function inferCreativeExtensionKind(userText: string): CreativeExtensionKind {
  const t = String(userText ?? '').toLowerCase()
  if (/\b(abertura|introdu[cç][aã]o|opening)\b/.test(t)) return 'opening'
  if (/\b(encerramento|cr[ée]ditos|fim|ending|closing)\b/.test(t)) return 'credits'
  if (/\b(t[íi]tulo|title|lower\s*third|legenda|texto)\b/.test(t)) return 'title'
  if (/\b(tipografia|fonte|font|typography)\b/.test(t)) return 'typography'
  if (/\b(transi[cç][aã]o|transition)\b/.test(t)) return 'transition'
  if (/\b(efeito|effect|glow|part[íi]cula|shimmer)\b/.test(t)) return 'effect'
  if (/\b(anima[cç][aã]o|animation|motion|movimento)\b/.test(t)) return 'animation'
  return 'composition'
}

/**
 * Extrai palavras-chave simples do pedido para parâmetros (o usuário é soberano).
 * Exportado para teste dedicado (escapa injeção HTML).
 */
export function extractPalette(userText: string): { primary: string; secondary: string } {
  const t = String(userText ?? '').toLowerCase()
  const palettes: Array<[RegExp, { primary: string; secondary: string }]> = [
    [/dourad|ouro|gold/i, { primary: '#d4af37', secondary: '#fff6dc' }],
    [/esmerald|verde|green/i, { primary: '#2e8b57', secondary: '#d8f3e3' }],
    [/azul|blue|oceano/i, { primary: '#3b82f6', secondary: '#dbeafe' }],
    [/vermelh|red|paixão|paixao/i, { primary: '#dc2626', secondary: '#fee2e2' }],
    [/roxo|purple|violeta|m[íi]stico/i, { primary: '#7c3aed', secondary: '#ede9fe' }],
    [/preto|black|noir|sombrio/i, { primary: '#e5e5e5', secondary: '#171717' }],
  ]
  for (const [re, pal] of palettes) {
    if (re.test(t)) return pal
  }
  return { primary: '#ffffff', secondary: '#a3a3a3' }
}

/**
 * Gera um documento HTML autocontido, CSP-friendly e paramétrico a partir do pedido.
 * Dimensões padrão cinematográficas 16:9; fundo transparente por padrão (alpha WebM VP9).
 */
export function buildParametricCompositionHtml(userText: string, kind: CreativeExtensionKind): string {
  const palette = extractPalette(userText)
  const words = String(userText ?? '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2)
    .slice(0, 6)
  const headline = words.length > 0 ? words.join(' ').toUpperCase() : 'ATLAS'

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  :root { --primary: ${palette.primary}; --secondary: ${palette.secondary}; }
  html, body { margin: 0; padding: 0; overflow: hidden; width: 1280px; height: 720px; background: transparent; }
  .stage { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; }
  .headline {
    font-family: 'Archivo', sans-serif; font-weight: 700; letter-spacing: 0.08em;
    font-size: 96px; color: var(--primary);
    text-shadow: 0 2px 5px rgba(0, 0, 0, 0.55), 0 0 8px color-mix(in srgb, var(--primary) 25%, transparent);
    opacity: 0; transform: translateY(24px) scale(0.96);
    animation: reveal 2s cubic-bezier(0.22, 1, 0.36, 1) forwards;
  }
  .sub {
    position: absolute; bottom: 96px; left: 0; right: 0; text-align: center;
    font-family: 'Archivo', sans-serif; font-size: 28px; letter-spacing: 0.3em;
    color: var(--secondary); opacity: 0;
    animation: fadein 2s ease 0.6s forwards;
  }
  @keyframes reveal {
    0% { opacity: 0; transform: translateY(24px) scale(0.96); filter: blur(8px); }
    100% { opacity: 1; transform: translateY(0) scale(1); filter: blur(0); }
  }
  @keyframes fadein { to { opacity: 1; } }
</style>
</head>
<body>
  <div class="stage">
    <div class="headline" data-kind="${kind}">${escapeHtml(headline)}</div>
    <div class="sub">${escapeHtml(kind.toUpperCase())}</div>
  </div>
</body>
</html>`
}

export function escapeHtml(text: string): string {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}