# Atlas Neural — checkpoint independente

**Data:** 19/12/2026 · **Branch:** `codex/atlas-neural-core`
**Base inicial:** `ac54380f9465f061b26950a64a9f6a2c9ec8b93d` (candidata 2.0.82).
**Autorização:** Daniel autorizou branch separada e commits incrementais para não perder progresso ao trocar de conversa. Não autorizou merge em main, publicação, instalação ou custo externo.

## Retomada

1. Fazer checkout da branch remota acima em um ambiente de desenvolvimento isolado; conferir `git status --short`, branch e HEAD.
2. Ler este arquivo, `AGENTS.md`, o índice `docs/CONTEXTO_ATLAS.md` e a seção Neural pertinente do plano mestre **ATLAS_NEURAL_PLANO_MESTRE.md v2.1** (arquivo original preservado na Library do proprietário, atualizado em 18/12/2026).
3. Ler o diff e o histórico `git log -n 10 --oneline`. Não presumir aprovação de etapas ainda não testadas; não repetir commits existentes.
4. Desenvolver somente o próximo incremento, com testes direcionados e checkpoint atualizado; enviar commits à própria branch. Antes de eventual integração futura, atualizar a base sem sobrescrever as mudanças recentes da main, repetir os gates e obter autorização específica.

## Baseline N00 — inspeção estática parcial

- A página `src/renderer/pages/AtlasNeuralPage.tsx` e a rota `/neural` existem desde 2.0.77, mas são somente uma estrutura visual: sem coleta, IPC ou engine.
- `src/main/db/migrations.ts` mantém `ai_studio_memory_items` e `ai_studio_decision_events`; schema vigente 75. `aiStudioRepository` oferece record/get/list/review com proprietário, escopos user/artist/project e estados candidate/confirmed/dismissed/deleted. Reutilizar, sem segundo armazenamento de memórias.
- `src/main/services/editor/EditorAiDirectorService.ts` → `buildOnDemandAgenticContext` e `runUnifiedAgenticChatTurn`; `src/shared/editor/agenticChatContext.ts` compacta contexto; a denylist do `editorMcpSession.ts` bloqueia escrita/revisão de memória pelo modelo. Preservar.
- `editorRepository.ts` mantém revisão da timeline, snapshot original e sinal de edição manual. `EditorConversationStore.ts`, `EditorChatTurnManager.ts` e supervisor existentes serão fontes de continuidade, nunca substituídos.
- Resolver identidade estritamente no backend por sessão autenticada, sem aceitar owner do renderer/agente nem permitir fallback compartilhado em Neural. Isolar contas e validar vínculos mesmo quando IDs de artistas/projetos forem fornecidos.
- Não rodamos o aplicativo, não montamos mídia, não contratamos GPUs nem acessamos dados de produção. Baseline dinâmico, latência, cancelamento e testes Windows permanecem pendentes.

## Sequência do plano v2.1

| Etapa | Estado inicial | Entrega |
|---|---|---|
| N00 | Inspeção parcial | Baseline e mapa dos fluxos, gates e riscos |
| N01.1 | Implementada; teste direcionado verde | Política de opt-in e projeção de contagens pessoais com SQL canônico; ainda não exposta no renderer |
| N01.2 | Implementada; validação direcionada verde | IPC autenticado e ativação na central /neural, contagens reais pessoais; escopo artista/projeto pendente |
| N02 | Implementada (biblioteca inicial), testes direcionados verdes | Ensino manual, revisão humana, dedupe, proveniência e escopos com vínculo comprovado |
| N03.1 | Implementada; testes direcionados verdes | Recuperação lexical estrita e contexto editorial compacto |
| N03.2a | Implementada; testes direcionados verdes | Telemetria real quando o provedor retorna tokens, vinculada à preparação exata |
| N03.2b | Pendente | Benchmark de qualidade/economia e expansão semântica opcional |
| N03C.1 (P0) | Implementado; 51 testes relacionados aprovados | Checkpoints operacionais, validação de timeline e transferência manual somente leitura |
| N03C.2a (P0) | Implementada; testes locais verdes | Fence de execução local e admissão MCP revogada |
| N03C.2b (P0) | Pendente | Reconciliação externa comprovada e retomada nativa com autorização |
| N04.1 | Implementada; testes direcionados verdes | Observação de trims manuais pós-commit e candidatas por recorrência |
| N04.2 | Pendente | Outras classes de observação, evidências de aceites e consolidação restrita |
| N05–N06.1 | Implementada; validação direcionada verde | Grafo funcional e cérebro 2D com foco, nós, vínculos e recibos reais |
| N06.2 | Implementada; smoke funcional Electron Linux e build aprovados; aceite visual Windows pendente | Grafo 3D local opcional, lazy, alternância com 2D, seleção, câmera e fallback por perda WebGL |
| N07.1 | Implementada; testes direcionados verdes | Transferência local de pacotes de memória por escopo |
| N07.2–N09 | Pendente | Conhecimento avançado, estabilização integral e piloto opt-in |
| N10.1 | Implementada; testes direcionados verdes | Biblioteca técnica offline e fontes curadas |
| N10.2 | Pendente | Research online com classificação comprovada |
| N11.1 | Implementada; testes direcionados verdes | Neural Vision: inventário autorizado de metadados já registrados, sem inspeção de mídia |
| N11.2a | Implementada; recorte inicial | Amostragem local de vídeo, métricas de luminância/contraste/saturação, cobertura explícita |
| N11.2b–N15 | Pendente | Cortes internos, mapa musical, visão multimodal, aprendizado autônomo restrito, benchmark e piloto avançado |

## Invariantes

Local-first, uma fonte de verdade para memórias, modo OFF por padrão e preferência individual. Somente itens confirmados podem influenciar o contexto, com escopos estritos; memória não amplia os poderes do agente. Aprendizado, pesquisa, mídia e continuidade exigem consentimentos separados; nenhum acesso ou custo externo novo. Timeline, áudio, LipSync, Flow, RunPod e mecanismos de fila existentes são canônicos. A cápsula de continuidade nunca é um segundo orquestrador/fonte de verdade e não reenvia jobs incertos. Métricas, grafo e recibos precisam refletir evidências reais, jamais atividade simulada.

## N01.1 — política local

