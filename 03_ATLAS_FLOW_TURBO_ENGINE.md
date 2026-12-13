# ATLAS FLOW TURBO ENGINE

**Especificação 03 de 03 — geração de imagens e vídeos com máxima vazão segura**  
**Versão:** 1.0 | **Data:** 13/12/2026 | **Destino:** Qwen Code / Atlas AI Studio

## 1. Mandato e objetivo

Esta especificação encerra o conjunto de três documentos do programa de evolução do Atlas. A 01, ATLAS ZERO-COST ARCHITECTURE, impõe custo adicional zero; a 02, ATLAS AI DIRECTOR 2.0, define a edição conversacional e extensível. O Flow Turbo deve atender tanto a produção original quanto a geração de imagens, cenas e B-rolls solicitados pelo chat do editor.

Maximizar vazão, estabilidade e previsibilidade do Google Flow sem perder a identidade visual, qualidade de geração, aprovações, reconciliação ou benefícios da assinatura Google AI Ultra. Não trocar MCP por MCP sem comprovação de ganho. Não substituir o FlowPilot por APIs pagas. Não contornar limites ou mecanismos de segurança do provedor.

Trabalhe somente em leitura na base canônica `D:\Projetos\AtlasStudio-dev`, branch `codex/desenvolvimento-local`; confirme o estado, leia AGENTS.md e QWEN.md, preserve auditorias existentes. Não altere arquivos, configurações, código, dependências, branches, faturamento ou sessões; não faça commits, novos jobs, instalações ou chamadas de geração, mesmo se incluídas em franquia. Somente testes futuros autorizados poderão produzir benchmarks reais. Não grave relatórios no repositório sem autorização específica.

## 2. Arquitetura atual reportada — validar no código

| Camada | Evidência preliminar do Qwen |
|---|---|
| Transporte | `FlowPilotHttpProvider.ts`, sidecar HTTP local `http://127.0.0.1:47820`, `POST /jobs`, `GET /health`, download de arquivos; token restrito ao processo main. |
| Automação | Hook `selector-v6` versão reportada 6.8.0, Chromium dedicado, Playwright, uma aba por projeto; extensão `extensions/atlas-flow-lipsync`. |
| Governança | `FlowDispatchGovernor`, `flowSessionArbitrator`, `flowPilotIdleGate`, `flowPreflightCache`, `flowGenerationRequestLimit`, `submitGate`. |
| Persistência | Filas `flow_image`, `flow_video`, `comfy_lipsync`; reconciliação fail-closed de submissão incerta. |
| Alternativa | `McpFlowProvider.ts` e interface `FlowProvider`, a validar por contrato e uso efetivo. |
| Referências | Grafo `visualDependencyEngine.ts` e `selectFlowIngredientsWithHierarchy` em `flowIngredientHierarchy.ts`; integrar ao Director conforme especificação 02. |

Segundo o relatório anterior, `docs/FLOWPILOT_THROUGHPUT_OPTIMIZATION.md` de 05/12 descreve evolução histórica de aproximadamente 0,33 para 1,7 imagens/minuto (cerca de 5,15 vezes), p50 remoto de 29–31 s por imagem e preparação estimada de 10–20 s. Esses números são reportados, não benchmarks reproduzidos nesta especificação. Confirmar amostra, versão, modelo, qualidade, carga, período e condições; não somar tempos de etapas que possam se sobrepor nem projetar ganhos sem evidências.

## 3. Investigações obrigatórias

### 3.1 Caminho de uma geração

Mapear desde intenção/prompt e seleção de referências até enfileiramento, preparação, upload, seleção de ingredientes, foco/estado de aba, submissão, processamento remoto, acompanhamento, download, integridade, persistência e importação. Identificar exatamente onde cada trava é adquirida/liberada, o recurso protegido, abrangência por projeto/sessão/conta e os riscos de alterar sua duração. Identificar o que é tempo remoto incontrolável e o que é overhead local mensurável.

Investigar sleeps fixos, polling excessivo, serialização desnecessária, upload redundante, perda de cache, mudanças de foco dispensáveis, espera por downloads, bloqueio global, geração de variantes e recuperação. Verificar suporte real à geração em lote e concorrência pela interface oficial e pelos termos do serviço. Não confundir permissões do browser com autorização do Google Flow.

