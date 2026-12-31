import type { PreviewCaption } from '../../../shared/atlasPreview/contracts'
import { brollMayShowPerformance, brollRepertoire, mentionsBandGear } from '../../../shared/atlasPreview/sceneRealism'
import { storyObjects } from '../../../shared/atlasPreview/storyObjects'
import { storyPlaces } from '../../../shared/atlasPreview/storyPlaces'
import { angleSurroundings, SHOT_ANGLES } from '../../../shared/atlasPreview/shotAngles'
import { isFree, PRESENTATIONS, tellsStory } from '../../../shared/atlasPreview/presentations'
import { hasPortuguese } from '../../../shared/atlasPreview/promptLanguage'
import { mentionsSinger } from '../../../shared/atlasPreview/voices'
import type { AutomaticScene, SceneWriterInput, SceneWriterResult, WrittenScene } from './automaticDirection'
import { directAutomaticScene, findMusician } from './automaticDirection'
import { getFlowMusicSnapshot } from '../flow/FlowMusicPlanService'
import { readArtistCastForChannel } from '../liveDirector/LiveDirectorService'
import type { NeuralChatRuntimeDeps } from '../neural/NeuralChatService'
import { assertReleaseAiReady, runReleaseAi } from '../production/releaseAi'
import { getPreviewProjectDir, openingsFromOtherPreviews, shotsFromOtherPreviews } from './AtlasPreviewService'
import { formatAudioIntelligenceForPrompt } from './previewAudioIntelligence'
import { collectFullPreviewSystemContext } from './previewChatContext'
import { previewNeuralMemories } from './previewNeuralMemories'
import { isOpeningScene, openingProblem, openingRule, similarShots } from './previewOpening'

/** Cenas por resposta: cabe com folga no tempo da IA e cada bloco recebe o que os anteriores já usaram. */
const BLOCK = 36
const text = { type: 'string' } as const
const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['scenes'],
  properties: {
    scenes: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['n', 'track', 'title', 'shot', 'motion', 'musician', 'objects', 'place'],
        properties: { n: { type: 'integer' }, track: { type: 'string', enum: ['singer', 'band', 'audience', 'broll'] }, title: text, shot: text, motion: text, musician: text, objects: { type: 'array', items: text }, place: text },
      },
    },
  },
}

const PEOPLE = /\b(singers?|vocalists?|musicians?|guitarists?|drummers?|bassists?|the band|bandmates?|crowds?|audiences?|people|persons?|man|men|woman|women|child|children|hands?(?!-)|fingers?|silhouettes?|figures?|faces|performers?|fans)\b/i
/** Sem foto na cena, quem é do elenco sairia com outro rosto; figurante pode aparecer. */
const CAST = /\b(singers?|vocalists?|musicians?|guitarists?|drummers?|bassists?|the band|bandmates?|performers?)\b/i
const SINGS = /\b(sing|sings|singing|lip[- ]?sync\w*)\b/i
const CONCERT = /\b(microphones?|mics?|mic stands?|concert|on ?stage|stages?|backstage|crowds?|audiences?|bandmates?|the band)\b/i
const FROM_AFAR = /\b(extreme wide|wide|distant|distance|far|afar|aerial|long shot)\b/i
const FAR = /\b(wide shot|long shot|full[- ]body|full[- ]length|silhouettes?|from behind|back to (the )?camera|rear view)\b/i
const CROWD_WORDS = /\b(crowds?|audiences?|spectators?|fans?|bleachers?|grandstands?|seating|stadium (?:seats?|tiers?|stands?)|amphitheater (?:seats?|tiers?|crowd)|balcon(?:y|ies))\b/i
const CROWD_BEHIND = /(?:\b(?:crowds?|audiences?|spectators?|fans?|bleachers?|grandstands?|stands|seating|tiers?|balcon(?:y|ies))\b[^.]{0,55}\b(?:behind\s+(?:the\s+|her\b|him\b|them\b|their\b|singer|vocalist|performer|band|musician|stage)|in\s+the\s+background|background|backdrop|beyond\s+(?:the\s+|her\b|him\b|them\b|singer|performer|band))\b|\b(?:behind\s+(?:the\s+|her\b|him\b|them\b|their\b|singer|vocalist|performer|band|musician|stage)|in\s+the\s+background|background|backdrop)\b[^.]{0,55}\b(?:crowds?|audiences?|spectators?|fans?|bleachers?|grandstands?|stands|seating|tiers?|balcon(?:y|ies))\b|\bbacks?\s+to\s+(?:the\s+)?(?:crowd|audience)\b)/i
const ORBITAL_MOTION = /\b(?:orbit\w*|arc(?:s|ing)?|circl\w*|curv\w*\s+around|revolv\w*|wrap\w*\s+around)\b/i

