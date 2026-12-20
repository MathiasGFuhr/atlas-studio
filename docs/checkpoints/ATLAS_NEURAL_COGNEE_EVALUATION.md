# Atlas Neural — avaliação isolada do Cognee

**19/12/2026 · branch `codex/atlas-neural-core` · decisão experimental, não publicação**

## Resultado verificável

- SDK inspecionado e instalado: `cognee==1.6.17`, Apache-2.0, Python >=3.10,<3.15, 54 requisitos base declarados no METADATA do wheel. Em venv Python 3.12 separado do Atlas, a instalação resolveu cerca de 169 distribuições (além do cabeçalho de pip list) e ocupou aproximadamente 1,6 GiB no Linux, sem instalar extras GLiNER ou modelos de IA. O primeiro ensaio de instalação exclusivamente por wheel falhou porque langdetect 1.0.9 precisava de distribuição fonte; a instalação normal no venv passou.
- Executado `cognee-cli demo` por seu entry point Python com diretório e HOME isolados, ambiente limpo sem credenciais, flags offline, feedback desativado e audit hook Python que nega conexões/DNS. O demo restaurou o grafo embarcado sem indexar vetores, consultou duas perguntas predefinidas por CHUNKS_LEXICAL (BM25) e retornou trechos relevantes. O audit hook registrou zero tentativas de rede; nenhuma chamada de modelo ou dados reais do Atlas. O hook é uma proteção de teste, não um sandbox contra extensões nativas.
- Esse ensaio comprova apenas a restauração e consulta lexical de um grafo pronto. Não mede a precisão comparada das recuperações, inferência semântica em português, criação de grafo a partir de novas memórias, latência Windows, RAM em produção ou economia de tokens no Gemini.
- O SDK padrão oferece extração, embeddings, armazenamento de grafo/vetores e consultas/retorno generativo. A configuração habitual usa credenciais/provedor; a modalidade local CPU GLiNER exige instalação e pesos locais e não equivale à execução completa dos estágios com LLM. O MCP upstream também acrescenta dependências Python e transportes. Não é uma biblioteca de visualização WebGL.

## Comparação com o que já existe

| Função | Atlas Neural atual | Cognee | Decisão |
|---|---|---|---|
| Fonte oficial de memória e vínculo | SQLite/repositório existente, identidade autenticada, escopos, revisão humana, apagamento | Armazenamento e coleções próprios | Não duplicar nem migrar. |
| Continuidade | Confere versão de timeline, jobs, evidências de mídia, recibos e turnos | Grafo genérico de conhecimento | Manter Continuity como regra do Atlas. |
| Recuperação | Seleção limitada e literal, evita contradições e respeita escopo/consentimento | Busca lexical, grafos, vetores, respostas generativas conforme configuração | Considerar só uma projeção local secundária se demonstrar ganho. |
| Aprendizado web | Fluxo opt-in limitado, fonte registrada e revisão | Ingestão e enriquecimento genéricos | Não criar um segundo crawler nem importar fatos automaticamente. |
| Grafo 3D | Projeção autenticada existente e WebGL local sob demanda | Grafo de armazenamento, não frontend | Visual 3D independente do SDK. |
| Recursos | Node/Electron e SQLite existentes | Novo runtime Python e bibliotecas, custos de CPU/disco; LLM opcional conforme operação | Não embarcar no instalador nem ligar serviço por padrão. |

## Gate antes de integrar qualquer adaptador

1. Não introduzir dependência Cognee, MCP, serviço persistente ou mudança de schema nesta branch. Ambiente experimental fica descartável; SDK não acessa dados da produção, chaves, timeline, prompts ou referências Atlas.
2. Se houver autorização futura, preparar conjunto sintético em português (preferências confirmadas, candidatas rejeitadas, projetos, atributos repetidos em contas distintas, contradição e revogação) e medir recuperação Atlas atual vs. índice local sem LLM. Queries idênticas, orçamento de contexto idêntico; medir precisão@k/recall@k, violação de escopo, mensagens obsoletas, latência quente/fria, disco/RAM. Exigir zero vazamento, zero candidatos/revogados não autorizados e zero requisições externas além das já previstas pelo Atlas. Sem ganho mensurável, descartar.
3. Preferir índice opcional somente leitura, reconstruível, alimentado por projeções mínimas **confirmadas** e previamente autorizadas no main. SQLite permanece fonte canônica. Sem busca federada por padrão, cada índice segregado por conta/escopo; exclusão, revogação e versão invalidam o cache. Revalidar no main todo ID retornado antes de compactar contexto. Falha ou versão incompatível usa busca nativa.
4. Proibir LLM de ingestão, embeddings remotos, feedback generativo, downloads implícitos, modelos sem prévia autorização ou consulta a serviços externos. A execução de busca deve permanecer offline. Avaliar embeddings locais somente após teste de utilidade e provisionamento explícito dos pesos, mantendo limites de contexto e auditoria. Zero tokens adicionais não significa zero CPU, GPU ou disco.
5. Não usar MCP Cognee direto pelo editor/agentes: ferramentas próprias poderiam contornar as políticas de proprietário, escrita, revisão e orçamento; qualquer adaptação futura passa pelo broker e autorização Atlas. Exigir validação de Windows, cancelamento, desligamento, atualização e suporte ausente ao Python.

## Fontes consultadas

- SDK e README oficial: https://github.com/topoteretes/cognee/
- Metadados upstream: https://github.com/topoteretes/cognee/blob/main/pyproject.toml
- Dependências do servidor MCP: https://github.com/topoteretes/cognee/blob/main/cognee-mcp/pyproject.toml
- Wheel PyPI 1.6.17, METADATA, `cognee/cli/commands/demo_command.py` e saída da execução isolada: versão, licença, contagem de requisitos, consulta lexical e bloqueio de rede conferidos localmente.

**Conclusão:** Cognee é uma alternativa candidata a um índice complementar. Não substitui o Neural e não justifica aumentar o instalador ou risco de escopo nesta fase. Nenhuma integração produtiva, tokens, custo de GPU ou publicação.
