# Auditoria A2 — Persistência / Orquestração / Concorrência

- Agente: A2 (auditoria somente leitura)
- Data: 12/12/2026
- Branch auditada: `codex/desenvolvimento-local` (confirmada via git)
- Status: EM ANDAMENTO (checkpoint de retomada)

## Achados

### AUD-V2-A2-001 | Persistência SQLite (sql.js) | P1 | COMPROVADO
- **Título**: Janela de perda de writes em crash/kill: DB 100% em memória + debounce 800 ms + `dirty=false` antes do export
- **Arquivo+linha**: `src/main/db/database.ts:34-38` (debounce 800 ms prod), `:538-539` (`dirty = false; asyncWriteInFlight = true` antes do export em `writeToDiskAsync`)
- **Evidência**: sql.js mantém o banco inteiro em RAM; `resolvePersistDebounceMs` retorna 800 ms fora do Vitest (`database.ts:35,38`). `writeToDiskAsync` limpa `dirty` **antes** de exportar/gravar (`:538`). O único flush síncrono garantido é `flushDatabasePersist()` no `before-quit` (`src/main/index.ts:341`), que só cobre quit gracioso.
- **Causa**: modelo de persistência por debounce sem journal/WAL; crash do processo main (kill, BSOD, falta de energia) perde até 800 ms (ou mais sob backoff até 30 s) de writes.
- **Impacto**: perda silenciosa de estado de orquestração/filas (submissões, mudanças de `production_state`) em crash; reconciliação pós-crash depende de heurísticas a jusante.
- **Reprodução**: matar o processo main dentro da janela de debounce após um write → reabrir → writes ausentes.
- **Correção recomendada**: flush síncrono antes de mutações sensíveis de estado (ou `writeDirtySync` no caminho de transição de `production_state`); documentar a garantia de durabilidade.
- **Dependências**: nenhuma.
- **Testes**: teste de crash-injeção (kill do processo entre write e persist) com verificação de reconciliação pós-boot.

### AUD-V2-A2-002 | Persistência SQLite (load) | P1 | COMPROVADO
- **Título**: `new SQL.Database(fileBuffer)` sem try/catch nem `PRAGMA integrity_check` — corrupção em disco derruba o startup sem caminho de recuperação
- **Arquivo+linha**: `src/main/db/database.ts:148-151`
- **Evidência**: `const fileBuffer = fs.readFileSync(dbFilePath); raw = new SQL.Database(fileBuffer)` — sem try/catch; o fallback `new SQL.Database()` (linha 151) só dispara quando o arquivo **não existe**, não quando está corrompido. `index.ts` trata a falha com `dialog.showErrorBox` + `app.exit(1)` (bloqueio total, sem restore automático a partir de `db/backups/*.db`).
- **Causa**: ausência de validação de integridade e de rotina de restore em corrupção (típico após queda de energia com rename/tmp já aplicado, ou mergeNTFS/AV).
- **Impacto**: app não abre (P1 operacional) até intervenção manual; backups de migração existem mas não são usadas como fonte de restauração automática.
- **Reprodução**: corromper propositalmente o `.db` (ex.: truncar bytes) e abrir o app → erro fatal sem recuperação.
- **Correção recomendada**: try/catch no load + `PRAGMA integrity_check`; em falha, offer restore do backup mais recente de `backups/` (mantidos 5, `backup.ts:4`) antes de declarar o banco irrecuperável.
- **Dependências**: nenhuma.
- **Testes**: teste com arquivo `.db` truncado/corrompido verificando restore a partir de backup.

### AUD-V2-A2-003 | Persistência SQLite (main thread) | P2 | COMPROVADO
- **Título**: Busy-spin síncrono no main process durante retry de rename em `writeToDiskSync`
- **Arquivo+linha**: `src/main/db/database.ts:511` (`while (Date.now() < waitUntil)`)
- **Evidência**: em `writeToDiskSync`, o retry de rename com backoff usa spin síncrono (`waitUntil = Date.now() + 25 * (attempt + 1)`, até 5 tentativas) bloqueando a main thread; sob EPERM/EBUSY prolongado (AV, OneDrive, disco lento) a UI congela. Há fallback `fs.writeFileSync` se todos os renames falharem (risco de truncar o arquivo em queda no meio do write).
- **Causa**: caminho síncrono crítico (flush antes do quit/migração) sem yield; Node não tem sleep síncrono portável, mas o fallback `writeFileSync` direto no arquivo final não é atômico.
- **Impacto**: travamento da UI/main em cenarios de lock de arquivo; risco adicional de `.db` final truncado se o fallback disparar em queda subsequente.
- **Reprodução**: travar o arquivo `.db` com handle externo durante flush síncrono → spin bloqueia main.
- **Correção recomendada**: mover retry para caminho async fora do spin; gravar fallback em `.db.tmp` + rename único.
- **Dependências**: nenhuma.
- **Testes**: benchmark de flush sob lock de arquivo (medição de freeze).

