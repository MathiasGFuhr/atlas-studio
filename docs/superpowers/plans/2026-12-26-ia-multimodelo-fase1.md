# Modelos gratuitos, fase 1: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** guardar chaves da Groq e da Cloudflare, testar cada uma por um serviço local, bloquear o que não pode sair e registrar cada chamada, sem ligar nenhuma função do Atlas a esses modelos.

**Architecture:** o `AiModelsHub`, no processo principal, é a única entrada: aplica os bloqueios, chama o serviço e registra. O serviço é o FreeLLMAPI em versão fixa, empacotado como um arquivo, iniciado sob demanda em `127.0.0.1` e comandado pela entrada padrão. A tela fala só com o Hub, por canais sem texto livre.

**Tech Stack:** Electron 45, Node 24 (`node:sqlite`), TypeScript, React 19, sql.js, esbuild, Vitest e `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-26-ia-multimodelo-fase1-design.md`

## Global Constraints

- Branch `feat/ia-multimodelo`, no worktree `.claude/worktrees/ia-multimodelo`. Sem push, publicação ou instalação oficial.
- Não alterar arquivos do editor, `AiStudioStructuredAiRouter.ts`, `costPolicy/*` nem serviços de Claude, Codex e Antigravity.
- Nenhuma dependência nova no `package.json`. `better-sqlite3` e `sharp` ficam de fora do pacote.
- FreeLLMAPI no commit `13acc91df9319a3911b97bd6b7b0bc68554b21a5`; SHA-256 do pacote `ba7913893ba5b6926dc1a7fc309f801a8b7f64a230be244fc176cd63f26074e3`.
- Provedores: `groq` e `cloudflare`. Modelos: `openai/gpt-oss-20b` e `@cf/openai/gpt-oss-20b`.
- 50 pedidos por dia (dia local) por provedor; pausa de 15 min sem prazo informado; registro por 90 dias; serviço encerra após 10 min parado; catálogo vence em 24 h.
- Pedido, resposta, chave e texto de erro do provedor nunca vão para log, registro, tela ou MCP.
- Testes automáticos usam provedor simulado. Chave real só na Task 9, digitada pelo usuário.
- Textos em português com acentuação. Tela segue `DESIGN.md`: conectado é `success`, texto a partir de 12 px.
- Commits terminam com `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.

## Review Focus

1. **Clique duplo em Testar com 49 usados:** só um pedido sai; o segundo é bloqueado por `daily_limit`. (Task 5)
2. **Trocar ou remover a chave durante um teste:** o teste termina antes; a chave antiga não é usada depois. (Task 5)
3. **Chave colada com espaço ou quebra de linha, ou Cloudflare sem ID da conta:** espaços das pontas são removidos; formato inválido é recusado com o motivo. (Task 3)
4. **Resposta 200 vazia ou malformada:** vira `failed/invalid_response`, não "Conectado". (Task 5)
5. **Sem internet na primeira vez:** a tela diz que o catálogo não foi obtido; nada é enviado e a chave continua salva. (Tasks 4 e 5)

## Fatos medidos que o plano usa

Simulação local de 26/12/2026, com o commit fixo e as respostas dos provedores simuladas:

| Situação | O que o serviço devolve |
|---|---|
| Sucesso | 200, `X-Routed-Via: groq/openai/gpt-oss-20b` |
| Provedor não informa tokens | `usage.estimated: true`: é estimativa, o Atlas grava vazio |
| Chave recusada | 502, `error.code: provider_authentication_failed` |
| Limite | 429, `Retry-After` em segundos |
| Erro ou rede | 502, `error.code: upstream_failed` |
| Banco | `node:sqlite`; iniciou em pasta isolada, sem `node_modules` |
| Envios extras | Cloudflare: consulta de uso em `/client/v4/graphql`. Groq após 401: `GET /openai/v1/models`. Nenhum repete o texto |
| Textos de erro | Ficam em `requests.error`, `request_attempts.error_summary` e `server_logs` |

## Contratos lidos em 26/12/2026

Não achei proibição a uso comercial no plano gratuito de nenhum dos dois. Isto é leitura técnica, não parecer jurídico.

- **Groq:** o Services Agreement (3.1) permite integrar a API à aplicação do cliente; proíbe revenda (6.3) e a política de uso proíbe várias contas para passar do limite. Não treina com o conteúdo sem permissão. A ajuda de cobrança pede pagamento só ao subir para o plano Developer; não garante por escrito que o Free nunca cobra. O limite de 100 pedidos por dia aparece na página, mas não confirmei se é da aba Free.
- **Cloudflare:** 10.000 neurons por dia; no Workers Free, passar disso dá erro, não cobrança. Diz não reter nem treinar com o conteúdo. Token: `Workers AI - Read` e `Workers AI - Edit`. Não achei confirmação de que o `gpt-oss-20b` está no plano Free; ele não consta na lista dos que exigem pagamento. Novo contrato em 15/01/2027: reler antes de publicar.
- **Atlas distribuído a outras pessoas:** cada uma usa a própria conta. O Atlas não leva chave embutida.

## Arquivos

| Arquivo | Responsabilidade |
|---|---|
| `src/shared/aiModels/contracts.ts` | Tipos, provedores, modelos, limites e mensagens |
| `src/main/services/aiModels/admission.ts` | Bloqueios, funções puras |
| `src/main/repositories/aiModelUsageRepository.ts` | Registro |
| `src/main/services/aiModels/AiModelsSecretStore.ts` | Chaves cifradas e estado |
| `scripts/ai-models/host.ts`, `egressFence.ts` | Serviço e cerca de rede |
| `scripts/ai-models/testEntry.ts`, `host.test.mjs` | Provedor simulado e testes do serviço |
| `scripts/prepare-ai-models.mjs` | Baixar, conferir e empacotar |
| `src/main/services/aiModels/ModelServiceManager.ts` | Vida do serviço |
| `src/main/services/aiModels/AiModelsHub.ts` | Entrada única |
| `src/main/ipc/aiModelsHandlers.ts` | Ponte |
| `src/renderer/components/settings/FreeModelsCard.tsx`, `freeModelsView.ts` | Tela |

## Antes da Task 1

- [ ] Conferir pasta e branch. Se o worktree não tiver `node_modules`, rodar `npm.cmd ci` nele. Rodar `node scripts/build-ai-studio-mcp.mjs`.
- [ ] Rodar typecheck e a suíte em `7c4c8bc` e guardar a lista de falhas já existentes, para comparar na Task 8.

---

### Task 1: Contratos e bloqueios

**Files:** Create `src/shared/aiModels/contracts.ts`, `src/main/services/aiModels/admission.ts` · Test `src/main/services/aiModels/admission.test.ts`

**Interfaces, Produces:**

```ts
export type AiProviderId = 'groq' | 'cloudflare'
export type AiDataClass = 'public' | 'internal' | 'confidential'
export type AiBlockCode =
  | 'disabled' | 'provider_not_approved' | 'key_missing' | 'key_rejected' | 'billing_unconfirmed'
  | 'data_class_not_allowed' | 'attachments_not_allowed' | 'model_not_approved' | 'catalog_missing'
  | 'model_unavailable' | 'cost_not_free' | 'daily_limit' | 'paused'
