# Atlas Studio — "A Primeira Nota"
### Proposta criativa da experiência cinematográfica de primeiro acesso

Status: **proposta para aprovação** · nenhuma geração foi feita · nenhum crédito consumido
Branch: `feat/atlas-cinematic-first-experience` · worktree `C:\Projetos\AtlasStudio-wt-cinematic`

---

## 1. Leitura da identidade atual

O logotipo verdadeiro (`src/renderer/assets/brand/logo-*.png`, `build/icon.png`) já conta a história que o filme precisa contar:

| Elemento do logo | O que significa | Como o filme usa |
|---|---|---|
| **"A" monumental** em ouro escovado com face interna esmeralda | Atlas, o titã que sustenta o mundo; um pico, um palco | A última forma que a luz assume |
| **Órbita** dourada em elipse, cruzando o A | Movimento, trajetória, o mundo girando | A linha de luz do projetor se curva nessa órbita |
| **Forma de onda** dourada dentro do A | O som no coração da marca | Pulsa com a assinatura sonora, nota por nota |
| Wordmark **ATLAS STUDIO** em capitulares serifadas | Clássico, cinematográfico | Entra com o tracking assentando |
| Mapa-múndi com luzes douradas (logo horizontal) | Alcance global | Sutil, no fundo do plate final |

Paleta já presente no produto (`WelcomeSplash`, `WelcomePremiereV2`, `globals.css`):

| Papel | Cor | Uso no filme |
|---|---|---|
| Noite profunda | `#030809` | Sombras e fundo (nunca preto puro `#000`) |
| Fundo do app | `#0D1218` | Cor do primeiro e do último quadro → sem "flash" preto |
| Esmeralda | `#35BF9B` | Luz fria de recorte, gel, reflexos |
| Ouro escovado | `#D8B46E` / `#E6C788` | Luz principal quente, tungstênio, a nota |
| Marfim de realce | `#FFF3D1` | Altas luzes, halation |

Conclusão: a marca é **ouro + esmeralda sobre noite**, clássica e de estúdio — não é "IA neon". O filme deve ser **analógico, físico, tátil**: líquidos, luz de tungstênio, poeira em feixe, papel fotográfico, película. Tecnologia percebida pelo resultado, nunca por clichês.

---

## 2. Conceito

### "A Primeira Nota"
**Tudo começa com um som. E todo som carrega um filme dentro.**

Uma única gota de luz dourada cai sobre uma superfície escura. A vibração dela atravessa o filme inteiro — vira paisagem, vira luz de estúdio, vira fotografia, vira voz, vira cinema — e no fim se curva na órbita do logotipo, voltando para dentro do A como a forma de onda que sempre esteve lá.

O filme é **um único plano-sequência emocional** costurado por *match cuts*: a mesma ondulação concêntrica reaparece em cada ato (gota → dunas → poeira no feixe → revelador fotográfico → ar vibrando na voz → feixe do projetor). Isso dá unidade sem precisar de texto.

### Assinatura (tagline)
Proposta principal (PT-BR, idioma do produto):

> **ATLAS STUDIO**
> *Toda música merece um filme.*

Alternativas: *Do som ao cinema.* · *From sound to cinema.* · *Every song deserves a film.*
A principal é mais emocional e diz exatamente o que o Atlas faz (transforma uma música em clipe). "Do som ao cinema" fica como subtítulo opcional.

### O que evitamos (de propósito)
Robôs, cérebros brilhantes, circuitos, hologramas, HUDs azuis, partículas sem motivo, "rede neural" abstrata, transições de glitch, textos gerados pelo Veo, logotipos gerados pelo Veo.

---

## 3. Roteiro e storyboard — 22 s a 24 fps

A transformação pedida está mapeada 1:1: **Música → Imaginação → Direção artística → Imagem → Performance → Cinema**.

