# ATLAS AI STUDIO — PLANO MESTRE DE EVOLUÇÃO

> **Autoridade deste documento:** consolidação aprovada pelo proprietário em 13/12/2026 das especificações `01_ATLAS_ZERO_COST_ARCHITECTURE.md`, `02_ATLAS_AI_DIRECTOR_2_0.md` e `03_ATLAS_FLOW_TURBO_ENGINE.md` (na raiz do repositório, não versionadas até esta data). Em divergência com `AGENTS.md`/`QWEN.md`, estes prevalecem.
>
> **Princípio central inviolável:** o Atlas fornece ferramentas; a IA interpreta a intenção do usuário e decide dinamicamente como utilizá-las. Não há receitas fixas, pisos de efeitos, sequências obrigatórias, combinações predefinidas ou templates obrigatórios. Presets e catálogos existentes são possibilidades, nunca limites. Permanecem apenas as restrições de segurança, integridade audiovisual, proteção do projeto, licenciamento e controle financeiro.

## 1. Política Zero-Cost (transversal a todas as fases)

- Custo incremental autorizado de toda criação/edição nova: **R$ 0,00**.
- **O AI Director do editor nunca inicia operação paga**: APIs pagas e fallbacks pagos são proibidos; não há compra automática de créditos, assinaturas, plugins, fontes ou templates.
- Google Flow permanece dentro da franquia da assinatura Google AI Ultra existente; Qwen/Ollama permanece dentro da disponibilidade computacional existente (respeitando os quatro slots do servidor Ollama).
- Operação com **custo desconhecido é bloqueada** (fail-closed), com revalidação em retry, reconciliação, fila e reinício. Falha de rede não autoriza reenvio.
- O fluxo legado do RunPod é preservado integralmente; o novo AI Director não inicia despesas adicionais por ele.
- Uma autorização comum de edição (autonomia assistida/autônoma) **não remove restrições financeiras**. Classificação de cada operação: `local_free` / `quota_included` / `free_metered` / `paid` / `unknown`; decisão aplicada no backend confiável, logada sem segredos.
- Critérios de aceitação: **ZC-01..07** (especificação 01, §7).

## 2. Arquitetura-alvo (evolução mínima, sem sistema paralelo)

```
┌─ Zero-Cost Policy Layer (camada compartilhada no processo main) ─────────────┐
│  Generaliza FlowRealCostGuard + FlowCreditLedger + CreativeToolCostModel      │
│  em um CostPolicyGate único para editor, Flow, RunPod legado e extensões.     │
└──────────────┬───────────────────────────────────────────────┬───────────────┘
               │                                               │
┌─ AI DIRECTOR 2.0 ──────────────────────────┐  ┌─ FLOW TURBO ENGINE ─────────┐
│  Conversational Engine:                     │  │  Evolução de FlowDispatch-  │
│  transcrito persistente por projeto,         │  │  Governor/FlowPilotHttp-    │
│  provedor-agnóstico (Claude, Codex,          │  │  Provider: preparação       │
│  Antigravity, Qwen/Ollama, manual).          │  │  antecipada, downloads/QC   │
│  ProjectReferenceResolver (camada fina       │  │  independentes, telemetria  │
│  somente-leitura sobre visualDependency-     │  │  por etapa, fairness        │
│  Engine + selectFlowIngredientsWithHierarchy)│  │  produção × chat do editor. │
│  Open Editing Engine: timelineOps (80+ ops)  │  │  Mesmo transporte atual;    │
│  como backend canônico + MCP scoped sessions │  │  sem APIs pagas novas.      │
│  com allowlist default-deny.                  │  │                           │
│  Creative Extension Engine: sandboxes,        │  │                           │
│  manifestos, AtlasMotion genérico.            │  │                           │
│  Audiovisual Review Engine: preview real.     │  │                           │
└────────────────────────────────────────────────┘  └───────────────────────────────┘
```

Decisões estruturais:

- **D1 — Nenhum segundo orquestrador.** Flow Turbo evolui a infraestrutura existente (filas `flow_image`/`flow_video`/`comfy_lipsync`, governador, reconciliação fail-closed). O AI Director reutiliza `EditorAiDirectorService` + MCP scoped sessions + `timelineOps`.
- **D2 — CostPolicyGate único.** Camada compartilhada no processo main; a denylist de ferramentas pagas em `editorMcpSession.ts` permanece e passa a ser um consumidor do gate, não a única defesa.
- **D3 — Referências pelo grafo existente.** `ProjectReferenceResolver` é camada somente-leitura sobre `visualDependencyEngine` + `selectFlowIngredientsWithHierarchy`. Filesystem apenas como fallback controlado (allowlist do projeto, nunca scan irrestrito). Sem duplicação de arquivos, sem mistura entre projetos, sem substituição silenciosa de referências aprovadas. As cinco referências centrais (cenário, cantor/CharacterSheet, banda/BandSheet, microfone, composição principal/Master Reference) são recuperadas automaticamente ao abrir o projeto no editor; ambiguidade é sinalizada, não adivinhada. A IA escolhe dinamicamente as referências necessárias por intenção, respeitando limites de cada gerador.
- **D4 — Liberdade criativa por remoção de restrições.** Os "pilares prescritivos", pisos de operações e listas curadas hard-coded em `src/shared/editor/aiDirector.ts` são substituídos por catálogo aberto de ferramentas + Memória Cinematográfica por artista (anti-repetição por evidência) + laboratório de montagem. O fallback determinístico local existe apenas como contingência identificada, nunca como estratégia criativa principal nem substituição silenciosa de provedor.
- **D5 — Provedores.** `EditingDirectorProvider` ganha Qwen/Ollama como provedor adicional de primeira classe (uso local, dentro da disponibilidade computacional existente, quatro slots do servidor). A troca de provedor nunca apaga a conversa nem perde decisões; a troca silenciosa permanece proibida (`silentSwitchBlocked`).
- **D6 — Segurança de extensões.** Código criativo novo roda em worker/processo isolado (nunca no processo principal do Electron), rede negada por padrão, limites de CPU/RAM/tempo, diretório restrito. Manifestos com versão, licença, origem e hash. Instalações de ferramentas/dependências exigem autorização explícita. O AI Director não altera autonomamente o código-fonte do núcleo.
- **D7 — Reaproveitamento obrigatório** de: `CreativeSandboxService`, `CreativeMcpExtensionProvider`, `TypographyAndResourcesService`, `StockFootageEngineService`, `BlenderHeadlessService`, AtlasMotion, FFmpeg — como capacidades descobertas pelo toolkit, não como fronteira.

## 3. Fases de implementação (sequência única aprovada)

