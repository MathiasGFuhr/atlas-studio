# Atlas Studio — Visual Renaissance · Etapa 2: Fundação do sistema visual "Atlas Noir"

Data: 2026-12-02 · Branch `feat/atlas-visual-renaissance` · Worktree `C:\Projetos\AtlasStudio-wt-renaissance`
Base: `integ/beta-unified` @ `6585cf6` + Etapa 1 (`327562b`, `f977d0e`).

> Escopo: **fundação, sem migrar telas.** Tokens, fonte, movimento e primitivas novas, mais um catálogo vivo fora das rotas do app.
> Nenhuma tela de produto passou a usar as primitivas; o único efeito visível no app é a Instrument Serif vir do disco em vez da
> rede, com o mesmo desenho (verificado pixel a pixel: seção 6).

## 1. O que entrou

| Peça | Arquivo | Resolve (Etapa 1) |
|---|---|---|
| Tokens de marca: `night`, `gold`, `gold-hi`, `gold-subtle`, `gold-line`, `ivory` | `src/renderer/styles/globals.css` (`@theme`) | I1, I2 |
| Alerta novo `caution` `#F08A4B` (matiz 23°), separado do ouro (40°) | idem | I2 |
| Escala tipográfica fechada de 8 passos, piso 12 px: `text-caption` 12/16 · `text-body-sm` 13/20 · `text-body` 14/22 · `text-body-lg` 16/24 · `text-title` 20/28 · `text-title-lg` 28/34 · `text-display` 40/44 · `text-display-lg` 56/60; `tracking-kicker` 0,32 em | idem | H6, I4 |
| Movimento da abertura: `ease-atlas` `cubic-bezier(0.22, 0.8, 0.2, 1)`; `--atlas-dur-quick/base/slow/cinema` 240/420/640/900 ms; tudo 1 ms com `prefers-reduced-motion` | idem | — |
| Instrument Serif **local** (OFL), mesmos arquivos da linha cinematográfica (lidos do git, idênticos byte a byte) | `src/renderer/assets/fonts/instrument-serif/` + `@font-face` | I5 (metade) |
| Google Fonts só para a Inter | `src/renderer/main.tsx` | I5 (pendente: Inter) |
| Primitivas únicas | `src/renderer/components/atlas/` | C1, C2, C3 |
| Catálogo vivo | `src/renderer/design/AtlasCatalog.tsx` + `scripts/visual-renaissance/catalog/index.html` | — |
| Captura do catálogo nas 4 resoluções | `scripts/visual-audit/capture.cjs --set catalog` | — |

### 1.1 Primitivas (`src/renderer/components/atlas`)

| Componente | Regra de desenho |
|---|---|
| `AtlasButton` | Um só botão. `primary` esmeralda = ação principal (uma por área); `brand` ouro = momento de marca (estreia, exportar o filme); `secondary`, `ghost`, `danger`. Tamanhos `sm/md/lg`. Botão só com ícone **exige** `label` (nome acessível + dica — N4). Foco visível. |
| `AtlasStatus` | Texto + ponto, sempre; 7 tons (`neutral`, `active`, `success`, `attention`, `danger`, `info`, `brand`); pulsar só com trabalho real; variante `quiet` para listas. |
| `AtlasKicker`, `AtlasPageHeader`, `AtlasSectionTitle` | Um único cabeçalho de página: kicker dourado + título em Instrument Serif `text-display` + descrição + ações. Substitui os 4 estilos de título (I4). |
| `AtlasPanel`, `AtlasMetric` | Superfície padrão; `feature` (filete dourado, título serifado) = **o** foco da tela, no máximo um (H5). Métrica com rótulo ≥ 12 px. |
| `AtlasEmptyState`, `AtlasLoadingState`, `AtlasErrorState`, `AtlasSkeleton` | Nenhuma área em branco (E1, E3, E4). Erro com mensagem humanizada, "Tentar de novo" e "Detalhes técnicos" recolhidos (H2). Carregando com esqueleto + frase. |
| `AtlasMedia` | Estados distintos: Pronta · Ainda não gerada · Gerando · **Arquivo não encontrado** · Não foi possível abrir (E2). |
| `AtlasDialog`, `AtlasDrawer` | Foco entra e fica preso, Esc fecha, foco volta; `aria-labelledby/describedby`. Diálogo até 88 % da altura com larguras `sm…xl` (U5); gaveta com largura mínima de 440 px (C6). Entrada no ritmo da abertura. |
| `atlasState.ts` | Regras puras e testadas: `toneFromLegacy` (`warning` → `attention`), `ATLAS_TONE_CLASSES` (ouro só em `brand`), `resolveMediaState`, `humanizeErrorMessage` (tira `[infra/…]` e códigos `CAIXA_ALTA:`). |

## 2. Paleta — contraste medido (WCAG, sobre `#0D1218`)