| # | Tempo | Ato | Imagem | Transição para o próximo | Som |
|---|---|---|---|---|---|
| S1 | 0:00–0:03.0 | **Música** | Macro: superfície de líquido negro num prato de aço escuro. Uma gota de luz dourada derretida cai em câmera lenta; o impacto abre anéis concêntricos perfeitos (cimática real — som visível). | Câmera rasante acompanha os anéis | Silêncio de sala → respiração → **uma nota de piano abafado** (Lá grave) + impacto da gota |
| S2 | 0:03.0–0:06.0 | **Imaginação** | As cristas das ondulações viram cristas de dunas de areia negra à noite, em arcos rítmicos até o horizonte, com ouro rasante nas cristas e um crepúsculo esmeralda no horizonte. | *Match cut* de forma (anel → duna) | Pulso grave nasce (72 bpm, "coração"), cordas em drone |
| S3 | 0:06.0–0:09.5 | **Direção artística** | Estúdio de cinema imenso, com névoa. Uma mão fecha as abas de um refletor fresnel de tungstênio antigo; o refletor acende; o feixe atravessa um gel de vidro esmeralda e uma lâmina âmbar e revela um palco vazio com um pedestal de microfone vintage. | Poeira no feixe desacelera | Clunk do interruptor, zumbido do filamento vira nota sustentada |
| S4 | 0:09.5–0:12.5 | **Imagem** | Laboratório fotográfico sob luz de segurança âmbar. Papel fotográfico balança no revelador; o retrato de uma cantora (olhos fechados, inspirando) aparece aos poucos. As ondulações do líquido ecoam a gota de S1. | Os olhos do retrato se abrem → corte | Cliques de obturador viram percussão rítmica |
| S5 | 0:12.5–0:16.0 | **Performance** | Close no palco: a mesma cantora abre os olhos e sustenta uma nota poderosa. Contraluz dourado, recorte esmeralda, névoa, cabelo em movimento sutil, poeira no feixe. *Dolly* em arco lento. | Câmera recua em velocidade | Vocal sem palavras ("ah") sustentado + swell orquestral |
| S6 | 0:16.0–0:19.5 | **Cinema** | O recuo revela que a performance está numa tela gigante de um teatro de cinema antigo, poltronas de veludo vazias, feixe do projetor sobre a plateia. A câmera sobe para dentro do feixe até a lente do projetor → *flare*. | O *flare* vira uma linha horizontal de luz dourada | Matraca do projetor vira o ritmo; tudo sobe |
| S7 | 0:19.5–0:22.0 | **Assinatura** | *(Composição, não Veo)* A linha dourada se curva na **órbita** do logo; o **A verdadeiro** emerge da escuridão com um *sweep* de luz; a forma de onda interna pulsa nota a nota; **ATLAS STUDIO** assenta; tagline aparece. | O logo voa para a posição na tela de boas-vindas (transição compartilhada) | **Assinatura sonora** (4 notas) + sub-impacto + cauda de reverb |

Duração final ajustável entre 18 e 24 s na edição (cada ato tem margem de ±0,5 s).

### Por que S7 não é gerado no Veo
Logotipo e tipografia não podem ser gerados por IA (deformam). O ato final é uma **composição programada** com o arquivo real do logo — a mesma composição roda:
- **ao vivo no app**, sincronizada com o vídeo (nítida em qualquer resolução, e o logo vira o elemento da tela de boas-vindas sem corte);
- **renderizada quadro a quadro** para o master (Chromium headless com tempo determinístico → sequência PNG → ffmpeg).

Uma única fonte de verdade para o app e para o master.

### Interface real
O filme não mostra a interface. A "revelação" da interface é a **própria tela de boas-vindas ao vivo**, que nasce sobre o último quadro — é mais forte que uma captura e é 100% real. Se em algum momento quisermos um *beat* com a interface dentro do filme (ex.: na tela do cinema em S6), usamos **captura real** do Atlas rodando num perfil descartável.

---

## 4. Direção de fotografia (bíblia visual)

