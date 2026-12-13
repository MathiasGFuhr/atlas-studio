# ATLAS AI STUDIO — AUDITORIA TÉCNICA PROFUNDA V2

> Relatório em construção. Cada finding usa o identificador `AUD-V2-NNN`.
> Metodologia: P0 crítico · P1 alta · P2 média · P3 baixa. Cada problema registra módulo, arquivo/linha, evidência, causa, impacto, solução recomendada e estado (COMPROVADO / SUSPEITA / MELHORIA).

## Sumário executivo
*(preenchido ao final)*

## Estado geral do sistema
*(preenchido ao final)*

---

## Agente 1 — Arquitetura, segurança e IPC
✅ **Concluído 2026-12-13.** Total: **P0: 0 · P1: 0 · P2: 1 · P3: 8 (1 SUSPEITA) · 3 informativos.** Detalhe integral em [`docs/audits/findings/agent1-arquitetura-seguranca-ipc.md`](findings/agent1-arquitetura-seguranca-ipc.md).

| ID | Sev. | Estado | Módulo | Arquivo/linha | Resumo |
|---|---|---|---|---|---|
| AUD-V2-A1-005 | P2 | COMPROVADO | Autenticação Supabase | `src/main/services/supabase/atlasSupabase.ts:12–56` | Credenciais Supabase (access/refresh token) gravadas em texto puro em `userData/supabase-account.json`. `mode: 0o600` é inócuo no NTFS; o projeto já possui padrão seguro (safeStorage/DPAPI) em `stockMediaSecretStore.ts`. |
| AUD-V2-A1-006 | P3 | COMPROVADO | Documentação/IPC | `docs/ATLAS_AI_STUDIO_DOCUMENTO_MESTRE.md:74`, `QWEN.md §3` | Docs afirmam "23 canais validados por Zod"; contagens reais medidas: handlers.ts=224, aiStudioHandlers.ts=75, flowStudioHandlers.ts=61, editorHandlers.ts=33, creativeRuntimeHandlers.ts=14 (≈407). `docs/qa-master/01_INVENTARIO_E_ARQUITETURA.md:4` registra 423 canais/394 handlers. |
| AUD-V2-A1-007 | P3 | COMPROVADO | IPC (validação) | `aiStudioHandlers.ts:3` vs `editorHandlers.ts:298/306`, `flowStudioHandlers.ts:40–44` | Zod só valida na borda IPC de um dos 5 arquivos de handlers; os demais usam validação manual ad-hoc — assimetria de robustez. |
| AUD-V2-A1-010 | P3 | SUSPEITA | Supabase | `src/main/services/quickPrompts/supabaseConfig.ts:7–8` | Publishable key embutida (projeto `pmtosnlabrmxhpuqqgan`). Risco real depende das políticas RLS — **não verificável read-only**; registrado em limitações. |
| AUD-V2-A1-001 | P3 | MELHORIA | Janela principal | `src/main/index.ts:~178–186` | `will-navigate` retorna sem `preventDefault` para URLs `file:`, permitindo navegação não bloqueada. |
| AUD-V2-A1-002 | P3 | MELHORIA | Janela principal | `src/main/index.ts:~194–196` | `render-process-gone` apenas `console.error`; sem recarga, diálogo ou recuperação visível ao usuário. |
| AUD-V2-A1-003 | P3 | MELHORIA | Preload | `src/preload/index.ts` (1968 linhas) | Preload monolítico com dezenas de namespaces expostos; difícil de auditar e manter. |
| AUD-V2-A1-008 | P3 | MELHORIA | Protocolo atlas-media | `src/main/services/media/atlasMediaProtocol.ts` | `bypassCSP: true` no esquema `atlas-media://`. |
| AUD-V2-A1-011 | P3 | MELHORIA | Build | `scripts/patch-electron-plugin.mjs` | Postinstall aplica patch por string literal em `node_modules` (vite-plugin-electron `treeKillSync`); se a string mudar, pula silencioso com `console.warn`. Recomenda-se patch-package ou `exit 1`. |
| AUD-V2-A1-012 | P3 | MELHORIA | Worker de motion title | `motionTitleExportRenderer.ts:~119` | HTML do worker embutido usa CSP com `script-src 'unsafe-inline'` (bridge `__atlasMotionBridge`). |
| AUD-V2-A1-004 | info | SEM DEFEITO | Baseline Electron | `src/main/index.ts`, `splash.ts`, worker motion | `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` verificados no baseline. |
| AUD-V2-A1-009 | info | SEM DEFEITO | atlas-media:// | `atlasMediaProtocol.ts`, `localImageUrl.ts` | Path traversal **sem defeito**: allowlist + `isInsideRoot` + 404 deny. Menor: normalização lowercase em ambos os lados. |
| AUD-V2-A1-004b | info | SEM DEFEITO | Conta local | `accountService.ts` | `persistLocalProfile` grava apenas `{accountName, accountEmail}`; CSP do renderer principal com `script-src 'self'` estrito; `setWindowOpenHandler` nega novas janelas. |

