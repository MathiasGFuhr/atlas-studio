# 03 — Backlog, Incidentes e Registro de Defeitos

## 1. Incidentes críticos investigados em P00

### `INC-GPU-01` — Segunda GPU RunPod ligada sem progresso (`R04`, `SEV-P1`)
- **Status em P00:** Forense somente leitura concluída (`E0`). Nenhum Pod foi iniciado para investigação. Correção definitiva e prova de concorrência local ficam em **P09**; prova real paga A+B somente em **P10** mediante autorização explícita.
- **Fonte de evidência:** Banco operacional `D:\Projetos\AtlasStudio-Piloto\user-data\atlas-studio.db` (`v75`, leitura em memória somente leitura) + `D:\Projetos\AtlasStudio-Piloto\user-data\logs\atlas-studio.log` (instância `atlas_pid: 17824`, 05/12/2026).

#### Linha do tempo forense observada (Fatos comprovados)
1. **`2026-12-05T16:35:08Z`** — *Rio de Graça* (`runId: 1667a7fa-36b9-4c82-a205-235fff2f02ed`, batch `7e34053d`): falha em 3s (`host sem capacidade`).
2. **`2026-12-05T16:35:38Z`–`16:35:43Z`** — *Rio de Graça* (batch `d90a2618`, 20 cenas): criou **Pod A `hy9t69wzlewvex`** (`RTX PRO 4500 Blackwell`, US\$ 0,72/h, datacenter `EU-RO-1`, Network Volume `c05obl06ss`).
3. **`2026-12-05T16:37:27Z`** — Pod A alcançou ComfyUI pronto (`provisioning_sec: 102,9s`, `download_sec: 0`). Entre `16:37:34Z` e `17:25:09Z` renderizou **19/20 cenas** (`V01`, `V03..V11`, `V13..V21`; custo estimado local US\$ 0,6072; `V12` interrompida em 62%).
4. **`2026-12-05T16:56:12Z`–`16:56:19Z`** (com Pod A ainda ativo) — *Aqui Estou, Senhor* (`runId: 0e5086ff-8542-4847-b152-a0a874f63276`, batch `ef113a59`, 24 cenas, `ajob_94d8551b`, ledger `5ef88ca0` reservando US\$ 0,25): criou **Pod B `j8g4lohws895nn`** (`atlas-pilot-temp-ltx23-0e5086-V01-6a2140`, `RTX PRO 4500 Blackwell`, US\$ 0,72/h, `EU-RO-1`, **MESMO Network Volume `c05obl06ss`**).
5. **`2026-12-05T16:56:21Z`–`16:59:46Z`** — Pod B registrou **12 checkpoints consecutivos `waiting_comfy_ready`** (`16% → 25%`) durante 3m25s e **congelou completamente** após `16:59:46.523Z`:
   - `comfy_scene_batches.pod_id` permaneceu `null`
   - `submitted_jobs_json = "[]"`, `jobs_json = "[]"`, `generated_files_json = "[]"`
   - UI exibiu `V01: Preparando cena V01` sem avanço.
6. **`2026-12-05T17:24:34Z` / `17:27:01Z` / `17:41:42Z`** — Proprietário pausou/cancelou `V02..V24` (`V01` ficou em `preparing`) e finalizou manualmente `0e5086ff` (ledger `5ef88ca0` liberado como US\$ 0,00).
7. **`2026-12-05T20:35:39Z`–`20:35:40Z`** — Na reinicialização seguinte do Atlas, ambos os Pods (`hy9t69wzlewvex` e `j8g4lohws895nn`) foram encerrados como `orphan_terminated` (**3h39m** após a criação do Pod B, com `estimated_usd: 0` gravado localmente para o Pod B — faturamento externo real na RunPod não verificado em P00).

