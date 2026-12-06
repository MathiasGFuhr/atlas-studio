# 06 — Registro de Autorizações Financeiras e Uso Externo (`pilot-2026-12-06`)

> **Regra da Seção 3.2 do Protocolo:** Este arquivo não concede orçamento por si só. Nenhum serviço pago, GPU RunPod, geração no Google Flow ou envio de materiais a terceiros é autorizado enquanto os campos abaixo estiverem indefinidos. Zero segredos, senhas ou tokens devem ser registrados aqui.

## Tabela de autorizações do piloto (preencher/confirmar com o proprietário)

| Campo | Valor atual | Status | Etapa mínima em que passa a ser necessário |
| :--- | :--- | :---: | :---: |
| **Produção piloto / `runId`** | `"Seu Filho Vai Voltar"` · `projectId: 6f1b8af8-99a1-4232-8770-0601dd96bd5c` · `runId: b94c31c7-4644-45c9-9343-06e90cc27883` · `trackId: 35fdfc27-ab8a-4029-9caa-d52b96ce1727` (`draft`, `step_by_step`) | `CRIADA_E_VALIDADA_P01` | `P01` |
| **Configuração escolhida pelo proprietário na produção real** | Artista: `Daniel de Jesus` (5 integrantes) · Formato: `Show ao vivo com plateia` (`live_big_stage` + `hybrid`) · IA principal e de edição: **`Codex` (`gpt-6.2-sol`)** · LipSync: `Inteligente — IA decide` · Workflow: `LTX-2.3 HQ-A` (`autoTemporaryPod: false`) · Imagens Flow: `Nano Banana Pro` · B-rolls: `Editor com IA` (`editor_ai`) · Edição: `Modo 4 — Diretor criativo completo` (`full_creative_director`) | `PERSISTIDO_EM_DRAFT` | `P01` |
| **IA e modelo selecionados / quota ou API** | Preferência piloto: `Claude Code CLI` (`opus`, assinatura Claude Pro, `stripAnthropicApiKey=true`). Canário adicional autorizado em P01: `Codex CLI` (`codex 0.166.0`, assinatura ChatGPT, `gpt-6.2-sol`, `stripOpenAiApiKey=true`, dados sintéticos mínimos e MCP somente leitura — sem substituir Claude nas preferências do piloto) | `AUTORIZADO_CANARIO_P01 (CLAUDE + CODEX)` | `P01` (canário MCP/IA) |
| **Autorização de envio de letra/áudio real à IA escolhida** | `NÃO AUTORIZADO em P01` (somente dados sintéticos mínimos no canário P01; envio de letra/briefing real depende da aprovação de P01 e autorização de P02+) | `NAO_AUTORIZADO_DADOS_REAIS` | `P02`+ |
| **Flow imagem e vídeo** (modalidade, créditos totais, modelos, limite de novos jobs) | `não autorizado (0 créditos)` | `NAO_AUTORIZADO` | `P08` / `P12` |
| **RunPod** (limite cumulativo em USD incluindo startup/idle/teardown; teto por Pod; concorrência) | `não autorizado (US$ 0,00; teto histórico US$ 1,11/h não é autorização de gasto)` | `NAO_AUTORIZADO` | `P10` |
| **Teste de duas GPUs (A+B)** (autorização distinta para segundo projeto/fixture e seus custos) | `não autorizado` | `NAO_AUTORIZADO` | `P10` |
| **Stock** (fontes autorizadas, limite de downloads/disco, licenças; compra de mídia proibida) | `não autorizado (apenas fontes gratuitas licenciadas quando liberado)` | `NAO_AUTORIZADO` | `P12` |
| **Scripts / rede** (capacidades autorizadas, isolamento, cotas) | `sandbox local offline + canário Claude CLI em P01 com MCP somente leitura` | `RESTRITO_P01` | `P11` / `P12` |
| **Prazo e política de pause/cancel** | `etapa por etapa com parada obrigatória em cada gate` | `ATIVO` | `P01` |

---

## Histórico de autorizações concedidas

| Data/Hora | Etapa | Escopo autorizado pelo proprietário | Limite | Referência |
| :--- | :---: | :--- | :--- | :--- |
| 2026-12-06 | `P00` | Pré-voo local, auditoria somente leitura de logs/DB do piloto, correções de segurança P0 e canário local sem despesas externas | `US$ 0,00 / 0 créditos / 0 envio externo` | Comando `INICIAR P00` |
| 2026-12-06 | `P01` | Aprovação de `P00` (preparação, segurança e evidências locais; `G1`/`T02` mantidos parciais até canário). Execução de `P01` incluindo: limpeza dos 2 arquivos obsoletos em `%TEMP%\atlas-editor-mcp-sessions\` (`OBS-TEMP-01`), implementação de seleção real de IA por produção, configuração de modelos e cortes LipSync, revisão de UI e **canário real externo do Claude CLI via assinatura autenticada com dados sintéticos mínimos e MCP somente leitura** | `US$ 0,00 API paga / 0 créditos Flow / US$ 0,00 RunPod / 0 imagens / 0 vídeos / 0 dados reais da música enviados` | Comando `APROVO P00. EXECUTE P01.` |
| 2026-12-06 | `P01` (complementação) | Execução de **canário real externo do Codex CLI (`codex 0.166.0`, assinatura ChatGPT existente, sem API paga)** com dados sintéticos mínimos, ambiente isolado e ferramentas MCP exclusivamente de leitura; auditoria completa de roteamento das IAs (incluindo análise musical, identidade, QC e Editor), cortes LipSync, estratégia B-roll, registro da coordenação de timeouts do Flow no backlog e disponibilização do Atlas Dev isolado para criação manual da produção piloto sem iniciar P02 automaticamente | `US$ 0,00 API paga / 0 créditos Flow / US$ 0,00 RunPod / 0 dados reais da música enviados` | Comando `P01 — COMPLEMENTAÇÃO E VALIDAÇÃO FINAL` |
| 2026-12-06 | `P01` (preparação final) | **Importação controlada da identidade artística de `Daniel de Jesus`** do Beta Unificado (`atlas-studio.db`, estritamente somente leitura em memória) para o banco isolado do piloto Dev via serviços oficiais do Atlas (cópia isolada de `27/27` mídias, `0` produções/projetos/jobs/tokens/pods importados, `0` alterações no Beta), **identificação visual discreta `ATLAS STUDIO — DEV | PILOTO`** exclusiva do ambiente Dev Piloto e **inicialização persistente com guarda de instância única** aguardando criação real na UI | `US$ 0,00 API paga / 0 créditos Flow / US$ 0,00 RunPod / 0 alterações no Beta / 0 dados externos enviados` | Comando `P01 — PREPARAÇÃO FINAL DO AMBIENTE PILOTO` |
