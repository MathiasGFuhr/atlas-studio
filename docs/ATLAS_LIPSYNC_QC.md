# Atlas LipSync QC — seleção de tecnologia, dependências e arquitetura

**Data:** 30/11/2026 · **Status:** dependências A e B autorizadas e instaladas; avaliador integrado em **modo observação** (registra, não bloqueia). Resultados de calibração na seção 7.
Substitui a recomendação da seção 4 de `QUALIDADE_AVALIADOR_LIPSYNC_VIABILIDADE.md` (o estudo continua válido como histórico).

## 1. O que já existe no Atlas (verificado no código)

| Peça | Onde | Situação |
| :--- | :--- | :--- |
| Contrato `LipSyncEvaluationRecord` (`not_evaluated`/`evaluated`, `evaluatorKind`, `domainCaveat`, métricas, evidências) | `src/shared/aiStudio/videoQualityInspection.ts:145` | Existe, sempre preenchido como `not_evaluated`. Sem estados reprovado/inconclusivo/falha do avaliador. |
| QC de performance (técnico + visual multimodal) | `src/main/services/aiStudio/performanceVideoQc.ts` | `lipSyncEvaluation: null` nas duas chamadas; lipsync listado como "não avaliado". |
| Integração com geração/regeneração | `ComfyLipsyncExecutionService.ts:2567-2640` | Reprova → regenera com limite; lipsync não participa. |
| Separação vocal | `musicIntelligence/SourceSeparationService.ts` | Demucs se instalado (não está); senão DSP espectral honesto (`stereo_spectral_dsp`). |
| FFmpeg | `ffmpeg-static` (`audio/ffmpeg.ts → resolveFfmpegPath`) | Disponível e empacotado. Não há ffmpeg no PATH. |
| Python local | Python 3.12.10, numpy 2.5.4, onnxruntime 1.31.1 | Sem torch, OpenCV, MediaPipe. |
| Máquina | i5-7500 (4 núcleos), 16 GB RAM, GTX 1050 2 GB | Avaliação deve rodar na CPU. |

Evidência anterior relevante: a correlação simples boca × energia com a **mixagem** não discriminou (áudio de outra cena r 0,39 vs real 0,15–0,23). O agente multimodal vê ~1 quadro/s — inútil para sincronia fina.

## 2. Levantamento de modelos (licença verificada nas fontes oficiais em 30/11/2026)

| Candidato | Código | Pesos | Tamanho (HEAD real) | Treino | Veredito |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **VocaLiST** (Kadandale, Interspeech 2022) | CC-BY-NC (+ trechos Wav2Lip não comerciais) | Google Drive, sem licença declarada | não informado | Fala (LRS2) **e canto (Acappella)** | Tecnicamente o mais adequado a canto, **bloqueado por licença não comercial**. Só com licença comercial dos autores. |
| **MTDVocaLiST** (ICASSP 2024, 13,3 M parâmetros) | **Sem licença** (= todos os direitos reservados) | `pure_MTDVocaLiST.pth` (release v1.0, pre-release) | 53,3 MB | Destilado do VocaLiST | **Excluído** (sem licença). |
| **SyncNet v2** (VGG/Oxford) | MIT | `syncnet_v2.model`; termos: "research purposes under Creative Commons Attribution" | 54,6 MB | Fala | Leve e é a métrica padrão (LSE-C/LSE-D), mas uso comercial **não autorizado claramente**. Só como linha de base de pesquisa, se o usuário aceitar. |
| **StableSyncNet** (LatentSync 1.6, ByteDance) | Apache-2.0 | `stable_syncnet.pt`, licença **openrail++** (uso comercial permitido, com restrições de uso nocivo que devem acompanhar a redistribuição) | **1,61 GB** | Fala, mais dados, pipeline de face afim | **Selecionado como avaliador audiovisual** (único com licença compatível). Pesado: precisa de benchmark de CPU. |
| S3FD `sfd_face.pth` | MIT (código) | termos VGG | 89,8 MB | — | Desnecessário (MediaPipe substitui). |
| SCRFD (InsightFace) | MIT | modelos "non-commercial research purposes only" | — | — | **Excluído**. |
| UltraFace / YuNet (OpenCV Zoo) | MIT | MIT | YuNet 2023mar 0,23 MB | — | Reserva leve de detecção (só 5 pontos; não mede abertura da boca). |
| **MediaPipe Face Landmarker** | Apache-2.0 | `face_landmarker.task` (pacote PyPI declara Apache 2.0; model card do `.task` a confirmar) | 3,76 MB | — | **Selecionado** para rastreamento facial, 478 pontos e abertura labial. |