---

## Agente 2 — Persistência, orquestração e concorrência
✅ **Concluído 2026-12-13.** Total: **P0: 0 · P1: 6 · P2: 5** (todos COMPROVADOS; 5 suspeitas adicionais registradas pelo agente sem aprofundamento). Detalhe integral em [`docs/audits/findings/agent2-persistencia-orquestracao.md`](findings/agent2-persistencia-orquestracao.md).

| ID | Sev. | Estado | Módulo | Arquivo/linha | Resumo |
|---|---|---|---|---|---|
| AUD-V2-A2-001 | P1 | COMPROVADO | Persistência SQLite | `src/main/db/database.ts:34–38, :538–539` | Janela de perda de writes em crash/kill: DB 100% em RAM (sql.js) + debounce de 800 ms + `dirty=false` marcado **antes** do export; único flush síncrono garantido é `flushDatabasePersist()` no `before-quit` (`src/main/index.ts:341`), que só cobre quit gracioso. Crash do main perde até 800 ms (ou mais sob backoff até 30 s) de writes. |
| AUD-V2-A2-002 | P1 | COMPROVADO | Persistência SQLite (load) | `src/main/db/database.ts:148–151` | `new SQL.Database(fileBuffer)` sem try/catch nem `PRAGMA integrity_check`; fallback de banco novo só dispara quando o arquivo **não existe**, não quando está corrompido. Corrupção → `showErrorBox` + `app.exit(1)`, sem auto-restauração a partir de `db/backups/*.db` (que existem e são mantidos, 5 cópias). |
| AUD-V2-A2-003 | P2 | COMPROVADO | Persistência (main thread) | `src/main/db/database.ts:511` | Busy-spin síncrono `while (Date.now() < waitUntil)` no retry de rename durante flush síncrono; sob EPERM/EBUSY prolongado (AV, OneDrive, disco lento) a UI congela. Fallback `fs.writeFileSync` no arquivo final não é atômico. |
| AUD-V2-A2-004 | P2 | COMPROVADO | Backup | `src/main/db/backup.ts:38`, `migrations.ts:417–424` | `backupSqliteFile` copia o `.db` do disco que pode estar defasado vs o DB em RAM (persistência debounced); sem fsync do destino e sem try/catch — falha de backup aborta as migrações no startup. |
| AUD-V2-A2-005 | P2 | COMPROVADO | Migrações | `src/main/db/migrations.ts:427–433` | `catch { inTx = false }` silencia falha de `BEGIN TRANSACTION` sem log; passos compostos migram sem atomicidade, sem rollback em erro midway → schema inconsistente difícil de reparar. |
| AUD-V2-A2-006 | P1 | COMPROVADO | Concorrência — lease de sessão Chrome | `src/main/services/flow/flowSessionArbitrator.ts:151–178`, `FlowSceneAndBrollService.ts:2380/:4525/:5421` | TTL 60 s sem renew em FlowSceneAndBroll; `renewFlowSessionLease` cria ghost lease (`holders: new Set()`) quando não há lease do mesmo dono; `releaseFlowSessionHolder/Lease` retornam `false` silenciosamente com leaseId divergente. Perda de exclusão mútua entre subsistemas no mesmo perfil Google → erros intermitentes e risco de rate-limiting. |
| AUD-V2-A2-007 | P1 | COMPROVADO | Filas — max_attempts dead data | `src/main/services/aiStudio/PersistentProductionQueueStore.ts:~82/:~216–220/:335+`, `ComfyMultiProjectQueueCoordinator.ts:656/:688`, orquestrador `:11597` | `max_attempts` persistido nunca é comparado por nenhum pump de runtime (único enforcement está na reconciliação de boot, uma vez por startup); `enqueueItem` upsert ressuscita itens terminais sem guarda de status; `recoverRunningItemsOnBoot` re-enfileira todos `'running'` sem teto de tentativas → loop potencial de submissões pagas. |
| AUD-V2-A2-008 | P1 | COMPROVADO | Filas — bridge de expansão Flow | `src/main/services/creativeEngine/FlowExpansionQueueBridge.ts:1884–1898` | `safeEnqueuePersistentQueue`/`safeUpdatePersistentQueue` engolem **toda** exceção ("ignora em testes sem SQLite inicializado") — caminho idêntico em produção. Falha real de enqueue vira perda silenciosa; a expansão nunca entra em `flow_video` sem telemetria. |
| AUD-V2-A2-009 | P1 | COMPROVADO | Orquestração — last-writer-wins | `src/main/repositories/aiStudioRepository.ts:1031–1046, ~1062` | `updateRun` regrava `production_state`/presets/modelos com `WHERE id = ?` apenas (sem optimistic guard — o padrão do editor não foi replicado); catch{} "compatibilidade anterior à v64/v70" silencia falhas reais sem log. Regressão silenciosa de estado sob concorrência (ex.: watchdog vs executor). |
| AUD-V2-A2-010 | P2 | COMPROVADO | Editor — commit otimista não universal | `src/main/repositories/editorRepository.ts:534–587, :591–608` | `commitProgressiveTimeline` e `restoreAiOriginalTimeline` fazem bump cego de `timeline_version` sem `expectedVersion`; fallback do catch{} faz UPDATE sem `persist()` (edição só em RAM até o próximo persist); re-leitura da versão com catch{} devolve `version = 1` enganoso. |
| AUD-V2-A2-011 | P2 | COMPROVADO | Filas — fragmentação de retry | orquestrador `:8645` (4/2), `FlowVideoQueueService.ts:2491` (3), `ComfyMultiProjectQueueCoordinator.ts:656/:688` (2 gravado, nunca lido), `migrations.ts:2435` (default 3), `FlowReferenceGenerationService.ts:4230` (clamp 1–4) | Cinco fontes divergentes de teto de tentativas sem enforcement único no pump (ver A2-007); o default do schema (3) não corresponde a nenhum valor efetivo dos produtores. |