### AUD-V2-A2-004 | Backup pré-migração | P2 | COMPROVADO
- **Título**: `backupSqliteFile` copia o `.db` do disco que pode estar defasado vs o DB em memória; sem fsync e sem try/catch
- **Arquivo+linha**: `src/main/db/backup.ts:38` (`fs.copyFileSync(source, dest)`)
- **Evidência**: a cópia lê o arquivo `.db` em disco no momento da migração; como a persistência é debounced (800 ms) e `dirty` pode haver writes ainda em RAM (`AUD-V2-A2-001`), o backup pode refletir estado anterior ao do processo. `copyFileSync` não faz fsync do destino; se lançarem erro (disco cheio, AV lock), a exceção propaga em `migrateSchema` (chamado no startup, `migrations.ts:417-424`) e aborta a migração — sem degrade gracioso.
- **Causa**: backup acoplado ao arquivo em disco sem flush prévio do banco; sem isolamento de erro.
- **Impacto**: backup "consistente" pode ser inconsistente (estado defasado); falha de backup impede aplicação de migrações necessárias.
- **Reprodução**: desabilitar/disparar erro no destino do backup → startup aborta; ou comparar conteúdo do backup com estado em memória após write não persistido.
- **Correção recomendada**: chamar `flushDatabasePersist()` antes do backup; envolver `backupSqliteFile` em try/catch com log e seguir (backup é melhoria de segurança, não pré-requisito).
- **Dependências**: AUD-V2-A2-001 (flush síncrono confiável).
- **Testes**: teste com destino de backup somente-leitura; teste comparando backup vs estado do DB em memória.

### AUD-V2-A2-005 | Migrações | P2 | COMPROVADO
- **Título**: Falha de `BEGIN TRANSACTION` degrada silenciosamente para execução sem transação
- **Arquivo+linha**: `src/main/db/migrations.ts:427-433`
- **Evidência**: `try { database.exec('BEGIN TRANSACTION'); inTx = true } catch { inTx = false }` — o passo migra sem transação e o erro de BEGIN é silenciado sem log. Passos compostos (CREATE TABLE + ALTER + backfill) ficam sem atomicidade quando BEGIN falha.
- **Causa**: fallback deliberado, porém sem observabilidade nem critério documentado de quando BEGIN falha com sql.js.
- **Impacto**: migração parcial em caso de erro midway sem rollback → schema inconsistente difícil de reparar.
- **Reprodução**: injetar falha de BEGIN (ex.: sqlite em modo restrito) e um passo que lança midway.
- **Correção recomendada**: ao menos `logger.warn` quando BEGIN falhar; considerar abortar o startup se um passo marcado como transacional não puder transacionar.
- **Dependências**: nenhuma.
- **Testes**: teste de migração com BEGIN forçado a falhar.

