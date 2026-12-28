import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  PREVIEW_CONCEPT_AI_SCHEMA,
  normalizeConceptIdea,
  type PreviewConceptAskInput,
  type PreviewConceptMessage,
  type PreviewConceptSaveInput,
  type PreviewConceptSnapshot,
} from '../../../shared/atlasPreview/concept'
import { PreviewAutomaticConfigSchema, type PreviewAutomaticConfig, type PreviewConceptIdea, type PreviewProject } from '../../../shared/atlasPreview/contracts'
import { fitPresentation, PRESENTATION_IDS, PRESENTATIONS, tellsStory } from '../../../shared/atlasPreview/presentations'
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
import { looksFromOtherPreviews, mentionsClothes, sameLook, type PreviewLook } from './previewLooks'
import { collectFullPreviewSystemContext, type FullPreviewSystemContext } from './previewChatContext'

type Stored = Omit<PreviewConceptSnapshot, 'previewId' | 'stage' | 'error'>
const EMPTY: Stored = { config: null, idea: null, ideaConfig: null, previous: null, messages: [], provider: null, basis: [] }
const MAX_MESSAGES = 40
/** Vezes que a IA refaz sozinha um figurino repetido. */
const LOOK_RETRIES = 2
const MAX_LOOK_PHOTOS = 4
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

const lookLine = (look: PreviewLook) => `- "${look.clip}"${look.artist ? ` (${look.artist})` : ''}: ${[
  look.singer && `cantor: ${look.singer.slice(0, 260)}`, look.second && `segundo cantor: ${look.second.slice(0, 260)}`, look.band && `banda: ${look.band.slice(0, 420)}`,
].filter(Boolean).join(' | ')}`

