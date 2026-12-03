# Atlas Studio — Release Studio (Inteligência de Lançamento e Empacotamento Premium)
## Etapa 1: Auditoria dos Prompts Master, Inventário Arquitetural e Arquitetura Proposta

**Data:** 3 de dezembro de 2026  
**Base canônica:** `C:\Projetos\AtlasStudio-dev`  
**Branch:** `codex/desenvolvimento-local` (referência base: `e400151`)  
**Escopo desta execução:** Exclusivamente **Etapa 1** — auditoria dos dois Prompts Master oficiais, auditoria da arquitetura e recursos existentes, pesquisa técnica do vidIQ MCP / SomVibe / YouTube / stack gráfica, definição da arquitetura proposta e mapeamento integral de reuso.  
**Restrições integralmente cumpridas:** zero dependências instaladas (`package.json` inalterado), zero créditos pagos consumidos, zero serviços contratados, zero alteração na instalação oficial, zero cópias concorrentes dos Prompts Master, zero publicação de conteúdo, sem iniciar a Etapa 2 automaticamente.

---

## 1. Resumo Executivo

A auditoria técnica da base canônica (`C:\Projetos\AtlasStudio-dev`) e do banco operacional local do perfil ativo (`%APPDATA%\Atlas Studio\atlas-studio.db`, consultado estritamente em modo somente leitura) confirmou cinco achados fundamentais que orientam toda a arquitetura do **Atlas Release Studio**:

1. **Os dois Prompts Master oficiais foram localizados integralmente no gerenciador de prompts existente (`quick_prompts`)** — e **não** estão hardcoded no código-fonte. O Prompt 1 está cadastrado com o nome `"Titulos"` e o Prompt 2 como `"DIREÇÃO MASTER — THUMBNAILS MUSICAIS COM CONCEITO E IDENTIDADE"`, ambos globais na sub-aba `"prompt Thumb"` e publicados no catálogo `shared_prompts`. O Release Studio consumirá esses registros diretamente via `quickPromptRepository`, com registro imutável de proveniência/hash (`SHA-256` + `updatedAt`) por execução, falhando explicitamente (`MASTER_PROMPT_NOT_FOUND`) se ausentes e jamais criando cópias concorrentes ou substitutos genéricos.
2. **Conflito crítico no motor legado de títulos (`src/shared/antigravity/titleAnalysis.ts`):** o analisador atual gera **notas de 0 a 100** e acopla-se apenas ao Antigravity, contradizendo frontalmente o PROMPT MASTER 1 (*"Proibido usar notas de 0 a 100"*, exigência exclusiva dos 4 filtros binários `PASSOU / FALHOU`). O Release Studio preservará `titleAnalysis.ts` intacto para o calendário legado (reaproveitando apenas os helpers objetivos `computeTitleLocalFacts` e `detectRepeatedOpenings`), construindo o novo **Atlas Title Engine** estritamente fiel ao Master 1.
3. **Infraestrutura de produção e provedores IA altamente reaproveitável:** o Atlas já conta com os 3 provedores oficiais (`ClaudeService` em CLI BYO + API `safeStorage`, `CodexService`, `AntigravityService`) + modo `manual` com bloqueio de troca silenciosa (`EditorAiDirectorService` / `resolveEditingDirectorSelection`), pipeline Google Flow com 3 raias adaptativas (`FlowPilotHttpProvider` + `FlowDispatchGovernor` + `ai_studio_flow_project_bindings`) **já suportando `16:9` e `1:1`**, hierarquia de identidade permanente (`CharacterSheet`, `BandSheet`, `selectFlowIngredientsWithHierarchy`), inspeção visual multimodal fail-closed (`AntigravityReferenceVisualQcService`), inspeção real de vídeo/frames (`ffmpegVideo.ts` + `videoQualityInspectionEngine.ts`), Broker MCP Single-Writer (`atlasCentralBroker.ts` + `AtlasToolsExecutor.ts`), memória isolada por usuário/artista (`ai_studio_memory_items`) e governança visual `DESIGN.md` + **Impeccable** + **Taste Skill**.
4. **Editor gráfico e exportação de alta resolução com ZERO novas dependências (sem `sharp` LGPLv3):** a avaliação técnica concluiu que `sharp` não deve ser instalado (licença `LGPL-3.0-or-later` nos binários pré-compilados, ausência atual no projeto e inferioridade tipográfica via `librsvg` frente ao Chromium no Windows). A arquitetura recomendada combina **compositor interativo SVG + Canvas 2D no Renderer**, **renderizador determinístico Offscreen em janela Electron com `sandbox: true`** para composição final de alta fidelidade tipográfica e **FFmpeg 6.1.1 empacotado (`ffmpeg-static`)** para conversão sRGB, compressão controlada (`< 2 MB` YouTube, `< 10 MB` SomVibe) e verificação binária real das dimensões e formato exportados.
5. **vidIQ MCP oficial (`https://mcp.vidiq.com/mcp`, `vid-io/vidiq-mcp`) validado como opcional, somente leitura e com controle explícito de créditos:** suporta OAuth ou Bearer API Key em todos os planos (inclusive Free), consome o pool de AI Credits da conta vidIQ (~5 créditos por busca padrão), e será integrado via cliente MCP Streamable HTTP nativo (zero dependências, `fetch` do Node 22+, segredo cifrado via Electron `safeStorage`), servindo uniformemente `Claude`, `Codex`, `Antigravity` e `Manual`, com degradação graciosa transparente quando indisponível.

---

## 2. Auditoria Oficial dos Dois Prompts Master (Seção 2)

### 2.1 Localização, Metadados e Integridade Verificados

A busca no repositório (`src/`, `resources/`, `docs/`, `.agents/`) confirmou que **não existem cópias concorrentes** dos dois documentos no código-fonte. Ambos residem no gerenciador oficial de prompts do Atlas Studio — tabela `quick_prompts` do SQLite gerenciada por `src/main/repositories/quickPromptRepository.ts` (exposta na UI em `src/renderer/pages/PromptsPage.tsx` / `QuickPromptsPanel.tsx` e sincronizável com `shared_prompts` via `src/main/services/quickPrompts/supabaseSharedPromptClient.ts`):

| Campo | PROMPT MASTER 1 (Títulos & Empacotamento) | PROMPT MASTER 2 (Thumbnails v4.0 & Capa) |
| --- | --- | --- |
| **Origem oficial** | `quick_prompts` (`atlas-studio.db`) | `quick_prompts` (`atlas-studio.db`) |
| **ID canônico (`quick_prompts.id`)** | `22338699-1bff-40f5-b503-f04f308f0c6a` | `8af7bd40-77e9-448b-b5ab-cbbc020bd574` |
| **Nome cadastrado (`name`)** | `Titulos` *(atenção: difere do cabeçalho H1 interno!)* | `DIREÇÃO MASTER — THUMBNAILS MUSICAIS COM CONCEITO E IDENTIDADE` |
| **Sub-aba (`tab_id` / `category`)** | `7f0607fb-6403-497c-b2eb-064095e6c246` (`prompt Thumb`) | `7f0607fb-6403-497c-b2eb-064095e6c246` (`prompt Thumb`) |
| **Escopo (`project_id`)** | Global (`null`) | Global (`null`) |
| **Catálogo público (`is_public`)** | `1` (publicado em `shared_prompts`) | `1` (publicado em `shared_prompts`) |
| **Cabeçalho interno H1 / Versão** | `# MASTER ARCHITECTURE: ENGENHARIA DE TÍTULOS & EMPACOTAMENTO (YOUTUBE)` | `# DIREÇÃO MASTER — THUMBNAILS MUSICAIS COM CONCEITO E IDENTIDADE` · `VERSÃO 4.0` |
| **Tamanho / Linhas** | `6.197` caracteres · `98` linhas | `15.591` caracteres · `216` linhas |
| **Criado em (`created_at`)** | `2026-11-21T13:43:29.348Z` | `2026-10-27T21:45:45.328Z` |
| **Última atualização (`updated_at`)** | `2026-11-26T01:44:33.025Z` | `2026-11-18T19:13:32.352Z` |
| **SHA-256 (UTF-8 integral)** | `6adcdc38e98d9e260a8e6746395a905a35a8e20a7f12cb3963c6a9838068f1a2` | `40b2f6e29c69041af764dfb322e33846187d7e341b4cd7920e3c32f7df33d35c` |

