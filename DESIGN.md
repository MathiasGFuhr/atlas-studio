---
name: Atlas Studio
description: Toda música merece um filme — Atlas Noir Cinema Workbench para produção audiovisual e direção musical com IA.
colors:
  accent: "#35bf9b"
  accent-hover: "#42cea9"
  accent-pressed: "#279f80"
  accent-subtle: "#14322a"
  on-accent: "#051612"
  gold: "#d8b46e"
  gold-hi: "#e8c989"
  gold-subtle: "#241e13"
  ivory: "#f6ebd4"
  night: "#06090d"
  cinema-stage: "#06090d"
  bg: "#0b0f14"
  sidebar: "#0e131a"
  topbar: "#0e131a"
  card: "#121922"
  elevated: "#18212c"
  input: "#0d131b"
  hover: "#1f2a37"
  overlay: "#04070a"
  text: "#eef3f7"
  muted: "#9eb0c0"
  muted-2: "#7b8e9f"
  disabled: "#556675"
  border: "#25313f"
  border-soft: "#1c2530"
  border-strong: "#344455"
  info: "#6ba6e5"
  info-subtle: "#15283b"
  warning: "#eb8b4f"
  warning-subtle: "#322116"
  caution: "#eb8b4f"
  caution-subtle: "#322116"
  danger: "#e06c75"
  danger-subtle: "#341c21"
  success: "#3fc49a"
  track-video: "#4b89bf"
  track-video-surface: "#172838"
  track-audio: "#35bf9b"
  track-audio-surface: "#112a24"
  track-text: "#d8b46e"
  track-text-surface: "#292215"
  track-fx: "#eb8b4f"
  track-fx-surface: "#2c1e16"
typography:
  display-lg:
    fontFamily: "'Instrument Serif', 'Times New Roman', Times, serif"
    fontSize: "3.25rem"
    fontWeight: 400
    lineHeight: 1.07
    letterSpacing: "-0.02em"
  display:
    fontFamily: "'Instrument Serif', 'Times New Roman', Times, serif"
    fontSize: "2.5rem"
    fontWeight: 400
    lineHeight: 1.08
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "'Instrument Serif', 'Times New Roman', Times, serif"
    fontSize: "1.75rem"
    fontWeight: 400
    lineHeight: 1.2
    letterSpacing: "-0.015em"
  title:
    fontFamily: "Inter, ui-sans-serif, system-ui, Segoe UI, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.36
    letterSpacing: "-0.015em"
  subtitle:
    fontFamily: "Inter, ui-sans-serif, system-ui, Segoe UI, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: 1.38
    letterSpacing: "-0.01em"
  body-lg:
    fontFamily: "Inter, ui-sans-serif, system-ui, Segoe UI, sans-serif"
    fontSize: "1rem"
    fontWeight: 500
    lineHeight: 1.5
    letterSpacing: "0em"
  body:
    fontFamily: "Inter, ui-sans-serif, system-ui, Segoe UI, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.57
    letterSpacing: "0em"
    fontFeature: "cv02, cv03, cv04, cv11"
  body-sm:
    fontFamily: "Inter, ui-sans-serif, system-ui, Segoe UI, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.54
    letterSpacing: "0em"
  label:
    fontFamily: "Inter, ui-sans-serif, system-ui, Segoe UI, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.33
    letterSpacing: "0.04em"
  mono:
    fontFamily: "ui-monospace, 'Cascadia Code', 'JetBrains Mono', Consolas, monospace"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.33
    letterSpacing: "0em"
rounded:
  nle: "4px"
  chip: "6px"
  control: "8px"
  panel: "12px"
  xl: "16px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "20px"
  xl: "24px"
  2xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
    rounded: "{rounded.control}"
    padding: "8px 16px"
  button-primary-hover:
    backgroundColor: "{colors.accent-hover}"
    textColor: "{colors.on-accent}"
  button-secondary:
    backgroundColor: "{colors.elevated}"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
    padding: "8px 16px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.muted}"
    rounded: "{rounded.control}"
    padding: "8px 16px"
  button-danger:
    backgroundColor: "{colors.danger-subtle}"
    textColor: "{colors.danger}"
    rounded: "{rounded.control}"
    padding: "8px 16px"
  card:
    backgroundColor: "{colors.card}"
    textColor: "{colors.text}"
    rounded: "{rounded.panel}"
    padding: "20px"
  input:
    backgroundColor: "{colors.input}"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
    padding: "0 12px"
    height: "40px"
  status-badge:
    backgroundColor: "{colors.accent-subtle}"
    textColor: "{colors.accent}"
    rounded: "{rounded.chip}"
    padding: "2px 8px"
