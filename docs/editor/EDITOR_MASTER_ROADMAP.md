# Roteiro mestre do Editor Atlas

Este roteiro segue a ordem obrigatória da diretriz mestre (etapas A a J). Os estados reais estão em [EDITOR_AGENT_TASKS.md](EDITOR_AGENT_TASKS.md) e as capacidades em [EDITOR_CAPABILITY_MATRIX.md](EDITOR_CAPABILITY_MATRIX.md).

```mermaid
flowchart LR
  A["A · Auditoria"] --> B["B · Integração"]
  B --> C["C · Diretor: pesquisa, MCP, música, Code Lab"]
  B --> D["D · Produção: Flow, composições, bookends, revisão"]
  C --> E["E · Homologação O Muro Caiu"]
  D --> E
  E --> F["F · Correções"]
  F --> G["G · Editor manual: keyframes, transformações, bibliotecas, UI"]
  F --> H["H · Performance e regressão"]
  G --> I["I · Outros formatos"]
  H --> I
  I --> J["J · Release local"]
```

## Princípios

1. **Correção e honestidade antes de features.** Nada simulado pode ser declarado funcional (Decision Log D9).
2. **Uma timeline só.** A IA e o usuário editam a mesma estrutura, `EditorTimeline`, por meio de patches transacionais.
3. **Paridade preview × exportação.** Cada recurso visual precisa existir nos dois compiladores, ou num renderizador único.
4. **Orçamento e lipsync são invariantes.** O teto de gerações é fechado por padrão. O master é imutável e o `syncOffsetSec` é preservado.
5. **A homologação de *O Muro Caiu* não espera as bibliotecas ficarem completas.** Ela começa assim que C e D tiverem as garantias mínimas.

## Etapas

| Etapa | Escopo | Estado |
|---|---|---|
| A | Auditoria de repositórios, branches e capacidades | Validado (11/12) |
| B | Merge de `1110f25` e base estável | Integrado `f5dbc8e`; regressões herdadas em correção |
| C | Revisão íntegra, pesquisa honesta, mapa musical real, entradas unificadas do diretor | Em implementação (WP-DIRECTOR); C-MUS e C-DIR pendentes |
| D | Teto Flow, QC visual da expansão, alfa e composições recuperáveis, transições reais | Em implementação (WP-FLOW, WP-RENDER, WP-EXPORT) |
| E | Produção completa de *O Muro Caiu* (cópia isolada, até 25 gerações) | Pendente |
| F | Correções vindas da homologação | Pendente |
| G | Keyframes, transformações, ferramentas de trim, bibliotecas de 300 textos, UI | Pendente |
| H | NVENC/QSV, exportação segmentada, virtualização, medições | Pendente |
| I | Narrativo, show, DVD, estúdio, híbrido | Pendente |
| J | Gate local e atualização do Beta Unificado, com backup | Pendente |