> **Observação operacional relevante:** no mesmo banco, a tabela `channel_prompts` (`promptRepository.ts`) encontra-se vazia (`0` registros), confirmando que `quick_prompts` é a fonte canônica efetivamente utilizada pelo usuário.

### 2.2 Inventário Normativo Extraído dos Prompts Master

- **PROMPT MASTER 1 (`ENGENHARIA DE TÍTULOS & EMPACOTAMENTO — YOUTUBE`) — 8 seções normativas:**
  1. *Princípio Central:* Lei da Dignidade, Lei do Alinhamento (anti-clickbait nos primeiros 30 segundos) e Sinergia `1 + 1 = 3` (título e thumbnail nunca repetem as mesmas palavras).
  2. *Calibração Automática:* Nicho/Idioma, Natureza do Conteúdo (Adoração/Solene, História/Superação/Família, Entretenimento/Informativo) e Objetivo de Tráfego (Descoberta/Browse vs Busca/SEO).
  3. *Régua Few-Shot:* rejeita títulos meramente descritivos (`Artista - Música`) e clickbait sensacionalista.
  4. *Hard Constraints Lexicais:* Zona Nobre `45–60` caracteres, Front-Loading nas 4 primeiras palavras, `| Nome do Artista/Canal` sempre no final, linguagem real e **Blacklist Absoluta** (clichês de IA e sensacionalismo/TikTok).
  5. *6 Fórmulas de Rotação Anti-Repetição:* (1) Frase de Peso da Obra, (2) Identificação Direta, (3) Verdade/Reflexão, (4) Confissão Honesta, (5) Cena/Momento de Uso, (6) Registro Ao Vivo/Acústico.
  6. *Física Visual da Thumbnail:* estética autêntica, contraste em Dark Mode, regra dos 3 elementos, Zona Morta no canto inferior direito (selo de duração) e texto curto complementar de 2–4 palavras.
  7. *Auditoria Binária & Teste do Ranço:* **proibido notas de 0 a 100**; exige exclusivamente `PASSOU` ou `FALHOU` nos 4 filtros (`Teste do Ranço`, `Zona Nobre ≤ 55 chars`, `Fidelidade`, `Sinergia`), descartando e reescrevendo antes da entrega se qualquer filtro falhar.
  8. *Workflow Obrigatório de Resposta:* Classificação → 3 opções A/B com ângulos distintos + contagem exata de caracteres + fórmula + texto da thumb + conceito visual → Auditoria binária.

- **PROMPT MASTER 2 (`DIREÇÃO MASTER — THUMBNAILS MUSICAIS COM CONCEITO E IDENTIDADE · VERSÃO 4.0`) — 14 seções + Regra Final:**
  1. *Missão:* 4 thumbnails musicais 16:9 independentes (jamais folha/colagem com 4 opções), unindo Artista Reconhecível + Título Dominante + Conceito Visual Claro.
  2. *Conceito Antes do Layout:* conceito específico em uma frase + elemento visual dominante além de rosto e título + gesto gráfico principal.
  3. *Quatro Direções Visuais Reais & Teste de Diferença:* variar ao menos 3 de 7 eixos por par; teste de redução em tons de cinza e sem título; proibido repetir a sequência "cantor à esquerda / direita / centro / P&B".
  4. *Vocabulário Criativo (não receitas fixas):* Campo de Cor e Recorte Editorial, Retrato e Dupla Exposição, Arquitetura Gráfica, Primeiro Plano Narrativo, Tipografia como Estrutura, Fotografia com Intenção.
  5. *Título Grande (parâmetros 1280×720):* composição ampla (`65–90%` largura × `30–50%` altura) ou lateral (`45–60%` × `45–65%`), altura visível `90–150 px`, 1–3 linhas, margens `4–6%`, proteção de olhos/boca e zona morta inferior direita.
  6. *Tipografia com Direção:* liberdade completa de famílias (grotesca pesada, itálica robusta, serifa monumental, condensada/slab, lettering) e cores (claras, pretas ou coloridas — **não obrigar texto branco sobre foto escura**).
  7. *Texto Literal e Hierarquia:* diferenciação explícita entre título oficial da música e subtítulo editorial do vídeo; definição prévia de texto literal, quebras, palavra dominante, área e família.
  8. *Artista e Continuidade:* separação estrita de anexos em `IDENTIDADE`, `CONTINUIDADE` e `ESTÉTICA`; nunca transferir rosto/roupa de referências de terceiros; preservação de figurino/microfone/banda aprovados.
  9. *Fotografia Convincente e Acabamento:* pele/olhos/cabelo/barba naturais, anatomia de mãos, contato real com microfone/instrumentos, luz especificada.
  10. *Uso de Referências:* extrair relações concretas, ignorar UI do YouTube em capturas, nunca usar nomes de artistas de referência como atalho ou texto impresso.
  11. *Ordem Obrigatória dos Prompts Técnicos (8 passos):* prompt completo em inglês por peça, texto impresso no idioma original da música, **instruções afirmativas sem bloco de negative prompt**, identificadores técnicos (`[cantor]`, `[banda]`, `[microfone]`, `[cenário]`) apenas quando definidos e necessários.
  12. *Execução e Controle de Qualidade:* inspeção real da imagem gerada em resolução original, `320 × 180` e `160 × 90`, comparação das 4 no mesmo tamanho, saída `1280 × 720` com verificação real de dimensões; declarar somente testes efetivamente executados.
  13. *9 Critérios de Rejeição:* rejeitar clonagem de layout, mudança só de cor/fonte, título pequeno/legenda, efeito sem função, perda de identidade facial, competição de rostos secundários, cortes de letras/traços, mudança não autorizada de continuidade e direção descrita só com adjetivos.
  14. *Adaptação para Capa Musical (SomVibe / Distribuição):* composição quadrada própria `1:1` (não recorte de thumbnail), título oficial + nome do artista com grafia exata, JPG em sRGB (`3000 × 3000` master + verificação dos requisitos específicos da distribuidora), sem alegar aprovação técnica sem verificação real.

### 2.3 Governança de Resolução, Versionamento e Resolução de Tensões Entre Master 1 e Master 2

