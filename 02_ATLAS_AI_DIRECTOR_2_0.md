# ATLAS AI DIRECTOR 2.0
## Conversational & Extensible Cinematic Editing Engine

**Especificação 02 de 03 — direção conversacional, agêntica e expansível**  
**Versão:** 1.0 | **Data:** 13/12/2026 | **Destino:** Qwen Code / Atlas AI Studio

## 1. Mandato

Esta especificação complementa a 01 (ATLAS ZERO-COST ARCHITECTURE) e a 03 (ATLAS FLOW TURBO ENGINE). Trate as três como um único programa. A política de custo adicional zero prevalece sobre qualquer conveniência criativa. Continue os especialistas já iniciados, sem duplicação. Nesta etapa, somente auditoria em leitura e planejamento. Não altere código, arquivos do repositório, configurações ou dependências; não faça commits ou gerações reais. Aguarde autorização explícita para implementar. Preserve checkpoints existentes e só grave novos relatórios se autorizado.

Valide a base canônica `D:\Projetos\AtlasStudio-dev`, branch `codex/desenvolvimento-local`. Leia AGENTS.md e QWEN.md. Não desenvolva na beta nem em worktree isolado por engano. Não reverta ou sobrescreva trabalho de terceiros.

## 2. Experiência final desejada

O usuário termina a produção das cenas de LipSync. Elas chegam automaticamente ao editor, fluxo que o usuário informa já funcionar. Ele abre o videoclipe, seleciona sua IA preferida (Claude, Codex, Antigravity, Qwen/Ollama ou outro provedor compatível e elegível) e conversa naturalmente.

Exemplo: “Quero uma introdução cinematográfica de tirar o fôlego. Nada de fontes e animações que você sempre usa. Pesquise novas referências, crie uma tipografia sofisticada, invente uma animação exclusiva e gere novos B-rolls, se necessário.”

O Director deve consultar a música, letra, timeline, referências e materiais já existentes; escolher por conta própria como realizar o pedido; pesquisar recursos quando útil; criar composições originais; gerar mídia quando necessário e autorizado; editar; apresentar uma revisão verificável; continuar a conversa e modificar apenas o que o usuário solicitar. Não exigir que o usuário descreva tecnicamente cada ação. Uma pergunta ou opinião não deve disparar alterações.

**Princípio central: o Atlas fornece ferramentas. A IA decide como utilizá-las.** Não impor uma sequência obrigatória de edição, conjunto fixo de fontes, animações, efeitos, transições, número de planos ou combinações de referências. Templates são opcionais; não constituem a fronteira da criatividade. O processo pode executar somente uma ação ou várias iterações, conforme a intenção e o contexto.

## 3. Evidências preliminares a validar

A auditoria do Qwen reportou os seguintes achados. São pontos de partida, não conclusões independentes já verificadas por este documento:

- `EditorAiDirectorService.ts` associa editor e produção via `project.aiStudioRunId`, `editorProjectId` e `musicProjectId`, mas aparentemente só utiliza hints de cena e contexto musical.
- `visualDependencyEngine.ts` mantém `VisualDependencyGraphState`, identidades, travas, versões, aprovação humana/QC e SHA256. Persistência em `ai_studio_reference_graphs.graph_json`; migração reportada em `migrations.ts:2090`.
- `flowIngredientHierarchy.ts` contém `selectFlowIngredientsWithHierarchy`, consumido por `FlowSceneAndBrollService`, `FlowReferenceGenerationService` e `ReferenceVisualQcService`. Foram reportados limites de 10 ingredientes por padrão e 3 para Veo 3; verificar capacidades reais por modelo e modo.
- Não foi localizado `ProjectReferenceResolver` pelo grep preliminar. Verificar por comportamento e fluxo de dados, não apenas por nome de classe.
- Especialistas já estão investigando schema/mídia, envio FlowPilot, armazenamento, manifests, IPC e frames. Reutilizar suas descobertas.

## 4. Auditoria da repetição criativa e cobertura de ferramentas

Identifique por evidência de código por que a IA produz introduções, fontes e animações repetitivas. Examine prompts de sistema, presets, heurísticas, catálogos, classificadores de intenção, planners, seletores de efeitos, validação de comandos, funções de fallback e possíveis pipelines determinísticos. Diferencie limitações do modelo de restrições impostas pelo Atlas.

Inventarie todas as ferramentas manuais do editor e compare com o que cada provedor consegue realmente invocar. Inclua timeline (inserir, remover, dividir, mover, trim, ripple), trilhas, camadas, máscaras, textos, fontes, estilos, keyframes, curvas de animação, transições, efeitos, composição, correção de cor, áudio, legendas, preview, exportação, undo/redo, revisões, geração e importação de mídia. Identifique operação inexistente, parcial, disponível ou simulada. Demonstre o caminho até a alteração real da timeline, não apenas o texto de uma resposta.

