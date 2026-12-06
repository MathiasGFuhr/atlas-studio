import crypto from 'node:crypto'
import { PERMANENT_PHOTOREALISTIC_CLEAN_ATMOSPHERE_DIRECTIVE } from './photographicRealismPolicy'
import type { AiStudioProductionFormat, ArtistIdentityProfile } from './types'

export type CinematographicTempoBand = 'slow_contemplative' | 'mid_narrative' | 'upbeat_kinetic'
export type CinematographicEmotionalArc =
  | 'intimate_arc'
  | 'crescendo_anthem'
  | 'contrasting_dynamics'
  | 'sustained_drive'

export interface ArtistPastCinematographicRecord {
  title: string
  format?: string
  artisticConcept?: string
  summaryScript?: string
  locations?: string[]
  wardrobeLooks?: string[]
  cinematographyLanguage?: string
}

export interface CinematographicDirectorInput {
  projectName: string
  officialLyrics: string
  sunoStyle?: string | null
  userCreativeNotes?: string | null
  requestedFormat: AiStudioProductionFormat
  presentationStyle?: string | null
  durationSec: number
  energyArc15sWindows?: Array<{ startSec: number; endSec: number; avgRms: number; peakRms: number }>
  detectedOnsetsCount?: number
  artistProfile?: ArtistIdentityProfile | null
  artistHistory?: ArtistPastCinematographicRecord[]
}

export interface CinematographicLanguageBlueprint {
  signatureId: string
  title: string
  format: AiStudioProductionFormat
  presentationStyle: string
  genreSummary: string
  tempoBand: CinematographicTempoBand
  estimatedBpmRange: string
  emotionalArc: CinematographicEmotionalArc
  emotionalPalette: string[]
  lightingLanguage: {
    keyStyle: string
    colorTemperature: string
    contrastProfile: string
    avoidCliché: string
  }
  cameraLanguage: {
    lensPalette: string
    framingPhilosophy: string
    motionGrammar: string
    depthOfFieldStrategy: string
  }
  editingRhythm: {
    introHoldSecRange: string
    versePaceSecRange: string
    chorusPaceSecRange: string
    bridgeOrSoloStrategy: string
    outroResolution: string
    antiMechanicalRule: string
  }
  artDirectionAndAtmosphere: {
    spatialMood: string
    texturesAndMaterials: string
    atmosphericMotif: string
  }
  performanceInterpretation: string
  antiRepetitionConstraints: string[]
  continuityJustifiedElements: string[]
  promptDirectiveBlock: string
}

function normalizeToken(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}

function detectTempoBand(input: CinematographicDirectorInput): {
  band: CinematographicTempoBand
  bpmRange: string
} {
  const combined = normalizeToken(`${input.sunoStyle ?? ''} ${input.userCreativeNotes ?? ''}`)
  const bpmMatch = combined.match(/\b(\d{2,3})\s*bpm\b/)
  if (bpmMatch) {
    const bpm = Number(bpmMatch[1])
    if (bpm <= 78) return { band: 'slow_contemplative', bpmRange: `${bpm} BPM (lento/contemplativo)` }
    if (bpm >= 112) return { band: 'upbeat_kinetic', bpmRange: `${bpm} BPM (enérgico/cinético)` }
    return { band: 'mid_narrative', bpmRange: `${bpm} BPM (andamento médio/narrativo)` }
  }

  const onsetRate =
    input.durationSec > 5 && typeof input.detectedOnsetsCount === 'number' && input.detectedOnsetsCount > 0
      ? input.detectedOnsetsCount / input.durationSec
      : null

  if (/\b(ballad|balada|acustico|acoustic|piano|lento|slow|intimate|worship ballad|devocional)\b/.test(combined)) {
    return { band: 'slow_contemplative', bpmRange: '62–78 BPM (estimado pelo estilo)' }
  }
  if (/\b(rock|pop rock|upbeat|energetic|fast|trap|hip hop|electronic|dance|celebration|alegre|agitado)\b/.test(combined)) {
    return { band: 'upbeat_kinetic', bpmRange: '112–134 BPM (estimado pelo estilo)' }
  }
  if (onsetRate !== null) {
    if (onsetRate < 1.1) return { band: 'slow_contemplative', bpmRange: '64–80 BPM (derivado da densidade de ataques)' }
    if (onsetRate > 2.3) return { band: 'upbeat_kinetic', bpmRange: '114–132 BPM (derivado da densidade de ataques)' }
  }
  return { band: 'mid_narrative', bpmRange: '82–108 BPM (andamento narrativo)' }
}

