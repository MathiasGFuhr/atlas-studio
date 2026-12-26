# IA multimodelo no Atlas: auditoria, oportunidades e proposta

26/12/2026 · branch `feat/ia-multimodelo` (base `7c4c8bc`) · **fase 0 concluída (seção 11); fase 1 testada com chave real da Groq, falta a Cloudflare (seção 12); fase 2 não começa antes de a fase 1 fechar; fases 2 a 6 são proposta**

## 1. Resumo

- O Atlas depende de três assistentes por assinatura: Claude, Codex e Antigravity. Várias tarefas pequenas só funcionam com **um** deles, quase sempre o Antigravity. Sem ele, param ou caem em texto local.
- Os modelos gratuitos servem para **tarefas auxiliares curtas e verificáveis**. Não sustentam a direção criativa nem o editor: os modelos fortes têm cota diária muito baixa (Gemini Flash: 20 pedidos por dia e por modelo no catálogo).
- **Recomendação: opção C (híbrida).** O FreeLLMAPI roda como serviço local, em versão fixa, e cuida da conexão, das cotas e do catálogo. O Atlas decide qual modelo faz cada função, com base em medições próprias, e registra tudo.
- **O maior risco é privacidade, não custo.** No Gemini gratuito, o Google pode usar o conteúdo para melhorar produtos, e revisores humanos podem lê-lo. Letra inédita, voz e rosto de artista não devem ir para lá.
- Os benefícios principais são menos consumo das assinaturas, menos dependência de um só assistente e funções novas, como busca por sentido. A economia em dinheiro tende a ser pequena, porque as assinaturas já estão pagas.

## 2. Onde o Atlas usa IA hoje

| Área | O que a IA faz | Quem executa | Arquivos |
|---|---|---|---|
| **Editor (protegido)** | Direção, edição por ferramentas, revisão | Claude, Codex, Antigravity | `editor/EditorAiDirectorService.ts`, `editorMcpSession.ts` |
| Clipe com IA: criação | Interpretação da música, conceito, Bíblia Visual, cobertura, storyboard | O assistente escolhido, sem troca silenciosa | `aiStudio/AiStudioStructuredAiRouter.ts` e os serviços de cada etapa |
| Clipe com IA: visão | Conferência de referências e cenas, leitura da folha do artista, traços do cantor, revisão de performance e B-roll | Roteador ou Antigravity direto | `ReferenceVisualQcService.ts`, `ArtistSheetVisionService.ts`, `singerIdentityTraits.ts`, `performanceMultimodalReview.ts`, `FlowBrollArtisticReview.ts` |
| Música | Cortes, estrutura, quem canta cada trecho | Antigravity (ouve o áudio), Codex | `AntigravityMusicCutPlanner.ts`, `CodexAudioCutAdvisor.ts`, `MusicIntelligenceOrchestrator.ts`, `previewVoiceService.ts` |
| Shorts | Entender o vídeo, escolher trechos, títulos e descrições | **Só Antigravity** | `VideoUnderstandingService.ts`, `ShortCandidateService.ts`, `ShortMetadataService.ts` |
| Chats | Chat IA, Preview, Neural, Live Director | Os três (Chat IA: Codex ou Antigravity) | `ChatService.ts`, `AtlasPreviewChatService.ts`, `NeuralChatService.ts`, `LiveDirectorService.ts` |
| Atlas Neural | Estudo de cinematografia | Os três | `NeuralCinematographyStudyService.ts` |
| Lançamento | Títulos, descrição, tags, pesquisa no YouTube | O primeiro conectado | `production/releaseAi.ts` |
| Títulos do calendário | Nota, pontos fortes e 3 alternativas | **Só Antigravity** | `AntigravityService.analyzeTitle` |
| Prompts rápidos | Auditoria de incoerências | **Só Antigravity** | `AntigravityService.analyzeQuickPrompt` |
| Local, sem IA na nuvem | Transcrição (faster-whisper) | Computador | `VoiceTranscriptionService.ts` |

A voz falada usa `edge-tts`, que é um serviço online.

**Achados**