- **Câmera e lente (linguagem dos prompts):** cinema digital de grande formato, lentes anamórficas antigas, desfoque oval, *flares* horizontais discretos; profundidade de campo rasa.
- **Movimento:** lento e intencional — *dolly*, arco, rasante macro. Nada de *shake*. Câmera lenta em S1, S3 (poeira), S5.
- **Luz:** tungstênio dourado como luz principal (3200 K); esmeralda só como recorte/gel; névoa volumétrica; contraste alto, sombras ricas sem esmagar.
- **Textura:** grão fino de 35 mm e *halation* nas altas luzes, adicionados **na pós** (uniformes entre todos os planos).
- **Enquadramento:** 16:9 (o que o Veo entrega e o que preenche a janela). Ação principal dentro da área segura central de 70%, porque o app usa `object-fit: cover` em qualquer proporção de janela.
- **Cor final:** LUT própria "Atlas Noir" (criada na pós): sombras puxadas para `#030809`, ouro protegido, esmeralda saturação controlada, pele natural.
- **Personagem:** uma cantora fictícia (fim dos 20 anos, cabelo escuro cacheado, roupa preta simples, sem joias de marca). Não é pessoa real nem artista do catálogo. A mesma ficha de personagem é usada como ingrediente em S4 e S5 para manter identidade.

---

## 5. Prompts profissionais

Fluxo de geração: **quadro-chave no Nano Banana (0 crédito) → Veo imagem-para-vídeo com quadro inicial (e final, quando há *match cut*)**. Isso trava o visual e reduz retrabalho pago.

Sufixo comum de estilo (anexado a todos):
> Cinematic, shot on a large-format digital cinema camera with vintage anamorphic lenses, shallow depth of field, oval bokeh, subtle horizontal lens flare, warm 3200K tungsten key light in brushed gold, cool emerald green rim light, deep teal-black shadows, volumetric haze, high contrast, rich blacks, natural skin, photorealistic, physical practical lighting. No text, no letters, no logos, no watermarks, no subtitles, no UI, no robots, no holograms, no neon, no glitch.

**Ficha da personagem (Nano Banana Pro, 4 variações):**
> Character reference sheet of a fictional female singer in her late 20s, dark curly shoulder-length hair, warm brown skin, expressive face, simple black long-sleeve top, no jewelry, neutral dark studio background, front view, three-quarter view and profile, soft gold key light. Photorealistic.

**S1 — Música.** Quadro-chave:
> Extreme macro top-down view of a perfectly still pool of black liquid in a dark brushed-steel dish, a single droplet of molten liquid gold light suspended just above the surface, faint emerald reflection along the dish rim, darkness all around.

Veo (início = quadro-chave):
> Extreme macro, ultra slow motion. The droplet of molten gold light falls and touches the black liquid; the impact sends perfect concentric standing-wave rings outward like cymatic patterns, gold light dancing on each crest. The camera slowly lowers and begins to glide across the rings. Audio: near silence, a soft breath, one deep resonant felt-piano note, a delicate liquid impact. No music other than the single note.

**S2 — Imaginação.** Quadro inicial = último quadro de S1; quadro final:
> Low aerial view gliding over an endless landscape of black sand dunes at night, the dune crests form rhythmic concentric arcs like sound waves, each crest lit by a thin line of gold light, emerald twilight glow on the far horizon, stars faint, mist in the valleys.

Veo:
> The camera glides low across the rippling surface, which seamlessly becomes vast black sand dunes whose crests form rhythmic concentric arcs. Gold light runs along each crest, emerald twilight on the horizon. Smooth forward drone motion, slow. Audio: low wind, a deep heartbeat-like sub pulse beginning.

**S3 — Direção artística.** Quadro-chave:
> A vast dark film soundstage filled with soft haze, in the foreground a vintage tungsten fresnel spotlight with barn doors, a person's hand and forearm in a dark sleeve resting on the barn doors, a sheet of emerald glass gel and a sheet of amber glass in front of the lamp, far away an empty stage with a single vintage microphone stand.

Veo:
> The hand closes the barn doors to shape the light, then the fresnel ignites with a warm glow; the beam passes through the emerald and amber glass and cuts through the haze, revealing the empty stage and the vintage microphone stand. Dust drifts slowly in the beam. Slow push-in. Audio: a heavy mechanical switch clunk, a low filament hum, dust silence.

**S4 — Imagem.** Quadro-chave (ingrediente: ficha da personagem):
> Photographic darkroom under amber safelight, close-up of a sheet of photographic paper submerged in a developer tray, gentle ripples on the liquid surface, a black-and-white portrait of the singer beginning to appear: eyes closed, head slightly tilted up, mid-breath, deep shadows.

