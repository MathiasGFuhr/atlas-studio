---
name: Atlas Studio
description: Toda música merece um filme — Atlas Noir cinematográfico para produção musical com IA.
colors:
  accent: "#35bf9b"
  accent-hover: "#46caa9"
  accent-pressed: "#259b7d"
  accent-subtle: "#18382f"
  on-accent: "#071713"
  gold: "#d8b46e"
  gold-hi: "#e6c788"
  ivory: "#fff3d1"
  night: "#030809"
  bg: "#0d1218"
  sidebar: "#10171e"
  topbar: "#111920"
  card: "#172029"
  elevated: "#1c2731"
  input: "#141d26"
  hover: "#25313c"
  overlay: "#070b0f"
  text: "#edf2f5"
  muted: "#a7b3be"
  muted-2: "#7d8c99"
  disabled: "#596977"
  border: "#283540"
  border-soft: "#202c36"
  border-strong: "#34434f"
  info: "#78aee8"
  info-subtle: "#1a3045"
  warning: "#e5b65c"
  warning-subtle: "#3a3020"
  danger: "#e17e83"
  danger-subtle: "#3b2228"
  success: "#41c69c"
typography:
  display-lg:
    fontFamily: "'Atlas Instrument Serif', 'Instrument Serif', 'Times New Roman', Times, serif"
    fontSize: "3.5rem"
    fontWeight: 400
    lineHeight: 1.07
    letterSpacing: "-0.02em"
  display:
    fontFamily: "'Atlas Instrument Serif', 'Instrument Serif', 'Times New Roman', Times, serif"
    fontSize: "2.5rem"
    fontWeight: 400
    lineHeight: 1.1
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "Inter, ui-sans-serif, system-ui, Segoe UI, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 600
    lineHeight: 1.21
    letterSpacing: "-0.025em"
  title:
    fontFamily: "Inter, ui-sans-serif, system-ui, Segoe UI, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "-0.015em"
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
rounded:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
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
    rounded: "{rounded.md}"
    padding: "10px 16px"
  button-primary-hover:
    backgroundColor: "{colors.accent-hover}"
    textColor: "{colors.on-accent}"
  button-secondary:
    backgroundColor: "{colors.elevated}"
    textColor: "{colors.text}"
    rounded: "{rounded.md}"
    padding: "10px 16px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.muted}"
    rounded: "{rounded.md}"
    padding: "10px 16px"
  button-danger:
    backgroundColor: "{colors.danger-subtle}"
    textColor: "{colors.danger}"
    rounded: "{rounded.md}"
    padding: "10px 16px"
  card:
    backgroundColor: "{colors.card}"
    textColor: "{colors.text}"
    rounded: "{rounded.lg}"
    padding: "20px"
  input:
    backgroundColor: "{colors.input}"
    textColor: "{colors.text}"
    rounded: "{rounded.md}"
    padding: "0 14px"
    height: "44px"
  status-badge:
    backgroundColor: "{colors.accent-subtle}"
    textColor: "{colors.accent}"
    rounded: "{rounded.pill}"
    padding: "4px 10px"
---

# Design System: Atlas Studio

## Overview

**Creative North Star: "Atlas Noir — Sala de Estreia & Bancada de Direção"**

Atlas Studio une a contenção de um programa de teatro e ficha técnica de cinema ("A Primeira Nota") com a precisão silenciosa de uma mesa de edição profissional. Em vez de interfaces escuras genéricas de IA carregadas de neon violeta e gradientes decorativos, o Atlas constrói profundidade através de degraus sólidos de azul-ardósia noturno, um destaque funcional esmeralda contido e acentos de ouro escovado reservados à assinatura cinematográfica.