1. **Três pontos de dependência única:** títulos, prompts rápidos e Shorts.
2. **A "busca semântica" do Neural não entende sentido.** `buildLocalSemanticEmbedding` transforma palavras e pedaços de palavras em números, com uma lista fixa de sinônimos. Só reconhece "avô na varanda" como "old man on a porch" se os termos estiverem na lista.
3. **A busca em bancos de mídia traduz por dicionário fixo** (`shared/creativeEngine/stockAndResearch.ts`), que troca apenas as expressões previstas. O que estiver fora dele segue em português para acervos descritos em grande parte em inglês.
4. **Não encontrei um registro único** de modelo, tokens, tempo e resultado por operação. Há leitura de tokens (`providerTokenUsage.ts`) e registros por área.
5. **Já existem bases a reaproveitar:** política de custo que nega o desconhecido (`shared/costPolicy`), chaves cifradas com `safeStorage` e um serviço local em versão fixa embutido no instalador (FlowPilot).

## 3. O que é o FreeLLMAPI

Projeto MIT que reúne provedores gratuitos em um endereço local compatível com a API da OpenAI. Analisei o código no commit `13acc91`.

| A favor | Contra |
|---|---|
| Catálogo assinado (Ed25519), atualizado duas vezes ao dia. A versão gratuita recebe os modelos com 30 dias de atraso | Muda depressa: quatro versões entre 23 e 25/12. Precisa de versão fixa |
| Controle de cota por modelo e chave, espera após erro 429 e saúde das chaves | O próprio autor o define como projeto para experimentação pessoal, não produção |
| Informa quem respondeu (`X-Routed-Via`) e as tentativas que falharam | A troca automática otimiza sucesso, velocidade e uma nota geral. **Não mede qualidade nas tarefas do Atlas** |
| Aceita fixar o modelo em cada pedido | Inclui dezenas de intermediários pouco conhecidos, alguns com registro de conteúdo |
| Chaves cifradas em SQLite | Traz banco, painel e login próprios, que duplicariam os do Atlas |

O catálogo gratuito de 26/12 tem 597 entradas e 58 plataformas com modelos. **Ele não substitui a fonte oficial.** Para o GPT-OSS 120B na Groq, o catálogo diz 1.000 pedidos por dia; a página da Groq que li mostrava 100, sem deixar claro de qual plano. O Atlas deve usar o limite devolvido pelo provedor.

### Provedores avaliados

| Provedor | Posição | Motivo |
|---|---|---|
| Cloudflare Workers AI | **Usar** | Declara não treinar com o conteúdo. 10 mil neurons por dia; ao passar disso, dá erro no plano gratuito |
| Groq | **Usar** | Não retém pedidos por padrão (até 30 dias para falha ou abuso, com opção de sair). Bom para respostas rápidas |
| Google Gemini | **Usar só com conteúdo público** | Boa visão e contexto longo, mas usa o conteúdo e permite revisão humana |
| Mistral | **Pendente** | Não consegui confirmar a regra de treinamento do plano gratuito. Tratar como conteúdo público |
| OpenRouter (`:free`) | **Reserva, conteúdo público** | 50 pedidos por dia; a privacidade depende de cada provedor |
| OVH anônimo | **Não usar em rotina** | Bloqueio longo após poucos pedidos (seção 4) |
| NVIDIA NIM | **Fora** | Segundo a revisão do FreeLLMAPI, só para avaliação |
| Cohere | **Fora** | Segundo a mesma revisão, os termos vedam uso pessoal, e a cota é pequena |
| Demais intermediários | **Desligados** | Sem termos verificados. Podem ser ligados um a um |

As permissões de uso comercial de Groq, Cloudflare, Mistral e OpenRouter ainda precisam ser confirmadas nos contratos completos, antes de ligar cada um. Regras fixas: uma conta por provedor, sem revezar contas e sem revender acesso.

## 4. Medições já feitas

Amostra pequena, com dados inventados, no nível anônimo da OVH. Mostra viabilidade; **não serve para escolher modelos**.

**Análise de título**, com prompt, schema e validador reais do Atlas, uma execução por modelo:

| Modelo | Passou no validador | Tempo |
|---|---|---|
| Mistral Small 3.2 24B | sim | 4,7 s |
| GPT-OSS 20B | sim | 12,2 s |
| GPT-OSS 120B | sim | 12,4 s |
| Llama 3.3 70B | sim | 13,0 s |
| DeepSeek V4.1 Flash | sim | 14,9 s |
| Qwen3.5 397B | sim | 37,3 s |
| Gemma 4 26B | sim | 39,0 s |
| Qwen3.8 27B | não testado | recusou o tamanho do prompt |

