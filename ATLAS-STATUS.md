# ATLAS-STATUS — Clipe com IA

Atualizado: 2026-11-30 ~19:30 UTC · branch `feat/atlas-ai-studio` · baseline protegida: tag `baseline-2026-11-30` (`ca3e93e`) · backup E0: `C:\AtlasBackups\E0-2026-11-30`

## Estado atual (Missão Final — primeira produção real)
- Beta piloto aberto com o build `6c30507` (limpo, sem mistura de chunks), depuração só em `127.0.0.1:9333`, PID 2020.
- FlowPilot independente ativo (PID 6220, hook `selector-v6`), iniciado às 18:56 UTC depois de ficar parado desde 16:31 UTC (ver correção `6c30507`).
- "A morte perdeu o trono" agora roda no SSD: `C:\Projetos\AtlasStudio-Piloto\producoes\A Morte Perdeu o Trono` (cópia verificada por SHA256 dos 17 arquivos; original no D intacto; lista em `C:\Projetos\AtlasStudio-Piloto\producoes\A-Morte-SHA256-copia-D-para-C.txt`). Backup do banco antes da troca de caminho: `C:\AtlasBackups\M5-2026-11-30\pre-migracao-a-morte-para-C`.
- Lote de referências de "A morte" retomado às 19:03 UTC (tentativas perdidas por sessão ocupada devolvidas). Em andamento no Google Flow real, Nano Banana 2.1, 0 créditos.
- "Abba, Pai": lote de frames pausado desde 16:31 UTC (`FLOWPILOT_START_FAILED`), B02 em `paused_needs_intervention`. Não retomado. Nenhuma geração nova de Abba.
- Banco de produção inalterado (sha256 `a48421f5…`).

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

## Refinamento da performance vocal LTX-2.5 (planejado para DEPOIS da validação E2E)
- Auditoria preliminar (só leitura, prompts reais de "Abba, Pai"): o `ltxPrompt` vocal tem ~1.600 caracteres, ~70% sobre cenário/figurino/luz/câmera; o canto é uma frase genérica ("lips articulate naturally"), sem o trecho da letra, sem pausas reais e sem ordem de cantar durante todo o intervalo vocal.
- Duração: `duration = floor(áudio) + 1 s` enviado ao workflow (ex.: 6,62 s → 7 s); o vídeo é cortado na duração exata do áudio e a edição usa a janela a partir do `syncOffsetSec` (ex.: 0,65 s). O trecho final gerado não tem áudio condicionante e é descartado.
- Áudio condicionante: recorte da MIXAGEM completa (voz + instrumentos), não voz isolada — suspeito forte da articulação fraca.
- Plano: (1) gerador global de prompt vocal (performance primeiro: cantar em todos os intervalos vocais, sílabas, vogais sustentadas, vibrato, respirações, pausas com timestamps reais e trecho exato da letra; câmera/emoção secundárias); (2) testes A/B com mesma imagem e seed: prompt atual × prompt de canto × prompt de canto + letra × mixagem vs voz isolada (DSP); (3) sem alterar parâmetros fixos do workflow LTX-2.5; (4) avaliador de lipsync só após provar discriminação em performances reais. Os testes A/B exigem GPU paga → autorização.
- Defeito registrado: o FlowPilot lançado pelo Atlas herda handles do Electron (ex.: socket da porta de depuração 9333). Mitigação atual: Beta reaberto na porta 9334. Correção sugerida: lançar o FlowPilot sem herança de handles.
- Incidente 20:53 UTC: o lote de frames de "Abba, Pai" foi retomado manualmente na interface (única origem possível no código; log `pre_resume_reconciliation`) e gerou o frame B07 + 1 vídeo Veo (0 créditos). Pausado por mim às 21:03 conforme a regra "não retomar Abba"; o vídeo B07 já enviado foi preservado no FlowPilot. Correção `9f72959`: retomada manual não habilita mais retomadas automáticas.

## Avaliador SyncNet — levantamento (nada baixado)
- SyncNet original (VGG/Oxford, Joon Son Chung): código MIT; pesos `syncnet_v2.model` ≈ 54,6 MB em robots.ox.ac.uk/~vgg/software/lipsync — termos: "research purposes under Creative Commons Attribution" (uso comercial NÃO claramente autorizado); detector S3FD `sfd_face.pth` ≈ 89,8 MB.
- StableSyncNet (LatentSync/ByteDance): código Apache-2.0; pesos sob openrail++ (comercial permitido com restrições de uso); arquivo de mirror ≈ 1,49 GB (tamanho exato do `stable_syncnet.pt` não confirmado). Mais adequado a uso comercial; treinado em mais dados.
- Python 3.12 + CPU: viável. Para converter uma vez para ONNX: torch CPU (~200 MB), opencv-python (~40 MB), numpy, scipy, python_speech_features. Em execução no Atlas: só onnxruntime (já instalado) + numpy + detector ONNX leve.
- Antes de usar para reprovar: calibrar com V03 v1/v2, V04, V05 (Barulho) e as performances de "A morte" comparando áudio correto, deslocado (±0,5 s) e de outra cena; só ativar se separar os três casos.
- Pendente: autorização para baixar os pesos (e escolha entre SyncNet-pesquisa e StableSyncNet-openrail++).

