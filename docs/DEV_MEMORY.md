# DEV MEMORY — Atlas Studio (desenvolvimento local)

Registro de memória persistente de desenvolvimento, conforme `QWEN.md` §6. Entradas datadas, factuais, com evidência. Este documento não substitui `AGENTS.md` nem `docs/PLANO_MESTRE_EVOLUCAO_ATLAS.md`.

---

## 15/12/2026 — Registro de trabalho pré-existente (2.1/2.2/2.4/3.4) e reparo do binário do electron

**Estado:** registro documental apenas (checkpoint físico §27). Nada commitado; nenhum push; nenhuma sincronização com Beta; zero geração paga. HEAD de referência `7cebf98`.

**Verificado (evidência executada hoje):** 1.2 e 2.1 já estão commitadas (`fae46bd`, `e355899`) fora do ciclo de aprovação formal; 2.2 existe como teste dedicated untracked (3/3 passando); 2.4 existe como teste integration untracked (8/8 passando) **com implementação de produção correspondente no working tree** (`FlowSceneAndBrollService.ts` revalida SHA-256 em disco antes do despacho com erro `UPSTREAM_SOURCE_HASH_MISMATCH`; `visualDependencyEngine.ts` ganhou `currentSha256ForComparison`); 3.4 continua com as 6 falhas conhecidas de 01.4.2 (reproduzidas 1/7).

**Ambiente:** `node_modules/electron/dist` estava sem binário (só `locales`), bloqueando testes que importam Electron; `npm install` não restaurava ("up to date" com dist parcial). Reparei extraindo manualmente o cache íntegro `electron-v37.10.3-win32-x64.zip` + recreando `path.txt`. Se sumir de novo, investigar antivírus/limpeza antes de culpar o teste.

**Why:** sem registro, esse trabalho ficaria invisível para a próxima sessão (QWEN.md §6 exige evidência).
**How to apply:** retomar o ciclo de 43 tarefas pela tarefa 1.1 (Diagnóstico do despacho, somente leitura); quando o usuário autorizar, commitar 2.2/2.4 com os arquivos listados em `docs/checkpoints/ATLAS_EVOLUTION_CURRENT.md` §27.1 e atualizar a tabela §G do plano mestre.

---

## 14/12/2026 — Unificação do Motor Agêntico do AI Director — CONCLUÍDA

**Estado:** concluída com commits locais seletivos `03e84a9` (01.4), `0b282a3` (01.4.1) e `7bb8bb0` (motor agêntico unificado + Etapa 8B integrada). Sem push, sem sync com Beta, zero geração paga; arquivos não relacionados (`01.4.2` e scripts auxiliares) preservados intactos fora dos commits.

**Entregue:** `EditorAiDirectorService` unificado sobre `EditorChatTurnManager` com fluxo conduzido pelo modelo via MCP sob demanda (`runUnifiedAgenticChatTurn`, `src/shared/editor/agenticChatContext.ts`), corrigindo `historyHints` e eliminando o roteamento rígido para provedores de IA. Guardas no backend/broker (`consultationTurn` repassado em `createScopedEditorMcpSession`, `maxToolCalls` e `maxConsecutiveIdenticalCalls` no `atlasCentralBroker`), campos de tipografia em `timelinePatchOps`, `AntigravityService.runAgenticChatTurn`, contrato `window.__ATLAS_SEEK__` + fallback CSS/GSAP e encode VP9 alpha `-row-mt 1 -cpu-used 4`. Validado em 20 suítes Vitest (147/147), typecheck 0, Impeccable 0 anti-patterns, build+freshness OK, smoke `usableMs: 3680`, e conversa real de 7 turnos contínuos + criação original no sandbox combinada com inserção na timeline na cópia isolada de "Festa no Céu". Detalhes em `docs/checkpoints/ATLAS_EVOLUTION_CURRENT.md` §22.

**Aprendizados:** no sandbox `execute_creative_code`, documentar explicitamente `window.__ATLAS_SEEK__(frame, timeSec, progress)` no schema MCP + usar `-row-mt 1 -cpu-used 4` (VP9 alpha) e default `mp4_h264` em cenas opacas reduz drasticamente o tempo de render e elimina tentativas repetidas do modelo para descobrir o avanço de quadros.

## 14/12/2026 — Etapa 8B: latência e Optimistic UI do chat do AI Director — CONCLUÍDA (integrada em `7bb8bb0`)

**Estado:** envio com ack imediato (`editor:startChatTurn`), execução assíncrona por eventos, streaming (Claude), cancelamento, rota conversacional leve e remoção do painel legado "Edição concluída". Detalhes e números em `docs/checkpoints/ATLAS_EVOLUTION_CURRENT.md` §21.