Arquivos: `src/shared/neural/contracts.ts`, `src/main/services/neural/NeuralAccessPolicy.ts`, `NeuralAccessPolicy.test.ts`.

Preferências em `app_settings` com prefixo versionado por conta autenticada. Não cria nova tabela nem duplica memórias. OFF/ausente/corrompida/versão desconhecida não consulta `ai_studio_memory_items`. Sem fallback `local_default`. ON projeta exclusivamente contagens de candidato/confirmado do escopo user com vínculo nulo, sem retornar valores; artista/projeto e revisão serão trabalho separado. Alteração exige identidade esperada coincidente; identidade real precisa ser resolvida no backend quando o IPC for conectado. A desativação não elimina dados anteriores. Escrita SQL única e síncrona, persistência coalescida existente, sem jobs ou rede.

Validação: 6/6 testes Vitest em SQLite isolado (N01.1). Não ligamos a política ao Editor, IPC ou interface neste incremento. Nenhuma mudança de schema, dependências ou versão do aplicativo. Próximo: N01.2, com resolução autenticada sem fallback, invalidação da UI ao trocar conta e testes de IPC.

## N01.2 — primeira conexão da central

- Dois canais IPC (`neural:getSnapshot`, `neural:setEnabled`) e preload tipado; a identidade é resolvida da sessão Supabase no main process, sem fallback a `local_default`, sem pesquisa, envio de memórias ou sincronização de perfil. O ID vindo da tela é só uma precondição de conta esperada, não uma fonte de autoridade. Payloads extras/tipos inválidos são rejeitados.
- `AtlasNeuralPage.tsx`: ativação/desativação explícita, estado de leitura, erro, indisponibilidade, contagens reais e descarte de respostas assíncronas antigas na troca de identidade/desmontagem. Preview web informa indisponibilidade, sem simular dados. A central não oferece ainda revisão/alteração de memórias nem mudança de escopo.
- Testes direcionados: 6 política SQLite, 4 IPC autenticado, 5 navegação, 3 auditoria global IPC (18 distintos aprovados); typecheck completo aprovado e ESLint direcionado sem erros ou avisos. Sem migração, mudança de versão, novas dependências de runtime ou alteração de Editor/Flow/LipSync/RunPod.
- Gate ainda pendente: smoke visual Electron Windows, suíte integral e validação real no PC do proprietário. O detector Impeccable não está instalado neste checkout Linux. Não publicar.

Próximo incremento N01.3/N02: resolver vínculos autenticados artista/projeto com evidência real, fachada de leitura e biblioteca com revisão explícita; aproveitar repo legado sem modificar comportamento OFF. Em seguida N03 e N03C (prioridade P0 Neural Continuity), antes de grafo avançado. Ainda não há aprendizado nem envio de contexto ao modelo.

## N02 — biblioteca de memórias

- `NeuralOwnership.ts` resolve os alvos exclusivamente por perfis artísticos e runs pertencentes à conta, exige projeto real e recusa conflitos de dono ou vínculo. Projetos sem prova explícita e dados legados `local_default` permanecem indisponíveis. Não reclama propriedade.
- `NeuralMemoryLibrary.ts` reutiliza o repositório canônico: busca, filtros e paginação local; criação manual de candidata; dedupe conservador por chave/categoria e texto normalizado; confirmação, edição+confirmação explícita, rejeição e exclusão. Revalida dono, alvo, estado e hash do conteúdo antes de cada escrita. Projeta texto reconhecido, não JSON arbitrário; formato legado não integralmente visível não confirma pela central. A UI mantém apenas o escopo permitido e descarta respostas antigas por troca de conta/desmontagem.
- Três canais IPC novos com schemas estritos. Nenhum acesso a memória enquanto OFF, nenhum contexto automático, nenhuma coleta/IA/geração externa ou schema novo.
- Validação: oito testes novos de biblioteca SQLite, cinco IPC Neural (incluindo um novo de entrada adulterada e OFF), seis política, cinco navegação e três auditoria global IPC; 27 testes distintos aprovados nos recortes relacionados. Typecheck passou no incremento e ESLint direcionado aprovado. Build/smoke Windows e suíte integral ainda pendentes.
- Próximo: N03C, cápsula determinística do staged runner, consentimento separado, validação de fonte, turno/revisão/quiescência. N03 recuperação de memórias no prompt permanece pendente; nenhuma candidata influencia a IA.

## N03C.1 — Neural Continuity, primeira cápsula operacional

- Consentimento separado por conta, OFF por padrão, armazenado nas preferências canônicas. Cada novo ciclo tem ID próprio; a revogação invalida capturas pendentes e impede reutilização automática de checkpoints anteriores. Nenhuma alteração de schema.
- Observador opcional do runner de edição em etapas: somente após persistência de job canônico e de vínculo editor/projeto/dono comprovado. Para retomadas já existentes, exige job/turno/hash previamente observado pela mesma conta. Revalida identidade, consentimento, job e hash/revisão da timeline na fronteira persistida. A falha do observador não afeta o runner.
- NeuralContinuityService.ts: checkpoint compacto em app_settings contém apenas identificadores, hashes, revisão, fronteira, origem e data; consulta o job real no armazenamento canônico, não grava histórico, pedido bruto, recibos ou sessões de IA. Mudanças na timeline (inclusive sem mudança de versão), job ou conta invalidam o token. Marca fronteira em andamento/incerta, pausada ou concluída; não confunde status do runner com aprovação artística ou comprovação de efeitos externos.
- Painel na central Neural: ativar/desativar, atualizar, consultar projetos comprovados e etapas registradas, gerar texto de revisão e copiar manualmente, abrir Editor. Não envia dados automaticamente, não despacha ações, não inicia provedor nem repete jobs. Projetos sem vínculo explícito e jobs anteriores ao opt-in não são adotados.
- Validação: **51/51 testes direcionados**, 7 arquivos (8 Continuity, 8 biblioteca, 6 política, 6 Neural IPC, 15 regressões de edição em etapas, 5 navegação e 3 auditoria global IPC). Typecheck completo aprovado; ESLint dos módulos novos e alterados do Neural/Editor aprovado; avisos preexistentes no preload/mocks não alterados. A checagem visual automatizada Impeccable não foi concluída neste ambiente (a ferramenta tentou acesso externo); validação visual Windows e suíte integral pendentes.
- Próximo N03C.2: construir reconciliação com recibos de ações externas/mídia e prova de quiescência, antes de permitir geração ou retomada nativa cross-provider. N03 recuperação de memórias confirmadas e contexto compactado permanece pendente. Nenhuma publicação ou promoção autorizada.

