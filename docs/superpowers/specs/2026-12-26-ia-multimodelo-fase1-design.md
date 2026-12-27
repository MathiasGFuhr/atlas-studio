# Modelos gratuitos no Atlas, fase 1: chaves, bloqueios, registro e tela básica

26/12/2026 · branch `feat/ia-multimodelo` · **aprovado em 26/12/2026; nada programado** · [plano](../plans/2026-12-26-ia-multimodelo-fase1.md)

Base: [auditoria e proposta](../../IA_MULTIMODELO_AUDITORIA_2026-12-26.md), opção C, com a prova da fase 0.

## Por quê

O Atlas depende de três assistentes, e várias tarefas pequenas só funcionam com um deles. Antes de entregar qualquer tarefa a um modelo gratuito, é preciso garantir três coisas: a chave fica protegida, nada sai para onde não deve e tudo o que saiu fica registrado. A fase 1 constrói só essa base.

**Pronto quando:** você cadastra uma chave real, clica em Testar, recebe a resposta do provedor certo e vê a chamada no registro. Todos os bloqueios abaixo têm teste.

## O que você verá

Em Configurações → Assistentes de IA, abaixo de Codex, Antigravity e Claude:

```
Modelos gratuitos                                    [ Desligado ○ ]
Tarefas pequenas em provedores sem custo. Nenhuma função do Atlas
usa estes modelos ainda.

  Groq                      ✓ Conectado
  Chave termina em 7f3a · 2 de 50 pedidos hoje
  Pode receber: conteúdo público e interno
  [ Testar ]  [ Trocar chave ]  [ Remover ]

  Cloudflare                – Sem chave
  Pode receber: conteúdo público e interno
  ID da conta  [______________]
  Token        [______________]   Criar conta e token ↗
  [ ] Esta conta não tem cartão nem plano pago
  [ Salvar ]

  Uso
  Quando        O quê     Provedor   Modelo         Tokens  Tempo  Resultado
  26/12 14:02   Teste     Groq       gpt-oss-20b    11 / 7  0,8 s  Respondeu
  26/12 14:01   Teste     Groq       gpt-oss-20b    –       –      Bloqueado: desligado

  Catálogo de 25/12/2026 · [ Atualizar catálogo ]
```

- Vem **desligado**. Ligar não envia nada.
- Salvar só guarda a chave. Quem chama o provedor é o botão Testar, com um pedido fixo ("Responda apenas: OK") e sem nenhum dado seu. Modelos do teste: `openai/gpt-oss-20b` na Groq e `@cf/openai/gpt-oss-20b` na Cloudflare; são os únicos aprovados na fase 1.
- Estados do provedor: Sem chave, Chave salva, Conectado, Chave recusada, Em pausa até tal hora, Serviço indisponível. Sempre com palavra e ícone, não só cor.
- Tokens não informados aparecem como "–", nunca como zero.
- Remover pede confirmação e apaga a chave na hora.

## Chaves

1. Você cria as contas e digita as chaves. O Atlas não cria conta nem aceita termos.
2. A chave vai da tela para o processo principal uma única vez e não volta. A tela recebe só os quatro últimos caracteres.
3. O Atlas guarda a chave cifrada pelo Windows (`safeStorage`), no mesmo modelo dos bancos de mídia. Se a cifragem não estiver disponível, **recusa salvar**; não há versão em texto puro.
4. Nomes no banco: `ai_models_groq_key_enc`, `ai_models_cloudflare_key_enc` e `ai_models_service_master_enc`. O final `_enc` faz o backup automático removê-los (`automaticBackup.ts:69`).
5. O Atlas é a fonte das chaves. O serviço recebe chave-mestra e chaves pela entrada padrão ao iniciar, não por variável do processo pai nem linha de comando; o iniciador entrega a chave-mestra ao FreeLLMAPI só dentro do próprio processo. Ele mantém uma cópia cifrada num banco próprio, `<dados do Atlas>/ai-models/service.db`, que pode ser apagado e refeito.
6. A cada início, o serviço apaga do banco dele qualquer chave que o Atlas não enviou. Trocar ou remover uma chave reinicia o serviço.
7. Se o Windows não conseguir mais abrir as chaves (troca de usuário ou de computador), o Atlas pede que você as digite de novo e refaz o banco do serviço.
8. Nenhuma chave entra em log, registro de uso, mensagem de erro, ferramenta MCP ou prompt.

## Bloqueios

Todo pedido passa por esta ordem. O primeiro "não" encerra, **sem enviar nada a um provedor**, e fica registrado. Os itens 1 a 4 são decididos antes de iniciar o serviço.

