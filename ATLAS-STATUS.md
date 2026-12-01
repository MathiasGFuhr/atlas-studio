# ATLAS-STATUS — Clipe com IA

Atualizado: 2026-12-01 ~00:10 UTC · branch `feat/atlas-ai-studio` · baseline protegida: tag `baseline-2026-11-30` (`ca3e93e`) · backup E0: `C:\AtlasBackups\E0-2026-11-30`

## Estado atual (Missão Final — primeira produção real)
- Beta piloto aberto com o build `6c30507` (limpo, sem mistura de chunks), depuração só em `127.0.0.1:9333`, PID 2020.
- FlowPilot independente ativo (PID 6220, hook `selector-v6`), iniciado às 18:56 UTC depois de ficar parado desde 16:31 UTC (ver correção `6c30507`).
- "A morte perdeu o trono" agora roda no SSD: `C:\Projetos\AtlasStudio-Piloto\producoes\A Morte Perdeu o Trono` (cópia verificada por SHA256 dos 17 arquivos; original no D intacto; lista em `C:\Projetos\AtlasStudio-Piloto\producoes\A-Morte-SHA256-copia-D-para-C.txt`). Backup do banco antes da troca de caminho: `C:\AtlasBackups\M5-2026-11-30\pre-migracao-a-morte-para-C`.
- Lote de referências de "A morte" retomado às 19:03 UTC (tentativas perdidas por sessão ocupada devolvidas). Em andamento no Google Flow real, Nano Banana 2.1, 0 créditos.
- "Abba, Pai": lote de frames pausado desde 16:31 UTC (`FLOWPILOT_START_FAILED`), B02 em `paused_needs_intervention`. Não retomado. Nenhuma geração nova de Abba.
- Banco de produção inalterado (sha256 `a48421f5…`).

## 1ª validação real LTX-2.5 — 01/12 06:10–06:20 UTC (autorizada pelo usuário)
- Sessão única: Pod temporário `atlas-pilot-temp-ltx25-V01-b155` (RTX PRO 4500 Blackwell, US$ 0,72/h, Network Volume `AtlasStudio-LTX25`); provisionamento ~1,5 min (modelos já no volume); V01 renderizado em ~4,5 min, I01 em ~1,5 min; Pod excluído e confirmado às 06:20:15; 9 min 22 s; custo registrado US$ 0,11.
- QC: V01 e I01 `approved_technical_and_visual` (15 critérios avaliados; duração 11,0 s e 5,79 s; 24 fps; deriva de áudio 40 ms). NÃO avaliados: sincronia voz-boca e articulação labial (V01); sincronia rítmica instrumental (I01) — aguardam avaliação humana.
- Inspeção visual (folha de quadros): V01 canta com articulação intensa, identidade oficial (cabelo longo, barba cheia, cruz no pescoço), microfone abaixo da boca, avanço de câmera plano aberto → close; I01 baixista e baterista tocando, câmera passando pela cabeça do baixo.
- Arquivos: `C:\Projetos\AtlasStudio-Piloto\producoes\A Morte Perdeu o Trono_Videos\V01_lipsync_v1.mp4` e `I01_lipsync_v1.mp4`.
- Estimativa revisada para o restante (17 cenas, ou 18 com V04): ~3,5 min/cena + ~2 min de provisionamento ≈ 62–66 min ≈ US$ 0,75–0,80.
- Informação: em 30/11 20:59–22:17 UTC um lote LTX-2.5 de "Abba, Pai" (18 cenas) foi disparado pela interface do Beta (US$ 0,93), Pod encerrado e confirmado.

## Estado em 01/12 04:05 UTC — portão de GPU aberto (aguardando autorização)
- Build em execução: worktree `C:\Projetos\AtlasStudio-wt-run` em `d538d11` (portão de GPU antecipado, cruz no pescoço por ângulo, QC repetido em falha de ferramenta, frames antes de vídeos Veo Lower Priority). Bundle MCP gerado e incluído no fingerprint.
- Frames 26/27 aprovados (V04 v3 aprovado MANUALMENTE na interface às 22:39 UTC; o QC desse frame foi falha de ferramenta, por isso o plano o bloqueia). B-roll: 4/7 prontos (B01, B03, B04, B05); B02 em geração; B06/B07 nunca renderizados pelo Veo Lower Priority nesta madrugada.
- Cotação real (RunPod, somente leitura): RTX PRO 4500 Blackwell 32 GB, US$ 0,72/h, disponibilidade MEDIUM; alternativas Blackwell Server Edition (0,72, LOW) e RTX 6000 Ada 48 GB (1,09, LOW). Network Volume `AtlasStudio-LTX25` (70 GB, EU-RO-1). Workflow LTX-2.5.
- Lote preparado: 19 cenas (14 vocais, 5 instrumentais), 145,2 s de vídeo a gerar, 19 WAVs de geração criados em `01_Audio`. Estimativa: 12 min de provisionamento + ~76 min de renderização = ~88 min ≈ US$ 1,06 (estimativa operacional, sem teto).
- Proposta da 1ª validação: V01 (vocal, 10,9 s) + I01 (instrumental, 5,7 s) numa única sessão; encerrar o Pod logo após (modelos ficam no Network Volume) para não cobrar durante a avaliação humana; depois o lote restante numa nova sessão.
- Pendência: o build `npm run build` não gera `dist-electron/atlas-ai-studio-mcp.mjs` (script à parte) — incluir no build; teste dedicado da regra "frames antes de vídeos" ainda não escrito.

