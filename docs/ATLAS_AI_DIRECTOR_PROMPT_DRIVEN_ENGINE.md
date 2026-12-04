# Atlas Studio — Atlas AI Director: Motor Cinematográfico Orientado por Prompt Único

> **Status:** Implementado, validado em testes automatizados e aceitação real pela UI do Editor (3 videoclipes reais + geração/download/importação nativa no Google Flow gratuito + persistência pós-reinício).
> **Data:** 2026-12-04 · **Base canônica:** `D:\Projetos\AtlasStudio-dev` (`codex/desenvolvimento-local`)

---

## 1. Diagnóstico Forense (Fase Zero): Execução Direta vs. Execução Interna no Editor

Antes de qualquer alteração de interface, investigamos a diferença concreta entre enviar um pedido de edição cinematográfica diretamente ao Antigravity/Claude/Codex no terminal e acionar o mesmo pedido pela interface interna do Editor do Atlas Studio.

### 1.1 Comparativo Técnico Comprovado

| Dimensão | Execução Direta (Terminal / Agente Externo) | Execução Interna Anterior no Editor do Atlas | Causa-Raiz Comprovada |
| --- | --- | --- | --- |
| **Acesso MCP às ferramentas Atlas** | Acesso vivo ao servidor MCP (`atlas-ai-studio-mcp.mjs`) conectado ao Broker Central | **Nenhuma configuração MCP** era anexada às invocações do Editor (`ClaudeService`, `CodexService`, `Antigravity`) | `EditorAiDirectorService` chamava apenas `sendAuthorizedPrompt` / `runTurn` sem `--mcp-config` nem `mcp_servers` |
| **Prompt do usuário** | Integral e soberano | Diluído no meio do prompt e subordinado a heurísticas/presets pré-calculados | `buildOpenCreativeDirectorPrompt` colocava o brief heurístico acima da instrução do usuário |
| **Contexto musical e letra** | Leitura integral da música, letra completa e Bíblia Visual | Truncado (`officialLyrics.slice(0, 800)` e `captions.slice(0, 14)`) e limitado a 36 clipes | Cortes rígidos em `EditorAiDirectorService.ts` e `montageLabAndDirector.ts` |
| **Aplicação direta na timeline** | Aplicava alterações imediatamente | Bloqueado em `planOnly` (`appliedToProject: false`) mesmo no modo principal | `AiDirectorLibraryPanel.tsx` lia `settings.defaultEditingDirectorAutonomyMode = 'assisted'` legado do banco e sobrescrevia `'autonomous_direction'` |
| **Expansão Google Flow (vinculado)** | Gerava, baixava e importava vídeos | Planejava cenas (`0/7 aprovadas`), ficava em `phase_a_planning` ou falhava com `FLOW_MODEL_UNAVAILABLE` / `FLOWPILOT_START_FAILED` | (1) Modo `assisted` impedia despacho automático; (2) `FlowExpansionQueueBridge` ignorava catálogo quando `discoveredModels` vinha vazio sob `busyWithRunningJob`; (3) `FlowPilotServiceManager.isHealthy` usava timeout de `800ms`/`1000ms` e apontava fallback para `C:\Projetos\FlowPilot` |
| **Expansão Google Flow (standalone)** | Exigia disparo manual direto no FlowPilot | Falhava em 3 camadas sucessivas em projetos sem `music_project_id` / `ai_studio_runs` (ex.: *Belém foi só o começo*) | (1) `PROJECT_NOT_FOUND` em `FlowSceneAndBrollService` (`projectRepository.get` não consultava `editorRepository.getProject`); (2) violação de FK SQLite em `ai_studio_approvals(run_id)` ao chamar `ensureRunExecutionLedgerAnchor`; (3) `submitBrollVideoAsync` não enviava `flowNewProjectTitle` ao `FlowPilotHttpProvider` |
| **Stock Footage externo** | Pesquisava, baixava e inseria vídeos relevantes | Pesquisava apenas 1 consulta fixa em português (ex.: `"estrada rural amanhecer luz natural"`) com baixa correspondência em Pexels/Pixabay | Fallback hardcoded em `cinematicMemory.ts` e ausência de reformulação bilíngue multi-consulta |
| **Variedade estética / direção** | Cada música ganhava linguagem própria | `isIntimateSacred` (por `"piano"`/`"violão"`) ou `isLiveShow` (por `bpm >= 100`) forçavam `"Contenção & Pureza de Corte"` ou `"Arena Stage Contrast"` | Regras heurísticas amplas demais em `cinematicMemory.ts` e `MontageLabService.ts` que sobrescreviam a decisão da IA |
| **QC e autocorreção** | Inspecionava e corrigia lacunas/erros reais | Scores fixos (`artistIdentity: 92`, `legibility: 90`, `emotionalImpact: 90`) e falhas de lacuna sem headroom não eram fechadas | Constantes hardcoded em `montageLabAndDirector.ts` e ausência de ponte B-roll muda para lacunas sem headroom |

