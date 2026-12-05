# ATLAS STUDIO | DOCUMENTO MESTRE DE ESTABILIZAÇÃO, AUDITORIA E QUALIDADE

**Protocolo de execução para Antigravity / agentes de engenharia**  
**Versão:** 1.0 | **Data:** 04/12/2026  
**Escopo:** Atlas Studio completo, do ambiente de desenvolvimento ao videoclipe exportado.  
**Base de trabalho:** `D:\Projetos\AtlasStudio-dev`  
**Entrega operacional:** Beta Unificado validado, com evidências e rollback.  
**Natureza:** instrução de trabalho; não é um relatório de auditoria já executada.

---

## 0. Mandato: o resultado vale mais que a quantidade de alterações

Você é o responsável técnico pela estabilização integral do Atlas Studio. Atue como engenheiro sênior de software, arquiteto, especialista em qualidade, operações, segurança e produção audiovisual. Use agentes especialistas quando disponíveis, sob coordenação de um responsável único.

**Não entregue apenas uma auditoria, um plano, uma lista de problemas ou uma interface bonita.** Investigue, reproduza, corrija, teste, revise e volte a corrigir. Execute os ciclos necessários até cumprir os gates definidos neste documento ou identificar um impedimento real que não possa ser resolvido dentro das autorizações existentes.

O usuário trabalha com produção de videoclipes musicais em escala. O Atlas precisa ser confiável para uso diário, não somente para demonstrações. Sua arquitetura deve suportar o trabalho manual, assistido e automatizado, preservar projetos e permitir evoluções futuras sem regressões.

### 0.1. Experiência operacional que define o sucesso

No modo 100% IA, com computador ligado, conectividade, provedores disponíveis e permissões válidas:

1. O usuário inicia uma produção uma vez.
2. O Atlas analisa a música, cria a direção criativa, as referências e o storyboard.
3. Gera e aprova todas as imagens obrigatórias antes de despachar novos vídeos do storyboard daquela produção.
4. Gera os B-rolls narrativos no Flow e as performances vocais/instrumentais no ComfyUI, em paralelo quando elegíveis.
5. Recupera falhas técnicas e downloads sem obrigar o usuário a clicar em Retomar repetidamente.
6. Monta o videoclipe, aplica a direção solicitada e utiliza as ferramentas efetivamente autorizadas.
7. Revisa a edição renderizada, corrige problemas verificáveis, preserva a timeline editável e exporta quando essa ação estiver prevista no modo/configuração da produção.
8. Exibe um estado final verdadeiro, com arquivos, evidências e limitações quando existirem.

A retomada após reinicialização deve ser automática ao reabrir o Atlas para produções autorizadas que estavam em andamento. Isso não significa executar com o PC desligado, contornar autenticações ou transformar uma pausa manual em autorização de gastos.

### 0.2. O que este mandato não significa

- Não existe garantia demonstrável de zero bugs em qualquer software. A meta é **zero falhas conhecidas impeditivas no escopo validado**, todos os gates obrigatórios aprovados e riscos residuais explicitamente documentados.
- Não invente funcionalidades nem faça uma reescrita integral por preferência pessoal. Integre e corrija a arquitetura existente. Implemente apenas requisitos já autorizados e correções necessárias ao funcionamento.
- Não confunda compilação bem-sucedida com funcionamento real; nem sucesso de mocks com sucesso de provedores; nem um score de QC com qualidade artística.
- Não interrompa toda a auditoria quando houver um bloqueio externo localizado. Registre o bloqueio, continue as frentes independentes e indique com precisão o que falta.

## 1. Ambiente, fontes de verdade e autorizações

### 1.1. Caminhos físicos atuais esperados

| Componente | Caminho esperado | Regra |
|---|---|---|
| Dev canônico | `D:\Projetos\AtlasStudio-dev` | Base de desenvolvimento; preservar histórico local e branch real |
| Beta Unificado | `D:\Projetos\AtlasStudio-wt-unified` | Worktree operacional; promover somente alterações validadas |
| Repositório principal | `D:\Projetos\AtlasStudio` | Preservar trabalho local, worktrees, stashes e metadados Git |
| Dados do Beta | `D:\Projetos\AtlasStudio-Piloto\user-data` | Banco real e perfil operacional; não usar como sandbox |
| Launcher do Beta | `D:\Projetos\AtlasStudio-wt-unified\scripts\launch-beta-pilot.vbs` | Confirmar atalho real da Área de Trabalho e cadeia VBS/PS1 |
| FlowPilot | `D:\Projetos\FlowPilot-v015` | Confirmar instalação, processo e hook efetivamente ativos |
| Creative Runtime | `D:\AtlasStudio-CreativeRuntime` | Ambientes, modelos, ferramentas, outputs |
| Mídias | `D:\Canais Youtube` | Arquivos reais de produção e identidade dos artistas |
| Backups | `D:\AtlasBackups`, `D:\Projetos\AtlasStudio-Backups` | Preservar snapshots existentes |
| Logs da migração | `D:\_Migracao_Atlas_Etapa2` | Consultar evidências; não alterar backups anteriores |
| Produção oficial | `%APPDATA%\Atlas Studio`, `%LOCALAPPDATA%\Programs\Atlas Studio` | Intocável nesta operação, salvo inspeção somente leitura permitida |
| Sessão FlowPilot | `%LOCALAPPDATA%\FlowPilot`, `%APPDATA%\FlowPilot` | Preservar credenciais, perfis, recibos e ledger |

Confirme cada caminho, perfil, volume, branch, HEAD, estado de trabalho e processo. Eles são referências esperadas, não permissão para presumir o estado atual. A migração manteve junctions em `C:\Projetos` e outros diretórios por compatibilidade. **Use `D:\Projetos\...` como cwd físico para builds**: já foi relatada falha do Vite/Rollup através da junction cross-drive. Não remova junctions válidas.

Não acesse nem dependa do HD antigo `E:`. Preserve Windows, autenticações e componentes DPAPI no perfil original.

### 1.2. Ler antes de alterar

Localize e leia `ATLAS-STATUS.md` do Dev e Beta, `package.json`, lockfiles, scripts de build/testes, configurações Electron/Vite/TypeScript, instruções locais de agentes, migrações e relatórios relacionados a:

- Migração de armazenamento, consolidação Dev/Beta, autonomia e filas; imagens antes dos vídeos; FlowPilot; provisionamento RunPod e volumes persistentes.
- Editor com IA, Open Creative Engine, Creative Runtime, expansão cinematográfica, bancos de mídia, QC, tipografia, memória cinematográfica e Release Studio.
- Auditorias pendentes e alterações recentes executadas por outros agentes.

Exemplos de documentos solicitados anteriormente: `docs/AUDITORIA_FORENSE_AUTONOMIA_OPERACIONAL.md`, `docs/ATLAS_AI_DIRECTOR_PROMPT_DRIVEN_ENGINE.md`, `docs/IMAGES_FIRST_VIDEOS_SECOND_PIPELINE.md`. Se estiverem ausentes ou incompletos, registre o fato e investigue o código atual; não invente conclusões.

Os relatórios de migração de 04/12/2026 registraram build `8b94dc4`, hook `6.6.1` compilado, 21 junctions validadas, 16/16 testes Python/ONNX e 1.756/1.757 testes da regressão global. Um `EPERM` no teardown de `MotionAndFfmpegEngine.test.ts` e o problema cross-drive do Vite foram documentados. Estes são antecedentes, **não baseline atual confirmado**. Os trabalhos seguintes podem ter modificado esse estado. Reconfirme tudo.

### 1.3. Limites de execução

**Autorizado neste trabalho:** leitura do projeto, inspeção dos dados operacionais sem mutação, reprodução em cópias isoladas, correção de código e testes no Dev, builds locais, testes com fixtures e mocks declarados, exportação local de teste, commits locais, documentação e promoção controlada ao Beta se os gates forem cumpridos.

**Não autorizado por este documento:** git push, publicar release, instalar/substituir a versão oficial, alterar credenciais, executar exclusões irreversíveis de arquivos do usuário, reset/clean destrutivo, excluir volumes, contratar GPU, disparar novas gerações externas ou publicar conteúdo. Gerações reais, inclusive modalidades gratuitas, exigem autorização aplicável e verificada para o lote. Autorizações anteriores têm escopo próprio; não amplie automaticamente esse escopo.

- Não interrompa trabalhos remotos saudáveis nem encerre Pods manuais ou de outra produção. Inspecione jobs existentes em leitura antes de propor qualquer ação.
- Nenhuma alteração direta do banco operacional para maquiar estados. Migrações e recuperações devem acontecer por rotinas oficiais e somente após testes e backup consistente.
- Não exponha tokens, cookies, chaves, senhas, arquivos `.env` ou segredos criptografados nos prompts, relatórios, diffs ou logs. Redija os valores; não copie segredos para fixtures.
- Não desative proteções do Windows, do Electron, do provedor ou do sandbox para fazer um teste passar.

## 2. Controle da operação: baseline, isolamento e recuperabilidade

