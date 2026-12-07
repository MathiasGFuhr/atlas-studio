# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Produtores e criadores independentes de videoclipes musicais com IA** (especialmente música gospel/worship, sertanejo, pop e projetos independentes no Windows desktop): criam clipes completos a partir de uma música pronta (MP3/WAV) e letra, controlando direção criativa, consistência de elenco/cenários, cenas de performance (lipsync) e B-roll cinematográfico até a montagem final.
- **Operadores de canal e pequenas equipes de criação musical**: gerenciam múltiplos canais, calendário editorial, tarefas, ideias, capas, cortes/shorts, prompts reutilizáveis e operação diária no mesmo estúdio desktop.

## Product Purpose

O **Atlas Studio** é um estúdio desktop (Electron + React + TypeScript + SQLite local) para produção ponta a ponta de videoclipes musicais com inteligência artificial e operação criativa de canais musicais. Ele existe para transformar uma faixa de áudio e sua letra em um filme coerente — unindo análise musical, direção audiovisual, Bíblia Visual, referências consistentes, storyboard sincronizado à letra, produção de mídia (Google Flow / Veo 3 para frames e B-roll; RunPod ComfyUI LTX-2.3 para performance/lipsync), editor nativo com timeline/legendas/efeitos e exportação em FFmpeg local.

Sucesso significa o criador conduzir uma produção inteira com clareza de estágio, telemetria transparente de consumo (GPU RunPod com teto de US$ 1,11/h por Pod vs. Google Flow), consistência visual entre cenas, controle humano antes de cada etapa irreversível e zero aparência de ferramenta genérica ou caixa-preta confusa.

## Positioning

Diferente de geradores avulsos de vídeo ou editores genéricos na nuvem, o Atlas Studio orquestra a produção musical inteira em uma única bancada local no Windows — separando rigorosamente **cenas de performance/banda** (lipsync local/RunPod ComfyUI LTX-2.3) de **cenas B-roll** (Google Flow / Veo 3), mantendo memória visual persistente do artista/projeto (Bíblia Visual + fichas de referência) e entregando montagem final no próprio editor nativo sem depender de nuvem proprietária para os arquivos do projeto.

## Operating Context

