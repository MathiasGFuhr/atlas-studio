# Atlas Studio — Prova de Conceito: HyperFrames Motion Engine

- **Data:** 2 de dezembro de 2026
- **Base de trabalho:** `C:\Projetos\AtlasStudio-dev` (branch `codex/desenvolvimento-local`)
- **Ambiente isolado da PoC:** `C:\Projetos\AtlasStudio-HyperFrames-PoC` (fora do runtime e do `package.json` do Atlas)
- **Motor avaliado:** `hyperframes@0.10.10` (`https://github.com/heygen-com/hyperframes`, licença **Apache-2.0**, **zero Remotion**)
- **Host de medição (hardware modesto):** Windows 10/11 x64 · Intel Core i5-7500 @ 3,40 GHz (4C/4T) · 16,0 GB RAM (~2,1–2,9 GB livres) · NVIDIA GeForce GTX 1050 (2 GB VRAM) · Node.js `v24.19.0` · Chrome do sistema

---

## 1. Diagnóstico do Editor Nativo, Atlas Motion e Pipeline FFmpeg

A auditoria direta do código-fonte do editor nativo em `C:\Projetos\AtlasStudio-dev` mapeou exatamente o que o Atlas Studio já executa bem e onde o HyperFrames oferece ganho real sem duplicação:

| Camada atual do Atlas | Implementação auditada | Força atual | Lacuna real onde HyperFrames agrega valor |
| --- | --- | --- | --- |
| **Timeline & Exportação FFmpeg** | `src/shared/editor/exportPlan.ts`, `src/main/services/editor/editorExport.ts` | Composição determinística em `ffmpeg-static 6.1.1`, suporte nativo a overlays RGBA (`motionOverlays`) e exportação `mov-alpha` (ProRes 4444 `yuva444p10le`). | **Não substituir.** Apenas adaptar no futuro a leitura de overlays `.webm` VP9 com `-c:v libvpx-vp9` antes de `-i`. |
| **Atlas Motion (Títulos 2D)** | `src/shared/editor/atlasMotion/` (`engine.ts`, `catalogData.json`: **338 modelos**, `motionTitleExportRenderer.ts`) | Preview Canvas 2D instantâneo + exportação RGBA sem perdas via `BrowserWindow` oculto → FFmpeg `qtrle` (`.mov`). | Baseado em desenho imperativo Canvas 2D (`fillText`/retas/arcos): custoso para layouts editoriais complexos (CSS Grid/Flex, máscaras `clip-path`, SVG, badges com logotipo/foto, créditos multi-coluna). |
| **Legendas Automáticas** | `src/shared/editor/autoCaptions.ts` + `exportPlan.ts` (`drawtext`) | Reutiliza timestamps reais do `faster-whisper` DTW sem retranscrever. | `drawtext` no FFmpeg não oferece coreografia por palavra (*word spotlight*), barras de progresso da frase, prévia da próxima linha nem paridade visual rica entre preview e export. |
| **Efeitos & Transições** | `glTransitions.ts` (`gl-transitions`), `pixiEffectFilters.ts` (`pixi-filters`), `animationsCatalog.ts` (48 animações), `lottieEngine.ts`, `particlesEngine.ts` | Filtros GPU no preview e equivalência FFmpeg na exportação. | **Não duplicar** com HyperFrames (manter no editor nativo). |
| **Visualização de Áudio** | `editorMedia.ts` (`buildWaveform`, 50 picos/s) | Forma de onda estática na timeline para edição. | Não existe motor de **visualizador musical animado** dirigido por espectro FFT/RMS real para videoclipes, lyric videos ou teasers. |
| **Contrato Preparatório** | `src/shared/editor/progressiveEdit.ts` (`EditorHyperFramesSlotContract`) | Já define os 7 slots declarativos (`cinematic_title`, `artist_identification`, `animated_captions`, `lower_third`, `bumper_vignette`, `motion_graphics`, `custom_outro`) com fallback nativo ativo. | Faltava validar tecnicamente a camada de templates parametrizados, transparência, desempenho real em PC modesto e integração limpa com o FFmpeg empacotado. |

