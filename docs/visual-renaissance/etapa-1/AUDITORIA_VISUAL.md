# Atlas Studio — Visual Renaissance · Etapa 1: Auditoria visual da interface atual

Data: 2026-12-02 · Branch `feat/atlas-visual-renaissance` · Worktree `C:\Projetos\AtlasStudio-wt-renaissance`
Base: `integ/beta-unified` @ `6585cf6` (último commit; trabalho NÃO commitado do Codex na `wt-unified` não entra aqui).

> Escopo desta etapa: **somente auditoria**. Nenhuma tela, estilo ou componente de produção foi alterado.
> O que entrou na branch: este documento, as capturas e as ferramentas de captura (`scripts/visual-audit/`).

---

## 1. Documentação e base canônica

| Documento | Situação na base `integ/beta-unified` |
|---|---|
| `ATLAS-STATUS.md` | existe (342 linhas, foco em pipeline/LTX/Flow; nenhuma seção de design) |
| `AGENTS.md` | **não existe** (nem na `wt-unified`, nem na `wt-cinematic`) |
| `ARCHITECTURE.md` | **não existe** |
| `CHANGELOG.md` | **não existe** |
| `ROADMAP.md` | **não existe** |
| `KNOWN-ISSUES.md` | **não existe** |
| `docs/ATLAS_AI_STUDIO_DOCUMENTO_MESTRE.md` | existe — documento mestre do AI Studio (produto), não cobre identidade visual |

**Base canônica.** A linha do Beta é `integ/beta-unified` (worktree `C:\Projetos\AtlasStudio-wt-unified`), 129 commits à frente de
`main` (release 2.0.27). A abertura cinematográfica vive em `feat/atlas-cinematic-first-experience` (`a9bebc8`), que parte de
`feat/atlas-ai-studio` (`12b0abb`) — **não** da linha do Beta: as duas divergem em `3db5fb2` (1 commit de docs de um lado, 43 do
outro). A Etapa de integração da abertura com a interface terá de trazer esses 7 commits para cima da base do Beta.

**Trabalho não commitado do Codex na `wt-unified` (afeta a base visual).** No momento da auditoria havia 76 arquivos modificados
sem commit, entre eles exatamente as telas auditadas: `AiStudioPage.tsx`, `AiStudioProjectHub.tsx`, `AiStudioReferencesTab.tsx`,
`FlowAccountCapabilitiesPanel.tsx`, `StudioCreationWizardModal.tsx`, `StudioCreativeDirectionModule.tsx`, `StudioEditingModule.tsx`,
`StudioExportModule.tsx`, `StudioHubView.tsx`, `StudioMediaProductionModule.tsx` (+ `studioDomain.ts`, orquestrador, serviços de lote,
migrações). Só no renderer são 26 arquivos, **+6.510 / −922 linhas** (`StudioHubView` +1.078, `studioDomain.ts` +1.664,
`StudioCreationWizardModal` +659, `StudioCreativeDirectionModule` +603, `StudioWorkspaceShell` +301, `globals.css` +25) e 2 componentes
novos sem rastreio (`StudioHubOccurrencesDrawer.tsx`, `StudioStoryboardPlanningProgress.tsx`). **Consequência:** as capturas retratam o último commit (`6585cf6`); quando esse trabalho for commitado, Hub, assistente de
Nova produção e módulos do workspace podem mudar. A Etapa 2 deve partir de uma base re-sincronizada e repetir as capturas desses módulos
(o roteiro é reexecutável: seção 3).

## 2. Identidade da abertura cinematográfica ("A Primeira Nota")