1. **Resolução sem cópias concorrentes (`ReleaseMasterPromptResolver`):**
   - Lê exclusivamente de `quickPromptRepository` (nunca de texto hardcoded em `src/`).
   - Permite vínculo explícito persistido em `settings` (`releaseStudio.masterTitlePromptId` e `releaseStudio.masterThumbnailPromptId`), com autodescoberta inicial segura por assinatura de cabeçalho interno (`MASTER ARCHITECTURE: ENGENHARIA DE TÍTULOS` e `DIREÇÃO MASTER — THUMBNAILS MUSICAIS`) — essencial porque o Prompt 1 está salvo com `name = "Titulos"`.
   - **Fail-closed:** se qualquer um dos dois prompts não for encontrado no banco ativo (ex.: perfil limpo), o motor **bloqueia a execução** com erro explícito `RELEASE_MASTER_PROMPT_MISSING`, orientando o usuário a vincular o prompt existente em *Prompts* ou importá-lo do catálogo oficial `shared_prompts` — **jamais inventando versão substituta**.
   - **Rastreabilidade por execução:** como `quick_prompts` hoje possui apenas `created_at` e `updated_at` (sem tabela de revisões), cada campanha e cada execução do Release Studio grava um registro imutável `{ promptId, promptName, tabName, updatedAt, sha256, detectedVersionHeader, charCount, lineCount, source: 'quick_prompts' }` em SQLite e exporta `Estrategia/Versoes_Prompts_Master.json`.
2. **Coordenação de regras entre Master 1 e Master 2 (sem alterar nenhum dos dois prompts):**
   - *Liberdade tipográfica:* a seção 6 do Master 1 menciona branco/amarelo em sans-serif, enquanto a seção 6 do Master 2 v4.0 estabelece expressamente liberdade editorial de cores, fundos claros/escuros e famílias tipográficas. O orquestrador de sinergia define explicitamente que o **Master 1 governa estratégia de título, zona nobre, blacklist, auditoria binária e não repetição**, enquanto o **Master 2 v4.0 governa direção de arte, composição, cor e tipografia da thumbnail**.
   - *Conflito entre nome oficial na arte (Master 2 §7) vs. não repetição com o título do YouTube (Master 1 §1/§7):* sempre que o título editorial do YouTube já incluir o nome oficial da música, o motor busca prioritariamente uma **frase alternativa curta (2–4 palavras) fiel à letra/tema** para a thumbnail (ou posiciona o gancho no título sem repetir o texto da arte). Persistindo incompatibilidade, o sistema registra e exibe um **`SynergyConflictAlert`** explícito para decisão do usuário, **sem nunca editar os prompts master para mascarar falha de auditoria**.

---

## 3. Inventário Técnico do Sistema Atual e Matriz de Reuso

### 3.1 Mapeamento de Funcionalidades Existentes Reaproveitáveis

| Subsistema Existente | Arquivos Principais no Checkout | Capacidade Auditada | Estratégia no Release Studio |
| --- | --- | --- | --- |
| **Gerenciador de Prompts** | `src/main/repositories/quickPromptRepository.ts`, `src/main/services/quickPrompts/sharedPromptCatalog.ts`, `src/renderer/pages/PromptsPage.tsx` | Armazena `quick_prompts` globais/por projeto, sub-abas (`quick_prompt_tabs`), favoritos e sync `shared_prompts` (Supabase). | **REAPROVEITAR 100%** como fonte única dos Prompts Master 1 e 2; adicionar apenas resolver + proveniência por hash/versão. |
| **Análise Legada de Títulos** | `src/shared/antigravity/titleAnalysis.ts`, `src/main/services/antigravity/enrichTitleContext.ts`, `src/renderer/components/TitleScore.tsx` | Calcula `computeTitleLocalFacts` (contagem Unicode exata, `first45`, `first60`), `detectRepeatedOpenings` e lista títulos recentes do canal; porém usa **score 0–100** e acopla-se só ao Antigravity. | **REAPROVEITAR PARCIALMENTE** (`computeTitleLocalFacts`, `detectRepeatedOpenings`); **NÃO usar** o prompt nem a rubrica 0–100 no Release Studio; manter intacto para o calendário legado. |
| **Provedores IA Multi-Provedor** | `src/main/services/claude/ClaudeService.ts`, `claudeSecretStore.ts`, `src/main/services/codex/CodexService.ts`, `src/main/services/antigravity/AntigravityService.ts`, `src/shared/agents/claude.ts`, `capabilities.ts`, `src/main/services/editor/EditorAiDirectorService.ts` | Suporte oficial a **Claude** (`claude_cli` BYO + `anthropic_api` `safeStorage`), **Codex**, **Antigravity** (`stream-json`, `--resume`) e **Manual**; detecção honesta de visão de imagens; trava contra troca silenciosa (`resolveEditingDirectorSelection`). | **REAPROVEITAR 100%** encapsulando um `ReleaseAiGateway` com seleção independente `releaseDirectorProvider` (separada do produtor do clipe e do diretor de edição). |
| **Pipeline Google Flow** | `src/main/services/flow/video/FlowPilotHttpProvider.ts`, `FlowProvider.ts`, `src/main/services/flow/FlowDispatchGovernor.ts`, `src/main/services/aiStudio/FlowReferenceGenerationService.ts`, `ai_studio_flow_project_bindings` | 3 raias adaptativas, liberação pré-download, download resiliente via `downloadExistingMedia` sem regeneração, vínculo de projeto remoto Flow por produção, **suporte nativo confirmado a `aspectRatios: ['16:9', '9:16', '1:1']`** via campo `ratio`. | **REAPROVEITAR 100%** para gerar individualmente as 4 thumbnails (`16:9`, `variants: 1`) e as 3 capas comerciais (`1:1`, `variants: 1`) no mesmo projeto remoto Flow da produção. |
| **Identidade Permanente & Hierarquia de Referências** | `artist_profiles`, `src/shared/aiStudio/types.ts`, `artistIdentityContinuity.ts`, `flowIngredientHierarchy.ts`, `singerIdentityLock.ts`, `ai_studio_generation_reference_audits` | Gerencia `CharacterSheet`, `BandSheet`, recortes limpos validados, tatuagens (`neverMirror`), instrumentos/microfones oficiais, validação anti-mistura entre artistas (`crossArtistCheckPassed`) e priorização de oficiais sobre IA. | **REAPROVEITAR 100%** ao montar o pacote de referências de cada thumbnail e capa (separando `IDENTIDADE`, `CONTINUIDADE` e `ESTÉTICA` conforme Master 2 §8). |
| **Inspeção Visual Multimodal & Vídeo** | `src/main/services/aiStudio/ReferenceVisualQcService.ts`, `videoQualityInspectionEngine.ts`, `src/main/services/media/ffmpegVideo.ts`, `imageThumbnails.ts`, `src/main/services/shorts/shortsThumbnail.ts` | QC visual fail-closed comparando imagem gerada vs. referências oficiais; extração real de keyframes/sequências RGB de vídeos via `ffmpeg-static 6.1.1`; `extractBinaryImageDimensions`. | **REAPROVEITAR E ESTENDER** para (a) extrair frames dos primeiros 30 s e picos do clipe final e (b) gerar miniaturas reais `320×180`, `160×90` e contact sheet 2×2 das 4 propostas para o QC visual do Release Studio. |
| **Capas de Música (Existente)** | `src/shared/musicCover.ts`, `src/renderer/pages/MusicCoversPage.tsx`, `api.music.saveCover` | Recorte/zoom manual 1:1 para `1400×1400` JPG em `<canvas>` local. | **REAPROVEITAR** utilitário de enquadramento (`computeCoverDrawLayout`) e preservação da tela avulsa; no Release Studio, criar o **Cover Designer** completo (`3000×3000` master + `1400×1400` SomVibe + 3 propostas 1:1 via Flow). |
| **Memória, Canais & Projetos** | `src/main/repositories/channelRepository.ts`, `projectRepository.ts`, `musicRepository.ts`, `aiStudioRepository.ts`, `editorRepository.ts`, `ai_studio_memory_items`, `ai_studio_decision_events`, `ai_studio_research_sources` | Isolamento por `owner_user_id` + `channel_id` + `project_id`; histórico de `channel_videos` (`listRecentTitles`); relatórios `music_intelligence_reports` (`faster-whisper` + `acousticEngine`); snapshots `editor_projects` v71. | **REAPROVEITAR E ESTENDER ADITIVAMENTE** com memória estratégica de lançamentos por artista/canal e métricas reais quando autorizadas. |
| **MCP Central & Broker** | `src/main/services/aiStudio/mcp/atlasCentralBroker.ts`, `atlasMcpStdioServer.ts`, `AtlasToolsExecutor.ts` | Single-Writer sobre SQLite (Named Pipe), 36 tools Zod v4, isolamento `CROSS_USER_ACCESS_DENIED`, `sanitizeUntrustedExternalText`, idempotência por `requestId`. | **ESTENDER** com ferramentas de contexto/auditoria do Release Studio e ponte somente leitura de pesquisa de mercado (quando autorizada). |
| **Orquestrador & Layout de Pastas** | `src/main/services/aiStudio/AiStudioProductionOrchestrator.ts`, `projectWorkspaceLayout.ts`, `AI_STUDIO_SUBDIRS` | Máquina de estados persistente (`ai_studio_runs`), pausa explícita, autorizações financeiras (`ai_studio_approvals`), escrita atômica confinada ao projeto (`resolveSafeProjectPath`). | **INTEGRAR** hooks paralelos (pós-aprovação de conceito e pós-exportação do clipe) + escritor atômico de pacote final com preservação de versões. |
| **Interface & Governança Visual** | `AppSidebar.tsx`, `App.tsx`, `StudioWorkspaceShell.tsx`, `DESIGN.md`, `PRODUCT.md`, `.agents/skills/impeccable/`, `.agents/skills/design-taste-frontend/` | Visual Renaissance / Atlas Noir (`#0d1218`, `#35bf9b`, `#d8b46e`, `Instrument Serif` + `Inter`), 8 módulos no workspace da produção + menu lateral, auditoria `impeccable.cmd detect`. | **ESTENDER** adicionando módulo `Lançamento` dentro de `StudioWorkspaceShell` + entrada dedicada no menu principal (`AppSidebar`). |

