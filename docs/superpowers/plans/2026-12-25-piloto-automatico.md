# Piloto automático do Atlas: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** você entrega uma pasta de músicas e o Atlas produz um clipe por vez até o MP4, com o Claude decidindo no seu lugar e um teto diário de GPU.

**Architecture:** um serviço no processo principal puxa a fila e chama o orquestrador que já existe. Ele só atua nos dois pontos em que o modo `autonomous_bounded` espera uma pessoa: estrutura da música e conceito. Imagens, LipSync, montagem e exportação continuam no pipeline atual.

**Tech Stack:** Electron, React 19, TypeScript, sql.js, Vitest 3. Nenhuma dependência nova.

**Spec:** a seção "O que será entregue" abaixo, vinda da conversa de 25/12/2026.

---

## O que será entregue

| Parte | Comportamento |
|---|---|
| Fila | Você escolhe uma pasta e o canal (cantor). Cada subpasta com um áudio e um `letra.txt` vira um item. |
| Diretor | O Claude revisa os trechos duvidosos, confirma a estrutura e escolhe um dos conceitos. Cada decisão fica registrada com o motivo. |
| Outras IAs | Nada muda na divisão atual: cada etapa usa a IA configurada na produção; Flow gera as imagens e a RunPod faz o LipSync. |
| Limites | Teto diário de GPU em dólar, teto por clipe e máximo de clipes por dia. Sem os três preenchidos, o piloto não liga. |
| Parada | Um clipe com problema vai para "Precisa de você" e a fila segue. Dois seguidos desligam o piloto e avisam. |
| Resumo | A tela mostra, por dia: prontos, gasto estimado, decisões do Claude e o que espera você. |

**Fora desta versão:** criar a música, publicar no YouTube, vigiar a pasta sozinho, mais de um clipe ao mesmo tempo.

- **Música:** as fontes consultadas não mostram uma API pública do Suno, só um programa por convite. Automatizar o site por fora pode violar os termos. Alternativas com API oficial precisam de teste de qualidade em sertanejo/gospel antes de qualquer decisão.
- **YouTube:** o envio pela API oficial é viável e, segundo o Google, projetos não verificados já não ficam presos ao modo privado desde 02/11/2026. Fica para um plano próprio, começando por enviar como privado.

## Decisões que dependem de você

1. **Conceito sem sua aprovação.** O `AGENTS.md` diz que aprovar o conceito é decisão artística sua. O piloto abre uma exceção só para itens da fila. Aprovar este plano autoriza essa exceção; a Tarefa 6 atualiza a regra.
2. **Valores dos tetos.** Você preenche na tela. O Atlas não sugere valor.

## Global Constraints

- Branch `codex/desenvolvimento-local`. Sem push, publicação, instalação oficial ou geração paga durante a implementação.
- Testes com provedores simulados e banco temporário; nenhum teste chama RunPod, Flow ou IA real.
- Pausa explícita do usuário sempre vence: o piloto nunca retoma uma produção pausada.
- As produções que já existiam antes do piloto nunca entram na fila sozinhas.
- O teto vale para o gasto estimado de GPU em `ai_studio_runpod_temp_pods`. Não cobre armazenamento, impostos, créditos do Flow, assinaturas de IA nem lotes manuais da aba LipSync. A tela diz isso.
- Nota de decisão automática começa com `Claude (piloto automático): `; nunca se apresenta como aprovação humana.
- Textos em português; tela segue `DESIGN.md` (Luz ambiente).

## Review Focus

- Atlas fechado no meio de um clipe: ao reabrir, continua o mesmo item, sem criar outra produção (Tarefa 5).
- Claude responde com um conceito que não existe ou fora do formato: o item vai para "Precisa de você", sem escolher por sorteio (Tarefa 4).
- Mesma pasta importada duas vezes: não duplica músicas (Tarefa 2).
- Clipe que atravessa a meia-noite: conta no dia em que a GPU foi contratada (Tarefa 3).
- Projeto excluído ou produção pausada por você: a fila anota e segue, sem recriar nem retomar (Tarefa 5).

## Arquivos

