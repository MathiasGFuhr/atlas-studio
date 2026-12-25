# Mapa do código (Graphify + visões do Atlas)

O Graphify lê o código e grava `graphify-out/graph.json`, o índice completo de símbolos. As ferramentas em `scripts/graphify/` leem esse índice e geram recortes menores em `graphify-out/atlas/`. Tudo roda no computador, sem IA e sem custo.

`gerar` e as consultas nunca escrevem no `graph.json`. Só `atualizar` o renova, chamando o `graphify update . --no-cluster`.

## Uso

Na raiz do repositório:

| Comando | Para quê |
|---|---|
| `node scripts/graphify/mapa.mjs atualizar` | Atualiza o índice (incremental) e as visões |
| `node scripts/graphify/mapa.mjs impacto ARQUIVO` | O que pode quebrar ao mexer no arquivo |
| `node scripts/graphify/mapa.mjs impacto --diff` | O mesmo para tudo que mudou desde o último commit |
| `node scripts/graphify/mapa.mjs estado` | Revisão do Git indexada e o que mudou depois |
| `node scripts/graphify/mapa.mjs modulo flow` | Arquivos centrais e vizinhos de um módulo |
| `node scripts/graphify/mapa.mjs criticos 20` | Componentes mais arriscados de alterar |
| `node scripts/graphify/mapa.mjs comunidade runpod` | Grupos de símbolos por nome |

`impacto` aceita o caminho ou só o nome do arquivo. Opções: `--profundidade 1` a `5` (padrão 2), `--todos` e `--json`. Para comparar com outro ponto do Git, use `--diff main`.

O mapa visual é `graphify-out/atlas/mapa.html`. Abre no navegador, sem servidor e sem internet.

## Visões

| Visão | Arquivo em `graphify-out/atlas/` | Conteúdo |
|---|---|---|
| Arquitetura | `visoes/arquitetura.json` | Módulos por camada, só produção, e pacotes externos |
| Dependências | `visoes/dependencias.json` | Matriz módulo por módulo e dependências de mão dupla |
| Funcionalidades | `visoes/funcionalidades/<id>.json` | Um grafo por módulo: arquivos, testes, IPC e vizinhos |
| Testes e regressões | `visoes/testes.json` | O que cada teste importa, alcance por módulo e lacunas |
| Críticos | `visoes/criticos.json` | 50 arquivos ordenados por risco, com os motivos |

`RESUMO.md` junta o essencial em texto. `indice.json` guarda o índice por arquivo, `comunidades.json` os grupos nomeados e `estado.json` a revisão indexada.

## Regras

- **Módulos:** o nome vem do caminho do arquivo, em [regras.mjs](../scripts/graphify/regras.mjs). A primeira regra que casar vence. Arquivo sem regra aparece no aviso do `atualizar`; basta acrescentar uma linha. Código novo de tela sem regra própria cai em "Interface base".
- **Categorias:** produção, teste, documentação, ferramenta e dependência externa.
- **Comunidades:** o agrupamento do Graphify roda numa cópia temporária, com `--no-label` e sem chaves de API no ambiente. O nome é módulo dominante e arquivo dominante; o símbolo mais ligado só desempata. O mesmo código gera os mesmos nomes. Mudanças no código podem redistribuir os grupos, então use módulos quando precisar de uma referência estável.
- **Ligações:** uma ligação inferida entre arquivos só entra se houver import que a confirme. As recusadas ficam em `descartadas`, no `indice.json`. Imports que o Graphify não ligou, como `await import(...)`, são completados pela leitura do código (`completadas`).
- **IPC:** o Graphify não liga a tela ao processo principal. [ipc.mjs](../scripts/graphify/ipc.mjs) lê o preload, os handlers e a interface e liga cada canal aos serviços e às telas.
- **Regressão:** o nome do teste indica proteção contra falha, ou o teste foi alterado em um commit `fix`.
- **Crítico:** de 0 a 100, somando dependentes (30), correções no Git (25), módulos alcançados (15), tamanho (10), falta de teste direto (10) e área sensível (10).

## Revisão indexada

Toda consulta começa dizendo o commit indexado. Ela avisa quando o repositório está em outro commit, quando o `graph.json` mudou depois das visões e quando algum arquivo mudou depois do índice. Essa última checagem compara o disco com o `manifest.json` do próprio Graphify. Se as visões forem geradas sobre um índice já defasado, a revisão é marcada como não confiável.

## Limites

- A análise é estática. Injeção de dependência, callbacks e nomes montados em texto podem faltar. Confirme com `rg` antes de apagar, renomear ou mudar uma assinatura.
- O impacto é por arquivo. Para uma função específica, use `graphify callers Classe.metodo`.
- "Teste direto" quer dizer que o teste importa o arquivo. Não mede cobertura de linhas.
- O risco ordena a atenção; não prova que uma mudança é segura.

## Manutenção

Testes das ferramentas: `node --test scripts/graphify/mapa.test.mjs`. O Vitest do projeto só procura em `src/`.

`graphify-out/` está no `.gitignore` e fora de `build.files` e `build.extraResources` do `package.json`, portanto não entra no Git nem no instalador. Não foi criado um script npm: `package.json` faz parte da assinatura do bundle, e alterá-lo marcaria o build atual como desatualizado.
