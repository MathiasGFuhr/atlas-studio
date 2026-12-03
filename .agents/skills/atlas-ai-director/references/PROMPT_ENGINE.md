# PROMPT_ENGINE — Engenharia Determinística para Google Flow, ComfyUI LTX-2.5 e Veo3

- **Versão:** `2.3.0` (Revisão 28/11/2026 — Enquadramento permanente LipSync + Prompts instrumentais LTX-2.5)
- **Escopo:** Conhecimento profissional compartilhado universal
- **Alinhamento com Documento Mestre:** Seções `09`, `10`, `11` + Validadores determinísticos em código (`auditLtx25CinematicPrompt`, `auditLtx25InstrumentalPrompt`)

---

## 1. Regra Anti-Ancoragem sobre Sintaxe Demonstrativa

> **AVISO CRÍTICO DE ORIGINALIDADE:** Os moldes sintáticos abaixo usam **variáveis estruturais abstratas entre `<...>`** exclusivamente para demonstrar a ordem gramatical e técnica exigida por cada motor. Nenhum elemento ilustrativo deve ser copiado; 100% do conteúdo semântico deve vir da **Bíblia Visual e do Roteiro exclusivos da música atual**.

---

## 2. Especificação Técnica por Motor e Categoria de Prompt

### 2.1. Google Flow — Prompts de Geração de Referências (`Reference Prompts`)
Antes dos prompts das cenas, redigir prompts dedicados em inglês para criar as referências-base do projeto (sem disparar geração paga sem autorização):
1. **Referência de Figurino/Identidade do Cantor (`[cantor]`):** Preservar integralmente fisionomia e marcas permanentes cadastradas em `artist_profiles`, vestindo o figurino inédito aprovado em luz neutra/coerente, corpo inteiro e meio-corpo, sem textos ou logotipos.
2. **Referências da Banda (`[banda]`):** Preservar identidade individual de cada músico escalado com seu figurino original coordenado e instrumento real da faixa.
3. **Referências de Personagens Narrativos:** Fisionomia consistente, idade aparente e figurino fixo por ato.
4. **Referências de Cenários e Objetos (`[cenario]`, `[microfone]`, `[objetos]`):** Arquitetura vazia coerente em vistas complementares do mesmo espaço físico, materiais fotorrealistas foscos e iluminação motivada.

### 2.2. Google Flow — Prompt de Frame Inicial por Corte (`flowPrompt`)
- **Idioma:** Inglês técnico fotorrealista descrevendo **um único instante estático inicial** (`t = 0` do corte).
- **Ordem Estrutural Abstrata:**
  ```text
  [SINTAXE ABSTRATA]
  Photorealistic <ASPECT_RATIO> cinematic frame featuring <LINKED_REFERENCE_TAGS_PRESENT_IN_SHOT> in <SPECIFIC_SECTOR_OF_APPROVED_LOCATION>, wearing <APPROVED_WARDROBE_WITHOUT_TEXT_OR_LOGOS>. <SHOT_SCALE_AND_CAMERA_ANGLE>, <INITIAL_POSTURE_AND_ACTION_INSTANT>, <UNOBSTRUCTED_FACE_AND_MOUTH_IF_VOCAL>, <BACKGROUND_ELEMENTS_DERIVED_FROM_FLOOR_PLAN>, <MOTIVATED_PHYSICAL_LIGHT_SOURCES_AND_COLOR_CONTRAST>, natural skin and fabric texture without plastic HDR, <LENS_FOCAL_LENGTH> perspective.
  ```