### 3.2 Transporte, automação e API

Comparar FlowPilot HTTP atual, Playwright, Playwright MCP, Chrome DevTools Protocol (CDP), Puppeteer e outras opções relevantes. Examinar desempenho, cobertura de operações, fragilidade, isolamento e manutenção. Transporte loopback já tem baixo overhead potencial; testar hipóteses antes de recomendar substituição.

Pesquisar documentação oficial atualizada sobre os modelos de imagem e vídeo disponíveis no Flow e APIs oficiais; verificar nomes/versões, referências aceitas, limites, modalidades, quota e faturamento. Os nomes Nano Banana 2.1, Nano Banana 3 e Gemini Omni 1.2 Flash foram mencionados anteriormente como candidatos e devem ser verificados, não assumidos como disponíveis. Não presumir que a API Gemini/Vertex esteja incluída no Google AI Ultra. API somente poderá ser candidata opcional quando elegibilidade a custo incremental zero estiver comprovada; caso contrário, excluir da arquitetura executável. Não usar endpoints privados, credenciais de sessão extraídas ou mecanismos não autorizados para contornar a interface.

### 3.3 Referências e preparação antecipada

Reutilizar a fonte de referências do projeto e o mecanismo de hierarquia existente. Deduplicar por SHA256 quando apropriado, mas incluir escopo de conta/projeto, versão, estado remoto e política de aprovação para impedir associação cruzada. Investigar cache de referências carregadas, validação de existência remota e invalidação após edição, exclusão ou troca de projeto. Seleção criativa continua dinâmica, orientada pelo pedido e pelo modelo disponível; nenhuma combinação fixa deve ser imposta para todos os jobs.

Avaliar preparar prompts e metadados localmente, verificar arquivos e referências e preparar as próximas solicitações enquanto outras gerações aguardam processamento remoto. Separar processamento local, operações que ocupam sessão de browser e operações remotas. Só paralelizar quando o recurso protegido não for compartilhado ou quando a capacidade for oficialmente suportada. Investigar download e QC concorrentes sem bloquear submissões independentes.

## 4. Arquitetura alvo para avaliar

Propor evolução incremental da infraestrutura atual, não um segundo orquestrador concorrente. Reutilizar filas, governadores, persistência e reconciliação existentes. Nome conceitual: Flow Turbo Orchestrator.

- Filas assíncronas duráveis, estados explícitos por job, prioridade/fairness entre produção e editor, backpressure e limite de concorrência por recurso e quota. Concorrência adaptativa apenas dentro da capacidade permitida; nunca abrir sessões adicionais para contornar restrições.
- Preparação independente e antecipada, cache validado, reutilização de referências, submissão protegida, acompanhamento por eventos quando suportado (ou polling com backoff) e downloads independentes. Evitar duplicação de trabalho ou chamadas repetitivas.
- Preservar arbitragem de sessão, preflight, limites, segregação por projeto, identidade e proveniência de ingredientes. A IA não pode bypassar o governador por uma chamada direta ao provedor.
- Estados de submissão incerta devem bloquear reenvio até reconciliação segura. Usar chaves idempotentes, correlation IDs e persistência antes dos efeitos externos. Se não houver prova de aceite/rejeição, exigir resolução segura; não prometer exactly-once onde o provedor não oferece esse contrato.
- Recuperação após queda do sidecar, browser, rede ou Atlas; downloads temporários com validação de integridade e promoção atômica; importação idempotente vinculada ao projeto/revisão corretos.
- Integrar política Zero-Cost antes de cada despacho, retry e fallback. Atingir quota implica pausar ou utilizar alternativa gratuita verificada. Nunca comprar créditos ou habilitar billing.
- Expor progresso real, motivo de espera, cancelamento e estados recuperáveis à produção e ao AI Director. Cancelar localmente não equivale necessariamente a cancelar geração já aceita remotamente; reportar a diferença.

## 5. Telemetria e plano de benchmark

