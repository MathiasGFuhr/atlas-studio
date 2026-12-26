# Instalador "Palco": design aprovado em 25/12/2026

**Por quê:** a pessoa precisa se empolgar antes de abrir o Atlas, tanto na instalação quanto na atualização.

## O que a pessoa vê
- **Primeira instalação, tela cheia e com som:** escuro, faísca, logo e um botão **Instalar** (pasta num link discreto).
  As colunas de som acendem da esquerda para a direita conforme o progresso, e a trilha ganha camadas (pulso, baixo,
  bateria, refrão). Aos 100%: silêncio, explosão que forma a logo, "Toda música merece um filme." O Atlas abre sozinho.
- **Atualização, sem cliques:** versão antiga → nova, novidades passando como créditos, impacto curto, o Atlas reabre.

## Regras
- Progresso real (bytes gravados pelo instalador); sem número inventado.
- Mudo (M), sair da tela cheia (F11) e fechar (Esc) antes de começar. Durante a cópia só dá para minimizar.
- Animações desligadas no Windows: versão calma, sem explosão nem tremor.
- Se a parte visual falhar, o assistente atual assume. Instalação para todos os usuários continua no assistente.
- Projetos, bancos e a atualização automática continuam iguais. Nada é publicado nesta etapa.

## Abordagens
1. Enfeitar o assistente NSIS: barato, mas não chega ao nível pedido.
2. **Escolhida:** programa visual leve que comanda o instalador NSIS em modo silencioso.
3. Trocar o instalador inteiro: arrisca a atualização de quem já usa o Atlas.

## Como (decisões do construtor)
- C# compilado com o `csc.exe` do Windows (.NET 4.x, já presente no Windows 10/11) e OpenGL 3.3, com os shaders do "Mergulho".
- Um executável só, com sons, fontes e marca embutidos. Compilado no `afterPack`, então local e CI usam o mesmo caminho.
- Novidades lidas do campo `body` do workflow da versão; sem ele, a atualização roda sem créditos.
- Limite conhecido: sem assinatura digital, o Windows pode avisar "editor desconhecido" antes da nossa tela.