### AUD-V2-A2-006 | Concorrência — Lease de sessão Chrome | P1 | COMPROVADO
- **Título**: Lease TTL expira silenciosamente (sem renew em FlowSceneAndBrollService), `renewFlowSessionLease` cria lease fantasma com `holders: new Set()` e `releaseFlowSessionHolder` é no-op não sinalizado quando leaseId divergente
- **Arquivo+linha**: `src/main/services/flow/flowSessionArbitrator.ts:151-162` (renew cria ghost lease), `:165-172` (releaseFlowSessionHolder retorna false silenciosamente), `:174-178` (releaseFlowSessionLease idem); `src/main/services/flow/FlowSceneAndBrollService.ts:2380/:4525/:5421` (TTL 60 s sem renew)
- **Evidência**: `renewFlowSessionLease` (linha ~151-162): se não há `activeLease` do mesmo dono, cria `activeLease = { leaseId: randomUUID(), owner: requester, expiresAtMs: now + ttl, holders: new Set() }` — lease sem nenhum holder; qualquer chamador pode renovar e obter acesso exclusivo, mas o lease não impede que `pruneExpiredLease` o remova (expire sozinho) sem sinalizar ao dono original. `releaseFlowSessionHolder` (:165-172) e `releaseFlowSessionLease` (:174-178) retornam `false` quando `leaseId !== activeLease.leaseId`, sem log/exception; o chamador não sabe que seu release falhou. FlowSceneAndBrollService usa TTL 60 s (`DEFAULT_LEASE_TTL_MS = 120_000` no arbitrator, mas os callsites em :2380/:4525/:5421 passam um valor menor ou não renovam); enquanto FlowReferenceGenerationService renova ativamente, FlowSceneAndBroll não — o lease expira, perdendo exclusão mútua com video_queue.
- **Causa**: contrato do lease assume que o mesmo dono sempre renova; quando expira, o próximo chamador (de outro subsistema) adquire um lease novo com leaseId diferente; o dono antigo que tenta release recebe false silenciosamente. O ghost lease com `holders: new Set()` pode ser criado por qualquer renew prematuro.
- **Impacto**: perda de exclusão mútua da sessão Chrome entre extensão e filas FlowPilot — gerações concorrentes podem colidir no mesmo perfil Google, resultando em erros intermitentes não-determinísticos e possível ban por rate-limiting.
- **Reprodução**: iniciar geração via FlowSceneAndBroll (lease 60 s), aguardar expiração, iniciar geração via FlowReferenceGeneration — ambos ativos simultaneamente no mesmo perfil.
- **Correção recomendada**: (1) `releaseFlowSessionHolder/Lease` deve lançar exceção ou logar warn quando leaseId divergente; (2) `renewFlowSessionLease` não deve criar ghost lease — se não há lease ativo do mesmo dono, deve ser no-op (ou rejeitar); (3) FlowSceneAndBrollService deve renovar ativamente o lease durante polling (como FlowReferenceGenerationService já faz).
- **Dependências**: nenhuma.
- **Testes**: teste de integração com dois subsistemas disputando lease — verificar que exclusão mútua é mantida sob TTL e que release divergente é sinalizado.

### AUD-V2-A2-007 | Filas — max_attempts dead data e ressurreição de itens terminais | P1 | COMPROVADO
- **Título**: `max_attempts` persistido nunca é comparado por nenhum pump de execução; `enqueueItem` upsert ressuscita itens terminais sem guarda de status; `recoverRunningItemsOnBoot` re-enfileira sem teto de tentativas
- **Arquivo+linha**: `src/main/services/aiStudio/PersistentProductionQueueStore.ts` — schema `max_attempts INTEGER NOT NULL DEFAULT 3` (:~82), `enqueueItem` upsert `ON CONFLICT(id) DO UPDATE SET priority, status, payload_json, updated_at` (:~216-220, SEM guarda de status anterior), `recoverRunningItemsOnBoot` (:335+) re-enfileira todos `'running'` para `'queued'` sem filtro de attempts; `src/main/services/aiStudio/ComfyMultiProjectQueueCoordinator.ts:656/:688` (maxAttempts:2 gravado, nunca lido); `src/main/services/aiStudio/AiStudioProductionOrchestrator.ts:11597` (`qi.attempts < qi.maxAttempts` — único enforcement, exclusivamente no boot)
- **Evidência**: grep por `maxAttempts` no store retorna apenas a interface `PersistentQueueItemRecord`, o mapping `mapQueueRow`, o input de `enqueueItem` e o INSERT SQL — nenhum método do store compara `attempts >= maxAttempts` para bloquear dispatch. O ComfyMultiProjectQueueCoordinator grava `maxAttempts: 2` em :656/:688, mas `listEligibleQueuedItems` (:1163-1200) não filtra por attempts; `dispatchNextItem` (:1400) incrementa attempts antes da execução sem verificar teto. O `recoverRunningItemsOnBoot` lista itens `'running'` com cap 200 e re-enfileira todos para `'queued'` — um item que falhou N vezes consecutivas volta ao pool.
- **Causa**: o campo `max_attempts` foi adicionado ao schema como informação para o consumidor, mas nenhum pump de runtime o consulta; a única verificação (`qi.attempts < qi.maxAttempts`) está na reconciliação de boot do orquestrador (:11597), que roda uma única vez no startup.
- **Impacto**: itens com falha persistente podem ser re-dispatchados indefinidamente por qualquer pump que não verifique attempts; consumo de recursos e possível loop infinito de submissões pagas (Flow/Comfy).
- **Reprodução**: enfileirar item que sempre falha — observar que attempts sobe mas o item nunca é marcado como `failed` permanentemente; reiniciar app → `recoverRunningItemsOnBoot` o ressuscita.
- **Correção recomendada**: (1) `listEligibleQueuedItems` (e equivalente em outros pumps) deve filtrar `attempts < maxAttempts`; (2) `enqueueItem` upsert deve ter guarda `WHERE status NOT IN ('completed', 'cancelled', 'failed')` na cláusula `DO UPDATE`; (3) `recoverRunningItemsOnBoot` deve pular itens com `attempts >= maxAttempts`.
- **Dependências**: nenhuma.
- **Testes**: teste unitário: enfileirar item com maxAttempts=1, simular falha, verificar que não é re-dispatchado; teste de boot recovery com item exhausted.

