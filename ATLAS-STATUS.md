# ATLAS-STATUS — Clipe com IA

Atualizado: 2026-11-30 ~16:05 UTC · branch `feat/atlas-ai-studio` · baseline protegida: tag `baseline-2026-11-30` (`ca3e93e`) · backup E0: `C:\AtlasBackups\E0-2026-11-30`

## Estado atual (resumo)
- Build do repositório: commit `816fac7` (fresco, `dist-electron/build-info.json`); o launcher do Beta recompila sozinho se o código mudar.
- Suíte completa (antes das últimas mudanças em montagem/exportação): 1.148 testes, 0 falhas. Typecheck node/web/extensão OK.
- Beta piloto aberto pelo usuário às 15:52 UTC (perfil `C:\Projetos\AtlasStudio-Piloto\user-data`), sem porta de depuração ativa.
- FlowPilot rodando como serviço independente (PID no `%LOCALAPPDATA%\FlowPilot\service.json`), ocupado com B-roll Veo da cena B02 de "Abba, Pai" (lote retomado pelo usuário às 15:54 UTC). Não interromper.

## Concluído e validado
- Análise musical de "A morte perdeu o trono" pela interface real: entrada vocal 16,06 s, 28/28 versos, QC 100, 0–16 s instrumental.
- FlowPilot ocupado: validação de conta reutiliza a última verificação ao vivo (≤ 6 h); espera a sessão sem consumir tentativas; selftest em cache 30 min.
- Duplicação de jobs (B02): início/retomada de lotes serializados por produção; registro de envios em voo entre executores; nunca dois executores do mesmo lote.
- B-roll que o Flow nunca renderiza: sai da fila após 2 envios (`BROLL_VIDEO_NEVER_RENDERED`).
- FlowPilot independente do Atlas: sobe por `cmd` oculto + `start /b`, sobrevive ao fechamento (validado no Electron real), trava entre processos, reinício automático só com FlowPilot ocioso.
- RunPod: registro persistente de Pods temporários (migração v68), intenção gravada antes do `createPod`, recuperação por nome único, encerramento de órfãos comprovados no boot e verificação periódica de expiração; Pods manuais nunca tocados.
- Alinhador: verso omitido nunca recebe tempo do vizinho. 8 testes musicais obsoletos atualizados.
- Retomada de referências devolve tentativas perdidas por falha de infraestrutura.

## Em andamento
- Exportação final: duração completa da música, aprovação autônoma (QC) aceita no Modo Autônomo, verificação de integridade (duração, áudio, vídeo) e teste ponta a ponta com mídias locais.

## Pendente (ordem)
1. QC audiovisual (`videoQualityInspectionEngine`) ligado à conclusão de cada performance LTX-2.5; regeneração só das reprovadas com limite.
2. Botão único "Gerar todas as performances" (LTX-2.5 exclusivo, sessão única de GPU) — revisar `enqueueLipsyncBatch` existente.
3. Avanço autônomo entre etapas (storyboard → frames → B-roll → performances → montagem → exportação), parando antes de GPU paga para autorização.
4. Teste ponta a ponta do pipeline com gerações simuladas identificadas.

## Bloqueadores externos
- Validação real das referências/frames de "A morte": FlowPilot ocupado com "Abba, Pai" (Veo Lower Priority ~30 min por job). Retomar o lote de referências de "A morte" (`resumeReferenceBatch`) quando o FlowPilot estiver livre.
- GPU paga (RunPod LTX-2.5): exige autorização explícita do usuário com custo estimado. Não provisionar sem autorização.
- Demucs não instalado (separação DSP funcionou para "A morte"); instalar só se uma música exigir.

## Próxima tarefa exata
Corrigir `exportLocalPreview` (AiStudioProductionOrchestrator) para exportação final completa e verificada; escrever teste E2E com vídeos sintéticos via FFmpeg.

## Como retomar
1. `git log --oneline baseline-2026-11-30..HEAD` para ver o trabalho.
2. `npm run typecheck`, `npx vitest run`, `npm run build`; `node scripts/check-build-freshness.mjs` confirma o build.
3. Beta: `scripts/launch-beta-pilot.ps1 [-RemoteDebuggingPort 9333]`. Nunca abrir o perfil de produção sem `-Production`.
4. Regras: sem GPU paga, sem créditos, sem alterar o banco de produção, sem push, sem gravar volume novo no disco D, não interromper jobs ativos do FlowPilot.
