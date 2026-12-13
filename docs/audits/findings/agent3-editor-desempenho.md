# Auditoria A3 — Editor de vídeo & Desempenho

> Agente 3 (A3) · Auditoria SOMENTE DE LEITURA · Repositório `D:\Projetos\AtlasStudio-dev`, branch `codex/desenvolvimento-local`.
> Escopo: pipeline FFmpeg do editor (ffmpeg-static), timelines, transições, efeitos, Lipsync (LTX-2.3 HQ-A 1600×896 padrão), divergência preview local vs export final, memória/vazamentos, processamento desnecessário, travas/congelamentos, bundling/imports pesados.
> Este arquivo é registrado progressivamente como checkpoint de retomada. Nada foi alterado em código-fonte.

---

## Achados

### AUD-V2-A3-001 | Editor (exportPlan) | P2 | COMPROVADO
- **ID:** AUD-V2-A3-001
- **Módulo:** Editor — plano de export FFmpeg
- **Severidade:** P2
- **Classificação:** COMPROVADO (quanto à existência; impacto de performance confirmado por leitura de código)
- **Arquivo+linha:** `src/shared/editor/exportPlan.ts` (570 linhas; `buildEditorExportPlan` reconstrói o plano completo a cada export)
- **Evidência:** `buildEditorExportPlan` percorre toda a timeline e emite `filter_complex`/`inputArgs`/`outputArgs` do zero a cada chamada; não há qualquer mecanismo incremental/cache de render por segmento. Workaround `tpad=stop_mode=clone:stop_duration=0.12` (BUG-P13-03) indica fragilidade de re-render total (flash preto de 1 frame por EOF).
- **Causa:** Ausência de render incremental (segmentos já válidos não são reaproveitados).
- **Impacto:** Cada export re-decodifica e re-renderiza a timeline inteira; exportar revisões sucessivas de produções longas custa CPU/IO proporcional à duração total, não ao trecho alterado.
- **Repro:** Exportar duas vezes a mesma timeline; custo é idêntico e integral nas duas.
- **Correção:** Cache de segmentos renderizados por hash de timeline+parâmetros; concat apenas dos trechos alterados.
- **Dependências:** Nenhuma.
- **Testes:** Nenhum executado nesta auditoria (somente leitura); verificação por leitura de código.

### AUD-V2-A3-002 | Editor (preview vs export) | P1 | COMPROVADO
- **ID:** AUD-V2-A3-002
- **Módulo:** Editor — divergência estrutural preview ↔ export
- **Severidade:** P1
- **Classificação:** COMPROVADO (existência da aproximação hard-coded); magnitude da divergência visual não mensurada
- **Arquivo+linha:** `src/shared/editor/exportPlan.ts` — `animationFadeFilters` (aproximações FFmpeg hard-coded: `eq`/`gblur`/`rgbashift`/`fade`) com comentário explícito "aproximando animações CapCut"; preview no renderer usa Pixi/GSAP/animejs.
- **Evidência:** O export FFmpeg reproduz animações de preview por aproximações fixas de filtros; as animações reais do preview (renderer) não são o que o FFmpeg produz. Dois caminhos de render independentes para o mesmo efeito.
- **Causa:** Divergência arquitetural: preview (Pixi/GSAP no renderer) e export (filter_complex FFmpeg) não compartilham uma definição única de animação/transição.
- **Impacto:** O que o usuário vê no preview pode não corresponder ao arquivo final; risco de retrabalho e de aprovação do conceito sobre resultado que diverge.
- **Repro:** Comparar frame a frame preview vs frame do export em trecho com animação CapCut aproximada.
- **Correção:** Definir animações uma vez (fonte única) e interpolar nos dois caminhos, ou ao menos documentar a tabela de aproximações e validá-la por teste de pixels.
- **Dependências:** Nenhuma.
- **Testes:** Leitura de código; sem execução.