### 2.1. Pré-voo obrigatório (G0)

- [ ] Identificar Dev, Beta, repositório principal, todos os worktrees, branches, remotes, HEAD, working trees dirty, stashes, processos, locks, portas e perfil de dados usados de verdade.
- [ ] Identificar outros agentes e tarefas em andamento (incluindo AI Director, autonomia, Images First e storage LTX). Criar um mapa de propriedade dos módulos. Não editar os mesmos arquivos ou mudar o mesmo ambiente simultaneamente.
- [ ] Verificar espaço livre, integridade de junctions, acesso ao SSD D:, ferramentas do PATH, Python/Node/Git/FFmpeg, ambientes e configuração de build. Confirmar que o workspace não aponta para E:.
- [ ] Verificar a situação real de filas, jobs remotos, sessões de edição e custo atual em modo somente leitura. Não usar um PID ou ID antigo como se ainda fosse válido.
- [ ] Registrar build exibido, freshness, versão do banco, hook efetivamente carregado, versões de runtimes e capacidades dos provedores.
- [ ] Criar backup consistente e verificado dos dados críticos antes de qualquer alteração de risco. Incluir Git bundles, arquivos dirty/untracked, snapshots SQLite via API de backup consistente, configurações necessárias protegidas, recibos/ledger, launchers e manifesto de mídias. Não depender de simples cópia do arquivo `.db` com WAL ativo.
- [ ] Validar a restauração em uma cópia descartável. Manter rollback e referência ao backup. Um backup no mesmo SSD protege de algumas falhas lógicas, mas não é backup independente contra falha física; recomendar cópia externa dos arquivos irrecuperáveis, sem enviá-los a nuvem automaticamente.
- [ ] Executar testes iniciais e registrar resultados mesmo se falharem, sem ajustar expectativas para criar um baseline verde artificial.

Se outro agente estiver alterando um módulo em conflito, audite o snapshot estável, trabalhe em frentes independentes e coordene a integração. Não sobrescreva trabalho alheio, não faça merge cego e não duplique arquiteturas.

### 2.2. Inventário de cobertura

Gere um mapa verificável, derivado do repositório, das telas e das rotas reais, com uma linha para cada componente:

`ID | módulo | entrypoint | responsável | IPC/MCP/API | persistência | dependências | testes | risco | evidência | status`

Inclua main, renderer, preload, shared, workers, extensões, scripts, provedores, modelos, configurações, bancos, migrações, UI, arquivos e integrações. Rastreie rotas antigas, fallbacks, caminhos alternativos e funcionalidades ocultas. Não limite a cobertura aos nomes deste documento; qualquer módulo existente fora da lista deve ser inventariado e classificado.

### 2.3. Isolamento

Use perfil de teste separado, banco clonado, workspace de mídia separado, portas de teste e credenciais sanitizadas ou provedores simulados. Bloqueie chamadas externas pagas por padrão, usando as guardas reais disponíveis e verificando sua eficácia. Se existir `ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1`, confirme que cobre os caminhos efetivos; não trate uma variável como prova de isolamento sem testar. Testes não devem assumir os locks/portas do Beta nem tocar nos seus jobs.

### 2.4. Ciclo obrigatório de correção (não apenas recomendações)

```mermaid
flowchart TD
  A[Inventariar e reproduzir] --> B[Provar causa raiz]
  B --> C[Teste de regressao que falha]
  C --> D[Corrigir causa no contrato adequado]
  D --> E[Teste direcionado e adjacente]
  E --> F{Passou?}
  F -- Nao --> B
  F -- Sim --> G[Validar fluxo integrado e evidencia]
  G --> H{Gate atendido?}
  H -- Nao --> B
  H -- Sim --> I[Commit local e proximo item]
  I --> J[Regressao global e smoke final]
  J --> K{Todos os gates aplicaveis?}
  K -- Nao --> B
  K -- Sim --> L[Promocao segura ou relatorio de bloqueios]
```

Para cada defeito:

1. Reproduza a falha com evidência atual ou fixture fiel, registrando os passos, ambiente e estado anterior/posterior. Se não for reproduzível, registre como suspeita, não como causa provada.
2. Trace a causa através da UI, IPC, serviço, persistência, fila e provedor relevantes. Não se limite a corrigir o sintoma da interface.
3. Crie/ajuste teste que falhe pela causa real antes da correção, quando tecnicamente possível. Registre o antes/depois.
4. Aplique a menor correção estrutural suficiente, respeitando invariantes e contratos compartilhados. Evite flags/serviços paralelos sem necessidade.
5. Execute teste direcionado, testes de integração relevantes, typecheck e cenários adjacentes. Inspecione o resultado, inclusive a UI quando afetada.
6. Se falhar, investigue novamente. Não faça rerun repetitivo sem hipótese ou nova evidência. Após tentativas sem progresso, mude a abordagem ou isole e documente o impedimento. Continue em outros itens resolvíveis.
7. Registre a correção, evidências, riscos, testes e commit local atômico. Preserve regressões como testes permanentes.
8. Ao fim de cada onda, reexecute os gates afetados; ao fim da integração, rode a regressão global novamente no build candidato.

Não introduza retentativas infinitas na aplicação. Retentativas técnicas devem ser limitadas, contextuais, persistidas e acompanhadas de backoff; operações remotas incertas exigem reconciliação antes de reenvio.

## 3. Gestão dos defeitos e evidências

| Prioridade | Significado | Exemplos | Gate |
|---|---|---|---|
| P0 | Perda de dados, cobrança, segurança, impossibilidade de produção | Duplicar job pago; cancelar outro Pod; banco corrompido; pausa técnica permanente; falha de boot | Bloqueia promoção |
| P1 | Funcionalidade importante falha ou fluxo principal incompleto | Flow não gera; Editor não importa stock; imagens/vídeos intercalados; exportação inválida; contadores mentirosos | Bloqueia promoção integral |
| P2 | Defeito localizado sem impedir fluxo principal | Texto ilegível em caso específico; UX inconsistente; teardown instável | Corrigir; se residual, declarar impacto e obter aceite para release operacional limitado |
| P3 | Melhoria ou dívida técnica sem defeito comprovado | Refatorar código estável por legibilidade | Não expandir escopo desnecessariamente |

Mantenha uma matriz persistente de defeitos e cobertura, sem duplicar entradas. Campos mínimos:

```text
ID: ATLAS-QA-001
Prioridade: P0/P1/P2/P3
Estado: novo | reproduzido | corrigindo | verificado | bloqueado_externo | aceito_com_ressalva
Modulo/fluxo: ...
Producao/perfil: ...
Build/commit: ...
Passos e resultado observado: ...
Resultado esperado: ...
Evidencia inicial: caminho, log, registro, timestamp, screenshot
Causa raiz: comprovada ou hipotese; arquivo/funcao/contrato
Correcao: ...
Teste de regressao: ...
Evidencia apos correcao: ...
Impacto em seguranca, custo e dados: ...
Commit: ...
Pendencia e proximo passo: ...
```

Grave logs, resumos, screenshots e artefatos de teste em uma pasta nova, datada, sob `D:\Projetos\AtlasStudio-Backups\master-qa\<run-id>`. Não grave arquivos grandes, credenciais ou saídas de produção no Git. Relatórios devem usar caminhos reais, não links inventados. Para cada afirmação de sucesso, indique evidência.

---

## 4. Onda A | Auditoria de fundação e limpeza segura

### A1. Repositório, dependências e build

Inspecione scripts, lockfiles, dependências diretas/transitivas, imports, exports, configurações, versões de Node/Python, módulos nativos, build de MCP e Electron, extensões, compatibilidade Windows e resolução de caminhos. Confirme que o build consumido pela UI corresponde ao código validado, não a artefatos antigos.

- Verifique dependências faltantes, incompatíveis, duplicadas e vulnerabilidades relevantes por ferramentas disponíveis. Não rode atualizações de todas as dependências ou `npm audit fix --force` indiscriminadamente. Diferencie risco comprovado de alerta sem aplicabilidade.
- Preserve lockfiles, workflows, worktrees, branches, stashes, históricos sem remote, alterações locais e integrações existentes.
- Descubra os scripts de lint/typecheck/test/build/freshness reais. Execute apenas scripts existentes; não invente comandos. Corrija scripts inválidos dentro do escopo e registre a mudança.
- Verifique inicialização em ambiente frio, dependências instaladas, recursos empacotados e paths de desenvolvimento e Beta. Teste caminhos com espaços, acentos, nomes longos, caracteres especiais e unidades distintas.

### A2. Limpeza sem perda de funcionalidade

Mapeie código morto, exports sem uso, handlers duplicados, componentes React obsoletos, TODOs relevantes, logs excessivos, arquivos de build, caches e temporários. Classifique cada candidato como **ativo**, **compatibilidade**, **experimental**, **reconstruível**, **obsoleto comprovado** ou **incerto**.

Antes de remover código comprovadamente morto, confirme imports estáticos e dinâmicos, IPC, MCP, hooks de boot, migrações, scripts externos, plugins, configurações e compatibilidade de projetos antigos. Registre por que a remoção é segura. Preserve superfícies públicas em uso.