---

# Design System: Atlas Studio

## Overview

**Creative North Star: "Atlas Noir — Cinema Workbench & Sala de Estreia"**

Atlas Studio une a assinatura cinematográfica de **“A Primeira Nota”** e da **Sala de Estreia** à precisão silenciosa de uma bancada profissional de edição e direção audiovisual (inspirada no rigor de Linear, DaVinci Resolve, Frame.io, Final Cut Pro, Ableton Live, Figma e Premiere Pro, com identidade 100% própria). Em vez de dashboards escuros genéricos carregados de roxo neon, gradientes decorativos e glassmorphism indiscriminado, o Atlas constrói hierarquia através de degraus sólidos de obsidiana e azul-ardósia noturno, uma única ação primária esmeralda por região e acentos de ouro escovado + marfim reservados à voz autoral do estúdio.

A identidade original do Atlas Studio prevalece sempre sobre recomendações genéricas de ferramentas externas. O sistema opera em dois registros coerentes: **Experience** (abertura cinematográfica `cinematic.css`, Sala de Estreia, saudação da Home e cabeçalhos editoriais com `Instrument Serif` + ouro + marfim) e **Operate** (Clipe com IA, Direção Criativa, Bíblia Visual, Referências, Storyboard, Produção de Mídia, Flow, LipSync, Shorts, Editor NLE, Operação e Configurações), onde legibilidade, contraste e produtividade prolongada (8+ horas) lideram.

Fontes normativas atuais: `src/renderer/styles/globals.css`, `src/renderer/components/cinematic/cinematic.css` (área protegida), `src/renderer/components/Button.tsx`, `Card.tsx`, `Input.tsx`, `Select.tsx`, `Textarea.tsx`, `StatusBadge.tsx`, `PageHeader.tsx`, `PageShell.tsx`, `src/renderer/components/atlas/*` e `src/renderer/components/aiStudio/studio/studioDesign.tsx`.

**Key Characteristics:**
- Degraus noturnos sólidos (`#06090d` → `#0b0f14` → `#0e131a` → `#121922` → `#18212c` → `#1f2a37`) sem preto morto nem roxo/neon.
- Calor editorial cirúrgico (`Instrument Serif`, ouro escovado `#d8b46e`, marfim `#f6ebd4`) contrastado com rigor técnico (`Inter` tabular + `JetBrains Mono` + esmeralda funcional `#35bf9b`).
- Superfícies físicas com realce especular superior de `1px` e sombras neutras — sem glow colorido gratuito nem fotos desfocadas sob formulários.
- Respeito estrito a `prefers-reduced-motion: reduce` e pausa em janela oculta (`html[data-atlas-hidden]`).

## Colors

Tons noturnos frios de baixo cansaço visual, esmeralda contido para ação principal, cobre para alertas operacionais e ouro + marfim exclusivamente para a assinatura cinematográfica.

### Primary
- **Atlas Emerald** (`accent` `#35bf9b`, ~8.8:1 sobre `bg`): ação primária única por região, indicador de navegação ativa, `:focus-visible`, playhead e progresso. Estados: `accent-hover` (`#42cea9`), `accent-pressed` (`#279f80`), `accent-subtle` (`#14322a`) e `on-accent` (`#051612`).

### Secondary
- **Brushed Gold & Ivory** (`gold` `#d8b46e`, `gold-hi` `#e8c989`, `gold-subtle` `#241e13`, `ivory` `#f6ebd4`): assinatura cinematográfica, kickers autorais, trilhas de texto e selo `ATLAS STUDIO — DESIGN LAB` — nunca para erros ou alertas operacionais.

### Tertiary & NLE Track Semantics
- **Estados semânticos:** `info` (`#6ba6e5`) / `info-subtle` (`#15283b`), `caution` / `warning` (`#eb8b4f`, cobre quente sem colisão com `gold`) / `caution-subtle` (`#322116`), `danger` (`#e06c75`) / `danger-subtle` (`#341c21`) e `success` (`#3fc49a`).
- **Trilhas NLE (Editor):** Vídeo (`track-video` `#4b89bf` / `#172838`), Áudio (`track-audio` `#35bf9b` / `#112a24`), Texto (`track-text` `#d8b46e` / `#292215`) e Efeitos FX (`track-fx` `#eb8b4f` / `#2c1e16`). Zero clipes roxos ou marrons lamacentos.

