# 01 — Estado Atual do Piloto (`pilot-2026-12-06`)

**Última atualização:** 2026-12-07 (UTC / BRT)  
**Etapa atual:** `P05 — Mapa Inteligente de Cobertura Cinematográfica`  
**Status da etapa atual:** `aguardando_revisao` *(Mapa Inteligente v1 gerado pelo Codex `gpt-6.2-sol`, disponibilizado no app real e SQLite `coverage_map_ready`, build `fresh: true`; Bíblia Visual, P06, Flow e RunPod NÃO iniciados)*  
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
- [ ] **P05** *(aguardando_decisao_artistica_e_aprovacao — commit `f4375e6` + dossiê `14fb63c`, build `fresh: true`)* — **`CONF-P05-QUOTA-01` corrigido**, **`BUG-P03-05` validado**, **Mapa Inteligente v1** validado operacionalmente ao vivo no aplicativo real (`08:22 BRT`, `0` nova chamada Codex, SQLite e `03_Direcao/coverage-map-ai.json` idênticos, `0` Bíblia/cenas/custos). **Revisão artística de 10 pontos concluída:** identificadas janelas de `46,20 s` (`137,60–183,80 s`, atravessando ataque do Refrão 2) e `23,96 s` (`78,28–102,24 s`, segunda metade do Refrão 1); apresentadas **3 opções localizadas** (**Opção A** manter `v1` `13` jobs; **Opção B [Recomendada]** `+1` unidade `PERF-08A` no ataque do Refrão 2 → `14` jobs, reduzindo ausência máxima para `25,34 s`; **Opção C** `+2` unidades → `15` jobs) sem cotas fixas nem regeneração automática; registrados achados honestos `GAP-P05-EXPORT-01` (P11/P12) e `GAP-P05-EDIT-SPLIT-01`. Ver [`etapas/P05.md`](./etapas/P05.md).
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

1. **Inspeção do Mapa Inteligente na interface real do Atlas Dev Piloto (build `f4375e6`, `fresh: true`):** abra **`Atlas Studio — DEV PILOTO`**, acesse `"Seu Filho Vai Voltar"` → **Direção Criativa** → **Mapa Inteligente de Cobertura Cinematográfica (P05)**. O mapa v1 já carrega instantaneamente do SQLite/`03_Direcao/coverage-map-ai.json` (`0` nova chamada Codex, `US$ 0,00`), com barra visual proporcional `00:00 → 04:43.96`, filtros, justificativas artísticas, comparativo Antes × Depois, contratos P06–P12 e botão **Ajustar** para edições incrementais sem reiniciar a produção.
2. **Para aprovar P05 e avançar para P06 (Bíblia Visual, inspeção visual real das pranchas oficiais e referências mínimas):** responder **`APROVO P05. EXECUTE P06.`** (ou `NÃO APROVO P05. Corrija: <descrição>`).

---

## 3. Histórico de aprovações

| Etapa | Data | Decisão | Revisão / Commit | Observação |
| :--- | :--- | :--- | :--- | :--- |
| P00 | 2026-12-06 | `aprovada` (prep, segurança e evidências locais) | `dd4c00e` + `750b45c` | Aprovada pelo proprietário (`APROVO P00. EXECUTE P01.`). |
| P01 | 2026-12-06 | `aprovada` (15/15 critérios pós-criação PASS) | `0581f0f..5952656` | Aprovada pelo proprietário (`APROVO P01. EXECUTE P02.`), mantendo `G1` Claude em `PARCIAL` e `R06` em `PARCIAL` até P05/P08. |
| P02 | 2026-12-06 | `aprovada` (validação operacional PASS `PID 16304`) | `00abc62`, `98a3ad8`, `9a5febb`, `5ee7fc3` | Aprovada pelo proprietário (`APROVO P02. EXECUTE P03.`), com cache hit duplo e 5 achados registrados para P03 e P05. |
| P03 | 2026-12-06 | `aprovada_tecnicamente` (validação operacional 10/10 `PID 9356`) | `58f2718`, `6bfd3be`, `828fd6f` | Aceite técnico `APROVO P03. EXECUTE P04.`; observação real de intervalos `6` e `24` (`LTX 3 s < 4 s`) registrada em `BUG-P03-05`; incertezas auditivas `REV-P03-01` mantidas abertas sem confirmações inventadas. |
| P04 | 2026-12-07 | `aprovada` (**Opção 1 — "A Cadeira à Mesa"** + fechamento operacional) | `c85b41b`, `88a5eb8`, `f4375e6` | Aprovação artística de `"A Cadeira à Mesa"`, cache hit comprovado ao vivo, `BUG-P04-10` corrigido (`approveConcept` supervisionado) e `BUG-P04-11` (`get_artist_references`) preservado para P06. |
| P05 | 2026-12-07 | `aguardando_revisao` (Mapa v1 Codex `gpt-6.2-sol`, `5/5` real + `39/39` regressão, build `fresh: true`) | `f4375e6` + dossiê P05 | `CONF-P05-QUOTA-01` corrigido, `BUG-P03-05` validado, `13` jobs ComfyUI + `22` reservas editoriais (`-60,4%` s geração / `-4.746` frames vs baseline 100% ComfyUI), UI editável e SQLite sincronizado; aguarda `APROVO P05. EXECUTE P06.`. |
