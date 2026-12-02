# Relatório Técnico — PoC Whisper + FFmpeg 8 (`af_whisper`)

Data: **2 de dezembro de 2026**  
Base: `C:\Projetos\AtlasStudio-dev` · Branch: `codex/desenvolvimento-local`  
Hardware testado (CPU-only, sem GPU/CUDA): **Intel Core i5-7500 @ 3.40 GHz (4 núcleos / 4 threads), 16,0 GB RAM**  
Runtime isolado da PoC (fora do PATH global e sem alterar `ffmpeg-static`): `C:\Projetos\AtlasStudio-Whisper8-PoC\`

---

## 1. Diagnóstico do Estado Atual

| Item | Estado real diagnosticado |
| --- | --- |
| **Motor de transcrição em produção** | **`faster-whisper 1.2.1`** via **Python 3.12.10** + **CTranslate2 4.8.5** (`int8` em CPU) + `av 19.0.2` + `numpy 2.5.4`, acionado por `src/main/services/shorts/transcribeLocal.ts` (`FASTER_WHISPER_SCRIPT`) e orquestrado por `src/main/services/aiStudio/MusicAnalysisPipelineService.ts`. |
| **FFmpeg atual no projeto** | `ffmpeg-static@^5.3.0` → **`FFmpeg 6.1.1-essentials_build-www.gyan.dev`** (2023). Nenhum `ffmpeg` global no `PATH`. |
| **Suporte ao filtro `whisper`** | **Ausente** no FFmpeg 6.1.1 empacotado (`-filters` retorna 0 ocorrências). O filtro nativo `whisper` (`whisper.cpp`) foi introduzido a partir do **FFmpeg 8.0**. |
| **Modelos locais disponíveis** | Cache HuggingFace (CTranslate2): `faster-whisper-small` (463,7 MB), `faster-whisper-medium` (1.459,7 MB), `faster-whisper-medium.en` (1.459,6 MB), `faster-whisper-large-v3-turbo` (1.546,5 MB). Modelos GGML no host antes da PoC: **0**. |
| **Alinhamento da letra** | `src/shared/aiStudio/lyricAlignment.ts` (`alignLyricsToAudioCues`) + `src/shared/musicIntelligence/lyricAlignmentEngine.ts` (`buildVocalAlignment`): chave fonética PT-BR/multilíngue + DP monotônico global. Opera em modo **`word_level`** quando há timestamps por palavra (DTW do `faster-whisper`) e degrada para **`cue_level`** quando recebe apenas segmentos/frases. Auditado por `auditMusicAnalysisQuality` (`musicQualityControl.ts`) com até 2 rodadas de reparo cirúrgico por janela (`startSec`/`endSec`). |
| **Isolamento vocal & dependências** | `demucs` e `torch` **não estão instalados**; produção usa **isolamento vocal STFT centro/banda vocal em memória** (Mid/Side + passa-banda 90 Hz–7200 Hz em `transcribeLocal.ts`) e análise acústica DSP nativa (`acousticEngine.ts`). Dependência externa crítica atual: **Python 3.12 + pacotes pip** no ambiente do usuário. |

---

## 2. Runtime Isolado e Escopo da Prova de Conceito

- **Binário isolado:** **FFmpeg `8.1.1-full_build-www.gyan.dev`** (`--enable-whisper`), validado via `-h filter=whisper`.
- **Opções reais expostas pelo filtro `whisper` no FFmpeg 8.1.1:**
  `model`, `language`, `queue`, `use_gpu` (`0` = CPU), `gpu_device`, `destination`, `format` (`text|srt|json`), `max_len`, `vad_model`, `vad_threshold`, `vad_min_speech_duration`, `vad_min_silence_duration`.
- **Lacunas funcionais verificadas no `af_whisper` para música:**
  - Não expõe `word_timestamps` / alinhamento DTW acústico (`format=json` emite NDJSON por segmento em ms; sonda com `max_len=1` comprovou quebra em subpalavras BPE como `"sang"`+`"ue"` / `"most"`+`"rou"` com tempos proporcionais ao número de caracteres, ~275 ms/char, sem espaço preservado e com deslocamentos de até 4,6 s).
  - Não expõe `no_speech_threshold`, `log_prob_threshold`, `compression_ratio_threshold`, `temperature` fallback, `condition_on_previous_text=false`, `beam_size` nem `initial_prompt`/`vocabHint`.
- **Modelos GGML multilíngues avaliados (CPU modesto):**
  - `ggml-base.bin` (141,1 MB)
  - `ggml-small-q5_1.bin` (181,3 MB)
  - `ggml-medium-q5_0.bin` (514,2 MB)
  - `ggml-large-v3-turbo-q5_0.bin` (547,5 MB)
  - `ggml-silero-v5.1.2.bin` (0,84 MB — Silero VAD)
- **Músicas reais avaliadas (cópias isoladas somente-leitura, letra oficial como referência):**
  1. **O Muro Caiu** (`153,2 s`, 117 BPM, bluegrass/country gospel, barítono limpo, intro instrumental de 19,5 s e solo instrumental de ~20 s; 22 versos / 141 palavras).
  2. **Belém foi só o começo** (`146,0 s`, 134 BPM, country gospel acelerado; 24 versos / 148 palavras).
  3. **Festa no Céu** (`182,8 s`, 110 BPM, swing gospel denso; 36 versos / 273 palavras).
- **Variantes de áudio comparadas:** `master` (WAV estéreo original) vs `vocal_dsp` (vocal isolado pelo mesmo filtro STFT centro-vocal da produção; sem stems Demucs na máquina) + variante pura FFmpeg (`pan=mono,highpass=90,lowpass=7200`).
- **Módulo e harness isolados:** `src/main/services/audio/whisperFfmpeg8Poc.ts`, `src/main/services/audio/whisperFfmpeg8Poc.test.ts` e `scripts/poc-whisper-ffmpeg8-benchmark.mjs` (reutilizando `alignLyricsToAudioCues`, `auditMusicAnalysisQuality`, `runAcousticAnalysis` e `buildSrt` sem modificar produção).

---

## 3. Resultados Comparativos Reais (25 execuções completas em CPU)

### 3.1 Médias Consolidadas nas 3 Músicas Reais

*(Referência temporal DTW de alta precisão: `faster-whisper large-v3-turbo int8` em `vocal_dsp`.)*

| Motor / Configuração | Áudio | WER médio | Omitidas (média) | Inventadas (média) | Cobertura letra | QC médio | Modo alinh. | Erro início MAE / P90 | Pausas instr. limpas / Recall | Tempo médio (RTF) | RAM pico | CPU média (4C) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| **Faster Whisper `turbo` (int8)** *(ref. DTW)* | `vocal_dsp` | **3,1%** | 6,3 | **0,7** | **99,1%** | **98** | `word_level` | `0,000 s` / `0,000 s` | **100% / 100%** | 314,6 s (`1,99×`) | 1.895 MB | 19,9% |
| **Faster Whisper `small` (int8)** *(produção P1)* | `vocal_dsp` | **7,0%** | 13,3 | **0,3** | 97,7% | 86,7 | `word_level` | **`0,284 s` / `0,727 s`** | **90,9% / 88,9%** | **126,4 s (`0,79×`)** | 710 MB | **14,1%** |
| **FFmpeg 8 `ggml-small-q5_1` (`q30`)** | `master` | 8,8% | 13,3 | 4,7 | 98,1% | 91,7 | `cue_level` | `0,775 s` / `1,522 s` | 79,0% / 80,6% | 127,2 s (`0,79×`) | **479 MB** | 36,9% |
| **FFmpeg 8 `ggml-small-q5_1` (`q30`)** | `vocal_dsp` | 10,9% | 21,3 | 3,0 | 94,4% | 83,0 | `cue_level` | `0,745 s` / `1,504 s` | 81,1% / 80,6% | 142,9 s (`0,89×`) | 514 MB | 32,7% |
| **FFmpeg 8 `ggml-large-v3-turbo-q5_0` (`q30`)** | `vocal_dsp` | **4,5%** | **5,7** | 4,7 | **99,1%** | **98** | `cue_level` | **`1,434 s`** / `1,480 s` | **27,3% / 25,0%** | 367,3 s (`2,28×`) | **779 MB** | 40,0% |
| **FFmpeg 8 `ggml-base` (`q30`)** | `vocal_dsp` | 18,8% | 30,7 | 5,0 | 96,8% | 86,3 | `cue_level` | `0,977 s` / `1,883 s` | 81,8% / 80,6% | **38,3 s (`0,24×`)** | **335 MB** | 34,5% |

### 3.2 Detalhamento por Música e Testes Extras (*O Muro Caiu*)

| Música | Configuração | WER | Omit / Inv | Cobertura | QC | Início 1ª leg. | MAE início (Máx) | Pausas limpas | Tempo (RTF) | RAM pico |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| *O Muro Caiu* (153,2 s) | `fw-turbo-vocal_dsp` (ref) | 1,4% | 0 / 2 | 22/22 (100%) | 100 PASS | 19,54 s | ref | 99,9% | 283,8 s (1,85×) | 1.895 MB |
| *O Muro Caiu* | `fw-small-vocal_dsp` | 2,8% | 4 / 0 | 22/22 (100%) | 100 PASS | 19,56 s | 0,176 s (1,02 s) | 99,3% | 98,2 s (0,64×) | 710 MB |
| *O Muro Caiu* | `fw-small-master` | 5,0% | 6 / 1 | 22/22 (100%) | 100 PASS | 19,56 s | 0,256 s (1,00 s) | 99,4% | 82,6 s (0,54×) | 710 MB |
| *O Muro Caiu* | `ff8-base-q20-master` | 18,4% | 20 / 6 | 20/22 (91%) | 59 FAIL | 19,97 s | 1,710 s (8,08 s) | 78,3% | 35,9 s (0,23×) | 345 MB |
| *O Muro Caiu* | `ff8-base-q30-master` | 22,7% | 24 / 8 | 22/22 (100%) | 100 PASS | 19,52 s | 0,689 s (2,56 s) | 89,0% | 47,6 s (0,31×) | 332 MB |
| *O Muro Caiu* | `ff8-base-q30-vocal_dsp` | 20,6% | 24 / 5 | 22/22 (100%) | 100 PASS | 19,72 s | 0,764 s (3,01 s) | 89,0% | 30,7 s (0,20×) | 332 MB |
| *O Muro Caiu* | `ff8-small-q5-q30-master` | 3,5% | 2 / 3 | 22/22 (100%) | 100 PASS | 19,50 s | 0,642 s (2,71 s) | 87,9% | 111,7 s (0,73×) | 509 MB |
| *O Muro Caiu* | `ff8-small-q5-q30-vocal_dsp` | 3,5% | 2 / 3 | 22/22 (100%) | 100 PASS | 19,50 s | 0,635 s (1,71 s) | 89,5% | 123,6 s (0,81×) | 506 MB |
| *O Muro Caiu* | `ff8-small-q5 + SileroVAD(0,5 s)` | 9,2% | 5 / 8 | 22/22 (100%) | 100 PASS | 19,74 s | 0,664 s (2,64 s) | 61,9% | **501,6 s (3,27×)** | 516 MB |
| *O Muro Caiu* | `ff8-small-q5 + SileroVAD(1,5 s)` | 14,9% | 9 / 12 | 20/22 (91%) | 77 FAIL | 19,50 s | 0,941 s (5,31 s) | 92,3% | **388,7 s (2,54×)** | 519 MB |
| *O Muro Caiu* | `ff8-medium-q5-q20-vocal_dsp` | 4,3% | 0 / 6 | 22/22 (100%) | 100 PASS | 19,97 s | 0,547 s (2,69 s) | 87,5% | **425,7 s (2,78×)** | 1.164 MB |
| *O Muro Caiu* | `ff8-turbo-q5-q30-vocal_dsp` | **2,1%** | 0 / 3 | 22/22 (100%) | 100 PASS | **0,00 s** | 1,903 s (**19,54 s**) | **31,6%** | 356,5 s (2,33×) | 779 MB |
| *O Muro Caiu* | `ff8-turbo-q5 + FFmpegBandpass` | **2,1%** | 0 / 3 | 22/22 (100%) | 100 PASS | **0,00 s** | 2,075 s (**19,54 s**) | **26,2%** | 416,5 s (2,72×) | 779 MB |
| *Belém foi só o começo* (146,0 s) | `fw-turbo-vocal_dsp` (ref) | 2,0% | 3 / 0 | 24/24 (100%) | 100 PASS | 3,30 s | ref | 100% | 359,2 s (2,46×) | 1.895 MB |
| *Belém* | `fw-small-vocal_dsp` | 10,1% | 14 / 1 | 23/24 (96%) | 66 FAIL | 17,42 s | 0,517 s (2,86 s) | 98,3% | 141,7 s (0,97×) | 710 MB |
| *Belém* | `ff8-base-q30-vocal_dsp` | 15,5% | 19 / 4 | 23/24 (96%) | 80 FAIL | 4,00 s | 1,152 s (5,17 s) | 91,7% | 39,3 s (0,27×) | 318 MB |
| *Belém* | `ff8-small-q5-q30-master` | 10,8% | 12 / 4 | 24/24 (100%) | 100 PASS | 4,00 s | 1,015 s (2,37 s) | 90,1% | 120,2 s (0,82×) | 416 MB |
| *Belém* | `ff8-small-q5-q30-vocal_dsp` | 9,5% | 12 / 2 | 24/24 (100%) | 100 PASS | 4,00 s | 1,020 s (2,37 s) | 90,1% | 141,5 s (0,97×) | 525 MB |
| *Belém* | `ff8-turbo-q5-q30-vocal_dsp` | 2,7% | 2 / 2 | 24/24 (100%) | 100 PASS | **0,00 s** | 1,367 s (**9,78 s**) | **40,6%** | 318,2 s (2,18×) | 779 MB |
| *Festa no Céu* (182,8 s) | `fw-turbo-vocal_dsp` (ref) | 5,9% | 16 / 0 | 35/36 (97%) | 94 PASS | 3,10 s | ref | 100% | 300,8 s (1,65×) | 1.895 MB |
| *Festa no Céu* | `fw-small-vocal_dsp` | 8,1% | 22 / 0 | 35/36 (97%) | 94 PASS | 3,14 s | **0,159 s** (1,02 s) | 75,2% | 139,4 s (0,76×) | 710 MB |
| *Festa no Céu* | `ff8-base-q30-vocal_dsp` | 20,2% | 49 / 6 | 34/36 (94%) | 79 FAIL | 3,40 s | 1,014 s (4,98 s) | 64,8% | 44,9 s (0,25×) | 355 MB |
| *Festa no Céu* | `ff8-small-q5-q30-master` | 12,1% | 26 / 7 | 34/36 (94%) | 75 FAIL | 7,00 s | 0,669 s (2,44 s) | 59,0% | 149,8 s (0,82×) | 512 MB |
| *Festa no Céu* | `ff8-small-q5-q30-vocal_dsp` | 19,8% | 50 / 4 | 30/36 (83%) | 49 FAIL | **29,95 s** | 0,581 s (2,32 s) | 63,7% | 163,7 s (0,90×) | 511 MB |
| *Festa no Céu* | `ff8-turbo-q5-q30-vocal_dsp` | 8,8% | 15 / 9 | 35/36 (97%) | 94 PASS | **0,00 s** | 1,032 s (**7,86 s**) | **9,7%** | 427,1 s (2,34×) | 779 MB |

---

## 4. Análise Objetiva dos Achados

1. **Onde o FFmpeg 8 (`af_whisper`) venceu:**
   - **Consumo de RAM muito inferior:** quantização GGML Q5 reduziu RAM pico em **28–33%** no `small` (`479–514 MB` vs `710 MB`) e **59%** no `large-v3-turbo` (`779 MB` vs `1.895 MB`).
   - **Zero dependência de Python/CTranslate2/PyAV:** um único executável nativo.
   - **Parâmetro `queue=30` superior a `queue=20`:** alinhar o buffer à janela Mel nativa de 30 s cortou o erro temporal do `base` em 60% (`1,71 s → 0,69 s`) e elevou a cobertura de 91% para 100%.

2. **Onde o motor atual (`faster-whisper`) venceu claramente:**
   - **Precisão temporal (crítica para LipSync e cortes):** `MAE = 0,284 s` (P50 `0,04–0,18 s`, DTW `word_level`) contra `0,745–0,775 s` (`ff8-small-q5`, 2,6× pior) e `1,434 s` (`ff8-turbo-q5`, 5,0× pior).
   - **Preservação de pausas instrumentais (crítica para separação Cantor × B-roll):** `90,9–100%` limpo no `faster-whisper` vs `79–81%` no `ff8-small-q5` e **colapso de `27,3%`** no `ff8-turbo-q5` (que esticou o primeiro verso até `0,000 s` em todas as 3 músicas, engolindo 19,5 s da intro de *O Muro Caiu* e 17 s do solo central, além de alucinar `"Legenda Adriana Zanotto"` no encerramento).
   - **Menos alucinações e omissões por rigidez de `no_speech_threshold`:** `faster-whisper` teve `0,3–0,7` palavra inventada/faixa (vs `3,0–5,0` no FFmpeg 8). Em *Festa no Céu*, `ff8-small-q5` em `vocal_dsp` descartou 23 s de abertura (`7,0 s → 29,95 s`) como `[Música]` por não expor `no_speech_threshold=0.95` nem `temperature` fallback.
   - **Silero VAD no `af_whisper` piorou música cantada:** fragmentou canto contínuo em dezenas de chamadas de 30 s, multiplicando o tempo em **3,1×–4,1×** (`389–502 s`) e piorando WER (`9,2–14,9%` vs `3,5%`).
   - **Eficiência de CPU:** CTranslate2 INT8 usou **14–20% de CPU média** (4 cores) contra **33–40%** no `af_whisper` para tempos equivalentes ou melhores.

---

## 5. Recomendação Arquitetural

1. **Manter `faster-whisper` como motor principal de produção** (não substituir pelo filtro `af_whisper` do FFmpeg 8): para videoclipes com LipSync (LTX-2.3) e cortes musicais orientados por pausas instrumentais (B-roll Veo), timestamps DTW por palavra, controle de `no_speech_threshold`/`temperature` e isolamento de pausas instrumentais são requisitos inegociáveis nos quais o `faster-whisper` se provou objetivamente superior.
2. **Arquitetura recomendada em 2 horizontes (somente quando autorizada a próxima etapa):**
   - **Curto prazo — Fallback zero-Python com FFmpeg 8 + `ggml-small-q5_1` (`queue=30`, sem VAD, `use_gpu=0`, áudio `master`):** ativado *apenas* quando Python/`faster-whisper` não estiver instalado ou quando a RAM livre for insuficiente para `faster-whisper`, entregando `98,1%` de cobertura de letra oficial com `479 MB` de RAM (em vez de falhar sem legendas), combinado com o alinhador fonético + detecção vocal acústica já existentes no Atlas.
   - **Médio prazo — Para eliminar Python mantendo qualidade DTW de produção:** avaliar integração direta com **`whisper.cpp` (`whisper-cli` / binding nativo)** em vez do filtro `af_whisper`, pois o `whisper.cpp` direto preserva a **economia de 2,4× em RAM dos modelos GGML Q5 (`506–779 MB`)**, mas expõe **`--dtw` (timestamps acústicos por palavra)**, `--no-speech-thold`, `--temperature-inc`, `--prompt` e recorte preciso por janela (`-ot`/`-d`) — fechando todas as lacunas estruturais encontradas no filtro `af_whisper` do FFmpeg 8.
