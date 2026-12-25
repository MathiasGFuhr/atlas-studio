# Atlas Studio: instruções para o Claude Code

@AGENTS.md

O `AGENTS.md` acima é a fonte única das regras do projeto. Altere as regras lá, não aqui.

**Comece pelo índice local.** Antes de investigar bugs, modificar código ou analisar dependências, siga a ordem da seção "Mapa do código" do `AGENTS.md`: `graphify-out/atlas/RESUMO.md` → `estado` → módulo → impacto e canais IPC → só o código necessário → testes relacionados.

Nunca abra `graphify-out/graph.json` nem `graphify-out/atlas/indice.json` inteiros. Consulte com `node scripts/graphify/mapa.mjs` e confirme o que for importante no código-fonte.
