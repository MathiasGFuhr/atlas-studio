# ATLAS-STATUS — Clipe com IA

Atualizado: 2026-11-30 ~16:30 UTC · branch `feat/atlas-ai-studio` · baseline protegida: tag `baseline-2026-11-30` (`ca3e93e`) · backup E0: `C:\AtlasBackups\E0-2026-11-30`

## Estado atual
- Caminho crítico implementado localmente de ponta a ponta: análise musical → referências → storyboard → frames/B-roll → performances LTX-2.5 (com QC) → timeline → MP4 final verificado, encadeado pelo orquestrador autônomo.
- Única etapa que não roda sozinha: as performances LTX-2.5 exigem GPU paga e param em `awaiting_gpu_authorization` até o usuário confirmar o custo no botão "Gerar todas as performances".
- Beta piloto aberto pelo usuário (instância de 15:52 UTC, sem porta de depuração). FlowPilot independente ocupado com o B-roll B02 de "Abba, Pai" (lote retomado pelo usuário às 15:54 UTC). Não interromper.

## Concluído (commits desde a baseline, mais recentes primeiro)
- `5bcb2fe` orquestrador autônomo central: storyboard → frames → B-roll → (gate de GPU) → montagem → exportação; idempotente, por eventos, nunca no boot.
- `52f5650` "Gerar todas as performances": plano sem custo (cenas pendentes, frames aprovados, WAVs de geração, estimativa) + confirmação explícita de custo; LTX-2.5 exclusivo.
- `791c599` QC audiovisual real em cada performance (duração/offset, FPS, congelamento, cintilação, deriva de áudio); regeneração só da reprovada na mesma GPU, limite 1; aprovação apenas técnica com critérios não avaliados listados.
- `f5c117a` exportação final da música inteira, aceita aprovação autônoma, verificação de integridade e marcação de mídia simulada/fixture.
- `816fac7` retomada de referências devolve tentativas perdidas por falha de infraestrutura.
- `fa25934`, `ba21483` RunPod: registro persistente de Pods temporários (v68), recuperação de órfãos no boot e a cada 10 min; Pods manuais nunca tocados.
- `618e166` FlowPilot independente do Atlas (cmd oculto + `start /b`), sobrevive ao fechamento (validado no Electron real), trava entre processos, reinício só ocioso.
- `a6f1745` sem jobs duplicados (início/retomada serializados, envios em voo compartilhados); B-roll que nunca renderiza sai da fila após 2 envios.
- `3ceee8a` alinhador não inventa tempo de verso omitido; testes musicais obsoletos atualizados.
- `ff8f554` validação de conta com FlowPilot ocupado reutiliza verificação ao vivo recente.
- Anteriores (Missão 2): build rastreável, entrada vocal acústica (16,06 s em "A morte"), coordenação FlowPilot, geração só conclui com arquivo.

## Testes
- Typecheck node/web/extensão: OK.
- Suíte completa (16:20 UTC, todos os conjuntos acima): 1.165 testes passando, 1 falha corrigida em seguida (`f2a62e2`: invariante de processos silenciosos); arquivos afetados reexecutados: 8/8.
- Build do repositório: `f2a62e2` (fresco às 16:23 UTC). Como o Beta do usuário estava aberto, os chunks do build anterior (`816fac7`) foram recolocados em `dist/assets` ao lado dos novos para não quebrar a sessão; na próxima abertura o launcher detecta o bundle alterado e recompila limpo automaticamente.
- Testes E2E locais com FFmpeg real (mídias de fixture identificadas, nunca contam como provedor real):
  - montagem + exportação final de 6 s com vocal, instrumental (offset) e B-roll;
  - orquestrador autônomo percorrendo toda a cadeia até `exported`;
  - QC real aprovando vídeo em movimento e reprovando congelado/curto;
  - lote de performances com GPU simulada: regeneração só da reprovada, limite respeitado.
- Regressão com áudio real de "A morte" (opt-in): passa.
- Boot E2E no Electron real (worktree, commit `d5f8e66`): perfil descartável com banco SQLite em arquivo, migrações até v68, `ai_studio_runpod_temp_pods` criada, `integrity_check ok`; FlowPilot existente reaproveitado (sem processo duplicado). Banco de produção inalterado (sha256 `a48421f5…`).

## Validações externas ainda necessárias
1. Referências de "A morte" no Google Flow real: retomar o lote (`resumeReferenceBatch`) quando o FlowPilot estiver livre de "Abba, Pai". Os 10 itens falharam só por sessão ocupada no build antigo; a retomada agora devolve as tentativas.
2. Storyboard, frames e B-roll de "A morte" no Flow real (encadeados automaticamente após as referências).
3. Performances LTX-2.5 reais na RunPod: exigem autorização de custo (botão "Gerar todas as performances" mostra cenas e estimativa antes).
4. QC multimodal em movimento (identidade, lipsync fino, deformações): hoje registrado como NÃO avaliado; aprovação é técnica.
5. Exportação final real após as etapas acima.

## Bloqueadores / riscos conhecidos
- FlowPilot ocupado por "Abba, Pai" (Veo Lower Priority ~30 min por job; B02 nunca renderiza e sai da fila após 2 envios).
- Beta atual sem porta de depuração: validação dirigida exige reabrir com `-RemoteDebuggingPort` quando não houver lote ativo.
- A produção "A morte" vive no disco D; as gerações reais gravam vídeos lá (volume moderado). Avaliar antes de gerar em massa.
- Demucs não instalado (separação DSP suficiente em "A morte").

## Próxima tarefa exata
Quando o FlowPilot estiver livre e não houver lote ativo: reabrir o Beta com `-RemoteDebuggingPort 9333`, retomar o lote de referências de "A morte" e acompanhar a cadeia autônoma até `awaiting_gpu_authorization`.

## Como retomar
1. `git log --oneline baseline-2026-11-30..HEAD`.
2. `npm run typecheck`, `npx vitest run`, `npm run build`; `node scripts/check-build-freshness.mjs`.
3. Beta: `scripts/launch-beta-pilot.ps1 [-RemoteDebuggingPort 9333]` (nunca `-Production` sem pedido).
4. Regras: sem GPU paga sem autorização, sem créditos pagos, sem alterar o banco de produção, sem push, sem gravar volume novo no disco D, não interromper jobs ativos do FlowPilot, não iniciar gerações de "Abba, Pai".
