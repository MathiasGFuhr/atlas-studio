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

## Pendências
- Aprovação do filme v1 e da ampliação do logo.
- Implementação da experiência no app (filme, transição para a Sala de Estreia, integrações detectadas, rever nas
  configurações, movimento reduzido, fallback) e teste com perfil descartável.
- Trilha: refinar a mixagem sobre a imagem final, se o usuário pedir.