- **Regras Determinísticas (`validateScenePromptsDeterministic` + `photographicRealismPolicy`):**
  - Citar **apenas** tags `[tag]` declaradas em `linkedReferences` daquela cena.
  - **Zero `negative prompt`** (`Negative:`, `--no`, `avoid ...` como bloco negativo).
  - **Zero tipografia/texto diegético** (sem letreiros com nomes, títulos, marcas d'água ou estampas escritas).
  - **Diretriz Global de Realismo Fotográfico e Atmosfera Limpa (Imagens/Referências/Frames):** Toda imagem de cenário, referência ou frame inicial deve manter atmosfera limpa, iluminação fisicamente plausível, materiais autênticos, sombras naturais e composição profissional — sem partículas flutuantes artificiais, poeira suspensa decorativa, névoa/haze artificial, brilhos mágicos ou feixes volumétricos exagerados (preservando apenas fenômenos naturais fisicamente justificados pelo conceito da cena). O motor compartilhado (`applyGlobalImageRealismPolicy`) aplica a diretriz global de forma contextual e idempotente.
  - **Regra Permanente de Enquadramento no Frame Inicial de LipSync (`requiresLipSync: true`):**
    - Declarar explicitamente no `flowPrompt` um enquadramento de proximidade adequado: **Medium Close-Up (chest up)**, **Medium Shot (waist up)** ou **Close-Up** (em picos emocionais).
    - Rosto e lábios 100% livres e legíveis (microfone posicionado abaixo/lateralmente à linha labial; mãos fora da frente da boca), permitindo ângulos variados que preservem a continuidade espacial da planta baixa.
    - **PROIBIDO** usar *wide shot*, *long shot*, *establishing shot*, *full-body* / corpo inteiro, *medium-full* distante ou vista de costas no frame inicial de cenas de LipSync (`FLOW_INITIAL_FRAME_TOO_DISTANT_FOR_LIPSYNC`). Planos gerais são permitidos apenas em cenas complementares (`requiresLipSync: false`).

### 2.3. ComfyUI LTX-2.5 — Prompt Cinematográfico de Animação Sincronizada ao Áudio (`ltxPrompt`)
- **Idioma e Profundidade:** Inglês cinematográfico altamente detalhado (`120–240` palavras em **um único parágrafo contínuo no tempo presente**), escrito especificamente para o pipeline **LTX-2.5 IA2V** (`Enable Prompt Enhance: false`), descrevendo com riqueza física e óptica a continuidade exata a partir do frame inicial aprovado.
- **7 Eixos Obrigatórios em Todo Prompt LTX-2.5 (`auditLtx25CinematicPrompt` — meta `7/7`):**
  1. **Cenário e Arquitetura (`setting`):** materiais, profundidade espacial, elementos de primeiro e segundo plano exatamente fiéis ao frame inicial e à planta da Bíblia Visual.
  2. **Figurino e Inércia de Tecido (`wardrobe`):** descrição completa de peças, caimento, gola aberta e resposta física natural dos tecidos ao passo/respiração (sem textos ou logos).
  3. **Iluminação Motivada e Atmosfera (`lighting`):** fontes físicas reais, temperatura de cor (`Kelvin`), direção da luz principal, práticos de fundo e ausência de brilho plástico/HDR.
  4. **Interpretação Vocal e Microexpressões (`vocalExpression`):** sincronização labial natural conduzida exclusivamente pelo áudio, abertura orgânica de mandíbula/lábios, respiração no tórax/pescoço, foco emocional verdadeiro do olhar e microexpressões sutis.
  5. **Movimentação Corporal Natural (`bodyMotion`):** único deslocamento ou mudança postural orgânica por corte (cadência do passo, peso corporal, ombros/mãos relaxados, ritmo natural de cabeça) sem gestos mecânicos ou mãos cruzando a boca.
  6. **Enquadramento LipSync, Lente e Movimento Controlado de Câmera (`cameraAndLensSafety`):** para cenas vocais (`requiresLipSync: true`), manter obrigatoriamente **Medium Close-Up (chest up)**, **Medium Shot (waist up)** ou **Close-Up** (em momentos emocionalmente marcantes), com distância focal fixa explícita (ex.: `50mm prime lens at f/2.2` ou `35mm` próximo), rosto e boca claramente visíveis, ângulos variados com continuidade espacial e distância câmera-sujeito constante — **proibindo expressamente planos distantes, corpo inteiro, costas, afastamentos excessivos (`zoom out`/`pull back`) e aproximações bruscas (`rapid push-in`/`crash zoom`) que deformem o rosto ou alterem/espelhem tatuagens**.
  7. **Fidelidade Absoluta ao `CharacterSheet` (`characterSheetIdentity`):** preservação integral de traços faciais, cabelo, barba/fios grisalhos e marcas permanentes/tatuagens no lado anatômico exato (jamais espelhadas, estilizadas, engrossadas ou borradas).
- **Ordem Estrutural Abstrata (Corte Vocal LTX-2.5):**
  ```text
  [SINTAXE ABSTRATA]
  <LIPSYNC_FRAMING_MCU_MS_OR_EMOTIONAL_CU_AND_FIXED_LENS_AT_CONSTANT_DISTANCE> capturing the singer (<CHARACTER_SHEET_FACE_HAIR_BEARD_AND_EXACT_UNMIRRORED_DISTINCTIVE_MARKS>) in <EXACT_SETTING_MATERIALS_AND_DEPTH_FROM_INITIAL_FRAME>, wearing <COMPLETE_APPROVED_WARDROBE_AND_FABRIC_INERTIA>. <MOTIVATED_NATURAL_AND_PRACTICAL_LIGHTING_WITH_KELVIN_AND_REAL_SHADOWS>. He performs with natural, accurate audio-driven lip synchronization, clearly visible unobstructed face and mouth, realistic jaw articulation, visible breath, authentic eye emotion, and restrained facial micro-expressions while <SINGLE_NATURAL_CONTINUOUS_BODY_MOTION_AND_RELAXED_POSTURE>. Preserve strict facial likeness, hair, beard, and anatomical mark fidelity from first frame to last with organic cinema grain and realistic skin texture, keeping stable framing without zoom, rapid push-in, pull-back, or horizontal mirroring.
  ```
- **Proibições Determinísticas Absolutas no LTX-2.5:**
  1. **PROIBIDO qualquer colchete `[` ou `]`** (`[cantor]`, `[cenario]`, `[Verse]`, etc.).
  2. **PROIBIDO transcrever letra, palavras cantadas, título da música, fonemas ou sílabas** — o áudio WAV do corte (`genStart..genEnd`) é o único condutor fonético.
  3. **PROIBIDO `negative prompt`**.
  4. **PROIBIDO movimento de câmera agressivo ou que cause *identity drift*** (`crash zoom`, `dolly zoom`, `rapid push-in`, `aggressive close-up`, órbitas 360°) e **PROIBIDO enquadramento distante/corpo inteiro/costas** em cenas de LipSync (`LTX_LIPSYNC_FRAMING_TOO_DISTANT`).

### 2.3.B. ComfyUI LTX-2.5 — Prompt Cinematográfico de Performance Instrumental (`auditLtx25InstrumentalPrompt`)
- **Motor Exclusivo:** Toda performance instrumental sincronizada (bateria, guitarra, violão, baixo, teclas) utiliza exclusivamente **`ComfyUI LTX-2.5`** (com faixa isolada do instrumento quando disponível ou trecho instrumental limpo preservando duração e timestamps originais). **Proibido usar `Veo 3` para performances instrumentais (`VEO_INSTRUMENTAL_PERFORMANCE_FORBIDDEN`).**
- **7 Eixos Obrigatórios em Todo Prompt Instrumental LTX-2.5 (`auditLtx25InstrumentalPrompt` — meta `7/7`):**
  1. **Cenário e Arquitetura (`setting`):** espaço físico real consistente com a Bíblia Visual e o frame inicial.
  2. **Figurino e Caimento (`wardrobe`):** vestimenta completa do músico respondendo organicamente ao esforço físico da execução.
  3. **Iluminação Motivada (`lighting`):** fontes reais, temperatura de cor (`Kelvin`), reflexos metálicos/madeira naturais no instrumento sem HDR artificial.
  4. **Anatomia Real do Instrumento (`instrumentDetails`):** peças físicas exatas (ex.: bateria — caixa, tons, surdo, bumbo, estantes cromadas, chimbal, pratos de ataque/condução, baquetas de madeira e pedais).
  5. **Biomecânica Musical Sincronizada (`musicianKinematics`):** movimentos naturais, fisicamente plausíveis e rítmicos de braços, punhos, mãos, dedos/baquetas, impacto/oscilação real dos pratos e ação coordenada de pés/tornozelos nos pedais, acompanhando o pulso musical do áudio.
  6. **Óptica e Estabilidade de Câmera (`cameraAndLensSafety`):** lente fixa explícita (`50mm`/`35mm`), enquadramento profissional que mostre músico + zonas ativas do instrumento sem cortes abruptos, sem zoom, sem *rapid push-in* e sem órbita 360°.
  7. **Identidade Permanente do Músico (`musicianIdentity`):** preservação rigorosa da fisionomia, idade, cabelo, barba/cavanhaque e tatuagens da referência permanente da banda, com expressão musical concentrada e **boca naturalmente fechada (sem cantar ou dublar voz)**.
- **Ordem Estrutural Abstrata (Performance Instrumental LTX-2.5):**
  ```text
  [SINTAXE ABSTRATA]
  <PROFESSIONAL_INSTRUMENTAL_FRAMING_AND_FIXED_LENS_AT_CONSTANT_DISTANCE> capturing the <MUSICIAN_ROLE> (<PERMANENT_BAND_MEMBER_FACE_HAIR_FACIAL_HAIR_AND_TATTOOS>) seated/positioned at <EXACT_INSTRUMENT_FINISH_AND_COMPONENTS> inside <APPROVED_LOCATION_SECTOR>, wearing <APPROVED_BAND_WARDROBE>. <MOTIVATED_LIGHTING_WITH_KELVIN_AND_REAL_METAL_WOOD_SPECULARITY>. He plays in organic rhythmic coordination with the audio track, showing realistic alternating motion of arms, wrists, hands, <STICKS_OR_FINGERS>, natural rebound on <DRUMHEADS_OR_STRINGS_OR_KEYS>, subtle bronze shimmer and physical sway of struck cymbals, and coordinated foot/ankle motion on the pedals, with subtle torso groove and focused musical expression, mouth naturally closed without singing. Preserve exact musician identity, tattoos, wardrobe inertia, and instrument geometry at constant distance without zoom or aggressive push-in.
  ```

### 2.4. Google Flow Veo3 — Prompt de Animação de B-Roll (`veoPrompt`)
- **Aplicação:** A partir do frame inicial de B-roll gerado no Flow (`image-to-video`) ou descrição autônoma coerente com a Bíblia Visual, para planos de `4 s` a `8 s`.
- **Ordem Estrutural Abstrata:**
  ```text
  [SINTAXE ABSTRATA]
  <ASPECT_RATIO> cinematic shot in <APPROVED_LOCATION_SECTOR>. <SUBJECT_DESCRIPTION_AND_WARDROBE> performs <SINGLE_MEANINGFUL_SILENT_HUMAN_ACTION_WITH_NARRATIVE_PURPOSE>, mouth naturally closed without singing or speaking. <SINGLE_CONTROLLED_CAMERA_MOVEMENT_AND_LENS>, <MOTIVATED_NATURAL_AND_PRACTICAL_LIGHTING>, authentic physical textures and natural motion.
  ```
- **Proibições Determinísticas no Veo3 (`applyGlobalVeo3RealismPolicy`):**
  - **PROIBIDO `negative prompt`** ou flags não suportadas pela integração real do Google Flow (`--no`, `Negative prompt:`).
  - **PROIBIDO simular canto/fala sincronizada**.
  - **Padrão Global de Realismo Cinematográfico Natural:** Manter atmosfera limpa e transparente, comportamento ambiental fisicamente plausível, preservação do ambiente/composição/materiais do frame inicial e aparência de filmagem profissional real — sem introduzir partículas suspensas artificiais, poeira flutuante decorativa, brasas/faíscas sem fonte, névoa/fumaça artificial, raios volumétricos exagerados ou overlays atmosféricos. Animar apenas elementos que pertencem naturalmente à cena (fenômenos naturais previstos no conceito como chuva, neve, fumaça real de fogueira, poeira de veículo em estrada de terra, névoa natural de montanha ou fumaça de palco planejada são preservados sem contradição).
  - Em planos gerais de performance musical usados como B-roll cinematográfico, manter cantor e banda **juntos e distantes em plano aberto constante**, sem aproximar para close labial.

---

## 3. Diversidade Consecutiva e Dupla Exportação (`JSON` + `TXT`)

1. Cenas vocais consecutivas devem diferir perceptivelmente em pelo menos **3 dimensões** entre: escala de plano, eixo/posição de câmera (`C1..Cn`), comportamento de câmera, ação corporal/setor espacial e recorte luminoso de fundo.
2. Todo planejamento completo de prompts deve ser gravado em `05_Prompts/scene-prompts.json` (estruturado por cena) **e** exportado integralmente em `05_Prompts/scene-prompts-all.txt` (`UTF-8` legível separado por seções: Referências Flow, Frames Iniciais Vocal, LipSync LTX-2.5, Frames Iniciais B-Roll e Animações Veo3).
