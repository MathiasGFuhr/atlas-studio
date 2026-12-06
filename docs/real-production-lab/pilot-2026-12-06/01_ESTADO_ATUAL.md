# 01 — Estado Atual do Piloto (`pilot-2026-12-06`)

**Última atualização:** 2026-12-06 (BRT)  
**Etapa atual:** `P01 — Complementação, Canário Codex + MCP (E3), Auditoria Completa de Roteamento e Criação Real da Produção`  
**Status da etapa atual:** `aguardando_criacao_ui_e_revisao`  
**Última etapa aprovada pelo proprietário:** `P00` (preparação, correções de segurança e evidências locais)  
**Comando EXATO para aprovar P01 e avançar para P02 (após criar a produção na UI e validar persistência):** `APROVO P01. EXECUTE P02`  
**Comando em caso de ajuste:** `NÃO APROVO P01. Corrija: <descrição>`

---

## 1. Checklist do proprietário (Seção 24 do Protocolo)

> Regra: o agente preenche resultado e evidência, mas somente o proprietário marca o aceite final da etapa.

- [x] **P00** *(aprovada — preparação, segurança e evidências locais)* — Versão isolada `codex/desenvolvimento-local` em `D:\Projetos\AtlasStudio-dev`; produções no Beta preservadas; riscos críticos P0 corrigidos com evidência `E1`/`E2`/`E3`; forense `INC-GPU-01` concluída. Ver [`etapas/P00.md`](./etapas/P00.md).
- [ ] **P01** *(aguardando_criacao_ui_e_revisao)* — Canário real **Codex CLI + MCP (`E3`) aprovado em 10/10 critérios** (`codex 0.166.0`, `gpt-6.2-sol`, `28` tools somente leitura, `discover_tools` + `list_artists`, nonce `ATLAS_CANARY_CODEX_P01_1A75CD59`, `0` vazamentos); **Claude** mantido separadamente em `PARCIAL` (aguarda reset semanal `02:00 BRT`, preferência `Claude Opus` preservada sem substituição); **Antigravity MCP** bloqueado fail-closed; auditoria e correção completa do roteamento em todas as 11 etapas; eliminadas fragmentações ocultas de cortes LipSync e diferenciados limites de catálogo (`24 s`/`30 s`) de validação real (P09/P10); `R06` mantido `PARCIAL`; comportamento normal de início automático fora do piloto preservado (`a386efb`) com `draft` sem auto-start no modo piloto supervisionado; **preparação final do ambiente concluída (`3b54f20`)**: identidade artística de **Daniel de Jesus** importada de forma controlada e isolada (`27/27` mídias SHA-256 + decodificação real, 5 músicos + CharacterSheet + BandSheet + tatuagem + 3 preferências + 2 memórias `scope='artist'`, `0` caminhos apontando para o Beta, SHA-256 do banco Beta inalterado `0b49773c...4a6b1`, `0` runs/projetos/jobs/pods antigos), identificação visual discreta **`ATLAS STUDIO — DEV | PILOTO`** implementada exclusivamente no ambiente Dev Piloto (título da janela + `LoginPage` + `TopBar` + modal `Nova Produção` + rodapé) e launcher persistente com guarda de instância única (`launch-atlas-dev-pilot.ps1` / `Abrir-Atlas-Dev-Piloto.cmd` / `.vbs`). **Atlas Dev isolado aberto de forma persistente aguardando o proprietário criar pessoalmente a produção piloto pela interface nativa.** Ver [`etapas/P01.md`](./etapas/P01.md).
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

## 2. Próxima ação para concluir a validação de P01

1. **Criar a produção piloto pela interface nativa do Atlas Dev isolado:** na janela isolada **ATLAS STUDIO — DEV | PILOTO** já aberta de forma persistente (ou reaberta via `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\Abrir-Atlas-Dev-Piloto.vbs` / `.cmd` / `launch-atlas-dev-pilot.ps1`), entrar na conta, conferir a identificação visual `ATLAS STUDIO — DEV | PILOTO`, selecionar pessoalmente **Daniel de Jesus** (já importado de forma isolada com 5 integrantes e 27 mídias íntegras), música (áudio master), letra, `Style`, formato, IA principal, modelo/esforço, modelos Google Flow, workflow LTX-2.3, duração dos cortes LipSync e estratégia de B-roll, deixando desmarcada a opção *"Iniciar análise musical automaticamente"* e clicar em **Criar produção**.
2. **Validação pós-criação pelo agente (ainda dentro de P01):** após o proprietário avisar que criou a produção na UI, inspecionar `runId`, arquivos de entrada, configurações persistidas no SQLite isolado, reabertura do projeto e isolamento frente a outros projetos/perfis.
3. **Fechamento do canário específico do Claude:** quando a cota semanal do Claude Pro resetar (`02:00 BRT`), reexecutar `p01ClaudeMcpCanary.test.ts` (`ATLAS_RUN_P01_CLAUDE_CANARY=1`) para promover também o provedor **Claude** para `G1/T02 PASS E3`.

---

## 3. Histórico de aprovações

| Etapa | Data | Decisão | Revisão / Commit | Observação |
| :--- | :--- | :--- | :--- | :--- |
| P00 | 2026-12-06 | `aprovada` (prep, segurança e evidências locais) | `dd4c00e` + `750b45c` | Aprovada pelo proprietário (`APROVO P00. EXECUTE P01.`). |
| P01 | 2026-12-06 | `aguardando_criacao_ui_e_revisao` | `0581f0f` + `ef87bbd` + `ef2a11b` + `c39bbb6` + `a386efb` + `3b54f20` + dossiê P01 | Codex MCP `E3` **10/10 PASS** (`gpt-6.2-sol`, `12,08 s`); roteamento completo nas 11 etapas sem fallback silencioso; fragmentações LipSync eliminadas; auto-start normal preservado fora do piloto (`a386efb`); **preparação final (`3b54f20`)**: identidade artística de **Daniel de Jesus** importada de forma isolada (`27/27` mídias válidas, Beta DB SHA-256 intacto, `0` runs/projetos/jobs/pods), badge **`ATLAS STUDIO — DEV | PILOTO`** ativo apenas no Dev Piloto, guarda de instância única validada e Atlas Dev isolado mantido aberto de forma persistente aguardando criação da produção piloto na UI. Claude mantido `PARCIAL` até reset `02:00 BRT`. |
