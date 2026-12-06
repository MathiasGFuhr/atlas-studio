# 04 — Registro de Decisões Técnicas e Pendências Humanas

## 1. Plano de Isolamento do Piloto (`T01`, `R12`)

Para operar o piloto em Dev sem nenhuma interferência no Beta Unificado (`PID 1396`), no FlowPilot operacional (`PID 3388`, porta `:47820`), no FlowBridge (`:47821`) ou na instalação oficial (`%APPDATA%\Atlas Studio`):

| Recurso | Ambiente Operacional (Beta — INTOCADO) | Ambiente Oficial (INTOCADO) | Ambiente Piloto Dev (`pilot-2026-12-06`) |
| :--- | :--- | :--- | :--- |
| **Repositório / Branch** | `D:\Projetos\AtlasStudio-wt-unified` (`integ/beta-unified`, `1fcdd63`) | Instalador empacotado | `D:\Projetos\AtlasStudio-dev` (`codex/desenvolvimento-local`) |
| **User Data / SQLite** | `D:\Projetos\AtlasStudio-Piloto\user-data\atlas-studio.db` (`v75`) | `C:\Users\Mathias e Josi\AppData\Roaming\Atlas Studio\atlas-studio.db` (275,5 MB) | `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\user-data\atlas-studio.db` |
| **Workspace / Mídias** | `D:\Projetos\AtlasStudio-Piloto\...` | Padrão do usuário | `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\workspace\` |
| **Evidências volumosas** | — | — | `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\evidence\` (fora do Git) |
| **Broker Central IPC** | Named pipe próprio do PID `1396` | — | Named pipe exclusivo por PID/teste; desativado em smoke (`ATLAS_DISABLE_INPROCESS_BROKER=1`) |
| **FlowPilot / FlowBridge** | `:47820` / `:47821` (ativos, saudáveis) | — | Bloqueado em P00 (`ATLAS_ISOLATED_TEST_INSTANCE=1`, `ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1`, `VITEST=true` em smokes) |
| **Porta CDP Smoke** | — | — | Porta livre dedicada (ex.: `19489`), encerrada ao fim do smoke |

---

## 2. Decisões técnicas registradas em P00

| ID | Data | Decisão | Justificativa e impacto |
| :--- | :--- | :--- | :--- |
| **DEC-P00-01** | 2026-12-06 | Persistir `docs/ATLAS_PROTOCOLO_MESTRE_PRODUCAO_REAL.md` literalmente em Dev | O arquivo referenciado na seção 1.1 estava ausente no checkout `bae67f0`. Persistir o texto integral garante retomada sem perda por qualquer agente. |
| **DEC-P00-02** | 2026-12-06 | Preservar intocados os 2 arquivos RunPod já modificados antes do P00 (`ComfyLipsyncExecutionService.ts` e `runpodIntelligentGpuSelection.test.ts`) | Cumpre Seção 3.1 ("Não apagar trabalho não commitado nem usar reset/clean destrutivos"). Serão auditados e integrados formalmente na etapa P09. |
| **DEC-P00-03** | 2026-12-06 | Migrar política MCP do Editor para **allowlist positiva estrita** + TTL finito + bloqueio `ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1` direto no Broker | Elimina a brecha de 9 nomes inexistentes na denylist e impede que ferramentas pagas/administrativas (`runpod_start`, `flow_generate_image`, `prepare_dependency`, `approve_concept_for_planning`) vazem para sessões do Editor. |
| **DEC-P00-04** | 2026-12-06 | Migrar Codex CLI para `--sandbox read-only` + `--ephemeral` + `env_vars` (zero segredo em `argv`, zero `danger-full-access`) | Comprovado empiricamente no `codex 0.166.0` (`codex mcp get --json`). Elimina execução irrestrita e exposição de `ATLAS_BROKER_TOKEN` na linha de comando. |
| **DEC-P00-05** | 2026-12-06 | Bloquear fail-closed anexo MCP via `agy mcp add` no `AntigravityService` (`ANTIGRAVITY_SCOPED_MCP_UNSUPPORTED`) | Comprovado empiricamente que `agy 1.5.25 --settings` rejeita `mcpServers` (`unknown setting`) e `agy mcp add` muta a configuração global do usuário expondo token em `argv`. Fluxos estruturados do Antigravity sem MCP continuam funcionando normalmente; MCP isolado no Editor usa Claude CLI ou Codex CLI até que exista escopo isolado suportado pelo `agy`. |
| **DEC-P00-06** | 2026-12-06 | Substituir `--allow-file-access-from-files` + `file:` CSP em `MotionCompositionEngine` por servidor loopback efêmero `127.0.0.1` com token por renderização e limites rígidos (`3840×2160`, `60fps`, `30s`, `1800 frames`) | Elimina acesso irrestrito ao filesystem via Chromium headless mantendo renderização WebM VP9 alpha comprovada (`MotionAndFfmpegEngine.test.ts` passou em 11,1s). |
| **DEC-P00-07** | 2026-12-06 | Manter canário externo de LLM (`claude -p` / `codex exec`) pendente para P01 | Cumpre Seção 3.2 ("Uma autorização para analisar ou implementar não equivale a autorização para enviar dados a terceiros ou gastar créditos"). O transporte real do servidor MCP (`E3`) foi comprovado localmente com zero envio externo. |

---

## 2B. Decisões técnicas registradas em P01

| ID | Data | Decisão | Justificativa e impacto |
| :--- | :--- | :--- | :--- |
| **DEC-P01-01** | 2026-12-06 | Persistir `primaryAiDirector`, `lipsyncCutDuration` e `brollResolutionStrategy` dentro de `ai_studio_runs.production_config_json` sem alterar o schema SQLite `v75` | Evita migração arriscada e preserva 100% de compatibilidade retroativa com produções legadas e bancos existentes no Beta. |
| **DEC-P01-02** | 2026-12-06 | Adotar `AiStudioStructuredAiRouter` como ponto único de despacho estruturado e visual (`claude`, `codex`, `antigravity`) com fail-closed estrito | Elimina dependência fixa do Antigravity sem jamais realizar troca silenciosa de provedor quando o escolhido está offline ou sem capacidade (`AI_PROVIDER_UNAVAILABLE` / `AI_PROVIDER_CAPABILITY_UNSUPPORTED`). |
| **DEC-P01-03** | 2026-12-06 | Definir limites validados de duração editorial de cortes LipSync por preset: `ltx-2.3-hq-a` (`4–24 s`) e `ltx-2.3` (`4–30 s`), rejeitando valores inválidos sem clamp silencioso | Impede fragmentação artificial (`10.6s`) no modo Inteligente e impede submissão de cortes acima da capacidade VRAM/workflow no modo Personalizado. |
| **DEC-P01-04** | 2026-12-06 | Unificar a UI de "Nova Produção" em um seletor único de IA principal (com modelos/esforços reais de `api.agents.getCapabilities()`), mantendo override de Edição/Manual em seção recolhível `Avançado` | Elimina redundância de dois seletores concorrentes e impede sobrescrita silenciosa pelas configurações globais. |
| **DEC-P01-05** | 2026-12-06 | Manter `G1` e `T02` como `PARCIAL` após bloqueio de cota semanal do Claude Pro (`You've hit your weekly limit · resets 2am (America/Sao_Paulo)`) | Preserva rigor de evidência do protocolo: nunca simular canário nem trocar silenciosamente para API paga ou outro provedor. |
| **DEC-P01-06** | 2026-12-06 | Não escolher música real em nome do proprietário nem fixar preferências do piloto como padrão permanente do Atlas | Mantém liberdade total do usuário na interface nativa **Nova Produção** para escolher música, artista, formato, IA e modelos. |

---

## 3. Decisões humanas pendentes antes de avançar para P02

1. **Aprovação do Gate P01:** confirmar `APROVO P01. EXECUTE P02` (ou indicar correções).
2. **Fechamento do canário externo (`G1`/`T02`):** confirmar se prefere reexecutar `p01ClaudeMcpCanary.test.ts` com **Claude Opus** após o reset das `02:00 (America/Sao_Paulo)`, ou autorizar canário imediato com **Codex (`codex 0.166.0`)**.
3. **Fornecimento da música real nova:** selecionar na interface nativa **Nova Produção** (ou informar caminho local) o áudio master, letra completa e `Style` para criar a produção piloto real (`Daniel de Jesus`, `Show ao vivo / DVD` com plateia) e iniciar a análise musical em **P02**.