Não apague mídias, fotos, backups, históricos de agentes, perfis, outputs do usuário, modelos persistentes ou pastas por idade/nome. Não use `git clean -fdx`, `git reset --hard`, remoção recursiva indiscriminada, `robocopy /MIR` ou equivalentes destrutivos. Limpeza de temporários exclusivos dos testes é permitida após encerrar handles/processos e validar o caminho. Não siga junctions inadvertidamente.

### A3. Persistência, migrações e arquivos

- SQLite: integridade, FK quando aplicável, versão/schema, migrações sequenciais, idempotência, transações, concorrência, locks, WAL, restauração e falhas entre etapas. Validar upgrade em cópia do perfil real e instalação limpa.
- Verifique invariantes: projeto/artista/run/cena/versão/asset/arquivo/ledger/queue/editor, vínculos de cenas e mídias, estados de pausa/cancelamento, master e `syncOffsetSec`.
- Diferencie mídia antiga não disponível de dependência de projeto ativo. Mídia ausente deve gerar diagnóstico localizado, nunca apagar o projeto ou falsificar conclusão.
- Valide atomicidade de gravação, downloads parciais, arquivos temporários, UTF-8, manifests, deduplicação, tamanho e decodificação. Simule falha de disco cheio e permissaão negada em sandbox.
- Verifique referências do armazenamento novo, junctions e uso de espaço, sem acessar E:. Evite duplicar `node_modules`, caches e mídias por seguir links.

### A4. Processo principal, renderer, preload e segurança

Audite registro de IPC, schemas e validação de argumentos; isolamento main/preload/renderer; permissões, protocolos de mídia, path traversal, SSRF, execução de processos, saneamento de comandos, uploads, downloads, URLs, certificados, exposição de segredos, permissões MCP e sandbox de composições. Não execute código arbitrário gerado por IA com acesso aos dados e credenciais do usuário.

Identifique processos filhos órfãos, listeners duplicados, timers não liberados, vazamentos de handles, erros não tratados, race conditions, listeners de boot duplicados, promessas pendentes e deadlocks. Corrija especialmente o teardown `EPERM` já relatado: aguardar encerramento real do processo/handles, retry limitado apenas na limpeza e teste determinístico. Não ignore a exceção, não marque o teste como skip, não enfraqueça as asserções funcionais.

**Gate A:** ambiente identificado, baseline protegido, builds reproduzíveis, integridade e migrações comprovadas, IPC/MCP coerentes, nenhum P0 de dados/segurança aberto.

## 5. Onda B | Autonomia operacional, filas e estado verdadeiro

### B1. Investigação forense

Rastreie produções reais que pararam, inclusive o caso reportado de 33 cenas, 20 performances e 13 B-rolls, com pausa após reinicialização, contadores divergentes e necessidade de clicar em Retomar. Identifique a produção de fato a partir do banco/logs, sem presumir o nome. Reconstitua a cronologia: gatilho, etapa, lease, request, job remoto, resposta, estado persistido, evento UI e condição de retomada.

Inspecione também *O Muro Caiu*, *O Primeiro Choro do Rei*, *Hoje Tem Louvor, Hoje Tem*, *O Céu Já Cantava*, *Festa no Céu* e *Belém foi só o começo*, quando disponíveis. São casos históricos, não permissão de reiniciar ou regenerar os originais.

### B2. Máquina de estados e transições

Use a máquina de estados canônica existente, aprimorando-a sem criar orquestradores concorrentes. Desenhe transições, precondições, efeitos, motivos, idempotency keys, expiração, responsáveis e mecanismo de recuperação. Separe intenção persistida do usuário de estado técnico do job e do provedor.

| Situação | Comportamento obrigatório |
|---|---|
| Autorizada e em execução | Prosseguir sem cliques adicionais no modo 100% IA |
| Reinício/queda/interrupção técnica | Restaurar e reconciliar; retomar automaticamente quando elegível |
| Pausa manual | Permanecer pausada; preservar a intenção |
| Pausa preventiva da migração antiga | Identificar motivo; não remover sem autorização do usuário |
| Cancelamento | Não reativar; reconciliar jobs conforme semântica de cancelamento |
| Provedor aguardando/Lower Priority | Monitorar sem inventar progresso; executar tarefas independentes |
| Falha transitória | Backoff e retry contextual; sem nova cobrança incerta |
| Envio remoto de resultado incerto | Reconciliar por IDs, recibos, projeto/histórico/ledger; falhar fechado se inconclusivo |
| Sem autorização, sem login ou limite financeiro | Bloqueio localizado, explícito, com ação necessária; continuar outras frentes |
| Finalizada/exportada | Não ressuscitar na fila; reedição somente quando solicitada |

A continuidade deve residir nos serviços persistentes, não no ciclo de vida de componentes React, navegação, polling da tela ou evento manual. O modo manual e os pontos de aprovação intencionais do modo assistido continuam funcionando.

### B3. Scheduler, concorrência e reconciliação

Verifique filas persistentes, governador global, leases/heartbeats, liberação de slots, deadlocks, head-of-line blocking, retries e polling. Reaproveite os mecanismos existentes. Implemente fairness, proteção de trabalhos manuais, isolamento de produções e deduplicação por identidade estável.

A recuperação deve distinguir job aceito, em geração, concluído remotamente, baixado, aprovado, vinculado à timeline e rejeitado. IDs remotos, promptIds, vínculos, recibos e ledger devem sobreviver ao restart. Um download interrompido deve tentar recuperar o mesmo resultado antes de regenerar.

Teste falhas em pontos intermediários: antes de enviar; após envio e antes da resposta; depois do aceite e antes de persistir; durante download; após salvar arquivo e antes do registro; durante QC/importação; durante encerramento e boot. Simule o relógio e expiração quando adequado.

### B4. Contadores e painel de operação

Defina fonte de verdade, semântica e fórmula de cada contador. Contabilize cenas/versões corretamente, sem contar drafts duplicados ou misturar categorias. Não apresente `gerando` quando só planejado, preparado ou enfileirado. Mostre espera real, motivo, último progresso e ação necessária.

Verifique a divergência LTX-2.3/LTX-2.5 nos textos, modelos e workflows; diferencie contador histórico de jobs recuperados de mídia realmente aprovada. Não use porcentagens e ETAs fabricados.

**Gate B:** produções autorizadas retomam em testes de restart sem cliques; pausas/cancelamentos respeitados; zero duplicidade em cenários de envio incerto; produções independentes avançam; UI corresponde aos estados persistidos.

## 6. Onda C | Pipeline de produção: Images First, Videos Second

### C1. Planejamento, música e identidade

Valide import de música/letra/style, análise de ritmo/estrutura, alinhamento, transcrição, pausas e trechos falados, segmentação vocal/instrumental, cortes WAV, durations, syncOffsetSec, legendas, plano de cenas, direção criativa e persistência.

Teste músicas curtas/longas, partes instrumentais, fala de abertura, letras repetidas, português/inglês, alteração de configuração, aprovação manual e continuidade. Não altere o master para resolver um problema de alinhamento. Valide a soma das durações e cobertura temporal com tolerâncias explícitas e sem lacunas artificiais.

Preserve CharacterSheet, BandSheet, identidade dos artistas, figurino escolhido, continuidade de cenário, posição no palco, instrumentos, lateralidade de tatuagens e referências do microfone. Evite cenas incompatíveis com LipSync, espelhamento e movimentação artificial. Não imponha a mesma estética para todas as músicas.

### C2. Barreira real de imagens por produção

Regra de negócio inegociável para a criação automática inicial do storyboard:

> Primeiro todas as imagens obrigatórias da produção, com QC concluído e versão aprovada. Depois, e somente depois, novos despachos de vídeos no Flow e no ComfyUI daquela produção.

A regra deve ser aplicada no scheduler/orquestrador e nos pontos finais de despacho, não só na interface. Deve sobreviver a reinícios, concorrência, replanejamento e recuperação. Use transição atômica ou guarda equivalente para evitar corrida entre verificação e envio. Valide a cobertura de cenas obrigatórias, arquivos reais, QC e versão selecionada; um contador não basta.

- Imagens válidas já aprovadas podem ser reutilizadas. Cenas T2V ou com mídia aprovada sem necessidade de frame inicial não exigem imagem artificial, mas novos despachos automáticos de vídeo do storyboard aguardam a barreira.
- QC progressivo por imagem, com correção de rejeições e reaproveitamento. Uma imagem bloqueada não impede gerar as demais; não mantenha loop infinito.
- Preparar cortes WAV, prompts, workflows e metadados localmente durante a fase de imagens; não provisionar GPU paga para esperar.
- Após a barreira, Flow narrativo e Comfy vocal/instrumental trabalham em paralelo conforme capacidade e permissões. A barreira é individual, não global entre produções.
- Priorizem novos despachos de imagens elegíveis no Flow com fairness e capacidade real; não cancelem vídeos saudáveis de outras produções. Respeitem tarefas manuais autorizadas e regras explícitas dos modos manual/assistido.
- Produções antigas parcialmente animadas preservam vídeos existentes e jobs saudáveis; novos despachos automáticos aguardam as imagens faltantes. Expansão criativa posterior do Editor tem seu próprio ciclo, sem reabrir indevidamente a barreira inicial.