## 5. Arquitetura proposta para avaliar

Não criar serviços paralelos automaticamente. Mapear componentes equivalentes existentes e propor a menor arquitetura que cumpra os requisitos. Os nomes abaixo são conceituais.

### 5.1 Conversational Engine

Chat persistente por projeto com histórico, decisões aprovadas/rejeitadas, preferências, revisões, estado das operações e contexto resumido. Permitir troca de provedor sem perder o estado compartilhado. Disponibilizar contexto sob demanda por ferramentas; evitar reenviar todos os vídeos e arquivos em cada turno. Planejamento dinâmico, chamadas de ferramentas, observações e replanning; não impor cadeia fixa de agentes ou passos. Distinguir consulta, proposta, execução e revisão. Expor atividade real, não progresso fictício.

Verificar capacidades concretas de cada provedor: tool calling, streaming, autenticação, visão, áudio, tamanho efetivo de contexto e disponibilidade de quota. Normalizar contratos; quando houver incompatibilidade, usar recursos auxiliares elegíveis ou informar a limitação. Não confundir CLI de desenvolvimento ou assinatura de aplicativo com API automaticamente disponível ao editor.

### 5.2 Visual Context Engine / ProjectReferenceResolver

Ao abrir um projeto no editor, resolver automaticamente o vínculo com a produção e recuperar as cinco referências centrais: cenário, cantor/CharacterSheet, banda/BandSheet, microfone e composição principal com todos juntos (Master Reference). Priorizar o grafo existente, IDs, manifestos e metadados; usar descoberta na pasta do projeto como fallback controlado, nunca um scan irrestrito do disco ou associação pelo nome sozinho.

Expor IDs estáveis, tipo, versão, aprovação, integridade SHA256, miniatura e disponibilidade dos arquivos. Reutilizar os originais sem duplicação desnecessária. Respeitar travas, versões aprovadas, atualização/revalidação do cache e identidade permanente. Caso falte uma referência ou o vínculo esteja ambíguo, sinalizar isso; não escolher imagem de outro projeto. Validar caminhos reais, symlinks/junctions e escopo de acesso no processo confiável. Não enviar caminho local como se fosse imagem anexada ao gerador.

Permitir seleção automática pela intenção, seleção manual, referência bloqueada pelo usuário e frames complementares da timeline. A composição principal preserva relação espacial e estética; referências individuais preservam detalhes. Não exigir as cinco imagens em toda geração. Reutilizar `selectFlowIngredientsWithHierarchy` e os serviços existentes, com validação do limite e do modo de geração. Enviar os arquivos reais ou identificadores remotos comprovadamente válidos ao FlowPilot. Registrar quais versões/imagens foram usadas no job e importar o resultado de volta ao mesmo projeto.

### 5.3 Editing Engine

Catálogo compartilhado de ferramentas operacionais, com schemas tipados, parâmetros documentados, precondições, limites de escopo, resposta estruturada e evidência de execução. A IA compõe operações livremente dentro dos contratos. Validar comandos no backend; não permitir alteração arbitrária de banco de dados ou arquivos por linguagem natural. Trabalhar com revisões/patches transacionais, controle de versão da timeline, concorrência, rollback, idempotência e detecção de alterações manuais concorrentes. Renderizar usando a infraestrutura existente sempre que possível.

Proteger o áudio master, a sincronia de LipSync, materiais originais e trechos aprovados/travados. Verificar offsets, duração, alinhamento temporal e limites de clipes. Não substituir uma revisão aprovada sem autorização. Alterações dentro de um intervalo solicitado não devem afetar o restante, salvo autorização explícita para mudanças globais.

### 5.4 Creative Extension Engine

A IA deve poder criar um recurso que ainda não existe no editor: fonte importada, animação tipográfica exclusiva, transição, máscara, partículas, shader, composição multicamada ou título 3D. Pesquisar referências, documentação e recursos externos gratuitos quando útil, com licenças comerciais verificadas. Evitar cópia literal de identidade visual ou material protegido sem direito de uso.

Investigar FFmpeg, SVG, Canvas, CSS, Web Animations API, WebGL, React, Blender e bibliotecas livres. Avaliar Remotion somente se licença e custo forem compatíveis. Comparar execução local, render externo isolado e composição nativa; medir desempenho no hardware-alvo. Propor uma representação extensível (por exemplo, grafo/DSL declarativa de animação com curvas e parâmetros), evitando depender de código arbitrário para toda tarefa. Código novo, quando necessário, deverá rodar em worker/processo isolado com permissões mínimas, acesso de rede negado por padrão, limite de CPU/RAM/tempo, diretório de trabalho restrito, validação de saída e cancelamento.

