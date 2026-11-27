# PROMPT_ENGINE — Engenharia Determinística para Google Flow, ComfyUI LTX-2.5 e Veo3

- **Versão:** `2.2.0` (Revisão 27/11/2026 — Padrão definitivo ComfyUI LTX-2.5 com 7 eixos cinematográficos)
- **Escopo:** Conhecimento profissional compartilhado universal
- **Alinhamento com Documento Mestre:** Seções `09`, `10`, `11` + Validadores determinísticos em código (`auditLtx25CinematicPrompt`)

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
- **Regras Determinísticas (`validateScenePromptsDeterministic`):**
  - Citar **apenas** tags `[tag]` declaradas em `linkedReferences` daquela cena.
  - **Zero `negative prompt`** (`Negative:`, `--no`, `avoid ...` como bloco negativo).
  - **Zero tipografia/texto diegético** (sem letreiros com nomes, títulos, marcas d'água ou estampas escritas).
  - Nas cenas vocais (`vocal_lipsync`), rosto e lábios 100% livres (microfone posicionado abaixo/lateralmente à linha labial; mãos fora da frente da boca).

### 2.3. ComfyUI LTX-2.5 — Prompt Cinematográfico de Animação Sincronizada ao Áudio (`ltxPrompt`)
- **Idioma e Profundidade:** Inglês cinematográfico altamente detalhado (`120–240` palavras em **um único parágrafo contínuo no tempo presente**), escrito especificamente para o pipeline **LTX-2.5 IA2V** (`Enable Prompt Enhance: false`), descrevendo com riqueza física e óptica a continuidade exata a partir do frame inicial aprovado.
- **7 Eixos Obrigatórios em Todo Prompt LTX-2.5 (`auditLtx25CinematicPrompt` — meta `7/7`):**
  1. **Cenário e Arquitetura (`setting`):** materiais, profundidade espacial, elementos de primeiro e segundo plano exatamente fiéis ao frame inicial e à planta da Bíblia Visual.
  2. **Figurino e Inércia de Tecido (`wardrobe`):** descrição completa de peças, caimento, gola aberta e resposta física natural dos tecidos ao passo/respiração (sem textos ou logos).
  3. **Iluminação Motivada e Atmosfera (`lighting`):** fontes físicas reais, temperatura de cor (`Kelvin`), direção da luz principal, práticos de fundo e ausência de brilho plástico/HDR.
  4. **Interpretação Vocal e Microexpressões (`vocalExpression`):** sincronização labial natural conduzida exclusivamente pelo áudio, abertura orgânica de mandíbula/lábios, respiração no tórax/pescoço, foco emocional verdadeiro do olhar e microexpressões sutis.
  5. **Movimentação Corporal Natural (`bodyMotion`):** único deslocamento ou mudança postural orgânica por corte (cadência do passo, peso corporal, ombros/mãos relaxados, ritmo natural de cabeça) sem gestos mecânicos ou mãos cruzando a boca.
  6. **Enquadramento, Lente e Movimento Controlado de Câmera (`cameraAndLensSafety`):** distância focal fixa explícita (ex.: `35mm prime lens at f/2.2`), escala de plano estável e movimento suave rigorosamente controlado (ex.: *steady backward dolly matching walking pace at constant camera-to-subject distance*), **proibindo expressamente aproximações bruscas, zooms, órbitas ou mudanças de escala que distorçam o rosto ou tatuagens**.
  7. **Fidelidade Absoluta ao `CharacterSheet` (`characterSheetIdentity`):** preservação integral de traços faciais, cabelo, barba/fios grisalhos e marcas permanentes/tatuagens no lado anatômico exato (jamais espelhadas, estilizadas, engrossadas ou borradas).
- **Ordem Estrutural Abstrata (Corte Vocal LTX-2.5):**
  ```text
  [SINTAXE ABSTRATA]
  <SHOT_SCALE_AND_FIXED_LENS_WITH_CONTROLLED_CAMERA_BEHAVIOR_AT_CONSTANT_DISTANCE> capturing the singer (<CHARACTER_SHEET_FACE_HAIR_BEARD_AND_EXACT_UNMIRRORED_DISTINCTIVE_MARKS>) in <EXACT_SETTING_MATERIALS_AND_DEPTH_FROM_INITIAL_FRAME>, wearing <COMPLETE_APPROVED_WARDROBE_AND_FABRIC_INERTIA>. <MOTIVATED_NATURAL_AND_PRACTICAL_LIGHTING_WITH_KELVIN_AND_REAL_SHADOWS>. He performs with natural, accurate audio-driven lip synchronization, realistic jaw articulation, visible breath, authentic eye emotion, and restrained facial micro-expressions while <SINGLE_NATURAL_CONTINUOUS_BODY_MOTION_AND_RELAXED_POSTURE>. Preserve strict facial likeness, hair, beard, and anatomical mark fidelity from first frame to last with organic cinema grain and realistic skin texture, keeping stable framing without zoom, rapid push-in, or horizontal mirroring.
  ```
- **Proibições Determinísticas Absolutas no LTX-2.5:**
  1. **PROIBIDO qualquer colchete `[` ou `]`** (`[cantor]`, `[cenario]`, `[Verse]`, etc.).
  2. **PROIBIDO transcrever letra, palavras cantadas, título da música, fonemas ou sílabas** — o áudio WAV do corte (`genStart..genEnd`) é o único condutor fonético.
  3. **PROIBIDO `negative prompt`**.
  4. **PROIBIDO movimento de câmera agressivo ou que cause *identity drift*** (`crash zoom`, `dolly zoom`, `rapid push-in`, `aggressive close-up`, órbitas 360°). A câmera jamais deve aproximar o suficiente para distorcer rosto, barba ou tatuagens.

### 2.4. Google Flow Veo3 — Prompt de Animação de B-Roll (`veoPrompt`)
- **Aplicação:** A partir do frame inicial de B-roll gerado no Flow (`image-to-video`) ou descrição autônoma coerente com a Bíblia Visual, para planos de `4 s` a `8 s`.
- **Ordem Estrutural Abstrata:**
  ```text
  [SINTAXE ABSTRATA]
  <ASPECT_RATIO> cinematic shot in <APPROVED_LOCATION_SECTOR>. <SUBJECT_DESCRIPTION_AND_WARDROBE> performs <SINGLE_MEANINGFUL_SILENT_HUMAN_ACTION_WITH_NARRATIVE_PURPOSE>, mouth naturally closed without singing or speaking. <SINGLE_CONTROLLED_CAMERA_MOVEMENT_AND_LENS>, <MOTIVATED_NATURAL_AND_PRACTICAL_LIGHTING>, authentic physical textures and natural motion.
  ```
- **Proibições Determinísticas no Veo3:**
  - **PROIBIDO `negative prompt`**.
  - **PROIBIDO simular canto/fala sincronizada**.
  - Em planos gerais de performance musical usados como B-roll atmosférico, manter cantor e banda **juntos e distantes em plano aberto constante**, sem aproximar para close labial.

---

## 3. Diversidade Consecutiva e Dupla Exportação (`JSON` + `TXT`)

1. Cenas vocais consecutivas devem diferir perceptivelmente em pelo menos **3 dimensões** entre: escala de plano, eixo/posição de câmera (`C1..Cn`), comportamento de câmera, ação corporal/setor espacial e recorte luminoso de fundo.
2. Todo planejamento completo de prompts deve ser gravado em `05_Prompts/scene-prompts.json` (estruturado por cena) **e** exportado integralmente em `05_Prompts/scene-prompts-all.txt` (`UTF-8` legível separado por seções: Referências Flow, Frames Iniciais Vocal, LipSync LTX-2.5, Frames Iniciais B-Roll e Animações Veo3).
