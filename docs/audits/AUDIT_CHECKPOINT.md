# CHECKPOINT — Auditoria Técnica Profunda V2 (Atlas AI Studio)

> Atualizado pelo coordenador após cada bloco. Consultar este arquivo antes de retomar após compactação.

## Metadados
- Data de início: 2026-12-12
- Raiz confirmada: `D:\Projetos\AtlasStudio-dev` · branch `codex/desenvolvimento-local` · HEAD `8ba5586` (2026-12-13: avançou de `1110f25` — commit novo de terceiros: "test(flow): exercise HTTP reliability with complete authorized requests"; auditoria deve cobrir o estado atual)
- Working tree: `?? QWEN.md` e `?? docs/audits/` (ambos não rastreados) — limpo fora disso
- Worktrees adicionais existentes: `AtlasStudio-Design` (design/atlas-premium), `AtlasStudio-EditorLab` (lab/editor-intelligence)
- Auditoria anterior V1: **nenhum resultado encontrado** (`docs/audits/` não existia) — nada a reaproveitar
- Escopo: somente leitura + gravação destes dois relatórios. Nenhum código alterado, nenhum commit, nenhum serviço pago.

## Estado das tarefas

| Tarefa | Lote | Estado |
|---|---|---|
| Preparação (raiz/branch/git/docs) | 0 | ✅ Concluído 2026-12-12 |
| A1 — Arquitetura, segurança e IPC | 1 | ✅ Concluído 2026-12-13 — 12 achados (P0:0, P1:0, P2:1, P3:8 [1 SUSPEITA], 3 informativo) em `docs/audits/findings/agent1-arquitetura-seguranca-ipc.md` |
| A2 — Persistência, orquestração e concorrência | 1 | ✅ Concluído 2026-12-13 — 11 achados (P0:0, P1:6, P2:5) em `docs/audits/findings/agent2-persistencia-orquestracao.md` |
| A3 — Editor de vídeo e desempenho | 1 | ✅ Concluído 2026-12-13 — 11 achados (P0:0, P1:1, P2:4, P3:6) em `docs/audits/findings/agent3-editor-desempenho.md` |
| A4 — Integrações externas (Flow/FlowPilot/ComfyUI/RunPod/Suno) | 2 | 🔄 Em execução (Lote 2, launched 2026-12-13) |
| A5 — Interface e experiência do usuário | 2 | 🔄 Em execução (Lote 2, launched 2026-12-13) |
| A6 — Testes e qualidade (+ executar testes locais) | 2 | 🔄 Em execução (Lote 2, launched 2026-12-13) |
| Relatório final consolidado | — | ⏳ Pendente |

## Descobertas confirmadas pelo coordenador

### Lote 1 — A1 (Arquitetura/Segurança/IPC) ✅ consolidado 2026-12-13
Total: **P0: 0 · P1: 0 · P2: 1 · P3: 8 (1 SUSPEITA) · 3 informativos.** Detalhe completo em `docs/audits/findings/agent1-arquitetura-seguranca-ipc.md`.
- **AUD-V2-A1-005 · P2 COMPROVADO** (mais severo de A1): credenciais Supabase (access/refresh token) em texto puro em `%APPDATA%\<app>\supabase-account.json` (`src/main/services/supabase/atlasSupabase.ts:12–56`); `mode: 0o600` é inócuo no NTFS; o projeto já tem padrão seguro (safeStorage/DPAPI) em `stockMediaSecretStore.ts`. Correção: safeStorage + migração de legado.
- **AUD-V2-A1-006 · P3 COMPROVADO**: docs afirmam "23 canais validados por Zod"; contagens reais medidas: handlers.ts=224, aiStudioHandlers.ts=75, flowStudioHandlers.ts=61, editorHandlers.ts=33, creativeRuntimeHandlers.ts=14 (≈407).
- **AUD-V2-A1-007 · P3 COMPROVADO**: Zod só em aiStudioHandlers.ts; demais 4 arquivos de handlers sem validação de schema na borda IPC.
- **AUD-V2-A1-010 · P3 SUSPEITA**: publishable key Supabase embutida (`supabaseConfig.ts:7–8`); risco real depende de RLS, **não verificável read-only** — registrar em limitações.
- Demais P3 MELHORIA: 001 (will-navigate sem restrição file:), 002 (render-process-gone só loga), 003 (preload 1968 linhas), 008 (bypassCSP atlas-media), 011 (postinstall string-patch frágil), 012 (CSP do worker motion title com 'unsafe-inline').
- Verificações positivas: CSP `script-src 'self'` existe no renderer principal; contextIsolation+sandbox em todo baseline; atlas-media:// path traversal **sem defeito** (009 informativo).

