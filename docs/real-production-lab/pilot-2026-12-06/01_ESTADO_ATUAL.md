# 01 — Estado Atual do Piloto (`pilot-2026-12-06`)

**Última atualização:** 2026-12-07 (UTC / BRT)  
**Etapa atual:** `P05 — Mapa Inteligente de Cobertura Cinematográfica`  
**Status da etapa atual:** `pronta_para_conferencia_v2` *(Mapa Inteligente `v2` com Opção C aplicada pelo serviço nativo sem chamada ao Codex, `v1` original preservada recuperável, build `fresh: true`; Bíblia Visual, P06, Flow e RunPod NÃO iniciados)*  
**Última etapa aprovada pelo proprietário:** `P04` *(aprovação artística de **Opção 1 — "A Cadeira à Mesa"** + encerramento operacional P04 concluído com correção de `BUG-P04-10` e registro de `BUG-P04-11`)*  
**Comando EXATO para aprovar P05 e avançar para P06:** `APROVO P05. EXECUTE P06.`  
**Comando em caso de ajuste:** `NÃO APROVO P05. Corrija: <descrição>`

---

## 1. Checklist do proprietário (Seção 24 do Protocolo)

> Regra: o agente preenche resultado e evidência, mas somente o proprietário marca o aceite final da etapa.

- [x] **P00** *(aprovada — preparação, segurança e evidências locais)* — Versão isolada `codex/desenvolvimento-local` em `D:\Projetos\AtlasStudio-dev`; produções no Beta preservadas; riscos críticos P0 corrigidos com evidência `E1`/`E2`/`E3`; forense `INC-GPU-01` concluída. Ver [`etapas/P00.md`](./etapas/P00.md).
- [x] **P01** *(aprovada pelo proprietário — `APROVO P01. EXECUTE P02.` · 15/15 critérios pós-criação PASS)* — Produção real **`Seu Filho Vai Voltar`** (`projectId: 6f1b8af8-99a1-4232-8770-0601dd96bd5c`, `runId: b94c31c7-4644-45c9-9343-06e90cc27883`, `trackId: 35fdfc27-ab8a-4029-9caa-d52b96ce1727`) criada pela UI nativa do **`ATLAS STUDIO — DEV | PILOTO`** em **`draft` (`step_by_step`)**, com **Daniel de Jesus** (5 músicos, 27/27 mídias isoladas), **Codex `gpt-6.2-sol`** (`PASS E3 10/10` no canário MCP), Show ao vivo com plateia, LipSync Inteligente, LTX-2.3 HQ-A, Nano Banana Pro, B-rolls Editor IA e Modo 4. Ver [`etapas/P01.md`](./etapas/P01.md).
- [x] **P02** *(aprovada pelo proprietário — `APROVO P02. EXECUTE P03.` · validação operacional PASS no `PID 16304`)* — Análise acústica, alinhamento (`36/36` versos) e **interpretação musical real do Codex `gpt-6.2-sol`** (`23` seções, `7` incertezas, 5 camadas epistêmicas, artefato original `xhigh` preservado intacto) integrados nativamente no SQLite em `2,56 s` com cache hit duplo (`0 ms` Whisper / `0` nova chamada Codex, `US$ 0,00`). Ver [`etapas/P02.md`](./etapas/P02.md).
- [x] **P03** *(aceite técnico aprovado pelo proprietário — `APROVO P03. EXECUTE P04.` · validação operacional 10/10 PASS no `PID 9356`)* — `31` intervalos preliminares persistidos no SQLite em `2,64 s` (`14` canto, `3` fala, `8` transição, `6` instrumental com interlúdio `189,66–210,34 s`, `0` gaps/overlaps/contradições, `5` `requiresReview: true`, BPM honesto `~67 / 133,9 BPM · Style 72 BPM`). **Observação efetiva do proprietário:** intervalos `6` e `24` (`LTX 3 s < 4 s`) registrados em `BUG-P03-05`. **Incertezas auditivas não confirmadas:** mantidas abertas em `REV-P03-01` (zero confirmações inventadas). Ver [`etapas/P03.md`](./etapas/P03.md).
- [x] **P04** *(aprovada artisticamente pelo proprietário — **Opção 1: "A Cadeira à Mesa"** · encerramento operacional concluído com `evidence/p04-operational-validation.json`)* — Build `88a5eb8` confirmado ao vivo, cache hit `fde0151fb0963debff9b2f35` (`0` nova chamada externa para conceitos), `3` conceitos persistidos sem reescrita no SQLite, conceito `"A Cadeira à Mesa"` (`d837fdbb-ada4-48d6-8021-8c2e951d59d6`) selecionado; defeito `BUG-P04-10` (`approveConcept` disparava `runArtDirection` em `step_by_step`) capturado e corrigido em `f4375e6` (`0` Bíblias/cenas/custos persistidos); causa de `get_artist_references` (`BUG-P04-11`) documentada preservando validação visual real para P06. Ver [`etapas/P04.md`](./etapas/P04.md).
- [ ] **P05** *(v2 Opção C aplicada pelo serviço nativo — pronta para conferência final na interface e comando `APROVO P05. EXECUTE P06.`)* — **`CONF-P05-QUOTA-01` corrigido**, **`BUG-P03-05` validado**, **Mapa `v1` (Codex `gpt-6.2-sol`) preservado recuperável** (`03_Direcao/coverage-map-v1.json` + `versionHistory[0]`) e **Mapa `v2` (intervenção artística explícita do proprietário — Opção C)** aplicado via `AiStudioProductionOrchestrator.updateCoverageMap()` sem manipulação direta do SQLite nem nova chamada ao Codex: **`11` canto + `3` fala + `1` instrumental condicional = `15` jobs ComfyUI / `15` imagens iniciais / `145 s` brutos / `3.495` frames (`-51,6%` jobs e `-55,5%` s vs legado)** + **`22` reservas editoriais obrigatórias + `1` flexível (`23`)** em **`40` faixas** (`0,00–283,96 s`, `0,00 s` lacuna, `0,00 s` conflito). `GAP-P05-EXPORT-01` (obrigatório P11/P12) e `GAP-P05-EDIT-SPLIT-01` preservados no backlog. Ver [`etapas/P05.md`](./etapas/P05.md).
- [ ] **P06** *(nao_iniciada)* — Identidade do artista, roupa, banda, cenário e plateia estão coerentes (incluindo inspeção visual real das pranchas oficiais `CharacterSheet`/`BandSheet`).
- [ ] **P07** *(nao_iniciada)* — Storyboard de performance e prompts têm qualidade e variedade; sem gerações editoriais desnecessárias.
- [ ] **P08** *(nao_iniciada)* — Imagens essenciais prontas; B-roll não segura a performance; velocidade e QC verificados.
- [ ] **P09** *(nao_iniciada)* — Cortes preparados corretamente; a causa da GPU parada foi investigada; teste de concorrência local passou.
- [ ] **P10** *(nao_iniciada)* — Performances prontas; duas GPUs efetivamente trabalharam em projetos independentes, ou teste real ficou explicitamente pendente.
- [ ] **P11** *(nao_iniciada)* — A IA conseguiu abrir, modificar e revisar uma timeline real; o Atlas não desfez suas escolhas.
- [ ] **P12** *(nao_iniciada)* — A IA realmente editou, escolheu e criou B-rolls; posso sair do Editor e voltar sem perder trabalho.
- [ ] **P13** *(nao_iniciada)* — Assisti ao resultado, vi as correções e aprovo a versão escolhida.
- [ ] **P14** *(nao_iniciada)* — Tenho vídeo final, timeline editável, métricas, custos e lista de pendências; atualização do Beta é decisão separada.