A identidade original do Atlas Studio e o trabalho do **Visual Renaissance** prevalecem sobre recomendações genéricas de ferramentas externas. A evolução visual combina duas ferramentas complementares fora do runtime: **Impeccable** (consistência, usabilidade, acessibilidade e acabamento — `docs/IMPECCABLE_GUIDE.md`) e **Taste Skill** (`design-taste-frontend`, originalidade, composição e direção artística adaptada a software Electron — `docs/TASTE_SKILL_GUIDE.md`). O sistema opera em dois registros coerentes: **Experience** (abertura cinematográfica `cinematic.css`, Sala de Estreia e títulos editoriais com `Instrument Serif` + ouro + marfim) e **Operate** (AI Studio, Storyboard, Produção de Mídia, Editor e Configurações), onde legibilidade, hierarquia de dados e contenção visual lideram.

Fontes normativas atuais: `src/renderer/styles/globals.css`, `src/renderer/components/cinematic/cinematic.css`, `src/renderer/components/Button.tsx`, `Card.tsx`, `Input.tsx`, `Select.tsx`, `Textarea.tsx`, `StatusBadge.tsx`, `PageHeader.tsx`, `PageShell.tsx` e `src/renderer/components/aiStudio/studio/studioDesign.tsx`.

**Key Characteristics:**
- Degraus noturnos de ardósia sem preto puro (`#000000`) nem neon roxo/ciano.
- Calor editorial (`Instrument Serif`, ouro escovado, marfim) contrastado com rigor técnico (`Inter` tabular + esmeralda funcional).
- Superfícies físicas com realce interno de 1px e sombras neutras — sem glow colorido gratuito em cards.
- Respeito estrito a `prefers-reduced-motion: reduce` e pausa em janela oculta (`html[data-atlas-hidden]`).

## Colors

Tons noturnos frios de baixo cansaço visual, esmeralda contido para ação principal e ouro + marfim exclusivamente para a assinatura cinematográfica.

### Primary
- **Atlas Emerald** (`accent` / `--color-accent`, ~8.1:1 sobre `bg`): ação primária, navegação ativa, `:focus-visible` e progresso. Estados: `accent-hover`, `accent-pressed`, superfície `accent-subtle` e texto escuro `on-accent`.

### Secondary
- **Brushed Gold & Ivory** (`gold`, `gold-hi`, `ivory` em `cinematic.css`, 9.6:1 a 17.0:1): assinatura cinematográfica, marcadores editoriais e kickers — nunca para alertas operacionais.

### Tertiary
- **Estados semânticos**: `info` / `info-subtle` (agendamento/pronto), `warning` / `warning-subtle` (revisão/atenção nesta branch; no Visual Renaissance em `integ/beta-unified` migra para cobre `caution #f08a4b` para eliminar colisão de matiz com `gold`), `danger` / `danger-subtle` (falhas/ações destrutivas) e `success` (concluído/publicado).

### Neutral
- **Superfícies**: `night` (palco cinematográfico) → `bg` (canvas) → `sidebar` / `topbar` (moldura) → `card` → `elevated` → `hover`, além de `input` e `overlay`.
- **Texto e bordas**: `text` (primário), `muted` (secundário), `muted-2` (terciário, ~5.5:1 sobre `bg` mas ~4.4:1 sobre `elevated`), `disabled`, e bordas 1px `border-soft`, `border`, `border-strong`.

### Named Rules
**The Emerald Restraint Rule.** `accent` aponta uma única ação principal ou estado ativo por região — nunca múltiplos cards ou texto corrido.
**The Gold Is Brand, Not Alert Rule.** Ouro escovado pertence à marca; alertas operacionais convergem para cobre (`#f08a4b`) no Visual Renaissance.
**The Muted-2 Surface Ceiling Rule.** `muted-2` é proibido em texto pequeno sobre `elevated` ou `hover`; usar `muted` para manter WCAG AA (≥ 4.5:1).

## Typography

