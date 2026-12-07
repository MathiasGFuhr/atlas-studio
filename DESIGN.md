---
name: Atlas Studio
description: Partitura. O tempo da música é o layout; a interface é neutra e só a canção tem cor.
colors:
  night: "#0a0a0a"
  cinema-stage: "#0a0a0a"
  bg: "#262626"
  sidebar: "#1d1d1d"
  topbar: "#262626"
  surface: "#2e2e2e"
  card: "#2e2e2e"
  elevated: "#383838"
  card-2: "#383838"
  input: "#1d1d1d"
  hover: "#424242"
  overlay: "#0a0a0a"
  accent: "#f4f4f4"
  accent-hover: "#ffffff"
  accent-pressed: "#cfcfcf"
  accent-subtle: "#454545"
  accent-dark: "#454545"
  on-accent: "#141414"
  info: "#d9d9d9"
  info-subtle: "#3d3d3d"
  warning: "#ffb547"
  warning-subtle: "#43351d"
  caution: "#ffb547"
  caution-subtle: "#43351d"
  danger: "#ff8278"
  danger-subtle: "#4a2825"
  success: "#e2e2e2"
  gold: "#c6c6c6"
  gold-hi: "#ffffff"
  gold-subtle: "#363636"
  ivory: "#fafafa"
  trecho-intro: "#b4c1c8"
  trecho-fala: "#d3c5b4"
  trecho-verso: "#e6c14f"
  trecho-pre: "#efa255"
  trecho-refrao: "#ee6f47"
  trecho-ponte: "#8ab1e3"
  trecho-solo: "#93c285"
  trecho-final: "#a7a3c9"
  folha: "#dcdcdc"
  folha-2: "#cbcbcb"
  folha-linha: "#a8a8a8"
  tinta: "#141414"
  tinta-2: "#474747"
  tinta-alerta: "#a3170c"
  track-video: "#8ab1e3"
  track-video-surface: "#35404d"
  track-audio: "#93c285"
  track-audio-surface: "#343f31"
  track-text: "#e6c14f"
  track-text-surface: "#453d22"
  track-fx: "#efa255"
  track-fx-surface: "#473522"
  text: "#f2f2f2"
  muted: "#bcbcbc"
  muted-2: "#a3a3a3"
  disabled: "#747474"
  border-soft: "#393939"
  border: "#484848"
  border-strong: "#6c6c6c"
  border-accent: "#f4f4f4"
typography:
  display-lg:
    fontFamily: "'Archivo', 'Segoe UI', system-ui, sans-serif"
    fontSize: "3.25rem"
    fontWeight: 620
    lineHeight: 1.07
    letterSpacing: "-0.02em"
  display:
    fontFamily: "'Archivo', 'Segoe UI', system-ui, sans-serif"
    fontSize: "2.5rem"
    fontWeight: 620
    lineHeight: 1.08
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "'Archivo', 'Segoe UI', system-ui, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 620
    lineHeight: 1.12
    letterSpacing: "-0.02em"
  verse:
    fontFamily: "'Archivo', 'Segoe UI', system-ui, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 500
    lineHeight: 1.3
    letterSpacing: "-0.01em"
  title:
    fontFamily: "'Archivo', 'Segoe UI', system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.36
    letterSpacing: "0em"
  body-lg:
    fontFamily: "'Archivo', 'Segoe UI', system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 500
    lineHeight: 1.5
    letterSpacing: "0em"
  body:
    fontFamily: "'Archivo', 'Segoe UI', system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.64
    letterSpacing: "0em"
  body-sm:
    fontFamily: "'Archivo', 'Segoe UI', system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.54
    letterSpacing: "0em"
  caption:
    fontFamily: "'Archivo', 'Segoe UI', system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.42
    letterSpacing: "0em"
rounded:
  sm: "2px"
  md: "2px"
  lg: "3px"
  xl: "3px"
  2xl: "4px"
---

# Partitura: o sistema visual do Atlas Studio

Substitui a linguagem Atlas Noir nas telas de trabalho. A abertura cinematográfica "A Primeira Nota"
(`components/cinematic/*`) e as telas de boas-vindas continuam com a identidade própria delas.

## A ideia

Um videoclipe é uma música que virou imagem. O Atlas mostra isso literalmente: trecho, som, letra e cena
alinhados no mesmo eixo de tempo, como no diagrama de montagem que Eisenstein desenhou para *Alexander Nevsky*
e nas folhas de compasso dos estúdios de animação.

## Cinco regras