## Estado em 01/12 02:15 UTC — produção "A morte"
- Beta rodando a partir da worktree limpa `C:\Projetos\AtlasStudio-wt-run` no build `30870ac` (PID 13368, depuração só 127.0.0.1:9334). Motivo: o checkout principal tem trabalho em andamento de outra sessão (Atlas LipSync QC, sem commit) — não compilar o checkout principal até ele ser commitado.
- Referências 17/17 (identidade do cantor com porta nova: look 95, prancha 95, plano geral 90). Storyboard 27 cenas (15 vocais, 5 banda, 7 B-roll), cobertura 0–164,8 s sem lacunas.
- Frames: 23/27 aprovados na 1ª rodada; retomada às 02:12 com B02 (cruz espelhada), V04/V07 (falha da ferramenta de QC, corrigida em `30870ac`) e I04 (enquadramento). B-roll: 4 vídeos prontos; B06/B07 ficaram presos no Veo Lower Priority (30 min) e foram reenfileirados.
- Correção `30870ac`: falha da ferramenta de QC (sem JSON/tempo) repete a avaliação em vez de reprovar a imagem.
- Próximo: frames 27/27 → B-roll 7/7 → portão de GPU (`awaiting_gpu_authorization`) → cotação real (`preparePerformanceBatch`) apresentada ao usuário.

## Concluído nesta missão
- `3da6a50` Modo Autônomo retoma sozinho um lote de frames/B-roll parado (B-roll preso na fila do Flow) após 40 min, até 4 rodadas; só lotes conduzidos pelo orquestrador ou retomados explicitamente pelo usuário.
- `0e0b36d` plano de performances com cotação real somente leitura da RunPod: GPU, preço/h, disponibilidade, Network Volume, minutos de provisionamento/renderização e custo total.
- `06011aa` QC multimodal em movimento das performances (agente Antigravity), integrado à aprovação e à regeneração.
- `6c30507` FlowPilot: parada só conclui quando o processo antigo sai de fato; o novo só é lançado depois; relança uma vez se não subir.

## QC multimodal — capacidade real medida (não presumida)
- Agente Antigravity lê vídeo nativamente, mas a ~1 quadro/s (teste com quadrado piscando a 4 Hz: viu 4 quadros em 4 s).
- Áudio: acertou o bipe real, porém inventou um tom inexistente (medido −91 dB). Nenhum critério de áudio é decidido por ele.
- Avaliado de verdade: identidade início/meio/fim, deriva de identidade, figurino, tatuagens, dentes, olhos, deformações, cenário, câmera, instrumento/mãos (visual).
- NÃO avaliado (registrado como tal): sincronia labial fina e articulação; ritmo da execução instrumental.
- Medição determinística boca × voz prototipada e descartada: áudio de outra cena correlacionou tanto quanto o real (r 0,39 vs 0,15–0,23). Precisaria de detector de pontos faciais e voz isolada.
- Validado sobre clipes LTX reais de "Barulho Que Ele Fez" (V03 v1/v2): 10 quadros, 3 trechos, observações concretas. Ponto de calibração: V03 v1 foi reprovado por humano antes e passa no visual → o motivo humano deve ser lipsync, que este avaliador não enxerga.

## Identidade do cantor — correção sistêmica (`7528621`)
- Causa raiz: prompts e QC usavam o texto legado do cadastro ("barba cheia curta bem aparada", "cabelo levemente ondulado"), que contradiz a CharacterSheet oficial atual (cabelo longo ondulado, barba cheia, olhos verdes, cruz no pescoço esquerdo, tatuagens religiosas nos antebraços). O look entrava como ingrediente sem papel declarado e o QC julgava "identidade" com um único booleano contra o prompt contaminado (aprovava com nota 75).
- Agora: traços extraídos por visão da CharacterSheet oficial (cache por SHA-256, cadastro permanente intocado); trava de identidade no início de todo prompt do cantor (look = só roupa; prancha oficial vence conflito); bloco de identidade obrigatório no QC (semelhança, composição/look, cabelo, barba, olhos, cruz no pescoço, braços) com porta em código (mínimo 85, qualquer traço visível divergente reprova); imagem do cantor nunca editada a partir de versão derivada; aprovações autônomas antigas reabertas na retomada (versões preservadas); card mostra "ID nn" e o detalhe mostra identidade, composição/look e motivo.
- Na produção real (20:52 UTC): a retomada reabriu `ref-01-cantor`, `ref-02-cantor-character-sheet` e `ref-plano-geral-palco` e está regenerando a partir da prancha oficial.