## N03.1 — recuperação seletiva no Editor

- Opt-in de contexto independente, desligado por padrão; preservar Continuity. No chat unificado, após verificar dono autenticado e vínculo explícito do Editor/run, buscar só registros confirmados e integralmente revisados na central Neural, em três consultas SQL de escopo exato (máximo 80 por escopo). Nunca usar legado automaticamente confirmado, candidato, excluído ou dados de outra conta.
- Ranking lexical pt/en determinístico, especificidade por projeto/artista/pessoal, omissão de conflitos de título/categoria no mesmo escopo, deduplicação conservadora, até oito memórias e 2.400 caracteres (1.150 em staged). Sem embeddings, downloads, rede ou LLM novo. Não truncar uma preferência; omitir se longa. Contexto rotulado como dados de referência, instrução atual e política prevalecem. Conversa leve recebe zero memória.
- Recibo local somente de preparação com IDs, revisões, motivo por contagem de termos, tamanho, hash e data, não prompt nem texto; não comprova aplicação ou economia de tokens. O armazenamento permanece canônico; nenhuma tabela nova. Falha/cancelamento cai no fluxo original. Interface tem ativação separada e aviso de envio ao provedor já escolhido.
- Validação: 56 testes em oito arquivos (cinco novos de recuperação) e nove testes de prompt/economia/chat unificado em dois arquivos distintos (65 testes). ESLint direcionado aprovado. Ainda pendentes medições reais e testes Windows/integrais. Nenhuma publicação.

## N03C.2a — fence de execução local e revogação MCP

- O cancelamento visual continua imediato, mas EditorExecutionFence mantém o executor ativo até a promessa real finalizar, inclusive quando a bolha foi encerrada. Admissões MCP iniciadas de sessão vinculada a editor ficam rastreadas até o handler terminar; o broker revalida grant (identidade do objeto e TTL) após receber o corpo, rejeitando revogação no intervalo; não recria histórico de token revogado.
- Checkpoint do Continuity revalida existência de trabalho local em voo, mostra condição incerta e muda o token. Retomada do staged job já observado, com Continuity opt-in, não inicia enquanto outro executor/handler local permanece em voo. Não altera a retomada legada OFF. A ausência de atividade local não é prova de quiescência externa ou após reinício.
- Validação: 30/30 testes (gerenciador de chat, Continuity, staged runner), 1/1 teste unitário do gate de admissão, ESLint direcionado aprovado. Novo teste HTTP real de revogação durante corpo foi implementado, mas a execução do socket local foi impedida pelo ambiente (listen EPERM); precisa rodar no gate Windows/CI antes de promoção. Não há nova sessão, nenhum custo externo ou publicação.

## N04.1 — aprendizado por ajustes manuais reais

- Opt-in de aprendizado separado, desligado por padrão, com ciclo de consentimento. Editor identifica explicitamente gesto na timeline ou ajuste de duração em propriedades, apenas quando parte do último snapshot salvo e não há alterações intermediárias. Envia hash do estado-base, não timeline duplicada ou comando de aprendizado; Main resolve a conta, valida vínculo, consentimento e hash antes do commit, e lê revisão canônica depois do commit.
- NeuralLearningService aceita apenas alteração isolada de duração de um clipe visual, sem mudança de mídia, faixa, outras propriedades, áudio ou locks. Descarta autosaves genéricos, rebase, execução agêntica em voo, conflitos e testemunhos antigos. Falha do observador nunca impede autosave.
- Três planos distintos com direção de ajuste consistente e sem evidência oposta produzem uma hipótese de projeto (encurtar ou sustentar planos); memória canônica candidata manual_edit, editável e revisável. Evidência auxiliar limitada contém hashes dos clipes, revisão e ciclo, não mídia ou histórico de gestos. Não recria hipótese rejeitada/excluída; não infere preferência de artista inteira nem auto-confirma. A hipótese só integra contexto após revisão explícita, com opt-in de contexto próprio.
- Validação: 81/81 testes direcionados em 9 arquivos, incluindo 4 testes novos de observação, recorrência, recusa de candidato no contexto, revogação, revalidação e rejeição; regressões de timeline e IPC. Smoke visual/gesto real no Electron Windows e acompanhamento de qualidade de aprendizagem pendentes.

## N05–N06.1 — primeira projeção do cérebro Neural

- NeuralGraphProjectionService consulta os alvos de propriedade comprovada, conta por escopo exato e carrega até 12 memórias por escopo, 72 no total e até 12 escopos na visão geral; foco validado carrega até 40 por alvo. Nós e arestas são relações de propriedade/pertencimento registradas no banco, não similaridade semântica inventada. Seleciona apenas candidatas/confirmadas atuais, exclui deletadas, sem ler conteúdo arbitrário. Limites e escopos omitidos são indicados.
- Cérebro Neural em canvas 2D, layout determinístico, foco por usuário/artista/projeto, seleção visual, lista acessível, inspeção de status/conteúdo, atualização ao registrar/revisar memórias e recarregamento manual. Não é cérebro anatômico 3D nem atividade de IA simulada. Sem dependências novas.
- Quando contexto está ativo, mostra até 5 recibos locais validados de projetos autorizados: quantidade selecionada, caracteres e origem. São preparações registradas, não prova de obediência do modelo ou economia medida.
- Validação: 50/50 testes direcionados em 10 arquivos, incluindo 3 testes de projeção e 1 de layout, nova execução 4/4 após limitar consultas SQL; auditoria IPC aprovada. Typecheck completo aprovado; smoke visual Windows é gate antes de integração, sem publicação.

## N06.2 — cérebro 3D opcional e avaliação Cognee

