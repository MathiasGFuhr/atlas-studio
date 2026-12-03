# Validação Prática Real — Edição Autônoma com IA no Editor ("O Muro Caiu · AI Studio Revisão")

- **Data:** 2026-12-03
- **Repositório canônico:** `C:\Projetos\AtlasStudio-dev`
- **Branch:** `codex/desenvolvimento-local`
- **Projeto real testado:** `O Muro Caiu · AI Studio Revisão` (`editor_project_id: 470414f9-a604-4a39-8c1b-6507ea1852cf`, `ai_studio_run_id: 5cfeef8a-57cc-454f-b2c4-f0122b3643bb`, duração master `153.20s` / `02:33`, 24 fps, 16:9)
- **Isolamento de segurança:** Executado 100% sobre cópia isolada (`D:\AtlasStudio-CreativeRuntime\validation-runs\o-muro-caiu-2026-12-03\user-data`), sem alterar `C:\Projetos\AtlasStudio-Piloto\user-data\atlas-studio.db`, sem tocar nas mídias originais em `D:\Canais Youtube\Daniel De Jesus\Novas Dezembro\O Muro Caiu`, sem gastar créditos externos (Flow/RunPod/API paga) e sem `git push` ou release.
- **Provedor de IA real utilizado:** **Claude (`claude-opus-5-5`)** via CLI oficial autenticado (`claude.exe 2.1.335`, assinatura Claude Pro) acionado pela interface do Editor (`Editar com IA → Claude → Direção Cinematográfica Aberta (100% IA)`).

---

## 1. Resumo Executivo do Teste Real

A validação prática foi executada ponta a ponta sobre o projeto real já montado no Editor, partindo exatamente do estado observado no print (`17 QC OK · 2 provis. · 1 edit. · 2 correção`, Monitor de Programa preto).

1. **Bug real do Monitor de Programa preto confirmado e corrigido na causa raiz:** o player não estava apenas ocioso; 3 causas técnicas combinadas deixavam o `<video>` em `readyState: 0` ao abrir e em loop de `net::ERR_ABORTED` ao reproduzir (`paused: true`). Após a correção, o monitor abriu instantaneamente em `readyState: 4` (`1286×720`, `avgLuma: 68.48`) e reproduziu continuamente (`paused: false`, `0` erros no console), validado em **9 timestamps críticos** após reinício do app.
2. **Edição autônoma real com Claude (`claude-opus-5-5`) executada sem intervenção manual clipe a clipe:** o **Open Creative Engine** (reaproveitando Media Intelligence, Music Intelligence, Creative Runtime Depth Anything V2 Small ONNX, Laboratório de Montagem A/B/C e QC 17) executou em **179s**, fechou a lacuna visual, promoveu take limpo, resolveu todas as cenas provisórias e de correção, equalizou a continuidade de exposição e integrou o plano autoral do Claude com **QC 17: 93/100 (Aprovado, 0 defeitos)**.
3. **Exportação real MP4 funcional validada:** o motor nativo `exportEditorProject` renderizou o videoclipe completo de **02:33.21 (`46.74 MB`, H.264 1280×720 24fps + AAC 48kHz stereo do master WAV original)** em 229s, confirmado via `ffprobe`, `blackdetect`, `freezedetect` (`0` frames congelados, `0` lacunas não intencionais) e inspeção visual direta dos frames renderizados.

---

## 2. Problemas Encontrados na Auditoria Forense (Antes)

