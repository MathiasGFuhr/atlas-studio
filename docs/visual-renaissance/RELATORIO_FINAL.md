# Atlas Studio — Visual Renaissance · Relatório final (Etapas 1–8)

Data: 2026-12-02 · Branch `feat/atlas-visual-renaissance` · Worktree `C:\Projetos\AtlasStudio-wt-renaissance`
Base sincronizada: `integ/beta-unified` @ `b9ab989` (mesma linha de `C:\Projetos\AtlasStudio-dev` / `codex/desenvolvimento-local`).
**Tudo local:** nenhum push, nenhum merge em `main` (a branch foi levada ao `integ/beta-unified` local a pedido do usuário, sem reconstruir nem reiniciar o Beta), nenhuma release, nenhuma geração paga, nenhuma GPU, nenhum dado real alterado.

## 1. O que o projeto entregou

| Etapa | Commit | Entrega | Documento |
|---|---|---|---|
| 1 | `327562b`, `f977d0e` | Auditoria com 130 capturas reais, 43 problemas, paleta validada contra a abertura | `etapa-1/AUDITORIA_VISUAL.md` |
| 2 | `583f4fc` | Fundação "Atlas Noir": tokens (ouro/marfim/noite, alerta `caution`), escala tipográfica, movimento, Instrument Serif local, primitivas `components/atlas`, catálogo vivo | `etapa-2/FUNDACAO_ATLAS_NOIR.md` |
| 3 | `4e328ab` | Shell, navegação e Home: "Nova produção" no Novo, menu de conta, lateral com hierarquia, escala em telas grandes, Home com um foco, erro/carregamento do Hub e do workspace | `etapa-3/SHELL_NAVEGACAO_HOME.md` |
| 4 | `c888be3`, `04206e7`, `b8c64f4` | Base sincronizada; pausa coerente; "Arquivo não encontrado"; telemetria e infraestrutura recolhidas | `etapa-4/BASE_SINCRONIZADA_E_INTERIOR_DO_ESTUDIO.md` |
| 5 | `0c4475b` | Hub com filtros compactos; Visão Geral com destaque; créditos e custos coerentes; alerta separado do ouro em todo o estúdio | `etapa-5/HUB_E_VISAO_GERAL.md` |
| 6 | `b6124ff` | Configurações em seções com "Avançado" recolhido; assistente "Nova produção" sem jargão | `etapa-6/CONFIGURACOES_E_ASSISTENTE.md` |
| 7 | `a5a8cdf` | Identidade do artista e rodapés das grades em linguagem de produção | `etapa-7/ARTISTA_E_GRADES_DE_MIDIA.md` |
| 8 | `3e1b38c` + commit final | Base sincronizada (`b9ab989`); **Inter local** (fim do Google Fonts e CSP restrita a fontes locais); revisão final nas 4 resoluções; este relatório | este arquivo |

## 2. Situação de cada problema da auditoria

Legenda: ✅ resolvido · ◐ resolvido em parte · ○ não tratado · — descartado (errata).

| # | Problema | Situação | Onde |
|---|---|---|---|
| I1 | Interface ≠ marca da abertura | ◐ shell, lateral, Home, Hub, Visão Geral, Configurações, assistente e artista no Atlas Noir; módulos internos (Direção Criativa, Edição, Exportação) e páginas de Música/Editor/Shorts ainda no estilo antigo | 2–7 |
| I2 | Ouro usado como alerta | ✅ no estúdio (tom `warning` das primitivas → `caution`), nas telas migradas e nos tokens; ◐ telas antigas ainda usam `--color-warning` | 2, 5 |
| I3 | Três imagens-símbolo | ◐ lateral e Home sem foto; Financeiro ainda usa a estátua | 3 |
| I4 | Serifada sem regra | ◐ regra definida (títulos de página/painel de destaque); aplicada em Home, Hub, Visão Geral, Configurações, catálogo; Editor/Shorts/Capas ainda não | 2–6 |
| I5 | Fontes pela rede | ✅ Inter e Instrument Serif locais (OFL); CSP sem Google Fonts | 2, 8 |
| I6 | Logotipo ilegível | ✅ | 3 |
| H1 | Telemetria técnica na vitrine | ✅ Storyboard, Produção de Mídia, assistente | 4, 6 |
| H2 | Erros crus nos cartões | ✅ (cartões do Hub pela base do Codex; telas de erro humanizadas) | 3, 4 |
| H3 | "Pausada" + "atividade 45 %" | ✅ com teste | 4 |
| H4 | Números que brigam | ✅ na interface; ○ fonte única de créditos é decisão de backend (registrado 75 × confirmado 0 em "A Morte") | 5 |
| H5 | Tudo com o mesmo peso | ✅ Home, Hub, Visão Geral | 3, 5 |
| H6 | Microtexto | ◐ escala com piso de 12 px usada nas telas novas; ~1.400 `text-[10/11px]` antigos permanecem | 2 |
| H7 | Jargão em Configurações | ✅ | 6 |
| H8 | Alerta vermelho permanente em Configurações | ○ (aparece porque o mock não conecta ao Flow; o desenho do alerta não foi revisto) | — |
| H9 | Artista falando de arquivos | ✅ | 7 |
| H10 | Assistente pedindo infraestrutura | ✅ | 6 |
| N1 | "Nova produção" fora do Novo | ✅ | 3 |
| N2 | Lateral sem hierarquia | ✅ | 3 |
| N3 | Sem menu de conta | ✅ | 3 |
| N4 | Abas sem nome acessível | — errata: as 8 abas têm o rótulo como texto do botão; nenhum botão sem nome na tela (verificado no DOM na Etapa 8) | — |
| N5 | Seletor de canal some | — errata (corrida da API simulada) | — |
| N6 | "Criar canal" no centro da barra | ✅ | 3 |
| E1 | Erro parece vazio | ✅ | 3 |
| E2 | Mídia ausente = "sem imagem" | ✅ | 4 |
| E3 | Carregando = tela vazia | ✅ Hub e workspace | 3 |
| E4 | Quatro desenhos de estado vazio | ◐ primitiva única pronta e usada no Hub/workspace; demais telas não migradas | 2, 3 |
| E5 | Home com quatro vazios | ✅ | 3 |
| C1 | Dois sistemas de componentes | ◐ primitivas `components/atlas` prontas; telas antigas ainda usam os dois sistemas | 2 |
| C2 | Badges em 5+ formatos | ◐ `AtlasStatus` pronto; cores do estúdio unificadas | 2, 5 |
| C3 | Cores fixas e tamanhos arbitrários | ◐ tokens e escala prontos; sem varredura das 298 cores fixas | 2 |
| C4 | Chat flutuante sobre "Salvar" e o selo de versão | ○ | — |
| C5 | Miniatura com texto cortado | ✅ | 4 |
| C6 | Gaveta da produção com KPIs truncados | ○ (`AtlasDrawer` resolve, mas a gaveta do workspace não foi migrada) | — |
| C7 | Toast sobre o cabeçalho | ○ | — |
| R1 | 4K a 100 % sem escala | ✅ | 3 |
| R2 | 1366×768 corta a navegação | ✅ | 3 |
| R3 | Grades diferentes em 2560 | ◐ a escala de telas grandes reduz o efeito; larguras máximas por página não foram unificadas | 3 |
| U1 | "Modo Simulado (Dev)" no Flow | ○ | — |
| U2 | Opção "Codex em desenvolvimento" no assistente | ✅ | 6 |
| U3 | Fusos horários na primeira dobra | ✅ | 3 |
| U4 | Informação de engenharia no rodapé da lateral | ✅ | 3 |
| U5 | "Suno Style" e modal pequeno | ✅ | 6 |
| U6 | Canais com um cartão no canto | ○ | — |