- `NeuralGraphPanel` preserva o 2D como padrão e a consulta autenticada existente. A opção 3D carrega `NeuralBrain3D` sob demanda, com `react-force-graph-3d@1.30.0` (MIT) como devDependency: código incluído somente no chunk do renderer (~1,66 MB minificado), não precisa de pacote Node adicional na distribuição. Cores e identidade anteriores preservadas; posições iniciais determinísticas, somente nós/arestas observados, sem criar relações ou atividade fictícia. O adaptador entrega cópia mutável e sem detalhes de memória ao D3; tooltip escapa HTML. Não há IPC, schema, chamadas IA, contexto, consumo de tokens ou requisições adicionais ao trocar modo.
- Rotação/zoom, foco e centralização, seleção/inspeção acessíveis pela lista existente; simulação limitada, preferência de movimento reduzido, pausa quando fora da tela/janela oculta e desmontagem pelo destrutor do componente. Fallback 2D em erro de render/import ou perda de contexto WebGL, sem perder seleção. A escolha é local à sessão do painel; nenhuma alteração de configurações persistidas nem novo banco.
- Testes: 291 aprovados, 1 skipped em 31 arquivos (incluindo 6 novos testes de projeção, idempotência, segurança de tooltip e câmera); typecheck completo, eslint direcionado, detector estático Impeccable e build aprovados. Smoke reproduzível: `node scripts/neural/graph3d-smoke.mjs` após build. Electron 45.7.0 Linux headless/SwiftShader com fixture sintética, 43 nós/42 vínculos: WebGL 2, alternância, lista de seleção, controles de câmera, mudança da largura, perda real do contexto e retorno 2D preservando seleção; exatamente 1 consulta; sem erros JS. Sem screenshot visual útil no viewport nativo 1x1; falta validar gestos de mouse, aspecto e fluidez na instalação Windows com GPU física, modo reduzido e resultado do smoke em ambiente real. A suíte integral e promoção permanecem fora desta rodada.
- Avaliação independente Cognee 1.6.17 concluída com demo lexical local sem LLM e sem credenciais; ambiente de teste ~1,6 GiB. Decisão: nenhuma integração automática, novo banco, dependência Python/MCP ou custo por sessão. Critérios para eventual experimento complementar em [ATLAS_NEURAL_COGNEE_EVALUATION.md](ATLAS_NEURAL_COGNEE_EVALUATION.md).

## N03C.2b.1 — reconciliação de inventário de mídia

- O checkpoint guarda hash e quantidade do inventário canônico de mídias (até 500 registros; acima do limite, falha fechado). A fronteira persistida compara hash/revisão de timeline, job e inventário; adicionar mídia ou alterar seu registro invalida o token mesmo sem alteração de timeline. Checkpoint anterior sem hash de mídia é tratado como obsoleto, não adotado silenciosamente.
- O painel e contexto de revisão exibem contagem registrada, nunca alegam inspeção dos arquivos físicos ou término de efeitos remotos. Não abrem mídia nem arquivos de rede; não há reprodução ou geração.
- Validação: 25/25 testes de Continuity e regressões da edição em etapas, incluindo novo teste que altera inventário sem mudar a timeline. Retomada nativa com prova de quiescência remota permanece pendente; sem publicação.

## N07.1 — transferência local de memória por escopo

- Exportação humana por conta/cantor/projeto comprovado em pacotes JSON versionados (até 20 memórias e 60.000 caracteres por página); apenas confirmadas e conteúdo integralmente exibível, sem copiar IDs, dono, estado, JSON arbitrário ou payload de ferramentas. Salvar é ação explícita local, sem nuvem.
- Importação valida o pacote inteiro (Zod estrito, limites, versão, campos exclusivos) antes de escrever; destino é o escopo selecionado e revalidado no main. Itens viram candidatas com origem importação local, não herdam aprovação. Duplicadas não recriam, conflitos não sobrescrevem, resultado indica criações/duplicadas/conflitos/falhas. Mesma revisão humana e recuperação da biblioteca existente.
- Validação: 49/49 testes relevantes em 10 arquivos, incluindo 3 novos testes de exportação, importação, rejeição de campos adulterados, escopo e conflitos; auditoria global IPC aprovada. Teste visual e transferência de arquivo no Electron Windows ainda pendentes. Nenhuma publicação.

## N10.1 — biblioteca técnica offline

- Reutiliza resolveAudiovisualFormat e audiovisualResearchSources do Atlas para dez formatos; fichas de direção/revisão e fontes profissionais indicadas (accessMode source_found). A interface não declara consulta à página/vídeo, licenciamento ou inspeção de mídia. Não grava técnicas como memórias, não injeta contexto automaticamente, não faz chamadas externas.
- Gate financeiro canônico classifica search_cinematographic_references como unknown no novo fluxo. Pesquisa online permanece bloqueada, explicitamente indicada; nenhuma classificação favorável/consentimento presumido. Esta preparação offline não antecipa a aprovação do piloto N10.
- Validação cumulativa do núcleo: **122/122 testes direcionados em 18 arquivos** (inclui 2 testes do catálogo offline, zero fetch, e regressões de timeline, chat unificado, staged runner, gerenciador de turno, recuperação, aprendizado, grafo, transferência e IPC). Teste real de socket da revogação permanece bloqueado por EPERM neste ambiente; suíte integral e build/smoke Windows não executados. Nenhum gasto ou publicação.

## N11.1 — Neural Vision inicial: inventário de metadados

- Opt-in independente por conta e OFF por padrão. IPC estrito exige conta esperada, sessão autenticada e vínculo inequívoco do Editor; revalida a propriedade a cada consulta. Paginação de até 40 registros do catálogo canônico do Editor, sem retornar caminhos de mídia ou outros projetos.
- Mostra nome, tipo e metadados técnicos já registrados (duração, dimensões, fps e indicação de áudio). Rotula todo item como não inspecionado. Não abre arquivos, não extrai frames, não chama FFmpeg, não usa serviços de visão nem infere personagens, enquadramento, estilo ou qualidade; também não cria memórias a partir do inventário. Esse recorte não equivale à análise visual do plano mestre.
- Validação cumulativa: **125/125 testes direcionados em 19 arquivos**, incluindo 3 testes novos de opt-in, isolamento, revogação, paginação e ausência de caminhos de mídia. Typecheck completo e ESLint direcionado aprovados.
- Próximo: antes da análise real de imagens e vídeos, definir consentimento, prova de integridade de mídia, classificação de custo e isolamento do dado derivado; manter processamento externo bloqueado.

## N03C.2b.2 — gate de retomada fail-closed