export type AiFailureCode =
  | 'key_refused' | 'rate_limited' | 'provider_error' | 'service_unavailable' | 'timeout' | 'invalid_response'
export type AiReasonCode = AiBlockCode | AiFailureCode | 'unexpected_provider'
export type AiOutcome = 'ok' | 'failed' | 'blocked' | 'diverted'

export interface AiProviderSpec {
  id: AiProviderId; name: string; models: readonly string[]; testModel: string
  allowedClasses: readonly AiDataClass[]; keyUrl: string; privacyUrl: string
}
export const AI_PROVIDERS: Readonly<Record<AiProviderId, AiProviderSpec>>
export const AI_LIMITS: { dailyRequests: 50; defaultPauseMs: 900_000; usageRetentionDays: 90; idleStopMs: 600_000; catalogMaxAgeMs: 86_400_000; requestTimeoutMs: 60_000 }
export function isAiProviderId(value: unknown): value is AiProviderId
export function describeAiReason(code: AiReasonCode): string

// admission.ts
export interface LocalFacts { enabled: boolean; provider: string; hasKey: boolean; keyRejected: boolean; noBillingConfirmed: boolean; dataClass?: AiDataClass; hasAttachments: boolean }
export interface CatalogFacts { provider: AiProviderId; model: string; catalogVersion: string | null; activeModels: readonly string[]; noBillingConfirmed: boolean; usedToday: number; pausedUntil: number | null; now: number }
export function admitLocal(facts: LocalFacts): AiBlockCode | null    // itens 1 a 4 do desenho
export function admitCatalog(facts: CatalogFacts): AiBlockCode | null // itens 5 a 7
```

- [ ] **Step 1: Testes que falham**

```ts
const local = { enabled: true, provider: 'groq', hasKey: true, keyRejected: false, noBillingConfirmed: true, dataClass: 'internal', hasAttachments: false } as const
it.each([
  [{ enabled: false, provider: 'gemini' }, 'disabled'],
  [{ provider: 'gemini', hasKey: false }, 'provider_not_approved'],
  [{ hasKey: false }, 'key_missing'],
  [{ keyRejected: true }, 'key_rejected'],
  [{ noBillingConfirmed: false }, 'billing_unconfirmed'],
  [{ dataClass: 'confidential' }, 'data_class_not_allowed'],
  [{ dataClass: undefined }, 'data_class_not_allowed'],
  [{ hasAttachments: true }, 'attachments_not_allowed'],
  [{}, null],
] as const)('local %j → %s', (change, code) => expect(admitLocal({ ...local, ...change })).toBe(code))

