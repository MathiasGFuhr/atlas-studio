# CONTINUITY_ENGINE — Identidade Permanente, CharacterSheet por Artista, Bíblia Visual e Planta Espacial

- **Versão:** `2.3.0` (Revisão 28/11/2026 — Continuidade espacial em múltiplos ângulos de LipSync)
- **Escopo:** Conhecimento profissional compartilhado universal
- **Alinhamento com Documento Mestre:** Seções `07`, `08`, `13`, `14`

---

## 1. Separação Arquitetural: Identidade Permanente (`CharacterSheet`) vs. Bíblia Visual do Projeto

| Dimensão | Identidade Permanente (`artist_profiles` — Escopo Artista) | Bíblia Visual (`ai_studio_visual_bibles` — Escopo Projeto) |
| :--- | :--- | :--- |
| **Persistência** | **Exclusiva de cada artista (`channelId`) e independente de projetos.** Reutilizada automaticamente em todas as produções daquele artista. | Exclusiva da música atual (`projectId` / `runId`); jamais reutilizada em outra música. |
| **Conteúdo** | **CharacterSheet permanente próprio do artista** (`basePhotoPaths` + prancha de identidade), estrutura facial, idade aparente, cabelo/barba base, compleição física, marcas anatômicas/tatuagens permanentes com lateralidade exata e fisionomia/instrumentos dos integrantes da banda. | Arquitetura e planta baixa das locações da música, paleta de cores e materiais, figurinos originais por papel, microfone/objetos diegéticos, mapa de câmeras e desenho de luz. |
| **Invariante Obrigatório** | **Todo agente de Direção Criativa, Arte, Fotografia, Storyboard, Prompts e QC DEVE consultar `get_artist_references` antes de criar conceitos, frames ou prompts `LTX-2.5`.** **Proibido espelhar horizontalmente** o quadro quando houver tatuagens/marcas assimétricas cadastradas ou instrumentos com lateralidade definida. **Proibido** misturar ou extrapolar marcas de um artista para outro. | **Proibido reciclar** locações, figurinos ou objetos simbólicos de outros projetos ou de exemplos de documentação. |

---

## 2. Sistema de Referências Planejadas e Vinculação Real (`flow_images_meta`)

1. **Categorias Padrão de Referências Planejadas pós-aprovação do Conceito:**
   - `[cantor]` — Prancha de identidade + figurino original aprovado da música (*Character Sheet* preservando 100% da fisionomia base e marcas permanentes visíveis, sem texto/grade vazando para as cenas).
   - `[banda]` — Referências individuais/conjunto dos integrantes efetivamente escalados após a auditoria instrumental da música, com figurinos coordenados inéditos e instrumentos exatos.
   - `[cenario]` (ou tags específicas por setor/locação, ex.: `[cenario_performance]`, `[locacao_narrativa_1]`) — Vistas coerentes mantendo geometria arquitetônica, materiais, aberturas de luz e disposição espacial constantes.
   - `[personagens]` (em formatos `narrative` / `hybrid`) — Pranchas de identidade e figurino consistente para cada personagem recorrente da história.
   - `[microfone]` / `[objetos]` — Especificação visual consistente de microfone/pedestal (sempre posicionado para não obstruir lábios nas cenas vocais) e objetos narrativos recorrentes.
2. **Regra Determinística de Vinculação:**
   - Um token `[tag]` só pode constar no `flowPrompt` de uma cena se essa referência estiver explicitamente listada em `linkedReferences` daquela cena (validado em código).
   - Vincular apenas quem/o que está fisicamente visível no enquadramento da cena.

---

## 3. Planta Espacial, Deslocamento Coerente e Mapa de Câmeras (`C1..Cn`)

1. **Planta Baixa com Referencial Fixo Declarado:**
   - Declarar um referencial geométrico único na Bíblia Visual e posicionar cantor, cada integrante da banda, entradas de luz natural, fontes práticas e corredores de deslocamento.
   - Se o cantor realizar deslocamentos naturais entre seções da música (ex.: Setor A externo/limiar → Setor B interno junto à banda), a planta baixa deve mostrar a conexão física plausível entre Setor A e Setor B.
2. **Derivação Óptica ao Trocar de Câmera:**
   - Ao alternar entre posições de câmera (`C1`, `C2`, `C3`, ...), o fundo visível atrás do sujeito deve corresponder rigorosamente à projeção óptica da planta baixa fixa — nunca reposicionar músicos ou janelas arbitrariamente a cada corte.
   - Em cenas de LipSync (`requiresLipSync: true`), variar ângulos entre câmeras preservando sempre a **Regra Permanente de Enquadramento** (Medium Close-Up peito para cima, Medium Shot cintura para cima ou Close-Up emocional, mantendo rosto/boca visíveis e evitando planos distantes/corpo inteiro/costas).
   - Distinguir sempre **esquerda/direita do quadro** de **esquerda/direita anatômica do personagem**.

---

## 4. Grafo de Continuidade de Estado por Cena (`initialState` → `finalState`)

Toda cena planejada (`Scene` no Storyboard) deve declarar explicitamente:
- `initialState`: setor/locação exata, posição corporal, direção de olhar/movimento, estado do figurino, objetos/instrumentos em mãos e condição luminosa no quadro inicial (`t = editStart`).
- `finalState`: estado físico resultante ao final do corte (`t = editEnd`).
- **Continuidade Direta vs. Elipse Intencional:**
  - Entre dois planos consecutivos contínuos no mesmo espaço/instante, `initialState[i]` deve ser fisicamente compatível com `finalState[i-1]`.
  - Quando houver salto temporal ou alternância de montagem paralela (Performance ↔ Narrativa), registrar explicitamente a natureza da transição na estratégia de continuidade da cena.
- **Versionamento Imutável:** Qualquer revisão posterior na Bíblia Visual gera `version + 1` sem apagar `version` anterior, invalidando apenas cenas dependentes dos itens alterados.
