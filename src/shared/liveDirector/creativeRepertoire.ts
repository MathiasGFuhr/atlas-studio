import type { LiveDirectorBrollEngine, LiveDirectorBrollKind } from './contracts'

export type LiveDirectorCreativeFamily =
  | 'audience_singing'
  | 'stage_crowd_interaction'
  | 'human_micro_stories'
  | 'band_chemistry'
  | 'dynamic_stage_camera'

export type LiveDirectorCreativeEnergy = 'low' | 'medium' | 'high' | 'explosive'

export interface LiveDirectorCreativeIdea {
  id: string
  family: LiveDirectorCreativeFamily
  brollKind: LiveDirectorBrollKind
  recommendedEngine: LiveDirectorBrollEngine
  /** True para cenas de plateia cantando/reagindo onde NUNCA se deve travar boca fechada silenciosa. */
  allowsOpenMouth: boolean
  /** True para gestos assinatura marcantes que não devem repetir no mesmo show nem em shows consecutivos. */
  isSignatureGesture: boolean
  titlePt: string
  /** Sugestão concreta e cinematográfica em PT para o diretor adaptar à letra e ao palco reais. */
  directorCuePt: string
  /** Dica curta de câmera/enquadramento para o planejador local (0 tokens). */
  cameraHintPt: string
  motionHintPt: string
  triggers: string[]
  energyLevels: LiveDirectorCreativeEnergy[]
  requiresBand?: boolean
  requiresDrums?: boolean
  requiresGuitar?: boolean
  /** Tags de afinidade de clima/gênero para pontuar aderência sem engessar. */
  moodTags: string[]
  /** Padrões multilíngues (PT/EN) para detectar uso prévio no histórico e evitar repetição. */
  detectPatterns: RegExp[]
}

export const LIVE_DIRECTOR_CREATIVE_FAMILY_LABELS: Record<LiveDirectorCreativeFamily, string> = {
  audience_singing: 'Plateia cantando em coro',
  stage_crowd_interaction: 'Troca viva palco ↔ plateia',
  human_micro_stories: 'Micro-histórias reais na plateia',
  band_chemistry: 'Química entre os músicos',
  dynamic_stage_camera: 'Linguagem viva de câmera',
}

/**
 * Repertório curado de momentos reais, humanos e cinematográficos de shows ao vivo (DVD / filme-concerto).
 * Projetado para alimentar variedade genuína entre shows e entre cortes, sempre respeitando
 * continuidade física do palco e geometria de contra-plano (zero plateia de costas pro palco).
 */
