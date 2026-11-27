import type {
  LipSyncRoutingInfo,
  MusicSegmentSubtype,
  MusicSegmentType,
} from './types'

/**
 * Roteamento contextual de segmentos para o pipeline de LipSync (Seções 10, 11 e 23).
 *
 * Regras absolutas:
 * - Classificação ambígua (`requiresReview = true`) bloqueia encaminhamento automático ao LipSync.
 * - `BAND` (qualquer subtipo instrumental) NUNCA entra no LipSync do cantor principal.
 * - `CHOIR_ONLY` e `BACKING_VOCALS` NÃO atribuem LipSync ao cantor principal.
 * - `LEAD_VOCAL`, `LEAD_WITH_BACKING_VOCALS`, `LEAD_WITH_CHOIR`, `VOCALIZATION` (do cantor),
 *   `VOCAL_ADLIB` e `SPOKEN_WORD` são roteados conforme o intérprete real.
 */
export function resolveLipSyncRouting(input: {
  type: MusicSegmentType
  subtype: MusicSegmentSubtype
  requiresReview: boolean
  prepareLipSync?: boolean
  performerConfidence?: number
}): LipSyncRoutingInfo {
  if (input.type === 'BAND') {
    return {
      eligible: false,
      target: 'BAND_INSTRUMENTAL',
      subject: 'band',
      requiresChoirContext: false,
      routingReason: 'Trecho instrumental — fluxo de banda/performance sem LipSync do cantor principal.',
    }
  }

  if (input.requiresReview) {
    return {
      eligible: false,
      target: 'REQUIRES_REVIEW',
      subject: 'singer',
      requiresChoirContext: input.subtype === 'CHOIR_ONLY' || input.subtype === 'LEAD_WITH_CHOIR',
      routingReason:
        'Classificação vocal ambígua ou de baixa confiança — revisão necessária antes do encaminhamento automático ao LipSync.',
    }
  }

  switch (input.subtype) {
    case 'LEAD_VOCAL':
      return {
        eligible: input.prepareLipSync !== false,
        target: 'LEAD_SINGER',
        subject: 'singer',
        requiresChoirContext: false,
        routingReason: 'Voz principal confirmada — elegível para LipSync do cantor principal.',
      }
    case 'LEAD_WITH_BACKING_VOCALS':
      return {
        eligible: input.prepareLipSync !== false,
        target: 'LEAD_SINGER',
        subject: 'singer',
        requiresChoirContext: false,
        routingReason: 'Voz principal com vozes de apoio — LipSync no cantor principal preservando apoio vocal.',
      }
    case 'LEAD_WITH_CHOIR':
      return {
        eligible: input.prepareLipSync !== false,
        target: 'LEAD_SINGER_WITH_CHOIR',
        subject: 'singer',
        requiresChoirContext: true,
        routingReason: 'Voz principal com coral — LipSync no cantor principal mantendo contexto de coral em cena.',
      }
    case 'CHOIR_ONLY':
      return {
        eligible: false,
        target: 'CHOIR_SCENE',
        subject: 'band',
        requiresChoirContext: true,
        routingReason:
          'Coral isolado sem voz principal — encaminhar para cena vocal coletiva, sem LipSync do cantor principal.',
      }
    case 'BACKING_VOCALS':
      return {
        eligible: false,
        target: 'BACKING_VOCALIST',
        subject: 'band',
        requiresChoirContext: false,
        routingReason:
          'Vozes de apoio isoladas — encaminhar ao intérprete de apoio quando identificado, sem LipSync do cantor principal.',
      }
    case 'VOCALIZATION':
    case 'VOCAL_ADLIB': {
      const leadConfirmed = (input.performerConfidence ?? 0.65) >= 0.55
      if (!leadConfirmed) {
        return {
          eligible: false,
          target: 'REQUIRES_REVIEW',
          subject: 'singer',
          requiresChoirContext: false,
          routingReason:
            'Vocalização detectada sem confirmação do intérprete principal — revisar antes de enviar ao LipSync.',
        }
      }
      return {
        eligible: input.prepareLipSync !== false,
        target: 'LEAD_SINGER',
        subject: 'singer',
        requiresChoirContext: false,
        routingReason: 'Vocalização / ad-lib do cantor principal — elegível para LipSync expressivo.',
      }
    }
    case 'SPOKEN_WORD':
      return {
        eligible: input.prepareLipSync !== false,
        target: 'SPOKEN_PERFORMER',
        subject: 'singer',
        requiresChoirContext: false,
        routingReason: 'Declamação / voz falada — LipSync no intérprete correspondente.',
      }
    case 'VOCAL_TRANSITION':
      return {
        eligible: input.prepareLipSync !== false,
        target: 'LEAD_SINGER',
        subject: 'singer',
        requiresChoirContext: false,
        routingReason: 'Transição vocal ligada à interpretação principal.',
      }
    case 'UNKNOWN_VOCAL':
    default:
      return {
        eligible: false,
        target: 'REQUIRES_REVIEW',
        subject: 'singer',
        requiresChoirContext: false,
        routingReason:
          'Atividade vocal sem identificação segura do intérprete — revisar antes do envio automático ao LipSync.',
      }
  }
}