/** Câmera por trás ou no meio do público: aqui falar de costas e de vultos é o plano pedido. */
const FAR_ANYWHERE = /\b(wide shot|long shot|full[- ]body|full[- ]length|back to (the )?camera|rear view)\b/i
const farFor = (scene: AutomaticScene) => (['turned', 'crowd', 'edge'].includes(scene.spec.angle ?? '') ? FAR_ANYWHERE : FAR)

/** Proteções fixas: devolve o motivo da recusa, ou null quando o texto da IA pode ser usado. */
export function rejectWrittenScene(scene: AutomaticScene, written: WrittenScene, used: readonly string[], singers: readonly string[], musicians: readonly string[], performanceInBroll = false, free?: { places: readonly string[] }): string | null {
  const all = `${written.title} ${written.shot} ${written.motion}`
  const body = `${written.shot} ${written.motion}`
  if (!scene.spec.choices.includes(written.track)) return `a faixa precisa ser uma destas: ${scene.spec.choices.join(', ')}`
  if (written.shot.trim().length < 40 || !written.motion.trim() || !written.title.trim()) return 'faltou descrever o plano, o movimento ou o título'
  if (hasPortuguese(written.shot, [...singers, ...musicians]) || hasPortuguese(written.motion, [...singers, ...musicians])) return '"shot" e "motion" precisam estar em inglês'
  if (free?.places.length && !free.places.includes(written.place ?? '')) return `"place" precisa ser uma destas chaves: ${free.places.join(', ')}`
  const namesSinger = singers.some((name) => name.trim() && all.toLowerCase().includes(name.trim().toLowerCase()))
  const living = written.track === 'broll' && Boolean(scene.spec.living)
  const far = written.track === 'broll' && Boolean(scene.spec.stageLights)
  if (far && (!FROM_AFAR.test(body) || /\b(close|medium)[- ]?(up|shot)?s?\b/i.test(written.shot))) return 'esta cena é o palco inteiro visto de bem longe, em plano aberto'
  if (far && /\b(strob\w*|blackouts?)\b/i.test(body)) return 'as luzes pulsam na batida, sem estrobo nem apagão'
  if (living && free && SINGS.test(body)) return 'nesta cena o cantor aparece sem cantar'
  if (living && !free && (SINGS.test(body) || CONCERT.test(body))) return 'nesta cena o cantor vive a história: sem cantar, sem microfone, palco, banda ou plateia'
  if (performanceInBroll && !free && written.track === 'singer' && CONCERT.test(body)) return 'no clipe musical o cantor canta dentro da história, sem microfone, palco, banda ou plateia'
  if (free && written.track === 'broll' && !living && (CAST.test(body) || namesSinger)) return 'esta cena não leva foto do elenco: sem cantor nem banda. Figurantes só de costas, de longe ou desfocados'
  if (!free && written.track === 'broll' && !living && !far && (PEOPLE.test(body) || namesSinger)) return 'B-roll não pode citar pessoas, mãos, silhuetas, banda nem plateia, nem para dizer que não aparecem'
  if (written.track === 'broll' && !far && !performanceInBroll && mentionsBandGear(all)) return 'B-roll não mostra nada da banda: sem instrumento, microfone, amplificador nem mesa de som. O palco, a arquitetura do lugar e a luz do show PODEM aparecer — é o que dá cara de show de verdade'
  if (written.track === 'band' && (/\b(lead singer|vocalist|singing|sings)\b/i.test(body) || namesSinger)) return 'cena de banda mostra só o músico, sem o cantor'
  if (written.track === 'band' && !findMusician(musicians, written.musician)) return `"musician" precisa ser um destes: ${musicians.join(', ')}`
  if (written.track === 'singer' && singers.length > 1 && scene.spec.voice && scene.spec.voice !== 'both') {
    const [mine, other] = scene.spec.voice === 'primary' ? [singers[0], singers[1]] : [singers[1], singers[0]]
    if (mentionsSinger(all, other, mine)) return `nesta cena quem aparece cantando é só ${mine}`
  }
  if (written.track === 'singer' && farFor(scene).test(body)) return 'cantor cantando fica de perto, da cintura para cima, com a boca visível'
  if (written.track === 'singer' && ORBITAL_MOTION.test(written.motion)) return 'no cantor/cantora evite movimento orbital, arco ou câmera circulando em volta do rosto; use câmera na mão orgânica, grua vertical suave, Steadicam flutuante ou deslize reto discreto'
  if ((written.track === 'singer' || written.track === 'band') && scene.spec.angle !== 'turned') {
    const allowsForegroundCrowd = written.track === 'singer' && (scene.spec.angle === 'crowd' || scene.spec.angle === 'edge')
    if (CROWD_BEHIND.test(body)) return 'nunca coloque plateia, arquibancadas ou assentos atrás do cantor ou da banda (eles nunca ficam de costas para a plateia); atrás deles fica só o fundo do palco e luzes'
    if (!free && !allowsForegroundCrowd && CROWD_WORDS.test(body)) return 'em cenas frontais/laterais de cantor ou banda a plateia está atrás da câmera (fora do quadro): não cite plateia, multidão, fãs, assentos ou arquibancadas no shot'
  }
  if (written.track === 'audience' && !scene.spec.singing && /\b(sing|sings|singing|chant\w*)\b/i.test(body)) return 'nesta cena a plateia escuta e reage, sem cantar'
  if (used.some((shot) => similarShots(shot, written.shot))) return 'ficou quase igual a outra cena'
  return null
}