function detectEmotionalArc(input: CinematographicDirectorInput): {
  arc: CinematographicEmotionalArc
  palette: string[]
} {
  const lyricsNorm = normalizeToken(input.officialLyrics)
  const windows = input.energyArc15sWindows ?? []
  const palette: string[] = []

  if (/\b(esperanca|luz|vitoria|gloria|amanhecer|renascer|viver|fogo|coroa|trono|forca)\b/.test(lyricsNorm)) {
    palette.push('elevação e triunfo emocional')
  }
  if (/\b(saudade|lagrima|dor|silencio|noite|sozinho|calma|abraco|coracao|paz|oracao)\b/.test(lyricsNorm)) {
    palette.push('intimidade vulnerável e contemplação')
  }
  if (/\b(estrada|vento|tempo|memoria|cidade|casa|mar|ceu|horizonte|chuva)\b/.test(lyricsNorm)) {
    palette.push('jornada narrativa e poesia visual')
  }
  if (palette.length === 0) {
    palette.push('presença cênica autêntica e conexão humana')
  }

  if (windows.length >= 3) {
    const first = windows[0]!.avgRms
    const lastHalfMax = Math.max(...windows.slice(Math.floor(windows.length / 2)).map((w) => w.avgRms))
    const minRms = Math.min(...windows.map((w) => w.avgRms))
    const maxRms = Math.max(...windows.map((w) => w.avgRms))
    const ratio = minRms > 0.0001 ? maxRms / minRms : 1

    if (lastHalfMax > first * 1.45 && ratio >= 1.6) {
      return { arc: 'crescendo_anthem', palette }
    }
    if (ratio >= 2.0) {
      return { arc: 'contrasting_dynamics', palette }
    }
    if (maxRms < 0.09) {
      return { arc: 'intimate_arc', palette }
    }
    return { arc: 'sustained_drive', palette }
  }

  if (input.requestedFormat === 'acoustic' || input.requestedFormat === 'documentary') {
    return { arc: 'intimate_arc', palette }
  }
  return { arc: 'crescendo_anthem', palette }
}

interface VisualStylePreset {
  id: string
  title: string
  lighting: CinematographicLanguageBlueprint['lightingLanguage']
  camera: CinematographicLanguageBlueprint['cameraLanguage']
  atmosphere: CinematographicLanguageBlueprint['artDirectionAndAtmosphere']
  keywords: string[]
}