Separar criação de recurso no projeto, publicação em biblioteca global e instalação de dependências/programas. Instalações e alterações globais exigem aprovação; código do núcleo do Atlas só é modificado em processo de desenvolvimento separado. Propor manifestos de extensão com versão, licença, origem, hash, permissões e compatibilidade; validação, teste, desativação, remoção e rollback. Proibir instalação automática de código desconhecido, shell livre ou acesso a tokens, cookies e processo main do Electron. Recursos aprovados podem ser reutilizados manualmente ou por outras IAs sem se tornarem receitas obrigatórias.

### 5.5 Audiovisual Review Engine

Permitir que o Director verifique previews realmente gerados: frames amostrados com timestamps, análise temporal/movimento quando disponível, áudio, estrutura musical, legendas, continuidade, enquadramento, repetição, naturalidade, sincronização, legibilidade e integridade do master. Distinguir análise objetiva por métricas da avaliação estética por modelo multimodal. Se o provedor não tiver capacidade visual, utilizar uma ferramenta auxiliar elegível ou informar a limitação; extração de frames não é prova de compreensão visual, e amostras estáticas não provam lipsync em movimento.

A IA deve poder corrigir resultados dentro do escopo autorizado e repetir a revisão até atingir critérios ou limite de iterações/recursos. Sem loops infinitos. Mostrar preview, diff de operações, limitações e resultado da validação; nunca declarar qualidade verificada sem evidência.

## 6. Interface e autonomia

Propor painel conversacional integrado ao editor existente, seletor de provedor, histórico persistente, anexos e cinco referências herdadas com miniaturas e estado de aprovação, seleção automática/manual, timeline/intervalo selecionado, atividade de ferramentas em tempo real, preview e revisões. Mostrar pedidos de autorização, quota e falhas recuperáveis.

Avaliar três níveis de autonomia: consultor (somente leitura), assistido (alterações autorizadas, revisões e aprovações relevantes) e autônomo (operações permitidas dentro do escopo, com limites e reversão). A autonomia não amplia privilégios nem autoriza gastos. Uma solicitação de geração deve verificar a política zero e a autorização de consumo da franquia. Não exigir confirmação para cada ajuste local reversível se já estiver autorizado.

## 7. Casos de aceitação futuros

| ID | Cenário e resultado exigido |
|---|---|
| AD-01 | Abrir projeto produzido no Atlas recupera as cinco referências corretas automaticamente, sem upload manual ao editor. Projeto sem referência é sinalizado; referências de outro projeto são recusadas. |
| AD-02 | Pedir opinião não modifica a timeline. Solicitar edição no intervalo de 0–15 s não altera o restante sem autorização. |
| AD-03 | Três briefings de abertura distintos geram estratégias, tipografias, curvas e composições justificadamente diferentes; um teste comprova criação de recurso não existente no catálogo. Não medir criatividade apenas por aleatoriedade ou troca de preset. |
| AD-04 | “Retire o texto e mantenha o resto” altera somente o objeto solicitado. Undo restaura revisão; concorrência com edição manual não sobrescreve mudanças. |
| AD-05 | B-roll do cenário sem cantor seleciona referências pertinentes e o job contém as imagens reais; referências/limites errados são rejeitados. Mocks comprovam envio e importação, sem geração paga. |
| AD-06 | Fechar/reabrir e trocar de provedor preserva contexto, decisões e estado do projeto. Capacidade ausente é sinalizada, sem fingir análise visual. |
| AD-07 | A IA renderiza preview real, detecta falha verificável, corrige e apresenta evidência. Master, sincronização e originais permanecem intactos. |
| AD-08 | Criar recurso original em sandbox, salvar no projeto e reutilizar após aprovação; extensão sem permissão/licença ou que tente acessar arquivo externo é bloqueada. |
| AD-09 | Nenhum caminho permite gasto adicional ou geração duplicada. Testes de regressão preservam importação automática de LipSync e edição manual. |

## 8. Entregáveis da auditoria

Fornecer inventário de arquivos/símbolos/linhas, mapa de arquitetura atual, causas da repetição, matriz ferramenta manual × ferramenta IA × provedor, lacunas de contexto visual, análise de segurança/licenciamento, proposta de arquitetura integrada, contratos principais, dependências, migrações estritamente necessárias, fases pequenas com rollback, testes e critérios objetivos. Classificar cada item como existente, parcial, ausente ou não verificado. Não inventar resultados nem tratar proposta como funcionalidade pronta.

Após receber a especificação 03, consolidar um único plano mestre, articulando Zero-Cost, AI Director e Flow Turbo. Não iniciar implementação até aprovação explícita.