Fontes: `C:\Projetos\AtlasStudio-Brand\` (masters, kit) e `C:\Projetos\AtlasStudio-wt-cinematic\` (integração no app).

### 2.1 Ativos

| Ativo | Local | Observação |
|---|---|---|
| Filme 16:9 1080p (24 s, 24 fps) | `Brand\kit\film\atlas-studio_a-primeira-nota_16x9_1080p.mp4` (89,7 MB) | master ProRes 422 HQ em `Brand\film\master\` |
| Filme 9:16 1080×1920 | `Brand\kit\film\atlas-studio_a-primeira-nota_9x16_1080x1920.mp4` (100,7 MB) | |
| Filme embarcado no app | `wt-cinematic\src\renderer\assets\intro\a-primeira-nota.mp4` (16,7 MB, H.264 1080p) | + quadro final `a-primeira-nota-final.jpg`, plate `sala-de-estreia.jpg`, `atlas-lockup.webp` |
| Assinatura em vídeo (16:9, 1:1, 9:16) | `Brand\kit\video\atlas-assinatura_*.mp4` | end card animado |
| End card estático 4K (16:9, 1:1, 9:16) | `Brand\kit\stills\endcard_*_4_4.png` | 2560×1440 no 16:9 |
| Logotipo (camadas com alfa) | `Brand\brand\logo\logo-{atlas,studio,mark,subline,lockup}_alpha.png` + versões `_x4` | original não existe acima de 872 px; ampliação 4× fiel **aguarda aprovação** como arquivo oficial |
| Som — "Assinatura Órbita" | `Brand\kit\audio\assinatura-orbita.{wav,mp3,opus}` | 4 notas A3–E4–B4–C#5, intervalo de 7 quadros; filme em Lá maior, 72 bpm |
| Trilha do filme (stems) | `Brand\audio\provisional\` | música, percussão, efeitos, assinatura; cue sheet com marcadores |
| Fonte de display | Instrument Serif Regular + Italic (OFL), **local** em `wt-cinematic\src\renderer\assets\fonts\instrument-serif\` | na base do Beta a mesma fonte vem do Google Fonts em tempo de execução |

### 2.2 Paleta — validada contra os originais

Validação por amostragem de pixels (PIL) do end card 4K, do quadro final do filme e das camadas do logotipo, e por busca nos fontes:

| Papel | Cor | Evidência nos originais | Presença na base do Beta |
|---|---|---|---|
| Noite profunda | `#030809` | canto do end card = `(3,8,9)` exato; 82 % dos pixels do end card a ΔE < 20 | só em `WelcomeSplash`/`WelcomePremiereV2`; **não é token** |
| Fundo do app | `#0D1218` | 77 % dos pixels do quadro final do filme a ΔE < 20, distância mínima 0 | `--color-bg` ✔ |
| Esmeralda | `#35BF9B` | presente no logotipo (faixa esquerda do "A") e na luz de recorte | `--color-accent` ✔ (é o acento dominante de toda a UI) |
| Ouro escovado | `#D8B46E` | brilho do logotipo e flare (dist. mín. 2–5) | **não é token**; só em `QuickPromptLibrary`, `WelcomeSplash`, `WelcomePremiereV2` |
| Ouro claro | `#E6C788` | idem (dist. mín. 2–3) | **não é token** (aparece pontualmente em `globals.css`) |
| Marfim de realce | `#FFF3D1` | núcleo opaco das camadas do logotipo: média `#FEF0B9`–`#FFF4C4`; 16 % dos pixels do lockup a ΔE < 20 | **não é token** |

Conclusão: as seis cores estão corretas. Na interface atual só `#0D1218` e `#35BF9B` são tokens; o ouro e o marfim — metade da
assinatura da marca — existem apenas em telas de boas-vindas. O "amarelo de alerta" da UI (`--color-warning: #E5B65C`) é o tom mais
próximo do ouro e hoje carrega semântica de problema, o que conflita com o ouro como cor de marca.

### 2.3 Linguagem de movimento e tipografia da abertura (`cinematic.css`)

- Easing único `cubic-bezier(0.22, 0.8, 0.2, 1)`; dissoluções 420–700 ms; voo do logo para o cabeçalho 900 ms; entrada escalonada
  640 ms com atraso por item (`--d`).
- Título em Instrument Serif `clamp(40px, 5.4vw, 76px)`, tracking −0,01 em; kickers em caixa alta 11 px com tracking 0,32 em; corpo 14–16 px.
- Nunca preto puro; primeiro e último quadro = `#0D1218` (sem flash); `prefers-reduced-motion` com versão estática.
- Sala de Estreia: programa em três atos, "Ficha técnica" das integrações, "Em cartaz" com projetos recentes.

Esta é a régua de qualidade das próximas etapas: ritmo lento e confiante, poucos elementos, serifada como voz da marca, ouro
como luz (não como alerta), esmeralda como ação.

## 3. Método e isolamento

O app real não foi aberto contra nenhum perfil real: o login é Supabase (não digito senhas) e o processo principal carrega o
orquestrador, a fila persistente e o cliente do FlowPilot (porta 47820), que **não podem** ser tocados. Por isso:

1. **Dados reais, cópia isolada.** Uma cópia do backup automático
   `AtlasStudio-Piloto\user-data\backups\atlas-studio-schema-70-to-71-2026-12-02T06-31-10-552Z.db` (o último estado com as 4
   produções — ver seção 7) foi carregada **em memória** pelo próprio código do processo principal
   (`AiStudioProductionOrchestrator.listHubData` / `getWorkspaceSnapshot`) em `scripts/visual-audit/workspaceFixture.extract.ts`,
   com `fetch`, `http`, `https` e `net` bloqueados no processo. Resultado: hub + 4 workspaces + canal + identidade visual do artista
   (`getArtistIdentityWorkspace`) exatamente no formato que o renderer recebe (fixture fora do repositório, por conter dados de produção).
2. **Renderer real, API simulada.** `scripts/visual-audit/vite.audit.config.ts` serve o renderer da branch (mesmo código, mesmo CSS)
   com `mocks/mockApi.ts` + `auditMockApi.ts`: leitura vem das fixtures; **toda ação que muda dados é recusada**. Cenários por URL:
   `?audit=real|empty|loading|error` e `?first=1` (primeiro acesso: estreia, saudação, tours). Mídias `atlas-media://` são servidas
   somente leitura (GET) a partir de pastas permitidas.
3. **Captura no Chromium do app.** `scripts/visual-audit/capture.cjs` roda no Electron 37.10.3 / Chromium 138 do projeto, janela
   offscreen em escala 1:1, userData temporário, rede bloqueada exceto a prévia local, Google Fonts e flagcdn (que o app real também
   carrega). Cliques são eventos reais de mouse. Saída JPEG q88 + `manifest.json` (URL, viewport, passos não encontrados, erros de console).

