# Atlas Preview: a IA confere as imagens e refaz as que saíram com defeito

Aprovado pelo usuário em 28/12/2026.

## Para quê
Hoje a produção automática para com todas as imagens prontas e a pessoa procura os defeitos. A IA passa a fazer essa varredura e a corrigir sozinha, com limite; a aprovação continua humana.

## Abordagens
1. Conferir cada imagem ao sair: pega cedo, mas segura a fila e não vê enquadramento repetido.
2. Conferir tudo no final: compara as cenas entre si, com menos chamadas de IA.
3. **Escolhida:** referências antes dos frames (o erro delas contamina todas as cenas) e frames só no final.

## Comportamento
- **Referências:** com todas prontas, a IA compara cada uma com a identidade oficial, as referências de que depende e o texto. A reprovada é refeita junto com as que dependem dela. Se ainda falhar depois de 2 novas tentativas, a produção pausa e mostra o motivo; Continuar aceita como está.
- **Frames:** gerados sem pausa. No final, lotes de 8 são comparados com as referências usadas, o texto da cena e a posição no mapa. A comparação local procura repetidas no clipe inteiro.
- **Correção:** a IA devolve o trecho do prompt a trocar e o texto novo. Sem trecho exato, a correção entra no fim.
- **Limites:** 2 novas tentativas por imagem e um total por montagem, calculado pela duração e mostrado antes de começar.
- **Não refaz:** cena travada, aprovada, com texto mudado por alguém, foto importada ou versão de referência escolhida pela pessoa.
- **Falhas:** imagem nova que não sai no Flow devolve o texto e a imagem anteriores. IA fora do ar (2 falhas) não trava a produção: ela segue sem conferência, com aviso.
- **Produções antigas** não têm o campo e continuam sem conferência automática.
- **Ligado por padrão**, com caixa para desligar antes de aprovar a ideia.

## Partes
- `shared/atlasPreview/imageReview.ts`: tipos, limites e troca do trecho do prompt.
- `main/services/atlasPreview/previewAutoReview.ts`: regras puras sobre o plano (o que conferir, registrar, refazer, desfazer).
- `main/services/atlasPreview/previewImageReview.ts`: perguntas à IA e comparação local; também serve ao botão manual.
- `AtlasPreviewService.ts`: encaixa as etapas no laço da produção automática.
- Tela: `IdeaStep` (caixa), `VisualStep` (referências), `AtlasPreviewPage` (andamento), `ImageReviewPanel` (o que ficou para a pessoa).