function describeScene(scene: AutomaticScene, n: number, singers: readonly string[], captions: readonly PreviewCaption[], place: { story: boolean; band: boolean; crowd: boolean }): string {
  const { spec } = scene
  // Sem a letra ao redor, B-roll e plateia nasciam sem relação com o que se ouve ali.
  const around = spec.track === 'singer' ? '' : captions.filter((c) => c.end > spec.start - 6 && c.start < spec.end + 6).map((c) => c.text).join(' / ').slice(0, 260)
  return [
    `${n}. ${spec.start.toFixed(2)}-${spec.end.toFixed(2)}s | faixa sugerida: ${spec.track}${spec.choices.length > 1 ? ` (pode trocar por: ${spec.choices.filter((c) => c !== spec.track).join(', ')})` : ' (fixa)'} | ${spec.section}`,
    isOpeningScene(spec) ? 'ABERTURA DO VÍDEO' : '',
    spec.living ? 'VIVENDO A HISTÓRIA: o cantor aparece, sem cantar' : '',
    spec.stageLights ? 'PALCO DE LONGE: o palco inteiro, com as luzes na batida' : '',
    spec.overlay ? 'entra por cima da troca entre dois cortes' : '',
    spec.role ? `função: ${spec.role}` : '',
    spec.angle ? `câmera${spec.track === 'broll' || spec.track === 'audience' ? ', se virar banda' : ''}: ${SHOT_ANGLES[spec.angle].shot}` : '',
    spec.track === 'singer' && SHOT_ANGLES[spec.angle ?? 'long'].special ? `em volta: ${angleSurroundings(spec.angle, place.story, place.band, place.crowd)}` : '',
    spec.track === 'singer' || spec.track === 'band' ? `movimento: ${spec.motion}` : '',
    spec.voice ? `quem canta: ${spec.voice === 'both' ? 'os dois juntos' : singers[spec.voice === 'primary' ? 0 : 1]}` : '',
    spec.lyric && spec.crowdOnly ? `o público canta: "${spec.lyric.slice(0, 260)}"` : spec.lyric ? `canta: "${spec.lyric.slice(0, 260)}"` : '',
    around ? `letra ouvida aqui e ao redor: "${around}"` : '',
    spec.track === 'audience' ? (spec.crowdOnly ? 'SÓ A PLATEIA CANTA: o cantor está calado' : spec.singing ? 'a plateia canta junto' : 'a plateia escuta e reage, sem cantar') : '',
  ].filter(Boolean).join(' | ')
}

