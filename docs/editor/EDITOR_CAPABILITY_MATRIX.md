# Matriz de capacidades reais do Editor e do AI Director

**Fonte:** auditoria somente leitura de 11/12/2026 sobre `integ/editor-director` em `f5dbc8e` (merge de `integ/beta-unified` `a5377e9` com `codex/desenvolvimento-local` `1110f25`). Quatro especialistas a executaram como subagentes reais do Antigravity:
- Agente 02+09, editor e UX
- Agente 03+05+07, diretor, criação e pesquisa
- Agente 06+11, motion e renderização
- Agente 04+08, música e Flow

Cada linha cita a evidência em arquivo e linha (`src/` omitido). A coluna "Mudança" registra o que mudou depois da auditoria e aponta a tarefa correspondente em [EDITOR_AGENT_TASKS.md](EDITOR_AGENT_TASKS.md).

**Legenda:**
- `FUNCIONAL`: implementado, integrado e chega à exportação.
- `NÃO_INTEGRADO`: existe, mas nenhum fluxo o usa.
- `PARCIAL`: atende só parte do requisito.
- `SÓ_UI` / `SÓ_CONTRATO` / `SÓ_TESTE`: existe apenas nessa camada.
- `SIMULADO`: reporta mais do que faz.
- `INEXISTENTE`, `DUPLICADO`, `QUEBRADO`: autoexplicativos.

## 1. Editor manual: timeline

| Capacidade | Estado | Evidência | Mudança |
|---|---|---|---|
| Zoom horizontal (ctrl+roda, slider, ajuste) | FUNCIONAL | `Timeline.tsx:494-510`, `EditorPage.tsx:2842-2875` | |
| Rolagem horizontal e vertical, pan com botão do meio | FUNCIONAL | `Timeline.tsx:1159,508,583-605` | |
| Altura de faixa redimensionável | INEXISTENTE | `ROW_HEIGHT` constante, `Timeline.tsx:78` | |
| Arrastar clipe entre faixas | PARCIAL | só faixas do mesmo tipo, `timelineOps.ts:983` | |
| Reordenar camadas | FUNCIONAL | `Timeline.tsx:1121`, `timelineOps.ts:880` | |
| Snap (bordas, playhead, cortes musicais) | FUNCIONAL | `timelineOps.ts:1664` | |
| Marcadores do usuário | PARCIAL | só os cortes musicais da IA, em leitura, `Timeline.tsx:1184` | |
| Seleção múltipla | PARCIAL | marquee e shift funcionam; ao arrastar, a seleção cai para um clipe só (`Timeline.tsx:736`) | |
| Agrupamento | INEXISTENTE | | |
| Lock, ocultar e mute de faixa | FUNCIONAL | `Timeline.tsx:305-328`, `exportPlan.ts:332,488` | |
| Solo | INEXISTENTE | `EditorTrack` sem campo, `types.ts:228` | |
| Volume | FUNCIONAL | `PropertiesPanel.tsx:514`, `exportPlan.ts:500` | |
| Waveforms e miniaturas | FUNCIONAL | `TimelineClipView.tsx:34-147` | |
| Corte, divisão e trim | FUNCIONAL | `timelineOps.ts:999,1074,1121` | |
| Ripple | PARCIAL | só ripple delete, `timelineOps.ts:1324` | |
| Roll, slip e slide | INEXISTENTE | `DragMode` só tem move e trim, `Timeline.tsx:83` | |
| Undo/redo (200 passos) | FUNCIONAL | `useEditorHistory.ts:4` | |
| Atalhos | FUNCIONAL | `EditorPage.tsx:1901-1973`; sem J/K/L nem I/O | |
| Navegação por frame | PARCIAL | as setas andam 1/fps, mas `roundTime` arredonda em ms (`timelineOps.ts:97`) | |

## 2. Preview e inspetor