**Resumo:** dos 43 itens, 2 descartados na errata (N4, N5); 26 resolvidos; 9 resolvidos em parte; 6 não tratados (H8, C4, C6, C7, U1,
U6) — todos de gravidade B ou C. Dos 10 itens de gravidade A, 9 estão resolvidos (I2, H1, H2, H3, H10, N1, E1, E2, R1) e 1 em parte
(I1: a marca já chegou ao shell e às telas principais, mas não a todos os módulos).

## 3. Arquivos de produto alterados (para o merge)

Novos: `components/atlas/*`, `components/AccountMenu.tsx`, `components/home/HomeStage.tsx`, `lib/homeFeatured.ts`,
`shared/layoutScale.ts`, `design/*` (catálogo, fora das rotas), `assets/fonts/{inter,instrument-serif}`.
Alterados: `styles/globals.css`, `main.tsx`, `index.html` (CSP), `main/index.ts` (escala), `App` shell (`TopBar`, `AppSidebar`,
`NewMenuButton`, `HeaderChannelSwitcher`, `AtlasAiStatusCard`), `pages/{HomePage,AiStudioPage,SettingsPage,ArtistIdentityPage}`,
`shared/{createMenu,workspaceCapabilities}`, e no estúdio `studioDesign`, `studioDomain`, `StudioHubView`, `StudioOverviewModule`,
`StudioResourceMonitor`, `StudioMediaProductionModule`, `StudioUnifiedBrollBatchPanel`, `StudioReferencesModule`,
`StudioStoryboardModule`, `StudioCreationWizardModal`, `AiStudioMediaPreview`.

**Pontos de atenção para o merge com o Codex:** no fim da Etapa 8 o `AtlasStudio-dev` tinha 6 arquivos sem commit. Os arquivos do
estúdio acima foram alterados nas duas linhas; os três merges desta branch (`c888be3`, `04206e7`, `3e1b38c`) mostram como os conflitos
foram resolvidos preservando a lógica dele.

## 4. Ferramentas que ficam no repositório

`scripts/visual-audit/` — extrator de fixtures de uma **cópia** do banco (rede bloqueada, banco em memória), prévia Vite com API
simulada somente leitura, capturador Electron offscreen (`--matrix`, `--app-zoom`, `--set catalog`), junção de manifestos.
`scripts/visual-renaissance/catalog/` — entrada do catálogo vivo.

## 5. Verificação final

Ver `etapa-8/capturas/manifest.json` (revisão nas 4 resoluções) e a seção de verificação do commit final no `ATLAS-STATUS.md`.

## 6. Recomendações (fora deste projeto)

1. Migrar os módulos restantes do estúdio (Direção Criativa, Edição, Exportação) e as páginas de Música/Editor/Shorts para as
   primitivas `components/atlas`, aposentando `studioDesign.tsx` e `--color-warning` ao final.
2. Backend: fonte única de créditos do Flow (registrado × confirmado).
3. Tratar C4/C6/C7 (sobreposições e gaveta) junto com a migração da gaveta do workspace para `AtlasDrawer`.
4. Revisar U1 ("Modo Simulado (Dev)") e H8 (alerta permanente) com o dono do Flow.