### Lote 1 — A2 (Persistência/Orquestração/Concorrência) ✅ consolidado 2026-12-13
Total: **P0: 0 · P1: 6 · P2: 5** — todos COMPROVADOS; 5 suspeitas do agente registradas sem aprofundamento. Detalhe completo em `docs/audits/findings/agent2-persistencia-orquestracao.md`.
- **P1 COMPROVADOS**: A2-001 (janela de perda de writes: DB em RAM + debounce 800 ms + `dirty=false` antes do export; flush só em `before-quit`), A2-002 (load sem try/catch nem `integrity_check`; corrupção → `app.exit(1)` sem auto-restore dos backups existentes), A2-006 (lease de sessão Chrome: TTL 60 s sem renew em FlowSceneAndBroll, ghost lease em `renewFlowSessionLease`, release no-op silencioso → perda de exclusão mútua), A2-007 (`max_attempts` dead data: nenhum pump compara attempts; upsert ressuscita itens terminais; boot recovery sem teto → loop potencial de submissões pagas), A2-008 (`safeEnqueuePersistentQueue` engole toda exceção do enqueue flow — perda silenciosa em produção), A2-009 (`updateRun` de `production_state` last-writer-wins sem optimistic guard + catch{} silenciando em v64/v70).
- **P2 COMPROVADOS**: A2-003 (busy-spin no main durante rename de flush), A2-004 (backup pré-migração copia `.db` possivelmente defasado, sem fsync, falha aborta migrações), A2-005 (`BEGIN TRANSACTION` falho degrada silenciosamente para execução sem transação), A2-010 (commit otimista não universal: `commitProgressiveTimeline`/`restoreAiOriginalTimeline` com bump cego; fallback sem `persist()`), A2-011 (5 fontes divergentes de teto de retry sem enforcement único).
- **Padrão sistêmico relevante**: ausência de optimistic concurrency em `ai_studio_runs` (A2-009) contrasta com o guard existente em `editorRepository` (:225–230) — o padrão foi aplicado a um ponto só. Candidato a finding transversal no relatório final.

### Lote 1 — A3 (Editor de vídeo e desempenho) ✅ consolidado 2026-12-13
Total: **P0: 0 · P1: 1 · P2: 4 · P3: 6.** Detalhe completo em `docs/audits/findings/agent3-editor-desempenho.md`. Evidências load-bearing spot-validadas pelo coordenador (grep): todas confirmadas.
- **AUD-V2-A3-002 · P1 COMPROVADO**: preview (Pixi/GSAP no renderer) vs export (FFmpeg filter_complex em `exportPlan.ts` `animationFadeFilters`) são dois caminhos de render independentes com aproximações — divergência estrutural preview≠export.
- **P2 COMPROVADOS**: A3-001 (buildEditorExportPlan reconstrói filter_complex completo por export, sem render incremental/cache), A3-005 (`imageDecodability.ts` caminho síncrono — `execFileSync` :514, `readFileSync` arquivo inteiro :837–918 — chamado de loops de produção bloqueando o main: FlowVideoQueueService:2515, SceneFrameBatchService:319/:1393, pilotArtistIdentityImport:301, FlowSceneAndBrollService:5318), A3-007 (`audio/ffmpeg.ts` descarta erro real em child.on('error'); stderr truncado a 400 chars; timeout default 120s), A3-011 (orquestrador lê o MP4 final inteiro via `fs.readFileSync` duas vezes — :13255 e :13687 — para sha256 + size check).
- **P3**: A3-003 (readdirSync/statSync O(n·projetos·vídeos)), A3-004 (labels LTX-2.5 obsoletos; gating funcionalmente correto), A3-006 (safeExecSync probes até 6s), A3-008 (appendCapped O(n²)), A3-009 (execFileSync taskkill duplicando SilentProcessManager), A3-010 (probeFfmpegCapabilities probe duplo 5s).
- **Escopos limpos (sem defeito)**: memory leaks (GSAP/Pixi/object URLs), vite config, preservação v71 da montagem original da IA (verificada ponta a ponta), gating final_approved (4 camadas), resoluções de Lipsync, controles de export no editor.

## Pontos não verificáveis / limitações conhecidas
- Não acionar serviços pagos nem interromper produções (restrição da missão).
- FluxPilot (porta 47820) só será inspecionado via health check de leitura, se necessário.
- AUD-V2-A1-010: políticas RLS do projeto Supabase `pmtosnlabrmxhpuqqgan` não verificáveis read-only.
- `npm audit` não executado (exige rede; fora da restrição local).