Os sete preservaram o nome da música. Porém, **quase todas as alternativas só mudaram a ordem das palavras**. Passar no validador não prova qualidade editorial; a comparação com o Antigravity é obrigatória.

**Busca por sentido**, com 10 consultas em português sobre 12 descrições em inglês: Qwen3-Embedding-8B e BGE-Gemma2 acertaram 10; BGE-M3 acertou 9.

**Não medido:** auditoria de prompt e classificação de versos (barradas pelo limite), visão, áudio, uso de ferramentas e contexto longo.

**Efeito colateral:** a OVH devolveu espera de 503.460 segundos, cerca de 5,8 dias, para pedidos anônimos deste endereço de internet. O Atlas não usa a OVH, então nada dele foi afetado. A lição entra no desenho: medir também gasta cota e precisa de limite próprio.

## 5. Mapa de oportunidades

| # | Oportunidade | Ganho | Dado enviado | Risco | Fase |
|---|---|---|---|---|---|
| 1 | Títulos do calendário com alternativa ao Antigravity | Alto | Público | Baixo | 3 |
| 2 | Auditoria de prompts rápidos | Alto | Interno | Baixo | 3 |
| 3 | Textos dos Shorts: título, descrição, hashtags, idioma | Alto | Letra | Baixo; validação contra a letra já existe | 3 |
| 4 | Busca em bancos de mídia: traduzir e ampliar consultas | Alto | Interno | Baixo | 3 |
| 5 | Busca por sentido em memórias, prompts e mídia | Alto, função nova | Interno | Médio; exige índice | 4 |
| 6 | Classificar e etiquetar em lote: ideias, prompts, músicas | Médio | Interno | Baixo | 4 |
| 7 | Resumir contexto longo antes dos chats | Médio; reduz tokens | Interno | Médio; pode perder detalhe | 4 |
| 8 | Explicar erros e registros em linguagem simples | Médio | Interno, sem segredos | Baixo | 4 |
| 9 | Segunda opinião visual em cenas e B-roll sem rosto | Alto | Imagem | Médio | 5 |
| 10 | Transcrição na nuvem quando o Whisper local for lento | Médio | Voz | Médio | 5 |
| 11 | Ferramentas de consulta para as IAs do editor: tradução, busca por sentido | Médio | Interno | Médio | 6, opcional |

**Continuam com Claude, Codex e Antigravity:** editor, conceito, Bíblia Visual, storyboard, direção ao vivo, escuta da música, ações com ferramentas e aprovação de referências de artista. Exigem raciocínio longo, ferramentas ou dados sigilosos.

**Descartado:** gerar imagem, vídeo ou voz com modelos gratuitos. O Atlas já tem Flow, ComfyUI e voz melhores para isso.

## 6. Três formas de integrar

**A. FreeLLMAPI decide tudo.** O Atlas pede `auto` e usa a resposta. É a mais rápida, mas a qualidade varia ao longo do dia, a escolha ignora as tarefas do Atlas e dados podem ir a qualquer provedor ligado.

**B. Conectores próprios.** O Atlas fala direto com 4 ou 5 provedores e aproveita só o catálogo. Tem menos peças e controle total, mas obriga a manter cotas, adaptações e correções que o FreeLLMAPI já resolve.

**C. Híbrida (recomendada).** O FreeLLMAPI faz o transporte; o Atlas decide. Todo pedido leva um modelo fixo, e só provedores aprovados ficam ligados. O custo é embutir e atualizar mais um serviço local. Como o Atlas fala com ele por uma interface única, dá para migrar para B sem refazer as funções.

## 7. Desenho proposto

```
Função do Atlas (ex.: "titulo.analisar")
        │  pedido + schema + classe do dado
        ▼
Central de Modelos ── política: privacidade, custo, cota
        │           └─ seletor: medições + histórico + escolha manual
        ├─► FreeLLMAPI local, versão fixa, só neste computador ─► provedores aprovados
        └─► Claude / Codex / Antigravity (serviços atuais, sem mudança)
        ▼
Validador da função ─► resultado + registro
```

**Seleção.** Cada função declara capacidades, tamanho, classe do dado e nota mínima.

1. Eliminar quem não atende: capacidade, contexto, privacidade, custo, cota ou saúde.
2. Eliminar quem não atingiu a nota mínima **naquela função**.
3. Ordenar os restantes por qualidade medida, confiabilidade recente, velocidade e folga de cota.
4. Se a resposta falhar no validador, tentar uma correção. Depois passar ao próximo aprovado e registrar a troca.
5. Sem modelo aprovado, usar o assistente atual. A função nunca fica pior do que hoje.