const cat = { provider: 'groq', model: 'openai/gpt-oss-20b', catalogVersion: '2026.12.25', activeModels: ['openai/gpt-oss-20b'], noBillingConfirmed: true, usedToday: 49, pausedUntil: null, now: 1_000 } as const
it.each([
  [{ model: 'openai/gpt-oss-120b' }, 'model_not_approved'],
  [{ catalogVersion: null }, 'catalog_missing'],
  [{ activeModels: [] }, 'model_unavailable'],
  [{ noBillingConfirmed: false }, 'cost_not_free'],
  [{ usedToday: 50 }, 'daily_limit'],
  [{ usedToday: 73 }, 'daily_limit'],
  [{ pausedUntil: 1_001 }, 'paused'],
  [{ pausedUntil: 1_000 }, null],
  [{}, null],
] as const)('catálogo %j → %s', (change, code) => expect(admitCatalog({ ...cat, ...change })).toBe(code))
```

- [ ] **Step 2:** `npx vitest run src/main/services/aiModels/admission.test.ts` → falha por módulo ausente.
- [ ] **Step 3: Implementar.** `admitCatalog` cria um `CostPolicyGate` novo por decisão, operação `ai_models.<provider>`. Só com `noBillingConfirmed` registra evidência `{ kind: 'backend_evidence', classification: 'free_metered', declaredSource: 'backend' }`. Cota: `unit: 'credits'`, `consumed: Math.min(usedToday, 50)`, `limit: 50`, `observedAtMs: now`, relógio injetado. `quota_exhausted` vira `daily_limit`; qualquer outra recusa vira `cost_not_free`.
  - Links: `https://console.groq.com/keys`, `https://console.groq.com/settings/data-controls`, `https://dash.cloudflare.com/?to=/:account/ai/workers-ai` e `https://developers.cloudflare.com/workers-ai/platform/data-usage/`. Abrir cada um no navegador na Task 9.
- [ ] **Step 4:** repetir o comando → passa. `npm.cmd run typecheck` → 0 erros.
- [ ] **Step 5: Commit** `feat(ia): contratos e bloqueios dos modelos gratuitos`

### Task 2: Registro

**Files:** Create `src/main/repositories/aiModelUsageRepository.ts` · Modify `src/main/db/migrations.ts` · Test `src/main/repositories/aiModelUsageRepository.test.ts`, `src/main/db/migrations.test.ts`

**Interfaces, Produces:**

```ts
export interface AiUsageEntry { id: string; createdAt: string; taskId: 'provider.test'; provider: string; requestedModel: string; servedBy: string | null; dataClass: AiDataClass; outcome: AiOutcome; reasonCode: AiReasonCode | null; inputTokens: number | null; outputTokens: number | null; durationMs: number | null; costClass: 'free_metered' | 'unknown' }
export const aiModelUsageRepository: {
  record(entry: Omit<AiUsageEntry, 'id'>): AiUsageEntry
  listRecent(limit?: number): AiUsageEntry[]                 // padrão e teto: 50
  countSentToday(provider: AiProviderId, now: Date): number  // ok, failed e diverted, menos service_unavailable
  purgeOlderThan(cutoffIso: string): number
}
```

`AiUsageEntry` fica em `contracts.ts`, porque a tela o usa.

- [ ] **Step 1: Testes que falham.** `record` grava e devolve `null` em tokens ausentes; `countSentToday` ignora `blocked`, `service_unavailable`, outro provedor e o dia local anterior; `listRecent(500)` devolve no máximo 50, do mais novo ao mais antigo; `purgeOlderThan` apaga só os antigos. Em `migrations.test.ts`: banco com dados na versão anterior mantém as linhas de `scripts` e ganha `ai_model_usage`; rodar a migração duas vezes não falha.
- [ ] **Step 2:** `npx vitest run src/main/repositories/aiModelUsageRepository.test.ts src/main/db/migrations.test.ts` → falha.
- [ ] **Step 3: Implementar.** Antes, `git log --all --oneline -5 -- src/main/db/migrations.ts` e conferir a última versão na pasta principal; usar a seguinte (79, se livre). Passo `{ name: 'ai-model-usage', backup: true, up: applyAiModelUsage }`, com `CREATE TABLE IF NOT EXISTS`, `CHECK (outcome IN ('ok','failed','blocked','diverted'))` e índice em `(provider, created_at)`. `created_at` em ISO UTC; o dia local vira intervalo UTC. Gravar com `requestDatabasePersistSoon()`, com recuo para `persist()`.
- [ ] **Step 4:** repetir → passa.
- [ ] **Step 5: Commit** `feat(ia): registro de uso dos modelos gratuitos`

