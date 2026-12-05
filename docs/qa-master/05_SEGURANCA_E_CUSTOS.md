# 05 — Auditoria de Segurança, Isolamento e Controle de Custos

**Data:** 2026-12-05 · **Build validado:** `9e0d0c3`  
**Política aplicada:** Nenhum segredo exposto em logs, relatórios, prompts ou Git; `0` gastos externos nesta sessão.

---

## 1. Controles de Segurança Endurecidos (P0 e P1)

| Vetor | Risco Original | Mitigação Implementada e Comprovada |
|---|---|---|
| Sandbox JS (`CreativeSandboxService.ts`) | Escape `node:vm` via construtores do host realm (`Object['const'+'ructor']`) levando a RCE no Main | Contexto V8 construído apenas com primitivas JSON serializadas + `codeGeneration: { strings: false, wasm: false }` (`ATLAS-QA-001`, testado em `securityAndFoundationWaveA.test.ts`). |
| Worker de Títulos Animados (`motionTitleExportRenderer.ts`) | `BrowserWindow` com `nodeIntegration: true`, `contextIsolation: false`, `sandbox: false` e FFmpeg no renderer | Refatorado para `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`, preload mínimo, `win.webContents.ipc` isolado e encode FFmpeg gerenciado/encerrado no Main em `finally` (`ATLAS-QA-003`). |
| Cofre de Credenciais (`settingsRepository.ts`) | 8 chaves privadas `comfy*` ausentes de `PRIVATE_SECRET_KEYS`, expostas ao renderer e corrompidas em `update()` | `isPrivateSecretSettingKey` bloqueia leitura das 8 chaves em `get()` e `update()` grava apenas chaves públicas recebidas no patch (`ATLAS-QA-002`). |
| Redação de Logs (`logger.ts`, `codex/transport.ts`) | Truncamento em 400 chars **antes** das regexes de redação + args `-c mcp_servers.*.env` logados | Redação aplicada antes do truncamento sem suprimir mensagens normais; `mcp_servers.*.env=` redigido em `codex/transport.ts` (`ATLAS-QA-002`). |
| Escopo MCP (`atlasCentralBroker.ts`, `editorMcpSession.ts`, `CreativeRuntimeMcpExtension.ts`) | Sessão do Editor expunha tools pagas/mutantes sem checar `creativeFreedom` nem modo `assisted`; `isError` logado como `ok` | `BrokerSessionToolPolicy` filtrando `tools/list` e bloqueando `tools/call` com `SESSION_TOOL_POLICY_BLOCKED`; `isError` contabilizado como `error`; `ownerUserId` autenticado e saída em `userData` (`ATLAS-QA-019`). |
| Shell, SSRF, IPC e Sistema de Arquivos | Injeção `cmd.exe` em `FlowPilotServiceManager`; SSRF/auth leak em `comfy/index.ts`; timing attack em `FlowBridgeServer`; `unlinkSync` irrestrito em `flowIngest`; UNC/executáveis em `handlers.ts`/`profilePhoto.ts`; `deleteRun` sem proteger `D:\Projetos\*`; falta de `will-navigate` | Metacaracteres shell rejeitados; bloqueio de IPs de metadados e validação de origem em `comfy`; `crypto.timingSafeEqual` e allowlist de diretório em `flowIngest`; bloqueio de `.lnk/.url/.jar/.py/.iso/.vhd` e UNC; `protectedDirs` estendido; guarda `will-navigate` em `index.ts` (`ATLAS-QA-005`). |

---

## 2. Proteção de Custos e Isolamento Operacional

- **Gasto real incorrido durante toda a auditoria e estabilização:**
  - **Google Flow:** `0` créditos consumidos (`0` gerações disparadas).
  - **RunPod / ComfyUI:** `US$ 0,00` (`0` Pods criados, `0` volumes modificados).
  - **APIs de Stock (Pexels / Pixabay / Wikimedia):** `0` downloads pagos; apenas leitura/mocks em testes.
- **Travas financeiras endurecidas no código:**
  1. **Teto absoluto RunPod `US$ 1,11/h` (`ATLAS-QA-013`):** bloqueada promoção de GPU `COMMUNITY` para Prioridade 2 com Network Volume (que exige `SECURE` e podia ultrapassar o teto); revalidação de preço força `cloud: 'SECURE'` quando há Network Volume; proibida apropriação de volumes genéricos da conta e de Pods manuais RUNNING do usuário.
  2. **Recuperação de Pods temporários órfãos no boot (`ATLAS-QA-014`):** `recoverOrphanTemporaryPods('boot')` encerra Pods temporários registrados mesmo com `bindingStore` residual pós-crash e respeita estritamente `ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1` / `ATLAS_ISOLATED_TEST_INSTANCE=1`.
  3. **Telemetria honesta de custo (`ATLAS-QA-017`):** GPUs com tarifa ainda pendente exibem `"tarifa pendente"` em vez de `"US$ 0.00/h"`.
  4. **Modalidade `free_only` no Google Flow (`ATLAS-QA-015`):** respeitada de ponta a ponta quando selecionada na produção (`FREE_MODALITY_BECAME_PAID` impede fallback pago silencioso), sem interferir em modelos explicitamente selecionados sob `auto`/`allow_paid`.
  5. **Fail-closed pós-submissão e Watchdog (`ATLAS-QA-008`, `ATLAS-QA-016`):** timeouts HTTP após submissão e entradas `uncertain_needs_reconciliation` (mesmo sem `providerJobId`) jamais reenviam automaticamente em duplicidade; `finalizeRun` libera reservas contábeis puramente locais sem `providerJobId`.
  6. **Barreira Images-First (`ATLAS-QA-007`):** nenhuma GPU RunPod ou vídeo B-roll Flow dispara antes de 100% das imagens obrigatórias da produção passarem na decodificação real de pixels.

---

## 3. Verificação de Fronteiras Proibidas

- **Instalação Oficial (`%LOCALAPPDATA%\Programs\Atlas Studio\Atlas Studio.exe`):** **INTOCADA** — SHA-256 `66D5ED2975264BC1BD1C7984E28E33E22FC9DD3918E3F1B58CB49023B3701DEF` verificado no início e ao final.
- **Banco de Produção Oficial (`%APPDATA%\Atlas Studio\atlas-studio.db`):** **INTOCADO** (0 escritas).
- **Drive legado `E:`:** **0 acessos**, **0 referências** no banco operacional, `storageManagementService.ts` ajustado para `D:` saudável / `E:` desencorajado.
- **Git remoto (`git push` / releases):** **NENHUM** `git push`, tag ou publicação executada.
- **Mídias de usuário (`D:\Canais Youtube`, 18.013 arquivos / 197,48 GB):** **INTOCADO**.
