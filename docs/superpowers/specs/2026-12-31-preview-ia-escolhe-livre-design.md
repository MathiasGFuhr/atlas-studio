# "IA escolhe" cria um formato livre

**Data:** 31/12/2026
**Status:** Aprovado pelo usuário ("Cinema sem limite", fazer tudo como descrito)

## Intenção e porquê

Em "IA escolhe", a IA recebia a lista dos seis tipos e devolvia um deles; o clipe inteiro seguia o molde daquele tipo. O usuário quer que essa opção use toda a imaginação da IA e entregue um clipe único, magnífico, sem se prender aos cartões.

## Objetivos

- **Formato próprio:** a IA inventa o formato, dá um nome a ele e mistura história, apresentação, banda, público, natureza e palco como quiser.
- **Até quatro lugares**, cada um com imagem de referência própria; toda cena acontece em um deles.
- **Mais ambição:** a IA esboça quatro ideias bem diferentes, descarta as óbvias e desenvolve a mais forte.
- **Cinema sem limite de orçamento:** escala e produção sem limite, mas tudo poderia ser filmado de verdade.
- **Cartão em destaque:** faixa larga com "Cria um clipe único, sem seguir nenhum modelo".

## Não-objetivos

- Nada impossível ou fantástico (opção oferecida e não escolhida).
- Os outros seis tipos e o show com várias músicas não mudam.
- Continuam valendo: rosto e identidade, um figurino por clipe, boca visível no canto, a dupla escolhida, o que o usuário escreveu em "Já tem algo em mente?" e a aprovação antes de gerar imagens.

## Abordagens

1. **Tipo interno `free` sobre o motor do clipe com história (escolhida):** esse motor já permite o cantor fora do palco e cenas sem canto. O `free` soma palco, banda e público liberados e a lista de lugares.
2. **Só afrouxar o texto do pedido, mantendo os seis tipos:** a ideia sairia livre, mas as imagens voltariam ao molde (lugar único, microfone, palco).
3. **Motor novo, separado:** duplicaria montagem, câmera, revisão e referências sem ganho para o usuário.

## Decisões

- O primeiro lugar usa a chave `stage`; os outros, `place-2` a `place-4`. Tudo que já depende do cenário principal continua funcionando.
- `autoPresentation` passa a significar "a IA também decide banda e plateia". Fica ligado após a ideia, para "Outra ideia" seguir livre, e desliga quando a pessoa muda banda ou plateia.
- Microfone não tem imagem fixa no formato livre; se o formato usar um, ele entra como objeto do clipe.
- Figurantes podem aparecer de costas, de longe ou desfocados, porque não têm foto de referência.