function parse(raw: unknown): Map<number, WrittenScene> {
  const out = new Map<number, WrittenScene>()
  for (const item of Array.isArray(raw) ? raw : []) {
    const v = (item ?? {}) as Record<string, unknown>
    const str = (key: string, max: number) => (typeof v[key] === 'string' ? (v[key] as string).replace(/\s+/g, ' ').trim().slice(0, max).replace(/[.\s]+$/, '') : '')
    if (typeof v.n === 'number' && !out.has(v.n)) out.set(v.n, { track: str('track', 20) as WrittenScene['track'], title: str('title', 90), shot: str('shot', 900), motion: str('motion', 300), musician: str('musician', 120), objects: Array.isArray(v.objects) ? v.objects.filter((o): o is string => typeof o === 'string') : [], place: str('place', 20) })
  }
  return out
}

/**
 * A IA escreve cada cena. Tempos, canto, referências e câmera do mapa continuam do Atlas, e o texto só entra
 * depois de passar pelas proteções. Sem IA conectada, para antes de liberar o envio das imagens do visual.
 */
export async function writePreviewScenes(input: SceneWriterInput, deps: NeuralChatRuntimeDeps = {}): Promise<SceneWriterResult> {
  const { project, scenes, config, layout } = input
  assertReleaseAiReady(deps, project.aiProvider)
  input.onStart?.()
  const context = await collectFullPreviewSystemContext({ project, previewDir: getPreviewProjectDir(project.id), selectedSceneId: null })
  const secondId = config.formation === 'duo' ? config.secondaryChannelId : null
  const second = secondId ? readArtistCastForChannel(secondId) : null
  const memories = await previewNeuralMemories(project, secondId)
  const cast = context.artistCast
  const singers = layout.entities.filter((e) => e.kind === 'singer').map((e) => e.name)
  const duo = singers.length > 1
  const musicians = layout.entities.filter((e) => e.kind === 'musician').map((e) => e.name)
  const bpm = getFlowMusicSnapshot(project.sourceProjectId, project.trackId).plan?.bpm
  // Figurinos vêm exclusivamente das imagens de look (que podem mudar na etapa Visual), nunca do texto das cenas.
  const { moments, wardrobeSinger: _wardrobeSinger, wardrobeSecond: _wardrobeSecond, wardrobeBand: _wardrobeBand, places: _places, ...idea } = config.concept ?? { moments: [] }

  const elsewhere = shotsFromOtherPreviews(project.id)
  const openings = openingsFromOtherPreviews(project.id)
  const performances = shotsFromOtherPreviews(project.id, 24, ['singer', 'band'])
  const captions = project.captions ?? []
  const performanceInBroll = brollMayShowPerformance(config.presentation)
  const story = tellsStory(config.presentation)
  const objects = storyObjects(config)
  const free = isFree(config.presentation)
  const places = storyPlaces(config)
  const opening = scenes.findIndex((s) => isOpeningScene(s.spec))
  const usedTitles = new Set(elsewhere.map((s) => s.title.trim().toLowerCase()))

  const brief = [
    `Você é o diretor de fotografia e montagem deste clipe. O usuário já aprovou a produção; agora você escreve cada cena. Você só escreve: não gera nada e não usa ferramentas.`,
    `MÚSICA: "${project.name}", ${project.duration.toFixed(1)} s${bpm ? `, ${Math.round(bpm)} BPM` : ''}. TIPO DE CLIPE${free ? '' : ' escolhido pelo usuário'}: ${PRESENTATIONS[config.presentation].direction}.`,
    `ELENCO: ${singers.join(' e ')}${musicians.length ? `. Músicos: ${musicians.join(', ')}` : '. Sem banda'}. ${config.audience ? 'Com plateia.' : 'Sem plateia: nunca cite público.'}`,
    [cast?.musicalStyleNotes ? `Estilo: ${cast.musicalStyleNotes.slice(0, 700)}` : '', second?.musicalStyleNotes ? `Estilo do segundo cantor: ${second.musicalStyleNotes.slice(0, 500)}` : ''].filter(Boolean).join('\n'),
    config.brief ? `PEDIDO DO USUÁRIO (prevalece sobre o seu gosto):\n${config.brief}` : '',
    config.concept ? `IDEIA APROVADA (siga fielmente):\n${JSON.stringify(idea)}` : '',
    moments.length ? `MOMENTOS APROVADOS:\n${moments.map((m) => `${m.start}-${m.end}s ${m.title}: ${m.idea}`).join('\n')}` : '',
    places.length ? `LUGARES DO CLIPE, cada um com a própria foto:\n${places.map((p) => `${p.key}: ${p.name}. ${p.look}`).join('\n')}\nToda cena acontece em um destes lugares: escreva a chave dele em "place" e descreva o plano como se passa ali, na hora e na luz dele. Use todos, siga os momentos aprovados e troque de lugar com intenção, quando a música vira ou a história pede. Cenas de audience ficam em "stage".` : 'Deixe "place" vazio em todas as cenas.',
    free ? `FORMATO LIVRE, CINEMA SEM LIMITE DE ORÇAMENTO: este clipe não segue molde. Cada cena precisa ser um quadro que ninguém espera e que só existe aqui: escala monumental, composição ousada, natureza, arquitetura, multidões, coreografia, clima, palco ou solidão, conforme a ideia aprovada. Alterne o gigantesco com o íntimo e cresça até o final. Palco, luz de show, microfone e banda são permitidos quando a ideia pede. Tudo acontece de verdade diante da câmera: nunca magia, criatura ou efeito digital.` : '',
    objects.length ? `OBJETOS COM IMAGEM DE REFERÊNCIA (os mesmos do começo ao fim):\n${objects.map((o) => `${o.key}: ${o.name}${o.english ? ` (${o.english})` : ''}. ${o.look}`).join('\n')}\nEm "objects", liste as chaves dos que aparecem na cena, mesmo que só uma parte (painel, volante ou porta contam como o carro); lista vazia se nenhum aparece. No shot, chame o objeto pelo nome em inglês e não mude cor, modelo nem estado.` : '',
    `OBJETOS QUE VOLTAM: ${objects.length ? 'só os da lista acima podem' : 'nenhum objeto marcante pode'} aparecer em mais de uma cena. Qualquer outro aparece uma única vez, porque sem imagem de referência sairia diferente.${objects.length ? '' : ' Deixe "objects" vazio.'}`,
    memories.block ? `REGRAS QUE O USUÁRIO JÁ CONFIRMOU NO ATLAS NEURAL (respeite em todas as cenas; ideias de outra locação servem só de inspiração):\n${memories.block}` : '',
    elsewhere.length ? `JÁ USADO NOS OUTROS CLIPES DO USUÁRIO. Ele não quer o mesmo padrão em todo vídeo: não repita estas ideias, nem com outras palavras:\n${elsewhere.map((s) => `[${s.track}] ${s.title}: ${s.shot.slice(0, 110)}`).join('\n')}` : '',
    performances.length ? `COMO CANTOR E BANDA FORAM FILMADOS NOS OUTROS CLIPES. Aqui filme de outro jeito (ângulo, gesto, luz, primeiro plano):\n${performances.map((s) => `[${s.track}] ${s.shot.slice(0, 90)}`).join('\n')}` : '',
    `LETRA:\n${context.songLyrics.trim().slice(0, 8000) || '(não cadastrada)'}`,
    `ANÁLISE DO ÁUDIO:\n${formatAudioIntelligenceForPrompt(context.audioIntelligence, context.audioCachePath).slice(0, 9000)}`,
    `${openingRule(openings)}\nNa abertura, escolha entre as faixas permitidas a que prende mais: um rosto ou gesto humano intenso, ou um objeto ou acontecimento da letra. A faixa sugerida não tem preferência nela.`,
    `ANTES DE ESCREVER, decida em silêncio a assinatura deste vídeo: que história a letra conta, que lugares, objetos e gestos concretos ela cita, que luz real existe ali e que jeito de filmar combina só com esta música. Todas as cenas seguem essa assinatura. Teste cada cena: se ela serviria igual em outro clipe, troque por algo que só faz sentido nesta letra.`,
    `COMO ESCREVER CADA CENA:
- title: nome curto em português. shot: um único plano fotográfico em inglês, de 30 a 70 palavras, com enquadramento, lente, o que a pessoa ou o objeto faz, expressão, luz e um detalhe concreto. motion: em inglês, um movimento de câmera e o que se mexe, possível dentro da duração da cena.
- MOVIMENTO DE CÂMERA cinematográfico, vivo e realista em todas as cenas: a câmera nunca fica parada, travada no tripé nem só trocando o foco. Em cenas de singer, PROIBIDO movimento orbital, arco ou câmera circulando em volta do rosto; use movimentos reais de cinema e DVD de show — incluindo aproximação lenta e controlada (dolly-in / push-in de poucos centímetros, mantendo cabeça, rosto e ombros inteiros no quadro sem cortar para close extremo na boca), recuo suave (dolly-out / pull-back), subida ou descida vertical de grua/jib, Steadicam fluido com avanço sutil, câmera na mão orgânica respirando no pulso da música e balanço de ombro ao vivo — seguindo o "movimento" da cena e variando também o gesto físico do cantor em cada corte (inclinação de cabeça/ombro, respiração, mão, olhar, postura). Em cenas de band, siga o "movimento" variado da cena e NUNCA repita slider lateral em todas: alterne dolly-in/push-in controlado nas mãos e instrumento, pull-back revelando o groove do corpo, subida de grua das mãos ao rosto, descida de grua do rosto às mãos, câmera na mão enérgica no pulso da batida, travessia diagonal de Steadicam com avanço suave e inclinação baixa heroica para cima, sempre com um gesto concreto diferente do músico tocando.
- Cada cena nasce do que a letra e a música fazem naquele trecho. Se a letra traz uma imagem, traduza em gesto, olhar, luz ou objeto; não ilustre ao pé da letra.
- Pense na sequência: varie distância focal, gesto, luz, primeiro plano e movimento entre cenas vizinhas, e cresça e descanse junto com a música. Nenhuma cena pode parecer cópia de outra.
${story ? '' : `- Cenas do cantor trazem "função", tirada da parte da música: cumpra a função com o gesto, o olhar e a luz que a letra daquele trecho pede.\n`}- CÂMERA: cenas de singer e band já vêm com "câmera" (lado, altura, lente e tamanho do plano), como numa gravação com várias câmeras. Comece o shot por ela e não a troque: nunca escreva outra lente, outro lado, "frontal" ou medidas em metros. Seu trabalho é o que acontece no quadro: gesto, respiração, olhar, peso do corpo, primeiro plano e luz.
${scenes.some((s) => s.spec.track === 'singer' && s.spec.angle && SHOT_ANGLES[s.spec.angle].special) ? `- CÂMERAS ESPECIAIS: as cenas com "em volta" são os planos de impacto. Escreva o que está em volta como ela diz, mesmo que outra regra daqui peça o contrário, e mantenha o rosto e a boca livres e iluminados. As outras cenas do cantor são planos limpos de rosto: não ponha nada na frente nelas.\n` : ''}- Fundo sempre desfocado e mais escuro que o assunto. Quem aparece atrás é um vulto parcial, tocando, nunca em fila, nítido ou olhando para a câmera. Ninguém encara a lente parado: o cantor é pego no meio de uma palavra, com o olhar fora da lente, salvo se a letra fala direto com quem ouve.
- singer: ${!duo ? 'da cintura para cima ou mais perto, conforme a câmera' : scenes.some((s) => s.spec.voice) ? 'mostra só quem a cena indica em "quem canta", da cintura para cima ou mais perto, sem citar o outro; em "os dois juntos", os dois no quadro' : 'os dois juntos, da cintura para cima'}, com a boca nítida e livre${free ? ', cantando no lugar e na encenação que a ideia pede. Varie os lugares, a ação e a luz entre as cenas cantadas' : story ? ', cantando dentro da história, no lugar onde ela acontece, sem microfone e sem palco. Varie os lugares, a ação e a luz entre as cenas cantadas' : ' no microfone, cantando'}. Nunca de costas, de longe, em silhueta ou com algo cobrindo a boca.
- band: um único músico da lista, com o nome exato em "musician", tocando o próprio instrumento no lugar dele. Sem o cantor. Distribua entre todos os músicos. Nas outras faixas, "musician" fica vazio.
- audience: plateia de frente para o palco, com uma pequena história humana concreta, vista de dentro do público: a câmera fica entre as pessoas, nunca em cima do palco, e quem está em destaque aparece cercado pelos vizinhos, no mesmo tamanho deles. Só canta quando a cena diz que canta. Em "SÓ A PLATEIA CANTA", de três a seis pessoas do público, de perto, com rostos e bocas grandes e livres, cantando a letra com emoção; o cantor não canta nem é o assunto.
- REALISMO em todas as faixas: só escreva o que uma equipe conseguiria filmar hoje, com câmera de verdade, naquele lugar. Gente comum, gesto espontâneo, luz que vem de uma fonte do lugar, objetos usados, pequenas imperfeições, proporções reais. Diga o que se vê, com nomes concretos; nada de metáfora visual, efeito mágico, objeto flutuando, brilho sem fonte, abstração, pose, sorriso de propaganda ou imagem genérica de banco. No shot, não use palavras vazias como "epic", "ethereal", "dreamlike" ou "magical".
- broll é o corte de respiro do clipe e o assunto dele é ${brollRepertoire(config.presentation)}. Quem ouve o verso precisa entender na hora por que a imagem está ali; se ela serviria a qualquer outra música, ela está errada. ${story ? 'Leia "letra ouvida aqui e ao redor" e mostre algo concreto que essa letra cita ou que a história dela deixaria naquele lugar.' : 'Leia "letra ouvida aqui e ao redor": quando o verso cita algo que existe nesse lugar, mostre isso; quando não cita, fique no lugar e na luz do show.'} Distância natural de câmera (plano aberto, médio ou detalhe) e um acontecimento real dentro do plano: a fumaça mudando, um facho varrendo, poeira suspensa na luz, a sombra andando, o piso vibrando com o grave. Nunca abstração, textura solta ou macro que não dá para reconhecer.
- broll: ${free ? 'mostra o mundo do clipe em grande escala. Objetos, instrumentos e palco podem aparecer; cantor e banda, não, porque esta faixa não recebe foto deles. Figurantes podem aparecer de costas, de longe ou desfocados.' : performanceInBroll ? 'este é um clipe com história: objetos da banda e do cantor podem aparecer quando a história pedir, mas sem pessoas, porque esta faixa não recebe foto delas.' : 'PROIBIDO instrumento musical, microfone, amplificador, mesa de som e qualquer pessoa: isso já tem faixa própria. O palco, a arquitetura do lugar e a luz do show PODEM e DEVEM aparecer — é o que dá cara de show de verdade.'}${free ? '' : ` SEM NINGUÉM${story ? ', menos nas cenas marcadas "VIVENDO A HISTÓRIA"' : ''}: não cite pessoas, mãos, silhuetas, banda ou plateia, nem para dizer que não aparecem.
- broll fica no lugar e na luz da foto de cenário: nunca outra locação, outra cidade ou outro clima. Objeto solto que não está nessa foto e que a letra não cita não existe.`}
${story ? `- VIVENDO A HISTÓRIA (faixa broll): aqui o cantor É o assunto, como personagem. Mostre uma ação concreta que conta este trecho da letra, com começo e consequência, de qualquer distância, sem olhar para a câmera. Chame-o de "the singer". Ele não canta nem fala: não escreva sobre canto${free ? '. A banda pode estar com ele quando a ideia pede' : ', microfone, palco, banda ou plateia'}. Outras pessoas da história só de costas, de longe ou desfocadas, porque não há foto delas. As cenas formam uma história que avança do começo ao fim da música, e as cenas cantadas acontecem dentro dela.\n` : ''}${scenes.some((s) => s.spec.stageLights) ? `- PALCO DE LONGE (faixa broll) é a exceção às regras de broll: mostra o palco inteiro, pequeno, visto de muito longe${config.audience ? ', do fundo do público lotado, visto de costas' : ''}, com as luzes como assunto. Plano bem aberto ("extreme wide"), cantor e banda minúsculos e sem rosto. Descreva cor, direção e desenho dos fachos. Em motion, só a câmera, bem lenta e sempre em movimento: o Atlas acrescenta a batida. Varie altura, lado e desenho da luz entre elas. Sem estrobo.\n` : ''}- Mantenha a faixa sugerida; troque só quando a cena permitir e a troca contar melhor o trecho.
${free ? (places.length ? '- Os lugares são só os da lista acima.' : '- O lugar é o da foto de cenário.') : story ? '- Os lugares são os da história, na mesma região: o principal é o da foto de cenário, e o cantor pode estar em outros lugares reais que a letra ou a ideia aprovada pedem. Escreva em cada cena onde ela acontece. Cenas de band e audience ficam no cenário principal.' : '- O lugar é um só, o da foto de cenário: nunca descreva outra locação, paisagem ou hora do dia em cenas de singer, band e audience.'} Havendo palco, cantor e músicos ficam sempre em cima dele; a plateia, à frente e fora dele. Prefira câmera voltada para o palco; evite "over-the-shoulder" de músico.${config.audience ? ' PROIBIDO colocar cantora, cantor ou banda de costas para a plateia: eles sempre cantam e tocam de frente para o público — nunca ponha plateia atrás deles; atrás das costas deles fica SOMENTE o fundo escuro do palco, equipamentos e luzes (NUNCA plateia, multidão, assentos ou arquibancadas ao fundo). Em cenas de singer e band (exceto ângulos de plateia/beira de palco onde a plateia só aparece em primeiro plano na borda inferior), NÃO cite crowd, audience, fans, bleachers, stands ou seating no shot. Se a área do público aparecer em cenas de plateia, ela está lotada, de frente para o palco; nunca cadeiras vazias.' : ''}
- Não descreva rosto, idade, corpo nem troque roupa ou instrumento: isso vem das imagens de referência. Sem textos, letreiros ou logotipos.`,
  ].filter(Boolean).join('\n\n')

  const result = [...scenes]
  const done = new Map<number, WrittenScene>()
  let provider = ''
  const ask = async (indexes: number[], reasons?: Map<number, string>) => {
    const recent = [...done.entries()].sort(([a], [b]) => a - b).map(([i, w]) => `${i + 1}. [${w.track}] ${w.shot.slice(0, 170)}`).join('\n')
    const { data, provider: used } = await runReleaseAi(deps, {
      name: 'preview-scenes', schema: SCHEMA,
      ...(project.aiProvider ? { provider: project.aiProvider } : {}),
      prompt: [
        brief,
        `TODAS AS CENAS, EM ORDEM:\n${scenes.map((s, i) => describeScene(s, i + 1, singers, captions, { story, band: musicians.length > 0, crowd: config.audience })).join('\n')}`,
        recent ? `JÁ ESCRITAS (não repita estes planos):\n${recent}` : '',
        reasons ? `Estas cenas foram recusadas. Reescreva cada uma corrigindo o motivo:\n${indexes.map((i) => `${i + 1}: ${reasons.get(i)}`).join('\n')}` : '',
        `ESCREVA AGORA somente as cenas ${indexes.map((i) => i + 1).join(', ')}, uma entrada para cada, com "n" igual ao número da cena.`,
      ].filter(Boolean).join('\n\n'),
    })
    provider = used
    const answers = parse(data.scenes)
    const refused = new Map<number, string>()
    for (const i of indexes) {
      const written = answers.get(i + 1)
      const reason = written ? (i === opening ? openingProblem(written, openings) : null) ?? rejectWrittenScene(scenes[i], written, [...done.values(), ...elsewhere].map((w) => w.shot), singers, musicians, performanceInBroll, free ? { places: places.map((p) => p.key) } : undefined) ?? (['broll', 'audience'].includes(written.track) && usedTitles.has(written.title.trim().toLowerCase()) ? 'esta ideia já foi usada em outro clipe do usuário' : null) : 'a cena não veio na resposta'
      if (!written || reason) { refused.set(i, reason!); continue }
      done.set(i, written)
      result[i] = directAutomaticScene(scenes[i], written, config, layout)
    }
    input.onProgress?.(done.size)
    return refused
  }

  const refused = new Map<number, string>()
  for (let at = 0; at < scenes.length; at += BLOCK) {
    const indexes = scenes.slice(at, at + BLOCK).map((_, k) => at + k)
    for (const [i, reason] of await ask(indexes)) refused.set(i, reason)
  }
  // Duas novas chances só para as recusadas; o que ainda não servir fica com o texto de proteção do Atlas.
  for (let round = 0; refused.size && round < 2; round++) {
    const again = await ask([...refused.keys()], refused)
    refused.clear()
    for (const [i, reason] of again) refused.set(i, reason)
    if (!done.size) break
  }
  if (!done.size) throw new Error('A IA não conseguiu escrever as cenas. As imagens já criadas estão guardadas. Tente retomar a produção.')
  // A abertura nunca usa o texto fixo, que seria igual em todo vídeo: insiste e, sem uma própria, para antes de criar as cenas.
  if (opening >= 0 && !done.has(opening)) await ask([opening], refused)
  if (opening >= 0 && !done.has(opening)) throw new Error('A IA não conseguiu criar uma abertura única para este vídeo. As imagens já criadas estão guardadas. Tente retomar a produção.')
  return { scenes: result, provider, written: done.size, memories: memories.count }
}
