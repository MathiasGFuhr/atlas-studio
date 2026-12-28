import { mentionsSinger } from '../../../shared/atlasPreview/voices'
import type { AutomaticScene, SceneWriterInput, SceneWriterResult, WrittenScene } from './automaticDirection'
import { directAutomaticScene, findMusician } from './automaticDirection'
import { getFlowMusicSnapshot } from '../flow/FlowMusicPlanService'
import { readArtistCastForChannel } from '../liveDirector/LiveDirectorService'
import type { NeuralChatRuntimeDeps } from '../neural/NeuralChatService'
import { assertReleaseAiReady, runReleaseAi } from '../production/releaseAi'
import { getPreviewProjectDir, shotsFromOtherPreviews } from './AtlasPreviewService'
import { formatAudioIntelligenceForPrompt } from './previewAudioIntelligence'
import { collectFullPreviewSystemContext } from './previewChatContext'
import { previewNeuralMemories } from './previewNeuralMemories'

/** Cenas por resposta: cabe com folga no tempo da IA e cada bloco recebe o que os anteriores já usaram. */
const BLOCK = 36
const text = { type: 'string' } as const
const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['scenes'],
  properties: {
    scenes: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['n', 'track', 'title', 'shot', 'motion', 'musician'],
        properties: { n: { type: 'integer' }, track: { type: 'string', enum: ['singer', 'band', 'audience', 'broll'] }, title: text, shot: text, motion: text, musician: text },
      },
    },
  },
}

const PEOPLE = /\b(singers?|vocalists?|musicians?|guitarists?|drummers?|bassists?|the band|bandmates?|crowds?|audiences?|people|persons?|man|men|woman|women|child|children|hands?(?!-)|fingers?|silhouettes?|figures?|faces|performers?|fans)\b/i
const FAR = /\b(wide shot|long shot|full[- ]body|full[- ]length|silhouettes?|from behind|back to (the )?camera|rear view)\b/i
const EMPTY_PLACE = /\b(empty|deserted|vacant|unoccupied)\s+(?:[\w-]+\s+){0,2}(stage|set|venue|hall|theat(?:er|re)|arena|room|studio|stools?|chairs?|seats?)\b/i
const words = (s: string) => new Set(s.toLowerCase().match(/[a-zà-ú]{4,}/g) ?? [])
function similar(a: string, b: string): boolean {
  const x = words(a), y = words(b)
  const shared = [...x].filter((w) => y.has(w)).length
  return shared / Math.max(1, x.size + y.size - shared) > 0.7
}

/** Proteções fixas: devolve o motivo da recusa, ou null quando o texto da IA pode ser usado. */
export function rejectWrittenScene(scene: AutomaticScene, written: WrittenScene, used: readonly string[], singers: readonly string[], musicians: readonly string[]): string | null {
  const all = `${written.title} ${written.shot} ${written.motion}`
  const body = `${written.shot} ${written.motion}`
  if (!scene.spec.choices.includes(written.track)) return `a faixa precisa ser uma destas: ${scene.spec.choices.join(', ')}`
  if (written.shot.trim().length < 40 || !written.motion.trim() || !written.title.trim()) return 'faltou descrever o plano, o movimento ou o título'
  const namesSinger = singers.some((name) => name.trim() && all.toLowerCase().includes(name.trim().toLowerCase()))
  if (scene.spec.opening) {
    if (!namesSinger && !PEOPLE.test(body)) return 'a abertura precisa mostrar o artista em cena, num momento forte; nunca só o lugar ou os objetos'
    if (EMPTY_PLACE.test(body)) return 'a abertura não pode ter palco, cenário ou cadeiras vazias'
    if (/\b(sing|sings|singing)\b/i.test(body)) return 'na abertura ainda ninguém canta: boca fechada'
  } else if (written.track === 'broll' && (PEOPLE.test(body) || namesSinger)) return 'B-roll não pode citar pessoas, mãos, silhuetas, banda nem plateia, nem para dizer que não aparecem'
  if (written.track === 'band' && (/\b(lead singer|vocalist|singing|sings)\b/i.test(body) || namesSinger)) return 'cena de banda mostra só o músico, sem o cantor'
  if (written.track === 'band' && !findMusician(musicians, written.musician)) return `"musician" precisa ser um destes: ${musicians.join(', ')}`
  if (written.track === 'singer' && singers.length > 1 && scene.spec.voice && scene.spec.voice !== 'both') {
    const [mine, other] = scene.spec.voice === 'primary' ? [singers[0], singers[1]] : [singers[1], singers[0]]
    if (mentionsSinger(all, other, mine)) return `nesta cena quem aparece cantando é só ${mine}`
  }
  if (written.track === 'singer' && FAR.test(body)) return 'cantor cantando fica de perto, com rosto e boca visíveis'
  if (written.track === 'audience' && !scene.spec.singing && /\b(sing|sings|singing|chant\w*)\b/i.test(body)) return 'nesta cena a plateia escuta e reage, sem cantar'
  if (used.some((shot) => similar(shot, written.shot))) return 'ficou quase igual a outra cena'
  return null
}

