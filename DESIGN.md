---
name: Atlas Studio
description: Luz ambiente. O clipe é o palco, e a luz do frame em cena ilumina a interface.
colors:
  night: "#050404"
  cinema-stage: "#050404"
  bg: "#0f0d0d"
  sidebar: "#0a0808"
  topbar: "#0f0d0d"
  surface: "#191616"
  card: "#191616"
  elevated: "#252020"
  card-2: "#252020"
  input: "#171414"
  hover: "#342c2b"
  overlay: "#050404"
  accent: "#ff5a36"
  accent-hover: "#ff7352"
  accent-pressed: "#e5431f"
  accent-subtle: "#42190f"
  accent-dark: "#42190f"
  on-accent: "#1c0500"
  info: "#8fc0ff"
  info-subtle: "#182a42"
  warning: "#ffc247"
  warning-subtle: "#3d2c0c"
  caution: "#ffc247"
  caution-subtle: "#3d2c0c"
  danger: "#ff7c9c"
  danger-subtle: "#451624"
  success: "#62dca0"
  success-subtle: "#12301f"
  gold: "#ffb199"
  gold-hi: "#ffd9cc"
  gold-subtle: "#2c1712"
  ivory: "#fffaf7"
  trecho-intro: "#8fb9cf"
  trecho-fala: "#dcb58c"
  trecho-verso: "#ffca3a"
  trecho-pre: "#ff9838"
  trecho-refrao: "#ff5a36"
  trecho-ponte: "#62a5ff"
  trecho-solo: "#57d293"
  trecho-final: "#b394ff"
  tinta: "#150b08"
  track-video: "#62a5ff"
  track-video-surface: "#152642"
  track-audio: "#57d293"
  track-audio-surface: "#12301f"
  track-text: "#ffca3a"
  track-text-surface: "#382a08"
  track-fx: "#ff9838"
  track-fx-surface: "#3b220a"
  text: "#faf6f4"
  muted: "#bdb2ad"
  muted-2: "#a0948f"
  disabled: "#776c68"
  border-soft: "#272121"
  border: "#362e2d"
  border-strong: "#574b49"
  border-accent: "#ff5a36"
typography:
  display-lg:
    fontFamily: "'Archivo', 'Segoe UI', system-ui, sans-serif"
    fontSize: "3.25rem"
    fontWeight: 760
    lineHeight: 1.07
    letterSpacing: "-0.03em"
  display:
    fontFamily: "'Archivo', 'Segoe UI', system-ui, sans-serif"
    fontSize: "2.5rem"
    fontWeight: 760
    lineHeight: 1.08
    letterSpacing: "-0.03em"
  headline:
    fontFamily: "'Archivo', 'Segoe UI', system-ui, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 760
    lineHeight: 1.12
    letterSpacing: "-0.03em"
  verse:
    fontFamily: "'Archivo', 'Segoe UI', system-ui, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 600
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
  sm: "6px"
  md: "8px"
  lg: "10px"
  xl: "14px"
  2xl: "18px"
  3xl: "22px"
  pill: "999px"
---

# Luz ambiente: o sistema visual do Atlas Studio

Vale nas telas de trabalho e substitui a versão cinza da Partitura, que ficou bonita, porém institucional. A linha do
tempo da música, criada na Partitura, continua. A abertura "Mergulho" (`components/cinematic/*`), a logo,
o ícone e as boas-vindas usam o mesmo vermelhão; a `Instrument Serif` fica só na abertura e na Sala de Estreia.

## A ideia

Quem usa o Atlas faz clipes para o YouTube. O clipe é o palco da tela, e a luz do frame em cena vaza para a interface,
como a tela de um cinema ilumina a sala. Cada produção pinta o Atlas com as próprias cores.

## Seis regras

1. **O clipe vem primeiro.** Telas de produção abrem com um frame grande, e a informação se organiza em volta dele.
   A imagem é sempre a coisa mais viva da tela.
2. **A luz vem do frame.** O brilho atrás do palco é uma cópia desfocada da imagem (`AmbientLight`), nunca um gradiente
   inventado. A curva de tom limita os claros, para o texto continuar legível sobre qualquer frame.
3. **Uma cor de ação.** Vermelhão (`accent`) em ação primária, progresso e item ativo. Não serve para dizer que deu certo:
   pronto, conectado, ativo e lucro são `success`. Espera é `caution` e erro é `danger`. Ícone de enfeite é neutro.
4. **O tempo da música é o layout.** O que acontece num momento da canção aparece na posição desse momento. Os trechos
   têm pigmento próprio (`trecho-*`), sempre com texto `tinta`.
5. **Superfície macia, sem caixa dentro de caixa.** Painéis usam `card` e cantos de 14 a 22 px, separados por espaço.
   Filete só entre linhas de uma mesma lista.
6. **Um tipo, três larguras.** Archivo larga e pesada em títulos (`font-display`), normal no corpo e condensada em trechos
   e códigos (`font-estreita`). Sem rótulo em caixa alta espaçada.

## Peças

- **Palco** (`ClipStage`, na Visão Geral): frame 16:9, trecho, verso como legenda, tocar e tempo. Segue a agulha da música.
  A prévia é feita de frames com o áudio; não é o vídeo final.
- **Luz ambiente** (`AmbientLight`): primeiro filho do módulo, que precisa de `relative isolate`. Uma por tela.
- **Linha do tempo** (`StudioScoreSheet`): trecho, som, letra e cenas no mesmo eixo. A onda usa a cor do trecho e acende
  até onde já tocou. `compact` é a versão de navegação do Storyboard.
- **Cartão de vídeo** (Central de Clipes): capa, duração e andamento na borda da imagem; título e artista embaixo. A
  produção mexida por último abre a página em destaque.
- **Abertura do Início** (`HomeStage`): o clipe em andamento ocupa o topo, com a ação de continuar.
- **Cena no ar** (Produção de Mídia): o frame e a porcentagem real da cena que está sendo gerada.
- **Cena aberta** (`StudioSceneStage`): monitor, verso, áudio do trecho, direção, prompts e geração. Setas trocam de cena e
  Esc volta às cenas.
- **Filas no tempo da música** (`LaneStrip`): em cor, feita; cinza, pronta para entrar; contorno, por fazer.
- **Filtros** são pílulas; o ativo é claro. **Trilho** (`ProgressRail`) é progresso real em vermelhão.
- **Faixa de módulos**: abas com o trilho de andamento. Elementos fixos se apoiam em `--studio-header-h`.
- **Vazio**: diz o que falta e leva até lá.

## O filme ganha cor conforme fica pronto

Na linha do tempo, planejada é contorno; com frame, é imagem apagada; gerando, a cor avança até a porcentagem do job; em
vídeo aprovado, é cor plena; reprovada tem contorno rosa e ícone. Onde se julga a imagem, o frame aparece sempre em cor.

## Honestidade dos dados

A forma de onda vem do áudio decodificado. Se o arquivo não abre, a tela diz isso. Progresso usa a porcentagem do job ou
da etapa, nunca uma animação que finge avanço.

## Piso

- Texto a partir de 12 px e contraste de pelo menos 4,5:1.
- Estado nunca depende só de cor: há forma, ícone ou palavra junto.
- Foco visível em tudo que recebe teclado.
- Movimento de 150 a 300 ms (700 ms só na troca da luz), sem ricochete, desligado com `prefers-reduced-motion`.
- Português com acentuação completa; frases curtas.

## Nomes herdados

`gold`, `gold-hi` e `ivory` são tons claros do vermelhão, mantidos porque dezenas de telas os usam. Não use em código novo.
