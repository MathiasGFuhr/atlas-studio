# Limite de solicitações ao FlowPilot

O limite é opcional por projeto. Para ativá-lo em um perfil do Atlas, crie `flow-generation-limits/policy.json` dentro do diretório de dados desse perfil. Use os IDs já verificados do projeto local e do projeto remoto. O exemplo usa identificadores ilustrativos.

```json
[
  {
    "projectId": "id-do-projeto-no-atlas",
    "flowProjectId": "id-do-projeto-no-flow",
    "maxRequests": 25
  }
]
```

Sem esse arquivo, o Atlas usa o fluxo existente. Valores de `maxRequests` vão de 1 a 25. Se o ID local ou remoto corresponder a uma entrada, os dois IDs precisam corresponder à mesma entrada. Um erro na política ou na gravação da reserva também bloqueia a solicitação. Solicitações cujos dois IDs estão fora da política seguem o fluxo existente.

O cliente HTTP registra uma vaga em `flow-generation-limits/requests` antes de enviar cada criação de imagem, edição com geração ou criação de vídeo. Perfis com o mesmo diretório compartilham as vagas. A vaga permanece ocupada quando o processo reinicia ou o envio fica sem resposta. Uma nova tentativa de geração ocupa outra vaga, mesmo que repita o identificador local da primeira. Consultas, sondagens de capacidade e downloads seguem disponíveis quando o limite é atingido.

O registro começa com a ativação da política e cobre os envios desse perfil do Atlas para o FlowPilot HTTP. Para usar o teto desde a primeira geração, ative-o antes de iniciar. Se o projeto já tiver tentativas anteriores, reconcilie essas tentativas e configure somente o saldo restante, se houver. Preserve as reservas durante a homologação. A contabilização de créditos, submissões diretas no Google Flow, transportes MCP alternativos e eventuais reenvios internos do FlowPilot ficam fora desse registro.