### AUD-V2-A2-008 | Filas — bridge de expansão Flow | P1 | COMPROVADO
- **Título**: `safeEnqueuePersistentQueue` / `safeUpdatePersistentQueue` engolem TODA exceção de enqueue/atualização de fila flow — falha de enfileiramento vira perda silenciosa e invisível
- **Arquivo+linha**: `src/main/services/creativeEngine/FlowExpansionQueueBridge.ts:1884-1898` (`safeEnqueuePersistentQueue`: `try { persistentProductionQueueStore.enqueueItem(input) } catch { /* ignora em testes sem SQLite inicializado */ }`), `:1900+` (`safeUpdatePersistentQueue`, mesmo padrão); único call site de enqueue flow via bridge em `:1055` (`queueKind: 'flow_video'`, `priority: 100`, id `expq_${expansionId}`)
- **Evidência**: o comentário justifica o catch como necessário para "testes sem SQLite inicializado", mas o mesmo caminho roda em produção: qualquer exceção real do `enqueueItem` (constraint, schema desatualizado, DB fechado, erro de serialize) é descartada sem log, métrica ou re-tentativa. O id determinístico `expq_${expansionId}` implica que o bridge confia no upsert para re-enfileirar; se o enqueue falhar silenciosamente, a expansão nunca entra na fila `flow_video` e o orquestrador fica esperando um job que nunca será submetido.
- **Causa**: catch genérico usado como substituto de verificação de estado (SQLite pronto), sem distinguir erro de ambiente de teste de falha real de persistência.
- **Impacto**: perda silenciosa de submissões de expansão Flow — produção fica travada/heurística de estagnado (:11647) vira o único caminho de detecção, com latência de recovery muito maior que a falha imediata; nenhuma telemetria registra a perda.
- **Reprodução**: corromper/deletar a tabela de filas no meio de um enqueue de expansão → expansão "some" sem erro visível ao usuário nem log.
- **Correção recomendada**: substituir o catch cego por checagem explícita de disponibilidade do store (ou flag de teste); em produção, propagar/logar a exceção e marcar a expansão como falha enfileirável para reconciliação.
- **Dependências**: AUD-V2-A2-007 (guardas de upsert no store).
- **Testes**: teste forçando exceção no `enqueueItem` em produção (store disponível) e verificando que a falha é sinalizada, não silenciosa.