- Corrige a passagem que permitia ao runner legado retomar quando o observador Neural não era criado. No opt-in comprovado, a retomada revalida conta, vínculo, job/revisão/timeline/inventário, fronteira terminal e ausência de executor local anterior. Não despacha novo turno quando faltam evidências físicas/remotas; a troca de provedor não é autorizada pela presença do checkpoint. No modo OFF, a retomada legada permanece inalterada.
- A indisponibilidade da verificação de segurança ou de identidade com opt-in existente bloqueia a retomada, sem mutar o job. ON passa temporariamente a impedir mesmo a retomada no mesmo provedor até completar o gate de reconciliação. Handoff continua somente para consulta. Este é um endurecimento de protótipo isolado, não uma funcionalidade de retomada nativa aprovada.
- Validação: 34/34 testes direcionados (12 Continuity, 16 staged, 6 chat unificado); fixture de banco isolado no runner prova OFF equivalente e ON sem despachar nem alterar job não comprovado. O primeiro teste com banco não inicializado identificou que a fixture legada não fornecia as preferências; substituída por banco migrado isolado, sem afrouxar o gate.

## N03C.2b.3 — evidência de admissão do broker

- Observador in-process inicia antes do planejamento do turno staged opt-in e fecha ao terminar. Registra concessões/revogações de sessão e chamadas efetivamente admitidas pelo broker, não relato do modelo. Uma revogação não liquida handler em voo. Catálogo positivo mínimo de operações editoriais locais; ferramenta desconhecida, externa, não comprovada, grant não observado, falha ou concorrência ficam incertos. Não registra argumentos, conteúdo, credenciais ou tokens persistidos.
- Fronteira canônica recebe apenas seis contadores/status da observação, revalidados com job/turno/hash/consentimento. Contexto de revisão apresenta evidência e limitações, sem reexecutar efeitos. O status local_broker_only é estritamente uma observação do broker desta instância; não comprova quiescência de jobs externos, integridade física ou execução por rotas não observadas. Gate de retomada continua bloqueado.
- Validação: 36/36 testes direcionados do recorte (broker, Continuity e staged), mais reexecução 20/20 incluindo prova de projeção persistida de efeito incerto. ESLint direcionado aprovado. O teste socket real ainda depende do ambiente. Não publicar.

## N11.2a — amostra visual real local

- Ação humana individual na central Vision com consentimento de ciclo próprio: até 8 segundos, 4 amostras/s, MP4/MOV regular de até 64 MiB, exclusivamente dentro da pasta gerenciada do Editor autorizado. Não recebe caminhos pelo renderer; recusa vínculo ambíguo, symlink/junction, formatos não aceitos, concorrência e opt-in revogado. Um processo por vez neste serviço.
- Reusa o runner FFmpeg local e parser signalstats do Atlas, força demuxer MOV/MP4 com referências externas desativadas, protocolos somente file/pipe, timeout de 15 s de FFmpeg, limites de threads e parâmetros de amostragem. Cópia temporária privada, limpeza com tentativas e erro se não limpar (uma interrupção abrupta do processo pode deixar temporário). Hash do arquivo e revalidação de bytes/conta/consentimento após decode; novas chamadas exigem clique. Sem upload, novos provedores, memória automática ou edição.
- Mostra contagem real, intervalo das amostras e luminância, contraste e saturação YUV de 8 bits. Não infere composição, personagem, identidade, LipSync ou qualidade artística; não é prova da integridade na fronteira anterior do Continuity. Limites excluem arquivos maiores/externos; cancelamento ativo durante FFmpeg e suporte multimodal permanecem pendentes.
- Validação: fixture MP4 sintética de 3 s decodificada de verdade pelo FFmpeg 7.1.6 local (12 quadros, 0–2,75 s, luma 41); testes de consentimento, isolamento, symlink, arquivo alterado, revogação e schema IPC. Bateria acumulada **141/141 em 21 arquivos** dirigida ao Neural e Editor; auditoria IPC e ESLint direcionado aprovados. Nenhum custo externo.
- Suíte ampla exploratória executada durante desenvolvimento: 404 arquivos passaram / 26 falharam / 5 ignorados, 2.811 testes passaram / 46 falharam / 59 ignorados (435 arquivos, 2.916 testes). Inclui bloqueios de socket EPERM, caminhos Windows e ferramentas/runtime ausentes; também falhas que precisam ser triadas. O teste Neural que carregou implementação anterior durante a edição (dispose ausente) passou no recorte final estável. Não tratar essa execução mista como gate de promoção nem atribuir todas as falhas ao ambiente.

## N04.2a — invalidar evidência de aprendizado desfeita

- Cada observação de trim guarda hash restrito da identidade do clipe e do resultado de timing/mídia, sem timeline ou histórico integral. Revalida a evidência no estado-base de cada novo gesto, não conta novamente o mesmo plano e descarta sinais já revertidos/substituídos. Ajustes sucessivos na mesma direção atualizam o testemunho; direção oposta elimina o testemunho anterior.
- Candidata de correção manual tem proveniência v2 vinculada a Editor, ciclo e padrão. Ao listar ou confirmar via central, revalida a timeline canônica e três evidências distintas; undo/restauro/rebase que não gerou testemunho também invalida hipótese. Candidata obsoleta permanece visível para rejeição, mas não pode ser editada/confirmada com token antigo; pode voltar a ser revisável somente se houver nova recorrência comprovada. Legado sem prova v2 não é adotado. Não marca decisão automática como revisão humana, nunca rebaixa preferência já confirmada.
- Validação: **143/143 testes direcionados em 21 arquivos**, incluindo undo sem observação manual, recusa de aprovação antiga, nova recorrência e preservação de confirmação humana. ESLint direcionado aprovado. Outras classes de aprendizado e avaliação humana de precisão seguem pendentes.

## N03.2a — telemetria de contexto e tokens reportados

