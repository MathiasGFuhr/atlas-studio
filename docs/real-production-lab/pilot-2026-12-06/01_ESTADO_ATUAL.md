# 01 — Estado Atual do Piloto (`pilot-2026-12-06`)

**Última atualização:** 2026-12-06 (BRT)  
**Etapa atual:** `P01 — Criação da produção, escolha real da IA, modelos, cortes LipSync e canário Claude + MCP`  
**Status da etapa atual:** `aguardando_revisao`  
**Última etapa aprovada pelo proprietário:** `P00` (preparação, correções de segurança e evidências locais; `G1` e `T02` mantidos parciais até conclusão dos 10 critérios do canário externo)  
**Comando EXATO para aprovar e avançar:** `APROVO P01. EXECUTE P02`  
**Comando em caso de ajuste:** `NÃO APROVO P01. Corrija: <descrição>`

---

## 1. Checklist do proprietário (Seção 24 do Protocolo)

> Regra: o agente preenche resultado e evidência, mas somente o proprietário marca o aceite final da etapa.

- [x] **P00** *(aprovada — preparação, segurança e evidências locais; `G1`/`T02` parciais)* — Versão isolada `codex/desenvolvimento-local` em `D:\Projetos\AtlasStudio-dev`; produções no Beta preservadas; riscos críticos P0 corrigidos com evidência `E1`/`E2`/`E3`; forense `INC-GPU-01` concluída. Ver [`etapas/P00.md`](./etapas/P00.md).
- [ ] **P01** *(aguardando_revisao)* — Escolha real de IA principal (`Claude`/`Codex`/`Antigravity`, modelo e esforço) sem dependência fixa do Antigravity e sem fallback silencioso; modelos de imagem/vídeo Flow, workflow LTX-2.3 (`HQ-A`/`Original`) e duração de cortes LipSync (`Inteligente` vs `Personalizada` validada contra limites LTX) + B-rolls (`Editor com IA` vs `Lote inicial`) persistidos por produção; interface **Nova Produção** e **Configurações da produção** revisadas (`0 anti-patterns`, 5 capturas verificadas); `OBS-TEMP-01` limpo (`0` arquivos). **Pendência externa explícita:** canário real do Claude Pro CLI (`claude 2.1.335`) foi invocado com sucesso pelo Atlas, mas bloqueado pela cota semanal da assinatura (`You've hit your weekly limit · resets 2am (America/Sao_Paulo)`), mantendo `G1`/`T02` em `PARCIAL`. Ver [`etapas/P01.md`](./etapas/P01.md).
- [ ] **P02** *(nao_iniciada)* — O sistema entendeu a música e suas partes; a análise corresponde ao áudio.
- [ ] **P03** *(nao_iniciada)* — A letra está sincronizada e posso escolher a duração de LipSync ou deixar a IA decidir.
- [ ] **P04** *(nao_iniciada)* — Gostei da direção criativa; se for show, o palco tem plateia e tudo faz sentido.
- [ ] **P05** *(nao_iniciada)* — Sei onde o cantor/banda aparecem e onde o Editor completará B-roll; não há trecho esquecido.
- [ ] **P06** *(nao_iniciada)* — Identidade do artista, roupa, banda, cenário e plateia estão coerentes.
- [ ] **P07** *(nao_iniciada)* — Storyboard de performance e prompts têm qualidade e variedade; sem gerações editoriais desnecessárias.
- [ ] **P08** *(nao_iniciada)* — Imagens essenciais prontas; B-roll não segura a performance; velocidade e QC verificados.
- [ ] **P09** *(nao_iniciada)* — Cortes preparados corretamente; a causa da GPU parada foi investigada; teste de concorrência local passou.
- [ ] **P10** *(nao_iniciada)* — Performances prontas; duas GPUs efetivamente trabalharam em projetos independentes, ou teste real ficou explicitamente pendente.
- [ ] **P11** *(nao_iniciada)* — A IA conseguiu abrir, modificar e revisar uma timeline real; o Atlas não desfez suas escolhas.
- [ ] **P12** *(nao_iniciada)* — A IA realmente editou, escolheu e criou B-rolls; posso sair do Editor e voltar sem perder trabalho.
- [ ] **P13** *(nao_iniciada)* — Assisti ao resultado, vi as correções e aprovo a versão escolhida.
- [ ] **P14** *(nao_iniciada)* — Tenho vídeo final, timeline editável, métricas, custos e lista de pendências; atualização do Beta é decisão separada.

---

## 2. Insumos e decisões pendentes antes de P02

1. **Revisão e aprovação de P01:** avaliar [`etapas/P01.md`](./etapas/P01.md) e as capturas em `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\evidence\p01-ui-wizard-step*.png`.
2. **Fechamento do canário externo (`G1`/`T02`):** decidir entre aguardar o reset semanal do Claude Pro às **`02:00 (America/Sao_Paulo)`** para reexecutar `p01ClaudeMcpCanary.test.ts` (`ATLAS_RUN_P01_CLAUDE_CANARY=1`) ou autorizar canário equivalente no Codex CLI (`codex 0.166.0`).
3. **Arquivos reais da música piloto:** selecionar na interface nativa **Nova Produção** (ou informar o caminho local) o áudio master, letra oficial e `Style` da nova música para criar a produção piloto real e iniciar **P02** (análise musical).

---

## 3. Histórico de aprovações

| Etapa | Data | Decisão | Revisão / Commit | Observação |
| :--- | :--- | :--- | :--- | :--- |
| P00 | 2026-12-06 | `aprovada` (prep, segurança e evidências locais; `G1`/`T02` parciais) | `dd4c00e` + `750b45c` | Aprovada pelo proprietário (`APROVO P00. EXECUTE P01.`). |
| P01 | 2026-12-06 | `aguardando_revisao` | `0581f0f` + commit dossiê P01 | Escolha real de IA multi-provedor sem fallback silencioso, duração de cortes LipSync, estratégia de B-rolls, UI revisada (`70/70` testes, `typecheck`/`eslint` 0 erros, `impeccable` 0 anti-patterns, smoke `7.583 ms`), `OBS-TEMP-01` limpo; canário externo Claude Pro bloqueado por cota semanal (`resets 2am BRT`), mantendo `G1`/`T02` parciais. |
