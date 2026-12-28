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

/** Letra cantada: exemplo de formato; a IA informa a letra real do trecho. */
const SUNG = [
  { text: 'Teu', start: 0.2, end: 0.6 }, { text: 'amor', start: 0.6, end: 1.2, emphasis: true }, { text: 'me', start: 1.2, end: 1.45 },
  { text: 'encontrou', start: 1.45, end: 2.4 }, { text: 'e', start: 2.7, end: 2.9 }, { text: 'mudou', start: 2.9, end: 3.4 },
  { text: 'minha', start: 3.4, end: 3.8 }, { text: 'história', start: 3.8, end: 4.7, emphasis: true },
]
const WORDS = { id: 'words', type: 'words', default: SUNG, description: 'Letra cantada em ordem: [{ text, start, end, emphasis? }]. text pode ser uma palavra ou a frase inteira da legenda (as palavras são distribuídas no tempo dela). start e end em segundos a partir do início do clipe. emphasis: true destaca o item; um texto destaca só essa palavra. Obrigatória: o padrão é só exemplo.' }
const BY_INDEX = 'new Set({{js:words}}.map(function (w, i) { return w.emphasis ? i : -1; }))'
const BY_TEXT = 'new Set({{js:words}}.filter(function (w) { return w.emphasis; }).map(function (w) { return w.text.toLowerCase().replace(/[^\\p{L}]/gu, ""); }))'
const lyrics = (id, name, description, tags, font, opts = {}) => ({
  id, kind: 'components', category: 'lyrics', name, description, tags,
  timing: 'elastic', defaultDuration: 5.5, minDuration: 1, maxDuration: 20, fonts: [font], titleFont: font,
  params: [WORDS, ...(opts.colors ?? []).map(([key, hex, text]) => color(key, hex, text))],
  patches: [
    { find: opts.transcript ? /var TRANSCRIPT = \[[\s\S]*?\n\s*\];/ : /var WORDS = \[[\s\S]*?\n\s*\];/, replace: `var ${opts.transcript ? 'TRANSCRIPT' : 'WORDS'} = {{js:words}};` },
    ...(opts.keywords === 'index' ? [{ find: /new Set\(\[8, 12, 15, 24, 27\]\)/, replace: BY_INDEX }] : []),
    ...(opts.keywords === 'text' ? [{ find: /new Set\(\["hyperframes"[^\]]*\]\)/, replace: BY_TEXT }] : []),
    ...(opts.duration ? [{ find: 'var DURATION = 8;', replace: 'var DURATION = {{dur}};' }] : []),
    ...(opts.colors ?? []).map(([key, , , find]) => ({ find, replace: `{{css:${key}}}`, all: true })),
    ...(opts.patches ?? []),
  ],
  ...(opts.css ? { css: opts.css } : {}),
})