## Backlog aprovado para DEPOIS de "A morte" (ordem combinada com o usuário)
1. Fábrica multiprojeto: fila global persistente do Flow com prioridade; fila global ComfyUI/RunPod com reaproveitamento do Pod entre projetos e autorização conjunta; gerenciador central (filas, GPU, custos reais por projeto, ordem, pausar/retomar/cancelar/priorizar); validação com 3 produções de artistas diferentes. Hoje: filas do orquestrador só em memória, FIFO, sem prioridade; Pod criado/encerrado por lote; `listHub` lista produções sem filas/custos.
2. Distribuição personalizável de cenas no formulário Nova produção: um controle deslizante "LipSync + Banda (ComfyUI LTX-2.5) × B-roll (Flow/Veo)" somando 100%, por QUANTIDADE de cenas (ex.: 40 cenas, 60/40 → 24/16), persistido por produção; o storyboard escolhe quais cenas viram B-roll sem alterar cortes nem reclassificar instrumental como canto; exibir total após a análise musical, distribuição planejada × efetiva e diferenças de arredondamento/restrição musical; não altera produções em andamento. Hoje existe `requested_broll_count` na produção, mas o storyboard não o usa.
3. Seleção do modelo LTX por produção (LTX-2.3 ou LTX-2.5) no formulário Nova produção: workflow, parâmetros, engenharia de prompt, preparo de áudio, modelos/dependências, GPU, validação de compatibilidade e estimativa próprios de cada versão; persistido por produção (a coluna `lipsync_workflow_preset` já existe); sem fallback silencioso entre versões; produções em andamento (A morte = LTX-2.5) inalteradas; QC técnico/visual/lipsync e regeneração para ambos; registrar modelo, workflow, parâmetros e seed de cada vídeo; fila multiprojeto escolhe workflow por projeto e só reaproveita a GPU quando compatível. Substitui a regra global "somente LTX-2.5".
4. Refinamento da performance vocal LTX-2.5 (ver seção acima).

## Refinamento da performance vocal LTX-2.5 (planejado para DEPOIS da validação E2E)
- Auditoria preliminar (só leitura, prompts reais de "Abba, Pai"): o `ltxPrompt` vocal tem ~1.600 caracteres, ~70% sobre cenário/figurino/luz/câmera; o canto é uma frase genérica ("lips articulate naturally"), sem o trecho da letra, sem pausas reais e sem ordem de cantar durante todo o intervalo vocal.
- Duração: `duration = floor(áudio) + 1 s` enviado ao workflow (ex.: 6,62 s → 7 s); o vídeo é cortado na duração exata do áudio e a edição usa a janela a partir do `syncOffsetSec` (ex.: 0,65 s). O trecho final gerado não tem áudio condicionante e é descartado.
- Áudio condicionante: recorte da MIXAGEM completa (voz + instrumentos), não voz isolada — suspeito forte da articulação fraca.
- Plano: (1) gerador global de prompt vocal (performance primeiro: cantar em todos os intervalos vocais, sílabas, vogais sustentadas, vibrato, respirações, pausas com timestamps reais e trecho exato da letra; câmera/emoção secundárias); (2) testes A/B com mesma imagem e seed: prompt atual × prompt de canto × prompt de canto + letra × mixagem vs voz isolada (DSP); (3) sem alterar parâmetros fixos do workflow LTX-2.5; (4) avaliador de lipsync só após provar discriminação em performances reais. Os testes A/B exigem GPU paga → autorização.
- Defeito registrado: o FlowPilot lançado pelo Atlas herda handles do Electron (ex.: socket da porta de depuração 9333). Mitigação atual: Beta reaberto na porta 9334. Correção sugerida: lançar o FlowPilot sem herança de handles.
- Incidente 20:53 UTC: o lote de frames de "Abba, Pai" foi retomado manualmente na interface (única origem possível no código; log `pre_resume_reconciliation`) e gerou o frame B07 + 1 vídeo Veo (0 créditos). Pausado por mim às 21:03 conforme a regra "não retomar Abba"; o vídeo B07 já enviado foi preservado no FlowPilot. Correção `9f72959`: retomada manual não habilita mais retomadas automáticas.

## Atlas LipSync QC — implementado em modo observação (30/11, NÃO commitado, NÃO compilado)
- Documento: `docs/ATLAS_LIPSYNC_QC.md` (seções 7–8); evidência: `docs/lipsync-qc-calibration-v1.json`.
- Instalado (autorização A+B do usuário) em `%LOCALAPPDATA%\AtlasStudio\lipsync-qc` (fora do userData de produção): venv (mediapipe 1.2.3, onnxruntime, numpy), `face_landmarker.task`, StableSyncNet LatentSync-1.6 (openrail++) convertido para 2 ONNX (erro máx. 4e-7 vs torch). Venv descartável de conversão em `C:tlas-qc-convert` (pode ser apagado).
- Pipeline: após o QC técnico/visual de cada versão vocal, `ComfyLipsyncExecutionService` enfileira a avaliação numa fila local independente (CPU, prioridade baixa, persistida, cache por hash vídeo+áudio, sem duplicatas, 2 tentativas). Resultado em `qcReport.lipSyncQc` do asset; painel "QC das performances vocais" na Produção de Mídia (técnico, visual, lipsync, histórico, relatório, abrir vídeo no intervalo).
- Calibração v1 (Abba = calibração, Barulho = validação sem reajuste): 0 falsas aprovações em 80 defeitos sintéticos (±200 ms a 1 s, outra cena, congelado); erro de offset 11 ms médio; 6,6 s de CPU por segundo de vídeo. Barulho V03 v1 (reprovado por humano) → reprovado (boca fechada cantando); V03 v2 → aprovado.
- Sinalizados para revisão humana em "Abba, Pai": V03 v1 (boca ≈ 0,7–1 s atrasada; áudio do vídeo está certo), V05 v1 (caminha enquanto a voz soa), V09 v1 e V10 v1 (boca fechada com voz forte).
- Experimento de prompt A/B/C pronto (`src/shared/aiStudio/ltxVocalPromptExperiment.ts`), fora da produção; testes exigem GPU paga → autorização.
- Modo `enforce` bloqueado até revisão humana dos sinalizados + segundo conjunto de validação.

