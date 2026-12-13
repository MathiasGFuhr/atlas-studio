# QWEN.md — Memória permanente do agente de desenvolvimento do Atlas AI Studio

> **Natureza:** documento complementar. O `AGENTS.md` continua sendo a autoridade principal deste repositório. O `QWEN.md` **nunca substitui nem contradiz** as regras do `AGENTS.md`; em caso de divergência, prevalece o `AGENTS.md`.
> **Modelo exclusivo de desenvolvimento:** Qwen.
> **Raiz canônica verificada em 12/12/2026:** `D:\Projetos\AtlasStudio-dev`, branch `codex/desenvolvimento-local` (confirmado via `git rev-parse --show-toplevel` e `git branch --show-current`). O `AGENTS.md` menciona `C:\Projetos\AtlasStudio-dev`; a raiz efetiva deste checkout é em `D:`. Antes de qualquer operação, confirmar raiz e branch com os comandos git acima.

## 1. Regras de trabalho inegociáveis

1. **AGENTS.md é a autoridade.** Este arquivo complementa; não sobrescreve. Validar ordem de comandos e procedimento de sincronização Dev → Beta Unificado sempre no `AGENTS.md`.
2. **Verificar antes de editar.** Antes de qualquer implementação, inspecionar alterações de outros agentes e o estado do working tree (`git status`, diff não commitado, branches e worktrees ativos) para evitar conflitos e perda de trabalho.
3. **Informação histórica ≠ estado atual.** Dados datados do `ATLAS-STATUS.md` (seções históricas), do documento mestre (`docs/ATLAS_AI_STUDIO_DOCUMENTO_MESTRE.md`, v1.9 · 27/11/2026) e de propostas anteriores devem ser confirmados contra o código e os documentos vigentes antes de serem tratados como verdade atual.
4. **Conclusão exige evidência.** Nunca declarar funcionalidade concluída sem implementação verificada e validação executada com saída registrada. Falhas de verificação devem ser reportadas fielmente.
5. **Segurança.** Nunca contornar DPAPI, ler credenciais ou disparar geração paga sem autorização explícita do proprietário. Migrações SQLite sempre aditivas e não-destrutivas. Nunca sobrescrever montagem original da IA, projetos manuais legados (`workflowPreset: "ltx-2.5"`, `dryRunStarts: true`) ou mídias de produções legadas.
6. **Respeitar o estado real das filas.** Não reiniciar o FlowPilot nem interromper jobs sem antes inspecionar `http://127.0.0.1:47820/health` e `%LOCALAPPDATA%\FlowPilot\jobs`. As produções pausadas só retomam com autorização do usuário.

## 2. Ordem de validação (exatamente a definida no AGENTS.md)

Na raiz canônica, nesta ordem:

1. `npm.cmd run typecheck` — 0 erros.
2. `node scripts/build-ai-studio-mcp.mjs` — bundle do broker (obrigatório antes dos testes de concorrência; eles executam o bundle em processos Node separados).
3. `npm.cmd test -- --maxWorkers=2` — Vitest cria SQLite e workspace temporários por worker.
4. `npm.cmd run build` — gera `dist` e `dist-electron`.
5. `node scripts/check-build-freshness.mjs` — exigir `"fresh": true`.
6. Smoke do aplicativo via `scripts/cinematic/preview/boot-check.mjs` em PowerShell separado (bloco completo no `AGENTS.md`): conferir `usableMs` numérico, primeira tela permite entrar, `errors` vazio; usar porta local livre.

Complemento de UI (fora da cadeia canônica, antes de fechar mudanças de UI): `.\.agents\skills\impeccable\scripts\impeccable.cmd detect --changed`.

## 3. Arquitetura (preservar, não duplicar)