### AUD-V2-A2-009 | Orquestração — estado de produção (last-writer-wins) | P1 | COMPROVADO
- **Título**: `updateRun` de `aiStudioRepository` faz UPDATE de `production_state` sem optimistic guard (last-writer-wins) e silencia falhas de schema com catch{} ("compatibilidade anterior à v64"/"v70")
- **Arquivo+linha**: `src/main/repositories/aiStudioRepository.ts:1031-1046` (UPDATE `production_state, lipsync_workflow_preset, image_model, broll_model, official_lyrics, editor_project_id` com `WHERE id = ?` apenas) + catch{} `/* compatibilidade anterior à v64 */` (~:1044); UPDATE `production_config_json` com catch{} `/* compatibilidade anterior à v70 */` (~:1062); bloco storyboardPhase segue o mesmo padrão try/catch{}
- **Evidência**: o caminho principal de guard otimista existe em `editorRepository` (:225-230, expectedVersion → throw `TIMELINE_VERSION_CONFLICT`), mas não em `ai_studio_runs`. O `updateRun` lê `current` e regrava colunas inteiras (`COALESCE`-style) sem comparar versão/estado anterior: duas escritas concorrentes (ex.: reconciliação de boot vs. máquina de estados do orquestrador, ou dois jobs da mesma produção) produzem last-writer-wins, podendo regredir `production_state` para um valor obsoleto. Os catch{} com comentário de "compatibilidade" silenciam qualquer falha real (constraint, DB indisponível) sem log — a escrita é perdida sem evidência.
- **Causa**: ausência de coluna de versão/estado esperado em `ai_studio_runs` para o estado de produção; o padrão de guard do editor não foi replicado nesta tabela.
- **Impacto**: regressão silenciosa de `production_state` sob concorrência (export 'final_approved' pode ser revertido, revisões/perda de pausa explícita); falhas de escrita não observáveis porque o catch engole sem log.
- **Reprodução**: disparar duas transições concorrentes do mesmo run (ex.: watchdog + executor) e observar o estado final perder uma transição; ou quebrar o schema de propósito e verificar que a falha não gera log.
- **Correção recomendada**: optimistic guard por versão (ou por transição legal de estado: `WHERE production_state = ?` do esperado) + log/warn nos catch{} em vez de silêncio; migrar o comentário "compatibilidade anterior à vX" para um caminho de fallback explícito.
- **Dependências**: nenhuma.
- **Testes**: teste de concorrência com duas escritas simultâneas no mesmo run verificando que transições não são perdidas; teste de schema quebrado verificando log.

### AUD-V2-A2-010 | Editor — commit otimista não universal | P2 | COMPROVADO
- **Título**: `editorRepository` tem guard otimista no caminho principal (:225-230), mas `commitProgressiveTimeline` e `restoreAiOriginalTimeline` fazem bump cego de `timeline_version` sem `expectedVersion`, e o fallback do catch{} de `commitProgressiveTimeline` faz UPDATE sem `persist()`
- **Arquivo+linha**: `src/main/repositories/editorRepository.ts:534-587` (`commitProgressiveTimeline`: signature sem `expectedVersion`; UPDATE com `timeline_version = COALESCE(timeline_version, 1) + 1` ~:558; catch{} fallback :571-574 com `UPDATE editor_projects SET timeline_json = ?, updated_at = ? WHERE id = ?` **sem** `getDb().persist()`), `:591-608` (`restoreAiOriginalTimeline`: bump cego ~:604 + persist)
- **Evidência**: o método principal guardado (:225-230) lança `TIMELINE_VERSION_CONFLICT` quando `expectedVersion` diverge; porém os dois caminhos acima incrementam a versão sem comparar nada — duas montagens concorrentes (ex.: commit progressivo da IA + restauro pelo usuário) podem sobrescrever-se com last-writer-wins e ainda assim "vencer" o guard em leituras posteriores. O fallback do catch{} (linha ~571-574) atualiza `timeline_json` sem `persist()`, então a edição fica apenas em RAM até o próximo persist debounced (800 ms) ou flush de quit — combinando com AUD-V2-A2-001, um crash nesse estado perde a montagem. A re-leitura da versão depois (:578-586) também tem catch{} próprio que devolve `version = 1` enganoso.
- **Causa**: o padrão de commit otimista foi aplicado a um único ponto e não aos demais writers de `editor_projects`; o fallback de erro assume que UPDATE mínimo é suficiente sem durabilidade.
- **Impacto**: edições manuais da timeline podem ser perdidas por write concorrente sem sinalização ao cliente (a UI recebe `version` possivelmente enganosa); fallback sem `persist()` amplia a janela de perda em crash.
- **Reprodução**: disparar `commitProgressiveTimeline` e `restoreAiOriginalTimeline` simultaneamente; observar que uma montagem sobrescreve a outra sem conflito detectado; ou forçar o catch{} e matar o processo antes do próximo persist.
- **Correção recomendada**: aceitar `expectedVersion` opcional nesses dois métodos e reutilizar o mesmo guard `TIMELINE_VERSION_CONFLICT`; adicionar `persist()` ao fallback; logar a exceção no catch{}.
- **Dependências**: AUD-V2-A2-001 (durabilidade do persist debounced).
- **Testes**: teste de concorrência com dois writers de timeline; teste de fallback com kill antes do persist.