**Aprendizados:** o gargalo medido é a inicialização do Claude CLI (1–3 s), não IPC (< 1 ms) nem contexto (~15 ms). Editar arquivo de `src/main` com `npm run dev` aberto reinicia o Electron (vite-plugin-electron). Não usar `open_application "Electron"` no computer-use: abre a janela padrão do Electron, não o Atlas. O logger redige chaves com "token" (`firstTokenMs` sai como `[redacted]`; logado como `firstContentMs`).

## 13/12/2026 — Consolidação Final 8A (chat unificado estilo ChatGPT) — CONCLUÍDA

**Estado:** concluída com commit local `fc37013`. Sem push, sem sync Beta, sem nova despesa. 6 falhas pré-existentes de 01.4.2 preservadas intactas.

**Entregue:** redesign completo do `AiDirectorLibraryPanel` (cabeçalho compacto com seletor compacto de provedor, conversa em toda a área, campo fixo inferior, botão único "Enviar", indicador discreto, painéis técnicos recolhidos); roteador puro `src/shared/editor/chatIntent.ts` (`decideChatToolIntent`: direction/creative_resource/flow_visual/timeline_review, fail-safe) + `sendChatMessage` no serviço (IPC `editor:sendChatMessage`) — um único campo/botão roteia contextualmente para direção criativa, recurso original (sandbox), cenas no Flow (expansão) ou revisão. Dedicated: `chatIntent.test.ts` (5) + painel atualizado (4). Validação: 9/9 dedicated, regressão 231, typecheck 0, build+freshness OK; screenshots reais em `.cache/chat-8a-home.png` e `.cache/chat-8a-editor.png`. Detalhes: `docs/checkpoints/ATLAS_EVOLUTION_CURRENT.md` §19.

**Why:** o usuário deve enxergar literalmente um chat estilo ChatGPT; a complexidade técnica (4 ferramentas) precisa ficar unificada atrás de um único envio, com roteamento contextual validado no backend.
**How to apply:** manter o roteador conservador (ambiguidade → direction); nunca expor os botões separados antigos na tela principal; proteger sempre áudio master/LipSync/travados/undo e a governança financeira existente.

## 13/12/2026 — Audiovisual Review Engine (revisão da edição pelo chat) — CONCLUÍDA

**Estado:** concluída com commit local `5d58c6e`. Sem push, sem sync Beta, sem nova despesa (inspeção 100% local). 6 falhas pré-existentes de 01.4.2 preservadas intactas.

**Entregue:** `ChatReviewEngine` — analisa/revisa/corrige a edição a partir do chat reutilizando os motores existentes (nenhum paralelo): `probeEditorMedia`/FFmpeg para preview real da timeline, `videoQualityInspectionEngine` (flickering, congelamento, drift de sincronia), `VisionAndMusicWorkerService` OpenCV/PySceneDetect (ritmo de cortes) e `buildLocalDeterministicAiPlan` (Open Editing Engine) para correções autorizadas — uma rodada, reversível por undo. Separação técnica×estética travada: métricas determinísticas nunca apresentadas como avaliação estética; semântica delegada ao provedor quando suporta imagens. Sem checklist obrigatório, sem ciclos infinitos. IPC `editor:reviewTimelineFromChat` + botão "Revisar". Dedicated novo: `chatReviewEngine.test.ts` (5). Validação: 5/5, regressão 226, typecheck 0, build+freshness OK. Detalhes: `docs/checkpoints/ATLAS_EVOLUTION_CURRENT.md` §18.

**Why:** o AI Director deve conseguir auditar a própria edição a partir da conversa, com atividade técnica por trás dos panos e resposta natural.
**How to apply:** manter métricas determinísticas separadas de avaliação estética em qualquer extensão; correção só com autorização explícita do usuário e sempre reversível por undo.

## 13/12/2026 — Creative Extension Engine (recursos originais pelo chat) — CONCLUÍDA

**Estado:** concluída com commit local `e8b5c3f`. Sem push, sem sync Beta, sem nova despesa (render local). 6 falhas pré-existentes de 01.4.2 preservadas intactas.

**Entregue:** `ChatCreativeExtensionGenerator` — cria animações, títulos, tipografias, composições, efeitos, transições, aberturas, encerramentos e créditos **originais** a partir de pedido declarativo do chat, via sandbox isolado existente (`CreativeCodeLabRuntimeService` → `MotionCompositionEngine`, CSP rígida, rede bloqueada, FFmpeg headless); nenhum motor paralelo; alteração direta do código-fonte do Atlas pela IA é impossível. `parametricComposition.ts` (esqueleto HTML paramétrico, não receita fixa). Receitas reutilizáveis opcionais (`mandatory:false`); importação para `editor_assets` via bridge existente. IPC `editor:createCreativeExtension` + botão "Criar Recurso". Dedicated novos: `chatCreativeExtension.test.ts` (3) + `parametricComposition.test.ts` (3). Validação: 6/6 dedicated, regressão 256, typecheck 0, build+freshness OK. Detalhes: `docs/checkpoints/ATLAS_EVOLUTION_CURRENT.md` §17.

