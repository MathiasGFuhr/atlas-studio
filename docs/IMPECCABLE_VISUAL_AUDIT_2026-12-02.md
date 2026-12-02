# Atlas Studio — Primeira Avaliação Visual com Impeccable

**Data:** 2026-12-02  
**Base avaliada:** `C:\Projetos\AtlasStudio-dev` · branch `codex/desenvolvimento-local`  
**Ferramenta:** Impeccable `v4.13.0` (engine nativa `0.1.34`, verificada por SHA-256, fora do runtime do aplicativo)  
**Escopo:** 251 arquivos em `src/renderer/` (avaliação estática + revisão diretiva de código das telas principais; **nenhuma tela ou backend foi alterado nesta etapa**).  
**Observação metodológica:** esta rodada executou o detector determinístico (`impeccable detect --json src/renderer/`) calibrado contra `PRODUCT.md`, `DESIGN.md` e `.impeccable/config.json`, combinado à inspeção manual dos principais componentes e páginas. Uma auditoria complementar em janela Electron renderizada (`impeccable detect --cdp 9222`) permanece disponível como próximo passo opcional.

---

## 1. Placar de Saúde Visual (Impeccable Audit)

| # | Dimensão Técnica | Nota | Achado Principal |
|---|------------------|------|------------------|
| 1 | Acessibilidade | **2 / 4** | 63 pares `text-muted-2` sobre `bg-elevated`/`bg-hover` (~4.4:1, abaixo de WCAG AA 4.5:1), 147 botões candidatos sem `aria-label` (ex.: `EditorPage.tsx:201-221`) e cards clicáveis em `<article onClick>` sem teclado (`StudioHubView.tsx:256`). |
| 2 | Performance Visual | **3 / 4** | Boa disciplina de compositor (`html[data-atlas-hidden]`, `prefers-reduced-motion` amplo), porém 47 usos de `backdrop-blur` (inclusive por ícone na sidebar) e regras duplicadas de `WelcomeSplash` / `WelcomePremiereV2` em `globals.css` (1.236 linhas). |
| 3 | Theming & Tokens | **2 / 4** | Base sólida em `globals.css`, mas colisão de `--color-warning` (`#e5b65c`, ~39°) com ouro de marca (`#d8b46e`, ~40°), dependência externa de Google Fonts em `main.tsx:7`, 27 cores fora de `DESIGN.md` e 229 literais `#hex` em TSX fora do editor (majoritariamente em arquivos legados). |
| 4 | Responsividade Desktop | **2 / 4** | `PageShell` e sidebar recolhível funcionam bem em 1440px+, mas `EditorPage.tsx` fixa painéis iniciais (`320px` + `296px`) sem clamping dinâmico em `1280×720`/`1366×768`, e controles compactos de `24px–28px` apertam o alvo de clique. |
| 5 | Integridade de Implementação | **2 / 4** | Identidade autoral muito forte em "A Primeira Nota" e na base escura, porém fragmentada por dois conjuntos paralelos de primitivos (`src/renderer/components/` vs. `studioDesign.tsx`), 1.442 ocorrências de microtexto `<12px` e 5 telas legadas órfãs em `components/aiStudio/`. |
| **Total** | | **11 / 20** | **Aceitável — fundação identitária forte, exige convergência sistemática (sem perda da autoria Atlas Noir).** |

### Veredito de Integridade & Especificidade de Design
**Aprovado com ressalvas (autoral no núcleo, fragmentado na periferia).** O Atlas Studio já possui uma voz visual inconfundível — a abertura cinematográfica **"A Primeira Nota"** (`cinematic.css`) e a paleta ardósia + esmeralda + ouro escovado têm caráter real de estúdio cinematográfico. O problema principal **não** é falta de identidade, e sim **deriva acumulada entre fases**: microtextos de `9px–11px` em painéis densos, dois kits de componentes competindo (`Button`/`Card` vs. `StudioButton`/`StudioPanel`), sinais pontuais de estética genérica de IA na `HomeHero` atual (`Era 2.0` com `ShinyText` + `BlurText` + nome em gradiente + frase triádica), e cinco arquivos legados não importados inflando a manutenção.

---

## 2. Resultado do Detector Determinístico (`impeccable detect`)

Após calibrar `.impeccable/config.json` para respeitar a tipografia aprovada do Atlas Noir (`overused-font` dispensado explicitamente para `Inter` e `Instrument Serif`) e documentar a escala de 8 passos em `DESIGN.md`:

| Regra | Ocorrências | Severidade | Triagem (Atlas Noir prevalece) |
|-------|------------:|------------|--------------------------------|
| `design-system-font-size` | **1.514** | advisory | **Real (P1):** **1.442 (95,2%) são microtextos abaixo de 12px** (`11px`: 834, `10px`: 534, `10.5px`: 36, `9px`: 26, `9.5px`: 7, `8px`: 2). ~211 estão em arquivos legados órfãos (`AiStudioScenesJobsTab.tsx`, `AiStudioReferencesTab.tsx`). |
| `design-system-color` | **27** | advisory | **Misto:** 4 ocorrências em `cinematic.css` são **protegidas/intencionais** (gradiente esmeralda→ouro do CTA cinematográfico e sombras da Sala de Estreia); 23 são corrigíveis (`HomeHero.tsx`, `AppSidebar.tsx`, `main.tsx` ErrorBoundary, `WelcomeSplash`/`WelcomePremiereV2` e presets do editor). |
| `bounce-easing` | **4** | advisory | **Real (P2):** `TeamChatPage.tsx:114` (`animate-bounce` nos pontos de digitação) e `globals.css:61, 216, 323` (`--ease-spring: cubic-bezier(0.34, 1.4, 0.64, 1)` com overshoot elástico). |
| `codex-grid-background` | **1** | advisory | **Real (P3):** `globals.css:1121` (`.atlas-welcome__grid` — grade decorativa de fundo herdada da abertura anterior `WelcomeSplash`). |
| `overused-font` / `Font outside DESIGN.md` | **0** | — | **Calibrado:** `Inter` e `Instrument Serif` (`Atlas Instrument Serif`) reconhecidos como decisões autorais do Atlas Studio. |

**Comparação com o Visual Renaissance (`integ/beta-unified`):** mesmo na branch unificada — onde o Visual Renaissance já modernizou Home, Sidebar, TopBar, Settings, Hub e criou `components/atlas/` — ainda restam **1.408 classes Tailwind abaixo de 12px** nas telas operacionais profundas (AI Studio, Storyboard, Editor, RunPod, Identidade do Artista, Flow). Ou seja, o Impeccable complementa diretamente o Visual Renaissance atuando como guarda contínua sobre toda a árvore do renderer.

---

## 3. Avaliação Detalhada nas 9 Dimensões

### 1. Hierarquia Visual
- **O que funciona:** `PageHeader` estabelece estrutura previsível (breadcrumb → título → subtítulo); `StudioOverviewModule` abre com um banner de atividade humana e um único CTA primário (`live.nextActionLabel`).
- **Problemas concretos:**
  - `AppSidebar.tsx:63-94` empilha **14 itens + Configurações + Card de Update + Card de Status de IA** no mesmo nível visual, todos com caixas de ícone `40×40px` e `ChevronRight` (`>`), diluindo a prioridade do fluxo principal (**Clipe com IA** e **Editor**).
  - `StudioMediaProductionModule.tsx:450-603` e `StudioOverviewModule.tsx:249-285` colocam múltiplas grades de cards internos com borda dentro de `StudioPanel` (card dentro de card), competindo pelo foco visual.
  - `HomePage.tsx:274-279` direciona o botão primário da Home ("Novo projeto") para `openCreate('music')` (projeto legado de música), em vez de destacar claramente a criação no **Clipe com IA** ou distinguir ambos os fluxos.

### 2. Consistência dos Componentes
- **Problema sistêmico (P1):** existem **dois kits de componentes paralelos** no renderer:
  - Primitivos compartilhados (`src/renderer/components/Button.tsx`, `Card.tsx`, `Input.tsx`, `StatusBadge.tsx`, `Modal.tsx` — 79 arquivos).
  - Primitivos exclusivos do AI Studio (`src/renderer/components/aiStudio/studio/studioDesign.tsx`: `StudioButton`, `StudioPanel`, `StudioStatusBadge`, `StudioModal`, `StudioSegmentedControl` — 20 arquivos).
  - Os raios (`rounded-xl` vs. `rounded-2xl`), paddings, alturas de botão e estilos de foco divergem entre telas que o usuário alterna na mesma sessão.
- **Código legado órfão (P2):** `AiStudioScenesJobsTab.tsx`, `AiStudioReferencesTab.tsx`, `AiStudioDirectionTab.tsx`, `AiStudioDeliverySettingsTab.tsx` e `AiStudioProjectHub.tsx` possuem **0 importações** no renderer atual, mas concentram >210 alertas do detector e a maioria dos `#hex` soltos.

