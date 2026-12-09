# 05 — Métricas, Programa de Desempenho (§21) e Contabilidade Final de Custos (`P00`–`P14`)

**Última atualização:** 2026-12-09 (P14 — Consolidação Final de Ponta a Ponta · `Seu Filho Vai Voltar`)

---

## 1. Contabilidade Consolidada de Custos do Piloto (`P00`–`P14`)

> Fonte autoritativa verificada no SQLite piloto (`atlas-studio.db v75`, `PRAGMA integrity_check = ok`, `0` erros FK, `110` linhas em `ai_studio_cost_ledger`) cruzada com recibos FlowPilot (`%LOCALAPPDATA%\FlowPilot\jobs`) e auditoria RunPod (`GET /v2/pods` + `p10-performances-and-2gpu-proof.json`).

| Categoria | Gasto real confirmado (`P00`–`P14`) | Em voo | Reserva ativa | Desconhecido / pendente reconciliação | Limite autorizado pelo proprietário | Situação |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Google Flow (créditos)** | **`0` créditos** (`84` imagens `committed` + `2` vídeos B-roll I2V `committed` + `3` `released` = `89` entradas Flow no SQLite, todas `actual_credits = 0`; modelos `Nano Banana Pro` / `Nano Banana 2.1` / `Veo 3.1 - Lite [Lower Priority]` com `maxCredits: 0`) | `0` | `0` | **`0`** | `0` créditos (modalidade gratuita estrita; variações externas da conta compartilhada separadas na telemetria) | **DENTRO DO LIMITE (`0 cr`)** |
| **RunPod GPU (USD)** | **`US\$ 1,8354`** uptime real de 3 Pods (`Projeto A`: Pod `h2mjl5cd9ps408` `US\$ 1,1224` + Pod `vphrisvtg7b0zg` `US\$ 0,4075` = **`US\$ 1,5299`** · `Canário B`: Pod `lxia1kfu6vkhul` **`US\$ 0,3055`**) · Ledger SQLite: `US\$ 1,8288` em `21` linhas `committed` · **`0` Pods temporários abertos** | `US\$ 0,00` | `US\$ 0,00` | **`US\$ 0,00`** | `US\$ 2,50` Projeto A + `US\$ 0,50` Canário B = **`US\$ 3,00` combinados** (`≤ US\$ 1,11/h` por Pod) | **DENTRO DO LIMITE (`61,2%` do teto)** |
| **Stock comercial (USD)** | **`US\$ 0,00`** (`10/10` vídeos Pexels em uso final verificados por SHA-256 no `STOCK_PROVENANCE_LEDGER.json`, licença comercial gratuita) | `US\$ 0,00` | `US\$ 0,00` | `US\$ 0,00` | `US\$ 0,00` (apenas fontes gratuitas licenciadas) | **DENTRO DO LIMITE** |
| **APIs pagas diretas (USD)** | **`US\$ 0,00`** (`OPENAI_API_KEY` e `ANTHROPIC_API_KEY` removidos; somente CLIs autenticados em assinatura existente) | `US\$ 0,00` | `US\$ 0,00` | `US\$ 0,00` | `US\$ 0,00` | **DENTRO DO LIMITE** |
| **IA CLI — Codex (`gpt-6.2-sol`)** | Assinatura ChatGPT existente (`US\$ 0,00` API): P01 canário (`1`), P02 análise (`1`), P04 conceitos (`2` turnos), P05 mapa (`1`), P06 visão+bíblia+QC (`12+`), P07 storyboard (`1`), P08 QC paralelo (`~71`), P11 canário (`2` turnos), P12 editor (`3` turnos / `92` calls MCP), P13 revisão (`2` turnos / `101` calls MCP) | `0` | `0` | `0` | Autorizado explicitamente em cada etapa | **OK** |
| **IA CLI — Claude (`claude 2.1.335`)** | Assinatura Claude Pro: P01 canário (recusado por cota semanal em `6,64 s`), P11 handshake MCP (`241 ms`), P13 comparação controlada `60 s` `T57` (`16` turnos, `US\$ 0,653` reportados pela CLI em `claude-opus-5-5`, sem cobrança de API paga separada) | `0` | `0` | `0` | Autorizado explicitamente em P01, P11 e P13 (`T57`) | **OK** |