**Why:** o AI Director não deve ficar limitado aos presets; o usuário precisa criar recursos originais pelo chat com isolamento efetivo.
**How to apply:** manter `auditSandboxScriptSafety` como auditora obrigatória antes de qualquer `executeAndInspect`; receitas salvas nunca viram templates obrigatórios.

## 13/12/2026 — Integração Criativa com Flow (chat → expansão existente) — CONCLUÍDA

**Estado:** concluída com commit local `63c9ed5`. Sem push, sem sync Beta, sem geração paga (plan-only nesta etapa). 6 falhas pré-existentes de 01.4.2 preservadas intactas.

**Entregue:** `ChatFlowVisualGenerator` — interpreta pedidos de criação de imagens/cenas/B-rolls no chat, resolve referências aprovadas da produção (Fase 02) e despacha para o motor de expansão **existente** (`CinematicExpansionOrchestrator` → `FlowExpansionQueueBridge` → fila persistente `flow_video`); nenhum motor paralelo. Governança: plan-only padrão (zero crédito), `ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1` força plan-only, modalidade `free_only` da produção nunca escalada, `expansion_request_flow_broll` permanece bloqueada pela política 01.4. IPC `editor:generateVisualsFromChat` + botão "Criar no Flow" no painel. Dedicated novo: `chatFlowVisualGenerator.test.ts` (11 testes, mocks, zero crédito). Validação: 11/11, regressão 218, typecheck 0, build+freshness OK. Detalhes: `docs/checkpoints/ATLAS_EVOLUTION_CURRENT.md` §16.

**Why:** o usuário deve poder pedir criação visual naturalmente pelo chat sem abrir mão da governança de custo e da trilha de referência auditada.
**How to apply:** disparo remoto real exige autorização explícita + franquia; manter plan-only como padrão até decisão registrada.

## 14/12/2026 — Importação das produções do Beta para o perfil Atlas Studio Dev — CONCLUÍDA

**Estado:** concluída em 14/12/2026 (madrinhada 00:18–01:00). Banco original (`%APPDATA%\Atlas Studio\atlas-studio.db`, 275 MB) preservado intacto (`integrity_check ok`, contagens inalteradas). Beta Unificado não tocado. Nenhuma fila reativada: o app DEV foi aberto com `ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1`, `ATLAS_DISABLE_BOOT_QUEUE_RESTORE=1`, `ATLAS_DEV_DISABLE_FLOWPILOT_AUTOSTART=1`, `ATLAS_DEV_DISABLE_FLOW_BRIDGE=1` (log confirma `boot_recovery.hygiene_only_by_isolation` e FlowBridge ignorado).

**Entregue:** fusão aditiva idempotente do banco de origem para o perfil DEV (`%APPDATA%\Atlas Studio Dev\atlas-studio.db`) via `scripts/import-productions-to-dev.mjs` (backup VACUUM INTO em `backups/` antes de cada execução) + `scripts/restore-dev-exclusive-rows.mjs` (restaura no DEV as linhas que eram exclusivas do perfil e foram perdidas na substituição staging→DST; 73 linhas restauradas do backup pré-importação `atlas-studio.dev-pre-import-2026-12-14T00-18-48-630Z.db`). Mídias não foram copiadas: os caminhos absolutos no banco apontam para `D:\AtlasStudio-ProdMedia` e `C:\Projetos\AtlasStudio-Piloto`, então o DEV lê as mesmas origens (zero duplicação; DEV não grava nos originais).

**Contagens antes → depois (DEV):** projects 1→133, editor_projects 1→24, artist_profiles 4→4, music_tracks 3→36, lipsync_refs 0→1061, editor_assets 14→319, comfy_jobs 0→932 (todos terminalizados: done/error/canceled), flow_video_jobs 0→13, flow_prompts 0→298, shorts_jobs 0→7, channels 7→11, ai_studio_scene_assets 0→11. ORIGEM: 132/23/0/33/1061/305/932/13/298/7/7 (inalterado). `integrity_check ok` em ambos.

**Pegadinhas encontradas (não repetir):**
1. `schema_migrations` do banco ORIGEM é v64; o DEV é v75. Copiar o banco da origem sem ajustar as marcações de migração faz o app pular as migrações 65–75 e quebrar com `no such column: ai_original_timeline_json`. Correção aplicada: remover os registros >64 do `schema_migrations` do DEV e deixar o boot reaplicar 65–75 (agora v75, coluna presente).
2. A substituição `copyFileSync(staging → DST)` apaga as linhas exclusivas do DEV; sempre restaurar a partir de um backup pré-importação íntegro (v64 + linhas DEV) ANTES de abrir o app.
3. `editor_projects` da ORIGEM não tem a coluna `ai_original_timeline_json` (migração 71); ao fundir, usar apenas colunas presentes no destino.

