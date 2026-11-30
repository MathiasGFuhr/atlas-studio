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

## Próxima tarefa exata
1. Acompanhar referências → storyboard automático → lote de frames/B-roll de "A morte".
2. No primeiro ponto seguro: fechar o Beta com `taskkill /PID <pid>` (sem /F), `npm run build`, `node scripts/check-build-freshness.mjs`, reabrir com `scripts/launch-beta-pilot.ps1 -RemoteDebuggingPort 9333`.
3. Com frames e áudios prontos: `preparePerformanceBatch` → apresentar GPU, preço/h, cenas vocais/instrumentais, tempos, custo, Network Volume e workflow ao usuário. Gerar só após autorização (1 vocal + 1 instrumental primeiro, mesma GPU).

## Como retomar
1. `git log --oneline baseline-2026-11-30..HEAD`.
2. `npm run typecheck`, `npx vitest run`, `npm run build`; `node scripts/check-build-freshness.mjs`.
3. Beta: `scripts/launch-beta-pilot.ps1 [-RemoteDebuggingPort 9333]` (nunca `-Production` sem pedido).
4. Monitor somente leitura (scratchpad da sessão): `monitor-amorte.mjs` via CDP.
5. Regras: sem GPU paga sem autorização, sem créditos pagos, sem alterar o banco de produção, sem push, sem gravar volume novo no disco D, não interromper jobs ativos do FlowPilot, não iniciar gerações de "Abba, Pai".