### 2.1 Monitor de Programa Preto (Bug Real Confirmado via CDP)
Ao abrir o projeto no Electron antes da correção (`before-t0.png` e `before-playing.png`):
- Em `t=0` (4,5s após abertura): `<video>` preso em `readyState: 0`, `videoWidth: 0`, monitor 100% preto.
- Ao clicar Reproduzir: `<video>` preso em `paused: true`, `readyState: 1`, sem avançar frames.
- **3 causas raiz identificadas:**
  1. `assetPlaybackUrl()` servia os MP4s originais (LTX-2.3 / Veo com átomo `moov` no final do arquivo de 4,4–10,7 MB), ignorando os `proxy.mp4` já gerados (`720p`, `faststart` com `moov` no byte 32 e keyframes a cada 0,5s).
  2. `MediaPanel.tsx` renderizava ~80 miniaturas em resolução completa sem `loading="lazy"` nem `&w=360`, saturando o pool de 6 conexões simultâneas do Chromium ao protocolo `atlas-media://local` e bloqueando o carregamento do `<video>`.
  3. `PreviewPlayer.tsx` (`syncMedia()`) forçava `el.currentTime = target` a cada ~50ms enquanto `playing && readyState < 2`, abortando o decode repetidamente (`net::ERR_ABORTED`) e impedindo a reprodução.

### 2.2 Problemas de Timeline, Mídia, Sincronismo e Continuidade
- **0 arquivos quebrados/ausentes em disco** (81 assets íntegros), porém:
- **Lacuna visual real de `0.54s` (`48.98s–49.52s`):** o B-roll `B04` tinha `3.92s` de duração útil para um slot planejado de `4.46s`, gerando tela preta entre `B04` e `V04`.
- **3 cenas estáticas congeladas (`23.26s` no total):**
  - `S02 (I04)` (`6.58s–13.15s`, `6.58s`): imagem estática `B02_frame_v1.png` (`provisional`).
  - `S08 (V04)` (`49.52s–57.72s`, `8.20s`): imagem estática `V04_frame_v6.jpg` congelada com a boca aberta durante vocal (`provisional`).
  - `S19 (V11)` (`123.50s–131.98s`, `8.48s`): imagem estática `V11_frame_v7.jpg` no clímax final (`locked: true` herdado de override de frame).
- **2 cenas marcadas para correção (`needs_correction`):**
  - `S12 (V07)` (`78.08s–82.30s`): usava `V07_lipsync_v3.mp4` (tatuagem de cruz espelhada), embora o take limpo `V07_lipsync_v2.mp4` já estivesse aprovado em disco.
  - `S06 (V03)` (`35.16s–45.06s`): apresentava `3.50s` de abertura instrumental antes da entrada vocal (`"Fiz da diferença um muro"` em `38.66s`) com artefatos de espera no take.
- **4 saltos severos de exposição (`|ΔY| ≥ 28`, máximo `39.2`):** `V02→V12 (-38.1)`, `B05→V07 (-38.1)`, `I05→I01 (+39.2)`, `I02→I08 (+28.1)` e **zero `colorGrade`** aplicado nos 22 clipes.
- **Montagem plana e repetitiva:** blocos monolíticos de 6–10s sem variação de enquadramento, sem fade-in/fade-out dramático, sem créditos de encerramento e com risco de duplicação de título de abertura.
- **Bugs de infraestrutura descobertos durante a execução real:**
  - `CreativeToolkitCard.tsx`: 2 erros pré-existentes de TypeScript (`size="sm"` inexistente em `Button`).
  - `ClaudeService.ts`: prompts longos (>4000 chars) passados via argumento CLI no Windows corriam risco de `ENAMETOOLONG` (corrigido com envio via `stdin`).
  - `neural_worker.py`: easing cosseno puro em Depth 2.5D disparava `freezedetect` nas pontas (`0.75s` em `I04`, levando QC a `85/100 Ajustar`); corrigido com blend linear+cosseno (`45%/55%`) e zoom contínuo `1.04→1.11`.
  - `CreativeRuntimeActiveBadge.tsx`: sobrepunha o selo `Salvo` em viewports de 1440px (corrigido com `hidden 2xl:inline-flex`).
  - `EditorAiDirectorService.ts`: ao remapear IDs temporários (`remed_*`) dos 4 novos assets salvos no SQLite, o `aiBaselineFingerprint` ficava com o ID antigo, exibindo `18 QC OK · 4 edit.` no cabeçalho (corrigido para recalcular o fingerprint após o remap).

