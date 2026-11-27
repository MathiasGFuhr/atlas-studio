# ATLAS AI STUDIO — Documento mestre de produto e arquitetura

**Versão 1.9 · 27/11/2026 · Consolidação da Versão Beta em armazenamento permanente saudável (`C:\Projetos\AtlasStudio`, `C:\Projetos\AtlasStudio-Piloto`, `C:\Projetos\FlowPilot-v015` e backup verificável `C:\Projetos\AtlasStudio-Backups\2026-11-26-beta-consolidation\`) · Zero escritas ou dependências de runtime no HDD `D:` · Electron validado com sandbox integral (sem `--no-sandbox`, `webPreferences.sandbox: true`, isolamento completo de `userData` via `app.setPath`) · Otimização financeira Veo 3.1 (download padrão econômico `720p Original` com `0` créditos de upscale + seletor `720p/1080p/4K` com aviso de custo prévio e autorização explícita obrigatória antes de qualquer upscale pago) · Validação E2E de produção nova pelo fluxo da interface `Clipe com IA` (`153/153` suítes, `1020/1020` testes determinísticos + `tsc` `3/3` + `vite build` + `build-ai-studio-mcp`) · PoC-4C (`V03–V05` em `LTX-2.3` preservando `LTX-2.5` manual) preparada e aguardando nova autorização financeira explícita e configuração da credencial RunPod no perfil isolado antes de iniciar GPU**

## Sumário
- 01 | Visão do produto e escopo
- 02 | Experiência do usuário e interface navegável (`Clipe com IA`)
- 03 | Arquitetura, 8 especialistas, Orquestrador Persistente (`v64`), Filas Separadas, Watchdog RunPod e Broker em 3 raias
- 04 | Contratos de ferramentas e integrações (`v2.4` — 38 ferramentas MCP + IPC tipado `window.atlas.aiStudio`)
- 05 | Inteligência musical soberana no master, reconciliação RIFF/PCM, legendas editáveis e `syncOffsetSec` dinâmico
- 06 | Pesquisa aprofundada, originalidade semântica auxiliar e base de conhecimento (`v2.1.1`)
- 07 | Direção artística, liberdade contemplativa e roteiro cinematográfico
- 08 | Motor de Dependências Visuais (`v60`), delegação experimental restrita (`pilot_qc_accepted`), edição seletiva e governança humana
- 09 | Storyboard integral (24+ atributos), perfis desacoplados de workflow de lipsync e capacidade até `15,042 s`
- 10 | Geração audiovisual real: *Atlas Flow Compatibility Engine* (`selector-v6`), `FlowSceneAndBrollService`, `ComfyLipsyncExecutionService` e RunPod Watchdog
- 11 | B-roll Intelligence e PoC-4D real em Veo 3.1
- 12 | Editor inteligente, revisão isolada da timeline nativa e exportação local de preview (PoC-5 parcial)
- 13 | Controle de qualidade honesto por estágio, inspeção multimodal e bloqueio de `final_approved`
- 14 | Persistência (`v64`), segurança multiusuário, revogação auditável (`v62`), reconciliação real pós-reinício e recuperação
- 15 | Roadmap de implementação, matriz de gates, benchmark separado e resultados de regressão (`v1.8`)
- 16 | Registro de decisões (`D01–D23`), riscos mitigados e próximo passo

---

# 01 | Visão do produto e escopo
## A ideia central
O Atlas AI Studio é uma área independente e navegável dentro do Atlas Studio (`/musica/clipe-ia`, item `Clipe com IA` na barra lateral em `Estúdio`) para produção audiovisual musical assistida e automatizada por IA. O usuário importa uma música real (WAV/MP3), fornece a letra oficial e o Style do Suno, escolhe o artista cadastrado, executa análise musical e revisão de legendas, aprova uma proposta criativa, acompanha a Bíblia Visual e o grafo de dependências visuais, gera ou importa manualmente referências/frames/vídeos sob autorização financeira auditável, monta revisões isoladas na timeline nativa (`editor_projects`) e exporta previews locais sem jamais sobrescrever ou degradar o modo manual.

## Dois modos, um único sistema
- **Modo manual:** preservado integralmente (`MusicWorkspace`, `FlowWorkspace`, `EditorView`, `LipsyncWorkspace`), mantendo intactos os projetos legados, o banco de produção e preferências salvas pelo usuário (como `workflowPreset: "ltx-2.5"` e `dryRunStarts: true`).
- **Modo AI Studio (`Clipe com IA`):** reutiliza os repositórios reais (`projectRepository`, `musicRepository`, `editorRepository`, `channelRepository`, `flowImagesRegistry`, `aiStudioRepository`), o protocolo seguro `atlas-media://` (estendido para prévia de `.mp4/.webm/.mov/.m4v` dentro de `projectFolders`), o `FlowPilotHttpProvider` (`selector-v6`) e os templates ComfyUI existentes.
- **Autonomia configurável:** `step_by_step`, `concept_and_refs` e `autonomous_bounded`, com teto financeiro explícito e revogável, sem botão "aprovar tudo" que dispense portões obrigatórios.

## Estado atual da implementação (Revisão v1.9 — 27/11/2026 — Consolidação Beta)
- **Proteção permanente e independência total do disco `D:`:** projeto migrado para **`C:\Projetos\AtlasStudio`** (repositório Git verificado com `git fsck --full`, branch `feat/atlas-ai-studio`), piloto isolado relocado com integridade integral (`0` referências a `D:` ou `scratch`) para **`C:\Projetos\AtlasStudio-Piloto`**, **FlowPilot v0.1.5** clonado e compilado em **`C:\Projetos\FlowPilot-v015`** e fallbacks residuais de runtime para `D:` removidos. Backup independente com bundle Git, banco SQLite, mídias do piloto e manifesto `CHECKSUMS.sha256.txt` mantido em **`C:\Projetos\AtlasStudio-Backups\2026-11-26-beta-consolidation\`**.
- **Abertura segura do Electron (sem `--no-sandbox`):** `src/main/index.ts` habilita `webPreferences.sandbox: true` (preload 100% livre de APIs Node) e isola o diretório Chromium via `app.setPath('userData', ...)` quando `ATLAS_USER_DATA_DIR` está definido; abertura validada sem `--no-sandbox` com `0` bytes em `stderr`, janela ativa e banco de produção (`AppData\Roaming\Atlas Studio\atlas-studio.db`) 100% intocado. Launcher operacional em `scripts/launch-beta-pilot.ps1`.
- **Otimização financeira Veo 3.1 (Prioridade 5):** `FlowPilotHttpProvider.submitVideo` envia `upscale: 'original'` (`720p`, `0` créditos de upscale) por padrão; `FlowSceneAndBrollService` e a aba **Cenas & Jobs** disponibilizam seleção `720p Original / 1080p / 4K`, exibem o custo adicional estimado antes do disparo (`+20` / `+50` créditos), mantêm `Veo 3.1 - Lite [Lower Priority]` e exigem autorização explícita (`authorizePaidUpscale: true`) antes de qualquer upscale pago.
- **Validação beta de produção nova (Prioridade 6) e prontidão PoC-4C (`V03–V05`):** fluxo ponta a ponta de nova produção via `AiStudioProductionOrchestrator` validado por teste automatizado (`153/153` suítes, `1020/1020` testes determinísticos). `V03`, `V04` e `V05` prontas em disco com workflow `LTX-2.3` preservando `LTX-2.5` manual; nenhuma GPU RunPod iniciada antes de nova autorização financeira explícita.

## Marco anterior consolidado (Revisão v1.8 — 26/11/2026)
- **MVP navegável e orquestração persistente concluídos (Migração `v64`):** implementados `AiStudioProductionOrchestrator.ts`, `FlowSceneAndBrollService.ts`, `ComfyLipsyncExecutionService.ts`, `RunpodPilotWatchdog.ts`, handlers IPC validados por Zod com isolamento de ownership (`src/main/ipc/aiStudioHandlers.ts`), ponte tipada `window.atlas.aiStudio` no preload (`src/preload/index.ts`) e interface modular completa em `src/renderer/pages/AiStudioPage.tsx` + `src/renderer/components/aiStudio/*`.
- **PoC-4B real concluída no piloto isolado (`proj-barulho-que-ele-fez-poc35`):** sob delegação experimental restrita `pilot_qc_accepted` para `ref-01 v2` e `ref-02 v2` (mantendo `visuallyApprovedByHuman = false` e `lockedByHuman = false`) e âncora humana travada `ref-09 v1`, foram geradas **`9` novas imagens reais `5376×3024` PNG (`Nano Banana Pro`, `0` créditos Flow)**: `4` referências estritamente necessárias ao trecho piloto (`ref-11-cenario-soleira-c`, `id-narr-osvaldo`, `ref-13-osvaldo`, `ref-16-van-comunitaria`) e `5` frames iniciais de cena (`V02`, `V03`, `V04`, `V05`, `B02`). Todas foram inspecionadas visualmente com `0` defeitos críticos.
- **PoC-4D real concluída em Google Flow Veo 3.1 (`2/3` vídeos):**
  1. `07_Videos/B02_broll_v1.mp4` (`1280×720`, `24 fps`, `7,93 s`, `2.848.170 B`, `Veo 3.1 - Lite [Lower Priority]`, **`0` créditos**): geração real concluída e **recuperada/reconciliada da nuvem sem duplicação** após reinício do servidor durante a fase `downloading` (prova real em produção do gate de recuperação!).
  2. `07_Videos/V02_broll_v1.mp4` (`3840×2160` 4K, `24 fps`, `7,85 s`, `27.539.288 B`, `Veo 3.1 - Lite [Lower Priority]`, **`50` créditos reais debitados pelo download 4K padrão do FlowPilot**, reconciliados integralmente no ledger).
- **PoC-5 parcial entregue (editor nativo + preview local de `36,38 s`):** criada a revisão isolada no editor nativo `d151b2c7-c47e-4a72-b82d-ebb9b990d9ae` (`Barulho Que Ele Fez · Miniclipe Piloto Experimental (7.46s–43.84s)`), preservando integralmente o projeto placeholder original `caf2fa6b-7a7d-47bb-ab5e-25e4b80e96c8`, com áudio master WAV travado, trilhas de vídeo silenciadas e legendas/título editáveis; exportado `09_Exportacao/pilot_miniclip_preview_v1.mp4` (`36,38 s`, `1280×720`, `24 fps`, AAC `256 kbps`, `8.165.431 B`, `SHA-256 27d2f2bec39c…`). O gate `exportKind: 'final_approved'` foi testado ao vivo e **bloqueado com sucesso**. Como o trecho ainda não possui vídeo Lipsync real (PoC-4C bloqueada), PoC-5 é classificada honestamente como **preview parcial experimental**, mantendo o gate final pendente.
- **PoC-4C (ComfyUI LTX-2.3 / RunPod) — `blocked_runpod_dpapi_electron_only`:** serviço real (`ComfyLipsyncExecutionService.ts`) e `RunpodPilotWatchdog.ts` implementados e testados com mocks/unit tests, mas execução externa **não realizada (`not_run`)** neste runner standalone porque a chave `comfyRunpodApiKeyEnc` reside criptografada via Windows DPAPI no perfil Electron de produção (sem `RUNPOD_API_KEY` em ambiente). Em estrita observância às regras de segurança, nenhum contorno de DPAPI foi tentado; US\$ `0,00` gastos e `0` pods iniciados.
- **Autorização do piloto encerrada:** autorização `9276fbf8-fac7-4085-9f7c-d96af998099b` (emitida após revogação atômica de `ac724ae4…` e `202c4077…`) foi **revogada atomicamente ao final** (`2026-11-26T22:38:03.716Z`) preservando todo o histórico (`9/12` imagens, `2/3` vídeos Veo, `50/100` créditos Flow, `0/4` ComfyUI, US\$ `0,00` RunPod).
- **Contingência de hardware em `D:` (`TOSHIBA HDWD110`):** durante a execução, o HDD `D:` apresentou falha física (`Predictive Failure` + `NTFS Event ID 140` + `14x Disk Event ID 51`). Todas as escritas em `D:` foram imediatamente interrompidas para preservar o repositório original (`feat/atlas-ai-studio`, `HEAD b16030f`), e todo o código-fonte, dependências, build, testes e smoke test Electron foram consolidados no espelho verificado em SSD saudável `C:` (`atlas-studio-safe-mirror`).
- **Qualidade, regressão e smoke test Electron verificados:** **`153/153` suítes aprovadas (`1018/1018` determinísticos + `2/2` `FlowPerfBenchmark` = `1019/1019` testes)**, `tsc --noEmit` `0` erros nos 3 alvos (`tsconfig.node.json`, `tsconfig.web.json`, `extensions/atlas-flow-lipsync/tsconfig.json`), `vite build` (`VITE_BUILD=0`) e **smoke test real do binário Electron** (`electron.exe . --no-sandbox` em `ATLAS_USER_DATA_DIR` isolado: `0` erros em stderr, banco criado com `integrity_check = ok`, `0` jobs externos disparados no boot).

---

# 02 | Experiência do usuário e interface navegável (`Clipe com IA`)
Implementada na rota `/musica/clipe-ia` e `/musica/clipe-ia/:runId`, integrada à barra lateral (`AppSidebar.tsx`, seção `Estúdio`) e ao roteador lazy (`App.tsx`) preservando todas as abas do modo manual:
1. **Hub de Produções e Novo Projeto (`AiStudioProjectHub.tsx`):** histórico de execuções com status persistente, duração, artista, contadores e retomada; formulário completo para criar/importar projeto musical (WAV/MP3, letra oficial, Style do Suno, artista cadastrado, formato `IA decide / show / cinematográfico / narrativo / híbrido / estúdio / acústico / documental`, perfil Lipsync `LTX-2.3 / LTX-2.5 / custom` sem alterar config manual, modelos Flow e nível de autonomia).
2. **Direção, Análise e Legendas (`AiStudioDirectionTab.tsx`):** acionamento da análise musical com progresso persistido, visualização de estrutura e alinhamento, **editor de cues de legenda de baixa confiança** com ajuste de início/fim/texto e exportação SRT/JSON, cards comparáveis de propostas criativas com aprovação formal, Bíblia Visual e fontes de pesquisa verificáveis.
3. **Referências Visuais (`AiStudioReferencesTab.tsx`):** galeria conectada ao grafo de dependências com status real (`planned`, `generated_pending_human_review`, `approved`, `revision_required`), visualização ampliada via `atlas-media://`, alerta `staleUpstream`, geração controlada, importação manual local, rejeição com motivo e aprovação/travamento humano explícito.
4. **Cenas, Jobs, QC e Governança Financeira (`AiStudioScenesJobsTab.tsx`):** storyboard cronológico editável com validação determinística de prompts, disparo de frame/B-roll/lipsync ou importação manual de mídia por cena, player real de imagem/vídeo (`AiStudioMediaPreview.tsx`), painel de filas separadas (`flow_image`, `flow_video`, `comfy_lipsync`) com pausa/retomada/cancelamento de pendentes/reconciliação, e painel de autorização financeira com tetos granulares, consumo real vs. teto e botão de revogação imediata.
5. **Entrega, Timeline e Configurações (`AiStudioDeliverySettingsTab.tsx`):** montagem de revisão isolada no editor nativo, atalho `Abrir no editor`, exportação separada de `Preview local experimental` vs. `Exportação final aprovada` (com bloqueio real quando houver pendências), diagnóstico somente-leitura de saúde dos provedores (FlowPilot, RunPod/ComfyUI, Antigravity), leases do watchdog e gestão das memórias (`USER`, `ARTIST`, `PROJECT`).

---

# 03 | Arquitetura, 8 especialistas, Orquestrador Persistente (`v64`), Filas Separadas, Watchdog RunPod e Broker em 3 raias
1. **Orquestrador Persistente (`AiStudioProductionOrchestrator.ts`):** mantém a máquina de estados persistida em `ai_studio_runs.production_state` (`draft`, `analyzing`, `concept_review`, `planning`, `reference_review`, `generating`, `quality_review`, `editing`, `ready_for_review`, `exported`, `paused`, `blocked`, `failed`) com mapeamento compatível com runs legadas (`mapRunStatusToProductionState`).
2. **Filas separadas por provedor (`flow_image`, `flow_video`, `comfy_lipsync`):** respeitam exclusão mútua da sessão Chrome (`acquireFlowSessionLease`), retry técnico limitado (máx. 2 tentativas apenas para `FLOW_SESSION_BUSY`, nunca repetindo submissão incerta), pausa/retomada por run e cancelamento apenas de itens pendentes em fila.
3. **Watchdog independente de GPU (`RunpodPilotWatchdog.ts`):** monitora orçamento e tempo máximo conservador por pod iniciado pelo piloto (`startedByPilot: true`), registra hooks de encerramento de processo (`SIGINT`/`SIGTERM`/`beforeExit`), encerra exclusivamente via `stopPod` com verificação de estado (`desiredStatus`/`status` em `EXITED`/`STOPPED`/`TERMINATED`) e **jamais desliga pods pré-existentes (`startedByPilot: false`)**.
4. **Broker em 3 raias (`atlasCentralBroker.ts`) + Jobs Assíncronos (`v61`) + 8 Especialistas:** preservados integralmente sem duplicação de banco ou arquitetura paralela.

---

# 04 | Contratos de ferramentas e integrações (`v2.4` — 38 ferramentas MCP + IPC tipado)
- **38 ferramentas MCP** (`contracts.ts` + `AtlasToolsExecutor.ts`): 15 `read_only`, 19 `local_persist_safe` (incluindo **`record_pilot_qc_acceptance`** na v2.4) e 4 `paid_external_gate` (`flow_generate_image` conectado a referências e frames de cena, `flow_generate_broll` conectado a Veo 3.1, `comfy_generate_lipsync` conectado a ComfyUI/RunPod com Watchdog, e `runpod_start`), com suporte a tetos cumulativos granulares (`maxFlowCredits`, `maxGeneratedImages`, `maxVeoVideos`, `maxComfyJobs`, `maxRunpodUsd`) e flag opt-in `allowPilotQcDelegation`.
- **IPC Tipado e Seguro (`src/main/ipc/aiStudioHandlers.ts` + `src/preload/index.ts`):** 23 canais validados por Zod no main process, ownership verificado via `accountService.getSession()`, sem exposição de SQL, filesystem arbitrário ou segredos, e push events `aiStudio:runUpdated` e `aiStudio:asyncJobUpdated` com descadastro seguro ao desmontar componentes React.

---

# 05 | Inteligência musical soberana no master, reconciliação RIFF/PCM, legendas editáveis e `syncOffsetSec` dinâmico
- Mantidos integralmente `masterAudioInspector.ts` (`264,600000 s` no chunk `data` PCM de `Barulho_que_ele_fez_master.wav`), `cutPlanner.ts` (separação editorial vs. margens de geração) e `lyricAlignment.ts` (os `16` versos de baixa confiança permanecem marcados para revisão humana e agora são editáveis e exportáveis em SRT/JSON diretamente pela aba `Direção` do `Clipe com IA`).

---

# 06 | Pesquisa aprofundada, originalidade semântica auxiliar e base de conhecimento (`v2.1.1`)
- Preservados integralmente os 8 manuais permanentes, `originalityComparator.ts` (`isAuxiliaryIndicator: true`) e o isolamento das 4 camadas (`CORE`, `USER`, `ARTIST`, `PROJECT`), com consulta, confirmação, descarte e exclusão acessíveis na UI de Configurações do AI Studio.

---

# 07 | Direção artística, liberdade contemplativa e roteiro cinematográfico
- Conceito aprovado `Presença Sem Alarde` (`dbbeb825-11ff-494d-8655-bd762fec88a4`) materializado visualmente no trecho de abertura (`V02`–`V05` + `B02`) com coerência cinematográfica entre performance no alpendre (`ref-09`), soleira (`ref-11`) e narrativa cotidiana de Osvaldo (`ref-13`, `ref-16`), sem microfone nos setores A/C e respeitando a regra de mangas compridas restrita ao escopo `PROJECT`.

---

# 08 | Motor de Dependências Visuais (`v60`), delegação experimental restrita (`pilot_qc_accepted`), edição seletiva e governança humana
- Adicionada em `visualDependencyEngine.ts` a modalidade explícita e restrita **`pilot_qc_accepted`** (`recordPilotQcAcceptanceInGraph`):
  - Exige arquivo em disco com hash SHA-256 conferido, linhagem (`sourceOrigins`) preenchida quando houver ancestrais, `criticalDefectsCount === 0` e caminho de relatório QC registrado.
  - **Nunca** altera `visuallyApprovedByHuman`, `lockedByHuman` nem `status` humano (que permanecem `false`, `false` e `'generated_pending_human_review'`).
  - Desabilitada por padrão em projetos normais; só desbloqueia geração de cena quando o opt-in `pilotQcDelegation` (`enabled && authorizationId && isolatedWorkspaceVerified`) é fornecido explicitamente, propagando `usesExperimentalPilotReferences: true` e bloqueando qualquer exportação `final_approved`.

---

# 09 | Storyboard integral (24+ atributos), perfis desacoplados de workflow de lipsync e capacidade até `15,042 s`
- `ComfyLipsyncExecutionService.ts` consome diretamente `resolveLipsyncWorkflowProfile` e `verifyWorkflowCompilationPreservesFixedParameters` antes de qualquer envio ao ComfyUI, assegurando que apenas os campos dinâmicos permitidos (imagem, áudio, prompt, duração, seed) sejam alterados e sem jamais tocar na configuração manual (`workflowPreset: "ltx-2.5"`, `dryRunStarts: true`).

---

# 10 | Geração audiovisual real: *Atlas Flow Compatibility Engine* (`selector-v6`), `FlowSceneAndBrollService`, `ComfyLipsyncExecutionService` e RunPod Watchdog
1. **Google Flow (`FlowSceneAndBrollService.ts` + `FlowPilotHttpProvider.ts` + `selector-v6`):**
   - Validado ao vivo (`11/11` selftest, `12/12` regras aplicadas).
   - **Correções reais descobertas durante PoC-4D:**
     - Omitida a flag `resolution` no payload de vídeo quando o modelo `Veo 3.1 - Lite [Lower Priority]` não oferece seletor de resolução no popover do Google Flow (`option_not_available: Available: none`), desbloqueando a geração real de vídeos Veo.
     - Corrigido o parser de `FlowPilotHttpProvider.listProjectMedia` para ler a chave real `res.media` (além de `res.items`) e ampliado o timeout de `/media` para `90 s`, viabilizando a recuperação em nuvem pós-reinício sem duplicação.
   - **Descoberta financeira importante (4K upscale no FlowPilot):** `Veo 3.1 - Lite [Lower Priority]` gera vídeo a `0` créditos quando baixado em `original` (`720p`, comprovado em `B02_broll_v1.mp4`), porém o download padrão de vídeo de job do FlowPilot aciona upscale 4K (`3840×2160`) cobrando `50` créditos (comprovado em `V02_broll_v1.mp4`: `15340 -> 15290`, reconciliado integralmente no ledger). Próxima evolução planejada: expor preferência de download `original (720p)` vs `4k` explicitamente no `FlowSceneAndBrollService` antes do download.
2. **ComfyUI / RunPod (`ComfyLipsyncExecutionService.ts` + `RunpodPilotWatchdog.ts`):**
   - Pipeline real completo implementado e testado em unidade (preflight, reserva atômica de `maxComfyJobs` + `maxRunpodUsd`, compilação verificada de `ltx-2.3-ia2v.api.json`, watchdog independente, trim exato pela duração do áudio e `probeVideo`).
   - Em execução fora do processo Electron de produção, o preflight retorna honestamente indisponibilidade da chave API protegida por DPAPI, mantendo o gate fechado.

---

# 11 | B-roll Intelligence e PoC-4D real em Veo 3.1
- Validado o fluxo completo de B-roll narrativo fiel ao roteiro aprovado: cadeia topológica `id-narr-osvaldo` → `ref-13-osvaldo` + `ref-16-van-comunitaria` → frame inicial `B02_frame_v1.png` (`5376×3024`, `0` créditos) → vídeo Veo 3.1 real `B02_broll_v1.mp4` (`1280×720`, `24 fps`, `7,93 s`, `0` créditos, áudio silenciado na timeline), complementado por `V02_broll_v1.mp4` (`3840×2160`, `24 fps`, `7,85 s`, abertura instrumental sem canto).

---

# 12 | Editor inteligente, revisão isolada da timeline nativa e exportação local de preview (PoC-5 parcial)
- `AiStudioProductionOrchestrator.assembleNativeTimeline` cria revisões isoladas em `editor_projects` via commit otimista versionado (`commitEditorTimelineOptimistic`), sem sobrescrever edições manuais nem o plano placeholder anterior (`caf2fa6b-7a7d-47bb-ab5e-25e4b80e96c8`).
- `AiStudioProductionOrchestrator.exportLocalPreview` renderiza MP4 local via FFmpeg (`H.264 yuv420p` 24 fps + áudio master WAV em AAC 256 kbps), aplicando bloqueio estrito quando `exportKind === 'final_approved'` e existirem cenas sem vídeo aprovado, ativos pendentes ou referências sem aprovação visual humana definitiva.

---

# 13 | Controle de qualidade honesto por estágio, inspeção multimodal e bloqueio de `final_approved`
- Todos os ativos gerados no piloto foram inspecionados visualmente (imagens 4K via previews/crops dedicados; vídeos Veo e preview final via `ffprobe` + 4–5 keyframes temporais espaçados), mantendo `approvalStatus = 'pending'` e `lockedByHuman = false` para decisão definitiva do proprietário. Limitações registradas honestamente: inspeção em movimento contínuo e qualidade artística final permanecem sob revisão humana; Lipsync LTX-2.3 ainda não executado.

---

# 14 | Persistência (`v64`), segurança multiusuário, revogação auditável (`v62`), reconciliação real pós-reinício e recuperação
1. **Migração `v64` (`ai-studio-production-orchestrator-and-caps`):** aditiva e não-destrutiva:
   - Estende `ai_studio_runs` (`production_state`, `lipsync_workflow_preset`, `image_model`, `broll_model`, `official_lyrics`, `language`, `pilot_mode`, `editor_project_id`).
   - Estende `ai_studio_approvals` (`max_veo_videos`, `max_comfy_jobs`, `allow_pilot_qc_delegation`).
   - Estende `ai_studio_cost_ledger` (`generated_videos_count`, `comfy_jobs_count`).
   - Cria tabela `ai_studio_scene_assets` com índices para versionamento não-destrutivo de frames, B-rolls e lipsyncs por cena, linhagem, hashes SHA-256, métricas de probe e status de revisão.
2. **Prova real de recuperação pós-reinício:** durante a geração de `B02` (`20261126-170805006-da69`), o processo foi interrompido em estado `downloading` por reinício do servidor. O ledger preservou a reserva em aberto, impediu reenvio cego e permitiu localizar a mídia já concluída no Google Flow (`3ad347b7-0dce-4a95-90bb-c4608e8586a5`), baixá-la e reconciliar o registro com `0` gerações duplicadas.
3. **Estado final das autorizações no piloto isolado:** todas as autorizações do run `run-barulho-que-ele-fez-poc35` encontram-se em estado **`revoked`** (`ac724ae4…`, `4caeab6e…`, `7ae085a3…`, `202c4077…` e `9276fbf8…`), garantindo `0` submissões pagas abertas.

---

# 15 | Roadmap de implementação, matriz de gates, benchmark separado e resultados de regressão (`v1.8`)
- **Fases 01–06 (PoCs 0–3.5) + PoC-4A + PoC-4B (refs v2 + 4 refs piloto + 5 frames reais) + PoC-4D (2 vídeos Veo reais) + MVP UI `Clipe com IA` + Orquestrador `v64`:** **CONCLUÍDOS E VERIFICADOS.**
- **PoC-5 (Miniclipe experimental `36,38 s` + revisão isolada no editor nativo):** **PARCIALMENTE CONCLUÍDA (preview real verificável sem placeholders na renderização, porém com 3 cenas vocais em frame 4K aguardando Lipsync LTX-2.3; gate final mantido pendente).**
- **PoC-4C (Primeiro Lipsync real ComfyUI LTX-2.3):** **`blocked_runpod_dpapi_electron_only` (`not_run` no processo standalone; pronto para disparo autenticado diretamente pela aba `Clipe com IA` dentro do Electron do proprietário).**
- **Regressão integral e validações (`26/11/2026` no espelho seguro `C:`):**
  - Vitest determinístico: **`153/153` suítes (`1018/1018` testes aprovados, `0` falhas)** — inclui a nova suíte `aiStudioAutonomousOrder.test.ts` (`5/5`).
  - Benchmark `FlowPerfBenchmark` (`ATLAS_RUN_PERF_BENCHMARKS=1`): **`2/2` aprovados** (`listProjectSummaries p50 = 3,70 ms / p95 = 5,77 ms`, `workspaceSnapshot p50 = 16,02 ms / p95 = 168,18 ms`, `capabilitiesFullCold = 503,59 ms`, `capabilitiesWarm p95 = 0,04 ms`).
  - Typecheck real (`tsc --noEmit`): **`0` erros nos 3 alvos** (`tsconfig.node.json`, `tsconfig.web.json`, `extensions/atlas-flow-lipsync/tsconfig.json`, corrigidos também os 3 erros prévios de `musicIntelligence.test.ts`).
  - Build de produção (`vite build` + `build-ai-studio-mcp.mjs`): **`EXIT 0`** (`AiStudioPage` `78,68 kB`, `dist-electron/main.js` `3.057,38 kB`, `preload.cjs` `36,47 kB`, `atlas-ai-studio-mcp.mjs` `2,4 MB`).
  - Smoke test Electron local: **`PASS`** (`electron.exe . --no-sandbox` em perfil isolado: vivo por 9s com `0` bytes de stderr, banco `778 KB` com `PRAGMA integrity_check = ok`, `0` jobs externos iniciados no boot).

---

# 16 | Registro de decisões (`D01–D23`), riscos mitigados e próximo passo
- **D01–D22:** mantidas integralmente.
- **D23 (Execução Autônoma v1.0 — Orquestrador `v64`, UI `Clipe com IA`, `pilot_qc_accepted`, PoC-4B/4D/5 parciais e Contingência de Falha Física em `D:`):**
  1. **Congelamento de escrita em `D:` por emergência de hardware:** diante de `Predictive Failure`, `NTFS Event ID 140` e `14x Disk Event ID 51` no HDD `TOSHIBA HDWD110` (`D:`), o repositório foi espelhado integralmente para o SSD saudável `C:` (`atlas-studio-safe-mirror`) com `node_modules` próprio, evitando risco de corrupção ao `.git` e ao trabalho do proprietário em `D:`.
  2. **Delegação experimental restrita `pilot_qc_accepted`:** implementada sem alterar flags de aprovação humana nem permitir `final_approved`, desbloqueando com segurança a cadeia PoC-4B/4D no piloto isolado.
  3. **Correções de produção na integração Veo/Flow:** omitida `resolution` ausente no popover Veo 3.1 Lite e corrigido o parser `media` + timeout `90 s` em `listProjectMedia`, validados em geração real e recuperação pós-reinício sem duplicidade.
  4. **Contabilização honesta do upscale 4K (`50` créditos) e fronteira DPAPI:** o débito real de `50` créditos do download 4K de `V02` foi reconciliado no ledger (`50/100` créditos totais) e a execução ComfyUI/RunPod não contornou o DPAPI do Electron de produção.

## Próximo passo imediato (requer ação humana do proprietário)
1. **URGENTE (Hardware):** fazer backup imediato da unidade **`D:` (`TOSHIBA HDWD110`)** e substituir o disco antes de retornar o repositório para `D:` ou sincronizar as alterações a partir do espelho verificado em `C:`.
2. **Revisão visual humana do piloto:** inspecionar na aba `Clipe com IA` (ou diretamente nos caminhos do relatório final) `ref-01 v2`, `ref-02 v2`, `ref-11`, `id-narr-osvaldo`, `ref-13`, `ref-16`, os 5 frames 4K, os 2 vídeos Veo (`V02` e `B02`) e o preview `09_Exportacao/pilot_miniclip_preview_v1.mp4` (`36,38 s`), decidindo aprovações/travamentos definitivos.
3. **Executar PoC-4C (Lipsync LTX-2.3 para `V03`) dentro do aplicativo Electron aberto:** com a sessão Electron desbloqueando legitimamente a chave RunPod via DPAPI, autorizar nova etapa controlada pela aba `Clipe com IA` para animar `V03` (`06_Imagens/V03_frame_v1.png` + `01_Audio/03_scene_03_gen.wav`, `9,960 s`, `syncOffsetSec = 1,150 s`), realizar QC em movimento e re-exportar o preview piloto com Lipsync + B-roll reais juntos.