Reexecutar (com a prévia no ar):

```powershell
npx vitest run --config scripts/visual-audit/vitest.audit.config.ts   # com AUDIT_DB_COPY e AUDIT_FIXTURE_OUT
npx vite --config scripts/visual-audit/vite.audit.config.ts           # com AUDIT_FIXTURE e AUDIT_MEDIA_ROOTS
npx electron scripts/visual-audit/capture.cjs --out docs/visual-renaissance/etapa-1/capturas --matrix   # ou --only <prefixos>
node scripts/visual-audit/merge-manifests.mjs docs/visual-renaissance/etapa-1/capturas        # junta manifestos parciais
```

**Limites honestos.**
- As capturas mostram o renderer, não a janela nativa (sem barra de título do Windows). Integrações (Codex, Antigravity, FlowPilot,
  RunPod) aparecem como "não conectado", porque a API simulada não as alcança — esses estados de configuração são reais, mas não
  representam o Beta conectado.
- 3840×2160 foi capturado a 100 % de escala (pior caso). No Windows, 4K costuma rodar a 150–200 %, o que equivale a
  2560×1440 / 1920×1080 em pixels CSS — também capturados.
- **Mídias das produções ausentes no disco** (seção 7): só existem as pranchas e recortes do artista (pasta do canal) e os áudios.
  Referências que reaproveitam essas pranchas aparecem com imagem; capas, demais referências, frames e vídeos aparecem como
  "Sem imagem cadastrada". Isso também é um estado real da interface (mídia ausente) e foi auditado como tal (E2).
- O Beta Piloto não tem mais produções do Clipe com IA (o usuário as excluiu de propósito; seção 7). Por isso a fonte foi uma cópia
  isolada do backup anterior à exclusão, não o banco ativo.

## 4. Inventário

### 4.1 Telas e estados capturados

**130 capturas** (75 combinações cena × resolução), em `docs/visual-renaissance/etapa-1/capturas/<resolução>/` — `hd` 1366×768, `fhd` 1920×1080, `qhd` 2560×1440,
`uhd` 3840×2160. Todas as cenas existem em `fhd`; as telas-chave (marcadas ◆) existem nas quatro resoluções. O `manifest.json` registra, para
cada captura, a URL, os passos não encontrados e os erros de console.

| Área | Rota | Estados capturados (arquivo) |
|---|---|---|
| Primeiro acesso — Estreia 2.0 | `#/` (`?first=1`) | `01-primeiro-acesso-estreia-2-0` (entrada), `…-fim` (CTA "Entrar no Atlas Studio") |
| Tour do produto | `#/configuracoes` (`?first=1`) | `51-tour-produto` |
| Home / dashboard ◆ | `#/` | `02-home-dashboard`, `…-rolagem-meio`, `…-rolagem-fim` |
| Shell: menu "Novo" | barra superior | `03-menu-novo` |
| Shell: notificações | barra superior | `03-notificacoes` |
| Shell: monitor de processos | barra superior | `03-monitor-agentes` |
| Shell: conta | barra superior | `03-menu-conta` (o avatar leva direto às Configurações; não há menu) |
| Shell: busca global | barra superior | `03-busca-global` (estado "digite pelo menos 2 letras") |
| Shell: barra lateral recolhida | lateral | `03-sidebar-recolhida` |
| Shell: tooltip da lateral | lateral | `03-tooltip-sidebar` |
| Shell: chat do Atlas | botão flutuante | `03-chat-atlas` |
| Hub "Clipe com IA" ◆ | `#/musica/clipe-ia` | `10-hub-producoes-grade`, `…-rolagem`, `10-hub-producoes-lista` |
| Hub — vazio / carregando / erro | idem (`?audit=…`) | `11-hub-vazio`, `11-hub-carregando`, `11-hub-erro` |
| Nova produção (assistente, 4 etapas) ◆ | modal no Hub | `12-nova-producao-1-musica`, `…-2-direcao`, `…-3-provedores` (+ rolagem), `…-4-resumo` |
| Workspace — Visão Geral ◆ | `#/musica/clipe-ia/:runId` | `20-ws-visao-geral` (+ meio, fim) |
| Workspace — Análise Musical | aba | `21-ws-analise-musical` (+ rolagem) |
| Workspace — Direção Criativa (conceitos) | aba | `22-ws-direcao-criativa-conceitos` (+ rolagem) |
| Workspace — Referências Visuais / Bíblia Visual ◆ | aba | `23-ws-referencias-biblia-visual` (+ rolagem) |
| Workspace — Storyboard ◆ | aba | `24-ws-storyboard` (+ rolagem) |
| Workspace — Produção de Mídia ◆ | aba | `25-ws-producao-midia` (+ rolagem) |
| Workspace — Edição / timeline | aba | `26-ws-edicao-timeline` (+ rolagem) |
| Workspace — Exportação | aba | `27-ws-exportacao` (+ rolagem) |
| Workspace — Configurações da produção | modal | `28-ws-configuracoes-producao` (+ rolagem) |
| Workspace — ação recusada (erro) | toast/erro | `29-ws-erro-acao-somente-leitura` |
| Workspace — carregando / erro ao carregar | `?audit=…` | `29-ws-carregando`, `29-ws-erro-carregar` |
| Segunda produção ("O Primeiro Choro do Rei") | workspace | `30-ws2-primeiro-choro-visao-geral`, `30-ws2-primeiro-choro-referencias` |
| Música: projetos, cortes, capas, prompts, Flow, Lipsync | `#/musica/*` | `40-musica-*` |
| Canais, agenda | `#/canais*` | `41-canais`, `41-canais-agenda` |
| Biblioteca de artistas (identidade do artista) | `#/canais/:id/identidade` | `41-biblioteca-artista-identidade` (+ rolagem: integrantes extraídos, versões anteriores) |
| Editor, Shorts, Ideias, Tarefas, Equipe, Financeiro | rotas próprias | `42-*` |
| Configurações / integrações ◆ | `#/configuracoes` | `50-configuracoes` + 4 rolagens |