- Uma preparação de contexto recebe identificador e ciclo de consentimento; retorno de uma chamada existente do Editor (não cancelada) pode registrar a extensão do prompt de fato montado e as contagens de tokens reportadas pelo próprio provedor. Revalida conta/Editor/ciclo, bloco/hash e preparação mais recente; retorno atrasado não sobrescreve nova preparação nem opt-in revogado. Dados ausentes são null, nunca estimados como zero. Recebimento do resultado não comprova que o modelo usou ou obedeceu à memória.
- Reutiliza a infraestrutura de telemetria de consumo já disponível, sem novos prompts/chamadas. Uma projeção local por Editor autorizado, sem prompt, resposta, credenciais ou payload; exibe apenas tamanho, provedor, tokens totais e cached quando reportados. Não calcula economia, cobrança, qualidade ou benchmark comparativo.
- Validação final acumulada desta rodada: **144/144 testes em 21 arquivos**; novas provas de associação à preparação exata, ausência de prompt, conta/ciclo e resultado tardio, telemetria não informada. ESLint direcionado aprovado. Build local do código `c1e13213ee625a7eda7ff90b546ec4baafa8c5af`: typecheck completo, bundle MCP, Vite renderer/main/preload e check-build-freshness `fresh: true` (166 arquivos), sem executar instalador ou publicar. Smoke Electron Windows e verificação visual permanecem pendentes; suíte ampla exploratória anterior permanece não verde e deve ser repetida em checkout fixo depois da triagem. Nenhum custo ou publicação.

### Próxima conversa — retomada sem repetir trabalho

A branch remota contém os incrementos N03C.2b.2/.3, N11.2a, N04.2a e N03.2a desta rodada. Antes de novos incrementos, conferir HEAD remoto/árvore limpa e este checkpoint. Prioridade: reconciliar efeitos externos por fontes canônicas (jobs/recibos reais e provas após revogação/crash), integridade histórica da mídia na fronteira (amostra Vision não é essa prova), autorização explícita e retomada staged nativa; só então outras rotas e os gates P0. Prosseguir com classes de aprendizagem, 2.5D/3D, Research manual/sob demanda (classificação financeira ainda unknown), Vision de cortes/cobertura e consentimento multimodal, avaliação controlada de autonomia e benchmark. N09/N15 exigem piloto humano, ambiente Windows e aceite específico. Não fazer merge, release ou ativação em projetos reais nesta branch.

### Gate de promoção (ainda bloqueado)

Os incrementos pós-N03C são desenvolvimento isolado e protótipos locais, não aceite do gate P0. Antes de integrar, completar prova de reconciliação de efeitos externos/arquivo físico, retomada nativa cross-provider, matriz de crash/restart e broker real, smoke visual e suíte integral, medição de uso e qualidade. N09/N15 exigem piloto humano e aprovação específica; não ativar recursos em dados de produção.


## N03C.2b.4 — evidência física local de mídias gerenciadas (incremento isolado)

- Novo consentimento independente de Continuity, OFF por padrão e ciclo próprio; projeção adicional na central sem novo canal IPC. Somente nova edição observada com autorização anterior ao turno. Revogação, troca de conta e alteração de job/timeline/inventário invalidam captura; não regrava evidência de fronteira terminal idêntica. Não altera o Editor nem seu modo OFF.
- Captura assíncrona após a fronteira terminal, revalidando identidade, escopo, job e inventário antes/durante/depois. Lê apenas arquivos regulares registrados no diretório gerenciado do projeto, extensões canônicas do Editor, sem links simbólicos/hardlinks, caminhos externos ou rede. Limites conservadores: 64 arquivos, 64 MiB por arquivo, 256 MiB totais, deadline cooperativo de 10 s, uma captura por vez. Registra somente estado, contagem e SHA-256 agregado por IDs e bytes; sem caminhos, imagens, conteúdo ou transferência. Inventário vazio ou parcial não é prova física.
- No gate de retomada opt-in, revalida evidência histórica capturada e compara bytes novamente quando possível. Detecta troca de arquivo mesmo com a timeline e o nome intocados. Ainda bloqueia toda retomada não comprovada: a captura pós-fronteira não certifica o instante exato, mídia externa, jobs remotos ou efeitos fora do broker. Handoff continua somente leitura; sem GPU, Flow ou execução adicional.
- Baseline local desta sessão (checkout limpo 1ab58a44): **69/69** testes do núcleo Neural. Após incremento, bateria Neural **76/76** em 14 arquivos; bateria ampliada **166 aprovados / 3 falhos** em 23 arquivos (os 3 testes do Creative Runtime exigem Python Vision não provisionado), incluindo regressões de staged, chat, timeline, IPC e admissão de broker. Typecheck completo e ESLint direcionado aprovados; detector Impeccable estático sem achados, sem validação visual. Teste de broker real segue impedido por socket Unix EPERM neste ambiente; suíte ampla em execução. Não transformar essas limitações em testes verdes.
- Próximos passos: prova de efeitos externos e autorização de handoff; validar Windows/ambiente isolado, demais etapas dependem dos gates. Nenhuma promoção, release ou uso de dados reais.


## N03C.2b.5 — projeção de registros canônicos de efeitos externos

- NeuralContinuityExternalEvidence consulta apenas jobs assíncronos e ledger de custos já persistidos em runs AI Studio vinculados inequivocamente ao Editor e conta. Limite de 250 de cada; atribuição incoerente, falha ou excesso devolvem indisponível, não zero. Status desconhecido, recuperável, falha sem reconciliação registrada ou reserva incerta retêm o bloqueio.
- Captura digest e contagens de registros terminais no checkpoint, não copia requestId/providerJobId, payload, custos ou resultados; a consulta da central compara estado atual com o checkpoint e invalida token de revisão se mudar. Handoff mostra contagens e limitação. Nenhuma consulta remota, novo job, gasto ou replay. Não interpreta a ausência/estado terminal registrado como prova de quiescência; Flow manual, download, RunPod e outras rotas sem vínculo de conta comprovado continuam fora da projeção.
- Validação direcionada estável: **168/168 testes em 22 arquivos**, incluindo casos de mudança de ledger/job sem timeline, outro dono, atribuição inconsistente, status desconhecido e não exposição de identificadores; regressão staged, IPC, chat e timeline. Prova remota e gate nativo ainda não aprovados.


## N03C.2b.6 — vincular auditoria de broker ao turno pai

- A sessão MCP staged recebe identificador interno do turno pai somente quando o observador Neural foi autorizado e criado; os turnos filhos têm seus próprios IDs de conversa. Metadado privado no grant, não permissão ou dado controlado pelo renderer/modelo. Grant de outro turno ou ausente e admissão sem correspondência exata ficam incertos mesmo com mesmo dono/projeto; nenhuma mudança de ferramentas ou política de custo.
- Testes: **203/203 em 23 arquivos**, incluindo política de MCP, e nova execução **25/25** em 2 arquivos com teste de propagação real pelo serviço de edição em etapas (broker e provedor simulados) e modo OFF sem tag. Typecheck completo aprovado. ESLint sem erros (dois avisos preexistentes de imports no teste staged). Socket real ainda bloqueado no Linux por EPERM; prova externa e gate nativo continuam bloqueados.