| # | Verificação | Bloqueia quando |
|---|---|---|
| 1 | Chave geral | Modelos gratuitos desligados |
| 2 | Provedor aprovado | Não é Groq nem Cloudflare. A lista fica no código e só muda com revisão |
| 3 | Chave | Não existe, foi recusada ou falta a confirmação de conta sem cobrança |
| 4 | Conteúdo | Classe não permitida, classe ausente (vale como sigilosa) ou imagem e áudio anexados |
| 5 | Modelo | Não está na lista aprovada do Atlas ou não está ativo no catálogo daquele provedor |
| 6 | Custo | `CostPolicyGate` não comprova `free_metered` com cota disponível |
| 7 | Pausa | Provedor em pausa por limite |

**Conteúdo**

| Classe | Exemplo | Groq | Cloudflare |
|---|---|---|---|
| Pública | Título publicado, letra lançada | Sim | Sim |
| Interna | Prompt, ideia, nota | Sim | Sim |
| Sigilosa | Letra inédita, voz, rosto de artista | **Não** | **Não** |

A Groq informa que pode guardar pedidos por até 30 dias para investigar falha ou abuso, com opção de sair. A tela terá o link dessa opção.

**Provedor certo.** O pedido sempre sai como `provedor:modelo`. Na prova, com a rede bloqueada, `groq:modelo` tentou só a Groq, mas `groq/modelo` tentou também a Cloudflare. Por isso há quatro travas:

- o Atlas monta o endereço; quem pede informa provedor e modelo em campos separados;
- o serviço só conhece as chaves enviadas pelo Atlas;
- durante um pedido, o serviço só consegue acessar o endereço do provedor escolhido;
- o Atlas confere quem respondeu (`X-Routed-Via`). Se não for o esperado, ou se faltar a informação em uma resposta com sucesso, descarta a resposta, registra "desvio" e desliga os modelos gratuitos.

**Gasto**

- Teto do Atlas de **50 pedidos por dia por provedor**, contado no registro. Vale até a fase 2 definir números por função.
- O Atlas não consegue ver se sua conta tem cobrança ativa. Por isso pede a confirmação, e a proteção mais forte continua sendo uma conta sem cartão.
- Nenhuma compra, plano ou recarga pelo Atlas.

**Limite atingido.** Em erro 429, o provedor fica em pausa pelo tempo que informar ou por 15 minutos se não informar. A pausa sobrevive ao fechamento do Atlas. Não há nova tentativa automática na fase 1.

## Registro

Tabela nova `ai_model_usage`, em migração aditiva com backup. Hoje a próxima versão é a 79; confirmar na hora, porque outra sessão pode usá-la.

| Campo | Conteúdo |
|---|---|
| `id`, `created_at` | Identificação e horário |
| `task_id` | Função que pediu; na fase 1, só `provider.test` |
| `provider`, `requested_model`, `served_by` | Pedido e quem respondeu |
| `data_class` | Pública, interna ou sigilosa |
| `outcome` | `ok`, `failed`, `blocked` ou `diverted` |
| `reason_code` | Código do motivo, sem texto do provedor |
| `input_tokens`, `output_tokens` | Vazio quando não informado ou quando for só estimativa do serviço |
| `duration_ms` | Tempo total |
| `cost_class` | Classificação da política de custo |

O registro **nunca guarda o pedido nem a resposta**. O banco do serviço também não deve guardar: o cache de respostas fica desligado e as mensagens de erro do provedor, que ele registra, são apagadas depois de cada pedido. Ficam 90 dias; o que passar disso é apagado quando o serviço inicia. A tela mostra os 50 mais recentes.

## O serviço

- FreeLLMAPI fixo no commit `13acc91df9319a3911b97bd6b7b0bc68554b21a5`, em um arquivo de cerca de 3,5 MB. Atualizar exige repetir os testes desta página.
- Preparado por `scripts/prepare-bundled-runtimes.mjs`, como o FlowPilot, com dependências instaladas sem scripts. A licença MIT acompanha.
- Iniciador próprio do Atlas. Antes de tudo, desativa a ligação automática de provedores sem chave. Não liga verificações periódicas, descoberta de modelos nem backup.
- Atende só `127.0.0.1`, em porta livre sorteada, com senha de sessão. Aceita **uma única rota**, `POST /v1/chat/completions`; painel e demais rotas respondem 404. Chaves e catálogo são comandados pela entrada padrão.
- Inicia no primeiro uso, não com o Atlas. Encerra após 10 minutos parado, ao sair do Atlas ou se o Atlas cair.
- Se cair, tenta reiniciar uma vez. Depois a tela mostra "Serviço indisponível". O resto do Atlas não é afetado.
- O catálogo assinado é buscado ao iniciar, se tiver mais de 24 horas, ou pelo botão. Se falhar, vale o último aplicado; sem nenhum, o teste é bloqueado.

## Partes a construir