---

## 2. Ambiente, Hardware e Condições de Medição (§21)

- **Host:** Windows 11 Pro (`10.0.26200`) · Intel Core i5-7500 (`4` núcleos / `4` threads) · `15,96 GB` RAM · SSD `C:` (`78,3 GB` livres em P14) e `D:` (`191,5 GB` livres em P14).
- **Runtime local:** `node v24.19.0`, `npm 11.17.0`, `git 2.55.0.windows.5`, `python 3.12.10` (`faster_whisper` CPU `int8`), Electron + Chromium Headless, FFmpeg static, FlowPilot `0.1.5` (hook `6.8.2`, `selector-v6`, `18/18` regras, `1` raia padrão).
- **Produção medida:** **`Seu Filho Vai Voltar`** (*Daniel de Jesus*, show ao vivo com 5 músicos em teatro fechado, **`283,96 s` = `4m43,96s`**, Master WAV `48 kHz` estéreo, `1920×1080` `24 fps` `16:9` final).
- **GPUs RunPod (P10):** `NVIDIA RTX 6000 Ada Generation` (`48 GB` VRAM, `US\$ 1,09/h`, `US-KS-2` e `US-WA-1`) para Projeto A + `NVIDIA L40S` (`48 GB` VRAM, `US\$ 1,09/h`, `EUR-IS-2`) para Canário B simultâneo.

---

## 3. Linha do Tempo Operacional de Ponta a Ponta (§21 — Tempo Operacional vs. Pausas Humanas)

> **Regra §21:** Tempos operacionais de execução são contabilizados separadamente das janelas de espera por revisão/aceite humano nos 15 gates (`P00`–`P14`) e das intervenções de engenharia/depuração do protocolo de auditoria. **Tempos paralelos não são somados como tempo corrido total.**