| Arquivo | Responsabilidade |
|---|---|
| `src/shared/autopilot/types.ts` | Tipos usados pelo main e pela tela |
| `src/main/repositories/autopilotRepository.ts` | Fila e configuração no SQLite |
| `src/main/services/autopilot/importSongFolder.ts` | Ler a pasta de músicas |
| `src/main/services/autopilot/dailyGpuBudget.ts` | Quanto ainda pode gastar hoje |
| `src/main/services/autopilot/AutopilotDirector.ts` | Pedir a decisão ao Claude e validá-la |
| `src/main/services/autopilot/AutopilotService.ts` | Puxar a fila, um clipe por vez |
| `src/main/ipc/autopilotHandlers.ts`, `src/renderer/pages/AutopilotPage.tsx` | Tela e comunicação |

---

### Task 1: Registro da GPU da aba LipSync no disco antes de contratar

`writeManagedRunpodLeases` chama `getDb().persist()`, que só agenda a gravação. Uma queda logo após contratar pode deixar a GPU ligada sem registro. É o mesmo defeito já corrigido no Clipe com IA.

**Files:** Modify `src/main/services/comfy/comfyStore.ts`, `src/main/services/comfy/runpod/LipsyncRunpodAutoService.ts` · Test `src/main/services/comfy/runpod/LipsyncRunpodAutoService.test.ts`

**Interfaces:** Produces: `writeManagedRunpodLeases` lança `LOCAL_PERSIST_FAILED` se a gravação falhar.

- [ ] **Step 1:** teste `disco falhou ao gravar o contrato: não chama a RunPod`: com `writeLeases` lançando no estado `creating`, `expect(createPodCalls).toBe(0)` e a preparação rejeita com `/LOCAL_PERSIST_FAILED/`; e teste do store: `expect(flushDatabasePersist).toHaveBeenCalledTimes(1)` depois de `writeManagedRunpodLeases`.
- [ ] **Step 2:** rodar os dois arquivos; o do store falha com 0 chamadas.
- [ ] **Step 3:** no store, trocar `getDb().persist()` por `flushDatabasePersist()`, convertendo o erro em `LOCAL_PERSIST_FAILED`. No serviço, se a gravação de `creating` falhar, retirar esse contrato da lista em memória. Falha ao gravar `active` ou `cleanup` não pode interromper o encerramento da GPU: registrar no log e seguir.
- [ ] **Step 4:** os testes passam. **Step 5:** commit `fix: gravar contrato da GPU do LipSync antes de contratar`.

### Task 2: Fila e importação da pasta

**Files:** Create `src/shared/autopilot/types.ts`, `src/main/repositories/autopilotRepository.ts`, `src/main/services/autopilot/importSongFolder.ts` · Modify `src/main/db/migrations.ts` (v79, `backup: true`) · Test `importSongFolder.test.ts`, `autopilotRepository.test.ts`

**Interfaces — Produces:**

```ts
type AutopilotItemState = 'queued' | 'producing' | 'done' | 'needs_attention'
interface AutopilotItem {
  id: string; ownerUserId: string; channelId: string; title: string
  audioPath: string; lyrics: string; state: AutopilotItemState
  runId: string | null; reason: string | null
  createdAt: string; startedAt: string | null; finishedAt: string | null
}
interface AutopilotConfig {
  enabled: boolean; dailyGpuUsd: number | null; perClipGpuUsd: number | null
  maxClipsPerDay: number | null; consecutiveFailures: number
}
importSongFolder(dir: string): { songs: { title: string; audioPath: string; lyrics: string }[]; skipped: { folder: string; reason: string }[] }
autopilotRepository: {
  enqueue(items: Pick<AutopilotItem, 'ownerUserId' | 'channelId' | 'title' | 'audioPath' | 'lyrics'>[]): number // quantos entraram
  list(ownerUserId: string): AutopilotItem[]
  update(id: string, patch: Partial<Pick<AutopilotItem, 'state' | 'runId' | 'reason' | 'startedAt' | 'finishedAt'>>): void
  getConfig(ownerUserId: string): AutopilotConfig
  saveConfig(ownerUserId: string, config: AutopilotConfig): void // lança se enabled e algum limite for null ou <= 0
}
```