---

## 3. Correções Aplicadas Automaticamente

### 3.1 Correções no Código do Editor & Open Creative Engine
- **Monitor de Programa (`editorMedia.ts`, `PreviewPlayer.tsx`, `MediaPanel.tsx`, `EditorPage.tsx`):** preferência por `proxyUrl` faststart em vídeo com fallback automático em `onError`, `poster` imediato no `<video>`, proteção contra seek-thrashing em `syncMedia()`, miniaturas lazy `360px` no `MediaPanel` e recarga imediata de novos assets IA em `handleApplyAiTimeline`.
- **Remediação Autônoma da Timeline (`OpenCreativeEngineOrchestrator.ts` — Estágio 3.5 + 15b):**
  - **R1 (Lacunas visuais > 0.08s):** extensão óptica suave em B-roll não-vocal (`B04` `3.92s → 4.58s`, slow-mo 19.4% H.264 `faststart`), preservando estritamente `LIPSYNC_INTERPOLATION_GUARD_BLOCKED` em clipes vocais.
  - **R2 (Cenas `needs_correction`):** promoção automática de takes alternativos mais limpos já existentes em disco (`V07 v3 → v2` mantendo `syncOffset=0.65s`); cobertura de lead-in não-vocal em `V03` (`35.16s–38.31s`) com cutaway instrumental único + enquadramento `107%` no trecho vocal mantendo `inPoint=3.80s` (`0.65s + 3.15s`).
  - **R3 (Cenas provisórias estáticas):** conversão local gratuita em vídeo H.264 2.5D real via `Depth Anything V2 Small ONNX` (`neural_worker.py`) + transcodificação H.264 `yuv420p +faststart` + cutaways instrumentais **sem repetição** (`sharedUsedCutawayAssets`: `I01`, `I08`, `I05`).
- **Direção Aberta com Claude (`ClaudeService.ts`, `montageLabAndDirector.ts`, `MontageLabService.ts`, `EditorAiDirectorService.ts`, `aiDirector.ts`):** envio via `stdin` para prompts longos, passagem de `editableClips` reais, legendas/letra reais, takes alternativos e referências aprovadas da obra; equalização bidirecional de exposição baseada em `clipMetrics`; deduplicação automática de títulos de abertura sobrepostos; QC 17 honesto verificando lacunas visuais, cenas provisórias e cenas em correção.
- **Exportação Headless/MCP (`types.ts`, `editorHandlers.ts`):** suporte opcional a `outputPath` em `EditorExportRequest` preservando `dialog.showSaveDialog` no fluxo manual do usuário.

### 3.2 Ações Autônomas Executadas na Timeline de "O Muro Caiu"
1. Lacuna de `0.54s` (`48.98s–49.52s`) fechada automaticamente com `B04 (B-roll Estendido)` (`4.58s`, `fadeIn/Out 0.32s`).
2. `V07 (correção)` trocado automaticamente de `V07_lipsync_v3.mp4` (tatuagem espelhada) para `V07_lipsync_v2.mp4` preservando `syncOffset=0.65s`.
3. `V03 (correção)` recebeu cutaway `I01 (Performance v1)` (`35.16s–38.31s`, `scale=1.12`) no trecho sem vocal + enquadramento `1.07` no trecho vocal (`38.31s–45.06s`, `inPoint=3.80s`, `syncOffset=0.65s` intacto).
4. `I04 (provisória)` convertida em vídeo real `I04 (Depth 2.5D Movimento)` (`6.58s`).
5. `V04 (provisória, boca aberta congelada)` substituída por `V04 (Depth 2.5D Banda)` (`3.94s`, referência aprovada de plano aberto) + cutaway `I08 (Performance v1)` (`4.26s`, `scale=1.04`).
6. `V11 (estática no clímax)` convertida em `V11 (Depth 2.5D Movimento)` (`4.41s`) + cutaway `I05 (Performance v1)` (`4.07s`, `scale=1.10`).
7. Plano autoral do **Claude (`claude-opus-5-5`)** integrado com 7 ajustes: fade-in inicial (`1.1s` em `I03`), push-in dramático no clímax vocal (`1.05` em `V10`), fade-out contemplativo final (`1.8s` em `I08`), título de abertura único `"O Muro Caiu"` (`2.0s–5.8s`) e créditos finais (`146.2s–150.4s`).
8. **Equalização paramétrica de cor (`Intimate Natural Warmth`)** aplicada em todos os 25 clipes de vídeo (`exposure`, `contrast`, `saturation`, `temperature 5400K–5600K`), preservando 100% do master `original.wav` travado e das 22 legendas sincronizadas.

