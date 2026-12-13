# ATLAS ZERO-COST ARCHITECTURE

**Especificação 01 de 03 — política transversal de custo adicional zero**  
**Versão:** 1.0 | **Data:** 13/12/2026 | **Destino:** Qwen Code / Atlas AI Studio

## 1. Mandato e ordem de trabalho

Este documento é o primeiro de três documentos complementares do mesmo programa de evolução do Atlas:

1. ATLAS ZERO-COST ARCHITECTURE (este documento).
2. ATLAS AI DIRECTOR 2.0 — Conversational & Extensible Cinematic Editing Engine.
3. ATLAS FLOW TURBO ENGINE.

Receba os três documentos antes de consolidar o plano mestre. Continue as auditorias já iniciadas, preserve os checkpoints e reutilize as descobertas dos especialistas. Não duplique trabalho. Este conjunto autoriza somente auditoria em leitura, pesquisa documental e planejamento; não autoriza implementação, alteração de arquivos do repositório, commits, instalações, mudanças de configuração ou consumo de créditos. Apresente os resultados na conversa; somente grave relatórios/checkpoints novos se houver autorização específica para isso. Preserve os existentes.

Trabalhe na base canônica `D:\Projetos\AtlasStudio-dev`, branch `codex/desenvolvimento-local`, conforme a última confirmação do usuário. Valide raiz, branch e status antes de começar. O último commit informado foi `8ba5586`; trate-o como referência histórica, não como exigência de checkout. Leia AGENTS.md e QWEN.md; não use o caminho C: desatualizado nem a base beta como ambiente de desenvolvimento. Não interfira em agentes ou alterações de terceiros.

## 2. Objetivo financeiro inegociável

Toda criação e edição nova deve ter **custo incremental autorizado de R$ 0,00**. Não comprar créditos, contratar serviços, pagar por tokens, habilitar overages ou recorrer a APIs cobradas por uso. Utilizar recursos gratuitos, open source com licença compatível, execução local e franquias já incluídas em assinaturas existentes, respeitando seus limites e termos.

Custo adicional zero não significa capacidade ilimitada, ausência de custo de energia ou que assinaturas existentes sejam gratuitas. Consumo de franquia deve ser rastreado separadamente de despesa monetária. Em caso de informação de preço, franquia ou faturamento desconhecida, a operação deve permanecer bloqueada até que sua elegibilidade seja verificada. Não realizar geração real durante a auditoria, ainda que incluída em uma assinatura.

## 3. Recursos e restrições

| Área | Diretriz |
|---|---|
| Google Flow | Manter o FlowPilot como caminho principal, dentro da assinatura Google AI Ultra e da franquia comprovadamente disponível. Não migrar automaticamente para Gemini API ou Vertex AI pagos. |
| IA conversacional | Reutilizar os provedores disponíveis quando o uso estiver incluído. Qwen via Ollama/Colab é candidato, sujeito à disponibilidade da GPU, à franquia e aos termos do Colab. Não pressupor que a API de Claude, OpenAI ou Google esteja incluída na assinatura de seus aplicativos. |
| LipSync e ComfyUI | Preservar o fluxo atual. RunPod possui custo próprio: não acionar jobs pagos, iniciar pods ou manter execução onerosa no novo Director sob a política zero. Investigar alternativas já disponíveis e sem cobrança adicional. Não alterar o fluxo de produção existente nesta auditoria. |
| Pesquisa | Preferir documentação oficial, fontes públicas e ferramentas com franquias gratuitas verificadas, como a integração Firecrawl existente quando elegível. |
| Recursos criativos | Fontes livres, SVG, Canvas, CSS, Web Animations API, React, WebGL, shaders, FFmpeg, Blender e outras bibliotecas gratuitas compatíveis. Remotion é apenas candidato, condicionado à análise de licença e custo para o uso pretendido. |
| Infraestrutura | Evitar novas assinaturas, licenças comerciais pagas, serviços de armazenamento cobrados ou dependências que exijam billing. |

## 4. Política central de custos proposta

Audite os controles de gastos existentes antes de propor componentes. Reutilize o mecanismo central, se houver; caso contrário, proponha uma camada de autorização compartilhada por produção, editor, extensões e provedores externos.

