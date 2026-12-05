# G0 — Pré-voo do Atlas Agent Workspace

**Estado:** PASS em 05/12/2026 (horário de São Paulo). O G1 pode iniciar em Dev. Habilitação do modo agêntico depende dos respectivos gates.

## Baseline e escopo

- Checkout físico `D:\Projetos\AtlasStudio-dev`, branch `codex/desenvolvimento-local`, HEAD inicial `30c16082b80332cc75a8f6f5fa4b72e42976aa75`. `C:\Projetos` é uma junction para `D:\Projetos`.
- `git worktree list` em Dev mostrou um checkout. O Beta é um repositório separado. A inspeção por Git sem locks opcionais identificou `integ/beta-unified`, HEAD `1fcdd63cd023f9b5a84c65e8b027c58aa39a7563`, árvore limpa. Diferença inicial `1/0` (Dev/Beta): `30c1608`, documentação do benchmark já promovido.
- As alterações locais em `src/main/services/aiStudio/ComfyLipsyncExecutionService.ts` e `src/main/services/aiStudio/runpodIntelligentGpuSelection.test.ts` antecedem o G0. A verificação atual de freshness retornou `source_changed` (`30c1608`). O artefato disponível serve para reproduzir o transporte antigo. A regressão focada foi executada sobre a árvore de trabalho atual.
- A especificação em [ATLAS_AGENT_WORKSPACE_MASTER_IMPLEMENTATION.md](../ATLAS_AGENT_WORKSPACE_MASTER_IMPLEMENTATION.md) é a cópia integral do anexo de 884 linhas, SHA-256 `4F631BF0ED09D5138A7E74CC7D5CFFAC4605CC031D999B854310D1374A02DAD5`. A auditoria separada `auditoria_autonomia_editor_ia.md` não foi localizada no checkout. Os achados A01–A17 do anexo orientaram a inspeção. A base Master QA `5302d27`, o código QA `9e0d0c3` e os commits FlowPilot `a9e7244` e `1fcdd63` estão no histórico Dev.
- Foram consultados [AGENTS.md](../../AGENTS.md), [ATLAS-STATUS.md](../../ATLAS-STATUS.md), [documento mestre anterior](../ATLAS_AI_STUDIO_DOCUMENTO_MESTRE.md), [relatório QA](../qa-master/07_RELATORIO_FINAL.md), [rollback QA](../qa-master/06_ROLLBACK_E_PROMOCAO.md) e [benchmark FlowPilot](../FLOWPILOT_THROUGHPUT_OPTIMIZATION.md). Nenhum `CLAUDE.md` ou `GEMINI.md` aplicável na raiz foi localizado.

## Fluxos e fontes de verdade

| Fluxo | Entrada, execução e persistência |
| --- | --- |
| Editor interativo | `AiDirectorLibraryPanel.tsx` → `api.editor.runOpenCreativeDirector` → preload/IPC → `EditorAiDirectorService.runOpenCreativeDirector` → provedor de plano + `OpenCreativeEngineOrchestrator` / `MontageLabService` → `editorRepository.updateProject` → revisão visível no Editor. |
| Clipe com IA | `StudioEditingModule.tsx` → `runAiDirector` → `EditorAiDirectorService.run` → aplicação de plano legado → repositório do Editor. O chamador usa `instruction: ''` e `auto_polish`. |
| Edição manual, timeline e exportação | `editorHandlers.ts` e `editorRepository.ts` usam `editor_projects.timeline_json` e `editor_assets`, com snapshot da montagem de IA e indicadores manuais da v71. O Editor usa as operações em `shared/editor`. A exportação passa por `editorHandlers.ts` → `exportEditorProject` em `editorExport.ts`. |
| Produção e contexto | `aiStudioRepository.ts` reúne produções, cenas, referências, assets e vínculos. `CreativeDirectorSessionStore` conserva sessões do motor criativo. Há vínculo opcional entre projeto do Editor e projeto musical. `migrations.ts` declara v75 e as tabelas de ledger, filas, assets e execuções. |
| MCP | `editorMcpSession.ts` emite a credencial e configuração. `cli.ts` encaminha o transporte para `atlasCentralBroker.ts` via IPC local. `AtlasMcpStdioServer`, `AtlasToolsExecutor` e as extensões Creative Toolkit/Runtime registram e executam as ferramentas. O Broker conserva eventos da sessão em memória. |
| Mídia, custos e filas | `StockFootageEngineService` e `UniversalAssetBridgeService` atendem aquisição/importação. `FlowExpansionQueueBridge` integra expansão. `FlowDispatchGovernor` e `PersistentProductionQueueStore` continuam responsáveis por fila, prioridade e reconciliação com a produção. O ledger autoritativo é `ai_studio_cost_ledger`. O isolamento de boot passa por `flowInstanceIsolation.ts`. |

## Achados de partida