export const VISUAL_STYLE_PRESETS: VisualStylePreset[] = [
  {
    id: 'sculpted-architectural-chiaroscuro',
    title: 'Fotografia Arquitetônica Esculpida com Luz Direcional Natural',
    lighting: {
      keyStyle: 'luz principal lateral motivada por janela ou luminária prática com recorte suave em borda',
      colorTemperature: 'equilíbrio orgânico entre fontes práticas quentes (3200K) e luz ambiente neutra-fria (5200K–5600K)',
      contrastProfile: 'contraste moderado-alto com áreas de respiro em sombra natural e pretos limpos',
      avoidCliché: 'evitar luz plana frontal uniforme, banho âmbar repetitivo, névoa artificial ou feixes volumétricos decorativos',
    },
    camera: {
      lensPalette: '35mm para planos médios narrativos, 50mm/85mm para closes vocais com separação suave',
      framingPhilosophy: 'enquadramentos assimétricos com profundidade arquitetônica em primeiro e último plano',
      motionGrammar: 'movimentos contidos e motivados pela respiração musical (dolly lento, micro-push no refrão)',
      depthOfFieldStrategy: 'f/2.0–f/2.8 nos closes vocais preservando nitidez facial; f/4.0–f/5.6 nos planos de banda/palco',
    },
    atmosphere: {
      spatialMood: 'arquitetura de madeira, concreto cru ou pedra com volume tridimensional real e ar límpido',
      texturesAndMaterials: 'madeira envelhecida, tecidos naturais foscos, metais escovados sem brilho estourado',
      atmosphericMotif: 'ar limpo com modelagem real de luz e sombra projetada nas superfícies arquitetônicas (sem partículas flutuantes ou névoa artificial)',
    },
    keywords: ['chiaroscuro', 'madeira', 'concreto', 'contraluz', 'arquitetura'],
  },
  {
    id: 'natural-daylight-organic',
    title: 'Luz Natural Orgânica de Dia Real e Profundidade Fotográfica',
    lighting: {
      keyStyle: 'luz solar direcional difusa de janela ampla, céu aberto ou final de tarde real',
      colorTemperature: 'luz natural equilibrada (4500K–5400K) com preenchimento orgânico neutro e tons de pele fiéis',
      contrastProfile: 'contraste orgânico de cinema independente com exposição equilibrada e altas luzes contidas',
      avoidCliché: 'evitar iluminação teatral artificial, poeira iluminada decorativa ou fumaça de palco fechado',
    },
    camera: {
      lensPalette: '28mm/35mm em planos abertos ambientais e 50mm natural para intimidade vocal',
      framingPhilosophy: 'composições respiráveis com janelas, horizonte, reflexos reais e espaço negativo elegante',
      motionGrammar: 'flutuação sutil de câmera na mão estabilizada nas estrofes e deslizamento lateral calmo nos refrões',
      depthOfFieldStrategy: 'f/2.2 nos retratos íntimos, mantendo o ambiente reconhecível em desfoque cremoso',
    },
    atmosphere: {
      spatialMood: 'ambiente aberto, estúdio banhado por luz natural limpa ou locação externa realista',
      texturesAndMaterials: 'linho, tijolo aparente, vegetação real, vidro limpo com reflexo físico coerente',
      atmosphericMotif: 'atmosfera cristalina com movimento natural real de folhagem, brisa em tecidos ou nuvens no céu',
    },
    keywords: ['janela', 'natural', 'dia', 'organico', 'externa', 'solar'],
  },
  {
    id: 'kinetic-stage-concert-cinema',
    title: 'Cinema de Palco Cinético com Profundidade de Concerto',
    lighting: {
      keyStyle: 'truss superior e backlights direcionais sincronizados à dinâmica da banda, com key-light limpa no rosto do cantor',
      colorTemperature: 'branco neutro/tungstênio limpo nos rostos com acentos coloridos motivados pelos refletores reais do palco',
      contrastProfile: 'dinâmico: contido nas estrofes, expansivo nos refrões e solos instrumentais',
      avoidCliché: 'evitar estroboscópio agressivo, partículas artificiais ou névoa excessiva que lave o contraste',
    },
    camera: {
      lensPalette: '24mm para plano geral mestre do palco, 50mm para interação vocal, 85mm/105mm para closes de instrumento e rosto',
      framingPhilosophy: 'alternância disciplinada entre eixo frontal do cantor, diagonais dos músicos e plano mestre de continuidade',
      motionGrammar: 'tracking lateral elegante no refrão, estático firme nos versos íntimos, detalhes rítmicos na bateria/cordas',
      depthOfFieldStrategy: 'f/2.8 no cantor e músicos em destaque; f/5.6 no plano geral mestre para leitura clara da banda inteira',
    },
    atmosphere: {
      spatialMood: 'palco estruturado de concerto/DVD com geografia coerente, ar limpo e profundidade real de plateia ou galpão',
      texturesAndMaterials: 'cabos, pedestais, amplificadores, madeira do palco, metais acústicos autênticos',
      atmosphericMotif: 'nitidez fotográfica de concerto ao vivo com separação real de planos e luzes práticas limpas (fumaça de palco apenas se prevista no conceito)',
    },
    keywords: ['palco', 'show', 'dvd', 'concerto', 'truss', 'plateia', 'banda'],
  },
  {
    id: 'cool-nocturnal-practical-cinema',
    title: 'Noturno Realista em Fontes Práticas e Contraste Urbano',
    lighting: {
      keyStyle: 'fontes práticas visíveis em cena (abajures, arandelas, postes distantes, vitrines) modelando o rosto com realismo',
      colorTemperature: 'azul noturno realista (5800K–6200K) no fundo equilibrado por tungstênio prático (2900K–3200K) no sujeito',
      contrastProfile: 'alto alcance dinâmico com pretos ricos, sombras verossímeis e altas luzes contidas sem estouro',
      avoidCliché: 'evitar estética cyberpunk neon roxo/ciano exagerada, flares artificiais ou neblina sem motivo',
    },
    camera: {
      lensPalette: '35mm prime cinematográfica para narrativa, 65mm/85mm para emoção vocal próxima',
      framingPhilosophy: 'enquadramentos contemplativos com molduras internas (portas, janelas, corredores, reflexos reais)',
      motionGrammar: 'push-in imperceptível durante frases de clímax e quadros contemplativos estáveis nos respiros',
      depthOfFieldStrategy: 'f/1.8–f/2.2 criando bokeh orgânico e limpo nas luzes práticas de fundo',
    },
    atmosphere: {
      spatialMood: 'interiores silenciosos ao entardecer/noite, estúdio intimista ou ruas noturnas reais com ar límpido',
      texturesAndMaterials: 'vidro, asfalto real, concreto fosco, lã e algodão pesado',
      atmosphericMotif: 'ar noturno limpo com reflexos ópticos naturais em superfícies reais e silhuetas de luz prática à distância',
    },
    keywords: ['noturno', 'reflexo', 'tungstenio', 'urbano', 'crepusculo', 'noite'],
  },
  {
    id: 'monolith-minimal-editorial',
    title: 'Editorial Minimalista Escultural com Negativo Expressivo',
    lighting: {
      keyStyle: 'softbox zenital ou janela alta única desenhando silhueta limpa e expressão nítida',
      colorTemperature: 'neutro editorial (4200K–5000K) com paleta reduzida e precisa',
      contrastProfile: 'limpo, escultórico e focado na microexpressão vocal e corporal',
      avoidCliché: 'evitar excesso de objetos decorativos, poeira flutuante ou efeitos atmosféricos competindo com a performance',
    },
    camera: {
      lensPalette: '40mm e 75mm prime para distorção zero e presença editorial impecável',
      framingPhilosophy: 'simetria deliberada nos momentos de afirmação e regra dos terços nas transições reflexivas',
      motionGrammar: 'câmera rigorosamente controlada — quase fotográfica nas pausas e movimento linear sutil no refrão',
      depthOfFieldStrategy: 'f/2.4–f/3.2 preservando textura do rosto, mãos e instrumentos com fundo limpo',
    },
    atmosphere: {
      spatialMood: 'galeria, estúdio de pé-direito alto ou espaço arquitetônico depurado e cristalino',
      texturesAndMaterials: 'gesso mineral, linho cru, madeira clara, aço fosco',
      atmosphericMotif: 'jogo geométrico limpo de luz e sombra projetada no piso e paredes, sem partículas nem névoa',
    },
    keywords: ['minimalista', 'editorial', 'galeria', 'zenital', 'escultural', 'simetria'],
  },
  {
    id: 'overcast-documentary-verite',
    title: 'Realismo Documental em Luz Difusa e Paleta Verdadeira',
    lighting: {
      keyStyle: 'luz ambiente natural difusa (céu nublado, claraboia ampla ou iluminação real do local sem artifícios)',
      colorTemperature: 'branco neutro fiel ao ambiente (5200K–5800K) preservando cores verdadeiras de pele, roupas e arquitetura',
      contrastProfile: 'graduação natural de câmera de cinema digital (ARRI/Cooke look) com meios-tons ricos e zero exagero',
      avoidCliché: 'evitar filtros quentes artificiais, raios de luz cenográficos, partículas ou glow sintético',
    },
    camera: {
      lensPalette: '35mm e 50mm esféricas clássicas com fidelidade geométrica e foco orgânico',
      framingPhilosophy: 'enquadramento observacional humano valorizando gestos reais, ambiente cotidiano e profundidade natural',
      motionGrammar: 'câmera orgânica apoiada no ombro ou dolly discreto acompanhando ação física verdadeira',
      depthOfFieldStrategy: 'f/2.8–f/4.0 equilibrando presença do sujeito e leitura nítida da locação real',
    },
    atmosphere: {
      spatialMood: 'locação real contemporânea com atmosfera completamente limpa e aparência de filmagem documental profissional',
      texturesAndMaterials: 'concreto, alvenaria real, algodão, couro envelhecido, vegetação e superfícies naturais',
      atmosphericMotif: 'ar absolutamente limpo e realista, valorizando composição, movimento humano e luz verdadeira',
    },
    keywords: ['documental', 'difusa', 'nublado', 'realismo', 'observacional', 'neutro'],
  },
]

