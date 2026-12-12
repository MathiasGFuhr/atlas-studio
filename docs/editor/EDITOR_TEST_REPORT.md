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

## Candidato local d125799

- Travas do editor e contratos associados passaram em 113 testes na cópia de trabalho isolada. As regressões foram reproduzidas antes dos patches.
- Acabamento, revisão temporal e orquestração passaram em 12 testes na cópia de trabalho isolada. A regressão cobriu a rejeição de um recibo anterior enquanto a nova timeline permanece editável.
- Stock passou em 5 testes. A Fase 11 passou em 1 teste, com diversidade 81/100 e três exports sintéticos de 18 s a 94/100 no QC.
- O typecheck, o build da extensão FlowPilot, o build Electron/Vite e a verificação de bundle passaram em `d125799`. Dois harnesses temporários estavam presentes no momento de registrar o build. O cálculo de fingerprint exclui testes.
- A exportação FFmpeg da revisão 208 de O Muro Caiu decodificou 153,21 s no contêiner a 1280 × 720 e 24 fps, com H.264 e AAC. A segunda exportação repetiu a inspeção de ponta a ponta e passou sem intervalos pretos detectados de pelo menos 0,2 s. A duração musical seguiu em 153,2 s.

### Smoke do pacote Windows

- O pacote d125799 abriu a tela React de login com Electron 37.10.3 e perfil descartável. O IPC identificou o commit e devolveu uma lista vazia de projetos. Não houve erros no renderer na execução fora da sandbox das ferramentas, mantendo a sandbox do Electron.
- A primeira execução, na sandbox das ferramentas, teve falha ao iniciar subprocessos do Electron. Há logs distintos das duas tentativas.
- O empacotamento com dependências atravessando junções deixou `graceful-fs` fora do ASAR. O smoke de login passou, e o aviso do atualizador permanece registrado. Uma reconstrução offline com dependências físicas foi iniciada para verificar esse defeito.

## Checkpoint Flow e MCP 5225513

- A suíte focada de editor e Flow HTTP encerrou com **118 testes aprovados em 14 arquivos**.
- A suíte P11 aprovou 3 de 4 casos. A cobertura do fallback de letra e o rollback NLE passaram. G4 iniciou dois renders reais e excedeu 60 s. O teardown excedeu 10 s.
- O typecheck completo e o build Windows passaram. O verificador de build reportou `fresh: true` para `5225513`.
- O render corrigido de O Muro Caiu passou por segunda inspeção Codex. O broker registrou manifesto, transcrição, timeline e extração dos seis quadros como bem-sucedidos. A comparação de 13 janelas da trilha exportada com o master apresentou correlação mínima de 0,999124, com deslocamento máximo observado de 0 ms a 8 kHz.

### Pacote e diagnóstico isolado

- O pacote offline de `5225513` abriu o login e respondeu pelo IPC em 10,290 s. O perfil descartável aberto a partir de uma cópia do SQLite apresentou O Muro Caiu, timeline v3, 48 clipes e master travado de 153,2 s. O SHA-256 do banco de origem se manteve idêntico.
- A auditoria do ASAR resolveu 16 relações obrigatórias do atualizador, incluindo `graceful-fs` e `builder-util-runtime`. O SHA-256 do ASAR foi `801c196e2e5b96171e730e7432897bd2b2c7e687c9ba61f566c5219183bb4333`.
- O G4 isolado passou em 36,004 s, incluindo renders sintéticos de 3,5 s e 12 s e entrega de dois quadros via broker. O diagnóstico usou prazo temporário de 180 s para o teste e 45 s no teardown somente no scratch. O candidato conserva os prazos originais.

### Resultado da suíte integrada de referência

A rodada completa de `d125799` com dois workers encerrou com 2.082 testes aprovados, 50 falhas, 28 pulados e quatro erros não tratados do worker. Foram 306 arquivos aprovados, 16 com falha e cinco pulados. Duração de 1.993,37 s. A execução manteve a fonte de d125799 fixa enquanto o checkpoint 5225513 foi desenvolvido em outro worktree.

Quatro timeouts de SceneFrameBatch passaram em reprodução isolada no próprio d125799. Sete erros de expansão de B-roll foram timeouts. A Etapa 4C também registrou divergências de estado ou contagem que continuam sem diagnóstico conclusivo. O resultado amplo mantém o portão de promoção fechado. O pacote 5225513 foi testado em perfil descartável, com o conjunto focado próprio e os resultados de IPC registrados acima.