**Pendências/observações:** warnings `editor.asset.cover_ensure_failed` (FFmpeg, capa on-demand de ativos importados) são transitórios e não bloqueiam listagem/edição. O DEV foi deixado aberto em modo protegido para o usuário confirmar visualmente projetos/cantores e editar.

---

## 13/12/2026 — Interface de Chat Agêntico — CONCLUÍDA

**Estado:** concluída com commit local `1f3afe8`. Sem push, sem sync Beta, sem geração paga. 6 falhas pré-existentes de 01.4.2 preservadas intactas.

**Entregue:** separação conversar×executar com força de lei no backend — turno `consult` nunca muta a timeline (`shouldPersist` exige `conversationMode !== 'consult'` em `runOpenCreativeDirector`; sessão MCP nega mutações editoriais/Code Lab via `consultationTurn` em `buildEditorMcpSessionToolPolicy`; sufixo de consulta reforçado no prompt do orquestrador). UI de chat: histórico com rolagem automática, Enter envia / Shift+Enter quebra linha, campo limpo após envio, botão Cancelar durante sessão ativa. Dedicated novo: `openEditingEngine.consult.test.ts` (3 testes). Validação: 8/8 dedicated da separação, 207 regressão, typecheck 0, build+freshness OK. Smoke com `usableMs: null` devido a instância Electron pré-existente no perfil DEV (encaminhamento de foco) — dedicado verde; app funciona após reinício.

**Why:** consulta/discussão criativa jamais pode alterar a produção; a garantia precisa ser estrutural (backend), não apenas de interface.
**How to apply:** ao estender, manter `consultationTurn` como endurecimento somente; testar sempre com `applyImmediately=true` para provar que consulta não persiste.

## 13/12/2026 — Open Editing Engine: Liberdade Criativa — CONCLUÍDA

**Estado:** concluída com commit local `f5719af`. Sem push, sem sync Beta, sem geração paga. 6 falhas pré-existentes de 01.4.2 preservadas intactas.

**Entregue:** receita prescritiva removida do `buildEditorAiDirectorPrompt` — pisos obrigatórios de operações (`minOps`/`maxOps`), `PILAR 1–5` e `PADRÃO DE QUALIDADE OBRIGATÓRIO` substituídos pela diretiva DIREÇÃO CRIATIVA SOBERANA (número/tipo de operações é decisão da IA conforme música, produção, conversa anterior e intenção do usuário). Regra de `upgrade_images_to_videos` deixou de ser obrigatória. Catálogos de IDs permanecem como ferramenta, com AtlasMotion marcada como sugestão não-obrigatória. Proteções técnicas verificadas por teste (áudio master, clipes travados, LipSync, clipIds, denylist financeira, undo). Plano determinístico local inalterado (caminho `manual`).

**Validação:** dedicated `openEditingEngine.test.ts` 5/5 (inclui dois pedidos criativos distintos produzindo prompts diferentes); regressão 132+267 passed; typecheck 0 erros; build+freshness OK; smoke `usableMs: 5389`, `errors: []`. Detalhes: `docs/checkpoints/ATLAS_EVOLUTION_CURRENT.md` §14.

## 13/12/2026 — Conversational Engine: Chat Contínuo do Editor — CONCLUÍDA

**Estado:** concluída com commit local `02a8042`. Sem push, sem sync Beta, sem geração paga. 6 falhas pré-existentes de 01.4.2 (trabalho de outra sessão) preservadas intactas.

**Entregue:** histórico persistente de mensagens por projeto (`EditorConversationStore`, JSON atômico em `%userData%/editor-conversations/`, mesmo padrão de `CreativeDirectorSessionStore`); continuidade entre turnos E entre provedores (bloco `buildConversationContextBlock` injetado no `userInstruction` de ambos os fluxos `run()`/`runOpenCreativeDirector()`); separação sugerida conversar×executar (`suggestConversationMode`, heurística conservadora, nunca bloqueante); streaming progressivo do Codex via `onStdoutChunk`; UI de chat no `AiDirectorLibraryPanel` ("Conversa desta produção" + "Reiniciar conversa"). Áudio master, LipSync, permissões e proteções inalterados.

**Validação:** dedicated 9/9; regressões 199+119+58 passed; typecheck 0 erros; build+freshness OK; smoke `usableMs: 6052`, `errors: []`. Detalhes: `docs/checkpoints/ATLAS_EVOLUTION_CURRENT.md` §13.

## 13/12/2026 — Fase 02: Referências Visuais Automáticas — CONCLUÍDA

