# Atlas Studio — AI Film Editor & Professional MCP Engine
## Etapa 1: Auditoria de MCPs, Inventário Técnico e Arquitetura Definitiva

**Data:** 2 de dezembro de 2026  
**Base canônica:** `C:\Projetos\AtlasStudio-dev`  
**Branch:** `codex/desenvolvimento-local` (referência base: `1fea4eb84436f6672dde0d456c04d499bb8ada1b`)  
**Escopo desta etapa:** Exclusivamente **Etapa 1** — auditoria técnica, matriz comparativa, inventário do sistema atual, arquitetura definitiva, contratos de ferramentas, análise de riscos/licenças e plano de implementação das Etapas 2 a 8.  
**Restrição cumprida:** Nenhuma dependência externa foi instalada ou incorporada; nenhum módulo de runtime foi modificado.

---

## 1. Resumo Executivo e Decisões-Chave

O Atlas Studio já possui uma fundação significativamente mais avançada do que a maioria dos servidores MCP de vídeo públicos: um **Broker Central Single-Writer em Named Pipe/UDS** (`atlasCentralBroker.ts`), um **Servidor MCP Stdio JSON-RPC 2.0 (`2025-03-26`)** (`atlasMcpStdioServer.ts`), um **Editor nativo não linear com montagem progressiva** (`ProgressiveEditorAssemblyService.ts`, `timelineOps.ts`, `exportPlan.ts`), **338+ títulos determinísticos** (`atlasMotion`), um **motor acústico/musical em TypeScript nativo** (`acousticEngine.ts` + `faster-whisper` DTW), e **21+ filtros profissionais de cor, transição e inspeção de vídeo já compilados no `ffmpeg.exe` empacotado** (`6.1.1-essentials`).

A auditoria comprovou que **não devemos instalar múltiplos MCPs externos em paralelo** (o que introduziria runtimes Python redundantes, dependência de `ffprobe` global no `PATH`, editores concorrentes e brechas graves de segurança como `execute_ffmpeg` arbitrário). A decisão arquitetural definitiva é:

