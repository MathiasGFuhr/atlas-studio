export type CutOutroAspect = '9:16' | '16:9' | '1:1'

export type CutOutroLanguage = 'pt-BR' | 'en' | 'es' | 'de' | 'fr' | 'it'

export type CutOutroTemplateId =
  | 'editorial-spotlight'
  | 'vinyl-card'
  | 'cinema-letterbox'
  | 'amber-stage-glow'
  | 'midnight-slate'
  | 'acoustic-minimal'
  | 'crimson-premiere'
  | 'emerald-aurora'

export type CutOutroIconId =
  | 'play-circle'
  | 'bell'
  | 'music-note'
  | 'soundwave'
  | 'disc'
  | 'sparkles'

export interface CutOutroTiming {
  totalDurationSec: number
  videoFadeStartSec: number
  videoFadeDurationSec: number
  audioFadeStartSec: number
  audioFadeDurationSec: number
  cardStartSec: number
  cardEndSec: number
  cardDurationSec: number
  cardFadeInSec: number
  cardFadeOutSec: number
}

export interface CutOutroSpec {
  id: string
  language: CutOutroLanguage
  aspect: CutOutroAspect
  templateId: CutOutroTemplateId
  iconId: CutOutroIconId
  accentVariant: number
  eyebrowId: string
  eyebrowText: string
  fullSongId: string
  fullSongText: string
  subscribeId: string
  subscribeText: string
  badgeId: string
  badgeText: string
  artistLabel: string | null
  songLabel: string | null
  comboSignature: string
}

export interface CutOutroHistoryEntry {
  createdAt: number
  channelId: string | null
  projectId: string | null
  aspect: CutOutroAspect
  templateId: CutOutroTemplateId
  iconId: CutOutroIconId
  accentVariant: number
  eyebrowId: string
  fullSongId: string
  subscribeId: string
  badgeId: string
  comboSignature: string
}

export interface CutEndingOutroRenderPlan {
  timing: CutOutroTiming
  overlayImagePath: string
}

export interface CutOutroTemplatePalette {
  id: CutOutroTemplateId
  accentHex: string
  accentSoftHex: string
  pillBgHex: string
  pillTextHex: string
  cardBgHex: string
  headlineFont: 'serif' | 'sans'
  align: 'center' | 'left'
}

export const CUT_OUTRO_TEMPLATES: readonly CutOutroTemplateId[] = [
  'editorial-spotlight',
  'vinyl-card',
  'cinema-letterbox',
  'amber-stage-glow',
  'midnight-slate',
  'acoustic-minimal',
  'crimson-premiere',
  'emerald-aurora',
] as const

export const CUT_OUTRO_ICONS: readonly CutOutroIconId[] = [
  'play-circle',
  'bell',
  'music-note',
  'soundwave',
  'disc',
  'sparkles',
] as const

export const CUT_OUTRO_TEMPLATE_PALETTES: Record<CutOutroTemplateId, readonly CutOutroTemplatePalette[]> = {
  'editorial-spotlight': [
    {
      id: 'editorial-spotlight',
      accentHex: '#E2BE79',
      accentSoftHex: '#F3DFB4',
      pillBgHex: '#E2BE79',
      pillTextHex: '#120E09',
      cardBgHex: '#0A0806',
      headlineFont: 'serif',
      align: 'center',
    },
    {
      id: 'editorial-spotlight',
      accentHex: '#D8A46F',
      accentSoftHex: '#F2D2AF',
      pillBgHex: '#D8A46F',
      pillTextHex: '#140D08',
      cardBgHex: '#0B0807',
      headlineFont: 'serif',
      align: 'center',
    },
    {
      id: 'editorial-spotlight',
      accentHex: '#E5CFA0',
      accentSoftHex: '#F7EBD0',
      pillBgHex: '#E5CFA0',
      pillTextHex: '#100E0A',
      cardBgHex: '#090806',
      headlineFont: 'serif',
      align: 'center',
    },
  ],
  'vinyl-card': [
    {
      id: 'vinyl-card',
      accentHex: '#F26A5A',
      accentSoftHex: '#F9B2A8',
      pillBgHex: '#E6463D',
      pillTextHex: '#FFF8F6',
      cardBgHex: '#110E10',
      headlineFont: 'sans',
      align: 'center',
    },
    {
      id: 'vinyl-card',
      accentHex: '#F59E56',
      accentSoftHex: '#FBD2A8',
      pillBgHex: '#E57A32',
      pillTextHex: '#160D06',
      cardBgHex: '#120E0B',
      headlineFont: 'sans',
      align: 'center',
    },
    {
      id: 'vinyl-card',
      accentHex: '#E45C78',
      accentSoftHex: '#F7B4C2',
      pillBgHex: '#D93B5E',
      pillTextHex: '#FFF7F9',
      cardBgHex: '#120C0F',
      headlineFont: 'sans',
      align: 'center',
    },
  ],
  'cinema-letterbox': [
    {
      id: 'cinema-letterbox',
      accentHex: '#E8D5B5',
      accentSoftHex: '#F5EAD7',
      pillBgHex: '#F5EFE4',
      pillTextHex: '#12100E',
      cardBgHex: '#080707',
      headlineFont: 'serif',
      align: 'left',
    },
    {
      id: 'cinema-letterbox',
      accentHex: '#C9B08A',
      accentSoftHex: '#E6D6BC',
      pillBgHex: '#DEC9A4',
      pillTextHex: '#120F0A',
      cardBgHex: '#0A0907',
      headlineFont: 'serif',
      align: 'left',
    },
    {
      id: 'cinema-letterbox',
      accentHex: '#D6DDE8',
      accentSoftHex: '#EEF2F8',
      pillBgHex: '#EEF2F8',
      pillTextHex: '#0E1218',
      cardBgHex: '#07090C',
      headlineFont: 'serif',
      align: 'left',
    },
  ],
  'amber-stage-glow': [
    {
      id: 'amber-stage-glow',
      accentHex: '#F4B860',
      accentSoftHex: '#FBE0B4',
      pillBgHex: '#F4B860',
      pillTextHex: '#160F06',
      cardBgHex: '#120B05',
      headlineFont: 'sans',
      align: 'center',
    },
    {
      id: 'amber-stage-glow',
      accentHex: '#F0944D',
      accentSoftHex: '#FAD0AE',
      pillBgHex: '#F0944D',
      pillTextHex: '#170B04',
      cardBgHex: '#130A05',
      headlineFont: 'sans',
      align: 'center',
    },
    {
      id: 'amber-stage-glow',
      accentHex: '#E9C46A',
      accentSoftHex: '#F7E4B2',
      pillBgHex: '#E9C46A',
      pillTextHex: '#141006',
      cardBgHex: '#100C06',
      headlineFont: 'sans',
      align: 'center',
    },
  ],
  'midnight-slate': [
    {
      id: 'midnight-slate',
      accentHex: '#8FB8E8',
      accentSoftHex: '#CEE2F8',
      pillBgHex: '#8FB8E8',
      pillTextHex: '#0A1320',
      cardBgHex: '#070C14',
      headlineFont: 'sans',
      align: 'center',
    },
    {
      id: 'midnight-slate',
      accentHex: '#9EC5D9',
      accentSoftHex: '#D4E9F4',
      pillBgHex: '#9EC5D9',
      pillTextHex: '#09151B',
      cardBgHex: '#060D12',
      headlineFont: 'sans',
      align: 'center',
    },
    {
      id: 'midnight-slate',
      accentHex: '#B6B4E8',
      accentSoftHex: '#DFDEF8',
      pillBgHex: '#B6B4E8',
      pillTextHex: '#0E0D1E',
      cardBgHex: '#090814',
      headlineFont: 'sans',
      align: 'center',
    },
  ],
  'acoustic-minimal': [
    {
      id: 'acoustic-minimal',
      accentHex: '#DFC7A7',
      accentSoftHex: '#F3E6D4',
      pillBgHex: '#FAF4EB',
      pillTextHex: '#14110D',
      cardBgHex: '#0B0907',
      headlineFont: 'serif',
      align: 'left',
    },
    {
      id: 'acoustic-minimal',
      accentHex: '#D5B08C',
      accentSoftHex: '#EED9C4',
      pillBgHex: '#F5E7D7',
      pillTextHex: '#150F09',
      cardBgHex: '#0C0907',
      headlineFont: 'serif',
      align: 'left',
    },
    {
      id: 'acoustic-minimal',
      accentHex: '#C5C9B8',
      accentSoftHex: '#E5E8DC',
      pillBgHex: '#EFF1E9',
      pillTextHex: '#11140E',
      cardBgHex: '#090B08',
      headlineFont: 'serif',
      align: 'left',
    },
  ],
  'crimson-premiere': [
    {
      id: 'crimson-premiere',
      accentHex: '#F05252',
      accentSoftHex: '#FCA5A5',
      pillBgHex: '#DC2626',
      pillTextHex: '#FFFFFF',
      cardBgHex: '#100708',
      headlineFont: 'sans',
      align: 'center',
    },
    {
      id: 'crimson-premiere',
      accentHex: '#E84A5F',
      accentSoftHex: '#F8A6B1',
      pillBgHex: '#D62845',
      pillTextHex: '#FFFFFF',
      cardBgHex: '#11070A',
      headlineFont: 'sans',
      align: 'center',
    },
    {
      id: 'crimson-premiere',
      accentHex: '#EA583B',
      accentSoftHex: '#FBB4A4',
      pillBgHex: '#D43F22',
      pillTextHex: '#FFFFFF',
      cardBgHex: '#120806',
      headlineFont: 'sans',
      align: 'center',
    },
  ],
  'emerald-aurora': [
    {
      id: 'emerald-aurora',
      accentHex: '#7CCBB0',
      accentSoftHex: '#C2EBDC',
      pillBgHex: '#7CCBB0',
      pillTextHex: '#071812',
      cardBgHex: '#06110D',
      headlineFont: 'sans',
      align: 'center',
    },
    {
      id: 'emerald-aurora',
      accentHex: '#8CD3B8',
      accentSoftHex: '#CAEFE1',
      pillBgHex: '#8CD3B8',
      pillTextHex: '#071913',
      cardBgHex: '#06120E',
      headlineFont: 'sans',
      align: 'center',
    },
    {
      id: 'emerald-aurora',
      accentHex: '#A5D6A7',
      accentSoftHex: '#D7F0D8',
      pillBgHex: '#A5D6A7',
      pillTextHex: '#0A190C',
      cardBgHex: '#071008',
      headlineFont: 'sans',
      align: 'center',
    },
  ],
}