### AUD-V2-A2-011 | Filas — fragmentação de caps de retry | P2 | COMPROVADO
- **Título**: cinco fontes divergentes de teto de tentativas para itens de fila, sem enforcement único — o valor persistido não reflete o que os pumps usam
- **Arquivo+linha**: orquestrador `AiStudioProductionOrchestrator.ts:8645` (maxAttempts 4/2); `src/main/services/flow/video/FlowVideoQueueService.ts:2491` (maxAttempts=3); `src/main/services/aiStudio/ComfyMultiProjectQueueCoordinator.ts:656/:688` (maxAttempts=2 gravado, nunca lido — ver AUD-V2-A2-007); `src/main/db/migrations.ts:2435` (`max_attempts INTEGER NOT NULL DEFAULT 3`); `src/main/services/flow/FlowReferenceGenerationService.ts:4230` (clamp 1-4)
- **Evidência**: cada subsistema define seu próprio teto no ponto de enfileiramento/registro e nenhum pump de runtime compara `attempts` contra o teto persistido (AUD-V2-A2-007). O clamp 1-4 do FlowReferenceGenerationService é o único que valida intervalo, mas não é aplicado aos demais caminhos; o default do schema (3) não corresponde a nenhum valor efetivo de todos os produtores (4/2/3/2).
- **Causa**: política de retry evoluída independentemente por subsistema (Flow image/video, Comfy, orquestrador) sem contrato único de tentativas.
- **Impacto**: comportamento de retry imprevisível entre provedores (um item Comfy com teto gravado 2 pode na prática ter mais tentativas se outro pump re-enfileira); difícil de auditar e de depurar loops de geração paga.
- **Reprodução**: comparar contagem efetiva de tentativas de um item que sempre falha entre filas flow_video e comfy_lipsync.
- **Correção recomendada**: fonte única de verdade para o teto (ex.: tabela de política por `queueKind`) aplicada no pump (see AUD-V2-A2-007); gravar o mesmo valor no item e validá-lo no enqueue com clamp comum.
- **Dependências**: AUD-V2-A2-007 (enforcement de attempts nos pumps).
- **Testes**: teste de política: um item que sempre falha deve parar exatamente no teto configurado por fila.

## Notas — suspeitas registradas sem aprofundamento (não confirmadas como findings)

- **Comfy attempts+1 antes da execução** (`ComfyMultiProjectQueueCoordinator.ts:1400`): incrementa tentativas antes do dispatch, contando tentativa como gasta mesmo se o processo morrer antes de executar.
- **Regex auto-cura de `errorMessage`** (`AiStudioProductionOrchestrator.ts:2349-2460`, padrão em :2403): reclassificação automática de erro por regex pode mascarar erros reais do provedor; risco de "cura" incorreta.
- **Exceção não-classificada sem retry** (orquestrador `:8787-8801`): `failJob` imediato em exceção fora do catálogo `FLOW_SESSION_BUSY`, enquanto os caps fragmentados (AUD-V2-A2-011) sugerem outra política elsewhere.
- **Heurística de run estagnado** (orquestrador `:11484-11702`, heurística em :11647): sem timeout por job; detecção de estagnação é temporal/global, não por item — pode-maskar fila perdida (ver também AUD-V2-A2-008).
- **`rehydratableQueueItems` sem consumidor de produção** (`FlowGlobalQueueWatchdogService.ts:120/:230/:862-902`): itens reidratados pelo watchdog não têm caminho de volta confirmado para um pump de produção.

## Resumo A2

- **Total de achados**: 11 (AUD-V2-A2-001 a 011)
- **P0**: 0
- **P1**: 6 — 001 (janela de perda de writes SQLite em crash), 002 (load sem try/catch nem recuperação de corrupção), 006 (lease de sessão Chrome: TTL silencioso, ghost lease, release no-op), 007 (`max_attempts` dead data + ressurreição de itens terminais), 008 (`safeEnqueuePersistentQueue` engole falha de enqueue flow), 009 (`production_state` last-writer-wins + catch{} silenciando em `updateRun`)
- **P2**: 5 — 003 (busy-spin no main em rename de flush), 004 (backup pré-migração defasado/sem fsync/sem isolamento), 005 (BEGIN TRANSACTION falho degrada sem transação), 010 (commit otimista não universal em `editorRepository`), 011 (fragmentação de caps de retry)
- **Escopo coberto**: concorrência/race, orquestrador `AiStudioProductionOrchestrator.ts`, filas (persistência, retry só `FLOW_SESSION_BUSY`), migrações. Investigação encerrada 12/12/2026.
- **Pendências**: nenhuma para este escopo; notas de suspeitas listadas acima podem merecer findings futuros se confirmadas.