### Task 3: Cofre e estado

**Files:** Create `src/main/services/aiModels/AiModelsSecretStore.ts` · Test `AiModelsSecretStore.test.ts` ao lado, `src/main/db/automaticBackup.test.ts`

**Interfaces, Produces:**

```ts
export type SaveKeyInput =
  | { provider: 'groq'; apiKey: string; noBillingConfirmed: boolean }
  | { provider: 'cloudflare'; accountId: string; apiKey: string; noBillingConfirmed: boolean }
export interface AiProviderState { noBillingConfirmed: boolean; keyRejected: boolean; pausedUntil: number | null; lastOkAt: string | null; lastFailure: AiFailureCode | null }
export class AiModelsSecretStore {
  constructor(codecFactory?: () => StockSecretCodec | null)
  isEncryptionAvailable(): boolean
  isEnabled(): boolean; setEnabled(value: boolean): void
  saveKey(input: SaveKeyInput): void
  clearKey(provider: AiProviderId): void
  maskedHint(provider: AiProviderId): string | null           // 4 últimos caracteres
  readKeysForService(): { provider: AiProviderId; key: string }[]
  readOrCreateMasterKey(): { key: string; recreated: boolean } // 64 hex
  getState(provider: AiProviderId): AiProviderState
  patchState(provider: AiProviderId, patch: Partial<AiProviderState>): void
}
```

`SaveKeyInput` fica em `contracts.ts`. Reusar o tipo `StockSecretCodec`; não alterar `stockMediaSecretStore.ts`.

- [ ] **Step 1: Testes que falham**

```ts
expect(() => new AiModelsSecretStore(() => codec(false)).saveKey(groq)).toThrow('AI_MODELS_ENCRYPTION_UNAVAILABLE')
store.saveKey({ provider: 'groq', apiKey: '  gsk_abcdefghijklmnop7f3a\r\n', noBillingConfirmed: true })
expect(store.readKeysForService()).toEqual([{ provider: 'groq', key: 'gsk_abcdefghijklmnop7f3a' }])
expect(store.maskedHint('groq')).toBe('7f3a')
expect(allSettingsText()).not.toContain('gsk_abcdefghijklmnop7f3a')
expect(() => store.saveKey({ provider: 'cloudflare', accountId: 'curto', apiKey: 'x'.repeat(40), noBillingConfirmed: true })).toThrow('ID da conta')
expect(() => store.saveKey({ ...groq, noBillingConfirmed: false })).toThrow('Confirme')
```

  Também: Cloudflare vira `accountId:token` na chave do serviço; salvar de novo zera `keyRejected`, `pausedUntil` e `lastFailure`; `clearKey` remove chave e estado; blob que não abre se comporta como chave ausente; `isEnabled()` começa `false`; chave-mestra que não abre é recriada com `recreated: true`; pausa e estado voltam em outra instância. Em `automaticBackup.test.ts`, os três nomes `ai_models_*_enc` não existem na cópia.
- [ ] **Step 2:** `npx vitest run src/main/services/aiModels/AiModelsSecretStore.test.ts src/main/db/automaticBackup.test.ts` → falha.
- [ ] **Step 3: Implementar.** Chaves em `settings`: `ai_models_groq_key_enc`, `ai_models_cloudflare_key_enc`, `ai_models_service_master_enc`, `ai_models_enabled`, `ai_models_state_v1`. Formatos: Groq `^gsk_[A-Za-z0-9_-]{16,}$`; ID da conta `^[a-f0-9]{32}$`; token `^[A-Za-z0-9_-]{30,}$`. A mensagem de erro nunca contém o valor.
- [ ] **Step 4:** repetir → passa.
- [ ] **Step 5: Commit** `feat(ia): cofre das chaves dos modelos gratuitos`

### Task 4: Serviço e sua vida

**Files:** Create `scripts/ai-models/{host,egressFence,testEntry}.ts`, `scripts/ai-models/host.test.mjs`, `scripts/prepare-ai-models.mjs`, `src/main/services/aiModels/ModelServiceManager.ts` · Test `ModelServiceManager.test.ts` ao lado · Modify `scripts/prepare-bundled-runtimes.mjs`

**Protocolo.** Uma linha JSON por mensagem; saídas começam com `@@`.