function extractOverusedMotifsFromHistory(history: ArtistPastCinematographicRecord[]): {
  overusedText: string
  antiRepetitionConstraints: string[]
  repeatedLocations: string[]
} {
  if (!history.length) {
    return {
      overusedText: '',
      antiRepetitionConstraints: [],
      repeatedLocations: [],
    }
  }

  const allText = history
    .map((h) =>
      [h.title, h.format, h.artisticConcept, h.summaryScript, h.cinematographyLanguage, ...(h.locations ?? [])]
        .filter(Boolean)
        .join(' '),
    )
    .join('\n')
  const norm = normalizeToken(allText)

  const repeatedLocations = [...new Set(history.flatMap((h) => h.locations ?? []).map((s) => s.trim()).filter(Boolean))].slice(0, 6)
  const constraints: string[] = []
  if (repeatedLocations.length > 0) {
    constraints.push(
      `Evitar repetir automaticamente os mesmos cenários já usados pelo artista (${repeatedLocations.join('; ')}), salvo justificativa explícita de continuidade da turnê/álbum.`,
    )
  }

  const pastTitles = history.map((h) => h.title).filter(Boolean).slice(0, 5)
  if (pastTitles.length > 0) {
    constraints.push(
      `Diferenciar assinatura visual, paleta de luz, enquadramentos e ritmo de edição em relação às produções anteriores (${pastTitles.join(', ')}).`,
    )
  }

  return {
    overusedText: norm,
    antiRepetitionConstraints: constraints,
    repeatedLocations,
  }
}

