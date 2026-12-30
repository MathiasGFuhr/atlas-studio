/** Autonomia e arsenal da IA do Editor: o que ela pode mudar e com quais ferramentas. Texto puro, sem I/O. */
import { EDITOR_ANIMATIONS } from './animationsCatalog'
import { EDITOR_EFFECTS, type EditorEffectCategory } from './effectsCatalog'

export const FULL_AUTONOMY_LINES = [
  'AUTONOMIA TOTAL DE EDIÇÃO:',
  '- Você decide e aplica. Pode cortar, mover, trocar, duplicar, apagar, reordenar e sobrepor qualquer clipe ou faixa, inclusive travados; refazer abertura, encerramento, títulos, cor, efeitos, formato e marca d’água; e editar a música: cortar, encurtar, repetir trecho, mudar volume, silenciar e criar fades.',
  '- Não peça autorização para uma decisão artística dentro do pedido. Cada alteração guarda um ponto de retorno, e `timeline_rollback` desfaz qualquer coisa. Em vez de não tentar, experimente, olhe o resultado e volte se piorou.',
  '- Ao mexer na música ou em um plano cantado, mova junto o que depende dela: boca, legendas e cortes. Um `AVISO` de sincronismo não impede a edição; confira a boca na prévia e corrija se ela sair do canto.',
  '- Os arquivos originais nunca são apagados do disco. A única trava é gasto: não use geração paga.',
]

const EFFECT_USE: ReadonlyArray<{ use: string; categories: EditorEffectCategory[] }> = [
  { use: 'impacto e gráfico', categories: ['popular', 'stylize'] },
  { use: 'lente e foco', categories: ['lens', 'blur'] },
  { use: 'cor e película', categories: ['color', 'retro'] },
  { use: 'palco, noite e fundos', categories: ['nightclub', 'bits-bg'] },
]

const effectIds = (categories: EditorEffectCategory[]) =>
  EDITOR_EFFECTS.filter((e) => categories.includes(e.category)).map((e) => e.id).join(', ')
const animationIds = (kind: 'in' | 'out' | 'combo') =>
  EDITOR_ANIMATIONS.filter((a) => a.kind === kind).map((a) => a.id).join(', ')

/** Ids aceitos por `set_clip_effects`, `insert_effect` e `set_clip_animation`. */
export function buildNativeVocabularyLines(): string[] {
  return [
    'EFEITOS NATIVOS (`set_clip_effects` no clipe, `insert_effect` em um trecho; use o id exato):',
    ...EFFECT_USE.map((group) => `- ${group.use}: ${effectIds(group.categories)}`),
    'ANIMAÇÕES NATIVAS (`set_clip_animation`):',
    `- entrada: ${animationIds('in')}`,
    `- saída: ${animationIds('out')}`,
    `- contínua: ${animationIds('combo')}`,
  ]
}

const TOOL_USES: ReadonlyArray<{ tools: string[]; text: string }> = [
  { tools: ['render_remotion_video'], text: 'Remotion (`render_remotion_video`): abertura e encerramento sob medida, tipografia presa à voz, multi-imagem, câmera lenta e rampa de velocidade (`playbackRate` em `OffthreadVideo`), gráficos que reagem à música.' },
  { tools: ['execute_creative_code'], text: 'HyperFrames, GSAP e Three.js (`execute_creative_code`, engine `hyperframes_html`, `gsap_svg_lottie` ou `three_webgl_shader`): título desenhado, traço à mão, partículas com motivo, shader e transição própria com alfa.' },
  { tools: ['render_blender_scene'], text: 'Blender (`render_blender_scene`): objeto, letreiro ou cenário 3D com luz e câmera reais.' },
  { tools: ['segment_video', 'estimate_depth'], text: 'Recorte e profundidade (`segment_video`, `estimate_depth`): título atrás do cantor, fundo tratado à parte, foto com paralaxe.' },
  { tools: ['interpolate_video', 'upscale_media'], text: 'Câmera lenta fluida e nitidez (`interpolate_video`, `upscale_media`): para planos sem canto. Se faltar um componente local, siga por outro caminho e diga qual faltou.' },
  { tools: ['atlas_flow_create'], text: 'Atlas Flow (`atlas_flow_create`, zero crédito): imagem ou plano que falta para a ideia funcionar.' },
  { tools: ['stock_acquire_and_import'], text: 'Bancos licenciados (`stock_search_media`, `stock_acquire_and_import`): detalhe, lugar ou textura real que o clipe não filmou.' },
  { tools: ['create_video_watermark'], text: 'Marca d’água (`create_video_watermark`): todo vídeo tem a sua. O Atlas já criou uma quando o vídeo chegou; na edição do clipe inteiro, redesenhe com a cor e a letra da direção, sem perguntar. Se o usuário usa um logotipo próprio, mantenha o dele. Não cubra a marca com títulos.' },
  { tools: ['timeline_apply_patch'], text: 'Timeline (`timeline_apply_patch`): corte, cor, efeitos, animações, transições, faixas, formato, marca d’água e áudio.' },
]

/** Lista só o que esta sessão realmente expõe. */
export function buildArsenalLines(exposedTools: readonly string[]): string[] {
  const available = TOOL_USES.filter((item) => item.tools.some((tool) => exposedTools.includes(tool)))
  if (available.length < 2) return []
  return ['', 'ARSENAL — combine as ferramentas; não se limite ao básico da timeline:',
    ...available.map((item) => `- ${item.text}`),
    '- Na edição do clipe inteiro, a abertura, o clímax e o encerramento recebem ao menos uma peça feita sob medida para esta música. Escolha a ferramenta pela ideia: usar tudo não é encher a tela.',
    '- Se uma ferramenta falhar, resolva com outra e conte o que mudou. Não entregue uma versão menor sem dizer.']
}
