# CREATIVE_DIRECTION — Direção Cinematográfica, Participação Contextualizada do Intérprete, Atores e B-Roll

- **Versão:** `2.3.0` (Revisão 28/11/2026 — Regra permanente de enquadramento LipSync e direção instrumental LTX-2.5)
- **Escopo:** Conhecimento profissional compartilhado universal
- **Alinhamento com Documento Mestre:** Seções `02`, `07`, `11`

---

## 1. Estrutura Obrigatória das Propostas e Revisões de Conceito (14 Eixos)

Toda proposta criativa ou revisão condicionada de conceito (`save_creative_concept`) deve articular de forma orgânica e sem lacunas os **14 eixos obrigatórios**:
1. Conceito artístico central;
2. Formato do videoclipe (`format`);
3. Justificativa musical e lírica ancorada nos dados reais do áudio;
4. Desenvolvimento narrativo completo por atos sincronizados às seções medidas da música;
5. Cenários e locações originais (auditados contra o histórico do artista e sem reciclar exemplos de manuais ou conversas anteriores);
6. Figurinos originais do cantor, da banda (quando presente) e dos personagens narrativos;
7. Participação ou ausência fundamentada da banda (após auditoria dos instrumentos reais da faixa);
8. Necessidade, modelo e posicionamento técnico de microfone (ou ausência fundamentada);
9. Direção de fotografia (fontes motivadas de luz, contraste cromático, lentes e textura orgânica);
10. Movimentação, deslocamentos naturais e participação cinematográfica do cantor;
11. Estratégia realista de LipSync (`ComfyUI LTX-2.5` — sem fallback para LTX-2.3);
12. Estratégia de B-roll (`Google Flow Veo3`) com acontecimentos humanos relevantes e inéditos;
13. Estratégia de edição musical e montagem paralela;
14. Complexidade técnica e estimativa de recursos.

---

## 2. Participação Contextualizada do Cantor e Liberdade Artística de Postura

1. **Equilíbrio entre Presença Ativa e Contemplação Justificada:**
   - **Não transformar movimentação constante em regra universal obrigatória:** performances estáticas, sentadas ou contemplativas são plenamente permitidas quando artisticamente justificadas pela atmosfera da música, pela vulnerabilidade de uma seção ou pelo formato escolhido (ex.: sessão intimista, oração recolhida, retrato documental).
   - O que é proibido é o **confinamento estático arbitrário por inércia** quando a música, o ritmo e o formato pedem progressão viva. Quando adequado ao conceito, o intérprete deve viver a canção com transições orgânicas entre execução ancorada junto à banda, deslocamentos serenos contextualizados pelo espaço e presença testemunhal discreta no universo dramático.
   - Separar sempre preferências recorrentes de um usuário específico (`scope = 'user'`) dos requisitos universais de qualidade cinematográfica.
2. **Equilíbrio com os Limites Reais do LipSync (`LTX-2.5`) e Blindagem de Identidade:**
   - Deslocamento ativo **não significa** acrobacia de câmera: em todo corte vocal sincronizado (`requiresLipSync: true`), o deslocamento deve ser **um único movimento físico calmo e contínuo por corte** (passo sereno constante, leve rotação de tronco em 3/4, mudança natural de postura ou gesto contextualizado sem cruzar a frente da boca), mantendo rosto nítido, boca 100% visível e iluminação consistente do início ao fim do corte.
   - **Proibição de aproximações que distorçam identidade ou tatuagens:** nunca ordenar *push-in* agressivo, zoom óptico/digital ou transição brusca de plano médio para close extremo durante o mesmo take vocal. Manter distância câmera-sujeito constante (lente fixa especificada, ex.: `35mm` ou `50mm`), garantindo integridade milimétrica do `CharacterSheet` (fisionomia, cabelo, barba e tatuagens/marcas sem espelhamento ou engrossamento).
   - Transições espaciais maiores entre setores da locação devem ocorrer **entre cortes** (cobrindo a passagem com um corte instrumental da banda ou um B-roll em `Veo3`), respeitando a geografia real da Bíblia Visual.