### 3.2 Auditoria de Contexto da Produção (Seção 3 — 27 Itens)

Verificação ponto a ponto dos 27 itens exigidos na Seção 3 contra o schema atual (SQLite `v73`):

| Status | Itens de Contexto Cobertos ou Pendentes | Origem Real / Ação Necessária |
| --- | --- | --- |
| **Já disponível (21 itens)** | Nome do projeto/faixa, letra completa (`ai_studio_runs.official_lyrics` / `projects.song_lyrics` / `music_tracks.captions`), áudio master (`music_tracks.original_path` + `music_intelligence_reports`), estilo (`suno_style` / `artist_profiles.musicalIdentity`), idioma (`ai_studio_runs.language` / `captions_language`), gênero (`musicalIdentity.genres`), conceito criativo aprovado (`ai_studio_concepts`), Documento Mestre (`docs/ATLAS_AI_STUDIO_DOCUMENTO_MESTRE.md` + `knowledgeLoader`), Bíblia Visual (`ai_studio_visual_bibles`), `CharacterSheet` e `BandSheet` (`artist_profiles`), figurino e cenário (`visualBible.wardrobeByRole`, `ai_studio_reference_graphs`), storyboard (`ai_studio_scenes`), imagens geradas e vídeos produzidos (`ai_studio_scene_assets`), timeline final (`editor_projects`), histórico de vídeos/títulos do canal (`channel_videos`), preferências individuais (`ai_studio_memory_items`), URL do canal (`channels.youtube_url`). | Consolidar em um agregador read-only único **`ReleaseContextBuilder`** (Etapa 2), lidando graciosamente com canais que possuem histórico em `channels`/`channel_videos` mesmo quando `artist_profiles` ainda não foi preenchido (cenário observado no banco local atual: 7 canais, 73 vídeos, 0 `artist_profiles`). |
| **Lacunas a adicionar (6 itens)** | 1. **Nome oficial da música** separado de `projects.name` e do título editorial do YouTube;<br>2. **Nome oficial do artista** com fallback ordenado (`artist_profiles.stage_name` → `channels.name`);<br>3. **Público-alvo, mensagem central e intensidade emocional** estruturados para campanha;<br>4. **Frames relevantes do videoclipe + amostra dos primeiros 30 s** (extração automatizada via `ffmpegVideo.ts`);<br>5. **Links oficiais completos** (Spotify, Apple Music, Instagram, TikTok, SomVibe, site) e **créditos cadastrados** (compositor, produção, mix/master, direção);<br>6. **Histórico de thumbnails aprovadas, fórmulas de título utilizadas e métricas reais de desempenho** por artista. | Persistência aditiva via extensão compatível de `artist_profiles.identity_payload_json` e novas tabelas do Release Studio (sem quebrar produções legadas). |

### 3.3 Achados Críticos de Conflito / Atenção Identificados na Auditoria

1. **Conflito de numeração da pasta de exportação (`09_Lancamento/` vs `09_Exportacao/`):**
   - `AI_STUDIO_SUBDIRS` em `src/shared/aiStudio/types.ts` (linhas 812–823) já define `01_Audio` .. `08_Editor`, **`09_Exportacao`**, `10_Controle`.
   - A Seção 19 sugere `09_Lancamento/`. Ambos podem coexistir sem colisão de arquivos no diretório da produção (`09_Exportacao/` para o vídeo final e `09_Lancamento/` para a campanha), **ou** adotar `11_Lancamento/` se o usuário preferir numeração estritamente monotônica. **Recomendação padrão na Etapa 1:** manter exatamente **`09_Lancamento/`** conforme especificado na Seção 19 (sem renomear nem tocar em `09_Exportacao/` nem `10_Controle/`), registrando o ponto para confirmação antes da Etapa 2.
2. **Profundidade e extensões do escritor atômico (`projectWorkspaceLayout.ts`):**
   - `writeAtomicTextArtifact` aceita no máximo profundidade 2 e apenas `.md/.txt/.srt/.json/.svg`. O pacote final do Release Studio exige subpastas (`YouTube/`, `SomVibe/`, `Estrategia/` + `_historico/<versao>/`) e artefatos binários `.jpg`. Será criado um `ReleasePackageWriter` dedicado reutilizando `resolveSafeProjectPath` + escrita atômica temporária + arquivamento não destrutivo de versões anteriores.
3. **Segurança do worker de renderização (`motionTitleExportRenderer.ts`):**
   - O renderizador atual de `atlasMotion` abre `BrowserWindow` com `nodeIntegration: true` (aceitável apenas para código interno estático). O novo renderizador do **Editor Gráfico de Thumbnails e Capas** operará estritamente com **`sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`** e preload mínimo/CSP fechada, alinhado à diretriz de segurança já estabelecida na PoC do HyperFrames e na Etapa 1 do Editor MCP.