**Notas do agente A2 (suspeitas sem aprofundamento, não contadas como findings):** attempts+1 antes da execução no Comfy (`:1400`); regex auto-cura de `errorMessage` no orquestrador (`:2349–2460`); failJob imediato em exceção não-classificada (`:8787–8801`) vs caps fragmentados; heurística temporal/global de run estagnado sem timeout por job (`:11484–11702`); `rehydratableQueueItems` do watchdog sem consumidor de produção confirmado.

---

## Agente 3 — Editor de vídeo e desempenho
✅ **Concluído 2026-12-13.** Total: **P0: 0 · P1: 1 · P2: 4 · P3: 6.** Evidências load-bearing spot-validadas pelo coordenador (grep): todas confirmadas. Detalhe integral em [`docs/audits/findings/agent3-editor-desempenho.md`](findings/agent3-editor-desempenho.md).

| ID | Sev. | Estado | Módulo | Arquivo/linha | Resumo |
|---|---|---|---|---|---|
| AUD-V2-A3-002 | P1 | COMPROVADO | Editor — preview vs export | `exportPlan.ts` (`animationFadeFilters`), preview Pixi/GSAP no renderer | Dois caminhos de render independentes: preview (Pixi/GSAP) e export (FFmpeg filter_complex) com aproximações distintas → divergência estrutural preview≠export. |
| AUD-V2-A3-001 | P2 | COMPROVADO | Editor — export | `buildEditorExportPlan` | filter_complex completo reconstruído por export, sem render incremental/cache. |
| AUD-V2-A3-005 | P2 | COMPROVADO | Deserialização de imagem | `imageDecodability.ts:514` (`execFileSync`), `:837–918` (`readFileSync` arquivo inteiro) | Caminho síncrono chamado de loops de produção bloqueando o main: FlowVideoQueueService:2515, SceneFrameBatchService:319/:1393, pilotArtistIdentityImport:301, FlowSceneAndBrollService:5318. |
| AUD-V2-A3-007 | P2 | COMPROVADO | FFmpeg wrapper | `src/main/services/audio/ffmpeg.ts` | Erro real descartado em `child.on('error')`; stderr truncado a 400 chars; timeout default 120 s. |
| AUD-V2-A3-011 | P2 | COMPROVADO | Orquestrador — MP4 final | `AiStudioProductionOrchestrator.ts:13255`, `:13687` | `fs.readFileSync` do MP4 final inteiro (duas vezes) para sha256 + size check. |
| AUD-V2-A3-003 | P3 | MELHORIA | Editor — listagem | readdirSync/statSync | O(n·projetos·vídeos) em listagens. |
| AUD-V2-A3-004 | P3 | MELHORIA | Editor — labels | labels LTX-2.5 | Labels obsoletos; gating funcionalmente correto. |
| AUD-V2-A3-006 | P3 | MELHORIA | Probes FFmpeg | safeExecSync | Probes de até 6 s. |
| AUD-V2-A3-008 | P3 | MELHORIA | appendCapped | — | O(n²) em appendCapped. |
| AUD-V2-A3-009 | P3 | MELHORIA | Encerramento de processo | execFileSync taskkill | Duplica SilentProcessManager. |
| AUD-V2-A3-010 | P3 | MELHORIA | Probe FFmpeg | probeFfmpegCapabilities | Probe duplo 5 s. |