1. **O tempo da música é o layout.** Se a informação acontece num momento da canção, ela aparece na posição
   desse momento. Grade de cartões é a segunda opção, para quando não há tempo envolvido.
2. **A interface não tem cor; a canção tem.** Superfícies são cinza neutro (R=G=B), porque interface tingida altera
   o julgamento de cor do frame. Os únicos pigmentos são os trechos (`trecho-*`), sempre com texto `tinta`.
   Âmbar e vermelho existem só para o que exige alguém. Concluído não tem cor.
3. **Um tipo, três larguras.** Archivo: larga em títulos (`font-display`), normal no corpo, condensada em rótulos
   de trecho e códigos de cena (`font-estreita`). Sem segunda família e sem rótulo em caixa alta espaçada.
4. **Filete, não caixa.** Seções se separam por linha e espaço. Fundo próprio só em campo de entrada, item
   selecionado, menu e janela. Cantos de 2 a 4 px. Só o que flutua tem sombra.
5. **O filme ganha cor conforme fica pronto.** Planejada é contorno. Com frame, é imagem pálida sem cor. Gerando,
   a cor avança até a porcentagem real do job. Em vídeo aprovado, é cor plena. Reprovada tem contorno vermelho e ícone.

## Peças

- **Folha** (`StudioScoreSheet`): superfície clara (`folha`) sobre a bancada grafite. É o objeto mais claro da tela e só
  existe um por tela. Passar o ponteiro folheia o filme; clicar posiciona; setas, Home e End andam entre as cenas.
- **Faixa de módulos**: os oito módulos na ordem da produção. O trilho embaixo de cada um mostra quanto já andou, e o
  módulo aberto vira papel. Elementos fixos se apoiam em `--studio-header-h`, a altura medida do cabeçalho.
- **Folha compacta** (`StudioScoreSheet compact`): a mesma folha sem Som e Letra, usada como navegação no Storyboard.
  Um filtro não esconde cenas nela; as que ficam de fora recuam, para o filme continuar inteiro (`matchIds`).
- **Prancha por trecho**: as imagens do Storyboard em grupos com o nome e o tempo do trecho à esquerda. Aqui o frame aparece
  sempre em cor, porque é o lugar de julgar a imagem; a regra 5 vale para a folha e para as filas.
- **Cena aberta** (`StudioSceneStage`): ocupa a tela no lugar de uma gaveta lateral. Monitor, verso, áudio do trecho, direção,
  prompts e geração. As setas trocam de cena, Esc volta à prancha e o foco retorna ao cartão de origem.
- **Fila no tempo da música** (`LaneStrip`, `SectionRuler`): cada bloco é uma cena na posição em que acontece. Em cor, feita;
  cinza, pronta para entrar; contorno, por fazer; contorno vermelho, para revisar.
- **Etiqueta do trecho** (`SectionTag`): o único pigmento fora da folha e das filas.
- **Trilho** (`ProgressRail`): progresso real em 4 px, o mesmo desenho da faixa de módulos.
- **Aviso** (`AttentionLine`): ícone, frase e a ação que resolve, em uma linha e sem caixa.
- **Vazio**: diz o que falta e leva até lá. Lista o que existe de verdade; nunca "0/1" nem "Concluído" sem itens.
- **Leitura da cena**: imagem sobre preto (`night`), verso em 22 px e dados técnicos em colunas.
- **Tabela tipográfica**: termo em `muted`, valor em `text`, filete entre linhas. Substitui a fileira de cartões de métrica.
- **Ação primária**: papel (`accent`) com tinta. Uma por região.
- **Wordmark**: "Atlas" na largura máxima e "Studio" na mínima, a mesma família nos dois extremos.

## Honestidade dos dados

A forma de onda vem do áudio decodificado. Se o arquivo não abre, a folha diz isso; nunca desenha uma onda inventada.
Progresso usa a porcentagem do job ou da etapa, nunca uma animação que finge avanço.

## Piso

- Texto a partir de 12 px e contraste de pelo menos 4,5:1.
- Estado nunca depende só de cor: há forma, ícone ou palavra junto.
- Foco visível em tudo que recebe teclado.
- Movimento de 150 a 300 ms, sem ricochete, e desligado com `prefers-reduced-motion`.
- Português com acentuação completa; frases curtas, sem jargão quando houver palavra comum.

## Nomes herdados

`gold`, `gold-hi` e `ivory` ainda existem como tokens porque dezenas de telas os usam, mas agora são neutros.
Não use em código novo; eles saem conforme cada módulo do plano mestre for refeito.
