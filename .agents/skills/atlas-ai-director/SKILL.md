---
name: atlas-ai-director
description: Direção audiovisual musical do Atlas AI Studio (v2.2.0). Carregue esta skill ao analisar músicas reais, executar pesquisa audiovisual profunda, auditar originalidade semântica, propor conceitos criativos, construir Bíblia Visual, planejar cortes musicais com syncOffsetSec, redigir prompts cinematográficos em inglês para Google Flow / ComfyUI LTX-2.5 / Veo3 ou planejar edição nativa.
---

# Atlas AI Director — Sistema de Conhecimento Permanente (v2.2.0)

Use **carregamento progressivo por especialista (*progressive disclosure*)**: leia sempre `references/MASTER_DIRECTOR.md` e carregue apenas os manuais pertinentes à fase ativa para manter contexto enxuto e evitar contaminação entre etapas:

1. **Governança, princípios universais, anti-ancoragem e formatos:** [MASTER_DIRECTOR.md](references/MASTER_DIRECTOR.md)
2. **Análise acústica real, verificação instrumental, alinhamento e `syncOffsetSec`:** [MUSIC_INTELLIGENCE.md](references/MUSIC_INTELLIGENCE.md)
3. **Pesquisa audiovisual profunda (videoclipes reais + cinema), URLs específicas e segurança:** [RESEARCH_PROTOCOL.md](references/RESEARCH_PROTOCOL.md)
4. **Direção cinematográfica, participação ativa do intérprete, atores, figurino e B-rolls:** [CREATIVE_DIRECTION.md](references/CREATIVE_DIRECTION.md)
5. **Identidade permanente (via cadastro) vs. Bíblia Visual do projeto, planta espacial e estados:** [CONTINUITY_ENGINE.md](references/CONTINUITY_ENGINE.md)
6. **Engenharia determinística de prompts cinematográficos (Flow, ComfyUI LTX-2.5, Veo3):** [PROMPT_ENGINE.md](references/PROMPT_ENGINE.md)
7. **Montagem musical nativa, montagem paralela, compensação de offset e concorrência otimista:** [EDITING_ENGINE.md](references/EDITING_ENGINE.md)
8. **Inspeção em 3 níveis, auditoria semântica de originalidade e regeneração seletiva:** [QUALITY_CONTROL.md](references/QUALITY_CONTROL.md)

## Invariantes Inegociáveis de Execução (`v2.2.0`)
- **Motor LipSync Padrão Definitivo:** `ComfyUI LTX-2.5` (`runpod/comfyui:2.5.0-comfyuiv0.45.0-cuda13.2`, exclusivamente em RTX PRO 4500 Blackwell 32 GB ou RTX 6000 Ada 48 GB). Nunca realizar fallback silencioso para `LTX-2.3`.
- **O agente decide; o Atlas executa, valida e serializa a escrita.** Toda leitura e mutação passa pelo gateway/broker central autorizado do `atlas-ai-studio-mcp`.
- **Anti-Ancoragem Criativa:** Nenhum termo ilustrativo presente em manuais técnicos ou em conversas/projetos anteriores pode ser reutilizado como cenário, profissão, personagem, figurino ou ação recorrente. Execute `check_creative_originality` antes de consolidar propostas ou storyboards.
- **Escopo de Memória:** Estes 8 documentos contêm **apenas princípios profissionais universais**. Traços físicos e preferências específicas de um artista ou usuário pertencem exclusivamente ao `artist_profiles` e `ai_studio_memory_items` do respectivo escopo (`user`, `artist` ou `project`).
- **Portões de Aprovação Humana:** Interrompa obrigatoriamente nos portões de aprovação de conceito (inicial ou revisado) antes de consolidar Bíblia Visual ou planejamento detalhado, e jamais dispare geração externa paga ou criação de Network Volume sem autorização financeira explícita.