/**
 * Gera a assinatura cinematográfica própria de cada produção (Seção 1 — Diretor Cinematográfico Inteligente),
 * variando naturalmente linguagem de câmera, luz, cenários, ritmo e direção de arte com base na música
 * e no histórico do artista, sem forçar diversidade quando a continuidade artística exigir consistência.
 */
export function buildCinematographicBlueprint(
  input: CinematographicDirectorInput,
): CinematographicLanguageBlueprint {
  const tempo = detectTempoBand(input)
  const emotion = detectEmotionalArc(input)
  const historyInfo = extractOverusedMotifsFromHistory(input.artistHistory ?? [])
  const format = input.requestedFormat || 'hybrid'
  const presentationStyle = (input.presentationStyle ?? '').trim() || format
  const genreSummary = (input.sunoStyle ?? '').trim() || 'música contemporânea autoral'

  // Pontua cada preset pela adequação à música/formato e penaliza presets já muito repetidos no histórico do artista
  const seedHash = crypto
    .createHash('sha256')
    .update(`${input.projectName}|${format}|${genreSummary}|${input.officialLyrics.slice(0, 220)}`)
    .digest()
  const tieBreaker = seedHash[0]! % VISUAL_STYLE_PRESETS.length

  const combinedShowText = normalizeToken(
    `${input.projectName} ${input.sunoStyle ?? ''} ${input.userCreativeNotes ?? ''} ${presentationStyle}`,
  )
  const isLiveConcertOrStadium =
    format === 'live_show' ||
    /\b(live[_\s-]?show|show\s+ao\s+vivo|show\s+gospel|estadio|stadium|arena|dvd\s+ao\s+vivo|live\s+worship|concerto\s+ao\s+vivo)\b/.test(
      combinedShowText,
    )
  const hasRegisteredBand = (input.artistProfile?.bandMembers?.length ?? 0) > 0

  const scored = VISUAL_STYLE_PRESETS.map((preset, idx) => {
    let score = 0
    if (isLiveConcertOrStadium && preset.id === 'kinetic-stage-concert-cinema') score += 7
    if (isLiveConcertOrStadium && preset.id === 'overcast-documentary-verite') score -= 4
    if (format === 'acoustic' && (preset.id === 'natural-daylight-organic' || preset.id === 'sculpted-architectural-chiaroscuro')) score += 4
    if (format === 'studio' && (preset.id === 'sculpted-architectural-chiaroscuro' || preset.id === 'monolith-minimal-editorial')) score += 4
    if (format === 'narrative' && (preset.id === 'cool-nocturnal-practical-cinema' || preset.id === 'natural-daylight-organic' || preset.id === 'overcast-documentary-verite')) score += 4
    if (format === 'cinematic' && (preset.id === 'cool-nocturnal-practical-cinema' || preset.id === 'sculpted-architectural-chiaroscuro' || preset.id === 'natural-daylight-organic')) score += 4
    if (format === 'documentary' && (preset.id === 'overcast-documentary-verite' || preset.id === 'natural-daylight-organic')) score += 4
    if (tempo.band === 'upbeat_kinetic' && preset.id === 'kinetic-stage-concert-cinema') score += 2
    if (tempo.band === 'slow_contemplative' && (preset.id === 'monolith-minimal-editorial' || preset.id === 'cool-nocturnal-practical-cinema' || preset.id === 'overcast-documentary-verite')) score += 2

    // Penaliza repetição de estética já usada nas produções anteriores do mesmo artista
    if (historyInfo.overusedText) {
      const overlapCount = preset.keywords.filter((kw) => historyInfo.overusedText.includes(kw)).length
      score -= overlapCount * 1.6
    }

    // Desempate determinístico específico por música para evitar que duas músicas similares recebam o mesmo molde
    if (idx === tieBreaker) score += 0.75
    return { preset, score }
  }).sort((a, b) => b.score - a.score)

  const chosen = scored[0]!.preset

  const editingRhythm: CinematographicLanguageBlueprint['editingRhythm'] =
    tempo.band === 'upbeat_kinetic'
      ? {
          introHoldSecRange: '4.5–6.5s construindo expectativa antes da entrada vocal',
          versePaceSecRange: '4.5–7.0s acompanhando frases rítmicas sem cortes mecânicos fixos',
          chorusPaceSecRange: '3.5–5.5s alternando cantor próximo, banda em energia e B-roll de impacto',
          bridgeOrSoloStrategy: 'destacar solo instrumental com 2 ângulos complementares (mãos/instrumento + expressão)',
          outroResolution: 'desaceleração gradual para plano mais aberto e corte limpo no decaimento final',
          antiMechanicalRule: 'Variar duração real conforme fraseologia e ataques musicais; nunca cortar em intervalos fixos repetitivos.',
        }
      : tempo.band === 'slow_contemplative'
        ? {
            introHoldSecRange: '6.0–8.0s em plano contemplativo estabelecendo atmosfera',
            versePaceSecRange: '6.5–10.0s sustentando respiração emocional e microexpressões no lipsync',
            chorusPaceSecRange: '5.5–8.0s intensificando aproximação e contraluz no clímax',
            bridgeOrSoloStrategy: 'respiro visual com B-roll poético ou close instrumental calmo sem pressa',
            outroResolution: 'sustentar plano final estável até a última nota sem cortes bruscos',
            antiMechanicalRule: 'Permitir que planos sustentem emoção real conforme a dinâmica acústica; proibir cortes ansiosos ou mecânicos.',
          }
        : {
            introHoldSecRange: '5.0–7.5s apresentando universo visual e tom emocional',
            versePaceSecRange: '5.5–8.5s seguindo fronteiras reais de frases da letra',
            chorusPaceSecRange: '4.5–6.8s ampliando energia visual com alternância planejada de planos',
            bridgeOrSoloStrategy: 'contrastar linguagem visual na ponte/solo (mudança motivada de escala e ângulo)',
            outroResolution: 'fechamento coerente retomando o motivo visual principal em resolução serena',
            antiMechanicalRule: 'Cortar exclusivamente por intenção musical (entrada de frase, refrão, virada, solo, respiro), jamais em grade rígida.',
          }

  const performanceInterpretation =
    emotion.arc === 'crescendo_anthem'
      ? 'Começar contido e introspectivo nas primeiras estrofes, abrindo postura, olhar e intensidade vocal progressivamente até a entrega plena no refrão final.'
      : emotion.arc === 'contrasting_dynamics'
        ? 'Alternar recolhimento íntimo nos momentos suaves com projeção corporal e vocal firme nos picos musicais.'
        : emotion.arc === 'intimate_arc'
          ? 'Interpretação próxima, sincera e minimalista, priorizando microexpressões oculares, respiração visível e naturalidade sem gestos teatrais exagerados.'
          : 'Presença cênica constante, confiante e conectada com a banda e a câmera do início ao fim.'

  const continuityJustifiedElements: string[] = [
    'Identidade física permanente do artista e dos músicos cadastrados (CharacterSheet/BandSheet e instrumentos oficiais).',
  ]
  if (format === 'live_show' || format === 'studio' || format === 'acoustic') {
    continuityJustifiedElements.push(
      'Continuidade espacial do palco/estúdio e posicionamento coerente da banda a partir do plano geral mestre.',
    )
  }
  if (input.artistProfile?.musicalIdentity?.visualSignature?.trim()) {
    continuityJustifiedElements.push(
      `Assinatura artística declarada do perfil: ${input.artistProfile.musicalIdentity.visualSignature.trim()}.`,
    )
  }

  const signatureId = `${chosen.id}:${seedHash.toString('hex').slice(0, 8)}`

  const promptDirectiveBlock = [
    `DIREÇÃO CINEMATOGRÁFICA EXCLUSIVA DESTA PRODUÇÃO (${chosen.title} | assinatura ${signatureId}):`,
    `- Estilo musical e andamento: ${genreSummary} · ${tempo.bpmRange} · Arco emocional: ${emotion.arc} (${emotion.palette.join('; ')}).`,
    `- Formato editorial: ${format} · Estilo de apresentação: ${presentationStyle}.`,
    `- Direção de fotografia: lentes ${chosen.camera.lensPalette}; enquadramento: ${chosen.camera.framingPhilosophy}; movimento: ${chosen.camera.motionGrammar}; DoF: ${chosen.camera.depthOfFieldStrategy}.`,
    `- Iluminação: ${chosen.lighting.keyStyle}; temperatura: ${chosen.lighting.colorTemperature}; contraste: ${chosen.lighting.contrastProfile}. (${chosen.lighting.avoidCliché}).`,
    `- Direção de arte e atmosfera: ${chosen.atmosphere.spatialMood}; texturas: ${chosen.atmosphere.texturesAndMaterials}; padrão de atmosfera limpa: ${chosen.atmosphere.atmosphericMotif}.`,
    `- ${PERMANENT_PHOTOREALISTIC_CLEAN_ATMOSPHERE_DIRECTIVE}`,
    ...(hasRegisteredBand
      ? [
          '- REGRA INEGOCIÁVEL DE BANDA ATIVA: O artista possui banda cadastrada — NUNCA projete palco vazio ou instrumentos musicais parados sem músicos tocando; toda passagem/solo/virada musical deve destacar a banda ou o integrante tocando, e todo plano vocal que mostre profundidade de palco/instrumentos deve manter a banda tocando ao vivo atrás do cantor.',
        ]
      : []),
    ...(isLiveConcertOrStadium
      ? [
          '- REGRA INEGOCIÁVEL DE SHOW AO VIVO / ESTÁDIO GOSPEL (`live_show`): PROIBIDO ABSOLUTO estádio vazio, arquibancadas desertas, gramado/arena sem público ou passagem de som sem plateia! Exigir plateia real numerosa em adoração genuína (mãos levantadas, rostos emocionados, luzes na arquibancada) e iluminação real de show gospel (holofotes, refletores de truss, contra-luz quente de palco, atmosfera viva de grande concerto). Todos os B-rolls de show ao vivo devem retratar plateia real adorando e iluminação real de show gospel — nunca palco vazio ou estádio deserto.',
        ]
      : []),
    `- Ritmo de edição musical: intro ${editingRhythm.introHoldSecRange}; estrofes ${editingRhythm.versePaceSecRange}; refrões ${editingRhythm.chorusPaceSecRange}; ponte/solo: ${editingRhythm.bridgeOrSoloStrategy}; finalização: ${editingRhythm.outroResolution}.`,
    `- Interpretação: ${performanceInterpretation}`,
    ...(historyInfo.antiRepetitionConstraints.length > 0
      ? [`- Anti-repetição em relação a produções anteriores do artista:\n  * ${historyInfo.antiRepetitionConstraints.join('\n  * ')}`]
      : ['- Primeira produção analisada sem histórico repetitivo a evitar; estabelecer linguagem autoral marcante.']),
    `- Continuidade artística legitimamente preservada: ${continuityJustifiedElements.join(' ')}`,
  ].join('\n')

  return {
    signatureId,
    title: chosen.title,
    format,
    presentationStyle,
    genreSummary,
    tempoBand: tempo.band,
    estimatedBpmRange: tempo.bpmRange,
    emotionalArc: emotion.arc,
    emotionalPalette: emotion.palette,
    lightingLanguage: chosen.lighting,
    cameraLanguage: chosen.camera,
    editingRhythm,
    artDirectionAndAtmosphere: chosen.atmosphere,
    performanceInterpretation,
    antiRepetitionConstraints: historyInfo.antiRepetitionConstraints,
    continuityJustifiedElements,
    promptDirectiveBlock,
  }
}