**Estado:** Fase 02 concluída com validação em produção existente e commits locais `22fc148` + `f147c5d`. Sem push, sem sync Beta, sem geração paga. Trabalho incompletado de outras sessões (01.4.2 broker cost gate, 6 falhas pré-existentes confirmadas via stash) preservado intacto.

**Entregue:** `ProjectReferenceResolver` (`src/shared/aiStudio/projectReferenceResolver.ts`) — resolução determinística, somente leitura, dos 5 slots canônicos (Cantor/CharacterSheet, Banda/BandSheet, Cenário, Microfone, Master Reference) a partir do grafo `visualDependencyEngine` existente. Identidade por `entityKey`; fail-closed para arquivo ausente; nunca duplica imagens, nunca mistura projetos, nunca substitui aprovação. Ligado ao fluxo real: `EditorAiDirectorService.resolveEditorProjectReferences` → `approvedReferenceEntries` → `OpenCreativeEngineOrchestrator` → `buildOpenCreativeDirectorPrompt` (bloco `approvedVisualReferences` com identificadores, caminhos reais e versões aprovadas). Log observável `editor.project_references.resolved`.

**Validação (evidência):** dedicated 16/16; regressão 290 passed (6 falhas pré-existentes de 01.4.2, não causadas pela Fase 02 — confirmadas via stash); typecheck 0 erros; bundle MCP OK; build OK; freshness `{"fresh":true,"commit":"f147c5d"}`; smoke `usableMs: 2341`, `errors: []`; produção real run `25dde3d7…` resolve 5 entradas canônicas com arquivos verificados no disco. Detalhes: `docs/checkpoints/ATLAS_EVOLUTION_CURRENT.md` §12.

## 13/12/2026 — Versionamento local do progresso (commits de 13/12/2026)

**Estado:** commits locais criados em `codex/desenvolvimento-local`, conforme solicitação do usuário, limitados às etapas aprovadas na lista (Fase 00, 01.1, 01.2, 01.3). Sem push, sem sync Beta, nada destrutivo.

- `fbf7094` — `docs: consolidate evolution program and technical audit records` — consolidação documental da Fase 00 e dos registros das 01.1–01.4: QWEN.md, AGENTS.md (regra do índice), specs 01/02/03 na raiz, plano mestre, CONTEXTO_ATLAS, DEV_MEMORY, checkpoint físico, auditoria V2 (parciais), teste de proteção da timeline, teste de política de sessão. Inclui, explicitamente descritos no corpo do commit, os arquivos pré-existentes do usuário não versionados até então (`assets.d.ts`, `HomePage.tsx`, `globals.css`, `home-atmosphere.svg`) — preservados sem alteração.
- `0730d49` — `feat(cost-policy): add central cost classification module` — Microetapa 01.2: módulo puro `src/shared/costPolicy/` (types, classify, index, 18 testes).
- `b318649` — `feat(cost-policy): add CostPolicyGate decision core` — Microetapa 01.3: núcleo decisório + 23 testes dedicated.

**Decisão de escopo registrada:** o commit da integração 01.4 (`editorCostPolicy.ts` + ligação em `editorMcpSession.ts` + ajuste do `p00SecurityAndMcpGate.test.ts`) foi criado como `dfa349b` e **desfeito via `git reset HEAD~1`** porque a lista de aprovação do usuário cobria apenas Fase 00, 01.1, 01.2 e 01.3. As alterações da 01.4 retornaram ao working tree íntegras. Além disso, alterações da Microetapa 01.4.1 (`src/shared/costPolicy/index.ts` + novo teste + docs) **surgiram no working tree durante a execução** (outra sessão ativa, conforme regra "não reiniciar nem duplicar subagentes em execução"). Tudo permanece não commitado até aprovação do usuário.

## 13/12/2026 — Microetapa 01.4.1: Classificação das ferramentas locais do editor — CONCLUÍDA (implementação)

**Estado:** após autorização do usuário, implementada a classificação das operações locais comprovadas. Registro canônico **ampliado, não duplicado**: novo `KNOWN_LOCAL_FREE_OPERATIONS` (19 entradas: 17 de contrato + `execute_creative_code` e `render_blender_scene` só nos caminhos isolados comprovados) em `src/shared/costPolicy/index.ts`, consumido por `classifyKnownOperation` e pelo `decide` do gate via o mesmo `resolveClassificationPolicy` (pior classificação sempre vence; evidência desfavorável real não é revertida — travado em teste).

**Validação (evidência):** typecheck 0 erros; dedicated `costPolicy` + regressões de custo do editor 96/96 passed (5 arquivos, 7,61s). Exclusões deliberadas permanecem `unknown` fail-closed: `recommend_and_prepare_typography`, `reconcile_external_job`, `stock_*`, Vimeo, `expansion_*` restantes, `import_external_asset`. Proteções anteriores intactas (denylist permanente, ZC-01). Detalhes: `docs/checkpoints/ATLAS_EVOLUTION_CURRENT.md` §11. Commit local e próxima microetapa aguardando aprovação. Sem push, sem sync Beta.