### Neutral
- **Superfícies:** `night` / `cinema-stage` (`#06090d`) → `bg` (`#0b0f14`) → `sidebar` / `topbar` (`#0e131a`) → `card` (`#121922`) → `elevated` (`#18212c`) → `hover` (`#1f2a37`), além de `input` (`#0d131b`) e `overlay` (`#04070a`).
- **Texto e bordas:** `text` (`#eef3f7`), `muted` (`#9eb0c0`), `muted-2` (`#7b8e9f`), `disabled` (`#556675`) e filetes de `1px` `border-soft` (`#1c2530`), `border` (`#25313f`), `border-strong` (`#344455`).

### Named Rules
**The Emerald Restraint Rule.** `accent` aponta uma única ação principal ou estado ativo por região — botões secundários em cards repetidos (`Abrir produção`, `Calendário`, `Substituir prancha`) usam `elevated` + borda `1px`.
**The Gold Is Brand, Not Alert Rule.** Ouro escovado (`#d8b46e`) pertence à marca e aos títulos editoriais; atenção/alertas operacionais usam cobre (`caution` `#eb8b4f`).
**The Muted-2 Surface Ceiling Rule.** `muted-2` é reservado para rótulos sobre `bg`/`card`; sobre `elevated` ou `hover`, usar `muted` para manter WCAG AA (≥ 4.5:1).

## Typography

**Display & Editorial Font:** `Instrument Serif` (local OFL em `src/renderer/assets/fonts/instrument-serif/`, fallback `Times New Roman, Times, serif`)
**Body & Interface Font:** `Inter` (local variável 100–900 em `src/renderer/assets/fonts/inter/`, OpenType `"cv02", "cv03", "cv04", "cv11"`, dispensada de `overused-font` em `.impeccable/config.json`)
**Technical / Telemetry Font:** `ui-monospace, "Cascadia Code", "JetBrains Mono", Consolas, monospace` + `tabular-nums` para timecodes SMPTE, BPM, custos (`US$`, `R$`), contadores e códigos `#HEX`.

### Hierarchy
- **Display** (`400`, `40px–52px`, lh `1.07–1.08`, `Instrument Serif`): abertura cinematográfica e saudação protagonista da Home.
- **Headline** (`400`, `24px–30px`, lh `1.15–1.2`, `Instrument Serif`, Title Case — sem gritaria em CAIXA ALTA): títulos de página (`PageHeader`, `StudioHubView`, `Flow`, `Shorts`, `Editor`, `Financeiro`, `Configurações`) e tratamentos criativos.
- **Title** (`600`, `18px–20px`, lh `1.36`, `Inter`): títulos de seções, modais e painéis operacionais.
- **Body** (`400–500`, `14px`, lh `1.57`, `Inter`): conteúdo operacional, letras, sinopses e formulários.
- **Caption / Label** (`500–600`, piso `12px`, `Inter`): metadados, breadcrumbs, tabs, chips e legendas.

### Named Rules
**The 12px Floor Rule.** Piso tipográfico mínimo de `12px` (`text-xs` / `--text-caption`) em toda a interface ativa — zero microtextos legados de `8px–11px` em controles operacionais.
**The Surgical Serif Rule.** `Instrument Serif` em pontos focais editoriais (título de tela, tratamento criativo, capítulo da Bíblia Visual) — nunca em botões, inputs, tabelas ou métricas.
**The Tabular Telemetry Rule.** Timecodes, BPM, contadores, percentuais e valores financeiros sempre usam `tabular-nums`.

## Layout

Casca persistente (`App.tsx`) com `AppSidebar` recolhível (`228px` expandida / `56px` recolhida, auto-recolhida em `/editor/:id` para maximizar o Monitor de Programa), `TopBar` fixa (`52px`, oculta em `/editor/:id`) com gatilho integrado do Assistente Atlas (sem FAB flutuante sobre conteúdo) e `PageShell` rolável (`px-4 py-5 sm:px-6 lg:px-8 lg:py-6`, `overflow-x-hidden`). Validado de `1366×768` e `1440×900` até monitores 4K em escalas Windows 100%–150%.

### Named Rules
**The Single Primary Action Zone Rule.** Cada tela e módulo destaca claramente uma ação principal sem concorrência de 3+ CTAs verdes na mesma dobra.
**The Workspace Breathing Room Rule.** Máximo de 2 níveis de contêineres com borda; preferir divisórias hairline `border-border-soft` ou degraus tonais sólidos.

## Elevation & Depth