Exigir teste de evento ordenado: em um storyboard de 33 cenas (20 Comfy, 13 Flow), provar `timestamp(primeiro novo despacho de video) >= timestamp(barreira liberada)`, incluindo o caminho de recuperação. Testar produções concorrentes, imagens rejeitadas, T2V, regeneração, cancelamento, restart e tentativa de bypass.

### C3. Qualidade visual e recuperação

Distinguir aprovado, rejeitado artisticamente, inconclusivo, falha técnica do avaliador e não avaliado. Erro técnico deve reavaliar a mesma mídia, não gerar outra paga automaticamente. Reprovação criativa deve gerar uma correção concreta de referência/prompt/estratégia, dentro das autorizações e limites.

Valide a política global de realismo fotográfico natural: preservar identidade, evitar poeira decorativa, brilho artificial, haze e partículas genéricas; permitir fenômenos naturais e fumaça de palco quando artisticamente justificados. Aplicar a política no planejamento, prompt final, QC e pós-produção. Não bloquear cores/termos legítimos por filtro textual simplista.

**Gate C:** planejamento e cortes coerentes, barreira real verificada em todos os pontos de despacho, sem provisionamento precoce, identidade preservada, QC recuperável, transição automática para vídeos.

## 7. Onda D | Google Flow e FlowPilot

### D1. Contrato operacional

Descubra a versão real do FlowPilot, hook carregado, instância, portas, sessão/autenticação, modelo/modalidade disponível e capacidade da conta. Valide a comunicação entre Atlas, bridge, navegador, fila, projeto remoto, recibos, ledger e arquivos baixados. Não use uma versão compilada como prova de que o processo em execução a carregou.

- Resolver vínculos canônicos, manter projetos remotos existentes, evitar duplicidade na criação. Recuperar o vínculo com evidência de identidade, não por nome ambíguo.
- Descoberta dinâmica de modelos, disponibilidade, modalidades, saldo/custo/limites; bloquear fallback pago silencioso. Não presumir gratuidade a partir de nome do modelo.
- Timeouts efetivos de operações do navegador, watchdog contextual, recuperação de abas/leases, diagnóstico de bloqueio por política, autenticação ou sessão. Lower Priority lento e saudável não é automaticamente job zumbi.
- Testar imagem, vídeo, referências, lotes, novos projetos, projetos existentes, execução manual, filas concorrentes e retomadas sem duplicidade.
- Downloads: recuperar arquivo remoto existente, validar tipo, tamanho, dimensões e decodificação, importar e persistir de forma idempotente. Verificar erros `ENAMETOOLONG`, `EBUSY` e caminhos Windows.
- Não usar scripts diretos no FlowPilot para fingir que o Atlas despachou com sucesso. Testes do fluxo principal devem iniciar pela UI/serviço público canônico e rastrear cada transição.

### D2. Prova de operação

Em sandbox, simule timeout, 409, 429, 5xx, credencial expirada, rede indisponível, rejeição de política, job aceito sem resposta, resultado concluído após restart e download truncado. Em leitura ao vivo autorizada, valide sessão, health, projetos e informações disponíveis sem novos despachos. Para um canário real, usar somente lote previamente autorizado; registrar recibos e custo real, sem interferir em produções do usuário.

**Gate D:** fila coerente e resiliente, estados verdadeiros, sem jobs duplicados em testes de falha, integração nativa comprovada; declarar separadamente o status do canário externo.

## 8. Onda E | ComfyUI, LTX, RunPod e armazenamento persistente

### E1. Workflow e preparação de performances

Verifique seleção real do workflow por produção (LTX-2.3/LTX-2.5, variantes e requisitos), compatibilidade de nodes, modelos, dimensões, duração, audio WAV, fps, input, prompt vocal/instrumental, sincronização, filas, ids e resultados. Não trocar modelo ou qualidade silenciosamente. A versão exibida deve ser a efetiva.

Teste preparação de imagem e áudio, upload, envio, persistência de promptId, consulta do histórico, reconexão, downloads, import e QC. Preserve o canto real sincronizado ao master; não preencher trechos vocais com cenas estáticas ou B-rolls como falso sucesso de LipSync.

### E2. Provisionamento e economia

Preserve o princípio de GPU/Pod por produção elegível, sem limite artificial de produções cadastradas, respeitando disponibilidade, capacidade real, VRAM e autorizações. O teto de US$ 1,11/h por Pod foi estabelecido anteriormente; confirme configuração vigente e respeite o limite mais restritivo aplicável. Não trate teto horário como autorização de despesa total ilimitada.

- Somente contratar/reutilizar GPU compatível quando a barreira de imagens estiver liberada e existir trabalho pronto, autorizado, com inputs/workflow válidos.
- Reaproveitar Pods gerenciados e elegíveis; nunca apropriar Pods manuais ou de terceiros. Preservar trabalhos ativos; reconciliação antes de qualquer encerramento. Liberar recursos gerenciados ociosos pela política existente, sem interromper trabalho saudável.
- Exibir GPU, tarifa horária real, custo acumulado/estimado identificado, estado de preparação e motivo de espera. Não mostrar US$ 0,00/h quando a tarifa é desconhecida ou positiva.
- Concorrência por GPU deve ser calibrada; não confundir quantidade de jobs pendentes com execução simultânea segura de trabalhos pesados.

### E3. Storage: não baixar novamente modelos existentes

Audite o fluxo real de escolha de Network Volume, datacenter, mount, caminho `models` efetivo, catálogo dos arquivos e manifesto de requisitos do workflow. O volume `AtlasStudio-LTX23` de 70 GB foi objeto de uma solicitação de recriação; **não presuma que seu ID, conteúdo ou estado anterior continuam válidos**.

Valide o ID real, compatibilidade regional, espaço livre, versão, arquivos esperados, tamanho e integridade (hash/manifesto confiável quando disponível), caminho de busca do ComfyUI, locks de download e arquivos incompletos. O nome do volume não comprova o conteúdo. Separe LTX-2.3 de LTX-2.5 conforme a configuração autorizada. Não baixar modelos de uma versão incompatível por fallback.

Baixar somente arquivos ausentes/incompletos/corrompidos; verificar capacidade antes de gravar; evitar downloads concorrentes duplicados no mesmo volume; persistir o manifesto do ambiente pronto. Se o volume correto estiver indisponível, informar motivo e respeitar permissões antes de usar storage temporário e pagar por novos downloads. Não excluir/recriar volumes durante esta auditoria.

Teste reutilização em dois boots compatíveis simulados, provando zero bytes de download redundante para arquivos válidos; teste falta de espaço, arquivo parcial, volume com nome certo/conteúdo errado, GPU incompatível, datacenter incompatível e concorrência. Canário remoto somente com autorização e custo limitado.

**Gate E:** workflow correto, billing/telemetria honestos, nenhuma apropriação ou contratação prematura, modelos reaproveitados nos testes, recuperação de jobs sem duplicidade; validação de GPU real declarada à parte.

---

## 9. Onda F | Editor, AI Director e qualidade cinematográfica

### F1. Interface principal: um único prompt

Preservar o Editor manual completo e reformular o painel IA conforme requisito já definido pelo usuário, integrando alterações validadas de agentes anteriores.

```text
ATLAS AI DIRECTOR
Direcao cinematografica inteligente

IA: [ Claude ] [ Codex ] [ Antigravity ] [ Local, se disponivel ]

Como deseja editar seu videoclipe?
[                                                            ]
[ Um unico campo de prompt, amplo, editavel e persistido.      ]
[                                                            ]

[ Editar com <IA selecionada> ]

Permissoes e configuracoes avancadas (recolhidas)
```

- O usuário não deve selecionar presets, quantidade de efeitos, filtros, variantes ou quantidade obrigatória de B-rolls para iniciar. Mostrar disponibilidades reais, autenticação, modelo e limitações da IA selecionada; modo Local não pode fingir ter as mesmas ferramentas.
- Permissões financeiras, fontes licenciadas, geração externa e revisão antes de aplicar permanecem acessíveis, sem autorização implícita. Não alterar escolhas existentes silenciosamente.
- Após iniciar, mostrar fase real, atividades concluídas, mídias efetivamente importadas, jobs reais, bloqueios e controles de pausa/cancelamento. Detalhes técnicos recolhidos. Fechar o painel ou trocar de tela não interrompe a sessão.

### F2. Contrato do agente, não apenas plano JSON

Reproduza a diferença relatada entre enviar um prompt diretamente ao Antigravity (que consegue executar ações) e acioná-lo internamente pelo Editor (que pode apenas planejar). Compare prompt efetivo, contextos, ferramentas MCP descobertas, permissões, chamadas, respostas, persistência e ciclo de vida. Investigue se o planejador legado ou fallback determinístico limita a autonomia.