function describeScene(scene: AutomaticScene, n: number, singers: readonly string[]): string {
  const { spec } = scene
  return [
    `${n}. ${spec.start.toFixed(2)}-${spec.end.toFixed(2)}s | faixa sugerida: ${spec.track}${spec.choices.length > 1 ? ` (pode trocar por: ${spec.choices.filter((c) => c !== spec.track).join(', ')})` : ' (fixa)'} | ${spec.section}`,
    spec.start < 0.05 ? `CENA DE ABERTURA: a cena mais forte do clipe${spec.opening ? ', com o artista em cena e sem cantar' : ''}` : '',
    spec.overlay ? 'entra por cima da troca entre dois cortes' : '',
    spec.voice ? `quem canta: ${spec.voice === 'both' ? 'os dois juntos' : singers[spec.voice === 'primary' ? 0 : 1]}` : '',
    spec.lyric ? `canta: "${spec.lyric.slice(0, 260)}"` : '',
    spec.track === 'audience' ? (spec.singing ? 'a plateia canta junto' : 'a plateia escuta e reage, sem cantar') : '',
  ].filter(Boolean).join(' | ')
}

function parse(raw: unknown): Map<number, WrittenScene> {
  const out = new Map<number, WrittenScene>()
  for (const item of Array.isArray(raw) ? raw : []) {
    const v = (item ?? {}) as Record<string, unknown>
    const str = (key: string, max: number) => (typeof v[key] === 'string' ? (v[key] as string).replace(/\s+/g, ' ').trim().slice(0, max).replace(/[.\s]+$/, '') : '')
    if (typeof v.n === 'number' && !out.has(v.n)) out.set(v.n, { track: str('track', 20) as WrittenScene['track'], title: str('title', 90), shot: str('shot', 900), motion: str('motion', 300), musician: str('musician', 120) })
  }
  return out
}

/**
 * A IA escreve cada cena. Tempos, canto, referências e câmera do mapa continuam do Atlas, e o texto só entra
 * depois de passar pelas proteções. Sem IA conectada, para antes de liberar o envio das imagens do visual.
 */