interface PhraseTemplate {
  id: string
  requiresSong?: boolean
  requiresArtist?: boolean
  render: (ctx: { song: string | null; artist: string | null }) => string
}

interface LanguageCopyBank {
  eyebrows: readonly PhraseTemplate[]
  fullSong: readonly PhraseTemplate[]
  subscribe: readonly PhraseTemplate[]
  badges: readonly { id: string; text: string }[]
}

const PT_BR_BANK: LanguageCopyBank = {
  eyebrows: [
    { id: 'pt-ey-1', render: () => 'VERSÃO COMPLETA' },
    { id: 'pt-ey-2', render: () => 'DISPONÍVEL NO CANAL' },
    { id: 'pt-ey-3', render: () => 'CONTINUE OUVINDO' },
    { id: 'pt-ey-4', render: () => 'OUÇA SEM CORTES' },
    { id: 'pt-ey-5', render: () => 'NO CANAL OFICIAL' },
    { id: 'pt-ey-6', render: () => 'ASSISTA INTEIRO' },
    { id: 'pt-ey-7', render: () => 'ESTREIA COMPLETA' },
    { id: 'pt-ey-8', render: () => 'TRECHO OFICIAL' },
    { id: 'pt-ey-9', render: () => 'CLIQUE E OUÇA' },
    { id: 'pt-ey-10', render: () => 'DO COMEÇO AO FIM' },
    { id: 'pt-ey-11', requiresArtist: true, render: ({ artist }) => `${(artist ?? '').toUpperCase()} · OFICIAL` },
    { id: 'pt-ey-12', requiresArtist: true, render: ({ artist }) => `CANAL · ${(artist ?? '').toUpperCase()}` },
  ],
  fullSong: [
    { id: 'pt-fs-01', render: () => 'A música completa já está no canal' },
    { id: 'pt-fs-02', requiresSong: true, render: ({ song }) => `Ouça “${song}” completa no canal` },
    { id: 'pt-fs-03', render: () => 'Esse foi só um trecho — ouça inteira no canal' },
    { id: 'pt-fs-04', render: () => 'Quer ouvir o resto? A versão completa está no canal' },
    { id: 'pt-fs-05', render: () => 'A versão completa espera por você no canal' },
    { id: 'pt-fs-06', render: () => 'Continue ouvindo a canção inteira no canal' },
    { id: 'pt-fs-07', render: () => 'Tem muito mais dessa música esperando no canal' },
    { id: 'pt-fs-08', render: () => 'Assista ao clipe completo agora no canal' },
    { id: 'pt-fs-09', render: () => 'Sinta essa canção inteira — disponível no canal' },
    { id: 'pt-fs-10', render: () => 'Descubra como essa música continua no canal' },
    { id: 'pt-fs-11', requiresSong: true, render: ({ song }) => `A gravação completa de “${song}” já está no ar` },
    { id: 'pt-fs-12', render: () => 'Não pare por aqui — ouça completa no canal' },
    { id: 'pt-fs-13', render: () => 'A faixa inteira já está disponível no canal' },
    { id: 'pt-fs-14', render: () => 'Ouça sem cortes: música completa no canal' },
    { id: 'pt-fs-15', render: () => 'O vídeo completo já está esperando por você' },
    { id: 'pt-fs-16', render: () => 'Venha conferir a interpretação completa no canal' },
    { id: 'pt-fs-17', render: () => 'Aperte o play na música completa lá no canal' },
    { id: 'pt-fs-18', render: () => 'Do primeiro ao último verso — completa no canal' },
    { id: 'pt-fs-19', requiresSong: true, render: ({ song }) => `O clipe inteiro de “${song}” está no canal` },
    { id: 'pt-fs-20', render: () => 'Ficou com vontade de ouvir tudo? Já está no canal' },
    { id: 'pt-fs-21', render: () => 'Ouça do começo ao fim no canal oficial' },
    { id: 'pt-fs-22', render: () => 'A música inteira já saiu — confira no canal' },
    { id: 'pt-fs-23', requiresArtist: true, render: ({ artist }) => `Música completa disponível no canal de ${artist}` },
    { id: 'pt-fs-24', render: () => 'O melhor ainda está por vir — assista completo no canal' },
    { id: 'pt-fs-25', requiresSong: true, render: ({ song }) => `Curtiu esse trecho? Ouça “${song}” inteira no canal` },
    { id: 'pt-fs-26', render: () => 'Entre no canal e ouça essa faixa completa' },
  ],
  subscribe: [
    { id: 'pt-sub-01', render: () => 'Inscreva-se para não perder os próximos lançamentos' },
    { id: 'pt-sub-02', render: () => 'Faça parte do canal — inscreva-se agora' },
    { id: 'pt-sub-03', render: () => 'Inscreva-se e ative o sininho para novas músicas' },
    { id: 'pt-sub-04', render: () => 'Acompanhe cada estreia: inscreva-se no canal' },
    { id: 'pt-sub-05', render: () => 'Toque em Inscrever-se e caminhe com a gente' },
    { id: 'pt-sub-06', render: () => 'Curtiu esse momento? Inscreva-se para ouvir mais' },
    { id: 'pt-sub-07', render: () => 'Garanta sua inscrição e receba as próximas canções' },
    { id: 'pt-sub-08', render: () => 'Inscreva-se no canal e fique por dentro de tudo' },
    { id: 'pt-sub-09', render: () => 'Junte-se a quem já acompanha o canal — inscreva-se' },
    { id: 'pt-sub-10', render: () => 'Ative as notificações e inscreva-se para mais vídeos' },
    { id: 'pt-sub-11', render: () => 'Venha fazer parte dessa família: inscreva-se' },
    { id: 'pt-sub-12', render: () => 'Novas músicas chegando — inscreva-se agora' },
    { id: 'pt-sub-13', render: () => 'Não perca a próxima estreia · Inscreva-se no canal' },
    { id: 'pt-sub-14', render: () => 'Deixe sua inscrição e ouça tudo em primeira mão' },
    { id: 'pt-sub-15', render: () => 'Inscreva-se hoje e acompanhe cada novo clipe' },
    { id: 'pt-sub-16', render: () => 'Se essa canção tocou você, inscreva-se no canal' },
    { id: 'pt-sub-17', render: () => 'Apoie o canal: inscreva-se e compartilhe' },
    { id: 'pt-sub-18', render: () => 'Fique pertinho dos próximos lançamentos · Inscreva-se' },
    { id: 'pt-sub-19', render: () => 'Inscreva-se e venha ouvir a sequência completa' },
    { id: 'pt-sub-20', render: () => 'Clique em Inscrever-se para mais momentos como esse' },
    { id: 'pt-sub-21', render: () => 'Seu lugar é aqui — inscreva-se no canal' },
    { id: 'pt-sub-22', render: () => 'Receba cada nova faixa primeiro: inscreva-se' },
    { id: 'pt-sub-23', render: () => 'Inscreva-se e leve essa trilha com você' },
    { id: 'pt-sub-24', requiresArtist: true, render: ({ artist }) => `Inscreva-se para acompanhar tudo de ${artist}` },
  ],
  badges: [
    { id: 'pt-bg-01', text: 'INSCREVA-SE NO CANAL' },
    { id: 'pt-bg-02', text: 'INSCREVA-SE' },
    { id: 'pt-bg-03', text: 'ATIVE O SININHO' },
    { id: 'pt-bg-04', text: 'FAÇA PARTE DO CANAL' },
    { id: 'pt-bg-05', text: 'OUÇA COMPLETA' },
    { id: 'pt-bg-06', text: 'ACOMPANHE O CANAL' },
    { id: 'pt-bg-07', text: 'VER VÍDEO COMPLETO' },
    { id: 'pt-bg-08', text: 'TOQUE EM INSCREVER-SE' },
    { id: 'pt-bg-09', text: 'SEJA INSCRITO' },
    { id: 'pt-bg-10', text: 'CONFERIR NO CANAL' },
    { id: 'pt-bg-11', text: 'PRÓXIMOS LANÇAMENTOS' },
    { id: 'pt-bg-12', text: 'ENTRAR PARA O CANAL' },
    { id: 'pt-bg-13', text: 'NO CANAL OFICIAL' },
    { id: 'pt-bg-14', text: 'INSCREVA-SE AGORA' },
  ],
}