Tabela `autopilot_queue` com `UNIQUE(owner_user_id, audio_path)`; configuração em `app_settings`, chave `autopilot:<ownerUserId>`. O título é o nome da subpasta.

- [ ] **Step 1:** testes: subpasta com `.wav`/`.mp3` e `letra.txt` entra; sem áudio → `skipped` "sem áudio"; dois áudios → "mais de um áudio"; `letra.txt` vazio ou ausente → "sem letra"; `enqueue` da mesma música duas vezes devolve `1` e depois `0`; `saveConfig` com `enabled: true` e `dailyGpuUsd: null` lança; a migração preserva os projetos existentes.
- [ ] **Step 2:** ver falhar. **Step 3:** implementar. **Step 4:** ver passar. **Step 5:** commit `feat(autopilot): fila de músicas e importação de pasta`.

### Task 3: Teto diário de GPU

**Files:** Create `src/main/services/autopilot/dailyGpuBudget.ts` · Modify `src/main/services/aiStudio/RunpodTempPodRegistry.ts` · Test `dailyGpuBudget.test.ts`

**Interfaces — Produces:**

```ts
RunpodTempPodRegistry.sumEstimatedUsdSince(sinceIso: string): number // por created_at; Pod aberto conta pelo tempo decorrido
clipAllowance(config: AutopilotConfig, spentTodayUsd: number, startedToday: number):
  { ok: true; maxRunpodUsd: number } | { ok: false; reason: 'daily_gpu_limit' | 'daily_clip_limit' }
```

O dia começa à meia-noite no horário do computador. `maxRunpodUsd` é o menor entre o teto por clipe e o que sobra no dia; abaixo de US$ 0,50 devolve `daily_gpu_limit`, porque não dá para preparar uma GPU. Como só há um clipe por vez, o teto por produção também garante o teto do dia para o piloto.

- [ ] **Step 1:** testes: teto 10, clipe 4, gasto 0 → 4; gasto 8 → 2; gasto 9,60 → `daily_gpu_limit`; 3 iniciados com máximo 3 → `daily_clip_limit`; Pod criado às 23:50 de ontem não entra na soma de hoje; Pod aberto há 1 h a US$ 0,72/h soma 0,72.
- [ ] **Step 2:** ver falhar. **Step 3:** implementar, reaproveitando o cálculo de `sumEstimatedUsdByRunId`. **Step 4:** ver passar. **Step 5:** commit `feat(autopilot): teto diário de GPU`.

### Task 4: Claude como diretor

**Files:** Create `src/main/services/autopilot/AutopilotDirector.ts` · Test `AutopilotDirector.test.ts`

**Interfaces:** Consumes: `AiStudioStructuredStepRunner.runStructuredStep` com `provider: 'claude'`, `MusicStructureEdit`, `CreativeConceptProposal`. Produces:

```ts
class AutopilotDirector {
  constructor(router: AiStudioStructuredStepRunner)
  reviewStructure(track: MusicTrack, lyrics: string): Promise<{ edits: MusicStructureEdit[]; reason: string }>
  chooseConcept(concepts: CreativeConceptProposal[], lyrics: string, recentTitles: string[]): Promise<{ conceptId: string; reason: string }>
}
```

Só os trechos com `requiresReview` vão para `reviewStructure`; sem nenhum, devolve `edits: []` sem chamar a IA. `recentTitles` traz os conceitos dos últimos 5 clipes do canal, para não repetir ideia. Resposta inválida: uma nova tentativa; depois lança `AUTOPILOT_DIRECTOR_INVALID`. Letra e conceitos entram no prompt como dados, sem ferramentas liberadas.

- [ ] **Step 1:** testes: sem trecho duvidoso, o router não é chamado; edição para um `cutId` inexistente é inválida; `conceptId` fora da lista duas vezes lança `AUTOPILOT_DIRECTOR_INVALID` após exatamente 2 chamadas; resposta válida devolve id e motivo; `provider` é sempre `'claude'`.
- [ ] **Step 2:** ver falhar. **Step 3:** implementar. **Step 4:** ver passar. **Step 5:** commit `feat(autopilot): Claude escolhe estrutura e conceito`.

### Task 5: Serviço que puxa a fila