Não capturáveis nesta montagem (registrados como lacuna): `<select>` nativos abertos (o Chromium desenha o menu fora da página),
diálogos nativos do Windows (escolher arquivo/pasta) e a barra de título nativa.

### 4.2 Componentes e padrões (código, base `6585cf6`)

| Medida | Valor | Leitura |
|---|---|---|
| Arquivos `.tsx` no renderer | 194 (160 componentes, 26 páginas), 83,4 mil linhas | 15 arquivos acima de 1.200 linhas (`ArtistIdentityPage` 3.156, `LipSyncRefsPage` 3.001, `EditorPage` 2.530…) |
| Sistemas de componentes | **dois em paralelo**: global (`Button`, `Card`, `Modal`, `StatusBadge`, `Input`, `Select`) em 78 arquivos, e `studioDesign.tsx` (`StudioButton`, `StudioModal`, `StudioStatusBadge`, `StudioPanel`, `StudioDrawer`, `StudioDropdownMenu`…) em 15 | mesmo papel, dois desenhos |
| `<button>` cru | 645 ocorrências | a maior parte do estilo de botão é refeita à mão |
| Tamanhos de fonte arbitrários | 1.403 `text-[Npx]`; 12 tamanhos distintos (9 / 9,5 / 10 / 10,5 / 11 / 11,5 / 12 / 12,5 / 13 / 15 / 17 / 22 px) | 779× 11 px e 468× 10 px: a interface é predominantemente microtexto |
| Cores fixas em `.tsx` | 298 ocorrências, 90 hex distintos | fora dos tokens de `globals.css` |
| Tokens de cor (`globals.css`) | 30; acento esmeralda `#35BF9B`; fundo `#0D1218` | sem tokens de ouro, marfim ou noite profunda |
| Keyframes CSS | 50 em `globals.css` (1.211 linhas) | + `motion`, `gsap`, `animejs`, `lottie`, `pixi`, `tsparticles` instalados (6 bibliotecas de animação) |
| Fontes | Inter + Instrument Serif via Google Fonts em tempo de execução (`main.tsx`) | sem rede, cai para Segoe UI/Times |
| Acessibilidade | 186 `aria-label` contra 529 `title=`; abas de módulo do workspace e vários botões-ícone **sem nome acessível** (verificado na árvore de acessibilidade) | |
| Diálogos | `Modal`/`ConfirmDialog` globais + `StudioModal`/`StudioDrawer` + diálogos próprios (`WelcomePremiereV2`, `ProductTour`, `GlobalSearch`…); 2 `window.confirm/alert` | |

### 4.3 Fluxos principais

1. **Primeiro acesso:** login → Estreia 2.0 (vídeo + "Entrar no Atlas Studio") → saudação do dia → tour do produto → Home.
   Na linha cinematográfica isso vira: filme "A Primeira Nota" → passagem → Sala de Estreia.
2. **Produzir um clipe com IA:** Home/"Novo projeto" ou Hub → "Nova produção" (4 etapas: música e artista → direção artística →
   IA e provedores → automação e resumo) → workspace com 8 módulos em abas (Visão Geral → Análise Musical → Direção Criativa →
   Referências Visuais → Storyboard → Produção de Mídia → Edição → Exportação).
3. **Acompanhar produções:** Hub com contadores por status, filtros, grade/lista, cartões com progresso, custo e tempo.
4. **Produção manual:** Música (projetos, faixas/cortes, capas, prompts, Flow, Lipsync), Editor, Shorts.
5. **Operação:** Canais (calendário, agenda, publicados, identidade do artista), Tarefas, Ideias, Equipe/chat, Financeiro.
6. **Configurações e integrações:** Codex, Antigravity, sistema, áreas, introdução/tutoriais, conta, projeto, IA, ComfyUI/RunPod,
   atualizações.

## 5. Problemas encontrados

Gravidade: **A** = quebra a confiança ou bloqueia a tarefa · **B** = atrapalha todo dia · **C** = acabamento.
Cada item aponta a captura (pasta `capturas/fhd/`, salvo indicação).