## Verificação do desenvolvimento (prioridade 4)
- Tarefas com falha na sessão: (1) `ba9cr6tmp` saída 3 = vigia que termina de propósito quando o lote pede atenção (monitoramento, não defeito); (2) `brwmw0wgc` 127 = consulta CDP presa e encerrada por mim — causa real: o FlowPilot lançado pelo Atlas herdou o socket da porta de depuração do Electron (defeito do produto, só afeta depuração; registrado); (3) `bg4y5t46a` 1 = Beta aberto sem porta de depuração (operação); (4) `bohy0zw67` 1 = backup E0 com robocopy (código 1 = cópia OK; 9 em piloto/flowpilot-local = arquivos travados em uso; o banco piloto foi copiado à parte com SHA256); (5–6) execuções antigas da suíte com falhas (timeouts paralelos e o invariante de processos silenciosos) já corrigidas — as 4 últimas suítes completas passaram sem falhas.
- Diff de +192.710 linhas: é `main...HEAD` (68 commits desde a Release 2.0.27, de 27 a 30/11) = o módulo Clipe com IA inteiro (≈148,8 mil código, ≈31,8 mil testes, ≈11,1 mil JSON de catálogo, ≈1 mil docs). Desde a baseline de hoje: +6.306/−218 em 63 arquivos (2.569 de testes). Nada a remover.

## Evidência de continuidade (jobs reais do FlowPilot)
- Cantor: ingrediente = CharacterSheet permanente `charactersheet-20261128150610-42e8a51b.jpg`.
- Felipe Rocha, Marcelo Alves, Rodrigo Lima: fichas oficiais de músico de cada um.
- Todos os jobs: Nano Banana 2.1, `credits=0`.

## Testes
- LipSync QC (30/11): typecheck node/web/extensão OK; 38 testes do módulo + integração real opcional (`ATLAS_REAL_LIPSYNC_QC=1 npx vitest run src/main/services/lipsyncQc/lipSyncQcRealClip.test.ts`, 1 passou em 108 s). Suíte completa: 1.208 OK, 13 falhas = timeouts em 3 arquivos antigos com a CPU ocupada pela calibração; os 3 arquivos isolados passaram (32/32). Build e Beta NÃO refeitos: o Beta piloto (porta 9334) roda deste diretório com produção ativa.
- Typecheck node/web/extensão: OK.
- Suíte completa (19:00 UTC, após `6c30507`): 1.168 passando, 2 opcionais ignorados, 0 falhas. Novos testes desde então rodados por arquivo (QC multimodal 6, cotação 2, orquestrador 21, frames 14).
- Teste opcional com agente real: `ATLAS_REAL_MM_REVIEW=1 npx vitest run src/main/services/aiStudio/performanceMultimodalRealClip.test.ts`.

## Bloqueadores / riscos conhecidos
- B-roll Veo Lite [Lower Priority]: em 30/11, 6 de 18 jobs prontos em 1,4–4 min e 12 estouraram 30 min na fila do Flow. Mitigado pela retomada autônoma limitada (ativa no próximo build).
- Os commits `06011aa`, `0e0b36d`, `3da6a50` ainda NÃO estão no build em execução (`6c30507`). Recompilar só num ponto seguro (nada rodando), por exemplo no portão `awaiting_gpu_authorization`.
- Performances LTX-2.5 exigem autorização de custo do usuário.

## Estado em 20:20 UTC (Missão Operacional)
- Build em execução: `0fc0ddc` (suíte completa 1.178 OK antes do build; fingerprint fresco; Beta PID 13560, depuração 127.0.0.1:9333).
- Referências de "A morte": 16/17 aprovadas, 0 créditos. Pendente só `ref-cenario-persp-2` (lateral esquerda): o Nano Banana copia o enquadramento do cenário principal e inventa monólitos (4 reprovações legítimas do QC).
- Correção commitada e AINDA NÃO compilada: retentativa de perspectiva usa as perspectivas irmãs aprovadas como ingredientes, sem o cenário principal.
- Correções reais desta rodada: perspectivas/prancha/plano geral reprovados não são mais "editados" a partir da versão reprovada (`ef945fe`, `ab94843`, `0fc0ddc`); teto total persistente de B-roll nunca renderizado (`dd8ebbc`).

## Próxima tarefa exata
0. LipSync QC: no próximo ponto seguro (Beta parado), `npm run build` + freshness + abrir o Beta e conferir o painel "QC das performances vocais"; revisão humana de Abba V03/V05/V09 v1/V10; depois calibrar com "A morte".
1. Lote de referências está parado (waiting_human_approval, nada rodando no FlowPilot) = ponto seguro: fechar o Beta (`taskkill /PID 13560`, sem /F), `npm run build`, freshness, reabrir com `-RemoteDebuggingPort 9333`, retomar `resumeReferenceBatch` (scratchpad `expr-resume-refs.js`). Com 17/17 o storyboard e os frames seguem sozinhos.
2. Verificar o storyboard com `expr-verify-storyboard.js` (cobertura, lacunas, classes, ângulos, identidade).
3. (antigo) No primeiro ponto seguro: fechar o Beta com `taskkill /PID <pid>` (sem /F), `npm run build`, `node scripts/check-build-freshness.mjs`, reabrir com `scripts/launch-beta-pilot.ps1 -RemoteDebuggingPort 9333`.
3. Com frames e áudios prontos: `preparePerformanceBatch` → apresentar GPU, preço/h, cenas vocais/instrumentais, tempos, custo, Network Volume e workflow ao usuário. Gerar só após autorização (1 vocal + 1 instrumental primeiro, mesma GPU).