### Conclusão do Diagnóstico

O HyperFrames **não deve substituir** a timeline nativa, o motor de exportação FFmpeg nem o catálogo de 338 títulos rápidos do Atlas Motion. Ele atua como **motor complementar de motion graphics editoriais e baseados em dados** para 5 casos de alto impacto: títulos cinematográficos autorais, lower thirds com vidro/emblema em alpha, legendas musicais animadas por SRT real, visualizadores musicais dirigidos por PCM/FFT real e créditos de encerramento com identidade visual do artista.

---

## 2. Ambiente Isolado, Dependências e Auditoria de Licenças

- **Instalação:** isolada em `C:\Projetos\AtlasStudio-HyperFrames-PoC\` (`package.json` separado; `C:\Projetos\AtlasStudio-dev\package.json` e `dist/` permaneceram 100% intocados).
- **Versão instalada:** `hyperframes@0.10.10` (75 pacotes totais no `node_modules` isolado).
- **Verificação anti-Remotion:** **0 pacotes** relacionados ao Remotion em toda a árvore de dependências.
- **Telemetria:** desativada explicitamente via `hyperframes telemetry disable`.
- **Browser detectado automaticamente:** `C:\Program Files\Google\Chrome\Application\chrome.exe` (sem download extra de Chromium).
- **FFmpeg:** testado tanto com o **FFmpeg 8.1.1 + FFprobe 8.1.1** isolado da PoC Whisper quanto com o **`ffmpeg-static` 6.1.1** empacotado no Atlas (ver Seção 5).

### Auditoria de Licenças (Motor, Dependências, Fontes e Mídias)

| Componente | Versão / Origem | Licença | Observação de uso comercial no Atlas |
| --- | --- | --- | --- |
| `hyperframes` (CLI & runtime) | `0.10.10` (`heygen-com/hyperframes`) | **Apache-2.0** | Permissiva, compatível com software comercial fechado. |
| 74 dependências npm da árvore | `56 MIT`, `9 Apache-2.0`, `6 ISC`, `2 BSD-3-Clause`, `1 CC0-1.0` | **Permissivas** | Sem copyleft forte (zero GPL/AGPL). |
| `@img/sharp-win32-x64` (`optionalDependency` `sharp`) | `0.35.6` | **Apache-2.0 AND LGPL-3.0-or-later** | Biblioteca nativa `libvips` em vínculo dinâmico (opcional). Evitável completamente caso o Atlas adote o renderer Electron Sandbox recomendado na Seção 6. |
| `gsap` (vendored no HyperFrames e já presente no Atlas) | `3.15.0` | **GSAP Standard "No Charge" License** | Gratuito inclusive para uso comercial desde 2025 (Webflow), porém não é OSI open-source (proíbe criar ferramenta concorrente de animação). Alternativa 100% permissiva: clock JS/WAAPI puro com o mesmo contrato `window.__timelines`. |
| Fonte `Instrument Serif` (Regular + Italic) | Local em `src/renderer/assets/fonts/instrument-serif/` (`OFL.txt`) | **SIL Open Font License 1.1** | Livre para embutir e renderizar comercialmente. |
| Fonte UI (`Segoe UI` / `system-ui`) | Sistema operacional Windows | Licença do SO | Zero download externo. |
| Mídias usadas na PoC (somente cópias read-only) | `a-primeira-nota.mp4`, `logo-mark/horizontal.optimized.png`, `o-muro-caiu/master.wav` e `fw-small-vocal_dsp.srt` | Ativos locais do projeto | Originais intactos; zero créditos Flow, zero GPU RunPod, zero API paga. |

---

## 3. Cinco Demonstrações Funcionais Renderizadas (Caminhos Locais)

Todas as cinco demonstrações foram validadas com `hyperframes lint --json` (**0 erros** em todas), renderizadas localmente em **1920×1080 @ 30 fps** com estética **Atlas Noir** (`#030809` / `#D8B46E` / `#FFF3D1` / `#35BF9B` + `Instrument Serif`) e parametrizadas via `data-composition-variables` + `window.__hyperframes.getVariables()`:

| Demo | Objetivo | Arquivo(s) renderizado(s) localmente | Composição fonte |
| --- | --- | --- | --- |
| **A. Título cinematográfico** | Nome da música (*O Muro Caiu*) + artista (*Projeto Elias & Banda*), entrada/saída cinematográfica + prova de canal alpha e reuso por `--variables` | `C:\Projetos\AtlasStudio-HyperFrames-PoC\renders\demo-a-cinematic-title.mp4`<br>`C:\Projetos\AtlasStudio-HyperFrames-PoC\renders\demo-a-cinematic-title-lowmem.mp4`<br>`C:\Projetos\AtlasStudio-HyperFrames-PoC\renders\demo-a-cinematic-title-alpha.webm`<br>`C:\Projetos\AtlasStudio-HyperFrames-PoC\renders\demo-a-param-override.mp4` | `C:\Projetos\AtlasStudio-HyperFrames-PoC\demos\demo-a-cinematic-title\index.html` |
| **B. Lower third profissional** | Identificação do artista sobre vídeo real existente (`a-primeira-nota.mp4` 8 s), exportado em **WebM VP9 alpha** e **MOV ProRes 4444 alpha** e composto pelo **`ffmpeg-static` 6.1.1** do Atlas | `C:\Projetos\AtlasStudio-HyperFrames-PoC\renders\demo-b-lower-third-composited.mp4` *(sobre vídeo real via WebM alpha)*<br>`C:\Projetos\AtlasStudio-HyperFrames-PoC\renders\demo-b-lower-third-composited-from-mov.mp4` *(via ProRes 4444)*<br>`C:\Projetos\AtlasStudio-HyperFrames-PoC\renders\demo-b-lower-third-alpha.webm`<br>`C:\Projetos\AtlasStudio-HyperFrames-PoC\renders\demo-b-lower-third-alpha.mov` | `C:\Projetos\AtlasStudio-HyperFrames-PoC\demos\demo-b-lower-third\index.html` |
| **C. Legenda musical animada** | Sincronizada aos timestamps reais de `o-muro-caiu\fw-small-vocal_dsp.srt` (cues #1–#4, `19,559 s`–`35,159 s`), destaque progressivo palavra a palavra, barra da frase, prévia da linha seguinte e áudio real sincronizado | `C:\Projetos\AtlasStudio-HyperFrames-PoC\renders\demo-c-animated-captions.mp4`<br>`C:\Projetos\AtlasStudio-HyperFrames-PoC\renders\demo-c-animated-captions-alpha.webm` | `C:\Projetos\AtlasStudio-HyperFrames-PoC\demos\demo-c-animated-captions\index.html` |
| **D. Visualizador musical real** | 32 bandas logarítmicas (45 Hz–11 kHz) por **FFT 2048 pt real** sobre PCM 48 kHz de `o-muro-caiu\master.wav`, anel de forma de onda PCM, barra RMS e telemetria dBFS — **zero `Math.random()`**, com áudio real sincronizado | `C:\Projetos\AtlasStudio-HyperFrames-PoC\renders\demo-d-audio-visualizer.mp4` | `C:\Projetos\AtlasStudio-HyperFrames-PoC\demos\demo-d-audio-visualizer\index.html` |
| **E. Encerramento cinematográfico** | Créditos finais em grade editorial 2 colunas, emblema do Atlas Studio, assinatura *"Toda música merece um filme."* e fade cinematográfico | `C:\Projetos\AtlasStudio-HyperFrames-PoC\renders\demo-e-end-credits.mp4` | `C:\Projetos\AtlasStudio-HyperFrames-PoC\demos\demo-e-end-credits\index.html` |

### Verificação Visual dos Quadros Extraídos (`C:\Projetos\AtlasStudio-HyperFrames-PoC\frames\`)

Todos os 8 quadros PNG extraídos foram inspecionados diretamente:
- **`demo-a-peak.png` e `demo-a-param-override.png`:** tipografia `Instrument Serif` regular/itálico renderizada com nitidez, filete dourado/esmeralda centralizado, cantoneiras sutis e troca completa de título (*Belém Foi Só o Começo*), artista (*Coral da Estação*) e cor (`#35BF9B`) via `--variables --strict-variables` sem alterar o HTML. **Observação honesta:** há leve *banding* de 8 bits (`yuv420p`) na vinheta radial muito escura — mitigável com micro-grão SVG ou render 10/12-bit quando necessário.
- **`demo-b-composited.png`:** transparência impecável do Lower Third sobre as ondas douradas de *A Primeira Nota*, com placa translúcida escura, barra vertical dourada e emblema circular nítidos sem bordas pretas (*premultiplication* limpa).
- **`demo-c-cue1.png` (`00:21.100`) e `demo-c-cue3.png` (`00:29.199`):** destaque tipográfico ativo exato na palavra correspondente (*"Foi Teu sangue **que** nos trouxe perto"* e *"O muro que **erguemos** entre nós"*), barra de progresso sincronizada e próxima frase em itálico discreto.
- **`demo-d-loud-peak.png` (`00:02.89`) vs `demo-d-quiet-breath.png` (`00:04.40`):** comprovação visual de resposta acústica real — no pico do refrão o medidor marca `-13,0 dBFS`, `SUB-BASS 70%`, `ENERGIA REAL 94%` com barras altas tocando os indicadores de pico; no respiro entre frases cai para `-16,5 dBFS`, `SUB-BASS 30%`, `ENERGIA REAL 56%` com barras claramente abaixo dos marcadores *peak-hold*.
- **`demo-e-credits.png` (`00:04.80`):** alinhamento simétrico da grade de créditos, contraste legível sobre `#030809` e assinatura final equilibrada.

---

## 4. Resultados de Desempenho (Medições Reais no Windows Modesto)

Execução reprodutível via `node scripts/poc-hyperframes-benchmark.mjs` (log completo salvo em `C:\Projetos\AtlasStudio-HyperFrames-PoC\benchmark-results.json`). Todos os renders operaram em **1920×1080 @ 30 fps**, captura por screenshot em modo software GPU (decisão automática do HyperFrames no Windows):

| Render | Perfil / Formato | Duração (quadros) | Tempo CLI total (interno HF) | FPS efetivo | Pico RAM árvore | CPU total | Pico GPU (GTX 1050) | Tamanho | Codec / `pix_fmt` | Drift temporal |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| **Demo A** (frio, `-w 2`) | MP4 (`looks`) | `6,0 s` (`180/180`) | `298,8 s` (`260,8 s`) | `0,60` | `1.093,5 MB` | `20,4 s` | `54%` | `0,81 MB` | `h264` / `yuv420p` | **`0 ms`** |
| **Demo A (`--low-memory-mode`)** | MP4 (`looks`, **1 worker**) | `6,0 s` (`180/180`) | **`68,0 s` (`53,7 s`)** | **`2,65`** | `1.117,1 MB` | `26,8 s` | `33%` | `0,81 MB` | `h264` / `yuv420p` | **`0 ms`** |
| **Demo A (Alpha)** | WebM VP9 (`-w 2`) | `6,0 s` (`180/180`) | `69,6 s` (`54,5 s`) | `2,59` | `1.176,8 MB` | `25,1 s` | `30%` | **`1,03 MB`** | `vp9` / **`yuva420p`** | **`0 ms`** |
| **Demo A (`--variables`)** | MP4 (`looks`, `-w 2`) | `6,0 s` (`180/180`) | `101,7 s` (`87,9 s`) | `1,77` | `1.056,9 MB` | `16,9 s` | `41%` | `1,10 MB` | `h264` / `yuv420p` | **`0 ms`** |
| **Demo B (Lower Third Alpha)** | WebM VP9 (`-w 2`) | `6,0 s` (`180/180`) | `71,4 s` (`53,8 s`) | `2,52` | `1.048,0 MB` | `10,2 s` | `32%` | **`0,18 MB`** | `vp9` / **`yuva420p`** | **`0 ms`** |
| **Demo B (Lower Third ProRes)** | MOV ProRes 4444 (`-w 2`) | `6,0 s` (`180/180`) | `124,7 s` (`84,6 s`) | `1,44` | `754,2 MB` | `20,4 s` | `49%` | `25,38 MB` | `prores` / **`yuva444p12le`** | **`0 ms`** |
| **Demo C (Legenda SRT + Áudio)** | MP4 (`looks`, `-w 2`) | `16,5 s` (`495/495`) | `242,7 s` (`217,2 s`) | `2,04` | `1.509,9 MB` | `40,7 s` | `45%` | `1,41 MB` | `h264` + `aac` / `yuv420p` | **`0 ms`** |
| **Demo C (Legenda SRT Alpha)** | WebM VP9 (`-w 2`) | `16,5 s` (`495/495`) | `157,4 s` (`141,5 s`) | **`3,14`** | `892,8 MB` | `45,9 s` | `33%` | **`1,26 MB`** | `vp9` + `opus` / **`yuva420p`** | `+20 ms` *(padding Opus; 495/495 quadros exatos)* |
| **Demo D (Visualizador FFT + Áudio)** | MP4 (`looks`, `-w 2`) | `12,0 s` (`360/360`) | `156,9 s` (`129,2 s`) | `2,29` | `1.104,9 MB` | `46,4 s` | `31%` | `5,81 MB` | `h264` + `aac` / `yuv420p` | **`0 ms`** |
| **Demo E (Encerramento)** | MP4 (`looks`, `-w 2`) | `8,0 s` (`240/240`) | `221,9 s` (`205,9 s`) | `1,08` | `630,9 MB` | `18,9 s` | `31%` | `0,74 MB` | `h264` / `yuv420p` | **`0 ms`** |
| **Composição B (WebM → Vídeo Real)** | Atlas `ffmpeg-static 6.1.1` | `8,0 s` (`240/240`) | **`16,5 s`** | `14,57` | — | — | `27%` | `10,76 MB` | `h264` + `aac` / `yuv420p` | **`0 ms`** |
| **Composição B (ProRes → Vídeo Real)** | Atlas `ffmpeg-static 6.1.1` | `8,0 s` (`240/240`) | **`15,4 s`** | `15,56` | — | — | — | `10,76 MB` | `h264` + `aac` / `yuv420p` | **`0 ms`** |

### Achados Críticos de Desempenho em PCs Modestos

1. **`--low-memory-mode` foi mais rápido e previsível que `-w 2`:** em 4 núcleos com ~2,1 GB de RAM livre, `demo-a-mp4-lowmem` (1 worker com *encode* em streaming paralelo à captura) concluiu em **`68,0 s`** (`53,7 s` interno), contra **`101,7 s`** (aquecido) e **`298,8 s`** (frio) com 2 workers Chrome (`8–10` processos filhos e disputa de memória/encoder `libx264`).
2. **Overhead de processo externo do CLI HyperFrames:** cada chamada do CLI inicia Node + servidor local + múltiplas instâncias externas do Chrome (`631 MB` a `1.510 MB` de pico na árvore) + FFmpeg externo, resultando em `1,1–3,1 fps` efetivos em 1080p. Isso é excelente para **pré-renderizar overlays curtos em cache (4–16 s)**, mas pesado demais para renderizar o videoclipe inteiro de 3–4 minutos pelo HyperFrames.
3. **Precisão temporal exemplar:** **100% dos renders entregaram contagem exata de quadros** (`180/180`, `240/240`, `360/360`, `495/495`) e `0 ms` de drift em MP4/MOV/WebM sem áudio (`+20 ms` de frame Opus padrão no WebM com áudio, sem alterar os 495 quadros de vídeo).

---

## 5. Compatibilidade Empírica com o Editor Nativo e FFmpeg do Atlas

| Requisito investigado | Resultado real medido | Detalhe técnico / ajuste futuro necessário |
| --- | --- | --- |
| **Preview das composições** | **Validado** | `hyperframes preview --background` subiu em `16,1 s` respondendo `HTTP 200` em `127.0.0.1:4391`. No Editor do Atlas, porém, é ainda melhor embutir preview direto em `<iframe>` sandbox ou `<video>` WebM alpha sem abrir servidor externo. |
| **Renderização com transparência** | **Validado** | WebM VP9 gera `yuva420p` + `ALPHA_MODE=1` (**182 KB** no Lower Third — **143× menor** que ProRes 4444 de `25,4 MB`!) e MOV gera ProRes 4444 `yuva444p12le`. |
| **Compatibilidade com `ffmpeg-static 6.1.1` do Atlas** | **Validado com 2 descobertas críticas** | 1) **Decodificação WebM VP9 Alpha:** sem `-c:v libvpx-vp9` antes de `-i`, o `ffmpeg-static 6.1.1` decodifica como `yuv420p` (perde o alpha). Com `-c:v libvpx-vp9 -i overlay.webm`, preserva `yuva420p` perfeitamente e compõe em `16,5 s`.<br>2) **Ausência de `ffprobe.exe`:** o `hyperframes doctor` falhou na checagem de `FFprobe` apontando somente o diretório de `ffmpeg-static`, porque o pacote não empacota `ffprobe.exe`. |
| **Importação na timeline do Editor** | **Compatível com ressalva de proxy** | `EDITOR_VIDEO_EXTENSIONS` em `src/shared/editor/types.ts` já aceita `.webm`, `.mov` e `.mp4`. Porém, `buildProxy()` em `editorMedia.ts` transcodifica todo vídeo para `proxy.mp4` (`libx264 yuv420p`), o que destruiria a transparência no preview da timeline se aplicado a overlays alpha. Na integração futura, assets marcados como `hasAlpha` devem pular `buildProxy` e tocar o `.webm` alpha diretamente no `<video>` do Chromium/Electron. |
| **Sincronização precisa por frames** | **Validado** | `180/180`, `240/240`, `360/360` e `495/495` quadros exatos; composição via `setpts=PTS-STARTPTS+<start>/TB` + `enable='between(t,...)'` alinha ao milissegundo na timeline. |
| **Parametrização de textos, fontes e cores** | **Validado** | `data-composition-variables` + `--variables` / `--variables-file` + `--strict-variables` validados na prática (`demo-a-param-override.mp4`). |
| **Reutilização de templates** | **Validado** | Cada template é uma pasta HTML autossuficiente com schema tipado, fontes locais OFL e mapeamento direto de `EditorHyperFramesSlotContract` (ver `src/main/services/editor/hyperframesPoc.ts`). |