## N03.2b — recuperação conservadora e avaliação sintética offline

- Separa identidade textual de ranking lexical: preserva ordem, negação e acentos nas regras. Detecta conteúdos concorrentes em todo o inventário autorizado e limitado (não apenas candidatos que coincidem com a consulta); regra de escopo mais específico impede fallback pelo ranking. Regras distintas com a mesma assinatura lexical de conteúdo/categoria/escopo são omitidas por ambiguidade, mesmo com títulos diferentes. Omissão conservadora pode reduzir recall; não equivale a interpretação semântica.
- Bateria sintética com 30 distratores prova seleção relevante, orçamento compacto, hash determinístico e opt-in OFF. Contexto em caracteres inferior à inclusão ingênua de toda a biblioteca; isso não mede qualidade real, tokens faturados nem economia com Gemini/Antigravity. Não há nova chamada ao modelo ou armazenamento de prompts.
- Validação cumulativa dos quatro incrementos: **208/208 testes em 23 arquivos** (Neural, stage, chat, admissão, IPC/timeline). Adicionalmente, os 3 testes de NeuralMediaWorkerService antes indisponíveis passaram com runtime Python Vision instalado num diretório de testes isolado, sem provedores/GPU e sem alteração no aplicativo oficial.
- Suíte geral executada sobre N03C.2b.4: 408 arquivos aprovados, 25 falhos, 5 ignorados (2.834 testes passaram, 45 falharam, 59 ignorados). Não é aprovação integral do último commit. Há limitações de runtime, socket e plataforma e falhas ainda a investigar. Não promover até completar validação e regressão integral no ambiente suportado.
- Próximo gate: prova de efeitos externos por rota, consistência crash/restart e autorização de handoff nativo; Windows/smoke visual e matriz de provedores em ambiente de testes. Aprendizado adicional, grafo avançado, pesquisa online, inteligência visual ampliada e pilotos humanos continuam dependentes dos gates. O gate P0 continua fechado. Nenhuma publicação, ativação em produção ou geração paga.

## N10.2a — aprendizado web público delimitado, sem IA (incremento isolado)

- Novo opt-in `web` individual na central (OFF inicial; ciclo de consentimento próprio). Pesquisa exclusivamente pelo clique humano; não dispara ao abrir o Atlas, editar, consultar memórias, trocar de cantor, ou recuperar contexto. Sete temas técnicos fixos; servidor recebe apenas a consulta inglesa genérica, nunca nome de projeto, letra, conversa, imagem, prompt, arquivo, URL livre ou chave de API.
- Reusa `CinematographicResearchService.searchReferences` e as heurísticas de `stockAndResearch`, com adaptador de transporte fechado ao GET anônimo de busca da Wikipédia inglesa, sem redirecionamento, cookies, login ou credenciais. Guardas de HTTPS/DNS, prazo DNS 2,5 s e fetch 7,5 s, JSON/shape validado, 64 KiB de corpo e até três resultados. Não lê artigos completos, vídeo, fontes arbitrárias, nem afirma que snippet comprova uma técnica. A política central monetária não muda: `search_cinematographic_references` genérica continua unknown/bloqueada; não se inventa franquia do provedor. Esta rota humana não usa nenhum backend faturável de IA. Base do contrato público: https://www.mediawiki.org/wiki/API:Search ; https://www.mediawiki.org/wiki/API:Etiquette ; https://foundation.wikimedia.org/wiki/Policy:Wikimedia_Foundation_API_Usage_Guidelines/en .
- Zero chamadas/tokens de modelo na pesquisa, teto fixo 0. Limite operacional por conta de 1–6 tentativas nas últimas 24 horas (padrão 2), reserva persistida antes de egress inclusive falha, cache local por tema e conta de 7 dias (24 h para vazio); uma consulta global por vez e pausa mínima de um minuto entre chamadas. HTTP 429/503: respeitar Retry-After ou pausa mínima de uma hora; nunca retentar em background. Sem custo de modelo na busca não significa que uso posterior de contexto em um turno de IA seja gratuito; o orçamento compacto anterior continua. Conta alterada, sessão indisponível ou consentimento revogado antes do egress impede chamada; após egress descarta resposta sem salvar conteúdo. Desligar/religar não zera orçamento nem recupera recibo desatualizado.
- Painel mostra fontes, data, trecho externo não confiável, heurísticas locais, cota, cache e botão explícito para escrever/revisar regra de até 420 caracteres. A origem web vai para a biblioteca pessoal como candidata, com URL canônica e data; não persiste o título/trecho externo na regra. Só revisão humana explícita promove; contexto inteligente separado deve estar ON. Repositório exclui essa origem das rotas legadas AI Studio/MCP, impede criar/confirmar por MCP; somente serviço Neural acessa. Pacote de transferência v1 omite regras web para não perder proveniência. Nenhum prompt automático, geração, GPU, Flow, download de mídia, migração ou dependência nova.
- Próximo: canário real com internet no ambiente suportado, confirmação do contrato de acesso e smoke visual Windows. Pesquisa autônoma, outros catálogos, avaliação qualitativa e sumarização LLM com autorização e orçamento real permanecem pendentes; os gates P0/N03C e de promoção permanecem fechados. Sem publicação.
- Validação direcionada final: **285 testes aprovados, 1 ignorado, 30 arquivos aprovados**, incluindo as nove provas do serviço Web, oito testes IPC, biblioteca/exportação, recuperação, Continuity, broker/admissão, staged, CostPolicy, AI Studio PoC e direção autoral. Rede/identidade/SDK externos simulados; checa GET fixo, reserva antes da chamada, cache, cota/429, sobrecarga, revogação, troca de conta, fonte, confirmação e ausência de leitura/revisão legada. Detector estático Impeccable: 0 antipadrões, quatro avisos de cores preexistentes em código não alterado; sem render/contraste visual. Suíte integral não reexecutada nesta etapa (falhas históricas registradas acima); APIs reais e smoke Windows pendentes.