## 13/12/2026 — Microetapa 01.4.1: Classificação das ferramentas locais do editor — INTERRUMPIDA (investigação, superseded pela entrada acima)

**Estado:** investigação interrompida a pedido do usuário após loops de busca redundantes. **Nenhuma alteração de código de produção foi produzida** — apenas documentação (este arquivo e `docs/checkpoints/ATLAS_EVOLUTION_CURRENT.md` §10). Inventário completo, conclusões comprovadas e pendências específicas gravados no checkpoint físico §10.

**Conclusões comprovadas (evidência direta):** o conjunto hoje `unknown` = exatamente as ferramentas de `readOnly:false, paidExternal:false`; 17 das 22 operações de contrato (`contracts.ts`) são comprovadamente locais (SQLite/FS/FFmpeg/Chromium-sandbox sem rede); `recommend_and_prepare_typography` tem egress HTTPS real (download de fonte TTF); `authorize_paid_reference_stage` e `revoke_financial_authorization` não existem como descritores de contrato (fora do vocabulário classificável); `stock_*`, referências cinematográficas e `expansion_*` restantes têm backend não verificado.

**Pendências:** decisão de mecanismo (registro canônico novo em `src/shared/costPolicy/` vs evidência via descritor — recomendação: registro novo, coerente com `KNOWN_OPERATION_COST`); verificação dos backends restantes; decisões registradas para `recommend_and_prepare_typography` e `reconcile_external_job`. Detalhes em `docs/checkpoints/ATLAS_EVOLUTION_CURRENT.md` §10.3.

---

## 13/12/2026 — Microetapa 01.4: CostPolicyGate integrado às sessões MCP do editor

**Estado:** 01.4 concluída. Boot, governador Flow, RunPod, `handlePaidExternalGate` e adaptadores NÃO foram alterados (escopo reservado). Aguardando autorização para as próximas ligações.

**Correção de divergência da 01.3:** contagem real de `costPolicyGate.test.ts` é **23 testes dedicated** (não 24 como registrado). Dedicado costPolicy 01.3 = 41; 01.4 = 52 (23+18+11).

**Entregue:**
- `src/main/services/editor/editorCostPolicy.ts` (novo) — camada consumidora: `editorSessionBackendDescriptors()` (evidência de backend = contrato compilado do app, nunca campo da IA), `decideEditorToolCost` (decisão financeira antes da execução efetiva), `filterBackendPaidOrUnknownTools`.
- `src/main/services/editor/editorMcpSession.ts` — `buildEditorMcpSessionToolPolicy` consulta o gate: `expansion_request_flow_broll` (classificada `paid` via `KNOWN_OPERATION_COST` 01.2) vai para denylist + `allowPaidExternal=false` em todos os 4 modos; ferramentas de contrato `paidExternal:true` classificadas `paid` são removidas da allowlist. Endurecimento adicional: denylist estática, flags, env e `isToolBlockedByPolicy` do broker intactos.
- `src/shared/costPolicy/costPolicyGate.ts` — `QuotaLedger`/`CostPolicyGate` ganham `recordBackendEvidence`/`getBackendEvidences`; `decide()` consome evidências de backend persistidas, filtradas pela operação (sem contaminação entre operações).
- `src/main/services/editor/editorCostPolicy.integration.test.ts` (novo) — 11 testes dedicated (contorno nos 4 modos, evidência forjada, ferramenta desconhecida fail-closed, preservação de permissões locais gratuitas).
- Testes existentes atualizados (endurecimento deliberado): `editorMcpSession.policy.test.ts`, `p00SecurityAndMcpGate.test.ts` — `expansion_request_flow_broll` agora deny'd.

**Decisões de escopo:** bloqueio fail-closed de `unknown` não foi aplicado às mutações editoriais legítimas (que classificam `unknown` por ausência de contrato financeiro — removê-las quebraria modos 3/4); ligação do gate aos descritores de extensão (`CreativeRuntimeMcpExtension`) fica para microetapa futura.

**Validação:** dedicated 01.4+costPolicy+política 52/52; regressão dedicada de custo 113/113 (7 arquivos); regressão de sessões MCP 63/63 (p00 5/5, p12 7/7, waveF 5/5, promptDriven 6/6, brollExpansion 40/40); typecheck 0 erros; lint 0 erros / 284 warnings (baseline).

**Integridade:** trabalho pré-existente do usuário intacto (`git status` conferido); nenhum push; nenhuma sincronização com Beta; nenhuma geração paga; nenhuma nova dependência.

---

## 13/12/2026 — Microetapa 01.3: Núcleo Decisório do CostPolicyGate