1. **Construir o `Atlas Editor MCP` como extensão nativa e unificada do `AtlasToolsExecutor` + `AtlasMcpStdioServer` + `atlasCentralBroker.ts`**, operando diretamente sobre o `EditorProject` / `EditorTimeline` no SQLite com revisão otimista (`expectedRevision`), journal persistido de undo/redo/versões e auditoria completa.
2. **Incorporar diretamente (já no repositório, zero novas dependências):** o `ffmpeg.exe` empacotado (cor `exposure`/`colortemperature`/`eq`/`colorbalance`/`curves`/`lut3d`, transições `xfade`, análise `signalstats`/`blurdetect`/`freezedetect`/`scdet`/`blackdetect`/`vidstabdetect`/`tile`/`ebur128`), `acousticEngine.ts`, `faster-whisper` (DTW `word_level`), `videoQualityInspectionEngine.ts`, `SceneAnalysisService`, `FramingAnalysisService`, `lipsyncQc` e `ProgressiveEditorAssemblyService`.
3. **Adaptar para o Atlas (padrões e módulos inspirados, portados para TypeScript nativo com segurança):**
   - **De `Mnehmos/ffmpeg-llm.mcp` (MIT, TS):** paradigma *JSON Timeline as Single Source of Truth → deterministic FFmpeg compiler*, ferramentas de `preview_segment` + render assíncrono, marcadores/capítulos, undo/redo versionado e execução *verifier-gated*.
   - **De `video-context/video-tools-mcp` (MIT, TS):** contrato compacto e padronizado de `video_context` (metadados, shot boundaries, frames e keyframes/GOP) adaptado para rodar 100% sobre o `ffmpeg.exe` empacotado (sem depender de `ffprobe` no `PATH`).
   - **De `heygen-com/hyperframes` (Apache 2.0, TS):** padrão declarativo HTML/CSS/GSAP/WAAPI/Lottie (`data-start`, `data-duration`, clock determinístico, validação estrutural `check`) executado em **sandbox Electron dedicado** (`sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, sem Puppeteer e sem `@hyperframes/studio`) gerando overlays RGBA integrados à timeline nativa. **Zero Remotion.**
   - **De `MHughesDev/video-mcp` (MIT, Python):** taxonomia orientada a pós-produção musical (análise de batidas, color grading/LUTs, validação de entrega e exportação interoperável `.otio` opcional) reescrita nativamente em TypeScript sobre o motor do Atlas.
4. **Utilizar apenas como referência arquitetural:** `samuelgursky/davinci-resolve-mcp` (modo compacto de *compound tools* para economizar contexto + modelo de color grading e marcadores), `MakeMyClip/editor` (exportação interoperável para NLEs externos e confirmação de `whisper.cpp` como alternativa futura de médio prazo para redução de RAM) e `FableCut` (editor visual + MCP sem motores concorrentes).
5. **Descartar integralmente:**
   - `PlbKin190/video-editor-mcp` (risco severo de segurança por expor `execute_ffmpeg` arbitrário + Python redundante);
   - `0xsline/OpenChatCut` (baseado em Remotion, vedado no Atlas, e editor concorrente);
   - `VectCutAPI` / `capcut-mcp` (acoplado a formato interno não oficial do CapCut);
   - `AdobePremiereProMCP` / `kdenlive-mcp` (exigem NLE desktop externo);
   - **Essentia** (licença **GNU AGPLv3**, incompatível com software comercial fechado sem licenciamento pago da UPF);
   - **Librosa / PySceneDetect / OpenCV** como dependências obrigatórias na v1 (alto peso de empacotamento Python/C++ no Windows para recursos já cobertos em >95% por `ffmpeg.exe` + `acousticEngine.ts` + `lipsyncQc`).
6. **Provedores de IA (Claude, Codex e Antigravity) com conformidade legal rigorosa:**
   - A documentação oficial da Anthropic **proíbe** aplicativos de terceiros e agentes sobre o **Claude Agent SDK** de intermediar ou oferecer login OAuth de assinaturas consumer (`claude.ai` Pro/Max) sem aprovação prévia.
   - Portanto, a Etapa 6 suportará **dois modos explícitos e separados** para Claude (além de Codex, Antigravity e modo 100% manual): **(a) Anthropic API / Claude Agent SDK** usando a própria `ANTHROPIC_API_KEY` do usuário (armazenada em Electron `safeStorage`), e **(b) CLI local `claude` (Claude Code BYO)** autenticado diretamente pelo próprio usuário na sua máquina (via `claude -p --mcp-config`, no mesmo modelo dos CLIs locais `codex` e `agy`), sem jamais interceptar tokens OAuth nem realizar troca silenciosa de provedor.

---

## 2. Inventário Técnico do Estado Atual do Atlas Studio

### 2.1 Infraestrutura MCP, Broker e Segurança Existentes

| Componente | Caminho no repositório | Estado atual e capacidades aproveitáveis | Lacunas para o Atlas Editor MCP |
| --- | --- | --- | --- |
| **Servidor MCP Stdio** | `src/main/services/aiStudio/mcp/atlasMcpStdioServer.ts` | JSON-RPC 2.0 newline-delimited, protocolo `2025-03-26`, `initialize`, `ping`, `tools/list`, `tools/call`, fila serializada, `annotations` (`readOnlyHint`, `destructiveHint`), hook de auditoria. | Ainda não declara `resources/*` nem suporte a conteúdo multimodal (`type: "image"`) no retorno MCP quando o cliente suportar; hoje carrega apenas o conjunto fixo `ATLAS_MCP_TOOL_DESCRIPTORS`. |
| **Broker Central Single-Writer** | `src/main/services/aiStudio/mcp/atlasCentralBroker.ts` | Named Pipe no Windows (`\\.\pipe\...`) / UDS no POSIX (zero porta TCP aberta), trava `<dbPath>.owner.lock` impedindo segunda instância `sql.js`, Bearer tokens vinculados a `authenticatedUserId` imutável, serialização FIFO (`dbMutationSerializer.ts`), log JSONL auditável. | Reaproveitável **100% sem reescrever**: basta estender o catálogo de ferramentas roteado pelo broker e adicionar métricas/auditoria de revisões de timeline. |
| **Build Standalone MCP** | `scripts/build-ai-studio-mcp.mjs` | Empacota `dist-electron/atlas-ai-studio-mcp.mjs` com shim standalone de `electron`, `sql.js` e `ffmpeg-static`. | Reaproveitável diretamente para conectar Claude Code, Codex e Antigravity ao mesmo binário MCP local. |
| **Executor de Ferramentas** | `src/main/services/aiStudio/AtlasToolsExecutor.ts` + `src/shared/aiStudio/contracts.ts` | **36 ferramentas tipadas com Zod v4**, isolamento multiusuário (`enforceAuthenticatedIsolation` bloqueando `CROSS_USER_ACCESS_DENIED`), idempotência por `requestId`, sanitização de texto externo contra prompt injection (`sanitizeUntrustedExternalText`). | Possui apenas 3 ferramentas de timeline (`get_timeline`, `timeline_apply_patch` com 4 ops, `timeline_validate`). Faltam ferramentas granulares de edição, Media Intelligence, Music Intelligence, Color Engine, HyperFrames, prévia e undo/redo. |

### 2.2 Editor Nativo, Timeline, Montagem Progressiva e Exportação

| Componente | Caminho no repositório | Estado atual e capacidades aproveitáveis | Lacunas identificadas |
| --- | --- | --- | --- |
| **Modelo da Timeline** | `src/shared/editor/types.ts`, `src/shared/editor/timelineOps.ts` | Multi-trilha (`video`, `audio`, `effect`, `text`), `start`, `inPoint`, `outPoint`, `sourceDuration`, `volume`, `muted`, `fit`, `scale`, `opacity`, `fadeIn`, `fadeOut`, `effects[]`, `animation`, `transitionOut`, `locked`, `watermarks`, `aiSlot` (6 estados progressivos), `musicalCuts`, `hyperFramesSlots` (contratos declarativos). | Faltam no schema de `EditorClip`/`EditorTimeline`: (1) `colorGrade` paramétrico (exposição, balanço de branco, temperatura, contraste, saturação, shadows/midtones/highlights, curvas RGB, LUT `.cube`); (2) transformações de reenquadramento (`offsetX`, `offsetY`, `rotation`, `crop`); (3) `keyframes[]` animáveis; (4) `markers[]` editoriais/capítulos; (5) referência a composição HyperFrames renderizada (`hyperFramesRef`). |
| **Persistência e Proteção Manual** | `src/main/repositories/editorRepository.ts` | Tabelas `editor_projects` (v71: `ai_original_timeline_json`, `ai_original_assembled_at`, `ai_last_assembled_hash`, `has_manual_edits`) e `editor_assets` (com suporte a `proxyPath`, `thumbsPath`, `waveformPath`). | Falta controle de revisão otimista (`revision INTEGER` monotônico com rejeição `TIMELINE_REVISION_CONFLICT`) e tabela de histórico persistido (`editor_timeline_revisions`) para **undo/redo real no backend**, comparação entre montagens e restauração de versões arbitrárias. Hoje undo/redo existe apenas na memória do React (`EditorPage.tsx`). |
| **Montagem Progressiva** | `src/main/services/aiStudio/ProgressiveEditorAssemblyService.ts`, `src/shared/editor/progressiveEdit.ts`, `src/shared/editor/audiovisualEditingIntelligence.ts` | Criação automática de projeto único ao fim do storyboard, importação incremental fora de ordem com mutex por `runId`, 6 estados visuais, fingerprint por clipe protegendo edições manuais, reuso de Whisper sem retranscrever, perfil editorial por música e bloqueio de exportação final com mídias provisórias/reprovadas. | Falta gatilho configurável pós-conclusão das mídias para iniciar o **ciclo de refinamento cinematográfico por IA** (respeitando modo Autônomo / Assistido / Manual e pausas do usuário). |
| **Motor de Exportação FFmpeg** | `src/shared/editor/exportPlan.ts`, `src/main/services/editor/editorExport.ts` | Compila `EditorTimeline` para `-filter_complex` (ou `-filter_complex_script` acima de 6 KB para evitar limite 32 KB do Windows), suporta `mov-alpha`, `maxQuality`, overlays `atlasMotion`, áudio 48 kHz e progresso em tempo real. | `transitionOut` atualmente renderiza apenas `fade=t=out:alpha=1` (não aplica `xfade` real entre clipes adjacentes); ainda não compila `colorGrade`, `offsetX/offsetY/crop` nem `keyframes`; não possui renderizador rápido de prévia por segmento (`preview_segment`). |
| **Efeitos, Transições e Motion** | `effectsCatalog.ts`, `transitionsCatalog.ts`, `animationsCatalog.ts`, `textTemplatesCatalog.ts`, `atlasMotion/` (338+ modelos), `motionTitleExportRenderer.ts` | Catálogo curado de efeitos (preview Pixi/CSS + filtro FFmpeg), transições (`gl-transitions`), 338+ títulos determinísticos renderizados via `BrowserWindow` + FFmpeg. | **Achado crítico de segurança:** `motionTitleExportRenderer.ts` usa `require('node:fs')` e `spawn` dentro do HTML do worker (aceitável apenas para packs estáticos confiáveis do próprio app). Para composições geradas por IA (HyperFrames), será obrigatório um **novo worker estritamente isolado (`sandbox: true`, `nodeIntegration: false`, `contextIsolation: true`)**. |
| **Binário FFmpeg Empacotado** | `node_modules/ffmpeg-static/ffmpeg.exe` | **FFmpeg 6.1.1-essentials (`gyan.dev`, 82,8 MB)**. Verificado localmente via `-filters`: possui **todos** os filtros críticos compilados: `eq`, `exposure`, `vibrance`, `colorbalance`, `colorlevels`, `colortemperature`, `curves`, `hue`, `lut3d`, `haldclut`, `colorchannelmixer`, `signalstats`, `blurdetect`, `freezedetect`, `scdet`, `blackdetect`, `vidstabdetect`, `vmafmotion`, `ssim`, `psnr`, `libvmaf`, `tile`, `showinfo`, `xfade`, `acrossfade`, `ebur128`, `astats`, `silencedetect`, `subtitles`/`ass`, `drawtext`, `zoompan`. | **Achado crítico de ambiente Windows:** `ffmpeg-static` **não inclui `ffprobe.exe`**. Toda ferramenta do Atlas Editor MCP deve operar sobre o `ffmpeg.exe` empacotado (como já faz `probeVideo` em `ffmpegVideo.ts`), jamais assumindo `ffprobe` no `PATH`. |

### 2.3 Media Intelligence, Music Intelligence e Provedores de IA Existentes

| Domínio | Componentes já existentes e validados | Capacidade atual | Lacunas a preencher nas Etapas 3 e 6 |
| --- | --- | --- | --- |
| **Music Intelligence** | `src/shared/musicIntelligence/acousticEngine.ts`, `MusicIntelligenceOrchestrator.ts`, `lyricAlignmentEngine.ts`, `segmentationOptimizer.ts`, `deterministicValidator.ts`, `transcribeLocal.ts` (`faster-whisper` 1.2.1 DTW), `docs/WHISPER_FFMPEG8_POC_REPORT_2026-12-02.md` | Análise PCM nativa em TS (sem Python): BPM, `BeatMarker` com `isDownbeat`, `StructuralTransition` (`section_change`, `buildup`, `drop`, `resolution`, `texture_change`), `VocalActivityRegion` (vocal/banda/coral/solo/instrumento), `SustainedNoteRegion`, `BreathPauseRegion`; `faster-whisper` com MAE `0,284 s` (`word_level` DTW) e isolamento de pausas `90,9–100%` (superior ao `af_whisper` do FFmpeg 8). | Expor estes dados estruturados e consultáveis por janela de tempo via MCP (`editor_get_music_structure`, `editor_get_beat_and_energy_grid`, `editor_get_lyric_timestamps`) com detecção refinada de refrão/clímax e janelas editoriais sem cortes mecânicos em toda batida. |
| **Media Intelligence & QC** | `videoQualityInspectionEngine.ts`, `performanceVideoQc.ts`, `performanceMultimodalReview.ts`, `finalExportQcService.ts`, `shorts/SceneAnalysisService.ts`, `shorts/FramingAnalysisService.ts`, `shorts/VideoProxyService.ts`, `media/ffmpegVideo.ts`, `lipsyncQc/` (`atlas_lipsync_qc.py` StableSyncNet) | Extração de keyframes e sequências RGB, estabilidade temporal/frames congelados, correlação de envelope RMS + drift de áudio, detecção de cortes (`gt(scene,0.28)`), rastreamento de sujeito em RGB (`detectSubjectsInRgb`), QC técnico final (tela preta/duração/áudio) e QC LipSync local. | Unificar e expor via MCP: **contact sheets** (`tile` com timestamps desenhados), métricas por clipe via FFmpeg (`signalstats` exposição/contraste/saturação/temperatura de cor, `blurdetect` nitidez, `freezedetect`, `scdet`, `vidstabdetect` movimento de câmera), comparador estruturado de takes e empacotador adaptativo de mídia conforme capacidade multimodal do provedor. |
| **Provedores de IA** | `src/main/services/agents/` (`AgentModelCatalog`, `CodexModelProvider`, `AntigravityModelProvider`, `aiTurnTracker`), `src/main/services/codex/` (`CodexService`, `transport.ts`), `src/main/services/antigravity/AntigravityService.ts`, `src/shared/agents/capabilities.ts` | Suporte maduro a **Codex** (`app-server` / CLI) e **Antigravity** (`agy` `stream-json` com `--resume` e supervisão por inatividade); detecção honesta de capacidades multimodais (`resolveAgentCapabilities` em `capabilities.ts`: nunca presume suporte a vídeo/áudio sem evidência). | `AgentProviderId` hoje só tem `'codex' | 'antigravity'`. Falta adicionar `'claude'` (API/Agent SDK + CLI local BYO em conformidade com os termos da Anthropic), seletor independente de provedor por etapa (ex.: Planejamento = Antigravity, Prompts = Codex, Edição = Claude) e ponte MCP uniforme para os três provedores. |

---

## 3. Pesquisa e Matriz Comparativa Profunda (MCPs e Bibliotecas)

### 3.1 Matriz Comparativa dos Servidores MCP e Motores de Edição Auditados

Legenda de classificação:
- **INCORPORAR** = Incorporar diretamente (já existente ou pronto para uso sem redundância).
- **ADAPTAR** = Adaptar arquitetura, contratos ou módulos selecionados para o Atlas em TypeScript nativo.
- **REFERÊNCIA** = Usar apenas como referência arquitetural (não instalar runtime).
- **DESCARTAR** = Descartar por risco de segurança, licença, redundância ou conflito com o Editor nativo.

| Projeto / Repositório | Origem / Stack | Licença Comercial | Maturidade & Manutenção | Segurança | Windows & Electron | TS / Node | FFmpeg | Desempenho & Local | Precisão Temporal & Qualidade | Utilidade para Videoclipes Musicais | Classificação |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **[MHughesDev/video-mcp](https://github.com/MHughesDev/video-mcp)** *(mcp-editor)* | Python 3.11+ (`uv`), ~44+ tools, FFmpeg/FFprobe, OTIO | **MIT** (comercial OK) | Boa; projeto focado em pipeline determinístico | Boa (tools tipadas em vez de shell cru), mas exige validação de paths em projeto multiusuário | Média (exige Python 3.11 + `uv` + `ffmpeg`/`ffprobe` no PATH) | Baixa (Python; exigiria sidecar extra) | Alta (motor FFmpeg) | Bom; 100% local | Alta (beat-sync, LUTs, reframing, validação de entrega, `.otio`) | **Muito alta** (beat analysis, speed/zoom, color LUTs, delivery QA) | **ADAPTAR** padrões/taxonomia para TS nativo no Atlas (não instalar sidecar Python) |
| **[MakeMyClip/editor](https://github.com/MakeMyClip/editor)** | TypeScript + `whisper.cpp` + FFmpeg + UI browser + MCP | **MIT** (comercial OK) | Boa; foco forte em Claude Code e talking-head | Boa (local-first, zero cloud) | Média (UI browser concorrente; `ffmpeg` local) | Alta (TypeScript) | Alta | Bom; 100% local | Alta para corte por fala/silêncio; baixa para performance musical/lipsync | **Média** (ótimo para export NLE FCP/Resolve/Premiere; limitado para música cantada) | **REFERÊNCIA** arquitetural (exportação NLE + reforço de `whisper.cpp` no médio prazo) |
| **[video-context/video-tools-mcp](https://github.com/video-context/video-tools-mcp)** | Node.js 20+ / TypeScript, 5 tools (`video_metadata`, `detect_shots`, `extract_frames`, `check_keyframes`, `video_context`) | **MIT** (comercial OK) | Boa; escopo enxuto e focado | Alta (somente leitura; apenas validar jail de diretório) | Alta (Node/TS; só exige remover dependência de `ffprobe` no PATH) | **Excelente** (Node 20+ / TS) | Alta | **Excelente**; 100% local e leve | Alta (shots, frames precisos, GOP/keyframes, schema JSON `video_context`) | **Alta** (inspeção rápida de vídeos gerados antes de editar) | **ADAPTAR** para o Atlas (schema `video_context` + extração de frames/shots/keyframes via `ffmpeg.exe` empacotado) |
| **[PlbKin190/video-editor-mcp](https://github.com/PlbKin190/video-editor-mcp)** | Python 3.9+ (`uv`), FastMCP, wrapper `execute_ffmpeg` | Comunidade (verificar `LICENSE` raiz antes de qualquer uso) | Baixa/média (utilitário individual) | **CRÍTICA / INACEITÁVEL:** `execute_ffmpeg` permite argumentos/caminhos arbitrários no host | Baixa (Python + `ffmpeg`/`ffprobe` no PATH) | Baixa (Python) | Direto (strings propensas a erro de LLM) | Variável; local | Baixa (sem timeline estruturada, sem revisão, sem undo/redo) | **Baixa** (destrutivo e inseguro para videoclipes sincronizados) | **DESCARTAR** (viola Seção 15: zero comandos arbitrários) |
| **[samuelgursky/davinci-resolve-mcp](https://github.com/samuelgursky/davinci-resolve-mcp)** | Python + DaVinci Resolve Studio API (`fusionscript`), modos Compact/Full | **MIT** (comercial OK) | **Alta**; instalador multi-cliente maduro | Média (bridge local para Resolve; depende de script API externa) | Média (Windows suportado, mas **exige DaVinci Resolve Studio instalado**) | Baixa (Python) | N/A (motor Resolve) | Alto (GPU Resolve), local | **Referência de mercado** em cor, marcadores e pós-produção | **Alta em conceito**, porém **inviável como runtime** por exigir Resolve externo pago | **REFERÊNCIA** arquitetural (modo *Compact Compound Tools*, Color Page workflow e marcadores) |
| **[heygen-com/hyperframes](https://github.com/heygen-com/hyperframes)** | TypeScript monorepo (`@hyperframes/core`, `engine`, `producer`, `shader-transitions`), HTML/CSS/GSAP/Lottie/WAAPI + Chrome + FFmpeg | **Apache 2.0** (comercial OK, sem taxa por render) | **Alta**; mantido pela HeyGen, agent-native | **Atenção:** código HTML/JS gerado por IA exige **sandbox estrito** (sem Node, sem rede, CSP rígida) | Média-alta (TS puro; evitar Puppeteer duplicado usando offscreen `BrowserWindow` do Electron já presente!) | **Excelente** (TypeScript) | Alta (pipe de frames para FFmpeg; cuidado com canal alpha `yuva420p`) | Bom (determinístico frame-a-frame) | **Excelente** para motion graphics, tipografia sincronizada, lower thirds e vinhetas | **Muito alta** como camada complementar de motion graphics (sem substituir Editor) | **ADAPTAR** para o Atlas na Etapa 5 (DSL `data-start`/`data-duration` + clock determinístico + shader transitions em sandbox Electron; sem `@hyperframes/studio`, sem Puppeteer, sem Remotion) |
| **[Mnehmos/ffmpeg-llm.mcp](https://github.com/Mnehmos/ffmpeg-llm.mcp)** *(pesquisa adicional)* | TypeScript/Node 18+, **47 tools em 8 categorias**, JSON timeline + compilador `-filter_complex` + `preview_segment` + undo/redo | **MIT** (comercial OK) | **Alta**; arquitetura verifier-gated muito limpa | **Alta** (timeline JSON validada; nunca shell cru; separar OpenRouter) | **Excelente** (TS/Node; adaptar `ffprobe` → `ffmpeg.exe` empacotado) | **Excelente** (TypeScript) | **Excelente** | **Excelente**; local com prévia rápida e render async | **Muito alta** (determinístico, undo/redo, chapters, prévia por segmento) | **Muito alta** — melhor referência arquitetural em TS para o Timeline Engine MCP do Atlas | **ADAPTAR** padrões-chave na Etapa 2 e Etapa 7 (compound timeline ops, `preview_segment`, undo/redo persistido, verifier-gated) |
| **FableCut** *(pesquisa adicional)* | Editor desktop open-source com MCP nativo zero-dep sobre timeline JSON | **MIT** (comercial OK) | Média (recente) | Boa (local-first) | Alta | Alta (TS) | Alta | Bom; local | Boa para cortes simples; sem inteligência musical/lipsync | Média (confirma tese de Editor nativo + MCP próprio) | **REFERÊNCIA** arquitetural (não criar editor concorrente) |
| **0xsline/OpenChatCut** *(pesquisa adicional)* | Editor conversacional + MCP + **Remotion** | Open-source (Remotion tem licença comercial restritiva acima de 3 devs!) | Média | Média | Média | Alta (TS) | Alta | Bom; local | Alta em motion via Remotion | Incompatível com diretriz anti-Remotion e editor concorrente | **DESCARTAR** (usa Remotion + editor concorrente) |
| **VectCutAPI / capcut-mcp** (`sun-guannan/VectCutAPI`, `Atx-Guy/capcut-mcp-server`) *(pesquisa adicional)* | Python / TS manipulando arquivos draft internos do CapCut | Apache 2.0 / MIT | Alta na comunidade CapCut | Baixa confiabilidade (engenharia reversa de formato proprietário) | Média (depende de CapCut desktop) | Média | N/A | Local | Frágil a updates do CapCut | Desnecessário: Atlas já possui Editor nativo + `clipCutExportPlan.ts` | **DESCARTAR** |
| **AdobePremiereProMCP / kdenlive-mcp** *(pesquisa adicional)* | Bridges CEP/ExtendScript (Premiere) e D-Bus/MLT (Kdenlive) | MIT | Média | Média | Ruim para Atlas (Premiere exige assinatura Adobe; Kdenlive D-Bus foca Linux) | Baixa | N/A | Local (NLE externo) | Alta no NLE externo | Não substitui pós-produção integrada do Atlas | **DESCARTAR** como runtime (manter opção futura de export `.otio`/FCPXML) |

### 3.2 Matriz Comparativa de Bibliotecas Locais de Media & Music Intelligence

| Biblioteca / Motor | Domínio | Licença Comercial | Impacto no Instalador Windows/Electron | Evidência vs. Recursos Já Existentes no Atlas | Classificação |
| --- | --- | --- | --- | --- | --- |
| **FFmpeg 6.1.1 empacotado (`ffmpeg-static`)** | Cor, Transições, Frames, Contact Sheets, Blur, Freeze, Exposure, Scene Cut, Motion (`vidstabdetect`), Loudness | GPLv3 (invocado como processo filho separado `spawn`, fronteira padrão já vigente no Atlas) | **Zero acréscimo** (já empacotado) | 21+ filtros verificados localmente no binário real. Cobre cor, media intelligence e `xfade` sem novas libs. | **INCORPORAR DIRETAMENTE** |
| **Atlas `acousticEngine.ts` + `MusicIntelligenceOrchestrator`** | BPM, beats, downbeats, onsets, energia, estrutura, vocal/instrumental | Proprietário Atlas (interno) | **Zero acréscimo** (TypeScript puro) | Já opera em PCM decodificado sem Python, determinístico e rápido no Windows. | **INCORPORAR DIRETAMENTE** |
| **`faster-whisper` (1.2.1 INT8 DTW)** | Transcrição + timestamps por palavra + alinhamento de letra | MIT (`faster-whisper` / CTranslate2) | Já em produção | Validado na PoC (`docs/WHISPER_FFMPEG8_POC_REPORT_2026-12-02.md`): MAE `0,284 s`, `90,9–100%` pausas limpas (2,6×–5× mais preciso que `af_whisper` do FFmpeg 8). | **INCORPORAR DIRETAMENTE** (reutilizar resultados persistidos; nunca retranscrever) |
| **FFmpeg 8 (`af_whisper`) / `whisper.cpp`** | Fallback zero-Python de transcrição | MIT (`whisper.cpp`) / GPL (`ffmpeg`) | Requer binário novo (fora da Etapa 1) | PoC provou que `af_whisper` NÃO deve substituir `faster-whisper` em música; `whisper.cpp` direto (`--dtw`) fica como opção de médio prazo apenas para fallback zero-Python. | **REFERÊNCIA** (manter resultado da PoC; não substituir `faster-whisper`) |
| **Atlas `lipsyncQc` (StableSyncNet) + `videoQualityInspectionEngine.ts` + `FramingAnalysisService.ts`** | QC LipSync, estabilidade RGB, freeze, drift RMS, sujeito/enquadramento | Interno / runtime dedicado já empacotado | **Zero acréscimo** | Já testados e calibrados no projeto. | **INCORPORAR DIRETAMENTE** |
| **Essentia** | Análise musical avançada (MIR) | **GNU AGPLv3** (exige licença comercial paga da UPF para app fechado!) | Muito alto (C++/Python no Windows) | **Bloqueador legal AGPLv3** para distribuição comercial fechada do Atlas Studio. | **DESCARTAR** |
| **Librosa** | Análise musical Python (beats, chroma, tempo) | **ISC** (comercial OK) | Alto (~350+ MB com `scipy`, `numpy`, `numba`, `llvmlite` no Windows) | Redundante frente a `acousticEngine.ts` já em TypeScript puro. Só reavaliar se testes reais na Etapa 3 mostrarem lacuna concreta em detecção de compasso/harmonia. | **DESCARTAR na v1** (reavaliar somente sob evidência na Etapa 3) |
| **PySceneDetect** | Detecção de cortes de cena | **BSD 3-Clause** (comercial OK) | Médio (Python + OpenCV) | Cenas do Atlas já são clipes individuais gerados por cena + FFmpeg `scdet`/`select=gt(scene,...)` já cobre detecção de cortes internos sem Python. | **DESCARTAR na v1** |
| **OpenCV (`cv2` / `opencv4nodejs`)** | Visão computacional (nitidez, optical flow, histogramas) | **Apache 2.0** (comercial OK) | Alto (DLLs C++ + `electron-rebuild` ou bundle Python >120 MB) | FFmpeg `blurdetect`, `signalstats`, `vidstabdetect`, `freezedetect`, `vmafmotion` + visão multimodal sobre contact sheets cobrem >95% sem bloat nem risco de ABI do Electron. | **DESCARTAR na v1** (reavaliar apenas se Etapa 3 exigir optical flow denso por pixel) |

---

## 4. Arquitetura Definitiva do Atlas Editor MCP

### 4.1 Diagrama Arquitetural End-to-End

```mermaid
flowchart TB
    subgraph UI["Interface Atlas Studio (Electron Renderer · Visual Renaissance / Atlas Noir)"]
        EditorUI["EditorPage.tsx\n(Timeline, PreviewPlayer, Color, Versões, Manual 100%)"]
        DirectorUI["Painel Diretor de Pós-Produção\n(Provedor, Especialidade ativa, Decisões, Prévias, Pausa/Cancelar)"]
    end

    subgraph Providers["Camada Unificada de Provedores (Agnóstica · Seleção por Etapa)"]
        P_Claude["Claude\n(Anthropic API/Agent SDK via API Key\nou CLI local claude BYO)"]
        P_Codex["Codex\n(CodexService / app-server / CLI)"]
        P_Agy["Antigravity\n(AntigravityService stream-json)"]
        P_Manual["Modo Manual\n(Sem IA conectada)"]
    end

    subgraph Orchestrator["Orquestrador de Pós-Produção (Electron Main Process)"]
        PostProd["AiPostProductionDirector\n(8 Especialidades Coordenadas +\nCiclo Controlado de Autocrítica max=2)"]
        ProgEdit["ProgressiveEditorAssemblyService\n(Montagem Progressiva + Proteção Manual)"]
        CapAdapt["ProviderMediaAdapter\n(Adapta frames/contact-sheets/métricas\nàs modalidades reais do provedor)"]
    end

    subgraph MCP["Atlas Editor MCP (Mesma Infraestrutura Existente)"]
        Stdio["AtlasMcpStdioServer\n(JSON-RPC 2.0 · 2025-03-26 · Stdio)"]
        Broker["atlasCentralBroker.ts\n(Named Pipe / UDS · Single-Writer · Bearer Auth · Audit JSONL)"]
        Executor["AtlasToolsExecutor + AtlasEditorMcpRouter\n(Zod v4 · expectedRevision · Idempotency · Path Jail)"]
    end

    subgraph Engines["Motores Locais Determinísticos (Zero Cloud Obrigatório)"]
        CtxEngine["Creative Context Query Engine\n(Sob demanda, resumido, anti-injection)"]
        MediaIntel["Media Intelligence Engine\n(FFmpeg signalstats/blur/freeze/scdet/vidstab/tile\n+ videoQualityInspection + lipsyncQc)"]
        MusicIntel["Music Intelligence Engine\n(acousticEngine TS + faster-whisper DTW\n+ cortes/estrutura/energia persistidos)"]
        TimelineEng["Timeline & Color Engine\n(timelineOps + ColorGrade + Keyframes +\nxfade + Revisões SQLite v74 + Undo/Redo)"]
        HFSandbox["HyperFrames Sandbox Renderer\n(Electron Offscreen Window · sandbox:true\nnodeIntegration:false · CSP rígida · RGBA -> FFmpeg)"]
        FFExport["EditorExport & Preview Engine\n(exportPlan.ts + preview_segment + final MP4)"]
    end

    subgraph Storage["Persistência Local (SQLite Single-Writer + Workspace Autorizado)"]
        DB["SQLite (sql.js)\neditor_projects · editor_assets · editor_timeline_revisions\neditor_director_sessions · ai_studio_*"]
        FS["Pasta do Projeto\n01_Audio · 06_Imagens · 07_Videos · 08_Editor\n08_Editor/hyperframes · 08_Editor/previews · 09_Exportacao"]
    end

    EditorUI <-->|IPC + editor:projectChanged| Orchestrator
    DirectorUI <-->|IPC tempo real| PostProd
    P_Manual --> EditorUI

    PostProd --> CapAdapt
    PostProd --> P_Claude & P_Codex & P_Agy
    P_Claude & P_Codex & P_Agy <-->|MCP Stdio| Stdio
    Stdio <-->|Named Pipe + Bearer| Broker
    Broker --> Executor

    ProgEdit --> TimelineEng
    ProgEdit -.->|Ao finalizar mídias\n(se autorizado)| PostProd

    Executor --> CtxEngine & MediaIntel & MusicIntel & TimelineEng & HFSandbox & FFExport
    CtxEngine & TimelineEng --> DB
    MediaIntel & MusicIntel & HFSandbox & FFExport --> FS
    TimelineEng --> FS
```

### 4.2 Princípios Arquiteturais Inegociáveis

1. **Fonte única de verdade (`EditorProject` + `EditorTimeline` no SQLite):** toda operação de IA ou do usuário muta o mesmo projeto nativo no Editor. Não existem timelines paralelas nem motores de edição concorrentes.
2. **Controle de Concorrência Otimista (`expectedRevision`):** toda mutação MCP exige o inteiro `expectedRevision` lido previamente. Se o usuário editou a timeline na UI entre a leitura e a escrita da IA, o Broker rejeita atomicamente com `TIMELINE_REVISION_CONFLICT` (retornando a revisão atual e o diff de clipes tocados pelo usuário) para que a IA releia e respeite a edição manual.
3. **Journal Persistido, Reversibilidade e Comparação (`editor_timeline_revisions` — migração futura v74):** cada transação MCP ou snapshot manual grava uma revisão imutável (`revision`, `parent_revision`, `actor: 'user' | 'ai_progressive' | 'ai_director'`, `specialty`, `provider`, `summary`, `diff_json`, `timeline_json`, `created_at`), habilitando undo/redo real no servidor, restauração de qualquer versão e comparação objetiva entre montagens (`AI Original`, `AI Refinada`, `Editada pelo Usuário`).
4. **Invariantes Técnicas Verificadas em Código (Verifier-Gated):** antes de confirmar qualquer commit na timeline, um validador determinístico impõe:
   - Faixa **Master WAV Original** sempre presente, `locked: true`, `muted: false`, `start: 0`, duração idêntica à música original;
   - Clipes de vídeo sobre a música sempre `muted: true, volume: 0` (exceto autorização explícita);
   - Cenas `vocal_lipsync`: `playbackRate` imutável (`1.0`), `inPoint` preservando `syncOffsetSec` aprovado (desvio bloqueado salvo `allowApprovedOffsetOverride` autorizado pelo usuário), proibição de transições `xfade` que invadam fala labial ativa;
   - Nenhum clipe ou trilha com `locked: true` (ou editado manualmente pelo usuário no modo Assistido/Autônomo) pode ser sobrescrito, movido ou apagado pela IA;
   - Detecção automática de lacunas involuntárias (> 80 ms) e frames pretos.
5. **Isolamento de Dados e Defesa contra Prompt Injection:**
   - Todos os campos vindos de letras, nomes de arquivos, prompts antigos, relatórios de QC ou metadados de mídia são encapsulados como dados estruturados com marcação de origem (`untrustedData: true`) e passam por `sanitizeUntrustedExternalText` — **nunca** são concatenados como instruções de sistema.
   - Todo caminho de arquivo passa por `resolveSafeProjectPath` (jail estrito no diretório da produção autorizada) e verificação de ownership (`authenticatedUserId` imutável do Bearer grant do Broker).

---

## 5. Contratos Definitivos do Atlas Editor MCP

Todas as ferramentas seguem o padrão já estabelecido em `src/shared/aiStudio/contracts.ts`: validação estrita via **Zod v4**, retorno no envelope `ToolResultEnvelope<T>` (`ok | conflict | needs_approval | recoverable_error | fatal_error | auth_expired`), `requestId` para idempotência e anotação MCP `readOnlyHint` / `destructiveHint`. Para evitar saturação da janela de contexto (lição do `davinci-resolve-mcp` e `ffmpeg-llm.mcp`), adotamos **ferramentas compostas e coesas (~28 tools em 7 domínios)** em vez de centenas de micro-endpoints.

### 5.1 Grupo A — Contexto Criativo Sob Demanda (Somente Leitura)

*Regra de eficiência:* nunca despejar todos os arquivos de uma vez; retornar índices enxutos com IDs, hashes e consultas paginadas/filtradas por cena ou seção.

| Ferramenta MCP | Entrada principal (Zod) | Saída estruturada |
| --- | --- | --- |
| `editor_get_creative_brief` | `{ projectId, runId }` | Resumo estruturado do conceito criativo aprovado, formato, estilo Suno, Documento Mestre (seções editoriais), Bíblia Visual (paleta, luz, lentes, regras de continuidade), identidade do artista (sem binários — apenas caminhos/IDs das CharacterSheets/BandSheets e notas) e perfil editorial derivado da música. |
| `editor_get_storyboard_context` | `{ projectId, runId, sceneNumbers?: number[], sectionFilter?: string }` | Lista estruturada das cenas planejadas: `sceneId`, `sceneNumber`, `sceneKind`, `requiresLipSync`, `editStartSec`, `editEndSec`, `syncOffsetSec`, `musicalSection`, `lyricExcerpt`, `emotion`, `framing`, `cameraMotion`, `lighting`, prompts de geração e continuidade `initialState`/`finalState`. |
| `editor_list_media_assets` | `{ projectId, runId, sceneNumber?: number, role?: 'frame_image'\|'lipsync_video'\|'broll_video'\|'all', includePreviousVersions?: boolean }` | Inventário paginado de mídias disponíveis em disco com `sceneAssetId`, `editorAssetId`, `version`, `durationSec`, `width`, `height`, `fps`, `provider`, `modelUsed`, `approvalStatus`, `lockedByHuman`, `qcScore` e estado na timeline. |
| `editor_get_qc_reports` | `{ projectId, runId, sceneNumbers?: number[] }` | Relatórios estruturados de QC técnico, visual e LipSync (sem falsos positivos: declara explicitamente quando LipSync não foi avaliado), defeitos detectados e recomendações pendentes. |
| `editor_get_reference_visuals` | `{ projectId, runId, kinds: Array<'character_sheet'\|'band_sheet'\|'wardrobe'\|'scenario'\|'scene_frame'>, maxImages?: number }` | Retorna referências autorizadas (caminhos + thumbnails otimizadas quando o provedor suporta visão) restritas ao projeto autorizado. |

### 5.2 Grupo B — Media Intelligence (Inspeção Visual Real, Agnóstica de Provedor)

| Ferramenta MCP | Entrada principal (Zod) | Saída estruturada |
| --- | --- | --- |
| `editor_inspect_video_technical` | `{ projectId, runId, assetId }` | Executa análise local via `ffmpeg.exe` empacotado + `videoQualityInspectionEngine`: duração/fps/resolução reais, `signalstats` (exposição `yAvg`, contraste `yMin/yMax/ySpread`, saturação `satAvg`, tendência cromática `uAvg/vAvg`), `blurdetect` (score de nitidez), `freezedetect` (intervalos congelados), `blackdetect`, `scdet` (cortes internos), `vidstabdetect` (amplitude e direção estimada de movimento de câmera) e correlação/drift de áudio quando aplicável. |
| `editor_extract_frames` | `{ projectId, runId, assetId, timestampsSec?: number[], count?: number, maxWidth?: number }` | Extrai frames JPEG determinísticos em `08_Editor/inspection/` (com cache por `sha256` do vídeo + timestamps), devolvendo caminhos autorizados + metadados (e blocos de imagem apenas quando o provedor suportar `supportsImages`). |
| `editor_build_contact_sheet` | `{ projectId, runId, assetId, columns?: number, rows?: number, startSec?: number, endSec?: number, drawTimestamps?: boolean }` | Gera grade visual (`tile` + `drawtext` no FFmpeg) cobrindo o clipe inteiro ou trecho específico, otimizada para consumo de tokens por modelos de visão (1 imagem em vez de 12–16 imagens isoladas). |
| `editor_analyze_framing_and_continuity` | `{ projectId, runId, assetIds: string[] }` | Reaproveita `FramingAnalysisService` (`detectSubjectsInRgb` + `trackSubjects`) + `signalstats` entre clipes adjacentes para medir repetição de enquadramento, salto de exposição/temperatura de cor (`deltaLuma`, `deltaTemp`) e risco de *jump cut*. |
| `editor_compare_scene_takes` | `{ projectId, runId, sceneNumber }` | Compara todas as versões/takes em disco de uma cena em uma única matriz objetiva (duração útil pós-`syncOffsetSec`, nitidez, freeze, estabilidade RGB, exposição/cor, score LipSync QC, status humano) + contact sheet comparativa lado a lado. |

### 5.3 Grupo C — Music Intelligence (Compreensão Real da Música)

| Ferramenta MCP | Entrada principal (Zod) | Saída estruturada |
| --- | --- | --- |
| `editor_get_music_structure` | `{ projectId, runId }` | Reaproveita o relatório persistido do `MusicIntelligenceOrchestrator` / `MusicAnalysisPipelineService` (zero reanálise desnecessária): BPM global/local, assinatura estimada, seções (`intro`, `verso`, `pre_refrao`, `refrao`, `ponte`, `solo_instrumental`, `climax`, `outro`), curva de energia por seção, pausas/respiração e trechos vocais vs. instrumentais. |
| `editor_get_beat_and_energy_grid` | `{ projectId, runId, startSec: number, endSec: number, includeWeakBeats?: boolean }` | Retorna `BeatMarker[]` (`timeSec`, `strength`, `isDownbeat`), onsets fortes e `StructuralTransition[]` (`buildup`, `drop`, `resolution`, `texture_change`) na janela solicitada, permitindo escolhas musicais artísticas (nunca corte mecânico em toda batida). |
| `editor_get_lyric_timestamps` | `{ projectId, runId, startSec?: number, endSec?: number, granularity?: 'cue' \| 'word' }` | Retorna legendas e palavras sincronizadas pelo `faster-whisper` DTW já validadas (com aviso explícito caso a faixa esteja em `cue_level`), ideais para proteger cortes sobre sílabas cantadas e alinhar tipografia animada. |

### 5.4 Grupo D — Timeline Engine (Edição Real, Persistida, Validada e Reversível)

| Ferramenta MCP | Entrada principal (Zod) | Saída estruturada |
| --- | --- | --- |
| `editor_get_timeline_state` | `{ projectId, runId, includeClips?: boolean, rangeStartSec?: number, rangeEndSec?: number }` | Retorna `editorProjectId`, `revision` (inteiro monotônico), `hasManualEdits`, `duration`, `tracks`, `clips` (filtráveis por janela temporal), `markers`, `musicalCuts`, `hyperFramesSlots`, `progressiveSummary` e lista de clipes bloqueados/editados manualmente. |
| `editor_timeline_mutate` | `{ projectId, runId, expectedRevision: number, requestId: string, actorSpecialty: PostProdSpecialty, rationale: string, operations: EditorMutationOp[] }` | Executa um lote atômico de operações tipadas (100% tudo-ou-nada), valida invariantes inegociáveis, persiste no SQLite incrementando `revision`, grava entrada em `editor_timeline_revisions` e emite `editor:projectChanged` para a UI em tempo real. |
| `editor_timeline_undo` / `editor_timeline_redo` | `{ projectId, runId, expectedRevision: number, steps?: number }` | Desfaz/refaz operações reais na pilha persistida de revisões do projeto, respeitando locks manuais e atualizando a UI. |
| `editor_list_timeline_revisions` | `{ projectId, runId, limit?: number }` | Lista histórico auditável de revisões (ID, `revision`, `actor`, `specialty`, `provider`, `rationale`, `createdAt`, marcador `isAiOriginal`, `isCurrent`). |
| `editor_compare_revisions` | `{ projectId, runId, revisionA: number, revisionB: number }` | Gera diff estruturado entre duas versões da montagem (clipes adicionados/removidos/movidos/cortados, alterações de cor/transição/legenda/motion) para comparação na UI e autocrítica. |
| `editor_restore_revision` | `{ projectId, runId, targetRevision: number, expectedRevision: number, preserveManualLockedClips?: boolean }` | Restaura uma revisão específica criando nova revisão auditável (sem apagar histórico anterior). |
| `editor_validate_timeline` | `{ projectId, runId }` | Executa auditoria determinística completa: cobertura visual sem lacunas (>80 ms), integridade do master WAV, ausência de áudio duplicado em vídeos, respeito a `syncOffsetSec`, status dos 6 slots progressivos e prontidão para exportação final. |

**Operações tipadas aceitas em `editor_timeline_mutate.operations` (`EditorMutationOp`):**
- `create_track` / `update_track` / `reorder_tracks`
- `insert_clip` / `move_clip` / `trim_clip` / `split_clip` / `delete_clip` / `reorder_sequence`
- `select_scene_take` / `place_broll_overlay` / `replace_scene_clip`
- `adjust_sync_offset` *(bloqueia alteração arbitrária de offsets aprovados em LipSync sem flag explícita de autorização do usuário)*
- `set_clip_audio` *(volume, mute, fadeIn, fadeOut — jamais muta ou altera duração da faixa master)*
- `set_clip_transition` *(aplica transição suportada `xfade` / catálogo com duração controlada; bloqueia transição destrutiva sobre performance labial ativa)*
- `set_clip_transform_framing` *(fit, scale, offsetX, offsetY, rotation, opacity, crop)*
- `set_clip_keyframes` *(keyframes interpoláveis para `scale`, `offsetX`, `offsetY`, `opacity`, `volume`)*
- `set_clip_effects` *(somente IDs válidos do `effectsCatalog.ts` com teto de intensidade)*
- `upsert_caption` / `delete_caption`
- `upsert_marker` / `delete_marker`
- `set_clip_or_track_lock`

### 5.5 Grupo E — Color Engine (Colorização Profissional Editável e Reversível)

| Ferramenta MCP | Entrada principal (Zod) | Saída estruturada |
| --- | --- | --- |
| `editor_analyze_color_continuity` | `{ projectId, runId, clipIds?: string[] }` | Mede via FFmpeg `signalstats` a luminância média/pico, saturação média e balanço U/V de cada clipe na timeline, sinalizando automaticamente **clipes destoantes** (ex.: cena 2 EV mais escura ou mais fria que a adjacente) com deltas numéricos. |
| `editor_set_clip_color_grade` | `{ projectId, runId, expectedRevision: number, clipId: string, grade: EditorClipColorGrade, rationale: string }` | Aplica correção paramétrica editável e reversível no clipe (`exposureEv`, `contrast`, `saturation`, `vibrance`, `temperatureKDelta`, `tint`, `shadows`, `midtones`, `highlights`, `curves`, `lutPath`, `lutIntensity`), compilada para FFmpeg (`exposure`, `colortemperature`, `eq`, `colorbalance`, `curves`, `lut3d`) e refletida no preview em tempo real. |
| `editor_harmonize_scene_color` | `{ projectId, runId, expectedRevision: number, referenceClipId: string, targetClipIds: string[], strength?: number, protectSkinTones?: boolean }` | Calcula ajustes conservadores de exposição, contraste e temperatura para harmonizar cenas destoantes em relação a um clipe-âncora da mesma locação/iluminação, preservando tons de pele e paleta da Bíblia Visual (limites clamped). |
| `editor_apply_color_preset_or_lut` | `{ projectId, runId, expectedRevision: number, clipIds: string[], presetId?: string, lutRelativePath?: string, intensity?: number }` | Aplica preset cinematográfico calibrado para a produção ou `.cube` autorizado dentro do workspace (com `intensity` editável; política editorial impede aplicar cegamente a mesma LUT em toda produção). |

### 5.6 Grupo F — HyperFrames Motion Graphics (Sandbox Isolado, Zero Remotion)

| Ferramenta MCP | Entrada principal (Zod) | Saída estruturada |
| --- | --- | --- |
| `editor_list_motion_capabilities` | `{ projectId, runId }` | Lista recursos disponíveis: biblioteca `atlasMotion` (338+ modelos nativos), engine `hyperframes_sandbox` (HTML5/CSS/SVG/Canvas/GSAP/WAAPI/Lottie com clock determinístico), fontes locais autorizadas e slots `hyperFramesSlots` da timeline. |
| `editor_create_hyperframes_composition` | `{ projectId, runId, compositionId: string, kind: EditorHyperFramesSlotKind, durationSec: number, fps?: number, width?: number, height?: number, htmlSource: string, cssSource?: string, jsSource?: string, paramsSchema?: Record<string, unknown>, params?: Record<string, unknown> }` | Persiste uma composição original, inspecionável e parametrizável em `08_Editor/hyperframes/<compositionId>/`, executa validação estática de segurança (proíbe `fetch`, `XMLHttpRequest`, `WebSocket`, `eval`, `Function`, `require`, `process`, URLs externas) e linter estrutural (`data-start`/`data-duration`). |
| `editor_render_hyperframes_composition` | `{ projectId, runId, compositionId: string, mode: 'preview_frames' \| 'alpha_overlay' }` | Renderiza a composição no **Electron Offscreen Sandbox** frame a frame com clock determinístico (`window.__atlasClock.seek(t)`), produzindo frames de inspeção ou overlay com canal alpha (`prores_ks`/`png`/`yuva420p`) salvo no workspace do projeto. |
| `editor_attach_hyperframes_to_timeline` | `{ projectId, runId, expectedRevision: number, compositionId: string, startSec: number, trackId?: string, slotId?: string }` | Insere o clipe de motion graphics na trilha de títulos/overlays da timeline nativa e atualiza o status do contrato `hyperFramesSlots` para `'rendered_overlay'`, preservando a composição original editável e reversível. |

### 5.7 Grupo G — Prévia, Autocrítica e Entrega

| Ferramenta MCP | Entrada principal (Zod) | Saída estruturada |
| --- | --- | --- |
| `editor_render_preview_segment` | `{ projectId, runId, startSec: number, endSec: number, resolution?: '480p' \| '720p', includeAudio?: boolean }` | Renderiza rapidamente um trecho proxy da timeline real em `08_Editor/previews/` (usando o mesmo `exportPlan.ts` com preset ultrarrápido), retornando caminho do MP4 + métricas técnicas (duração, áudio, frames pretos/congelados). |
| `editor_inspect_rendered_preview` | `{ projectId, runId, previewPath: string, sampleCount?: number }` | Gera contact sheet + relatório técnico (`blackdetect`, `freezedetect`, `signalstats`, `ebur128`, `scdet`) da prévia renderizada para alimentar a etapa de autocrítica da IA com evidência real. |
| `editor_record_director_decision` | `{ projectId, runId, sessionId: string, specialty: PostProdSpecialty, cycleNumber: number, findings: DirectorFinding[], actionsTaken: string[], qualityScore: number, readyForDelivery: boolean }` | Registra de forma auditável e exibível na UI as decisões reais de cada especialidade, problemas encontrados, melhorias aplicadas e veredito do ciclo (bloqueado automaticamente se `readyForDelivery === true` sem evidência de prévia validada). |

---

## 6. Arquitetura Compartilhada de Provedores: Claude, Codex e Antigravity

### 6.1 Conformidade Oficial da Anthropic (Verificada)

Com base na documentação oficial de **Claude Code** e **Claude Agent SDK** da Anthropic:
- Assinaturas pessoais (**Claude Pro / Max**) autorizam o uso interativo/local direto pelo próprio assinante no CLI `claude`, mas **a Anthropic proíbe que aplicativos de terceiros ou agentes construídos sobre o Claude Agent SDK intermediem logins `claude.ai` ou reutilizem rate limits de assinatura consumer** sem aprovação prévia explícita.
- Para integração programática embutida em aplicativo de terceiros (via Anthropic API ou `@anthropic-ai/claude-agent-sdk`), é obrigatório o uso de **Developer API Key** (faturamento por tokens na conta da Anthropic Console) ou provedores cloud autorizados (Bedrock/Vertex/Foundry).
- Além disso, a presença de `ANTHROPIC_API_KEY` no ambiente do `claude` CLI pode sobrepor silenciosamente o login pessoal do usuário — comportamento que o Atlas Studio **jamais permitirá sem indicação clara na UI**.

### 6.2 Arquitetura Unificada Multi-Provedor

```typescript
export type AtlasAiProviderId = 'antigravity' | 'codex' | 'claude_api' | 'claude_cli'
export type AtlasProductionStageKey = 'planning' | 'prompts' | 'post_production_editing'

export interface StageProviderSelection {
  planning: AtlasAiProviderId
  prompts: AtlasAiProviderId
  postProductionEditing: AtlasAiProviderId | 'manual_only'
}
```

| Provedor / Modo | Transporte & Integração MCP | Autenticação & Cobrança | Capacidade Multimodal Real | Regras de Segurança no Atlas |
| --- | --- | --- | --- | --- |
| **Claude (API Oficial / Agent SDK)** (`claude_api`) | `@anthropic-ai/sdk` ou `@anthropic-ai/claude-agent-sdk` conectado ao `AtlasMcpStdioServer` local | `ANTHROPIC_API_KEY` própria do usuário, criptografada com Electron `safeStorage` (faturamento direto na Anthropic Console) | **Texto + Imagens (Visão)** nativas via Messages API; vídeo/áudio via contact sheets + frames + métricas MCP | Chave injetada apenas na memória do processo Main; **nunca** gravada em logs, prompts, `.json` de workspace ou variáveis visíveis ao agente; sem troca silenciosa. |
| **Claude Code CLI Local (BYO)** (`claude_cli`) | Subprocesso gerenciado `claude -p --mcp-config <temp-mcp.json> --output-format stream-json` conectado ao mesmo `AtlasMcpStdioServer` | Credenciais próprias do usuário já configuradas no `claude` local (verificado via `claude auth status --text` exibido de forma transparente na UI) | Texto + leitura controlada de imagens/contact sheets na pasta temporária autorizada | **Nunca** coleta/armazena tokens OAuth `claude.ai`; remove `ANTHROPIC_API_KEY` do env filho quando o usuário escolher explícitamente sessão local, evitando cobrança acidental; `--allowedTools` restrito **apenas** às tools `mcp__atlas_editor__*` (zero bash/filesystem arbitrário!). |
| **Codex** (`codex`) | `CodexService` / `app-server` existente + `AtlasMcpStdioServer` | Autenticação já existente no Atlas | Texto + `--image` conforme `resolveAgentCapabilities` | Reaproveita 100% o runtime e guardas existentes. |
| **Antigravity** (`antigravity`) | `AntigravityService` (`stream-json`, `--resume`, `inactivityTimeoutMs`) + `AtlasMcpStdioServer` | Autenticação já existente no Atlas | Texto + imagens/mídias em `--add-dir` conforme `resolveAgentCapabilities` | Reaproveita 100% o runtime e recuperação de timeout já validados. |
| **Modo Manual** (`manual_only`) | Nenhum provedor acionado | Zero custo / zero conta de IA | N/A | Editor 100% funcional offline e independente de qualquer assinatura. |

### 6.3 Adaptador Multimodal Agnóstico (`ProviderMediaAdapter`)

Nenhum provedor é assumido como capaz de ingerir vídeos completos ou WAVs brutos:
1. Consulta `resolveAgentCapabilities(provider, modelId)` em `src/shared/agents/capabilities.ts`.
2. **Se `supportsImages === true`:** entrega contact sheets otimizadas (`1280×720`, 3×3 ou 4×3 com timestamps) e frames-chave específicos + métricas numéricas JSON (`signalstats`, `blurdetect`, `lipsyncQc`, `acousticEngine`).
3. **Se texto apenas (`supportsImages === false`):** entrega exclusivamente métricas determinísticas detalhadas, descrições de storyboard, dados de `FramingAnalysisService` e resultados do QC visual já persistidos — sempre sinalizando explicitamente na auditoria da sessão que a revisão foi baseada em métricas estruturadas sem inspeção visual direta.

---

## 7. Equipe Inteligente de Pós-Produção e Ciclo Controlado de Autocrítica

### 7.1 As 8 Especialidades Coordenadas (Sem Exigir 8 Agentes Separados)

As 8 especialidades rodam como **fases coordenadas dentro de uma única sessão controlada** do provedor escolhido para edição (compartilhando o mesmo `Atlas Editor MCP`, com orçamento de chamadas, tempo e tokens explícito por produção):

| Fase | Especialidade | Ferramentas MCP Principais | Contribuição Concreta na Timeline |
| --- | --- | --- | --- |
| **1** | **A. Diretor de Pós-Produção** | `editor_get_creative_brief`, `editor_get_music_structure`, `editor_get_storyboard_context`, `editor_list_media_assets` | Define o *Plano Editorial Autoral* desta música específica (ritmo por seção, arco emocional, identidade de cortes, política de cor e motion — diferenciando acústico, show de arena, sertanejo narrativo, rock cinematográfico etc.). |
| **2** | **C. Editor Musical** | `editor_get_beat_and_energy_grid`, `editor_get_lyric_timestamps` | Marca downbeats estruturais, entradas de refrão, builds, drops, solos instrumentais e respiros vocais (`upsert_marker`) definindo onde cortar com intenção musical (sem cortar mecanicamente em toda batida). |
| **3** | **D. Especialista em Continuidade Visual** | `editor_compare_scene_takes`, `editor_build_contact_sheet`, `editor_analyze_framing_and_continuity` | Seleciona o melhor take de cada cena (quando há múltiplas versões), evita repetição de enquadramentos consecutivos, respeita continuidade espacial/figurino e sinaliza defeitos visuais ou congelamentos. |
| **4** | **B. Editor Cinematográfico** | `editor_get_timeline_state`, `editor_timeline_mutate` | Executa montagem real: ajusta duração/entradas de B-rolls sobre trechos instrumentais ou coberturas intencionais, alterna câmeras, valoriza solos e clímax, aplica reenquadramento suave/keyframes quando motivado e preserva 100% do LipSync e edições manuais. |
| **5** | **E. Colorista** | `editor_analyze_color_continuity`, `editor_harmonize_scene_color`, `editor_set_clip_color_grade` | Corrige cenas destoantes em exposição/temperatura/contraste, harmoniza iluminação dentro da mesma locação preservando tons de pele e aplica estética cromática coerente com a Bíblia Visual (sem LUT genérica repetida). |
| **6** | **F. Motion Designer** | `editor_list_motion_capabilities`, `editor_create_hyperframes_composition`, `editor_render_hyperframes_composition`, `editor_attach_hyperframes_to_timeline` | Cria/parametriza título cinematográfico de abertura, identificação do artista, lower thirds, vinhetas ou encerramento original via HyperFrames Sandbox (ou `atlasMotion` nativo), integrados e editáveis na timeline. |
| **7** | **G. Especialista em Legendas** | `editor_get_lyric_timestamps`, `editor_timeline_mutate` (`upsert_caption`) | Revisa sincronização, quebras de linha, posicionamento seguro (sem cobrir boca/rosto), contraste e legibilidade das legendas reaproveitadas do `faster-whisper` DTW. |
| **8** | **H. Supervisor de Qualidade (Autocrítica)** | `editor_validate_timeline`, `editor_render_preview_segment`, `editor_inspect_rendered_preview`, `editor_record_director_decision` | Renderiza prévias reais dos pontos críticos (abertura, refrão, transições, clímax, encerramento), inspeciona evidências técnicas e visuais, lista problemas concretos e autoriza no máximo **1 ciclo extra de refinamento cirúrgico** antes da entrega. |

### 7.2 Ciclo Controlado de Autocrítica e Limites Anti-Loop

```mermaid
flowchart LR
    S1["1. Contexto & Música\n(Brief + Estrutura + Beats)"] --> S2["2. Inspeção de Mídias\n(Takes + Contact Sheets + QC)"]
    S2 --> S3["3. Estratégia Autoral\n(Plano Editorial da Música)"]
    S3 --> S4["4. Montagem + Cor +\nMotion + Legendas"]
    S4 --> S5["5. Validação + Prévia Real\n(exportPlan proxy FFmpeg)"]
    S5 --> S6["6. Inspeção da Prévia\n(Métricas + Contact Sheet)"]
    S6 --> D{"Problemas\ncríticos\nreversíveis?"}
    D -->|"Sim e ciclo < 2"| S7["7. Refinamento Cirúrgico\n(Apenas clipes com defeito)"]
    S7 --> S5
    D -->|"Não ou limite\n(max 2 ciclos)"| S8["8. Entrega Editável\n(review_before_export ou auto_export)"]
```

- **Teto rígido:** `maxRefinementCycles = 2` (1 montagem inicial + no máximo 1–2 rodadas cirúrgicas), teto de tool calls por sessão (`maxToolCalls = 80`), teto de tempo total configurável e suporte imediato a **pausa e cancelamento** via `AbortController` por `runId`.
- **Anti-autoaprovação sem evidência:** `editor_record_director_decision(readyForDelivery: true)` é recusado pelo Broker se `editor_validate_timeline` tiver erros ou se nenhuma prévia real tiver sido renderizada e inspecionada após a última revisão mutada.
- **Três modos de controle do usuário:**
  - **Autônomo:** ao finalizar as mídias na montagem progressiva, executa o pipeline de pós-produção, refina, valida e finaliza conforme `finalizationMode` (`review_before_export` vs `auto_export`).
  - **Assistido:** apresenta o plano editorial e propostas de cada bloco (montagem, cor, motion), aplica somente blocos autorizados pelo usuário e permite revisão passo a passo com comparação de revisões.
  - **Manual:** desabilita completamente qualquer acionamento de IA; o usuário opera todas as ferramentas do Editor diretamente.

---

## 8. Detalhamento Técnico: Color Engine, HyperFrames Sandbox e Interface

### 8.1 Color Engine (`EditorClipColorGrade`)

Extensão aditiva e retrocompatível em `EditorClip` (`colorGrade?: EditorClipColorGrade | null`), 100% editável na UI, reversível e compilada para o `ffmpeg.exe` já empacotado:

| Parâmetro | Faixa controlada | Filtro FFmpeg empacotado | Preview no Renderer |
| --- | --- | --- | --- |
| `exposureEv` | `-2.0 .. +2.0` EV | `exposure=exposure=<ev>` | CSS/Pixi brightness + gamma |
| `temperatureKDelta` | `-1500 .. +1500` K (base 6500 K) | `colortemperature=temperature=<6500+delta>` | Pixi `ColorMatrixFilter` / CSS |
| `contrast` / `saturation` / `gamma` | `0.5..1.8` / `0..2.0` / `0.5..1.8` | `eq=contrast=...:saturation=...:gamma=...` | CSS/Pixi |
| `vibrance` | `-1.0 .. +1.0` | `vibrance=intensity=<v>` | Pixi `ColorMatrixFilter` |
| `shadows` / `midtones` / `highlights` (RGB) | `-0.35 .. +0.35` por canal | `colorbalance=rs=...:gs=...:bs=...:rm=...:gm=...:bm=...:rh=...:gh=...:bh=...` | Pixi shader / approximation |
| `curves` (master/R/G/B) | Pontos normalizados `(0..1, 0..1)` | `curves=master='...':red='...'` | Preview aproximado + render exato FFmpeg |
| `lutRelativePath` + `lutIntensity` | `.cube` dentro da pasta do projeto, `0..1` | `split[a][b];[b]lut3d=file='...':interp=tetrahedral[l];[a][l]blend=all_expr='A*(1-k)+B*k'` | Preview por frame / Pixi |

### 8.2 HyperFrames Sandbox Renderer (Segurança Máxima, Zero Remotion)

- **Execução:** Electron `BrowserWindow({ show: false, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, allowRunningInsecureContent: false } })`.
- **CSP obrigatória:** `default-src 'none'; script-src 'self' 'unsafe-inline' atlas-hf-lib:; style-src 'self' 'unsafe-inline'; img-src atlas-hf-asset: data:; font-src atlas-hf-asset: atlas-hf-lib:; media-src atlas-hf-asset:; connect-src 'none';` — **zero acesso à internet, zero acesso a `require`/`fs`/`child_process`, zero leitura fora dos assets autorizados do projeto**.
- **Clock determinístico:** bibliotecas permitidas (`gsap`, `animejs`, `lottie-web`, CSS Animations/WAAPI) pré-carregadas via protocolo local somente-leitura `atlas-hf-lib://`; o preload mínimo (somente ponte de relógio e sinal `ready`) avança `t = frame / fps`, aguarda `requestAnimationFrame` + fontes carregadas, captura `webContents.capturePage()` (ou Canvas RGBA via `OffscreenCanvas` -> `ArrayBuffer` enviado ao Main Process) e o **Main Process** escreve diretamente no stdin do `ffmpeg.exe` gerando overlay com canal alpha (`-c:v qtrle` ou `png` / `prores_ks -profile:v 4444` para compositing sem perda sobre a timeline no `exportPlan.ts`).
- **Inspecionável e reutilizável:** cada composição fica salva em `08_Editor/hyperframes/<compositionId>/` (`manifest.json`, `index.html`, `style.css`, `script.js`), editável manualmente pelo usuário ou por revisões posteriores da IA.

### 8.3 Experiência de Interface Profissional (Impeccable + Taste Skill + Visual Renaissance)

Na implementação das telas (Etapas 2, 5, 6 e 7), o desenvolvimento seguirá rigorosamente `DESIGN.md` (**Atlas Noir / Visual Renaissance**), auditado com **`impeccable`** (`detect --changed` = 0 anti-patterns) e **`design-taste-frontend`** (sem transformar o editor em landing page):
- **Painel Diretor de Pós-Produção integrado ao `EditorPage.tsx` e `StudioEditingModule.tsx`:** seletor de provedor de edição (`Manual`, `Antigravity`, `Codex`, `Claude API`, `Claude CLI`), modo (`Autônomo` / `Assistido` / `Manual`), estado real da sessão (especialidade em execução, ciclo `1/2`, cenas inspecionadas), feed auditável de decisões com links clicáveis para os clipes alterados na timeline, seletor e comparador de revisões (`Montagem IA Original` vs `IA Refinada` vs `Editada pelo Usuário`), player de prévias renderizadas, lista real de problemas identificados/corrigidos e controles explícitos de **Pausar** e **Cancelar**.
- **Regra de honestidade visual:** exibir **somente** eventos e métricas reais persistidos pelo Broker/Orquestrador — zero progresso simulado, zero timers falsos.

---

## 9. Matriz de Riscos, Segurança e Dependências

| Risco | Severidade | Mitigação Arquitetural Obrigatória |
| --- | --- | --- |
| **Execução arbitrária de comandos / acesso fora do projeto** | Crítica | Zero ferramenta de shell/FFmpeg cru (descarte de `PlbKin190`); todo argumento FFmpeg construído por builders tipados; jail estrito com `resolveSafeProjectPath` e ownership por `authenticatedUserId` do Broker. |
| **Prompt injection via letras, nomes de arquivo ou relatórios de QC** | Alta | Encapsulamento estruturado de todos os metadados como dados (`untrustedData`), sanitização via `sanitizeUntrustedExternalText`, e separação física de prompts de sistema vs payload JSON das ferramentas. |
| **Código malicioso em composições HyperFrames geradas por IA** | Alta | Validação AST/estática pré-render + Electron `BrowserWindow` com `sandbox: true`, `nodeIntegration: false`, `contextIsolation: true`, CSP `connect-src 'none'`, timeout por frame (5 s) e teto de memória/duração. |
| **Conflito entre edição manual do usuário e mutações assíncronas da IA** | Alta | `expectedRevision` obrigatório em toda mutação MCP + proteção `clip.locked` + `computeAiClipFingerprint` + `mergeProgressiveTimelineUpdate` no frontend + rejeição atômica `TIMELINE_REVISION_CONFLICT`. |
| **Violação de termos de uso / cobrança inesperada na integração Claude** | Alta | Proibição técnica de intermediar OAuth `claude.ai`; separação explícita `claude_api` (`safeStorage` API key) vs `claude_cli` (BYO local); remoção de `ANTHROPIC_API_KEY` herdada quando modo CLI pessoal estiver selecionado; zero troca silenciosa de provedor. |
| **Contaminação de licença comercial (AGPL / Remotion)** | Alta | Descarte total de **Essentia (AGPLv3)** e **Remotion**; apenas dependências MIT / Apache 2.0 / ISC / BSD-3 + FFmpeg como processo filho separado com preservação de `ffmpeg.exe.LICENSE`. |
| **Ausência de `ffprobe.exe` no instalador Windows** | Média | Toda rotina de Media Intelligence utiliza `ffmpeg.exe` empacotado (`probeVideo`, `signalstats`, `blurdetect`, `scdet`, `showinfo`, `vidstabdetect`), zero dependência de binários no `PATH`. |
| **Loop infinito de autocrítica ou explosão de tokens/custos** | Média | Limites rígidos (`maxRefinementCycles = 2`, `maxToolCalls = 80`, orçamento de tempo, contact sheets compactas em vez de dezenas de frames avulsos) + cancelamento imediato por `runId`. |

**Dependências novas instaladas na Etapa 1:** **0** (`package.json` 100% inalterado).  
**Dependências futuras previstas apenas quando cada etapa for autorizada:**
- Etapas 2, 3, 4, 5, 7 e 8: **0 novas dependências obrigatórias** (tudo viável com Electron, TypeScript, Zod v4, `sql.js`, `ffmpeg-static`, `gsap`, `animejs`, `lottie-react` e `pixi.js` já instalados!).
- Etapa 6 (somente se autorizada integração direta via API/SDK da Anthropic): `@anthropic-ai/sdk` (MIT) ou `@anthropic-ai/claude-agent-sdk` (MIT/termos Anthropic) — opcional caso o usuário use apenas `claude_cli` / `codex` / `antigravity`.

---

## 10. Plano de Implementação Incremental (Etapas 2 a 8) e Critérios de Aceitação

Cada etapa abaixo será independente, testada com SQLite/mídias descartáveis (zero gasto de créditos/GPUs), auditada com `typecheck` + suítes Vitest e registrada em commit local próprio após aprovação.

| Etapa | Escopo Técnico | Entregáveis Principais | Critérios Objetivos de Aceitação |
| --- | --- | --- | --- |
| **Etapa 2** | **Timeline Engine MCP + Revisões + Reversibilidade** | Migração SQLite v74 (`editor_timeline_revisions` + `revision` em `editor_projects`), extensão de `EditorClip`/`EditorTimeline` (`transform/crop`, `keyframes`, `markers`), `editor_get_timeline_state`, `editor_timeline_mutate`, `undo/redo`, `compare/restore_revision`, `editor_validate_timeline`, suporte a `xfade` real + transform/keyframes no `exportPlan.ts` e integração no Broker/Stdio MCP. | 100% das operações mutam e persistem o `EditorProject` real; `TIMELINE_REVISION_CONFLICT` bloqueia corrida usuário × IA; undo/redo e restauração funcionam após reinício; `locked`/LipSync/Master WAV invioláveis; testes automatizados + `typecheck` 0 erros. |
| **Etapa 3** | **Media Intelligence + Music Intelligence MCP** | Ferramentas dos Grupos A, B e C: `editor_get_creative_brief`, `editor_get_storyboard_context`, `editor_list_media_assets`, `editor_inspect_video_technical` (`signalstats`/`blurdetect`/`freezedetect`/`scdet`/`vidstabdetect`), `editor_extract_frames`, `editor_build_contact_sheet` (`tile`), `editor_compare_scene_takes`, `editor_get_music_structure`, `editor_get_beat_and_energy_grid`, `editor_get_lyric_timestamps` e `ProviderMediaAdapter`. | 100% funcional no Windows usando apenas `ffmpeg.exe` empacotado (sem `ffprobe` no `PATH`, sem OpenCV/Python extra); detecta freeze/blur/exposição/cortes/takes em vídeos fixture reais; reutiliza `faster-whisper` e `acousticEngine` sem reprocessar; respeita jail de projeto. |
| **Etapa 4** | **Montagem Cinematográfica Inteligente + Integração Progressiva** | Motor de direção editorial por identidade musical (acústico vs arena vs narrativo vs rock), `AiPostProductionDirector` com especialidades A, B, C, D e G, integração com `ProgressiveEditorAssemblyService` (disparo pós-mídias conforme autorização, sem reconstruir timeline nem sobrescrever edições manuais) e modos Autônomo/Assistido/Manual. | Duas músicas distintas produzem linguagens de montagem mensuravelmente diferentes; nenhuma cena LipSync perde sincronia; zero reconstrução destrutiva sobre edições manuais; pausa/retomada e multiprojeto preservados. |
| **Etapa 5** | **Color Engine + HyperFrames Motion Graphics Sandbox** | `EditorClipColorGrade` + compilação FFmpeg (`exposure`, `colortemperature`, `eq`, `colorbalance`, `curves`, `lut3d`) + ferramentas do Grupo E (`editor_analyze_color_continuity`, `editor_harmonize_scene_color`, `editor_set_clip_color_grade`); **HyperFrames Sandbox Renderer** (Electron offscreen `sandbox: true`, `nodeIntegration: false`, CSP rígida, clock determinístico, canal alpha) + ferramentas do Grupo F + controles editáveis na UI. | Cenas artificialmente escurecidas/esfriadas são detectadas e harmonizadas de forma reversível; composição HyperFrames personalizada renderiza overlay RGBA determinístico e entra na timeline sem acesso a Node/rede; testes de segurança comprovam bloqueio de `fetch`/`require`/path traversal; zero Remotion. |
| **Etapa 6** | **Provedores Unificados: Claude, Codex e Antigravity** | Estender `AgentProviderId`, implementar adaptadores `claude_api` (`safeStorage` API key) e `claude_cli` (BYO `claude -p --mcp-config`), seletor independente de provedor por etapa na UI e ponte única para o `Atlas Editor MCP` nos três provedores + modo 100% manual. | Seleção independente por etapa (ex.: Planejamento = Antigravity, Prompts = Codex, Edição = Claude) validada; zero troca silenciosa; zero vazamento de credenciais em prompts/logs/arquivos; bloqueio de ferramentas fora do namespace MCP no `claude_cli`; modo Manual funciona 100% sem IA. |
| **Etapa 7** | **Prévia Rápida, Autocrítica Controlada e UI de Direção** | Ferramentas do Grupo G (`editor_render_preview_segment`, `editor_inspect_rendered_preview`, `editor_record_director_decision`), ciclo de autocrítica com teto rígido (`maxRefinementCycles = 2`), painel de direção de pós-produção no Editor e `StudioEditingModule` (auditado por Impeccable + Taste Skill). | Prévia proxy renderiza e é inspecionada com evidência real; autocrítica corrige defeito injetado em teste e encerra dentro do limite de ciclos sem loop infinito; UI exibe somente progresso/decisões reais e passa no `impeccable detect` com 0 anti-patterns. |
| **Etapa 8** | **Validação End-to-End com Produções Reais e Exportação Definitiva** | Testes de integração ponta a ponta com produções isoladas (cópias somente-leitura de mídias reais existentes), revisão manual no Editor, comparação de revisões, exportação final validada por FFmpeg/QC, soak de estabilidade e documentação operacional final. | Clipe final MP4 validado (duração exata do master, áudio sem sobreposição, zero frames pretos/lacunas, LipSync íntegro, cor/motion/legendas preservados, edições manuais intactas), zero regressão nos fluxos atuais do Atlas Studio. |

---

## 11. Critérios de Aceitação desta Etapa 1

- [x] Repositório canônico (`C:\Projetos\AtlasStudio-dev`, `codex/desenvolvimento-local`), `AGENTS.md` e `ATLAS-STATUS.md` auditados.
- [x] Inventário completo dos recursos existentes no Atlas Studio (MCP, Broker, Editor, Export, Media/Music Intelligence, Provedores IA e binário FFmpeg empacotado).
- [x] Pesquisa e matriz comparativa fundamentada cobrindo os 6 MCPs solicitados + 5 projetos adicionais + 5 famílias de bibliotecas de Media/Music Intelligence, com classificação explícita (*Incorporar diretamente*, *Adaptar*, *Referência arquitetural*, *Descartar*).
- [x] Arquitetura definitiva do **Atlas Editor MCP**, contratos completos dos 7 grupos de ferramentas, desenho do Color Engine, HyperFrames Sandbox, compliance oficial Anthropic/Claude, equipe de 8 especialidades e ciclo controlado de autocrítica.
- [x] Riscos, licenças e dependências mapeados com **zero dependências instaladas ou alteradas** nesta etapa.
- [x] Plano incremental de implementação (Etapas 2 a 8) com critérios objetivos de aceitação.
