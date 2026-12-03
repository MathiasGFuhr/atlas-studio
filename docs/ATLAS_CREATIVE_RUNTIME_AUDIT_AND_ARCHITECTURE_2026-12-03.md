# Atlas Studio — Creative Runtime & Professional Toolkit
## Fase 1: Auditoria Técnica Real, Reaproveitamento e Arquitetura do Creative Runtime

**Data:** 3 de dezembro de 2026  
**Base canônica:** `C:\Projetos\AtlasStudio-dev` (`codex/desenvolvimento-local`)  
**Raiz isolada do Creative Runtime:** `D:\AtlasStudio-CreativeRuntime` (configurável via `ATLAS_CREATIVE_RUNTIME_HOME`)

---

## 1. Auditoria Real dos Componentes Existentes (Zero Duplicação)

| Componente | Estado Encontrado no Checkout | Decisão de Reaproveitamento |
| --- | --- | --- |
| **Atlas Editor** | Operacional (`src/main/services/editor/*`, `src/shared/editor/*`, `EditorClip.colorGrade`, `EditorClip.creativeMeta`, `ProgressiveEditorAssemblyService`) | Preservar integralmente; conectar via Universal Asset Bridge e contratos não-destrutivos. |
| **Atlas Editor MCP** | Operacional (`atlasCentralBroker.ts`, `atlasMcpStdioServer.ts`, `AtlasToolsExecutor.ts`, 36+ tools) | Única camada autoritativa de mutação da timeline; estender sem duplicar servidor MCP. |
| **Open Creative Engine** | Fases 1–4 implementadas (`src/shared/creativeEngine/*`, `CreativeToolkitService.ts`, `StockFootageEngineService.ts`, `CinematographicResearchService.ts`, `CreativeMediaExpansionService.ts`) | Reaproveitar 100% dos catálogos, pesquisa segura, stock footage e expansão Flow/ComfyUI. |
| **AI Film Director** | Multi-provedor (`ClaudeService`, `CodexService`, `AntigravityService`, `EditorAiDirectorService`) | Conectar descoberta dinâmica de recursos, originalidade cinematográfica e experimentação A/B. |
| **HyperFrames** | PoC validada (`hyperframes@0.10.10`, Apache-2.0, `C:\Projetos\AtlasStudio-HyperFrames-PoC`, `hyperframesPoc.ts`) | Promover para motor de composição programável em sandbox sem Remotion. |
| **GSAP / Lottie / PixiJS / GL-Transitions / Anime.js / tsParticles** | Já instalados em `package.json` | Reaproveitar diretamente no Creative Runtime e em composições programáveis. |
| **FFmpeg & FFprobe** | `ffmpeg-static 6.1.1` (motor oficial) + `FFmpeg 8.1.1 full_build + ffprobe.exe` em `C:\Projetos\AtlasStudio-Whisper8-PoC\runtime\ffmpeg-8.1.1\...` | Preservar `ffmpeg-static` na exportação oficial; disponibilizar FFmpeg 8 + ffprobe como runtime complementar. |
| **Whisper & Music Intelligence** | `acousticEngine.ts`, `faster-whisper 1.2.1`, `SourceSeparationService.ts`, `MusicIntelligenceOrchestrator.ts` | Expandir com análise musical avançada opcional (`librosa` ISC) mantendo `Essentia` (AGPLv3) bloqueada. |
| **Python / OpenCV / MediaPipe / ONNXRuntime** | Python 3.12.10 + `uv` no host; venv `lipsync-qc` já possui `opencv-contrib-python 5.1`, `mediapipe 1.2.3`, `onnxruntime 1.32.0` | Criar venv isolado próprio `D:\AtlasStudio-CreativeRuntime\envs\python-vision` com cache `uv` em `D:` para compartilhar entre todas as produções sem poluir o Python global nem o `lipsync-qc`. |
| **Three.js / WebGL / Shaders** | Não instalado no `package.json` principal; Chrome & Edge headless presentes | Instalar `three` (MIT) em `D:\AtlasStudio-CreativeRuntime\envs\node-motion` (isolado) + renderizador WebGL/SwiftShader determinístico. |
| **Blender Headless** | Ausente no host (`NOT_FOUND`) | Implementar adaptador opcional headless completo (`--background --python`) com detecção dinâmica e fallback honesto para Three.js. |
| **Google Flow & ComfyUI / RunPod** | Operacionais (`FlowSceneAndBrollService`, `ComfyLipsyncExecutionService`, `Ltx23PodProvisioningService`, `RunpodProductionBindingStore`, teto US$ 1,11/h, LTX-2.3 HQ-A/Original preservados) | Reaproveitar integralmente; nunca contratar GPU ou gastar créditos sem autorização explícita. |

---

## 2. Perfil Real de Hardware do Host

- **CPU:** Intel Core i5-7500 @ 3.40 GHz (4 núcleos físicos / 4 threads)
- **RAM:** 15,96 GB total (~8,2 GB livres)
- **GPU Local:** NVIDIA GeForce GTX 1050 (2048 MiB VRAM, driver 581.57) — inviabiliza modelos pesados de 16+ GB VRAM localmente (SAM 2 Full, ComfyUI LTX-2.3), mas permite aceleração WebGL e inferência ONNX/CPU leve para Depth Anything V2 Small, segmentação temporal local, OpenCV e PySceneDetect.
- **Armazenamento:** `C:` com ~21,5 GB livres; `D:` com ~614,2 GB livres — justificando `D:\AtlasStudio-CreativeRuntime` como raiz padrão de caches, venvs, modelos e demonstrações.

---

## 3. Política de Licenças e Governança Implementada

- **Aprovadas comercialmente:** MIT, Apache-2.0, BSD-2/3-Clause, ISC, PSF, CC0, SIL OFL 1.1, Pexels License, Pixabay Content License, GSAP Standard No-Charge.
- **Aprovadas somente em fronteira de processo filho / remoto:** GPL-3.0 (`FFmpeg`, `Blender`, `ComfyUI` remoto).
- **Condicionais com atribuição obrigatória:** CC-BY (registrada no ledger de proveniência).
- **Bloqueadas automaticamente:** GNU AGPLv3 (`Essentia`), CC-BY-NC (`Depth Anything V2 Base/Large`), `Remotion`, ferramentas de ripping (`yt-dlp`), `execute_ffmpeg` arbitrário e qualquer ferramenta desconhecida sem aprovação explícita do usuário.
