import type { ProfessionalQcCriteriaScores } from './montageLabAndDirector'
import type { RichMusicalEditingMap } from './mediaAndMusicIntelligence'

export type AudiovisualLens = 'live' | 'album' | 'studio' | 'acoustic' | 'outdoor' | 'narrative' | 'cinematic' | 'performance' | 'documentary' | 'hybrid'

export interface AudiovisualFormatSelection {
  requestedFormat?: string | null
  presentationStyle?: string | null
  editorialFormat?: string | null
  approvedConceptFormat?: string | null
  productionNotes?: string | null
}

export type AudiovisualQcWeights = Partial<ProfessionalQcCriteriaScores>

export interface AudiovisualFormatContext {
  primary: string | null
  source: 'brief' | 'production_settings' | 'approved_concept' | 'production_evidence' | 'director' | 'open'
  lenses: AudiovisualLens[]
  evidence: string[]
  trackWindows?: Array<{ title: string; startSec: number; endSec: number }>
  research: string[]
  direction: string[]
  review: string[]
  qcWeights: AudiovisualQcWeights
  /** External shots are still possible with a deliberate, authorized editorial plan. */
  requireDeliberateExpansion: boolean
}

const descriptors: Record<AudiovisualLens, { label: string; match: RegExp; research: string; direction: string; review: string; weights: AudiovisualQcWeights }> = {
  album: {
    label: 'DVD / álbum visual', match: /\b(dvd|album visual|visual album|concert film|filme concerto)\b/,
    research: 'concert film editor chapter sequencing visual album graphic identity encore track transitions',
    direction: 'Examine a ordem das faixas e a identidade visual do conjunto. Planeje abertura, progressão gráfica e fecho por faixa, além das passagens entre faixas, quando o repertório estiver disponível.',
    review: 'Compare as fronteiras das faixas e retenha a continuidade de identidade. Solicite ordem e material adjacente quando ainda faltarem, sem simular um álbum completo.',
    weights: { visualContinuity: 3, originality: 3, legibility: 2, musicalFidelity: 2 },
  },
  outdoor: {
    label: 'Sessão ao ar livre', match: /\b(ar livre|outdoor|externa|locacao externa|em exterior)\b/,
    research: 'outdoor music session location scouting sun direction wind recording landscape continuity cinematographer',
    direction: 'Use a locação como parte da cena. Explore profundidade e movimentos disponíveis sem perder orientação solar, clima, vento, figurino e acústica entre planos.',
    review: 'Compare a posição da luz, o horizonte, o movimento do ambiente e o som local nos cortes. Corrija com material compatível diante de uma ruptura física.',
    weights: { spatialContinuity: 3, visualContinuity: 3, naturalness: 2, footageQuality: 2 },
  },
  live: {
    label: 'Show ao vivo', match: /\b(live show|show ao vivo|show de celebracao|show intimista|live big stage|live session|concerto (?:ao vivo|musical)|festival|palco ao vivo|culto ao vivo|gravacao congregacional|worship congregacional|worship intimista ao vivo|worship session)\b/,
    research: 'live concert multicamera director stage geography eyelines synchronized coverage authentic audience reactions',
    direction: 'Mantenha eixo, mapa de palco, LED, luz, posição de banda e instrumentos. Reserve cobertura legível da voz nas frases cantadas. Use somente reações da plateia do evento confirmado e deixe os materiais determinarem a escala do show.',
    review: 'Inspecione sincronismo e boca visível nas frases, entradas dos músicos, direção do olhar e continuidade palco–plateia. Sem captação confirmada, registre a lacuna e dispense reações da plateia.',
    weights: { spatialContinuity: 3, lipSyncIntegrity: 3, musicalFidelity: 2, artistIdentity: 2 },
  },
  studio: {
    label: 'Performance em estúdio', match: /\b(studio|estudio|studio performance|gravacao de estudio)\b/,
    research: 'recording studio performance film continuous takes microphone room layout controlled lighting session cinematography',
    direction: 'Organize a cobertura pelo espaço real da sala, microfones, músicos e execução. Preserve os eixos e as conexões naturais entre instrumento, mãos e voz.',
    review: 'Confira conexões de equipamento, posição dos intérpretes, luz e sincronia ao trocar de câmera. Retire reações ou planos de arena sem relação com a sessão.',
    weights: { visualContinuity: 3, spatialContinuity: 2, lipSyncIntegrity: 2, naturalness: 3 },
  },
  acoustic: {
    label: 'Sessão acústica', match: /\b(acoustic|acustic[ao]|unplugged|acoustic session)\b/,
    research: 'acoustic intimate music session room tone musicians breathing minimal coverage recording engineer',
    direction: 'Parta do arranjo e da relação entre os músicos. Procure gestos, respiros e caudas de som que sustentem ou interrompam os planos com intenção.',
    review: 'Verifique continuidade de respiros, decaimento do som, instrumentos e gestos. Reavalie cortes que abafem um momento da interpretação.',
    weights: { naturalness: 3, musicalFidelity: 3, emotionalImpact: 2, lipSyncIntegrity: 2 },
  },
  narrative: {
    label: 'Clipe narrativo', match: /\b(narrative|narrativ[ao]|ficcao)\b/,
    research: 'narrative music video cinematographer director character arc visual motif causal montage production breakdown',
    direction: 'Traduzir o significado da letra em ações, ponto de vista e mudanças dramáticas, considerando tempo e espaço. Defina a função de cada retorno à performance, se houver.',
    review: 'Verifique causalidade entre planos, arco dos personagens e reconexão com a música. Remonte um elo ausente antes de mascará-lo com transição.',
    weights: { narrativeCoherence: 3, emotionalImpact: 3, originality: 2, visualContinuity: 2 },
  },
  cinematic: {
    label: 'Clipe cinematográfico', match: /\b(cinematic|cinematografic[ao])\b/,
    research: 'cinematographer music video light motivated framing visual language thematic progression color workflow',
    direction: 'Construa a linguagem visual a partir do sentido da faixa, da direção de arte e da transformação do espaço ou personagem. Escolha movimento, contraste e grafismo após testar as tomadas disponíveis.',
    review: 'Inspecione a progressão visual, os raccords de luz e olhar e se o desenho gráfico participa da ideia. Compare alternativas em prévia na transição para o clímax e no fecho.',
    weights: { colorGrading: 3, emotionalImpact: 2, narrativeCoherence: 2, originality: 3 },
  },
  performance: {
    label: 'Clipe de performance', match: /\b(performance|performance clip|execucao musical)\b/,
    research: 'music performance video playback synchronization singer eyeline band coverage instrumental cutaways editor',
    direction: 'Construa o arco pelo corpo do intérprete e pela execução. Procure cortes de eixo e insertos de instrumentos motivados pelo arranjo, com espaço para a expressão vocal.',
    review: 'Inspecione a boca no tempo da frase e a execução dos instrumentos. Troque ângulos que escondam a interpretação nas frases essenciais.',
    weights: { lipSyncIntegrity: 3, artistIdentity: 3, editingRhythm: 2, musicalFidelity: 2 },
  },
  documentary: {
    label: 'Documentário observacional', match: /\b(documentary|documental|documentari[oa]|observacional)\b/,
    research: 'observational documentary ethics archive source verification generative reenactment disclosure editing accountability',
    direction: 'Estabeleça quem filmou, o que ocorreu e de onde veio o registro. Qualquer imagem gerada ou reconstituição exige identificação editorial legível durante o trecho e registro da procedência.',
    review: 'Verifique procedência e concordância entre som e imagem. Substitua registros sem origem demonstrada ou responsabilize-os explicitamente como ilustração, com texto legível na prévia.',
    weights: { narrativeCoherence: 2, naturalness: 3, legibility: 3, technicalIntegrity: 3 },
  },
  hybrid: {
    label: 'Híbrido', match: /\b(hybrid|hibrid[oa])\b/,
    research: 'hybrid music film editing change of point of view performance intercut documentary fiction narrative modes',
    direction: 'Defina onde cada linguagem assume a obra e o que dispara essa passagem. Identifique as zonas de captação, ficção ou ilustração quando a procedência muda.',
    review: 'Inspecione cada transição de linguagem e confira se o público entende a troca de ponto de vista. Conserve critérios específicos das linguagens confirmadas.',
    weights: { narrativeCoherence: 3, musicalFidelity: 2, originality: 2, visualContinuity: 2 },
  },
}

