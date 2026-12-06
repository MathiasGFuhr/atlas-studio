# 05 — Métricas, Baselines Reais e Contabilidade de Custos

## 1. Contabilidade de custos do piloto `pilot-2026-12-06`

| Categoria | Gasto confirmado | Estimativa em voo | Reserva ativa | Desconhecido / pendente reconciliação | Limite autorizado |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Google Flow (créditos)** | `0` | `0` | `0` | `0` | `não definido (preencher antes de P08)` |
| **RunPod GPU (USD)** | `US$ 0,00` | `US$ 0,00` | `US$ 0,00` | `US$ 0,00` | `não definido (preencher antes de P10)` |
| **Stock pago (USD)** | `US$ 0,00` | `US$ 0,00` | `US$ 0,00` | `US$ 0,00` | `US$ 0,00 (apenas fontes gratuitas licenciadas)` |
| **Anthropic / API paga externa (USD)** | `US$ 0,00` | `US$ 0,00` | `US$ 0,00` | `US$ 0,00` | `US$ 0,00 (somente CLI autenticado autorizado)` |
| **IA CLI autenticada (Claude Pro)** | `0 turnos faturados (1 tentativa canário recusada por cota semanal)` | `0` | `0` | `0` | `canário sintético mínimo autorizado em P01` |
| **IA CLI autenticada (Codex / ChatGPT)** | `2 execuções canário sintético mínimo em assinatura existente (US$ 0,00 API paga; 10/10 PASS na execução validada com auditoria filtrada)` | `0` | `0` | `0` | `canário sintético mínimo autorizado em P01 complementação` |

> **Confirmado em P00 e P01 (incluindo complementação):** zero chamadas a APIs pagas (`ANTHROPIC_API_KEY` e `OPENAI_API_KEY` removidos), zero créditos Google Flow consumidos, zero Pods RunPod iniciados, zero Stock pago e zero dados reais de música enviados a terceiros. O canário autorizado do **Codex CLI** (`codex 0.166.0`, assinatura ChatGPT, `gpt-6.2-sol`, `--ignore-user-config`, `--sandbox read-only`) executou em **`12,08 s`** com **10/10 critérios aprovados (`E3`)**. O canário **Claude Pro CLI** (`claude 2.1.335`) segue aguardando reset semanal às `02:00 (America/Sao_Paulo)`.

---

## 2. Baselines reais do ambiente coletados em P00 (`2026-12-06 14:45–14:52 BRT`)

### 2.1 Hardware & SO do host
- **SO:** Windows 11 Pro (`10.0.26200`)
- **CPU:** Intel Core i5-7500 (4 núcleos / 4 threads)
- **RAM:** 15,96 GB total (6,45 GB livres no momento do inventário com Beta + FlowPilot rodando)
- **Disco:** `C:` 87,68 GB livres · `D:` 201,26 GB livres
- **Ferramentas:** `node v24.19.0`, `npm 11.17.0`, `git 2.55.0.windows.5`, `python 3.12.10`, `claude 2.1.335` (Pro logado), `codex 0.166.0`, `agy 1.5.25`

### 2.2 Baseline operacional FlowPilot `0.1.5` (`http://127.0.0.1:47820/health`, somente leitura)
- **PID ativo:** `3388` (iniciado `2026-12-06 13:43:24 BRT`), `healthy: true`, `hookVersion: "6.8.0"`, `selector-v6`, `17/17` regras
- **Concorrência:** `maxConcurrency: 3`
- **Amostra acumulada na sessão:** `jobsRun: 58`, `completedJobs: 52`, `failedJobs: 5`
- **Latência pré-submissão (`preSubmitTotalMs`):** `p50 = 7,46s`
- **Otimizações ativas observadas:** `referencesReusedTotal: 93`, `gridSettlesSkipped: 35`

### 2.3 Baseline operacional RunPod / ComfyUI (histórico recente no Beta, somente leitura)
- **Pod A *Rio de Graça* (`hy9t69wzlewvex`, 05/12, `RTX PRO 4500 Blackwell` @ US\$ 0,72/h, `EU-RO-1`, vol `c05obl06ss`):** `provisioning_sec = 102,9s`, `download_sec = 0`, `19/20` cenas concluídas (`estimated_usd = US$ 0,6072`).
- **Pod *Deus Não Lembra Mais* (`09skhipgnke9mv`, 06/12):** `14/22` cenas aprovadas, `stopVerified: true`, `US$ 0,6308`.
- **Pod *Deus Não Lembra Mais* (`3f7rweg3dorgn5`, 06/12, em andamento no snapshot `17:50 UTC`):** `RTX PRO 4500 Blackwell` @ US\$ 0,72/h, `EU-RO-1`, atingiu `comfy_port_8188_authenticated` → `inspecting_ltx_pod` em ~77s.