- **Ambiente**: aplicativo desktop Windows empacotado em Electron (`dist/` + `dist-electron/`), usado em sessões longas (1–4h) em monitores de 1366×768 até 3840×2160 (incluindo janelas reduzidas e notebooks 14–15").
- **Workflows principais**:
  1. Abertura cinematográfica ("A Primeira Nota") e Sala de Estreia / Home.
  2. **Clipe com IA (AI Studio)**: Hub de projetos → Wizard de criação → Análise Musical → Direção Criativa & Bíblia Visual → Referências (elenco, figurino, cenários) → Storyboard sincronizado → Produção de Mídia (frames, vídeos B-roll no Flow, vídeos de performance/lipsync no ComfyUI com telemetria de consumo) → Editor → Exportação.
  3. **Estúdio operacional**: Prompts, Cortes/Música, Capas, Lipsync, Flow, Editor nativo (`/editor/:id` com timeline e preview), Ideias, Shorts, Canais, Chat de Equipe, Tarefas, Financeiro e Configurações.
- **Idioma**: interface primária em português brasileiro (`pt-BR`), com termos técnicos do ofício apenas onde agregam precisão (ex.: B-roll, Storyboard, Lipsync, BPM, LTX-2.3, Veo 3).

## Capabilities and Constraints

- **Stack confirmada**: Electron 37, React 19, TypeScript 5.9, Tailwind CSS v4 (`@tailwindcss/vite`), React Router 7, Lucide Icons, PixiJS / Motion / GSAP no editor, SQLite (`sql.js`) e FFmpeg local no processo principal.
- **Restrição de runtime**: ferramentas de desenvolvimento visual (como Impeccable) pertencem exclusivamente ao fluxo de engenharia (`.agents/`, `.impeccable/`, docs) e **nunca** entram em `package.json`, `dist/` ou `dist-electron/`.
- **Restrição offline/local**: assets de marca e fontes (`Archivo` nas telas de trabalho, `Instrument Serif` na abertura) já são locais em `src/renderer/assets/`; a eliminação da dependência externa de Google Fonts para `Inter` está mapeada no Visual Renaissance (concluída em `integ/beta-unified`, pendente de unificação nesta branch).
- **Segurança de produção**: operações em GPU RunPod/ComfyUI respeitam o teto absoluto por hora de Pod (US$ 1,11/h) com telemetria somente leitura de consumo (créditos Flow e US$ RunPod); fluxos destrutivos e sobrescritas de estado precisam de confirmação clara.
- **Contexto de branch**: `codex/desenvolvimento-local` mantém a linha de desenvolvimento local; o projeto **Visual Renaissance** (Etapas 1–8) consolidou evoluções visuais em `integ/beta-unified` que servem como referência arquitetural para convergência controlada.

## Brand Commitments

- **Nome e assinatura aprovados**: **Atlas Studio** — *"Toda música merece um filme."*
- **Identidade vinculante: Partitura** (aprovada em 7 de dezembro de 2026, substitui o Atlas Noir nas telas de trabalho). As regras estão em [DESIGN.md](DESIGN.md): o tempo da música é o layout, a interface é cinza neutro e só os trechos da canção têm cor, uma família tipográfica (`Archivo`), filete no lugar de caixa. Prevalece sobre recomendações genéricas de ferramentas externas. Nenhuma refatoração pode reintroduzir superfície tingida, cor de marca na interface ou uma segunda família nas telas de trabalho.
- **Abertura "A Primeira Nota"**: mantém identidade própria (ouro, esmeralda, `Instrument Serif`), restrita a `src/renderer/components/cinematic/`.
- **Ativos reais no repositório**:
  - Marca: `src/renderer/assets/brand/logo-mark.optimized.png`, `logo-horizontal.optimized.png`, `logo-ai.optimized.png`
  - Abertura cinematográfica aprovada (`a9bebc8`): `src/renderer/assets/intro/a-primeira-nota.mp4`, `a-primeira-nota-final.jpg`, `atlas-lockup.webp`, `sala-de-estreia.jpg`
  - Tipografia local (OFL): `src/renderer/assets/fonts/archivo/` (telas de trabalho) e `src/renderer/assets/fonts/instrument-serif/` (abertura)

## Evidence on Hand

- Telas de produção e código-fonte do renderer em `src/renderer/pages/` e `src/renderer/components/`.
- Design system de tokens em `src/renderer/styles/globals.css`, experiência cinematográfica aprovada em `src/renderer/components/cinematic/cinematic.css` e `docs/cinematic/STATUS.md`, e catálogo do AI Studio em `src/renderer/components/aiStudio/studio/studioDesign.tsx`.
- Documentação de arquitetura e status do projeto em `AGENTS.md` e `ATLAS-STATUS.md`.
- **Ausências que não devem ser fabricadas**: não inventar depoimentos de clientes, métricas de mercado, selos de premiação ou números de usuários.

## Product Principles

1. **O filme e a música lideram; a interface recua**: superfícies calmas e precisas mantêm o foco nas imagens, cenas, letra e timeline, evitando ruído decorativo.
2. **Clareza operacional antes de espetáculo**: nas telas de trabalho (`Operate`), legibilidade, previsibilidade de estado, separação Performance vs. B-roll e controle de custo vencem qualquer ornamento.
3. **Preservar a autoria do Atlas Studio**: cada tela deve parecer parte de um estúdio cinematográfico brasileiro autoral — nunca um template SaaS genérico de IA.
4. **Progresso honesto e recuperável**: operações assíncronas longas (Flow, ComfyUI, Whisper/FFmpeg, exportação) devem sempre mostrar etapa real, fila, falhas recuperáveis e ações seguras.
5. **Ergonomia para sessões longas em desktop**: contraste confortável em tema escuro profundo, densidade equilibrada, atalhos claros e respeito estrito a `prefers-reduced-motion`.

## Accessibility & Inclusion

- Conformidade alvo **WCAG 2.1 AA** em contraste de texto normal (≥ 4.5:1) e grande/UI (≥ 3:1) sobre todas as superfícies escuras (`bg`, `card`, `elevated`, `input`).
- Navegação por teclado com foco visível consistente (`:focus-visible`), semântica nativa (`button`, landmarks, `aria-label` em controles icônicos) e respeito obrigatório a `prefers-reduced-motion: reduce` (além da pausa automática de animações quando a janela Electron está oculta via `html[data-atlas-hidden]`).
- Piso tipográfico mínimo de **12px** (com meta de eliminação de microtextos de 9–11px herdados em telas legadas).