### 5.1 Identidade — a interface não é a mesma marca da abertura

| # | G | Problema | Evidência |
|---|---|---|---|
| I1 | A | **Duas marcas.** A abertura vende "noite profunda + ouro escovado + esmeralda + serifada"; a interface é um painel SaaS verde-água genérico. O ouro só existe no logotipo da lateral e na foto do herói da Home. | `01-*` × `02-home-dashboard`, `20-ws-visao-geral` |
| I2 | A | **Ouro = alerta.** O único tom quente da UI é `--color-warning` (âmbar), usado para "Pausada", "atenção" e barras de QC a 93–96 %. Quando o ouro virar cor de marca, os dois vão colidir. | `20-ws-visao-geral` (barras âmbar), cartões do Hub |
| I3 | B | **Três imagens-símbolo diferentes**: estátua de Atlas segurando o globo (Home, Financeiro), estúdio com mesa de som e fones (fundo da lateral), filme "A Primeira Nota" (abertura). Nenhuma conversa com as outras. | `02-home-dashboard`, `42-financeiro`, lateral em todas |
| I4 | B | **Serifada sem regra.** Instrument Serif aparece em "Bom dia", nos títulos de cartões da Home ("Fusos horários", "Agenda do canal"), em "Biblioteca de Prompts" e em "Financeiro"; o resto usa Inter. Títulos de página variam entre serifa itálica, sans normal ("Configurações", "Capas"), sans em caixa alta ("EDITOR", "SHORTS STUDIO") e cartão-herói ("Biblioteca de Prompts"). | `02-*`, `40-musica-prompts`, `42-editor-projetos`, `42-shorts`, `42-financeiro`, `50-configuracoes` |
| I5 | B | **Fontes pela rede.** Inter e Instrument Serif vêm do Google Fonts em tempo de execução; offline o app troca para Segoe UI/Times. A linha cinematográfica já empacota a Instrument Serif localmente. | `src/renderer/main.tsx` |
| I6 | C | O logotipo da lateral é o lockup completo, com a linha "CENTRAL DE PRODUÇÃO MUSICAL" em ~6 px (ilegível); recolhida, vira um "A" sem respiro. | lateral; `03-sidebar-recolhida` |

### 5.2 Hierarquia e excesso de informação técnica

| # | G | Problema | Evidência |
|---|---|---|---|
| H1 | A | **A sala de máquinas está na vitrine.** Storyboard e Produção de Mídia abrem com "Filas independentes · Imagens → QC → Veo → Download → LTX-2.3", "FlowPilot: 1 sessão ativa", "Watchdog ativo (1 job remoto monitorado sem duplicação)", "Veo 3.1 - Lite (Lower Priority)", "Permitir criar Pod temporário RunPod", "Usar Network Volume persistente", "Preset LTX-2.3 HQ-A (1600×896)", "0 créd. upscale". Isso é telemetria de engenharia, não direção de clipe. | `24-ws-storyboard`, `25-ws-producao-midia` |
| H2 | A | **Erros crus nos cartões.** O Hub mostra em vermelho mensagens internas: "[infra/Provedor] Referência 'ref-comp-01-passarela_lateral_vidro' não encontrada no motor de…", "[infra/Provedor] A modalidade 'Nano Banana 2.1' cobrou 5 crédito(s) no Google Flow apesar de esperada gratuita…", "[infra/Provedor] Isolamento entre produções violado…". | `10-hub-producoes-grade` |
| H3 | A | **Estado contraditório.** A produção está "Pausada" e, no mesmo topo, aparece "Atividade em andamento — Gerando a referência visual 'B05' · Processando no provedor · 45 %", enquanto o módulo de referências diz "17/17 aprovadas". A tela não sabe dizer o que está acontecendo. | `20-ws-visao-geral`, `25-ws-producao-midia` |
| H4 | B | **Números que brigam.** "Créditos Google Flow 75 créd." e, logo abaixo, "Saldo Google Flow: Não consultado"; "Custo RunPod US$ 0.00" ao lado de "Custo desconhecido" em laranja; "Auditoria detalhada de contadores… 91 job(s) registrados · 5 tentativa(s) falha/liberada". | `20-ws-visao-geral-rolagem-*` |
| H5 | B | **Tudo tem o mesmo peso.** A Visão Geral empilha blocos de cartões iguais (atividade, 4 KPIs, atenção, 11 frentes, custos, auditoria, últimas atividades, timeline) e nenhum é "o" foco. O Hub repete o padrão com 6 contadores, quase todos 0. | `20-ws-visao-geral*`, `10-hub-producoes-grade` |
| H6 | B | **Microtexto dominante.** São 1.247 usos de 10–11 px; rótulos de KPI, metadados de cartões e trilhas de status ficam abaixo do confortável a 1080p e ilegíveis a 4K/100 %. | todas; `uhd/*` |
| H7 | B | **Jargão em Configurações.** Token Hugging Face, "nó 269 · nó 276 · nó 340:319", o comando `irm https://antigravity.google/cli/install.ps1 \| iex`, a URL `…-8188.proxy.runpod.net`, "Auto-approval", "Execução Silenciosa & Diagnóstico Técnico (Antigravity, Codex, FlowPilot, MCP, FFmpeg, Whisper e OCR)". | `50-configuracoes-rolagem-*`, `03-monitor-agentes` |
| H8 | C | Alerta vermelho permanente "O modelo 'Nano Banana Pro' não está disponível…" no meio de um formulário de configurações. O mock não conecta ao Flow, mas o desenho do alerta é o mesmo de um erro grave. | `50-configuracoes-rolagem-2` |
| H9 | B | **Biblioteca de artistas fala de arquivos, não de artista.** Regras de nome (`characterSheet.png`, `bandSheet.png`), "OCR offline ativo (nomes/funções lidos)", "Original: 1672×941px" e o caminho completo do disco (`C:\Projetos\AtlasStudio-Pilotortist-daniel-de-jesus\…`) aparecem ao lado das pranchas; 8 abas de categorias. | `41-biblioteca-artista-identidade*` |
| H10 | A | **Nova produção pede decisões de infraestrutura ao músico.** A etapa 3 ("IA e provedores") mostra "LTX-2.3 High Quality HQ-A · 1600×896 (VAE Decode Tiled) · 22B Dev FP8 + LoRAs", "40,01 GiB · modelos públicos (sem HF_TOKEN obrigatório)", "GPU preferencial (RunPod)", "Network Volume persistente", "Gerenciamento automático de Pod temporário". Já as etapas 2 (estilo, formato, proporção) e 4 (Guiado × Autônomo + resumo) falam a língua do usuário. | `12-nova-producao-3-provedores*`, `12-nova-producao-2-direcao`, `12-nova-producao-4-resumo` |

