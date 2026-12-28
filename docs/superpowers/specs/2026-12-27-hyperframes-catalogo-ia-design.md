# Catálogo HyperFrames para as IAs do Editor

27/12/2026 · branch `feat/hyperframes-catalogo-ia` · **aprovado em 27/12/2026, sem painel ("só o que a IA vai usar")** · [plano](../plans/2026-12-27-hyperframes-catalogo-ia.md)

## Por quê

O Atlas já citava o HyperFrames, mas as peças da biblioteca não estavam nele: Claude, Codex e Antigravity escreviam cada animação do zero. Com um catálogo pronto, a IA escolhe uma peça profissional, troca texto, cor e fonte e a coloca na timeline.

**Pronto quando:** uma IA do Editor lista o catálogo, escolhe uma peça, renderiza com o texto do projeto, sem internet, e recebe um `editorAssetId` para usar na timeline.

## O que entra

- 78 peças de `heygen-com/hyperframes` (Apache-2.0), úteis para videoclipe e diferentes entre si: identificação do cantor, títulos, sobreposições, transições e fundos.
- Cada peça funciona offline: GSAP e fontes vão junto, sem CDN.
- Duas ferramentas MCP, iguais para todas as IAs: `hyperframes_catalog` (consulta) e `hyperframes_render` (renderiza e importa).
- As instruções do Editor mandam consultar o catálogo antes de criar do zero.

## Ampliação de 28/12/2026

Mathias não tem o After Effects; a integração com ele ficou fora. O catálogo passou de 39 para 78 peças. A novidade é a categoria `lyrics` (letra cantada): a IA envia as frases das legendas com início e fim, e o Atlas distribui as palavras dentro de cada frase. O tempo de cada palavra é, portanto, estimado pelo comprimento, não medido na voz. Foram retiradas as peças com texto fixo em inglês, sem acentos, com fundo que manchava o título ou parecidas com outras.

## O que não entra

- Painel ou botão para o usuário.
- CLI, Studio, Puppeteer e nuvem do HyperFrames; Remotion.
- Peças de aplicativo, código, chat, anúncio, marcas de terceiros e WebGPU.
- Mudança nos 338 títulos nativos, nos projetos ou na exportação.

## Regras

- Só entra peça que renderiza certo no motor do Atlas, conferida por imagem.
- Texto com acento, texto longo e aspas não quebram a peça.
- Títulos e identificação passam pelo mesmo controle de transparência já existente.
- Valor inválido é recusado com a lista do que é aceito, em vez de virar o padrão em silêncio.
- Durações maiores seguram a peça parada no meio; entrada e saída mantêm a velocidade.

## Abordagens

1. **Peças adaptadas + motor atual (escolhida).** Leve, offline e reaproveita sandbox, controle alfa e importação. Exige adaptar cada peça.
2. **CLI oficial do HyperFrames.** Traz tudo, mas pesa e depende de Chrome e `ffprobe` próprios; a prova de conceito de 02/12/2026 desaconselhou.
3. **As 452 peças de uma vez.** Muita coisa repetida ou sem uso em clipe.