### 3. Legibilidade
- **Problema crítico de escala (P1):** **1.442 ocorrências de microtexto entre `8px` e `11px`** comprometem a leitura em sessões longas (1–4h) em telas 1080p/1440p — com maior concentração em `StudioCreationWizardModal.tsx` (62), `PropertiesPanel.tsx` (55), `ArtistIdentityPage.tsx` (53), `MediaPanel.tsx` (44), `RunpodGpuSelectionPanel.tsx` (42), `FlowVideoTab.tsx` (40), `StudioStoryboardModule.tsx` (35), `SceneCard.tsx` (31), `PageHeader.tsx:18` (`11px`) e `AppSidebar.tsx:327, 348, 461` (`10px`).
- **Saturação de tipografia:** 38 tamanhos literais diferentes aparecem no código em vez dos 8 degraus fechados do Atlas Noir (`12/13/14/16/20/28/40/56px`).

### 4. Acessibilidade (WCAG 2.1 AA)
- **Contraste insuficiente (P1):** **63 ocorrências** combinam `text-muted-2` (`#7d8c99`) diretamente com `bg-elevated` (`#1c2731`) ou `bg-hover` (`#25313c`), resultando em razão de contraste de ~**4.4:1** (abaixo do mínimo WCAG AA 4.5:1 para texto normal). Exemplos: `StudioOverviewModule.tsx:277`, `StudioWorkspaceShell.tsx:535`, `AppSidebar.tsx:419`, `ChatDock.tsx:415-445`, `CapCutAnimationPicker.tsx:203-226`.
- **Teclado e leitores de tela (P1):**
  - `StudioHubView.tsx:256-259` usa `<article onClick={...}>` sem `role`, `tabIndex`, `onKeyDown` nem foco visível — impedindo abrir uma produção via teclado.
  - `EditorPage.tsx:201-221` (barra de transporte) e dezenas de botões icônicos (147 candidatos detectados) usam apenas `title="..."` sem `aria-label`.
  - `ShortsClipPreview.tsx:295` possui container clicável sem suporte a teclado.
- **Reduced motion (P2):** `globals.css:186-191` mantém `animation: pulse-dot 1.8s infinite` dentro de `@media (prefers-reduced-motion: reduce)` para `.atlas-progress-indeterminate`; deve ser barra estática ou transição discreta sem loop.

### 5. Responsividade (Desktop 1280×720 – 3840×2160)
- **Editor em telas de notebook (P2):** `EditorPage.tsx:157-167` inicializa painéis laterais com `left: 320` + `right: 296` (`616px` fixos), deixando pouco espaço para o preview central em janelas de `1280×720` ou `1366×768` quando a janela é redimensionada após salvar o layout no `localStorage`.
- **Alvos compactos (P2):** botão de recolher a sidebar (`AppSidebar.tsx:419`) mede `24×24px` (`h-6 w-6`), e os botões de transporte do editor (`EditorPage.tsx:198`) medem `28×28px` (`h-7 w-7`), apertados para operação repetitiva prolongada.
- **Badge de build fixo (P3):** `App.tsx:80` posiciona o badge `fixed right-20` com `text-[11px]`, podendo se aproximar de controles no rodapé em janelas mais estreitas.

### 6. Microinterações
- **O que funciona:** feedback tátil global (`atlas-press` `scale(0.97)`), indicador deslizante GPU-friendly da sidebar (`AppSidebar.tsx:246-269`), e pausa automática de animações em janela oculta (`main.tsx:31-35` + `globals.css:1196`).
- **Problemas concretos (P2):**
  - **Overshoot elástico** (`--ease-spring: cubic-bezier(0.34, 1.4, 0.64, 1)` em `globals.css:61, 216` e `animate-bounce` em `TeamChatPage.tsx:114`) destoa da elegância contida do Atlas Noir (`--ease-out-quint` / `--ease-out-expo` / `--afx-ease`).
  - **Pulso excessivo (`34` ocorrências de `animate-pulse*`):** nem todas representam trabalho assíncrono em tempo real; ícones inteiros pulsando (`StudioOverviewModule.tsx:91, 275`, `StudioMediaProductionModule.tsx:612`) geram fadiga visual periférica.
  - **Efeitos sobrepostos na Home:** `HomeHero.tsx` dispara simultaneamente Ken Burns de fundo + bloom + `ShinyText` + `BlurText` + `home-v2-hero__name` shine + `atlas-rise` em cascata.