### 5.3 Navegação e fluxo

| # | G | Problema | Evidência |
|---|---|---|---|
| N1 | A | **O fluxo principal não está no "Novo".** O menu "Novo" oferece Projeto de Música, Canal e Tarefa, mas não "Nova produção (Clipe com IA)", que é o coração do produto. | `03-menu-novo` |
| N2 | B | **Até 15 destinos na lateral, sem hierarquia.** Prompts, Cortes, Capas, Lipsync, Flow, Editor, Ideias e Shorts têm o mesmo peso que "Clipe com IA". Chat, Tarefas e Financeiro só aparecem quando a área existe, e a lista muda de tamanho. | lateral em todas |
| N3 | B | **Dois "Configurações".** O avatar da barra superior leva direto a Configurações (não há menu de conta), e o workspace tem "Configurações da produção" com outro desenho. | `03-menu-conta`, `28-ws-configuracoes-producao` |
| N4 | B | **As abas de módulo do workspace não têm nome acessível** (leitores de tela leem só "botão"). A 1366 px elas cabem, mas os rótulos do pipeline do Storyboard truncam ("Qualidade (…", "Vid…", "Preparo L…"). | árvore de acessibilidade; `hd/24-ws-storyboard` |
| N5 | — | ~~O seletor de canal some e reaparece~~ — **descartado na errata (5.8)**: era corrida de carregamento da API simulada; no app o seletor aparece em todas as rotas quando há canal. | — |
| N6 | C | "Criar canal" fica centralizado na barra superior: um atalho secundário na posição mais nobre. | barra superior |

### 5.4 Estados vazio / carregando / erro / mídia ausente

| # | G | Problema | Evidência |
|---|---|---|---|
| E1 | A | **Erro que parece vazio.** *(corrigido na errata — ver 5.8)* Quando a leitura do Hub falha, aparece um aviso de 9 s e o Hub mostra contadores zerados e "Nenhuma produção criada ainda": parece que as produções sumiram. No workspace, a falha vira "Produção não encontrada ou inacessível", sem "Tentar de novo". | `11-hub-erro`, `29-ws-erro-carregar` |
| E2 | A | **Mídia ausente vira "Sem imagem cadastrada".** `AiStudioMediaPreview` usa o mesmo texto para "nunca gerada" e para "arquivo sumiu do disco" (`failed`). Com as pastas das produções ausentes, Hub, Referências e Storyboard viram grades de retângulos pretos idênticos, e o usuário não fica sabendo que perdeu arquivos. | `10-hub-producoes-grade`, `23-ws-referencias-rolagem`, `24-ws-storyboard*` |
| E3 | B | **Carregando sem desenho comum.** O Hub mostra tela vazia + linha de 2 px no topo; o workspace mostra spinner + "Carregando workspace de produção…". Nenhum dos dois usa esqueleto do conteúdo. | `11-hub-carregando`, `29-ws-carregando` |
| E4 | B | **Estados vazios com quatro desenhos**: cartão pequeno centralizado (Flow, Canais), painel de altura total (Lipsync), bloco com passos numerados (Cortes), linha de texto simples (Agenda). | `40-musica-*`, `41-canais-agenda` |
| E5 | C | Home de conta nova: 4 KPIs em 0, "Atividade recente — Sem movimento", "Tarefas — Nenhuma", "Pipeline — Nada". São quatro vazios na primeira tela. | `02-home-dashboard*` |

### 5.5 Consistência de componentes

