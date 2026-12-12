# Registro de decisões

| ID | Data | Decisão | Motivo | Autor |
|---|---|---|---|---|
| D1 | 11/12/2026 | Integrar por merge real (`--no-ff`) num worktree isolado, sem integração seletiva | Os históricos são compatíveis (merge-base `2932583`) e só 3 arquivos entraram em conflito | Agente principal |
| D2 | 11/12/2026 | Resolver os conflitos pela união dos dois lados | Nenhuma das duas mudanças substitui a outra. O tipo unificado `DirectorToolExecutionRecord` já tem `query`. | Agente principal |
| D3 | 11/12/2026 | Não rodar `npm install` nos worktrees; usar uma junção para o `node_modules` do Beta | O `package.json` e o lock são idênticos entre `a5377e9` e `1110f25` (`git diff --quiet` = 0). Assim se evita alterar dependências nativas. | Agente principal |
| D4 | 11/12/2026 | Não portar o código do WIP de `feat/atlas-ai-studio` | Já foi superado pelo commit `4148c51`, e a cópia do WIP tem o regex Python mal escapado (`transcribeLocal.ts:327`). A nota de STATUS exclusiva do WIP (produções *A Morte*, *O Primeiro Choro do Rei*, *Belém* e *Festa no Céu* excluídas **intencionalmente** pelo usuário em 02/12, sem restaurar) deve ser confirmada pelo usuário antes de entrar na documentação canônica. | Agente principal, com base na auditoria do Agente 04/08 |
| D5 | 11/12/2026 | Paralelismo limitado a 4 pacotes, sem suíte completa por pacote | A máquina tem 4 núcleos lógicos e 16 GB, e a suíte completa leva cerca de 20 min. Cada pacote roda testes focados e typecheck; a suíte completa roda só na integração. | Agente principal |
| D6 | 11/12/2026 | Pré-definir o contrato `EditorAsset.hasAlpha` e `creativeSource` antes de abrir os pacotes | Evita que dois agentes editem `types.ts` em paralelo | Agente principal |
| D7 | 11/12/2026 | Teto de gerações Flow como contador persistente por produção, fechado por padrão (padrão 25) | O orçamento autorizado é de 25 solicitações, e hoje a expansão abre sessões ilimitadas | Agente principal |
| D8 | 11/12/2026 | No modo agêntico, o finishing pass automático não roda depois da revisão do agente | O pass alterava a timeline revisada, a sessão continuava declarando "revisado" e a exportação automática travava | Agente principal |
| D9 | 11/12/2026 | Primeiro priorizar a correção e a honestidade (revisão, pesquisa, orçamento, alfa, paridade de exportação) e só depois as features novas de NLE (keyframes, roll/slip/slide) | A diretriz proíbe declarar como funcional o que é simulado, e a homologação depende dessas garantias | Agente principal |