```ts
type HostIn =
  | { t: 'init'; dbPath: string; masterKey: string; token: string; keys: { provider: AiProviderId; key: string }[] }
  | { t: 'sync'; id: string }
  | { t: 'models'; id: string; provider: AiProviderId }
type HostOut =
  | { t: 'ready'; port: number; catalogVersion: string | null; lastSyncMs: number | null }
  | { t: 'sync'; id: string; ok: boolean; catalogVersion: string | null; lastSyncMs: number | null }
  | { t: 'models'; id: string; models: string[] }
  | { t: 'fatal'; code: 'init_failed' }
```

**Interfaces, Produces:**

```ts
export interface ServiceReply { status: number; servedBy: string | null; retryAfterMs: number | null; errorCode: string | null; content: string | null; inputTokens: number | null; outputTokens: number | null }
export interface ModelService {
  ensureStarted(): Promise<{ catalogVersion: string | null; lastSyncMs: number | null }>
  activeModels(provider: AiProviderId): Promise<string[]>
  syncCatalog(): Promise<{ ok: boolean; catalogVersion: string | null; lastSyncMs: number | null }>
  chat(input: { provider: AiProviderId; model: string; messages: { role: 'system' | 'user'; content: string }[]; maxTokens: number }): Promise<ServiceReply>
  stop(): Promise<void>
}
export class ModelServiceManager implements ModelService {
  constructor(deps: { store: AiModelsSecretStore; dataDir: string; bundlePath: string; spawnImpl?: SilentSpawnSpec['spawnImpl']; fetchImpl?: typeof fetch; idleStopMs?: number })
}
export class ModelServiceError extends Error { readonly code: 'service_unavailable' | 'timeout' }
```

- [ ] **Step 1: Empacotamento.** `prepare-ai-models.mjs` exporta `prepareAiModels(force)`, `isStagedAiModelsValid(dir)` e `AI_MODELS_SPEC`. Baixa o pacote, confere o SHA-256, extrai em pasta temporária e roda `npm ci --ignore-scripts --workspace server --include-workspace-root` (sem omitir opcionais: o esbuild depende deles). Gera com o esbuild instalado ali, ESM, `node20`, minificado, `better-sqlite3` e `sharp` externos e `createRequire` no cabeçalho:
  - `build-runtime/ai-models/service.mjs`, `LICENSE`, `THIRD_PARTY_LICENSES.txt` (licenças dos pacotes do metafile) e manifesto com commit e hash do arquivo;
  - `build-runtime/ai-models-test/service-test.mjs`, a partir de `testEntry.ts`, nunca embarcado.

  `host.ts` importa o FreeLLMAPI pelo prefixo `freellm/`, resolvido por alias do esbuild. `prepare-bundled-runtimes.mjs` chama a função e inclui `aiModels` no `--check-only`.
- [ ] **Step 2: Testes do serviço que falham** (`node --test scripts/ai-models/host.test.mjs`, iniciando `node_modules/electron/dist/electron.exe` com `ELECTRON_RUN_AS_NODE=1`). `testEntry.ts` substitui `globalThis.fetch` antes do host: responde pelos domínios dos provedores conforme `ATLAS_FAKE_MODE` e escreve cada destino em `ATLAS_FAKE_LOG`. O catálogo assinado real, já baixado, é a entrada do teste: o preparo salva resposta e assinatura em `build-runtime/ai-models-test/`, fora do Git. Casos:
  1. Token errado → 401; `GET /`, `GET /api/keys` e `GET /v1/models` com token certo → 404.
  2. Depois do primeiro `sync`, só `groq` e `cloudflare` existem em `api_keys`.
  3. `groq:openai/gpt-oss-20b` com Groq em 500 → nenhum destino da Cloudflare; e o inverso.
  4. Domínio fora da cerca lança `ATLAS_EGRESS_BLOCKED`; `/client/v4/graphql` é barrado e o pedido à Cloudflare ainda responde 200.
  5. 401, 429 com `Retry-After: 120`, falta de `usage` e queda de rede devolvem a tabela de fatos.
  6. Marcadores no pedido, na resposta e no erro não existem em `service.db`, `-wal`, `-shm`, saída ou log até 2 s depois. As chaves também não.
  7. Segundo `init` sem a Cloudflare apaga a chave dela.
  8. Fechar a entrada encerra em até 2 s; matar o pai à força não deixa processo.
  9. Sem rede e sem catálogo: `ready` com `catalogVersion: null` e `sync.ok: false`.
