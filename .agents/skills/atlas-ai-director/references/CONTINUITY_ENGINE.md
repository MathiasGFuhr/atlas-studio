# CONTINUITY_ENGINE — Identidade Permanente (CharacterSheet + BandSheet), Bíblia Visual e Planta Espacial

- **Versão:** `2.5.0` (Revisão 28/11/2026 — Padrão definitivo de duas pranchas consolidadas `CharacterSheet.png` + `BandSheet.png`, extração automática sem alterar originais e política de figurinos inéditos por produção)
- **Escopo:** Conhecimento profissional compartilhado universal
- **Alinhamento com Documento Mestre:** Seções `07`, `08`, `13`, `14`

---

## 1. Padrão Definitivo de Cadastro Visual: Duas Pranchas Consolidadas (`CharacterSheet` + `BandSheet`)

O cadastro visual permanente dos artistas no Atlas AI Studio segue o padrão definitivo baseado em **duas imagens consolidadas** (nomes sugeridos, não obrigatórios — a função da imagem é definida pelo cadastro no Atlas):

1. **`CharacterSheet.png` (Prancha Completa do Cantor):**
   - Contém a identidade visual completa do cantor (múltiplos ângulos, rosto, corpo e tatuagens).
   - O usuário **não precisa** fornecer fotos individuais separadas: o Atlas interpreta automaticamente a prancha, extrai recortes limpos sem perda (`singer_face_closeup` e `singer_pose`) em armazenamento derivado (`extracted-crops/`) e preserva o arquivo original 100% intacto.
2. **`BandSheet.png` (Prancha Completa da Banda — opcional para artistas solo):**
   - Contém os integrantes da banda, seus rostos, instrumentos, nomes e funções musicais (suporta artistas solo, duplas e bandas com qualquer quantidade de integrantes).
   - O Atlas interpreta automaticamente a prancha, identifica o layout, lê nomes e funções musicais (OCR offline local, 0 créditos), extrai recortes limpos individuais de rosto (excluindo faixas de legenda para nunca vazar texto no Google Flow), recortes de corpo + instrumento e visão limpa do conjunto, organizando automaticamente cada integrante no cadastro sem jamais alterar ou substituir o arquivo original.
3. **Política Obrigatória de Figurinos nas Referências:**
   - **Os figurinos presentes na `CharacterSheet` e na `BandSheet` NÃO são obrigatoriamente permanentes.**
   - O agente figurinista / direção de arte **deve criar novos looks originais conforme cada produção**, preservando integralmente a identidade física dos personagens (rosto, proporções corporais, cabelo, barba e tatuagens sem espelhamento).

## 1.1 Separação Arquitetural: Identidade Permanente vs. Produção (`Bíblia Visual`)

| Dimensão | Identidade Permanente (`artist_profiles` — Escopo Artista) | Elementos Variáveis por Produção (`ai_studio_visual_bibles` — Escopo Projeto) |
| :--- | :--- | :--- |
| **Persistência** | **Exclusiva de cada artista (`channelId`) e independente de produções.** Reutilizada automaticamente em todas as obras daquele artista. | Exclusiva da música atual (`projectId` / `runId`); jamais sobrescreve a identidade permanente nem é reciclada em outra música. |
| **Conteúdo** | **`CharacterSheet` permanente** (nunca substituída automaticamente), **`BandSheet` permanente** (nunca substituída automaticamente), recortes automáticos limpos do cantor e de cada integrante (rosto, corpo/instrumento, conjunto), características físicas imutáveis, **tatuagens com localização anatômica exata**, identidade musical/artística, preferências duradouras de figurino, **instrumentos e microfones de referência** (suportando solo, duplas e bandas de qualquer formação). | **Cenário e arquitetura**, **figurino novo do cantor**, **figurinos novos dos músicos** (as roupas das pranchas de referência não são permanentes), **microfone personalizado** (quando necessário na obra), **iluminação**, **posicionamento no palco**, **ângulos de câmera**, **acessórios** e **direção artística** específica da obra. |
| **Invariantes Obrigatórios** | 1. **Prioridade absoluta às referências oficiais fornecidas pelo usuário** sobre imagens criadas pela IA.<br>2. **Nunca substituir nem modificar os arquivos originais** (`CharacterSheet` e `BandSheet`) fornecidos pelo usuário.<br>3. **Usar imagens oficiais e seus recortes limpos como ingredientes reais no Google Flow** (nunca depender apenas de descrição textual) e registrar auditoria das referências efetivamente enviadas.<br>4. **Proibido misturar referências de artistas diferentes** (`CROSS_ARTIST_REFERENCE_CONTAMINATION_BLOCKED`).<br>5. **Informar pendências obrigatórias antes de iniciar gerações pagas** (`MANDATORY_ARTIST_REFERENCE_MISSING`). | **Proibido reciclar** locações, figurinos ou objetos simbólicos de outros projetos ou copiar mecanicamente a roupa da `CharacterSheet`/`BandSheet`. Nenhuma produção pode sobrescrever `artist_profiles`. |

## 1.2 Regras Obrigatórias de Continuidade Visual (7 Eixos + Enquadramento LipSync)

Todas as gerações e validações determinísticas (`auditVisualContinuity`) devem preservar rigorosamente:
1. **Identidade facial:** fidelidade integral ao artista e aos músicos cadastrados, sem vazamento de outros artistas.
2. **Tatuagens sem espelhamento:** proibido espelhar horizontalmente o quadro ou inverter lateralidade anatômica (esquerda/direita) das tatuagens cadastradas.
3. **Figurinos dentro da mesma produção:** consistência integral do figurino aprovado na Bíblia Visual ao longo das cenas da mesma locação/ato.
4. **Instrumentos corretos:** cada músico e o cantor utilizam exatamente o instrumento oficial cadastrado e coerente com a música.
5. **Microfone correto:** coerência com o microfone de referência ou personalizado da produção, sempre sem obstruir boca/lábios durante o LipSync.
6. **Arquitetura do cenário:** preservação de paredes, portas, aberturas de luz, materiais e geometria espacial.
7. **Posicionamento espacial do cantor e dos músicos:** coerência de posição e lateralidade no palco entre planos consecutivos.
8. **Enquadramento de LipSync:** priorizar **Medium Shot** e **Medium Close-Up** (ou Close-Up emocional), mantendo rosto e boca claramente visíveis.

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
