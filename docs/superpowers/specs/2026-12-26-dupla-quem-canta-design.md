# Clipe em dupla: criação pela música e quem canta cada verso

Desenho aprovado na conversa de 26/12/2026, limitado a **até 2 cantores**.

## Por quê

O usuário quer ir da música ao clipe com poucos passos. Hoje ele digita o nome do projeto, a dupla fica escondida em Ideia → Escolhas do clipe, e toda cena de LipSync da dupla mostra os dois cantando, mesmo quando só um canta. Pedido dele: a IA deve ouvir, entender e estudar a música para saber onde cada um canta.

## O que o usuário verá

1. **Novo clipe.** Escolhe o cantor, opcionalmente "+ Adicionar cantor" (um segundo, cadastrado em Canais) e clica em "Importar música". O projeto nasce com o nome do arquivo. "Usar uma música já importada" continua como opção secundária, com o modo e a cópia do Live Director.
2. **Escuta.** Em dupla, o Antigravity começa a ouvir ao criar o clipe. A tela avisa antes que o áudio vai para o Google. Pode sair da tela.
3. **Quem canta.** Na etapa Ideia aparece a lista de trechos: tempo, início da letra e quem canta (cantor 1, cantor 2 ou Juntos). Dúvidas vêm marcadas "Conferir". Tocar no trecho o reproduz; trocar o cantor é um clique; dá para dividir um trecho no ponto em que a música está.
4. **Confirmar.** "Está certo" libera a criação das imagens. "Os dois juntos na música toda" mantém o comportamento atual.
5. **Cenas.** Cada LipSync mostra cantando só quem canta naquele trecho; em "Juntos", os dois.

## Regras

- Falha ou demora da escuta nunca prende: dá para cancelar, tentar de novo ou marcar à mão a partir da legenda.
- A escuta roda uma vez e fica salva. Só repete a pedido.
- Limite de 15 minutos por escuta. No teste, uma resposta levou 8 min 20 s e outra passou de 9 min 30 s.
- A conferência usa a altura da voz isolada e só opina quando as vozes têm alturas bem diferentes. Sem voz isolada ou com vozes parecidas, a tela diz que não houve conferência.
- Um trecho menor que 2,5 s se junta ao vizinho. Se quem canta muda, o conjunto vira "Juntos": evita cortes picados no refrão.
- Depois que a produção automática começa, a lista fica só para leitura.
- Montagens antigas, solo ou dupla, abrem e continuam como hoje. Sem lista, dupla mostra os dois.

## Fora desta versão

Três cantores; reconhecimento de voz por modelo treinado; mudar quem canta depois que as cenas foram criadas (o chat de cena já permite reescrever uma cena).

## Abordagens consideradas

| Abordagem | Resultado |
|---|---|
| Só reconhecimento de voz | Descartada: 65% de acerto por trecho de 4 s com três candidatos; exige motor e modelo novos no instalador. |
| Só a IA que ouve | Boa no teste, mas dois trechos do refrão pareciam trocados. |
| **IA ouve + conferência local + confirmação** | Escolhida pelo usuário. A conferência usa altura da voz, que apontou os dois trechos suspeitos, sem dependência nova. |

**O que o teste provou e o que não provou:** em "A Mesma Mesa", 20 de 20 falas e versos solo mensuráveis bateram com a altura da voz. Foi uma música, com homem e mulher, e uma única resposta completa. Vozes parecidas e repetição da resposta não foram medidas. Os limites da conferência foram ajustados nessa mesma música.

## Decisões de construção

- A lista vive em `voices.json`, na pasta da montagem, ao lado de `concept.json`: não disputa revisão com a montagem.
- O Antigravity roda sem a permissão ampla de ferramentas, como no teste, com acesso só à pasta temporária do MP3.
- Quem canta escolhe a referência visual já existente: `singer`, `singer2` ou `duo`.
- Nenhuma dependência nova.