- [ ] **Step 3:** `node scripts/prepare-ai-models.mjs` e o comando de teste → falha, porque o host ainda não atende.
- [ ] **Step 4: Implementar `host.ts` e `egressFence.ts`.** Ordem no `init`: definir `process.env.ENCRYPTION_KEY`; `initDb(dbPath)`; `PRAGMA secure_delete=ON`; `setSetting('keyless_defaults','skip')`; `setSetting('response_cache_enabled','false')`; refazer `api_keys` em uma transação com `encrypt()`; `createApp()`; servidor próprio em `127.0.0.1:0`. Não chamar `startCatalogSync` nem outros agendadores.
  - O servidor próprio confere o token em tempo constante, aceita só `POST /v1/chat/completions` até 256 KB, exige `model` iniciado por `groq:` ou `cloudflare:` e troca o token por `getUnifiedApiKey()` antes de passar ao aplicativo. Um pedido por vez; outro recebe 409.
  - `installEgressFence(getActive: () => AiProviderId | null)` envolve `globalThis.fetch`. Sempre libera `https://api.freellmapi.co/v1/latest`. Com pedido ativo, libera só `POST /openai/v1/chat/completions` e `GET /openai/v1/models` em `api.groq.com`, ou `POST /client/v4/accounts/<32 hex>/ai/v1/chat/completions` em `api.cloudflare.com`. Redirecionamento para fora é barrado (`redirect: 'manual'`).
  - Depois de cada pedido, no `init` e ao encerrar: apagar `request_attempts`, zerar `requests.error`, `clearLogs()` e `PRAGMA wal_checkpoint(TRUNCATE)`. A saída leva só mensagens `@@`; `console.*` vira silêncio.
- [ ] **Step 5:** preparar de novo e repetir → 9 casos passam.
- [ ] **Step 6: Testes do gestor que falham** (`ModelServiceManager.test.ts`, com processo e `fetch` falsos): duas chamadas simultâneas a `ensureStarted` iniciam um processo; o ambiente do filho tem só `SystemRoot`, `TEMP`, `ELECTRON_RUN_AS_NODE`, `NODE_ENV` e `FREEAPI_ENV_PATH`, sem chaves; queda no início tenta uma segunda vez e depois lança `service_unavailable`; queda durante `chat` não reenvia; 60 s sem resposta lança `timeout`; `estimated: true` vira tokens `null`; catálogo com mais de 24 h pede `sync`, e com menos não pede; falha de `sync` com catálogo antigo segue; 10 min parado encerra, com pedido ativo não; chave-mestra recriada apaga `service.db*` antes de iniciar.
- [ ] **Step 7:** implementar sobre `silentProcessManager.spawnManaged` (`process.execPath`, categoria `system`, rótulo "Modelos gratuitos", `stdio: ['pipe','pipe','pipe']`). `FREEAPI_ENV_PATH` aponta para um arquivo inexistente em `dataDir`. `stop()` fecha a entrada e, após 3 s, usa `cancel()`. `service.db` fica em `<getUserDataPath()>/ai-models/`. Pacote: `resources/ai-models/service.mjs` no instalado, `build-runtime/ai-models/service.mjs` no desenvolvimento.
- [ ] **Step 8:** `npx vitest run src/main/services/aiModels` → passa.
- [ ] **Step 9: Commit** `feat(ia): serviço local dos modelos gratuitos`

### Task 5: Hub

**Files:** Create `src/main/services/aiModels/AiModelsHub.ts` · Test `AiModelsHub.test.ts` ao lado

**Interfaces, Consumes:** Tasks 1 a 4. **Produces** (tipos em `contracts.ts`):

```ts
export type AiProviderStatus = 'no_key' | 'key_saved' | 'connected' | 'key_refused' | 'paused' | 'unavailable'
export interface AiProviderView { id: AiProviderId; name: string; status: AiProviderStatus; keyHint: string | null; usedToday: number; dailyLimit: number; pausedUntil: string | null; allowedClasses: AiDataClass[]; keyUrl: string; privacyUrl: string }
export interface AiModelsSnapshot { enabled: boolean; encryptionAvailable: boolean; providers: AiProviderView[]; catalog: { version: string | null; syncedAt: string | null } }
export interface AiTestResult { outcome: AiOutcome; reasonCode: AiReasonCode | null; message: string; snapshot: AiModelsSnapshot }
export class AiModelsHub {
  constructor(deps: { store: AiModelsSecretStore; service: ModelService; usage: typeof aiModelUsageRepository; now?: () => Date })
  getSnapshot(): AiModelsSnapshot                       // nunca inicia o serviço
  setEnabled(value: boolean): Promise<AiModelsSnapshot> // desligar encerra o serviço
  saveKey(input: SaveKeyInput): Promise<AiModelsSnapshot>
  clearKey(provider: AiProviderId): Promise<AiModelsSnapshot>
  testProvider(provider: AiProviderId): Promise<AiTestResult>
  syncCatalog(): Promise<AiModelsSnapshot>
  listUsage(): AiUsageEntry[]
}
```