const EN_BANK: LanguageCopyBank = {
  eyebrows: [
    { id: 'en-ey-1', render: () => 'FULL VERSION' },
    { id: 'en-ey-2', render: () => 'OUT NOW ON THE CHANNEL' },
    { id: 'en-ey-3', render: () => 'KEEP LISTENING' },
    { id: 'en-ey-4', render: () => 'WATCH IN FULL' },
    { id: 'en-ey-5', render: () => 'OFFICIAL CHANNEL' },
    { id: 'en-ey-6', render: () => 'UNINTERRUPTED VERSION' },
    { id: 'en-ey-7', render: () => 'FULL RELEASE' },
    { id: 'en-ey-8', requiresArtist: true, render: ({ artist }) => `${(artist ?? '').toUpperCase()} · OFFICIAL` },
  ],
  fullSong: [
    { id: 'en-fs-01', render: () => 'The full song is waiting for you on the channel' },
    { id: 'en-fs-02', requiresSong: true, render: ({ song }) => `Listen to “${song}” in full on the channel` },
    { id: 'en-fs-03', render: () => 'That was just a glimpse — hear the full song on our channel' },
    { id: 'en-fs-04', render: () => 'Watch the complete music video now on the channel' },
    { id: 'en-fs-05', render: () => 'Continue listening to the full track on the channel' },
    { id: 'en-fs-06', render: () => 'Experience the full song from start to finish on our channel' },
    { id: 'en-fs-07', requiresSong: true, render: ({ song }) => `The complete video for “${song}” is live now` },
    { id: 'en-fs-08', render: () => 'Don’t stop here — the full song is live on the channel' },
    { id: 'en-fs-09', render: () => 'Press play on the full performance over on the channel' },
    { id: 'en-fs-10', render: () => 'Want to hear the rest? Watch the full version on our channel' },
    { id: 'en-fs-11', requiresArtist: true, render: ({ artist }) => `Full song now streaming on ${artist}’s channel` },
    { id: 'en-fs-12', render: () => 'Head to the channel for the complete song' },
    { id: 'en-fs-13', render: () => 'Every verse, every note — full version on the channel' },
    { id: 'en-fs-14', render: () => 'The complete track is out now on the channel' },
  ],
  subscribe: [
    { id: 'en-sub-01', render: () => 'Subscribe so you never miss the next release' },
    { id: 'en-sub-02', render: () => 'Join the channel — hit Subscribe now' },
    { id: 'en-sub-03', render: () => 'Subscribe and tap the bell for new music' },
    { id: 'en-sub-04', render: () => 'Stay close for every premiere — subscribe today' },
    { id: 'en-sub-05', render: () => 'Enjoyed this moment? Subscribe to hear more' },
    { id: 'en-sub-06', render: () => 'Be part of the journey — subscribe to the channel' },
    { id: 'en-sub-07', render: () => 'Turn on notifications and subscribe for upcoming songs' },
    { id: 'en-sub-08', render: () => 'Hit Subscribe and hear every new track first' },
    { id: 'en-sub-09', render: () => 'If this song moved you, subscribe to the channel' },
    { id: 'en-sub-10', render: () => 'New music is on the way — subscribe now' },
    { id: 'en-sub-11', render: () => 'Support the channel: subscribe and share' },
    { id: 'en-sub-12', requiresArtist: true, render: ({ artist }) => `Subscribe to follow every release from ${artist}` },
  ],
  badges: [
    { id: 'en-bg-01', text: 'SUBSCRIBE NOW' },
    { id: 'en-bg-02', text: 'SUBSCRIBE TO THE CHANNEL' },
    { id: 'en-bg-03', text: 'TAP THE BELL' },
    { id: 'en-bg-04', text: 'WATCH FULL VIDEO' },
    { id: 'en-bg-05', text: 'JOIN THE CHANNEL' },
    { id: 'en-bg-06', text: 'HEAR THE FULL SONG' },
    { id: 'en-bg-07', text: 'NEW RELEASES FIRST' },
    { id: 'en-bg-08', text: 'OFFICIAL CHANNEL' },
  ],
}

const ES_BANK: LanguageCopyBank = {
  eyebrows: [
    { id: 'es-ey-1', render: () => 'VERSIÓN COMPLETA' },
    { id: 'es-ey-2', render: () => 'DISPONIBLE EN EL CANAL' },
    { id: 'es-ey-3', render: () => 'SIGUE ESCUCHANDO' },
    { id: 'es-ey-4', render: () => 'MÍRALO COMPLETO' },
    { id: 'es-ey-5', render: () => 'CANAL OFICIAL' },
    { id: 'es-ey-6', render: () => 'SIN CORTES' },
    { id: 'es-ey-7', render: () => 'ESTRENO COMPLETO' },
    { id: 'es-ey-8', requiresArtist: true, render: ({ artist }) => `${(artist ?? '').toUpperCase()} · OFICIAL` },
  ],
  fullSong: [
    { id: 'es-fs-01', render: () => 'La canción completa ya está disponible en el canal' },
    { id: 'es-fs-02', requiresSong: true, render: ({ song }) => `Escucha “${song}” completa en el canal` },
    { id: 'es-fs-03', render: () => 'Esto fue solo un adelanto — escúchala entera en el canal' },
    { id: 'es-fs-04', render: () => 'Mira el video musical completo ahora en el canal' },
    { id: 'es-fs-05', render: () => 'Sigue escuchando la canción entera en nuestro canal' },
    { id: 'es-fs-06', render: () => '¿Quieres escuchar el resto? Ya está completa en el canal' },
    { id: 'es-fs-07', requiresSong: true, render: ({ song }) => `El video completo de “${song}” te espera en el canal` },
    { id: 'es-fs-08', render: () => 'No te quedes a medias — escúchala completa en el canal' },
    { id: 'es-fs-09', render: () => 'De principio a fin: canción completa en el canal' },
    { id: 'es-fs-10', render: () => 'Dale play a la versión completa en el canal oficial' },
    { id: 'es-fs-11', requiresArtist: true, render: ({ artist }) => `Canción completa en el canal de ${artist}` },
    { id: 'es-fs-12', render: () => 'Entra al canal y disfruta la canción entera' },
  ],
  subscribe: [
    { id: 'es-sub-01', render: () => 'Suscríbete para no perderte los próximos estrenos' },
    { id: 'es-sub-02', render: () => 'Forma parte del canal — suscríbete ahora' },
    { id: 'es-sub-03', render: () => 'Suscríbete y activa la campanita para nueva música' },
    { id: 'es-sub-04', render: () => 'Acompaña cada lanzamiento: suscríbete al canal' },
    { id: 'es-sub-05', render: () => '¿Te llegó este momento? Suscríbete para escuchar más' },
    { id: 'es-sub-06', render: () => 'Activa las notificaciones y suscríbete para más videos' },
    { id: 'es-sub-07', render: () => 'Toca Suscribirse y escucha cada estreno primero' },
    { id: 'es-sub-08', render: () => 'Si esta canción te tocó, suscríbete al canal' },
    { id: 'es-sub-09', render: () => 'Nuevas canciones muy pronto — suscríbete ahora' },
    { id: 'es-sub-10', render: () => 'Apoya el canal: suscríbete y comparte' },
    { id: 'es-sub-11', render: () => 'Únete a nuestra comunidad — suscríbete al canal' },
    { id: 'es-sub-12', requiresArtist: true, render: ({ artist }) => `Suscríbete para seguir todo lo nuevo de ${artist}` },
  ],
  badges: [
    { id: 'es-bg-01', text: 'SUSCRÍBETE AL CANAL' },
    { id: 'es-bg-02', text: 'SUSCRÍBETE' },
    { id: 'es-bg-03', text: 'ACTIVA LA CAMPANITA' },
    { id: 'es-bg-04', text: 'VER VIDEO COMPLETO' },
    { id: 'es-bg-05', text: 'ESCUCHA COMPLETA' },
    { id: 'es-bg-06', text: 'ÚNETE AL CANAL' },
    { id: 'es-bg-07', text: 'PRÓXIMOS ESTRENOS' },
    { id: 'es-bg-08', text: 'CANAL OFICIAL' },
  ],
}

