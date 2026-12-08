# Abertura "Mergulho" (07/12/2026, em uso)

Substitui "A Primeira Nota", que foi considerada fraca e genérica e tinha a paleta antiga. 13 s, 1080p, 60 fps, 120 bpm,
renderizada na GPU local a partir dos planos que já existiam em `AtlasStudio-Brand`: nenhuma geração nova.

| Tempo | Cena |
|---|---|
| 0 a 2 s | faísca acende as colunas de som |
| 2 a 4 s | mergulho na cidade de colunas |
| 4 a 5,5 s | túnel de clipes |
| 5,5 a 8 s | telas dentro de telas, até a cantora no cinema |
| 8 a 8,5 s | sucção e silêncio |
| 8,5 a 10,5 s | explosão em que cada partícula é um pixel da logo |
| 10,5 a 13 s | a marca trava: "Toda música merece um filme." |

Refazer, na raiz do repositório:

1. `python scripts/cinematic/brand/recolor_luz_ambiente.py`: LUTs de cor (ver o cabeçalho do arquivo).
2. `python scripts/cinematic/abertura/preparar.py`: recorta e recolore os planos.
3. `python scripts/cinematic/abertura/trilha.py`: trilha sintetizada.
4. `electron scripts/cinematic/abertura/render.cjs --media <pasta> --audio <wav> --out <mp4>`: filme final.
5. `python scripts/cinematic/brand/build_marks.py`: ícone do app e logotipos a partir da marca limpa.

`FIRST_EXPERIENCE_VERSION = 2` apresenta o filme novo uma vez a quem já tinha visto o anterior. O arquivo
`a-primeira-nota.mp4` continua no repositório só como mídia de exemplo de três testes. O restante deste documento é o
histórico do filme anterior.

# A Primeira Nota — status de produção