export async function writePreviewScenes(input: SceneWriterInput, deps: NeuralChatRuntimeDeps = {}): Promise<SceneWriterResult> {
  const { project, scenes, config, layout } = input
  assertReleaseAiReady(deps)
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
  const { moments, ...idea } = config.concept ?? { moments: [] }

  const elsewhere = shotsFromOtherPreviews(project.id)
  const usedTitles = new Set(elsewhere.map((s) => s.title.trim().toLowerCase()))

  const brief = [
    `Você é o diretor de fotografia e montagem deste clipe. O usuário já aprovou a produção; agora você escreve cada cena. Você só escreve: não gera nada e não usa ferramentas.`,
    `MÚSICA: "${project.name}", ${project.duration.toFixed(1)} s${bpm ? `, ${Math.round(bpm)} BPM` : ''}. Apresentação: ${({ show: 'show ao vivo', studio: 'estúdio', acoustic: 'acústico intimista', clip: 'videoclipe' })[config.presentation]}.`,
    `ELENCO: ${singers.join(' e ')}${musicians.length ? `. Músicos: ${musicians.join(', ')}` : '. Sem banda'}. ${config.audience ? 'Com plateia.' : 'Sem plateia: nunca cite público.'}`,
    [cast?.musicalStyleNotes ? `Estilo: ${cast.musicalStyleNotes.slice(0, 700)}` : '', second?.musicalStyleNotes ? `Estilo do segundo cantor: ${second.musicalStyleNotes.slice(0, 500)}` : ''].filter(Boolean).join('\n'),
    config.brief ? `PEDIDO DO USUÁRIO (prevalece sobre o seu gosto):\n${config.brief}` : '',
    config.concept ? `IDEIA APROVADA (siga fielmente):\n${JSON.stringify(idea)}` : '',
    moments.length ? `MOMENTOS APROVADOS:\n${moments.map((m) => `${m.start}-${m.end}s ${m.title}: ${m.idea}`).join('\n')}` : '',
    memories.block ? `REGRAS QUE O USUÁRIO JÁ CONFIRMOU NO ATLAS NEURAL (respeite em todas as cenas; ideias de outra locação servem só de inspiração):\n${memories.block}` : '',
    elsewhere.length ? `JÁ USADO NOS OUTROS CLIPES DO USUÁRIO. Ele não quer o mesmo padrão em todo vídeo: não repita estas ideias, nem com outras palavras:\n${elsewhere.map((s) => `[${s.track}] ${s.title}: ${s.shot.slice(0, 110)}`).join('\n')}` : '',
    `LETRA:\n${context.songLyrics.trim().slice(0, 8000) || '(não cadastrada)'}`,
    `ANÁLISE DO ÁUDIO:\n${formatAudioIntelligenceForPrompt(context.audioIntelligence, context.audioCachePath).slice(0, 9000)}`,
    `COMO ESCREVER CADA CENA:
- title: nome curto em português. shot: um único plano fotográfico em inglês, de 30 a 70 palavras, com enquadramento, lente, o que a pessoa ou o objeto faz, expressão, luz e um detalhe concreto. motion: em inglês, um movimento de câmera e o que se mexe, possível dentro da duração da cena.
- Cada cena nasce do que a letra e a música fazem naquele trecho. Se a letra traz uma imagem, traduza em gesto, olhar, luz ou objeto; não ilustre ao pé da letra.
- Pense na sequência: varie distância focal, gesto, luz, primeiro plano e movimento entre cenas vizinhas, e cresça e descanse junto com a música. Nenhuma cena pode parecer cópia de outra.
- singer: ${!duo ? 'do peito para cima ou mais perto' : scenes.some((s) => s.spec.voice) ? 'mostra só quem a cena indica em "quem canta", do peito para cima ou mais perto, sem citar o outro; em "os dois juntos", os dois do peito para cima' : 'os dois juntos, do peito para cima'}, rosto e boca grandes e visíveis no microfone, cantando. A câmera do mapa fica à frente, perto e na altura dos olhos. Nunca de costas, de longe, em silhueta ou com algo cobrindo a boca.
- band: um único músico da lista, com o nome exato em "musician", tocando o próprio instrumento no lugar dele. Sem o cantor. Distribua entre todos os músicos. Nas outras faixas, "musician" fica vazio.
- audience: plateia de frente para o palco, com uma pequena história humana concreta, vista de dentro do público: a câmera fica entre as pessoas, nunca em cima do palco, e quem está em destaque aparece cercado pelos vizinhos, no mesmo tamanho deles. Só canta quando a cena diz que canta.
- Tudo precisa parecer filmado de verdade: gente comum, gesto espontâneo, luz que vem de uma fonte do lugar, pequenas imperfeições. Nada de pose, sorriso de propaganda ou imagem genérica de banco.
- broll é onde o clipe impressiona. Cada um tem UMA ideia visual forte, nascida desta letra ou deste lugar, com escala surpreendente (macro extremo ou plano imenso), contraste de luz, profundidade, textura e algo acontecendo dentro do plano. Evite os clichês: microfone sozinho, palco vazio, feixe de luz na névoa, cabos, monitores, mesa de som e poeira na contraluz, a não ser que a letra peça.
- broll (fora da abertura): o lugar, a paisagem, o cenário, objetos e luz, SEM NINGUÉM. Não cite pessoas, mãos, silhuetas, banda ou plateia, nem para dizer que não aparecem.
- CENA DE ABERTURA (a primeira): é a cena principal, a que faz o espectador ficar. Precisa ser a cena mais forte do clipe: ${singers.join(' e ')} em cena num instante decisivo, já acontecendo, com luz marcante, profundidade e uma pergunta no ar que dê vontade de ver o próximo segundo. Nasça do coração desta música, não de uma fórmula.${musicians.length ? ' A banda pode aparecer, tocando.' : ''} Nunca palco vazio, instrumento parado sem músico, fachada, paisagem ou objeto sozinho, mesmo que um momento aprovado comece assim: nesse caso, leve a ideia dele para o artista. Quando a faixa sugerida for broll, esta cena é a única exceção à regra de broll sem ninguém: cite ${singers.join(' e ')} pelo nome, de boca fechada, com a câmera voltada para o palco. Quando for singer, vale o enquadramento de singer, com a expressão mais intensa.
- Mantenha a faixa sugerida; troque só quando a cena permitir e a troca contar melhor o trecho.
- O lugar é um só, o da foto de cenário: nunca descreva outra locação, paisagem ou hora do dia em cenas de singer, band e audience. Havendo palco, cantor e músicos ficam sempre em cima dele; a plateia, à frente e fora dele. Prefira câmera voltada para o palco; evite "over-the-shoulder" de músico.${config.audience ? ' Cantor e músicos tocam de frente para a plateia: nunca ponha plateia atrás deles; atrás fica só o fundo do palco. Se a área do público aparecer, mesmo desfocada, ela está lotada, de frente para o palco; nunca cadeiras vazias.' : ''}
- Não descreva rosto, idade, corpo nem troque roupa ou instrumento: isso vem das imagens de referência. Sem textos, letreiros ou logotipos.`,
  ].filter(Boolean).join('\n\n')

  const result = [...scenes]
  const done = new Map<number, WrittenScene>()
  let provider = ''
  const ask = async (indexes: number[], reasons?: Map<number, string>) => {
    const recent = [...done.entries()].sort(([a], [b]) => a - b).map(([i, w]) => `${i + 1}. [${w.track}] ${w.shot.slice(0, 170)}`).join('\n')
    const { data, provider: used } = await runReleaseAi(deps, {
      name: 'preview-scenes', schema: SCHEMA,
      prompt: [
        brief,
        `TODAS AS CENAS, EM ORDEM:\n${scenes.map((s, i) => describeScene(s, i + 1, singers)).join('\n')}`,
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
      const reason = written ? rejectWrittenScene(scenes[i], written, [...done.values(), ...elsewhere].map((w) => w.shot), singers, musicians) ?? (['broll', 'audience'].includes(written.track) && usedTitles.has(written.title.trim().toLowerCase()) ? 'esta ideia já foi usada em outro clipe do usuário' : null) : 'a cena não veio na resposta'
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
  // Uma nova chance só para as recusadas; o que ainda não servir fica com o texto de proteção do Atlas.
  if (refused.size) await ask([...refused.keys()], refused)
  if (!done.size) throw new Error('A IA não conseguiu escrever as cenas. As imagens já criadas estão guardadas. Tente retomar a produção.')
  return { scenes: result, provider, written: done.size, memories: memories.count }
}
