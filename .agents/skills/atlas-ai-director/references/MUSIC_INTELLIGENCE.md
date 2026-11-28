# MUSIC_INTELLIGENCE — Análise Acústica Real, Auditoria Instrumental, Legendas e Cortes

- **Versão:** `2.3.0` (Revisão 28/11/2026 — LTX-2.5 e preparo de áudio instrumental/stems)
- **Escopo:** Conhecimento profissional compartilhado universal
- **Alinhamento com Documento Mestre:** Seções `04`, `05`, `12`, `15` (Gate `G2`)

---

## 1. Soberania Acústica e Separação Epistemológica Tripla

O arquivo de áudio master (`WAV`, `FLAC` ou `MP3`) é a **única fonte da verdade temporal**. Toda análise produzida pelo especialista musical (`analyze_music_track`) deve separar explicitamente três camadas:

| Camada | Fonte Legítima | Proibição Determinística |
| :--- | :--- | :--- |
| **1. Fatos Medidos do Áudio** | `durationSec`, `sampleRateHz`, canais, curva RMS em janelas, onsets, janelas reais de silêncio/respiro e timestamps acústicos medidos. | Proibido estimar segundos contando sílabas ou estrofes da letra. |
| **2. Metadados Fornecidos** | Letra oficial completa, `Style` do Suno (BPM/tonalidade/timbres declarados) e orientações do usuário. | Proibido tratar timbres do `Style` como tempo exato sem cruzar com o envelope acústico. |
| **3. Inferência Musical/Dramática** | Mapeamento de tensão-repouso, função dramática de cada seção e recomendação de ritmo de montagem. | Proibido apresentar inferência interpretativa como medição DSP. |

---

## 2. Auditoria Obrigatória da Formação Instrumental (`Band Lineup Matching`)

Antes que a Direção Criativa defina quem participa da performance musical:
1. Mapear todos os instrumentos declarados no `Style` e/ou percebidos na estrutura dinâmica da faixa (ex.: cordas dedilhadas de aço, guitarra/pedal steel swells, piano/teclas, cordas friccionadas, contrabaixo/baixo elétrico, bateria com baquetas ou vassourinhas/*brushes*).
2. Cruzar cada camada instrumental da faixa com a formação cadastrada em `artist_profiles.bandMembers` do artista ativo.
3. **Regra de Integridade Instrumental:**
   - Se o instrumento de um integrante cadastrado **está presente na gravação** (mesmo de forma sutil, como *brushes* na caixa ou *swells* atmosféricos nos refrões/interlúdios), esse integrante **deve ser considerado elegível e prioritário** nos formatos com banda (`hybrid`, `acoustic`, `studio`, `live_show`), entrando em execução apenas nas seções em que seu instrumento realmente soa e permanecendo em escuta/repouso orgânico nas seções enxutas.
   - Só excluir integrantes cadastrados se: **(a)** o formato aprovado for puramente narrativo/solo sem banda, ou **(b)** o instrumento daquele músico comprovadamente não existir na faixa analisada.

---

## 3. Alinhamento Forçado de Letra Oficial (`align_lyrics`)

1. **Soberania Ortográfica da Letra Oficial:** Substituir erros fonéticos de transcrição automática e descartar artefatos espúrios de fim de faixa, preservando 100% do texto oficial fornecido pelo usuário.
2. **Monotonicidade e Limiar de Confiança:**
   - Ancorar versos em ordem estritamente crescente (`start[i] >= start[i-1]`).
   - Quando `confidence < 0.42` ou sem cue correspondente, registrar `needsHumanReview: true` sem fabricar precisão artificial.
3. **Classificação Vocal Detalhada:** Distinguir entrada vocal real (`firstVocalEntrySec`), sustentações finais de frase, pausas respiratórias internas, interlúdios instrumentais puros e coda (`lastVocalExitSec .. durationSec`).

---

## 4. Cortes Naturais e Invariante Matemática de Sincronismo (`syncOffsetSec`)

1. **Fronteiras Naturais:** Cortar em respirações, finais completos de frase, quedas/subidas de RMS e transições de seção musical — nunca em grade mecânica fixa que decepe palavras.
2. **Duração Compatível com LipSync e Performance Instrumental (`ComfyUI LTX-2.5`):**
   - Takes vocais ou instrumentais sincronizados devem priorizar janelas editoriais de **`3.5 s` a `10.0 s`** (`editDuration`), evitando deriva temporal em takes longos demais e evitando cortes picotados (`< 2.5 s`) incompatíveis com baladas ou linhas expressivas.
   - Para **performances instrumentais** (ex.: bateria), utilizar preferencialmente a **faixa isolada (*stem*) do instrumento** quando disponível no projeto/separador; quando indisponível, extrair trecho instrumental limpo (sem vazamento vocal) diretamente do master, preservando obrigatoriamente taxa de amostragem, duração e timestamps originais.
3. **Separação Estrita entre Janela Editorial e Janela de Geração:**
   - **Janela Editorial (`editStart .. editEnd`):** Partição contínua e exata de `[0, masterDuration]` (`editStart[1] = 0`, `editStart[i] = editEnd[i-1]`, última cena encerrando em `masterDuration`, `gapCount = 0`).
   - **Janela de Geração (`genStart .. genEnd`):** Expansão com margem fonética configurável limitada a `[0, masterDuration]`:
     - `genStart = max(0, editStart - marginPre)`
     - `genEnd = min(masterDuration, editEnd + marginPost)`
     - `syncOffsetSec = round3(editStart - genStart)` (`>= 0`)
   - Na montagem nativa (`EDITING_ENGINE`), o clipe entra em `startTime = editStart` com `inPoint = syncOffsetSec` e áudio próprio mutado sobre o master intacto.

---

## 5. Artefatos Persistidos pela Etapa Musical

1. `01_Audio/music-analysis.json` — medição acústica, curva de energia e matriz de correspondência instrumental com a banda cadastrada.
2. `02_Legendas/subtitles-aligned.json` e `02_Legendas/subtitles.srt` — legendas sincronizadas com a letra oficial.
3. `01_Audio/cuts-plan-preview.json` (`preview_cut_plan`) e, após aprovação do conceito/planejamento, `01_Audio/cuts-manifest.json` + arquivos individuais de áudio por corte (`create_audio_cuts`).