/** Efeito de texto distribuído como trecho: a demonstração traz a animação; o fundo dela sai. */
const snippet = (id, name, description, tags, opts) => ({
  id, kind: 'components', fromDemo: true, category: 'title', name, description, tags,
  timing: 'hold', native: opts.native, inEnd: opts.inEnd, outLen: 0.4, fadeOut: 0.4, defaultDuration: opts.duration ?? 4,
  fonts: opts.fonts ?? ['Inter'], titleFont: opts.titleFont ?? 'Inter',
  params: opts.params ?? [], upstream: opts.upstream ?? {}, hide: opts.hide ?? [], theme: opts.theme ?? {}, patches: opts.patches ?? [], fit: opts.fit ?? [],
  css: `body,#demo{background:transparent !important}#demo{color:{{css:textColor}}}${opts.css ?? ''}`,
})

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

  // ——— Letra cantada ———
  lyrics('caption-highlight', 'Letra com realce', 'Cada palavra cantada ganha um fundo colorido no tempo da voz.', ['letra', 'karaokê', 'realce', 'forte'], 'Montserrat', { colors: [['accentColor', '#ff1745', 'Cor do realce.', '#ff1745'], ['accentColor2', '#df1238', 'Fim do degradê do realce.', '#df1238']] }),
  lyrics('caption-clip-wipe', 'Letra que se abre', 'Cada palavra é revelada da esquerda para a direita.', ['letra', 'limpo', 'suave'], 'Poppins', { css: '.wp-word{line-height:1.35 !important}', keywords: 'index', colors: [['textColor', '#ffffff', 'Cor do texto.', '#ffffff'], ['accentColor', '#ffd700', 'Cor das palavras em destaque.', '#FFD700']] }),
  lyrics('caption-glitch-rgb', 'Letra com interferência', 'Letra com separação de cores e linhas de monitor antigo.', ['letra', 'glitch', 'rock', 'energia'], 'Space Grotesk', { transcript: true, css: '.gl-overlay,.gl-scanlines{background:none !important}' }),
  lyrics('caption-gradient-fill', 'Letra em degradê', 'Palavras preenchidas por degradê vibrante, com entrada elástica.', ['letra', 'colorido', 'alegre'], 'Montserrat'),
  lyrics('caption-kinetic-slam', 'Uma palavra por vez', 'Palavra gigante ocupa a tela, uma de cada vez, com entradas alternadas.', ['letra', 'refrão', 'impacto', 'grande'], 'Anton', { keywords: 'index', colors: [['textColor', '#ffffff', 'Cor do texto.', '#ffffff'], ['accentColor', '#ffd700', 'Cor das palavras em destaque.', '#FFD700']] }),
  lyrics('caption-matrix-decode', 'Letra decodificada', 'Caracteres embaralham antes de formar cada palavra.', ['letra', 'tecnológico', 'mistério'], 'Space Grotesk', { colors: [['textColor', '#00ff41', 'Cor do texto.', '#00ff41']] }),
  lyrics('caption-neon-glow', 'Letra néon', 'Brilho de néon acende na palavra cantada.', ['letra', 'neon', 'noite', 'brilho'], 'Outfit', { keywords: 'index', colors: [['accentColor', '#ff0099', 'Néon das palavras em destaque.', '#FF0099'], ['glowColor', '#00fff0', 'Néon das demais palavras.', '#00FFF0']] }),
  lyrics('caption-particle-burst', 'Letra com faíscas', 'Palavras em destaque soltam uma explosão de partículas.', ['letra', 'festa', 'refrão', 'partículas'], 'Outfit', { keywords: 'index' }),
  lyrics('caption-pill-karaoke', 'Karaokê em pílula', 'Barra clara com a frase; a palavra cantada escurece.', ['letra', 'karaokê', 'legível'], 'Poppins', { transcript: true, duration: true, colors: [['activeColor', '#1c1e1d', 'Cor da palavra cantada.', '#1C1E1D'], ['pillColor', '#e7e5e7', 'Cor da barra.', '#e7e5e7']] }),
  lyrics('caption-texture', 'Letra em madeira', 'Letra grande com textura de madeira passando por dentro.', ['letra', 'madeira', 'country', 'rústico', 'textura'], 'Anton', {
    css: '#lv-container *{line-height:1.35 !important}', keywords: 'index', colors: [['textColor', '#ffd0a0', 'Cor do texto.', '#ffd0a0'], ['accentColor', '#ffaa44', 'Cor das palavras em destaque.', '#FFAA44']],
    patches: [{ find: '"compositions/components/" + TEXTURE + ".png"', replace: '{{asset:wood-066.png}}' }],
  }),
  lyrics('caption-weight-shift', 'Letra que engrossa', 'A palavra cantada passa de fina a pesada.', ['letra', 'elegante', 'suave'], 'Montserrat', { transcript: true, duration: true }),

  // ——— Mais títulos ———
  elastic('caret-swap', 'title', 'Troca com cursor', 'Um cursor colorido apaga uma frase e escreve outra no lugar.', ['pergunta', 'resposta', 'virada'], {
    titleFont: 'Inter', theme: {}, vertical: true, duration: 4.5, extra: { fadeOut: 0.4 },
    upstream: { from_text: { default: 'Eu andava sozinho', maxLength: 40 }, to_text: { default: 'Até te encontrar', maxLength: 40 }, font_size: { default: 120 }, color: { default: '#ffffff' }, caret_color: { default: '#f2c46d' }, caret_color_end: { default: '#f2784b' }, font_weight: { default: '700' } },
    patches: [{ find: '"Caret Swap Geist", system-ui', replace: 'Inter, system-ui' }, { find: /@font-face \{\s*font-family: "Caret Swap Geist";[\s\S]*?\}/, replace: '' }],
  }),
  elastic('kinetic-type-swap', 'title', 'Palavra que gira', 'Frase fixa com uma palavra que troca por outras, separadas por vírgula.', ['frase', 'dinâmico', 'lista'], {
    upstream: { prefix: { default: 'Deus é', maxLength: 24 }, options: { default: 'amor,graça,fiel', maxLength: 80 }, suffix: { maxLength: 24 }, exit: { default: 'fade' } },
  }),
  elastic('line-swap', 'title', 'Um verso dá lugar ao outro', 'O primeiro verso sai por cima e o segundo entra com uma palavra sublinhada.', ['verso', 'letra', 'contraste'], {
    upstream: { line_a: { default: 'Eu estava perdido', maxLength: 44 }, line_b: { default: 'Tua mão me encontrou', maxLength: 44 }, underline_word: { default: 'mão', maxLength: 24 }, swap_at: { max: 12 }, exit: { default: 'fade' } }, duration: 4,
  }),
  elastic('logo-brand-close', 'title', 'Encerramento com nome', 'Nome grande monta letra por letra, com frase e endereço embaixo.', ['encerramento', 'canal', 'créditos', 'assinatura'], {
    fonts: ['Inter', 'JetBrains Mono'],
    upstream: { wordmark: { default: 'NOME DO CANTOR', maxLength: 18 }, tagline: { default: 'Inscreva-se no canal', maxLength: 48 }, url: { default: '@canal', maxLength: 40 }, exit: { default: 'fade' } }, duration: 5,
  }),
  elastic('particle-text-dissolve', 'title', 'Texto de partículas', 'Partículas se juntam e formam o texto, ou o texto se desfaz nelas.', ['partículas', 'poeira', 'mágico', 'abertura'], {
    upstream: { text: { default: 'Esperança', maxLength: 16 }, direction: { default: 'in' }, exit: { default: 'fade' } },
  }),
  elastic('push-in', 'title', 'Aproximação lenta', 'O título ganha foco enquanto a câmera se aproxima devagar.', ['calmo', 'cinema', 'emoção'], { upstream: { text: { default: TITLE, maxLength: 24 } }, extra: { css: '#root,#root *,.pi-camera::after{background:none !important}' } }),
  elastic('scan-band', 'title', 'Faixa de distorção', 'Uma faixa diagonal cruza o texto e o separa em cores por um instante.', ['glitch', 'rock', 'corte'], {
    fonts: ['Inter'], upstream: { wordmark: { default: 'ELE VIVE', maxLength: 10 } }, duration: 3.5,
  }),
  elastic('text-match-cut', 'title', 'Corte entre frases', 'Uma frase vira outra no meio do movimento de câmera.', ['corte', 'movimento', 'dinâmico'], {
    theme: {}, upstream: { text_a: { default: 'Quando tudo falhou', maxLength: 24 }, text_b: { default: 'Deus permaneceu', maxLength: 24 }, background: { default: 'transparent' } }, hide: ['background'], duration: 3.5,
  }),
  elastic('text-shimmer', 'title', 'Brilho no texto', 'Um reflexo dourado passa uma vez por dentro das letras.', ['brilho', 'elegante', 'luxo', 'dourado'], {
    theme: { textColor: '#dcae5a', accentColor: '#fff3d6' }, upstream: { text: { default: TITLE, maxLength: 24 } }, duration: 4,
    patches: [{ find: 'var(--fg, white) 50%', replace: '#ffffff 50%' }], extra: { fadeOut: 0.4 },
  }),
  elastic('spring-pop', 'title', 'Selo que salta', 'Selo pequeno salta na tela e assenta. Bom para "NOVO" ou "AO VIVO".', ['selo', 'aviso', 'curto'], { upstream: { text: { default: 'NOVA MÚSICA', maxLength: 16 } }, hide: ['overshoot', 'fromScale'], duration: 3, extra: { fadeOut: 0.35 } }),
  elastic('count-up', 'title', 'Contador', 'Número sobe até o valor final. Use só com números reais.', ['número', 'marca', 'comemoração'], {
    upstream: { end: { default: 100000 }, suffix: { default: '', maxLength: 14 }, prefix: { maxLength: 8 }, exit: { default: 'fade' } }, duration: 4,
    // O caractere invisível impede o GSAP de ler "100.000" como o número 100.
    patches: [{ find: 'toLocaleString("en-US")', replace: 'toLocaleString("pt-BR") + "\\u200b"' }],
  }),
  {
    id: 'morph-text', kind: 'components', category: 'title', name: 'Palavras que se fundem', description: 'Uma palavra derrete e vira a próxima.', tags: ['líquido', 'transformação', 'palavras'],
    timing: 'elastic', defaultDuration: 7.5, minDuration: 5, maxDuration: 15, fadeOut: 0.4, fonts: ['Inter'], titleFont: 'Inter',
    params: [text('word1', 'Fé', 'Primeira palavra.', 18), text('word2', 'Esperança', 'Segunda palavra.', 18), text('word3', 'Amor', 'Terceira palavra.', 18)], theme: { textColor: '#ffffff' }, upstream: {}, hide: [],
    patches: [{ find: /<li data-font[\s\S]*<\/li>/, replace: '<li>{{html:word1}}</li><li>{{html:word2}}</li><li>{{html:word3}}</li>' }],
  },
  {
    id: 'mk-callout-highlight', kind: 'blocks', category: 'title', name: 'Frase que acende', description: 'Frase apagada acende palavra por palavra, em ritmo constante.', tags: ['verso', 'letra', 'leitura', 'calmo'],
    timing: 'elastic', defaultDuration: 6, minDuration: 3, fonts: ['Inter'], titleFont: 'Inter', params: [text('text', 'Ainda que eu ande pelo vale, não temerei mal algum', 'Frase.', 110)],
    patches: [
      { find: 'scheme: "light",', replace: 'scheme: "dark",' }, { find: 'text: "Functionality was our goal from the very beginning"', replace: 'text: {{js:text}}' },
      { find: 'fontSize: 60', replace: 'fontSize: 88' }, { find: 'maxWidth: 700', replace: 'maxWidth: 1400' }, { find: 'x: 1030', replace: 'x: null' }, { find: 'align: "left"', replace: 'align: "center"' },
      { find: 'sweep: { start: 1.2, end: 6.2 }', replace: 'sweep: { start: 0.6, end: {{dur}} - 1.2 }' }, { find: 'DUR = 8;', replace: 'DUR = {{dur}};' },
    ],
  },
  {
    id: 'hw-path-text', kind: 'blocks', category: 'title', name: 'Escrita na curva', description: 'Frase manuscrita aparece ao longo de uma linha ondulada.', tags: ['manuscrito', 'poético', 'estrada', 'viagem'],
    timing: 'elastic', defaultDuration: 6, minDuration: 4, fonts: ['Caveat'], titleFont: 'Caveat', params: [text('text', 'por onde eu for, Tu estás comigo', 'Frase curta.', 42)],
    patches: [
      { find: 'text: "come on this wild journey with me..."', replace: 'text: {{js:text}}' }, { find: 'fontSize: 92', replace: 'fontSize: 104' }, { find: 'DUR = 6;', replace: 'DUR = {{dur}};' },
      { find: /@font-face \{\s*font-family: "Caveat";[\s\S]*?\}/, replace: '' },
    ],
  },
  {
    id: 'hw-text-cloud', kind: 'blocks', category: 'title', name: 'Balão desenhado', description: 'Balão de fala desenhado à mão, com texto digitado.', tags: ['balão', 'divertido', 'manuscrito'],
    timing: 'elastic', defaultDuration: 5, minDuration: 3.5, fonts: ['Caveat'], titleFont: 'Caveat', params: [text('text', 'essa é pra você!', 'Fala curta.', 40)],
    patches: [
      { find: 'text: "what are you looking at?"', replace: 'text: {{js:text}}' }, { find: 'DUR = 6;', replace: 'DUR = {{dur}};' }, { find: /@font-face \{\s*font-family: "Caveat";[\s\S]*?\}/, replace: '' },
    ],
  },
  {
    id: 'yt-logo-intro', kind: 'blocks', category: 'title', name: 'Vinheta com selo', description: 'Selo com iniciais, frase curta e título em cartela.', tags: ['vinheta', 'canal', 'abertura', 'cartela'],
    timing: 'elastic', defaultDuration: 5, minDuration: 4, fonts: ['Inter'], titleFont: 'Inter', role: 'full_frame',
    params: [text('initials', 'NC', 'Iniciais do selo.', 3), text('kicker', 'NOVA MÚSICA', 'Frase curta.', 22), text('title', TITLE, 'Título.', 24)],
    patches: [
      { find: 'scheme: "light",', replace: 'scheme: "dark",' }, { find: 'logoText: "YT"', replace: 'logoText: {{js:initials}}' }, { find: 'kicker: "LET\'S DIVE IN"', replace: 'kicker: {{js:kicker}}' }, { find: 'title: "yt-logo-intro"', replace: 'title: {{js:title}}' }, { find: 'DUR = 6;', replace: 'DUR = {{dur}};' }, { find: 'arrow: { enabled: true }', replace: 'arrow: { enabled: false }' },
    ],
  },
  snippet('tracking-in', 'Letras que se aproximam', 'Título e linha de apoio entram com as letras afastadas e se juntam.', ['cinema', 'elegante', 'abertura', 'drama'], {
    native: 4, inEnd: 1.6, params: [text('kicker', 'Nome do Cantor', 'Linha de apoio.', 40), text('text', TITLE, 'Título.', 28), TEXT_COLOR], hide: ['tone'], fit: [{ selector: '.headline', maxWidth: 1250 }],
    patches: [{ find: 'Editorial motion', replace: '{{html:kicker}}' }, { find: 'TRACKING IN', replace: '{{html:text}}' }], css: '.panel{width:1700px;zoom:1.25}.label{color:inherit}.headline{white-space:nowrap}',
  }),
  snippet('typewriter', 'Máquina de escrever', 'O texto é digitado com cursor piscando.', ['digitado', 'carta', 'história'], {
    native: 5, inEnd: 1.8, duration: 4.5, fonts: ['Space Mono'], titleFont: 'Space Mono', params: [TEXT_COLOR], upstream: { text: { default: 'Esta é a minha história', maxLength: 34 }, tone: { default: 'accent' } }, hide: ['tone'],
    css: ':root{--brand:{{css:textColor}}}.hf-catalog-typewriter{font-family:"Space Mono",monospace !important}.hf-catalog-typewriter i{background:{{css:textColor}} !important}',
  }),
  snippet('line-by-line-slide', 'Três versos', 'Três linhas entram uma após a outra.', ['verso', 'estrofe', 'letra'], {
    native: 5, inEnd: 1.2, duration: 5, params: [text('line1', 'Ele me chamou', 'Linha 1.', 24), text('line2', 'Ele me curou', 'Linha 2.', 24), text('line3', 'Ele me amou', 'Linha 3.', 24), TEXT_COLOR], upstream: { tone: { default: 'accent' } }, hide: ['tone', 'size', 'density'],
    patches: [{ find: 'Design faster', replace: '{{html:line1}}' }, { find: 'Render cleaner', replace: '{{html:line2}}' }, { find: 'Ship louder', replace: '{{html:line3}}' }], css: ':root{--brand:{{css:textColor}}}.hf-catalog-line-by-line-slide{line-height:1.2 !important;overflow:visible !important}',
  }),
  snippet('rgb-glitch-text', 'Falha de cor', 'Palavra treme com separação de vermelho e azul.', ['glitch', 'rock', 'impacto'], {
    native: 5, inEnd: 1.1, duration: 2.5, params: [TEXT_COLOR], upstream: { text: { default: 'ELE VIVE', maxLength: 14 }, tone: { default: 'accent' } }, hide: ['tone'],
    css: ':root{--brand:{{css:textColor}}}.demo-frame{zoom:1 !important}.demo-label{display:none}.hf-catalog-rgb-glitch-text{width:1800px !important;height:300px !important;font-size:240px !important;line-height:1.2 !important;text-align:center}.hf-catalog-rgb-glitch-text strong{color:{{css:textColor}} !important}',
  }),
  snippet('focus-blur-resolve', 'Foco que chega', 'Duas palavras saem do desfoque e ficam nítidas.', ['foco', 'suave', 'emoção'], {
    native: 5, inEnd: 1.2, params: [text('word1', 'Santo', 'Primeira parte.', 10), text('word2', 'Espírito', 'Segunda parte.', 10), TEXT_COLOR], upstream: { tone: { default: 'accent' }, size: { default: 'standard' } }, hide: ['tone', 'size'],
    patches: [{ find: '<span>Crystal</span><span>clear</span>', replace: '<span>{{html:word1}}</span><span>{{html:word2}}</span>' }], css: ':root{--brand:{{css:textColor}}}.hf-catalog-focus-blur-resolve{line-height:1.2 !important}',
  }),
  snippet('bottom-up-letters', 'Letras que saltam', 'As letras sobem uma a uma com um pequeno salto.', ['alegre', 'letras', 'leve'], {
    native: 4, inEnd: 1.8, params: [text('text', 'Alegria no Senhor', 'Título.', 20), TEXT_COLOR], hide: ['unit'], fit: [{ selector: '.hf-bottom-up-letters', maxWidth: 1650 }],
    patches: [{ find: 'Build with motion', replace: '{{html:text}}' }], css: '.hf-bottom-up-letters{white-space:nowrap}',
  }),
  snippet('perspective-marquee', 'Faixa de palavras', 'Etiquetas com palavras correm em perspectiva.', ['faixa', 'movimento', 'palavras'], {
    native: 5, inEnd: 4.4, duration: 5, theme: { accentColor: '#f2c46d' }, upstream: { words: { default: 'FÉ, ESPERANÇA, AMOR, GRAÇA', maxLength: 90 }, tone: { default: 'accent' } }, hide: ['tone'], params: [], css: '.hf-catalog-perspective-marquee span{color:#16120e !important}',
  }),
  snippet('pendulum-swing', 'Placa pendurada', 'Placa balança como letreiro de madeira e para.', ['placa', 'country', 'rústico', 'letreiro'], {
    native: 5, inEnd: 3.6, duration: 5, theme: { accentColor: '#c98a4b' }, params: [text('text', 'BEM-VINDO', 'Texto da placa.', 14)], upstream: { tone: { default: 'accent' } }, hide: ['tone'],
    patches: [{ find: 'Hanging&nbsp;Sign', replace: '{{html:text}}' }], css: '.swing-label{display:none}.demo-frame{transform:scale(2.8) !important}.hf-catalog-pendulum-swing__body{white-space:nowrap}',
  }),

  // ——— Mais sobreposições ———
  {
    id: 'hw-frame', kind: 'blocks', category: 'overlay', name: 'Moldura à mão', description: 'Moldura desenhada com legenda manuscrita; a cena aparece no centro.', tags: ['moldura', 'manuscrito', 'família', 'lembrança'],
    timing: 'elastic', defaultDuration: 6, minDuration: 3.5, fonts: ['Caveat'], titleFont: 'Caveat', params: [text('caption', 'nossa história', 'Legenda.', 30)],
    patches: [
      { find: 'caption: "our trip!"', replace: 'caption: {{js:caption}}' }, { find: 'slot: { x: 480, y: 180, w: 960, h: 620 }', replace: 'slot: { x: 260, y: 90, w: 1400, h: 780 }' }, { find: 'DUR = 8;', replace: 'DUR = {{dur}};' },
      { find: /@font-face \{\s*font-family: "Caveat";[\s\S]*?\}/, replace: '' },
    ],
    css: '#hw-fr-root{background:transparent !important}#hw-fr-media{visibility:hidden !important}',
  },

  // ——— Mais transições ———
  elastic('paper-collage-reveal', 'transition', 'Papéis rasgados', 'Recortes de papel cobrem o quadro e voam, revelando a cena.', ['papel', 'colagem', 'abertura'], {
    titleFont: null, fonts: [], theme: {}, duration: 2.6,
    extra: { css: '.pcr-content-default{display:none !important}#root,.pcr-content{background:transparent !important}' },
  }),
  {
    id: 'mk-clone-wall-transition', kind: 'blocks', category: 'transition', name: 'Parede de palavras', description: 'Uma parede com a palavra repetida cobre o quadro, inverte as cores e some. O quadro fica coberto do início até cerca de 1,9 s: troque o plano antes disso.', tags: ['palavra', 'impacto', 'refrão'],
    timing: 'hold', native: 2.4, inEnd: 1.8, outLen: 0.55, defaultDuration: 2.4, maxDuration: 4, fonts: ['Inter'], titleFont: 'Inter',
    params: [text('word', 'Aleluia', 'Palavra repetida.', 14)],
    patches: [{ find: 'word: "HyperFrames"', replace: 'word: {{js:word}}' }, { find: 'enabled: true, // outgoing-frame', replace: 'enabled: false, // outgoing-frame' }],
  },

  // ——— Mais fundos ———
  {
    id: 'yt-lcd-background', kind: 'blocks', category: 'background', name: 'Tela antiga com título', description: 'Cartela com linhas de monitor, grão e título com franja de cor.', tags: ['retrô', 'monitor', 'cartela', 'abertura'],
    timing: 'elastic', defaultDuration: 6, minDuration: 4, fonts: ['Inter'], titleFont: 'Inter', params: [text('title', TITLE, 'Título.', 24), text('subtitle', 'nome do cantor', 'Linha de apoio.', 40)],
    patches: [
      { find: 'scheme: "light",', replace: 'scheme: "dark",' }, { find: 'title: "yt-lcd"', replace: 'title: {{js:title}}' }, { find: 'subtitle: "background 01"', replace: 'subtitle: {{js:subtitle}}' },
      { find: 'fontSize: 230', replace: 'fontSize: Math.min(230, 2900 / Math.max(1, {{js:title}}.length))' }, { find: 'DUR = 10;', replace: 'DUR = {{dur}};' },
    ],
  },
]
