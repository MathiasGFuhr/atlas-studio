# Atlas Studio — Avaliação Criativa Inicial (Taste Skill · `design-taste-frontend`)

**Data:** 2026-12-02  
**Base avaliada:** `C:\Projetos\AtlasStudio-dev` · branch `codex/desenvolvimento-local`  
**Ferramenta:** Taste Skill (`design-taste-frontend`, baseado em `Leonxlnx/taste-skill@2.5.1`, MIT, adaptado para software desktop profissional em Electron)  
**Referência máxima de excelência:** Abertura cinematográfica aprovada **"A Primeira Nota"** & **Sala de Estreia** ([cinematic.css](file:///C:/Projetos/AtlasStudio-dev/src/renderer/components/cinematic/cinematic.css), commit `a9bebc8`)  
**Evidência visual:** 9 capturas reais em `1440×900` geradas a partir do renderer real do `AtlasStudio-dev` via preview isolado + capturas reais da produção em Electron (cards `B02`, `B03`, `V03`). **Nenhuma tela, logotipo, abertura, Design System ou backend foi modificado nesta etapa.**

---

## 1. Tese Criativa Geral: O Abismo Entre "A Primeira Nota" e o Resto do Estúdio

Ao inspecionar lado a lado a **Sala de Estreia ("A Primeira Nota")** e as 7 áreas operacionais capturadas em `1440×900`, o diagnóstico central fica evidente imediatamente:

- **O que "A Primeira Nota" acerta em nível autoral (o padrão Atlas Noir):**
  - **Silêncio espacial e um único palco:** fundo noturno profundo (`#030809`) com brilho dourado discreto na base, zero caixas aninhadas e zero competição entre botões.
  - **Ritmo editorial de programa de teatro / ficha técnica de cinema:** `Instrument Serif` em marfim (`#fff3d1`) no título e nos 3 atos numerados (`I`, `II`, `III`) separados por filetes de ouro escovado de 1px; à direita, uma ficha técnica enxuta com divisórias tracejadas.
  - **Restrição absoluta:** apenas um gesto de cor principal no topo (`Entrar no Atlas →`) e zero microtextos amontoados.

- **Onde as telas operacionais atuais rompem essa autoria:**
  1. **Síndrome de "painéis dentro de painéis" (3 níveis de caixas):** contrariando frontalmente `references/cards.md` (*"Two levels, never three"*), telas criativas (Hub, Artista, Direção Criativa, Storyboard) empilham cabeçalho → barra de status → 5–6 caixas de KPIs → barra de filtros → cards com bordas internas, empurrando a **obra audiovisual real** (fotos, pôsteres, frames 16:9) para a borda inferior ou para fora da primeira dobra.
  2. **Inflação do verde esmeralda:** enquanto a Sala de Estreia usa um único acento primário por cena, o Hub do AI Studio exibe **5 botões verdes sólidos simultâneos** (`+ Novo`, `+ Nova produção` e 3 barras cheias `Abrir produção ↗`), e a Identidade do Artista exibe **4 blocos verdes simultâneos**, diluindo a hierarquia focal.
  3. **Resíduos de estética e copy genérica de IA:** a Home ainda combina badge `ERA 2.0`, frase promocional triádica (*"O centro de comando da produção musical com IA — mais preciso, mais rápido, mais seu."*), faixa de 4 zeros (`copy-tells.md`: *The strip of figures*) e uma foto de mesa de som com fones cortando atrás de `Configurações` na sidebar.
  4. **Colisão fixa no canto inferior direito:** o botão flutuante verde do Chat + badge `v2.0.27` sobrepõem conteúdo real na Home (`ORGANIZADAS POR PRAZO E PRIORIDADE`), na Visão Geral (`Atualizar saldos`), na Bíblia Visual (`Paleta cromática`) e no Storyboard (timecode do card `V04`).

> **Princípio de adaptação Electron:** todas as propostas abaixo elevam a direção artística **como ferramenta profissional de estúdio** — preservando densidade útil, atalhos e controle operacional, **sem jamais transformar nenhuma tela em landing page**.

---

## 2. Avaliação Visual nas 7 Áreas Prioritárias (Com Base nos Screenshots Reais)

### 1. Dashboard Cinematográfico (`HomePage.tsx` · `HomeHero.tsx`)
**O que vimos nos pixels (`1440×900`):**
- A escultura do Atlas segurando o globo dourado no `HomeHero` tem força cinematográfica real, e a saudação em `Instrument Serif` itálico (*"Boa tarde"*) conversa diretamente com "A Primeira Nota".
- **Porém**, o bloco desperdiça essa autoria com: (a) badge `ERA 2.0` + copy genérica de IA (*"O centro de comando... mais preciso, mais rápido, mais seu."*), (b) citação flutuante ao lado do CTA (*"A faixa cresce quando você tira o excesso."* — ironicamente ladeada de excessos), (c) faixa horizontal de 4 KPIs zerados (`0`, `0`, `0`, `Hoje`), e (d) coluna direita nobre ocupada por **4 relógios mundiais com bandeiras brilhantes** (`Alemanha`, `EUA`, `Canadá`, `Europa`) + ícone de engrenagem verde sobreposto em cada bandeira, roubando o espaço que deveria destacar as **produções ativas do estúdio**.

**Direção artística recomendada (Taste Skill):**
- Converter a Home em uma **Mesa de Direção silenciosa**: manter o retrato/iluminação do Atlas mais limpo (sem `ERA 2.0`, sem `Sparkles`, sem frase promocional triádica), substituir a faixa de 4 zeros por **retomada direta da produção mais recente** (thumbnail 16:9 real, etapa atual e um único botão continuar) e mover os fusos horários para um módulo secundário recolhível (ou aba de Canais), liberando o trilho direito para o formato **"Ficha do Dia"** (no espírito da Ficha Técnica da Sala de Estreia: artistas, próximas entregas e status real de Flow/RunPod).
- **Complemento Impeccable:** eliminar colisão do card `Tarefas` com o FAB do Chat + `v2.0.27` e garantir contraste AA.

---

### 2. Apresentação dos Projetos (`StudioHubView.tsx` — Hub Clipe com IA)
**O que vimos nos pixels (`1440×900`):**
- **Defeito visual real capturado no screenshot:** nos 3 cards da grade (`Belém Foi Só o Começo`, `Festa no Céu`, `O Muro Caiu`), a capa 16:9 ocupa apenas a metade superior do contêiner (`LocalImageThumb` sem `h-full w-full` no wrapper), deixando uma **faixa cinza-escura vazia de ~90px** logo abaixo da imagem recortada!
- Acima dos projetos, **3 faixas empilhadas** (`6 caixas de contagem` + `barra GPU RunPod` + `barra busca/filtros`) consomem ~45% da tela antes do primeiro projeto.
- Cada card exibe um botão verde sólido em largura total (`Abrir produção ↗`), gerando **5 CTAs primários concorrentes** na mesma viewport (`+ Novo`, `+ Nova produção` e 3× `Abrir produção`).
- Os metadados do rodapé do card (`Próxima etapa`, `Exportação automática`, `36 créd. · 24 img · 18 víd · US$ 1.08`) usam microtexto `10px` apagado.

**Direção artística recomendada (Taste Skill):**
- Tratar cada produção como **pôster/quadro cinematográfico vivo**: corrigir o preenchimento integral 16:9 (`aspect-video` full-bleed limpo com leve zoom `1.02` no hover e elevação de `2px`, `references/motion.md`), retirar o botão verde sólido de dentro de cada card (o card inteiro abre a produção com affordance sutil `Abrir →` no canto, reservando o esmeralda sólido **apenas** para `+ Nova produção`).
- Fundir as 6 caixas de status com a linha de filtros (tabs compactas com contador integrado `Em andamento 1 · Pausadas 1 · Concluídas 1`), reduzindo o cabeçalho operacional pela metade para que os filmes liderem imediatamente acima da dobra.

---

### 3. Biblioteca de Artistas (`ChannelsPage.tsx` · `ArtistIdentityPage.tsx`)
**O que vimos nos pixels (`1440×900`):**
- Em **`ChannelsPage.tsx`**, o retrato do artista (`Elias Rocha Oficial`) é reduzido a um quadradinho minúsculo de `64×64px` cercado por **4 badges de 4 cores diferentes** (esmeralda `Identidade oficial pronta`, azul `CharacterSheet`, **roxo/violeta** `BandSheet` — cor estranha ao Atlas Noir! — e cinza `3 músicos`) + dois botões de ação concorrentes (`Identidade Visual` e `Calendário` em verde sólido em cada card).
- Em **`ArtistIdentityPage.tsx`** (captura real `05-biblioteca-artista.png`), o impacto visual é gravemente comprometido:
  1. **Zero fotografia do artista aparece acima da dobra em `1440×900`!** O espaço superior é tomado por 7 abas quebradas em 2 linhas desalinhadas (`5 + 2`) e uma caixa de texto extenso com parágrafo inteiro em amarelo (`Política de Figurinos`).
  2. **Quebra real de layout no card da Prancha:** a linha com 6 controles (`Auto`, `Interpretar & Extrair`, `Visão Semântica IA`, `Recorte Manual`, `Substituir prancha...`, `Remover`) esmaga o título `Prancha do Cantor — CharacterSheet (Elias Rocha Oficial)` em uma coluna estreita de 1 palavra por linha, deformando a pílula `"Protegida contra substituição automática"` em um oval vertical cortado!
  3. **Inconsistência visual no topo:** badge âmbar de alerta exibe `⚠ 0 pendência(s) obrigatória(s) antes de gerar` mesmo com 0 pendências.

**Direção artística recomendada (Taste Skill):**
- Reimaginar a página do artista como um **Dossiê de Elenco / Lookbook Cinematográfico**: abrir no topo com o **retrato oficial + prancha principal visíveis imediatamente acima da dobra** ao lado da ficha resumida (nome artístico em `Instrument Serif`, formação, prontidão limpa em verde discreto quando 0 pendências, e `Salvar identidade` como única ação primária).
- Substituir a caixa amarela de instrução permanente por um auxílio recolhível (`Política de figurinos`), organizar as ações da prancha em uma barra dedicada abaixo ou em menu secundário (eliminando o esmagamento de layout), e remover a cor **violeta** (`violet-500`) de `BandSheet` na listagem de canais para manter a disciplina cromática Atlas Noir.

---

### 4. Conceitos Criativos (`StudioCreativeDirectionModule.tsx` — 3 Propostas)
**O que vimos nos pixels (`1440×900`):**
- As 3 propostas (`Estúdio de Madeira em Luz de Manhã`, `Terraço Noturno sob Luzes Quentes`, `Galpão de Pedra e Poeira Dourada`) aparecem como **3 cartões de texto idênticos de formulário SaaS**, com todo o texto truncado por reticências (`line-clamp-3` no conceito, `line-clamp-1` em `Cenário` e `Atmosfera` cortando `Anamórfico 35mm/50mm · luz lateral...`).
- O estado de trava do conceito aparece repetido **4 vezes** na mesma dobra: pílula no cabeçalho (`• Conceito travado`), banner inteiro logo abaixo (`Conceito travado · produção derivada ativa`), pílula dentro da Opção 1 (`• Travado`) e botão desabilitado (`🔒 Conceito travado`).
- Nenhuma pista visual (amostra cromática, numeração editorial `I · II · III`, destaque tipográfico em `Instrument Serif`) diferencia os 3 mundos estéticos propostos.

**Direção artística recomendada (Taste Skill):**
- Apresentar as 3 propostas como **3 Tratamentos de Direção Cinematográfica** (inspirados nos atos `I / II / III` da Sala de Estreia):
  - Numeração em ouro escovado (`I`, `II`, `III`) + título do conceito em `Instrument Serif` (`22–24px`), faixa fina de atmosfera/paleta derivada do conceito no topo do card, e remoção do truncamento agressivo em 1 linha de `Cenário` e `Atmosfera`.
  - Consolidar as 4 repetições de trava em **um único indicador limpo** no card selecionado + ação discreta `Trocar conceito` quando necessário, liberando respiro vertical para que a comparação entre os 3 conceitos seja prazerosa e inspiradora.

---

### 5. Bíblia Visual (`StudioCreativeDirectionModule.tsx` — Seção Bíblia Visual)
**O que vimos nos pixels (`1440×900`):**
- A arquitetura em 2 colunas (índice das 10 seções à esquerda + conteúdo à direita) é uma excelente base funcional de software desktop.
- **Porém, a apresentação é 100% burocrática/textual:** na captura real da aba **`Paleta cromática e materiais`** (`08-biblia-visual.png`), cores com hex real (`Ardósia Noturna #0D1218`, `Madeira Acústica #6B4F3B`, `Ouro de Manhã #D8B46E`, `Musgo Terroso #3C4F43`) são renderizadas como **retângulos cinza escuros contendo apenas texto**, sem nenhuma amostra visual de cor!
- O container interno (`bg-elevated/35` dentro de `StudioPanel bg-card`, contendo caixas `bg-card/75`) cria **3 níveis aninhados de bordas** com contraste baixo e títulos de apenas `14px` sem presença editorial.

**Direção artística recomendada (Taste Skill):**
- Transformar a Bíblia Visual em um **Caderno de Direção de Arte / Ficha de Fotografia**:
  - Na aba **Paleta cromática**, extrair automaticamente códigos `#HEX` presentes nas strings de `materialsAndPalette` para renderizar **amostras reais de cor (swatches táteis)** com nome, hex tabular e uso cinematográfico — tornando a Bíblia literalmente *visual*.
  - Dar peso editorial ao título de cada seção (`Instrument Serif` `24px` + subtítulo técnico em `Inter`), substituir caixas aninhadas por divisórias limpas (`border-border-soft`, máximo 2 níveis) e, na aba **Referências/Conceito**, exibir miniaturas das referências aprovadas ligadas àquela decisão artística.

---

### 6. Storyboard (`StudioStoryboardModule.tsx` + Capturas Reais de Produção `B02`/`B03`/`V03`)
**O que vimos nos pixels (`1440×900` e produção Electron):**
- **Sobrecarga severa acima dos quadros (`09-storyboard.png`):** em `1440×900`, **82% da altura da tela** é ocupada por cabeçalhos, o painel `StudioUnifiedBrollBatchPanel` com 5 cards de fila truncados (`Qualidade (...`, `Preparo LTX...`) mesmo parado em `0/6`, **mais 6 caixas de KPIs** (`Duração planejada`, `Performance vocal`, `Instrumental (Banda)`, `B-roll narrativo`, `Frames iniciais`, `Vídeos prontos`) e a barra de 9 chips + busca. Os cards do Storyboard mal cabem na base da tela!
- **Poluição sobre o frame nas capturas reais de produção (`B02`, `B03`, `V03`):** durante geração/fila, um modal translúcido escuro cobre o centro exato do rosto do cantor/enquadramento, acompanhado de um banner largo abaixo da letra (`Vídeo B-roll em geração`) e mais 2 pílulas repetindo o mesmo status no rodapé (`Frame aprovado` + `Gerando no Flow`).

**Direção artística recomendada (Taste Skill):**
- Elevar o Storyboard para uma **Mesa de Luz / Tira de Contato Cinematográfica**:
  - Colapsar o painel de 5 filas (`StudioUnifiedBrollBatchPanel`) para uma **faixa compacta de 1 linha** quando ocioso (expandindo apenas quando um lote está realmente rodando ou com erros), e fundir os 6 tiles de KPI com os próprios filtros (`Todas 6 · Cantor 3 · Banda 1 · B-roll 2 · 00:47`), devolvendo **+300px verticais imediatos** para os frames 16:9!
  - Nos cards em geração, mover a barra de progresso para a **base do frame (faixa de 3–4px + status discreto no canto)** em vez de tampar o rosto do cantor no centro do quadro, e eliminar a duplicação entre banner intermediário e pílulas de rodapé.
  - Preservar com destaque inequívoco a distinção de motor: **Cantor/Banda → ComfyUI LTX-2.3** vs. **B-roll → Google Flow Veo 3** (migrando o tom do selo B-roll de âmbar para cobre `#f08a4b` ou índigo/azul suave na convergência com o Visual Renaissance, evitando conflito com o ouro da marca).

---

### 7. Experiência de Navegação (`AppSidebar.tsx` · `TopBar.tsx` · `StudioWorkspaceShell.tsx`)
**O que vimos nos pixels (`1440×900` em todas as telas):**
- **Ruído na Sidebar (`AppSidebar.tsx`):** a imagem fotográfica de mesa de som com fones (`sidebar-bg.jpg`) cria confusão visual exatamente atrás de `Configurações` e dos cards inferiores; todos os itens carregam caixas de ícone `40×40px` + `ChevronRight` (`>`), parecendo um menu de app móvel genérico em vez de um estúdio desktop sereno.
- **Redundância de 3 barras no topo quando dentro de uma produção (`06`, `07`, `09`):** `TopBar` global (`68px`, com `+ Novo` verde) + cabeçalho da produção (`O Muro Caiu`) + barra das 8 abas de módulo (`Visão Geral ... Exportação` em `11px` apertado) consomem ~`180px` fixos no topo antes do primeiro pixel de conteúdo, com `+ Novo` da TopBar competindo com ações internas do módulo.
- **Colisão crônica do canto inferior direito:** em praticamente todas as telas (`Home`, `Hub`, `Artista`, `Visão Geral`, `Bíblia Visual`, `Storyboard`), o botão flutuante do Chat (`ChatDock`) + o badge `v2.0.27` sobrepõem texto ou botões da página!

**Direção artística recomendada (Taste Skill):**
- **Silenciar a moldura para que a obra apareça:** remover `sidebar-bg.jpg` (superfície sólida limpa `--color-sidebar` com filete `1px` `--color-border-soft`), remover os `ChevronRight` repetitivos nos links da sidebar e reduzir o peso visual dos ícones inativos (mantendo o indicador deslizante esmeralda `.atlas-nav-indicator` apenas no item ativo).
- **Hierarquia clara entre contexto global e produção aberta:** quando o usuário entra em uma produção do AI Studio (`/musica/clipe-ia/:runId`), suavizar a `TopBar` (trocar `+ Novo` sólido para secundário/ghost) e melhorar o ritmo das 8 abas de módulo (`≥12px`, espaçamento limpo, numeração discreta ou agrupamento por fase: *Pré-produção → Produção → Finalização*).
- **Eliminar sobreposição do Chat FAB + badge de build:** mover o indicador `v2.0.27` para o rodapé discreto da sidebar (ou Configurações) e dar margem inferior/lateral segura ou integrar o acesso ao Chat na própria `TopBar` (ao lado de Notificações), liberando 100% do canto inferior direito de todas as telas!

---

## 3. Mapa Priorizado de Evolução Criativa (Taste Skill + Impeccable)

> **Nenhuma tela foi reformulada nesta etapa.** Esta matriz serve como roteiro direto para as próximas etapas autorizadas, mantendo a divisão clara de responsabilidades:

| Ordem | Superfície | Alavanca Criativa (**Taste Skill**) | Validação Técnica (**Impeccable**) |
|---|---|---|---|
| **1** | **Apresentação de Projetos (`StudioHubView`)** | Corrigir corte de 50% nos pôsteres 16:9; remover 3× `Abrir produção` verde; unificar 6 KPIs + filtros em faixa enxuta. | `$impeccable audit` + `$impeccable harden` (teclado nos cards `<article>` + `≥12px`). |
| **2** | **Storyboard (`StudioStoryboardModule`)** | Colapsar painel de 5 filas quando ocioso; fundir 6 KPIs com chips; devolver +300px aos frames 16:9; tirar overlay do centro do rosto. | `$impeccable typeset` + `$impeccable polish` (piso `12px`, contraste AA, zero duplicação). |
| **3** | **Biblioteca de Artistas (`ArtistIdentityPage` / `ChannelsPage`)** | Corrigir esmagamento da linha da Prancha; trazer retrato/prancha para cima da dobra como dossiê; remover violeta de `BandSheet` e alerta `"0 pendências"`. | `$impeccable layout` + `$impeccable audit` (alvos de clique, hierarquia de abas, 1 CTA primário). |
| **4** | **Conceitos Criativos & Bíblia Visual (`StudioCreativeDirectionModule`)** | Atos `I/II/III` com `Instrument Serif`, remover 4× trava redundante e `line-clamp` agressivo; renderizar **swatches reais de cor** na Paleta da Bíblia Visual. | `$impeccable distill` + `$impeccable typeset` (máx. 2 níveis de borda, `≥12px`). |
| **5** | **Navegação & Dashboard (`AppSidebar`, `TopBar`, `HomePage`)** | Remover `sidebar-bg.jpg`, `ChevronRight` repetitivo, `ERA 2.0`, copy triádica e faixa de 4 zeros; dar destaque à produção ativa; tirar colisão do FAB + `v2.0.27`. | `$impeccable quieter` + `$impeccable adapt` (`1280×720`–`3840×2160`, WCAG AA). |
