---
name: design-taste-frontend
description: >-
  Direção artística e antídoto contra interfaces genéricas de IA para o Atlas Studio, baseado no
  Taste Skill v2.5.1 (Leonxlnx/taste-skill, MIT) e adaptado especificamente para software desktop
  profissional de produção audiovisual em Electron. Use em conjunto com o Impeccable para elevar
  originalidade, composição, hierarquia editorial, apresentação de mídia e impacto visual — sempre
  preservando o Design System Luz ambiente (DESIGN.md) e a referência de excelência "A Primeira Nota".
metadata:
  upstream_repo: https://github.com/Leonxlnx/taste-skill
  upstream_version: "2.5.1"
  upstream_commit: "952435f63acece7d2fcb4b4d3c1786c1c43603e0"
  license: MIT
  mode: atlas-electron-desktop
---

# Design Taste Frontend — Direção Artística do Atlas Studio

Esta skill adapta o **Taste Skill v2.5.1** (`Leonxlnx/taste-skill`) ao **Atlas Studio**: um estúdio desktop profissional em Electron para produção musical e audiovisual com IA.

**Direção das telas de trabalho:** a Luz ambiente, em `DESIGN.md`.

**Referência da abertura (não aplicar às telas de trabalho):** a abertura cinematográfica **"A Primeira Nota"** (`src/renderer/components/cinematic/cinematic.css`) — linguagem de programa de teatro e ficha técnica de cinema, ouro escovado + marfim + esmeralda sobre a noite profunda.

---

## 1. Divisão de Responsabilidades (Taste Skill + Impeccable)

As duas skills trabalham de forma complementar e nunca competem entre si:

| Ferramenta | Responsabilidade Principal | Quando Invocar |
|---|---|---|
| **Taste Skill** (`$design-taste-frontend`) | **Originalidade, composição, criatividade, direção artística, ritmo visual, apresentação cinematográfica de mídia e remoção de clichês de copy/layout de IA.** | Ao conceber, elevar ou revisar composição, presença visual, apresentação de projetos, artistas, conceitos criativos, Bíblia Visual, storyboard e fluxo de navegação. |
| **Impeccable** (`$impeccable`) | **Consistência de tokens, usabilidade, acessibilidade WCAG AA, responsividade, auditoria determinística (`detect`) e acabamento técnico.** | Antes/depois de qualquer mudança para validar `DESIGN.md`, contraste, teclado, escala `≥12px`, semântica e acabamento final (`audit`, `typeset`, `harden`, `polish`). |

**Fluxo recomendado em mudanças visuais relevantes:**
1. Leia `PRODUCT.md` e `DESIGN.md` (verdade do produto e Design System Luz ambiente).
2. Use **Taste Skill** para definir direção artística, composição, protagonismo da mídia real e voz editorial.
3. Implemente consumindo exclusivamente os tokens de `DESIGN.md` / `src/renderer/styles/globals.css`.
4. Valide com **Impeccable** (`detect --changed` + `audit`/`polish`) para garantir acessibilidade, consistência e acabamento.

---

## 2. Regras Inegociáveis de Adaptação ao Atlas Studio (Electron)

1. **Nunca transformar telas do aplicativo em landing pages.**
   - Regras do Taste Skill original voltadas a sites institucionais (`100svh` por seção, "one section per screen", rodapé de marketing, hero promocional de venda, `starter.html`, `system.css`, troca aleatória de paleta via `start.mjs`) **não se aplicam** às telas operacionais do Electron.
   - O Atlas é uma **bancada de trabalho cinematográfica**: cada tela deve servir à criação musical real com densidade funcional limpa, zero scroll desperdiçado e navegação previsível.
2. **O Design System Luz ambiente prevalece sempre.**
   - Preserve `DESIGN.md`, `src/renderer/styles/globals.css`, o logotipo oficial (`src/renderer/assets/brand/`) e a abertura aprovada **"A Primeira Nota"** (`src/renderer/components/cinematic/cinematic.css`).
   - Nunca introduza fontes aleatórias, novas paletas ou templates HTML externos; use `Archivo` (larga em título, normal no corpo, condensada em rótulo de trecho) sobre cinza neutro; cor só nos trechos da canção (`trecho-*`) e no que exige atenção.
3. **Zero impacto no runtime.**
   - Esta skill vive apenas em `.agents/skills/design-taste-frontend/`. Jamais importe scripts ou ativos desta pasta em `src/`, `package.json`, `dist/` ou `dist-electron/`.

---

## 3. Princípios de Direção Artística (Extraídos e Adaptados de `references/`)

Antes de propor ou revisar uma superfície prioritária, consulte a referência relevante em `references/`:

- **Composição e cards (`references/cards.md`):**
  - **Dois níveis, nunca três:** evite `card > painel com borda > caixa interna com borda`. Deixe a borda sutil (`1px`) na estrutura principal e use separação tonal, espaço e linhas finas (`border-border-soft`) no interior.
  - **A arte/mídia real lidera em escala generosa:** capas, retratos de artistas, paletas da Bíblia Visual, referências e frames 16:9 do Storyboard devem respirar com proporção cinematográfica (raios concêntricos `outer - inset = inner`, molduras limpas, sem vidro fosco sobre dados densos).
  - **Bordas alinhadas e linhas niveladas:** títulos, thumbnails e ações em grades devem alinhar suas margens esquerda/direita e alturas de linha.