## Motor de Produção Multiprojeto (branch `feat/multiproject-factory` — worktree `C:\Projetos\AtlasStudio-wt-fabrica`)
- Atualizado: 2026-11-30 ~23:57 UTC · base `f061788` (tag protegida `baseline-2026-11-30` preservada; `C:\Projetos\AtlasStudio` intacto para não colidir com o trabalho paralelo de Lipsync QC do Claude Code).
- **Commits locais agrupados (sem push):**
  - `572a19c` `feat(flow): unified error taxonomy, adaptive dispatch governor and preflight cache`
  - `a30dc14` `perf(db): group-commit mutation serializer, bounded checkpoints and SQL role filter`
  - `32afba7` `fix(flow): strict project isolation, evidence-based reconciliation and recoverable downloads`
  - `94d5b6d` `feat(batches): parallel reference DAG pipeline, QC evaluator resilience and non-blocking B-roll priority`
  - `e38b49f` `feat(factory): remove manual generation block, persistent multi-project queues and ComfyUI Pod reuse`
- **Capacidade real auditada do FlowPilot 0.1.5:** concorrência efetiva = `1` (imagem + vídeo compartilham `core/queue.ts` + lock `onPage`/`asJob` em aba única durante todo o render remoto). O `FlowDispatchGovernor` respeita essa capacidade real (inicia em `1`, adapta até `2` somente com evidência estável / suporte reportado, reduz e aplica cooldown em `rate_limit` / `session_busy` / `temporarily_unavailable`), prioriza `manual > batch > background` com aging anti-starvation, faz round-robin justo por projeto e impede que vídeos Veo de até 30 min travem imagens prontas (anti-starvation libera vídeo a cada 8 imagens ou 15 min).
- **Bloqueio de gerações individuais eliminado:** removidas as travas `"Pause o lote antes de disparar gerações individuais manualmente"` no orquestrador e UI; solicitações manuais durante lotes ativos passam por agendamento seguro em 8 passos (exclusão mútua por alvo, associação ao job ativo quando já em andamento sem duplicar, e `requestNewVersion: true` para regeneração explícita preservando a versão ativa).
- **Isolamento, reconciliação e recuperação:** migração aditiva v69 (`ai_studio_production_queues`, `ai_studio_flow_project_bindings`), erro fatal `FLOW_PROJECT_MISMATCH` e remoção do fallback `afterProjects[0]` e da recuperação por contagem; reconciliação por evidência real; `FLOW_DOWNLOAD_FAILED` rebaixa sem novo `POST /jobs`; falhas transitórias e falhas do avaliador de QC (`evaluatorFailure`) não consomem tentativas artísticas nem derrubam o lote.
- **ComfyUI/RunPod multiprojeto (`ComfyMultiProjectQueueCoordinator`):** fila global persistente e sequencial com contratos congelados `ltx-2.3` vs `ltx-2.5` (sem fallback silencioso), reaproveitamento controlado de Pod/GPU/Network Volume entre projetos consecutivos compatíveis (`extendLifetimeForReuse` com teto absoluto), encerramento imediato ao esvaziar a fila elegível e preservação integral de Pods manuais.
- **Validações concluídas (distinção simulado vs real):**
  - `npm run typecheck` (node, web, extensão): **0 erros**.
  - Suíte Vitest completa (`npx vitest run --maxWorkers=4` + `aiStudioOriginalityAndBroker.test.ts` após build MCP): **187/187 arquivos ativos passando (1.231 testes passando, 0 falhas, 3 opcionais de mídia real pulados)**.
  - Benchmarks **simulados** medidos em testes automatizados: chamadas HTTP/imagem `22–24 → 12 cold / 6 cache HIT`; SQLite burst (DB 10,22 MB) `18 → 1` exportações em disco (`6.148 ms → 372 ms`); pipeline paralelo de 4 referências (Flow×QC com `peakFlowInFlight=1`) `1.134 ms → 647 ms` (−42,9%).
  - Build rastreável **real** (`npm run build` + `build-ai-studio-mcp.mjs` + `check-build-freshness.mjs`): `commit=e38b49f`, `source=ed582bd7ca12`, `bundle=24c011bb21bf`, `fresh: true`.
  - Smoke **real** no Electron Beta Isolado (perfil descartável `%TEMP%`, porta CDP `9339`, sem tocar Piloto/Produção): boot limpo (`build e38b49f`), banco v69 criado (`872 KB`), ponte `window.atlas.aiStudio.getFactoryStatus()` validada via IPC real sem erros.
- **Integração segura com `feat/atlas-ai-studio`:** quando o Claude Code concluir/commitar as alterações pendentes em `C:\Projetos\AtlasStudio`, revisar o merge de `feat/multiproject-factory` (sobreposição restrita a `ComfyLipsyncExecutionService.ts` e `ATLAS-STATUS.md`, ambas aditivas — `ltxPerformancePromptEngine.ts` foi nomeado separadamente de `ltxVocalPromptExperiment.ts` para evitar colisão), rodar `typecheck` + `vitest` + `build` num ponto seguro (sem produções ativas).