| # | G | Problema | Evidência |
|---|---|---|---|
| C1 | B | Dois sistemas de componentes (`components/*` × `studioDesign.tsx`), com botões, badges, modais e painéis de desenhos diferentes; 645 `<button>` estilizados à mão. | seção 4.2 |
| C2 | B | Badges de status em 5+ formatos: pílula âmbar "Pausada", pontos coloridos nas abas, chips "Aprovada" / "Frame aprovado", contadores "17/17" em caixa. | `20-*`, `23-*`, `24-*` |
| C3 | B | 90 cores fixas e 12 tamanhos de fonte arbitrários fora dos tokens; o azul `--color-info` aparece em créditos ("75 créd.") como se fosse link. | seção 4.2, `20-ws-visao-geral` |
| C4 | C | O botão flutuante do chat sobrepõe o selo de versão e o "Salvar alterações" das Configurações; o selo "v2.0.27" flutua no canto em todas as telas. | `50-configuracoes-rolagem-fim`, todas |
| C5 | C | A miniatura do cabeçalho do workspace quebra o texto "Sem imagem cadastrada" em 3 linhas cortadas dentro de 40 px. | `20-ws-visao-geral` (canto superior esquerdo) |
| C6 | B | A gaveta "Configurações da produção" espreme os 6 KPIs de custo em colunas de ~40 px: "Nã…", "75 …", "78 …", "US…", "Cu…". | `28-ws-configuracoes-producao` |
| C7 | C | O toast de erro abre no canto superior direito por cima do bloco "Progresso / Retomar" do cabeçalho do workspace. | `29-ws-erro-acao-somente-leitura` |

### 5.6 Responsividade

| # | G | Problema | Evidência |
|---|---|---|---|
| R1 | A | **4K a 100 %**: o layout não escala. O conteúdo vira uma coluna central pequena (largura máxima fixa), o texto de 10–11 px fica ilegível e cerca de 60 % da tela fica vazia. | `uhd/*` |
| R2 | B | **1366×768**: a lateral não cabe. Ideias, Shorts, Canais e Configurações ficam atrás dos cartões fixos "IA do Atlas" e "Atualização"; títulos quebram ("TAREFAS / PENDENTES", "Ver / todas"); a Home vira rolagem longa, com o herói ocupando metade da altura. | `hd/02-home-dashboard*` |
| R3 | C | **2560×1440**: a largura máxima do conteúdo deixa margens laterais grandes na Home e no Hub, enquanto o workspace ocupa toda a largura. As telas não seguem uma grade comum. | `qhd/*` |

### 5.7 Áreas inacabadas ou frágeis

| # | G | Problema | Evidência |
|---|---|---|---|
| U1 | B | Flow: o selo "Modo Simulado (Dev)" aparece na interface do produto. | `40-musica-flow` |
| U2 | B | "Orquestração de Clipe com IA via Codex ainda em desenvolvimento" aparece como opção no assistente de Nova produção. | `StudioCreationWizardModal.tsx:813`, `12-nova-producao-3-*` |
| U3 | C | Home: "Fusos horários" (Alemanha, EUA, Canadá, Europa) ocupa a coluna direita da primeira dobra de um app de produção musical. | `02-home-dashboard` |
| U4 | C | A barra lateral sempre mostra "Atualização · Modo desenvolvimento · Verificar": informação de engenharia fixa no rodapé da navegação. | lateral |
| U5 | C | O assistente "Nova produção" usa o termo "Suno Style" como rótulo de campo e abre num modal de ~760×450 px, com a página inteira desfocada atrás. | `12-nova-producao-1-musica` |
| U6 | C | Canais com um único canal: um cartão de 340 px no canto de uma página vazia; ações "Excluir / Editar / Identidade Visual / Calendário" com quatro estilos de botão. | `41-canais` |

### 5.8 Errata (registrada na Etapa 3, 02/12)