4. **Ausência de `ffprobe.exe` no `ffmpeg-static`:**
   - Confirmado que `node_modules/ffmpeg-static/` contém apenas `ffmpeg.exe` (`6.1.1-essentials`). Toda sondagem de vídeo/imagem deve usar `ffmpeg.exe` (`probeVideo`), `extractBinaryImageDimensions` (leitura de cabeçalhos JPEG/PNG/WebP/ICC em TypeScript puro) e `nativeImage` — nunca assumindo `ffprobe` no `PATH`.
5. **Governança IPC (`ipcRegistrationAudit.test.ts`):**
   - A suíte de auditoria IPC impõe canais globalmente únicos em `IPC` (`src/shared/types.ts`), registro idempotente em `src/main/ipc/` e cobertura 100% entre `src/preload/index.ts` e `ipcMain.handle`. Todos os futuros canais `IPC.releaseStudio.*` nascerão sob um módulo dedicado `src/main/ipc/releaseStudioHandlers.ts` coberto pela auditoria automatizada.

---

## 4. Pesquisas Técnicas da Etapa 1

### 4.1 Investigação do vidIQ MCP Oficial (Seção 5)

Auditoria baseada na documentação oficial do servidor **`https://mcp.vidiq.com/mcp`** e repositório **`https://github.com/vid-io/vidiq-mcp`**:

| Dimensão | Achado Verificado | Decisão Arquitetural no Atlas Release Studio |
| --- | --- | --- |
| **Hospedagem & Transporte** | Servidor remoto hospedado pela própria vidIQ (`https://mcp.vidiq.com/mcp`) via MCP Streamable HTTP (JSON-RPC 2.0 sobre HTTPS/SSE). Não exige servidor local nem projeto Google Cloud / YouTube Data API do usuário. | Implementar cliente MCP Streamable HTTP nativo em `src/main/services/releaseStudio/vidiq/VidiqMcpClient.ts` usando `fetch` nativo do Node 22+ (**zero novas dependências**). |
| **Autenticação** | Suporta **(A) fluxo OAuth no navegador** vinculado à conta vidIQ do usuário e **(B) Bearer Token / API Key** gerada nas configurações da conta vidIQ (`Authorization: Bearer <token>`). | Suportar ambos os modos na Etapa 3, armazenando tokens exclusivamente no processo Main via Electron `safeStorage` (mesmo padrão de `ClaudeSecretStore`), nunca em logs nem no renderer. |
| **Ferramentas disponíveis** | Catálogo amplo (~50–67 tools) cobrindo pesquisa de palavras-chave (`vidiq_keyword_research`), vídeos fora da curva (`vidiq_outliers`), tendências (`vidiq_trending_videos`), canais/vídeos similares (`vidiq_channel_search`, `vidiq_similar_channels`, `vidiq_similar_videos`), estatísticas e transcrições (`vidiq_video_stats`, `vidiq_video_transcript`), análise de comentários (`vidiq_comment_insights`) e analytics/estatísticas do canal autorizado (`vidiq_channel_analytics`, `vidiq_channel_stats`). | **Allowlist estritamente somente leitura** na v1 (bloquear quaisquer ferramentas de edição/publicação no YouTube). Passar todo conteúdo textual externo por `sanitizeUntrustedExternalText` contra prompt injection. Nunca copiar títulos ou thumbnails de terceiros; extrair apenas princípios estratégicos. |
| **Planos, Limites e Custos** | Disponível em **todos os planos vidIQ (incluindo Free, Boost e Max)**, porém cada execução consome o **pool mensal compartilhado de AI Credits** da conta vidIQ (~5 créditos por busca padrão, ~10+ em análises profundas; checagens básicas = 0 créditos). Quando o saldo acaba, chamadas falham/pausam até renovação. | **Autorização explícita + orçamento/cache:** (1) desligado por padrão até conexão e consentimento do usuário; (2) cache local com TTL (`release_market_research`) para evitar consumo repetido; (3) estimativa transparente de chamadas antes de rodar pesquisa; (4) degradação graciosa imediata quando indisponível, informando claramente `externalMarketData: 'unavailable'` sem jamais inventar métricas ou tendências. |
| **Acesso Multi-Provedor** | Clientes como Claude/Codex suportam MCP remoto, mas o modo Manual e execuções padronizadas exigem consistência entre provedores. | Executar a camada vidIQ no **processo Main do Atlas** (e expor os artefatos pesquisados a Claude, Codex, Antigravity e Manual), garantindo governança única de OAuth, allowlist somente leitura, cache, sanitização e auditoria em `Estrategia/Pesquisa_Mercado.json`. |

### 4.2 Avaliação Tecnológica do Editor Gráfico de Thumbnails (Seção 11)

| Tecnologia Avaliada | Prós | Limitações / Riscos no Ambiente Atlas (Windows + Electron 37) | Decisão |
| --- | --- | --- | --- |
| **`sharp` (libvips)** | Rápido para resize/compositing headless em servidor Node. | **Não está instalado**; binário `@img/sharp-win32-x64` carrega licença **`LGPL-3.0-or-later`** (já evitada na PoC HyperFrames); renderização de texto via `librsvg`/Pango no Windows tem menor fidelidade a fontes OpenType/variáveis e estilos complexos que o Chromium; aumenta peso do instalador NSIS. | **DESCARTAR** (desnecessário no Electron). |
| **SVG Declarativo + HTML5 Canvas 2D (Renderer + Offscreen Sandbox)** | **Zero dependências extras**; engine de texto do próprio Chromium (kerning real, fontes instaladas no Windows + fontes embarcadas OFL, stroke, drop-shadow, gradientes, blend modes, máscaras `clip-path`/SVG recortes rasgados/arcos, dupla exposição, camadas não destrutivas); WYSIWYG 100% fiel entre prévia interativa e exportação. | Requer janela `BrowserWindow` offscreen com **`sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`** para render headless no processo Main (sem `nodeIntegration: true` como em `motionTitleExportRenderer.ts`). | **ADOTAR COMO MOTOR PRINCIPAL** do Editor Gráfico e Cover Compositor. |
| **FFmpeg 6.1.1 empacotado (`ffmpeg-static`)** | Já empacotado; filtros verificados localmente (`scale`, `zscale`, `colorspace`, `eq`, `curves`, `unsharp`, `crop`, `pad`, `overlay`, `tile`, `drawtext`). Excelente para gerar miniaturas reais `320×180` / `160×90`, contact sheets 2×2, extração de frames do clipe, conversão sRGB e compressão JPG final (`< 2 MB` YouTube, `< 10 MB` SomVibe). | Inadequado para layout tipográfico editorial rico interativo. | **ADOTAR COMO MOTOR COMPLEMENTAR** de prévia mobile, contact sheets, extração de frames e pós-processamento/validação de exportação. |
| **PixiJS 8 (`pixi.js` + `pixi-filters`)** | Já instalado em `package.json` (usado no Editor). | Mais complexo para tipografia editorial precisa e exportação determinística de SVG/máscaras vetoriais que HTML/SVG+Canvas 2D. | **NÃO USAR** no Release Studio (manter restrito ao Editor de vídeo). |