---

## 2. Próxima ação (Gate de Revisão e Aprovação do Mapa de Cobertura — P05)

1. **Conferência do Mapa Inteligente `v2` (Opção C) na interface real do Atlas Dev Piloto:** abra **`Atlas Studio — DEV PILOTO`**, acesse `"Seu Filho Vai Voltar"` → **Direção Criativa** → **Mapa Inteligente de Cobertura Cinematográfica (P05)**. O mapa **`v2`** já carrega nativamente do SQLite (`15` jobs = `11` canto · `3` fala · `1` instr., `145 s`, `3.495` frames, `22+1` reservas, `40` faixas, selo de intervenção artística do proprietário em `PERF-05B`, `PERF-08A`, `ED-07`, `ED-07B` e `ED-14`, com `v1` original do Codex recuperável).
2. **Para encerrar P05 e autorizar P06 (Bíblia Visual, inspeção visual real das pranchas oficiais e referências mínimas):** responder **`APROVO P05. EXECUTE P06.`** (ou `NÃO APROVO P05. Corrija: <descrição>`).

---

## 3. Histórico de aprovações

| Etapa | Data | Decisão | Revisão / Commit | Observação |
| :--- | :--- | :--- | :--- | :--- |
| P00 | 2026-12-06 | `aprovada` (prep, segurança e evidências locais) | `dd4c00e` + `750b45c` | Aprovada pelo proprietário (`APROVO P00. EXECUTE P01.`). |
| P01 | 2026-12-06 | `aprovada` (15/15 critérios pós-criação PASS) | `0581f0f..5952656` | Aprovada pelo proprietário (`APROVO P01. EXECUTE P02.`), mantendo `G1` Claude em `PARCIAL` e `R06` em `PARCIAL` até P05/P08. |
| P02 | 2026-12-06 | `aprovada` (validação operacional PASS `PID 16304`) | `00abc62`, `98a3ad8`, `9a5febb`, `5ee7fc3` | Aprovada pelo proprietário (`APROVO P02. EXECUTE P03.`), com cache hit duplo e 5 achados registrados para P03 e P05. |
| P03 | 2026-12-06 | `aprovada_tecnicamente` (validação operacional 10/10 `PID 9356`) | `58f2718`, `6bfd3be`, `828fd6f` | Aceite técnico `APROVO P03. EXECUTE P04.`; observação real de intervalos `6` e `24` (`LTX 3 s < 4 s`) registrada em `BUG-P03-05`; incertezas auditivas `REV-P03-01` mantidas abertas sem confirmações inventadas. |
| P04 | 2026-12-07 | `aprovada` (**Opção 1 — "A Cadeira à Mesa"** + fechamento operacional) | `c85b41b`, `88a5eb8`, `f4375e6` | Aprovação artística de `"A Cadeira à Mesa"`, cache hit comprovado ao vivo, `BUG-P04-10` corrigido (`approveConcept` supervisionado) e `BUG-P04-11` (`get_artist_references`) preservado para P06. |
| P05 | 2026-12-07 | `pronta_para_conferencia_v2` (Opção C aplicada via serviço nativo `v1 → v2`; `0` nova chamada Codex) | `f4375e6` + `v2` Opção C | `CONF-P05-QUOTA-01` corrigido, `BUG-P03-05` validado, `PERF-05B` (`92,20–98,96 s`) e `PERF-08A` (`162,94–169,20 s`) adicionadas por intervenção explícita do proprietário → **`15` jobs ComfyUI / `145 s` / `3.495` frames / `22+1` reservas / `40` faixas** (`v1` original Codex preservada recuperável); aguarda conferência e `APROVO P05. EXECUTE P06.`. |