| Token | Hex | Papel | Contraste |
|---|---|---|---|
| `night` | `#030809` | fundo de mídia e de diálogos | — |
| `bg` | `#0D1218` | fundo do app | — |
| `accent` | `#35BF9B` | ação | 8,1:1 |
| `gold` | `#D8B46E` | luz de marca | 9,6:1 |
| `gold-hi` | `#E6C788` | títulos de momento especial | 11,5:1 |
| `ivory` | `#FFF3D1` | realce máximo | 17,0:1 |
| `caution` | `#F08A4B` | alerta (novo) | 7,6:1 |
| `warning` (atual) | `#E5B65C` | alerta antigo — **mesmo matiz do ouro (39° × 40°)**, será aposentado na migração | 10,0:1 |
| `muted-2` | `#7D8C99` | texto terciário | 5,5:1 no fundo, **4,4:1 sobre `elevated`** — não usar para texto pequeno em superfícies elevadas |

## 3. Catálogo vivo

Abre em `http://127.0.0.1:5192/scripts/visual-renaissance/catalog/index.html` com a prévia de auditoria no ar
(`npx vite --config scripts/visual-audit/vite.audit.config.ts`). Âncoras: `#paleta`, `#tipografia`, `#botoes`, `#status`,
`#paineis`, `#estados`, `#midia`, `#movimento`; `?open=dialog` e `?open=drawer` abrem os exemplos. Não é rota do app e não entra
no bundle de produção (nada o importa).

## 4. Capturas

**44 capturas** (11 cenas × 1366×768, 1920×1080, 2560×1440, 3840×2160) em `docs/visual-renaissance/etapa-2/capturas/` +
`manifest.json` (0 passos não encontrados, 0 erros de console).

| Cena | Mostra |
|---|---|
| `c01-catalogo-topo` | cabeçalho de página novo + paleta |
| `c02-catalogo-paleta` · `c03-catalogo-tipografia` | tokens e escala |
| `c04-catalogo-botoes` · `c05-catalogo-status` | botões (variantes × tamanhos × estados) e status |
| `c06-catalogo-paineis` | painel de destaque ("Produção pausada por você", o padrão para H3) + painel secundário |
| `c07-catalogo-estados` | vazio, carregando, erro com mensagem humanizada |
| `c08-catalogo-midia` | os 5 estados de mídia |
| `c09-catalogo-movimento` | easing e durações |
| `c10-catalogo-dialogo` · `c11-catalogo-gaveta` | diálogo e gaveta abertos |

Observação: em 3840×2160 a 100 % o catálogo fica centralizado em 1600 px — é a mesma decisão de escala que o shell do app
precisa tomar (R1); entra na Etapa 3.

## 5. Verificação

- `npm run build` (typecheck `node` + `web` + extensão, build Vite do renderer, main e preload): **verde**. A Instrument Serif sai
  empacotada em `dist/assets/InstrumentSerif-*.ttf`; o bundle só referencia o Google Fonts para a Inter.
- Vitest `src/renderer` + `src/shared`: **113 arquivos, 813 testes, 0 falhas** (inclui 6 novos em `atlasState.test.ts`).
- ESLint em `scripts/visual-audit`: limpo.

## 6. Regressão visual do app

Home, Visão Geral e Direção Criativa recapturadas com o mesmo roteiro e comparadas pixel a pixel com a Etapa 1: diferença média
0,01–0,86 / 255, só nos minutos dos relógios da Home e na animação lenta da imagem do herói. O título "Bom dia" em Instrument Serif
local é idêntico ao carregado do Google Fonts. Nenhuma outra tela mudou.

## 7. Pendências

- **Inter local:** não há cópia da Inter nesta máquina. Empacotá-la exige baixar a fonte (OFL) — p.ex. `InterVariable.woff2` e
  `InterVariable-Italic.woff2` do repositório oficial `rsms/inter` (v4.1, ~0,7 MB no total) — **só com autorização explícita**.
- **Aposentar `--color-warning`:** trocar por `caution` tela a tela durante a migração (não nesta etapa, para não mudar telas).
- **Base em movimento:** o trabalho do Codex na `wt-unified` (Hub, assistente, Direção Criativa, shell do workspace, `globals.css`)
  segue sem commit; a Etapa 3 deve começar re-sincronizando com ele, em especial o `globals.css` (merge dos tokens).
- **`AGENTS.md`** continua inexistente; criar com as regras do Renaissance quando o usuário decidir.

## 8. Proposta para a Etapa 3 (aguarda autorização)

**Shell, navegação e Home no Atlas Noir.**
1. Shell: barra superior com "Nova produção" no menu "Novo" (N1), seletor de canal fixo (N5), menu de conta (N3), lateral com
   hierarquia (Clipe com IA em destaque, demais áreas agrupadas — N2) e rodapé sem informação de engenharia (U4); logotipo legível (I6).
2. Escala do layout para 2560/3840 e lateral que cabe em 1366×768 (R1, R2).
3. Home: um painel de destaque (produção em andamento ou "Comece sua primeira produção"), sem relógios mundiais na primeira dobra (U3, E5).
4. Estados de erro/carregamento do Hub e do workspace com as primitivas (E1, E3) — mudança pequena e de alto impacto.
5. Capturas antes/depois com o mesmo roteiro, nas 4 resoluções.
