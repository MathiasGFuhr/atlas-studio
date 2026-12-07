# Partitura: plano mestre da reformulação visual

> **Mudança de direção (7 de dezembro de 2026).** A versão cinza foi considerada minimalista e institucional demais para quem
> cria conteúdo para o YouTube. A linguagem em vigor é a **Luz ambiente** ([DESIGN.md](../DESIGN.md)). A linha do tempo da
> música continua; saíram a folha clara, os filetes no lugar de painéis e a interface sem cor.
>
> Refeitas na Luz ambiente: Início, Central de Clipes, Visão Geral, Storyboard, cena aberta e Produção de Mídia.
> Só herdaram cores, tipos e cantos: Análise Musical, Direção Criativa, Referências, Edição, Exportação, Canais, Identidade,
> Flow, Lipsync, Shorts, Editor, Tarefas, Financeiro e Configurações.

Ambiente: Atlas Design Lab (`D:\Projetos\AtlasStudio-Design`, branch `design/atlas-premium`). Iniciado em 7 de dezembro de 2026.
As regras visuais estão em [DESIGN.md](../DESIGN.md). Este documento registra o diagnóstico, a ordem de trabalho e as fontes.

## Diagnóstico da interface anterior

- **Aparência de modelo pronto.** Quase-preto azulado, um verde de destaque, serifa condensada e rótulos dourados em caixa
  alta espaçada. Guias atuais de "como deixar a interface de IA profissional" recomendam essa mesma receita.
- **Cartão como resposta para tudo.** Fileiras de métricas e cartões dentro de cartões davam o mesmo peso a tudo.
- **A música não aparecia.** A Visão Geral de um clipe era uma pilha de porcentagens, sem som, letra ou cena.
- **Superfície tingida.** Cinza azulado em volta do vídeo faz o frame parecer mais quente do que é.
- **Três faixas de cabeçalho** (cerca de 150 px) antes do primeiro conteúdo.

## Ordem dos módulos

A ordem segue onde a linguagem da partitura mais ajuda e o que cada etapa deixa pronto para a seguinte.

| Etapa | Escopo | O que muda | Por que nesta posição |
|---|---|---|---|
| 1 (feita) | Visão Geral da produção, moldura do app, tokens e kit | Folha com trecho, som, letra e cenas no mesmo eixo | Prova a linguagem e cria as peças que as outras usam |
| 2 (feita) | Storyboard e Produção de Mídia | A folha vira navegação; a cena aberta ocupa a tela; a fila aparece no tempo da música | São as telas de uso mais longo e repetiam o mesmo painel |
| 3 | Análise Musical e Direção Criativa | Letra como texto contínuo alinhado ao som; tratamentos comparados como páginas | Reusam régua, som e trechos da folha |
| 4 | Referências Visuais e Identidade do artista | Prancha de contato no lugar de cartões de ficha | Dependem da leitura de imagem definida na etapa 2 |
| 5 | Central de Clipes e Início | Cada produção representada pela própria partitura em miniatura | Precisa da folha já madura em tamanho pequeno |
| 6 | Editor e Exportação | Timeline com os mesmos pigmentos e trechos; menos painéis simultâneos | Maior risco de interação; entra com a linguagem estável |
| 7 | Lipsync, Flow, Shorts, Cortes, Capas, Prompts, Ideias | Remover rótulos em caixa alta, cartões aninhados e tokens herdados | Ferramentas de apoio |
| 8 | Canais, Tarefas, Chat, Financeiro, Configurações, Login | Tabelas tipográficas e formulários | Menor relação com a música |

Cada etapa termina com captura no Electron em 1366×768, 1440×900 e 1920×1080, estados vazios e de erro, teclado, testes e build.

## Estado depois da etapa 1

As etapas 2 a 8 já herdaram cor, tipo, cantos e moldura, e foram conferidas visualmente para garantir que nada quebrou.
A composição delas ainda é a antiga: cartões aninhados e rótulos em caixa alta continuam lá até a vez de cada uma.

A direção foi aprovada em 7 de dezembro de 2026. `AGENTS.md`, `PRODUCT.md`, os guias e a skill `design-taste-frontend` passaram a
declarar a Partitura como identidade obrigatória. `docs/ATLAS_DESIGN_SYSTEM_MASTER.md` é registro histórico do Atlas Noir.

## Estado depois da etapa 2

- **Storyboard.** A folha compacta substituiu o modo timeline. A gaveta lateral virou cena aberta em tela inteira.
  Os modos são Prancha, Lista e Detalhada.
- **Produção de Mídia.** As filas são desenhadas no tempo da música. Operações com cobrança incerta vêm antes delas.
  Os controles do lote de frames ficam só no resumo do lote; antes apareciam duas vezes.
- **Planejamento do storyboard.** O cartão central virou lista de etapas e deixou de aparecer em dobro.
- Painel de GPU, recursos e controle de qualidade trocaram caixas por filetes. O painel de GPU também aparece na Central e
  nas Configurações.
- Serviços, regras e chamadas de IPC não mudaram.

Limite conhecido: durante um lote de frames, a folha só marca "gerando" quando existe um job ativo da cena; a fila e o
cartão já mostram a cena atual do lote.

## Para ver os estados

Vitrine do Design Lab, produção "Onde a Luz Permanece". Com `?estado=sem-audio` ou `?estado=sem-cenas` antes do `#` do endereço,
a mesma tela mostra uma produção no começo. Com `?estado=lote`, mostra um lote rodando, uma cobrança incerta e um vídeo pausado. A música e as imagens da vitrine são material local e ilustrativo.

## Fontes consultadas

Abertas e inspecionadas visualmente:

- [Diagrama de Eisenstein para Alexander Nevsky](https://www.futilitycloset.com/2019/05/14/multimedia-2/): imagem, música e movimento no mesmo eixo. É a origem da folha.
- [Bar sheets de animação](https://animationresources.org/technique-musical-timing-rediscovered): planejar cena sobre compasso.
- [Partituras gráficas](https://www.inkl.com/news/graphic-music-scores-in-pictures): notação como desenho.
- [Porto Rocha para Almeida & Dale](https://www.portorocha.com/almeida-dale): tipografia pensada para o português.
- [Ableton Live](https://www.ableton.com/en/live/): cor chapada que organiza trechos sem efeito.
- [Linear, atualização de 2026](https://linear.app/now/behind-the-latest-design-refresh): menos ícones, bordas e azul no cinza.
- [DaVinci Resolve](https://www.blackmagicdesign.com/products/davinciresolve): densidade e neutralidade em software de imagem.
- [Frame.io, nova marca](https://adobe.design/ideas/rebranding-frameio): a cor vem do filme.
- [Teenage Engineering OP-XY](https://teenage.engineering/products/op-xy): instrumento monocromático.
- [Apple Design Awards](https://developer.apple.com/design/awards/): nível de acabamento esperado.

Lidas em resultado de busca, sem inspeção da página:

- [KDE, tema cinza neutro](https://discuss.kde.org/t/built-in-gray-theme/45385) e [darktable, avaliação de cor](https://docs.darktable.org/usermanual/5.8/en/module-reference/utility-modules/darkroom/color-assessment/): efeito do entorno na percepção de cor.
- [3str](https://www.3str.net/blog/make-ai-generated-ui-look-professional) e [SaaSUI](https://www.saasui.design/blog/saas-ui-looks-ai-generated): o que hoje denuncia interface gerada por IA.

Tipografia: [Archivo, da Omnibus-Type](https://github.com/Omnibus-Type/Archivo), licença OFL, incluída localmente.