---

## 4. Comparação Antes vs Depois

| Métrica / Critério | Antes (Estado Inicial) | Depois (Pós-Claude + Correções) |
| --- | --- | --- |
| **Monitor de Programa ao abrir (`t=0`)** | Preto (`readyState: 0`, `0×0`) | Renderizando (`readyState: 4`, `1286×720`, `avgLuma: 68.48`) |
| **Reprodução ao vivo (Play)** | Travada (`paused: true`, `readyState: 1`) | Fluida (`paused: false`, `readyState: 4`, `0` erros console) |
| **Lacunas visuais (> 0.05s)** | 1 lacuna (`0.54s` em `48.98s–49.52s`) | **0 lacunas** (`0.00s` contínuo até `153.20s`) |
| **Cenas provisórias (stills congelados)** | 3 (`I04`, `V04`, `V11` — `23.26s` estáticos) | **0** (todas em vídeo H.264 real com movimento 2.5D + cutaways) |
| **Cenas marcadas para correção** | 2 (`V03`, `V07`) | **0** (`V07` promovido para `v2`; `V03` lead-in coberto) |
| **Cutaways repetidos** | — | **0 repetições** (3 cutaways únicos: `I01`, `I08`, `I05`) |
| **Total de clipes na timeline** | 46 (22 vídeo + 22 legendas + 1 título + 1 master) | **50** (25 vídeo + 22 legendas + 2 títulos + 1 master) |
| **Títulos sobrepostos na abertura** | Risco de duplicação (0:00–0:05) | **1 título único** (`2.00s–5.80s`) + créditos finais (`146.20s–150.40s`) |
| **Color Grading aplicado** | 0 de 22 clipes | **25 de 25 clipes** (arco `Intimate Natural Warmth`) |
| **Saltos severos de exposição (`\|ΔY\| ≥ 28`)** | 4 (máx. `39.2` em `I05→I01`; `B05→V07 = -38.1`) | **1** (máx. `29.8`; `B05→V07 = -3.7`, `I05→I01 = +24.6`, `V02→V12 = -27.8`) |
| **Frames congelados no MP4 (`freezedetect`)** | 3 blocos estáticos (`23.26s`) | **0** |
| **QC 17 (Open Creative Engine)** | Bloqueado (`readyForFinalExport: false`) | **93/100 · Aprovado (`0` defeitos)** |
| **Master WAV & `syncOffset=0.65s`** | `original.wav` (`153.20s`), `in=0.65s` | **100% preservados** (`V03 in=3.80s = 0.65+3.15s`, demais vocais `in=0.65s`) |

---

## 5. Evidências de Preview Funcional e Persistência