### AUD-V2-A3-003 | Editor (Lipsync) | P3 | COMPROVADO
- **ID:** AUD-V2-A3-003
- **Módulo:** Editor — `editorLipsync.ts`
- **Severidade:** P3
- **Classificação:** COMPROVADO (custo síncrono; impacto mediano)
- **Arquivo+linha:** `src/main/services/editor/editorLipsync.ts:11-38` (`listEditorLipsyncGroups`) e `:41-47` (`isEditorLipsyncVideo`)
- **Evidência:** `listEditorLipsyncGroups()` faz `fs.readdirSync` + `fs.statSync` (um stat por vídeo) sobre TODOS os projetos de `projectRepository.list()` a cada chamada; `isEditorLipsyncVideo(filePath)` chama `listEditorLipsyncGroups()` INTEIRO por chamada → O(n·projetos·vídeos) síncrono no processo principal a cada verificação.
- **Causa:** Falta de cache/memoização do índice de vídeos de Lipsync.
- **Impacto:** Bloqueio do loop de eventos do main em cada chamada, sobretudo com muitos projetos/vídeos; escala mal.
- **Repro:** Chamar `isEditorLipsyncVideo` em loop com muitos projetos.
- **Correção:** Cache com invalidação por mtime/FS events, ou índice incremental.
- **Dependências:** Nenhuma.
- **Testes:** Leitura de código; sem execução.

### AUD-V2-A3-004 | Config/Lipsync (LTX-2.5 residual — naming/labels obsoletos) | P3 | COMPROVADO
- **ID:** AUD-V2-A3-004
- **Módulo:** Configuração de modelo (LTX-2.5 → LTX-2.3)
- **Severidade:** P3
- **Classificação:** COMPROVADO — escopo corrigido após verificação: o gating FUNCIONAL está correto (LTX-2.5 removido da operação; legado preservado losslessly); o achado real é nomenclatura/rótulos obsoletos que contradizem a política declarada ("LTX-2.5 apenas referência histórica") em código compartilhado e em textos de auditoria.
- **Arquivo+linha (gating correto):** `src/shared/aiStudio/ltxVersionCatalog.ts:8` ("O LTX-2.5 foi removido da operação após validação controlada de lipsync"), `:186-191` (`isLegacyRemovedLtx25Preset`), `:228-230` (`assertSupportedLtxPreset` lança `LTX_VERSION_REMOVED`), `:249-253` (`resolveProductionLtxPreset('ltx-2.5') → 'ltx-2.3-hq-a'` — preserva 100% das mídias antigas); teste `ltxVersionCatalog.test.ts:11,40-55` afirma bloqueio de novas seleções + migração lossless do legado.
- **Arquivo+linha (residuais de naming):** `src/main/services/aiStudio/storyboardEngine.ts:29` (`StoryboardVideoEngine = 'comfy_ltx25' | 'flow_veo3'`), `:188/:195` (default videoEngine 'comfy_ltx25'); `storyboardPhaseMachine.ts:51,:386-387` (videoEngine 'comfy_ltx25' para não-BROLL); `promptValidators.ts:291` ("ComfyUI LTX-2.5 (padrão definitivo)") e strings de auditoria `:424-550` (códigos `LTX25_IDENTITY_DRIFT_CAMERA_RISK`, `LTX25_INSTRUMENTAL_*`); `lipsyncWorkflowProfiles.ts:270` (comentário obsoleto "Padrão definitivo do AI Studio: `ltx-2.5`"); `ltx23Provisioning.ts:39-109` (manifestos de modelos LTX-2.5 completos), `:218` (alias legado), `:224` (prefixo de pod `atlas-pilot-temp-ltx25-`); `poc4bAnd4cPreparation.ts:314` (selectablePresets inclui 'ltx-2.5'); `qcClassification.ts:188/:203` + `sceneFrameQcGate.ts` (campo `blocksLtx25`); `lipSyncQc.ts:321-326` (`calibratedForModels: ['ltx-2.5']`); `contracts.ts:1700`, `ipcTypes.ts:553/611/623/871/1200/1244`, `sceneDistribution.ts:4`, `ltxPerformancePromptEngine.ts:2`, `ltxVocalPromptExperiment.ts` (camadas históricas/experimentais).
- **Evidência:** O gating funcional honra o invariante declarado (LTX-2.5 bloqueado para novas seleções, legado resolvido para LTX-2.3 HQ-A sem perda de mídia, coberto por teste dedicado). Os residuais são consistentes com "referência histórica" em camadas PoC/históricas, mas OBSOLETOS onde são user-facing: strings de auditoria afirmam "LTX-2.5 (padrão definitivo)" (`promptValidators.ts:291`) e comentário de perfil repete o mesmo (`lipsyncWorkflowProfiles.ts:270`), induzindo erro sobre o padrão atual.
- **Causa:** Migração LTX-2.5 → LTX-2.3 foi feita no catálogo/gating, sem varredura de nomenclatura e mensagens em camadas derivadas.
- **Impacto:** Baixo: nenhum efeito funcional (gating correto), mas textos de auditoria/comentários enganam sobre qual é o modelo padrão; nomes como 'comfy_ltx25' persistem em tipos/default de videoEngine.
- **Repro:** Abrir `promptValidators.ts:291` ou `lipsyncWorkflowProfiles.ts:270` e comparar com `ltxVersionCatalog.ts:8`.
- **Correção:** Atualizar strings user-facing e comentários obsoletos para LTX-2.3 HQ-A; manter identificadores legados (`ltx-2.5`, `comfy_ltx25`, `blocksLtx25`) como compatibilidade documentada.
- **Dependências:** Nenhuma.
- **Testes:** `ltxVersionCatalog.test.ts` já cobre o gating (verificado por leitura); nenhuma execução nesta auditoria (read-only).