3. **Regra Permanente de Enquadramento para Todas as Cenas de LipSync (`requiresLipSync: true`):**
   - **Priorizar Medium Close-Up (peito para cima)** como enquadramento principal de leitura labial e expressão emocional.
   - **Priorizar Medium Shot (cintura para cima)** quando a cena exigir postura corporal ativa, deslocamento suave ou contexto imediato do cenário/banda.
   - **Utilizar Close-Up** nos momentos emocionalmente mais importantes da canção (sem aproximações bruscas durante o take).
   - **Manter rosto e boca claramente visíveis** e livres de obstruções (microfone sempre abaixo/lateral à linha labial; mãos e objetos fora da frente da boca).
   - **Permitir diferentes ângulos de câmera** (frontal, 3/4 esquerdo/direito, leve variação de altura de olho) mantendo rigorosa continuidade espacial com a planta baixa da Bíblia Visual.
   - **Evitar rigorosamente** planos distantes (*Wide Shot*, *Long Shot*, *Establishing*), corpo inteiro (*Full Body* / *Full Shot* / *Medium-Full* distante), costas (*Back View* / *From Behind*) e afastamentos excessivos durante a geração.
   - **Evitar** aproximações agressivas (*push-in* rápido, *crash zoom*, *dolly zoom*) que deformem o rosto ou alterem/espelhem tatuagens.
   - **Frame inicial obrigatório adequado:** o próprio frame inicial gerado no Google Flow (`flowPrompt`) já deve nascer em enquadramento compatível com LipSync (peito para cima, cintura para cima ou close emocional) — nunca esperar que o motor de vídeo aproxime a partir de um plano distante.
   - **Planos gerais:** permitidos apenas como cenas complementares (`requiresLipSync: false` / B-roll de atmosfera ou contexto espacial), **nunca** como base principal de sincronização labial.

---

## 3. Direção de Atores e Dramaturgia Visual

1. **Ação Humana com Causa, Peso e Transformação:**
   - Em arcos narrativos ou híbridos, construir personagens com **relação clara, conflito/limite real, ponto de virada observável e gesto concreto de transformação** alinhado ao clímax musical.
   - Dirigir atores por **ações físicas verificáveis e subtexto contido** (postura corporal, pausa antes de agir, troca de olhar, gesto concreto de cuidado ou restituição), evitando melodrama exagerado, choro teatral constante ou gestos genéricos de comercial.
2. **Uma Intenção Dramática Principal por Corte:**
   - Cada corte de `4 s` a `9 s` executa uma ação contínua legível do primeiro ao último quadro, sem empilhar 4 ou 5 micro-eventos apressados no mesmo take.
3. **Coerência Instrumental e Corporal da Banda (`ComfyUI LTX-2.5` Exclusivo):**
   - Cada músico presente em cena toca o instrumento exato que soa naquele trecho do áudio real, mantendo postura orgânica de escuta/repouso nos compassos em que seu instrumento silencia.
   - Toda performance instrumental sincronizada (bateria, guitarra, violão, baixo, piano/teclado) deve ser dirigida para **`ComfyUI LTX-2.5`** (jamais `Veo 3`), com enquadramento profissional que evidencie simultaneamente o rosto/postura do músico e a biomecânica real do instrumento (ex.: na bateria — braços, punhos, mãos, baquetas, caixa/tons, oscilação real dos pratos e ação coordenada dos pedais de bumbo/chimbal), mantendo boca naturalmente fechada (sem simular canto) e continuidade total de cenário, figurino e iluminação.

---

## 4. Curadoria de B-Roll: Diversidade Semântica Genuína (Humano, Ambiental, Arquitetônico e Instrumental)

1. **Proibições Permanentes:**
   - **Zero bastidores técnicos:** proibido mostrar passagem de som, cabos, cases, afinação prévia, camarim ou montagem de equipamento (salvo pedido explícito do usuário).
   - **Zero microtarefas mecânicas vazias:** proibido usar ações triviais sem peso dramático (mexer em objetos aleatórios, servir líquidos genéricos, abrir/fechar pastas).
   - **Zero falso canto:** proibido qualquer movimento labial de canto em cenas geradas no `Veo3`.
   - **Zero inflação artificial de variações:** nunca produzir 12 ou 14 variações redundantes dos mesmos 4 ou 5 acontecimentos apenas trocando ângulo de câmera. Priorizar qualidade e distinção semântica sobre quantidade.
2. **Amplitude Cinematográfica e *Teste de Pertinência Muda*:**
   - Cada B-roll deve possuir função narrativa ou emocional própria, motivação musical explícita e continuidade verificável.
   - **Não restringir artificialmente os B-rolls apenas a ações humanas** quando planos ambientais de transição temporal, respiros arquitetônicos motivados, deslocamentos de percurso ou detalhes expressivos de execução instrumental forem artisticamente superiores naquele compasso musical.