| Fase | Escopo | Critérios de aceite | Dependências |
|---|---|---|---|
| **00 — Proteção, baseline e regressão** | Rede de testes que trava o comportamento atual (migrações aditivas, proteções G3, reconciliação fail-closed, importação LipSync, edição manual) + registro de baseline. Nenhuma mudança funcional. | Suite verde; lacunas de cobertura de proteção fechadas; baseline documentado. | — |
| **01 — Zero-Cost Engine** | CostPolicyGate compartilhado; classificação local_free/quota_included/free_metered/paid/unknown; bloqueio de custo desconhecido com revalidação em retry/reconciliação; ledger sem segredos. | ZC-01..07. | 00 |
| **02 — ProjectReferenceResolver** | Camada somente-leitura sobre o grafo; cinco referências centrais resolvidas ao abrir o projeto no editor; rejeição cruzada entre projetos; seleção dinâmica por intenção respeitando limites do gerador. | AD-01, AD-05. | 00 |
| **03 — Open Editing Engine** | `timelineOps` (80+ ops puras) como backend canônico; catálogo de ferramentas com schemas tipados; remoção das receitas prescritivas; trabalho sobre intervalos; preservação de áudio master, sincronia vocal, originais e travas. | AD-02, AD-04. | 01, 02 |
| **04 — Conversational Engine** | Transcrito persistente por projeto (migração aditiva); troca de provedor sem perda de contexto; Qwen/Ollama integrado; conversa ≠ edição automática; níveis de autonomia sem ampliar privilégios financeiros. | AD-06. | 03 |
| **05 — Flow Turbo Engine** | Baseline real do hook 6.8.0 (medição própria, antes de qualquer mudança); preparação antecipada, downloads/QC independentes, telemetria por etapa (`flowStageTimings.ts`), fairness produção × editor. Benchmarks reais com franquia exigem autorização específica; nesta fase apenas simulados + telemetria histórica. | FT-01..08. | 01 |
| **06 — Creative Extension Engine** | AtlasMotion como motor genérico; DSL declarativa de animações; sandboxes isolados; manifestos de extensão com licença/hash/permissões; instalação com autorização explícita e reversão. | AD-08. | 03, 04 |
| **07 — Audiovisual Review Engine** | Análise real de frames/previews/música com capacidade multimodal verificada; componente auxiliar gratuito quando o provedor não tiver visão; métricas objetivas distintas de avaliação estética; ciclos de correção com limite. | AD-07. | 04 |
| **08 — Validação cinematográfica e consolidação** | Portão completo (typecheck → build-ai-studio-mcp → testes → build → freshness → smoke `boot-check.mjs` → impeccable detect --changed), auditoria de originalidade com três briefings distintos (AD-03), sincronização Dev → Beta Unificado. | AD-03, AD-09, FT-01..08, ZC-01..07. | 00–07 |

Matriz completa de critérios: `01_ATLAS_ZERO_COST_ARCHITECTURE.md` §7 (ZC), `02_ATLAS_AI_DIRECTOR_2_0.md` §7 (AD), `03_ATLAS_FLOW_TURBO_ENGINE.md` §6 (FT).

## 4. Riscos e mitigações

| Risco | Mitigação |
|---|---|
| Remoção de prompts prescritivos reduzir qualidade percebida antes dos substitutos existirem | Fases 03+ chegam com testes de variedade (AD-03) que comprovam diferença justificada entre briefings; nada é removido antes do substituto validado (regra do proprietário). |
| Migrações SQLite (transcrito, manifestos) | Sempre aditivas e não-destrutivas; backup antes de qualquer sincronização com Beta. |
| Qwen/Ollama depende de GPU/franquia reais | Fase 04 bloqueada até verificação; `silentSwitchBlocked` impede fallback silencioso para pago. |
| RunPod sob política zero | Fluxo legado preservado sem alteração nesta consolidação; nenhum job pago novo disparado pelo AI Director. |
| Concorrência chat × produção na mesma sessão Chrome | Arbitragem existente (`acquireFlowSessionLease`) preservada; Fase 05 só adiciona fairness. |
| Código criativo malicioso/externo | Sandbox obrigatório, denylist permanente, manifestos com hash; nada roda no processo principal. |

## 5. Registro de progresso

| Data | Fase | Estado | Evidência |
|---|---|---|---|
| 13/12/2026 | 00 | **Concluída** — validação técnica final: lint 0 erros (284 warnings), typecheck 0 erros, bundle MCP gerado, build completo, freshness `{"fresh":true}`, smoke `boot-check` OK (usableMs 24.307, errors []). Baseline: 2.195 passed/18 skipped/0 falhas. | `docs/checkpoints/ATLAS_EVOLUTION_CURRENT.md` · `docs/DEV_MEMORY.md` · logs `.cache\microetapa002-*` |
| 13/12/2026 | 03 | Registrado: 2 lacunas de proteção de clipes travados como correções obrigatórias — (1) `insert_clip` sem `trackId` explícito não verifica sobreposição com clipes travados; (2) `place_broll_overlay` não verifica clipe travado sobreposto. | `docs/checkpoints/ATLAS_EVOLUTION_CURRENT.md` §2 |

---
*Este documento é a autoridade única de fases do programa. Alterações de escopo exigem aprovação explícita do proprietário.*