const DE_BANK: LanguageCopyBank = {
  eyebrows: [
    { id: 'de-ey-1', render: () => 'VOLLE VERSION' },
    { id: 'de-ey-2', render: () => 'JETZT AUF DEM KANAL' },
    { id: 'de-ey-3', render: () => 'WEITERHÖREN' },
    { id: 'de-ey-4', render: () => 'KOMPLETT ANSEHEN' },
    { id: 'de-ey-5', render: () => 'OFFIZIELLER KANAL' },
    { id: 'de-ey-6', render: () => 'IN VOLLER LÄNGE' },
    { id: 'de-ey-7', requiresArtist: true, render: ({ artist }) => `${(artist ?? '').toUpperCase()} · OFFIZIELL` },
  ],
  fullSong: [
    { id: 'de-fs-01', render: () => 'Das komplette Lied wartet jetzt auf dem Kanal' },
    { id: 'de-fs-02', requiresSong: true, render: ({ song }) => `Höre „${song}“ komplett auf dem Kanal` },
    { id: 'de-fs-03', render: () => 'Das war nur ein Ausschnitt — hör den ganzen Song auf dem Kanal' },
    { id: 'de-fs-04', render: () => 'Sieh dir jetzt das vollständige Musikvideo auf dem Kanal an' },
    { id: 'de-fs-05', render: () => 'Von Anfang bis Ende — die volle Version ist auf dem Kanal' },
    { id: 'de-fs-06', render: () => 'Lust auf mehr? Der ganze Song ist jetzt online' },
    { id: 'de-fs-07', requiresSong: true, render: ({ song }) => `Die vollständige Aufnahme von „${song}“ ist auf dem Kanal` },
    { id: 'de-fs-08', render: () => 'Hör jetzt ungekürzt weiter auf dem offiziellen Kanal' },
    { id: 'de-fs-09', render: () => 'Das ganze Video erwartet dich auf unserem Kanal' },
    { id: 'de-fs-10', requiresArtist: true, render: ({ artist }) => `Der ganze Song auf dem Kanal von ${artist}` },
    { id: 'de-fs-11', render: () => 'Schau auf dem Kanal vorbei für das komplette Lied' },
    { id: 'de-fs-12', render: () => 'Die komplette Version ist jetzt für dich bereit' },
  ],
  subscribe: [
    { id: 'de-sub-01', render: () => 'Abonniere den Kanal und verpasse keine neue Musik' },
    { id: 'de-sub-02', render: () => 'Werde Teil des Kanals — jetzt abonnieren' },
    { id: 'de-sub-03', render: () => 'Abonnieren & Glocke aktivieren für neue Songs' },
    { id: 'de-sub-04', render: () => 'Bleib bei jeder Premiere dabei — abonniere jetzt' },
    { id: 'de-sub-05', render: () => 'Hat dir dieser Moment gefallen? Abonniere für mehr' },
    { id: 'de-sub-06', render: () => 'Aktiviere Benachrichtigungen und abonniere den Kanal' },
    { id: 'de-sub-07', render: () => 'Klick auf Abonnieren und höre jeden neuen Song zuerst' },
    { id: 'de-sub-08', render: () => 'Wenn dich dieses Lied berührt hat, abonniere den Kanal' },
    { id: 'de-sub-09', render: () => 'Neue Lieder sind unterwegs — jetzt abonnieren' },
    { id: 'de-sub-10', render: () => 'Unterstütze den Kanal: abonnieren und teilen' },
  ],
  badges: [
    { id: 'de-bg-01', text: 'KANAL ABONNIEREN' },
    { id: 'de-bg-02', text: 'ABONNIEREN' },
    { id: 'de-bg-03', text: 'GLOCKE AKTIVIEREN' },
    { id: 'de-bg-04', text: 'GANZES VIDEO ANSEHEN' },
    { id: 'de-bg-05', text: 'VOLLSTÄNDIG HÖREN' },
    { id: 'de-bg-06', text: 'JETZT ABONNIEREN' },
    { id: 'de-bg-07', text: 'NEUE SONGS ZUERST' },
    { id: 'de-bg-08', text: 'OFFIZIELLER KANAL' },
  ],
}

const FR_BANK: LanguageCopyBank = {
  eyebrows: [
    { id: 'fr-ey-1', render: () => 'VERSION COMPLÈTE' },
    { id: 'fr-ey-2', render: () => 'DISPONIBLE SUR LA CHAÎNE' },
    { id: 'fr-ey-3', render: () => 'CONTINUER L’ÉCOUTE' },
    { id: 'fr-ey-4', render: () => 'VOIR EN INTÉGRALITÉ' },
    { id: 'fr-ey-5', render: () => 'CHAÎNE OFFICIELLE' },
    { id: 'fr-ey-6', requiresArtist: true, render: ({ artist }) => `${(artist ?? '').toUpperCase()} · OFFICIEL` },
  ],
  fullSong: [
    { id: 'fr-fs-01', render: () => 'La chanson complète vous attend sur la chaîne' },
    { id: 'fr-fs-02', requiresSong: true, render: ({ song }) => `Écoutez « ${song} » en entier sur la chaîne` },
    { id: 'fr-fs-03', render: () => 'Ce n’était qu’un extrait — écoutez le titre complet sur la chaîne' },
    { id: 'fr-fs-04', render: () => 'Regardez le clip complet dès maintenant sur la chaîne' },
    { id: 'fr-fs-05', render: () => 'Du début à la fin : version intégrale sur la chaîne' },
    { id: 'fr-fs-06', render: () => 'Envie d’entendre la suite ? Tout est sur la chaîne' },
    { id: 'fr-fs-07', render: () => 'Poursuivez l’écoute du morceau entier sur la chaîne officielle' },
    { id: 'fr-fs-08', render: () => 'Le titre complet est déjà en ligne sur la chaîne' },
    { id: 'fr-fs-09', requiresArtist: true, render: ({ artist }) => `Chanson complète sur la chaîne de ${artist}` },
    { id: 'fr-fs-10', render: () => 'Découvrez l’interprétation complète sur la chaîne' },
  ],
  subscribe: [
    { id: 'fr-sub-01', render: () => 'Abonnez-vous pour ne manquer aucune nouvelle sortie' },
    { id: 'fr-sub-02', render: () => 'Rejoignez la chaîne — abonnez-vous maintenant' },
    { id: 'fr-sub-03', render: () => 'Abonnez-vous et activez la cloche pour plus de musique' },
    { id: 'fr-sub-04', render: () => 'Suivez chaque première : abonnez-vous à la chaîne' },
    { id: 'fr-sub-05', render: () => 'Ce moment vous a touché ? Abonnez-vous pour la suite' },
    { id: 'fr-sub-06', render: () => 'Cliquez sur S’abonner et découvrez chaque titre en premier' },
    { id: 'fr-sub-07', render: () => 'Soutenez la chaîne : abonnez-vous et partagez' },
    { id: 'fr-sub-08', render: () => 'De nouvelles chansons arrivent — abonnez-vous' },
  ],
  badges: [
    { id: 'fr-bg-01', text: 'ABONNEZ-VOUS' },
    { id: 'fr-bg-02', text: 'REJOINDRE LA CHAÎNE' },
    { id: 'fr-bg-03', text: 'ACTIVER LA CLOCHE' },
    { id: 'fr-bg-04', text: 'VOIR LE CLIP COMPLET' },
    { id: 'fr-bg-05', text: 'ÉCOUTER EN ENTIER' },
    { id: 'fr-bg-06', text: 'CHAÎNE OFFICIELLE' },
  ],
}

