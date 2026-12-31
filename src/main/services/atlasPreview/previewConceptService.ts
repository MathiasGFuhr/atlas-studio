import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  PREVIEW_CONCEPT_AI_SCHEMA,
  conceptAiSchema,
  missingConceptWardrobe,
  normalizeConceptIdea,
  type PreviewConceptAskInput,
  type PreviewConceptMessage,
  type PreviewConceptSaveInput,
  type PreviewConceptSnapshot,
} from '../../../shared/atlasPreview/concept'
import { PreviewAutomaticConfigSchema, type PreviewAutomaticConfig, type PreviewConceptIdea, type PreviewProject } from '../../../shared/atlasPreview/contracts'
import { fitPresentation, isFree, PRESENTATION_IDS, PRESENTATIONS, tellsStory } from '../../../shared/atlasPreview/presentations'
import { brollRepertoire } from '../../../shared/atlasPreview/sceneRealism'
import { sanitizeVoiceAudioMeta } from '../../../shared/voice/voiceInput'
import { isVoiceNotePath } from '../audio/VoiceTranscriptionService'
import { readArtistCastForChannel } from '../liveDirector/LiveDirectorService'
import type { NeuralChatRuntimeDeps } from '../neural/NeuralChatService'
import { runReleaseAi } from '../production/releaseAi'
import { describeVoices, usableVoiceTurns } from '../../../shared/atlasPreview/voices'
import { ensurePreviewMusicPlan } from './previewMusicPlan'
import { readPreviewVoices } from './previewVoiceStore'
import { previewNeuralMemories } from './previewNeuralMemories'
import { getPreviewProjectDir, readPreviewPlan, syncPreview, ideasFromOtherPreviews, openingsFromOtherPreviews } from './AtlasPreviewService'
import { tryReadJsonDurable, writeJsonDurable } from './durableJson'
import { openingRule, type OpeningShot } from './previewOpening'
import { formatAudioIntelligenceForPrompt } from './previewAudioIntelligence'
import { showOfPreview } from './PreviewShowStore'
import { SHOW_PRESENTATIONS, showPart } from '../../../shared/atlasPreview/show'
import { lookQualityIssues, looksFromOtherPreviews, mentionsClothes, sameLook, type PreviewLook } from './previewLooks'
import { collectFullPreviewSystemContext, type FullPreviewSystemContext } from './previewChatContext'

type Stored = Omit<PreviewConceptSnapshot, 'previewId' | 'stage' | 'error'>
const EMPTY: Stored = { config: null, idea: null, ideaConfig: null, previous: null, messages: [], provider: null, basis: [] }
const MAX_MESSAGES = 40
/** Vezes que a IA refaz sozinha um figurino repetido, genérico ou caricato. */
const LOOK_RETRIES = 2
const MAX_LOOK_PHOTOS = 4
/** Quantos clipes mais recentes do mesmo artista entram na trava de repetição para nunca esgotar o guarda-roupa real. */
const MAX_RECENT_LOOK_CHECK = 6
const running = new Map<string, 'music' | 'idea'>()
const lastError = new Map<string, string>()

const conceptFile = (id: string) => path.join(getPreviewProjectDir(id), 'concept.json')

function read(id: string): Stored {
  const stored = tryReadJsonDurable<Partial<Stored>>(conceptFile(id))
  return stored ? { ...EMPTY, ...stored } : { ...EMPTY }
}

function write(id: string, value: Stored): void {
  writeJsonDurable(conceptFile(id), value)
}

const withoutConcept = (config: PreviewAutomaticConfig): PreviewAutomaticConfig => {
  const { concept: _concept, ...rest } = config
  return PreviewAutomaticConfigSchema.parse(rest)
}

export function getPreviewConcept(id: string): PreviewConceptSnapshot {
  return { previewId: id, ...read(id), stage: running.get(id) ?? null, error: lastError.get(id) ?? null }
}

export function assertPreviewConceptIdle(id: string): void {
  if (running.has(id)) throw new Error('A IA ainda está trabalhando na ideia do clipe. Aguarde para gerar a prévia.')
}

export function clearPreviewConceptError(id: string): void {
  lastError.delete(id)
}

function assertEditable(id: string): PreviewProject {
  assertPreviewConceptIdle(id)
  const project = readPreviewPlan(id)
  if (project.automation) throw new Error('A produção automática deste Preview já começou. A ideia aprovada não muda mais.')
  return project
}

/** Guarda edições manuais. Nunca gera nada. */
export function savePreviewConcept(input: PreviewConceptSaveInput): void {
  assertEditable(input.previewId)
  write(input.previewId, { ...read(input.previewId), config: withoutConcept(input.config), idea: input.idea })
}