## Missão Autônoma de Estabilização, Qualidade e Produtividade (branch `feat/multiproject-factory` — worktree `C:\Projetos\AtlasStudio-wt-fabrica`)
- Atualizado: 2026-12-01 ~00:45 UTC · base `f061788` · tag protegida `baseline-2026-11-30` (`503c4cf`) preservada · `C:\Projetos\AtlasStudio`, `C:\Projetos\AtlasStudio-Piloto`, `C:\Projetos\FlowPilot-v015` e banco de produção `%APPDATA%\Atlas Studio` intactos.
- **Commits locais adicionados nesta rodada (13 commits totais na branch, sem push):**
  - `862b470` `feat(identity,flow): generic artist/musician identity hierarchy and per-stage Flow timing telemetry`
  - `6ab968e` `feat(ltx): specialized 12-mode LTX prompt engine, conditioning audit, A/B/C/D experiment plan and video provenance metadata`
  - `ecb1430` `feat(ltx): operational LTX-2.3 vs LTX-2.5 catalog and strict per-production workflow selection`
  - `2adc339` `feat(storyboard): custom scene-count distribution (ComfyUI % vs B-roll %) and additive v70 migration`
  - `1d63ffc` `feat(ui,perf): New Production LTX selector, scene-count % slider, planned vs effective badge and visibility-aware polling`
  - `5e1e292` `test(e2e,stress): full zero-cost FFmpeg pipeline verification and 21-case multi-project stress suite`
  - `0eaa0d0` `fix(ltx): accept unambiguous legacy LTX-2.3/2.5 preset slugs without cross-version fallback`
- **Funcionalidades concluídas nesta missão:**
  - **Telemetria por etapa do Google Flow (`flowStageTimings.ts`):** medição granular separada de `promptPrepMs`, `ingredientsPrepMs`, `uploadMs`, `providerWaitMs`, `generationMs`, `downloadMs`, `qcMs` e `persistMs` (p50/avg/max por etapa e por alvo), exposta via IPC em `getFactoryStatus().flowStageTimings`.
  - **Hierarquia genérica de identidade visual (`singerIdentityLock.ts`, `singerIdentityTraits.ts`):** 7 níveis explícitos (CharacterSheet/BandSheet > traços permanentes e instrumentos oficiais > look da produção > cenário > composição > ângulo > luz), agnóstica de artista/gênero (sem hardcode de barba/tatuagem/Daniel) + trava e porta de QC em código para músicos/banda (`evaluateMusicianIdentityGate`).
  - **Engenharia de prompt especializada para LTX (`ltxPerformancePromptEngine.ts`, `AiStudioStoryboardService.ts`, `ComfyLipsyncExecutionService.ts`):** 12 modos determinísticos (`singing`, `speech`, `vocalise`, `duet`, `choir`, `vocal_pause`, `drums`, `electric_guitar`, `acoustic_guitar`, `bass`, `violin`, `other_instrument`), performance em primeiro plano com timestamps vocais reais (sem frases genéricas como `"lips articulate naturally"` nem `[colchetes]`), suporte experimental opt-in à letra estritamente em `singing|speech|duet` no LTX (bloqueado em Veo/Flow/instrumentais), auditoria de condicionamento, plano controlado A/B/C/D pronto sem executar GPU paga (`requiresPaidGpuAuthorization: true`) e metadados de proveniência por vídeo (`workflowPreset`, `workflowTemplateSha256`, `fixedParametersDigest`, `seed`, `injectedDurationSec`, `audioConditioningMode`).
  - **Atlas LipSync QC (Seção 10):** já implementado e calibrado pelo Claude Code em modo observação no checkout principal `C:\Projetos\AtlasStudio` (MediaPipe + StableSyncNet ONNX, 38 testes, 0 falsas aprovações em 80 defeitos sintéticos) — **não duplicado nem sobrescrito**.
  - **Seleção individual LTX-2.3 × LTX-2.5 por produção (`ltxVersionCatalog.ts`):** catálogo verificado em tempo de execução (`ltx-2.5`: 6 modelos / 41,82 GiB / HF_TOKEN; `ltx-2.3`: 5 modelos / 42,96 GiB / público), validação estrita `assertSupportedLtxPreset` sem fallback silencioso (com retrocompatibilidade para slugs legados inequívocos como `ltx23_rtx_pro_4500` → `ltx-2.3`), `preparePerformanceBatchPlan` dinâmico sem hardcode `ltx-2.5`, produções existentes preservadas.
  - **Distribuição personalizável de cenas por QUANTIDADE (`sceneDistribution.ts`, migração aditiva SQLite v70):** controle deslizante `ComfyUI LipSync + Banda %` × `B-roll Google Flow/Veo %` (soma sempre 100%, suporta 0%–100% incluindo 100/0, 0/100, 50/50, 60/40; nunca pede duração da música; nunca força canto em trecho instrumental; respeita teto de 7,8 s do Veo em 100% B-roll), persistido em `ai_studio_runs` (`requested_comfy_scene_percent`, `requested_broll_scene_percent`, `production_config_json`) e exibido no Storyboard como **Planejado × Efetivo**.
  - **Modal "Nova produção" e desempenho da UI (`StudioCreationWizardModal.tsx`, `studioDomain.ts`, `AiStudioPage.tsx`):** todos os 9 formatos editoriais separados de estilo, controle deslizante %, modalidade de custo Flow, seletor LTX-2.3/LTX-2.5 + GPU preferida + Network Volume; `AiStudioPage` com `loadRun` single-flight, coalescência de eventos IPC (220 ms) e pausa de polling quando a aba/janela está oculta.