Evidências capturadas no Electron real (`1440×900`, `0` erros no console) em `D:\AtlasStudio-CreativeRuntime\validation-runs\o-muro-caiu-2026-12-03\screenshots\`:
- **Antes do fix:** `before-t0.png` (monitor preto `readyState: 0`), `before-playing.png` (travado em `paused: true`).
- **Pós-fix & pós-Claude:** `after-preview-fix-t0.png`, `after-ai-director-panel.png`, `after-ai-playing.png`.
- **Verificação multi-timestamp após reinício do Editor (9/9 em `readyState: 4`):**
  - `t=3.2s` (`preview-t03-I03-title.png`): `I03` + título `"O Muro Caiu"` (`1286×720`, `luma=42.15/216.61`)
  - `t=9.0s` (`preview-t09-I04-depth25d.png`): `I04 (Depth 2.5D Movimento)` (`1286×720`, `luma=67.21/205.49`)
  - `t=36.5s`: `V03` cutaway `I01` (`1286×720`, `luma=81.70/251.53`)
  - `t=40.5s`: `V03` vocal `107%` (`1286×720`, `luma=68.71/242.00`)
  - `t=49.25s` (`preview-t49-B04-gap-fixed.png`): **antiga lacuna preta**, agora `B04 (B-roll Estendido)` (`1280×720`, `luma=106.14/251.81`)
  - `t=51.5s` (`preview-t51-V04-depth25d.png`): `V04 (Depth 2.5D Banda)` (`1286×720`, `luma=95.81/253.89`)
  - `t=80.0s` (`preview-t80-V07-v2.png`): `V07 (Performance v2)` limpo (`1286×720`, `luma=69.41/253.00`)
  - `t=125.5s` (`preview-t125-V11-depth25d.png`): `V11 (Depth 2.5D Movimento)` (`1286×720`, `luma=94.26/253.71`)
  - `t=148.0s` (`preview-t148-outro.png`): `I08` outro + créditos (`1286×720`, `luma=89.26/253.71`)

---

## 6. Evidência de Exportação Real Funcional

- **Arquivo exportado:** `D:\AtlasStudio-CreativeRuntime\validation-runs\o-muro-caiu-2026-12-03\exports\O-Muro-Caiu-AI-Edited-720p.mp4`
- **Motor utilizado:** `window.atlas.editor.export` → `exportEditorProject()` (pipeline nativo do Editor)
- **Tempo de render:** `229s` (`0% → 10% → … → 100% → done`)
- **Tamanho:** `46.74 MB` (`49,007,866 bytes`)
- **Streams (`ffmpeg -i`):**
  - Duração: `00:02:33.21` (alinhada ao master `153.20s`)
  - Vídeo: `h264 (High), yuv420p(progressive), 1280x720 [16:9], 2357 kb/s, 24 fps`
  - Áudio: `aac (LC), 48000 Hz, stereo, 195 kb/s` (derivado do `original.wav` travado)
- **Auditoria automatizada do MP4:**
  - `freezedetect (n=-60dB, d=1.2s)`: **0 ocorrências**
  - `blackdetect (d=0.15s, pix_th=0.08)`: apenas `152.917s–153.167s` (`0.25s`, cauda do fade-out intencional de `1.8s` no encerramento)
- **Prova visual do MP4 renderizado:** `D:\AtlasStudio-CreativeRuntime\validation-runs\o-muro-caiu-2026-12-03\exports\export-contact-sheet.png` (grade 3×3 extraída diretamente do MP4 nos 9 timestamps críticos).

---

## 7. Validação Técnica (Testes, Build e UI)

- **Vitest:** 6 arquivos / 29 testes passando (`OpenCreativeEngineOrchestrator.test.ts`, `MontageLabService.test.ts`, `EditorAiDirectorService.test.ts`, `claudeProvider.test.ts`, `cinematographicValidationPhase11.test.ts`, `ipcRegistrationAudit.test.ts`).
- **Typecheck + Build (`npm run build`):** `tsc` (node, web, extension) + Vite (renderer, main, preload) + `check-build-freshness.mjs` OK.
- **Auditoria UI (`impeccable detect --changed --no-advisory`):** 0 anti-padrões detectados nos arquivos alterados.
- **Observação transparente:** durante a corrida ao vivo com o Claude antes do ajuste final no remap de `aiBaselineFingerprint` em `EditorAiDirectorService.ts`, o cabeçalho exibiu `18 QC OK · 4 edit.` (os 4 assets recém-criados mantinham o ID temporário `remed_*` no fingerprint). A causa raiz foi corrigida imediatamente após a inspeção, sem mascarar o resultado original da execução.