#### Fatos comprovados vs. Hipóteses (não confundir!)
- **Fato 1:** `ComfyMultiProjectQueueCoordinator` criou workers independentes por `runId` (`activeWorkersByRun`, `singlePodHandoffMode = false`) e `ComfyLipsyncExecutionService` instanciou `ComfyClient` separado por URL de Pod. **Não houve trava global impedindo a criação do Pod B.**
- **Fato 2:** No Beta (`1fcdd63`) e no HEAD de Dev (`bae67f0`), `ComfyLipsyncExecutionService.waitForComfyReady()` recebia `timeoutMs = 0` → `readyDeadline = Number.POSITIVE_INFINITY`, sem timeout externo nem `AbortSignal` nas sondas HTTP (`systemStatsRaw`/`getPod`/`getPodLogs`). O working tree de Dev já possui patch WIP não commitado adicionando `bootTimeoutMs` (8 min) — **preservado intocado em P00** para auditoria completa em P09.
- **Fato 3:** `comfy_scene_batches` manteve `podId: null` enquanto o Pod B já estava criado na RunPod, e `orphan_terminated` registrou `estimated_usd: 0` sem reconciliar o tempo real de vida do Pod.
- **Hipóteses a comprovar em P09 (ainda NÃO comprovadas):**
  - *(H1)* Travamento indefinido de sonda HTTP/proxy RunPod (`getPod`/`getPodLogs`/`systemStatsRaw`) sem timeout de requisição externa.
  - *(H2)* Contenção no mesmo Network Volume `c05obl06ss` (`/workspace` ou `/start.sh`) quando dois Pods sobem simultaneamente em `EU-RO-1`.
  - *(H3)* Falha silenciosa do container ComfyUI no Pod B não classificada como erro fatal por ausência de sonda de estado/logs com prazo limite.
- **Verificação de risco financeiro imediato (2026-12-06 17:50 UTC):** Nenhum Pod órfão/zumbi queimando crédito foi detectado. O único Pod ativo no Beta no momento do snapshot era `3f7rweg3dorgn5` (produção saudável *Deus Não Lembra Mais*, alcançou `comfy_port_8188_authenticated` → `inspecting_ltx_pod` em ~77s).

---

## 2. Defeitos de segurança auditados e corrigidos/bloqueados em P00 (`Gate G1`)