A escolha manual sempre vence, mas não contorna privacidade nem custo.

**Reavaliação.** Modelo novo entra como candidato e não recebe trabalho real até ser medido. Queda de aprovação no uso real suspende o modelo e pede nova medição. A troca do titular exige vantagem clara, para não oscilar.

**Medições.** Cada função terá de 15 a 30 casos fixos, com critérios automáticos e comparação cega com o assistente atual nas tarefas criativas. Cada rodada tem limite de cota, para no primeiro bloqueio longo e continua depois.

**Privacidade**

| Classe | Exemplos | Pode ir para |
|---|---|---|
| Pública | Título publicado, letra lançada, descrição | Qualquer provedor aprovado |
| Interna | Prompt, ideia, nota de projeto | Só quem não treina com o conteúdo |
| Sigilosa | Letra inédita, voz, rosto de artista | Só os assistentes atuais; liberação explícita por função |

Na dúvida, o dado sobe de classe.

**Custo.** Chamadas gratuitas entram como `free_metered` na política existente. Preço desconhecido é negado. No OpenRouter, só modelos `:free`. Recomendo contas sem cartão cadastrado, a proteção mais forte. Não há compra nem ativação de plano pelo Atlas.

**Credenciais.** Você cria as contas e cola as chaves no Atlas. A chave-mestra do serviço fica no `safeStorage`. A tela mostra só o final de cada chave, e registros e backups não a incluem.

**Editor.** Nenhum arquivo do editor muda nas fases 1 a 5. A fase 6 só acrescenta ferramentas de consulta, desligadas por padrão, e depende de nova aprovação sua. Os testes do editor rodam em todas as fases.

## 8. Tela "Central de Modelos"

Em Configurações → IA, junto dos três assistentes, seguindo o `DESIGN.md`. São quatro áreas:

- **Provedores:** conexão, chave, privacidade e cota restante.
- **Modelos:** capacidades, contexto, origem da informação (catálogo ou medida pelo Atlas) e estado.
- **Funções:** titular, reservas, nota medida, escolha automática ou manual.
- **Uso:** histórico, tokens, tempo, trocas, falhas e custo.

Valor não informado pelo provedor aparece como "não informado", nunca como zero.

## 9. Etapas e critérios de conclusão

| Fase | Entrega | Só termina quando |
|---|---|---|
| 0 | Prova descartável do serviço dentro do Electron | Inicia, responde e encerra sem deixar processo; tamanho no instalador medido |
| 1 (Groq testada; falta a Cloudflare) | Central, chaves, política, registro e tela básica | Chave real testada; provedor não aprovado e custo desconhecido bloqueados em teste |
| 2 | Medições com casos do Atlas | Resultados repetíveis e comparados com o assistente atual |
| 3 | Funções 1 a 4 | Cada função empata ou supera o critério e funciona sem o Antigravity |
| 4 | Funções 5 a 8 | Busca por sentido supera a atual em consultas reais |
| 5 | Visão e transcrição | Medidas em material liberado por você |
| 6 | Consultas para o editor, opcional | Nova aprovação e testes do editor sem regressão |

Cada fase passa por `typecheck`, testes, build e smoke do `AGENTS.md`.

## 10. O que depende de você

1. Escolher a opção A, B ou C.
2. Na fase 1, criar as contas gratuitas. Começaria por **Cloudflare e Groq**; o Gemini depois, só para conteúdo público.
3. Na fase 2, liberar músicas já lançadas para os casos de teste.

## 11. Resultado da prova (fase 0)

26/12/2026. Rodou em pasta temporária, com o Electron 45.7.0 do Atlas (Node 24.23), o FreeLLMAPI `13acc91` e dois provedores falsos locais. **Nenhum código do Atlas mudou e nenhuma função foi integrada.**