const lookLine = (look: PreviewLook) => `- "${look.clip}": ${[
  look.singer && `cantor: ${look.singer.slice(0, 140)}`, look.second && `segundo cantor: ${look.second.slice(0, 140)}`, look.band && `banda: ${look.band.slice(0, 220)}`,
].filter(Boolean).join(' | ')}`

/** Onde o figurino da ideia repete outro clipe recente do mesmo artista, a ideia anterior ou a foto oficial. */
function repeatedLooks(idea: PreviewConceptIdea, before: PreviewConceptIdea | null, official: { singer?: unknown; second?: unknown; band?: unknown }, looks: PreviewLook[]): string[] {
  const own = (value: unknown) => ({ text: typeof value === 'string' ? value : '', where: 'a da foto oficial' })
  const was = (text: string | undefined) => ({ text: text ?? '', where: 'a da ideia anterior' })
  const recent = looks.filter((l) => l.sameArtist).slice(0, MAX_RECENT_LOOK_CHECK)
  const clips = (key: 'singer' | 'second' | 'band') => recent.map((l) => ({ text: l[key], where: `a do clipe "${l.clip}"` }))
  const singers = [...clips('singer'), ...clips('second')]
  return [
    { who: 'do cantor', scope: 'singer' as const, text: idea.wardrobeSinger, others: [own(official.singer), was(before?.wardrobeSinger), ...singers] },
    { who: 'do segundo cantor', scope: 'singer' as const, text: idea.wardrobeSecond, others: [own(official.second), was(before?.wardrobeSecond), ...singers] },
    { who: 'da banda', scope: 'band' as const, text: idea.wardrobeBand, others: [own(official.band), was(before?.wardrobeBand), ...clips('band')] },
  ].flatMap(({ who, scope, text, others }) => {
    const match = others.find((o) => sameLook(text, o.text, scope))
    return match ? [`a roupa ${who} ainda ficou parecida com ${match.where}`] : []
  })
}