**Files:** Create `src/main/services/autopilot/AutopilotService.ts` · Modify `src/main/index.ts` (iniciar após o login e a recuperação das produções) · Test `AutopilotService.test.ts`

**Interfaces:** Consumes: Tarefas 2–4 e, do orquestrador, `createProductionRun`, `confirmMusicStructure`, `authorizeProductionBudget`, `approveConcept`, `getWorkspaceSnapshot`. Produces:

```ts
class AutopilotService {
  tick(ownerUserId: string): Promise<void> // a cada 30 s; nunca dois ao mesmo tempo
  setEnabled(ownerUserId: string, enabled: boolean): void
  retry(ownerUserId: string, itemId: string): void // needs_attention → queued; mantém runId se houver
}
```

Cada `tick`, na ordem:

1. Desligado → nada novo começa. Se há item `producing`, ele continua no pipeline normal.
2. Sem item `producing`: aplica `clipAllowance`; se puder, cria a produção com `autonomyLevel: 'autonomous_bounded'`, `startAnalysisOnCreate: true` e `finalizationMode: 'auto_export'`, grava `runId` com gravação obrigatória no disco e chama `authorizeProductionBudget` com `approvedMaxRunpodUsd`. Se o teto falhar, o item vai para `needs_attention` antes de aprovar conceito.
3. Estrutura pendente → `reviewStructure` + `confirmMusicStructure`.
4. Conceitos prontos → recalcula o limite, renova o teto do clipe e chama `chooseConcept` + `approveConcept`, com a nota do diretor.
5. `exported` ou `completed` → `done` e zera as falhas seguidas.
6. Pausado, cancelado, projeto excluído, falha, ou 3 h sem mudar de etapa → `needs_attention` com o motivo. Pausa feita por você não conta como falha.
7. Segunda falha seguida → `enabled: false` e notificação do Windows.

- [ ] **Step 1:** testes com orquestrador simulado: caminho completo de `queued` a `done` na ordem criar → teto → estrutura → conceito; dois `tick` simultâneos criam uma produção; serviço recriado com item `producing` não cria outra; sem saldo no dia nada é criado e o item segue `queued`; produção pausada não é retomada e a próxima música começa; projeto excluído vira `needs_attention`; duas falhas desligam e notificam uma vez; nota começa com `Claude (piloto automático): `.
- [ ] **Step 2:** ver falhar. **Step 3:** implementar. **Step 4:** ver passar. **Step 5:** commit `feat(autopilot): produzir a fila sozinho`.

### Task 6: Tela e documentação

**Files:** Create `src/main/ipc/autopilotHandlers.ts`, `src/renderer/pages/AutopilotPage.tsx` · Modify `src/shared/types.ts` (canais `autopilot:*`), preload, navegação, `AGENTS.md`, `docs/CONTEXTO_ATLAS.md` · Test `autopilotHandlers.test.ts`, `AutopilotPage.test.tsx`

**Interfaces:** canais `autopilot:snapshot`, `autopilot:importFolder`, `autopilot:saveConfig`, `autopilot:setEnabled`, `autopilot:retry`. O dono vem sempre da sessão, nunca da tela.

- [ ] **Step 1:** testes: o botão "Ligar" fica desabilitado até os três limites serem preenchidos; ligar mostra uma confirmação com os três valores e o aviso do que o teto não cobre; "Precisa de você" mostra motivo, "Abrir produção" e "Tentar de novo"; pastas ignoradas aparecem com o motivo; item de outro dono não é listado nem alterado.
- [ ] **Step 2:** ver falhar. **Step 3:** implementar e rodar o detector do Impeccable. **Step 4:** ver passar.
- [ ] **Step 5:** registrar no `AGENTS.md` a exceção do conceito e, no `CONTEXTO_ATLAS.md`, a nova seção.
- [ ] **Step 6:** typecheck, suíte completa, build, `check-build-freshness` e smoke isolado. **Step 7:** commit `feat(autopilot): tela do piloto automático`.

---

## Primeiro uso real

Depende da sua autorização, porque usa GPU paga: uma música, `maxClipsPerDay: 1`, com você acompanhando. Só depois a fila cheia. O computador precisa ficar ligado, sem suspender, com o Atlas aberto e as contas conectadas.