- **Validações executadas (separação estrita entre REAL e SIMULADO):**
  - **Reais (código compilado, FFmpeg/ffprobe, SQLite e Electron em disco):**
    - `npm run typecheck` (node + web + extensão): **0 erros**.
    - Build rastreável (`npm run build` + `build-ai-studio-mcp.mjs` + `write-build-info.mjs` + `check-build-freshness.mjs`): **`commit=0eaa0d0`**, `source=c3806f1a484d`, `bundle=01673994bc52`, **`fresh: true`**.
    - Pipeline E2E com **FFmpeg/ffprobe reais** (`fullPipelineAndStress.test.ts`): 2 produções simultâneas (`Alpha` em `ltx-2.5` + `Beta` em `ltx-2.3`, WAVs 12,0 s e MP4s gerados localmente via FFmpeg, custo R$ 0) montadas com `syncOffsetSec = 0,5 s`, cobertura 100% sem lacunas e exportadas em paralelo para 2 MP4s independentes (`hasAudio: true`, duração ~12,0 s verificada via `ffprobe`).
    - Electron Beta **real** em perfil isolado descartável (`%TEMP%`, CDP `9339`, sem tocar Piloto/Produção): boot limpo (`build 0eaa0d0`), `window.atlas.aiStudio.getFactoryStatus()` (`flowGovernor`, `comfyQueue`, `flowStageTimings`), `window.atlas.aiStudio.listHub()` (`ltxVersions`: `['ltx-2.5', 'ltx-2.3']` operacionais), banco SQLite `876 KB` com `PRAGMA integrity_check = ok` e colunas v70 presentes; processo e diretório descartável limpos ao final.
  - **Simulados / Regressão automatizada (mocks explícitos de FlowPilot/RunPod, 0 créditos pagos, 0 GPU paga):**
    - Suíte Vitest completa (`npx vitest run --maxWorkers=4`): **193/193 arquivos ativos passando (1.246 testes passando, 0 falhas, 2 arquivos opcionais de mídia real pulados)**.
    - Suíte de estresse multiprojeto (`fullPipelineAndStress.test.ts` + `multiProjectFactory.test.ts`): 10 projetos cadastrados, 5 enfileirados em paralelo, 2 simultâneos com governador justo, pausa/retomada isolada, rate-limit backoff, QC genérico de identidade, fila ComfyUI 3 projetos (2× `ltx-2.5` reutilizando Pod + 1× `ltx-2.3` forçando teardown e novo Pod + 0 GPU ociosa), recuperação de Pod órfão preservando Pod manual e persistência SQLite pós-reinício.
- **Pendências que exigem autorização explícita do usuário ou integração posterior:**
  - Merge controlado de `feat/multiproject-factory` em `feat/atlas-ai-studio` após o Claude Code concluir/commitar seu trabalho de LipSync QC em `C:\Projetos\AtlasStudio`.
  - Testes comparativos A/B/C/D reais de prompt vocal + voz isolada em GPU paga (`buildLtxControlledAbcdPlan`, requer autorização de custo RunPod).
  - Validação ao vivo em produção piloto com FlowPilot real + RunPod real em janela segura sem produções concorrentes.

## Missão Complementar de Qualidade Cinematográfica e Inteligência Operacional (branch `feat/multiproject-factory` — worktree `C:\Projetos\AtlasStudio-wt-fabrica`)
- Atualizado: 2026-12-01 ~01:22 UTC · commits incrementais desta etapa (`5c88ed7..21c66ba`, total 20 commits locais na branch desde `f061788`, sem `push`).
- **Commits locais adicionados:**
  - `5c88ed7` `feat(cinema): cinematographic director, DoP & stage spatial map, musical editing rhythm and 8-purpose prompt router`
  - `772b663` `feat(scenes): individual version selector with auto-timeline sync and hash-based localized dependency invalidation`
  - `c7e02f1` `feat(ops): global hub persisted progress, structured diagnostics, storage monitor and autonomous runtime health`
  - `d0e5414` `feat(export,qc): 5-tier preview classification, FFmpeg final QC gate and persisted production final report`
  - `7d70d63` `test(soak): long-duration multi-project stability suite and storage diagnostic classifier fix`
  - `21c66ba` `fix(types): align complementary mission modules with canonical aiStudio shared types`
