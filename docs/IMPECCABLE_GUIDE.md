# Guia de Uso do Impeccable no Atlas Studio

O **Impeccable** (`v4.13.0`, [github.com/pbakaus/impeccable](https://github.com/pbakaus/impeccable)) está integrado como ferramenta de desenvolvimento e auditoria visual do **Atlas Studio**, instalada exclusivamente no escopo do projeto (`.agents/skills/impeccable/`) — **nunca** no runtime do aplicativo (`package.json`, `dist/` ou `dist-electron/`).

---

## Regra Inegociável de Precedência

> **A identidade aprovada do Atlas Studio (Luz ambiente nas telas de trabalho, "Mergulho" na abertura) prevalece sempre sobre recomendações genéricas do Impeccable.**

- `Archivo` (telas de trabalho) e `Instrument Serif` (abertura) são escolhas autorais confirmadas, dispensadas da regra genérica `overused-font` em `.impeccable/config.json`.
- A abertura cinematográfica (`src/renderer/components/cinematic/cinematic.css`) é área protegida.
- Nunca aceite uma sugestão genérica do Impeccable que tinja o cinza neutro ou acrescente cor de marca à interface ou que introduza estética genérica de IA.

---

## Trabalho Complementar com Taste Skill (`design-taste-frontend`)

O Impeccable atua em dupla com a skill [design-taste-frontend](file:///C:/Projetos/AtlasStudio-dev/.agents/skills/design-taste-frontend/SKILL.md) (guia em [docs/TASTE_SKILL_GUIDE.md](file:///C:/Projetos/AtlasStudio-dev/docs/TASTE_SKILL_GUIDE.md)):
- **Taste Skill (`$design-taste-frontend`)**: originalidade, composição, criatividade, direção artística e impacto visual (com referência em **"Mergulho"**, adaptado a software Electron — nunca landing pages).
- **Impeccable (`$impeccable`)**: consistência de tokens (`DESIGN.md`), usabilidade, acessibilidade WCAG AA, responsividade e acabamento técnico.

---

## Arquivos de Contexto do Projeto

| Arquivo | Função | Versionado no Git? |
|---------|--------|--------------------|
| `PRODUCT.md` | Verdade durável do produto (público, workflows, restrições, compromissos de marca) | Sim |
| `DESIGN.md` | Fonte normativa de tokens e regras visuais da Luz ambiente (YAML + 8 seções canônicas) | Sim |
| `.impeccable/design.json` | Sidecar v2 (rampas tonais, sombras, curvas de motion, snippets de componentes) | Sim |
| `.impeccable/config.json` | Configuração compartilhada do detector e exceções justificadas (`ignoreValues`) | Sim |
| `.agents/skills/impeccable/` | Skill oficial, referências e launcher CLI (`scripts/impeccable.cmd`) | Sim |
| `.codex/hooks.json` | Hook automático pós-edição do Codex (requer aprovação via `/hooks` no Codex) | Não (`.codex/` é ignorado pelo `.gitignore`) |
| `.impeccable/config.local.json` | Sobrescritas privadas da máquina do desenvolvedor | Não (local) |

---

## Como Usar em Cada Agente

### 1. Codex CLI
O Codex descobre automaticamente `.agents/skills/impeccable/SKILL.md`. Invoque comandos diretamente no chat com `$impeccable`:

- `$impeccable audit src/renderer/pages/HomePage.tsx` — auditoria técnica (a11y, performance, tokens, responsividade, integridade).
- `$impeccable critique src/renderer/components/aiStudio/studio/StudioMediaProductionModule.tsx` — crítica diretiva completa (heurísticas de Nielsen + detector + personas).
- `$impeccable typeset <alvo>` — corrigir hierarquia tipográfica e eliminar microtexto `<12px`.
- `$impeccable polish <alvo>` — acabamento final antes de fechar uma tela.
- `$impeccable distill <alvo>` / `$impeccable quieter <alvo>` — remover ruído visual e excessos.
- `$impeccable harden <alvo>` — acessibilidade, estados vazios/erro, teclado e bordas.
- `$impeccable adapt <alvo>` — ajustar responsividade para `1280×720`–`3840×2160`.
- `$impeccable doctor` — verificar coerência entre `PRODUCT.md`, `DESIGN.md`, sidecar e config.

**Ativando o hook pós-edição no Codex (opcional, 1x por máquina):**
1. No Codex CLI, execute `/hooks` e aprove o hook do projeto (`.codex/hooks.json`).
2. Se estiver em um novo clone/worktree sem `.codex/hooks.json`, regenere o arquivo local sem tocar no runtime com:
   ```powershell
   npx.cmd -y impeccable@4.13.0 install -y --providers=codex --scope=project
   ```
3. Para desligar/ligar ou ver status do hook no projeto:
   ```powershell
   .\.agents\skills\impeccable\scripts\impeccable.cmd hooks status
   .\.agents\skills\impeccable\scripts\impeccable.cmd hooks off
   .\.agents\skills\impeccable\scripts\impeccable.cmd hooks on
   ```

### 2. Antigravity, Claude Code e Outros Agentes Compatíveis com `.agents/skills/`
Agentes que leem `.agents/skills/` consomem exatamente a mesma cópia canônica (`.agents/skills/impeccable/SKILL.md`). No Claude Code, `/impeccable` passa pelo atalho `.claude/skills/impeccable/SKILL.md`, que só aponta para ela:
- Referencie a skill diretamente ou peça `/impeccable <comando> <alvo>` (ex.: `audit`, `critique`, `polish`, `typeset`, `harden`, `layout`).
- Antes de editar UI, o agente deve carregar `impeccable context` (ou ler `PRODUCT.md` + `DESIGN.md`) e respeitar `reference/craft-floor.md`.

### 3. Execução Determinística via CLI (Sem IA — Windows PowerShell)

```powershell
# Verificar versão e integridade do contexto do projeto
.\.agents\skills\impeccable\scripts\impeccable.cmd --version
.\.agents\skills\impeccable\scripts\impeccable.cmd doctor --json

# Varrer toda a interface do renderer
.\.agents\skills\impeccable\scripts\impeccable.cmd detect src/renderer/

# Varrer apenas arquivos alterados no Git (ideal antes de commit)
.\.agents\skills\impeccable\scripts\impeccable.cmd detect --changed

# Varrer uma tela específica em JSON
.\.agents\skills\impeccable\scripts\impeccable.cmd detect --json src/renderer/pages/HomePage.tsx

# Auditar uma janela Electron renderizada ao vivo (opcional, apenas loopback local 127.0.0.1)
# 1) Abrir Electron com --remote-debugging-port=9222
# 2) Rodar:
.\.agents\skills\impeccable\scripts\impeccable.cmd detect --cdp 9222 --target "Atlas Studio" --json
```

### 4. Gerenciando Exceções Justificadas
Nunca edite `.impeccable/config.json` manualmente para ignorar regras — use sempre a CLI com `--reason` explícito, preferindo a exceção mais estreita possível (`add-value` em vez de `add-rule`):

```powershell
# Listar exceções ativas
.\.agents\skills\impeccable\scripts\impeccable.cmd ignores list

# Exemplo: dispensar uma regra específica apenas em um arquivo protegido
.\.agents\skills\impeccable\scripts\impeccable.cmd ignores add-value design-system-color "*" --file "src/renderer/components/cinematic/cinematic.css" --reason "Abertura cinematográfica Mergulho"
```

### 5. Privacidade / Telemetria
O binário não envia código-fonte, arquivos nem nomes de projeto. Caso queira desligar completamente a telemetria anônima do CLI nesta máquina:

```powershell
.\.agents\skills\impeccable\scripts\impeccable.cmd telemetry off
```
