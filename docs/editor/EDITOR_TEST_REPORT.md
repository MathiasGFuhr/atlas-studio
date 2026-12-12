# Relatório de testes

## T0: linha de base antes do merge (`integ/beta-unified` `a5377e9`)

- Comando: `npm.cmd test -- --maxWorkers=2` em `C:\Projetos\AtlasStudio-wt-unified`, em 11/12/2026 às 22h38.
  - Rodou em paralelo com a T1, o que pode inflar falhas por timeout.
- Resultado: **2.076 testes aprovados, 26 com falha, 18 pulados.** Arquivos: 305 aprovados, 11 com falha, 5 pulados. Houve 2 erros não tratados. Duração: 1.165 s.

Falhas por arquivo:

| Falhas | Arquivo |
|---|---|
| 1 | `aiStudioArtDirectionEtapa4B.test.ts` |
| 2 | `aiStudioFlowAccountCapabilities.test.ts` |
| 3 | `aiStudioImageModelSelector.test.ts` |
| 15 | `aiStudioReferenceBatchEtapa4C.test.ts` |
| 2 | `aiStudioReferenceHierarchy.test.ts` |
| 3 | `autonomousRecoveryDefinitive.test.ts` |
| 1 | `imagesFirstVideosSecond.acceptance.test.ts` |
| 1 | `multiProjectFactory.test.ts` |
| 1 | `navigationIndependenceMultiRun.test.ts` |
| 1 | `CreativeRuntimeTenDemos.test.ts` |
| 1 | `flowPilotThroughputOptimization.test.ts` |

## T1: depois do merge (`integ/editor-director` `f5dbc8e`)

- Mesmo comando, em `D:\Projetos\AtlasStudio-integ`, depois de `node scripts/build-ai-studio-mcp.mjs`.
- Resultado: **2.107 testes aprovados, 31 com falha, 18 pulados.** Arquivos: 309 aprovados, 13 com falha, 5 pulados. Houve 1 erro não tratado. Duração: 1.169 s.

As falhas da T0 se repetem. As diferenças são:

| Arquivo | T0 | T1 | Rodada isolada (task-105) | Diagnóstico |
|---|---|---|---|---|
| `aiStudioImageModelSelector.test.ts` | 3 | 4 | 3 | Já falhava antes do merge (Flow/estado `running`) |
| `CreativeRuntimeTenDemos.test.ts` | 1 | 2 | 1 (demo 6, Librosa) | Depende do ambiente (Librosa) |
| `stockMediaIntegrations.test.ts` | 0 | 2 | 2 | **Regressão de `1110f25`**: falha também no repositório dev. Um caso é bug do teste (`Buffer.from().buffer` devolve o pool compartilhado de 64 KB); o outro está em investigação no WP-DIRECTOR. |
| `cinematographicValidationPhase11.test.ts` | 0 | 1 | 1 (diversidade 51 < 75) | **Regressão de `1110f25`**: falha também no repositório dev. Em investigação no WP-DIRECTOR. |

## Typecheck

| Data | Árvore | Resultado |
|---|---|---|
| 11/12/2026 | `f5dbc8e` | `npm.cmd run typecheck`: 0 erros (`tsconfig.node`, `tsconfig.web`, extensão lipsync) |

## Pendentes

- Suíte completa depois de integrar os WPs.
- `npm run build`, `check-build-freshness` e smoke `boot-check.mjs`.