const IT_BANK: LanguageCopyBank = {
  eyebrows: [
    { id: 'it-ey-1', render: () => 'VERSIONE COMPLETA' },
    { id: 'it-ey-2', render: () => 'DISPONIBILE SUL CANALE' },
    { id: 'it-ey-3', render: () => 'CONTINUA AD ASCOLTARE' },
    { id: 'it-ey-4', render: () => 'GUARDA PER INTERO' },
    { id: 'it-ey-5', render: () => 'CANALE UFFICIALE' },
    { id: 'it-ey-6', requiresArtist: true, render: ({ artist }) => `${(artist ?? '').toUpperCase()} · UFFICIALE` },
  ],
  fullSong: [
    { id: 'it-fs-01', render: () => 'La canzone completa ti aspetta sul canale' },
    { id: 'it-fs-02', requiresSong: true, render: ({ song }) => `Ascolta “${song}” per intero sul canale` },
    { id: 'it-fs-03', render: () => 'Era solo un assaggio — ascolta il brano completo sul canale' },
    { id: 'it-fs-04', render: () => 'Guarda ora il video completo sul canale' },
    { id: 'it-fs-05', render: () => 'Dalla prima all’ultima nota: versione completa sul canale' },
    { id: 'it-fs-06', render: () => 'Vuoi sentire il resto? Il brano intero è già sul canale' },
    { id: 'it-fs-07', render: () => 'Continua l’ascolto del brano completo sul canale ufficiale' },
    { id: 'it-fs-08', render: () => 'Il video integrale è già online sul canale' },
    { id: 'it-fs-09', requiresArtist: true, render: ({ artist }) => `Canzone completa sul canale di ${artist}` },
    { id: 'it-fs-10', render: () => 'Entra nel canale e ascolta la canzone per intero' },
  ],
  subscribe: [
    { id: 'it-sub-01', render: () => 'Iscriviti per non perdere le prossime uscite' },
    { id: 'it-sub-02', render: () => 'Entra a far parte del canale — iscriviti ora' },
    { id: 'it-sub-03', render: () => 'Iscriviti e attiva la campanella per nuova musica' },
    { id: 'it-sub-04', render: () => 'Segui ogni nuova uscita: iscriviti al canale' },
    { id: 'it-sub-05', render: () => 'Ti ha emozionato? Iscriviti per ascoltare di più' },
    { id: 'it-sub-06', render: () => 'Tocca Iscriviti e ascolta ogni brano in anteprima' },
    { id: 'it-sub-07', render: () => 'Sostieni il canale: iscriviti e condividi' },
    { id: 'it-sub-08', render: () => 'Nuove canzoni in arrivo — iscriviti adesso' },
  ],
  badges: [
    { id: 'it-bg-01', text: 'ISCRIVITI AL CANALE' },
    { id: 'it-bg-02', text: 'ISCRIVITI ORA' },
    { id: 'it-bg-03', text: 'ATTIVA LA CAMPANELLA' },
    { id: 'it-bg-04', text: 'GUARDA IL VIDEO COMPLETO' },
    { id: 'it-bg-05', text: 'ASCOLTA PER INTERO' },
    { id: 'it-bg-06', text: 'CANALE UFFICIALE' },
  ],
}