---

## 6. Arquitetura Recomendada para Integração Definitiva

A recomendação técnica definitiva é uma **arquitetura híbrida em camadas**, mantendo o **Editor Nativo + Timeline + `exportPlan.ts` + Atlas Motion** como espinha dorsal e incorporando o **padrão declarativo do HyperFrames** como motor complementar de overlays e motion graphics:

```text
EditorHyperFramesSlotContract (progressiveEdit.ts)
        │
        ▼
HyperFrames Template Catalog (HTML + CSS + SVG + data-composition-variables)
  ├── atlas-cinematic-title     (Demo A)
  ├── atlas-lower-third         (Demo B)
  ├── atlas-animated-captions   (Demo C ← consome track.captions / SRT já existente)
  ├── atlas-audio-visualizer    (Demo D ← consome FFT/RMS determinístico do WAV master)
  └── atlas-end-credits         (Demo E)
        │
        ├── [Desenvolvimento / QA] CLI isolado `hyperframes@0.10.10` (`lint`, `preview`, `render --low-memory-mode`)
        │
        └── [Runtime Desktop do Atlas — RECOMENDADO]
            Electron Offscreen Sandbox Renderer (evolução de `motionTitleExportRenderer.ts`)
              • BrowserWindow oculto (`sandbox: true`, `nodeIntegration: false`, `contextIsolation: true`, `transparent: true`, rede bloqueada)
              • Injeta variáveis via `window.__hyperframes.getVariables()` e avança `window.__timelines[id].seek(t)` quadro a quadro
              • Pipe RGBA direto para `ffmpeg-static` empacotado:
                  - Cache de timeline / preview ao vivo: WebM VP9 Alpha (`-c:v libvpx-vp9 -pix_fmt yuva420p -metadata:s:v:0 alpha_mode=1`)
                  - Master sem perdas (opcional): `qtrle` ou `prores_ks` 4444
              • Cache por hash SHA-256 `(templateId + version + variables + audioFeaturesHash + fps + resolution)`
              • Zero dependência de Puppeteer, Chrome externo, `ffprobe.exe` ou `sharp` (LGPLv3) no instalador do Atlas
        │
        ▼
Timeline Nativa & Exportação (`editorMedia.ts` + `exportPlan.ts`)
  • Assets `alpha_overlay` pulam `buildProxy` (preview ao vivo em `<video>` WebM alpha)
  • `exportPlan.ts` prefixa `-c:v libvpx-vp9` antes de `-i` quando o overlay é `.webm` alpha
  • Fallback automático para Atlas Motion / `drawtext` quando o slot estiver em `native_fallback_active`
```