function normalized(value: string): string {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/_/g, ' ').trim()
}

const lensEntries = Object.entries(descriptors) as Array<[AudiovisualLens, (typeof descriptors)[AudiovisualLens]]>

function lensesFor(label: string): AudiovisualLens[] {
  const value = normalized(label).split(/\b(?:sem|exceto|nao incluindo|nao como)\b/)[0] ?? ''
  if (value === 'worship') return ['live']
  if (value === 'cinematic dvd') return ['album', 'live']
  const lenses = lensEntries.filter(([, descriptor]) => descriptor.match.test(value)).map(([lens]) => lens)
  return lenses.length > 1 && /performance (em|ao|de)|studio performance|outdoor performance/.test(value)
    ? lenses.filter((lens) => lens !== 'performance')
    : lenses
}

function explicitFormat(instruction: string): string | undefined {
  for (const line of instruction.split(/\r?\n/)) {
    const labeled = line.match(/^\s*(?:[-*#]+\s*)?(?:\*{2})?formato(?:\s+(?:audiovisual|principal))?(?:\*{2})?\s*:\s*(.+)$/iu)?.[1]
    if (labeled && !/^(?:nao\b|sem\b)/.test(normalized(labeled))) return labeled.replace(/^\*{2}|\*{2}$/g, '').trim().slice(0, 240)
    const imperative = line.trim().replace(/^[-*]\s+/, '')
    const directive = normalized(imperative).match(/^\s*(?:[-*]\s+)?(?:(?:quero|faca|crie|edite|monte|produza)(?:\s+(?:a|o|essa|esse|esta|este|producao|video|clipe|musica|isto|isso))*)\s+(?:em formato de|no formato de|como|um|uma)\s+([^.!?;\n]+)/u)?.[1]
    if (directive && !/^(?:nao|sem)\b/.test(directive) && lensesFor(directive).length) return directive.trim().slice(0, 240)
  }
}

/** Musical energy can refine a known context. It cannot authenticate a location or audience. */
export function resolveAudiovisualFormat(input: {
  selection?: AudiovisualFormatSelection
  instruction?: string
  musicalMap?: RichMusicalEditingMap
  audioAnalyzed?: boolean
  hasLyrics?: boolean
  visualAssets?: number
  performanceCoverage?: boolean
  hasApprovedReferences?: boolean
  stageMap?: string | null
  trackWindows?: AudiovisualFormatContext['trackWindows']
}): AudiovisualFormatContext {
  const selection = input.selection ?? {}
  const instruction = input.instruction ?? ''
  const evidence: string[] = []
  const brief = explicitFormat(instruction) ?? explicitFormat(selection.productionNotes ?? '')
  const presentation = selection.presentationStyle?.trim()
  const requested = selection.requestedFormat?.trim()
  const editorial = selection.editorialFormat?.trim()
  const approved = selection.approvedConceptFormat?.trim()
  const settings = [presentation === 'custom' ? undefined : presentation, requested === 'hybrid' && presentation === 'custom' ? undefined : requested, editorial === 'hybrid' ? undefined : editorial]
    .find((value) => value && !/^(?:auto|ai_decides|automatico)$/i.test(value))
  let primary = brief || settings || (approved && approved !== 'ai_decides' ? approved : null)
  let source: AudiovisualFormatContext['source'] = brief ? 'brief' : settings ? 'production_settings' : primary ? 'approved_concept' : 'open'
  if (!primary && input.performanceCoverage) {
    primary = 'performance'
    source = 'production_evidence'
  }
  const lenses = primary ? lensesFor(primary) : []
  if (!brief && primary && (lenses.includes('hybrid') || lenses.includes('album'))) {
    for (const lens of lensesFor(editorial ?? '')) {
      if (!lenses.includes(lens) && lens !== 'hybrid') lenses.push(lens)
    }
  }
  // Preserve a free-form label. Canonical names are only for legacy setting identifiers.
  const known = lenses[0]
  const label = primary && source !== 'brief' && known ? descriptors[known].label : primary
  if (primary) evidence.push(`${source}: ${primary}`)
  if (input.audioAnalyzed && input.musicalMap) evidence.push(`Perfil obtido da análise do áudio: ${input.musicalMap.overallEnergyProfile}.`)
  if (input.hasLyrics) evidence.push('Letra disponível para interpretação e verificação de trechos cantados.')
  if (input.visualAssets) evidence.push(`${input.visualAssets} fontes visuais disponíveis para inspeção.`)
  if (input.performanceCoverage) evidence.push('Há tomadas de performance marcadas na timeline e vinculadas a arquivos disponíveis.')
  if (input.hasApprovedReferences) evidence.push('Há referências aprovadas disponíveis para comparação.')
  if (input.stageMap?.trim()) evidence.push('Há mapa de palco informado no contexto de produção.')

  const research = lenses.map((lens) => descriptors[lens].research)
  const direction = lenses.map((lens) => descriptors[lens].direction)
  const review = lenses.map((lens) => descriptors[lens].review)
  const qcWeights: AudiovisualQcWeights = {}
  for (const lens of lenses) {
    for (const [criterion, weight] of Object.entries(descriptors[lens].weights)) {
      const key = criterion as keyof ProfessionalQcCriteriaScores
      qcWeights[key] = Math.max(qcWeights[key] ?? 1, weight)
    }
  }

  if (lenses.includes('live')) {
    const intent = normalized([primary, instruction, selection.productionNotes].filter(Boolean).join(' '))
    const quiet = /\b(intimista|intimo|contemplativ[ao]|reverente|worship)\b/.test(intent)
    const celebration = /\b(celebracao|celebrativo|festivo|celebratory)\b/.test(intent)
    const energy = input.audioAnalyzed ? input.musicalMap?.overallEnergyProfile : null
    if ((quiet && !celebration) || (!celebration && energy === 'intimate_contemplative')) {
      research.unshift('intimate live worship filming restrained coverage vocal phrasing small room congregational ambience')
      direction.push('Investigue a proximidade e a escuta coletiva nos trechos de baixa energia. Confronte a cobertura ampla com uma alternativa próxima antes de mudar de escala.')
      review.push('Compare a sustentação das frases e silêncios antes de inserir reações. Reavalie cortes que interrompam a interpretação.')
      qcWeights.naturalness = 3
    } else if ((celebration && !quiet) || (!quiet && energy === 'high_energy_anthemic')) {
      research.unshift('celebratory concert multicam wide coverage crowd call and response stage musical accents')
      direction.push('Investigue entradas de banda e respostas registradas do público nos picos reais. Defina a escala de planos a partir desses acontecimentos.')
      review.push('Confirme se a reação pertence ao mesmo momento da música e se rosto, vozes e entradas da banda continuam legíveis.')
      qcWeights.editingRhythm = 3
    }
  }
  if (lenses.includes('album') && (input.trackWindows?.length ?? 0) < 2) {
    review.push('A timeline ainda não oferece duas faixas em sequência para conferir passagem e unidade do álbum.')
  }
  if (!lenses.length) {
    direction.push('Compare hipóteses de formato com base no áudio, letra, briefing e tomadas inspecionadas. Descreva a linguagem por extenso e assinale inferências sem evidência visual.')
  }

  return {
    primary: label, source, lenses, evidence, research, direction, review, qcWeights,
    ...(lenses.includes('album') && input.trackWindows?.length ? { trackWindows: input.trackWindows } : {}),
    requireDeliberateExpansion: lenses.some((lens) => ['live', 'album', 'studio', 'acoustic', 'outdoor', 'documentary'].includes(lens)),
  }
}
