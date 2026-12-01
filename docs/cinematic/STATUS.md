# A Primeira Nota — status de produção

Branch `feat/atlas-cinematic-first-experience` · worktree `C:\Projetos\AtlasStudio-wt-cinematic`
Arquivos brutos e masters fora do repositório: `C:\Projetos\AtlasStudio-Brand\`

## Aprovado pelo usuário (01/12)
- Conceito "A Primeira Nota"; identidade ouro escovado + esmeralda + noite profunda; logotipo verdadeiro.
- Assinatura oficial: **ATLAS STUDIO — Toda música merece um filme.**
- Abertura exibida uma vez para **todos** os perfis, inclusive os existentes; pular imediato; rever nas configurações.
- Priorizar modelos gratuitos do Flow; modelo pago só com custo apresentado e autorização.
- FlowPilot pode ser iniciado quando ocioso, sem interferir nas produções.
- Trilha original cinematográfica; materiais para site, trailer, YouTube e redes.

## Flow (projeto "Atlas Studio — Identidade · A Primeira Nota", id `91eaae14-7944-47b3-982b-d76004062174`)
- FlowPilot iniciado às 15:15 UTC a partir de `C:\Projetos\FlowPilot-v015` com o hook `selector-v6` do build do Beta
  (`AtlasStudio-wt-unified`), mesma forma de lançamento do Atlas. Fila estava ociosa (último job às 06:49 UTC).
- **Custo não previsto:** Nano Banana Pro (4 saídas) baixou o saldo real em 55 créditos ao todo (10.236 → 10.181)
  em 5 jobs, embora o catálogo do FlowPilot o liste como 0 e o próprio FlowPilot registre `credits: 0`.
  Corrigido: troca para **Nano Banana 2.1** (medido: 4 saídas, custo real 0) e trava de saldo real no
  `flowpilot-brand.mjs` (lê o painel do Flow antes/depois de cada job e interrompe se cair).
- Catálogo em 01/12: Veo 3.1 Lite 5 cr · **Veo 3.1 Fast 10 cr e Quality 100 cr saem do Flow em 5/12** ·
  Veo 3.1 Lite [Lower Priority] 0 cr · Omni 1.2 Flash 12 cr · modelos de vídeo listados **sem áudio**.

## Entregas desta etapa
| Item | Onde |
|---|---|
| Quadros-chave r1 | `AtlasStudio-Brand\keyframes\r1\` (+ `ledger.jsonl` com custo real por job) |
| Trilha provisória (24 s, −17,8 LUFS, pico −4,3 dBFS, LRA 14) + stems + cue sheet | `AtlasStudio-Brand\audio\provisional\` |
| Assinatura "Órbita" (WAV/MP3/Opus) | `AtlasStudio-Brand\kit\audio\` |
| Camadas transparentes do logo verdadeiro | `AtlasStudio-Brand\brand\logo\` |
| Final do logo (16:9, 9:16, 1:1, vídeo e still) | `AtlasStudio-Brand\kit\video\`, `kit\stills\` |
| Animatic v2 | `AtlasStudio-Brand\animatic\` |

## Pendências
- Arquivo original do logotipo em alta resolução (vetor ou PNG ≥ 3000 px): o maior oficial tem 872 px; o final em
  4K e os materiais de site ficam limitados a ele.
- Fonte Instrument Serif empacotada localmente (OFL) para o app abrir offline.
- Vídeo dos planos (Veo): decidir entre gratuito (Lite Lower Priority, fila lenta) e pago antes de 5/12.