Veo:
> The tray rocks gently; concentric ripples cross the liquid; the portrait of the singer slowly develops from white to full tonal depth. In the last second her eyes open. Slow top-down push-in. Audio: soft liquid sloshing, distant camera shutter clicks in rhythm.

**S5 — Performance.** Quadro inicial (ingrediente: ficha da personagem):
> Close-up of the singer on a concert stage at night, eyes closed, about to sing, strong gold tungsten backlight creating a halo in her curly hair, emerald rim light on her cheek, haze and floating dust in the beams, vintage microphone just below frame.

Veo:
> She opens her eyes and sings a single powerful sustained open note, chest rising, hair moving slightly in a stage breeze, emotion building. The camera slowly arcs around her in a smooth dolly move, dust glittering in the gold backlight. Audio: a powerful sustained wordless female vocal note "ah", stage room reverb.

**S6 — Cinema.** Quadro-chave:
> A grand old cinema theater, rows of empty red velvet seats seen from behind, a giant screen showing the singer in close-up singing in gold and emerald light, a dusty projector beam crossing above the seats from the projection booth, ornate dark architecture.

Veo:
> The camera pulls back fast from the screen across the empty velvet seats, then rises and turns into the dusty projector beam, travelling up the beam toward the projector lens until the lens fills the frame with a warm horizontal anamorphic flare that becomes a thin horizontal line of gold light on darkness. Audio: rhythmic film projector clatter building, a rising orchestral swell.

**S7 — Plate de fundo** (Nano Banana, 0 crédito; também vira o fundo da tela de boas-vindas):
> Deep teal-black void with very subtle volumetric haze, faint floating dust particles, a soft warm gold glow rising from below the frame, faint world-map city lights barely visible in the darkness at the edges, empty center, minimal, elegant.

---

## 6. Trilha original e sound design

### Assinatura sonora da marca — "Órbita"
Quatro notas ascendentes, **Lá – Mi – Si – Dó#** (Lá maior com 9ª, sensação lídia, luminosa), em piano abafado + sino dourado (síntese FM) + *sub* de 30 Hz no impacto, cauda de reverb de 3 s. Duração 2,2 s. Uma versão curta (1,2 s, duas notas) fica disponível para eventos do app no futuro (não será ligada agora).
A forma de onda dentro do A acende **uma barra por nota** — som e marca sincronizados.

### Arco da trilha (22 s)
1. **0–3 s** silêncio de sala, respiração, a nota Lá isolada.
2. **3–9,5 s** pulso grave de "coração" a 72 bpm, drone de cordas em Lá, ar.
3. **9,5–12,5 s** cliques de obturador viram percussão; o pulso acelera.
4. **12,5–16 s** vocal sustentado + swell — o clímax emocional.
5. **16–19,5 s** matraca do projetor vira ritmo, tudo sobe (*riser*).
6. **19,5–22 s** corte seco para silêncio de 6 quadros → **assinatura sonora** → cauda.

### Fontes de áudio — 3 camadas
| Camada | Origem | Direitos |
|---|---|---|
| Trilha e assinatura | **Composição original sintetizada localmente** (Python/numpy + convolução de reverb): drones, pulso, piano aditivo, sinos FM, *risers*, impactos | 100% própria, zero licença |
| Foley/SFX | Áudio nativo dos clipes Veo (gota, interruptor, revelador, projetor), extraído e limpo | Gerado na conta do usuário |
| Vocal de S5 | Áudio nativo do Veo de S5 (se a qualidade for boa) ou vocal sintetizado/pad vocal | Gerado / próprio |

Honestidade técnica: a trilha sintetizada fica no nível "design sonoro cinematográfico" (drones, pulsos, sinos, impactos), não orquestra real. **Upgrade opcional:** como o Atlas é um estúdio musical, você pode compor/produzir a trilha na sua ferramenta preferida seguindo este mapa de tempos; eu entrego o *cue sheet* com marcações de quadro e faço a mixagem final.

### Mix
Estéreo 48 kHz/24 bit, −18 LUFS integrado, pico real −1 dBTP (volume confortável para um app, sem susto). Stems separados no master (trilha, SFX, vocal, assinatura).

---

## 7. Experiência de primeiro acesso