- **Entregas por seção (Seções 1–15):**
  - **Seção 1 — Diretor Cinematográfico Inteligente (`cinematographicDirector.ts`):** sintetiza assinatura cinematográfica própria por produção (letra, gênero, andamento/BPM, arco emocional, formato editorial, estilo e histórico anti-repetição do artista preservando continuidade artística legítima), injetada na criação de conceitos e storyboard.
  - **Seções 2, 3 e 4 — Diretor de Fotografia, Continuidade Espacial e Editor Musical (`cinematographyAndSpatialContinuity.ts`, `storyboardEngine.ts`, `AiStudioStoryboardService.ts`):** plano completo de câmera por cena (tipo, ângulo, altura, distância, lente, movimento, DoF, iluminação, sujeito, posição), `StageSpatialMap` ancorado no plano geral mestre (posição fixa da banda, caminhada natural do cantor, detecção de inversões/espelhamentos, repetição consecutiva de planos, movimentos incompatíveis com frame fechado, cadência mecânica fixa e transições exageradas) e decisões editoriais musicais orgânicas.
  - **Seção 5 — Engenharia Inteligente de Prompts (`cinematicPromptRouter.ts`):** separa as 8 finalidades (`reference_generation`, `scene_frame_generation`, `broll_animation`, `vocal_performance`, `instrumental_performance`, `vocalise`, `speech`, `duet`) adaptando sintaxe ao modelo alvo (`google_flow_image`, `google_flow_veo3`, `comfy_ltx_2_3`, `comfy_ltx_2_5`) e bloqueando mismatch finalidade×provedor.
  - **Seções 6 e 7 — Substituição Individual de Versões e Invalidação Localizada (`dependencyInvalidation.ts`, `selectSceneAssetVersion`, `listSceneAssetVersions`, `previewLocalizedInvalidation`):** comparação e seleção/rollback de qualquer versão de cena preservando versões anteriores, histórico de QC, áudio master, timestamps e offsets, atualizando automaticamente a timeline nativa quando o editor existe; invalidação cirúrgica por hash (prompt de vídeo não invalida frame; troca de frame reavalia só vídeos daquela cena; troca de figurino só refs/cenas daquele papel; mudança na análise musical só cortes/áudios/performances alterados; `deletedFilesCount = 0`).
  - **Seções 8, 9, 10 e 14 — Central Global, Diagnóstico Automático, Armazenamento e Autonomia (`operationalDiagnostics.ts`, `storageManagementService.ts`, `autonomousRuntimeHealth.ts`, `StudioHubView.tsx`):** `listHubData()` calcula progresso real persistido no backend (refs/frames/B-roll/LTX/QC/exportação, posição real nas filas, bloqueadores e diagnósticos estruturados separando infraestrutura de QC artístico); monitoramento de disco real (`fs.statfsSync`), alerta para disco D: e espaço crítico, sugestões de limpeza não-destrutivas (`autoDeletedFilesCount = 0`); `getFactoryStatus().runtimeAutonomy` comprova runtime nativo autônomo (`selfContainedRuntime: true`, `externalDevAgentsRequired: false`).
  - **Seções 11, 12 e 13 — Relatório Final, Prévia em 5 Níveis e QC Final Real via FFmpeg (`finalExportQcService.ts`, `productionFinalReportService.ts`, `StudioExportModule.tsx`):** classificação explícita em 5 níveis (`storyboard_preview`, `experimental_preview`, `incomplete_with_pending_scenes`, `complete_clip_unvalidated`, `validated_final_export`) declarando cenas substituídas por frame estático; QC final real via `ffprobe` + `blackdetect` + `freezedetect` separando aprovação técnica de artística e mantendo `lipSyncEvaluation.status = 'not_evaluated'` quando não avaliado; `09_Exportacao/PRODUCTION_FINAL_REPORT.json` persistido com dados 100% reais.
  - **Seção 15 — Testes de Longa Duração (`longDurationStabilitySoak.test.ts`):** 6 produções, 48 despachos, reinicialização simulada de fila persistente, falhas de rede/download/espaço em disco, reconciliação de job remoto incerto, pausa/retomada, troca dinâmica de prioridade, substituição individual de versão e 2 exportações FFmpeg consecutivas, verificando memória controlada, zero locks órfãos, zero duplicações e `PRAGMA integrity_check = ok`.
- **Validações finais (Real vs Simulado):**
  - **Reais:** `npm.cmd run typecheck` (**0 erros**); build rastreável `commit=21c66ba` (`source=4f894f711d24`, `bundle=3e446b4c5564`, **`fresh: true`**); Electron Beta real em perfil isolado (`%TEMP%`, CDP `9339`) validando `getFactoryStatus()` + `runtimeAutonomy` + `getStorageOverview()` (`43.4 GB livres`, `autoDeletedFilesCount: 0`) + `listHub()` (`ltx-2.5` & `ltx-2.3`) + contratos de versões/invalidação/relatório + SQLite v70 (`PRAGMA integrity_check = ok`); FFmpeg/ffprobe reais (`blackdetect` + `freezedetect` + exportações simultâneas e consecutivas).
  - **Simulados / Regressão automatizada:** `npx.cmd vitest run --maxWorkers=4` — **198/198 arquivos ativos passando (1.257/1.257 testes, 0 falhas; 2 arquivos opcionais de mídia real pulados)**.

## Próxima tarefa exata (pós-missão complementar)
1. Quando o Claude Code finalizar e commitar os arquivos de LipSync QC em `C:\Projetos\AtlasStudio`, fazer o merge revisado de `feat/multiproject-factory` em `feat/atlas-ai-studio` (sobreposição restrita a `ComfyLipsyncExecutionService.ts` e `ATLAS-STATUS.md`, ambos aditivos), rodar `npm run typecheck`, `npx vitest run`, `npm run build` + `build-ai-studio-mcp.mjs` + `check-build-freshness.mjs`.
2. Reabrir o Beta Piloto num ponto seguro (nada rodando) para validar em sessão real do usuário a nova Central Global, tela "Nova produção" (LTX-2.3/2.5 + slider %), troca de versões na timeline e relatório final.
3. Somente após autorização explícita de GPU paga, executar o experimento controlado A/B/C/D de performance vocal LTX-2.5 com `buildLtxControlledAbcdPlan` e o Atlas LipSync QC em modo observação.

## Como retomar
1. `git log --oneline baseline-2026-11-30..HEAD`.
2. `npm run typecheck`, `npx vitest run`, `npm run build`; `node scripts/check-build-freshness.mjs`.
3. Beta: `scripts/launch-beta-pilot.ps1 [-RemoteDebuggingPort 9333]` (nunca `-Production` sem pedido).
4. Monitor somente leitura (scratchpad da sessão): `monitor-amorte.mjs` via CDP.
5. Regras: sem GPU paga sem autorização, sem créditos pagos, sem alterar o banco de produção, sem push, sem gravar volume novo no disco D, não interromper jobs ativos do FlowPilot, não iniciar gerações de "Abba, Pai".