**Estado:** 01.3 concluída (núcleo decisório implementado e testado). Aguardando autorização para 01.4 (ligações em consumidores de produção). Nenhum consumidor de produção foi ligado nesta microetapa: boot, governador Flow, denylist do editor, RunPod e guardas de env permanecem intactos.

**Entregue (módulo `src/shared/costPolicy/`):**
- `costPolicyGate.ts` — núcleo decisório: `decide()` puro, fachada `CostPolicyGate` (relógio injetável, trilha de auditoria), `QuotaLedger` + `inMemoryQuotaLedger` (consumo idempotente por `idempotencyKey`, ZC-04), `FinancialAuthorization`/`QuotaEvidence` tipados. Códigos de bloqueio estruturados: `unknown_cost_fail_closed`, `paid_blocked_permanently`, `no_valid_evidence`, `evidence_expired`, `evidence_contradictory`, `untrusted_declaration`, `quota_exhausted`, `no_financial_authorization`, `over_financial_budget`.
- `costPolicyGate.test.ts` — 23 testes dedicated (evidências falsificadas, franquia esgotada, autorização indevida, expiração, contradição, idempotência de retry, unidades nunca misturadas). [Contagem corrigida na 01.4: o registro original informava 24; runner Vitest confirma 23.]
- `types.ts` / `classify.ts` (ajustes de endurecimento): `CostEvidenceInput.backend_evidence` passou a exigir `declaredSource: 'backend'` para contar como backend — o discriminador `kind` sozinho não prova origem (IA pode forjar `kind`). `paidExternal: false` sem `readOnly: true` confirmado agora classifica `unknown` (fail-closed), não mais `local_free` por omissão. `CostEvidenceSource` ganhou `'untrusted'`.

**Regras implementadas (obrigatórias da 01.3):** local_free liberado só com classificação de backend; quota_included/free_metered exigem franquia de backend válida (não expirada, não contraditória, não esgotada) e, para quota_included, cobertura orçamentária do usuário na mesma unidade financeira (créditos nunca cobrem USD); paid/unknown bloqueados permanentemente; declarações de IA/operador nunca criam permissão; autorização criativa não remove restrição financeira (eixos separados por tipo).

**Validação:** dedicated costPolicy 41/41 (2 arquivos); regressão dedicada dos módulos de custo 107/107 (7 arquivos: costPolicy ×2, flowRealCostGuard, flowCreditLedger, flowCreditGate, editorMcpSession.policy, timelinePatchOps.protection); typecheck 0 erros; lint trunk 0 erros / 284 warnings (baseline inalterado). [Contagem de `costPolicyGate.test.ts` corrigida para 23 na entrada da 01.4.]

**Integridade:** trabalho pré-existente do usuário intacto (`AGENTS.md`, `assets.d.ts`, `HomePage.tsx`, `globals.css`); nenhum push; nenhuma sincronização com Beta; nenhuma geração paga; nenhuma nova dependência.

---

## 13/12/2026 — Microetapa 01.2: Classificação Central de Custos

**Estado:** 01.2 concluída. Aguardando autorização para 01.3 (CostPolicyGate completo + ligações).

**Entregue (módulo novo `src/shared/costPolicy/`, nenhum consumidor de produção alterado):**
- `types.ts` — `CostClassification` canônico (local_free/quota_included/free_metered/paid/unknown), `CostEvidenceSource`, `CostEvidenceInput`, `OperationCostMetadata`.
- `classify.ts` — `classifyCost` + `resolveClassificationPolicy` (pior classificação vence; `unknown` severidade 3; postura de política separada da classificação).
- `index.ts` — `KNOWN_OPERATION_COST` (apenas as 5 operações pagas comprovadas por contrato backend), `classifyKnownOperation`, `classifyToolDescriptors`.
- `costPolicy.classify.test.ts` — 18 testes dedicated.

**Validação (logs `.cache\microetapa012-*`):** dedicated 18/18; regressão dedicada dos módulos de custo 75/75 (5 arquivos); typecheck 0 erros; lint 0 erros.

**Regras implementadas:** desconhecida→unknown (fail-closed); declaração não comprova inclusão (só `source: backend` eleva); classificação ≠ autorização (postura é informativa; bloqueio real fica para 01.3+ e defesas existentes, todas intactas).

**Integridade:** nenhuma proteção existente removida; boot, governador Flow, RunPod legado, denylist do editor e env `FORBID_ALL_PAID_TOOLS` inalterados; nenhum push; nenhuma sincronização com Beta; nenhuma geração paga.

---

## 13/12/2026 — Microetapa 01.1: Mapeamento de Custos (análise somente leitura)

**Estado:** 01.1 concluída. Nenhum código de produção alterado, nenhuma dependência instalada, nenhuma geração paga disparada. Aguardando autorização para a 01.2 (implementação do CostPolicyGate).

