# Originalidade e revisão temporal do Atlas AI Director

## Decisões de implementação

| Área | Fluxo atual | Limite da evidência |
| --- | --- | --- |
| Concepção | O diretor recebe letra integral, seções, sinais da música e briefing. A resposta pode registrar alternativas com abertura, desenvolvimento, clímax, encerramento e justificativa. A opção escolhida entra no briefing do editor. | Os campos indicam a decisão editorial do provedor. A correspondência entre a decisão e o vídeo exige verificação da timeline e da prévia. |
| Abertura e encerramento | Montagens iniciais em modo autônomo ou diretor criativo completo, com provedor de IA, deixam os grafismos para decisão autoral e preparam áudio e legendas. | Projetos antigos com grafismos existentes abrem com seus clipes. A política se aplica ao novo preenchimento automático. |
| Memória do artista | O Atlas compara ordem, duração relativa, movimento, entrada ou saída e revelação gráfica. O histórico exclui o projeto ativo. Para uma assinatura antiga sem sequência, tenta recuperar a timeline do mesmo artista. | O alerta é estrutural. A memória ainda carece de embeddings visuais, hashes perceptuais e comparação semântica calibrada. |
| Pesquisa | A busca textual da Wikipédia continua disponível. O catálogo público do Vimeo usa a credencial de leitura configurada em `ATLAS_VIMEO_ACCESS_TOKEN`. Um link público direto pode entregar a miniatura oficial via oEmbed. | Uma miniatura pode mostrar uma arte promocional. Ela permite avaliar aquele quadro, com a reprodução e a análise de montagem ainda pendentes. [Vimeo oEmbed](https://developer.vimeo.com/api/oembed/videos) · [Catálogo Vimeo](https://developer.vimeo.com/api/reference/videos) |
| Revisão | O broker registra projeto, revisão, hash, intervalo, áudio, decodificação e amostras. A revisão final amostrada precisa cobrir a timeline em intervalos contíguos, inclusive abertura e coda. Lacunas ficam no relatório. A exportação automática autoral espera uma revisão concluída da versão atual. | O método combina frames e decodificação. A reprodução artística integral continua como etapa própria. |
| Correção | A ferramenta `audit_timeline_originality` permite ao diretor comparar a versão inicial, reformular e validar novamente. Um alerta estrutural persistente mantém ressalvas no turno. | A correção depende das decisões e das operações de edição do agente. |

As alterações reutilizam o MCP, o FlowPilot, a biblioteca de mídia licenciada e o ambiente procedural do Atlas. O broker continua sendo a entrada para edições com controle de revisão e dos clipes protegidos.

## Evidências de validação

- Passaram 43 testes focados em nove suítes. O teste integrado renderizou um trecho intermediário e uma prévia de toda a timeline com FFmpeg, examinou quadros reais pelo MCP e verificou que a primeira deixava lacunas.
- O oEmbed retornou uma miniatura pública real de um vídeo do Vimeo em perfil local isolado. A busca autenticada pelo catálogo possui testes de contrato. A homologação online do catálogo requer uma credencial de leitura configurada. [Vídeo do Vimeo usado na prova](https://vimeo.com/76979871)

- Um ensaio controlado com mídia local de Deus Tinha Lugar na Mesa reproduziu a ordem inicial usando outros arquivos. A análise sinalizou a abertura. A remontagem foi aplicada pelo broker e o render de 12 segundos foi refeito. A segunda auditoria ficou sem a coincidência, com o hash do WAV original preservado. Os dois MP4s e o relatório JSON acompanham a entrega.

## Homologação de produção

A comparação de quatro videoclipes em formatos distintos, duas obras semelhantes do mesmo artista e dois briefings para a mesma faixa exige rodadas integrais do provedor em projetos isolados. A integração com o Flow exige geração, recuperação, inspeção e uso da mídia criada, seguindo a autorização e o orçamento da produção. Os ensaios deste documento comprovam partes desses fluxos.