### 7. Usabilidade
- **Settings monolítico (P2):** `SettingsPage.tsx` (949 linhas) empilha conta, Codex, Antigravity, Flow, RunPod GPU, ComfyUI, atualizações, monitor de processos e tours em uma única rolagem vertical sem navegação por abas/seções nem aviso claro de alterações não salvas (dirty state).
- **Estado de carregamento cru (P2):** `SettingsPage.tsx:221` exibe apenas `<div className="p-8 text-sm text-muted">Carregando configurações...</div>` fora de `PageShell`, causando salto visual (CLS) ao montar os cards.
- **Separação visual Performance vs. B-roll (atenção contínua):** nos módulos de produção (`StudioMediaProductionModule` / `StudioStoryboardModule`), manter sempre explícitos o motor (**ComfyUI LTX-2.3** para Cantor/Banda vs. **Google Flow / Veo 3** para B-roll), custo estimado vs. gratuito e estado real de fila sem ambiguidade.

### 8. Acabamento Profissional
- **Colisão semântica de cor (P1):** nesta branch, `--color-warning` (`#e5b65c`, matiz ~39°) é quase idêntico ao ouro de marca (`#d8b46e`, matiz ~40°), confundindo "atenção/revisão" com "destaque editorial". A correção já validada no Visual Renaissance (`--color-caution: #f08a4b`, cobre ~23°) deve ser portada na convergência.
- **Fontes externas e FOUT/offline (P2):** `main.tsx:6-7` ainda carrega `Inter` e `Instrument Serif` do `fonts.googleapis.com` após o primeiro paint, apesar de `Instrument Serif` já estar embutida localmente em `src/renderer/assets/fonts/instrument-serif/` (e `Inter` local já ter sido concluída no Visual Renaissance Etapa 8).
- **CSS duplicado (P2):** `globals.css` define duas vezes `.atlas-welcome__bg`, `.atlas-welcome__logo`, `.atlas-welcome__name`, `.atlas-welcome__bar` e `.atlas-welcome--leaving` (linhas 308–356 e 1116–1193), além de ~150 linhas de efeitos legados que aumentam risco de regressão em cascata.
- **Ruído na sidebar (P2):** `AppSidebar.tsx:386-411` mistura foto de fundo (`sidebar-bg.jpg`), três overlays com `#hex` fixo (`#051210`, `#071513`), `backdrop-blur-[2px]` em cada ícone e `ChevronRight` em todos os itens de navegação.

### 9. Aparência Genérica de Interfaces Produzidas por IA (AI Slop)
- **Pontos críticos identificados nesta branch:**
  1. **`HomeHero.tsx` (P1):** reúne cinco clichês clássicos de UI gerada por IA em um único bloco — badge `Era 2.0` de `10px` com `ShinyText`, nome do usuário com texto gradiente animado (`.home-v2-hero__name`), `BlurText` palavra-a-palavra, ícone `Sparkles` no botão primário e microcopy promocional triádica (*"mais preciso, mais rápido, mais seu."*).
  2. **`globals.css:1121` (P3):** `.atlas-welcome__grid` (grade de linhas finas com máscara radial) é o clichê de fundo técnico de IA, ainda presente no CSS da abertura legada.
  3. **`WelcomeSplash.tsx` / `WelcomePremiereV2.tsx`:** contêm texto gradiente e halos pulsantes que já foram superados pela abertura cinematográfica autoral **"A Primeira Nota"** (`cinematic.css`).
- **O que NÃO é AI slop (preservar intencionalmente):** `Instrument Serif` + `Inter`, ouro escovado (`#d8b46e`) + marfim (`#fff3d1`) + esmeralda (`#35bf9b`) sobre ardósia escura (`#0d1218` / `#030809`), e os atos numerados da Sala de Estreia.

---

## 4. Recomendações Priorizadas (Para Próximas Etapas Autorizadas)

> **Importante:** nenhuma tela foi alterada nesta etapa. As recomendações abaixo servem como backlog objetivo, ordenado por impacto, para execução controlada (ou via convergência planejada do Visual Renaissance + passes dirigidos com Impeccable).