O prompt do usuário deve ser a direção artística principal, integralmente preservada e transmitida. Instruções internas complementam com contexto, segurança e integridade; não substituem por uma estética fixa. Persista prompt, IA/modelo efetivo, permissões, operações, artefatos, evidências, checkpoints e resultados reais.

Descubra dinamicamente Atlas Editor MCP, Flow, stock/acervo, Music/Vision Intelligence, Creative Runtime, HyperFrames, Code Lab, FFmpeg, ferramentas de composição, cor e tipografia, Montage Lab e memória, ComfyUI quando permitido. Use contratos validados e ferramentas com acesso mínimo necessário; não adicione um servidor paralelo por conveniência. Não trocar IA silenciosamente. Não obrigar a usar todas as ferramentas; a escolha deve melhorar a obra.

### F3. Expansão cinematográfica executável

Rastreie *Festa no Céu* (relato de 7 B-rolls planejados, nenhum aprovado) e *Belém foi só o começo* (relato de `PROJECT_NOT_FOUND` em projeto avulso e disparo direto pelo FlowPilot). Determine se os defeitos ainda existem no build atual. Não declarar correção sem provar o fluxo nativo.

Projetos vinculados e avulsos devem ter identidade/vínculo remoto persistente, sem duplicar projeto, fila ou jobs. Ciclo obrigatório quando o plano incluir novas mídias autorizadas:

`necessidade narrativa -> prompt -> vinculo -> fila Atlas -> job remoto -> download -> QC -> importacao -> insercao editavel -> revisao`

Use fases assíncronas, reconciliáveis e retomáveis. Se a geração demorar, prossiga em tarefas independentes. Não concluir sessão enquanto recursos obrigatórios estiverem pendentes. Alternativas autorizadas precisam ser registradas; se não houver alternativa, informar bloqueio real.

### F4. Stock e acervo pessoal

Verifique disponibilidade real de Pexels, Pixabay, Wikimedia Commons e acervo cadastrado. O fato de a integração existir não prova que as chaves estão configuradas. Não invente fontes ou vídeos.

A pesquisa deve elaborar/reformular consultas em idiomas adequados, escolher pelo contexto musical, qualidade, duração, enquadramento e licença compatível, baixar, validar com FFprobe, inspecionar, importar e usar na timeline. Registrar proveniência, URL, autor, licença, atribuição, alterações e destino. Respeitar restrições de direitos e imagem de terceiros. Não extrair YouTube/TikTok sem autorização e licença. Se a pesquisa não retornar candidatos adequados, relatar e usar alternativa autorizada ou continuar sem stock se artisticamente aceitável.

Distinga encontrado, selecionado, baixado, validado, importado e usado. Não apresentar pesquisa ou um card `Stock (1)` como prova de uso real.

### F5. Montagem, cor, efeitos e tipografia de alto padrão

A IA deve compreender letra, estrutura, intensidade, ritmo, instrumentos, artista, cenário e mídias. A direção deve ser específica, com liberdade artística real. Evite que a mesma variante, filtro, efeito, animação ou tipografia domine todas as edições. A escolha pode repetir uma técnica quando fizer sentido, não por um preset obrigatório.

| Disciplina | Critério artístico | Validação |
|---|---|---|
| Montagem | Cortes motivados por música, letra, performance, mudança de intensidade e narrativa | Analisar trechos temporais, motivos dos cortes, continuidade e repetição |
| Cor | Correção por cena/sequência, pele natural, consistência entre fontes | Frames reais, medidas de clipping/contraste quando aplicáveis, avaliação visual |
| Efeitos/transições | Usar por necessidade artística; saber quando não usar | Rejeitar exagero, flashes aleatórios, zooms recorrentes e movimentos incoerentes |
| Tipografia | Fontes licenciadas, hierarquia, kerning, tracking, contraste, margens, ritmo, animação discreta quando adequada | Inspecionar frames nos inícios/finais/miolos de títulos e colisões com legendas, rostos e elementos importantes |
| B-rolls | Contribuir para narrativa, não preencher por quota | Inspecionar relevância, identidade, qualidade temporal e uso na timeline |
| Composições originais | Utilizar HyperFrames/Code Lab/Runtime quando realmente melhoram a obra | Renderizar e avaliar o resultado, respeitando sandbox e editabilidade |
| LipSync | Preservar áudio master, sincronismo e performance | Validar PTS/inPoint/offset, inspeção temporal e QC calibrado |

Textos profissionais devem respeitar nome/título fornecidos pelo usuário, legibilidade no celular e layout 16:9 ou 9:16 conforme destino. Não sobrepor títulos ao rosto ou legendar por cima de créditos. Preservar legendas sincronizadas. Não adicionar efeitos genéricos por métrica de quantidade.

### F6. Revisão real, refinamento e exportação

Renderizar prévia verificável. Inspecionar o arquivo real: frames, sequências temporais, movimento, cortes, silêncios, títulos, preto, congelamentos, continuidade, áudio, LipSync e integridade. Diferenciar análise de frames de visualização temporal completa. Se encontrar defeitos, corrigir, renderizar novamente e reavaliar em ciclos limitados. Não elevar score de QC artificialmente.

Preservar master WAV, duração, syncOffsetSec, identidade, legendas, mídias aprovadas, edições manuais travadas, undo/redo, snapshots e exportação. Não achatar a timeline ou sobrescrever o original. A finalização deve registrar as mídias realmente usadas e problemas residuais.

### F7. Casos artísticos de aceitação

Usar cópias isoladas de *Festa no Céu* (celebração), *Belém foi só o começo* (narrativa e emoção), *O Muro Caiu* (crescimento dramático) ou projetos equivalentes disponíveis. Não exigir novas gerações pagas para os três. Utilize mídias existentes/fixtures para cobertura local e canários reais somente com autorização. Compare as direções e os resultados, não apenas os presets selecionados.

Prompt de aceitação (enviar pela interface do Atlas, sem scripts externos para completar operações que o Editor deveria executar):

> Transforme este videoclipe em uma produção cinematográfica de altíssimo nível. Analise a música, letra, ritmo, instrumentos, emoção e todas as cenas. Crie uma direção artística exclusiva. Use montagem multicâmera, cor, movimentos e transições quando fizerem sentido. Crie novas cenas no Google Flow e importe filmagens externas licenciadas quando contribuírem para a narrativa e estiverem autorizadas. Desenvolva títulos e tipografia originais, legíveis e bem posicionados. Evite efeitos e animações genéricos ou exagerados. Preserve áudio original, LipSync e identidade do artista. Revise o resultado renderizado, corrija problemas e entregue uma edição natural, sofisticada e profissional.

**Gate F:** um prompt real controla a sessão; ferramentas executam operações nativas; Flow/stock têm evidência de importação em testes aplicáveis; revisão altera defeitos detectados; os três casos locais demonstram identidade distinta sem exagero. Avaliação humana da qualidade artística permanece um gate separado de testes técnicos.

## 10. Onda G | Creative Runtime, Editor manual, Shorts e demais módulos

### G1. Runtime audiovisual

Descubra quais ferramentas estão realmente instaladas e quais são parciais, alternativas locais ou indisponíveis: Python, NumPy, ONNX, OpenCV, Librosa, FFmpeg/FFprobe, Depth Anything, segmentação, motion graphics, HyperFrames, Chromium e outras capacidades cadastradas. Não afirmar que uma aproximação OpenCV é o modelo neural original. Validar outputs reais, formatos, resoluções, alpha, codec, dependências e isolamento de processos.

Verifique as três suítes Python/ONNX historicamente problemáticas, incluindo warm/cold start quando relevante. Medir em condições comparáveis no SSD atual; evitar execução paralela pesada que distorça timeouts. Corrigir a causa de gargalos, não simplesmente ampliar timeouts sem evidência.

### G2. Editor manual e monitor

Validar importar mídia, bins/biblioteca, busca, thumbs/lazy load, preview, playback, seek, zoom da timeline, snap, trim, split, mover, duplicar, ordenar camadas, efeitos, keyframes, textos, legendas, volume/áudio quando aplicável, salvar, undo/redo, fechar/reabrir, restaurar IA e proteger alterações manuais.

Investigue tela preta, arquivo de preview inexistente, codecs, proxy faststart, `readyState`, excesso de requests de thumbs, travamentos, caminhos longos e arquivos temporários bloqueados. Testar mídias heterogêneas, resoluções, proporções, fps, VFR quando suportado, PTS, áudio, mídia inválida, perda de mídia e arquivos com nomes complexos.

Renderizar MP4 real em 720p e 1080p (e demais perfis anunciados se viável), validar com FFprobe e decodificação. Confirmar cobertura, duração, dimensões, fps, streams e sincronização, sem telas pretas/congelamentos indevidos. Não confundir teste sintético com exportação de produção real.

### G3. Shorts, canais, configurações e release