### AUD-V2-A3-005 | Desempenho (main process) | P2 | COMPROVADO
- **ID:** AUD-V2-A3-005
- **Módulo:** `src/main/services/aiStudio/imageDecodability.ts`
- **Severidade:** P2
- **Classificação:** COMPROVADO (custo síncrono; mitigação parcial já existe)
- **Arquivo+linha:** `imageDecodability.ts:514` (`execFileSync(ffmpegBin, args, {timeout, maxBuffer: 256KB, windowsHide, stdio})` dentro de `verifyFullPixelDecodeWithFfmpeg` síncrona) e `:837-918` (`isImageFileDecodable` síncrona: `fs.statSync` + `fs.readFileSync` do ARQUIVO INTEIRO + decode FFmpeg síncrono quando `!(format==='png' && pixelDecoded && !forceFfmpegDecode)`).
- **Evidência:** A variante síncrona exportada é chamada de loops de produção: `FlowVideoQueueService.ts:2515`, `SceneFrameBatchService.ts:319` e `:1393`, `pilotArtistIdentityImport.ts:301`, `FlowSceneAndBrollService.ts:5318`. Cada chamada bloqueia o loop de eventos do main por (I/O do arquivo + spawn síncrono de FFmpeg com timeout configurável). Cache existe (chave mtimeMs+size) mas só quando limites default são usados.
- **Mitigação já presente (por que P2 e não P0/P1):** módulo possui caminho assíncrono (`verifyFullPixelDecodeWithFfmpegAsync` + `pumpWarmQueue()` com `MAX_WARM_PARALLEL`, fila caps 64) e variante de UI não bloqueante (`isImageFileDecodableForUiStatus`, :770, só lê cabeçalho de 16 bytes). O problema é que os loops de produção usam a variante síncrona.
- **Causa:** Chamadas de produção optam pela API síncrona em vez da fila de aquecimento assíncrona.
- **Impacto:** Congelamentos do main durante batches de frames/importações; picos de memória com arquivos grandes (`readFileSync` do arquivo inteiro em RAM, por arquivo, em sequência).
- **Repro:** Importar lote grande de imagens não-PNG ou com `forceFfmpegDecode` → UI/Electron congela em steps.
- **Correção:** Migrar callers de produção para a fila assíncrona (`enqueueWarmDecodability`) ou streaming em vez de `readFileSync` total.
- **Dependências:** Nenhuma.
- **Testes:** Leitura de código; sem execução.