**Preservação da Liberdade Artística (Master 2 §6 + Seção 11):**
O editor operará com **dois modos complementares** por peça, preservando o `ThumbnailCompositionDocument` JSON editável sem degradar a qualidade visual:
- **Modo Camadas Editáveis (`layered_editable`):** placa fotográfica limpa (gerada via Flow ou frame extraído do videoclipe) + camadas vetoriais editáveis (texto, quebras, família, peso, tracking, leading, cor, sombra, contorno, campos de cor, recortes/máscaras, brilho/contraste, enquadramento).
- **Modo Arte Integrada (`integrated_art_preserved`):** preserva integralmente a arte composta pelo Google Flow quando o conceito exigir tipografia integrada a materialidade física (tinta, papel, metal, luz sobre letras, dupla exposição), permitindo ajustes não destrutivos (enquadramento, contraste/brilho, máscaras localizadas, overlays corretivos) ou regeneração dirigida no Flow.

### 4.3 Requisitos Atuais de YouTube e Distribuição SomVibe (Seções 12, 13 e 15)

- **YouTube (verificado 2026):**
  - *Thumbnails:* `1280 × 720 px` (mín. largura `640 px`), proporção `16:9`, JPG ou PNG, **tamanho máximo `< 2 MB`**, margem segura de `4–6%` e **zona morta no canto inferior direito** (selo de duração).
  - *Metadados:* Título até `100` chars (Zona Nobre mobile `45–60`, gancho principal nos primeiros `55` chars conforme Master 1); Descrição até `5.000` chars (primeiras ~2 linhas visíveis antes de "Mostrar mais"); Tags até `500` chars; Hashtags recomendadas `3–5` (limite da plataforma `≤ 15`).
  - *Política de Transparência / Conteúdo Sintético ou Alterado (atualização 2025/2026):* YouTube exige declaração no YouTube Studio quando **música gerada por IA é o foco principal do vídeo** ou quando há mídia realista sintética/alterada; **thumbnails geradas por IA são classificadas como assistência de produção** (não exigem selo por si sós), mas continuam sujeitas às políticas contra clickbait enganoso. O Release Studio incluirá um bloco auditável de **conformidade e transparência YouTube** (orientando honestamente o usuário sem jamais declarar gravação física ao vivo quando a produção não o for).
- **SomVibe e Distribuição Digital (verificado 2026):**
  - *Requisitos técnicos confirmados:* proporção perfeitamente quadrada **`1:1`**, **JPG em perfil de cor sRGB** (proibido CMYK), tamanho `< 10 MB`.
  - *Dupla exportação verificada:*
    - **`Capa_Oficial_Master.jpg`**: **`3000 × 3000 px`** (JPG sRGB, padrão ouro exigido por Master 2 §14 e DSPs como Spotify, Apple Music e Deezer).
    - **`Capa_Exportacao.jpg`**: exportação pronta para envio à **SomVibe** — **`1400 × 1400 px`** (dimensão adotada pelo conversor oficial `app.somvibe.com/cover` e já alinhada a `MUSIC_COVER_SIZE = 1400` em `src/shared/musicCover.ts`), com opção configurável de `3000 × 3000 px` conforme requisito atualizado do formulário SomVibe.
  - *Checklist de moderação DSP:* bloquear URLs, QR codes, `@redes`, preços, datas de lançamento, selos de plataformas (Spotify/Apple Music), referências a mídia física ("CD/Vinil") e imagens borradas/esticadas.
  - *Regra de verificação real:* `CoverExportVerifier` inspeciona fisicamente os bytes do arquivo gravado (assinatura JPEG, largura/altura exatas, ausência de espaço de cor CMYK/APP14 Adobe CMYK, peso em bytes) antes de marcar qualquer exportação como verificada — nunca declarando aprovação pela distribuidora sem verificação real.

---

## 5. Arquitetura Proposta do Atlas Release Studio

### 5.1 Diagrama Arquitetural End-to-End

```mermaid
flowchart TB
    subgraph UI["Renderer · Visual Renaissance / Atlas Noir (Impeccable + Taste Skill)"]
        Menu["AppSidebar · /musica/lancamento\n(Release Studio Hub)"]
        ProdTab["StudioWorkspaceShell · Aba Lançamento\n(8 Seções da Campanha)"]
        EditorUI["ThumbnailCompositorCanvas + CoverEditor\n(SVG/Canvas 2D + Simulador YouTube Light/Dark/Mobile)"]
    end

    subgraph IPC["Camada IPC Canônica (src/main/ipc/releaseStudioHandlers.ts)"]
        Handlers["IPC.releaseStudio.* (100% preload + ipcRegistrationAudit)"]
    end

    subgraph Core["Main Process · src/main/services/releaseStudio/"]
        Orch["ReleaseCampaignOrchestrator\n(Autônomo / Assistido / Manual · Paralelo ao Clipe)"]
        PromptRes["ReleaseMasterPromptResolver\n(Leitura verbatim de quick_prompts + SHA-256)"]
        Ctx["ReleaseContextBuilder\n(27 fontes da produção + 30s do vídeo + canal/artista)"]
        AiGw["ReleaseAiGateway\n(Claude | Codex | Antigravity | Manual · Sem troca silenciosa)"]
        Vidiq["VidiqMcpClientService\n(Opcional · Streamable HTTP · safeStorage · Read-Only)"]
        TitleEng["AtlasTitleEngine\n(Master 1 · 6 Fórmulas · Blacklist · 4 Filtros Binários)"]
        ThumbDes["AtlasThumbnailDesigner\n(Master 2 v4.0 · 4 Direções · Sinergia · 8-step Prompt)"]
        VisualQc["ReleaseThumbnailVisualQcService\n(Original + 320x180 + 160x90 + 4-up · Fail-Closed)"]
        Compositor["OffscreenGraphicRenderService\n(Electron Sandbox Renderer + FFmpeg sRGB/Verify)"]
        CopySeo["ReleaseCopyAndMetadataService\n(Descrição + 3 Comentários Fixados + Tags/Compliance)"]
        CoverDes["AtlasCoverDesigner\n(Master 2 §14 · 3 Capas 1:1 · Master 3000px + SomVibe)"]
        ArtistMem["ArtistReleaseIntelligenceService\n(Memória isolada por owner_user_id + channel_id)"]
        Pkg["ReleasePackageExporter\n(09_Lancamento/{YouTube,SomVibe,Estrategia} + _historico)"]
    end

    subgraph Existing["Infraestrutura Reaproveitada do Atlas Studio"]
        QuickDb["quickPromptRepository\n(Prompts Master 1 & 2)"]
        FlowPipe["FlowPilotHttpProvider + FlowDispatchGovernor\n+ ai_studio_flow_project_bindings (16:9 & 1:1)"]
        Ffmpeg["ffmpeg-static 6.1.1\n(Frames 30s, 320x180, 160x90, tile, sRGB)"]
        Providers["ClaudeService / CodexService / AntigravityService"]
        Sqlite["SQLite (sql.js · Single-Writer · v74+ aditivo)"]
        McpBroker["AtlasToolsExecutor + atlasCentralBroker"]
    end

    Menu --> Handlers
    ProdTab --> Handlers
    EditorUI --> Handlers
    Handlers --> Orch
    Orch --> PromptRes --> QuickDb
    Orch --> Ctx --> Sqlite
    Ctx --> Ffmpeg
    Orch --> Vidiq
    Orch --> TitleEng --> AiGw --> Providers
    Orch --> ThumbDes --> AiGw
    ThumbDes --> FlowPipe
    ThumbDes --> VisualQc --> Ffmpeg
    VisualQc --> AiGw
    Orch --> Compositor --> Ffmpeg
    Orch --> CopySeo --> AiGw
    Orch --> CoverDes --> FlowPipe
    CoverDes --> Compositor
    Orch --> ArtistMem --> Sqlite
    Orch --> Pkg
    McpBroker -.-> Orch
```