Especificação do StableSyncNet (config `syncnet_16_pixel_attn.yaml`): janela de **16 quadros a 25 fps** (0,64 s), **metade inferior do rosto a 256 px**, áudio 16 kHz → mel 80 × 52, embeddings de 2048 dimensões comparados por cosseno. O script de avaliação oficial do LatentSync mede confiança/offset com o SyncNet v2 original (busca ±15 quadros); para o StableSyncNet o Atlas implementa a mesma varredura de deslocamento com cosseno.

Não presumido: nenhum dos modelos com licença comercial foi treinado em canto. Por isso a decisão nunca depende de um único sinal.

## 3. Dependências necessárias (nada instalado ainda)

Tudo isolado em `%APPDATA%\atlas-studio\python-venv-lipsyncqc` (disco C). Pesos baixados **por usuário** na primeira ativação (não redistribuídos no instalador).

| # | Item | Origem | Licença | Tamanho | Uso |
| :- | :--- | :--- | :--- | :--- | :--- |
| 1 | `mediapipe` 1.2.3 (py3-none-win_amd64) | PyPI | Apache-2.0 | 25,7 MB | Runtime |
| 2 | `opencv-contrib-python` 5.1.0.95 (dependência do mediapipe) | PyPI | Apache-2.0 | 59,3 MB | Runtime |
| 3 | `matplotlib` 3.11.2 + `absl-py`, `flatbuffers`, `sounddevice` (dependências do mediapipe) | PyPI | PSF-like / Apache / MIT | ≈ 12 MB | Runtime (não usados diretamente) |
| 4 | `face_landmarker.task` (float16) | storage.googleapis.com/mediapipe-models | Apache-2.0 (a confirmar no model card) | 3,76 MB | Runtime |
| 5 | `stable_syncnet.pt` (LatentSync-1.6) | huggingface.co/ByteDance/LatentSync-1.6 | openrail++ | 1,61 GB | Conversão única → ONNX |
| 6 | Código da arquitetura StableSyncNet | github.com/bytedance/LatentSync | Apache-2.0 | < 1 MB | Conversão única |
| 7 | `torch` 2.15.0 CPU (cp312) + `onnx` 1.23.2 | PyPI | BSD/Apache | 126,7 MB + ≈ 17 MB | **Só na conversão**, em venv descartável; o Atlas roda com onnxruntime (já instalado) |
| 8 | Opcional: `syncnet_v2.model` | robots.ox.ac.uk | pesquisa, CC BY | 54,6 MB | Linha de base de calibração, nunca em produção |
| 9 | Opcional (depois): Demucs 4.1.0 + pesos htdemucs | PyPI / Meta | MIT | 0,1 MB + torch + pesos (tamanho a verificar) | Só se o DSP atual se mostrar insuficiente na calibração |

Total do essencial (1–7): ≈ 1,86 GB em download; em disco no runtime: ≈ 100 MB (mediapipe/opencv) + modelo ONNX (≈ 1,6 GB fp32; quantização int8 só se a calibração provar que não perde discriminação).

## 4. Arquitetura escolhida — dois sinais independentes