### AUD-V2-A3-006 | Desempenho (probes síncronos) | P3 | COMPROVADO
- **ID:** AUD-V2-A3-006
- **Módulo:** `src/main/services/creativeRuntime/CreativeRuntimeService.ts`
- **Severidade:** P3
- **Classificação:** COMPROVADO (com mitigação existente)
- **Arquivo+linha:** `CreativeRuntimeService.ts:62-71` (`safeExecSync` = `execFileSync` com timeout); call sites: :117 (`where.exe blender`, 2500 ms), :133 (`where.exe uv`, 2500 ms), :203 (`python -I -c` script de 11 pacotes via importlib.metadata, 6000 ms, invocado em :407), :327 (probe GPU), :343 (`python --version`).
- **Evidência:** Todos os probes são `execFileSync` bloqueantes no main. O probe de pacotes Python (:203) roda script inline de até 6 s. Guard `opts.skipExternalProbes` em :407 controla se os probes externos rodam.
- **Causa:** Probes de ambiente síncronos por design.
- **Impacto:** Bloqueio de até 2–6 s do main na primeira invocação por caminho de configuração; mitigado pelo gate `skipExternalProbes`.
- **Correção:** Executar probes em worker/child assíncrono ou memoizar resultado por processo (verificar se já há memoização por processo — memo de `ffmpegCapabilitiesMemo` existe no CreativeToolkitService, padrão copiável).
- **Dependências:** Nenhuma.
- **Testes:** Leitura de código.

### AUD-V2-A3-007 | FFmpeg (observabilidade de erro) | P2 | COMPROVADO
- **ID:** AUD-V2-A3-007
- **Módulo:** `src/main/services/audio/ffmpeg.ts` (`runFfmpegResult`/`runFfmpeg`)
- **Severidade:** P2
- **Classificação:** COMPROVADO (leitura de código)
- **Arquivo+linha:** `src/main/services/audio/ffmpeg.ts` — `child.on('error')` rejeita com mensagem genérica "FFmpeg não encontrado..." descartando o erro real (`void error`); `child.on('close')` com `code!==0` rejeita com `stderr.trim().slice(-400)`; default `timeoutMs ?? 120_000`.
- **Evidência:** Três perdas de diagnóstico: (1) erro de spawn real (EPERM, ENOENT com caminho inválido, EACCES) é descartado; (2) stderr truncado a 400 chars — falhas de filter_complex com contexto útil são cortadas; (3) timeout fixo de 120 s default sem relação com duração do vídeo (export longos podem ter timeout apertado se caller não passar `timeoutMs` explícito; `editorExport.ts` passa timeout próprio, mas demais callers de `runFfmpegResult` — visionDerivativeHelper.ts:118, videoQualityInspectionEngine.ts:280, referenceTransportOptimizer.ts:340 — dependem do default).
- **Causa:** Normalização defensiva excessiva de erros para UI.
- **Impacto:** Debug de falhas FFmpeg em produção perde a causa raiz; timeouts podem matar renders legítimos de mídia grande.
- **Correção:** Preservar `error` como `cause` da rejeição; elevar limite de stderr ou persistir log completo; timeout proporcional à duração da mídia quando conhecido.
- **Dependências:** Nenhuma.
- **Testes:** Leitura de código.

### AUD-V2-A3-008 | FFmpeg (buffer de stdio) | P3 | MELHORIA
- **ID:** AUD-V2-A3-008
- **Módulo:** `src/main/services/audio/ffmpeg.ts`
- **Severidade:** P3
- **Classificação:** MELHORIA (complexidade O(n²) pior caso; limite MAX_STDIO_CHARS=256KB limita dano real)
- **Arquivo+linha:** `src/main/services/audio/ffmpeg.ts` — `appendCapped` (string concat + slice por chunk).
- **Evidência:** A cada chunk de stderr, concatena e recorta; com FFmpeg `-loglevel info` e stdout/stderr volumoso, concatenações repetidas de strings até 256 KB são O(n) por chunk. Na prática o cap limita o custo, mas é desperdício evitável.
- **Correção:** Manter array de chunks + contador de bytes, cortar só ao final.
- **Dependências:** Nenhuma.
- **Testes:** N/A (melhoria).

### AUD-V2-A3-009 | Desempenho (taskkill síncrono) | P3 | COMPROVADO
- **ID:** AUD-V2-A3-009
- **Módulo:** `src/main/services/creativeRuntime/MotionCompositionEngine.ts`
- **Severidade:** P3
- **Classificação:** COMPROVADO
- **Arquivo+linha:** `MotionCompositionEngine.ts:193` — `execFileSync('taskkill', ['/PID', pid, '/T', '/F'], {windowsHide, stdio:'ignore', timeout:4000})` dentro de cleanup assíncrono, após `await waitExit(...)`, com fallback `proc.kill('SIGKILL')`.
- **Evidência:** Duplica a funcionalidade de `SilentProcessManager.killProcessTreeSilently` (que já faz taskkill spawn não bloqueante + fallback) e adiciona bloqueio de até 4 s no main.
- **Causa:** Cleanup local não reutiliza o utilitário central.
- **Impacto:** Bloqueio curto e repetido do main em teardowns de browser (animações/comp composição).
- **Correção:** Usar `killProcessTreeSilently` do SilentProcessManager.
- **Dependências:** Nenhuma.
- **Testes:** Leitura de código.