- **Hierarquia e silêncio visual (`references/layout-v4.md`, `references/system.md`):**
  - Toda tela precisa de **um único ponto focal dominante** (a produção ativa, o conceito escolhido, a cena selecionada ou a obra em montagem) em vez de 8 blocos com o mesmo peso visual.
  - Substitua grades repetitivas de 4 cartões cinzentos idênticos por hierarquias assimétricas com propósito (ex.: palco principal + trilho lateral de ficha técnica / créditos, no espírito da Sala de Estreia).
- **Motion contido (`references/motion.md`, `references/moments.md`):**
  - Curvas sem overshoot nem bounce (`--ease-out-quint`, `--ease-out-expo`, `--afx-ease` — nunca `animate-bounce` ou `--ease-spring` elástico).
  - Microinterações quietas e táteis: card clicável eleva `2px`, imagem dentro do recorte faz zoom sutil `1.02–1.03`, botão responde no clique (`scale(0.97–0.985)`), zero animações de scroll em cascata sobre listas de trabalho e zero loops decorativos concorrentes.
- **Voz e copy anti-slop (`references/copy.md`, `references/copy-voice.md`, `references/copy-tells.md`):**
  - Corte imediatamente chavões de software gerado por IA: frases promocionais triádicas (*"mais preciso, mais rápido, mais seu"*), badges vazios (*"Era 2.0"*), metáforas gastas (*"centro de comando"*, *"potencialize"*, *"próxima geração"*), e faixas genéricas de 4 números sem contexto.
  - Use a linguagem concreta do ofício audiovisual brasileiro: faixa, duração, BPM, plano, lente, figurino, cantor/banda (ComfyUI LTX-2.3), B-roll (Flow Veo 3), tomada, montagem.
- **Efeitos e atmosferas (`references/effects-usage.md`, `references/backgrounds.md`, `references/diagrams.md`):**
  - Reserve efeitos atmosféricos para momentos editoriais ou de marca; nas bancadas de produção, superfícies sólidas limpas com realce interno superior de 1px fazem a fotografia, os frames e a música brilharem.

---

## 4. Áreas Prioritárias no Atlas Studio

1. **Dashboard cinematográfico (Home):** abrir como uma sala de direção calma e autoral — produção atual em destaque com arte real, agenda/próximas entregas em ritmo editorial, zero hype promocional ou texto gradiente.
2. **Apresentação dos projetos (Hub do AI Studio):** pôsteres/frames 16:9 em destaque como vitrine de filmes em produção, com barra de estado real limpa e sem ruído de múltiplos badges concorrentes.
3. **Biblioteca de artistas (Identidade do Artista / Canais):** visual de dossiê de elenco / lookbook (retrato principal em escala editorial, ficha de características, figurinos e referências permanentes alinhadas).
4. **Conceitos criativos (3 propostas de direção):** apresentar as 3 propostas como tratamentos de direção cinematográfica (título autoral, premissa, atmosfera, paleta e diferenciação clara lado a lado), não como 3 caixas genéricas de texto.
5. **Bíblia Visual:** leitura de livro de arte / ficha de fotografia (amostras de paleta reais em destaque, atmosfera, iluminação, câmeras/lentes e regras de continuidade em ritmo editorial).
6. **Storyboard:** experiência de mesa de luz / tira de contato cinematográfica — frames 16:9 dominantes, separação imediata entre **Cantor/Banda (ComfyUI)** e **B-roll (Flow)**, trecho da letra e timecode tabular integrados sem microtexto ilegível.
7. **Experiência de navegação (Sidebar, TopBar, Shell do Estúdio):** moldura silenciosa e previsível que recua diante do conteúdo — agrupamento claro por fase criativa, menos ruído visual de fundos fotográficos/setas repetitivas e transição fluida entre Hub e módulos da produção.

---

## 5. Utilitários Locais Incluídos (Windows / Node 22+)

Scripts puros em Node (zero dependências npm externas):

- **Detector de copy genérica (`scripts/copy-lint.mjs`):**
  ```powershell
  node .agents/skills/design-taste-frontend/scripts/copy-lint.mjs <arquivo.md-ou-html> --kind software
  ```
- **Captura de tela em Chromium/Edge local (`scripts/shoot.mjs`):**
  ```powershell
  node .agents/skills/design-taste-frontend/scripts/shoot.mjs --url http://127.0.0.1:5191/ --w 1440 --h 900 --no-tiles --out <saida.png> --profile <pasta-temp>
  ```
  *(Aceita `CHROME_PATH` no Windows quando Chrome/Edge estiver em caminho customizado.)*

---

## 6. Referências Oficiais Disponíveis

Todas preservadas do upstream `Leonxlnx/taste-skill@2.5.1` em `.agents/skills/design-taste-frontend/references/`:
`cards.md`, `layout-v4.md`, `motion.md`, `moments.md`, `copy.md`, `copy-voice.md`, `copy-tells.md`, `copy-moves.md`, `copy-registers.md`, `effects-creative.md`, `effects-usage.md`, `backgrounds.md`, `diagrams.md`, `system.md`, `perf.md`.
