# Atlas Studio — Open Creative Engine
## Fase 1: Auditoria Forense da Edição Atual e Diagnóstico das Causas Reais de Repetição

**Data:** 3 de dezembro de 2026  
**Base canônica:** `C:\Projetos\AtlasStudio-dev` (`codex/desenvolvimento-local`)  
**Módulo executável de auditoria:** `src/shared/creativeEngine/editingAudit.ts` · `src/shared/creativeEngine/editingAudit.test.ts`

---

## 1. Achados Forenses com Evidência Direta no Código

A auditoria inspecionou integralmente os prompts de edição, o contexto enviado aos agentes (Claude, Codex, Antigravity e Local), o catálogo de ferramentas MCP, os contratos de timeline, a montagem progressiva, os catálogos de efeitos/transições/títulos, o compilador FFmpeg de exportação e o motor de análise musical/visual.

### Matriz das 9 Causas Raízes de Repetição

| # | Causa Raiz (Seção 2) | Evidência Real no Repositório | Impacto na Repetição | Fase de Correção |
| --- | --- | --- | --- | --- |
| 1 | **Prompts excessivamente restritivos** | `src/shared/editor/aiDirector.ts` (`EDITOR_AI_PRESETS` + `qualityDirectives` L730–738): proíbe contenção (*"PROIBIDO entregar edição tímida/preguiçosa"*), impõe piso de `18..48` operações, dita literalmente 5 Pilares obrigatórios e cita no exemplo JSON exatamente `teal-orange`, `godray`, `whip-pan`, `combo-zoom-bounce`, `lt-minimal-line`. | Todos os provedores convergem para o mesmo videoclipe "MTV saturado" independentemente da obra. | Fase 9 |
| 2 | **Ferramentas insuficientes / fechadas** | `EditorAiDirectorService.ts` executa completion de turno único com 14 operações JSON fechadas; `AtlasToolsExecutor.ts` expõe apenas 3 tools de timeline (`get_timeline`, `timeline_apply_patch` com 4 ops, `timeline_validate`). Sem descoberta de capacidades, sem pesquisa web, sem stock footage, sem expansão Flow/ComfyUI, sem composições programáveis. | O diretor não consegue criar nada além de rearranjar efeitos fixos do catálogo. | Fases 2–6 |
| 3 | **Templates fixos** | `pickCuratedAtlasMotionIds()` (`aiDirector.ts` L451–478) sempre recorta `slice(0, 5)` e injeta `openings[0]` no exemplo; `ProgressiveEditorAssemblyService.ts` usa sempre 6 faixas fixas, abertura `title-cinematic` em `0.4s` (`y=16%`), legendas `classic-minimal` (`y=88%`) e 5 slots HyperFrames fixos (`audiovisualEditingIntelligence.ts` L328–429). | Aberturas, lower thirds, legendas e encerramentos idênticos em quase todas as músicas. | Fases 6 e 8 |
| 4 | **Decisões determinísticas repetitivas** | `buildLocalDeterministicAiPlan()` (`aiDirector.ts` L1084–1415): aplica sempre os mesmos 3 efeitos globais, 5 spans nos mesmos marcos (`28%/58%/74%`), ciclos `idx % N` nos B-rolls (`scale = 1.03 + (idx%3)*0.03`), `split_and_punch_clip` sempre em `52%` de clipes `>= 5.2s`, fade-in `0.85s` e fade-out `1.5s`. | **Medição empírica** em 3 estilos opostos (Gospel intimista, Show explosivo, Narrativo folk): sobreposição de efeitos `>= 90%`, transições `>= 90%`, repetição estrutural `>= 70/100` (`diversityIndex <= 30`). | Fase 9 |
| 5 | **Ausência de memória criativa de montagem** | `originalityComparator.ts` audita apenas textos de pré-produção (locações/figurinos). Nenhuma camada registra timelines reais anteriores do artista (ritmo, aberturas, proporção performance/B-roll, transições, cor, títulos, encerramentos). | O clipe #6 repete inconscientemente as estruturas dos clipes #1–#5. | Fase 8 |
| 6 | **Falta de análise visual real das mídias** | `buildEditorAiDirectorPrompt()` envia apenas `name` (26 chars), `start/end` e rótulos textuais — **zero** frames, contact sheets, exposição/contraste (`signalstats`), nitidez (`blurdetect`), movimento (`vidstabdetect`), congelamento (`freezedetect`) ou continuidade entre planos. | A IA edita "às cegas", ignorando luz, composição, defeitos e saltos cromáticos reais. | Fase 7 |
| 7 | **Compreensão musical subaproveitada** | `acousticEngine.ts` já extrai BPM, downbeats, onsets, novelty, harmonicity, energia e transições estruturais em TS puro, mas o Editor reduz a música a 4 perfis estáticos (`contemplative/measured/dynamic/energetic`) e no máximo 28 marcadores textuais. | Cortes e arcos não respondem às frases musicais, pausas, crescendos ou dinâmica vocal reais. | Fase 7 |
| 8 | **Ausência de experimentação e autocrítica** | `EditorAiDirectorService.run()` persiste diretamente o 1º plano recebido sem testar variantes de abertura/refrão/clímax, sem prévia curta, sem comparação A/B e sem ciclo de refinamento. | A primeira tentativa média vira versão final. | Fase 9 |
| 9 | **Falta de liberdade artística e gargalo de exportação** | `exportPlan.ts` reduz quase todas as 90+ transições a `fade=t=out:alpha=1`; não suporta cor paramétrica (`colorGrade`), WebM VP9 alpha (`-c:v libvpx-vp9`), composições programáveis do Creative Code Lab nem expansão sob demanda no Flow/ComfyUI. | Mesmo escolhas diferentes na UI convergem visualmente na exportação MP4. | Fases 4–6 e 10 |

