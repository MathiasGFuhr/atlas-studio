# G1 — Transporte MCP, Segurança de CLIs, Rede e Contenção de Caminhos (Reconciliado com P00)

**Data:** 2026-12-06  
**Estado:** **PASS PARCIAL** — Transporte real MCP (`--stdio` ↔ Broker IPC), allowlist positiva, expiração/revogação de token, bloqueio `FORBID_ALL_PAID_TOOLS=1`, hardening do Codex CLI, bloqueio fail-closed do MCP global no Antigravity, proteção SSRF/redirects/limites no Stock e isolamento de caminhos/loopback no Motion/Neural/Sandbox comprovados (`E1`/`E2`/`E3`). **Canário externo de invocação de LLM via CLI (`T02` parte 2)** permanece pendente até escolha do provedor e autorização explícita do proprietário em `docs/real-production-lab/pilot-2026-12-06/06_AUTORIZACOES.md` (Gate `P01`).

## Evidências e rastreamento

- Dossiê completo da etapa: [`docs/real-production-lab/pilot-2026-12-06/etapas/P00.md`](../real-production-lab/pilot-2026-12-06/etapas/P00.md)
- Matriz de defeitos e correções (`A04`, `A12`, `A13`, `A14`, `A15`, `A16`): [`docs/real-production-lab/pilot-2026-12-06/03_BACKLOG_E_DEFEITOS.md`](../real-production-lab/pilot-2026-12-06/03_BACKLOG_E_DEFEITOS.md)
- Suíte de regressão P00/G1: [`src/main/services/security/p00SecurityAndMcpGate.test.ts`](../../src/main/services/security/p00SecurityAndMcpGate.test.ts)
- Guardas centralizados: [`src/main/services/security/networkAndPathGuards.ts`](../../src/main/services/security/networkAndPathGuards.ts)
- Recibo canário real MCP (`E3`, fora do Git): `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\evidence\p00-mcp-transport-canary.json`

## Próximo passo para fechamento integral de G1
- Em `P01`, após escolha da IA principal e registro da autorização externa em `06_AUTORIZACOES.md`, executar canário real do CLI escolhido chamando ferramenta de leitura escopada via MCP (zero geração paga) e anexar o recibo ao manifesto do piloto.
