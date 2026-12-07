# 04 — Registro de Decisões Técnicas e Pendências Humanas

## 1. Plano de Isolamento do Piloto (`T01`, `R12`)

Para operar o piloto em Dev sem nenhuma interferência no Beta Unificado (`PID 1396`), no FlowPilot operacional (`PID 3388`, porta `:47820`), no FlowBridge (`:47821`) ou na instalação oficial (`%APPDATA%\Atlas Studio`):

| Recurso | Ambiente Operacional (Beta — INTOCADO) | Ambiente Oficial (INTOCADO) | Ambiente Piloto Dev (`pilot-2026-12-06`) |
| :--- | :--- | :--- | :--- |
| **Repositório / Branch** | `D:\Projetos\AtlasStudio-wt-unified` (`integ/beta-unified`, `1fcdd63`) | Instalador empacotado | `D:\Projetos\AtlasStudio-dev` (`codex/desenvolvimento-local`) |
| **User Data / SQLite** | `D:\Projetos\AtlasStudio-Piloto\user-data\atlas-studio.db` (`v75`) | `C:\Users\Mathias e Josi\AppData\Roaming\Atlas Studio\atlas-studio.db` (275,5 MB) | `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\user-data\atlas-studio.db` |
| **Workspace / Mídias** | `D:\Projetos\AtlasStudio-Piloto\...` | Padrão do usuário | `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\workspace\` |
| **Evidências volumosas** | — | — | `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\evidence\` (fora do Git) |
| **Broker Central IPC** | Named pipe próprio do PID `1396` | — | Named pipe exclusivo por PID/teste; desativado em smoke (`ATLAS_DISABLE_INPROCESS_BROKER=1`) |
| **FlowPilot / FlowBridge** | `:47820` / `:47821` (ativos, saudáveis) | — | Bloqueado em P00 (`ATLAS_ISOLATED_TEST_INSTANCE=1`, `ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1`, `VITEST=true` em smokes) |
| **Porta CDP Smoke** | — | — | Porta livre dedicada (ex.: `19489`), encerrada ao fim do smoke |

---

## 2. Decisões técnicas registradas em P00

| ID | Data | Decisão | Justificativa e impacto |
| :--- | :--- | :--- | :--- |
| **DEC-P00-01** | 2026-12-06 | Persistir `docs/ATLAS_PROTOCOLO_MESTRE_PRODUCAO_REAL.md` literalmente em Dev | O arquivo referenciado na seção 1.1 estava ausente no checkout `bae67f0`. Persistir o texto integral garante retomada sem perda por qualquer agente. |
| **DEC-P00-02** | 2026-12-06 | Preservar intocados os 2 arquivos RunPod já modificados antes do P00 (`ComfyLipsyncExecutionService.ts` e `runpodIntelligentGpuSelection.test.ts`) | Cumpre Seção 3.1 ("Não apagar trabalho não commitado nem usar reset/clean destrutivos"). Serão auditados e integrados formalmente na etapa P09. |
| **DEC-P00-03** | 2026-12-06 | Migrar política MCP do Editor para **allowlist positiva estrita** + TTL finito + bloqueio `ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1` direto no Broker | Elimina a brecha de 9 nomes inexistentes na denylist e impede que ferramentas pagas/administrativas (`runpod_start`, `flow_generate_image`, `prepare_dependency`, `approve_concept_for_planning`) vazem para sessões do Editor. |
| **DEC-P00-04** | 2026-12-06 | Migrar Codex CLI para `--sandbox read-only` + `--ephemeral` + `env_vars` (zero segredo em `argv`, zero `danger-full-access`) | Comprovado empiricamente no `codex 0.166.0` (`codex mcp get --json`). Elimina execução irrestrita e exposição de `ATLAS_BROKER_TOKEN` na linha de comando. |
| **DEC-P00-05** | 2026-12-06 | Bloquear fail-closed anexo MCP via `agy mcp add` no `AntigravityService` (`ANTIGRAVITY_SCOPED_MCP_UNSUPPORTED`) | Comprovado empiricamente que `agy 1.5.25 --settings` rejeita `mcpServers` (`unknown setting`) e `agy mcp add` muta a configuração global do usuário expondo token em `argv`. Fluxos estruturados do Antigravity sem MCP continuam funcionando normalmente; MCP isolado no Editor usa Claude CLI ou Codex CLI até que exista escopo isolado suportado pelo `agy`. |
| **DEC-P00-06** | 2026-12-06 | Substituir `--allow-file-access-from-files` + `file:` CSP em `MotionCompositionEngine` por servidor loopback efêmero `127.0.0.1` com token por renderização e limites rígidos (`3840×2160`, `60fps`, `30s`, `1800 frames`) | Elimina acesso irrestrito ao filesystem via Chromium headless mantendo renderização WebM VP9 alpha comprovada (`MotionAndFfmpegEngine.test.ts` passou em 11,1s). |
| **DEC-P00-07** | 2026-12-06 | Manter canário externo de LLM (`claude -p` / `codex exec`) pendente para P01 | Cumpre Seção 3.2 ("Uma autorização para analisar ou implementar não equivale a autorização para enviar dados a terceiros ou gastar créditos"). O transporte real do servidor MCP (`E3`) foi comprovado localmente com zero envio externo. |

---

## 2B. Decisões técnicas registradas em P01

| ID | Data | Decisão | Justificativa e impacto |
| :--- | :--- | :--- | :--- |
| **DEC-P01-01** | 2026-12-06 | Persistir `primaryAiDirector`, `lipsyncCutDuration` e `brollResolutionStrategy` dentro de `ai_studio_runs.production_config_json` sem alterar o schema SQLite `v75` | Evita migração arriscada e preserva 100% de compatibilidade retroativa com produções legadas e bancos existentes no Beta. |
| **DEC-P01-02** | 2026-12-06 | Adotar `AiStudioStructuredAiRouter` como ponto único de despacho estruturado e visual (`claude`, `codex`, `antigravity`) com fail-closed estrito | Elimina dependência fixa do Antigravity sem jamais realizar troca silenciosa de provedor quando o escolhido está offline ou sem capacidade (`AI_PROVIDER_UNAVAILABLE` / `AI_PROVIDER_CAPABILITY_UNSUPPORTED`). |
| **DEC-P01-03** | 2026-12-06 | Definir limites declarados no catálogo de duração editorial de cortes LipSync por preset (`ltx-2.3-hq-a`: `4–24 s`; `ltx-2.3`: `4–30 s`, `realRenderValidatedMaxSec: null`), rejeitando valores fora da faixa sem clamp silencioso e diferenciando explicitamente limite de catálogo de validação audiovisual real | Impede fragmentação artificial (`10.6s`/`12s`/`8.2s`/`11.95s`) sem afirmar qualidade comprovada em 24 s/30 s antes da renderização real em P09/P10. |
| **DEC-P01-04** | 2026-12-06 | Unificar a UI de "Nova Produção" em um seletor único de IA principal (com modelos/esforços reais de `api.agents.getCapabilities()`), mantendo override de Edição/Manual em seção recolhível `Avançado` | Elimina redundância de dois seletores concorrentes e impede sobrescrita silenciosa pelas configurações globais. |
| **DEC-P01-05** | 2026-12-06 | Manter validação `G1`/`T02` separada por provedor e capacidade: **Codex `PASS E3 (10/10)`**, **Claude `PARCIAL`** (aguarda reset `02:00 BRT`), **Antigravity MCP `BLOQUEADO FAIL-CLOSED`** — sem substituir Claude por Codex nas preferências do piloto | Cumpre rigor de evidência do protocolo e preserva escolha artística do proprietário. |
| **DEC-P01-06** | 2026-12-06 | Desativar auto-start de P02 na criação da produção (`startAnalysisOnCreate = false` por padrão no assistente e orquestrador) | Garante que criar a produção piloto pela interface nativa salva todas as configurações em `draft` para inspeção e validação antes de autorizar e executar P02. |
| **DEC-P01-07** | 2026-12-06 | Não escolher música real nem criar produção direto no SQLite; disponibilizar o Atlas Dev isolado (`launch-atlas-dev-pilot.ps1` com `ATLAS_ISOLATED_TEST_INSTANCE=1` e `ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1`) para o proprietário criar a produção pela interface nativa | Preserva autenticidade da validação da UI e proteção integral do Beta Unificado (`1fcdd63`), FlowPilot (`:47820`) e Instalação Oficial. |
| **DEC-P01-08** | 2026-12-06 | Registrar `EXT-FLOW-TIMEOUT-01` para coordenação com a frente paralela de timeouts do Google Flow sem editar lógica de timeout nesta etapa | Evita conflito de merge, duplicação de correções e interrupção de produções ativas no Beta. |
| **DEC-P01-09** | 2026-12-06 | Importar exclusivamente a identidade artística de `Daniel de Jesus` via serviço controlado do Atlas (`pilotArtistIdentityImport.ts`) lendo o SQLite do Beta somente em memória, copiando 27 mídias para o workspace isolado com verificação SHA-256 + decodificação real de pixels e reescrevendo 100% dos caminhos (`3b54f20`) | Garante zero contaminação com produções antigas (`runs=0, projects=0, tracks=0, editorProjects=0, costLedger=0, asyncJobs=0, runpodTempPods=0`), integridade byte a byte do banco original do Beta (`SHA-256 0b49773c...4a6b1` inalterado) e isolamento físico total das mídias. |
| **DEC-P01-10** | 2026-12-06 | Implementar identificação visual discreta **`ATLAS STUDIO — DEV | PILOTO`** dirigida pelo ambiente real (`resolveAtlasRuntimeEnvironment`) no título da janela (`page-title-updated` protegido), `LoginPage`, `TopBar`, modal `Nova Produção` e rodapé (`3b54f20`), nunca exibida no Beta Unificado normal nem em builds empacotados de produção | Impede confusão operacional entre Beta Unificado e Dev Piloto sem poluir a interface nem alterar versões normais do Atlas Studio. |

---

## 2C. Decisões técnicas registradas em P02 (`00abc62`)

| ID | Data | Decisão | Justificativa e impacto |
| :--- | :--- | :--- | :--- |
| **DEC-P02-01** | 2026-12-06 | Instituir contrato epistêmico obrigatório de **5 camadas** (`src/shared/aiStudio/musicInterpretation.ts`) e serviço `AiStudioMusicInterpretationService.ts` integrados ao fluxo nativo da análise musical | Garante que a IA escolhida (Codex/Claude/Antigravity) efetivamente interprete a obra sem jamais fingir escuta direta do áudio bruto (`rawAudioSent: false`, `stemsSent: false`, `characterSheetsSent: false`), separando fatos acústicos medidos, intenções do `Style`, letra alinhada, interpretação autoral e incertezas explícitas. |
| **DEC-P02-02** | 2026-12-06 | Tratar DSP estéreo (`stereo_spectral_dsp` / `dsp_center_vocal`) explicitamente como heurística quando `demucs` não está instalado, removendo falsos `BASS_SOLO` sobre voz barítono (`BUG-P02-01`) | Impede que vozes graves sejam rotuladas como solos instrumentais e preserva honestidade técnica em máquinas CPU sem GPU CUDA. |
| **DEC-P02-03** | 2026-12-06 | Implementar cache versionado em disco `T09` (`captions/music-pipeline-cache-v2.json`) com SHA-256 integral + cache versionado da interpretação IA (`01_Audio/music-interpretation-ai.json`) e retry em lote de janela única | Reduz reexecuções idênticas de `80,6 s → 2,78 s` (`29×`) no pipeline acústico e `260,3 s → 1 ms` na interpretação da IA sem perder invalidação segura quando áudio ou letra mudam. |
| **DEC-P02-04** | 2026-12-06 | Adotar `effort: 'medium'` como padrão da etapa `music_interpretation` no Codex somente quando o usuário deixou `effort: null` (`BUG-P02-05`), **nunca reduzindo silenciosamente esforços explicitamente escolhidos pelo usuário**, preservando intacto o artefato original gerado em `xhigh` (`2026-12-06T22:31:41.514Z`) e registrando que o novo padrão `medium` ainda precisa de comparação empírica real de desempenho e qualidade | Evita herdar `xhigh` (4+ min) sem escolha do usuário, mantém soberania da seleção explícita do proprietário e preserva a proveniência exata do artefato piloto original. |
| **DEC-P02-05** | 2026-12-06 | Não sobrescrever `atlas-studio.db` sob o lock da instância `PID 6888` aberta pelo proprietário; corrigir previamente `BUG-P02-06` (`transcribeLocalAudio` bypass do cache `T09`) para que a reabertura e execução nativa pela UI sincronize o SQLite em ~3–5 s reaproveitando 100% ambos os caches sem nova transcrição nem nova chamada externa | Protege integridade do SQLite e comprova a integração ponta a ponta pelo fluxo nativo da interface. |
| **DEC-P02-06** | 2026-12-06 | Não tratar os indicadores automáticos de confiança do alinhamento (`36/36`, `96,8%`, `QC 100/100`) como substitutos da revisão real de sincronismo áudio × legenda, que permanece obrigatória na **P03** | Evita falso senso de aprovação de sincronismo apenas por métrica automática antes da auditoria auditiva/temporal da P03. |

---

## 2D. Decisões técnicas registradas em P03 (`58f2718`)

| ID | Data | Decisão | Justificativa e impacto |
| :--- | :--- | :--- | :--- |
| **DEC-P03-01** | 2026-12-06 | Bloquear promoção automática de regiões DSP ambíguas (`ambiguous: true` ou `stereo_spectral_dsp` sem `demucs_stems`) para canto confirmado (`isConfirmedIndependentVocalRegion()`), registrando-as como `instrumental` com `needsHumanReview: true` e `subEvents[]` | Resolve `BUG-P03-01` de forma generalizável: impede que solos instrumentais centralizados (ex.: pedal steel em `194,50–206,08 s`) virem falso LipSync sem jamais mascarar a incerteza para a revisão humana. |
| **DEC-P03-02** | 2026-12-06 | Expandir a taxonomia temporal para **11 classes** (`AiStudioIntervalClass`) e `MusicCutKind = 'canto' | 'fala' | 'banda' | 'incerto'`, preservando fronteiras de Spoken Word (`preserveDistinctKinds`) e marcando 100% dos cortes P03 com `preliminaryPendingP05: true` | Resolve `BUG-P03-02`, separa atuação falada (`3` blocos Spoken Word) de canto e protege explicitamente o escopo da P05 (`CONF-P05-QUOTA-01`: `31` intervalos preliminares ≠ `31` gerações de vídeo). |
| **DEC-P03-03** | 2026-12-06 | Formalizar em `timingSpec` as **4 durações distintas** (editorial, áudio de geração com margens, vídeo bruto LTX `Math.floor(gen)+1` / `24*D+1 = 8n+1`, e uso na timeline) e impor teto dinâmico de margens/empacotamento para nunca exceder `catalogMaxSec` (`<= 24 s / 577 frames` no `LTX-2.3 HQ-A`) | Corrige `BUG-P03-03` (estouro silencioso de `25 s / 601 f`) mantendo `realRenderValidatedMaxSec: null` até validação real em P09/P10. |
| **DEC-P03-04** | 2026-12-06 | Recuperar palavra inicial dividida em 2 tokens pelo Whisper (`simSplit >= 0,72`) e limitar estiramento DTW de partículas curtas (`<= 3` letras, `> 1,35 s`) em `lyricAlignment.ts` | Corrige `BUG-P03-04` (`"Nenhum"` recuperado nos 3 Refrões e remoção do estiramento de `"E"`/`"Mas"` que ocultava `144,68–147,28 s`). |
| **DEC-P03-05** | 2026-12-06 | Introduzir `buildBpmAssessment()` (`src/shared/aiStudio/bpmAssessment.ts`) exibindo **`~67 / 133,9 BPM`** (`Ambíguo · Style 72 BPM`) sem sobrescrever medição acústica pelo `Style` | Corrige `BUG-UI-P02-01` com rigor epistêmico respaldado por auditoria independente de onsets (`134–139` = `3,03`; `68 BPM` = `2,46`). |
| **DEC-P03-06** | 2026-12-06 | Reutilizar 100% dos caches da P02 (`0` reexecução Faster-Whisper, `0` nova chamada externa ao Codex, artefato original `xhigh` preservado byte a byte) e testar modo Personalizado apenas em fixtures independentes, nunca alterando a configuração `'intelligent'` da produção piloto nem sobrescrevendo o SQLite sob lock do `PID 16304` | Preserva rastreabilidade científica, custo `US$ 0,00` e integridade do banco vivo da instância aberta pelo proprietário. |
| **DEC-P03-07** | 2026-12-06 | **Preservar durações editoriais legítimas `< 4 s`** (`Trecho 6`: `2,32 s` e `Trecho 24`: `1,92 s`) sem alongamento artificial; exigir validação do piso `minSec = 4 s` do `LTX-2.3 HQ-A` exclusivamente nos jobs efetivamente encaminhados ao ComfyUI (`BUG-P03-05`, escopo P05/P09) | Separa fielmente a estrutura musical (P03) das restrições técnicas de renderização de vídeo (P05/P09): trechos curtos sem vocal podem ser cobertos por B-roll/plateia/Editor em P05, e somente jobs ComfyUI reais precisam de `genDuration >= 3,0 s` (`>= 4 s / 97 frames`) via expansão exclusiva de handles (mantendo `editStart..editEnd` + `syncOffsetSec`) ou bloqueio fail-closed. |

---

## 2E. Decisões técnicas registradas em P04 (`c85b41b`)

| ID | Data | Decisão | Justificativa e impacto |
| :--- | :--- | :--- | :--- |
| **DEC-P04-01** | 2026-12-06 | Remover integralmente a injeção de presets cinematográficos (`buildCinematographicBlueprint()` / `VISUAL_STYLE_PRESETS`) da direção criativa em `AiStudioCreativeConceptService.ts` | Resolve `BUG-P04-01`: devolve 100% da autoria estética (local, arquitetura, cenografia, iluminação, figurino, câmera, narrativa e edição) à IA escolhida pelo usuário, preservando apenas guardrails técnicos objetivos (`LTX-2.3 HQ-A`, `16:9`, sem som artificial de plateia, identidade física permanente). |
| **DEC-P04-02** | 2026-12-06 | Respeitar estritamente `creativeFreedom.allowWebResearch = false` (pulando o Estágio 1 de pesquisa web sem penalização falsa em `originalityComparator.ts`) e impor validação técnica real de `Show ao vivo + plateia obrigatória` + distinção estrutural entre os 3 conceitos | Resolve `BUG-P04-02`: elimina URLs inventadas em sandbox offline, economiza ~`100 s` de latência e garante que todos os 3 slots respeitem o formato escolhido pelo proprietário sem jamais desviar para acústico/estúdio/narrativo puro. |
| **DEC-P04-03** | 2026-12-06 | Elevar `MAX_PROMPT_CHARS` para `72.000` e ordenar identidade permanente do artista + 5 músicos cadastrados + reconciliação `Style × banda` antes das listagens longas de P02 (`23` seções) e P03 (`31` intervalos, `3` falas, `5` revisões, `bpmAssessment`) | Resolve `BUG-P04-03`, `BUG-P04-08` e `BUG-P04-09`: garante entrega integral sem truncamento (`47.208` chars, `wasContextTruncated: false`, `36/36` versos alinhados) com `rawAudioSent: false` e `imagesSent: false`. |
| **DEC-P04-04** | 2026-12-06 | Instituir schema JSON estrito (`additionalProperties: false`) com `creativeDossier` completo, `authorialProvenance`, cache versionado em disco (`03_Direcao/creative-concepts-ai.json`) e zero reescrita silenciosa pelo Atlas (devolvendo falhas de validação/originalidade/banda à própria IA) | Resolve `BUG-P04-04`, `BUG-P04-05` e `BUG-P04-06`: comprova autoria real (`promptSha256`, `rawResponseSha256`, `0` reescritas manuais do Atlas), atualiza a diretiva permanente para `LTX-2.3` e garante recarga instantânea na UI (`78 ms` em cache hit, `0` novas chamadas Codex). |
| **DEC-P04-05** | 2026-12-06 | Corrigir `StudioCreativeDirectionModule.tsx` (`Opção 1/2/3`, badge `CODEX · gpt-6.2-sol`, remoção de contagem fixa de cenas apontando para P05 e modal `max-w-4xl` completo) sem sobrescrever `atlas-studio.db` sob o lock do `PID 9356` nem escolher conceito vencedor automaticamente | Resolve `BUG-P04-07`, protege o SQLite vivo da janela aberta e mantém a escolha do conceito vencedor como decisão exclusivamente humana antes de P05/P06. |

---

## 3. Decisões humanas pendentes para aprovar P04 e iniciar P05

1. **Avaliação artística, escolha do conceito vencedor e aprovação de P04:** fechar a janela atual (`PID 9356`), reabrir `Atlas Studio — DEV | PILOTO` (build `c85b41b`), abrir `"Seu Filho Vai Voltar"` → **Direção Criativa** e clicar em **"Gerar propostas de conceito"** (`< 0,5 s` via cache hit `fde0151fb0963debff9b2f35`, `0` nova chamada Codex, `US$ 0,00`) para comparar os 3 conceitos na UI e no modal **"Ver detalhes"**:
   - **Opção 1 — `"A Cadeira à Mesa"`** (Teatro em ferradura com 2 balcões + ficção doméstica íntima)
   - **Opção 2 — `"Do Outro Lado da Rua"`** (Pavilhão com palco em ponta / 2 alas + ficção urbana cotidiana)
   - **Opção 3 — `"Quem Você Trouxe em Pensamento"`** (Anfiteatro a céu aberto em aclive + retratos documentais reais)
   Informar qual opção aprova (ou eventuais ajustes) e responder **`APROVO P04. EXECUTE P05.`** para avançar ao Planejamento Cinematográfico / Mapa de Cobertura (`CONF-P05-QUOTA-01` + `BUG-P03-05`).
2. **Revisão auditiva humana (`REV-P03-01` — mantida aberta sem invenção):** caso deseje confirmar auditivamente antes ou durante a P05 os `5` intervalos marcados `requiresReview: true` (especialmente `03:14.5–03:26.1` e a coda `04:30.7–04:44.0`) + os `3` pontos de legenda, as observações reais fornecidas orientarão diretamente o Mapa de Cobertura da P05.