---

## 2. Causas-Raiz Específicas dos Casos Reais Investigados

### 2.1 *Festa no Céu* (`b7605c96-75f8-4757-b11b-3a05d450b9db`)
1. O banco do Piloto guardava `defaultEditingDirectorAutonomyMode = 'assisted'`, forçando `applyNow = false` e `planOnly = true` — deixando 7 B-rolls parados em planejamento sem aprovação nem disparo.
2. A palavra `"piano"` na descrição musical ativava `isIntimateSacred`, fazendo o Montage Lab escolher repetidamente `Contenção & Pureza de Corte` e aplicar stock irrelevante (`"estrada rural amanhecer luz natural"`).
3. As lacunas visuais `25.74s–26.24s` (`0.50s`) e `44.74s–52.60s` (`7.86s`) não tinham headroom disponível nos clipes adjacentes.
4. Sob carga concorrente de Playwright/FFmpeg, `FlowPilotServiceManager.isHealthy(..., 800)` dava falso-negativo e tentava relançar `C:\Projetos\FlowPilot\dist\server\main.js` (caminho anterior à migração para o SSD `D:`).

### 2.2 *Belém foi só o começo* — Standalone (`d96a9b77-a2e1-407c-baca-a89d207b5925`, `music_project_id = null`)
1. `FlowSceneAndBrollService` consultava apenas `projectRepository.get(projectId)` → retornava `PROJECT_NOT_FOUND`.
2. Após resolver o projeto do Editor via `resolveFlowTargetProject`, `submitBrollVideoAsync` chamava `aiStudioRepository.ensureRunExecutionLedgerAnchor` com um `runId` inexistente em `ai_studio_runs`, disparando `SQLITE_CONSTRAINT_FOREIGNKEY` não capturado e congelando a cena em `awaiting_video_queue`.
3. Após proteger a âncora SQLite para projetos standalone, `submitBrollVideoAsync` não passava `flowNewProjectTitle` quando `boundFlowProjectId` era ausente, fazendo o `FlowPilotHttpProvider` rejeitar o envio.
4. A inspeção visual do primeiro frame real gerado no Veo (`07_belem_flow_broll_frame.jpg`) revelou ainda que `bpm >= 100` em `cinematicMemory.ts` classificava *Belém* e *O Muro Caiu* como `isLiveShow` (`"Fotografia de show de arena · palco/plateia"`), induzindo o Veo a gerar um show de arena em vez de plano ambiental/narrativo — corrigido restringindo `isLiveShow` a evidências explícitas de concerto/palco e blindando prompts de B-roll não-vocais com `"no singer, no microphone, no concert crowd"`.

---

## 3. Nova Arquitetura do Atlas AI Director Orientado por Prompt Único