Propor instrumentação por job e etapa, com relógio monotônico para duração, correlação e armazenamento sem segredos. Separar métricas de latência ponta a ponta e vazão de lotes. Medir sob condições comparáveis: modelo, qualidade/resolução, quantidade de referências, tipo de geração, versão do hook, tamanho da fila, cache frio/quente e concorrência autorizada.

| Métrica | Medição exigida |
|---|---|
| Tempo em fila | Da criação até início de preparação/despacho. |
| Preparação e upload | Separar validação, cache hit/miss, upload e configuração da UI. |
| Submissão | Da aquisição do recurso de sessão à confirmação de aceite. |
| Geração remota | Do aceite confirmado à disponibilidade do resultado, quando observável. |
| Download/importação/QC | Medir cada etapa separadamente. |
| Latência e vazão | p50, p95, p99 com tamanho da amostra; imagens/min e vídeos/hora, inclusive aquecimento e carga sustentada. |
| Confiabilidade | Sucesso, recuperação, timeout, submissão incerta, reenvio indevido, duplicação e arquivo perdido. |
| Eficiência | CPU, RAM, disco, tempo de browser, bytes de upload/download, cache hit rate. |
| Custo e quota | Custo incremental monetário por geração aprovada (meta R$ 0), franquia consumida e resultados rejeitados. |

Primeiro recuperar medições históricas e desenhar testes com mocks/replay. Não executar novas gerações durante a auditoria. Propor benchmark real apenas para futura autorização específica, sem custo adicional e com quota verificada. Não inventar percentis ou prometer fator de aceleração. Estabelecer metas após baseline comparável; distinguir ganhos locais de tempo remoto que não controlamos.

## 6. Critérios de aceitação futuros

| ID | Verificação |
|---|---|
| FT-01 | O mesmo motor atende produção e AI Director, preservando o caminho atual de LipSync e importação de mídia. |
| FT-02 | Referências corretas e aprovadas são transmitidas; cache não mistura projetos nem reutiliza versão invalidada. Limites de ingredientes são respeitados. |
| FT-03 | Preparação/download/QC independentes podem se sobrepor quando seguro; a exclusão mútua necessária permanece. Testes de concorrência comprovam o isolamento. |
| FT-04 | Queda depois da submissão, timeout, retry e reinício não produzem reenvio automático de job incerto. Reconciliação preserva rastreabilidade. |
| FT-05 | Arquivos truncados ou errados não entram na timeline; importação repetida é idempotente. |
| FT-06 | Fim de quota, indisponibilidade ou custo desconhecido são tratados sem cobrança adicional ou fallback pago. |
| FT-07 | Telemetria permite localizar overhead por etapa, comparar baseline e versão candidata e justificar ganho de vazão sem piora relevante de qualidade/confiabilidade. |
| FT-08 | Testes de falha, limites e regressão executáveis com mocks; credenciais permanecem no processo autorizado e não aparecem em logs. |

## 7. Consolidação obrigatória após os três documentos

Você recebeu agora as especificações 01, 02 e 03. Antes de propor implementação, consolide um único **ATLAS AI STUDIO — PLANO MESTRE DE EVOLUÇÃO**. Reúna as auditorias em curso e não repita investigações já comprovadas.

O relatório deve conter: resumo executivo; arquitetura atual com evidências de arquivo/símbolo/linha; inventário existente/parcial/ausente/não verificado; causas da repetição criativa e gargalos reais do Flow; arquitetura integrada com contexto visual compartilhado; catálogo de ferramentas e capacidades de provedores; governança de custo zero; segurança de extensões; análise de licenças; riscos, dependências e decisões em aberto; fases incrementais de implementação; testes, critérios ZC/AD/FT, telemetria e rollback por fase.

Priorizar fundações compartilhadas e proteção do projeto antes de autonomia ampla. Indicar quais componentes podem ser desenvolvidos independentemente e quais exigem dependências anteriores. Não criar uma arquitetura concorrente ao sistema atual. Não assumir que toda proposta é viável sem verificar as capacidades reais.

**Entregue a consolidação na conversa e pare no gate de aprovação. Não implemente, não instale, não faça commits e não execute gerações até autorização explícita do usuário.**