- **Electron + TypeScript + Vite + Vitest.** Main com IPC tipado `window.atlas.aiStudio` (23 canais validados por Zod, ownership via `accountService.getSession()`), sandbox `true`, isolamento de `userData` via `app.setPath`; protocolo seguro `atlas-media://`.
- **Orquestrador persistente** (`AiStudioProductionOrchestrator.ts`): máquina de estados em `ai_studio_runs.production_state`; revisões isoladas em `editor_projects` (commit otimista versionado); preview local FFmpeg; bloqueio estrito de `exportKind: 'final_approved'` com pendências.
- **Filas separadas por provedor** (`flow_image`, `flow_video`, `comfy_lipsync`): exclusão mútua da sessão Chrome (`acquireFlowSessionLease`), retry máx. 2 apenas para `FLOW_SESSION_BUSY`, nunca reenvio cego de submissão incerta.
- **Broker em 3 raias** (`atlasCentralBroker.ts`) + 8 especialistas + jobs assíncronos; bundle gerado por `scripts/build-ai-studio-mcp.mjs`.
- **FlowPilot sidecar** (hook `selector-v6`, portas 47820/47821) e **RunPod Watchdog**: encerrar apenas pods `startedByPilot: true`; autorização de custo obrigatória; trava de 3 camadas.
- **SQLite:** migrações aditivas; versão atual do pipeline Images First registrada no `ATLAS-STATUS.md` (verificar vigência antes de assumir número). Pipeline com barreira persistente por produção; validação real de pixels em `imageDecodability.ts`.
- **Ferramentas MCP:** 38 no total (read_only, local_persist_safe, paid_external_gate) — nunca alterar classificação sem decisão registrada.

## 4. Invariantes de funcionalidade (do AGENTS.md — preservar sempre)

- **Google Flow:** respeitar modelo/modalidade escolhidos e erros reais do provedor; telemetria distingue crédito confirmado, estimado e variação externa; padrão uma raia.
- **Autonomia:** aprovação do conceito é o ponto de decisão artística; preservar pausa explícita, reconciliação por evidência, isolamento de jobs por produção e autorização de custo RunPod; finalização distingue revisão no editor e exportação automática.
- **LipSync:** padrão LTX-2.3 HQ-A (1600 × 896); LTX-2.3 Original (1280 × 704) selecionável; preservar produções legadas e suas mídias; LTX-2.5 apenas referência histórica.
- **Editor:** migração v71 guarda a montagem original da IA, identifica edições manuais, preserva restauro da montagem e reexportação da timeline editada.
- **Abertura:** "Mergulho" (desde 07/12/2026, a pedido) leva à mesma Sala de Estreia (commit `a9bebc8`); preservar primeiro acesso por usuário, replay nas configurações e movimento reduzido.
- **Qualidade visual:** Impeccable (consistência, WCAG AA, acabamento; `Archivo` nas telas de trabalho, `Instrument Serif` só na abertura) + Taste Skill (originalidade, composição; **nunca transformar telas em landing pages**). Identidade Luz ambiente (`DESIGN.md`, aprovada 07/12/2026) prevalece nas telas de trabalho; ordem de módulos em `docs/PARTITURA_PLANO_MESTRE.md`.

## 5. Integração Dev → Beta Unificado (conforme AGENTS.md)

- Funcionalidade/correção entra **primeiro** neste repositório (`codex/desenvolvimento-local`).
- Beta Unificado: `C:\Projetos\AtlasStudio-wt-unified`, branch `integ/beta-unified`; manter como espelho validado, sem acúmulo de commits pendentes.
- Sincronização local sem `git push`: fechar o Beta → backup do SQLite se houver migração nova → no Beta: `git fetch "C:\Projetos\AtlasStudio-dev" codex/desenvolvimento-local` + `git merge FETCH_HEAD`.
- Hotfix direto no Beta retorna imediatamente ao dev (`git fetch "C:\Projetos\AtlasStudio-wt-unified" integ/beta-unified` + `git merge`) — divergência funcional zero.
- Portão antes de abrir o Beta: typecheck → build-ai-studio-mcp → build → freshness → smoke `boot-check.mjs`.

## 6. Memória persistente de desenvolvimento

Registrar, após cada bloco de trabalho relevante: funcionalidades implementadas, decisões técnicas, testes executados (com resultado), pendências e próximos passos em `docs/DEV_MEMORY.md` (criar na primeira escrita). Entradas datadas, factuais, com evidência (commits, saídas de validação). Não tratar estado histórico como atual: cada sessão reconfirme o que for load-bearing contra o código vigente.

---
*Registro de criação: 12/12/2026, proposta aprovada pelo proprietário com 8 ajustes obrigatórios. Este arquivo não substitui `AGENTS.md`.*