| Capacidade | Estado | Evidência | Mudança |
|---|---|---|---|
| Preview redimensionável e painéis ajustáveis | FUNCIONAL | `PreviewPlayer.tsx:709`, `EditorPage.tsx:1980-2067` | |
| Fit, zoom e pan do monitor | PARCIAL | só Fit/75%/50%, `EditorPage.tsx:2504` | |
| Resolução de preview | PARCIAL | proxy 720p fixo, `lib/editor/editorMedia.ts:17` | |
| Área segura | INEXISTENTE | | |
| Transformação no canvas | PARCIAL | só títulos AtlasMotion, `MotionTitleOverlay.tsx:398` | |
| Posição, rotação, âncora e crop de mídia | INEXISTENTE | sem campos em `EditorClip` | |
| Escala e opacidade | FUNCIONAL | `PropertiesPanel.tsx:292-309`, `exportPlan.ts:218-224` | |
| Correção de cor manual | NÃO_INTEGRADO | o tipo e os dois compiladores existem; o painel não tem controles | WP-EXPORT E4 |
| Máscaras e modos de mesclagem por clipe | INEXISTENTE | | |
| Velocidade | INEXISTENTE | | |
| Sombra de texto | QUEBRADO | o preview mostra; o `drawtext` da exportação ignora | WP-EXPORT E2 |
| Keyframes, Bézier e editor de curvas | INEXISTENTE | sem modelo de keyframe | |
| Paridade preview × exportação | QUEBRADO | dois compiladores: CSS/DOM e grafo FFmpeg | WP-EXPORT E1-E3 |

## 3. Bibliotecas

| Capacidade | Estado | Evidência | Mudança |
|---|---|---|---|
| Textos clássicos | PARCIAL | 507 modelos em 20 categorias, nenhum por gênero gospel/country/rock; a exportação perde placa, sombra e animação | |
| Títulos AtlasMotion (canvas) | FUNCIONAL | 338 modelos (Gospel 100, Country 40, Rock 41, Geral 157); exportação fiel via BrowserWindow e qtrle (`motionTitleExportRenderer.ts`) | |
| Efeitos | PARCIAL | 73, dos quais 6 só aparecem no preview (shockwave, pixi-bulge, twist, ripple, bits-*) | |
| Transições | SIMULADO na exportação | 104 no catálogo, 24 com `ffmpegXfade`; a exportação faz fade para preto (`exportPlan.ts:158-187`) | WP-EXPORT E1 |
| Marca-d'água | FUNCIONAL | categoria na sidebar (`editorLibraryTools.ts:98`), overlay na exportação (`exportPlan.ts:382`) | |

## 4. Renderização, Creative Code e performance

| Capacidade | Estado | Evidência | Mudança |
|---|---|---|---|
| Exportação FFmpeg (um processo, N entradas) | FUNCIONAL | `editorExport.ts:84-260` | |
| Cancelamento da exportação | INEXISTENTE | sem AbortSignal nem IPC | WP-RENDER R3 |
| Aceleração por hardware (NVENC/QSV) | INEXISTENTE | 0 ocorrências | |
| Detecção de alfa | QUEBRADO | heurística por caminho; o Code Lab recebe proxy H.264 e perde o alfa no preview (`editorMedia.ts:235`) | WP-RENDER R1 / EXPORT E3 |
| Code Lab A: MCP `execute_creative_code` (Chromium/CDP) | FUNCIONAL | `CreativeCodeLabRuntimeService.ts:153`, `MotionCompositionEngine.ts:495` | |
| Vínculo do asset com a composição-fonte | PARCIAL | `creativeMeta` só é gravado quando o clipe é posicionado (`UniversalAssetBridgeService.ts:272-347`) | WP-RENDER R2 |
| Code Lab B: receitas `CreativeCodeLabRunner` | DUPLICADO | receitas FFmpeg fixas, preview 720p (`Orchestrator:2245`) | |
| HyperFramesRuntimeService | NÃO_INTEGRADO | construído e nunca chamado | |
| HyperFrames npm/CLI | INEXISTENTE | só a detecção opcional | |
| Blender headless | PARCIAL | gera sequência PNG, sem encode nem importação | WP-RENDER R5 |
| Sandbox das composições | PARCIAL | rede externa bloqueada, loopback 127.0.0.1 acessível | WP-RENDER R4 |
| Proxies, miniaturas e waveforms em cache | FUNCIONAL | `editorMedia.ts:168-273` | |
| Virtualização de listas | INEXISTENTE | `Timeline.tsx:1298` mapeia todos os clipes | |

## 5. AI Director, MCP e rastreabilidade

