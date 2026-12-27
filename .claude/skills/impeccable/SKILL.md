---
name: impeccable
description: >-
  Consistência, usabilidade, acessibilidade e acabamento do front do Atlas Studio. Use para auditar,
  criticar, polir, simplificar, reforçar ou adaptar telas e componentes: hierarquia, layout,
  tipografia, cor, movimento, textos de interface, estados vazios, erros e responsividade. Use junto
  com design-taste-frontend. Não use em tarefas sem interface.
argument-hint: "[audit|critique|polish|typeset|harden|distill|adapt] [alvo]"
---

# Impeccable (atalho para o Claude Code)

A skill canônica fica em `.agents/skills/impeccable/`, compartilhada com Codex e Antigravity. Este
arquivo só a torna visível ao Claude Code. Altere as regras lá, não aqui.

Pedido recebido: $ARGUMENTS

1. Leia `.agents/skills/impeccable/SKILL.md` inteiro, a partir da raiz do repositório, e siga-o com o pedido acima.
2. Onde ele citar `<skill-base-dir>`, `reference/` ou `scripts/`, use `.agents/skills/impeccable/`, não a pasta deste atalho.
3. No PowerShell, chame `.\.agents\skills\impeccable\scripts\impeccable.cmd`. Mantenha a raiz do repositório como pasta atual.
4. `DESIGN.md` e `AGENTS.md` prevalecem sobre recomendações genéricas da skill.