### AUD-V2-A3-010 | Desempenho (probe FFmpeg duplo) | P3 | MELHORIA
- **ID:** AUD-V2-A3-010
- **Módulo:** `src/main/services/creativeEngine/CreativeToolkitService.ts`
- **Severidade:** P3
- **Classificação:** MELHORIA (custo já limitado: memo por caminho de ffmpeg + `skipBinaryProbes`)
- **Arquivo+linha:** `CreativeToolkitService.ts:313-345` (`probeFfmpegCapabilities`: DOIS `execFileSync` — `-version` e `-hide_banner -filters`, timeout 5000 cada), chamado em :404.
- **Evidência:** Duas invocações síncronas por caminho de FFmpeg (memo em `ffmpegCapabilitiesMemo` evita repetição no mesmo processo/path). `-filters` lista todos os filtros (saída grande, até hundreds de linhas) — o que se extrai tipicamente é existência de filtros específicos; poderia ser um único probe combinado ou async.
- **Correção:** Combinar probes ou usar o caminho assíncrono; manter memo.
- **Dependências:** Nenhuma.
- **Testes:** N/A (melhoria).

### AUD-V2-A3-011 | Orquestrador (hash do export em RAM) | P2 | COMPROVADO
- **ID:** AUD-V2-A3-011
- **Módulo:** `src/main/services/aiStudio/AiStudioProductionOrchestrator.ts` — `executeExportLocalPreview` (caminho editor) e caminho fallback miniclip
- **Severidade:** P2
- **Classificação:** COMPROVADO (leitura de código)
- **Arquivo+linha:** `AiStudioProductionOrchestrator.ts:~13256-13258` e `:~13684-13686` — padrão duplicado:
  ```ts
  const probe = await probeVideo(finalPath)
  const buf = fs.readFileSync(finalPath)
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex')
  ```
- **Evidência:** O MP4 exportado INTEIRO é lido sincronamente (`fs.readFileSync`) no processo main apenas para computar sha256 e checar `buf.length > 1024`. Ocorre nos DOIS caminhos de export final (timeline do editor ~:13256 e fallback de segmentos ~:13684). Para um final 4K ou longa, o buffer pode ter centenas de MB a GB, alocado de uma vez, bloqueando o event loop do main durante a leitura + hash síncrono (crypto.createHash.update é CPU-bound em JS thread).
- **Causa:** Hash de integridade computado com leitura total em vez de streaming.
- **Impacto:** Pico de RAM desproporcional (arquivo inteiro em memória) + freeze do main (IPC/health/UI Electron travam) em cada export final grande; com dois exports simultâneos de produções diferentes (single-flight é por run, não global), os picos se somam.
- **Repro:** Exportar final_approved de produção longa/4K; observar pico de RAM ≈ tamanho do MP4 e loop travado durante read+hash.
- **Correção:** Hash em streaming (`fs.createReadStream` → `stream.pipe(hash)`); usar `fs.statSync(finalPath).size` para a checagem de 1024 bytes.
- **Dependências:** Nenhuma.
- **Testes:** Leitura de código; sem execução.

---

## Progresso da auditoria (checkpoint de retomada)

