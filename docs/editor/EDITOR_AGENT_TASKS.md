# Grafo de tarefas: Editor e AI Director

Os estados são reais. Não há porcentagens. As tarefas seguem as etapas de [EDITOR_MASTER_ROADMAP.md](EDITOR_MASTER_ROADMAP.md).

Para retomar, cada pacote de trabalho (WP) está num worktree próprio, `D:\Projetos\AtlasStudio-wp-<nome>`, na branch `wp/<nome>`. O coordenador (agente principal) os integra em `integ/editor-director`, que fica em `D:\Projetos\AtlasStudio-integ`.

**Estados possíveis:** Pendente · Em análise · Em implementação · Em revisão · Em testes · Aguardando dependência · Bloqueado · Validado · Integrado.

## Etapa A: recuperação e auditoria

| ID | Responsável | Objetivo | Estado | Evidência |
|---|---|---|---|---|
| A1 | Agente principal (01) | Confirmar repositórios, branches, worktrees e ancestralidade | Validado | `C:\Projetos\*` são junções para `D:\Projetos\*`. O merge-base de `a5377e9` e `1110f25` é `2932583`. O Beta tem 31 commits à frente; o dev tem 1 (`1110f25`). |
| A2 | Agente principal | Preservar o WIP sem commit de `feat/atlas-ai-studio` | Validado | Backup em `D:\Projetos\AtlasBackups\feat-atlas-ai-studio-wip-20261211\`: `tracked.patch`, `HEAD.txt` e `untracked/`. O worktree não foi alterado. |
| A3 | Subagente 02+09 | Auditar o editor manual | Validado | [EDITOR_CAPABILITY_MATRIX.md](EDITOR_CAPABILITY_MATRIX.md) §1-3 |
| A4 | Subagente 03+05+07 | Auditar diretor, MCP e pesquisa | Validado | Matriz §5 |
| A5 | Subagente 06+11 | Auditar motion, Code Lab e renderização | Validado | Matriz §4 |
| A6 | Subagente 04+08 | Auditar música e Flow, e verificar se o WIP já foi superado | Validado | Matriz §6. O código do WIP já está em `4148c51`, e a cópia do WIP tem um bug de regex. Só a nota de STATUS é exclusiva dele (ver Decision Log D4). |
| A7 | Agente principal | Inventariar os materiais de *O Muro Caiu* | Validado | Ver [EDITOR_SESSION_HANDOFF.md](EDITOR_SESSION_HANDOFF.md) |

## Etapa B: integração

| ID | Responsável | Objetivo | Dependências | Estado | Evidência |
|---|---|---|---|---|---|
| B1 | Agente principal | Fazer o merge de `1110f25` sobre `a5377e9` num worktree isolado | A1 | Integrado | Commit `f5dbc8e`. Três conflitos resolvidos pela união dos dois lados. Typecheck com 0 erros. |
| B2 | Agente principal | Rodar a suíte antes e depois do merge | B1 | Validado | Antes: 26 falhas em 11 arquivos. Depois: 31 falhas em 13 arquivos. Detalhe em [EDITOR_TEST_REPORT.md](EDITOR_TEST_REPORT.md). |
| B3 | Agente principal | Definir o contrato `EditorAsset.hasAlpha` e `creativeSource` | B1 | Integrado | Commit `8983ec1` |
| B4 | WP-DIRECTOR | Corrigir as regressões herdadas de `1110f25` (stock e Phase11) | B2 | Em implementação | |

## Etapas C, D e F: capacidades críticas e correções (em paralelo)

| ID | Responsável | Objetivo | Arquivos principais | Critério de aceitação | Estado |
|---|---|---|---|---|---|
| WP-DIRECTOR T1 | Subagente 03 | O finishing pass não pode invalidar a revisão sem avisar. O modo agêntico não aplica o pass depois da revisão. Os `qcWeights` do formato são preservados. | `OpenCreativeEngineOrchestrator.ts`, `EditorAiDirectorService.ts` | Nenhuma sessão declara revisão de uma timeline que não foi revisada; há testes | Em implementação |
| WP-DIRECTOR T2 | Subagente 07 | Honestidade da pesquisa: `executedQueries` só com resposta real; curadoria marcada como "não consultada"; campo de licença | `CinematographicResearchService.ts`, `audiovisualResearchSources.ts`, `stockAndResearch.ts` | Uma consulta que falhou não conta; há testes | Em implementação |
| WP-EXPORT E1-E4 | Subagente 02 | Transições reais (xfade/blend) na exportação; sombra de texto; alfa sondado; inspetor de cor | `exportPlan.ts`, `PropertiesPanel.tsx`, `PreviewPlayer.tsx` | Grafo FFmpeg válido renderizado de verdade; testes | Em implementação |
| WP-FLOW F1-F3 | Subagente 08 | Teto rígido persistente de 25 gerações por produção; requestId determinístico; QC visual dos B-rolls | `CinematicExpansionOrchestrator.ts`, `cinematicExpansion.ts`, `FlowExpansionQueueBridge.ts`, MCP ext. (expansão) | Bloqueia antes de despachar ao atingir o teto; retentativas contam; nada de aprovação automática sem QC visual | Em implementação |
| WP-RENDER R1-R5 | Subagente 06+11 | Alfa sondado por ffprobe e persistido; `creativeSource` persistido; cancelamento da exportação; loopback bloqueado no sandbox; encode e importação do Blender | `editorMedia.ts`, `editorExport.ts`, `editorRepository.ts`/migração, `UniversalAssetBridgeService.ts`, MCP ext. (Code Lab), `MotionCompositionEngine.ts` | Migração aditiva; testes; IPC exposto | Em implementação |
| REV-1 | Revisor independente | Revisar cada WP antes do merge, sem que o autor aprove a si mesmo | todos | Achados resolvidos | Aguardando dependência |

## Próximas ondas (Pendente)

| ID | Responsável | Objetivo | Dependências |
|---|---|---|---|
| C-MUS1 | Agente 04 | O mapa musical do editor deve usar a análise da produção (Demucs, alinhamento, seções do LLM) via `existingAcoustic`; o fallback de seções deve ser honesto; persistir downbeats e respirações | WP-DIRECTOR (mesmo orquestrador) |
| C-MUS2 | Agente 04 | Alvo preferido de cerca de 25 s na segmentação (sem passar de 30 s) quando a música permitir | |
| C-DIR3 | Agente 03 | Unificar as entradas do diretor no supervisor (remover os bypasses); lock persistente | WP-DIRECTOR |
| C-DIR4 | Agente 03 | Disparo automático do diretor no modo autônomo, respeitando a pausa e a aprovação do conceito | C-DIR3 |
| C-RES2 | Agente 07 | Busca web geral autorizada para referências (com proveniência) | WP-DIRECTOR T2 |
| G-ED1 | Agente 02 | Modelo de keyframes (linear, ease, Bézier) com paridade de exportação | WP-EXPORT |
| G-ED2 | Agente 02 | Transformações de mídia: posição, rotação, âncora, crop | G-ED1 |
| G-ED3 | Agente 02 | Roll, slip, slide, ripple trim, mover grupo, quantização por frame | |
| G-ED4 | Agente 02 | Solo, altura de faixa, marcadores do usuário, grupos | |
| G-ED5 | Agente 09 | Monitor: zoom >100%, pan, área segura, seleção no preview | |
| G-LIB1 | Agente 06 | Paridade de exportação dos 507 textos clássicos (caminho RGBA do BrowserWindow) | WP-EXPORT |
| G-LIB2 | Agente 06 | 300 modelos de texto distintos (100 gospel/worship, 100 country, 100 rock), partindo dos 338 AtlasMotion já existentes | G-LIB1 |
| H-PERF1 | Agente 11 | NVENC/QSV quando disponível; exportação segmentada; virtualização da timeline; GC dos workspaces de composição | |
| E-HOM1 | Agentes 03/10 | Homologação completa de *O Muro Caiu* em cópia isolada, com até 25 gerações Flow | C-*, WP-FLOW |
| I-FMT1 | Agentes 05/10 | Validar formatos: narrativo, show, DVD, estúdio, híbrido | E-HOM1 |
| J-REL1 | Agente 12 | Gate local: typecheck, build, freshness, smoke; backup do DB; atualizar o Beta Unificado | todas as integrações |
