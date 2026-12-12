# Limitações conhecidas (estado real)

Esta lista é atualizada a cada integração. Os itens resolvidos saem daqui e passam a constar no Test Report e na matriz de capacidades.

## Editor manual
- Não há keyframes, curvas Bézier nem editor de curvas.
- Não há roll, slip, slide nem ripple trim.
- Não há solo, agrupamento, marcadores do usuário nem altura de faixa ajustável.
- Mídia não tem posição, rotação, âncora, crop, máscaras, modos de mesclagem nem velocidade.
- O monitor não tem área segura, zoom acima de 100% nem pan.
- A exportação perde a placa, a animação e o espaçamento dos 507 textos clássicos. Os títulos AtlasMotion são exportados fielmente.
- 6 efeitos só aparecem no preview: shockwave, pixi-bulge, twist, ripple, bits-particles e bits-magic-rings.
- A biblioteca de textos não segue a meta de 300 modelos por gênero (100 gospel/worship, 100 country, 100 rock). O AtlasMotion tem Gospel 100, Country 40 e Rock 41.

## AI Director
- O diretor só começa quando alguém clica: não existe disparo automático no pipeline de produção.
- O supervisor de sessão pode ser contornado por 3 entradas legadas, e o lock dele fica só em memória.
- A percepção visual se resume a frames amostrados e enviados ao LLM. Não há como verificar se o modelo "viu" de fato, e o lipsync não é verificado automaticamente. **Toda aprovação final continua exigindo revisão humana complementar.**
- A pesquisa externa real usa a Wikipedia/Wikimedia Commons e o oEmbed do Vimeo. A busca na API do Vimeo exige `ATLAS_VIMEO_ACCESS_TOKEN`, e não há busca web geral.
- A memória de originalidade compara só a estrutura. Não há comparação perceptual nem semântica.

## Renderização e performance
- Não há aceleração por hardware na codificação ou decodificação.
- A exportação roda num único processo FFmpeg com N entradas, o que pesa em projetos longos.
- A timeline não é virtualizada.
- Os workspaces de composição não têm limpeza automática.
- O WebGL do Code Lab roda em SwiftShader (CPU). O GSAP não entra no pacote (`!node_modules/gsap/**`).
- O HyperFrames é só detectado: o motor `hyperframes_html` é o renderizador CDP do próprio Atlas.

## Música e Flow
- O mapa musical do editor recalcula DSP mono em vez de reaproveitar a análise da produção. Quando isso falha, as seções são divididas por percentuais fixos.
- O plano de segmentação não tem alvo preferido de cerca de 25 s. O teto é 24 s (HQ-A) ou 30 s (Original).
- O ledger de créditos e o gate de orçamento (`flowCreditGateRuntime`) existem só como contrato e teste. Por decisão anterior, o orçamento foi simplificado.

## Ambiente
- Testes que já falhavam antes do merge (lista no Test Report T0) dependem de Flow, Librosa ou temporização e continuam falhando.

## Candidato local Flow e MCP

- O teto opcional por produção protege os envios de geração do cliente Atlas para o FlowPilot HTTP. Tentativas sem resposta mantêm a reserva. O modelo ainda exige confirmação do projeto remoto, do custo e do saldo na conta ativa. Submissões manuais, outros transportes e retentativas internas do provedor ficam fora da contabilidade.
- O corte local de O Muro Caiu tem cobertura visual completa no teste de decodificação. V04 e V11 seguem em imagem e V03 e V07 têm pendências registradas de continuidade. Os seis quadros de inspeção autenticada estabelecem presença e composição em pontos observados. Revisão final de sincronismo e movimento continua pendente.
- A alteração de posição dos clipes travados foi corrigida no ripple e na remoção de faixa. Os outros caminhos de edição precisam de homologação antes de se declarar proteção universal das travas.
