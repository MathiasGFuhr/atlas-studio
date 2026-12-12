# Rastreabilidade da direção audiovisual no editor

## Diagnóstico na base 2932583

O fluxo parte de `AiDirectorLibraryPanel`, passa por IPC e pelo `AgenticEditorSessionSupervisor`. O supervisor persiste o turno e reabre sessões pausadas. O `EditorAiDirectorService` delega direção ao provedor selecionado e usa o broker MCP como escritor central da timeline. O `OpenCreativeEngineOrchestrator` reúne análises, referências e ferramentas e transforma a resposta em decisões de edição.

| Área | Infraestrutura existente | Lacuna encontrada |
| --- | --- | --- |
| Briefing | Claude CLI, Codex e Antigravity recebem o prompt por stdin. Claude HTTP usa o corpo da requisição. | Havia remoção de espaços externos, ausência de rastreabilidade por requisito e um encerramento fixo imposto pelo prompt do sistema. |
| Pesquisa | Pesquisa textual na Wikipédia. Pexels, Pixabay, Wikimedia Commons e acervo próprio para descoberta e importação de stock. | O agente do editor recebia princípios derivados, com acesso limitado às fontes consultadas e sem uma ferramenta para conduzir consultas próprias. |
| Criação | Creative Code Lab, FFmpeg, Chromium, Blender e outras capacidades descobertas pelo MCP. | A autonomia depende da disponibilidade real de cada adaptador. |
| Flow | Expansão por reserva editorial, FlowPilot, fila, recuperação, orçamento e reconciliação. | O encerramento do turno podia parecer conclusão da produção com cenas ainda pendentes. |
| Montagem | Escrita serializada, patches por revisão, checkpoints, trava do master e das performances. | As etapas anteriores eram marcadas como concluídas pela posição da etapa atual. A avaliação agêntica podia aceitar extração de um frame de origem ou geração de prévia como revisão final. |
| Memória | Assinaturas de timeline por artista, diagnóstico de repetição, Bíblia Visual e especialistas de produção. | Uma assinatura armazenada é insumo para comparação. Sozinha, ela não comprova originalidade perceptual. |
| Provedores | Claude CLI, Codex CLI e Antigravity CLI usam a política MCP do editor. | Claude HTTP mantém o contrato de prompt e não tem uma sessão MCP anexada a este fluxo. |

## Alterações

- O briefing original segue integralmente no prompt e no snapshot. O ledger começa com as linhas substantivas pendentes. A resposta estruturada pode vincular interpretação, ferramentas, dependências, estado, resultado e limitação. O broker emite recibos identificados por chamada. Uma conclusão editorial declarada pelo provedor só passa de validação quando as ferramentas declaradas têm recibos de sucesso vinculados.
- A entrada **Requisitos do briefing** permite conferir o texto de origem e as evidências. O andamento conserva etapas sem evidência como pendentes. A conclusão do turno indica pendências de validação ou espera pelo Flow.
- `search_cinematographic_references` usa a API de pesquisa MediaWiki, com idioma explícito, limite de resultados, timeout e conteúdo sanitizado. Aceita português, inglês, espanhol, francês, italiano e alemão. O resultado é evidência textual. A análise visual continua a exigir quadros reais. As referências da pesquisa inicial também chegam ao contexto comum. [API de pesquisa MediaWiki](https://www.mediawiki.org/wiki/API:Search)
- A revisão agêntica verifica o hash da prévia e o número da revisão renderizada. A chamada de inspeção precisa devolver evidência visual da mesma prévia. A pontuação técnica não substitui avaliação artística ou cobertura do clipe completo.

## Verificação em perfil isolado

- TypeScript, compilação de renderer e Electron e compilação do MCP passaram. As sete suítes focadas passaram 43 testes, com renderização de prévia por FFmpeg, inspeção visual pelo broker, preservação do master e do LipSync e rollback transacional.
- Uma consulta externa pelo binário MCP retornou fontes textuais da Wikipédia. A importação real no editor registrou autoria, atribuição exigida, licença CC BY 4.0 e SHA-256 no ledger. [Arquivo de teste por Jakub Hałun](https://commons.wikimedia.org/wiki/File:Sk%C3%B3gafoss_Waterfall,_Iceland,_20240720_1319_2978.jpg)
- As duas demonstrações procedurais selecionadas renderizaram uma abertura em HyperFrames e uma transição em WebM VP9 com alfa. Os frames foram inspecionados, e o teste confirmou importação das composições na timeline editável. A cópia de teste recebeu um caminho de saída isolado, pois o arquivo original aponta para uma pasta fixa fora do workspace.

## Homologação em produção

Os quatro testes de produção do briefing exigem projetos isolados com acervos identificados, credenciais ativas para os provedores externos e autorização para eventuais gastos. A regressão local verifica os contratos e as proteções. A homologação dos quatro formatos e a equivalência operacional entre as três CLIs exigem provas novas de produção.