export const LIVE_DIRECTOR_CREATIVE_REPERTOIRE: readonly LiveDirectorCreativeIdea[] = [
  // =========================================================================
  // 1. PLATEIA CANTANDO EM CORO (audience_singing — boca aberta cantando!)
  // =========================================================================
  {
    id: 'chorus_friends_embrace',
    family: 'audience_singing',
    brollKind: 'audience_singing',
    recommendedEngine: 'atlas_flow',
    allowsOpenMouth: true,
    isSignatureGesture: false,
    titlePt: 'Amigos abraçados cantando o refrão',
    directorCuePt:
      '3–4 amigos abraçados pelos ombros na primeira/segunda fileira cantando o refrão a plenos pulmões voltados para o palco (contra-plano, bocas abertas cantando juntos, sorriso e suor sob a luz frontal do show).',
    cameraHintPt: 'Contra-plano 50mm próximo da 1ª/2ª fileira com amigos abraçados cantando o refrão (palco fora do quadro)',
    motionHintPt: 'Movimento orgânico acompanhando o balanço do coro',
    triggers: ['chorus', 'climax'],
    energyLevels: ['high', 'explosive'],
    moodTags: ['celebratory', 'energetic', 'rock', 'country', 'pop', 'gospel', 'outdoor'],
    detectPatterns: [
      /\b(?:amigos?\s+abra[cç]ad[oa]s?\s+cantando|friends?\s+(?:arms?\s+around|hugging|embracing)[^.]{0,40}singing|singing\s+with\s+arms\s+around)\b/i,
    ],
  },
  {
    id: 'fan_eyes_closed_singing',
    family: 'audience_singing',
    brollKind: 'audience_singing',
    recommendedEngine: 'atlas_flow',
    allowsOpenMouth: true,
    isSignatureGesture: false,
    titlePt: 'Fã de olhos fechados cantando com a mão no peito',
    directorCuePt:
      'Close 85mm em contra-plano de um(a) fã com os olhos fechados ou semicerrados, mão apoiada no coração, cantando cada palavra do refrão com entrega real sob o brilho do palco.',
    cameraHintPt: 'Close 85mm em contra-plano em fã de olhos fechados cantando com a mão no peito',
    motionHintPt: 'Respiração suave na lente acompanhando a frase cantada',
    triggers: ['chorus', 'bridge', 'climax', 'verse'],
    energyLevels: ['low', 'medium', 'high'],
    moodTags: ['emotional', 'gospel', 'acoustic', 'intimate', 'ballad'],
    detectPatterns: [
      /\b(?:olhos\s+fechados[^.]{0,35}cantando|eyes\s+closed[^.]{0,40}(?:singing|mouthing)|hand\s+(?:over|on)\s+(?:her|his|their)\s+(?:heart|chest)[^.]{0,35}singing)\b/i,
    ],
  },
  {
    id: 'couple_singing_together',
    family: 'audience_singing',
    brollKind: 'audience_singing',
    recommendedEngine: 'atlas_flow',
    allowsOpenMouth: true,
    isSignatureGesture: false,
    titlePt: 'Casal cantando junto e trocando olhares',
    directorCuePt:
      'Plano médio-curto em contra-plano de um casal lado a lado cantando a letra em sintonia — trocam um olhar sorridente rápido no meio do verso e voltam o rosto para o palco cantando juntos.',
    cameraHintPt: 'Contra-plano 65mm de casal colado cantando o refrão e trocando olhar cúmplice',
    motionHintPt: 'Travelling curto intimista acompanhando os dois rostos',
    triggers: ['chorus', 'verse', 'bridge'],
    energyLevels: ['low', 'medium', 'high'],
    moodTags: ['emotional', 'romantic', 'country', 'pop', 'acoustic', 'gospel'],
    detectPatterns: [
      /\b(?:casal\s+cantando|couple\s+(?:singing|mouthing\s+the\s+lyrics)|singing\s+together\s+and\s+glancing)\b/i,
    ],
  },
  {
    id: 'front_row_unison_chorus',
    family: 'audience_singing',
    brollKind: 'audience_singing',
    recommendedEngine: 'comfy_music_broll',
    allowsOpenMouth: true,
    isSignatureGesture: false,
    titlePt: 'Primeira fileira cantando em uníssono no beat',
    directorCuePt:
      'Contra-plano diagonal rente à primeira fileira (50mm): vários rostos diferentes cantando o refrão ao mesmo tempo, cabeças e braços erguidos pulsando no tempo da música (palco atrás da câmera).',
    cameraHintPt: 'Contra-plano diagonal 50mm pela 1ª fileira cantando em coro no ritmo',
    motionHintPt: 'Deslizamento lateral rente à grade no pulso da batida',
    triggers: ['chorus', 'climax', 'buildup'],
    energyLevels: ['high', 'explosive'],
    moodTags: ['energetic', 'celebratory', 'rock', 'pop', 'country', 'gospel'],
    detectPatterns: [
      /\b(?:primeira\s+fileira\s+cantando|front\s+row\s+(?:singing|shouting\s+the\s+chorus)|unison\s+(?:chorus|singing)|cantando\s+em\s+un[ií]ssono)\b/i,
    ],
  },
  {
    id: 'best_friends_pointing_singing',
    family: 'audience_singing',
    brollKind: 'audience_singing',
    recommendedEngine: 'atlas_flow',
    allowsOpenMouth: true,
    isSignatureGesture: false,
    titlePt: 'Duas amigas cantando a frase favorita e apontando pro palco',
    directorCuePt:
      'Duas amigas (ou dois amigos) em contra-plano próximo rindo cúmplices e cantando juntos a frase mais marcante, um apontando animado na direção do palco enquanto o outro abre um sorriso largo.',
    cameraHintPt: 'Contra-plano 70mm de amigos rindo e cantando a frase favorita voltados ao palco',
    motionHintPt: 'Handheld vivo acompanhando a reação espontânea',
    triggers: ['pre_chorus', 'chorus', 'verse'],
    energyLevels: ['medium', 'high'],
    moodTags: ['celebratory', 'pop', 'country', 'rock', 'outdoor'],
    detectPatterns: [
      /\b(?:duas\s+amigas[^.]{0,35}cantando|pointing\s+(?:toward|at)\s+the\s+stage\s+while\s+singing|friends?\s+laughing\s+and\s+singing)\b/i,
    ],
  },
  {
    id: 'parent_child_shoulders_sing',
    family: 'audience_singing',
    brollKind: 'audience_singing',
    recommendedEngine: 'atlas_flow',
    allowsOpenMouth: true,
    isSignatureGesture: true,
    titlePt: 'Família / criança nos ombros cantando o refrão',
    directorCuePt:
      'Adulto com criança/jovem nos ombros (ou família abraçada lado a lado em show de teatro) cantando o refrão com sorriso aberto olhando para o palco iluminado (contra-plano, palco atrás da câmera).',
    cameraHintPt: 'Contra-plano 50–85mm de adulto com criança/família cantando voltados para o palco',
    motionHintPt: 'Leve elevação orgânica acompanhando o sorriso',
    triggers: ['chorus', 'climax', 'outro'],
    energyLevels: ['medium', 'high', 'explosive'],
    moodTags: ['celebratory', 'outdoor', 'gospel', 'country', 'pop', 'emotional'],
    detectPatterns: [
      /\b(?:crian[cç]a\s+nos\s+ombros|child\s+on\s+(?:his|her|their|a\s+parent'?s)\s+shoulders|kid\s+on\s+shoulders|fam[ií]lia\s+cantando)\b/i,
    ],
  },
  {
    id: 'older_fan_proud_singalong',
    family: 'audience_singing',
    brollKind: 'audience_singing',
    recommendedEngine: 'atlas_flow',
    allowsOpenMouth: true,
    isSignatureGesture: false,
    titlePt: 'Fã maduro cantando baixinho com brilho no olhar',
    directorCuePt:
      'Retrato próximo 85mm em contra-plano de um fã mais maduro (45–65 anos) com expressão orgulhosa e emocionada cantando a letra inteira com naturalidade e balançando a cabeça no compasso.',
    cameraHintPt: 'Close 85mm em contra-plano de fã mais maduro cantando emocionado',
    motionHintPt: 'Micro-aproximação serena em 85mm',
    triggers: ['verse', 'bridge', 'chorus', 'outro'],
    energyLevels: ['low', 'medium'],
    moodTags: ['emotional', 'gospel', 'country', 'acoustic', 'intimate'],
    detectPatterns: [
      /\b(?:older\s+fan[^.]{0,35}singing|f[ãa]\s+(?:mais\s+)?maduro[^.]{0,35}cantando|gray[- ]haired\s+fan\s+singing)\b/i,
    ],
  },
  {
    id: 'chorus_chant_hands_up',
    family: 'audience_singing',
    brollKind: 'audience_singing',
    recommendedEngine: 'comfy_music_broll',
    allowsOpenMouth: true,
    isSignatureGesture: false,
    titlePt: 'Núcleo da plateia cantando de braços erguidos no clímax',
    directorCuePt:
      'Contra-plano próximo 35–50mm de um grupo animado de fãs cantando o coro final com os braços erguidos marcando o ritmo da bateria, profundidade cheia de pessoas cantando em bokeh atrás.',
    cameraHintPt: 'Contra-plano 40–50mm de fãs cantando o coro final com braços erguidos no beat',
    motionHintPt: 'Movimento enérgico sincronizado com a batida do refrão',
    triggers: ['climax', 'chorus', 'buildup'],
    energyLevels: ['high', 'explosive'],
    moodTags: ['energetic', 'celebratory', 'gospel', 'rock', 'pop', 'outdoor'],
    detectPatterns: [
      /\b(?:bra[cç]os\s+erguidos\s+cantando|singing\s+with\s+(?:both\s+)?arms\s+raised|chorus\s+chant|coro\s+final\s+com\s+bra[cç]os)\b/i,
    ],
  },

  // =========================================================================
  // 2. TROCA VIVA PALCO ↔ PLATEIA (tchau, beijo soprado, coração, aceno!)
  // =========================================================================
  {
    id: 'fan_waves_hello_stage',
    family: 'stage_crowd_interaction',
    brollKind: 'fan_reaction',
    recommendedEngine: 'atlas_flow',
    allowsOpenMouth: true,
    isSignatureGesture: true,
    titlePt: 'Fã dando tchau animado para o palco',
    directorCuePt:
      'Contra-plano próximo 85mm na primeira fileira: um(a) fã com sorriso radiante levanta a mão dando um tchau espontâneo e animado em direção ao cantor ou a um integrante da banda (palco atrás da câmera).',
    cameraHintPt: 'Contra-plano 85mm de fã na 1ª fileira dando tchau sorridente para o palco',
    motionHintPt: 'Acompanhamento orgânico leve acompanhando o aceno',
    triggers: ['verse', 'pre_chorus', 'chorus', 'outro', 'intro'],
    energyLevels: ['medium', 'high'],
    moodTags: ['celebratory', 'pop', 'country', 'gospel', 'rock', 'outdoor'],
    detectPatterns: [
      /\b(?:dando\s+tchau|acena(?:ndo)?\s+para\s+o\s+(?:palco|cantor|banda)|waving\s+(?:warmly\s+|happily\s+|enthusiastically\s+)?(?:hello\s+)?(?:toward|at|to)\s+the\s+(?:stage|singer|band|musician)|friendly\s+wave\s+toward\s+the\s+stage)\b/i,
    ],
  },
  {
    id: 'fan_blows_kiss_stage',
    family: 'stage_crowd_interaction',
    brollKind: 'fan_reaction',
    recommendedEngine: 'atlas_flow',
    allowsOpenMouth: true,
    isSignatureGesture: true,
    titlePt: 'Fã mandando beijo no ar pro cantor ou banda',
    directorCuePt:
      'Close íntimo 85mm em contra-plano: fã emocionado(a) leva os dedos aos lábios e sopra um beijo espontâneo com sorriso carinhoso voltado para o cantor ou integrante da banda (luz do palco no rosto, palco fora do quadro).',
    cameraHintPt: 'Contra-plano 85mm de fã sorrindo e soprando um beijo em direção ao palco',
    motionHintPt: 'Foco suave acompanhando o gesto espontâneo',
    triggers: ['pre_chorus', 'chorus', 'bridge', 'outro'],
    energyLevels: ['low', 'medium', 'high'],
    moodTags: ['emotional', 'romantic', 'pop', 'country', 'celebratory'],
    detectPatterns: [
      /\b(?:mandando\s+beijo|beijo\s+soprado|sopra(?:ndo)?\s+um\s+beijo|blow(?:s|ing)\s+a\s+kiss|blown\s+kiss)\b/i,
    ],
  },
  {
    id: 'fan_hand_heart_gesture',
    family: 'stage_crowd_interaction',
    brollKind: 'fan_reaction',
    recommendedEngine: 'atlas_flow',
    allowsOpenMouth: true,
    isSignatureGesture: true,
    titlePt: 'Fã fazendo coração com as mãos pro palco',
    directorCuePt:
      'Contra-plano 85mm em fã erguendo as duas mãos formando um coração voltado em direção ao palco, olhos brilhando e sorriso autêntico iluminados pela paleta do show (palco atrás da câmera).',
    cameraHintPt: 'Contra-plano 85mm de fã formando coração com as mãos voltado para o palco',
    motionHintPt: 'Aproximação sutil valorizando as mãos e o sorriso',
    triggers: ['chorus', 'bridge', 'outro'],
    energyLevels: ['low', 'medium', 'high'],
    moodTags: ['emotional', 'gospel', 'pop', 'country', 'celebratory'],
    detectPatterns: [
      /\b(?:cora[cç][aã]o\s+com\s+as\s+m[ãa]os|hand[- ]?heart|heart\s+gesture\s+with\s+(?:her|his|their)\s+hands|forming\s+a\s+heart)\b/i,
    ],
  },
  {
    id: 'musician_smiles_nods_crowd',
    family: 'stage_crowd_interaction',
    brollKind: 'band_interaction',
    recommendedEngine: 'comfy_music_broll',
    allowsOpenMouth: false,
    isSignatureGesture: false,
    titlePt: 'Integrante da banda sorrindo e acenando pra plateia',
    directorCuePt:
      'Plano médio-curto no palco (50–85mm) de um integrante oficial da banda (guitarrista, baixista ou tecladista) olhando para a primeira fileira com sorriso cúmplice e dando um aceno curto de cabeça enquanto segue tocando no tempo.',
    cameraHintPt: 'Plano médio-curto no palco de músico da banda sorrindo e acenando com a cabeça para a plateia',
    motionHintPt: 'Movimento orgânico acompanhando o músico no groove',
    triggers: ['verse', 'chorus', 'riff', 'instrumental'],
    energyLevels: ['medium', 'high'],
    requiresBand: true,
    moodTags: ['celebratory', 'energetic', 'rock', 'country', 'pop', 'gospel'],
    detectPatterns: [
      /\b(?:m[úu]sico[^.]{0,35}(?:acena|sorri)[^.]{0,30}plateia|(?:guitarist|bassist|keyboardist|musician)[^.]{0,40}(?:nods?|smiles?|winks?)\s+(?:back\s+)?(?:at|to|toward)\s+(?:the\s+)?(?:crowd|audience|fans?))\b/i,
    ],
  },
  {
    id: 'musician_points_edge_crowd',
    family: 'stage_crowd_interaction',
    brollKind: 'band_interaction',
    recommendedEngine: 'comfy_music_broll',
    allowsOpenMouth: false,
    isSignatureGesture: true,
    titlePt: 'Músico apontando / saudando a 1ª fileira no pico do riff',
    directorCuePt:
      'Plano próximo lateral de palco do guitarrista ou baixista inclinando-se perto da borda do tablado, apontando ou saudando rapidamente um fã da primeira fileira com sorriso espontâneo no ataque do riff (mantendo a banda oficial no palco).',
    cameraHintPt: 'Lateral próxima de palco com músico saudando/conectando com a 1ª fileira no riff',
    motionHintPt: 'Acompanhamento rápido no pulso do instrumento',
    triggers: ['solo', 'riff', 'climax', 'buildup'],
    energyLevels: ['high', 'explosive'],
    requiresBand: true,
    requiresGuitar: true,
    moodTags: ['energetic', 'rock', 'country', 'pop', 'celebratory'],
    detectPatterns: [
      /\b(?:apontando\s+para\s+f[ãa]|toss(?:es|ing)\s+a\s+(?:guitar\s+)?pick|(?:guitarist|bassist)\s+(?:leans?|steps?)\s+(?:forward|to\s+the\s+edge)[^.]{0,35}(?:points?|salutes?))\b/i,
    ],
  },
  {
    id: 'singer_calls_chorus_hand',
    family: 'stage_crowd_interaction',
    brollKind: 'band_interaction',
    recommendedEngine: 'atlas_flow',
    allowsOpenMouth: false,
    isSignatureGesture: true,
    titlePt: 'Cantor convidando a plateia a cantar junto',
    directorCuePt:
      'Na Camada A ou transição de refrão (mantendo 100% o rig físico travado!), cantor(a) abre a mão livre para a plateia ou leva a mão em concha perto do ouvido com sorriso convidativo chamando o coro do público.',
    cameraHintPt: 'Plano médio próximo no palco com cantor abrindo o braço convidando o coro da plateia',
    motionHintPt: 'Arco lateral curto acompanhando o gesto expansivo',
    triggers: ['buildup', 'chorus', 'climax', 'pre_chorus'],
    energyLevels: ['high', 'explosive'],
    moodTags: ['celebratory', 'energetic', 'gospel', 'rock', 'country', 'pop'],
    detectPatterns: [
      /\b(?:m[ãa]o\s+(?:em\s+concha|na\s+orelha)|cup(?:s|ping)\s+(?:his|her)\s+ear|convidando\s+a\s+plateia|inviting\s+the\s+(?:crowd|audience)\s+to\s+sing)\b/i,
    ],
  },
  {
    id: 'singer_gratitude_hand_chest',
    family: 'stage_crowd_interaction',
    brollKind: 'band_interaction',
    recommendedEngine: 'atlas_flow',
    allowsOpenMouth: false,
    isSignatureGesture: false,
    titlePt: 'Cantor sorrindo agradecido com a mão no peito no respiro',
    directorCuePt:
      'Em um respiro instrumental ou encerramento (Camada A), cantor(a) respira fundo, leva a mão livre ao peito e oferece um aceno discreto e grato para a plateia antes de voltar ao microfone.',
    cameraHintPt: 'Close médio 85mm no cantor sorrindo agradecido com a mão no peito no respiro',
    motionHintPt: 'Push-in muito suave e humano',
    triggers: ['pause', 'outro', 'bridge', 'intro'],
    energyLevels: ['low', 'medium'],
    moodTags: ['emotional', 'gospel', 'acoustic', 'intimate', 'country'],
    detectPatterns: [
      /\b(?:m[ãa]o\s+no\s+peito\s+agradec|hand\s+to\s+(?:his|her)\s+chest\s+in\s+gratitude|grateful\s+(?:nod|smile)\s+to\s+the\s+crowd)\b/i,
    ],
  },
  {
    id: 'fan_raises_hat_or_scarf',
    family: 'stage_crowd_interaction',
    brollKind: 'fan_reaction',
    recommendedEngine: 'atlas_flow',
    allowsOpenMouth: true,
    isSignatureGesture: true,
    titlePt: 'Fã erguendo chapéu ou boné saudando o palco',
    directorCuePt:
      'Contra-plano próximo 70mm: fã animado tira o chapéu ou boné e ergue no ar saudando o cantor e a banda com sorriso largo após um verso marcante (somente quando coerente com o estilo do público deste show).',
    cameraHintPt: 'Contra-plano 70mm de fã erguendo chapéu/boné saudando o palco',
    motionHintPt: 'Movimento vivo acompanhando a saudação',
    triggers: ['chorus', 'solo', 'climax', 'outro'],
    energyLevels: ['high', 'explosive'],
    moodTags: ['country', 'outdoor', 'folk', 'rock', 'celebratory'],
    detectPatterns: [
      /\b(?:erguendo\s+(?:o\s+)?(?:chap[ée]u|bon[ée])|raises?\s+(?:his|her)\s+(?:hat|cap)|tips?\s+(?:his|her)\s+hat\s+(?:to|toward)\s+the\s+stage)\b/i,
    ],
  },

  // =========================================================================
  // 3. MICRO-HISTÓRIAS HUMANAS ESPONTÂNEAS NA PLATEIA (human_micro_stories)
  // =========================================================================
  {
    id: 'quiet_tear_wipe_smile',
    family: 'human_micro_stories',
    brollKind: 'fan_reaction',
    recommendedEngine: 'atlas_flow',
    allowsOpenMouth: true,
    isSignatureGesture: true,
    titlePt: 'Fã enxugando lágrima discreta com sorriso emocionado',
    directorCuePt:
      'Close íntimo 100mm em contra-plano: fã enxuga discretamente uma lágrima no canto do olho com a ponta dos dedos enquanto sustenta um sorriso verdadeiro e emocionado ouvindo a ponte.',
    cameraHintPt: 'Close 100mm em contra-plano de fã enxugando lágrima discreta com sorriso',
    motionHintPt: 'Estabilidade cinematográfica com respiração mínima',
    triggers: ['bridge', 'verse', 'pause', 'outro'],
    energyLevels: ['low', 'medium'],
    moodTags: ['emotional', 'gospel', 'acoustic', 'intimate', 'ballad'],
    detectPatterns: [
      /\b(?:enxugando\s+(?:uma\s+)?l[áa]grima|wipes?\s+(?:away\s+)?a\s+(?:quiet\s+)?tear|teary[- ]eyed\s+smile)\b/i,
    ],
  },
  {
    id: 'friends_impressed_after_solo',
    family: 'human_micro_stories',
    brollKind: 'fan_reaction',
    recommendedEngine: 'atlas_flow',
    allowsOpenMouth: true,
    isSignatureGesture: false,
    titlePt: 'Amigos se entreolhando admirados após o solo',
    directorCuePt:
      'Contra-plano 50–70mm: dois amigos se entreolham de boca aberta e sorriso de admiração logo após um solo/virada, um dando um tapinha no ombro do outro e apontando de volta pro palco.',
    cameraHintPt: 'Contra-plano 65mm de dois amigos trocando olhar impressionado após o solo',
    motionHintPt: 'Handheld sutil acompanhando a troca de olhares',
    triggers: ['solo', 'drum_fill', 'riff', 'instrumental'],
    energyLevels: ['high', 'explosive'],
    requiresBand: true,
    moodTags: ['energetic', 'rock', 'country', 'pop', 'celebratory'],
    detectPatterns: [
      /\b(?:tapinha\s+no\s+ombro|se\s+entreolham\s+admirados|nudges?\s+(?:his|her)\s+friend(?:'s)?\s+shoulder|exchanging\s+(?:amazed|impressed)\s+glances)\b/i,
    ],
  },
  {
    id: 'couple_slow_sway_embrace',
    family: 'human_micro_stories',
    brollKind: 'fan_reaction',
    recommendedEngine: 'atlas_flow',
    allowsOpenMouth: true,
    isSignatureGesture: true,
    titlePt: 'Casal abraçado balançando devagar na ponte',
    directorCuePt:
      'Contra-plano intimista 85mm: casal abraçado balançando suavemente no ritmo calmo da ponte, rostos próximos sob contraluz quente do show e bokeh suave do público ao redor.',
    cameraHintPt: 'Contra-plano 85mm de casal abraçado balançando devagar na ponte emocional',
    motionHintPt: 'Balanço suave acompanhando o ritmo lento',
    triggers: ['bridge', 'verse', 'pause', 'outro'],
    energyLevels: ['low', 'medium'],
    moodTags: ['emotional', 'romantic', 'acoustic', 'country', 'intimate', 'ballad'],
    detectPatterns: [
      /\b(?:casal\s+abra[cç]ado\s+balan[cç]ando|couple\s+swaying\s+slowly|cheek[- ]to[- ]cheek\s+sway)\b/i,
    ],
  },
  {
    id: 'hands_tapping_rhythm_rail',
    family: 'human_micro_stories',
    brollKind: 'fan_reaction',
    recommendedEngine: 'comfy_music_broll',
    allowsOpenMouth: false,
    isSignatureGesture: false,
    titlePt: 'Detalhe de mãos marcando o compasso na grade/madeira',
    directorCuePt:
      'Plano detalhe próximo 85mm nas mãos de fãs apoiadas na grade ou batendo de leve o compasso/estalando dedos no groove da música, com outros rostos sorridentes da plateia em bokeh atrás.',
    cameraHintPt: 'Plano detalhe 85mm de mãos da plateia marcando o pulso da música',
    motionHintPt: 'Micro-movimento cravado no pulso do Áudio 2',
    triggers: ['intro', 'verse', 'riff', 'buildup'],
    energyLevels: ['low', 'medium', 'high'],
    moodTags: ['acoustic', 'country', 'intimate', 'rock', 'gospel'],
    detectPatterns: [
      /\b(?:m[ãa]os\s+marcando\s+o\s+compasso|fingers?\s+tapping\s+(?:the\s+)?(?:beat|rhythm)|snapping\s+fingers\s+on\s+beat)\b/i,
    ],
  },
  {
    id: 'phone_recording_warm_glow',
    family: 'human_micro_stories',
    brollKind: 'fan_reaction',
    recommendedEngine: 'atlas_flow',
    allowsOpenMouth: true,
    isSignatureGesture: true,
    titlePt: 'Fã registrando o momento no celular enquanto canta',
    directorCuePt:
      'Contra-plano próximo 85mm: fã segura o celular na altura dos olhos gravando o show enquanto sorri e canta baixinho, o brilho suave da tela somado à luz do palco no rosto (usar no máximo 1x no show).',
    cameraHintPt: 'Contra-plano 85mm de fã filmando com celular enquanto sorri e canta baixinho',
    motionHintPt: 'Movimento discreto acompanhando o olhar para o palco',
    triggers: ['verse', 'pre_chorus', 'chorus'],
    energyLevels: ['medium', 'high'],
    moodTags: ['pop', 'country', 'rock', 'outdoor', 'celebratory'],
    detectPatterns: [
      /\b(?:celular\s+erguido|gravando\s+com\s+(?:o\s+)?celular|filmando\s+com\s+(?:o\s+)?celular|smartphone\s+(?:raised|recording|filming)|phone\s+(?:raised|recording|filming))\b/i,
    ],
  },
  {
    id: 'sea_of_phone_lights_sway',
    family: 'human_micro_stories',
    brollKind: 'audience_singing',
    recommendedEngine: 'atlas_flow',
    allowsOpenMouth: true,
    isSignatureGesture: true,
    titlePt: 'Lanternas de celular balançando em onda suave',
    directorCuePt:
      'Contra-plano médio-próximo 50mm nas fileiras frontais erguendo lanternas de celular balançando devagar enquanto cantam a ponte/refrão emotivo (usar só em momentos calmos ou clímax emotivo, nunca repetir).',
    cameraHintPt: 'Contra-plano 50mm com fileiras erguendo lanternas balançando em onda suave',
    motionHintPt: 'Panorâmica lenta sobre os pontos de luz e rostos',
    triggers: ['bridge', 'climax', 'outro'],
    energyLevels: ['low', 'medium', 'high'],
    moodTags: ['emotional', 'gospel', 'ballad', 'pop', 'outdoor'],
    detectPatterns: [
      /\b(?:lanternas?\s+de\s+celular|mar\s+de\s+lanternas|phone\s+flashlights?|sea\s+of\s+(?:phone\s+)?lights)\b/i,
    ],
  },
  {
    id: 'fan_groove_head_nod_clap',
    family: 'human_micro_stories',
    brollKind: 'fan_reaction',
    recommendedEngine: 'comfy_music_broll',
    allowsOpenMouth: true,
    isSignatureGesture: false,
    titlePt: 'Fã entrando no groove com palmas acima da cabeça',
    directorCuePt:
      'Contra-plano 50–70mm de fã sorridente batendo palmas acima da cabeça e balançando os ombros no pulso exato da bateria enquanto contamina quem está ao lado no refrão.',
    cameraHintPt: 'Contra-plano 55mm de fã puxando palmas acima da cabeça no pulso da bateria',
    motionHintPt: 'Movimento rítmico firme acompanhando a batida',
    triggers: ['buildup', 'chorus', 'climax', 'riff'],
    energyLevels: ['high', 'explosive'],
    moodTags: ['energetic', 'celebratory', 'rock', 'country', 'gospel', 'pop'],
    detectPatterns: [
      /\b(?:palmas\s+acima\s+da\s+cabe[cç]a|clapping\s+overhead|clapping\s+hands\s+high\s+above)\b/i,
    ],
  },
  {
    id: 'candid_laughter_crowd',
    family: 'human_micro_stories',
    brollKind: 'fan_reaction',
    recommendedEngine: 'atlas_flow',
    allowsOpenMouth: true,
    isSignatureGesture: false,
    titlePt: 'Riso espontâneo entre amigos na plateia',
    directorCuePt:
      'Contra-plano 85mm espontâneo: pequeno grupo de amigos compartilhando uma risada genuína reagindo à energia do palco e voltando imediatamente o olhar admirado para frente.',
    cameraHintPt: 'Contra-plano 85mm de riso espontâneo entre amigos reagindo ao palco',
    motionHintPt: 'Handheld documental vivo',
    triggers: ['intro', 'verse', 'pre_chorus', 'outro'],
    energyLevels: ['low', 'medium', 'high'],
    moodTags: ['celebratory', 'country', 'pop', 'acoustic', 'outdoor'],
    detectPatterns: [
      /\b(?:riso\s+espont[âa]neo|risada\s+genu[ií]na|sharing\s+a\s+candid\s+laugh|bursting\s+into\s+genuine\s+laughter)\b/i,
    ],
  },
  {
    id: 'young_fan_eyes_wide_wonder',
    family: 'human_micro_stories',
    brollKind: 'fan_reaction',
    recommendedEngine: 'atlas_flow',
    allowsOpenMouth: true,
    isSignatureGesture: false,
    titlePt: 'Close nos olhos refletindo as luzes do show',
    directorCuePt:
      'Close 100mm em contra-plano no olhar encantado de um(a) fã jovem absorvendo a música com micro-sorriso e o brilho colorido das luzes do palco refletido nas pupilas (ou nas lentes dos óculos).',
    cameraHintPt: 'Close 100mm no olhar encantado refletindo a luz do palco em contra-plano',
    motionHintPt: 'Foco íntimo estável com respiração leve',
    triggers: ['intro', 'verse', 'pause', 'bridge'],
    energyLevels: ['low', 'medium'],
    moodTags: ['intimate', 'emotional', 'acoustic', 'gospel', 'pop'],
    detectPatterns: [
      /\b(?:reflexo\s+das\s+luzes\s+na\s+pupila|reflected\s+in\s+(?:her|his|their)\s+(?:eyes|pupils|glasses)|olhos\s+refletindo\s+as\s+luzes)\b/i,
    ],
  },

  // =========================================================================
  // 4. QUÍMICA VIVA ENTRE OS MÚSICOS DA BANDA (band_chemistry)
  // =========================================================================
  {
    id: 'guitar_bass_shoulder_groove',
    family: 'band_chemistry',
    brollKind: 'band_interaction',
    recommendedEngine: 'comfy_music_broll',
    allowsOpenMouth: false,
    isSignatureGesture: false,
    titlePt: 'Guitarrista e baixista cravando o groove juntos',
    directorCuePt:
      'Plano médio próximo dentro do palco (50mm) pegando dois músicos oficiais da banda (ex.: guitarrista e baixista) trocando sorriso cúmplice e balançando o corpo em sincronia no groove do Áudio 2.',
    cameraHintPt: 'Plano médio 50mm no palco com guitarrista e baixista sorrindo no mesmo groove',
    motionHintPt: 'Travelling curto lateral acompanhando a sintonia dos dois',
    triggers: ['riff', 'chorus', 'instrumental', 'buildup'],
    energyLevels: ['medium', 'high', 'explosive'],
    requiresBand: true,
    moodTags: ['energetic', 'rock', 'country', 'pop', 'gospel'],
    detectPatterns: [
      /\b(?:guitarrista\s+e\s+baixista[^.]{0,30}groove|guitarist\s+and\s+bassist\s+(?:locking|grooving|sharing\s+a\s+grin))\b/i,
    ],
  },
  {
    id: 'drummer_cymbal_crash_smile',
    family: 'band_chemistry',
    brollKind: 'band_interaction',
    recommendedEngine: 'comfy_music_broll',
    allowsOpenMouth: false,
    isSignatureGesture: false,
    titlePt: 'Baterista explodindo na virada através dos pratos',
    directorCuePt:
      'Câmera diagonal próxima entre os pratos/chimbal (50–70mm) captando o baterista oficial focado e sorrindo de energia ao cravar caixa, tons e ataque de prato no tempo exato da virada.',
    cameraHintPt: 'Diagonal próxima através dos pratos no baterista cravando a virada',
    motionHintPt: 'Aproximação firme acompanhando o ataque das baquetas',
    triggers: ['drum_fill', 'buildup', 'climax', 'chorus'],
    energyLevels: ['high', 'explosive'],
    requiresBand: true,
    requiresDrums: true,
    moodTags: ['energetic', 'rock', 'gospel', 'country', 'pop'],
    detectPatterns: [
      /\b(?:atrav[ée]s\s+dos\s+pratos|through\s+the\s+(?:cymbals|hi[- ]?hat)|drummer\s+(?:crashing|hitting)\s+(?:the\s+)?(?:snare|cymbal))\b/i,
    ],
  },
  {
    id: 'guitarist_ots_fretboard_bend',
    family: 'band_chemistry',
    brollKind: 'guitar_solo',
    recommendedEngine: 'comfy_music_broll',
    allowsOpenMouth: false,
    isSignatureGesture: false,
    titlePt: 'Over-the-shoulder nos dedos no braço da guitarra/violão',
    directorCuePt:
      'Over-the-shoulder 85mm pelo antebraço do guitarrista/violonista (em 1º plano desfocado) com foco afiado nos dedos dando bend nos trastes enquanto o resto da banda brilha em bokeh atrás.',
    cameraHintPt: 'Over-the-shoulder 85mm no braço da guitarra/violão focado nos dedos nos trastes',
    motionHintPt: 'Deslizamento dinâmico ao longo do braço do instrumento',
    triggers: ['solo', 'riff', 'instrumental'],
    energyLevels: ['medium', 'high', 'explosive'],
    requiresBand: true,
    requiresGuitar: true,
    moodTags: ['rock', 'country', 'acoustic', 'gospel', 'energetic'],
    detectPatterns: [
      /\b(?:over[- ]the[- ]shoulder[^.]{0,40}(?:fretboard|guitar|bra[cç]o)|fingers?\s+bending\s+(?:the\s+)?strings?)\b/i,
    ],
  },
  {
    id: 'musician_cue_drummer_glance',
    family: 'band_chemistry',
    brollKind: 'band_interaction',
    recommendedEngine: 'comfy_music_broll',
    allowsOpenMouth: false,
    isSignatureGesture: false,
    titlePt: 'Troca de olhar de contagem com o baterista antes do refrão',
    directorCuePt:
      'Plano médio lateral no palco: guitarrista ou cantor vira brevemente o olhar para o baterista com um aceno cúmplice de contagem antecipando a entrada forte do refrão (100% nas marcas fixas).',
    cameraHintPt: 'Lateral de palco captando troca de olhar de contagem entre músicos e baterista',
    motionHintPt: 'Panorâmica curta conectando os músicos na virada',
    triggers: ['buildup', 'pre_chorus', 'drum_fill', 'bridge'],
    energyLevels: ['medium', 'high'],
    requiresBand: true,
    requiresDrums: true,
    moodTags: ['energetic', 'rock', 'country', 'gospel', 'pop'],
    detectPatterns: [
      /\b(?:olhar\s+de\s+contagem|cue\s+glance\s+(?:with|to)\s+the\s+drummer|nods?\s+to\s+the\s+drummer\s+before)\b/i,
    ],
  },
  {
    id: 'bass_or_keys_hands_groove',
    family: 'band_chemistry',
    brollKind: 'instrument_close',
    recommendedEngine: 'comfy_music_broll',
    allowsOpenMouth: false,
    isSignatureGesture: false,
    titlePt: 'Detalhe nas mãos do baixista ou tecladista no pulso',
    directorCuePt:
      'Close cinematográfico 85mm nas mãos do baixista deslizando pelas cordas grossas ou do tecladista/pianista cravando acordes cheios com a luz quente recortando o instrumento no ritmo.',
    cameraHintPt: 'Close 85mm nas mãos do baixista ou tecladista cravando o ritmo no Áudio 2',
    motionHintPt: 'Acompanhamento suave acompanhando a mão sobre o instrumento',
    triggers: ['verse', 'intro', 'bridge', 'instrumental', 'riff'],
    energyLevels: ['low', 'medium', 'high'],
    requiresBand: true,
    moodTags: ['intimate', 'gospel', 'acoustic', 'country', 'pop', 'rock'],
    detectPatterns: [
      /\b(?:m[ãa]os\s+do\s+(?:baixista|tecladista)|bassist'?s?\s+hands|keyboardist'?s?\s+hands|fingers?\s+pressing\s+(?:the\s+)?keys)\b/i,
    ],
  },
  {
    id: 'band_locking_climax_backline',
    family: 'band_chemistry',
    brollKind: 'band_interaction',
    recommendedEngine: 'comfy_music_broll',
    allowsOpenMouth: false,
    isSignatureGesture: false,
    titlePt: 'Banda inteira pulsando junta no ápice do refrão',
    directorCuePt:
      'Plano médio lateral dentro do palco (35–50mm) pegando a banda oficial em diagonal fechada atacando o ápice do refrão em sincronia, com feixes de luz rasgando a neblina atrás.',
    cameraHintPt: 'Diagonal fechada dentro do palco com a banda atacando o clímax em sincronia',
    motionHintPt: 'Push-in enérgico no ataque do clímax',
    triggers: ['climax', 'chorus', 'outro'],
    energyLevels: ['high', 'explosive'],
    requiresBand: true,
    moodTags: ['energetic', 'rock', 'gospel', 'country', 'pop'],
    detectPatterns: [
      /\b(?:banda\s+inteira\s+pulsando|backline\s+locking\s+into\s+the\s+climax|diagonal\s+fechada\s+dentro\s+do\s+palco)\b/i,
    ],
  },
  {
    id: 'acoustic_strings_warm_close',
    family: 'band_chemistry',
    brollKind: 'instrument_close',
    recommendedEngine: 'comfy_music_broll',
    allowsOpenMouth: false,
    isSignatureGesture: false,
    titlePt: 'Macro quente nas cordas vibrando e mão dedilhando',
    directorCuePt:
      'Plano detalhe 100mm na caixa de ressonância e mão direita dedilhando/palhetando as cordas iluminadas por luz lateral quente, poeira fina no ar e resto do palco em bokeh suave.',
    cameraHintPt: 'Macro 100mm nas cordas e mão direita tocando sob luz lateral quente',
    motionHintPt: 'Micro-deslizamento orgânico no dedilhado',
    triggers: ['intro', 'verse', 'pause', 'bridge', 'outro'],
    energyLevels: ['low', 'medium'],
    requiresBand: true,
    requiresGuitar: true,
    moodTags: ['acoustic', 'intimate', 'country', 'gospel', 'folk', 'emotional'],
    detectPatterns: [
      /\b(?:cordas\s+vibrando|vibrating\s+(?:acoustic\s+)?strings|strumming\s+hand\s+macro)\b/i,
    ],
  },

  // =========================================================================
  // 5. LINGUAGEM VIVA DE CÂMERA DE SHOW (Camada A & transições dinâmicas)
  // =========================================================================
  {
    id: 'rack_focus_instrument_to_singer',
    family: 'dynamic_stage_camera',
    brollKind: 'band_interaction',
    recommendedEngine: 'atlas_flow',
    allowsOpenMouth: false,
    isSignatureGesture: false,
    titlePt: 'Rack-focus do braço da guitarra pro cantor',
    directorCuePt:
      'Na Camada A, enquadre o cantor em 85mm com o braço da guitarra/prato de bateria desfocado no canto do primeiro plano, trazendo profundidade real de câmera dentro do palco.',
    cameraHintPt: 'Enquadramento 85mm com instrumento desfocado no canto do 1º plano em profundidade',
    motionHintPt: 'Rack-focus suave do primeiro plano pro rosto do cantor',
    triggers: ['verse', 'pre_chorus', 'chorus'],
    energyLevels: ['medium', 'high'],
    requiresBand: true,
    moodTags: ['rock', 'country', 'gospel', 'acoustic', 'intimate'],
    detectPatterns: [/\b(?:rack[- ]?focus|bra[cç]o\s+da\s+guitarra\s+em\s+1[ºo]\s+plano)\b/i],
  },
  {
    id: 'handheld_stage_edge_arc',
    family: 'dynamic_stage_camera',
    brollKind: 'lighting_beat',
    recommendedEngine: 'atlas_flow',
    allowsOpenMouth: false,
    isSignatureGesture: false,
    titlePt: 'Arco curto orgânico na beira do palco na nota longa',
    directorCuePt:
      'Na Camada A durante nota longa/refrão, use um arco curto lateral de 15–20° bem próximo ao cantor fazendo os feixes de luz de fundo girarem suavemente em paralaxe atrás dele.',
    cameraHintPt: 'Arco lateral curto de 15–20° próximo ao cantor com feixes girando em paralaxe',
    motionHintPt: 'Arco orgânico contínuo acompanhando a nota sustentada',
    triggers: ['chorus', 'climax', 'bridge'],
    energyLevels: ['high', 'explosive'],
    moodTags: ['energetic', 'gospel', 'rock', 'pop', 'country'],
    detectPatterns: [/\b(?:arco\s+curto\s+lateral|15[-–]20°\s+arc|parallax\s+stage\s+beams)\b/i],
  },
  {
    id: 'low_angle_hero_backlight',
    family: 'dynamic_stage_camera',
    brollKind: 'lighting_beat',
    recommendedEngine: 'comfy_music_broll',
    allowsOpenMouth: false,
    isSignatureGesture: false,
    titlePt: 'Contra-plongée próximo com feixes rasgando a neblina',
    directorCuePt:
      'Contra-plongée próximo na borda do palco (50mm, SEM afastar!) valorizando cantor e músicos com feixes volumétricos cruzando a fumaça leve no pulso do clímax.',
    cameraHintPt: 'Contra-plongée próximo 50mm no palco com feixes volumétricos na neblina',
    motionHintPt: 'Elevação lenta no pulso das luzes',
    triggers: ['climax', 'buildup', 'chorus'],
    energyLevels: ['high', 'explosive'],
    moodTags: ['energetic', 'gospel', 'rock', 'pop'],
    detectPatterns: [/\b(?:contra[- ]?plong[ée]e\s+pr[óo]ximo|close\s+low[- ]angle\s+hero\s+backlight)\b/i],
  },
  {
    id: 'intimate_breath_push_in',
    family: 'dynamic_stage_camera',
    brollKind: 'band_interaction',
    recommendedEngine: 'atlas_flow',
    allowsOpenMouth: false,
    isSignatureGesture: false,
    titlePt: 'Push-in lento 85mm na frase sussurrada/íntima',
    directorCuePt:
      'Na Camada A durante verso ou ponte mais íntima, aproximação quase imperceptível em 85mm captando respiração, micro-expressão e olhos fechados antes da explosão do refrão.',
    cameraHintPt: 'Close íntimo 85mm com micro-aproximação lenta na frase mais sentida',
    motionHintPt: 'Push-in lento contínuo acompanhando a respiração',
    triggers: ['verse', 'bridge', 'pause'],
    energyLevels: ['low', 'medium'],
    moodTags: ['intimate', 'emotional', 'acoustic', 'gospel', 'ballad'],
    detectPatterns: [/\b(?:push[- ]in\s+lento\s+85mm|intimate\s+slow\s+push[- ]in\s+on\s+breath)\b/i],
  },
  {
    id: 'stage_wing_profile_crowd',
    family: 'dynamic_stage_camera',
    brollKind: 'stage_wide',
    recommendedEngine: 'atlas_flow',
    allowsOpenMouth: false,
    isSignatureGesture: false,
    titlePt: 'Ângulo de coxia pegando perfil do palco + 1ª fileira vibrando',
    directorCuePt:
      'Ângulo lateral próximo da coxia do palco (50mm): perfil iluminado de um músico/cantor no canto do quadro olhando para fora com as primeiras fileiras da plateia vibrando à frente (todos voltados para o palco!).',
    cameraHintPt: 'Lateral de coxia 50mm com perfil no palco e primeiras fileiras vibrando de frente ao palco',
    motionHintPt: 'Deslizamento sutil pela lateral do palco',
    triggers: ['chorus', 'climax', 'outro'],
    energyLevels: ['medium', 'high', 'explosive'],
    moodTags: ['celebratory', 'energetic', 'rock', 'country', 'gospel', 'pop'],
    detectPatterns: [/\b(?:[âa]ngulo\s+de\s+coxia|stage[- ]wing\s+(?:profile|angle)|from\s+the\s+stage\s+wing)\b/i],
  },
  {
    id: 'beam_pulse_close_stage',
    family: 'dynamic_stage_camera',
    brollKind: 'lighting_beat',
    recommendedEngine: 'comfy_music_broll',
    allowsOpenMouth: false,
    isSignatureGesture: false,
    titlePt: 'Feixes de luz pulsando rente aos músicos na batida',
    directorCuePt:
      'Plano médio-próximo cinematográfico nos feixes de luz atravessando a neblina rente aos músicos oficiais tocando no clímax — energia de show real sem afastar para longe atrás da plateia.',
    cameraHintPt: 'Plano médio próximo de feixes de luz atravessando a neblina sobre os músicos no beat',
    motionHintPt: 'Movimento dinâmico acompanhando o pulso da luz e da bateria',
    triggers: ['climax', 'buildup', 'drum_fill'],
    energyLevels: ['high', 'explosive'],
    requiresBand: true,
    moodTags: ['energetic', 'rock', 'gospel', 'pop'],
    detectPatterns: [/\b(?:feixes\s+de\s+luz\s+pulsando\s+rente|volumetric\s+beams\s+pulsing\s+across\s+the\s+musicians)\b/i],
  },
]

const IDEA_BY_ID = new Map(LIVE_DIRECTOR_CREATIVE_REPERTOIRE.map((item) => [item.id, item]))

/** Hash determinístico FNV-1a 32-bit puro (funciona tanto no main quanto no renderer sem node:crypto). */
function deterministicUnit(seed: string): number {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0) / 0xffffffff
}

function normalizeSearchCorpus(text: string): string {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
}

/** Detecta quais motivos/gestos do repertório aparecem em um conjunto de textos de cenas/shows. */
export function detectUsedCreativeMotifs(texts: string[]): string[] {
  const combined = texts.filter(Boolean).join('\n')
  if (!combined.trim()) return []
  const found = new Set<string>()
  for (const idea of LIVE_DIRECTOR_CREATIVE_REPERTOIRE) {
    if (idea.detectPatterns.some((re) => re.test(combined))) {
      found.add(idea.id)
    }
  }
  return [...found]
}

/** Detecta se algum gesto assinatura marcante foi repetido 2+ vezes dentro do mesmo show. */
export function detectDuplicateSignatureGestures(
  scenes: Array<{ title?: string; actionDescription?: string; imagePrompt?: string; videoPrompt?: string }>,
): Array<{ id: string; titlePt: string; count: number }> {
  const counts = new Map<string, number>()
  for (const scene of scenes) {
    const corpus = `${scene.title ?? ''} ${scene.actionDescription ?? ''} ${scene.imagePrompt ?? ''} ${scene.videoPrompt ?? ''}`
    for (const idea of LIVE_DIRECTOR_CREATIVE_REPERTOIRE) {
      if (!idea.isSignatureGesture) continue
      if (idea.detectPatterns.some((re) => re.test(corpus))) {
        counts.set(idea.id, (counts.get(idea.id) ?? 0) + 1)
      }
    }
  }
  const duplicates: Array<{ id: string; titlePt: string; count: number }> = []
  for (const [id, count] of counts.entries()) {
    if (count >= 2) {
      const idea = IDEA_BY_ID.get(id)
      if (idea) duplicates.push({ id, titlePt: idea.titlePt, count })
    }
  }
  return duplicates
}

function inferShowContextTraits(input: {
  hasBand: boolean
  bandLineup?: string | null
  venue?: string | null
  atmosphere?: string | null
  artistStyle?: string | null
  lyricsSnippet?: string | null
  bpm?: number | null
}): {
  hasDrums: boolean
  hasGuitar: boolean
  moodTags: Set<string>
} {
  const bandNorm = normalizeSearchCorpus(input.bandLineup ?? '')
  const hasDrums =
    input.hasBand &&
    (!bandNorm || /\b(?:bater|drum|percuss|cajon|kit)\b/.test(bandNorm))
  const hasGuitar =
    input.hasBand &&
    (!bandNorm || /\b(?:guitarr|violao|acoustic|electric|viola)\b/.test(bandNorm))

  const corpus = normalizeSearchCorpus(
    `${input.venue ?? ''} ${input.atmosphere ?? ''} ${input.artistStyle ?? ''} ${input.lyricsSnippet ?? ''}`,
  )
  const moodTags = new Set<string>()
  if (/\b(?:gospel|worship|adorac|igreja|fe\b|deus|jesus|louvor|orac)\b/.test(corpus)) moodTags.add('gospel')
  if (/\b(?:country|sertanej|folk|celeiro|fazenda|vale|montanh|estrada|chapeu|botas|rancho)\b/.test(corpus)) {
    moodTags.add('country')
    moodTags.add('folk')
  }
  if (/\b(?:rock|metal|punk|distorc|festival|arena|eletriz)\b/.test(corpus)) moodTags.add('rock')
  if (/\b(?:pop|danc|vibran|neon|colorid)\b/.test(corpus)) moodTags.add('pop')
  if (/\b(?:acustic|teatro|intim|velas|madeira|calmo|suave|balada|ballad|lento)\b/.test(corpus)) {
    moodTags.add('acoustic')
    moodTags.add('intimate')
    moodTags.add('ballad')
  }
  if (/\b(?:ar\s+livre|outdoor|ceu\s+aberto|gramado|por\s+do\s+sol|sunset|vale|praca|campo|campo\s+aberto)\b/.test(corpus)) {
    moodTags.add('outdoor')
  }
  if (/\b(?:emocion|chor|lagrim|saudade|coracao|amor|abrac|sensiv)\b/.test(corpus)) {
    moodTags.add('emotional')
    moodTags.add('romantic')
  }
  if ((input.bpm ?? 0) >= 112 || /\b(?:energ|animad|celebr|festiv|explos|alegri|eufor)\b/.test(corpus)) {
    moodTags.add('energetic')
    moodTags.add('celebratory')
  } else if ((input.bpm ?? 0) > 0 && (input.bpm ?? 0) <= 84) {
    moodTags.add('emotional')
    moodTags.add('intimate')
  }
  return { hasDrums, hasGuitar, moodTags }
}

export interface SelectFreshShowInspirationsInput {
  seed: string
  hasBand: boolean
  bandLineup?: string | null
  venue?: string | null
  atmosphere?: string | null
  artistStyle?: string | null
  lyricsSnippet?: string | null
  bpm?: number | null
  hasVocalChorus?: boolean
  /** Motivos já usados nos últimos shows DESTE artista (forte penalidade para não repetir). */
  recentlyUsedIdeaIds?: string[]
  /** Motivos assinatura usados em shows recentes de OUTROS artistas do estúdio (penalidade média). */
  workspaceRecentSignatureIds?: string[]
  /** Motivos usados na tentativa anterior DESTE MESMO show ao clicar em "Regerar direção". */
  previousTakeIdeaIds?: string[]
}

export interface FreshShowInspirationsResult {
  selected: LiveDirectorCreativeIdea[]
  avoidedRecentlyUsed: Array<{ id: string; titlePt: string }>
  promptBrief: string
}

/**
 * Seleciona localmente (0 tokens) um pacote fresco, realista e não repetitivo de inspirações
 * cinematográficas de show ao vivo, adaptado ao gênero/formação real e livre dos motivos usados recentemente.
 */
export function selectFreshShowInspirations(input: SelectFreshShowInspirationsInput): FreshShowInspirationsResult {
  const traits = inferShowContextTraits(input)
  const artistRecent = new Set(input.recentlyUsedIdeaIds ?? [])
  const workspaceRecent = new Set(input.workspaceRecentSignatureIds ?? [])
  const prevTake = new Set(input.previousTakeIdeaIds ?? [])

  const isEligible = (idea: LiveDirectorCreativeIdea): boolean => {
    if (idea.requiresBand && !input.hasBand) return false
    if (idea.requiresDrums && !traits.hasDrums) return false
    if (idea.requiresGuitar && !traits.hasGuitar) return false
    // Só sugere "erguer chapéu/boné" se houver alguma afinidade country/folk/outdoor/rock (evita deslocamento em teatro erudito)
    if (
      idea.id === 'fan_raises_hat_or_scarf' &&
      !traits.moodTags.has('country') &&
      !traits.moodTags.has('folk') &&
      !traits.moodTags.has('outdoor') &&
      !traits.moodTags.has('rock')
    ) {
      return false
    }
    return true
  }

  const scoreIdea = (idea: LiveDirectorCreativeIdea, slotKey: string): number => {
    let score = 1.0
    let moodHits = 0
    for (const tag of idea.moodTags) {
      if (traits.moodTags.has(tag)) moodHits += 1
    }
    score += Math.min(0.6, moodHits * 0.18)
    if (prevTake.has(idea.id)) score -= 1.35
    if (artistRecent.has(idea.id)) score -= idea.isSignatureGesture ? 1.6 : 0.95
    if (workspaceRecent.has(idea.id) && idea.isSignatureGesture) score -= 0.75
    // Jitter determinístico generoso para garantir ideias genuinamente diferentes a cada show / regeração
    score += deterministicUnit(`${input.seed}:${slotKey}:${idea.id}`) * 0.85
    return score
  }

  const pickedIds = new Set<string>()
  const pickFromFamily = (family: LiveDirectorCreativeFamily, count: number): LiveDirectorCreativeIdea[] => {
    const candidates = LIVE_DIRECTOR_CREATIVE_REPERTOIRE.filter(
      (idea) => idea.family === family && isEligible(idea) && !pickedIds.has(idea.id),
    )
    const ranked = [...candidates].sort((a, b) => scoreIdea(b, family) - scoreIdea(a, family))
    const chosen: LiveDirectorCreativeIdea[] = []
    let pickedSignatureInFamily = 0
    for (const cand of ranked) {
      if (chosen.length >= count) break
      // Evita empilhar dois gestos assinatura muito parecidos na mesma família (ex.: beijo + coração + tchau tudo igual)
      if (family === 'stage_crowd_interaction' && cand.isSignatureGesture && pickedSignatureInFamily >= 1 && chosen.length === 1) {
        const nonSigAvailable = ranked.some((r) => !pickedIds.has(r.id) && !r.isSignatureGesture)
        if (nonSigAvailable) continue
      }
      pickedIds.add(cand.id)
      chosen.push(cand)
      if (cand.isSignatureGesture) pickedSignatureInFamily += 1
    }
    return chosen
  }

  const singingCount = input.hasVocalChorus === false ? 1 : 3
  const selected: LiveDirectorCreativeIdea[] = [
    ...pickFromFamily('audience_singing', singingCount),
    ...pickFromFamily('stage_crowd_interaction', 2),
    ...pickFromFamily('human_micro_stories', 2),
    ...(input.hasBand ? pickFromFamily('band_chemistry', 2) : []),
    ...pickFromFamily('dynamic_stage_camera', 2),
  ]

  const avoidedIds = new Set<string>([...artistRecent, ...prevTake, ...workspaceRecent])
  const avoidedRecentlyUsed = [...avoidedIds]
    .map((id) => IDEA_BY_ID.get(id))
    .filter((item): item is LiveDirectorCreativeIdea => Boolean(item))
    .slice(0, 8)
    .map((item) => ({ id: item.id, titlePt: item.titlePt }))

  const footerLines: string[] = []
  if (avoidedRecentlyUsed.length > 0) {
    footerLines.push(
      `• MOTIVOS JÁ USADOS RECENTEMENTE (NÃO REPETIR AQUI PARA MANTER ORIGINALIDADE): ${avoidedRecentlyUsed.map((a) => a.titlePt).join('; ')}.`,
    )
  }
  footerLines.push(
    '• REGRA ANTI-CLICHÊ: NUNCA repita o mesmo gesto assinatura (tchau, beijo soprado, coração com mãos, celular, lanterna, lágrima, chapéu) mais de 1 vez no mesmo show, e crie pelo menos 2–3 ideias inéditas nascidas diretamente da letra desta música.',
  )
  const footerBlock = footerLines.join('\n')

  const headerLine =
    'Use estas inspirações frescas (sorteadas e filtradas para este show sem repetir shows anteriores) como faísca criativa — ADAPTE à letra real desta música e INVENTE também momentos inéditos próprios:'
  const bodyBudget = Math.max(900, 3200 - headerLine.length - footerBlock.length - 4)
  const bodyLines: string[] = []
  let bodyChars = 0

  const groupedOrder: LiveDirectorCreativeFamily[] = [
    'audience_singing',
    'stage_crowd_interaction',
    'human_micro_stories',
    'band_chemistry',
    'dynamic_stage_camera',
  ]
  for (const fam of groupedOrder) {
    const items = selected.filter((s) => s.family === fam)
    if (items.length === 0) continue
    const famHeader = `• ${LIVE_DIRECTOR_CREATIVE_FAMILY_LABELS[fam]}:`
    const famLines: string[] = [famHeader]
    for (const item of items) {
      const motorTag = item.recommendedEngine === 'comfy_music_broll' ? 'RunPod Áudio 2' : 'Flow Veo 3'
      const cueShort = item.directorCuePt.length > 190 ? `${item.directorCuePt.slice(0, 187).trimEnd()}…` : item.directorCuePt
      famLines.push(`  - ${item.titlePt} [${item.brollKind} · ${motorTag}]: ${cueShort}`)
    }
    const famBlock = famLines.join('\n')
    if (bodyChars + famBlock.length + 1 <= bodyBudget) {
      bodyLines.push(famBlock)
      bodyChars += famBlock.length + 1
    } else if (bodyChars + famHeader.length + 140 <= bodyBudget) {
      const compactItem = items[0]!
      const motorTag = compactItem.recommendedEngine === 'comfy_music_broll' ? 'RunPod Áudio 2' : 'Flow Veo 3'
      const line = `${famHeader}\n  - ${compactItem.titlePt} [${compactItem.brollKind} · ${motorTag}]: ${compactItem.cameraHintPt}`
      if (bodyChars + line.length + 1 <= bodyBudget) {
        bodyLines.push(line)
        bodyChars += line.length + 1
      }
    }
  }

  return {
    selected,
    avoidedRecentlyUsed,
    promptBrief: [headerLine, ...bodyLines, footerBlock].join('\n'),
  }
}

/**
 * Seleciona uma ideia cinematográfica variada e contextual para um trecho musical no planejador local (0 tokens).
 */
export function pickVariedConcertIdeaForSegment(params: {
  layer: 'layerB_flow_broll' | 'layerB_comfy_instrumental'
  trigger: string
  energy: LiveDirectorCreativeEnergy
  seed: string
  usedIds: ReadonlySet<string>
  hasBand?: boolean
  bandInstruments?: string[]
}): LiveDirectorCreativeIdea {
  const wantComfy = params.layer === 'layerB_comfy_instrumental'
  const hasDrums = !params.bandInstruments?.length || params.bandInstruments.includes('drums')
  const hasGuitar =
    !params.bandInstruments?.length ||
    params.bandInstruments.includes('guitar') ||
    params.bandInstruments.includes('acoustic_guitar')

  const candidates = LIVE_DIRECTOR_CREATIVE_REPERTOIRE.filter((idea) => {
    if (idea.family === 'dynamic_stage_camera') return false
    if (idea.requiresBand && params.hasBand === false) return false
    if (idea.requiresDrums && !hasDrums) return false
    if (idea.requiresGuitar && !hasGuitar) return false
    if (wantComfy) {
      return (
        idea.recommendedEngine === 'comfy_music_broll' ||
        idea.family === 'band_chemistry' ||
        idea.id === 'front_row_unison_chorus' ||
        idea.id === 'chorus_chant_hands_up'
      )
    }
    return (
      idea.family === 'audience_singing' ||
      idea.family === 'stage_crowd_interaction' ||
      idea.family === 'human_micro_stories'
    )
  })

  const scored = candidates.map((idea) => {
    let score = 1.0
    if (idea.triggers.includes(params.trigger)) score += 0.75
    if (idea.energyLevels.includes(params.energy)) score += 0.35
    // Nos refrões e clímax, prioriza plateia cantando em coro e interação palco↔plateia!
    if (!wantComfy && (params.trigger === 'chorus' || params.trigger === 'climax') && idea.family === 'audience_singing') {
      score += 0.55
    }
    if (params.usedIds.has(idea.id)) score -= 1.8
    score += deterministicUnit(`${params.seed}:${idea.id}`) * 0.45
    return { idea, score }
  })

  scored.sort((a, b) => b.score - a.score)
  return scored[0]?.idea ?? LIVE_DIRECTOR_CREATIVE_REPERTOIRE[0]!
}