**Camada A — articulação (MediaPipe + voz isolada; determinística, interpretável, leve)**
Detecta o defeito mais comum observado: cantor com boca fechada/congelada enquanto a voz canta.
- Áudio de referência = corte do **master** pela janela da cena (`genStartSec`/`genEndSec`, `syncOffsetSec`), nunca o áudio embutido no vídeo; voz isolada pelo DSP existente.
- Intervalos de atividade vocal (energia do stem vocal + limiar adaptativo, com tolerância a respirações).
- Por quadro: rosto rastreado, abertura labial normalizada pela distância interocular, confiança do landmark, oclusão (pontos da boca de baixa visibilidade → microfone).
- Por janela: abertura média, variação e cobertura do rosto. Classes: `mouth_frozen_while_singing`, `insufficient_articulation`, `lip_motion_during_pause`, `face_lost`, `mouth_occluded`. Nota sustentada **não** é penalizada: boca aberta e estável com voz sustentada é válida (exige-se abertura, não variação).

**Camada B — correspondência audiovisual (StableSyncNet via ONNX)**
- Janelas de 16 quadros sobre os intervalos vocais; varredura de deslocamento ±15 quadros; registra offset estimado, margem de confiança (mediana − melhor) e consistência entre janelas (detecta deriva ao longo da cena).
- Só roda em janelas onde a camada A tem rosto rastreado e boca visível.

**Decisão (estados explícitos):** `approved`, `rejected`, `inconclusive`, `not_evaluated`, `regenerating`, `evaluator_failed`.
- Nenhuma métrica é convertida em porcentagem; o relatório mostra os valores brutos e os limiares vigentes.
- Limiares só existem após calibração; até lá o modo é **observação** (registra, não bloqueia).
- Falha do avaliador (`evaluator_failed`) nunca reprova o vídeo.
- Nota visual alta não compensa reprovação de lipsync comprovada.

**Execução:** worker Python chamado pelo `silentProcessManager` com contrato JSON versionado; fila própria (1 avaliação por vez na CPU, baixa prioridade), não bloqueia Flow, análise musical, referências nem exportação; chave de cache = SHA-256(vídeo) + SHA-256(corte de áudio) + versão do avaliador; resultado associado a projeto/artista/cena/versão.

## 5. Protocolo de calibração (antes de qualquer reprovação automática)

Material: "Barulho Que Ele Fez" (V03 v1 reprovado por humano, V03 v2, V04, V05), "Abba, Pai", "A morte perdeu o trono" e demais performances existentes.
Variações sintéticas por FFmpeg (sem tocar nos originais): áudio deslocado 100/200/500/1000 ms, áudio de outra cena, boca congelada (quadro repetido na região da boca), além dos casos reais: nota sustentada, microfone, câmera intensa, barba, pausas.
Conjuntos separados de calibração e validação (por música). Medidas: aprovações/reprovações corretas, falsas aprovações, falsas reprovações, erro do offset em ms, tempo de CPU por segundo de vídeo, % inconclusivo.
Ativar reprovação automática **somente** se a validação separar os casos com margem consistente.

## 6. Incrementos

1. Sem downloads: contrato e estados, fila com cache por hash, preparo de áudio/quadros via FFmpeg, atividade vocal, modo observação, exibição "não avaliado" na Produção de Mídia, testes de contrato.
2. Após autorização dos itens 1–4: camada A + calibração da camada A.
3. Após autorização dos itens 5–7: conversão ONNX, benchmark de CPU, calibração da camada B.
4. Testes A/B de prompt (atual × canto × canto + letra), mesma imagem/seed/áudio — exige GPU paga e autorização separada.
5. Reprovação e regeneração automáticas com diagnóstico de causa, apenas após o item 3 validado.

## 7. Implementação (30/11/2026)