| Capacidade | Estado | Evidência | Mudança |
|---|---|---|---|
| Briefing preservado literalmente | FUNCIONAL | `montageLabAndDirector.ts:660-668`, `CreativeDirectorSessionStore.ts:34` | |
| Briefing completo da produção no caminho Studio | PARCIAL | o Studio sintetiza notas e conceito (`StudioEditingModule.tsx:310-318`) | |
| Runtimes: Claude CLI, Codex CLI e Antigravity com MCP | FUNCIONAL | `EditorAiDirectorService.ts:1185-1321` | |
| Claude via API HTTP | PARCIAL | sem ferramentas MCP | |
| Broker MCP (56 ferramentas na allowlist, single-writer, idempotência) | FUNCIONAL | `editorMcpSession.ts:41-203`, `atlasCentralBroker.ts:297`, `AtlasToolsExecutor.ts:2793` | |
| Supervisor de sessão (pausa, retomada, uma sessão por projeto) | PARCIAL | guarda só em memória; existem 3 entradas que o contornam (`editorHandlers.ts:360-373`) | |
| Disparo automático do diretor na produção | INEXISTENTE | só por clique, `StudioEditingModule.tsx:896` | |
| Revisão temporal ligada à revisão da timeline e ao sha256 | PARCIAL | o finishing pass muda a timeline depois da revisão (`Orch:2475`) | WP-DIRECTOR T1 |
| Inspeção visual | PARCIAL | frames e contact sheet via MCP; a visão do LLM é autodeclarada; nenhuma verificação de lipsync | |
| Inspeção do MontageLab | SIMULADO | render ok conta como inspecionado (`MontageLabService.ts:219`) | |
| Formatos audiovisuais (10 lentes, briefing > classificação) | FUNCIONAL | `audiovisualFormat.ts:145-201` | |
| `review[]` do formato | SÓ_CONTRATO | só entra no prompt | |
| Bookends e créditos sem nomes inventados | FUNCIONAL | `cinematicBookends.ts:143-200`; `artwork` aceita texto livre | |
| Originalidade estrutural com memória por artista | PARCIAL | só estrutural; a memória muitas vezes não é gravada | |
| Pesquisa externa real | PARCIAL | Wikipedia/Commons de verdade; links curados parecem consultados sem ter sido; consultas que falharam contam como executadas | WP-DIRECTOR T2 |
| Busca de vídeos no Vimeo | NÃO_INTEGRADO sem `ATLAS_VIMEO_ACCESS_TOKEN` | o oEmbed funciona via MCP | |
| musicVideoFinishingPass | FUNCIONAL / DUPLICADO | quarto autor da timeline | WP-DIRECTOR T1 |

## 6. Música e Flow

| Capacidade | Estado | Evidência | Mudança |
|---|---|---|---|
| Energia, silêncio e onsets (DSP em TS) | FUNCIONAL | `musicAnalysis.ts:212` | |
| BPM, batidas e downbeats | PARCIAL | calculados, mas downbeats e respirações não persistem na produção | |
| Demucs (com fallback DSP) | FUNCIONAL | `SourceSeparationService.ts:18` | |
| faster-whisper, alinhamento e QC | FUNCIONAL | `MusicAnalysisPipelineService.ts:239-948` | |
| Seções musicais | FUNCIONAL, inferidas por LLM sobre evidência medida | `AiStudioMusicInterpretationService.ts:154` | |
| Planejador de cortes por frase com `syncOffsetSec` | FUNCIONAL | `cutPlanner.ts:369-780` | |
| Segmentação com máximo de 30 s e preferência por ~25 s | PARCIAL | teto 24 s (HQ-A) ou 30 s (Original); sem alvo preferido | |
| Mapa musical do editor | PARCIAL | recalcula DSP mono; o fallback divide seções em percentuais fixos | |
| Proteção de lipsync e do master nas edições do agente | FUNCIONAL | `timelinePatchOps.ts:82-120,820` | |
| FlowPilot: HTTP, governança, reconciliação, validação de download | FUNCIONAL | `FlowPilotHttpProvider.ts`, `FlowDispatchGovernor.ts`, `remoteFlowReconciliation.ts` | |
| Telemetria de crédito (confirmado, estimado, externo) | FUNCIONAL | `aiStudioRepository.ts:1735` | |
| Teto rígido de gerações por produção | INEXISTENTE no caminho de expansão | `CinematicExpansionOrchestrator.ts:523,871,1009` | WP-FLOW F1 |
| Idempotência da imagem de expansão | QUEBRADO | `Date.now()` no requestId (`FlowExpansionQueueBridge.ts:232`) | WP-FLOW F2 |
| QC visual dos B-rolls de expansão | NÃO_INTEGRADO | aprovação automática só técnica (`FlowExpansionQueueBridge.ts:993`) | WP-FLOW F3 |
| Mapa musical da expansão autônoma | SIMULADO | stub vazio (`AiStudioProductionOrchestrator.ts:10551`) | |