## Diretor Cinematográfico Visual — branch isolada `feat/neural-cinematography-director` (21/12/2026)

- **Base:** branch `feat/neural-cinematography-director` sobre `codex/desenvolvimento-local` (`c76b48d`). Sem publicação oficial, sem migração de schema SQLite, 100% opt-in por conta autenticada e reaproveitando integralmente `ai_studio_memory_items`, `NeuralMemoryLibrary`, `NeuralRetrievalService`, `NeuralMemoryTransferService`, `LiveDirectorService` e `AtlasNeuralPage`.
- **Contratos & Biblioteca estruturada:** `src/shared/neural/cinematography.ts` define `NeuralCinematographyKnowledge` (schema v1) separando rigorosamente `observed` (enquadramento, posição/altura/ângulo, composição, profundidade de campo, expressões/ações, interação artista-plateia, iluminação/atmosfera, energia, tom emocional e instrumentos) de `inferred` (gatilhos musicais, faixa de energia, movimento sugerido, duração adaptativa, camada A/B, motor Atlas Flow × ComfyUI Áudio 2, gêneros e restrições de Neural Continuity). `NeuralMemoryLibrary.ts` armazena `origin: 'visual_reference_study'` no mesmo banco canônico (`ai_studio_memory_items`) mantendo revisão e edição integral.
- **Deduplicação perceptual & Índice local (0 tokens):** `NeuralVisualFingerprint.ts` calcula SHA-256 exato + dHash perceptual 64-bit local (FFmpeg 9×8 grayscale com fallback determinístico puro Node) e consulta cache por conta (`atlas_neural:v1:cinema:visual_cache:*`) evitando reanálise externa de fotos idênticas ou muito semelhantes (Hamming ≤ 8). `NeuralCinematographyIndex.ts` cria embeddings semânticos locais de 128 dimensões (n-gramas + sinônimos cinematográficos PT/EN + facetas) e índices invertidos por instrumento, enquadramento, gênero, energia, emoção, contexto musical e aplicação; `NeuralRetrievalService.ts` passa a incorporar `visual_reference_study` + similaridade semântica local no contexto do Editor IA.
- **Estudo incremental & Obsidian:** `NeuralCinematographyStudyService.ts` analisa cada foto nova 1 única vez com visão multimodal estruturada e reaproveita hits de cache com 0 tokens. `NeuralMemoryTransferService.ts` adiciona exportação/importação Markdown compatível com Vault Obsidian (YAML frontmatter + `[[wikilinks]]` + seções separadas Observado / Inferência / Continuidade).
- **Planejamento musical, variedade e continuidade:** `NeuralCinematographyPlanner.ts` analisa a estrutura musical localmente (intro, verso, pré-refrão, refrão, ponte, solo, riff, virada de bateria, pausa, crescimento, clímax, encerramento), respeita a ordem Camada A (LipSync) → Camada B (Atlas Flow emocional/plateia × ComfyUI Áudio 2 instrumental), aplica anti-repetição entre clipes do artista + alternância de escala + variação controlada determinística e adapta todas as técnicas às referências oficiais do show (Neural Continuity). Integrado diretamente em `LiveDirectorService.ts` (`generateLiveDirectorDirection` injeta resumo compacto `< 1800` chars).
- **Feedback em 5 níveis & telemetria real:** `NeuralFeedbackService.ts` separa `general_cinematography`, `user_preference`, `artist_identity`, `project_rule` e `one_off_correction` (correção pontual nunca altera pesos globais nem vira regra permanente; promoção a candidata exige recorrência consistente ≥ 3 sem contradição). `NeuralCinematographyMetrics.ts` persiste contagens reais (imagens analisadas, memórias criadas/reutilizadas, reanálises evitadas, chamadas externas, tokens efetivamente reportados pelo provedor, aprovação/rejeição e cobertura do índice) sem inventar métricas de economia.
- **IPC & Interface (*Luz ambiente*):** 7 canais estritos `IPC.neural.*` (`studyVisualReferences`, `saveCinematographyMemory`, `planMusicCinematography`, `recordDecisionFeedback`, `getCinematographyMetrics`, `exportObsidianMarkdown`, `importObsidianMarkdown`) em `neuralHandlers.ts` + `preload/index.ts` + `mocks/mockApi.ts`, painel `NeuralCinematographyPanel.tsx` em `AtlasNeuralPage.tsx` e exportação Obsidian em `NeuralMemoryTransferPanel.tsx`.



### Retomada local após N06.2

Os incrementos locais que sucedem `1ab58a4`, inclusive evidências de mídia/job/broker, recall literal, pesquisa web e o grafo 3D, permanecem na branch `codex/atlas-neural-core` preservados no bundle privado de continuação. Conferir a branch local e o bundle antes de retomar; não presumir que a branch remota ou main recebeu esses commits. Não publicar nem fazer merge.

### Entrega de validação no canal DEV

Daniel autorizou somente a pré-release Dev para visualizar o Neural no Windows. O pipeline existente foi direcionado à branch `codex/atlas-neural-core` e exige testes do Neural e atualizador, empacotamento isolado, manifesto/hash, smoke 3D com memórias sintéticas e smoke do aplicativo Dev. Não promove main/estável e não altera o manifesto oficial no Git. A confirmação de entrega depende dos resultados da execução CI e dos três artefatos Dev publicados.

## N06.3 — experiência visual Neural em tela inteira (somente canal Dev)

- Substitui N06.2: cérebro anatômico local com córtex, cerebelo e tronco, material escuro, filamentos jade/dourado, iluminação e rotação/zoom WebGL reais. Modelo de origem CC0 documentado em `src/renderer/components/neural/assets/README.md`. A estrutura decorativa não significa memória aprendida; nós e vínculos reais continuam provenientes do IPC autenticado existente. Não há chamadas externas, tokens ou GPU contratada para visualizar.
- Página principal sem formulários ou alternância de modo. Biblioteca, inspeção e controles avançados acessíveis sob demanda; imagem local de fallback se WebGL indisponível. Atualização local enquanto visível e renderização somente sob demanda. Aprendizado e Continuity locais em uma ação explícita por conta; não muda permissões de contexto, visão, pesquisa web ou hash de mídia.
- Daniel autorizou pré-releases exclusivamente no canal Dev. Não promover esta branch a main nem publicar no canal estável.