- A01–A06: rotas legadas separadas, chamada estruturada e recortes de letra/referências continuam presentes. O bundle atual entrega texto e `structuredContent` no transporte. A entrega de imagens ao modelo permanece pendente. O defeito A04 foi reproduzido com processo real.
- A07–A11: a aplicação de operações e montagem ainda dependem dos contratos e heurísticas legadas. O código contém variantes automáticas, seleção de até três resultados de stock e inserções com `inPoint: 0`. Controlar a timeline e comprovar autoria e render ficam nos gates G2–G6.
- A12–A13: transporte Codex com acesso amplo e ambiente herdado, política editorial por negação de nomes. Ambos foram confirmados por inspeção. A correção do transporte deve exigir permissões verificadas antes de expor ferramentas.
- A14–A17: downloads, acesso a caminhos, isolamento de código, revogação e distinção de QC técnico/artístico exigem verificação por operação. O Master QA documenta proteções anteriores e a recusa de troca silenciosa de provedor. Nenhum teste de isolamento ou aprovação artística foi atribuído ao G0. A configuração temporária obsoleta citada no protocolo permanece sem validação de propriedade ou revogação.

## Provedores

| Provedor | Evidência no host | Pendência |
| --- | --- | --- |
| Claude Code | CLI `2.1.335`. Ajuda local anuncia `--print`, stream JSON, retomada, MCP estrito, seleção de ferramentas e fontes de configuração. | Autenticação em perfil de teste, chamada MCP pelo próprio cliente, retomada, visão e isolamento em operação. |
| Antigravity | O executável não foi localizado no PATH ou nos caminhos convencionais acessíveis nesta execução. O status anterior registra teste histórico com `agy.exe 1.5.22`. | Localizar o binário ativo e comprovar capacidades com ajuda local e processo real. |
| Codex | CLI encontrado `0.174.0-alpha.17`. Ajuda local anuncia `exec --json`, sandbox, sessões descartáveis, `exec resume` e configuração MCP. Este binário é diferente do `0.166.0` histórico. | Resolver o binário usado pelo Atlas, testar autenticação isolada, escopo, MCP, retomada, visão e permissões efetivas. |

## Operação observada, em leitura

- FlowPilot `0.1.5`, hook `6.8.0` saudável, 17 regras, concorrência máxima 3, Images First ativo. Uma amostra mostrou 1 raia, 1 job ativo e 0 enfileirados no serviço. O health de FlowBridge respondeu HTTP 401 sem credenciais. Os logs registravam atividade recente de pipeline. Foram consultados somente contadores e nomes de eventos.
- O SQLite do Piloto foi inspecionado via bytes em memória com `query_only`, sem cópia em disco e sem abrir uma conexão gravável no original. Schema v75 e presença de lock operacional. *Aqui Estou, Senhor* exportada. *Rio de Graça* pausada em vídeos e *O Céu Já Cantava* pausada em imagens, ambas com checkpoint de pausa manual. A fila persistente local tinha 1 job Flow de imagem em execução e 1 enfileirado, separadamente da fila do serviço. Nenhum job foi reconciliado ou retomado por este gate.
- Espaço livre observado: 87,97 GiB em C e 201,83 GiB em D. Creative Runtime presente em D. GTX 1050 com 2.048 MiB totais, 1.016 MiB em uso e 18% de GPU na amostra. A consulta CIM de RAM foi negada pelo sandbox.
- Operações externas disparadas e créditos consumidos neste gate: zero. O escopo de escrita foi Dev. Beta, perfis autenticados, mídias, credenciais e banco operacional foram preservados.

## Testes e reversão

| Evidência | Resultado |
| --- | --- |
| `npm.cmd run typecheck` | 3 configurações, saída 0. |
| `npm.cmd test -- --maxWorkers=1 src/main/services/editor/EditorAiDirectorService.test.ts src/shared/editor/timelineOps.test.ts src/shared/editor/exportPlan.test.ts` | 56/56 em 3 arquivos. O teste de direção legada usa dependências de provedor substituídas. Log local: `.cache/atlas-agent-workspace/g0/baseline-vitest.log`. |
| Electron do checkout em modo Node, bundle MCP sem argumentos adicionais, stdin com `initialize` JSON-RPC | Processo real terminou com código 0 e zero linhas de resposta. |
| Mesmo bundle com `--stdio`, perfil vazio e diretório de trabalho Dev | `initialize` em `2025-03-26`, `notifications/initialized`, `tools/list` com 65 descritores e `ping`; saída 0. A primeira tentativa com cwd no scratch falhou com código 1, sem diagnóstico retido. A reexecução no Dev passou. Esta prova usa o servidor standalone. A integração editorial com Broker e CLI real pertence ao G1. |
| Build, smoke de UI e regressão integral | Adiados sob atividade das produções. O último build disponível está obsoleto segundo `check-build-freshness.mjs`. |

Os testes usaram `.cache/atlas-agent-workspace/g0` para perfis, workspace, logs e TEMP. O modo de teste e o bloqueio financeiro inibiram o autostart e o restauro de filas. Nenhum endpoint operacional foi usado como fixture e nenhum fixture contém dados de produção. Cada broker de teste deve usar pipe de nome exclusivo, e qualquer smoke com CDP deve verificar porta livre e perfil descartável antes de iniciar.

O G0 altera documentação. A reversão possível é um revert do commit documental em Dev. O G1 deve corrigir e testar transporte e escopo antes de habilitar cliente editorial. A seguir entram credenciais e auditoria, bem como validação de caminhos e rede antes de expor mídia ou código. Toda migração futura exige backup consistente e restauração testada em cópia. Promoção ao Beta depende de outra autorização.