## Verificação do desenvolvimento (prioridade 4)
- Tarefas com falha na sessão: (1) `ba9cr6tmp` saída 3 = vigia que termina de propósito quando o lote pede atenção (monitoramento, não defeito); (2) `brwmw0wgc` 127 = consulta CDP presa e encerrada por mim — causa real: o FlowPilot lançado pelo Atlas herdou o socket da porta de depuração do Electron (defeito do produto, só afeta depuração; registrado); (3) `bg4y5t46a` 1 = Beta aberto sem porta de depuração (operação); (4) `bohy0zw67` 1 = backup E0 com robocopy (código 1 = cópia OK; 9 em piloto/flowpilot-local = arquivos travados em uso; o banco piloto foi copiado à parte com SHA256); (5–6) execuções antigas da suíte com falhas (timeouts paralelos e o invariante de processos silenciosos) já corrigidas — as 4 últimas suítes completas passaram sem falhas.
- Diff de +192.710 linhas: é `main...HEAD` (68 commits desde a Release 2.0.27, de 27 a 30/11) = o módulo Clipe com IA inteiro (≈148,8 mil código, ≈31,8 mil testes, ≈11,1 mil JSON de catálogo, ≈1 mil docs). Desde a baseline de hoje: +6.306/−218 em 63 arquivos (2.569 de testes). Nada a remover.

## Avaliador especializado de lipsync — viabilidade (investigação, sem instalar nada)
- Máquina: Python 3.12 com numpy e onnxruntime; sem torch/OpenCV/MediaPipe/dlib; GPU local GTX 1050 2 GB.
- Caminho mais viável e leve: SyncNet (pesos públicos `syncnet_v2`, ~50 MB) convertido para ONNX e rodado no CPU via onnxruntime, com detector de rosto ONNX leve (ex.: UltraFace/SCRFD, 1–3 MB) e MFCC em numpy. Sem torch no runtime do Atlas; não altera o workflow LTX-2.5.
- Exige BAIXAR os pesos (SyncNet + detector) → precisa de autorização explícita do usuário antes do download.
- Limitações conhecidas para canto: treinado em fala (LRS2/VoxCeleb); vogais sustentadas, vibrato e melismas baixam a confiança; barba cerrada e microfone à frente da boca prejudicam o recorte; movimentos rápidos de cabeça/zoom (como no V03) exigem rastreamento do rosto por quadro; mixagem com instrumentos reduz o sinal — idealmente usar a voz isolada (DSP atual ou Demucs, não instalado).
- Alternativa só com landmarks (abertura da boca × energia vocal) foi prototipada e não discrimina sem voz isolada (r 0,39 com áudio de outra cena).
- Calibração disponível: V03 v1 (reprovado por humano), V03 v2, V04, V05 de "Barulho Que Ele Fez" + as 2 primeiras performances reais de "A morte" com avaliação humana.
- Até lá: sincronia labial = NÃO avaliada automaticamente; a primeira validação humana serve de referência temporária.

## Evidência de continuidade (jobs reais do FlowPilot)
- Cantor: ingrediente = CharacterSheet permanente `charactersheet-20261128150610-42e8a51b.jpg`.
- Felipe Rocha, Marcelo Alves, Rodrigo Lima: fichas oficiais de músico de cada um.
- Todos os jobs: Nano Banana 2.1, `credits=0`.

## Testes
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
1. Lote de referências está parado (waiting_human_approval, nada rodando no FlowPilot) = ponto seguro: fechar o Beta (`taskkill /PID 13560`, sem /F), `npm run build`, freshness, reabrir com `-RemoteDebuggingPort 9333`, retomar `resumeReferenceBatch` (scratchpad `expr-resume-refs.js`). Com 17/17 o storyboard e os frames seguem sozinhos.
2. Verificar o storyboard com `expr-verify-storyboard.js` (cobertura, lacunas, classes, ângulos, identidade).
3. (antigo) No primeiro ponto seguro: fechar o Beta com `taskkill /PID <pid>` (sem /F), `npm run build`, `node scripts/check-build-freshness.mjs`, reabrir com `scripts/launch-beta-pilot.ps1 -RemoteDebuggingPort 9333`.
3. Com frames e áudios prontos: `preparePerformanceBatch` → apresentar GPU, preço/h, cenas vocais/instrumentais, tempos, custo, Network Volume e workflow ao usuário. Gerar só após autorização (1 vocal + 1 instrumental primeiro, mesma GPU).

## Como retomar
1. `git log --oneline baseline-2026-11-30..HEAD`.
2. `npm run typecheck`, `npx vitest run`, `npm run build`; `node scripts/check-build-freshness.mjs`.
3. Beta: `scripts/launch-beta-pilot.ps1 [-RemoteDebuggingPort 9333]` (nunca `-Production` sem pedido).
4. Monitor somente leitura (scratchpad da sessão): `monitor-amorte.mjs` via CDP.
5. Regras: sem GPU paga sem autorização, sem créditos pagos, sem alterar o banco de produção, sem push, sem gravar volume novo no disco D, não interromper jobs ativos do FlowPilot, não iniciar gerações de "Abba, Pai".
