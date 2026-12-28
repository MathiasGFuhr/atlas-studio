/**
 * Curadoria do catálogo HyperFrames do Atlas: quais peças entram, o que cada uma deixa editar
 * e os ajustes para funcionar offline no motor do Atlas. Consumido por `build-catalog.mjs`.
 *
 * Marcas usadas em `patches`:
 *   {{html:x}} texto escapado · {{js:x}} valor JSON dentro de script · {{css:x}} cor validada
 *   {{dur}} duração pedida em segundos
 */
const text = (id, def, description, max = 60) => ({ id, type: 'string', default: def, description, maxLength: max })
const color = (id, def, description) => ({ id, type: 'color', default: def, description })
const NAME = text('name', 'Nome do Cantor', 'Nome do artista.')
const ROLE = text('role', 'Nome da Música', 'Linha de apoio: música, função ou cidade.', 70)
const TEXT_COLOR = color('textColor', '#ffffff', 'Cor do texto.')

const lowerThird = (id, name, description, tags, fonts, accentHex, extra = {}) => ({
  id, kind: 'blocks', category: 'lower_third', name, description, tags,
  timing: 'hold', native: 4.8, inEnd: 1.3, outLen: 0.65, defaultDuration: 5,
  fonts, titleFont: fonts[0],
  params: [NAME, ROLE, color('accentColor', accentHex, 'Cor de destaque.'), ...(extra.params ?? [])],
  fit: extra.fit ?? [{ selector: '.lt-name', maxWidth: 1500 }, { selector: extra.roleSelector ?? '.lt-role', maxWidth: 1500 }],
  patches: [
    { find: extra.nameText ?? 'Dr. Maya Chen', replace: '{{html:name}}' },
    { find: extra.roleText ?? 'Host · Neuroscientist', replace: '{{html:role}}' },
    { find: accentHex, replace: '{{css:accentColor}}', all: true },
    ...(extra.patches ?? []),
  ],
})

/** Peças cuja animação se ajusta sozinha à duração e ao formato (vertical incluso). */
const elastic = (id, category, name, description, tags, opts = {}) => ({
  id, kind: opts.kind ?? 'components', category, name, description, tags,
  timing: 'elastic', defaultDuration: opts.duration ?? 4, vertical: opts.vertical ?? true,
  fonts: opts.fonts ?? ['Inter'], titleFont: opts.titleFont === null ? null : (opts.titleFont ?? 'Inter'),
  params: opts.params ?? [], upstream: opts.upstream ?? {}, hide: ['accent', ...(opts.hide ?? [])],
  theme: opts.theme ?? { accentColor: '#f2c46d', textColor: '#ffffff' },
  patches: opts.patches ?? [], ...(opts.extra ?? {}),
})

const TITLE = 'Título da Música'