- [x] Confirmado: `docs/audits/findings/agent3-editor-desempenho.md` não existia antes desta auditoria (criado agora).
- [x] Lido integralmente: `src/main/services/editor/editorLipsync.ts` (achado 003).
- [x] Lido: `src/shared/editor/exportPlan.ts` (achados 001, 002).
- [x] Lido integralmente: `src/main/services/editor/editorExport.ts` (395 linhas — workDir `.atlas-editor-*`, timeout `max(15min, duration*15s)`, finally rmSync maxRetries 5, pós-checagem <1024 bytes, cuts sequenciais com renomeio; confirmado, sem achado próprio além de 001/007).
- [x] Lido: `src/main/services/audio/ffmpeg.ts` (achados 007, 008).
- [x] Lido: `src/main/services/aiStudio/imageDecodability.ts` (achado 005); `CreativeRuntimeService.ts` (006); `MotionCompositionEngine.ts` (009); `CreativeToolkitService.ts` (010).
- [x] Confirmado: FFmpeg é spawnado SEM shell (`buildSilentSpawnOptions` força `shell:false, windowsHide:!interactive, detached:false`) → caminhos com espaços/acentos seguros nesta camada; `escapeDrawtext`/`fontfileArg`/`sanitizeFfmpegColor` cobrem escaping de filtergraph. Candidato anterior "caminho não-aspas em -filter_complex_script" RETRATADO (inválido).
- [x] Ler demais arquivos de `src/main/services/editor/` e correlatos — varredura concluída. AgenticEditorSessionSupervisor.ts: heartbeat com `.unref?.()` (:629) e clearInterval+null (:792-794, :1028-1030) — LIMPO. motionTitleExportRenderer.ts: `mediaEls` Map vive no HTML inline do export-worker gerado (limitado por execução) — não é vazamento. artistOutroCreditsGenerator.ts:759/:864 e artistWatermarkGenerator.ts:334/:382/:406 (readFileSync arquivo inteiro + sha256) integram a família 011 (one-off em export, não severo). Demais arquivos (editorMcpSession.ts, cinematicDelivery.ts, editorMedia.ts, editorComfyIngest.ts, editorAudioAlign.ts, hyperframesPoc.ts, EditorAiDirectorService.ts) sem problema severo que motive achado próprio. Escopo 4: SEM achados severos.
- [x] Investigar vazamentos: Pixi/GSAP/animejs listeners, workers, child processes sem kill — SEM achados severos. KineticText.tsx mata timelines GSAP antes de recriar (:52-54) + cleanup retorna função; sem animejs/`ticker.add` no renderer; `pixiEffectFilters.ts` usa Pixi apenas em tipos (sem `new Application`); addEventListener amostrados com limpeza; TODOS os object URLs revogados (EditorPage.tsx setTimeout 2500ms :1866; MusicEditorPage.tsx:380 revoke-before-replace; MotionTitleInspector.tsx:279 setTimeout 1000ms); child processes FFmpeg com activeHandles Set + killActiveFfmpegProcesses (index.ts:351).
- [x] Investigar spawn síncrono/execFileSync no main (005/006/009/010 registrados; CreativeRuntimeService.ts:327/:343 incluídos no 006).
- [x] Investigar vite.config.ts / imports pesados / code-splitting — LIMPO (configuração sem anomalias; sem achado).
- [x] Verificar claim migração v71 (montagem original da IA preservada) contra código — CONFIRMADO, sem gap: `src/main/db/migrations.ts:2487-2488`; `src/main/repositories/editorRepository.ts:475` (preserva primeira montagem original como snapshot), `:510` (compatibilidade com schema pré-v71), `:590` (restaura exatamente a montagem preservada, sem regenerar mídias); `src/main/services/aiStudio/ProgressiveEditorAssemblyService.ts:15,1169,1882` (campo `ai_original_timeline_json`); renderer `EditorPage.tsx:379-387/:2231`, `StudioEditingModule.tsx:561,578,707`; tipos `src/shared/editor/types.ts:342-344`, `src/shared/aiStudio/ipcTypes.ts:1078-1080`; testes dedicados `progressiveEditorAssembly.test.ts:989`, `autonomousCompletenessAndEditor.test.ts:518,528,643`. Escopo 1 completo — sem achado próprio.
- [x] Verificar referências LTX-2.5 residuais (004) — completo; 004 atualizado para COMPROVADO com escopo corrigido (gating funcional correto; residuais são naming/labels obsoletos).
- [x] Verificar gating `exportKind: 'final_approved'` no orquestrador e finalExportQcService.ts — SEM GAP: quatro camadas de enforcement verificadas: (a) `getSceneMedia` fecha com `frame: isFinalExport ? null` (~:13120-13160); (b) `allowPlaceholdersForPreview: !isFinalExport` (:13251); (c) `finalExportQcService.ts` exige `exportKind==='final_approved' && technicalQcPassed && artisticAndLipSyncVerified===true` para `validated_final_export`, com scan real blackdetect(d=0.6:pix_th=0.05)+freezedetect(n=-60dB:d=2.2, timeout 90 s); (d) avanço autônomo (:10654-10700) exige revisão autoral completa (`review.runId===run.id && operationalStage==='completed' && finalPreviewReviewed===true && !timelineMutatedInMemory && temporalReview?.complete && revision===currentTimelineVersion`), com re-agendamento de triggers pendentes no finally. Restauração da montagem original da IA (:13062, string de motivo com `actor:'user'`) e error de restauração (:13032-13048) verificados.
- [x] Verificar resoluções Lipsync (LTX-2.3 HQ-A 1600×896 padrão vs 1280×704) e `resources/lipsync-qc` — CONFERE com invariantes: `productionDirectorConfig.ts:230` ("LTX-2.3 HQ-A (1600×896): faixa 4 s a 24 s em ≥32 GB VRAM") e `:241` ("LTX-2.3 Original (1280×704): 4 s a 30 s em ≥24 GB VRAM"); `ltxVersionCatalog.ts:165` mesma nota HQ-A. `resources/lipsync-qc/` existe com 7 arquivos (atlas_lipsync_qc.py, calibrate.py, convert_stable_syncnet.py, models.lock.json, README.md, requirements-convert.txt, requirements-runtime.txt). Sem novo achado.
- [x] Verificar UI do editor (StudioExportModule.tsx) — CONTROLES CONECTADOS, sem achado. `fileName` com onChange (:240-241) e usado em handleExport (:151-157, rename `_final.mp4`→`_preview.mp4` no preview, `outputFileName`); seletor de resolução com onChange (:248-249) → memo `dimensions` (:125-130) → `width`/`height` passados a `api.aiStudio.exportLocalPreview` (:159-160) — candidato "controle de resolução desconectado" REFUTADO; estados de progresso/erro presentes: banner `isExporting` com StudioProgressBar indeterminada quando `percent==null` (:395-409, data-testid export-running-banner), aviso "exportação continua... ao navegar", botões desabilitados por `!snapshot.editorProject || isExporting` (:454) e `!readyForFinalExport || isExporting` (:464), erros via onNotify + try/catch/finally, cartão de classificação de resultado (previewTierLabel/technicalPassed/artisticStatus/lipSyncNote).

