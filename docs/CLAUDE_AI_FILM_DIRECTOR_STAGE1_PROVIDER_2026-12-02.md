# Atlas Studio — Claude AI Film Director (Etapa 1: Claude Provider)

**Data:** 2 de dezembro de 2026  
**Escopo:** Exclusivamente **Etapa 1 — Claude Provider** (integração oficial do provedor Claude, autenticação segura, descoberta de capacidades/modelos/MCP/limites/raciocínio, seleção independente de Diretor de Edição por produção sem troca silenciosa, UI em Configurações / Assistente / Módulo de Edição e testes automatizados).  
**Base canônica:** `C:\Projetos\AtlasStudio-dev` (branch `codex/desenvolvimento-local`, após `aa9d12cf`).  
**Dependências instaladas na Etapa 1:** **0** (`package.json` inalterado).

---

## 1. Modalidades Oficiais Investigadas e Escolhidas

A integração do Claude no Atlas Studio foi desenhada em **estrita conformidade com a documentação e os termos oficiais da Anthropic**, sem jamais extrair tokens/cookies do navegador, sem mecanismos não oficiais de autenticação e sem contornar limites de assinatura:

| Modalidade | Status na Etapa 1 | Autenticação e Cobrança | Conformidade / Decisão Arquitetural |
| --- | --- | --- | --- |
| **Claude Code CLI (`claude_cli`)** | **Implementado (prioritário em `auto`)** | Login oficial do próprio usuário via `claude auth login` (mantido pela instalação local do `claude.exe`) | **Permitido como BYO local.** O usuário autentica sua própria conta/assinatura Claude diretamente no CLI oficial. O Atlas nunca lê credenciais do navegador e **remove `ANTHROPIC_API_KEY` do ambiente do processo filho** ao sondar a sessão CLI para evitar cobrança surpresa por API. |
| **Anthropic API oficial (`anthropic_api`)** | **Implementado** | `ANTHROPIC_API_KEY` (`sk-ant-...`) do próprio usuário, armazenada cifrada via Electron `safeStorage` (DPAPI no Windows) | **Permitido.** Descoberta real e gratuita de modelos via `GET https://api.anthropic.com/v1/models` (zero chamadas pagas `/v1/messages` na Etapa 1), leitura real de cabeçalhos `anthropic-ratelimit-*` quando presentes e isolamento absoluto de segredos no processo Main. |
| **Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`)** | **Preparado arquiteturalmente para Etapa 2+** | Requer exclusivamente `ANTHROPIC_API_KEY` oficial (`requiresApiKey: true`, `consumerOAuthAllowed: false`) | **Compliance explícito:** conforme os termos oficiais da Anthropic, apps de terceiros usando o Claude Agent SDK **não podem** intermediar logins OAuth consumer (`claude.ai` Pro/Max) sem aprovação. Portanto, o Agent SDK será conectado na Etapa 2 exclusivamente sobre a modalidade `anthropic_api`, enquanto a assinatura pessoal do usuário permanece exclusivamente no Claude Code CLI local. |

### Política do modo `auto` (sem surpresas financeiras nem troca silenciosa)
1. Se o **Claude Code CLI** local estiver instalado e autenticado pelo usuário (`loggedIn: true`), o modo `auto` seleciona `claude_cli` primeiro para evitar cobranças inesperadas de API.
2. Somente quando o CLI não está autenticado e o usuário salvou explicitamente uma `ANTHROPIC_API_KEY` válida, o modo `auto` utiliza `anthropic_api`.
3. O Atlas **nunca** realiza troca silenciosa entre Claude, Codex e Antigravity (ver Seção 4).

---

## 2. Verificação Real do Host Local (Somente Leitura)

Sondagem real executada no host durante a Etapa 1 (sem consumir créditos nem alterar o ambiente):

- **Binário localizado:** `C:\Users\Mathias e Josi\.local\bin\claude.exe`
- **Versão detectada:** `2.1.325 (Claude Code)`
- **Flags reais confirmadas em `claude --help`:**
  - `--mcp-config <configs...>` (suporte nativo a servidores MCP externos, pronto para conectar `dist-electron/atlas-ai-studio-mcp.mjs` na Etapa 2+)
  - `--allowedTools` / `--disallowedTools` (controle estrito de permissões por ferramenta)
  - `--effort <level>`: **`low`, `medium`, `high`, `xhigh`, `max`**
  - `--model <model>`: aliases oficiais (ex.: `fable`, `opus`, `sonnet`, `haiku`) ou ID completo
  - `--bare` (modo isolado estrito para API Key, ignorando OAuth/keychain)
  - `--output-format stream-json` e `--json-schema`
  - `--max-budget-usd` e `--add-dir`
- **Subcomandos oficiais confirmados:** `claude auth status` (JSON nativo), `claude auth login`, `claude auth logout`, `claude mcp list`.

---

## 3. Autenticação, Permissões e Segurança

- **Armazenamento cifrado (`src/main/services/claude/claudeSecretStore.ts`):**
  - `ANTHROPIC_API_KEY` validada por formato (`sk-ant-...`, sem espaços), cifrada com Electron `safeStorage` (DPAPI no Windows) sob a chave privada `claude_api_key_enc`, com migração automática de legado plaintext se DPAPI estiver disponível.
  - `settingsRepository.ts` filtra `PRIVATE_SECRET_KEYS = new Set(['claude_api_key_enc', 'claude_api_key_plain'])`, garantindo que a chave **jamais** seja devolvida em `settingsRepository.get()`, nunca trafegue em IPC para o renderer (apenas `apiKeyMaskedHint` ex.: `sk-ant-api…cdef` e `fingerprint` SHA-256) e nunca seja sobrescrita por `settingsRepository.update()`.
  - Mensagens de erro de rede passam por redação automática de padrões `sk-ant-...` → `[REDACTED]`.
- **Isolamento de ambiente no CLI:**
  - `ClaudeService` verifica se `process.env.ANTHROPIC_API_KEY` existe no SO, sinaliza `cliAuth.envApiKeyOverrideRisk = true` na interface e remove `ANTHROPIC_API_KEY` do ambiente filho ao sondar/operar a sessão pessoal do CLI (`stripAnthropicApiKey: true`).
- **Processos silenciosos:**
  - Adicionada categoria dedicada `claude` (`Claude CLI`) em `src/shared/processSupervisor.ts`; todas as sondagens usam `silentProcessManager.runManaged` sem janelas de terminal.

---

## 4. Limitações Reais Documentadas (Transparência Técnica)

1. **Capacidades multimodais reais (`src/shared/agents/capabilities.ts`):**
   - `supportsText: true`, `supportsImages: true` (via `api-vision` na Anthropic API ou `workspace-files` quando `--add-dir` está presente no CLI), **`supportsAudio: false`, `supportsVideo: false`**.
   - O Claude **não ingere vídeo MP4 nem áudio bruto WAV/MP3 nativamente**. Na Etapa 2+, vídeos e áudios serão inspecionados pelo Claude através de **frames-chave, contact sheets, espectrogramas/métricas acústicas e ferramentas locais do Atlas Editor MCP** (coordenado com `docs/ATLAS_EDITOR_MCP_STAGE1_AUDIT_AND_ARCHITECTURE_2026-12-02.md`).
2. **Limites de uso e cotas:**
   - Na modalidade `anthropic_api`, cabeçalhos oficiais `anthropic-ratelimit-requests-remaining`, `anthropic-ratelimit-tokens-remaining` e `*-reset` são lidos e exibidos quando retornados; caso contrário, `usageLimits.reported` permanece `false` com aviso transparente.
   - Na modalidade `claude_cli`, `claude auth status` reporta `subscriptionType` (quando disponível), mas **não expõe cotas numéricas restantes de sessão/semana** — o Atlas informa isso honestamente sem estimar nem inventar saldos.
3. **Descoberta de modelos:**
   - Em `anthropic_api`: lista real e dinâmica via `GET /v1/models` (sem inventar snapshots).
   - Em `claude_cli`: como o CLI não possui subcomando de listagem de modelos, o catálogo expõe os **aliases oficiais estáveis** (`opus`, `sonnet`, `haiku` + aliases extraídos de `claude --help`, ex.: `fable`) e preserva qualquer modelo explícito configurado pelo usuário.
4. **Sem execução de direção autônoma na Etapa 1:**
   - O loop autônomo de direção cinematográfica no Editor, a conexão ativa do Claude ao Atlas Editor MCP e os ciclos de autocrítica ficam reservados para as **Etapas 2 em diante**, preservando escopo limpo.

---

## 5. Arquitetura Implementada na Etapa 1

### Contratos Compartilhados (`src/shared/`)
- `src/shared/agents/claude.ts`: contratos `ClaudeIntegrationMode`, `ClaudeActiveModality`, `ClaudeAuthState`, `ClaudeProviderStatus`, `ClaudeMcpCapabilities`, `ClaudeUsageLimits`, `ClaudeAgentSdkComplianceInfo`, `EditingDirectorProvider` (`'claude' | 'codex' | 'antigravity' | 'manual'`), `EditingDirectorAutonomyMode` (`'manual' | 'assisted' | 'autonomous_direction' | 'full_creative_director'`), `resolveEditingDirectorSelection` (bloqueio determinístico contra troca silenciosa de provedor) e `buildClaudeCliAliasCatalog`.
- `src/shared/agents/types.ts`: `AgentProviderId` ampliado para `'codex' | 'antigravity' | 'claude'`, `AgentModelSource` com `'api'` e `AgentModelsBundle.claude?`.
- `src/shared/agents/capabilities.ts`: `parseClaudeCliCapabilities`, `AgentMediaDelivery` com `'api-vision'` e ramo `'claude'` em `resolveAgentCapabilities`.
- `src/shared/types.ts`, `src/shared/aiStudio/types.ts`, `src/shared/aiStudio/ipcTypes.ts`, `src/shared/processSupervisor.ts`: configurações de Claude + Diretor de Edição em `AppSettings`, `AiStudioProductionConfig`, `AiStudioIpcWorkspaceSnapshot` e 9 canais IPC em `IPC.claude.*`.

### Processo Main, IPC e Preload (`src/main/`, `src/preload/`, `mocks/`)
- `src/main/services/claude/claudeSecretStore.ts`: armazenamento cifrado DPAPI + validação + máscara + migração.
- `src/main/services/claude/ClaudeService.ts`: descoberta de binário, sondagens somente leitura (`--version`, `--help`, `auth status`, `mcp list`), consulta gratuita `GET /v1/models`, `loginStart` (`claude auth login`), `loginCancel`, `logout`, `saveApiKey`, `clearApiKey`, `setIntegrationMode` e emissão de `IPC.claude.authStateChanged`.
- `src/main/services/agents/ClaudeModelProvider.ts` + `AgentModelCatalog.ts` + `createAgentModelCatalog.ts`: integração nativa ao catálogo unificado ao lado de Codex e Antigravity.
- `src/main/boot.ts`, `src/main/ipc/handlers.ts`, `src/main/ipc/aiStudioHandlers.ts`, `src/preload/index.ts`, `mocks/mockApi.ts`: registro completo com 100% de cobertura preload e zero duplicidade de handlers.
- `src/main/services/aiStudio/AiStudioProductionOrchestrator.ts`: persistência independente por produção de `editingDirectorProvider` e `editingDirectorAutonomyMode`, atualização via `updateRunSettings` e resolução explícita `resolveProductionEditingDirector` sem troca silenciosa.

### Interface do Usuário (`src/renderer/`)
- `src/renderer/hooks/useAgentModels.ts`: suporte reativo ao provedor `claude`.
- `src/renderer/components/settings/ClaudeSettingsCard.tsx` + `src/renderer/pages/SettingsPage.tsx`: mini-card de status no topo (4 colunas: Codex, Antigravity, Claude, Sistema) + cartão completo **Claude (AI Film Director)** com status real, modalidade oficial, modelo/esforço, login CLI oficial, API Key cifrada DPAPI, aviso de override de `ANTHROPIC_API_KEY`, capacidades multimodais/MCP/limites e padrão de Diretor de Edição.
- `src/renderer/components/aiStudio/studio/StudioCreationWizardModal.tsx` + `studioDomain.ts`: seção independente **"Diretor de Edição e Pós-Produção"** na Etapa 3 do assistente (Claude preferencial, Codex, Antigravity ou Manual + autonomia 1–4 + aviso explícito quando o provedor escolhido está offline) e resumo na Etapa 4.
- `src/renderer/components/aiStudio/studio/StudioEditingModule.tsx`: barra **"Diretor de Edição desta produção"** com badge de prontidão ao vivo, seletores explícitos por produção e alerta de bloqueio contra troca silenciosa.

---

## 6. Validação Local Executada (Zero Créditos / Zero Chamadas Pagas / Zero GPUs)

- **`npm.cmd run typecheck`** (`tsconfig.node.json`, `tsconfig.web.json`, `extensions/atlas-flow-lipsync/tsconfig.json`): **0 erros**.
- **`impeccable.cmd detect`** (`ClaudeSettingsCard.tsx`, `SettingsPage.tsx`, `StudioCreationWizardModal.tsx`, `StudioEditingModule.tsx`): **0 anti-padrões**.
- **Vitest — 9 suítes, 75/75 testes aprovados (0 falhas):**
  - `src/main/services/claude/claudeProvider.test.ts` (**11/11** — parsers reais do CLI/API, DPAPI + isolamento de segredos em `settingsRepository`, `ClaudeService` em todos os estados, redação de chave em erros, login/cancel/logout, capacidades multimodais honestas, catálogo unificado com Codex/Antigravity, seleção independente por produção e bloqueio de troca silenciosa)
  - `src/main/ipc/ipcRegistrationAudit.test.ts` (**3/3** — unicidade de canais IPC e 100% de cobertura no preload)
  - `src/main/services/aiStudio/progressiveEditorAssembly.test.ts` (**10/10**)
  - `src/renderer/components/aiStudio/studio/studioDomain.test.ts` (**19/19**)
  - `src/main/services/agents/AgentModelCatalog.test.ts` (**7/7**)
  - `src/main/services/agents/AgentModelProvider.test.ts` (**5/5**)
  - `src/main/services/agents/agentModelDiscovery.test.ts` (**8/8**)
  - `src/shared/agents/capabilities.test.ts` (**7/7**)
  - `src/shared/agents/resolveRunConfig.test.ts` (**5/5**)

---

## 7. Pendências Intencionais para a Etapa 2 (Contexto Criativo + Bridge MCP)

1. Conectar o Claude (via `--mcp-config` apontando para `dist-electron/atlas-ai-studio-mcp.mjs` em `claude_cli` ou via `@anthropic-ai/claude-agent-sdk` em `anthropic_api`) às ferramentas de edição e inspeção do **Atlas Editor MCP** (em coordenação com a Etapa 2 do *Atlas Editor MCP*).
2. Implementar o pacote estruturado de **Contexto Criativo sob demanda** (análise musical, BPM, letra/timestamp, conceito criativo, Bíblia Visual, storyboard, mapa de cenas, inventário de versões, restrições de identidade e limites financeiros).
3. Implementar o serviço de execução do **Claude AI Film Director** com streaming em tempo real, permissões graduadas pelos 4 níveis de autonomia, controle de orçamento (`--max-budget-usd`) e trilha auditável de decisões na timeline.