**Escopos verificados como limpos (sem defeito):** memory leaks (GSAP/Pixi/object URLs), vite config, preservação v71 da montagem original da IA (verificada ponta a ponta), gating `final_approved` (4 camadas), resoluções de Lipsync, controles de export no editor.

---

## Agente 4 — Integrações externas
*(aguardando Lote 2)*

---

## Agente 5 — Interface e experiência do usuário
*(aguardando Lote 2)*

---

## Agente 6 — Testes e qualidade
*(aguardando Lote 2)*

---

## Padrões transversais (parcial — baseado em A1–A3; será revisto com Lote 2)

1. **Silenciamento sistemático de exceções** — padrão recorrente que converte falhas reais em perda silenciosa sem telemetria: `FlowExpansionQueueBridge` engole toda exceção (A2-008); `aiStudioRepository.updateRun` e `editorRepository` usam `catch{}` sem log (A2-009/A2-010); `migrations.ts` silencia falha de `BEGIN` (A2-005); wrapper FFmpeg descarta `child.on('error')` (A3-007). Risco sistêmico: diagnóstico de campo depende só de logs acidentais.
2. **Concorrência/consistência sem padrão único** — commit otimista com `expectedVersion` existe apenas em `editorRepository` (guard `:225–230`), não é replicado em `ai_studio_runs` (last-writer-wins, A2-009); lease de sessão Chrome com TTL 60 s sem renew e ghost leases (A2-006); cinco fontes divergentes de teto de tentativas sem enforcement no pump (A2-011/A2-007).
3. **I/O síncrono no processo main** — busy-spin no retry de flush (A2-003), decodificação síncrona de imagem em loops de produção (A3-005), leitura do MP4 final inteiro duas vezes (A3-011), listagens O(n·projetos·vídeos) (A3-003). Congelamento de UI sob carga real.
4. **Janela de durabilidade do SQLite** — DB 100 % em RAM + debounce 800 ms + `dirty=false` antes do export (A2-001); sem `integrity_check` nem auto-restauração a partir dos `db/backups/*.db` existentes (A2-002); backup copia disco possivelmente defasado, sem fsync (A2-004).
5. **Divergência estrutural e de documentação** — preview (Pixi/GSAP) vs export (FFmpeg filter_complex) com aproximações distintas (A3-002); documentação afirma 23 canais Zod quando a realidade medida é ≈407 handlers com validação assimétrica (A1-006/A1-007).

---

## Plano de correção e ordem de implementação
*(preenchido ao final)*