| Verificação | Resultado |
|---|---|
| Inicia dentro do Electron do Atlas | Sim: 0,6 s na primeira vez, 0,4 s ao reabrir |
| Módulo nativo | Dispensável: usa o SQLite do próprio Node. O envio de imagem pequena funcionou sem o `sharp` |
| Tamanho | 3,5 MB; cerca de 1 MB comprimido |
| Memória | 102 MB após os testes |
| Catálogo assinado | Aplicado |
| Acesso sem chave ou sem sessão | Recusado |
| Modelo do catálogo sem provedor cadastrado | Recusado, sem saída para a rede |
| Chaves | Não aparecem em claro no banco nem no log. Com a chave-mestra errada, o serviço não responde |
| Encerramento | Limpo em 0,1 s. Sem processo restante mesmo com o processo pai morto à força |

**Regras que a prova tornou obrigatórias**

1. **Fixar o modelo não fixa o provedor.** Com o mesmo modelo em dois provedores, a falha do primeiro mandou o pedido ao segundo. O endereço completo (`custom:modelo#provedor`) impediu isso. Sem ele, a regra de privacidade falha.
2. **A configuração de fábrica liga provedores sozinha.** Depois do catálogo, ligou nove: aihorde, aisense, classifierdev, halx, keenable, kilo, ovh, parallel e tanod. O Atlas precisa desativar isso antes da primeira sincronização.
3. **O Atlas precisa de um iniciador próprio.** O padrão do projeto também liga verificações periódicas. O da prova só acessa a rede quando recebe um pedido ou uma ordem de sincronizar.

**Complemento, com a rede bloqueada:** para os provedores do catálogo, `groq:modelo` tentou só a Groq; `groq/modelo` tentou também a Cloudflare. O Atlas deve usar sempre `provedor:modelo`.

**Ainda não provado:** resposta de provedor real (exige chave), funcionamento dentro do instalador e uso por horas seguidas.

## 12. Estado da fase 1 em 26/12/2026

**Groq testada com chave real; falta a Cloudflare.** A fase 2 só começa quando a fase 1 fechar.

**Comprovado com a Groq, em 26/12/2026 às 12:47:** um pedido, atendido por `groq/openai/gpt-oss-20b` em 452 ms, com 77 tokens de entrada e 47 de saída. O catálogo oficial foi baixado. A chave da Groq e a chave-mestra não apareceram em texto aberto (UTF-8, UTF-16 e base64) nos 86 arquivos lidos do perfil; três arquivos `LOCK` do Chromium estavam em uso e não foram lidos.

**Comprovado com provedores simulados:** rota única por provedor, bloqueios, causa real das falhas, nada de pedido, resposta ou chave no banco do serviço, remoção completa da chave e recuperação de banco danificado. O aplicativo montado inicia e encerra o serviço, e o Atlas abre sem erros. Suíte: 3.823 aprovados e 2 falhas fora desta mudança (`ComfyModelSyncService.test.ts`, atalho não permitido no Windows; `imagesFirstVideosSecond.acceptance.test.ts`, limite de 85 s, com tempos iguais aos da base `7c4c8bc` em 4 pares).

**Não comprovado:**
- Resposta real da Cloudflare, e se o `gpt-oss-20b` está no plano gratuito da Cloudflare.
- Teste com o recurso desligado usando chave real (o bloqueio passou nos testes automáticos).
- Instalador: só a pasta do aplicativo foi montada.

**Para concluir:** abrir o Atlas num perfil separado, salvar o token da Cloudflare de uma conta sem cartão, testar (`ok` no registro, com o provedor certo), testar desligado ("bloqueado, desligado") e repetir a busca das chaves no perfil sem exibi-las. Reler o contrato da Cloudflare, que muda em 15/01/2027.

**Pendências menores:** fechar o Atlas durante um teste deixa o envio fora do registro e do limite do dia; serviço travado só é trocado ao desligar ou após 10 min parado, e cada teste espera 25 s; preparar o pacote depende de baixar o catálogo usado só nos testes.

## Fontes

- [FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi), commit `13acc91`, incluindo a revisão de termos feita pelo projeto em maio de 2026; catálogo `2026.12.25.bd7cdd`.
- Páginas oficiais lidas em 26/12/2026: [termos do Gemini](https://aistudio.google.com/docs/terms), [dados na Groq](https://console.groq.com/docs/your-data), [limites da Groq](https://console.groq.com/docs/rate-limits), [preços](https://developers.cloudflare.com/workers-ai/platform/pricing/) e [dados](https://developers.cloudflare.com/workers-ai/platform/data-usage/) do Workers AI, [limites do OpenRouter](https://openrouter.ai/docs/api-reference/limits), [termos da Mistral](https://legal.mistral.ai/terms).
