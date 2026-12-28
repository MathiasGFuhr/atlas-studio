# Shorts com edição própria da IA

**Pedido (28/12/2026):** o Short não pode ser só o trecho recortado do clipe; precisa de edição da IA e cara de super produção. O usuário deu liberdade criativa à IA.

**Para quê:** prender quem rola a tela e levar à música completa.

## O que muda
1. **Montagem nova.** Depois de escolhido o trecho, a IA escreve uma lista de planos com cenas do clipe inteiro e vídeos do projeto fora da montagem. Os cortes caem na batida medida; ritmo por parte da música.
2. **Sincronia labial.** Cena com canto só entra no ponto da música em que já está na montagem. O código garante isso, não a IA. Cena sem confirmação de que é livre é tratada como canto.
3. **Planos.** `wide`, `medium` e `close` da mesma cena, sempre no assunto; tela dividida em dois.
4. **Impactos.** `flash`, `shake`, `punch` e transições de uma lista curta, com teto por Short.
5. **Letra animada** no tempo do canto, em blocos curtos com palavra em destaque, em três estilos; substitui a legenda simples no Short. Frase de abertura animada.
6. **Revisão.** A IA vê um quadro de cada plano do Short pronto e corrige enquadramento, plano e altura da letra. Uma rodada; só renderiza de novo se houver correção.
7. **Fazer Short** usa o mesmo caminho com o trecho marcado e passa a mostrar a prévia. **Refazer** aceita um pedido em texto.

## Regras
- O áudio do trecho fica contínuo e intacto. O clipe original não muda.
- Falha da IA na montagem: montagem local pela batida, com aviso. Falha na revisão: vale o vídeo já pronto.
- Nada de geração paga. Cenas novas no Flow ficam fora desta etapa. Estúdio de Shorts também.

## Caminhos considerados
- **Lista de planos resolvida pelo código sobre a exportação atual (escolhido):** reaproveita FFmpeg, transições e prévia; cada limite é testável.
- **Agente editando a timeline por ferramentas:** mais livre, porém lento e sem garantia de sincronia.
- **Composição em HTML/Chromium:** mais efeitos, porém render longo e outra cadeia de exportação.