### 2.4 Estado das produções existentes no Beta Unificado (`atlas-studio.db v75`, snapshot somente leitura `17:50 UTC`)
- **3 ativas (intocadas):**
  1. *Deus Não Lembra Mais* (`runId: 16fe37f4-3bec-409f-a396-6f02c7902a37`, `videos_generation`, `37/37` imagens = 22 `vocal_lipsync` + 15 `broll`, Pod `3f7rweg3dorgn5` saudável + Flow B-roll `B12` concluído / `B13` em fila)
  2. *O Céu Já Cantava* (`runId: 8c326e1a-ec91-4c2a-95d2-d53d00a5bf8d`, `images_generation`, `24/36` imagens = 22 vocal + 14 broll)
  3. *Rio de Graça* (`runId: 175c6295-22be-4530-a5ba-bab3e1b96234`, gerando referência `ref-plano-geral-palco`)
- **1 pausada pelo usuário:** *Rio de Graça* (`1667a7fa-36b9-4c82-a205-235fff2f02ed`, `41/41` imagens, `18/21` comfy, `16/20` flow)
- **6 concluídas/finalizadas manualmente:** *Aqui Estou, Senhor* (`0e5086ff`), *O Primeiro Choro do Rei* (`d35c4f03`), *Belém foi só o começo* (`78467090`), *Festa no Céu* (`b2b1e057`), *A Morte Perdeu o Trono* (`3a60c4f7`), *O Muro Caiu* (`5cfeef8a`).
- **Pendências históricas de reconciliação no ledger do Beta (somente observadas, não alteradas):** 12 entradas `uncertain_needs_reconciliation` em produções anteriores (`16fe37f4`, `1667a7fa`, `b2b1e057`, `78467090`) e 1 reserva legada `70103e23` de 04/12 (*O Muro Caiu*, US\$ 0,25).

### 2.5 Tempos medidos em P00 (Dev `D:\Projetos\AtlasStudio-dev`)
- Build bundle MCP standalone (`scripts/build-ai-studio-mcp.mjs`): `1,0s`–`1,6s`
- Canário real MCP Stdio → Broker IPC (`p00-mcp-transport-canary`): `3,94s`
- Renderização real Chromium headless loopback WebM VP9 alpha (`MotionAndFfmpegEngine.test.ts`): `11,10s`
- Suíte de segurança P00 + 8 suítes afetadas (59 testes, `--maxWorkers=1`): `63,07s`

### 2.6 Tempos e métricas medidas em P01 (Dev `D:\Projetos\AtlasStudio-dev`, commits `0581f0f` + `ef2a11b`)
- `npm.cmd run typecheck` (`node`, `web`, `extension`): **0 erros**
- `npx.cmd eslint` (29 arquivos P01 + complementação): **0 erros** (`16` warnings pré-existentes)
- `impeccable.cmd detect --changed`: **0 anti-patterns**
- Testes focados P01 (`p01ProductionDirectorAndCuts.test.ts`, 7 testes): `0,94s` (**7/7 aprovados**)
- Bateria completa P01 + regressão (12 suítes, `--maxWorkers=1`): **77/77 testes aprovados (12/12 suítes)**
- Build completo (`build-ai-studio-mcp.mjs` + `npm.cmd run build` + `check-build-freshness.mjs`): **`fresh: true`**
- Smoke isolado Electron (`boot-check.mjs`, porta `19492`, perfil descartável): **`usableMs = 5.561 ms`**, **`errors = []`**
- Canário real **Codex CLI + MCP** (`p01CodexMcpCanary.test.ts`, `codex 0.166.0`, `gpt-6.2-sol`, esforço `low`): **`12,08 s`**, **10/10 critérios PASS (`E3`)**, `discover_tools` (`81 ms`) + `list_artists` (`9 ms`), `0` segredos vazados, `0` resíduos temp
- Canário real **Claude Pro CLI + MCP** (`p01ClaudeMcpCanary.test.ts`, `claude 2.1.335`, `--model opus --effort low`): falha externa por cota semanal devolvida em **`6,64 s`**, `0` fallback, `0` resíduos temp
- Inspeção visual UI (Vite web-preview + Chromium headless `1440×940`, 5 telas): **`consoleErrors = []`**
- Validação pós-criação da produção real `"Seu Filho Vai Voltar"` (`runId: b94c31c7-4644-45c9-9343-06e90cc27883`, `2026-12-06 18:50:16 BRT`): **15/15 critérios PASS** (`evidence/p01-real-production-validation.json`), `PRAGMA integrity_check = ok`, `0` violações FK, `0` créditos Flow, `US$ 0,00` RunPod/API/Stock, `0` dados reais enviados externamente.