- [ ] **Step 1: Testes que falham**, com serviço falso que conta chamadas:
  - cada `AiBlockCode`: `chat` com zero chamadas e uma linha `blocked`; nos códigos locais, `ensureStarted` também com zero;
  - sucesso: linha `ok`, `served_by` `groq/openai/gpt-oss-20b`, estado `connected`;
  - `servedBy` `cloudflare/...`, `cache` ou `null` em resposta 200: linha `diverted/unexpected_provider`, `isEnabled()` `false`, serviço encerrado;
  - 502 com `provider_authentication_failed`: `key_refused`, e o teste seguinte é `key_rejected`;
  - 429 com 120 s pausa 120 s; sem prazo, 15 min; nova instância do Hub ainda bloqueia por `paused`;
  - 49 usados e dois `testProvider` simultâneos: uma chamada, uma linha `ok` e uma `daily_limit`;
  - `saveKey` durante um teste espera o teste e depois chama `stop()`;
  - 200 com conteúdo vazio: `failed/invalid_response`;
  - falha de início: `failed/service_unavailable`, sem contar no dia;
  - catálogo ausente: `catalog_missing`, chave mantida;
  - nenhuma chave, pedido ou resposta em `JSON.stringify` de snapshot, resultado e registro.
- [ ] **Step 2:** `npx vitest run src/main/services/aiModels/AiModelsHub.test.ts` → falha.
- [ ] **Step 3: Implementar.** Uma fila de promessas serializa testar, salvar, remover, ligar e atualizar catálogo. Pedido fixo: "Responda apenas: OK", classe `public`, `maxTokens: 512`. `purgeOlderThan` roda após cada início do serviço. Versão e data do catálogo vão para `ai_models_state_v1`, para a tela mostrar sem iniciar o serviço. `syncCatalog` com a chave geral desligada lança erro, porque nada sai desligado.
- [ ] **Step 4:** repetir → passa.
- [ ] **Step 5: Commit** `feat(ia): entrada única dos modelos gratuitos`

### Task 6: Ponte

**Files:** Create `src/main/ipc/aiModelsHandlers.ts` · Modify `src/shared/types.ts`, `src/preload/index.ts`, `src/main/ipc/handlers.ts`, `mocks/mockApi.ts` · Test `src/main/ipc/aiModelsHandlers.test.ts`

**Interfaces, Produces:** `IPC.aiModels` com `getSnapshot`, `setEnabled`, `saveKey`, `clearKey`, `testProvider`, `listUsage`, `syncCatalog`, valores `aiModels:<nome>`; `api.aiModels` com os mesmos nomes e os tipos do Hub; `registerAiModelsHandlers(hub?: AiModelsHub): void`.

- [ ] **Step 1: Testes que falham.** Provedor desconhecido é recusado antes do Hub; `saveKey` recusa campos que não são texto e chave com mais de 512 caracteres; `testProvider('groq', 'texto extra')` chama o Hub só com `'groq'`; erro com a chave no texto chega à tela sem ela; registrar duas vezes não falha.
- [ ] **Step 2:** `npx vitest run src/main/ipc/aiModelsHandlers.test.ts src/main/ipc/ipcRegistrationAudit.test.ts` → falha.
- [ ] **Step 3:** implementar com zod na entrada e registro idempotente, ao lado de `registerLocalEnvironmentHandlers` em `handlers.ts`. O Hub real nasce no primeiro uso. O simulador responde os seis estados.
- [ ] **Step 4:** repetir e `npm.cmd run typecheck` → passa.
- [ ] **Step 5: Commit** `feat(ia): ponte dos modelos gratuitos`

### Task 7: Tela

**Files:** Create `src/renderer/components/settings/FreeModelsCard.tsx`, `freeModelsView.ts` · Modify `src/renderer/pages/SettingsPage.tsx` · Test `freeModelsView.test.ts`, `FreeModelsCard.test.ts`

**Interfaces, Produces:** `FreeModelsCard(): JSX.Element`; `FreeModelsPanel(props: { snapshot: AiModelsSnapshot; usage: AiUsageEntry[]; busy: string | null; on: FreeModelsActions }): JSX.Element`, sem acesso à ponte, para o teste; `providerStatusView(view: AiProviderView): { label: string; tone: 'neutral' | 'success' | 'caution' | 'danger'; icon: LucideIcon }`; `usageRow(entry: AiUsageEntry): { when: string; what: string; provider: string; model: string; tokens: string; time: string; result: string }`.

- [ ] **Step 1: Testes que falham**

