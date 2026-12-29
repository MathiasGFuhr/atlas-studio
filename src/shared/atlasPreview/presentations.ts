import type { PreviewAutomaticConfig } from './contracts'

export type PreviewPresentation = PreviewAutomaticConfig['presentation']

interface PresentationInfo {
  /** Como aparece na tela. */
  label: string
  hint: string
  /** O que a escolha já liga; a pessoa ainda pode mudar, menos no Solo. */
  withBand: boolean
  audience: boolean
  /** Entra nos prompts de imagem. */
  setting: string
  cover: string
  /** O que as IAs de texto precisam saber deste tipo. */
  direction: string
}

/** Fonte única dos tipos de clipe. A ordem é a da tela. */
export const PRESENTATIONS: Record<PreviewPresentation, PresentationInfo> = {
  show: {
    label: 'Show ao vivo', hint: 'Cantor, banda e público no palco', withBand: true, audience: true,
    setting: 'cinematic live concert', cover: 'live concert',
    direction: 'show ao vivo: um show de verdade acontecendo, com a energia e o imprevisto de estar lá. Em alguns momentos fortes, o palco inteiro é visto de longe, com as luzes batendo junto com a música',
  },
  dvd: {
    label: 'Gravação de DVD', hint: 'Grande produção, cenário próprio e muitas câmeras', withBand: true, audience: true,
    setting: 'large-scale live concert filmed for a DVD release, with a purpose-designed stage set, elaborate professional lighting and polished multi-camera coverage', cover: 'live concert film',
    direction: 'gravação de DVD: noite especial de grande produção, com cenário desenhado para esta gravação, luz elaborada e cobertura de muitas câmeras (grua, trilho, câmera na mão, lentes longas). Elenco e público vestidos para a ocasião; acabamento impecável, mas real. Em alguns momentos fortes, o palco inteiro é visto de longe, com as luzes batendo junto com a música',
  },
  studio: {
    label: 'Estúdio', hint: 'Sessão gravada em estúdio, sem público', withBand: true, audience: false,
    setting: 'professional recording studio session', cover: 'studio session',
    direction: 'sessão de estúdio: gravação íntima num estúdio de verdade, perto das pessoas e dos instrumentos',
  },
  clip: {
    label: 'Clipe musical', hint: 'O cantor vive a história da música e canta', withBand: false, audience: false,
    setting: 'cinematic narrative music video shot in the real places of the song story, where the singer lives the story as its main character and also sings; not a concert: no stage, no concert lighting, no vocal microphone', cover: 'narrative music video',
    direction: 'clipe musical com história: o cantor é o personagem principal. Ele VIVE o que a letra conta (dirige, espera, caminha, lê, procura, lembra) e, nos trechos cantados, CANTA dentro dessa mesma história, nos lugares dela, sem palco e sem microfone',
  },
  solo: {
    label: 'Solo', hint: 'Só o cantor, sem banda e sem público', withBand: false, audience: false,
    setting: 'intimate solo performance by one singer completely alone in one striking real location', cover: 'solo performance',
    direction: 'solo: o cantor completamente sozinho num único lugar marcante, sem banda, sem público e sem mais ninguém. A força vem do rosto, do gesto, da luz e do lugar',
  },
  acoustic: {
    label: 'Acústico', hint: 'Versão íntima, com poucos instrumentos', withBand: true, audience: false,
    setting: 'intimate acoustic performance', cover: 'intimate acoustic session',
    direction: 'acústico intimista',
  },
}
export const PRESENTATION_IDS = Object.keys(PRESENTATIONS) as PreviewPresentation[]

/** Tipos com palco grande, onde cabe o plano de longe com as luzes na batida. */
export const hasBigStage = (presentation: PreviewPresentation | undefined) => presentation === 'show' || presentation === 'dvd'
/** Show ou DVD com plateia: as câmeras do meio do público e da beira do palco existem. */
export const showCameras = (config: { presentation: PreviewPresentation; audience: boolean } | undefined): boolean => Boolean(config?.audience && hasBigStage(config.presentation))

/** O clipe em que o cantor vive a história: sai do palco, sem microfone, e aparece também sem cantar. */
export const tellsStory = (presentation: PreviewPresentation | undefined) => presentation === 'clip'

/** Solo é uma pessoa só: banda, plateia e segundo cantor não combinam com ele. */
export function fitPresentation<T extends PreviewAutomaticConfig>(config: T): T {
  return config.presentation === 'solo' ? { ...config, formation: 'solo', secondaryChannelId: null, withBand: false, audience: false } : config
}

/** O que muda quando a pessoa escolhe outro tipo. Quem tem banda vem sempre com ela. */
export function choosePresentation(config: PreviewAutomaticConfig, presentation: PreviewPresentation): PreviewAutomaticConfig {
  const { withBand, audience } = PRESENTATIONS[presentation]
  const { autoPresentation: _auto, ...rest } = config
  return fitPresentation({ ...rest, presentation, withBand, audience })
}