- **E1 reavaliado.** As capturas `11-hub-erro` e `29-ws-erro-carregar` foram tiradas antes de a tela terminar de reagir. Em
  carregamento limpo, o Hub com falha mostra um aviso de 9 s e depois o **Hub vazio** (contadores em 0, "Nenhuma produção criada
  ainda") — mais grave do que "tela em branco", porque sugere perda de dados. O workspace mostra "Produção não encontrada ou
  inacessível". Corrigido na Etapa 3.
- **N5 descartado.** O seletor de canal não depende da rota; a ausência em Editor/Canais/Configurações era corrida da API simulada
  (a lista de canais chegava depois da captura).
- **U4 refinado.** "Modo desenvolvimento" é o rótulo do estado `dev` do atualizador (só em execução não empacotada); o problema
  real é a faixa "Atualização · Verificar" fixa no cartão da IA em todos os estados. Corrigido na Etapa 3.

## 6. O que já funciona e deve ser preservado

- **Base de cor certa.** O fundo `#0D1218` e o esmeralda `#35BF9B` já são os da marca; não é preciso trocar a paleta inteira, só completá-la (ouro, marfim, noite).
- **Análise Musical** é o módulo mais limpo: forma de onda, 6 números grandes, estrutura de cortes e letra alinhada lado a lado. É o modelo de "uma tela, uma tarefa". (`21-ws-analise-musical`)
- **Direção Criativa** apresenta 3 conceitos lado a lado com o escolhido destacado e a Bíblia Visual em índice lateral: boa hierarquia editorial. (`22-ws-direcao-criativa-*`)
- **Referências Visuais e identidade do artista** com mídia real ficam bonitas: grade de imagens grandes, pouco texto por cartão. (`23-ws-referencias-biblia-visual`, `41-biblioteca-artista-identidade`)
- **Segunda produção** ("O Primeiro Choro do Rei") mostra o estado certo: "Produção pausada pelo usuário · os arquivos e o progresso foram preservados", com uma única ação. Esse é o padrão a seguir para H3. (`30-ws2-primeiro-choro-visao-geral`)
- **Edição** avisa mídia ausente ("27 clipe(s) apontam para arquivos inexistentes ou indisponíveis"), ao contrário do Hub e do Storyboard. (`26-ws-edicao-timeline`)
- **Estado vazio do Hub** está correto: ícone, frase, uma ação. (`11-hub-vazio`)
- **Carregamento do workspace** tem spinner + texto. (`29-ws-carregando`)

## 7. Estado do Beta Piloto durante a auditoria (resolvido — exclusão intencional)

Observado em 2026-12-02 ~03:40 (horário local), somente leitura. O banco ativo do Piloto tinha 5 projetos e **nenhuma produção do
Clipe com IA**, e as pastas de mídia das 4 produções tinham ido para a Lixeira. O log do Beta registra 4 `ai_studio.run.deleted`
entre 06:31:55 e 06:32:09 UTC, e **o usuário confirmou que excluiu as 4 produções de propósito**. Não há nada a restaurar.

Para a auditoria, as telas com produção usam a cópia isolada do backup automático
`backups\atlas-studio-schema-70-to-71-2026-12-02T06-31-10-552Z.db` (o último estado com as 4 produções e 27 cenas), como descrito
na seção 3. As próximas etapas devem seguir o mesmo caminho: fixtures ou cópias isoladas, nunca o Beta Piloto.

## 8. Pendências desta etapa

- **Cobertura com dados.** Configurações, integrações e assistente aparecem "não conectados" (a API simulada não alcança Codex,
  Antigravity, FlowPilot e RunPod). Para ver esses painéis conectados, é preciso uma sessão logada no app, feita pelo usuário.
- **Mídia real.** Frames, vídeos e capas das produções excluídas não estão mais nas pastas de origem (seção 7); só as referências do
  artista apareceram com imagem. Para auditar telas com mídia completa, será preciso uma produção nova ou uma cópia isolada com mídia.
- **Não capturados:** `<select>` nativos abertos, diálogos de arquivo do Windows, barra de título nativa, Ideias (a API simulada não
  tem `ideas.list` — a página quebra no mock; no app real ela tem dados), conversa aberta do chat do Atlas.
- **Documentação de projeto ausente:** `AGENTS.md`, `ARCHITECTURE.md`, `CHANGELOG.md`, `ROADMAP.md`, `KNOWN-ISSUES.md`. Não criei
  nenhum deles sem decisão do usuário; a Etapa 2 é um bom momento para criar ao menos `AGENTS.md` com as regras do Renaissance.
- **Base em movimento:** as 6,5 mil novas linhas do Codex no renderer (Hub, assistente, Direção Criativa, shell do workspace,
  `globals.css`) ainda não estão em nenhum commit. Recapturar Hub, assistente e módulos do workspace depois desse commit.
- **Logotipo oficial em alta:** a ampliação 4× ainda aguarda aprovação (pendência herdada da linha cinematográfica).

## 9. Proposta para a Etapa 2 (aguarda autorização)

**Etapa 2 — Fundação do sistema visual ("Atlas Noir"), sem mexer em telas.**

1. Tokens completos em `globals.css`: noite `#030809`, fundo `#0D1218`, superfícies, esmeralda (ação), **ouro/marfim como luz de
   marca separados do âmbar de alerta**, semânticos (sucesso/alerta/erro/informação) e escala tipográfica fechada (substituir os
   12 tamanhos arbitrários por ~6 passos, piso de 12 px).
2. Fontes locais (Inter + Instrument Serif OFL já empacotada na linha cinematográfica), sem Google Fonts em tempo de execução.
3. Movimento: o easing e as durações da abertura (`cubic-bezier(0.22, 0.8, 0.2, 1)`, 240/420/640/900 ms) como tokens, com
   `prefers-reduced-motion`.
4. Um único conjunto de primitivas (botão, badge de status, painel, modal/gaveta, estado vazio/carregando/erro, mídia com
   "arquivo ausente" distinto de "nunca gerado") unificando `components/*` e `studioDesign.tsx`.
5. Uma página interna de referência (catálogo vivo) com as primitivas sobre a paleta, capturada pelo mesmo roteiro desta auditoria.

Entrega: commit local com tokens, fontes e primitivas + capturas do catálogo em 4 resoluções; telas de produto ainda sem migração
(entram a partir da Etapa 3, começando por shell/lateral/Home). Antes, re-sincronizar a base com o commit do trabalho do Codex.