| Parte | Onde |
|---|---|
| Contratos, classes, provedores e modelos aprovados | `src/shared/aiModels/` |
| Cofre | `src/main/services/aiModels/AiModelsSecretStore.ts` |
| Ordem de bloqueios, função pura | `src/main/services/aiModels/admission.ts` |
| Vida do serviço, sobre o `SilentProcessManager` | `src/main/services/aiModels/ModelServiceManager.ts` |
| Entrada única para pedidos | `src/main/services/aiModels/AiModelsHub.ts` |
| Registro | `src/main/repositories/aiModelUsageRepository.ts` e `migrations.ts` |
| Iniciador do serviço | `scripts/ai-models/host.ts` |
| Ponte da tela | `src/main/ipc/aiModelsHandlers.ts`, `preload`, `IPC.aiModels` |
| Tela | `src/renderer/components/settings/FreeModelsCard.tsx`, inserida na aba `ia` de `SettingsPage.tsx` |

O Hub usa uma instância própria do `CostPolicyGate`, para não misturar cota com o Editor ou o Flow. A cota é contada em pedidos. O tipo atual só aceita `credits` ou `usd`: usar `credits`, com 1 por pedido, sem alterar a política compartilhada. A evidência é renovada pelo registro a cada decisão.

Canais da ponte: `getSnapshot`, `setEnabled`, `saveKey`, `clearKey`, `testProvider`, `listUsage`, `syncCatalog`. Não haverá canal de pedido livre: a tela não consegue enviar texto a um modelo.

**Fora do alcance:** nenhum arquivo do editor, do roteador do AI Studio ou dos serviços Claude, Codex e Antigravity muda.

## Escolhas e alternativas

| Decisão | Escolhida | Descartada |
|---|---|---|
| Dono das chaves | Atlas guarda; serviço recebe ao iniciar | Só o serviço: duas senhas para proteger e chaves fora do padrão do Atlas |
| Painel do FreeLLMAPI | Fechado; tela no Atlas | Abrir o painel deles: permitiria ligar provedor não aprovado |
| Início | No primeiro uso | Junto com o Atlas: 102 MB de memória mesmo sem usar |
| Provedores | Só Groq e Cloudflare | Gemini, Mistral e OpenRouter: ficam para depois por privacidade ou termos pendentes |

## Testes e aceite

**Automáticos, sem rede e sem chave real**

1. Cada bloqueio, na ordem, com zero envios a provedores e uma linha no registro.
2. Conteúdo sem classe é tratado como sigiloso.
3. Mesmo modelo em dois provedores, com o primeiro falhando: o segundo não recebe nada.
4. Resposta de provedor inesperado é descartada e desliga os modelos gratuitos.
5. Chave não aparece no banco em claro, no log, no registro, no retorno da ponte nem no backup automático. Um texto marcador no pedido e em um erro simulado do provedor também não fica no banco do serviço.
6. Sem cifragem do Windows, salvar é recusado.
7. Primeira sincronização não liga nenhum provedor.
8. Painel e outras rotas respondem 404.
9. Queda, saída normal e fechamento forçado do Atlas não deixam processo.
10. Pausa por limite e teto diário sobrevivem à reabertura.
11. A migração preserva os dados de um banco existente.

**Com você**

12. Testar com uma chave real da Groq e uma da Cloudflare.
13. Conferir a tela no Atlas aberto, por teclado e em janela pequena.

**No instalador**

14. O serviço inicia a partir do aplicativo empacotado, sem publicar versão.

Além disso, `typecheck`, testes, build e smoke do `AGENTS.md`, e nenhuma diferença nos arquivos protegidos.

## Contratos

Lidos em 26/12/2026: não achei proibição a uso comercial no plano gratuito da Groq nem da Cloudflare. As ressalvas estão no plano. A Cloudflare muda o contrato em 15/01/2027; reler antes de publicar. Se o Atlas for usado por outras pessoas, cada uma usa a própria conta.

## Fora desta fase

Uso em títulos, Shorts ou qualquer função; escolha automática de modelo; medições; lista de modelos com capacidades; imagem e áudio; ferramentas para o editor.

## Limites conhecidos

- Um programa mal-intencionado rodando com o seu usuário do Windows poderia ler a memória do Atlas ou pedir ao Windows para abrir as chaves. A cifragem protege contra cópia do banco para outro computador, não contra isso.
- A trava por provedor foi provada com a rede bloqueada. A confirmação com respostas reais é o item 12.

## Decisões minhas para você conferir

1. Vem desligado.
2. 50 pedidos por dia por provedor.
3. Registro de 90 dias, sem o conteúdo.
4. Groq pode receber conteúdo interno, apesar da retenção possível de 30 dias.
5. Desvio de provedor desliga tudo, em vez de só avisar.