---

## 2. Inventário Real do Ambiente e Licenças (Auditoria de Viabilidade Windows/Electron)

Medido diretamente na máquina de desenvolvimento (`Windows x64`, `Node v24.19.0`, `Electron 37.3.1`):

| Recurso / Biblioteca | Estado Local | Licença | Decisão Arquitetural |
| --- | --- | --- | --- |
| **`ffmpeg-static` (FFmpeg 6.1.1-essentials)** | Instalado (`node_modules/ffmpeg-static/ffmpeg.exe`) | GPLv3 (processo filho `spawn`) | **Incorporar diretamente** — cobre cor paramétrica, `xfade`, `signalstats`, `blurdetect`, `freezedetect`, `scdet`, `vidstabdetect`, `tile`, composição WebM VP9 alpha (`-c:v libvpx-vp9`) e exportação final. Nota: não inclui `ffprobe.exe`. |
| **GSAP (`gsap@3.15.1`), PixiJS (`pixi.js@8.23.0`), `pixi-filters`, `gl-transitions`, `animejs`, `lottie-react`, `@tsparticles`** | Já instalados no `package.json` | MIT / GSAP Standard No-Charge | **Reaproveitar** diretamente sem adicionar peso ao instalador. |
| **HyperFrames (`heygen-com/hyperframes`)** | PoC validada em `C:\Projetos\AtlasStudio-HyperFrames-PoC` (`0.10.10`) | Apache-2.0 (**zero Remotion**) | **Incorporar contrato + Electron Offscreen Sandbox Renderer** (`sandbox: true`, `nodeIntegration: false`, pipe RGBA → `ffmpeg-static` WebM VP9 alpha) sem embutir Puppeteer nem `sharp` (LGPLv3). |
| **Atlas `acousticEngine.ts` + `faster-whisper` 1.2.1** | Operacionais (`numpy`, `PIL`, `faster_whisper` presentes em Python 3.12) | Interno / MIT | **Expandir** em TypeScript puro (frases, dinâmica vocal, arcos de energia, crescendos, clímax). |
| **OpenTimelineIO (`.otio` JSON schema)** | Não instalado em Python | Apache-2.0 (especificação JSON aberta) | **Implementar exportador/serializador `.otio` nativo em TypeScript** (zero dependência Python/C++) para interoperabilidade profissional de timelines. |
| **OpenCV / PySceneDetect / Librosa / MoviePy / Blender** | Ausentes no host (`MISSING`) | Apache-2.0 / BSD-3 / ISC / MIT / GPLv3 | **Não impor como dependência obrigatória** no instalador Windows; registrar como **adaptadores opcionais detectados dinamicamente** no Toolkit quando instalados no host, mantendo 100% de paridade funcional via FFmpeg + TS + Electron Sandbox. |
| **Essentia** | Ausente | **GNU AGPLv3** | **Descartada** (incompatível com licença comercial do Atlas Studio). |
| **Remotion** | Ausente | Restritiva comercial | **Proibida** conforme diretriz do projeto. |
| **Pexels / Pixabay / Wikimedia Commons** | APIs oficiais HTTPS | Pexels License / Pixabay Content License / CC0·CC-BY·PD | **Integrar** com validação estrita de licença, proveniência obrigatória, verificação de uso comercial/atribuição e suporte a bibliotecas locais pessoais. |

---

## 3. Critério de Aceite da Fase 1

- Auditoria executável implementada em `src/shared/creativeEngine/editingAudit.ts`.
- Baseline empírico de repetição comprovado em teste automatizado (`editingAudit.test.ts`) sobre 3 projetos de propostas opostas (Gospel intimista, Show intenso, Narrativo emocional).
- Zero alteração no runtime existente e zero impacto nas alterações não commitadas de outros agentes.
