/**
 * Atlas Noir — regras puras das primitivas (sem React/DOM, testáveis no Vitest em ambiente node).
 * Visual Renaissance, Etapa 2. Nenhuma tela usa isto ainda; as telas migram a partir da Etapa 3.
 */

/** Tons semânticos do sistema novo. `brand` é a luz de marca (ouro); `attention` é alerta (laranja-âmbar), nunca ouro. */
export type AtlasTone = 'neutral' | 'active' | 'success' | 'attention' | 'danger' | 'info' | 'brand'

/** Tons do sistema antigo (`studioDesign.tsx`), para a migração não perder significado. */
export type LegacyStudioTone = 'neutral' | 'active' | 'success' | 'warning' | 'danger' | 'info'

export function toneFromLegacy(tone: LegacyStudioTone): AtlasTone {
  return tone === 'warning' ? 'attention' : tone
}

/** Classes de cor por tom (texto / fundo suave / borda / ponto). Mantidas aqui para os testes garantirem a regra do ouro. */
export const ATLAS_TONE_CLASSES: Record<AtlasTone, { text: string; surface: string; border: string; dot: string }> = {
  neutral: { text: 'text-muted', surface: 'bg-elevated', border: 'border-border', dot: 'bg-muted-2' },
  active: { text: 'text-accent', surface: 'bg-accent-subtle', border: 'border-accent/35', dot: 'bg-accent' },
  success: { text: 'text-success', surface: 'bg-success-subtle', border: 'border-success/35', dot: 'bg-success' },
  attention: { text: 'text-caution', surface: 'bg-caution-subtle', border: 'border-caution/35', dot: 'bg-caution' },
  danger: { text: 'text-danger', surface: 'bg-danger-subtle', border: 'border-danger/35', dot: 'bg-danger' },
  info: { text: 'text-info', surface: 'bg-info-subtle', border: 'border-info/35', dot: 'bg-info' },
  brand: { text: 'text-gold-hi', surface: 'bg-gold-subtle', border: 'border-gold-line', dot: 'bg-gold' },
}

/**
 * Estado de uma mídia (imagem/vídeo) — resolve o problema E2 da auditoria:
 * "nunca gerada" e "arquivo sumiu do disco" não podem ter o mesmo rótulo.
 */
export type AtlasMediaState = 'not-generated' | 'generating' | 'loading' | 'ready' | 'missing-file' | 'error'

export interface AtlasMediaInput {
  /** Caminho/URL registrado para a mídia; vazio = ainda não existe. */
  src?: string | null
  /** Há uma geração em andamento para este item. */
  generating?: boolean
  /** O carregamento do arquivo ainda não terminou. */
  loading?: boolean
  /** O arquivo foi pedido e não carregou. */
  failed?: boolean
  /** Motivo conhecido da falha: o arquivo não existe mais (ex.: pasta removida). */
  missingOnDisk?: boolean
}

export function resolveMediaState(input: AtlasMediaInput): AtlasMediaState {
  const hasSource = Boolean(input.src && input.src.trim())
  if (!hasSource) return input.generating ? 'generating' : 'not-generated'
  if (input.missingOnDisk) return 'missing-file'
  if (input.failed) return 'error'
  if (input.loading) return 'loading'
  return 'ready'
}

export const ATLAS_MEDIA_COPY: Record<Exclude<AtlasMediaState, 'ready' | 'loading'>, { title: string; tone: AtlasTone }> = {
  'not-generated': { title: 'Ainda não gerada', tone: 'neutral' },
  generating: { title: 'Gerando…', tone: 'active' },
  'missing-file': { title: 'Arquivo não encontrado', tone: 'attention' },
  error: { title: 'Não foi possível abrir', tone: 'danger' },
}

/**
 * Mensagem de erro para o usuário: tira prefixos técnicos ("[infra/Provedor]", códigos em CAIXA_ALTA) — problema H2.
 * O detalhe técnico continua disponível separadamente (ex.: "Ver detalhes").
 */
export function humanizeErrorMessage(raw: string | null | undefined, fallback = 'Algo não saiu como esperado.'): string {
  if (!raw) return fallback
  let text = raw.trim()
  text = text.replace(/^(\[[^\]]+\]\s*)+/, '')
  text = text.replace(/^[A-Z][A-Z0-9_]{3,}(:\s*|\s+-\s+)/, '')
  text = text.replace(/\s+/g, ' ').trim()
  if (!text) return fallback
  return text.charAt(0).toUpperCase() + text.slice(1)
}