### Fluxo
```
login (1º acesso do perfil)
  └─► FILME (22 s)                 [Pular · Som · Esc/Enter]
        └─► S7 ao vivo: logo + tagline
              └─► logo voa para o topo → "SALA DE ESTREIA" (boas-vindas)
                    ├─ Nova produção com IA        → MUSIC_AI_STUDIO_PATH (Clipe com IA)
                    ├─ Nova produção manual        → /editor
                    ├─ Cadastrar artista           → /canais (identidade do artista)
                    ├─ Integrações (detectadas)    → só o que falta
                    ├─ Abrir projeto existente     → recentes
                    └─ Conhecer o Atlas            → ProductTour existente
                          └─► Atlas normal
```

### Sala de estreia (tela de boas-vindas)
- Fundo = o **mesmo plate** do último quadro do filme (pixel a pixel) → zero corte, zero tela preta.
- Saudação com o nome do perfil; seis cartões de ação com ícones `lucide-react` já usados no app.
- **Painel de integrações inteligente:** detecta em paralelo, com tempo limite curto e sem bloquear a tela: Codex (`useCodexAuth`), Antigravity, Google Flow/FlowPilot (saúde), ComfyUI/RunPod, LipSync QC, sincronização da conta. Mostra ✓ *Pronto* no que já funciona e oferece **Configurar** só no que falta. Nunca pede de novo o que já está configurado.
- Onboarding **opcional**: "Agora não" leva direto ao Atlas; a sala pode ser reaberta em Configurações.

### Comportamento
| Requisito | Solução |
|---|---|
| Só no 1º acesso ao perfil | Chave por usuário `atlas.firstExperience.v1:<userId>` em `localStorage` (mesmo padrão de `welcomeVisibility.ts`; nenhum banco alterado) |
| Pular imediatamente | Botão "Pular" visível desde o quadro 0; Esc, Enter, Espaço; clique |
| Controle de som | Botão Som ligado/desligado (tecla M), preferência lembrada |
| Movimento reduzido | `prefers-reduced-motion`: sem autoplay; quadro-chave estático + logo + botão "Assistir abertura" opcional → sala |
| Rever depois | Configurações → "Rever abertura cinematográfica" |
| Próximos acessos | Fluxo atual intocado (splash nativo + `WelcomeSplash` diário) |
| Tempo de inicialização | Componente em *chunk* separado com `lazy()` (como os atuais); vídeo só é lido quando vai tocar; nenhuma mudança no splash nativo nem no processo principal além de servir o arquivo |
| Offline | Vídeo, pôster, fonte e plate empacotados em `extraResources/intro/` |
| Falha de vídeo | `error`, codec ausente ou sem progresso em 1,5 s → pôster estático + logo → sala → Atlas abre normalmente |
| Sem telas pretas | 1º quadro = cor de fundo do app `#0D1218`; `poster` no `<video>`; *crossfade* para o plate; fundo da janela já é escuro |
| Acessibilidade | `role="dialog"`, foco gerenciado, legendas descritivas opcionais (`.vtt`), contraste AA na sala, tudo por teclado |

### Precedência com as aberturas atuais
`Filme (1º acesso)` > `WelcomePremiereV2` > `WelcomeSplash diário` > `ProductTour`. No 1º acesso, o filme substitui a première e o splash daquele dia; o tour vira o cartão "Conhecer o Atlas".

---

## 8. Qualidade técnica e entregáveis