```ts
expect(usageRow({ ...ok, inputTokens: 11, outputTokens: 7, durationMs: 812 })).toMatchObject({ what: 'Teste', tokens: '11 / 7', time: '0,8 s', result: 'Respondeu' })
expect(usageRow({ ...ok, inputTokens: null, outputTokens: null, durationMs: null })).toMatchObject({ tokens: '–', time: '–' })
expect(usageRow({ ...ok, outcome: 'blocked', reasonCode: 'disabled' }).result).toBe('Bloqueado: desligado')
expect(providerStatusView({ ...groq, status: 'connected' })).toMatchObject({ label: 'Conectado', tone: 'success' })
```

  Com `renderToStaticMarkup`: rótulos dos seis estados; "Nenhuma função do Atlas usa estes modelos ainda."; "Pode receber: conteúdo público e interno"; Testar desativado só sem chave ou durante outra ação (desligado, ele mostra o bloqueio); Atualizar catálogo desativado quando desligado; campo de chave `type="password"` e `autocomplete="off"`; sem cifragem, Salvar desativado com o motivo.
- [ ] **Step 2:** `npx vitest run src/renderer/components/settings` → falha.
- [ ] **Step 3: Implementar** conforme o esboço do desenho, abaixo dos três painéis da aba `ia`. Texto da confirmação: "Esta conta não tem cartão nem plano pago". Ajuda da Cloudflare: "No painel, abra Workers AI, Use REST API e crie o token. O ID da conta aparece no mesmo lugar." Limpar os campos assim que salvar. Remover usa `ConfirmDialog`. Resultado anunciado em `role="status"`. Links abrem pelo mecanismo externo já usado em `StockMediaSettingsCard`. Registro vazio: "Nenhuma chamada ainda."
- [ ] **Step 4:** testes, `npm.cmd run typecheck` e `.\.agents\skills\impeccable\scripts\impeccable.cmd detect --changed` → sem erro novo.
- [ ] **Step 5:** abrir com o simulador e conferir os seis estados a 1440 e 900 px de largura, só com teclado e com movimento reduzido.
- [ ] **Step 6: Commit** `feat(ia): tela dos modelos gratuitos`

### Task 8: Empacotamento, documentação e portão

**Files:** Modify `scripts/after-pack-bundled-runtimes.cjs`, `scripts/prepare-bundled-runtimes.test.mjs`, `docs/CONTEXTO_ATLAS.md`, `docs/IA_MULTIMODELO_AUDITORIA_2026-12-26.md`

- [ ] **Step 1:** teste que falha: `isStagedAiModelsValid` recusa pasta vazia, commit diferente e arquivo com hash alterado. Implementar e copiar `build-runtime/ai-models` para `resources/ai-models`, com `service.mjs`, `LICENSE` e `THIRD_PARTY_LICENSES.txt` obrigatórios e `service-test.mjs` proibido.
- [ ] **Step 2:** `npm.cmd run runtime:bundle`; `npm.cmd run build`; `npx electron-builder --win dir --publish never`. Iniciar o `service.mjs` de `release/win-unpacked` com o executável empacotado e perfil temporário → `ready`. Não gerar nem publicar instalador.
- [ ] **Step 3:** documentar pasta, canais, tabela, comandos e a regra `provedor:modelo` no contexto do Atlas; atualizar as fases na auditoria.
- [ ] **Step 4:** `node scripts/graphify/mapa.mjs atualizar` e `node scripts/graphify/mapa.mjs impacto --diff`; rodar os testes indicados.
- [ ] **Step 5:** portão do `AGENTS.md`: typecheck, broker, `npm.cmd test -- --maxWorkers=2`, `node --test scripts/ai-models/host.test.mjs scripts/prepare-bundled-runtimes.test.mjs`, build, `check-build-freshness` com `"fresh": true`, smoke com `usableMs` numérico e `errors: []`. Comparar falhas com a mesma suíte em `7c4c8bc`.
- [ ] **Step 6:** `git diff --name-only 7c4c8bc` não lista arquivo protegido.
- [ ] **Step 7: Commit** `chore(ia): empacotamento e documentação dos modelos gratuitos`

### Task 9: Aceite com o usuário

- [ ] **Step 1:** abrir o Atlas com perfil de teste. O usuário cria as contas, sem cartão, e digita as chaves. O agente não vê nem digita chaves.
- [ ] **Step 2:** o usuário clica em Testar na Groq e na Cloudflare. Aceite: "Conectado", `served_by` do provedor certo e uma linha `ok` para cada.
- [ ] **Step 3:** com as duas chaves salvas, desligar e testar → "Bloqueado: desligado". Se o `gpt-oss-20b` for recusado no plano gratuito da Cloudflare, parar e trazer a escolha de outro modelo ao usuário.
- [ ] **Step 4:** procurar as chaves em claro no perfil de teste com um programa que as abre em memória e imprime só `encontrada` ou `não encontrada`.
- [ ] **Step 5:** anotar na auditoria o que foi comprovado e o que não foi. Commit `docs: aceite da fase 1 dos modelos gratuitos`
