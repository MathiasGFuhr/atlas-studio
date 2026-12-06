# 01 — Estado Atual do Piloto (`pilot-2026-12-06`)

**Última atualização:** 2026-12-06 (BRT)  
**Etapa atual:** `P00 — Pré-voo, incidentes e segurança`  
**Status da etapa atual:** `aguardando_revisao`  
**Última etapa aprovada pelo proprietário:** nenhuma (aguardando aceite de `P00`)  
**Comando EXATO para aprovar e avançar:** `APROVO P00. EXECUTE P01`  
**Comando em caso de ajuste:** `NÃO APROVO P00. Corrija: <descrição>`

---

## 1. Checklist do proprietário (Seção 24 do Protocolo)

> Regra: o agente preenche resultado e evidência, mas somente o proprietário marca o aceite final da etapa.

- [ ] **P00** *(aguardando_revisao)* — Sei qual versão estou testando (`codex/desenvolvimento-local` isolada em `D:\Projetos\AtlasStudio-dev`); outras produções no Beta (`Deus Não Lembra Mais`, `O Céu Já Cantava`, `Rio de Graça`) estão preservadas e intactas; riscos críticos de segurança (`A04`/`A12`/`A13`/`A14`/`A15`/`A16`) foram corrigidos ou bloqueados com testes `E1`/`E2`/`E3`; incidente RunPod `INC-GPU-01` foi reconstruído com linha do tempo forense sem iniciar Pods. Ver [`etapas/P00.md`](./etapas/P00.md).
- [ ] **P01** *(nao_iniciada)* — Escolhi a IA, música, artista, estilo de vídeo, modelos e preferências; o Atlas realmente usa minha escolha.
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

## 2. Insumos e autorizações necessários para iniciar P01

Para executar **P01** após aprovar P00, o proprietário precisa fornecer/confirmar:
1. **Música real nova:** arquivo de áudio master (caminho local), letra completa, `Style`, artista e formato da produção (`clipe narrativo` | `sessão acústica` | `estúdio` | `show ao vivo/DVD` | `híbrido`).
2. **IA principal escolhida:** provedor (`claude` | `codex` | `antigravity`), modelo/esforço desejado e autorização explícita para o canário de invocação real da IA em P01 (sem geração paga de mídia).
3. **Preferência de cortes LipSync:** `Inteligente (IA decide)` ou `Personalizada` (alvo/máximo em segundos) e workflow LTX (`LTX-2.3 HQ-A 1600×896` ou `Original 1280×704`).
4. **Limites iniciais em [`06_AUTORIZACOES.md`](./06_AUTORIZACOES.md):** confirmação de autorização para envio de texto/canário ao provedor de IA escolhido (gastos Flow/RunPod continuam `0` até as etapas P08/P10).

---

## 3. Histórico de aprovações

| Etapa | Data | Decisão | Revisão / Commit | Observação |
| :--- | :--- | :--- | :--- | :--- |
| P00 | 2026-12-06 | `aguardando_revisao` | `dd4c00e` + commit dossiê P00 | Pré-voo, forense `INC-GPU-01`, correções P0 de segurança, canário MCP `E3`, build fresco e smoke `boot-check` (`usableMs=17432`, `errors=[]`) concluídos |