**Entregue:** matriz de caminhos de custo registrada em `docs/checkpoints/ATLAS_EVOLUTION_CURRENT.md` §4 (operação · arquivo · proteção existente · classificação · lacuna) + proposta de ponto de integração do CostPolicyGate.

**Achados load-bearing confirmados no código:**
1. `createFlowCreditGateRuntime` (FlowCreditLedger + persistência JSON + amostrador de saldo) **não é ligado em nenhum ponto de produção** — `src/main/boot.ts` não o chama; `setCreditGate` só aparece na docstring do próprio runtime e em testes.
2. `new FlowRealCostGuard` só existe em `src/shared/flowRealCostGuard.test.ts` — a classe serial completa (preflight/settle de saldo real) é infra não ligada; só a chave `flowCostKey` é reutilizada.
3. `FlowDispatchGovernor.creditGate` pode ser `null` — sem gate ligado, nenhum envio Flow é barrado por custo.
4. Defesas ativas hoje: denylist estática em `editorMcpSession.ts` (paga tools sempre negadas do chat do editor); `isToolBlockedByPolicy` no broker (`atlasCentralBroker.ts:384-396`); bloqueio de env `ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS` replicado em ~8 arquivos (grep, não centralizado); `handlePaidExternalGate` em `AtlasToolsExecutor.ts:3528+`; tetos USD/créditos por autorização em `aiStudioRepository.getApprovalStatus`.
5. Lacunas mapeadas (detalhes na matriz do checkpoint): expansão do editor libera `expansion_request_flow_broll` (custoso) via `allowFlowNewImages` sem gate de saldo por produção; `paidExternal: true` declarado só em 4 tools + 1 extensão, sem classificação de custo único; classificação do plano (local_free/quota_included/free_metered/paid/unknown) não existe — dois vocabulários (`CreativeToolCostKind` e `FlowCostKey`) sem ponte.

**Ponto de integração proposto para o CostPolicyGate:** novo módulo único em `src/shared/costPolicy/` (puro, sem Electron), consumido pelo processo main e pelo broker; consumidores iniciais: `editorMcpSession.buildEditorMcpSessionToolPolicy`, `AtlasToolsExecutor.handlePaidExternalGate`, `FlowDispatchGovernor` (via `FlowCreditGate` existente) e futuros paths Ollama/Colab. Detalhe completo no checkpoint físico.

---

## 13/12/2026 — Fase 00 concluída (validação técnica final, Microetapa 00.2)

**Estado:** Fase 00 — CONCLUÍDA. Aguardando autorização do usuário para a Fase 01 (Zero-Cost Engine).

**Entregues na Fase 00 (implementação):**
- `docs/PLANO_MESTRE_EVOLUCAO_ATLAS.md` — plano mestre consolidado das specs 01/02/03, fases 00–08.
- `src/shared/aiStudio/timelinePatchOps.protection.test.ts` — 15 testes dedicated (proteções G3/T44 da timeline).
- `src/main/services/editor/editorMcpSession.policy.test.ts` — 30 testes dedicated (denylist de custo permanente).

**Validações da Microetapa 00.2 (todas com saída registrada em `.cache\microetapa002-*.log`):**
- Baseline: 326/331 arquivos, 2.195 passed/18 skipped testes, 0 falhas (run completo, 792,68s; log `.cache\fase00-suite-completa-20261213.log`).
- Lint: 0 erros, 284 warnings.
- Typecheck: 0 erros.
- Bundle MCP: `atlas-ai-studio-mcp.mjs` 5,3 MB gerado sem erros.
- Build: `dist` + `dist-electron` gerados (build-info `commit=8ba5586+dirty`).
- Freshness: `{"fresh":true}`.
- Smoke `boot-check.mjs`: `usableMs` numérico (24.307), primeira tela carrega, `errors: []`, exit 0.

**Correções obrigatórias registradas para a Fase 03 (Open Editing Engine):**
1. `insert_clip` sem `trackId` explícito não verifica sobreposição com clipes travados.
2. `place_broll_overlay` não verifica clipe travado sobreposto.
Decisão obrigatória na Fase 03: adicionar guarda de sobreposição travada a esses ops ou manter a assimetria documentada.

**Integridade confirmada:** nenhuma alteração do usuário perdida; nenhum código de produção alterado nesta microetapa; nenhum push, nenhuma sincronização com Beta, nenhuma geração paga, nenhuma nova dependência.

**Checkpoint físico:** `docs/checkpoints/ATLAS_EVOLUTION_CURRENT.md`.

**Próxima ação (aguardando autorização):** Microetapa 01.3 — CostPolicyGate completo (consumindo `src/shared/costPolicy/`; ligações no boot/governador; ZC-01..07).