```
[ Painel Atlas AI Director (Atlas Noir) ]
  1. Escolha sua IA (Claude | Codex | Antigravity | Local)
  2. Campo único multilinha de Prompt (soberano e persistido)
  3. CTA único: "Editar videoclipe com <IA>"
        │
        ▼
[ EditorAiDirectorService + editorMcpSession.ts ]
  • Cria sessão MCP efêmera ligada ao Broker Central em processo (65 ferramentas)
  • Injeta --mcp-config (Claude CLI), -c mcp_servers.atlas_editor.* (Codex) e mcpServers (Antigravity)
  • Entrega prompt soberano + letra integral (até 12.000 chars) + Bíblia Visual + até 80 clipes
  • Coleta telemetria real de ferramentas e encerra/revoga token ao finalizar
        │
        ▼
[ OpenCreativeEngineOrchestrator ]
  • Etapa 1–5: Memória Cinematográfica + Media Intelligence + Música + Pesquisa
  • Etapa 6–7: Direção Autoral pela IA escolhida (nunca troca silenciosamente de provedor)
      ↳ authorialDirection, colorGradingPlan, customCompositions, stockQueries, brollProposals
  • Etapa 8: Expansão Google Flow assíncrona e não-bloqueante (CinematicExpansionOrchestrator)
      ↳ Suporte nativo a projetos vinculados e standalone; Veo 3.1 - Lite [Lower Priority] 0 créditos
  • Etapa 9: Stock Footage Engine multi-consulta bilíngue (até 3 clipes distintos, SHA-256 + ledger)
  • Etapa 10: Creative Code Lab / HyperFrames (WebM VP9 Alpha inspecionado)
  • Etapa 11–12: Montage Lab (variant-bespoke preservada) + QC dinâmico honesto + Autocorreção
  • Etapa 13: Persistência atômica (CreativeDirectorSessionStore) + recuperação no boot
```

---

## 4. Nova Experiência de Usuário (Atlas Noir)