- Shorts: régua de início/fim arrastável, precisão do intervalo, preview, crop/reframe vertical, legibilidade, sincronização, exportação e persistência. Não alterar o videoclipe original.
- Artistas/canais: agrupamento, identidade, referências, edição de configurações, troca de artista, criação de produção, projetos ativos/finalizados, busca, reabertura, dados históricos e isolamento entre artistas.
- Configurações: modelo e IA reais, credenciais protegidas, permissões, limites, conexões, bancos de mídia, paths, validação de entradas e persistência após restart.
- Release Studio: auditar apenas capacidades já implementadas, sem criar as fases futuras, sem autopublicação e sem alterar os prompts mestres existentes. Verificar metadata, títulos, descrições, thumbnails, créditos/atribuições e saídas quando suportados. Se houver somente planejamento, classificar como planejado, não funcional.
- Para todos os outros módulos encontrados no inventário: validar o fluxo feliz e falhas principais, ou documentar justificativa de inaplicabilidade com evidência.

### G4. UX, acessibilidade e tratamento de erros

Inspecionar telas reais em resoluções adequadas ao uso do usuário; verificar tema Atlas Noir, contraste, foco, teclado, modais, scroll, clipping, tooltips, estados vazios, loading, botões bloqueados corretamente, erros localizados, confirmações destrutivas, comunicação de custo e informação de progresso. Não substituir falhas por silenciamento global de erros. Diferenciar mensagem acionável ao usuário e diagnóstico detalhado no log sanitizado.

**Gate G:** ferramentas audiovisuais comprovadas, fluxos manuais e adjacentes sem regressão, preview e exportação reais válidos, UI utilizável e erros transparentes.

## 11. Onda H | Desempenho, estabilidade e observabilidade

Trabalhe com o hardware efetivamente detectado, não presumindo que o novo PC já foi montado. Use limites de workers coerentes com CPU/RAM/disco; no ambiente anterior `--maxWorkers=2` ajudou a reduzir contenção. Não rode vários builds, suites pesadas, encoders e produções reais ao mesmo tempo durante diagnósticos de performance.

Estabeleça baseline comparável e registre wall time, pico de RAM/CPU, leituras/gravações, tamanho de outputs e número de processos/handles onde mensurável. Priorize:

- Boot frio/quente, abertura de projeto grande e troca de tela.
- Geração local de storyboard/metadata, filas, polling e reconciliação; CPU ocupada sem progresso; consultas SQLite N+1 e listeners duplicados.
- Análise musical, QC, modelos Python/ONNX, carregamento de preview, thumbs, seek, composição e exportação.
- Espaço do SSD, crescimento de logs/caches, arquivos temporários, outputs parciais e limpeza segura de recursos exclusivamente temporários.
- Teste de longa duração em sandbox com várias produções, ciclos de abrir/fechar, reinícios controlados e falhas simuladas. Provar progresso sustentado ou bloqueio explícito; observar crescimento anormal de recursos.

Telemetria deve correlacionar `runId`, `sceneId`, `sessionId`, job remoto, tentativas, custo e timestamps, quando aplicável. Registrar último progresso real e motivos, sem segredos. Não criar um sistema de observabilidade paralelo se o existente puder ser ajustado.

**Gate H:** sem travamentos reproduzíveis impeditivos, sem crescimento anormal não explicado no ensaio, recursos liberados ao fim das tarefas, métricas antes/depois e custos/estados coerentes. Não prometer porcentagens de ganho sem benchmark comparável.

---

## 12. Matriz mínima de aceitação ponta a ponta

Esta matriz complementa o inventário; não substitui testes existentes. Cada linha deve registrar `PASS`, `FAIL`, `BLOCKED_EXTERNAL`, `NOT_APPLICABLE` (com justificativa), ambiente, build, execução real/simulada, resultado esperado, resultado efetivo e evidência. Não utilizar `PASS` para casos bloqueados, mocks de provedor externo ou inspeção visual que não foi realizada.

| ID | Cenário | Critério objetivo de aceitação |
|---|---|---|
| QA-01 | Boot limpo Dev e Beta | Perfil certo, build fresco, sem erro impeditivo, sem chamadas externas inesperadas |
| QA-02 | Banco legado e migrações | Integridade, upgrade testado, dados/offsets/identidades preservados, restauração verificada |
| QA-03 | Criação de produção manual | Campos e permissões corretos, salva/reabre sem regressão |
| QA-04 | Modo assistido | Aprovações intencionais preservadas, etapas seguintes avançam corretamente |
| QA-05 | Modo 100% IA em sandbox | Uma iniciação; pipeline percorre todas as fases previstas, sem cliques auxiliares |
| QA-06 | Música e letra com trechos falados | Cortes/legendas coerentes, master e offset preservados |
| QA-07 | Images First 33 cenas | Zero novo despacho de vídeo antes da barreira; zero provisionamento prematuro |
| QA-08 | Imagem rejeitada | Recuperação contextual, sem bloquear geração das demais imagens |
| QA-09 | Avaliador indisponível | Reavalia mesma mídia; não regenera paga por falha técnica |
| QA-10 | T2V e mídia reaproveitada | Sem exigência artificial de imagem; respeita a barreira inicial |
| QA-11 | Produção antiga parcialmente animada | Vídeos aprovados preservados; imagens pendentes priorizadas |
| QA-12 | Duas ou mais produções em fases diferentes | Independência, fairness, nenhuma espera global desnecessária |
| QA-13 | Reinício durante referências/imagens | Retoma trabalho autorizado sem duplicar |
| QA-14 | Reinício durante Flow/Comfy | Reconcilia IDs existentes e downloads; sem reenvio incerto |
| QA-15 | Reinício durante edição | Sessão persistida, timeline e permissões preservadas |
| QA-16 | Pausa manual, cancelamento e finalização | Nunca reativar indevidamente; nenhuma regressão no modo manual |
| QA-17 | Rede cai e retorna | Backoff, reconexão, continuidade automática quando autorizada |
| QA-18 | Flow Lower Priority demorado | Espera honesta, sem falsa falha; tarefas independentes avançam |
| QA-19 | Timeout/erro 409/429/5xx | Recuperação contextual; sem loops/cobranças duplicadas |
| QA-20 | Job remoto incerto | Reconcilia antes de reenvio; fail-closed em incerteza residual |
| QA-21 | Arquivo remoto pronto, download falha | Recupera o mesmo resultado, sem gerar novamente |
| QA-22 | Volume correto e modelos completos | Reutilização sem download redundante, manifesto e caminho corretos |
| QA-23 | Storage errado/lotado/modelo parcial | Bloqueio ou recuperação autorizada; sem gasto/fallback silencioso |
| QA-24 | GPU incompatível ou manual | Não contratar/usar indevidamente; respeita VRAM, ownership e teto |
| QA-25 | Comfy history e LipSync | Recupera resultado pelo promptId, preserva offset e performance |
| QA-26 | Falta de login/orçamento | Bloqueio acionável e isolado; zero despesa indevida |
| QA-27 | Editor IA em projeto vinculado | Selecionar IA + prompt + editar; execução real de ferramentas locais |
| QA-28 | Editor IA em projeto avulso | Sem PROJECT_NOT_FOUND indevido, identidade de expansão persistente |
| QA-29 | Flow expansão | Cadeia nativa até import e timeline em integração; canário externo separado |
| QA-30 | Stock e acervo | Busca, reformulação, licença, arquivo, importação e uso demonstrados |
| QA-31 | Stock sem chaves/zero resultados | Alternativas autorizadas ou limitação honesta, sem fingir importação |
| QA-32 | Tipografia e cor | Sem sobreposição, clipping ou contraste ilegível no material verificado; cor contextual |
| QA-33 | Três músicas de estilos distintos | Montagens coerentes e distintas, revisão real, sem preset compulsório |
| QA-34 | Efeito personalizado | Render real, sandbox preservado, avaliação visual, resultado editável quando possível |
| QA-35 | Editor manual, undo e redo | Alterações persistem e são reversíveis; master/locks protegidos |
| QA-36 | Preview, seek e exportação | Arquivo reproduzível, sem lacunas/pretos indevidos, streams e duração válidos |
| QA-37 | Shorts | Intervalo, crop, preview, áudio, arquivo final e persistência válidos |
| QA-38 | Canais e artistas | Nenhum cruzamento de mídia, referência ou identidade indevida |
| QA-39 | Release/metadata existentes | Recursos suportados funcionam; créditos preservados; nenhuma publicação |
| QA-40 | Caminhos Windows/junctions | D: físico, paths com espaços/acentos/longos; sem E: |
| QA-41 | Disco cheio/arquivo bloqueado | Erro localizado, rollback/recuperação, sem perda do original |
| QA-42 | Credenciais, IPC, MCP e sandbox | Segredos protegidos, autorização e validação, entradas inválidas rejeitadas |
| QA-43 | Soak e restart repetido | Progresso ou bloqueio honesto, sem acumular jobs/processos indevidos |
| QA-44 | Instalação oficial | Hash/versão/arquivos de aplicação intocados |
| QA-45 | Promoção Dev -> Beta | Candidato validado, build correto, dados preservados, rollback testado |
| QA-46 | Custo e ledger | Nenhum gasto não autorizado, reservas/reconciliação sem duplicidade |
| QA-47 | Regressão global | Todos os testes ativos passam; testes condicionais/ignorados discriminados |
| QA-48 | Teardown Windows | Sem EPERM recorrente, handles fechados, limpeza limitada e segura |

