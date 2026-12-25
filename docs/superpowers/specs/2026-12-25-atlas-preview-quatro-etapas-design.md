# Atlas Preview em quatro etapas

Aprovado pelo usuário em 25/12/2026, a partir do desenho de antes e depois. Muda só a tela: serviços, canais IPC e dados
gravados continuam iguais.

## Por quê

A tela tinha 61 campos e 51 botões na ideia do clipe, seis telas de altura, e o próximo passo não ficava claro.

## O que muda

Um cabeçalho com quatro etapas e **um botão principal por momento**. As etapas são navegáveis a qualquer hora.

| Etapa | Mostra | Botão principal |
|---|---|---|
| Ideia | texto para ler, "Mudar" em cada parte, momentos na linha da música, conversa | Criar a ideia, Aprovar e criar as imagens |
| Visual | referências grandes; trocar, importar e versões ao clicar | Ver as cenas, Continuar (se parou) |
| Cenas | clipe grande, cena escolhida, faixa de cenas, uma linha com o que falta | Resolver o que falta (N), Aprovar as cenas, Ir para os vídeos |
| Vídeos | X de Y, tempo restante, cenas com situação | Preparar, Gerar, Continuar, Tentar de novo, Enviar ou Abrir no Editor |

Em janelas próprias ou recolhidos: escolhas do clipe, palco e câmeras, opções avançadas,
modelo e GPU. As cenas continuam sendo criadas sozinhas depois do Visual.

## Caminhos considerados

1. Esconder campos nas duas abas atuais: menor, mas o próximo passo seguia confuso.
2. **Quatro etapas sobre os serviços atuais (escolhido):** resolve a confusão sem tocar em geração nem em dados.
3. Assistente que trava cada passo: simples, mas impede voltar e mexer enquanto as imagens saem.

## Não pode acontecer

Perder função existente; gerar ou cobrar sem confirmação; montagem antiga não abrir; botão apagado sem motivo escrito.

## Decisões da implementação

- "Aprovar as cenas" aprova as imagens exibidas e a montagem com uma confirmação que diz as duas coisas.
- "Resolver o que falta" segue a ordem: criar imagens, fechar espaços curtos, preencher trecho vazio, escolher imagem.
- "Pedir mudança" usa a mesma conversa do Chat IA e a abre para mostrar a resposta.
- Regras puras em `previewSteps.ts`, com testes.

## Ajuste pedido depois

O usuário pediu para manter a timeline de onde vai cada cena, "de forma mais organizada". Leitura: ela fica sempre à vista na etapa Cenas, logo abaixo do clipe, com uma cor por faixa, miniaturas limpas, texto só no que pede atenção e trechos vazios clicáveis. A sequência simples de cenas vira a alternativa, por botão no rodapé.

Segundo pedido: quando não gostar de uma cena, o usuário fala com a IA, ela escreve um novo texto para o Flow e só então o botão de gerar é liberado. A regra fica em `sceneRequest.ts`: libera quando o texto mudou depois da última imagem. Texto escrito à mão e cena ainda sem imagem também liberam. A confirmação de créditos continua.