Branch `feat/atlas-cinematic-first-experience` · worktree `C:\Projetos\AtlasStudio-wt-cinematic`
Arquivos brutos e masters fora do repositório: `C:\Projetos\AtlasStudio-Brand\`

## Aprovações do usuário (01/12)
- Conceito "A Primeira Nota"; identidade ouro escovado + esmeralda + noite profunda; logotipo verdadeiro.
- Assinatura: **ATLAS STUDIO — Toda música merece um filme.**
- Abertura uma vez para **todos** os perfis, inclusive os existentes; pular imediato; rever nas configurações.
- Gratuitos primeiro; **Veo 3.1 Fast com teto de 120 créditos adicionais**; Quality só com autorização específica.
- FlowPilot pode ser iniciado quando ocioso. Download da Instrument Serif (OFL) autorizado.
- Logotipo: procurar o original; se não existir, versão em alta fiel, sem redesenho sem aprovação.

## Filme v1 (24 s, 24 fps)
| Plano | Fonte | Trecho usado | Observação |
|---|---|---|---|
| S1 Música | Veo V1 (início = gota suspensa, fim = anéis), 1080p do Flow | 0,4 s → 3,4 s | impacto no som da gota (1,10 s) |
| S2 Imaginação | Veo V2, 720p ampliado | 0 → 3 s | depois de 3 s as dunas achatam |
| S3 Direção artística | Veo V3, 720p ampliado | 0 → 3,5 s | depois a câmera se perde |
| S4 Imagem | Veo V4 a partir do retrato refeito com a identidade do S5 | 4,8 → 7,8 s | olhos abrem no fim; artefato em 0,7–1,3 s evitado |
| S5 Performance | Veo V5, 1080p do Flow | 0,2 → 3,7 s | mesma identidade do S4 |
| S6 Cinema | Veo V6 (início = close da tela com o quadro real do S5, fim = teatro) | 0 → 3,5 s | continuidade S5 → S6 corrigida |
| S7 Assinatura | composição do logo verdadeiro (`endCardComposition.ts`) | 19,5 → 24 s | pó dourado, flare, aproximação |

Montagem: `scripts/cinematic/film/build_film.py` com `docs/cinematic/film-edl-final.json` (16:9, master ProRes 422 HQ)
e `film-edl-vertical.json` (9:16).

## Créditos do Flow
- Antes da autorização (Nano Banana Pro): 55. Débitos atrasados de Nano Banana 2.1 com 4 saídas: 40 + 15.
- Orçamento de 120: **90 gastos** (detalhe em `FLOW_CUSTO_REAL.md`). Restam 30.
- Proteção permanente: `src/shared/flowRealCostGuard.ts` + testes; integração ao pipeline do Atlas proposta, não aplicada.

## Logotipo
- Não existe original do logo atual acima de 872 px (busca em C:\Projetos, D:\, Downloads, Desktop, Documentos,
  Imagens e OneDrive). `D:\meus Projetos\imagens atlas` tem versões antigas e diferentes da marca (prateada/neon).
- Versão ampliada 4x por reamostragem fiel (`scripts/cinematic/brand/upscale_logo.py`), sem IA e sem redesenho;
  usada no filme. Aguarda aprovação do usuário como arquivo oficial de alta resolução.

## Experiência no app (filme v1 aprovado em 01/12)
- `src/renderer/components/cinematic/CinematicFirstExperience.tsx` + `cinematic.css`: filme → passagem → Sala de Estreia.
  - Filme: som ligado por padrão (preferência lembrada, tecla M), "Pular" visível desde o 1º quadro (Esc, Enter, Espaço),
    barra de progresso discreta. Nasce da cor de fundo da janela (#0D1218); o plate da sala fica por baixo desde o início.
  - Passagem: o último quadro vira interface (plate + logo + tagline em DOM, posicionados por `endCardLayout`, a mesma
    geometria da composição); o vídeo dissolve e o som baixa em 450 ms; o logo voa para o cabeçalho.
  - Sala de Estreia: programa em três atos (Produzir com IA, Produzir à mão, Apresentar um artista), "Ficha técnica"
    com as integrações detectadas somente leitura (Codex, Antigravity, Google Flow, RunPod: "Pronto" ou "Configurar"),
    "Em cartaz" com até 3 projetos recentes, "Conhecer o Atlas em 2 minutos" (tour existente), "Entrar no Atlas".
  - Alternativas: movimento reduzido → imagem final estática com "Assistir abertura"/"Entrar"; erro, codec ausente,
    travamento de 1,5 s ou vídeo que não começa em 2,5 s → passagem estática e sala. O Atlas nunca fica preso.
- `src/renderer/lib/firstExperience.ts` (+ 6 testes): uma vez por perfil, inclusive existentes (chave local por usuário,
  nenhum banco alterado); som; geometria `cover`; detector de travamento.
- `App.tsx`: precedência sobre a première 2.0, a saudação do dia, o tour e o modal do Codex; ao sair marca a abertura,
  a première e a saudação do dia como vistas; o tour só abre se escolhido na sala.
- Configurações → Introdução → "Rever a abertura".
- Assets offline (`src/renderer/assets/intro`): filme H.264 1080p 16,7 MB, quadro final 108 KB, plate 77 KB,
  lockup WebP 254 KB; fonte Instrument Serif local (OFL).

## Verificação
- Prévia no navegador (API simulada): filme, passagem e sala em 800×692, 1366×768 e 1440×900; encaixe do logo DOM sobre o
  último quadro conferido com contorno calculado; movimento reduzido; falha de reprodução → sala em 0,75 s.
- Electron 37 (Chromium 138): H.264 1920×1080 com 0 quadros perdidos, AAC decodificado, autoplay com som permitido.
- App com **perfil descartável** (pasta temporária): tela de login utilizável em 2,8–3,1 s, 0 erros de console.
  O filme em si só aparece depois do login (conta Supabase), que não foi automatizado: não digito senhas.
- Bundle principal do renderer: 548.781 bytes (build unificada: 548.729). A abertura é um chunk à parte (10 KB JS + 8 KB CSS).

## Pendências
- ~~Teste logado final pelo usuário num perfil descartável~~ — feito pelo usuário em 01/12: aprovado ("ficou ok").
- Aprovação da ampliação 4x do logo como arquivo oficial.
- Integração da proteção de custo real ao pipeline de produção do Flow (decisão separada).
