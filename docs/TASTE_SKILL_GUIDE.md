# Guia de Uso do Taste Skill (`design-taste-frontend`) no Atlas Studio

O **Taste Skill** (`design-taste-frontend`, baseado em [Leonxlnx/taste-skill](https://github.com/Leonxlnx/taste-skill) `v2.5.1`, licença MIT) está instalado no escopo do projeto em `.agents/skills/design-taste-frontend/` como ferramenta complementar de **direção artística** do **Atlas Studio** — **fora do runtime do aplicativo** (`package.json`, `dist/` e `dist-electron/` intocados).

---

## 1. Referência de Excelência e Proteção da Identidade

- **Norte artístico:** a Luz ambiente ([DESIGN.md](../DESIGN.md)) nas telas de trabalho. A abertura **"Mergulho"** e a Sala de Estreia usam a mesma paleta vermelhão, com impacto de trailer e a `Instrument Serif` como assinatura ([cinematic.css](../src/renderer/components/cinematic/cinematic.css)).
- **Preservação obrigatória:** nunca substituir o Design System existente ([DESIGN.md](file:///C:/Projetos/AtlasStudio-dev/DESIGN.md), [globals.css](file:///C:/Projetos/AtlasStudio-dev/src/renderer/styles/globals.css)), o logotipo oficial ou a abertura aprovada.
- **Software Electron, nunca landing page:** regras originais do Taste Skill voltadas a sites de marketing (`100svh` por seção, rodapés institucionais, `starter.html`, sorteio aleatório de paletas via `start.mjs`) **não se aplicam** ao Atlas Studio.

---

## 2. Divisão de Responsabilidades: Taste Skill × Impeccable

| Dimensão | **Taste Skill (`design-taste-frontend`)** | **Impeccable (`impeccable`)** |
|---|---|---|
| **Papel** | Direção artística e impacto criativo | Engenharia de UI, consistência e acabamento |
| **O que avalia / orienta** | Originalidade, composição, protagonismo de mídia real (capas, retratos, frames 16:9), hierarquia focal, ritmo editorial, remoção de clichês de UI/copy de IA | Consistência com `DESIGN.md`, usabilidade, acessibilidade WCAG AA, contraste, teclado, piso `≥12px`, responsividade, performance e detector determinístico |
| **Comandos principais** | `$design-taste-frontend` (Codex) / `/design-taste-frontend` (Antigravity/Claude) | `$impeccable audit`, `critique`, `typeset`, `harden`, `polish`, `impeccable.cmd detect` |
| **Gatilho ideal** | Antes de conceber ou elevar telas autorais (Dashboard, Hub, Artistas, Conceitos, Bíblia Visual, Storyboard, Navegação) | Antes e depois de implementar para validar tokens, contraste, acessibilidade e fechamento |

### Fluxo Combinado Recomendado
1. Ler [PRODUCT.md](file:///C:/Projetos/AtlasStudio-dev/PRODUCT.md) e [DESIGN.md](file:///C:/Projetos/AtlasStudio-dev/DESIGN.md).
2. Consultar **Taste Skill** (`design-taste-frontend` + `references/cards.md`, `motion.md`, `copy-tells.md`) para definir composição, ponto focal, ritmo visual e voz editorial.
3. Implementar usando exclusivamente os tokens da Luz ambiente de `src/renderer/styles/globals.css`.
4. Rodar **Impeccable** (`impeccable.cmd detect --changed` + `$impeccable audit` / `$impeccable polish`) para garantir consistência, acessibilidade e acabamento.

---

## 3. Como Usar por Agente (Windows + Codex)

### Codex CLI
O Codex lê `.agents/skills/design-taste-frontend/SKILL.md` automaticamente no repositório:

- `$design-taste-frontend Avaliar composição e direção artística do Storyboard em StudioStoryboardModule.tsx preservando DESIGN.md`
- `$design-taste-frontend Propor melhoria de apresentação dos 3 conceitos criativos em StudioCreativeDirectionModule.tsx sem transformar em landing page`
- Combinado com Impeccable: `$design-taste-frontend` para o conceito visual → `$impeccable polish` + `impeccable.cmd detect --changed` para o acabamento técnico.

### Antigravity, Claude Code e Cursor
Agentes compatíveis com `.agents/skills/` carregam exatamente a mesma skill canônica (`.agents/skills/design-taste-frontend/SKILL.md`). Basta mencionar `design-taste-frontend` ou pedir direção artística de uma tela específica. No Claude Code, `/design-taste-frontend` passa pelo atalho `.claude/skills/design-taste-frontend/SKILL.md`, que só aponta para a skill canônica.

### Scripts Utilitários Locais (Windows PowerShell · Node 22+)
Zero dependências npm externas; executam com o Node do ambiente:

```powershell
# 1. Auditar textos de interface/docs contra clichês de copy de IA
# Nota: o léxico automático de copy-lint.mjs é focado em inglês; para copy em pt-BR,
# combine o script com a revisão conceitual de references/copy-tells.md (cortando
# clichês como "centro de comando", "Era 2.0", cadências triádicas e "próxima geração").
node .agents/skills/design-taste-frontend/scripts/copy-lint.mjs <arquivo.md-ou-html> --kind software

# 2. Capturar screenshot em 1440x900 via Chrome/Edge local (ex.: prévia HTML/Vite já após a abertura)
# Nota: em telas com <video> em tela cheia ("Mergulho"), shoot.mjs aguarda a mídia estabilizar;
# para telas internas do app Electron/SPA, capture via CDP após entrar no workspace.
node .agents/skills/design-taste-frontend/scripts/shoot.mjs `
  --url http://127.0.0.1:5191/ `
  --w 1440 --h 900 --no-tiles `
  --out "$env:TEMP\atlas-shot.png" `
  --profile "$env:TEMP\atlas-taste-chrome"
```

---

## 4. Áreas Prioritárias de Aplicação

1. **Dashboard cinematográfico (`HomePage.tsx` / `HomeHero.tsx`)**
2. **Apresentação dos projetos (`StudioHubView.tsx` / `ProjectsPage.tsx`)**
3. **Biblioteca de artistas (`ArtistIdentityPage.tsx` / `ChannelsPage.tsx`)**
4. **Conceitos criativos (`StudioCreativeDirectionModule.tsx`)**
5. **Bíblia Visual (`StudioCreativeDirectionModule.tsx` / `StudioReferencesModule.tsx`)**
6. **Storyboard (`StudioStoryboardModule.tsx`)**
7. **Experiência de navegação (`AppSidebar.tsx`, `TopBar.tsx`, `StudioWorkspaceShell.tsx`)**

Consulte a avaliação inicial baseada em screenshots reais em [docs/TASTE_CREATIVE_EVALUATION_2026-12-02.md](file:///C:/Projetos/AtlasStudio-dev/docs/TASTE_CREATIVE_EVALUATION_2026-12-02.md).