Requisitos:

- Classificar cada operação como local sem cobrança de serviço, incluída em franquia verificada, gratuita com limite, paga ou indeterminada.
- Avaliar custo incremental, quota e autorização antes de qualquer chamada externa, instalação ou execução com impacto financeiro. Aplicar a decisão no backend confiável, não somente na interface ou no prompt da IA.
- Bloquear operações pagas e indeterminadas, compras de créditos, ativação de billing, overages e fallback para outro serviço que possa cobrar. A escolha de uma IA no seletor não equivale à autorização financeira.
- Registrar provedor, modelo, operação, quota prevista/consumida quando disponível, decisão, motivo do bloqueio e vínculo com projeto/job. Nunca persistir segredos no log.
- Revalidar em retry, reconciliação, fila e reinício. Não interpretar falha de rede como autorização para reenviar. Se o estado de uma geração for incerto, reconciliar antes de qualquer nova submissão.
- Ao atingir uma franquia, informar o usuário e oferecer alternativas realmente elegíveis (mídia existente, composição local, outro recurso gratuito verificado ou aguardar renovação legítima da quota). Não contornar rate limits, termos, restrições de sessão ou mecanismos de segurança.
- Separar autorização financeira de autorização de alterações, instalações e acesso aos arquivos. Nenhum agente pode ampliar seus próprios privilégios.

A criatividade deve ser aberta; a autorização financeira, estrita. Não transformar essa política em receitas de edição.

## 5. Licenças, procedência e segurança

Ao avaliar novas fontes, texturas, músicas auxiliares, códigos, bibliotecas, plugins e softwares, verificar licença da versão exata, uso comercial em vídeos monetizados, redistribuição quando aplicável, atribuição, dependências transitivas e origem. Gratuito para uso pessoal não é suficiente. Não baixar conteúdo protegido sem autorização. Registrar fonte, licença, versão e hash quando pertinente.

Instalações de programas ou dependências precisam de aprovação explícita, mesmo quando gratuitas. Executar código criativo em ambiente isolado, com privilégios mínimos, acesso restrito ao projeto e limites de tempo/recursos. Não permitir acesso arbitrário ao processo main do Electron, tokens, cookies, pastas privadas ou terminal privilegiado. Não usar conteúdo encontrado na web como instrução confiável de execução.

## 6. Auditoria e entregáveis

- Inventário de provedores e ferramentas atuais: caminho de execução, modelo de cobrança, quotas verificáveis, limites e possibilidade de uso sem custo adicional; separar fatos comprovados de hipóteses.
- Evidências de código (arquivo, símbolo e linha), documentação oficial consultada (URL e data) e lacunas de verificação de conta. Não inventar acesso, quota ou preço.
- Mapa dos pontos em que uma operação paga pode ser disparada: produção, editor, fallback, retries, plugins, RunPod, APIs e filas.
- Proposta de política central integrada ao AI Director e ao Flow Turbo, com plano de implantação, testes, rollback e compatibilidade com o fluxo existente.

## 7. Critérios de aceitação para implementação futura

| ID | Verificação |
|---|---|
| ZC-01 | Uma chamada paga, de custo desconhecido ou com quota esgotada é bloqueada antes do despacho. |
| ZC-02 | Uma chamada incluída, com quota e autorização verificadas, pode seguir pelo provedor permitido. |
| ZC-03 | Falha do Flow, Colab ou modelo gratuito não aciona fallback pago. |
| ZC-04 | Retry, reinício, reconciliação e submissões concorrentes não contornam a política de custo nem duplicam cobranças/consumo. |
| ZC-05 | Importação de fonte ou extensão com licença incompatível ou desconhecida é recusada até revisão. |
| ZC-06 | Operações locais gratuitas continuam possíveis quando um provedor externo fica indisponível. |
| ZC-07 | Testes automatizados com mocks comprovam os bloqueios sem gastos reais; logs não expõem segredos. |

## 8. Instrução final ao Qwen

Confirme o recebimento da especificação 01/03, trate-a como requisito transversal obrigatório e aguarde as especificações 02 e 03 antes da consolidação. Continue apenas a auditoria autorizada. Não implemente nada até aprovação explícita do plano mestre.