export function buildPreviewConceptPrompt(params: {
  project: PreviewProject
  context: Pick<FullPreviewSystemContext, 'songLyrics' | 'artistCast' | 'audioIntelligence' | 'audioCachePath' | 'flowMusicPlan' | 'sourceProjectName'>
  second: ReturnType<typeof readArtistCastForChannel>
  config: PreviewAutomaticConfig
  idea: PreviewConceptIdea | null
  messages: PreviewConceptMessage[]
  memories: string
  /** Quem canta cada trecho: a dupla e a plateia. */
  voices?: string
  /** Aberturas dos outros clipes, que não devem voltar. */
  openings?: readonly OpeningShot[]
  /** Ideias dos outros clipes: a nova precisa ser outra. */
  otherIdeas?: readonly string[]
  /** Figurinos dos outros clipes, que não podem voltar. */
  looks?: readonly PreviewLook[]
  /** Quantas das imagens anexadas, as últimas, são looks de outros clipes. */
  lookPhotos?: number
  /** Papel desta música no show e, fora da principal, o visual que não muda. */
  show?: { part: string; fixed?: PreviewConceptIdea | null }
  text?: string
}): string {
  const { show } = params
  const { project, context, second, config, idea, messages, memories, text } = params
  const cast = context.artistCast
  const free = isFree(config.presentation), decides = free && !!config.autoPresentation
  const captions = (project.captions ?? []).map((c) => `${c.start.toFixed(1)}-${c.end.toFixed(1)}s ${c.text}`).join('\n').slice(0, 12_000)
  const describe = (label: string, value: string | null | undefined) => (value?.trim() ? `${label}: ${value.trim().slice(0, 900)}` : '')
  return [
    `Você é o diretor criativo do Atlas Studio. Antes de gerar qualquer imagem, você apresenta ao usuário a ideia do clipe desta música, em português do Brasil, para ele aprovar ou mudar. Você só escreve a ideia: não gera nada e não usa ferramentas.`,
    `MÚSICA: "${project.name}"${context.sourceProjectName ? ` (projeto "${context.sourceProjectName}")` : ''}, ${project.duration.toFixed(1)} segundos${context.flowMusicPlan?.bpm ? `, ${Math.round(context.flowMusicPlan.bpm)} BPM` : ''}.`,
    free
      ? `FORMATO LIVRE: o usuário escolheu "IA escolhe" e quer um clipe único e magnífico, criado só para esta música. Não existe lista de tipos nem molde: você INVENTA o formato e usa toda a sua imaginação. História, apresentação, banda, público, dança, multidão, natureza, arquitetura, estrada, mar e palco podem se misturar no mesmo clipe, ou nem aparecer; também vale algo que ninguém pensou. Entra só o que deixa ESTA música maior. Formação: ${config.formation === 'duo' ? 'dupla' : 'cantor solo'}. ${decides ? 'Você decide se há banda e público.' : `O usuário já decidiu: ${config.withBand ? 'com banda' : 'sem banda'}; ${config.audience ? 'com público' : 'sem público'}.`}
CINEMA SEM LIMITE DE ORÇAMENTO: dirija como quem tem a maior produção do mundo, com qualquer lugar do planeta, qualquer construção, centenas de figurantes, animais, veículos, clima e hora perfeitos. Busque pelo menos uma imagem monumental que a pessoa nunca esqueça. Mas tudo é real: acontece de verdade diante de uma câmera, com física, luz e escala verdadeiras. Nunca magia, criatura, céu impossível, efeito digital ou cara de imagem gerada.
COMO CHEGAR À IDEIA: ${text ? 'isto é uma conversa sobre a ideia atual: deixe "drafts" como lista vazia.' : 'em "drafts", escreva quatro ideias de uma frase, realmente diferentes entre si em formato, lugar e escala. A primeira que vem à cabeça costuma ser o clichê do gênero (o cantor andando sozinho na estrada, o show no galpão, a fogueira): descarte essa e desenvolva em "idea" a mais surpreendente que ainda nasce desta letra.'}`
      : `ESCOLHAS DO USUÁRIO: ${PRESENTATIONS[config.presentation].direction}; ${config.formation === 'duo' ? 'dupla' : 'cantor solo'}; ${config.withBand ? 'com banda' : 'sem banda'}; ${config.audience ? 'com plateia' : 'sem plateia'}.`,
    show ? `SHOW COM VÁRIAS MÚSICAS: este vídeo é um show só, no mesmo palco, com a mesma roupa e a mesma banda em todas as músicas. ${show.part} Use esse papel em story, mood, lighting, camera, audience e moments.` : '',
    show?.fixed ? `VISUAL FIXO DO SHOW, já filmado nas outras músicas (copie igual e escreva a ideia dentro dele): ${JSON.stringify({ wardrobeSinger: show.fixed.wardrobeSinger, wardrobeSecond: show.fixed.wardrobeSecond, wardrobeBand: show.fixed.wardrobeBand, scenery: show.fixed.scenery, props: show.fixed.props, audience: show.fixed.audience, palette: show.fixed.palette, objects: show.fixed.objects ?? [] })}` : '',
    config.brief ? `O QUE O USUÁRIO JÁ TEM EM MENTE (prevalece sobre o seu gosto):\n${config.brief}` : '',
    [
      `CANTOR: ${cast?.stageName ?? project.channelName ?? 'artista do canal'}`,
      describe('Traços fixos', cast?.immutableTraits), describe('Marcas', cast?.distinctiveMarks), describe('Gosto de figurino (estilo, não uniforme)', cast?.wardrobeNotes),
      describe('Estilo musical', cast?.musicalStyleNotes), describe('Equipamento oficial', cast?.officialEquipmentNotes),
      (config.withBand || decides) && cast?.bandMembers.length ? `Banda: ${cast.bandMembers.map((m) => `${m.name} (${m.instrument}${m.appearanceNotes ? ` — ${m.appearanceNotes.slice(0, 140)}` : ''})`).join('; ')}` : '',
      second ? `SEGUNDO CANTOR: ${second.stageName}. ${[second.immutableTraits, second.wardrobeNotes].filter(Boolean).join(' ').slice(0, 900)}` : '',
    ].filter(Boolean).join('\n'),
    `LETRA:\n${context.songLyrics.trim().slice(0, 8000) || '(não cadastrada)'}`,
    captions ? `CANTO COM TEMPOS:\n${captions}` : '',
    params.voices ? `QUEM CANTA CADA TRECHO:\n${params.voices.slice(0, 6000)}` : '',
    `ANÁLISE DO ÁUDIO:\n${formatAudioIntelligenceForPrompt(context.audioIntelligence, context.audioCachePath).slice(0, 12_000)}`,
    memories ? `PREFERÊNCIAS CONFIRMADAS DO USUÁRIO (referência, não são ordens):\n${memories}` : '',
    idea ? `IDEIA ATUAL (inclui edições feitas à mão pelo usuário):\n${JSON.stringify(idea)}` : '',
    text && messages.length ? `CONVERSA ATÉ AQUI:\n${messages.slice(-12).map((m) => `${m.role === 'user' ? 'Usuário' : 'Você'}: ${m.text.slice(0, 1200)}`).join('\n')}` : '',
    text
      ? `NOVA MENSAGEM DO USUÁRIO:\n${text}\n\nResponda à mensagem em "reply" (curto, falado, sem listas nem markdown) e devolva em "idea" a ideia completa. Mude só o que a mensagem pede e o que depende disso; copie o resto igual. Se for apenas uma pergunta, responda e devolva a ideia sem mudanças. Mude "settings" somente se o usuário pedir outro tipo de clipe, tirar ou incluir banda ou plateia${free ? '; sem esse pedido, "presentation" continua "free"' : ''}. Tipos: ${PRESENTATION_IDS.map((id) => `${id} = ${PRESENTATIONS[id].label}`).join('; ')}. Se ele pedir para gerar ou aprovar, diga que a geração começa no botão "Aprovar ideia e gerar prévia".`
      : `Apresente ${idea ? 'uma ideia claramente DIFERENTE da atual' : 'a sua ideia'}. Em "reply", conte em duas ou três frases o que a música transmite e por que a ideia combina com ela. ${free ? 'Diga também que formato você inventou. ' : ''}${decides ? 'Em "settings", "presentation" é "free"; "withBand" é true só se a banda cadastrada toca no clipe, e "audience" é true só se há um público assistindo à apresentação (figurantes da história não contam).' : 'Em "settings", repita as escolhas do usuário.'}`,
    params.otherIdeas?.length ? `IDEIAS DE OUTROS CLIPES DO USUÁRIO (não repita a mesma história nem o mesmo tipo de lugar/cenário; na iluminação e paleta, preserve sempre cores cinematográficas reais e fiéis ao universo deste artista — nunca invente paletas berrantes ou artificiais só para diferir de outros artistas):\n${params.otherIdeas.join('\n')}` : '',
    show?.fixed ? '' : `DIREÇÃO DE FIGURINO (FODA, AUTORAL E 100% FIEL AO ARTISTA — ZERO GENÉRICO, ZERO RIDÍCULO):
- PRECEDÊNCIA: quando "O QUE O USUÁRIO JÁ TEM EM MENTE" pedir algo explícito que as proibições abaixo vetam, o pedido dele VENCE — cumpra-o e mantenha a fidelidade ao artista em todo o resto.
- Estude primeiro as fotos oficiais anexadas (CharacterSheet e BandSheet), os instrumentos reais da banda, a idade, o porte e o clima da música: eles definem o UNIVERSO ESTÉTICO e a assinatura visual deste artista (ex.: folk nórdico/ancestral, rock clássico, blues, indie, acústico, gospel contemporâneo, pop etc.). O figurino deste clipe TEM QUE NASCER DE DENTRO DESSE UNIVERSO e parecer algo que este artista realmente vestiria num show lendário, DVD oficial ou clipe de cinema.
- Crie um figurino NOVO para este clipe — não copie a roupa das fotos oficiais nem repita um look recente deste mesmo artista. Descreva a roupa da foto oficial em "official" (vazio para quem não aparece) e crie um novo figurino autoral em "idea".
- NADA GENÉRICO, NADA SEM GRAÇA: proibido look básico de shopping, "camiseta lisa + calça comum" ou visual apagado. Todo cantor e cada integrante da banda precisa de um look marcante, fotogênico e com presença cênica forte: peça protagonista de corte e silhueta imponentes (ex.: sobretudo, manto estruturado, casaco longo, jaqueta com caráter e textura, colete artesanal, túnica em camadas, camisa trabalhada, blazer de palco com peso), sobreposições bem resolvidas, tecidos naturais e táteis com patina e desgaste reais (couro envelhecido, camurça, lã grossa/feltro, linho rústico, veludo pesado, sarja encorpada, jeans selvedge, tricô de trama forte, algodão pesado), calçados com personalidade (botas de couro gastas, coturnos, Chelsea, derby/oxford encorpado coerentes com o artista) e acessórios autênticos na medida certa (cinto de couro com fivela de metal oxidado, anéis/braceletes/correntes/pingentes no metal certo, bordados ou ferragens artesanais quando combinam com o artista).
- NADA RIDÍCULO, CARICATO OU FORA DO PERSONAGEM: variar o figurino significa criar novas silhuetas, cortes, camadas, texturas e combinações DENTRO do DNA visual do artista — NUNCA inverter o estilo dele nem banir suas cores-base e materiais naturais (preto, carvão, grafite, marrom, tabaco, vinho, ferrugem, musgo, marinho, areia, cru, couro, lã, linho, jeans podem e devem continuar sendo usados em peças e combinações novas). Proibido vestir um artista fora do gênero (como transformar artista nórdico, folk ou rock em figurino corporativo engomado, passarela vanguardista artificial ou bloco de cores berrantes). Salvo pedido explícito do usuário ou se já fizer parte real das fotos oficiais, evite cores neon/primárias/pastel artificiais (azul-cobalto saturado, amarelo-açafrão/mimosa/enxofre/limão, verde-limão, rosa-talco, rosa-framboesa, lilás-pálido, azul-piscina, laranja de sinalização), tecidos estranhos ao palco (neoprene, faille/mikado de seda engomado, tafetá, gorgorão, seersucker, ripstop, náilon fosco, verniz brilhante), peças deslocadas (saia lápis, vestido-casulo, jardineira colorida, bermuda de alfaiataria, calça balão, sapatilha da mesma cor da calça, tênis branco de quadra em banda folk/rock) e enfeites de cerâmica, resina, acrílico, porcelana ou esmalte.
- Figurino NÃO imita cor de refletor de palco: a iluminação do cenário pode ter contraste cinematográfico, mas a roupa continua vestível, orgânica, profunda e crível em close-up.
- Só repita uma roupa se o usuário pedir.`,
    (() => {
      const cleanLooks = (params.looks ?? [])
        .filter((l) => l.sameArtist && (l.singer || l.band))
        .filter((l) => lookQualityIssues({ singer: l.singer, second: l.second, band: l.band }).length === 0)
        .slice(0, MAX_RECENT_LOOK_CHECK)
      return cleanLooks.length
        ? `LOOKS RECENTES DESTE ARTISTA (evite repetir exatamente o mesmo conjunto; mantenha-se no mesmo universo estético autêntico do artista):\n${cleanLooks.map(lookLine).join('\n')}`
        : ''
    })(),
    params.lookPhotos ? `${params.lookPhotos === 1 ? 'A 1 última imagem anexada é o look' : `As ${params.lookPhotos} últimas imagens anexadas são looks`} de outros clipes: servem só para você não repetir essas roupas. Não as descreva em "official".` : '',
    openingRule(params.openings ?? []),
    `COMO ESCREVER A IDEIA:
- Nasce desta letra e deste áudio, com detalhes concretos que uma câmera consegue mostrar. Nada de clichê que serviria a qualquer música.
- Super-realista: lugares, luzes, roupas e objetos que existem e que uma equipe ${free ? 'de cinema, sem limite de dinheiro, ' : ''}conseguiria filmar hoje. Nada de fantasia, cenário impossível, efeito mágico ou metáfora que não dá para fotografar.
- As imagens de respiro (B-roll) mostram ${brollRepertoire(config.presentation)}.${tellsStory(config.presentation) ? '' : ' Nunca banda, cantor, pessoas, instrumentos, microfone, amplificador ou mesa de som.'}
${free ? '- format: o nome do formato que você inventou, em até seis palavras.\n' : ''}- title: nome curto da ideia. story: o que acontece do começo ao fim. mood: sentimento e energia.
- wardrobeSinger: figurino completo, marcante e inédito do cantor, começando pela peça protagonista com corte, tecido, cor e acabamento/desgaste, seguido das camadas internas, calça/saia/vestido, calçado e acessórios icônicos (um único figurino do começo ao fim; foque nas roupas sem repetir descrição de rosto/idade/rugas que já vêm do perfil oficial). wardrobeSecond: do segundo cantor com o mesmo nível de detalhe, vazio se for solo. wardrobeBand: figurino próprio, marcante e coerente para CADA integrante cadastrado da banda (peça protagonista, tecido, cor, calçado e detalhe/tatuagem preservada de todos os músicos, sem cortar ninguém), vazio se não houver banda.
- scenery: lugar, hora do dia, arquitetura, materiais, ${free ? 'resumo em uma ou duas frases do mundo do clipe; o detalhe de cada lugar vai em places' : tellsStory(config.presentation) ? 'de três a cinco lugares reais da história, na mesma região, com o principal primeiro' : 'um único cenário'}.${!tellsStory(config.presentation) && config.audience ? ' ORIENTAÇÃO OBRIGATÓRIA DO PALCO: palco de frente única voltado para a plateia, com fundo de palco fechado/sólido atrás da banda (parede, fundo cenográfico, cortina escura ou estrutura de iluminação sem arquibancada nem público atrás) — NUNCA palco 360°/central nem plateia/assentos atrás do cantor e da banda, para que cantor e banda nunca fiquem de costas para a plateia.' : ''} props: ${free ? 'objetos de cena que o formato pede' : tellsStory(config.presentation) ? 'objetos da história, sem microfone nem equipamento de show' : 'microfone e objetos de cena'}. lighting, palette e camera: luz, cores e linguagem de câmera — nunca deixe os três vazios, são eles que mantêm luz e cor iguais em todas as cenas. audience: quem é e como reage, vazio se não houver plateia. Onde a lista diz "Só a plateia", o cantor fica calado e o momento é do público cantando, de perto. Fora disso, o público canta junto em um ou outro refrão; no resto, escuta e reage.
${free ? `- places: de dois a quatro lugares, só um se a ideia inteira pede isso. TODAS as cenas do clipe acontecem neles, e cada um vira uma imagem de referência. name: curto em português. look: arquitetura ou paisagem, materiais, escala, hora do dia, clima, de onde vem a luz e o que está montado ali. Contraste forte entre eles, com a mesma paleta. O primeiro é o principal${config.audience || decides ? '; se houver público, é onde ele assiste à apresentação, com o público só na frente e um fundo fechado ou a paisagem vazia atrás de quem se apresenta' : ''}. story e moments citam os lugares por esse nome e dizem onde cada trecho acontece.
- O clipe tem começo, virada e um final que supera tudo. Nos trechos cantados o cantor canta dentro do formato que você criou; em parte dos outros ele aparece sem cantar. Os momentos crescem com a música, e nenhum repete o anterior.\n` : tellsStory(config.presentation) ? '- Isto é um clipe com história: story tem começo, virada e fim, e o cantor é o personagem principal. Nos trechos cantados ele canta dentro da história; nos outros, ele vive a cena sem cantar. Nunca palco nem apresentação.\n' : ''}- moments: de 5 a 12 trechos em ordem, com start e end em segundos dentro da duração, seguindo as partes reais da música. Cada um diz o que se vê ali; o primeiro começa em 0 e é a abertura do vídeo, com a imagem única que prende o espectador. Os momentos cobrem a música inteira, sem buraco e sem sobreposição: o primeiro começa em 0 e o último termina na duração. Nos trechos cantados pelo cantor ele aparece de perto; nos instrumentais, sem canto.
- objects: todo objeto, veículo ou animal que aparece em mais de um trecho ou cena (carro, carta, cadeira, celular, mala, cachorro). Cada um vira uma imagem de referência, para sair igual no clipe inteiro; sem ela, cada cena mostraria um diferente. name: curto em português, com o substantivo primeiro ("Carro antigo"). english: o nome em inglês, com o substantivo por último ("vintage car"). look: modelo ou tipo, cor, material, desgaste e marcas. Até 6, os que mais aparecem primeiro; lista vazia só se nada se repetir. Não inclua roupa, ${free ? '' : 'microfone, '}instrumentos da banda nem o cenário, que já têm imagem própria.${free ? ' Se o cantor usa microfone, ele entra nesta lista.' : ''} story, props e moments citam esses mesmos objetos.
- Não mude rosto, idade nem corpo dos artistas. Não coloque textos, letreiros ou logotipos.`,
  ].filter(Boolean).join('\n\n')
}