export const PIECES = [
  // ——— Identificação do cantor ———
  lowerThird('lt-accent-underline', 'Nome com linha', 'Nome sobe, uma linha de destaque se desenha e a música aparece embaixo. Sem fundo, elegante.', ['discreto', 'elegante', 'linha'], ['Oswald', 'Space Mono'], '#46e5b7'),
  lowerThird('lt-bold-block', 'Bloco forte', 'Bloco escuro entra com impacto, nome em maiúsculas e etiqueta colorida.', ['forte', 'impacto', 'bloco'], ['Archivo Black', 'Space Mono'], '#ffd23f', { nameText: 'Maya Chen', roleSelector: '.lt-tag' }),
  lowerThird('lt-clean-bar', 'Cartão claro', 'Cartão branco minimalista com aba colorida. Bom sobre imagem escura.', ['limpo', 'claro', 'cartão'], ['Montserrat'], '#ff5a36'),
  lowerThird('lt-color-block', 'Bloco de cor', 'Bloco inteiro na cor de destaque, com letra condensada alta.', ['cor', 'moderno', 'bloco'], ['League Gothic', 'Space Mono'], '#2756ff'),
  lowerThird('lt-dark-card', 'Cartão escuro', 'Cartão grafite com sublinhado que se desenha. Bom sobre imagem clara.', ['escuro', 'cartão', 'sóbrio'], ['Montserrat'], '#f5b942'),
  lowerThird('lt-kicker-name', 'Etiqueta e nome', 'Etiqueta colorida em cima, nome pesado e linha de base.', ['etiqueta', 'forte'], ['Archivo Black', 'Space Mono'], '#46e5b7', { nameText: 'Maya Chen', roleText: 'Episode 47', roleSelector: '.lt-kicker' }),
  lowerThird('lt-mask-reveal', 'Nome revelado por luz', 'Um traço de luz cruza e revela o nome. Sem fundo.', ['luz', 'revelação', 'elegante'], ['Montserrat'], '#ffd23f', {
    patches: [{ find: 'var SWEEP_TRAVEL = 536;', replace: 'var SWEEP_TRAVEL = nameEl.offsetWidth;' }],
  }),
  lowerThird('lt-side-rule', 'Barra lateral', 'Barra vertical de destaque com nome condensado grande.', ['barra', 'moderno', 'vertical'], ['League Gothic', 'JetBrains Mono'], '#46e5b7'),
  lowerThird('lt-soft-pill', 'Pílula suave', 'Pílula branca arredondada com ponto colorido.', ['suave', 'arredondado', 'leve'], ['Montserrat'], '#ff5a36'),
  lowerThird('lt-stack-bars', 'Duas barras', 'Barra escura do nome e barra colorida da música entram de lados opostos.', ['barras', 'forte', 'energia'], ['Archivo Black', 'Space Mono'], '#ffd23f', { nameText: 'Maya Chen' }),
  {
    id: 'lt-neon-border', kind: 'blocks', category: 'lower_third', name: 'Borda de néon', description: 'Painel com luz percorrendo a borda.', tags: ['neon', 'luz', 'noite'],
    timing: 'hold', native: 4.8, inEnd: 1.4, outLen: 0.65, defaultDuration: 5, fonts: ['Inter'], titleFont: 'Inter', params: [],
    upstream: { name: { default: 'Nome do Cantor', maxLength: 40 }, role: { default: 'Nome da Música', maxLength: 60 }, accent: { default: '#f2c46d' } }, hide: ['thickness', 'arcLength', 'cornerRadius'], patches: [],
    fit: [{ selector: '#nb-name', maxWidth: 690 }, { selector: '#nb-role', maxWidth: 690 }],
  },

  // ——— Títulos ———
  {
    id: 'yt-prism-title', kind: 'blocks', category: 'title', name: 'Título prisma', description: 'Título grande que entra em foco com franja vermelha e azul, como tela antiga.', tags: ['retrô', 'prisma', 'foco', 'grande'],
    timing: 'elastic', defaultDuration: 5, fonts: ['Inter'], titleFont: 'Inter',
    params: [text('text', TITLE, 'Título.', 32), TEXT_COLOR],
    patches: [
      { find: 'title: "yt-prism"', replace: 'title: {{js:text}}' },
      { find: 'fontSize: 260', replace: 'fontSize: Math.min(260, 3000 / Math.max(1, {{js:text}}.length))' },
      { find: 'color: "#35c8d9"', replace: 'color: {{js:textColor}}' },
      { find: 'blur: 2.5,', replace: 'blur: 0.6,' },
      { find: 'var DUR = 6;', replace: 'var DUR = {{dur}};' },
    ],
  },
  {
    id: 'hw-title', kind: 'blocks', category: 'title', name: 'Título à mão', description: 'Letra manuscrita que acende palavra por palavra, com sublinhado rabiscado.', tags: ['manuscrito', 'íntimo', 'acústico', 'verso'],
    timing: 'elastic', defaultDuration: 6, minDuration: 4.5, fonts: ['Caveat'], titleFont: 'Caveat',
    params: [text('text', 'Teu amor me encontrou', 'Frase curta ou título.', 48), TEXT_COLOR, color('accentColor', '#ffb020', 'Cor do sublinhado.')],
    patches: [
      { find: 'text: "shine like the star you are"', replace: 'text: {{js:text}}' },
      { find: 'fontSize: 120', replace: 'fontSize: Math.min(170, 3700 / Math.max(1, {{js:text}}.length))' },
      { find: 'var DUR = 6;', replace: 'var DUR = {{dur}};' },
      { find: '--hw-ink: #f4f2ec', replace: '--hw-ink: {{css:textColor}}' },
      { find: '--hw-accent-warm: #ffb020', replace: '--hw-accent-warm: {{css:accentColor}}' },
      { find: '@font-face {\n        font-family: "Caveat";\n        src: url("assets/fonts/Caveat-700-latin.woff2") format("woff2");\n        font-weight: 700;\n        font-display: block;\n      }', replace: '' },
    ],
  },
  {
    id: 'weight-wave', kind: 'blocks', category: 'title', name: 'Onda de peso', description: 'Uma onda passa pelo texto e engrossa cada letra.', tags: ['onda', 'moderno', 'ritmo'],
    timing: 'elastic', defaultDuration: 6, fonts: [], titleFont: null, params: [],
    upstream: { text: { default: TITLE.toUpperCase(), maxLength: 60 }, color: { default: '#ffffff' } }, hide: ['background', 'weightFrom', 'weightTo'],
    patches: [{ find: 'background: var(--background, #0b0b0d);', replace: 'background: transparent;' }],
  },
  elastic('titlecard-calm', 'title', 'Cartela calma', 'Título grande à esquerda com uma linha pequena em cima. Entrada serena.', ['calmo', 'sóbrio', 'abertura'], {
    fonts: ['Inter', 'JetBrains Mono'], theme: { textColor: '#ffffff', mutedColor: '#d8d2c4' },
    upstream: { headline: { default: TITLE, maxLength: 60 }, kicker: { default: 'NOME DO CANTOR', maxLength: 60 } },
  }),
  elastic('titlecard-lockup', 'title', 'Assinatura', 'Conjunto centralizado: linha pequena, título em destaque, filete e legenda.', ['abertura', 'assinatura', 'encerramento'], {
    fonts: ['Inter', 'JetBrains Mono'],
    upstream: { wordmark: { default: TITLE.toUpperCase(), maxLength: 40 }, label: { default: 'NOME DO CANTOR', maxLength: 60 }, kicker: { default: 'VIDEOCLIPE OFICIAL', maxLength: 40 }, exit: { default: 'fade' } },
  }),
  elastic('headline-slam', 'title', 'Batida no quadro', 'Título pesado cai no quadro com tremor. Uma palavra ganha a cor de destaque.', ['impacto', 'refrão', 'batida', 'forte'], {
    upstream: { text: { default: 'Deus é fiel', maxLength: 40 }, accent_word_index: { min: 0, max: 20 } }, duration: 3.5,
  }),
  elastic('per-word-rise', 'title', 'Palavra por palavra', 'As palavras sobem do desfoque uma a uma. `cues` marca o segundo de cada palavra.', ['verso', 'letra', 'suave', 'palavras'], {
    upstream: { text: { default: 'Teu amor me encontrou', maxLength: 48 }, exit: { default: 'fade' } },
  }),
  elastic('char-slam-explode', 'title', 'Letras que se juntam', 'Letras espalhadas se juntam com impacto.', ['impacto', 'letras', 'energia'], {
    upstream: { text: { default: 'Glória', maxLength: 24 } }, duration: 3.5,
  }),
  elastic('marker-highlight', 'title', 'Marca-texto', 'Frase com uma palavra marcada: realce, círculo, sublinhado ou rabisco.', ['destaque', 'letra', 'palavra-chave'], {
    upstream: { text: { default: 'Eu confio no Senhor', maxLength: 70 }, emphasis_word: { default: 'confio', maxLength: 30 }, draw_at: { max: 8 }, exit: { default: 'fade' } },
  }),
  elastic('scramble-reveal', 'title', 'Decodificar', 'Caracteres embaralham até formar o texto.', ['tecnológico', 'mistério'], {
    fonts: ['JetBrains Mono'], titleFont: 'JetBrains Mono', upstream: { text: { default: TITLE.toUpperCase(), maxLength: 30 }, style: { default: 'clean' }, exit: { default: 'fade' } }, duration: 3.5,
    // Linha mais alta: maiúsculas acentuadas não podem ser cortadas.
    patches: [{ find: 'font-weight: 780;\n            line-height: 1;', replace: 'font-weight: 780;\n            line-height: 1.4;' }],
  }),
  elastic('kinetic-center-build', 'title', 'Frase que se monta', 'Cada palavra entra e empurra a frase, que segue centralizada.', ['verso', 'letra', 'dinâmico'], {
    upstream: { text: { default: 'Tua graça me basta', maxLength: 60 }, color: { default: '#ffffff' }, font_size: { default: 120 } }, duration: 3,
    theme: {}, cdnExtra: ['CustomEase'],
  }),
  elastic('svg-mask-reveal', 'title', 'Letra revelada', 'Palavra gigante preenchida por um degradê que avança da esquerda para a direita.', ['grande', 'palavra', 'abertura', 'degradê'], {
    upstream: { text: { default: 'GRAÇA', maxLength: 12 } }, hide: ['revealProgress'],
  }),
  elastic('logo-sting', 'title', 'Assinatura rápida', 'Entrada curta para o nome do canal ou do cantor.', ['vinheta', 'canal', 'curto'], {
    upstream: { wordmark: { default: 'NOME DO CANTOR', maxLength: 15 } }, duration: 3,
  }),
  elastic('variable-axis-type', 'title', 'Peso crescente', 'Uma palavra engrossa de fina a pesada.', ['crescendo', 'refrão', 'palavra'], {
    fonts: ['Roboto Flex'], titleFont: null, upstream: { text: { default: 'ALELUIA', maxLength: 8 } }, hide: ['axis'], duration: 3,
  }),

  // ——— Sobreposições ———
  elastic('snow', 'overlay', 'Neve', 'Flocos caindo sobre a cena.', ['neve', 'inverno', 'natal', 'partículas'], { kind: 'blocks', titleFont: null, fonts: [], theme: {}, vertical: false, duration: 6 }),
  elastic('starfield', 'overlay', 'Céu estrelado', 'Estrelas que piscam devagar sobre a cena.', ['estrelas', 'noite', 'céu', 'partículas'], { upstream: { density: { default: 'dense' } }, kind: 'blocks', titleFont: null, fonts: [], theme: {}, vertical: false, duration: 6 }),
  elastic('organic-light-leak-overlay', 'overlay', 'Vazamento de luz', 'Luz quente de filme atravessa o quadro. Boa para lembrança e passagem.', ['luz', 'filme', 'quente', 'nostalgia'], { extra: { renderHeight: 540, maxDuration: 10 }, kind: 'blocks', titleFont: null, fonts: [], theme: {}, vertical: false }),
  elastic('editorial-flash-overlay', 'overlay', 'Flash de câmera', 'Clarão suave para acompanhar um corte. O clarão acontece a 58% da duração: alinhe esse ponto com o corte.', ['flash', 'corte', 'luz'], { kind: 'blocks', titleFont: null, fonts: [], theme: {}, vertical: false, duration: 2 }),
  elastic('camcorder-hud', 'overlay', 'Filmadora antiga', 'REC, bateria, data e contador de filmadora.', ['vhs', 'retrô', 'lembrança', 'família'], {
    kind: 'blocks', fonts: ['Space Mono'], titleFont: null, theme: {}, vertical: false, duration: 5,
    params: [text('date', '27 DEZ 1998', 'Data mostrada.', 20), text('time', '18:30', 'Hora mostrada.', 12), color('accentColor', '#f12c2c', 'Cor do ponto de gravação.')],
    patches: [
      { find: 'JAN 01 2000<br />12:00 AM', replace: '{{html:date}}<br />{{html:time}}' },
      { find: '--hf-camcorder-accent: #f12c2c', replace: '--hf-camcorder-accent: {{css:accentColor}}' },
      { find: 'font-family: monospace', replace: 'font-family: "Space Mono", monospace' },
    ],
  }),
  elastic('beat-accent', 'overlay', 'Golpe de batida', 'Clarão e palavra curta pulsam em uma batida.', ['batida', 'refrão', 'impacto', 'ritmo'], {
    upstream: { text: { default: 'GLÓRIA', maxLength: 10 } }, duration: 2,
    patches: [{ find: 'line-height: 0.9;', replace: 'line-height: 1.35;' }],
  }),

  // ——— Transições ———
  {
    id: 'hw-scribble-transition', kind: 'blocks', category: 'transition', name: 'Rabisco', description: 'Rabiscos cobrem o quadro e saem. O quadro fica coberto na metade da duração: troque o plano nesse ponto.', tags: ['rabisco', 'manuscrito', 'divertido'],
    timing: 'elastic', defaultDuration: 2.2, minDuration: 1.6, maxDuration: 4, fonts: [], titleFont: null, role: 'effect_overlay',
    params: [color('accentColor', '#f2c46d', 'Cor do rabisco.')],
    patches: [{ find: 'color: null,', replace: 'color: {{js:accentColor}},' }, { find: 'DUR = 2.2;', replace: 'DUR = {{dur}};' }],
  },
  elastic('curtain-reveal', 'transition', 'Cortina de palco', 'Cortina de veludo abre e mostra a cena embaixo.', ['cortina', 'palco', 'show', 'abertura'], {
    titleFont: null, fonts: [], theme: {}, duration: 2.4, hide: ['spotlight'], upstream: { pelmet: { default: 'off' } },
    patches: [
      { find: 'background: #060607;', replace: 'background: transparent;' },
      { find: 'background: radial-gradient(60% 60% at 50% 42%, #2a2a2e 0%, #0c0c0d 78%);', replace: 'display: none;' },
      { find: 'var spotlightOn = vars.spotlight !== "off";', replace: 'var spotlightOn = false;' },
    ],
  }),

  // ——— Fundos ———
  elastic('aurora-drift', 'background', 'Aurora', 'Três campos de luz suaves flutuam sobre fundo escuro.', ['aurora', 'calmo', 'adoração', 'letra'], { titleFont: null, fonts: [], theme: { accentColor: '#7fb2ff' }, duration: 8, extra: { renderHeight: 540 } }),
  elastic('grain-field', 'background', 'Campo de grãos', 'Pontos finos à deriva sobre um degradê discreto.', ['textura', 'discreto', 'grão'], { titleFont: null, fonts: [], theme: { accentColor: '#f2c46d' }, duration: 8, extra: { maxDuration: 10 } }),
  elastic('beat-pulse-background', 'background', 'Fundo que pulsa', 'O brilho pulsa nos segundos informados em `beats`.', ['batida', 'ritmo', 'refrão', 'pulsação'], { titleFont: null, fonts: [], theme: { accentColor: '#f2784b' }, extra: { renderHeight: 540 }, upstream: { beats: { maxLength: 400 } } }),
  elastic('halftone-field', 'background', 'Retícula de luz', 'Pontos de retícula que crescem com um campo de luz em movimento.', ['retícula', 'pop', 'colorido'], { kind: 'blocks', titleFont: null, fonts: [], theme: {}, vertical: false, duration: 8, upstream: { palette1: { default: '#f2784b' }, palette2: { default: '#f2c46d' }, palette3: { default: '#7a2e3a' } }, hide: ['gamma', 'paletteBias', 'quantize'] }),
  elastic('vfx-anamorphic-flare', 'background', 'Brilho anamórfico', 'Pontos de luz com riscos horizontais de lente de cinema.', ['cinema', 'lente', 'luz', 'noite', 'show'], { kind: 'blocks', titleFont: null, fonts: [], theme: {}, vertical: false, duration: 8, hide: ['threshold', 'bloomRadius'] }),
  {
    id: 'mk-background', kind: 'blocks', category: 'background', name: 'Degradê macio', description: 'Duas manchas de cor passeiam sobre fundo escuro.', tags: ['degradê', 'suave', 'letra'],
    timing: 'elastic', defaultDuration: 8, minDuration: 3, renderHeight: 540, fonts: ['Inter'], titleFont: null,
    params: [color('color1', '#7a4a1e', 'Cor da primeira mancha.'), color('color2', '#3a2233', 'Cor da segunda mancha.')],
    patches: [
      { find: 'scheme: "light",', replace: 'scheme: "dark",' },
      { find: '--mk-blob-1-dark: #7d5cff', replace: '--mk-blob-1-dark: {{css:color1}}' },
      { find: '--mk-blob-2-dark: #2d1b69', replace: '--mk-blob-2-dark: {{css:color2}}' },
      { find: 'demo: true,', replace: 'demo: false,' },
      { find: 'x: 240,\n            y: 140,\n            width: 1440,\n            height: 800,\n            roundness: 40,', replace: 'x: 0, y: 0, width: 1920, height: 1080, roundness: 0,' },
      { find: 'DUR = 10;', replace: 'DUR = {{dur}};' },
    ],
  },
]