Reformulada integralmente em [AiDirectorLibraryPanel.tsx](file:///D:/Projetos/AtlasStudio-dev/src/renderer/components/editor/AiDirectorLibraryPanel.tsx), validada com `impeccable detect --changed` (**0 anti-patterns**) e inspeção visual em `1440×900`:

- **Cabeçalho limpo:** `ATLAS AI DIRECTOR` / `Direção cinematográfica inteligente`, botão de atualização de status e recolhimento do painel sem prejudicar a timeline.
- **Seletor 2×2 de IA:** `[ Claude ]`, `[ Codex ]`, `[ Antigravity ]`, `[ Local ]` exibindo estado real (`CLI` / `Pronto` / `Offline` / `Local`) e sem troca silenciosa quando offline (exibe alerta claro com atalho para Configurações).
- **Prompt protagonista:** campo amplo, confortável, expansível (`Expandir` / `Compactar`), persistido em sessão e em disco no snapshot do diretor.
- **Ação principal única:** `Editar videoclipe com {Claude|Codex|Antigravity|Local}`.
- **Progresso legível:** lista de etapas operacionais reais (`Analisando obra`, `Criando direção`, `Pesquisando mídias`, `Gerando cenas Flow`, `Aplicando cor e títulos`, `Revisão de qualidade`, `Concluído`) sem porcentagens falsas.
- **Complexidade sob demanda:** todas as opções avançadas (`Revisar plano antes`, permissões granulares de Flow/Stock/CodeLab, seletor de modelo, quantidade de B-rolls) e os detalhes técnicos (telemetria MCP, scores, decisões, logs do Montage Lab) residem em drawers recolhidos (`Permissões e configurações avançadas` e `Ver detalhes técnicos`).

---

## 5. Soberania do Prompt, Contrato MCP e Permissões

- **Soberania do prompt:** `MANDATO PRINCIPAL SOBERANO` no topo de `buildOpenCreativeDirectorPrompt` ([montageLabAndDirector.ts](file:///D:/Projetos/AtlasStudio-dev/src/shared/creativeEngine/montageLabAndDirector.ts)); o prompt completo (`userPrompt`), provedor, modelo canônico (`canonicalModelUsed`), permissões autorizadas (`authorizedPermissions`), nota autoral (`authorialDirectionNote`) e `mcpTelemetry` são persistidos no snapshot em [sessionContracts.ts](file:///D:/Projetos/AtlasStudio-dev/src/shared/creativeEngine/sessionContracts.ts).
- **MCP vivo por sessão:** [editorMcpSession.ts](file:///D:/Projetos/AtlasStudio-dev/src/main/services/editor/editorMcpSession.ts) cria um token dedicado no `atlasCentralBroker` ([atlasCentralBroker.ts](file:///D:/Projetos/AtlasStudio-dev/src/main/services/aiStudio/mcp/atlasCentralBroker.ts)), gera arquivo temporário de configuração apontando para `dist-electron/atlas-ai-studio-mcp.mjs` (`ELECTRON_RUN_AS_NODE=1`), registra execução real por token (`getSessionToolEvents`) e revoga credenciais em `cleanup()`.
- **Proteção financeira:** zero fallback pago silencioso em Claude/Codex/Antigravity, zero upscale pago automático (`downloadQuality: 'original'`, `authorizePaidUpscale: false`), política `free_only` respeitada (`FLOW_PAID_FALLBACK_BLOCKED`), zero GPUs RunPod sem autorização explícita.

---

## 6. Expansão Google Flow, Stock Engine, Cor, Tipografia e Autocorreção

- **Google Flow ([FlowSceneAndBrollService.ts](file:///D:/Projetos/AtlasStudio-dev/src/main/services/aiStudio/FlowSceneAndBrollService.ts), [FlowExpansionQueueBridge.ts](file:///D:/Projetos/AtlasStudio-dev/src/main/services/creativeEngine/FlowExpansionQueueBridge.ts), [CinematicExpansionOrchestrator.ts](file:///D:/Projetos/AtlasStudio-dev/src/main/services/creativeEngine/CinematicExpansionOrchestrator.ts), [FlowPilotServiceManager.ts](file:///D:/Projetos/AtlasStudio-dev/src/main/services/flow/video/FlowPilotServiceManager.ts)):**
  - `resolveFlowTargetProject` aceita projetos `projects` e projetos standalone `editor_projects`.
  - Proteção de âncora SQLite quando não há `ai_studio_runs` persistido.
  - Envio explícito de `flowNewProjectTitle` em `submitBrollVideoAsync` quando o projeto não possui `flowProjectId` vinculado; reutilização sem duplicação quando já existe vínculo.
  - Descoberta de modelos unificando `discoveredModels` + catálogo, retentativa com `forceRefresh`, `isHealthy` em `3500ms` com nova tentativa breve, priorização de `D:\Projetos\FlowPilot-v015` e proteção `try/catch` por solicitação.
- **Stock Footage Engine ([stockAndResearch.ts](file:///D:/Projetos/AtlasStudio-dev/src/shared/creativeEngine/stockAndResearch.ts), [StockFootageEngineService.ts](file:///D:/Projetos/AtlasStudio-dev/src/main/services/creativeEngine/StockFootageEngineService.ts), [OpenCreativeEngineOrchestrator.ts](file:///D:/Projetos/AtlasStudio-dev/src/main/services/creativeEngine/OpenCreativeEngineOrchestrator.ts)):**
  - Remoção definitiva do fallback hardcoded `"estrada rural amanhecer luz natural"`; `deriveMusicGroundedStockNeeds` fundamentado na música.
  - Reformulação bilíngue (`buildBilingualStockSearchVariants`) e pontuação narrativa sem ruído de stopwords.
  - Até 4 consultas da IA com download, validação FFmpeg/SHA-256 e inserção não sobreposta de até 3 clipes distintos licenciados por obra.
- **Direção autoral, tipografia, cor e composições ([MontageLabService.ts](file:///D:/Projetos/AtlasStudio-dev/src/main/services/creativeEngine/MontageLabService.ts), [montageLabAndDirector.ts](file:///D:/Projetos/AtlasStudio-dev/src/shared/creativeEngine/montageLabAndDirector.ts), [cinematicMemory.ts](file:///D:/Projetos/AtlasStudio-dev/src/shared/creativeEngine/cinematicMemory.ts)):**
  - `extractDirectorAuthorialOverride`, `extractDirectorColorGradingPlan` e `extractDirectorCustomCompositions` aplicados diretamente na timeline; `brief.visualLanguage` atualizado com a direção real da IA.
  - `variant-restrained` não desfaz composições customizadas nem direção autoral da IA (`variant-bespoke`).
  - Remoção de `'title-neon'` do pool tipográfico e posicionamento inteligente anti-colisão com legendas e rostos vocais (`yPercent`, `showPlate`).
- **QC dinâmico honesto e autocorreção:**
  - Eliminação de notas constantes (`92`/`90`/`90`); cálculo real de legibilidade tipográfica (`QC_TITLE_LEGIBILITY_ISSUE`), lacunas visuais, frames estáticos e efeitos atmosféricos não solicitados.
  - Autocorreção real para lacunas por extensão de headroom e, quando `headroom === 0`, inserção de ponte visual muda não-vocal preservando 100% do áudio master e `syncOffsetSec`.
- **Persistência e recuperação no boot ([CreativeDirectorSessionStore.ts](file:///D:/Projetos/AtlasStudio-dev/src/main/services/creativeEngine/CreativeDirectorSessionStore.ts), [boot.ts](file:///D:/Projetos/AtlasStudio-dev/src/main/boot.ts)):**
  - Gravação atômica por `projectId` em `<userData>/creative-engine/director-sessions/<projectId>.json`.
  - Hidratação automática no `getSessionForProject` e recuperação no boot (`recoverActiveDirectorSessionsOnBoot`).

---

## 7. Matriz de Validação (Separação Honesta)

### 7.1 Testes Automatizados Locais (Sem custo externo)
- `promptDrivenDirectorReformulation.test.ts`: **6/6 aprovados** (soberania do prompt, contrato MCP + broker telemetry, projeto standalone sem `PROJECT_NOT_FOUND`, stock bilíngue, QC dinâmico + ponte B-roll de lacunas, persistência pós-reinício).
- `AiDirectorLibraryPanel.test.ts`: **3/3 aprovados** (nova UI single-prompt Atlas Noir).
- `MontageLabService.test.ts`: **1/1 aprovado** (`biasScore = 0`, prévias A/B/C reais, refinamento limitado).
- `autonomousCinematicBrollExpansion.test.ts`: **40/40 aprovados** (fila global, políticas `free_only`, recuperação sem duplicação, preservação de áudio master/LipSync/legendas/edições manuais, exportação MP4 real).
- `FlowPilotServiceManager.test.ts`: **7/7 aprovados**.
- `EditorAiDirectorService.test.ts` (**11/11**), `claudeProvider.test.ts` (**11/11**), `stockMediaIntegrations.test.ts` (**5/5**), `OpenCreativeEngineOrchestrator.test.ts` (**2/2**), `cinematicMemory.test.ts` (**1/1**), `cinematographicValidationPhase11.test.ts` (**1/1**).
- `impeccable detect --changed`: **0 anti-patterns**.
- Portões obrigatórios (`npm run typecheck`, `build-ai-studio-mcp`, suite completa `npm test -- --maxWorkers=2`, `npm run build`, `check-build-freshness`, smoke isolado `boot-check.mjs`).

### 7.2 Testes Reais com Integrações Externas pela UI Real do Atlas Studio (Perfil Isolado)
Executados em `D:\AtlasStudio-CreativeRuntime\validation-runs\phase7-prompt-director-2026-12-04T22-55-06\` sobre cópia isolada do banco do Piloto (zero alteração do banco operacional), enviando o **mesmo prompt cinematográfico único** pela UI real:

| Videoclipe | IA / Modelo Real | MCP Vivo | Direção Autoral Produzida | Stock Real Baixado & Importado | Composição Alpha | Variante / QC | Expansão Google Flow Real |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Festa no Céu** (`b7605c96-...`) | **Claude CLI** (`claude-opus-5-5`) | Sim (`atlas_editor`, 65 tools) | *"Vigília Âmbar: uma noite que vai acendendo aos poucos"* | **2 vídeos Pixabay** (`jodywhiteley`, `BIGPT`) | 1 WebM VP9 Alpha | `variant-bespoke` · **93/100 aprovado (0 defeitos)** · `88 → 106` clipes | Vínculo reutilizado sem duplicar (`6c2d7159-...`), `Veo 3.1 - Lite [Lower Priority]` |
| **Belém foi só o começo — Standalone** (`d96a9b77-...`, `music_project_id = null`) | **Codex** (`gpt-5.6-sol`) | Sim (`atlas_editor`, 65 tools) | *"Travessia da manjedoura à redenção: início contemplativo até o amanhecer"* | **2 vídeos Pixabay** (`Joe_hackney`) | 1 WebM VP9 Alpha | `variant-bespoke` · **83/100 honesto** (sinalizou 2 congelamentos reais na mídia-fonte) · `73 → 74` clipes | **100% concluído nativamente (0 créditos)**: job `20261204-233358728-1eee`, media `7f2fe29f-...`, `EXP_B01_569f-1_v2.mp4` (`5.59 MB`, 720p24, SHA-256 verificado), **importado e inserido em `2.00s` na faixa `"B-roll Veo (Mudo)"`**! |
| **O Muro Caiu** (`470414f9-...`) | **Claude CLI** (`claude-opus-5-5`) | Sim (`atlas_editor`, 65 tools) | *"A Planta Baixa da Reconciliação"* (bluegrass gospel acústico, cobalto → dourado, Efésios 2.14) | **3 vídeos Pixabay + Pexels** (`ulleo`, `Anastasia Shuraeva`, `caelan`) | 1 WebM VP9 Alpha | `variant-bespoke` · **94/100 aprovado (0 defeitos)** · `66` clipes + auto-upgrade `I04 (Depth 2.5D)` | Desligado conforme teste comparativo |

- **Persistência pós-reinício real (Electron encerrado e relançado):** sessão `oce-b7605c96-75f8-4757-b11b-3a05d450b9db-mx9l5p8l` restaurada automaticamente com todos os **1.106 caracteres do prompt original** reidratados no campo principal, `106` clipes preservados e alerta honesto de reconexão sem troca silenciosa de IA.

### 7.3 Avaliação Artística / Visual
- Screenshots reais (`1440×900`) inspecionados visualmente: layout Atlas Noir limpo, zero corte de texto nos 4 cards de IA, hierarquia focada no prompt e na timeline, toasts refletindo a direção autoral genuína de cada música.
- A inspeção visual do frame extraído do vídeo gerado no Flow (`07_belem_flow_broll_frame.jpg`) permitiu detectar e corrigir imediatamente o viés `"show de arena"` causado por `bpm >= 100` em `cinematicMemory.ts` e reforçar restrições ambientais não-vocais nos prompts fallback de `cinematicExpansion.ts`.

---

## 8. Evidências e Artefatos Registrados

- Relatório JSON Fase 7: `D:\AtlasStudio-CreativeRuntime\validation-runs\phase7-prompt-director-2026-12-04T22-55-06\PHASE7_ACCEPTANCE_REPORT.json`
- Prova ao vivo Google Flow Standalone: `D:\AtlasStudio-CreativeRuntime\validation-runs\phase7-prompt-director-2026-12-04T22-55-06\PHASE7B_LIVE_FLOW_PROOF.json`
- Screenshots reais da UI e frame gerado:
  - `01_festa_01_prompt_ready.png` · `01_festa_03_completed.png`
  - `02_belem_standalone_03_completed.png`
  - `03_muro_caiu_03_completed.png`
  - `05_festa_after_restart_persistence.png`
  - `06_belem_standalone_flow_imported.png`
  - `07_belem_flow_broll_frame.jpg`

---

## 9. Procedimento de Rollback Seguro

Nenhuma migração destrutiva de banco SQLite foi introduzida nesta reformulação. Caso seja necessário reverter:
1. Em `D:\Projetos\AtlasStudio-dev` (ou `D:\Projetos\AtlasStudio-wt-unified`), execute `git revert <commit-da-reformulacao>` (sem `git reset --hard` nem exclusão de dados do usuário).
2. Recompile com `node scripts/build-ai-studio-mcp.mjs`, `npm.cmd run build` e valide `node scripts/check-build-freshness.mjs`.
3. Os arquivos JSON em `<userData>/creative-engine/director-sessions/` são aditivos e ignorados com segurança por versões anteriores.

---

## 10. Limitações Conhecidas e Pontos de Atenção (Honestos)

1. **Chamadas de ferramentas MCP durante o turno único:** O servidor `atlas_editor` (65 ferramentas) fica efetivamente anexado e autenticado durante toda a execução de Claude CLI, Codex e Antigravity; porém, como o orquestrador já injeta letra completa, Bíblia Visual, mapa musical e lista de até 80 clipes no prompt, Claude/Codex frequentemente produzem o plano completo em um único turno sem precisar invocar ferramentas MCP adicionais (`invokedTools: []`), recorrendo a elas quando precisam consultar contexto extra.
2. **Mídias-fonte legadas com congelamento:** Em *Belém foi só o começo Standalone*, dois clipes pré-existentes da timeline possuem frames congelados no arquivo-fonte (`QC_FROZEN_FRAMES_DETECTED`), corretamente reportados pelo QC honesto (`83/100`, `approved: false`) até substituição por novos takes/B-rolls.
3. **Tempo de inicialização de `Antigravity`:** No boot inicial, o status de `Antigravity` pode levar ~2–3s adicionais após `Claude`/`Codex` para transitar de `Offline` para `Pronto` no painel.

