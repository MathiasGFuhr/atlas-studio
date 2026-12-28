# Atlas Preview: show com várias músicas

Desenho aprovado na conversa de 28/12/2026. Pedido do usuário: "criar tipo um show com mais música, tipo 3 4 música no mesmo vídeo, mesmo cenário" e "manter o que já tem e adicionar essa opção de um vídeo mais longo". Qualidade e implementação aprovadas no mesmo dia ("pode implementar esse sistema de show/DVD").

**Mudança durante a implementação:** o usuário ouviu o aplauso criado pelo Atlas, achou que parecia fogo de artifício e pediu só fade entre as músicas. O aplauso, os 5 segundos de respiro e as cenas de respiro saíram do desenho.

## Por quê

O Atlas Preview faz um clipe por música, e a IA é orientada a não repetir cenário nem roupa entre clipes. Quatro clipes colados sairiam com quatro palcos. As Coletâneas juntam músicas, mas com imagem parada. O show dá um vídeo longo, com cara de apresentação ao vivo. (O motivo "vídeos longos para o canal" é leitura nossa; o usuário não a corrigiu.)

## O que o usuário verá

1. **Novo clipe** ganha a escolha **Uma música** (padrão, igual a hoje) ou **Show com várias**.
2. No show, ele escolhe o cantor (e o segundo, se houver) e de 2 a 4 músicas do mesmo cantor, importadas ou já existentes, na ordem que quiser.
3. **Ideia e Visual** são feitos uma vez, na primeira música, e valem para o show: mesmo palco, roupa, banda, microfone e plateia. Nas outras músicas mudam só a luz, o clima e os momentos.
4. **Cenas e Vídeos** são por música, em abas no topo. Cada aba usa as telas de hoje.
5. Entre uma música e outra há fade: a imagem apaga em 1 s e acende em 1 s; o som desce em 2 s e sobe em 0,5 s. Dá para ajustar no Editor.
6. **Gerar todas** produz os vídeos das músicas aprovadas, uma por vez, com uma confirmação que mostra o total.
7. **Montar o show** cria um único projeto no Editor, com músicas, cenas, legendas e fades em ordem.

## Regras

- Clipes de uma música, montagens antigas, Live Director e Coletâneas continuam iguais.
- Tipos permitidos: Show ao vivo, DVD, Estúdio e Acústico. "Clipe musical", "Solo" e "IA escolhe" não aparecem no show.
- Uma música que falha não impede as outras. Pausa pedida pelo usuário para o show inteiro.
- As outras músicas só começam quando o visual da primeira está pronto. As imagens saem uma música por vez.
- Em dupla, cada música precisa ter "quem canta" conferido. A que faltar espera, e as outras seguem.
- Trocar uma imagem do visual é feito na primeira música. Se outra música já começou, a tela oferece "Usar este visual nas outras músicas"; cenas travadas não mudam.
- Vídeo nunca começa sem confirmação. Ao reabrir o Atlas, a fila do show volta pausada.
- A ordem pode mudar até a montagem no Editor. Montar de novo cria outro projeto e nunca sobrescreve edição manual.
- A montagem exige todas as cenas visíveis de todas as músicas com vídeo pronto.
- Excluir o show exclui todas as músicas dele no Preview, pela Lixeira, com as mesmas recusas de hoje. Os projetos musicais ficam.

## Qualidade de DVD

Pedido do usuário depois do primeiro desenho: "esses show ou DVD precisam ser muito foda, a qualidade precisa ser absurda". Aprovado:

| Hoje | No show |
|---|---|
| Cada música é dirigida sozinha | **Roteiro do show:** abertura de impacto, uma música íntima no meio e o maior momento no fim. Luz, plateia e câmera de cada música seguem esse papel. |
| A IA confere as imagens, mas nenhum vídeo | **Conferência dos vídeos:** a IA olha começo, meio e fim de cada vídeo e compara com a imagem aprovada (rosto, mãos, instrumentos, boca, roupa). Só aponta; refazer é clique da pessoa. |
| Boca e banda em 1600 × 896 no padrão; Flow tenta Full HD grátis | **Full HD em tudo**, com o preset HQ-B que já existe (1920 × 1088). Exige GPU de 48 GB e leva mais tempo por cena. O padrão HQ-A continua valendo para os clipes comuns. |
| Volume de cada música como veio | **Mesmo volume** em todas as músicas, sem amassar a dinâmica. |
| Cor de cada vídeo como saiu | **Cor acertada** na montagem: cada vídeo volta para a cor da imagem aprovada. |
| A pessoa só vê o resultado depois de gerar tudo | **Prova antes de gastar:** 3 cenas do refrão (cantor, banda, plateia). A do cantor sai nos dois presets, para comparar. O resto só gera depois do "ficou bom". |

**Limite honesto:** o modelo de vídeo ainda pode errar mão, boca ou instrumento. A conferência acha e mostra; ela não garante que toda cena saia perfeita de primeira. Também não está provado que o HQ-B fica mais bonito que o HQ-A; a prova existe para decidir isso vendo.

## Caminhos considerados

| Caminho | Resultado |
|---|---|
| Juntar os áudios num arquivo só e tratar como uma música longa | Descartado. Letra, refrões, "quem canta" (limite de 15 min) e limites de cenas são por música, e um erro travaria 16 minutos de vídeo. |
| Fazer clipes separados e juntar só no Editor | Descartado. Não garante o mesmo cenário nem a mesma roupa. |
| **Uma montagem por música, ligadas por um show com visual compartilhado** | Escolhido. Reaproveita toda a produção atual, isola falhas e deixa o clipe comum intocado. |

O usuário aprovou o comportamento; a escolha técnica acima é nossa.

## Decisões de construção (nossas)

- O show vive em `%userData%/atlas-shows/<showId>/show.json`, com gravação durável. Cada música é um Preview normal com um campo opcional: `showId`.
- O áudio de cada música não é alterado. Os fades e o volume são ajustes dos clipes no Editor, então a ordem muda sem refazer nada e a pessoa pode mexer depois.
- As músicas não se sobrepõem: o LipSync não muda de lugar.
- Músicas do mesmo show não contam como "outros clipes" para lugar, luz e figurino. Para aberturas e ideias de cena, contam: as cenas não se repetem.
- As músicas do show não criam projeto próprio no Editor.

## Fora desta versão

Mais de 4 músicas; cantor falando entre as músicas; troca de roupa no meio do show; adicionar ou tirar música depois de criar; músicas de cantores diferentes; levar ao Editor um show incompleto.

## Não pode acontecer

Mudar o fluxo de uma música; gerar vídeo sem confirmação; palco ou roupa diferentes entre músicas sem aviso; duas músicas disputando a GPU ao mesmo tempo; LipSync fora de sincronia na segunda música em diante.