| Etapa | Janela de calendário | Tempo operacional efetivo medido (sem espera humana) | Estado de cache / concorrência | Artefatos / entregas da etapa | Gasto externo na etapa |
| :--- | :--- | :--- | :--- | :--- | :---: |
| **P00** | 2026-12-06 | `~1m20s` (MCP canary `3,94 s` + Chromium `11,10 s` + suíte P00 `63,07 s`) | Frio | Hardening P0, isolamento Dev, forense `INC-GPU-01` | `0` cr / `US\$ 0,00` |
| **P01** | 2026-12-06 | `~25 s` (canário Codex `12,08 s`, Claude cota `6,64 s`, smoke `5,56 s`) | Frio | Criação de `Seu Filho Vai Voltar` em `draft` (`27/27` mídias Daniel) | `0` cr / `US\$ 0,00` |
| **P02** | 2026-12-06 | **`5m45s` frio** (`84,6 s` Whisper+acústico + `260,3 s` Codex `xhigh`) · **`2,56 s` warm** (`29×` mais rápido) | Frio → Warm duplo | `36/36` versos alinhados (`100%`) + `23` seções + interpretação Codex | `0` cr / `US\$ 0,00` |
| **P03** | 2026-12-06 | **`2,64 s`** (reuso 100% cache P02, `0 ms` Whisper, `0` Codex) | Warm | `31` intervalos preliminares (`0` gaps/overlaps), 11 classes, teto `≤ 24 s` | `0` cr / `US\$ 0,00` |
| **P04** | 2026-12-07 | **`6m51s` frio** (`411,0 s`, 2 turnos Codex) · **`78 ms` warm** | Frio → Warm | 3 conceitos autorais (`"A Cadeira à Mesa"` aprovado) | `0` cr / `US\$ 0,00` |
| **P05** | 2026-12-07 | **`7m39s` frio** (`459,1 s`, 1 turno Codex) · **`11 ms` warm** · **`187 ms` v2** | Frio → Warm | Mapa `v2` (`15` jobs ComfyUI / `145 s` / `3.495 f` + `23` reservas) | `0` cr / `US\$ 0,00` |
| **P06** | 2026-12-07 | **`6m53s` Codex** (`39,7 s` prova cega + `373,6 s` Bíblia multimodal `7` pranchas) + **`~16m` Flow/QC** (`13` imagens `v1..v4` + `daniel-angles_v1`) | `1` raia Flow + QC Codex | `5/5` refs indispensáveis aprovadas e travadas · Bíblia `v2` · Hook `6.8.2` | **`0` cr** / `US\$ 0,00` |
| **P07** | 2026-12-07 | **`5m35s`** (`334,55 s`, 1 turno Codex) | Frio | `15/15` takes de performance (`0` B-rolls iniciais), Editor Progressivo criado | `0` cr / `US\$ 0,00` |
| **P08** | 2026-12-07/08 | **`~68m49s` bruto** (`71` submissões diagnósticas × média `58,16 s`; **`p50 = 56,43 s` / `p95 = 71,45 s`**; previsão limpa pós-fixes `BUG-P08-01..19` para 15 frames: **`~14–18 min`**) | `1` raia Flow + QC Codex em paralelo (`~0 s` de parede líquido) | `15/15` frames `1376×768` aprovados (`91–94/100`), `barrier.satisfied = true` | **`0` cr** / `US\$ 0,00` |
| **P09** | 2026-12-09 | **`< 15 s`** preparo WAV + validação PCM (`15/15` WAVs 48 kHz + `96/96` testes locais) | Local | `15/15` WAVs validados amostra-a-amostra, `BUG-P09-01..08` fechados | `0` cr / `US\$ 0,00` |
| **P10** | 2026-12-09 | **Passe 1 (A+B sobrepostos):** **`61m47s` makespan** (Pod A `3.707 s` sobreposto a Pod B `1.009 s` por `16m37s`) + **Passe 2 cirúrgico `v2` (`5` takes):** **`23m08s`** (`1.388 s`) → **`84m55s`** GPU Projeto A | 2 GPUs simultâneas (Passe 1) + `maxConcurrency: 2` (Passe 2) | `15/15` MP4s `1600×896 24 fps` (`V02/V09/V11/V12/V13` em `v2`, `0/5` jump-cuts) + `1/1` Canário B | **`US\$ 1,8354`** (`0` cr) |
| **P11** | 2026-12-09 | **`~4m`** (montagem inicial `rev 58` + canário Codex 2 turnos + handshake Claude `241 ms`) | Local + MCP | Timeline inicial fiel (`15` MP4s + `19` placeholders), `G1–G4` fechados | `0` cr / `US\$ 0,00` |
| **P12** | 2026-12-09 | **`10m59s`** (`647 s` efetivos em 3 turnos Codex: `174 s + 271 s + 202 s`; `92` calls MCP) | Supervisor `R09` Main + Chromium Headless | `18/19` reservas cobertas (`11` Pexels) + Code Lab `v1/v2` WebM VP9 alpha + `ED-22` `T49` | `0` cr / `US\$ 0,00` |
| **P13** | 2026-12-09 | **`13m09s` revisão Codex** (`602 s + 187 s`, `101` calls MCP) + **`~5m` Flow I2V `ED-22`** + **`~6m` prévia 720p** *(benchmark opcional `T57` Claude: `233 s`)* | `1` raia Flow + MCP | `ED22_A/B` (`0` cr), `rev 87→91` (`0` placeholders, `0` pretos, `0` freezes), `T57` | **`0` cr** / `US\$ 0,00` |
| **P14** | 2026-12-09 | **`17m23s` export `1080p` `maxQuality`** (`1.043 s`, `6.815` frames H.264 `10,98 Mb/s` + AAC `194 kb/s` + marca d'água RGBA Chromium `< 4 s` + decode integral `~18 s`) | Local CPU i5-7500 (`4` cores) | `Seu_Filho_Vai_Voltar_FINAL_rev92_1080p_v1.mp4` (`378,46 MB`, `0` erros) + `T60` + `G9` plano | **`0` cr** / **`US\$ 0,00`** |

---

## 4. Indicadores Obrigatórios do Programa de Desempenho (§21)

### 4.1 Caminho Crítico e Gargalos Medidos
1. **RunPod LTX-2.3 HQ-A (`1600×896`, `145 s` / `3.495` frames):** **`84m55s`** combinados (`61m47s` Passe 1 + `23m08s` Passe 2) — maior bloco individual do caminho crítico (~40% do tempo operacional total). A redução de `31 → 15` jobs na P05 (`-55,5%` frames) evitou ~`75 min` extras de GPU e ~`US\$ 1,35` adicionais.
2. **FlowPilot `6.8.2` em `1` raia (`P06` + `P08`):** **`~85m`** no piloto com `84` imagens (`p50 = 56,43 s`), sendo a maior parte causada por retentativas diagnósticas anteriores às correções `BUG-P08-01..19` e `BUG-FLOW-MULTIREF-ATTACH-01`. Em regime limpo pós-P08, `5` refs + `15` frames consomem **`~19–24 min`** em `1` raia (`0` créditos).
3. **Sessões de IA Codex (`P02` + `P04` + `P05` + `P06` + `P07` + `P12` + `P13`):** **`~56m`** acumulados frios (`P02` `4m20s`, `P04` `6m51s`, `P05` `7m39s`, `P06` `6m53s`, `P07` `5m35s`, `P12` `10m59s`, `P13` `13m09s`). Com caches versionados, reaberturas e recargas caem de `~25m` para **`< 3 s`**.
4. **Exportação Final `1080p` `maxQuality` CPU (`i5-7500`, 4 threads):** **`17m23s` (`1.043 s`)** para `4m43,96s` (`0,27×` tempo real) com `83` clipes, `36` legendas `drawtext`, WebM VP9 alpha de abertura, `tpad` anti-flash (`BUG-P13-03`) e marca d'água RGBA.

### 4.2 Throughput Aprovado, Fração de Desperdício e Idle Faturável (§21)

| Indicador (§21) | Valor medido no piloto | Definição explícita e observação honesta |
| :--- | :--- | :--- |
| **Throughput aprovado — Imagens P08 (`n=71` FlowPilot `6.8.2`)** | **`0,22` aprovadas/min** no piloto diagnóstico (`15 / 68,8 min`) · **`~0,9–1,0` img/min** em regime limpo (`p50 = 56,43 s`) | As 56 retentativas extras em P08 expuseram os 19 bugs estruturais `BUG-P08-01..19` (hoje corrigidos), sem gastar créditos (`0` cr). |
| **Throughput aprovado — Performances RunPod (`P10` Projeto A)** | **`0,24` takes/min** no Passe 1 (`15 / 61,8 min`) · **`0,22` takes/min** no Passe 2 (`5 / 23,1 min`) · **`2,44` s de vídeo renderizado/min de GPU** | Inclui startup + download de pesos LTX-2.3 HQ-A em disco temporário + render `1600×896 24 fps` + download MP4. |
| **Fração de desperdício — Imagens (`P06`+`P08`)** | **`64 / 84 = 76,2%` bruto no piloto de depuração** *(excluindo versões artísticas intencionais `v1..v4` de palco: `~71%` motivadas por bugs já corrigidos em `BUG-FLOW-MULTIREF-ATTACH-01` e `BUG-P08-01..19`; custo financeiro do desperdício = **`0` créditos**)* | Registrado com transparência total; esperado cair abaixo de `15–20%` em novas produções já rodando sobre o build pós-P14. |
| **Fração de desperdício — Vídeos RunPod (`P10` Projeto A)** | **`4 / 20 = 20,0%` por defeito técnico (`BUG-P10-WIDE-PROMPT-01` em `V02/V11/V12/V13`)** + `1 / 20 = 5,0%` escolha artística opcional (`V09 v2`) = `5` takes `v1` substituídos (`v1` preservados em disco) | `BUG-P10-WIDE-PROMPT-01` já corrigido em `ltxPerformancePromptEngine.ts` (`0/5` jump-cuts no Passe 2). |
| **Idle faturável RunPod (`P10` — definição explícita §21)** | **Startup/download pesos (espera necessária, não erro):** `~6–8 min/Pod` · **Idle faturável ocioso pós-último job até término:** **`< 12 s` por Pod (`< 0,5%` do uptime)** · **Idle por erro/Pod órfão:** **`0 s` (`US\$ 0,00`)** | Todos os 3 Pods temporários foram encerrados imediatamente após o último download (`stopVerified: true`, `0` Pods órfãos). |
| **Cobertura editorial final (`Seu Filho Vai Voltar`)** | **`283,96 s` (`100,0%`)** = `117,02 s` performance (`15` MP4s LTX-2.3) + `166,94 s` reservas `ED-01..ED-22` resolvidas (`10` vídeos Pexels + `2` B-rolls Flow I2V gratuitos + `1` abertura Code Lab WebM VP9 alpha) + `1` marca d'água artista RGBA | **`0,00 s` lacuna**, **`0` placeholders**, **`0` pretos**, **`0` freezes**, **`0` erros de decodificação** em `6.815` frames `1080p`. |
| **Intervenção humana (prevista vs. recuperação)** | **Decisões artísticas/gates previstos:** `15` aprovações P00–P14 (incl. Opção 1 P04, Opção C P05, Palco V1 P06, `I01 v4` + relaxamento QC P08, seleção 5 `v2` P10, escolha Flow grátis `ED-22` P13, marca d'água P14). **Recuperações manuais de infraestrutura:** `0` intervenções manuais em RunPod/FlowPilot após correções; `1` reconciliação assistida (`ED22_B`) que gerou o guardião `BUG-P13-02`. | Todas as paradas respeitaram o protocolo de gates humanos sem disparo silencioso. |

---

## 5. Baselines Históricos Preservados (`P00`–`P06`)

> Os detalhamentos granulares de P00–P06 permanecem preservados nos respectivos relatórios [`etapas/P00.md`](./etapas/P00.md) a [`etapas/P06.md`](./etapas/P06.md) e nos JSONs canônicos em `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\evidence\`:
> - `p02-baseline-measurement.json` (`84.597 ms` frio → `2.561 ms` warm `PID 16304`), `p03-operational-validation.json` (`2.640 ms` `PID 9356`), `p04-codex-creative-concepts.json` (`411 s` frio → `78 ms` warm), `p05-codex-coverage-map.json` (`459 s` frio → `11 ms` warm), `p06-codex-visual-bible.json` (`373,6 s` frio → `151 ms` warm), `p07-codex-storyboard-execution.json` (`334,55 s`), `p08-scene-frames-execution.json` (`n=71`, `p50=56,43 s`, `p95=71,45 s`), `p10-performances-and-2gpu-proof.json` (`US\$ 1,8354`), `p12-real-editor-report.json` (`92` calls MCP, `647 s`), `p13-review-session-report.json` (`101` calls MCP, `789 s`), `p13-direct-comparison-report.json` (`T57` `233 s`) e `p14-final-export-and-audit.json` (`1.043 s`, `378,46 MB`, `0` erros decode).