Camadas tonais sólidas + realce especular superior de `1px` (`.atlas-surface`) e sombras neutras — sem glassmorphism em painéis fixos de dados.

### Shadow Vocabulary
- **Card** (`--shadow-card`, `inset 0 1px 0 rgb(255 255 255 / 0.04), 0 1px 2px rgb(2 5 8 / 0.32)`): painéis em repouso.
- **Popover** (`--shadow-popover`, `inset 0 1px 0 rgb(255 255 255 / 0.06), 0 18px 42px -12px rgb(2 5 8 / 0.72), 0 2px 8px rgb(2 5 8 / 0.36)`): menus e dropdowns.
- **Modal** (`--shadow-modal`, `inset 0 1px 0 rgb(255 255 255 / 0.06), 0 32px 84px -16px rgb(2 5 8 / 0.84), 0 0 0 1px rgb(2 5 8 / 0.5)`): diálogos críticos.

### Named Rules
**The Neutral Shadow Rule.** Sombras estruturais são neutras (`rgb(2 5 8 / ...)`); glow esmeralda restringe-se à abertura cinematográfica protegida.
**The Quiet Motion Rule.** Animar apenas `transform`, `opacity` e cor/borda com `--ease-out-quint: cubic-bezier(0.22, 1, 0.36, 1)` (zero `bounce`/`overshoot`), reduzindo para `1ms` sob `prefers-reduced-motion: reduce` e pausando em `html[data-atlas-hidden]`.

## Shapes

Raios arquitetônicos contidos e consistentes: `4px` (`--atlas-radius-nle`) para clipes/régua NLE, `6px` (`rounded-md`) para badges e controles densos do Editor, `8px` (`rounded-lg`) para botões, inputs e linhas de navegação, `12px` (`rounded-xl`) para cards e painéis principais. Bordas sempre `1px` (`border-soft` repouso → `border-strong` hover → `accent` foco).

## Components

Todos os três kits internos (`components/*`, `components/atlas/*`, `aiStudio/studio/studioDesign.tsx`) compartilham a mesma matriz de tokens, alturas, raios, foco e contraste:
- **Buttons:** `rounded-lg`, `primary` (`bg-accent text-on-accent`), `secondary` (`bg-elevated border-border-soft text-text`), `ghost` (`text-muted hover:bg-hover`), `danger` (`bg-danger-subtle text-danger`).
- **Chips / Badges:** `rounded-md` (ou cápsula semântica para `StatusBadge`), piso `12px`, sem `animate-pulse` decorativo em indicadores estáticos.
- **Inputs / Selects / Sliders:** fundo `input` (`#0d131b`), borda `border`, foco esmeralda `accent`; controles de precisão NLE usam `.atlas-slider` e `.atlas-splitter-v/.atlas-splitter-h`.
- **Signature — A Primeira Nota & Bancada NLE:** `src/renderer/components/cinematic/*` preservada integralmente; Editor de Vídeo com Monitor de Programa sobre `#06090d`, trilhas codificadas por cor Atlas Noir e waveform simétrica esmeralda.

## Do's and Don'ts

### Do:
- **Do** preservar a identidade aprovada **Atlas Noir** (`#0b0f14` + `#35bf9b` + ouro `#d8b46e` + `Instrument Serif` + `Inter`) acima de recomendações genéricas.
- **Do** usar exclusivamente tokens semânticos de `src/renderer/styles/globals.css` em vez de hex/`rgb()` ou classes Tailwind de cor cruas (`slate-*`, `zinc-*`, `purple-*`, `emerald-*`) em TSX.
- **Do** garantir contraste WCAG AA (≥ 4.5:1) e piso tipográfico mínimo de `12px`.
- **Do** manter separação visual inequívoca entre **Performance/Cantor (ComfyUI LTX-2.3)** e **B-roll (Google Flow Veo 3)** e telemetria clara de consumo.
- **Do** respeitar `prefers-reduced-motion: reduce` e animar apenas propriedades de compositor.

### Don't:
- **Don't** introduzir estética genérica de IA (gradientes roxo/azul-neon, texto gradiente em títulos operacionais, glassmorphism sobre formulários, glow colorido em cards).
- **Don't** usar `muted-2` (`#7b8e9f`) em texto pequeno sobre `elevated` (`#18212c`) ou `hover` (`#1f2a37`).
- **Don't** usar pontos pulsantes decorativos (`animate-pulse`) ou `bounce` em elementos estáticos.
- **Don't** adicionar bibliotecas pesadas de UI ou Impeccable ao runtime do aplicativo (`package.json`, `dist/`, `dist-electron/`).