const COPY_BANKS: Record<CutOutroLanguage, LanguageCopyBank> = {
  'pt-BR': PT_BR_BANK,
  en: EN_BANK,
  es: ES_BANK,
  de: DE_BANK,
  fr: FR_BANK,
  it: IT_BANK,
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

/**
 * Calcula tempos seguros e harmônicos de fade (imagem + música) e exibição do cartão final
 * preservando exatamente a duração selecionada do Short ou corte 16:9.
 */
export function computeCutOutroTiming(rawDurationSec: number): CutOutroTiming | null {
  if (!Number.isFinite(rawDurationSec) || rawDurationSec < 0.6) return null
  const total = round3(rawDurationSec)

  let outroSpan: number
  if (total >= 25) {
    outroSpan = 4.2
  } else if (total >= 12) {
    outroSpan = Math.min(3.8, Math.max(2.9, total * 0.24))
  } else if (total >= 4) {
    outroSpan = Math.min(3.0, total * 0.38)
  } else {
    outroSpan = Math.max(0.45, total * 0.48)
  }

  outroSpan = Math.min(outroSpan, total * 0.65)

  const videoFadeDurationSec = round3(Math.max(0.18, Math.min(2.5, outroSpan * 0.58)))
  const videoFadeStartSec = round3(Math.max(0, total - outroSpan))

  const audioFadeDurationSec = round3(Math.max(0.2, Math.min(3.5, outroSpan * 0.86)))
  const audioFadeStartSec = round3(Math.max(0, total - audioFadeDurationSec))

  const endPad = total >= 4 ? 0.04 : 0.02
  const cardStartSec = round3(Math.max(0, total - outroSpan * 0.88))
  const cardEndSec = round3(Math.max(cardStartSec + 0.3, total - endPad))
  const clampedCardEnd = round3(Math.min(total, cardEndSec))
  const cardDurationSec = round3(Math.max(0.28, clampedCardEnd - cardStartSec))

  const cardFadeInSec = round3(Math.min(0.55, Math.max(0.08, cardDurationSec * 0.17)))
  const cardFadeOutSec = round3(Math.min(0.5, Math.max(0.08, cardDurationSec * 0.15)))

  return {
    totalDurationSec: total,
    videoFadeStartSec,
    videoFadeDurationSec,
    audioFadeStartSec,
    audioFadeDurationSec,
    cardStartSec,
    cardEndSec: clampedCardEnd,
    cardDurationSec,
    cardFadeInSec,
    cardFadeOutSec,
  }
}

export function normalizeOutroLanguage(raw: string | null | undefined): CutOutroLanguage {
  const lower = (raw ?? '').trim().toLowerCase()
  if (!lower) return 'pt-BR'
  if (lower.startsWith('pt') || lower.includes('portug') || lower.includes('brazil')) return 'pt-BR'
  if (lower.startsWith('en') || lower.includes('engl') || lower.includes('ingl')) return 'en'
  if (lower.startsWith('es') || lower.includes('span') || lower.includes('espan')) return 'es'
  if (lower.startsWith('de') || lower.includes('germ') || lower.includes('deut') || lower.includes('alem')) return 'de'
  if (lower.startsWith('fr') || lower.includes('fren') || lower.includes('franc')) return 'fr'
  if (lower.startsWith('it') || lower.includes('ital')) return 'it'
  return 'pt-BR'
}

const TECHNICAL_TITLE_PATTERN =
  /^(vid|img|mov|clip|short|render|export|output|video|audio|track|master|projeto|untitled|sem[\s_-]*t[ií]tulo|final|teste|test|corte|trecho)[\s_-]*(\d+.*)?$/i

export function sanitizeOutroDisplayTitle(raw: string | null | undefined): string | null {
  if (!raw) return null
  let cleaned = raw
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/\s*-\s*trecho\s+\d.*$/i, '')
    .replace(/\s*-\s*v\d+\s*$/i, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned || cleaned.length < 2 || cleaned.length > 42) return null
  if (TECHNICAL_TITLE_PATTERN.test(cleaned)) return null
  if (/^\d{4,}/.test(cleaned)) return null
  cleaned = cleaned.replace(/^["'“”]+|["'“”]+$/g, '').trim()
  return cleaned.length >= 2 ? cleaned : null
}

export function sanitizeOutroArtistName(raw: string | null | undefined): string | null {
  if (!raw) return null
  const cleaned = raw.replace(/\s+/g, ' ').trim()
  if (!cleaned || cleaned.length < 2 || cleaned.length > 36) return null
  if (TECHNICAL_TITLE_PATTERN.test(cleaned)) return null
  return cleaned
}

function defaultRandomIndex(max: number): number {
  if (max <= 1) return 0
  return Math.floor(Math.random() * max)
}

function pickAntiRepeat<T extends { id: string }>(input: {
  pool: readonly T[]
  sameProjectIds: ReadonlySet<string>
  channelRecentIds: readonly string[]
  globalRecentIds: readonly string[]
  channelWindow: number
  globalWindow: number
  randomIndex: (max: number) => number
}): T {
  const { pool, sameProjectIds, channelRecentIds, globalRecentIds, channelWindow, globalWindow, randomIndex } = input
  if (pool.length <= 1) return pool[0]!

  const recentChannel = new Set(channelRecentIds.slice(-channelWindow))
  const recentGlobal = new Set(globalRecentIds.slice(-globalWindow))

  const tiers: Array<(item: T) => boolean> = [
    (item) => !sameProjectIds.has(item.id) && !recentChannel.has(item.id) && !recentGlobal.has(item.id),
    (item) => !sameProjectIds.has(item.id) && !recentChannel.has(item.id),
    (item) => !sameProjectIds.has(item.id) && !recentGlobal.has(item.id),
    (item) => !sameProjectIds.has(item.id),
    (item) => !recentChannel.has(item.id),
    (item) => !recentGlobal.has(item.id),
    (item) => item.id !== globalRecentIds.at(-1) && item.id !== channelRecentIds.at(-1),
  ]

  for (const predicate of tiers) {
    const candidates = pool.filter(predicate)
    if (candidates.length > 0) {
      return candidates[randomIndex(candidates.length) % candidates.length]!
    }
  }

  return pool[randomIndex(pool.length) % pool.length]!
}

export function aspectFromDimensions(width: number, height: number): CutOutroAspect {
  if (height > width * 1.1) return '9:16'
  if (width > height * 1.1) return '16:9'
  return '1:1'
}

/**
 * Seleciona uma combinação inédita de visual, frases ("música completa no canal" + pedido de inscrição),
 * badge e ícone, evitando repetições no mesmo projeto, no mesmo canal e globalmente.
 */
export function selectFreshCutOutroSpec(input: {
  aspect: CutOutroAspect
  language?: string | null
  artistName?: string | null
  songTitle?: string | null
  channelId?: string | null
  projectId?: string | null
  history?: readonly CutOutroHistoryEntry[]
  randomIndex?: (max: number) => number
}): CutOutroSpec {
  const language = normalizeOutroLanguage(input.language)
  const bank = COPY_BANKS[language]
  const songLabel = sanitizeOutroDisplayTitle(input.songTitle)
  const artistLabel = sanitizeOutroArtistName(input.artistName)
  const history = input.history ?? []
  const rand = input.randomIndex ?? defaultRandomIndex

  const sameProject = input.projectId
    ? history.filter((entry) => entry.projectId === input.projectId)
    : []
  const sameChannel = input.channelId
    ? history.filter((entry) => entry.channelId === input.channelId)
    : []

  const eligibleEyebrows = bank.eyebrows.filter(
    (item) => (!item.requiresSong || Boolean(songLabel)) && (!item.requiresArtist || Boolean(artistLabel)),
  )
  const eligibleFullSong = bank.fullSong.filter(
    (item) => (!item.requiresSong || Boolean(songLabel)) && (!item.requiresArtist || Boolean(artistLabel)),
  )
  const eligibleSubscribe = bank.subscribe.filter(
    (item) => (!item.requiresSong || Boolean(songLabel)) && (!item.requiresArtist || Boolean(artistLabel)),
  )

  const usedCombos = new Set(history.map((h) => h.comboSignature))

  const templatePool = CUT_OUTRO_TEMPLATES.map((id) => ({ id }))
  const iconPool = CUT_OUTRO_ICONS.map((id) => ({ id }))

  let chosenTemplate = pickAntiRepeat({
    pool: templatePool,
    sameProjectIds: new Set(sameProject.map((e) => e.templateId)),
    channelRecentIds: sameChannel.map((e) => e.templateId),
    globalRecentIds: history.map((e) => e.templateId),
    channelWindow: 6,
    globalWindow: 5,
    randomIndex: rand,
  }).id as CutOutroTemplateId

  let chosenFullSong = pickAntiRepeat({
    pool: eligibleFullSong,
    sameProjectIds: new Set(sameProject.map((e) => e.fullSongId)),
    channelRecentIds: sameChannel.map((e) => e.fullSongId),
    globalRecentIds: history.map((e) => e.fullSongId),
    channelWindow: Math.max(6, Math.floor(eligibleFullSong.length * 0.72)),
    globalWindow: Math.max(5, Math.floor(eligibleFullSong.length * 0.55)),
    randomIndex: rand,
  })

  let chosenSubscribe = pickAntiRepeat({
    pool: eligibleSubscribe,
    sameProjectIds: new Set(sameProject.map((e) => e.subscribeId)),
    channelRecentIds: sameChannel.map((e) => e.subscribeId),
    globalRecentIds: history.map((e) => e.subscribeId),
    channelWindow: Math.max(6, Math.floor(eligibleSubscribe.length * 0.72)),
    globalWindow: Math.max(5, Math.floor(eligibleSubscribe.length * 0.55)),
    randomIndex: rand,
  })

  let chosenBadge = pickAntiRepeat({
    pool: bank.badges,
    sameProjectIds: new Set(sameProject.map((e) => e.badgeId)),
    channelRecentIds: sameChannel.map((e) => e.badgeId),
    globalRecentIds: history.map((e) => e.badgeId),
    channelWindow: Math.max(4, Math.floor(bank.badges.length * 0.65)),
    globalWindow: Math.max(3, Math.floor(bank.badges.length * 0.5)),
    randomIndex: rand,
  })

  const chosenEyebrow = pickAntiRepeat({
    pool: eligibleEyebrows,
    sameProjectIds: new Set(sameProject.map((e) => e.eyebrowId)),
    channelRecentIds: sameChannel.map((e) => e.eyebrowId),
    globalRecentIds: history.map((e) => e.eyebrowId),
    channelWindow: Math.max(4, Math.floor(eligibleEyebrows.length * 0.65)),
    globalWindow: Math.max(3, Math.floor(eligibleEyebrows.length * 0.45)),
    randomIndex: rand,
  })

  const chosenIcon = pickAntiRepeat({
    pool: iconPool,
    sameProjectIds: new Set(sameProject.map((e) => e.iconId)),
    channelRecentIds: sameChannel.map((e) => e.iconId),
    globalRecentIds: history.map((e) => e.iconId),
    channelWindow: 4,
    globalWindow: 3,
    randomIndex: rand,
  }).id as CutOutroIconId

  const variantPool = [0, 1, 2].map((v) => ({ id: String(v), value: v }))
  const chosenVariant = pickAntiRepeat({
    pool: variantPool,
    sameProjectIds: new Set(sameProject.map((e) => String(e.accentVariant))),
    channelRecentIds: sameChannel.map((e) => String(e.accentVariant)),
    globalRecentIds: history.map((e) => String(e.accentVariant)),
    channelWindow: 2,
    globalWindow: 2,
    randomIndex: rand,
  }).value

  let comboSignature = `${chosenTemplate}|${chosenFullSong.id}|${chosenSubscribe.id}|${chosenBadge.id}`
  // Garante combinação inédita mesmo em histórico cheio
  for (let attempt = 0; attempt < 12 && usedCombos.has(comboSignature); attempt += 1) {
    chosenTemplate = CUT_OUTRO_TEMPLATES[(CUT_OUTRO_TEMPLATES.indexOf(chosenTemplate) + attempt + 1) % CUT_OUTRO_TEMPLATES.length]!
    chosenFullSong = eligibleFullSong[(eligibleFullSong.indexOf(chosenFullSong) + attempt + 1) % eligibleFullSong.length]!
    chosenSubscribe = eligibleSubscribe[(eligibleSubscribe.indexOf(chosenSubscribe) + attempt + 2) % eligibleSubscribe.length]!
    chosenBadge = bank.badges[(bank.badges.indexOf(chosenBadge) + attempt + 1) % bank.badges.length]!
    comboSignature = `${chosenTemplate}|${chosenFullSong.id}|${chosenSubscribe.id}|${chosenBadge.id}`
  }

  const ctx = { song: songLabel, artist: artistLabel }
  const eyebrowText = chosenEyebrow.render(ctx)
  const fullSongText = chosenFullSong.render(ctx)
  const subscribeText = chosenSubscribe.render(ctx)

  return {
    id: `${chosenTemplate}-${chosenFullSong.id}-${chosenSubscribe.id}`,
    language,
    aspect: input.aspect,
    templateId: chosenTemplate,
    iconId: chosenIcon,
    accentVariant: chosenVariant,
    eyebrowId: chosenEyebrow.id,
    eyebrowText,
    fullSongId: chosenFullSong.id,
    fullSongText,
    subscribeId: chosenSubscribe.id,
    subscribeText,
    badgeId: chosenBadge.id,
    badgeText: chosenBadge.text,
    artistLabel,
    songLabel,
    comboSignature,
  }
}

export function appendCutOutroHistory(
  history: readonly CutOutroHistoryEntry[],
  spec: CutOutroSpec,
  meta: { channelId: string | null; projectId: string | null; now?: number },
  maxEntries = 80,
): CutOutroHistoryEntry[] {
  const entry: CutOutroHistoryEntry = {
    createdAt: meta.now ?? Date.now(),
    channelId: meta.channelId,
    projectId: meta.projectId,
    aspect: spec.aspect,
    templateId: spec.templateId,
    iconId: spec.iconId,
    accentVariant: spec.accentVariant,
    eyebrowId: spec.eyebrowId,
    fullSongId: spec.fullSongId,
    subscribeId: spec.subscribeId,
    badgeId: spec.badgeId,
    comboSignature: spec.comboSignature,
  }
  const next = [...history, entry]
  return next.length > maxEntries ? next.slice(next.length - maxEntries) : next
}

export function resolveTemplatePalette(spec: Pick<CutOutroSpec, 'templateId' | 'accentVariant'>): CutOutroTemplatePalette {
  const variants = CUT_OUTRO_TEMPLATE_PALETTES[spec.templateId]
  return variants[Math.abs(spec.accentVariant) % variants.length] ?? variants[0]!
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function renderIconSvg(iconId: CutOutroIconId, sizePx: number, color: string): string {
  const s = Math.max(14, Math.round(sizePx))
  const common = `width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"`
  switch (iconId) {
    case 'play-circle':
      return `<svg ${common}><circle cx="12" cy="12" r="9.5"/><polygon points="10,8.2 16.5,12 10,15.8" fill="${color}" stroke="none"/></svg>`
    case 'bell':
      return `<svg ${common}><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`
    case 'music-note':
      return `<svg ${common}><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`
    case 'soundwave':
      return `<svg ${common}><line x1="4" y1="10" x2="4" y2="14"/><line x1="8" y1="6" x2="8" y2="18"/><line x1="12" y1="3.5" x2="12" y2="20.5"/><line x1="16" y1="7" x2="16" y2="17"/><line x1="20" y1="10" x2="20" y2="14"/></svg>`
    case 'disc':
      return `<svg ${common}><circle cx="12" cy="12" r="9.5"/><circle cx="12" cy="12" r="3"/><path d="M12 5.5a6.5 6.5 0 0 1 6.5 6.5"/></svg>`
    case 'sparkles':
      return `<svg ${common}><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" fill="${color}" stroke="none"/><circle cx="19" cy="18" r="1.4" fill="${color}" stroke="none"/><circle cx="5.5" cy="5.5" r="1.1" fill="${color}" stroke="none"/></svg>`
  }
}

function renderTopOrnament(
  templateId: CutOutroTemplateId,
  iconId: CutOutroIconId,
  accent: string,
  accentSoft: string,
  px: (n: number) => string,
  scale: number,
): string {
  const iconSvg = renderIconSvg(iconId, Math.round(30 * scale), accent)
  switch (templateId) {
    case 'vinyl-card':
      return `<div class="ornament-badge">${renderIconSvg('disc', Math.round(34 * scale), accentSoft)}</div>`
    case 'amber-stage-glow':
      return `<div class="wave-ornament">${renderIconSvg('soundwave', Math.round(34 * scale), accent)}</div>`
    case 'crimson-premiere':
      return `<div class="premiere-dot-row"><span class="live-dot"></span><span class="premiere-tag">YOUTUBE</span></div>`
    case 'emerald-aurora':
      return `<div class="aurora-chip">${iconSvg}</div>`
    case 'midnight-slate':
      return `<div class="slate-icon">${iconSvg}</div>`
    case 'cinema-letterbox':
    case 'acoustic-minimal':
      return `<div class="minimal-rule" style="width:${px(64)};height:${px(3)};background:${accent};border-radius:99px;margin-bottom:${px(18)};"></div>`
    case 'editorial-spotlight':
    default:
      return `<div class="spotlight-crest">${iconSvg}</div>`
  }
}

/**
 * Monta HTML/CSS/SVG autocontido com fundo transparente (RGBA) para renderização
 * do cartão final em 9:16 (respeitando safe zones do YouTube Shorts), 16:9 ou 1:1.
 */
export function buildCutOutroCardHtml(
  spec: CutOutroSpec,
  size: { width: number; height: number },
): string {
  const width = Math.max(320, Math.round(size.width))
  const height = Math.max(320, Math.round(size.height))
  const isPortrait = height > width * 1.1
  const isSquare = !isPortrait && width <= height * 1.1
  const baseUnit = isPortrait ? width / 1080 : height / 1080
  const px = (n: number) => `${Math.max(1, Math.round(n * baseUnit))}px`
  const palette = resolveTemplatePalette(spec)

  const leftAligned = palette.align === 'left' && !isPortrait
  const headlineBase = isPortrait ? 60 : isSquare ? 52 : 58
  const headlineSize =
    spec.fullSongText.length <= 30
      ? px(headlineBase)
      : spec.fullSongText.length <= 44
        ? px(Math.round(headlineBase * 0.86))
        : px(Math.round(headlineBase * 0.74))
  const subBase = isPortrait ? 31 : isSquare ? 26 : 29
  const subSize =
    spec.subscribeText.length <= 44 ? px(subBase) : px(Math.round(subBase * 0.88))

  // Safe zones: no 9:16 mantemos o card no terço médio-superior (acima da barra inferior
  // do YouTube Shorts e centralizado com folga lateral para os ícones da direita).
  const padTop = isPortrait ? `${Math.round(height * 0.14)}px` : `${Math.round(height * 0.1)}px`
  const padBottom = isPortrait ? `${Math.round(height * 0.28)}px` : `${Math.round(height * 0.1)}px`
  const padLeft = isPortrait ? `${Math.round(width * 0.1)}px` : `${Math.round(width * 0.1)}px`
  const padRight = isPortrait ? `${Math.round(width * 0.1)}px` : `${Math.round(width * 0.1)}px`

  const headlineFontFamily =
    palette.headlineFont === 'serif'
      ? '"Instrument Serif", Georgia, "Times New Roman", serif'
      : '"Archivo", "Segoe UI", Arial, sans-serif'
  const headlineWeight = palette.headlineFont === 'serif' ? 400 : 700
  const headlineStyle = spec.templateId === 'acoustic-minimal' ? 'italic' : 'normal'

  const showFooterMeta = Boolean(spec.artistLabel || spec.songLabel)
  const footerParts: string[] = []
  if (spec.artistLabel && !spec.eyebrowText.toLowerCase().includes(spec.artistLabel.toLowerCase()) && !spec.fullSongText.toLowerCase().includes(spec.artistLabel.toLowerCase())) {
    footerParts.push(spec.artistLabel)
  }
  if (spec.songLabel && !spec.fullSongText.toLowerCase().includes(spec.songLabel.toLowerCase())) {
    footerParts.push(spec.songLabel)
  }
  const footerText = footerParts.join('  ·  ')
  const showDivider = spec.templateId !== 'cinema-letterbox' && spec.templateId !== 'acoustic-minimal'

  const pillIcon = renderIconSvg(
    spec.iconId === 'bell' || spec.templateId === 'crimson-premiere' ? 'bell' : spec.iconId,
    Math.round(24 * baseUnit),
    palette.pillTextHex,
  )

  const templateStyles = (() => {
    switch (spec.templateId) {
      case 'vinyl-card':
        return `
          .scrim {
            background: radial-gradient(ellipse 84% 72% at 50% 46%, rgba(16, 12, 15, 0.78) 0%, rgba(7, 6, 8, 0.56) 62%, rgba(4, 3, 5, 0.72) 100%);
          }
          .card {
            background: linear-gradient(155deg, rgba(24, 19, 22, 0.88), rgba(11, 9, 12, 0.92));
            border: ${px(2)} solid ${palette.accentHex}55;
            border-radius: ${px(34)};
            padding: ${px(isPortrait ? 58 : 54)} ${px(isPortrait ? 48 : 74)};
            box-shadow: 0 ${px(26)} ${px(72)} rgba(0, 0, 0, 0.7), inset 0 ${px(1)} 0 rgba(255,255,255,0.12);
          }
          .ornament-badge {
            width: ${px(68)};
            height: ${px(68)};
            border-radius: 50%;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            background: ${palette.accentHex}22;
            border: ${px(1.5)} solid ${palette.accentHex}88;
            margin-bottom: ${px(20)};
          }
        `
      case 'cinema-letterbox':
        return `
          .scrim {
            background: linear-gradient(180deg, rgba(6,5,5,0.72) 0%, rgba(8,7,6,0.52) 50%, rgba(6,5,5,0.78) 100%);
          }
          .card {
            border-top: ${px(2)} solid ${palette.accentHex}88;
            border-bottom: ${px(2)} solid ${palette.accentHex}55;
            padding: ${px(isPortrait ? 50 : 48)} ${px(isPortrait ? 20 : 28)};
            background: rgba(8, 7, 6, 0.44);
          }
        `
      case 'amber-stage-glow':
        return `
          .scrim {
            background:
              radial-gradient(ellipse 64% 46% at 50% 42%, rgba(28, 17, 7, 0.78) 0%, rgba(14, 9, 4, 0.72) 56%, rgba(5, 3, 2, 0.86) 100%);
          }
          .card {
            padding: ${px(40)} ${px(34)};
            background: radial-gradient(ellipse 80% 70% at 50% 30%, ${palette.accentHex}16 0%, transparent 72%);
          }
          .wave-ornament {
            margin-bottom: ${px(18)};
            filter: drop-shadow(0 0 ${px(14)} ${palette.accentHex}66);
          }
        `
      case 'midnight-slate':
        return `
          .scrim {
            background: radial-gradient(ellipse 78% 68% at 50% 45%, rgba(12, 22, 36, 0.78) 0%, rgba(6, 10, 18, 0.66) 64%, rgba(4, 6, 11, 0.82) 100%);
          }
          .card {
            position: relative;
            background: rgba(9, 15, 25, 0.72);
            border: ${px(1.5)} solid ${palette.accentHex}55;
            border-radius: ${px(22)};
            padding: ${px(isPortrait ? 54 : 50)} ${px(isPortrait ? 44 : 72)};
            box-shadow: 0 ${px(20)} ${px(64)} rgba(0, 0, 0, 0.65);
          }
          .slate-icon {
            margin-bottom: ${px(18)};
          }
        `
      case 'acoustic-minimal':
        return `
          .scrim {
            background: radial-gradient(ellipse 80% 70% at 48% 50%, rgba(12, 10, 8, 0.72) 0%, rgba(6, 5, 4, 0.62) 100%);
          }
          .card {
            ${leftAligned ? `border-left: ${px(4)} solid ${palette.accentHex}; padding: ${px(20)} 0 ${px(20)} ${px(44)};` : `padding: ${px(36)} ${px(24)};`}
          }
        `
      case 'crimson-premiere':
        return `
          .scrim {
            background: radial-gradient(ellipse 74% 64% at 50% 45%, rgba(28, 8, 10, 0.76) 0%, rgba(10, 5, 6, 0.68) 60%, rgba(5, 3, 4, 0.84) 100%);
          }
          .card {
            background: linear-gradient(180deg, rgba(22, 10, 12, 0.82), rgba(10, 6, 7, 0.88));
            border: ${px(1.5)} solid ${palette.accentHex}66;
            border-radius: ${px(28)};
            padding: ${px(isPortrait ? 54 : 50)} ${px(isPortrait ? 44 : 72)};
            box-shadow: 0 ${px(24)} ${px(68)} rgba(0, 0, 0, 0.72);
          }
          .premiere-dot-row {
            display: inline-flex;
            align-items: center;
            gap: ${px(10)};
            padding: ${px(7)} ${px(18)};
            border-radius: 999px;
            background: ${palette.accentHex}24;
            border: ${px(1)} solid ${palette.accentHex}77;
            margin-bottom: ${px(20)};
          }
          .live-dot {
            width: ${px(10)};
            height: ${px(10)};
            border-radius: 50%;
            background: ${palette.accentHex};
            box-shadow: 0 0 ${px(10)} ${palette.accentHex};
          }
          .premiere-tag {
            font-family: "Archivo", "Segoe UI", Arial, sans-serif;
            font-size: ${px(15)};
            font-weight: 700;
            letter-spacing: 0.26em;
            color: ${palette.accentSoftHex};
          }
        `
      case 'emerald-aurora':
        return `
          .scrim {
            background: radial-gradient(ellipse 74% 62% at 50% 44%, rgba(11, 34, 27, 0.78) 0%, rgba(6, 16, 13, 0.66) 62%, rgba(4, 9, 8, 0.82) 100%);
          }
          .card {
            background: rgba(7, 20, 16, 0.68);
            border: ${px(1.5)} solid ${palette.accentHex}52;
            border-radius: ${px(30)};
            padding: ${px(isPortrait ? 54 : 48)} ${px(isPortrait ? 44 : 68)};
          }
          .aurora-chip {
            width: ${px(62)};
            height: ${px(62)};
            border-radius: ${px(18)};
            display: inline-flex;
            align-items: center;
            justify-content: center;
            background: ${palette.accentHex}1F;
            border: ${px(1)} solid ${palette.accentHex}66;
            margin-bottom: ${px(18)};
          }
        `
      case 'editorial-spotlight':
      default:
        return `
          .scrim {
            background: radial-gradient(ellipse 76% 68% at 50% 48%, rgba(11, 9, 7, 0.78) 0%, rgba(7, 6, 4, 0.56) 62%, rgba(4, 3, 2, 0.74) 100%);
          }
          .card {
            padding: ${px(44)} ${px(36)};
          }
          .spotlight-crest {
            margin-bottom: ${px(18)};
            filter: drop-shadow(0 0 ${px(16)} ${palette.accentHex}55);
          }
        `
    }
  })()

  return `<!doctype html>
<html lang="${escapeHtml(spec.language)}">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: ${width}px;
    height: ${height}px;
    background: transparent !important;
    overflow: hidden;
    -webkit-font-smoothing: antialiased;
    text-rendering: geometricPrecision;
  }
  .scrim {
    width: ${width}px;
    height: ${height}px;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: ${padTop} ${padRight} ${padBottom} ${padLeft};
  }
  .card {
    width: 100%;
    max-width: ${isPortrait ? px(820) : px(1240)};
    display: flex;
    flex-direction: column;
    align-items: ${leftAligned ? 'flex-start' : 'center'};
    text-align: ${leftAligned ? 'left' : 'center'};
  }
  .eyebrow {
    font-family: "Archivo", "Segoe UI", Arial, sans-serif;
    font-size: ${px(isPortrait ? 20 : 18)};
    font-weight: 600;
    letter-spacing: 0.34em;
    ${leftAligned ? '' : 'text-indent: 0.34em;'}
    text-transform: uppercase;
    color: ${palette.accentHex};
    text-shadow: 0 ${px(2)} ${px(12)} rgba(0, 0, 0, 0.85);
    margin-bottom: ${px(18)};
  }
  .divider {
    width: ${px(isPortrait ? 92 : 112)};
    height: ${px(2)};
    background: linear-gradient(90deg, ${leftAligned ? palette.accentHex : 'transparent'}, ${palette.accentHex}, transparent);
    margin-bottom: ${px(26)};
  }
  .headline {
    font-family: ${headlineFontFamily};
    font-weight: ${headlineWeight};
    font-style: ${headlineStyle};
    font-size: ${headlineSize};
    line-height: 1.18;
    letter-spacing: ${palette.headlineFont === 'serif' ? '0.015em' : '-0.015em'};
    color: #FAF6EE;
    text-shadow: 0 ${px(4)} ${px(26)} rgba(0, 0, 0, 0.92), 0 ${px(1)} ${px(4)} rgba(0, 0, 0, 0.9);
    max-width: ${isPortrait ? px(780) : px(1120)};
  }
  .subline {
    margin-top: ${px(24)};
    font-family: "Archivo", "Segoe UI", Arial, sans-serif;
    font-weight: 400;
    font-size: ${subSize};
    line-height: 1.38;
    letter-spacing: 0.015em;
    color: ${palette.accentSoftHex};
    text-shadow: 0 ${px(2)} ${px(16)} rgba(0, 0, 0, 0.9);
    max-width: ${isPortrait ? px(740) : px(980)};
  }
  .cta-pill {
    margin-top: ${px(34)};
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: ${px(14)};
    padding: ${px(18)} ${px(36)};
    border-radius: 999px;
    background: ${palette.pillBgHex};
    color: ${palette.pillTextHex};
    font-family: "Archivo", "Segoe UI", Arial, sans-serif;
    font-size: ${px(isPortrait ? 22 : 20)};
    font-weight: 700;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    box-shadow: 0 ${px(10)} ${px(32)} rgba(0, 0, 0, 0.55), 0 0 ${px(26)} ${palette.accentHex}38;
  }
  .footer-meta {
    margin-top: ${px(26)};
    font-family: "Archivo", "Segoe UI", Arial, sans-serif;
    font-size: ${px(isPortrait ? 17 : 16)};
    font-weight: 500;
    letter-spacing: 0.22em;
    text-transform: uppercase;
    color: rgba(250, 246, 238, 0.64);
    text-shadow: 0 ${px(1)} ${px(10)} rgba(0, 0, 0, 0.9);
  }
  ${templateStyles}
</style>
</head>
<body>
  <div class="scrim">
    <div class="card">
      ${renderTopOrnament(spec.templateId, spec.iconId, palette.accentHex, palette.accentSoftHex, px, baseUnit)}
      <div class="eyebrow">${escapeHtml(spec.eyebrowText)}</div>
      ${showDivider ? '<div class="divider"></div>' : ''}
      <div class="headline">${escapeHtml(spec.fullSongText)}</div>
      <div class="subline">${escapeHtml(spec.subscribeText)}</div>
      <div class="cta-pill">${pillIcon}<span>${escapeHtml(spec.badgeText)}</span></div>
      ${showFooterMeta && footerText ? `<div class="footer-meta">${escapeHtml(footerText)}</div>` : ''}
    </div>
  </div>
  <script>window.__ATLAS_SEEK__ = function () {}; window.__atlasRenderReady = true;</script>
</body>
</html>`
}