### 5.2 Estrutura de Diretórios e Módulos Planejada

- **`src/shared/releaseStudio/`** *(contratos puros, validadores Zod e regras determinísticas testáveis sem Electron)*:
  - `types.ts` — contratos completos da campanha, provedor independente (`ReleaseDirectorProvider`), estados paralelos, combinações A/B/C + D, conflitos de sinergia e versões dos Prompts Master.
  - `masterPromptAudit.ts` — assinaturas canônicas de descoberta, normalização de proveniência (`MasterPromptProvenance`) e verificação de integridade.
  - `titleEngineRules.ts` — blacklist oficial do Master 1, verificador de contagem Unicode exata, Zona Nobre (`45–60` / gancho `≤ 55`), Front-Loading (4 primeiras palavras), sufixo `| Artista`, detector de repetição de fórmula/abertura e contrato estritamente binário (`PASSOU | FALHOU`, zero 0–100).
  - `synergyAndThumbnailRules.ts` — detector de repetição lexical título × thumbnail, reconciliação de conflito com nome oficial da música, validador da ordem obrigatória de 8 itens do Master 2 §11 (bloqueando negative prompt e garantindo inglês técnico + idioma original no texto), checklist de diferença entre 4 propostas e os 9 critérios de rejeição.
  - `compositionDocument.ts` — schema JSON do Editor Gráfico (`ThumbnailCompositionDocument` e `CoverCompositionDocument`) com camadas vetoriais/SVG, máscaras, tipografia livre e proteção de zona morta.
  - `somvibeAndYoutubeSpec.ts` — validadores técnicos de exportação YouTube (`1280×720`, `< 2 MB`, limites de título/descrição/tags) e SomVibe (`3000×3000` master + `1400×1400` export, JPG sRGB, `< 10 MB`, regras de moderação DSP).
- **`src/main/services/releaseStudio/`**:
  - `ReleaseMasterPromptResolver.ts`
  - `ReleaseContextBuilder.ts`
  - `ReleaseAiGateway.ts`
  - `vidiq/VidiqMcpClient.ts` + `vidiq/vidiqSecretStore.ts` + `vidiq/VidiqMarketResearchService.ts`
  - `AtlasTitleEngineService.ts`
  - `AtlasThumbnailDesignerService.ts` + `ReleaseFlowGenerationAdapter.ts`
  - `ReleaseThumbnailVisualQcService.ts`
  - `ReleaseGraphicRenderService.ts` *(Electron Offscreen `sandbox: true` + pós-processamento/verificação FFmpeg)*
  - `ReleaseCopyAndMetadataService.ts`
  - `AtlasCoverDesignerService.ts`
  - `ArtistReleaseIntelligenceService.ts`
  - `ReleasePackageExporter.ts`
  - `ReleaseCampaignOrchestrator.ts`
- **`src/main/repositories/releaseStudioRepository.ts`** + migrações SQLite aditivas (`backup: true`, a partir da versão livre seguinte a `v73`, coordenada com `Editor MCP`).
- **`src/main/ipc/releaseStudioHandlers.ts`** + `src/preload/index.ts` + `mocks/mockApi.ts`.
- **`src/renderer/pages/ReleaseStudioHubPage.tsx`** + **`src/renderer/components/releaseStudio/`** *(módulo de produção + 8 seções + `ThumbnailCompositorCanvas` + `YouTubePreviewSimulator` Light/Dark/Mobile + `CoverDesignerPanel` + `BinaryAuditBadges`)*.

### 5.3 Modelo de Persistência SQLite (Aditivo, Isolado por Usuário e Artista)

Todas as tabelas novas incluirão `owner_user_id` e `channel_id` (alinhadas ao isolamento `v59` do `AtlasToolsExecutor`), com migração aditiva (`backup: true`, preservando 100% dos bancos existentes):

1. **`release_campaigns`:** `id`, `owner_user_id`, `project_id`, `run_id`, `channel_id`, `official_song_title`, `official_artist_name`, `release_provider` (`claude|codex|antigravity|manual`), `autonomy_mode` (`autonomous|assisted|manual`), `phase_status` (`idle|early_drafting|early_ready|final_aligning|final_ready|exported|paused|error`), `master_prompts_provenance_json`, `strategy_json`, `selected_combination_slot`, `user_overrides_json`, `created_at`, `updated_at`.
2. **`release_title_candidates`:** `id`, `campaign_id`, `owner_user_id`, `slot` (`A|B|C|pool`), `formula_id` (`1..6`), `title_text`, `char_count`, `traffic_goal`, `main_hook`, `strategic_rationale`, `thumbnail_text_suggestion`, `visual_concept_suggestion`, `binary_audit_json` (`{ testeDoRanco, zonaNobre, fidelidade, sinergia }` = `PASSOU|FALHOU`), `first_30s_verified`, `revision_round`, `is_manual_edit`, `status`.
3. **`release_visual_assets`:** `id`, `campaign_id`, `owner_user_id`, `asset_kind` (`thumbnail|cover`), `slot` (`A|B|C|D|master|somvibe_export`), `paired_title_id`, `art_direction_json`, `technical_prompt_en`, `printed_text_literal`, `composition_mode` (`layered_editable|integrated_art_preserved`), `composition_doc_json`, `source_plate_path`, `rendered_file_path`, `preview_320_path`, `preview_160_path`, `flow_job_id`, `flow_media_id`, `flow_project_id`, `references_audit_json`, `visual_qc_json`, `verified_file_meta_json`, `version`, `approved_by_user`.
4. **`release_copy_packages`:** `id`, `campaign_id`, `owner_user_id`, `youtube_description`, `pinned_comments_json` (A, B, C + recomendada), `tags_json`, `hashtags_json`, `youtube_compliance_json`, `somvibe_metadata_json`, `is_manual_edit`, `updated_at`.
5. **`release_market_research`:** `id`, `campaign_id`, `owner_user_id`, `channel_id`, `source` (`vidiq_mcp|local_fallback`), `availability_status`, `query_fingerprint`, `sanitized_findings_json`, `credits_consumed_reported`, `fetched_at`, `expires_at`.
6. **`release_artist_intelligence`:** `id`, `owner_user_id`, `channel_id`, `campaign_id`, `published_title`, `formula_used`, `approved_thumbnail_path`, `art_direction_tags_json`, `typography_profile_json`, `ab_test_summary_json`, `youtube_metrics_json` (`impressions`, `ctr`, `retention`, `watchTime`, `views`, `trafficSources`, `period`, `seasonalityContext`, `metricsSource`), `created_at`.
7. **Extensão retrocompatível de `artist_profiles.identity_payload_json`:** adicionar blocos opcionais `officialLinks` (`youtube`, `spotify`, `appleMusic`, `instagram`, `tiktok`, `somvibe`, `website`), `defaultCredits` e `releasePreferences` sem alterar colunas nem quebrar perfis existentes.