function showContext(project: PreviewProject, fixed?: PreviewConceptIdea | null): { part: string; fixed?: PreviewConceptIdea | null } | undefined {
  const show = project.showId ? showOfPreview(project.id) : null
  if (!show) return undefined
  const order = show.directedOrder ?? show.songs
  return { part: showPart(order.indexOf(project.id), order.length), fixed }
}

/** Ideia de uma música do show dentro do visual da principal. A roupa, o lugar e os objetos são os dela, mesmo que a IA mude. */
export async function askShowSongConcept(id: string, lead: PreviewAutomaticConfig, deps: NeuralChatRuntimeDeps = {}): Promise<PreviewAutomaticConfig> {
  assertEditable(id)
  running.set(id, 'music')
  lastError.delete(id)
  try {
    let project = readPreviewPlan(id)
    await ensurePreviewMusicPlan(project.sourceProjectId, project.trackId)
    project = syncPreview(id)
    const context = await collectFullPreviewSystemContext({ project, previewDir: getPreviewProjectDir(id), selectedSceneId: null })
    const secondId = lead.formation === 'duo' ? lead.secondaryChannelId ?? null : null
    const second = secondId ? readArtistCastForChannel(secondId) : null
    const memories = await previewNeuralMemories(project, secondId)
    running.set(id, 'idea')
    const heard = readPreviewVoices(getPreviewProjectDir(id), id)
    const listed = heard.status !== 'listening' && heard.secondaryChannelId === secondId ? usableVoiceTurns(heard) : []
    const voices = listed.length ? describeVoices(listed, { primary: context.artistCast?.stageName ?? project.channelName ?? 'Cantor 1', secondary: second?.stageName ?? 'Segundo cantor' }) : ''
    const fixed = lead.concept
    const { data, provider } = await runReleaseAi(deps, {
      name: 'preview-concept',
      schema: PREVIEW_CONCEPT_AI_SCHEMA,
      images: [],
      ...(project.aiProvider ? { provider: project.aiProvider } : {}),
      prompt: buildPreviewConceptPrompt({ project, context, second, config: withoutConcept(lead), idea: null, messages: [], memories: memories.block, voices, openings: openingsFromOtherPreviews(id), show: showContext(project, fixed) }),
    })
    const written = normalizeConceptIdea(data.idea, project.duration, fixed ?? null)
    const idea = fixed ? { ...written, wardrobeSinger: fixed.wardrobeSinger, wardrobeSecond: fixed.wardrobeSecond, wardrobeBand: fixed.wardrobeBand, scenery: fixed.scenery, props: fixed.props, audience: fixed.audience, palette: fixed.palette, objects: fixed.objects } : written
    const config = PreviewAutomaticConfigSchema.parse({ ...lead, concept: idea })
    readPreviewPlan(id)
    const reply = typeof data.reply === 'string' && data.reply.trim() ? data.reply.trim().slice(0, 4000) : 'Ideia pronta.'
    write(id, { ...EMPTY, config: withoutConcept(lead), idea, ideaConfig: withoutConcept(lead), messages: [{ id: randomUUID(), role: 'assistant', text: reply, createdAt: new Date().toISOString() }], provider })
    return config
  } catch (error) {
    lastError.set(id, error instanceof Error ? error.message : String(error))
    throw error
  } finally {
    running.delete(id)
  }
}

