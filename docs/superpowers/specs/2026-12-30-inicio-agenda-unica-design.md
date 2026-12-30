# Início: agenda única de todos os canais

Aprovado em 30/12/2026, sobre uma imagem montada com a agenda real.

**Por quê:** a tela tinha informação demais e o calendário mostrava um canal por vez. Quem abre o Atlas precisa
bater o olho e saber o que sai hoje e o que sai amanhã.

## O que a tela mostra

1. Saudação e **Novo projeto musical**.
2. **Hoje**, o maior bloco: o que falta publicar, com capa, título curto e artista. O que já saiu vira uma linha.
   Sem nada pendente, o bloco diz isso e aponta o próximo lançamento.
3. **Amanhã**, ao lado, no mesmo formato e menor.
4. **Todos os canais:** quatro semanas a partir da semana atual, com foto e nome do artista. Pendentes primeiro;
   publicados apagados e com ✓; até quatro por dia, ou três e "mais N", que abre o dia. As setas andam quatro semanas.
5. Rodapé só quando há o que dizer: vídeos antigos não marcados como publicados e tarefas atrasadas ou para hoje.

**Saem do Início:** Projetos recentes, Próximos lançamentos, Atividade recente e o cartão de Tarefas. As páginas de
projetos, agenda, publicados e tarefas não mudam.

**Fora do escopo:** horário (o cadastro só guarda o dia), arrastar para reagendar, filtro por canal, mudança no banco.

## Decisões

- Quatro semanas corridas em vez do mês: no dia 30, o mês mostraria quase só o passado.
- Foto e nome em vez de cor: todos os canais estão com a mesma cor. Nome em vez de título: o título não cabe na célula.
- Sem capa, entra a foto do artista. Sem foto, as iniciais.
- Alternativas descartadas: mês fechado (acima) e lista corrida (não mostra os dias vazios).

## Peças

| Arquivo | Papel |
|---|---|
| `src/renderer/lib/homeAgenda.ts` (+ teste) | regras puras: janela, agrupamento, título curto, resumo do dia |
| `src/renderer/lib/useTodayKey.ts` | a data de hoje, que vira sozinha à meia-noite |
| `src/renderer/components/home/ArtistFace.tsx` | foto do artista ou iniciais |
| `src/renderer/components/home/HomeDayPanel.tsx` | Hoje e Amanhã |
| `src/renderer/components/home/HomeAgendaCalendar.tsx` | calendário único |
| `src/renderer/pages/HomePage.tsx` | leitura dos dados e composição |

## Casos que os testes prendem

Virada do ano na janela; título que é só o nome do artista; dia com mais de quatro vídeos; dia todo publicado;
vídeo antigo sem marcação; app aberto na virada da meia-noite.
