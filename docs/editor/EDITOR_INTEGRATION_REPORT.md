# Relatório de integração

## Repositórios (estado confirmado em 11/12/2026, 22h40, horário local)

| Caminho | Branch | HEAD | Observação |
|---|---|---|---|
| `C:\Projetos\AtlasStudio-wt-unified` (junção → `D:\Projetos\AtlasStudio-wt-unified`) | `integ/beta-unified` | `a5377e9` | Beta Unificado, limpo. É o que o atalho "Atlas Studio (Beta Unificado)" executa, via `scripts/launch-beta-pilot.vbs`. |
| `C:\Projetos\AtlasStudio-dev` (junção → `D:\Projetos\AtlasStudio-dev`) | `codex/desenvolvimento-local` | `1110f25` | Repositório separado com histórico compartilhado, limpo |
| `D:\Projetos\AtlasStudio` | `feat/atlas-ai-studio` | `23d3ada` | **WIP sem commit preservado** (7 arquivos modificados mais `docs/PIPELINE_PERFORMANCE_BASELINE_2026-12-01.md` e `scripts/perf/`). Backup em `D:\Projetos\AtlasBackups\feat-atlas-ai-studio-wip-20261211\` |
| `D:\Projetos\AtlasStudio-integ` | `integ/editor-director` | ver git log | Worktree de integração criado nesta sessão |
| `D:\Projetos\AtlasStudio-wp-{director,export,flow,render}` | `wp/*` | base `8983ec1` | Worktrees dos pacotes paralelos |

A aplicação instalada `%LOCALAPPDATA%\Programs\Atlas Studio\Atlas Studio.exe` é de 21/11/2026 e é a "Instalação Oficial". O uso diário é feito pelo Beta Unificado, através do atalho.

## Ancestralidade

- `git merge-base a5377e9 1110f25` = `2932583`.
- `integ/beta-unified` tem 31 commits a partir do merge-base. `codex/desenvolvimento-local` tem 1, o próprio `1110f25`.
- Há 14 arquivos sobrepostos. O Git fez auto-merge de 11 e deixou 3 em conflito. Os históricos são compatíveis, então não foi preciso fazer integração seletiva.

## Conflitos e resoluções (commit `f5dbc8e`)

| Arquivo | Beta | Dev | Resolução |
|---|---|---|---|
| `mcp/atlasCentralBroker.ts` | Interface local `BrokerToolExecutionRecord` com `query` | Alias para `DirectorToolExecutionRecord` com evidência de preview | Fica o alias. O tipo unificado já tem `query` (`sessionContracts.ts:113-133`). |
| `editor/editorMcpSession.ts` | Telemetria propaga `query` | Telemetria propaga `requestId`, `outcome`, `timelineRevision`, `previewSha256`… | União dos dois |
| `creativeEngine/OpenCreativeEngineOrchestrator.ts` | `agenticStockFinish` | Gate `!audiovisualFormat.requireDeliberateExpansion` para `brief.stockMediaNeeds` | União: `asyncBriefStockPromise \|\| directorStockQueries \|\| (!requireDeliberateExpansion && stockMediaNeeds) \|\| agenticStockFinish` |

## Validação do merge

- `npm run typecheck`: 0 erros (node, web e extensão lipsync).
- Suíte completa: ver [EDITOR_TEST_REPORT.md](EDITOR_TEST_REPORT.md).
  - Duas regressões novas, `stockMediaIntegrations` e `cinematographicValidationPhase11`. As duas **já falham no próprio `1110f25`**, então vieram com o commit de dev e não são efeito do merge.
  - A correção está atribuída ao WP-DIRECTOR (T3).

## Política de promoção (AGENTS.md)

1. Integrar em `integ/editor-director` e validar.
2. Fazer fast-forward de `codex/desenvolvimento-local` no repositório dev. Isso é possível porque `integ/editor-director` contém `1110f25`.
3. Fazer fast-forward ou merge em `integ/beta-unified`, só depois do portão obrigatório: typecheck, build do broker, build, freshness e smoke `boot-check.mjs`, com backup do SQLite se houver migração.
4. Sem `git push` em nenhuma etapa.

## Candidato local do Codex

O commit `d125799` na branch `codex/editor-gate-20261211` parte de `98a3e3b`, que já continha a integração de `a5377e9` e `1110f25`. Os mecanismos disponíveis nesta sessão foram os subagentes nativos do Codex. A arquitetura verificou revisão e exportação, a integração reproduziu regressões e auditou Flow, e o especialista em NLE reproduziu as falhas de trava e preparou o smoke empacotado. O worktree da feature e seu WIP foram preservados.

- A revisão temporal do diretor perde validade quando o acabamento altera a timeline. O QC reavalia o formato e as pendências com o estado corrente. A exportação automática exige a inspeção declarada da revisão persistida.
- O ripple respeita a primeira barreira travada em cada faixa. A remoção de faixa exige desbloqueio da faixa e de seus clipes, inclusive na interface.
- Os testes de stock e de diversidade agora exercitam as condições explícitas de busca do formato aberto e de formatos já definidos. A fixture de arquivo corrompido usa a extensão exata do buffer.

A revisão 208 de O Muro Caiu foi extraída em modo somente leitura para uma cópia de homologação. O MP4 de prova decodificou integralmente, com masters original e copiado de SHA-256 idêntico. A inspeção visual pelo MCP também observou a lacuna de 6,583–13,167 s no render. A revisão local recolocou I04 na janela documentada 6,576–13,152 s, usando offset de 0,650 s, e registrou Daniel de Jesus como intérprete. O relatório de QC da nova cópia é o comprovante de decodificação e cobertura. Continuam pendentes V04 e V11, ainda em imagem, além das pendências de continuidade registradas em V03 e V07.

Artefatos e pareceres em `D:/Atlas/meus Projetos/altas Studio/validacao-atlas-o-muro-caiu`. A sessão autenticada recebeu somente os tipos de material da faixa autorizados pelo usuário. O FlowPilot respondeu ao health check; o catálogo autenticado de preço e saldo e a contabilização integral dos retries permanecem como portões condicionantes. Contagem de geração desta homologação 0/25.