**Display Font:** `Instrument Serif` (local OFL em `src/renderer/assets/fonts/instrument-serif/`, fallback `Times New Roman, Times, serif`)
**Body Font:** `Inter` (fallback `ui-sans-serif, system-ui, Segoe UI, sans-serif`, OpenType `"cv02", "cv03", "cv04", "cv11"`, dispensada de `overused-font` em `.impeccable/config.json`)
**Label/Mono Font:** `Inter` com `tabular-nums` para métricas, timecodes, BPM e custos.

**Character:** Serifa editorial cirúrgica (`Instrument Serif`) combinada com geometria técnica limpa (`Inter`) entrega voz autoral de estúdio de cinema sem sacrificar leitura operacional.

### Hierarchy
- **Display** (`400`, `40px–76px`, lh `1.02–1.1`, `Instrument Serif`): abertura cinematográfica, saudação da Home e marca.
- **Headline** (`600`, `24px–30px`, lh `1.1`, `-0.025em`, `Inter`): `PageHeader` e módulos do AI Studio.
- **Title** (`600`, `18px–20px`, lh `1.35–1.4`, `Inter`): títulos de cards e modais.
- **Body** (`400–500`, `14px`, lh `1.55–1.6`, `max-w-3xl`, `Inter`): conteúdo operacional, letra e descrições.
- **Label** (`500–600`, piso `12px`, uppercase tracking `0.16em`–`0.32em`, `Inter`): breadcrumbs, badges e metadados.

### Named Rules
**The 12px Floor Rule.** Nenhum texto legível abaixo de `12px` (`text-xs`); microtextos legados de `10px–11px` são dívida a eliminar.
**The Surgical Serif Rule.** `Instrument Serif` em no máximo 1–2 pontos focais por tela — nunca em botões, inputs ou tabelas.
**The Tabular Telemetry Rule.** Timecodes, BPM, contadores e custos (`US$`) sempre usam `tabular-nums`.

## Layout

Casca persistente (`App.tsx`) com `AppSidebar` recolhível à esquerda (`bg-sidebar`), `TopBar` fixa (`56px` / `68px`, oculta em `/editor/:id`) e `PageShell` rolável (`px-4 py-5 sm:px-6 lg:px-8 lg:py-6`, `overflow-x-hidden`). Escala base de `4px` (`4/8/12/16/20/24/32px`), mirando `1280×720` a `3840×2160` sem scroll horizontal até `1024px`.

### Named Rules
**The Single Primary Action Zone Rule.** Cada módulo deixa evidente o próximo passo da produção sem 3+ CTAs primários concorrentes.
**The Workspace Breathing Room Rule.** Máximo de 2 níveis de contêineres com borda; preferir divisórias `border-border-soft` ou degraus tonais.

## Elevation & Depth

Camadas tonais discretas + realce especular superior de `1px` (`.atlas-surface`) e sombras neutras — sem glassmorphism permanente sobre dados.

### Shadow Vocabulary
- **Card** (`--shadow-card`, `inset 0 1px 0 rgb(255 255 255 / 0.035), 0 1px 2px rgb(3 6 9 / 0.22)`): repouso.
- **Popover** (`--shadow-popover`, `inset 0 1px 0 rgb(255 255 255 / 0.05), 0 16px 40px -10px rgb(3 6 9 / 0.6), 0 2px 6px rgb(3 6 9 / 0.28)`): menus/dropdowns.
- **Modal** (`--shadow-modal`, `inset 0 1px 0 rgb(255 255 255 / 0.05), 0 32px 80px -16px rgb(3 6 9 / 0.72), 0 0 0 1px rgb(3 6 9 / 0.4)`): diálogos críticos.

### Named Rules
**The Neutral Shadow Rule.** Sombras estruturais são neutras (`rgb(3 6 9 / ...)`); glow esmeralda restringe-se ao hover do CTA primário e à abertura cinematográfica.
**The Quiet Motion Rule.** Animar apenas `transform`, `opacity` e cor/borda (`--ease-out-quint`, `--ease-out-expo`, `--afx-ease`), reduzindo sob `prefers-reduced-motion: reduce` e pausando em `html[data-atlas-hidden]`.