/** Onde o figurino da ideia repete outro clipe, a ideia anterior ou a foto oficial. */
function repeatedLooks(idea: PreviewConceptIdea, before: PreviewConceptIdea | null, official: { singer?: unknown; second?: unknown; band?: unknown }, looks: PreviewLook[]): string[] {
  const own = (value: unknown) => ({ text: typeof value === 'string' ? value : '', where: 'a da foto oficial' })
  const was = (text: string | undefined) => ({ text: text ?? '', where: 'a da ideia anterior' })
  const clips = (key: 'singer' | 'second' | 'band') => looks.map((l) => ({ text: l[key], where: `a do clipe "${l.clip}"` }))
  const singers = [...clips('singer'), ...clips('second')]
  return [
    { who: 'do cantor', text: idea.wardrobeSinger, others: [own(official.singer), was(before?.wardrobeSinger), ...singers] },
    { who: 'do segundo cantor', text: idea.wardrobeSecond, others: [own(official.second), was(before?.wardrobeSecond), ...singers] },
    { who: 'da banda', text: idea.wardrobeBand, others: [own(official.band), was(before?.wardrobeBand), ...clips('band')] },
  ].flatMap(({ who, text, others }) => {
    const match = others.find((o) => sameLook(text, o.text))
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
  const captions = (project.captions ?? []).map((c) => `${c.start.toFixed(1)}-${c.end.toFixed(1)}s ${c.text}`).join('\n').slice(0, 12_000)
  const describe = (label: string, value: string | null | undefined) => (value?.trim() ? `${label}: ${value.trim().slice(0, 900)}` : '')
  return [
    `Você é o diretor criativo do Atlas Studio. Antes de gerar qualquer imagem, você apresenta ao usuário a ideia do clipe desta música, em português do Brasil, para ele aprovar ou mudar. Você só escreve a ideia: não gera nada e não usa ferramentas.`,
    `MÚSICA: "${project.name}"${context.sourceProjectName ? ` (projeto "${context.sourceProjectName}")` : ''}, ${project.duration.toFixed(1)} segundos${context.flowMusicPlan?.bpm ? `, ${Math.round(context.flowMusicPlan.bpm)} BPM` : ''}.`,
    config.autoPresentation
      ? `TIPO DE CLIPE: o usuário pediu que VOCÊ escolha o que mais combina com esta música, a letra e o que ele tem em mente. Formação: ${config.formation === 'duo' ? 'dupla' : 'cantor solo'}. Opções:\n${PRESENTATION_IDS.filter((id) => id !== 'solo' || config.formation !== 'duo').map((id) => `${id} (${PRESENTATIONS[id].label}; banda: ${PRESENTATIONS[id].withBand ? 'sim' : 'não'}; plateia: ${PRESENTATIONS[id].audience ? 'sim' : 'não'}): ${PRESENTATIONS[id].direction}`).join('\n')}\nEscreva a ideia inteira para o tipo escolhido; onde as regras abaixo falam de palco, banda ou plateia, vale o que esse tipo tem. Se escolher clip, é um clipe com história: o cantor é o personagem principal, vive a letra em três a cinco lugares reais, sem palco nem microfone.`
      : `ESCOLHAS DO USUÁRIO: ${PRESENTATIONS[config.presentation].direction}; ${config.formation === 'duo' ? 'dupla' : 'cantor solo'}; ${config.withBand ? 'com banda' : 'sem banda'}; ${config.audience ? 'com plateia' : 'sem plateia'}.`,
    show ? `SHOW COM VÁRIAS MÚSICAS: este vídeo é um show só, no mesmo palco, com a mesma roupa e a mesma banda em todas as músicas. ${show.part} Use esse papel em story, mood, lighting, camera, audience e moments.` : '',
    show?.fixed ? `VISUAL FIXO DO SHOW, já filmado nas outras músicas (copie igual e escreva a ideia dentro dele): ${JSON.stringify({ wardrobeSinger: show.fixed.wardrobeSinger, wardrobeSecond: show.fixed.wardrobeSecond, wardrobeBand: show.fixed.wardrobeBand, scenery: show.fixed.scenery, props: show.fixed.props, audience: show.fixed.audience, palette: show.fixed.palette, objects: show.fixed.objects ?? [] })}` : '',
    config.brief ? `O QUE O USUÁRIO JÁ TEM EM MENTE (prevalece sobre o seu gosto):\n${config.brief}` : '',
    [
      `CANTOR: ${cast?.stageName ?? project.channelName ?? 'artista do canal'}`,
      describe('Traços fixos', cast?.immutableTraits), describe('Marcas', cast?.distinctiveMarks), describe('Gosto de figurino (estilo, não uniforme)', cast?.wardrobeNotes),
      describe('Estilo musical', cast?.musicalStyleNotes), describe('Equipamento oficial', cast?.officialEquipmentNotes),
      config.withBand && cast?.bandMembers.length ? `Banda: ${cast.bandMembers.map((m) => `${m.name} (${m.instrument})`).join(', ')}` : '',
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
      ? `NOVA MENSAGEM DO USUÁRIO:\n${text}\n\nResponda à mensagem em "reply" (curto, falado, sem listas nem markdown) e devolva em "idea" a ideia completa. Mude só o que a mensagem pede e o que depende disso; copie o resto igual. Se for apenas uma pergunta, responda e devolva a ideia sem mudanças. Mude "settings" somente se o usuário pedir outro tipo de clipe, tirar ou incluir banda ou plateia. Tipos: ${PRESENTATION_IDS.map((id) => `${id} = ${PRESENTATIONS[id].label}`).join('; ')}. Se ele pedir para gerar ou aprovar, diga que a geração começa no botão "Aprovar ideia e gerar prévia".`
      : `Apresente ${idea ? 'uma ideia claramente DIFERENTE da atual' : 'a sua ideia'}. Em "reply", conte em duas ou três frases o que a música transmite e por que a ideia combina com ela. ${config.autoPresentation ? 'Em "settings", devolva o tipo que você escolheu, com a banda e a plateia dele, e diga em "reply" qual foi e por quê.' : 'Em "settings", repita as escolhas do usuário.'}`,
    params.otherIdeas?.length ? `IDEIAS DOS OUTROS CLIPES DO USUÁRIO. Cada vídeo é único: não repita a história, o tipo de lugar, a luz nem a paleta, a não ser que o usuário peça:\n${params.otherIdeas.join('\n')}` : '',
    show?.fixed ? '' : `FIGURINO ÚNICO: cada clipe tem um look próprio, totalmente diferente dos outros, para o cantor e para cada músico da banda. As fotos oficiais mostram só quem são as pessoas (rosto, cabelo, corpo, marcas) e os instrumentos: não copie a roupa das fotos oficiais, nem peça, nem tecido, nem cor. Descreva essa roupa oficial em "official" (vazio para quem não aparece) e crie outra em "idea". Mude a peça principal, a silhueta, os tecidos, a paleta, o calçado e os acessórios, e deixe a roupa nascer desta música e deste cenário; trocar só o tom ou um detalhe não conta como look novo. Só repita uma roupa se o usuário pedir.`,
    params.looks?.some((l) => l.singer || l.band) ? `LOOKS JÁ USADOS NOS OUTROS CLIPES (proibido repetir, nem parecido):\n${params.looks.filter((l) => l.singer || l.band).map(lookLine).join('\n')}` : '',
    params.lookPhotos ? `${params.lookPhotos === 1 ? 'A 1 última imagem anexada é o look' : `As ${params.lookPhotos} últimas imagens anexadas são looks`} de outros clipes: servem só para você não repetir essas roupas. Não as descreva em "official".` : '',
    openingRule(params.openings ?? []),
    `COMO ESCREVER A IDEIA:
- Nasce desta letra e deste áudio, com detalhes concretos que uma câmera consegue mostrar. Nada de clichê que serviria a qualquer música.
- Super-realista: lugares, luzes, roupas e objetos que existem e que uma equipe conseguiria filmar hoje. Nada de fantasia, cenário impossível, efeito mágico ou metáfora que não dá para fotografar.
- As imagens fora da apresentação (B-roll) mostram o mundo da letra: lugares, objetos e natureza.${tellsStory(config.presentation) ? '' : ' Nunca banda, cantor, instrumentos, microfone ou palco vazio.'}
- title: nome curto da ideia. story: o que acontece do começo ao fim. mood: sentimento e energia.
- wardrobeSinger: roupa completa e inédita do cantor, começando pela peça principal com tecido e cor (depois as outras peças, calçado, acessórios), um único figurino do começo ao fim. wardrobeSecond: do segundo cantor, vazio se for solo. wardrobeBand: a de cada músico da banda, também inédita, vazio se não houver.
- scenery: lugar, hora do dia, arquitetura, materiais, ${tellsStory(config.presentation) ? 'de três a cinco lugares reais da história, na mesma região, com o principal primeiro' : 'um único cenário'}. props: ${tellsStory(config.presentation) ? 'objetos da história, sem microfone nem equipamento de show' : 'microfone e objetos de cena'}. lighting, palette e camera: luz, cores e linguagem de câmera. audience: quem é e como reage, vazio se não houver plateia. Onde a lista diz "Só a plateia", o cantor fica calado e o momento é do público cantando, de perto. Fora disso, o público canta junto em um ou outro refrão; no resto, escuta e reage.
${tellsStory(config.presentation) ? '- Isto é um clipe com história: story tem começo, virada e fim, e o cantor é o personagem principal. Nos trechos cantados ele canta dentro da história; nos outros, ele vive a cena sem cantar. Nunca palco nem apresentação.\n' : ''}- moments: de 5 a 12 trechos em ordem, com start e end em segundos dentro da duração, seguindo as partes reais da música. Cada um diz o que se vê ali; o primeiro começa em 0 e é a abertura do vídeo, com a imagem única que prende o espectador. Nos trechos cantados pelo cantor ele aparece de perto; nos instrumentais, sem canto.
- objects: todo objeto, veículo ou animal que aparece em mais de um trecho ou cena (carro, carta, cadeira, celular, mala, cachorro). Cada um vira uma imagem de referência, para sair igual no clipe inteiro; sem ela, cada cena mostraria um diferente. name: curto em português, com o substantivo primeiro ("Carro antigo"). english: o nome em inglês, com o substantivo por último ("vintage car"). look: modelo ou tipo, cor, material, desgaste e marcas. Até 6, os que mais aparecem primeiro; lista vazia só se nada se repetir. Não inclua roupa, microfone, instrumentos da banda nem o cenário, que já têm imagem própria. story, props e moments citam esses mesmos objetos.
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
  assertEditable(id)
  const config = withoutConcept(input.config)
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
    const images = [cast?.characterSheetPath ?? cast?.primaryPhotoPath, second?.characterSheetPath ?? second?.primaryPhotoPath, config.withBand ? cast?.bandSheetPath : null]
      .filter((file): file is string => Boolean(file && fs.existsSync(file)))
    const channels = [project.sourceChannelId, config.formation === 'duo' ? config.secondaryChannelId : null]
    const looks = looksFromOtherPreviews(getPreviewProjectDir(id), channels)
    const lookPhotos = looks.filter((l) => l.sameArtist).flatMap((l) => l.images).slice(0, MAX_LOOK_PHOTOS)
    const prompt = buildPreviewConceptPrompt({ project, context, second, config, idea: input.idea, messages: stored.messages, memories: memories.block, voices, openings: openingsFromOtherPreviews(id), otherIdeas: ideasFromOtherPreviews(id), looks, lookPhotos: lookPhotos.length, show: showContext(project), text: input.text })
    const ask = (correction = '') => runReleaseAi(deps, {
      name: 'preview-concept',
      schema: PREVIEW_CONCEPT_AI_SCHEMA,
      images: [...images, ...lookPhotos],
      ...(project.aiProvider ? { provider: project.aiProvider } : {}),
      prompt: prompt + correction,
    })
    let { data, provider } = await ask()
    let idea = normalizeConceptIdea(data.idea, project.duration, input.text ? input.idea : null)
    // Na conversa e no pedido escrito, a roupa que a pessoa quer prevalece, mesmo repetida.
    const mustDiffer = !input.text && !mentionsClothes(config.brief)
    // Relê os outros clipes a cada resposta: outra ideia pode ter ficado pronta enquanto esta era escrita.
    const repeats = () => (mustDiffer ? repeatedLooks(idea, input.idea, (data.official ?? {}) as Record<string, unknown>, looksFromOtherPreviews(getPreviewProjectDir(id), channels)) : [])
    let repeated = repeats()
    for (let attempt = 0; repeated.length && attempt < LOOK_RETRIES; attempt++) {
      const retry = await ask(`\n\nFIGURINO RECUSADO: ${repeated.join('; ')}. Devolva a ideia abaixo com um figurino realmente novo, de outra peça principal e outra paleta, e ajuste só o que depender dele. Em "reply", apresente a ideia normalmente, sem citar esta correção.${config.autoPresentation ? ` Mantenha em "settings" o mesmo tipo: ${JSON.stringify(data.settings)}.` : ''}\n${JSON.stringify(idea)}`).catch(() => null)
      // A ideia já escrita vale mais que a nova tentativa: segue com o aviso.
      if (!retry) break
      ;({ data, provider } = retry)
      idea = normalizeConceptIdea(data.idea, project.duration, idea)
      repeated = repeats()
    }
    const settings = (data.settings ?? {}) as Partial<Pick<PreviewAutomaticConfig, 'presentation' | 'withBand' | 'audience'>>
    // Só a conversa e o "IA escolhe" mudam as escolhas da tela, e a banda precisa existir no cadastro.
    const { autoPresentation, ...chosen } = config
    // Na dupla, Solo tiraria o segundo cantor que a pessoa escolheu.
    const asked = autoPresentation && config.formation === 'duo' && settings.presentation === 'solo' ? 'show' : settings.presentation
    // Clipe com história e solo não cabem num show com várias músicas.
    const picked = project.showId && !SHOW_PRESENTATIONS.some((p) => p === asked) ? config.presentation : asked
    const requested = input.text || autoPresentation
      ? fitPresentation(PreviewAutomaticConfigSchema.parse({ ...chosen, presentation: picked ?? config.presentation, audience: settings.audience ?? config.audience, withBand: autoPresentation ? PRESENTATIONS[picked ?? config.presentation].withBand : (settings.withBand ?? config.withBand) && (config.withBand || Boolean(cast?.bandMembers.length)) }))
      : config
    // Sem banda cadastrada não há o que gerar: a tela já mostra o clipe sem ela.
    const nextConfig = cast?.bandMembers.length ? requested : { ...requested, withBand: false }
    const createdAt = new Date().toISOString()
    const warning = repeated.length ? `\n\nAtenção: ${repeated.join('; ')}. Peça outra roupa aqui antes de aprovar.` : ''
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