### 5.4 Paralelismo e Autonomia Integrados ao `AiStudioProductionOrchestrator` (Seção 18)

1. **Gatilho Fase 1 (Pós-Aprovação do Conceito Criativo):** quando `approveConcept` conclui (em modo `autonomous` ou `assisted`), o orquestrador enfileira de forma assíncrona e isolada (sem atrasar Referências/Storyboard/Flow/ComfyUI): análise estratégica, pesquisa de mercado (se vidIQ autorizado), títulos provisórios, conceitos das 4 thumbnails, rascunho de descrição/comentários e conceitos de capa.
2. **Gatilho Fase 2 (Pós-Videoclipe Final Disponível):** quando o vídeo exportado/final fica pronto (`finalMp4Path`), o Release Studio extrai keyframes dos **primeiros 30 segundos** e picos visuais reais do vídeo, reexecuta o filtro de **Fidelidade** dos títulos contra o conteúdo real, disponibiliza frames do clipe como opção de placa para as thumbnails, executa a inspeção visual e teste mobile, e habilita a exportação do pacote final.
3. **Controles de segurança:** respeita `productionState === 'paused'`, autorizações financeiras/créditos (`ai_studio_approvals`) para gerações pagas no Flow ou créditos vidIQ, jamais faz troca silenciosa de provedor IA e **jamais publica automaticamente** no YouTube ou SomVibe.

### 5.5 Pacote Final de Lançamento (Seção 19)

Exportação atômica na pasta da produção em **`09_Lancamento/`** (arquivando automaticamente versões anteriores em `09_Lancamento/_historico/<YYYYMMDD-HHmmss>/` e preservando edições manuais do usuário):

- `YouTube/`: `Titulo_Recomendado.txt`, `Titulos_AB.txt`, `Descricao_Completa.txt`, `Comentario_Fixado.txt`, `Tags.txt`, `Thumbnail_A.jpg`, `Thumbnail_B.jpg`, `Thumbnail_C.jpg`, `Thumbnail_D.jpg`, `Combinacoes_AB.json`.
- `SomVibe/`: `Capa_A.jpg`, `Capa_B.jpg`, `Capa_C.jpg`, `Capa_Oficial_Master.jpg`, `Capa_Exportacao.jpg`, `Dados_Lancamento.json`.
- `Estrategia/`: `Pesquisa_Mercado.json`, `Auditoria_Titulos.json`, `Auditoria_Thumbnails.json`, `Estrategia_Lancamento.json`, `Versoes_Prompts_Master.json`.

### 5.6 Plano Incremental das Etapas 2 a 10

| Etapa | Escopo Principal | Critério de Saída |
| --- | --- | --- |
| **Etapa 1 (Concluída)** | Auditoria dos Prompts Master, inventário, pesquisa técnica e arquitetura proposta. | Documento técnico + baseline validada + `ATLAS-STATUS.md` + commit local. |
| **Etapa 2** | `ReleaseMasterPromptResolver`, `ReleaseContextBuilder`, `ReleaseAiGateway`, migração SQLite inicial e **Atlas Title Engine** (Master 1 + 4 filtros binários + blacklist + 6 fórmulas). | Testes unitários/integração do resolver fail-closed, 4 filtros binários (zero 0–100), não-troca silenciosa de provedor e UI inicial das seções 1 e 3. |
| **Etapa 3** | Integração opcional **vidIQ MCP** (Streamable HTTP client, OAuth/Bearer em `safeStorage`, allowlist read-only, cache, sanitização, fallback honesto). | Testes com servidor MCP mockado, proteção contra vazamento de token, fallback offline e seção 2 (*Pesquisa de mercado*). |
| **Etapa 4** | **Atlas Thumbnail Designer** (Master 2 v4.0), sinergia A/B/C + D, geração individual 16:9 via Google Flow (`FlowDispatchGovernor` + projeto remoto), **Inspeção Visual Multimodal** (`1280×720`, `320×180`, `160×90`, 4-up) e simulador YouTube Light/Dark/Mobile. | Testes do validador de 8 passos, conflito de sinergia, geração individual 1 imagem/proposta, QC visual fail-closed e seção 4 (*Thumbnail Designer*). |
| **Etapa 5** | **Editor Gráfico de Thumbnails** (compositor interativo SVG/Canvas 2D + modos `layered_editable` / `integrated_art_preserved` + renderizador Offscreen `sandbox: true` + pós-processamento FFmpeg `< 2 MB`). | Testes de renderização determinística, preservação de liberdade tipográfica, zona morta e verificação binária real. |
| **Etapa 6** | **Descrição Profissional do YouTube**, **3 Comentários Fixados**, SEO/Tags/Hashtags, compliance de transparência YouTube e exportação parcial de textos. | Testes anti-invenção (links/créditos/ao vivo falso), limites do YouTube e seções 5 e 7. |
| **Etapa 7** | **Atlas Cover Designer (SomVibe)** — Master 2 §14, 3 composições 1:1 via Flow, compositor quadrado, exportação `Capa_Oficial_Master.jpg` (`3000×3000` sRGB) + `Capa_Exportacao.jpg` (`1400×1400` / configurável) + verificação binária real e **Pacote Final** (`09_Lancamento/`). | Testes de verificação binária real (dimensões, JPEG, sRGB, tamanho, moderação DSP), versionamento não destrutivo e seções 6 e 8. |
| **Etapa 8** | **Inteligência Individual por Artista** — memória estratégica isolada por `(owner_user_id, channel_id)`, histórico de fórmulas/direções/fontes, experimentos A/B e métricas reais contextuais. | Testes de isolamento estrito entre artistas e prevenção de repetição de fórmulas/estéticas. |
| **Etapa 9** | **Autonomia e Paralelismo** integrados ao `AiStudioProductionOrchestrator` (Fase 1 pós-conceito + Fase 2 pós-videoclipe final com validação real dos primeiros 30 s) + entrada no menu principal (`AppSidebar`) + auditoria Impeccable + Taste Skill. | Testes E2E de paralelismo, pausa/retomada, alinhamento dos 30 s iniciais e `impeccable.cmd detect` com 0 anti-padrões. |
| **Etapa 10** | Validação controlada com campanhas reais (mediante autorização explícita do usuário para eventuais gastos). | Relatório final de validação real e encerramento. |

---

## 6. Decisões e Pendências para Confirmação Antes da Etapa 2

1. **Pasta do Pacote Final:** confirmar se mantemos exatamente **`09_Lancamento/`** coexistindo ao lado de `09_Exportacao/` (conforme Seção 19) ou se prefere `11_Lancamento/` para seguir a sequência numérica de `AI_STUDIO_SUBDIRS`.
2. **Aprovação para iniciar Etapa 2:** a Etapa 2 (Contexto de lançamento, `ReleaseMasterPromptResolver` e `Atlas Title Engine`) aguarda autorização explícita do usuário.
3. **Configuração de dados de artistas/links:** no banco operacional auditado existem 7 canais e 73 vídeos, porém 0 registros em `artist_profiles`; a Etapa 2 deverá suportar graciosamente ambos os cenários e oferecer cadastro de links oficiais/créditos por artista.
4. **Integração vidIQ MCP (Etapa 3):** requer conta vidIQ do próprio usuário (OAuth ou API Key em `safeStorage`); nenhum serviço pago será contratado automaticamente.