## Shapes

Controles e inputs usam `12px` (`rounded-xl`); cards e painéis usam `16px` (`rounded-2xl`) com aninhamento concêntrico (`8px–12px`); badges e controles cinematográficos usam cápsula (`999px`). Bordas sempre `1px` (`border-soft` repouso → `border-strong` hover → `accent/70` foco).

## Components

Tato firme, estados claros e contenção visual (`atlas-press` `scale(0.97)` no clique).

### Buttons
- **Shape:** `12px` (`rounded-xl`), `10px 16px`, `14px` semibold.
- **Primary:** `accent` + texto `on-accent`; hover `accent-hover`, active `accent-pressed`, foco `:focus-visible` 2px esmeralda.
- **Secondary / Ghost / Danger:** `elevated` + `border-soft`; transparente + `muted`→`text`; `danger/12` + `danger`.

### Chips
- **Style:** `StatusBadge` cápsula (`999px`), `4px 10px`, `12px` medium, ponto estático `6px` + fundo semântico sutil.
- **State:** `.animate-pulse-dot` exclusivamente quando há processo ativo real (Flow/ComfyUI/exportação).

### Cards / Containers
- **Corner / Surface:** `16px`, `card` + `.atlas-surface`, `--shadow-card`, borda `border-soft/90`, padding `16/20/24px`. `.atlas-lift` apenas em cards clicáveis.

### Inputs / Fields
- **Style:** `Input`/`Select` `44px`, `Textarea` `min-h-[120px]`, fundo `input`, borda `border`, raio `12px`, placeholder `muted-2`.
- **Focus:** borda `accent/70` + anel `0 0 0 3px` esmeralda 18%.

### Navigation
- **Style:** `AppSidebar` (`Geral`, `Estúdio`, `Operação`, `Configurações`) com `.atlas-nav-indicator` deslizante + `TopBar` (busca, canal, processos, Novo, notificações, perfil).

### Signature: A Primeira Nota & Cards de Cena
- **A Primeira Nota (`cinematic.css`)**: tela cheia `#030809`, `Instrument Serif` marfim, atos em filetes dourados. **Área protegida.**
- **Card de Cena (`StudioMediaProductionModule`)**: frame 16:9, selo inequívoco **Cantor/Performance (ComfyUI LTX-2.3)** vs. **B-roll (Google Flow Veo 3)**, timecode tabular e progresso real.

## Do's and Don'ts

### Do:
- **Do** preservar a identidade aprovada **Atlas Noir** (`#0d1218` + `#35bf9b` + ouro `#d8b46e` + `Instrument Serif` + `Inter`) acima de recomendações genéricas.
- **Do** usar exclusivamente tokens semânticos de `src/renderer/styles/globals.css` em vez de hex/`rgb()` soltos em TSX.
- **Do** garantir contraste WCAG AA (≥ 4.5:1) e piso tipográfico mínimo de `12px`.
- **Do** manter separação visual inequívoca entre **Performance/Cantor (ComfyUI)** e **B-roll (Flow)** e telemetria clara de consumo (Flow + GPU RunPod).
- **Do** respeitar `prefers-reduced-motion: reduce` e animar apenas propriedades de compositor.

### Don't:
- **Don't** introduzir estética genérica de IA (gradientes roxo/azul-neon, texto gradiente em títulos operacionais, glow colorido contínuo em cards).
- **Don't** usar `muted-2` (`#7d8c99`) em texto pequeno sobre `elevated` (`#1c2731`) ou `hover` (`#25313c`).
- **Don't** usar pontos pulsantes decorativos em badges parados.
- **Don't** duplicar primitivos em `studioDesign.tsx` quando `src/renderer/components/` já fornece o componente.
- **Don't** adicionar Impeccable ao runtime do aplicativo (`package.json`, `dist/`, `dist-electron/`).