### Por que essa arquitetura é superior para o Atlas Studio em PCs modestos

1. **Zero peso extra no instalador Electron:** não adiciona `hyperframes`, `puppeteer-core`, `sharp` (LGPLv3) nem exige `ffprobe.exe` ou Chrome instalado no cliente final.
2. **Menor consumo de RAM e maior velocidade que o CLI externo:** elimina o boot de 4–10 processos Chrome externos (`630–1.510 MB`), reutilizando o próprio Chromium do Electron em processo único controlado (como já provado por `motionTitleExportRenderer.ts`) com *encode* em streaming no `ffmpeg-static`.
3. **100% compatível com o ecossistema HyperFrames:** os mesmos arquivos `index.html` podem ser criados, auditados com `hyperframes lint --strict` e inspecionados no `hyperframes preview` durante o desenvolvimento.
4. **Segurança rigorosa (alinhada à Etapa 1 do Atlas Editor MCP):** templates gerados por IA executam exclusivamente em `BrowserWindow` com `sandbox: true`, `nodeIntegration: false`, CSP restrita a ativos locais e sem acesso à internet.

### Plano Incremental Sugerido (Aguardando Aprovação — NÃO iniciado nesta etapa)

- **Fase 1:** Implementar `HyperFramesSandboxRenderer` no processo principal reutilizando o padrão de `motionTitleExportRenderer.ts` + cache por hash de parâmetros em `userData/editor/<projectId>/motion-cache/`.
- **Fase 2:** Adicionar suporte a `hasAlpha` em `editorMedia.ts` (pular proxy opaco para overlays WebM alpha) e prefixo `-c:v libvpx-vp9` em `exportPlan.ts` para entradas WebM com transparência.
- **Fase 3:** Conectar os slots `EditorHyperFramesSlotContract` de `ProgressiveEditorAssemblyService` para promover automaticamente `native_fallback_active` → `rendered_overlay` em segundo plano, com controle de templates e variáveis no inspetor do Editor.

---

## 7. Artefatos Criados na PoC

- **Relatório técnico:** `docs/HYPERFRAMES_POC_REPORT_2026-12-02.md`
- **Contrato isolado e utilitários determinísticos da PoC:** `src/main/services/editor/hyperframesPoc.ts`
- **Testes unitários da PoC:** `src/main/services/editor/hyperframesPoc.test.ts`
- **Script reprodutível de benchmark:** `scripts/poc-hyperframes-benchmark.mjs`
- **Ambiente isolado + 5 demos + 12 vídeos renderizados + 8 quadros PNG + JSON de métricas:** `C:\Projetos\AtlasStudio-HyperFrames-PoC\`