| Entregável | Especificação |
|---|---|
| **Master** | 1920×1080 (ou 3840×2160 se o plano do Flow oferecer o upscale 4K), 24 fps, ProRes 422 HQ + WAV 48k/24 + stems + EDL/cue sheet. Fica fora do repositório (`C:\Projetos\AtlasStudio-Brand\master\`) |
| **App** | H.264 High 1080p24, ~6 Mbps, AAC 192k, *faststart* → ~16 MB. Decodificação por hardware em praticamente qualquer PC Windows |
| Pôster | AVIF + JPG do 1º e do último quadro (~150 KB) |
| Plate da sala | AVIF 2560 px (~200 KB) |
| Fonte da tagline | Cinzel (OFL, capitulares no estilo do wordmark), local |
| Legendas descritivas | `intro.pt-BR.vtt` |

Aumento estimado do instalador: **~17 MB**.

---

## 9. Custos de geração (Google Flow via FlowPilot)

Preços do FlowPilot (out/2026): Nano Banana = **0 crédito**; Veo 3.1 Lite = 10; **Veo 3.1 Fast = 20**; Veo 3.1 Quality = 100 por clipe de 8 s; download com upscale = 0 no Google AI Pro. O Atlas já usa "Veo 3.1 Lite [Lower Priority]" com 0 crédito, mas a fila dele estourou 30 min em 12 de 18 jobs em 30/11.

| Etapa | Modelo | Qtde | Créditos |
|---|---|---|---|
| Ficha da personagem | Nano Banana Pro | 4 | 0 |
| Quadros-chave S1–S6 + plate S7 | Nano Banana Pro / 2.1 | ~40 (7 × 4 variações + refações) | 0 |
| Rascunhos de movimento | Veo 3.1 Lite [Lower Priority] | 6–12 | 0 (fila lenta) |
| **Finais** | **Veo 3.1 Fast** | 6 planos × 2 tomadas = 12 | **240** |
| Margem para refação | Veo 3.1 Fast | até 3 | 60 |

| Pacote | O que inclui | Teto de créditos |
|---|---|---|
| **Zero** | Tudo em Nano Banana + Veo Lite [Lower Priority] | **0** (qualidade e prazo incertos) |
| **Recomendado** | Rascunhos gratuitos + finais em Veo 3.1 Fast | **300** |
| Premium | Recomendado + S5 e S1 em Veo 3.1 Quality (2 tomadas cada) | **700** |

Regras de proteção: saldo real lido em `GET /credits` antes de começar; o limite por job do FlowPilot (20) fica como está — clipes Quality (100) só com sua autorização explícita por job; registro de créditos por plano; **parar e perguntar** se o teto aprovado for atingido.
Áudio, edição, cor, composição do logo e implementação: custo zero (local).

---

## 10. Isolamento e coordenação com o Flow

- Tudo nesta branch/worktree; checkout principal, LTX-2.3/2.5, pipeline de produção, bancos e configurações **não são tocados**.
- **Projeto separado no Flow:** "Atlas Studio — Identidade · A Primeira Nota", criado pelo próprio FlowPilot (`newProject`) no primeiro job.
- **Fila:** o FlowPilot é um serviço único e serial. Antes de cada envio, aguardar ociosidade (`GET /jobs`, mesma regra de `flowPilotIdleGate.ts`), nunca cancelar nem passar na frente de jobs de produção, enviar em lotes pequenos (1 job por vez).
- **Hoje o FlowPilot está desligado** (porta 47820 sem resposta). Não o iniciarei sem sua autorização, para não competir com o Beta (que gerencia o FlowPilot).
- Arquivos baixados ficam em `C:\Projetos\AtlasStudio-Brand\` (fora do repositório); só as versões finais otimizadas entram no app.

---

## 11. Plano de execução após aprovação

1. **Quadros-chave (0 crédito)** → folha de contato para sua aprovação (*checkpoint* visual).
2. **Rascunhos de movimento (0 crédito)** + animatic com a trilha provisória.
3. **Finais Veo** dentro do teto aprovado.
4. **Pós:** montagem, *speed ramps*, LUT "Atlas Noir", grão/halation, composição S7, trilha, mix, master.
5. **Encodes** do app, pôster, plate.
6. **Implementação:** `CinematicIntro`, `PremiereRoom` (sala), detecção de integrações, preferência por perfil, item em Configurações, fallback, movimento reduzido; testes Vitest.
7. **Teste com perfil descartável** (userData temporário), em 1366×768, 1920×1080 e 2560×1440; verificação de quadro preto e de tempo de inicialização.
8. Commits locais. Sem release, sem push.

## 12. Decisões pendentes
1. Aprovar o conceito "A Primeira Nota" e a tagline *Toda música merece um filme.*
2. Pacote de créditos: Zero / **Recomendado (300)** / Premium (700).
3. Trilha: sintetizada localmente (recomendado) ou composta por você.
4. Perfis que já existem também veem o filme uma vez, ou só perfis novos?
5. Autorização para iniciar o FlowPilot quando o Beta não estiver gerando.