## Resumo A3

**Auditoria concluída em 12/12/2026.** Escopos 1-5 cobertos; 11 achados registrados.

Contagem por severidade: **P0: 0 | P1: 1 | P2: 4 | P3: 6** (total 11).

- **P1 (1):** AUD-V2-A3-002 — Editor (preview vs export): dois caminhos de render independentes (Pixi/GSAP no preview vs aproximações FFmpeg no export), divergência estrutural de resultado entre preview e arquivo final.
- **P2 (4):** AUD-V2-A3-001 — exportPlan.ts reconstrói o filtergraph completo a cada export; AUD-V2-A3-005 — `isImageFileDecodable` síncrono (readFileSync + execFileSync, imageDecodability.ts:514/:837-918) bloqueando o main em chamadas de produção; AUD-V2-A3-007 — ffmpeg.ts descarta erro real no `child.on('error')`; AUD-V2-A3-011 — orquestrador lê o arquivo final inteiro duas vezes (readFileSync + sha256 em ~:13256 e ~:13684).
- **P3 (6):** AUD-V2-A3-003 — editorLipsync.ts O(n·projetos·vídeos) síncrono no main; AUD-V2-A3-004 — COMPROVADO: naming/labels LTX-2.5 obsoletos (gating funcional correto); AUD-V2-A3-006 — CreativeRuntimeService.safeExecSync probes; AUD-V2-A3-008 — appendCapped O(n²) pior caso; AUD-V2-A3-009 — MotionCompositionEngine.ts:193 execFileSync taskkill síncrono duplicando SilentProcessManager; AUD-V2-A3-010 — CreativeToolkitService.probeFfmpegCapabilities double 5s probe.

Escopo 4 (vazamentos/desempenho): **sem achados severos** (evidências no checklist acima). Escopo 5 (UI do editor): sem achados. Escopos 1 (timeline→preview→render→export, final_approved gating, restauração v71), 2 (FFmpeg: 007/008/011) e 3 (Lipsync: 004) completos.