### Níveis de evidência (obrigatório distinguir)

| Nível | Prova | Não prova |
|---|---|---|
| L1 | Testes unitários/contratos, fixtures | Comportamento real completo do provedor |
| L2 | Integração local com SQLite, FFmpeg, MCP e processos reais; fronteira externa simulada | Execução externa real |
| L3 | Electron real, perfil isolado, fluxo iniciado pela UI, outputs reais locais | Que todos os serviços externos realizaram uma geração |
| L4 | Consulta real somente leitura ao provedor/health | Geração, download e custo de job novo |
| L5 | Canário autorizado real, rastreado do Atlas até arquivo/import/QC/ledger | Escala ilimitada ou qualidade artística universal |
| L6 | Revisão audiovisual humana dos resultados, com observações | Garantia de qualidade subjetiva em todas as obras futuras |

Um `PASS` em L2 ou L3 deve dizer explicitamente que o provedor foi simulado quando aplicável. Um gate de serviço externo que exige L5 permanece pendente se não houver autorização ou serviço disponível. L6 depende de revisão do usuário ou avaliador humano real; não finja ter obtido esse aceite.

## 13. Regressão, build e release gate

### 13.1. Comandos e ordem de execução

Os comandos a seguir são a base esperada, conforme relatórios anteriores. Confirme `package.json`, scripts e ferramentas no HEAD atual; ajuste se necessário, registrando as diferenças. No PowerShell Windows, use o caminho físico em D:.

```powershell
Set-Location -LiteralPath 'D:\Projetos\AtlasStudio-dev'
git status --short --branch
git rev-parse HEAD
git worktree list
npm.cmd run typecheck
# Executar lint e outros checks existentes conforme package.json.
# Executar primeiro testes direcionados dos modulos corrigidos.
npm.cmd test -- --maxWorkers=2
node scripts/build-ai-studio-mcp.mjs
npm.cmd run build
node scripts/check-build-freshness.mjs
```

Não execute todos os comandos de forma cega: confira cada exit code, resultado, warnings relevantes, logs e contagem de testes. Se um gate falhar, investigue, corrija e reexecute os checks afetados. `npm.cmd ci` ou reinstalação de dependências somente quando justificada, com lockfile preservado, espaço suficiente e cuidado com junctions/ambientes compartilhados. Não atualizar dependências ou runtimes sem necessidade.

Regressão final deve incluir todas as suítes ativas descobertas no projeto, testes novos, migrações, IPC/MCP, Flow, ComfyUI/RunPod, autonomia, Editor, Runtime, QC e exportação. Registrar testes gated/skip com motivo preexistente e o que deixam de provar. Não adicionar skip, reduzir asserções, capturar erros indiscriminadamente ou aumentar timeout para mascarar falhas. Repetir cenários instáveis/críticos em condições controladas (mínimo de três execuções direcionadas após correção de race condition quando viável), registrando todas.

### 13.2. Gates de liberação

- [ ] G0: baseline atual e backups verificáveis, agentes coordenados, isolamento demonstrado.
- [ ] A-H: todos os gates obrigatórios locais cumpridos, sem defeitos P0/P1 conhecidos abertos no escopo validado.
- [ ] Todos os testes ativos aprovados; nenhum teste crítico enfraquecido ou removido para obter sucesso; skips existentes justificados.
- [ ] Typecheck, lint existente, build Electron, MCP, extensões necessárias e freshness aprovados; commit identificado e build compatível com esse commit.
- [ ] Migrações e restauração testadas em cópia; dados originais preservados.
- [ ] Fluxo real do Electron em perfil isolado, incluindo UI, preview, persistência, restart e exportação local com evidências.
- [ ] Matriz de testes preenchida, bloqueios externos e limitações artísticas identificados. Nenhum custo não autorizado.
- [ ] Candidato revisado, diffs auditados, nenhuma regressão introduzida, caminhos corretos, documentação operacional e rollback atualizados.

Se houver bloqueios externos, não declare que todas as capacidades foram validadas ao vivo. Pode entregar correções locais prontas e recomendar Beta operacional limitado com ressalvas, desde que não haja P0/P1 local ou regressão conhecida e que o usuário aceite o escopo não verificado. Sem aceite, mantenha o Beta atual quando a promoção introduzir risco externo/material não comprovado. Não segure desnecessariamente correções independentes e comprovadas: prepare lotes pequenos, seguros e reversíveis.

### 13.3. Promoção local Dev -> Beta Unificado

Somente após gates aplicáveis:

1. Verificar novamente HEAD/branches/dirty do Dev, Beta e repo principal; identificar commits produzidos por outros agentes. Integrar semanticamente sem sobrescrever hotfixes exclusivos nem alterar a instalação oficial.
2. Verificar jobs, locks, sessões, estados do Beta e FlowPilot. Encerrar o Beta de forma controlada quando for seguro. Se houver job saudável/resultado remoto incerto, preservar e reconciliar, não forçar encerramento.
3. Criar snapshot consistente do perfil operacional e manifesto de rollback, especialmente se houver migração de banco. Capturar Git e launcher.
4. Sincronizar localmente Dev -> Beta usando o mecanismo Git vigente (fetch local, fast-forward ou merge semântico conforme histórico real). Trazer hotfixes do Beta de volta ao Dev. Não git push.
5. Compilar no cwd `D:\Projetos\AtlasStudio-wt-unified` e executar typecheck, regressão adequada, MCP, build e freshness. Se a integração mudou o código em relação ao candidato testado, reexecutar os gates relevantes e regressão global do resultado.
6. Smoke em perfil isolado, com bloqueio de gastos verificado. Inicializar pelo launcher/atalho correto; conferir commit na UI, perfil, DB, locks, conexões e hook ativo. Na ativação operacional, preservar estados reais; evitar novas execuções remotas de validação não autorizadas.
7. Se qualquer gate impeditivo falhar, reverter para a versão operacional anterior por procedimento seguro. Não fazer downgrade de schema incompatível; restaurar snapshot consistente apenas com proteção das novas alterações e reconciliação de efeitos externos. Registrar limitações e preservar evidências.
8. Atualizar ATLAS-STATUS.md no Dev e Beta com caminhos físicos, commits, estado efetivo, instruções e riscos. Verificar freshness após a documentação conforme a semântica do script real.

## 14. Entregáveis obrigatórios e relatório final

Crie o diretório `docs/qa-master/` no Dev canônico para relatórios leves e sanitizados. Não sobrescrever arquivos históricos sem preservar versão anterior. Os nomes abaixo são a estrutura recomendada; se já houver equivalente, reaproveite e registre o caminho.

| Arquivo | Conteúdo |
|---|---|
| `00_BASELINE.md` | HEAD, branches, processos, paths, hardware, backups, restrições, testes iniciais |
| `01_INVENTARIO_E_ARQUITETURA.md` | Mapa de cobertura, componentes, fluxos, dependências, estados e riscos |
| `02_DEFECT_REGISTER.md` | Defeitos P0-P3, causas, evidências, correções, testes, status |
| `03_MATRIZ_ACEITACAO.md` | QA-01 a QA-48, extensões e níveis de evidência |
| `04_VALIDACAO_OPERACIONAL.md` | Fluxos reais/simulados, screenshots, logs, arquivos exportados, comparações de desempenho |
| `05_SEGURANCA_E_CUSTOS.md` | Autorizações, segurança, gastos reais, jobs, storage e limites; sem segredos |
| `06_ROLLBACK_E_PROMOCAO.md` | Snapshots, commits, instruções de restauração, Dev/Beta e resultado |
| `07_RELATORIO_FINAL.md` | Resumo para usuário, estado real, resultados e pendências |

Persistir os artefatos grandes na pasta de evidências da sessão. Atualizar `ATLAS-STATUS.md` sem apagar histórico relevante.

### 14.1. Formato do resumo ao usuário

```text
ATLAS STUDIO - RELATORIO DE ESTABILIZACAO
Status: APROVADO | APROVADO LOCALMENTE COM PENDENCIAS EXTERNAS | BLOQUEADO
Dev: branch / HEAD / working tree
Beta: branch / HEAD / build efetivamente carregado / status de promocao

Modulos auditados: X de Y (inventario real)
Defeitos encontrados: P0 X / P1 X / P2 X / P3 X
Corrigidos e comprovados: X
Defeitos conhecidos remanescentes: X, lista e impacto
Testes: aprovados / falhos / ignorados / bloqueados (separados)
Typecheck, lint, build, MCP, freshness: resultados reais
Integridade e rollback: evidencia
Testes UI e exportacao local: evidencia e paths
Autonomia e Images First: evidencias
Flow e ComfyUI: simulado / leitura ao vivo / geracao real autorizada
AI Director, stock e tipografia: evidencias, limites, aceite artistico
Custo real: Flow / RunPod / outros, ou desconhecido com motivo
Seguranca: dados, credenciais, instalacao oficial, HD E:
Ganhos de desempenho: medidas comparaveis, nao estimativas fabricadas

O que pode ser usado agora:
O que ainda nao foi comprovado:
O que exige decisao do usuario:
Caminho do Beta e instrucao de abertura:
Relatorios, logs, screenshots, MP4s e backups:
```