| ID | Ref. | Gravidade | Descrição comprovada | Correção / Bloqueio aplicado em P00 | Regressão | Estado |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **SEC-P00-01** | `A04` | `SEV-P0` | `editorMcpSession.ts` spawnava `atlas-ai-studio-mcp.mjs` sem `--stdio` (encerrava com exit 0 sem responder); proxy `--stdio` em `cli.ts` não capturava erro de `JSON.parse`/broker. | Adicionado `'--stdio'` em `editorMcpSession.ts`; `try/catch` completo com envelopes JSON-RPC `-32700`/`-32603` em `cli.ts`. | `p00SecurityAndMcpGate.test.ts` (`T02`) + canário real `E3` | **Corrigido e comprovado (`E3`)** |
| **SEC-P00-02** | `A13` | `SEV-P0` | Denylist de `editorMcpSession.ts` listava 9 nomes inexistentes; `runpod_start`, `flow_generate_image`, `prepare_dependency`, `approve_concept_for_planning` ficavam expostas; tokens sem TTL e `FORBID_ALL_PAID_TOOLS=1` não bloqueava no Broker antes do schema check. | Allowlist positiva estrita (`allowedTools`) com nomes reais do catálogo de 65 tools; default-deny + rejeição de tools desconhecidas; TTL finito (`2h` padrão, HTTP 401 `Expired`); redação de `atk_*` no log de auditoria; bloqueio `FORBID_ALL_PAID_TOOLS=1` direto no Broker. | `p00SecurityAndMcpGate.test.ts` (`T01`/`T04`) + canário `E3` | **Corrigido e comprovado (`E3`)** |
| **SEC-P00-03** | `A12` | `SEV-P0` | `codex/transport.ts` passava `--sandbox danger-full-access`, `--dangerously-bypass-approvals-and-sandbox`, `{ ...process.env }` completo e `mcp_servers.<name>.env={...}` com `ATLAS_BROKER_TOKEN` em `argv`. | Removidos `danger-full-access` e bypass; padrão `--sandbox read-only` + `--ephemeral`; segredos MCP passados exclusivamente via `env_vars` + `env` sanitizado (`buildSanitizedAgentCliEnv`, validado empiricamente no `codex 0.166.0`); `cwd` escopado por projeto; `ClaudeService` e `AntigravityService` também sanitizam segredos de terceiros do `env`. | `p00SecurityAndMcpGate.test.ts` (`T03`) + sonda `codex mcp get` | **Corrigido e comprovado (`E2`)** |
| **SEC-P00-04** | `A16` | `SEV-P0` | `AntigravityService.ts` executava `agy mcp add --env ATLAS_BROKER_TOKEN=...`, vazando segredo em `argv` e mutando configuração global `~/.gemini/config/mcp_config.json`. Testado empiricamente que `agy 1.5.25 --settings` rejeita `mcpServers` (`unknown setting`). | Removida mutação global `agy mcp add`/`remove`; fail-closed `ANTIGRAVITY_SCOPED_MCP_UNSUPPORTED` se `mcpServers` for passado; `EditorAiDirectorService` reporta telemetria honesta `attached: false` ao usar Antigravity sem mentir no prompt. | `p00SecurityAndMcpGate.test.ts` (`T03`) + `AntigravityService.test.ts` | **Bloqueado fail-closed (`E2`)** |
| **SEC-P00-05** | `A14` | `SEV-P0` | `StockFootageEngineService` baixava URLs sem proteção SSRF/DNS rebinding/redirects/timeout/maxBytes, aceitava extensão arbitrária e copiava qualquer caminho em `personal_library`; MCP `stock_acquire_and_import`, `stock_get_provenance_ledger` e `import_external_asset` aceitavam caminhos arbitrários. | Criado `src/main/services/security/networkAndPathGuards.ts` (`validateSafeExternalDownloadUrl`, `safeDownloadBuffer`, `sanitizeMediaExtension`, `validateContainedPath`); aplicado em `StockFootageEngineService` e `CreativeRuntimeMcpExtension`. | `p00SecurityAndMcpGate.test.ts` (`T03`/`T04`) + `stockAndResearch.test.ts` + `stockMediaIntegrations.test.ts` | **Corrigido e comprovado (`E2`)** |
| **SEC-P00-06** | `A15` | `SEV-P0` | `MotionCompositionEngine` usava `--allow-file-access-from-files` + CSP `file:`, lia `audioFeaturesJsonPath` sem contenção e não tinha limites de resolução/duração/frames; `NeuralMediaWorkerService` derivava raízes autorizadas do `path.dirname()` do chamador; `validateSandboxPathAccess` não bloqueava UNC/device/ADS. | Servidor loopback efêmero `127.0.0.1` com token aleatório e rotas estritamente allowlisted em `MotionCompositionEngine` (ZERO `--allow-file-access-from-files`, ZERO `file:` CSP, limites `<=3840×2160`, `<=60fps`, `<=30s`, `<=1800 frames`, contenção em `audioFeaturesJsonPath`/fontes); removida auto-derivação de roots em `NeuralMediaWorkerService`; bloqueio de UNC/device/ADS/nomes reservados em `sandboxAndDeps.ts`. | `p00SecurityAndMcpGate.test.ts` (`T04`) + `MotionAndFfmpegEngine.test.ts` (Chromium real `E2`) + `CreativeSandboxAndDeps.test.ts` | **Corrigido e comprovado (`E2`)** |
| **OBS-TEMP-01** | `A16` | `SEV-P2` | Dois arquivos antigos `mcp-mx9jkxt9-12b935c8.json` (04/12, 617 B) e `mcp-mxapave7-a1b9317f.json` (05/12, 571 B) encontrados em `%TEMP%\atlas-editor-mcp-sessions\` (anteriores ao boot do Beta em 06/12 13:43; não lidos nem excluídos para cumprir regra de não tocar resíduos de terceiros sem autorização). | Exportada função `cleanupStaleEditorMcpConfigFiles()` e gravação com permissão `0o600` para novas sessões. Limpeza dos 2 arquivos antigos fica condicionada a confirmação do proprietário. | `p00SecurityAndMcpGate.test.ts` (`T01`) | **Mitigado; limpeza dos 2 arquivos legados pendente aval** |

---

## 3. Backlog das próximas etapas (`P01`–`P14`)

| ID | Requisito | Etapa-alvo | Descrição | Estado atual |
| :--- | :--- | :--- | :--- | :--- |
| **FEAT-IA-01** | `R01` | `P01` | Seletor único de IA por produção, persistência real, override explícito e canário real do CLI selecionado | `pendente_P01` |
| **FEAT-LIP-01** | `R05` | `P01`/`P03`/`P09` | Duração dos cortes LipSync configurável ou inteligente respeitando limites do workflow LTX-2.3 | `pendente_P01` |
| **FEAT-SHOW-01** | `R03` | `P04`/`P06` | Plateia obrigatória, mapa espacial e continuidade de palco para show ao vivo/DVD | `pendente_P04` |
| **FEAT-COV-01** | `R06`/`R07` | `P05`/`P08` | Mapa de cobertura e separação de B-roll editorial da barreira obrigatória de performance | `pendente_P05` |
| **FEAT-BG-01** | `R09` | `P08`/`P12` | Continuidade de jobs e sessões ao sair da tela do Editor (navegação, reabertura, reconciliação) | `pendente_P08` |
| **FEAT-EDIT-01** | `R02`/`R10` | `P11`/`P12` | Editor operado pelo agente via MCP (`G2`–`G7`), sem motor legado sobrescrevendo autoria | `pendente_P11` |
| **PERF-E2E-01** | `R08` | `P08`–`P14` | Medição e redução de caminho crítico/desperdícios de ponta a ponta com baselines justos | `baseline_P00_registrado` |