### Instalação (fora do userData de produção)
`%LOCALAPPDATA%\AtlasStudio\lipsync-qc\` (sobrescrevível por `ATLAS_LIPSYNC_QC_HOME`):
- `venv\` — Python 3.12: mediapipe 1.2.3, opencv-contrib 5.1, onnxruntime 1.32, numpy (≈ 444 MB instalado).
- `models\face_landmarker.task` — sha256 `64184e22…bc9ff`, 3.758.596 bytes.
- `models\stable_syncnet_{visual,audio}.onnx` — convertidos de `source\stable_syncnet.pt` (sha256 `77678d13…25118`, 1.605.328.746 bytes, LatentSync-1.6, openrail++) por `resources/lipsync-qc/convert_stable_syncnet.py`; reimplementação mínima carregada em modo estrito; diferença máxima ONNX × torch 4×10⁻⁷. Manifesto com hashes em `models\stable_syncnet_manifest.json`.
- O venv de conversão (torch CPU) ficou em `C:\atlas-qc-convert` (descartável; caminho curto por limite de caminho do Windows).

### Componentes
| Peça | Arquivo |
| :--- | :--- |
| Worker de medição (FFmpeg → 25 fps, mel Wav2Lip idêntico ao treino, voz por DSP de canal central, rastreamento facial por região, alinhamento afim de 3 pontos do LatentSync, varredura ±30 quadros) | `resources/lipsync-qc/atlas_lipsync_qc.py` |
| Calibração com variantes sintéticas | `resources/lipsync-qc/calibrate.py`, `scripts/lipsync-qc-calibration-report.ts` |
| Contrato, estados, classificador, perfil versionado, diagnóstico | `src/shared/aiStudio/lipSyncQc.ts` |
| Runtime (descoberta do ambiente, execução com timeout e prioridade baixa) | `src/main/services/lipsyncQc/lipSyncQcRuntime.ts` |
| Fila independente persistida, cache por hash, sem duplicatas, tentativas limitadas | `src/main/services/lipsyncQc/LipSyncQcQueue.ts` |
| Gravação em `qcReport.lipSyncQc` do asset (por versão) | `src/main/services/lipsyncQc/index.ts` |
| Enfileiramento após o QC técnico/visual de cada versão vocal (fora da sessão de GPU) | `ComfyLipsyncExecutionService.ts` |
| Painel "QC das performances vocais" (técnico, visual, lipsync, histórico, relatório, abrir no intervalo) | `StudioPerformanceQcPanel.tsx`, `performanceQcView.ts` |
| Experimento de prompt A/B/C (fora da produção) | `src/shared/aiStudio/ltxVocalPromptExperiment.ts` |

### Decisões tomadas pelos dados
- **Rastreamento por região:** o detector do Face Landmarker reduz o quadro a 128 px; em planos médios 16:9 o rosto sumia (55% de cobertura em V01). Busca em blocos + recorte em volta do último rosto elevou para 73% (o restante é perfil acentuado/mão/microfone).
- **Deslocamento natural do LTX-2.5:** em todas as cenas aprovadas o pico fica em +1/+2 quadros (≈ 40–80 ms com a boca levemente adiantada). É a referência (`baselineOffsetFrames = 2`), não um erro.
- **Faixa de decisão ±15 quadros, varredura ±30:** a extensão custa ≈ 2 s de CPU e permite estimar atrasos grandes (V03) sem mudar a decisão calibrada.
- **Atividade vocal:** "piso + 10 dB" falhava com canto contínuo (o piso é a própria voz) → `p95 − 20 dB` com piso absoluto de −50 dBFS.
- **Boca fechada/imóvel só com voz forte (p95 − 12 dB):** evita reprovar caudas de frase e sussurros (V02).
- **Boca imóvel:** menor amplitude labial em 1,5 s de canto real = 0,040; vídeo congelado ≤ 0,013 → limiar 0,02.
- **Áudio embutido do LTX** está alinhado ao WAV de geração em todas as cenas medidas (−40 a −60 ms); portanto um deslocamento labial detectado vem da geração, não do recorte.

## 8. Calibração v1 — resultados medidos (perfil `ltx25-singing-v1`)

Evidência: `docs/lipsync-qc-calibration-v1.json` (100 medições reais) e `docs/lipsync-qc-calibration-v1-manifest.json`.
Reproduzir: `python -I resources/lipsync-qc/calibrate.py <manifest> <runs>` e
`npx vite-node --config <config vazio> scripts/lipsync-qc-calibration-report.ts -- <runs> --unverified abba-V03-v1,abba-V05-v1,abba-V09-v1,abba-V10-v1 --known-bad barulho-V03-v1`.

Conjuntos separados por música: **calibração = "Abba, Pai"** (12 performances: V01–V10, V08 v1/v2, V09 v1/v2); **validação = "Barulho Que Ele Fez"** (V03 v1, V03 v2, V04, V05), avaliada só depois de os limiares serem congelados, sem reajuste.

| Conjunto | Casos decididos | Aprovações corretas | Reprovações corretas | Falsas aprovações | Falsas reprovações | Inconclusivos |
| :--- | :-: | :-: | :-: | :-: | :-: | :-: |
| Calibração (Abba) | 70 | 8 | 62 | 0 | 0 | 0% |
| Validação (Barulho) | 24 | 3 | 18 | 0 | 0 | 12,5% (3 vídeos congelados cujo 1º quadro não tem rosto) |

- Variantes sintéticas reprovadas: áudio deslocado +200/+500/+1000/−200/−500 ms, áudio de outra cena e vídeo congelado — **80 de 80 decididas como reprovação**, nenhuma aprovada.
- ±100 ms (só V01/V02): limítrofe por definição (1 reprovado, 1 aprovado).
- **Erro de estimativa do offset:** média 11 ms, máximo 20 ms (n = 26; resolução 40 ms).
- **CPU (i5-7500, prioridade baixa, 3 threads):** média 6,6 s de CPU por segundo de vídeo (≈ 45–90 s por cena de 7–10 s).
- **Ponto de verdade humana:** Barulho V03 v1, reprovado antes por revisão humana e aprovado pelo QC visual, foi reprovado pelo LipSync QC (`MOUTH_CLOSED_WHILE_SINGING`); a regeneração V03 v2 foi aprovada.

### Limites honestos desta calibração
- Os originais **não têm rótulo humano de lipsync** (o `approval_status` do banco vem do QC técnico/visual). "Aprovação correta" dos originais significa coerência com a premissa de que estão sincronizados — não prova.
- O avaliador reprovou 4 originais de "Abba, Pai" que precisam de revisão humana antes de qualquer conclusão:
  - **V03 v1** — sem correspondência em ±600 ms; a faixa estendida e a correlação abertura × voz apontam a boca ≈ 0,7–1 s **atrasada**. O áudio embutido está alinhado ao WAV de geração (−40 ms), então o deslocamento vem da geração.
  - **V05 v1** — plano aberto: o cantor caminha ≈ 2,5 s enquanto a voz já soa; sem correspondência em nenhum deslocamento.
  - **V09 v1** — boca fechada e imóvel durante voz forte, sem correspondência (a regeneração V09 v2 tem correspondência, com aviso de sincronia parcial).
  - **V10 v1** — boca fechada durante voz forte, sem correspondência.
- V07 v1 e V09 v2: aprovados com aviso `PARTIAL_SYNC` (37% e 44% das janelas correspondem).
- Nenhuma cena com dueto, coral, microfone cobrindo a boca de frente ou câmera muito agitada existia no material; esses casos ficam sem medição (rosto perdido → inconclusivo).

### Modo de operação
- **Observação** (padrão e único permitido hoje): `enforcementValidated = false`. O resultado é gravado em `qcReport.lipSyncQc` e mostrado no painel; a produção não é bloqueada.
- Para ativar `enforce` (reprova e pede regeneração direcionada): revisão humana dos 4 originais acima + das aprovações, e um segundo conjunto de validação (ex.: as primeiras performances de "A morte perdeu o trono"). Só então marcar `enforcementValidated = true` e usar `ATLAS_LIPSYNC_QC_MODE=enforce`.