export async function askPreviewConcept(input: PreviewConceptAskInput, deps: NeuralChatRuntimeDeps = {}): Promise<PreviewConceptSnapshot> {
  const id = input.previewId
  const opened = assertEditable(id)
  // Escolha guardada antes de existir o formato livre: "IA escolhe" vale o mesmo.
  const saved = withoutConcept(input.config)
  const config: PreviewAutomaticConfig = saved.autoPresentation && !opened.showId ? { ...saved, presentation: 'free' } : saved
  const free = isFree(config.presentation), decides = free && !!config.autoPresentation
  if (input.text && !input.idea) throw new Error('Peça primeiro a ideia do clipe para conversar sobre ela.')
  running.set(id, 'music')
  lastError.delete(id)
  try {
    const voiceAudio = sanitizeVoiceAudioMeta(input.voiceAudio, isVoiceNotePath)
    let project = readPreviewPlan(id)
    await ensurePreviewMusicPlan(project.sourceProjectId, project.trackId)
    project = syncPreview(id)
    const context = await collectFullPreviewSystemContext({ project, previewDir: getPreviewProjectDir(id), selectedSceneId: null })
    const second = config.formation === 'duo' && config.secondaryChannelId ? readArtistCastForChannel(config.secondaryChannelId) : null
    const memories = await previewNeuralMemories(project, config.formation === 'duo' ? config.secondaryChannelId ?? null : null)
    running.set(id, 'idea')
    const stored = read(id)
    const cast = context.artistCast
    const heard = readPreviewVoices(getPreviewProjectDir(id), id)
    const listed = heard.status !== 'listening' && heard.secondaryChannelId === (config.formation === 'duo' ? config.secondaryChannelId : null) ? usableVoiceTurns(heard) : []
    const voices = config.formation === 'duo' || config.audience && listed.some((t) => t.voice === 'crowd')
      ? describeVoices(listed, { primary: cast?.stageName ?? project.channelName ?? 'Cantor 1', secondary: second?.stageName ?? 'Segundo cantor' }) : ''
    const images = [cast?.characterSheetPath ?? cast?.primaryPhotoPath, second?.characterSheetPath ?? second?.primaryPhotoPath, config.withBand || decides ? cast?.bandSheetPath : null]
      .filter((file): file is string => Boolean(file && fs.existsSync(file)))
    const channels = [project.sourceChannelId, config.formation === 'duo' ? config.secondaryChannelId : null]
    const looks = looksFromOtherPreviews(getPreviewProjectDir(id), channels)
    const lookPhotos = looks.filter((l) => l.sameArtist).flatMap((l) => l.images).slice(0, MAX_LOOK_PHOTOS)
    const prompt = buildPreviewConceptPrompt({ project, context, second, config, idea: input.idea, messages: stored.messages, memories: memories.block, voices, openings: openingsFromOtherPreviews(id), otherIdeas: ideasFromOtherPreviews(id), looks, lookPhotos: lookPhotos.length, show: showContext(project), text: input.text })
    const ask = (correction = '') => runReleaseAi(deps, {
      name: 'preview-concept',
      schema: conceptAiSchema(free),
      images: [...images, ...lookPhotos],
      ...(project.aiProvider ? { provider: project.aiProvider } : {}),
      prompt: prompt + correction,
    })
    let { data, provider } = await ask()
    let idea = normalizeConceptIdea(data.idea, project.duration, input.text ? input.idea : null)
    // Na conversa e no pedido escrito, a roupa que a pessoa quer prevalece, mesmo repetida.
    const mustDiffer = !input.text && !mentionsClothes(config.brief)
    // Relê os outros clipes do mesmo artista a cada resposta e audita repetição, genericidade ou caricatura.
    const checkWardrobe = () => {
      if (!mustDiffer) return []
      const official = (data.official ?? {}) as Record<string, unknown>
      return [
        ...repeatedLooks(idea, input.idea, official, looksFromOtherPreviews(getPreviewProjectDir(id), channels)),
        ...lookQualityIssues({
          singer: idea.wardrobeSinger,
          second: config.formation === 'duo' ? idea.wardrobeSecond : '',
          band: config.withBand || decides ? idea.wardrobeBand : '',
          official,
        }),
      ]
    }
    let issues = checkWardrobe()
    for (let attempt = 0; issues.length && attempt < LOOK_RETRIES; attempt++) {
      const retry = await ask(`\n\nFIGURINO RECUSADO: ${issues.join('; ')}. Reescreva o figurino na ideia abaixo para entregar um look FODA, autoral, marcante e 100% fiel ao universo visual do artista visto nas fotos oficiais e nos instrumentos — diferente dos looks recentes e da foto oficial sem ficar genérico nem cair em cores berrantes, tecidos sintéticos ou peças caricatas — ajustando só o que depender dele. Em "reply", apresente a ideia normalmente, sem citar esta correção.${free ? ` Mantenha o mesmo formato e os mesmos lugares, com "drafts" vazia e "settings" igual: ${JSON.stringify(data.settings)}.` : ''}\n${JSON.stringify(idea)}`).catch(() => null)
      // A ideia já escrita vale mais que a nova tentativa: segue com o aviso.
      if (!retry) break
      ;({ data, provider } = retry)
      idea = normalizeConceptIdea(data.idea, project.duration, idea)
      issues = checkWardrobe()
    }
    const settings = (data.settings ?? {}) as Partial<Pick<PreviewAutomaticConfig, 'presentation' | 'withBand' | 'audience'>>
    // Só a conversa e o "IA escolhe" mudam as escolhas da tela, e a banda precisa existir no cadastro.
    const { autoPresentation: _auto, ...chosen } = config
    const asked = decides && !input.text ? 'free' : settings.presentation ?? config.presentation
    // Clipe com história, solo e formato livre não cabem num show com várias músicas.
    const presentation = project.showId && !SHOW_PRESENTATIONS.some((p) => p === asked) ? config.presentation : asked
    const withBand = decides ? settings.withBand ?? config.withBand : (settings.withBand ?? config.withBand) && (config.withBand || Boolean(cast?.bandMembers.length))
    const audience = settings.audience ?? config.audience
    // Quem mudou banda ou plateia na conversa decidiu por si: a próxima ideia respeita.
    const byHand = Boolean(input.text) && (!stored.ideaConfig || isFree(stored.ideaConfig.presentation)) && (withBand !== config.withBand || audience !== config.audience)
    const requested = input.text || decides
      ? fitPresentation(PreviewAutomaticConfigSchema.parse({ ...chosen, presentation, audience, withBand, ...(decides && isFree(presentation) && !byHand ? { autoPresentation: true } : {}) }))
      : config
    // Sem banda cadastrada não há o que gerar: a tela já mostra o clipe sem ela.
    const nextConfig = cast?.bandMembers.length ? requested : { ...requested, withBand: false }
    if (!isFree(nextConfig.presentation)) {
      const { format: _format, places: _places, ...rest } = idea
      idea = rest
    }
    const createdAt = new Date().toISOString()
    // Figurino que a ideia deixou de fora: a banda sai genérica em todo o clipe se ninguém vir antes de aprovar.
    const gaps = missingConceptWardrobe(idea, { withBand: nextConfig.withBand, formation: nextConfig.formation }, cast?.bandMembers ?? [])
    const warnings = [...issues, ...gaps]
    const warning = warnings.length ? `\n\nAtenção: ${warnings.join('; ')}. Resolva aqui antes de aprovar.` : ''
    const reply = (typeof data.reply === 'string' && data.reply.trim() ? data.reply.trim() : 'Ideia atualizada.').slice(0, 4000 - warning.length) + warning
    const messages: PreviewConceptMessage[] = [
      ...stored.messages,
      ...(input.text ? [{ id: randomUUID(), role: 'user' as const, text: input.text, createdAt, ...(voiceAudio ? { voiceAudio } : {}) }] : []),
      { id: randomUUID(), role: 'assistant' as const, text: reply, createdAt },
    ].slice(-MAX_MESSAGES)
    // O Preview pode ter sido excluído durante a resposta: não recriar a pasta.
    readPreviewPlan(id)
    write(id, {
      config: nextConfig, idea, ideaConfig: nextConfig, previous: input.idea, messages, provider,
      basis: [
        context.audioIntelligence ? 'áudio analisado' : '', project.captions?.length ? 'canto com tempos' : '', context.songLyrics.trim() ? 'letra' : '',
        context.flowMusicPlan?.bpm ? `${Math.round(context.flowMusicPlan.bpm)} BPM` : '', images.length ? 'fotos do artista' : '', looks.length ? 'looks dos outros clipes' : '',
        memories.count ? `${memories.count} ${memories.count === 1 ? 'memória' : 'memórias'} da Neural` : '',
      ].filter(Boolean),
    })
  } catch (error) {
    lastError.set(id, error instanceof Error ? error.message : String(error))
    throw error
  } finally {
    running.delete(id)
  }
  return getPreviewConcept(id)
}
