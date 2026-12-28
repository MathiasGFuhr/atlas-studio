# Abertura com história (desenho)

Data: 27/12/2026 · Situação: aguardando aprovação

## Para que serve

Antes da música, um bastidor curto conta uma pequena história do cantor, como nos clipes country dos Estados Unidos. A história é contada mais pela imagem, com pouquíssima fala, e é diferente em cada vídeo.

## O que foi decidido

- O Atlas propõe **três ideias** de abertura por música. O usuário escolhe uma e ajusta o que quiser.
- Duração de **15 a 20 segundos**; até 30 quando a história pedir.
- Sequência no mesmo lugar, com começo, meio e fim.
- **Uma fala**, só quando necessária. A fala é gerada pelo próprio Flow, junto com o vídeo.
- A voz é descrita em um bloco de texto detalhado, o mesmo em todas as aberturas do cantor.

## Como o usuário usa

1. No Preview, abre "Abertura com história".
2. O Atlas lê a letra e mostra três ideias: lugar, gesto, fala (se houver) e duração.
3. O usuário escolhe uma e edita textos e duração.
4. O Atlas gera a imagem de cada cena; o usuário aprova.
5. O Atlas gera os vídeos no Flow, com o custo mostrado antes, como nas demais gerações.
6. No Editor, a abertura aparece antes da música.

A abertura é opcional. Sem ela, nada muda no que o Preview faz hoje.

## Sequência

| Duração | Cenas |
|---|---|
| 15 a 20 s | camarim (gesto) → oração ou lembrança (fala) → entrada no palco |
| até 30 s | camarim → oração ou lembrança → corredor com o público crescendo → entrada |

Continuidade: mesma roupa, mesmo local e mesma referência do cantor em todas as cenas; o último quadro de uma cena serve de ponto de partida da seguinte, se o provedor do Flow aceitar (a conferir).

Para não repetir: o Atlas guarda as aberturas usadas por cantor (lugar, gesto e fala) e as envia à IA ao pedir novas ideias.

## Voz

Cada cantor tem um campo "voz para falas": idioma, sotaque, altura, timbre, ritmo e o que evitar. Texto de partida do Daniel:

```text
Mature Brazilian man, native Brazilian Portuguese, countryside accent from the
interior of São Paulo: soft rolled "r", relaxed vowels, "tá" and "né" as in
everyday talk. Warm low baritone, chest resonance, dark and rounded, slightly
husky. Speaking, never singing. Low volume, unhurried, pitch falls at the end.
Emotion held back. No announcer tone, no dramatic acting.
```

Limite conhecido: a voz fica **parecida**, não igual. No teste do usuário ficou "mais ou menos"; o texto acima é a versão detalhada e ainda não foi avaliada.

## Montagem

- A abertura é um bloco separado, **antes** do plano da música. As cenas, cortes e aprovação da música não são recalculados.
- Ao enviar ao Editor, a música, as cenas e as legendas são deslocadas pela duração da abertura.
- Os clipes da abertura **mantêm o próprio som** (fala e ambiente). Os demais continuam mudos, como hoje.
- A música começa quando a abertura termina.

## Caminhos considerados

| Caminho | Troca | Decisão |
|---|---|---|
| Bloco separado antes da música | Isolado; exige deslocar a montagem ao enviar | **Escolhido** |
| Esticar o áudio da música com silêncio e criar cenas comuns | Reaproveita a tela, mas mexe em tempos, cortes e aprovação | Descartado |
| Gerar no Flow e arrastar no Editor | Funciona hoje, sem código, mas tudo manual | Serve para testar o formato antes |

Voz: o Qwen3-TTS foi testado com a voz do Daniel. A primeira versão ficou cantada e foi reprovada; a segunda não chegou a ser avaliada. O usuário preferiu a fala do Flow. Os arquivos do teste estão em `amostras-voz/teste-daniel/` e o programa em `D:\Projetos\atlas-voz-teste` (cerca de 4,2 GB, pode ser apagado).

## Fora do escopo

Clonagem de voz dentro do Atlas; diálogo entre várias pessoas; abertura em duetos; geração automática sem o usuário escolher a ideia.

## Pontos para quem implementar

- Montagem: `projectTimeline` (`src/shared/atlasPreview/timeline.ts`) e `deliver` (`AtlasPreviewVideoProductionService.ts`).
- O campo de voz e o histórico de aberturas pedem migração de banco.
- Há alterações não commitadas em arquivos que isso vai tocar (entre eles `migrations.ts` e os serviços do Atlas Preview). Resolver antes de começar.
- A conferir: durações que o modelo do Flow aceita, se o provedor gera com áudio e se aceita quadro inicial e final.