Não declare conclusão somente com base no texto do agente. Anexe evidências objetivas de execução e informe contagens verdadeiras, sem contar a mesma suíte duas vezes. Se o status do Beta for diferente do Dev, informe explicitamente.

## 15. Ordem de prioridade e autonomia do próprio trabalho

Sequencie a engenharia pelo risco e dependências. Preflight e dados/segurança primeiro. Depois, orquestração/filas/barreira Images First, provedores/storage, Editor e qualidade audiovisual, funcionalidades adjacentes, desempenho, regressão e promoção. Utilize ciclos curtos e commits pequenos. Ajuste a ordem se houver dependência comprovada; registre a decisão.

Não pare depois de produzir relatório preliminar. Não espere autorização a cada correção local reversível dentro do escopo. Prossiga com diagnóstico, correção e testes até os gates. Peça intervenção apenas em casos que realmente dependam do usuário: gastos externos, autenticação, exclusões irreversíveis, risco de perder trabalho, conflitantes mudanças de produto ou aceitação de pendência material.

Mantenha checkpoint de trabalho a cada onda, com tarefas abertas, próxima ação segura, commits e evidências. Se a sessão do agente for interrompida, outro agente deve conseguir continuar do checkpoint sem repetir diagnósticos nem executar novamente efeitos externos. Não invente progresso nem prometa execução em segundo plano se o ambiente não permitir.

### 15.1. Definição final de pronto

O projeto só deve ser apresentado como pronto no escopo validado quando não existirem falhas P0/P1 conhecidas impeditivas, os gates locais estiverem verdes, a regressão e o fluxo integrado tiverem evidências, e o Beta efetivamente carregado corresponder ao candidato aprovado (ou a não promoção estiver claramente declarada).

O Atlas precisa funcionar como uma ferramenta real de produção: simples de operar, resiliente, previsível, com dados preservados, estados verdadeiros, filas que avançam, custos controlados, edição com IA capaz de executar e não apenas planejar, e resultados audiovisuais inspecionados.

**Investigue. Corrija. Teste. Inspecione o resultado. Corrija novamente. Revalide. Entregue evidências.**

**Não maquie falhas. Não declare sucesso prematuro. Não substitua validação operacional por promessas.**

---

## 16. Anexo Integrado | Imagens Primeiro, Vídeos Depois, Decodificação Integral de Pixels e Portão Operacional (Baseline `bad9e07+`)

> **Nota de preservação:** As Seções 0 a 15 acima preservam integralmente, sem supressões, o protocolo mestre original de estabilização, auditoria e qualidade (`v1.0`, 660 linhas, 66 KB). Este anexo integra ao protocolo os contratos concretos implementados e endurecidos no pipeline **IMAGES FIRST, VIDEOS SECOND**, no decodificador real de pixels e na proteção de boot/isolamento.

### 16.1. Contratos Técnicos Obrigatórios Implementados

1. **Máquina de 5 Fases por Produção + SQLite `v75` (`storyboardPhaseMachine.ts`, `migrations.ts`, `aiStudioRepository.ts`):**
   - Colunas aditivas `storyboard_phase` e `storyboard_phase_json` em `ai_studio_runs` (`backup: true`).
   - Barreira estritamente **por produção** (nunca global): `references_and_planning` → `images_generation` → `images_barrier_check` → `videos_generation` → `assembly_and_finalization`.
   - Isenções reais sem exigência artificial de frame: Text-to-Video autorizado, mídia existente aprovada em disco e cenas legadas que já possuam vídeo definitivo aprovado.
   - Produções já encerradas por finalização manual (`manually_finalized`) ou legado permanecem classificadas em `assembly_and_finalization` com `barrier.satisfied` honesto (`false` quando houver cenas pendentes/rejeitadas) e **jamais são reativadas automaticamente**.
2. **Decodificação Integral Real de Pixels com Limites Seguros (`imageDecodability.ts`):**
   - A barreira rejeita validação superficial por `size > 0` ou apenas marcadores de cabeçalho.
   - **Limites anti-bomb (aplicados antes da alocação/decodificação):** `MAX_IMAGE_FILE_BYTES = 64 MiB`, `MAX_IMAGE_DIMENSION = 16.384 px`, `MAX_IMAGE_PIXELS = 64.000.000` (64 MP ≈ 256 MiB RGBA máx.) e `MAX_PNG_INFLATED_BYTES = 256 MiB` no `zlib.inflateSync({ maxOutputLength })`.
   - **Decodificação real completa:** todos os formatos (PNG, JPEG, WebP, GIF, BMP) passam pelo decodificador C nativo empacotado (`ffmpeg-static` com `-xerror -err_detect explode -frames:v 1 -f null -`, subprocesso sem shell, timeout `8 s`, cache invalidado por `mtimeMs` e `size`), rejeitando JPEGs com marcadores `SOI/SOF/SOS/EOI` íntegros mas fluxo Huffman/DCT corrompido, PNGs com `IDAT` inválido/truncado, WebPs corrompidos, HTML 502 disfarçado e buffers zerados, inclusive com `lockedByHuman = true`.
3. **Blindagem contra Condições de Corrida, Chamadas Duplicadas e Reinicializações:**
   - `SceneFrameBatchService`: mutex `runsBeingLaunched` em `startBatch`/`resumeBatch`; dupla reavaliação da barreira em `submitVideoScene` (pré e pós-lease no `FlowDispatchGovernor`).
   - `AiStudioProductionOrchestrator`: latch coalescido `autonomousAdvancePendingTrigger` em `advanceAutonomousPipeline`; dupla validação TOCTOU em `enqueueAllPerformances` (fora e dentro de `runSingleFlightOperation`); single-flight `bootRestoreInFlight` em `restorePersistedQueuesOnBoot` com classificação `v75` de todas as produções (ativas, pausadas e concluídas) preservando pausas manuais.
   - `flowInstanceIsolation.ts` + `aiStudioHandlers.ts`: guarda `allowBootQueueAutoRestore` bloqueando auto-retomada de filas clonadas em perfis de teste, `/validation-runs/` ou sob `ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1`.
4. **Prioridade Global Justa no Flow + Hook Versionado `6.7.0`:**
   - `FlowDispatchGovernor` (`registerRunPhase`, `imageRefillGraceMs = 2500ms`, prioridade absoluta de jobs manuais, anti-starvation `videoAfterImages`/`videoMaxHoldMs`, zero cancelamento de jobs saudáveis).
   - Hook ESM compilado `FLOWPILOT_COMPAT_HOOK_VERSION = '6.7.0'` expondo `imagesFirstQueuePriority: true` e `exclusiveMaxBypass: 2` em `GET /health`.
5. **Trava RunPod em 3 Camadas + Comando `execPod < 4096 bytes`:**
   - Camadas: `advanceAutonomousPipeline` + `enqueueAllPerformances` (`IMAGES_BARRIER_NOT_SATISFIED`) + `ComfyMultiProjectQueueCoordinator.canProvisionForRun`.
   - `buildLtx23ExecDownloadCommand()` validado abaixo de `4096 bytes` em base64 (limite canônico PTY Linux `N_TTY_BUF_SIZE`) com sintaxe `bash -n`, trava atômica em volume compartilhado e integridade SHA-256.

### 16.2. Portões Específicos de Aceitação e Regressão Adicionais

- `src/main/services/aiStudio/imageDecodability.test.ts` (decodificação integral FFmpeg, rejeição de JPEG com scan corrompido e proteção anti-bomb).
- `src/main/services/aiStudio/imagesFirstVideosSecond.acceptance.test.ts` (**Cenários A–N**: 33 cenas `20 ComfyUI + 13 Flow`, reprovação/correção, multiprojeto independente, reinícios Fases 2/4, legado parcialmente animado, Veo Lower Priority lento, bloqueio de GPU prematura, preparo local sem GPU, falha de avaliador vs artística, bloqueio irrecuperável sem loop, T2V + mídia existente, decodificação corrompida Cenário M e corridas/duplicações/boot single-flight Cenário N).
- `src/main/services/aiStudio/runpodBootAndFinalizeProtection.test.ts` (proteção contra duplicação de GPUs no boot e cancelamento real em `finalizeRun`).
- `src/main/services/flow/video/FlowPerfBenchmark.test.ts` (executado com `ATLAS_RUN_PERF_BENCHMARKS=1` para benchmark comparável no SSD).
- Relatório consolidado e matriz de cobertura: `docs/qa-master/07_RELATORIO_FINAL.md`.