| Prioridade | Ação Específica | Onde Atuar | Comando Impeccable |
|------------|-----------------|------------|--------------------|
| **P1** | **Aplicar o piso mínimo de 12px e a escala fechada de 8 degraus**, eliminando as 1.442 ocorrências de `8px–11px` (começando pelo AI Studio ativo, Storyboard, Editor e Sidebar). | `StudioCreationWizardModal.tsx`, `PropertiesPanel.tsx`, `ArtistIdentityPage.tsx`, `MediaPanel.tsx`, `RunpodGpuSelectionPanel.tsx`, `StudioStoryboardModule.tsx`, `PageHeader.tsx`, `AppSidebar.tsx` | `$impeccable typeset` |
| **P1** | **Corrigir contraste WCAG AA e navegação por teclado**: trocar `text-muted-2` sobre `bg-elevated`/`bg-hover` por `text-muted` (63 casos), tornar cards do Hub acessíveis por teclado (`<button>` ou `tabIndex`+`Enter`/`Space`) e adicionar `aria-label` nos controles icônicos do Editor e modais. | `StudioHubView.tsx:256`, `EditorPage.tsx:201-221`, `StudioOverviewModule.tsx:277`, `StudioWorkspaceShell.tsx:535`, `ChatDock.tsx` | `$impeccable audit` + `$impeccable harden` |
| **P1** | **Portar a separação semântica `warning → caution (#f08a4b)` e limpar a estética genérica da `HomeHero` / `AppSidebar`** (convergindo com o Visual Renaissance: remover `ShinyText`, texto gradiente, copy triádica, `sidebar-bg.jpg` e `ChevronRight` repetitivo). | `globals.css`, `HomeHero.tsx`, `AppSidebar.tsx` | `$impeccable distill` + `$impeccable quieter` |
| **P1** | **Unificar os dois kits de componentes**: convergir `studioDesign.tsx` com `src/renderer/components/` (ou `components/atlas/` após merge do Visual Renaissance) e arquivar/remover os 5 arquivos legados órfãos (`AiStudio*Tab.tsx`, `AiStudioProjectHub.tsx`). | `src/renderer/components/aiStudio/` | `$impeccable extract` |
| **P2** | **Empacotar `Inter` localmente e remover a dependência de `fonts.googleapis.com` em `main.tsx`** (além de remover o carregamento duplicado de `Instrument Serif`, que já é local). | `src/renderer/main.tsx`, `index.html`, `src/renderer/assets/fonts/` | `$impeccable optimize` |
| **P2** | **Substituir curvas elásticas (`--ease-spring`, `animate-bounce`), limpar CSS duplicado em `globals.css` e corrigir `prefers-reduced-motion` em `.atlas-progress-indeterminate`.** | `globals.css:61,186,216,308-356,1116-1193`, `TeamChatPage.tsx:114` | `$impeccable animate` + `$impeccable polish` |
| **P2** | **Reorganizar `SettingsPage.tsx` por seções/abas + skeleton de carregamento + barra de alterações pendentes**, e aplicar clamping dinâmico de painéis no `EditorPage.tsx` para `1280×720`/`1366×768`. | `SettingsPage.tsx`, `EditorPage.tsx:153-171` | `$impeccable layout` + `$impeccable adapt` |
| **P3** | **Rodar auditoria visual renderizada via CDP (`--cdp 9222`)** nas 5 telas-chave em execução (Home, Hub AI Studio, Produção de Mídia, Storyboard e Editor) após a próxima onda de ajustes para validar contraste pixel-a-pixel. | Electron dev preview local | `$impeccable critique` + `impeccable detect --cdp 9222` |

---

## 5. Pontos Fortes a Preservar

1. **"A Primeira Nota" (`cinematic.css`)**: abertura cinematográfica e Sala de Estreia de altíssima autoria, com `Instrument Serif` local, ouro escovado + marfim e respeito total a `prefers-reduced-motion`.
2. **Economia de CPU/GPU em segundo plano**: `html[data-atlas-hidden]` (`main.tsx:31-35` + `globals.css:1196`) congela animações CSS quando a janela está oculta — excelente cuidado para aplicativo Electron usado junto a pipelines pesados de mídia.
3. **Elevação neutra física em `globals.css`**: `--shadow-card`, `--shadow-popover` e `--shadow-modal` com realce interno de 1px já evitam o visual de "cartão brilhante neon".
4. **Arquitetura de produção honesta no AI Studio**: métricas de progresso real, reconciliação de faturamento, separação conceitual entre GPU paga (ComfyUI LTX-2.3) e Google Flow gratuito, e indicador de status vivo.
