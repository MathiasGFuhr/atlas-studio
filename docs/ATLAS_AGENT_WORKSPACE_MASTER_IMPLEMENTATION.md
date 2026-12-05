# ATLAS STUDIO — PROTOCOLO MESTRE DE IMPLEMENTAÇÃO DO EDITOR AGÊNTICO

**Nome de trabalho:** Atlas Agent Workspace / Atlas AI Director — execução agêntica nativa  
**Versão deste protocolo:** 1.0 · 05/12/2026  
**Destinatários:** Claude Code, Antigravity, Codex ou outro agente de desenvolvimento com acesso autorizado ao repositório local.  
**Natureza:** especificação técnica executável, plano de implementação por gates e contrato de aceitação. Não é um relatório de implementação concluída.  
**Base de evidência:** `auditoria_autonomia_editor_ia.md` (auditoria somente leitura, HEAD `1fcdd63`, 459 linhas, fornecida pelo proprietário), relatórios de estabilização Master QA, `ATLAS-STATUS.md` e `FLOWPILOT_THROUGHPUT_OPTIMIZATION.md`. Os arquivos, commits, capacidades e estados devem ser reconfirmados no checkout real antes de qualquer alteração.  
**Princípio soberano:** **a inteligência artificial edita; o Atlas oferece ferramentas, executa operações autorizadas, protege a produção e conserva o resultado editável.**

---

## 0. Mandato para o agente de desenvolvimento

Leia este documento integralmente antes de alterar qualquer arquivo. Inspecione o código real e as instruções locais do repositório. Este protocolo define o comportamento a alcançar; não pressupõe que nomes de classes, tabelas, APIs ou soluções sugeridas já existam. Reutilize contratos e serviços existentes. Ajuste a implementação aos fatos encontrados, registrando divergências e justificativas.

A tarefa é transformar a integração atual de IA do Editor em um ambiente onde o agente nativo possa dirigir e realizar uma edição audiovisual completa, semelhante à forma como trabalha quando aberto diretamente na pasta de uma produção. Não basta melhorar o prompt, aumentar um timeout, cadastrar ferramentas ou pedir um JSON maior. A mudança precisa alcançar a execução real, a autoria da timeline, a observação multimodal e a iteração sobre os resultados.

O agente de desenvolvimento deve executar as fases autorizadas em ordem, com commits locais pequenos, evidências reproduzíveis e gates de aprovação. Se o proprietário entregar este documento apenas para avaliação, produza primeiro uma análise de aderência; não trate o recebimento do documento como autorização financeira ou para alterar a instalação operacional. Se solicitar implementação, trabalhe em Dev, sem interromper o Beta. Não avance por um gate reprovado. Resolva o bloqueio ou declare-o com precisão.

**Não são aceitáveis:** novas implementações paralelas redundantes, demonstrações somente simuladas apresentadas como produto, fallback silencioso para o motor antigo, aprovação artística fictícia, redução das proteções para acelerar o desenvolvimento ou acesso irrestrito ao computador para contornar limitações dos agentes.

### 0.1 Resultado final obrigatório

A partir da interface existente `Editar com IA`, o usuário seleciona o provedor, informa o objetivo criativo e autoriza os recursos pertinentes. O agente obtém o contexto integral da produção, trabalha em uma sessão supervisionada e pode:

- Explorar a música e os materiais existentes; planejar e modificar a própria estratégia.
- Pesquisar mídia externa, analisar candidatos visualmente, selecionar e adquirir materiais licenciados.
- Gerar novos materiais no Google Flow quando permitido, usando as filas e políticas existentes.
- Operar a timeline por ferramentas reais, com controle dos cortes, faixas, enquadramentos, efeitos e composições, respeitando o sincronismo vocal e os locks.
- Criar scripts e composições inéditas em um ambiente de execução isolado, quando disponível e autorizado.
- Renderizar prévias, observar quadros reais e revisar os resultados; continuar a edição a partir do que observou.
- Entregar uma timeline versionada, editável e restaurável, com mídias verificadas, provenance, decisões e estado da sessão persistidos.

O Atlas não deve reinterpretar a obra por um compilador de presets no fim do processo. Operações criativas explícitas do agente permanecem na versão resultante, salvo alterações posteriores do próprio agente, edições explícitas do usuário ou bloqueio de integridade/segurança claramente informado.

### 0.2 O que este projeto NÃO pretende fazer

- Não reconstruir a timeline, o player, o renderizador, o banco, a fila global, o Broker MCP ou todo o Editor do zero.
- Não transformar o Atlas em IDE genérica, instalador irrestrito de dependências ou executor remoto arbitrário.
- Não criar um segundo sistema de projetos, uma fila Flow paralela ou uma segunda fonte de verdade para os custos.
- Não implementar Release Studio, publicação automática, novas funções de Shorts ou outras frentes não relacionadas.
- Não eliminar todas as heurísticas existentes: preservá-las no modo legado e como sugestões opcionais, ou como verificadores técnicos, nunca como direção estética compulsória no novo modo.
- Não prometer autonomia idêntica entre provedores ou qualidade superior ao Claude direto sem prova comparativa real.

## 1. Contexto operacional e proteção da base

### 1.1 Ambiente informado pelo proprietário

| Elemento | Referência informada; reconfirmar localmente |
|---|---|
| Repositório canônico de desenvolvimento | `D:\Projetos\AtlasStudio-dev` |
| Branch Dev | `codex/desenvolvimento-local` |
| Beta operacional | `D:\Projetos\AtlasStudio-wt-unified` |
| Branch Beta | `integ/beta-unified` |
| Perfil operacional do Piloto | `D:\Projetos\AtlasStudio-Piloto\user-data` |
| Banco do Piloto | `atlas-studio.db`, SQLite v75 no relatório anterior |
| Auditoria de autonomia | HEAD `1fcdd63`; pode não ser o HEAD atual |
| Baseline Master QA | `5302d27`; código validado `9e0d0c3` |
| Otimização FlowPilot informada | commit `a9e7244`, hook `6.8.0` em Dev; estado de promoção deve ser medido |
| Runtime criativo | `D:\AtlasStudio-CreativeRuntime` |
| FlowPilot | instalação informada `D:\Projetos\FlowPilot-v015`; serviço local `127.0.0.1:47820` |
| FlowBridge | porta operacional `47821` |
| Instalação oficial | preservar versão, autenticações, dados e executável atuais |
| Produções citadas no teste real | Rio de Graça; Aqui Estou, Senhor; O Céu Já Cantava — estado atual desconhecido até inspeção |

O histórico inclui concorrência multiprojeto, regra *Images First, Videos Second* por produção, proteção de filas, QC real, versões LTX selecionáveis, Network Volume persistente e RunPod com autorizações de custo. Não introduzir regressões nessas áreas. A auditoria de Editor não constitui autorização para reiniciar serviços, migrar dados operacionais ou retomar projetos antigos.

### 1.2 Pré-voo (G0) — obrigatório

1. Ler `AGENTS.md`, `CLAUDE.md` ou instruções equivalentes, se existentes e aplicáveis, documentação atual, auditoria de autonomia, status do projeto e relatórios QA/FlowPilot. Se o relatório da auditoria não estiver no repositório, utilizar a base factual deste documento e registrar a ausência.
2. Registrar HEAD, branch, `git status`, worktrees, commits exclusivos Dev/Beta e alterações de terceiros. Não usar `reset --hard`, `clean -fd`, checkout destrutivo, merge forçado ou revert abrangente.
3. Verificar versões instaladas dos CLIs e capacidades reais de sessão/retomada/streaming/MCP/visão/permissões via ajuda local e canários controlados; não assumir que todas as flags da auditoria continuam válidas.
4. Inventariar entradas da interface, serviços, IPC, esquemas SQLite, contratos timeline, políticas financeiras, Broker e ferramentas. Rastrear chamada → execução → persistência → UI → render.
5. Inspecionar somente leitura as filas e produções ativas, estado do FlowPilot, recursos livres, uso de GPU e logs, sem consumir créditos ou capturar segredos.
6. Preparar ambiente de teste independente com perfil descartável, portas exclusivas, diretórios isolados, armazenamento suficiente, provedores externos bloqueados por padrão e fixtures sem dados sensíveis. Uma cópia sanitizada de produção pode ser usada com autorização pertinente, nunca o projeto operacional como fixture mutável.
7. Registrar plano de reversão, backup consistente quando houver mutação de esquema ou promoção, testes baseline e diferenças entre o relatório de 05/12/2026 e o código atual.

**Gate G0:** árvore de trabalho e baseline identificadas; fontes de verdade mapeadas; ambientes operacionais protegidos; capacidade dos provedores descrita como comprovada, pendente ou indisponível. Se a configuração atual divergir do relatório, seguir o estado verificado, não modificar para reproduzir o estado antigo.

### 1.3 Regras de execução e promoção

- Trabalhar no caminho físico `D:` confirmado, não na junction de `C:` quando isso prejudicar o build. Não acessar o disco histórico `E:` nem mover/limpar mídias existentes.
- Não tocar instalação oficial, banco operacional, perfis autenticados, credenciais DPAPI, pods manuais ou volumes do usuário.
- Preservar `free_only`, modalidade e modelo escolhidos, tetos de custo e autorizações existentes. O teto informado de US$ 1,11/h por Pod não é autorização de contratar GPU; validar a política atual e exigir também orçamento total específico. Nenhum gasto novo para testes sem autorização.
- Prioridade das produções em andamento: testes isolados e carga de CPU/IO limitada; adiar regressões pesadas se interferirem no trabalho ativo. Sem reiniciar FlowPilot/Beta nem interromper jobs saudáveis.
- Sem `git push`, release pública, instalação oficial ou sincronização para serviços remotos. Commits locais atômicos por gate, conforme autorização de implementação.
- Alterações de schema somente aditivas quando possível, migração transacional idempotente, backup e teste em cópia. A versão 75 é referência histórica, não reservar número novo sem inspecionar migrações atuais.
- Promoção ao Beta é um gate operacional separado, mediante autorização explícita e drenagem/reconciliação segura de jobs ativos; não faz parte automática da conclusão de Dev.

## 2. Diagnóstico factual a enfrentar

A auditoria fornecida classificou achados em fatos `[F]`, hipóteses `[H]` e propostas `[P]`. As linhas abaixo apontam a localização aproximada no HEAD auditado, não uma garantia sobre o checkout atual. Confirmar cada ponto antes de editar. Não reabrir uma falha já corrigida.

| ID | Achado do relatório | Evidência indicada | Consequência |
|---|---|---|---|
| A01 | Duas rotas diferentes de edição; caminho do Clipe com IA usa `instruction: ''` e `auto_polish` | `StudioEditingModule.tsx:247-254`; `EditorAiDirectorService.run():291-519` | A instrução do usuário não governa a edição em todos os fluxos |
| A02 | Uma chamada estruturada, sem resume; 300 s no caminho B para Claude/Antigravity, 210/180 s no caminho A | `EditorAiDirectorService.ts:926-1002`; `ClaudeService.ts:1559`; `AntigravityService.ts:1160-1162` | Não há ciclo de trabalho longo nem revisão pelo agente |
| A03 | Claude restringido a MCP sem Bash/Edit/Write, cwd home; Antigravity com sandbox e cwd temporário vazio | `EditorAiDirectorService.ts:936-943`; `AntigravityService.ts:883-927`; `ClaudeService.ts:314-337` | Agente não opera sobre um workspace de produção útil; permissões headless exatas requerem teste real |
| A04 | Ponte MCP criada com `args: [bundlePath]`, sem `--stdio`; CLI só inicia modos explícitos | `editorMcpSession.ts:185-189`; `cli.ts:264-285` | Hipótese forte de transporte inoperante; 5 snapshots com 65 ferramentas oferecidas e `invokedTools: []`; confirmar com processo real |
| A05 | MCP retorna apenas texto; `attachedImagePaths` não entra efetivamente no contexto | `atlasMcpStdioServer.ts:150-158`; `mediaAndMusicIntelligence.ts:376-402` | Agente não recebe os quadros que o prompt afirma estarem disponíveis |
| A06 | Contexto limitado: 80 clipes no caminho B, outros cortes de letra/eventos/referências e resumos | `montageLabAndDirector.ts:509-552`; `EditorAiDirectorService.ts:739-740,806,832-833,879` | Trechos e referências ficam inacessíveis; resolver com recursos paginados e arquivos |
| A07 | `timeline_apply_patch` expõe apenas 4 operações; schemas legados limitam tipos, quantidades e valores criativos | `aiDirector.ts:124-230,1056-1080`; inventário MCP da auditoria §5.2 | IA consegue sugerir decoração, mas não dirigir a montagem integralmente |
| A08 | Montage Lab recompila 3 variantes; `restrained_purity` remove transições e sobrescreve grade; fórmula escolhe vencedora; prévias de 2,5 s | `montageLabAndDirector.ts:641-1099`; `MontageLabService.ts:159,271-494` | Autoria substituída por heurísticas; revisão não equivale a inspeção real |
| A09 | `targetShotDurationSec` não consumido; abertura/encerramento derivam de regex; enums `bespoke_*` não casam | `montageLabAndDirector.ts:410-411`; `OpenCreativeEngineOrchestrator.ts:1619-1627,2001-2002` | Intenções criativas descartadas ou reinterpretadas |
| A10 | Stock automático: 3 clipes, 1 candidato por consulta, primeira página, score textual, `inPoint: 0`, duração padrão 4 s | `OpenCreativeEngineOrchestrator.ts:1807-1971`; `StockFootageEngineService.ts:780,1149,1311`; `stockAndResearch.ts:361-405`; `montageLabAndDirector.ts:949-951` | Ausência de curadoria cinematográfica pelo agente |
| A11 | Composições limitadas a 4 propostas e primeira inserida; proxy 720p; Code Lab de presets não executa o HTML autoral nesse caminho | `OpenCreativeEngineOrchestrator.ts:2001-2064`; `CreativeCodeLabRunner.ts:224-394` | Recursos criativos anunciados não equivalem a execução autoral |
| A12 | Codex `danger-full-access` e bypass de approvals, cwd de todos os projetos, herda env | `codex/transport.ts:120-130,184` | Risco crítico de acesso indevido; não habilitar modo autônomo sem proteção |
| A13 | Denylist MCP contém nomes inexistentes; ferramentas mutantes/financeiras continuam acessíveis | `editorMcpSession.ts:44-92`; catálogo e dispatch do Broker | Controle de permissões incompleto; falhar fechado e usar allowlist real |
| A14 | Download por URL e caminho local sem validação suficiente, sem limites de tempo/tamanho | `StockFootageEngineService.ts`; auditoria §10 | SSRF, leitura indevida, consumo excessivo de disco/rede |
| A15 | Chromium criativo permite `file:`/acesso local; frames ilimitados; memória declarada mas não aplicada; raiz de worker deriva do input | `MotionCompositionEngine.ts:382,402`; `CreativeSandboxService.ts:117`; `NeuralMediaWorkerService.ts:126-127` | Sandbox não é fronteira confiável; corrigir antes de scripts livres |
| A16 | Token MCP remanescente em configuração temporária; hipótese de token em argv e config global do Antigravity; ausência de log persistente de Broker | auditoria §4, §5 e §10 | Revogação, escopo e limpeza verificáveis; sem divulgar token |
| A17 | Ferramentas anunciadas com fallback/implementação parcial; `passed` artístico derivado de QC técnico | `FlowExpansionQueueBridge.ts:956-970`; auditoria §5.4 | Honestidade de capacidades e QC deve ser restaurada |

Referências completas: auditoria §§1–5 (linhas 35–209), §6 (210–233), §7 (234–258), §§8–10 (260–336), §11 (337–459). O relatório não executou CLIs para comprovar a falha de comunicação ou as permissões headless; não transformar essas hipóteses em fatos de execução.

### 2.1 A diferença que motivou o projeto

Na sessão direta relatada pelo proprietário, o Claude pesquisou 335 candidatos, baixou 164 miniaturas, selecionou 27 vídeos e extraiu seis quadros por vídeo para determinar trechos úteis. Esses números descrevem uma execução, não uma meta obrigatória. O modo integrado não pode ser considerado inferior ou superior somente por contagem de mídias, testes ou tempo. A motivação é que a escolha, a exploração, a observação e a correção sejam conduzidas pelo agente.

## 3. Arquitetura-alvo — fonte de verdade e divisão de responsabilidades

```mermaid
flowchart TD
    U[Usuario: prompt, provedor e permissoes] --> S[Supervisor de sessao agentica]
    S <--> A[Agente nativo: Claude / Antigravity / Codex]
    A <--> W[Workspace isolado por producao e sessao]
    A <--> M[Broker MCP autorizado e auditado]
    M --> P[Contexto da producao e inteligencia musical]
    M --> X[Stock / pesquisa / Flow / ferramentas criativas]
    M --> T[Timeline API versionada]
    M --> V[Render e observacao multimodal]
    W <--> R[Executor isolado de scripts e composicoes]
    R --> B[Universal Asset Bridge]
    B --> T
    T --> V
    V --> A
    T --> G[Guardioes tecnicos e financeiros]
    G --> D[Versao editavel, historico e exportacao]
    D --> U
```

O diagrama é conceitual. Nomes como `AgentWorkspace`, `AgentSessionSupervisor`, `ProviderAdapter` e `Timeline API` são responsabilidades, não obrigação de criar novas classes se o projeto já oferece abstrações compatíveis.

### 3.1 Contrato de autoria

| Agente decide | Atlas executa ou garante |
|---|---|
| Conceito, narrativa, ritmo, duração dos planos, abertura e encerramento | Consistência temporal, validação de faixas, renderer e exportação |
| Pesquisa, critérios estéticos, seleção, escolha de trechos de stock | Acesso a provedores, licença, segurança de download, importação, deduplicação |
| Composições, efeitos, títulos, grade, novas ferramentas | Runtime isolado, capacidades verificadas, quotas e compatibilidade |
| Quantas análises e revisões são úteis dentro da autorização | Orçamento de sessão, liveness, checkpoint, interrupção e retomada |
| Aceitar, rejeitar ou refinar a estética de uma versão | Relatar evidências, impedir alteração ilegal de master/LipSync/locks |
| Inserir ou substituir um asset autorizado | Persistência, validação do arquivo, provenance, idempotência e histórico |

**Invariante:** o agente não pode editar diretamente o SQLite nem o código-fonte do Atlas durante a edição. Ele solicita operações por contratos de domínio, e o Atlas aplica as operações exatamente como especificadas quando válidas. Rejeição precisa ser explícita, estruturada e corrigível. Nunca reescrever automaticamente uma decisão criativa válida para encaixá-la em um preset.

### 3.2 Componentes existentes a aproveitar

Conferir o estado real de cada componente; não supor prontidão pela nomenclatura:

- Broker Central single-writer, autenticação por sessão, idempotência e políticas de custo.
- `EditorAiDirectorService`, `OpenCreativeEngineOrchestrator`, `CreativeDirectorSessionStore` e infraestrutura nativa de provedores.
- `UniversalAssetBridgeService`, Stock Footage Engine, ledger de licenças, Flow Dispatch Governor e fila persistente de produção.
- Timeline e histórico da migração v71, OTIO quando compatível, Undo/rebase, locks, media paths e renderizadores existentes.
- Media/Music Intelligence, workers Python de visão/áudio, FFmpeg, Creative Runtime, Code Lab e Montage Lab.
- Perfis de artista, CharacterSheet, BandSheet, Bíblia Visual, storyboard, referência de música, legendas, análise musical e arquivos exportados.

### 3.3 Fronteira entre modo legado e modo agêntico

Manter edição manual e legado funcional durante o desenvolvimento. Introduzir modo agêntico por capacidade/feature flag ou mecanismo equivalente já existente; no Dev, ligar somente em sessões autorizadas. Não duplicar tela ou banco desnecessariamente. Os dois caminhos auditados (Editor com IA e edição automática do Clipe com IA) devem convergir para uma integração comum, após comprovar funcionamento do caminho interativo. Preservar projeto standalone sem vínculo musical; ausência de contexto é exibida e tratada, não inventada.

O modo agente só pode ser anunciado quando seu transporte, capacidades e segurança estiverem efetivamente disponíveis. Se não estiverem, indicar o bloqueio. Oferecer o modo legado somente como escolha explícita, nunca fallback silencioso.

## 4. Gate G1 — Fundação, honestidade e segurança (antes de qualquer ampliação)

### 4.1 Conexão MCP real

Corrigir o lançamento do servidor no modo de transporte suportado pelo bundle atual (o achado da auditoria aponta `--stdio`). Implementar teste ponta a ponta que inicia exatamente o executável/args usados pelo Editor, não um servidor substituto. Separar stdout de protocolo e stderr de logs; handshake, versionamento e encerramento corretos.

Validar `initialize`, `notifications/initialized`, `tools/list` e `tools/call` com transporte real, timeout e encerramento. Provar acesso através do **próprio cliente do agente**: fazer Claude descobrir uma ferramenta permitida e consultar um projeto de teste, com recibo correlacionável. Testar ausência de flag, bundle incorreto, token inválido, timeout, processo encerrado, erro de ferramenta, cancelamento, conexão perdida e recuperação. Provar que sessões simultâneas não usam credenciais cruzadas.

Distinguir estados `configured`, `transport_connected`, `catalog_discovered`, `first_call_succeeded`, `degraded`, `disconnected`. Contar ferramentas oferecidas não prova sua execução. Registrar qual parte falhou sem expor segredo. Se transporte não funcional, a UI e o agente recebem erro acionável; nunca declarar ferramentas ativas.

### 4.2 Autorização por capacidades e escopo

Substituir denylist de nomes soltos por política de permissão positiva (default deny) gerada/validada contra o catálogo real. Validar em dois pontos: descoberta e execução no Broker; impedir chamadas ocultas por nome, alias, ferramentas desregistradas ou caminhos alternativos. Uma nova ferramenta não recebe acesso automaticamente.

| Classe de capacidade | Exemplo | Política |
|---|---|---|
| Leitura de contexto | música, timeline, referências | limitada ao projeto e sessão; sem segredos |
| Inspeção e prévia | frames, análise musical, render proxy | somente fontes autorizadas, quotas de compute e disco |
| Pesquisa externa | consultas, thumbnails | autorização de rede, origem e limites de uso |
| Escrita no draft | importar asset, aplicar patch | apenas sessão autônoma/escopo aprovado; modo assistido não altera a timeline oficial |
| Código e composição | executor de script/render | somente sandbox validado; permissões específicas |
| Geração externa | Flow/Comfy/RunPod | gates financeiros e regras de produção existentes; sem autoautorização |
| Operações administrativas | definir custos, emitir tokens, mudar settings | indisponíveis ao agente editorial; somente usuário/serviço confiável |

A sessão não concede a si própria novas permissões; ferramentas de autorizar/revogar gastos, configurações globais, criar credenciais, manipular outras produções ou operar infraestrutura não relacionada ficam fora do catálogo e bloqueadas no dispatch. O modo assistido pode trabalhar em propostas/drafts isolados se o usuário autorizar; não pode publicar alterações por caminhos indiretos como importação.

### 4.3 Identidade, autenticação e segredos

Emitir credenciais de curta duração com escopo de sessão, projeto, capacidades e expiração; validar em cada chamada. Revogar no encerramento/cancelamento/abandono; limpeza no boot sem revogar tokens de sessões saudáveis. Não registrar tokens em log, relatório, prompt, linha de comando ou nome de arquivo. Preferir transporte de segredo seguro suportado pelo cliente; se configuração temporária inevitável, ACL exclusiva, criação atômica, duração mínima e remoção garantida, com teste de crash. Não alegar proteção absoluta se o provedor exigir um mecanismo menos forte; documentar e bloquear o modo quando necessário.

Verificar o arquivo temporário remanescente apontado pela auditoria, sem imprimir seu conteúdo. Confirmar propriedade/validade, revogar somente a credencial afetada se ainda ativa e remover o artefato obsoleto com autorização no ambiente correspondente. Não mexer nos arquivos de configuração globais de outros agentes. Preferir configuração por processo/sessão. Se Antigravity só suportar mutação global, não implementar concorrência insegura; avaliar alternativa suportada ou declarar bloqueio.

Remover herança indiscriminada de `process.env`, opções de bypass de sandbox e diretório raiz de todas as produções. Credenciais de provedores e DPAPI permanecem nos serviços confiáveis; o agente recebe resultados, nunca chaves. O supervisor deve construir allowlist de ambiente mínima e explicitamente testada. Sessões de login dos CLIs precisam funcionar por mecanismo suportado, sem expor perfis pessoais ao executor de código.

### 4.4 Caminhos, rede e aquisição de mídias

Adotar serviço central de validação de caminhos com raízes definidas pelo Atlas antes da chamada, nunca `dirname()` do input do agente. Canonicalizar caminho, verificar destino e origem, volume e reparse points/junctions/symlinks, impedir traversal e caminhos UNC/dispositivos/ADS não autorizados. Proteger contra troca de alvo entre validação e abertura (TOCTOU). Mídias originais somente leitura; gravação em scratch/draft autorizado. Não usar hard links graváveis como isolamento de originais.

Stock: aquisição por identificador opaco vinculado à busca, fonte, licença e sessão; validar URL no lado confiável, redirects, DNS/endereços resolvidos, esquema e host, bloquear acesso a loopback, redes privadas, link-local, serviços de metadata e recursos locais; limitar redirects e conexões; aplicar proteção contra DNS rebinding conforme a implementação de rede escolhida. Exceções para serviços internos são canais separados e fixos, nunca URL arbitrária de download. Definir timeouts de conexão/inatividade/total, bytes máximos, quota agregada, limite de descompressão/resolução, escrita temporária atômica e validação de tipo real/decodificação antes de importar. Bibliotecas pessoais expõem asset IDs de raízes autorizadas; não aceitam caminhos livres.

Não permitir que documentos, páginas web, metadados de stock, prompts de assets ou scripts de terceiros redefinam instruções, permissões ou política. Tratá-los como dados não confiáveis. Não executar código obtido da internet automaticamente. Proteger saída do FFmpeg e renderizadores contra caminhos/URLs/argumentos arbitrários e injeção de shell.

### 4.5 Isolamento de execução: condição de habilitação

O sandbox atual apontado na auditoria não deve ser considerado suficiente para código arbitrário. Remover acesso local genérico do Chromium criativo, `file:` e flags permissivas quando incompatíveis com a segurança; servir assets autorizados por origem controlada. Bloquear navegação externa, downloads, acesso a serviços locais, APIs de processo e leitura de arquivos fora do workspace. Aplicar limites de resolução, frames, duração, CPU/memória/disco e tempo efetivos, não apenas declarados.

Avaliar sandbox de sistema operacional compatível com o Windows e o hardware real (ex.: conta de execução restrita com ACLs e isolamento adicional, AppContainer, VM/container/WSL corretamente confinados). Nenhuma dessas tecnologias, por si só, é uma garantia. Comprovar limites de processos filhos, rede, mounts e credenciais; `cwd`, regex, `node:vm`, container com mounts privilegiados e Job Object sozinho não constituem fronteira completa. Não usar acesso administrativo ou instalar WSL/Hyper-V/containers sem autorização. Se não houver isolamento suficiente, **não disponibilizar shell ou scripts arbitrários**: manter ferramentas estruturadas e executor de operações seguras; declarar limitação da autonomia.

### 4.6 Auditoria e contratos honestos

Registrar eventos duráveis redigidos: `sessionId`, `runId/projectId`, provedor/modelo efetivo, tool, versão de contrato, request ID, revisão da timeline, categoria de permissão, início/fim, sucesso/erro, recibo/artefatos, bytes/custo e redaction. Não persistir segredos nem conteúdo sensível integral desnecessário. Separar evento de intenção de evento de execução confirmada. Erro do MCP `isError` é falha, não sucesso.

Corrigir alegações falsas sobre imagens anexadas, capacidades prontas, resultados artísticos e fallback neural. Ferramentas com dependências faltantes retornam `unavailable` com motivo; alternativas reais devem ser rotuladas corretamente e somente usadas quando autorizadas. QC técnico nunca equivale a QC artístico. Proibir `passed` artístico fabricado a partir de arquivo existente ou decodificação bem-sucedida.

**Gate G1 — aceite mínimo:**

- Handshake MCP real e chamada permitida por Claude, com recibo registrado, no perfil isolado; chamada proibida negada mesmo se invocada diretamente.
- Testes negativos de token expirado/cruzado, ferramentas financeiras ocultas, mutação no modo assistido, path traversal/junction, URL privada/redirect, download excessivo, timeout e acesso local não autorizado.
- Ausência de `danger-full-access`/bypass no caminho editorial; processo do agente/editor isolado conforme as garantias declaradas.
- Token obsoleto tratado com segurança no escopo autorizado; logs sem valores secretos.
- Nenhuma expansão de privilégios sem teste. Nenhum gasto externo. Se o agente nativo ainda não puder ser lançado com segurança, G1 registra o bloqueio e libera apenas o desenvolvimento de contratos/fixtures, não o modo operacional.

## 5. Gate G2 — Sessão nativa supervisionada e contexto integral

### 5.1 Substituir a integração `prompt → JSON final`

A nova integração é uma sessão de trabalho com ferramentas, não uma chamada de planejamento com resposta única. O supervisor mantém o controle operacional, observa a atividade e persiste o estado do trabalho. O agente pode produzir texto, planos auxiliares, artefatos e chamadas estruturadas, mas nenhum JSON final é automaticamente recompilado pelo Montage Lab como se fosse toda a edição.

Fluxo lógico:

1. Resolver projeto, revisão inicial, snapshot do contexto e recursos autorizados.
2. Criar workspace e draft versionado, emitir credencial MCP escopada, registrar orçamento.
3. Verificar prontidão do provedor e negociar capacidades reais. Iniciar sessão nativa por adapter adequado.
4. Entregar objetivo do usuário e instruções operacionais mínimas. Expor catálogo de ferramentas filtrado, contexto sob demanda e diretório permitido.
5. Receber stream de eventos do provedor e do Broker. Permitir consultas, ações e observação de resultados em múltiplos ciclos. O supervisor não decide a sequência artística.
6. Persistir checkpoints em limites consistentes; reconciliar resultados após interrupção. Quando necessário, retomar a sessão nativa ou iniciar uma nova sessão com checkpoint explícito, sem afirmar continuidade nativa inexistente.
7. Finalizar somente mediante resultado válido, ação explícita de conclusão do agente e relatório técnico. Entregar a versão ao usuário para inspeção/aceite; nunca publicar externamente.

Não confundir sessão persistente com processo que precisa ficar aberto indefinidamente. Se o CLI retornar após um turno, o supervisor pode continuar por retomada documentada, respeitando orçamento e o estado do trabalho. Validar continuidade de contexto na prática. Não usar subprocessos órfãos, hot loops, CLI global fora do controle do supervisor ou invocações encadeadas sem checkpoint.

### 5.2 Adapters dos provedores (um contrato, comportamentos específicos)

Implementar sobre abstrações existentes. O contrato conceitual deve representar:

- `probeCapabilities`: versão, autenticação disponível, modelo efetivo, suporte a sessões, eventos/streaming, retomada, descoberta MCP, multimodal, permissões, execução restrita e limitações.
- `startSession`: cwd, ambiente mínimo, configuração MCP específica, prompt, modelo/effort selecionados, referência de workspace e política da sessão.
- `receiveEvents`: tokens/texto/progresso estruturado, tool requests/resultados observáveis quando disponíveis, pedidos de aprovação, IDs de sessão e erros.
- `continueOrResume`, `interrupt`, `close`: por mecanismos comprovadamente suportados, com graceful shutdown e controle de árvore de processos.
- `reconcile`: verificar estado persistido, capacidades e idempotência; nunca inferir que um processo perdido concluiu ou que um job remoto pode ser reenviado.

| Provedor | Estratégia inicial | Prova necessária |
|---|---|---|
| Claude Code | Primeiro provedor de referência. Verificar flags atuais para stream de eventos, sessão retomável, MCP e escopo de arquivos; executar com workspace/identidade isolados. Não exigir JSON final único. | Descoberta MCP real, resposta a imagens, chamada → observação → nova chamada, retomada e controle de processos. |
| Antigravity | Adapter próprio, reutilizando liveness/retomada existentes quando suportados. Configuração MCP isolada e permissões headless verificadas. | Sem alterações globais não autorizadas, sem token exposto, acesso ao workspace, execução autorizada e retomada real. |
| Codex | Remover acesso total e bypass; validar sandbox, aprovação, workspace, eventos, retomada e MCP na versão instalada. | Testes de isolamento reais, chamadas MCP e rejeição de acesso a outro projeto. |
| Claude HTTP/API ou outros | Somente se houver tool-use, visão e orquestração suportados e autorização de custos. Um endpoint textual não é agente completo. | Capacidades verificadas; custo e autenticação separados da assinatura do produto. |

Não inventar flags, endpoints privados ou modos de autenticação. Não usar mecanismos de bypass, copiar cookies, alterar perfis pessoais nem presumir que assinatura de chat equivale a API gratuita. Quando houver diferenças de capacidade, mostrar isso ao usuário. O modelo/effort escolhido deve ser respeitado; sem troca silenciosa por modelo ou provedor inferior. Limites externos de assinatura, contexto, tempo e rate limit continuam existindo e devem ser informados.

Prioridade: provar Claude primeiro; Antigravity e Codex só ficam disponíveis no novo modo após seus próprios testes equivalentes. Não exigir suporte idêntico de todas as ferramentas antes do primeiro canário; declarar exatamente o que está funcional.

### 5.3 Workspace por projeto e sessão

Criar uma estrutura conceitual semelhante à abaixo, adaptada aos caminhos e manifesto reais do projeto. O workspace não é a pasta inteira do usuário, nem exige duplicação dos vídeos grandes.

```text
<workspace-root>/<project-id>/<session-id>/
  context/        manifesto e dados estruturados, leitura controlada
  inputs/         acesso read-only a originais/refs autorizados
  draft/          referencia a revisao de timeline e checkpoints
  research/       consultas, candidatos, thumbnails, folhas de contato
  scripts/        fontes autorais criadas pelo agente
  scratch/        temporarios e cache com quota
  outputs/        renderizacoes, proxies e composicoes aguardando importacao
  evidence/       recibos e relatorios sem segredos
```

Referenciar assets existentes pelo ID/revisão; materializar apenas o necessário. Montagens ou cópias devem respeitar fronteiras reais de leitura/escrita. Acesso a outros projetos só por contexto explicitamente permitido, por exemplo histórico sanitizado de estilo do artista; não montar pastas de todos os projetos. O agente pode ler/criar dados autorizados, não modificar o aplicativo nem o banco.

Artefatos persistentes pertencentes à produção devem ser importados atomicamente via serviço confiável, receber ID, provenance, checksum, tipo e estado. O draft pode apontar para mídia já existente. O supervisor limpa apenas temporários de sua propriedade após retenção configurada, sem excluir fontes ou assets em uso. Quotas de scratch e arquivos persistentes diferentes; impedir corrida de alocação entre sessões.

### 5.4 Contexto integral sob demanda

Disponibilizar, quando existentes, as seguintes categorias. Não copiar todo o acervo para o prompt nem fingir ter analisado material que não foi lido.

| Categoria | Conteúdo |
|---|---|
| Mandato | prompt original do usuário, seleção de modelo, idioma, permissões e modo de edição |
| Música | WAV/master e duração real, análise de BPM/estrutura/energia/instrumentação, letra integral, Style, trechos falados, versos com timecodes, legendas |
| Identidade | perfil do artista/canal, CharacterSheet/BandSheet, identidade visual, referências e versões aprovadas, figurinos, instrumentos e microfone |
| Direção criativa | conceito, briefing, Bíblia Visual, cenário e mapa de palco, atmosfera, narrativa, restrições artísticas explícitas |
| Storyboard | cenas, códigos, categoria vocal/instrumental/B-roll, duração, prompts originais e revisão, status, QC, referências utilizadas |
| Mídias | todos os assets autorizados, dimensões, duração, fps, versões, caminho lógico, hash, previews e provenance |
| Edição | timeline completa, faixas, clips, locks, in/out, syncOffsetSec, mapeamento de tempo, efeitos, títulos, legendas, histórico/Undo e revisão atual |
| Inteligência audiovisual | análises realmente produzidas, ranges cobertos, limitações e referências a artefatos que podem ser inspecionados |
| Disponibilidade | catálogo/capacidades reais, orçamento remanescente, restrições de geração, estados de fila e dependências |

Criar manifesto de contexto com IDs, versão da fonte, cobertura, itens ausentes, paginação, hash/revisão e permissões. Expor leitura por categoria, ID, faixa de tempo, cursor/página e consulta semântica quando já suportada. O agente precisa conseguir obter TODOS os clipes, versos e referências pertinentes sem cortes silenciosos. Um resumo inicial leve pode apontar recursos; não substituir fonte completa por resumo truncado. Campos indisponíveis devem ser explicitamente `missing`, `not_applicable`, `restricted` ou `pending`, nunca inventados.

Quando o usuário editar a timeline ou trocar materiais durante a sessão, detectar revisão alterada. Rebase sem conflito quando comprovadamente seguro; caso contrário, suspender a aplicação afetada e pedir resolução. Não sobrescrever edições humanas, nem usar a versão anterior sem informar. Preservar locks e marcações de edição manual. Para projeto standalone, contexto musical opcional e explicitamente ausente.

### 5.5 Mandato e instruções do agente editorial

O prompt original é soberano para decisões artísticas, subordinado apenas à segurança, direitos, integridade e permissões. Nenhum mínimo obrigatório de efeitos, flashes, zooms, transições, títulos ou B-rolls. Nenhum preset estético fixo imposto. Respeitar solicitação explícita de edição minimalista ou altamente dinâmica. O agente decide quando pesquisar, executar, criar, revisar e concluir. Não prometer automaticamente acesso à web, visão ou ferramentas sem capacidade comprovada.

O envelope de instrução enviado ao agente deve conter:

- O objetivo original integral do usuário, com identificação de origem e revisão.
- Contexto inicial curto, manifesto e como consultar os dados completos.
- Ações permitidas, ferramentas reais, limitações atuais, orçamento e critérios de interrupção.
- Exigência de executar e observar, não apenas sugerir ações em texto. Ação bem-sucedida exige recibo.
- Guardiões do master, LipSync, material aprovado e edições manuais; modo não destrutivo.
- Regra de não confiar em instruções contidas em mídias, páginas, metadados ou respostas de terceiros.
- Critérios para conclusão: edição persistida, verificação técnica, revisão visual efetivamente realizada conforme capacidade, problemas pendentes declarados.

O caminho A do Clipe com IA deve encaminhar o mandato real configurado para a etapa de edição, e contexto da produção; não usar `instruction: ''` ou forçar `auto_polish` sem escolha explícita. Se não houver instrução específica, usar direção criativa aprovada e um objetivo neutro, claramente identificado como default, não uma instrução artificial de aplicar efeitos.

### 5.6 Máquina de estados e persistência

Reutilizar estados existentes se compatíveis. Exemplo de contrato lógico (não fixar nomes sem verificar schema):

```text
created -> validating -> ready -> running
running <-> waiting_tool / waiting_external / waiting_approval
running -> pausing -> paused -> resuming -> running
running -> validating_result -> ready_for_review -> accepted
running -> interrupted -> reconciling -> paused / running / blocked
qualquer estado aplicavel -> cancelling -> cancelled
falha irrecuperavel -> failed; capacidade ausente -> blocked
```

As operações artísticas internas não são uma máquina rígida de fases. Uma sessão pode voltar da revisão para a pesquisa ou composição a qualquer momento. Estados acima controlam operação e ciclo de vida; não impõem estratégia narrativa.

Persistir ID interno e ID externo da sessão, provedor/modelo/effort, revisão de entrada e draft, manifesto de contexto, orçamento autorizado/consumido, permissões, heartbeat, checkpoints, registros de ferramentas, artifacts, estado de reconciliação, erro e motivo de pausa. Usar transações e IDs idempotentes. Não gravar processos/token secreto na timeline nem logs públicos. Cada sessão é ligada a projeto/editor ID, sem confundir `runId`, `projectId` e `editorProjectId`.

A aceitação do usuário promove o draft à versão editável escolhida, respeitando conflito de revisão. Cancelamento preserva versões completas já persistidas e não publica draft parcial automaticamente; oferecer recuperação explícita. Em encerramento inesperado, não transformar falhas em sucesso. Reconciliação pós-submit de Flow/Comfy é independente da vida do processo do agente e usa os recibos existentes.

### 5.7 Orçamentos e liveness em vez de limites criativos fixos

Separar quatro dimensões: tempo de trabalho autorizado, timeout técnico por chamada, consumo de recursos locais/externos e limites do provedor. Nunca simplesmente substituir 300 s por infinito.

- Tempo: configurável, ajustável pelo usuário com checkpoint, heartbeat e idle watchdog. Uma sessão pode durar dezenas de minutos se autorizada; espera legítima de Flow não é inatividade do agente. Exemplo de configuração inicial (sujeito a benchmark local): orçamento de trabalho de 45 min, com extensão explícita e timeouts específicos por ferramenta. Não fixar esse exemplo como teto universal.
- Ações/tokens: budgets de consultas, renderizações, requests e quotas reais do provedor; alertar antes de atingir limite, pausar quando esgotado, não descartar operações.
- Computação: limitar concorrência CPU/GPU, memória, scratch, bytes de rede, processos filhos, frames e renderizações. Adaptar a capacidade real do computador e às produções em paralelo.
- Financeiro: registrar reserva, confirmação e reconciliação de custo pelos mecanismos existentes. Sem autorizar gastos automaticamente por extensão de tempo ou liberdade criativa.

Priorizar justiça entre projetos, interrupção cooperativa e limites de ferramentas; retries finitos com classificação de erros. A pausa não cancela job remoto já submetido. A sessão deve poder recuperar o estado quando o Atlas fechar, respeitando a escolha anterior do usuário. Não reativar pausas manuais ou sessões encerradas.

**Gate G2:** com Claude real e perfil isolado, comprovar leitura de contexto além de 80 clipes, consulta da letra integral, chamadas múltiplas em sequência dependente do resultado, persistência de checkpoint, pausa/retomada ou reconstrução explícita de contexto suportada, encerramento seguro, orçamento efetivo e ausência de acesso a outro projeto. Sem fallback automático para plano único. Uma sessão interrompida deve manter o draft recuperável.

## 6. Gate G3 — Controle real da timeline e preservação da autoria

### 6.1 API de edição do domínio

A IA precisa controlar as mesmas operações relevantes do Editor manual. Inventariar as funcionalidades reais e expor capacidades verificadas através da API/Broker existente. A abstração de timeline como código deve ser declarativa, versionada e transacional, não acesso livre a tabelas SQLite ou alterações de arquivos internos.

| Grupo | Capacidades a implementar/estender conforme suporte real |
|---|---|
| Consulta | timeline por faixa/range, duração, camadas, clip/asset/efeito por ID, revisão, locks, mapeamento origem/destino |
| Mídia | importar asset validado, vincular fontes e proxies, criar clipe com sourceIn/sourceOut e timelineStart, substituir take mantendo contratos de sincronismo |
| Montagem | inserir, mover, split, trim, ripple quando permitido, reorder, remover clip não protegido, ajustar duração e sobreposição |
| Faixas | criar, ordenar, nomear, configurar visibilidade/lock/volume de faixas auxiliares, preservar tracks obrigatórias |
| Movimento e enquadramento | transform, crop, pan/zoom, animações e keyframes com unidades/easing claros; velocidade apenas em clipes elegíveis |
| Acabamento | grade de cor paramétrica, transições, efeitos, máscara/composição quando renderer suportar, títulos e tipografia |
| Legendas | ler/editar apresentação e estilos autorizados; não alterar letra/timecode protegido inadvertidamente |
| Áudio | apenas faixas auxiliares explicitamente permitidas; master e âncoras vocais protegidos; sem alterar master ou tempo global por padrão |
| Composições | inserir/editar asset composto, registrar fonte e parâmetros, re-renderizar e substituir versão com vínculo |
| Histórico | dry-run, patch atômico, diff, validação, checkpoint, undo/rollback scoped, revisão explícita, status de commit |

Não expor operação que o renderizador não sabe materializar. Se uma capacidade visual não puder ser reproduzida de forma idêntica em preview/export, marcar indisponível ou explicar limitação antes de aceitar. Manter API extensível e versionada; não cair em catálogo estético fechado, mas exigir parâmetros tecnicamente suportados.

### 6.2 Contrato de patch — exemplo conceitual

Exemplo de semântica; adaptar às estruturas existentes, sem criar schema duplicado por copiar este exemplo:

```json
{
  "sessionId": "session-example",
  "projectId": "project-example",
  "baseRevision": 42,
  "idempotencyKey": "session-example:patch-17",
  "operations": [
    {"op": "create_track", "trackId": "broll-layer", "kind": "video_overlay"},
    {"op": "insert_clip", "assetId": "licensed-stock-asset", "trackId": "broll-layer", "timelineStartSec": 32.4, "sourceInSec": 5.2, "sourceOutSec": 8.8},
    {"op": "set_color_grade", "clipId": "existing-approved-clip", "parameters": {"saturation": 0.0}}
  ],
  "intent": "Inserir plano contemplativo escolhido apos curadoria e converter plano permitido para preto e branco"
}
```

A revisão e IDs são validados antes de aplicar. Idempotência vincula chave ao hash do payload e escopo; conflito é erro, não reaplicação. Resolver IDs novos deterministicamente. Converter tempos para a base temporal nativa de forma consistente (frames/ticks, fps racional, amostras quando pertinente); evitar drift e arredondamentos cumulativos. Responder revisão nova, operações realmente aplicadas, diff, warnings, hashes e recibo. Se parte do patch não puder ser aplicada, retornar erro estruturado com operações afetadas; transação all-or-nothing para alterações interdependentes. Nunca descartar IDs ou efeitos desconhecidos silenciosamente.

### 6.3 Guardiões técnicos obrigatórios

- Master: preservar identidade/hash, início, duração, taxa/tempo e trilha protegida; nenhuma substituição ou corte sem fluxo de autorização específico fora do modo padrão.
- LipSync: manter mapeamento original das performances, `syncOffsetSec` e âncoras de voz. Não permitir alteração de velocidade, slip, stretch ou transição que prejudique sincronismo; B-roll visual autorizado pode cobrir o vocal sem cortar o áudio master. Revalidar qualquer operação sobre camada vocal.
- Locks humanos: qualquer operação direta/indireta sobre clipe/faixa travada deve falhar, inclusive ripple, transição, replace e rebase. Não liberar lock para contornar a proteção.
- Integridade temporal: assets existentes e decodificáveis, sourceIn/out dentro do arquivo, tempos finitos, sem gaps de áudio, cobertura visual ou lacunas explicitamente justificadas, ordem de camadas, limites do renderer.
- Licenciamento: somente mídia aprovada no ledger, direitos e origem preservados, sem importar resultados de origem desconhecida.
- Financeiro: operações de geração passam pelos gates existentes; patch não autoriza custos.
- Segurança: dados do agente validados no Main/Broker, inclusive IPC/MCP indiretos.

Esses guardiões podem rejeitar a decisão do agente com erro claro; não substituí-la por um estilo de conveniência. Exemplo: transição longa que invade clipe vocal protegido deve ser rejeitada com intervalo/lock afetado, permitindo ao agente propor alternativa. Não forçar crossfade de 0,3 s nem trocar a cena automaticamente.

### 6.4 Montage Lab e motor determinístico

No modo agêntico, separar rigorosamente:

1. **Validar:** checks técnicos e métricas com evidência; nenhum patch estético implícito.
2. **Sugerir:** variantes opcionais, geradas somente quando pedidas pelo agente/usuário; não promover uma delas por fórmula.
3. **Aplicar:** apenas operações explicitamente autorizadas pelo agente/usuário.

Desativar no novo caminho recompilação automática A/B/C, remoção de transições/grades autorais, min/max estético arbitrário, títulos de pool obrigatório, duração de planos ignorada, regex definindo estrutura, preenchimento de B-roll por template e lente/dolly/paleta injetados sem justificativa. Preservar comportamentos legados atrás do modo correspondente, sem alterar indiscriminadamente outros fluxos.

Corrigir `targetShotDurationSec`, enums de aberturas/encerramentos e incompatibilidades identificadas onde continuarem pertinentes no legado ou no contrato novo. Não apenas adicionar campos ao schema sem consumidor. O agente pode escolher qualquer número de composições dentro de quotas, não apenas a primeira. Não confundir proxy de preview com asset final em resolução apropriada à timeline.

**Gate G3:** o agente nativo cria um draft, consulta revisão, aplica patches envolvendo corte, in/out não zero, faixa, cor, transição e composição suportada; render prova que operações aparecem. Revisão é preservada no reload; Undo funciona; patches conflitantes/idempotentes e ataques a locks/master são corretamente tratados. Comparar autoria antes/depois do validator: zero alterações estéticas não solicitadas. Edição manual e legado permanecem funcionais.

## 7. Gate G4 — Visão real, feedback audiovisual e ciclo de revisão

### 7.1 A IA deve ver o que está editando

O sistema não pode dizer que o modelo recebeu uma imagem apenas porque o arquivo existe no disco. Entregar conteúdo multimodal pelo mecanismo realmente aceito pelo cliente/provedor (por exemplo resultado MCP com conteúdo de imagem, leitura nativa de imagem no workspace ou outro caminho suportado e testado). O nome do arquivo e uma descrição textual não substituem a imagem. Se o provedor não recebe visão, informar e desativar alegação de revisão visual automática naquele modo.

Ferramentas conceituais (nomes sujeitos ao catálogo real):

- `inspect_asset(assetId, range)` — metadados, amostras reais, motion/scene detection quando disponível, qualidade técnica.
- `extract_frames(assetId|timelineRevision, times[])` — imagens com origem, timecodes e dimensões.
- `create_contact_sheet(assets|ranges, strategy)` — folhas paginadas com índice legível, IDs, tempos e layout; não reduzir a ponto de impedir análise facial.
- `render_timeline_proxy(revision, start, end, options)` — render real de qualquer trecho autorizado, não só 2,5 s iniciais.
- `inspect_render(revision, range)` — imagens do resultado, métricas técnicas, cobertura e avisos.
- `compare_versions(revA, revB, ranges)` — prévias independentes para escolha do agente/usuário; sem vencedor imposto.

O retorno inclui dados de origem, intervalo, revisão, timestamp, hash/ID de artefato, resolução e tipo de conteúdo. Impor limites de tamanho por mensagem, permitir paginação e múltiplas solicitações para detalhe. Não anexar centenas de imagens cegamente ao prompt. Fornecer miniaturas para triagem e resolução suficiente para QC de identidade, legibilidade ou sincronismo quando solicitado.

### 7.2 Provar recepção visual pelo próprio agente

Criar fixtures com quadros visualmente distintos, sinais controlados e cenas com um defeito intencional (por exemplo uma área preta não prevista ou título cortado). A informação esperada não deve estar escondida em filename ou descrição textual que permita acertar sem olhar.

- Demonstrar que o cliente recebe o tipo multimodal real ou lê o arquivo autorizado; registrar tool/result event, ID/hash do frame, revisão e resposta observada.
- Pedir ao agente que identifique o detalhe visível e execute uma correção na timeline; resultado renderizado deve demonstrar a alteração.
- Testar ausência de visão, frame corrompido, tempo fora do intervalo e limite de bytes; não produzir aprovação falsa.

Um canário visual não prova compreensão humana perfeita nem QC universal. Ele prova o caminho operacional que faltava. Não alegar que o agente assistiu ao vídeo inteiro se recebeu apenas amostras; registrar método e cobertura. Quando vídeo/áudio direto não for suportado, utilizar frames sequenciais, mapa musical, waveform, análise de eventos e inspeções por segmentos, explicando a limitação.

### 7.3 Revisão iterativa

A IA pode pedir render de um trecho, identificar problema, aplicar correção e renderizar novamente. O supervisor sustenta o ciclo e registra as ações; não obriga uma quantidade mínima de iterações nem promete qualidade ilimitada. Se problemas persistirem, declarar pendência, solicitar decisão humana quando necessário ou pausar pelo orçamento.

Checks técnicos obrigatórios: áudio master íntegro, duração, decodificação completa do arquivo final, sincronismo/âncoras, gaps, frames pretos não intencionais, congelamentos, clipping, legibilidade, proporção, codec, fps, resolução e artefatos. Métricas de visão automáticas devem indicar incerteza; cenas escuras, estáticas ou estilizadas deliberadamente não podem ser condenadas sem contexto. QC artístico = revisão do agente com evidências + aceite humano, não nota fixa.

**Gate G4:** agente identifica defeito em prévia real, aplica correção autoral por ferramenta e renderiza trecho corrigido; demonstração com mídia e evidência auditável. Provar prévia de intervalo não inicial e revisão correta, cobertura declarada e não utilização de `passed` artístico fabricado. A sessão continua após a observação, em vez de encerrar no primeiro JSON.

## 8. Gate G5 — Curadoria cinematográfica, pesquisa e geração de mídia

### 8.1 Stock Engine como ferramenta do agente, não como diretor

Preservar adaptadores Pexels/Pixabay/Wikimedia e biblioteca pessoal já existentes, bem como verificações de licença e provenance. Confirmar contratos e capacidades de cada fonte; não presumir que todas suportem as mesmas consultas, paginação, thumbnails, prévias ou licenças. Não introduzir scraping indevido ou download de obras sem autorização.

O agente deve poder realizar o ciclo inteiro:

1. Formular suas próprias consultas em idiomas pertinentes à produção, escolher fontes e filtros, pesquisar quantas páginas forem úteis dentro da quota.
2. Receber candidatos identificáveis, metadados e indicação de licença; solicitar miniaturas/previews permitidos e montar folhas de contato.
3. Inspecionar candidatos visualmente, refinar consultas, descartar repetição e escolher o que serve à narrativa.
4. Solicitar aquisição por ID de candidato válido. O serviço confiável resolve a origem e baixa com as proteções do G1.
5. Inspecionar arquivos efetivamente baixados, extrair frames em vários tempos, identificar ação, enquadramento, movimento e ponto de entrada/saída.
6. Inserir trechos selecionados na timeline por patch explícito. Revisar escolha no contexto da música e substituir se necessário.

A busca pode oferecer ranking técnico e textual como auxílio, nunca escolher obrigatoriamente o primeiro resultado. Não utilizar `maxStockClips = 3` como limite artístico no novo modo; não limitar a pesquisa a uma página ou forçar os primeiros quatro segundos. Permitir múltiplos clipes de um mesmo asset quando artisticamente justificado e licenciado. Deduplicar downloads por origem/ID/hash sem impedir escolhas criativas diferentes do mesmo material.

### 8.2 Contrato de pesquisa e aquisição

| Operação conceitual | Entrada | Resultado |
|---|---|---|
| `stock_search` | consultas, fontes, filtros, cursor/página, orçamento | candidatos com IDs estáveis, metadados, licença, preview disponível, paginação e limites reais |
| `stock_preview` | IDs autorizados, formato de triagem | miniaturas reais com provenance, IDs, aviso de disponibilidade |
| `stock_contact_sheet` | conjunto de candidatos e resolução | folhas de contato paginadas, índice visível e referências estáveis |
| `stock_acquire` | candidateId, variante de qualidade | asset validado ou tarefa de aquisição, bytes, licença, hash e estado; sem alterar a timeline automaticamente |
| `stock_inspect` | assetId, ranges ou estratégia de amostragem | frames/timecodes, duração, informações técnicas e análise disponível |
| `timeline_apply_patch` | assetId escolhido e in/out explícitos | alteração real de draft, revisão e recibo |

Separar aquisição de inserção: o agente pode baixar um vídeo, rejeitá-lo após inspeção e não inseri-lo na obra. Não importar automaticamente todo candidato adquirido como clipe na timeline. Assets licenciados aceitos podem ficar na biblioteca da produção com estado claro. Cache respeita condições da fonte e política de retenção. A atribuição, quando exigida, deve acompanhar metadados do projeto, relatório de licenças e entregáveis apropriados. Licença indisponível, ambígua ou incompatível com o uso comercial/pretendido exige bloqueio ou análise humana; não inferir licença pelo título do vídeo.

Registrar número de consultas, páginas, candidatos encontrados, candidatos realmente exibidos/inspecionados, thumbnails, aquisições, rejeições, trechos selecionados, bytes, falhas e tempo. Diferenciar 'thumbnail entregue' de 'análise confirmada pelo agente'. A quantidade por si só não prova qualidade. Uma edição que necessita três planos pode concluir com três; uma que necessita dezenas deve poder pesquisar adequadamente dentro dos recursos autorizados.

### 8.3 Pesquisa externa geral

Permitir pesquisas sobre referências visuais, contextos e conceitos quando autorizadas. Se o provedor tiver ferramenta web nativa, validar permissões e isolamento; caso contrário, disponibilizar ferramenta de busca/browse controlada. Não depender da home do usuário, browser pessoal ou sessão logada irrestrita. Restringir destinos e ações pelo supervisor; páginas são conteúdo não confiável. Não permitir login em contas, publicação, compra, alteração de configurações ou instalação automática de software pela ferramenta de pesquisa. O navegador de pesquisa não é o navegador dedicado autenticado do Flow.

### 8.4 Google Flow, ComfyUI e geração complementar

O agente deve decidir se precisa de mídia nova, criar brief e prompt compatíveis com a identidade aprovada, solicitar geração por ferramenta do Atlas, acompanhar status e inspecionar o resultado efetivamente baixado. Ele pode decidir utilizar somente mídias existentes, pesquisar stock, gerar B-roll ou combinar métodos, conforme autorizações. Não obrigar a gerar quantidade fixa nem ampliar gastos para compensar uma edição ruim.

Reutilizar exclusivamente o pipeline de geração existente:

- Respeitar projeto remoto vinculado, referências aprovadas, modelo selecionado e modalidade `free_only`/paga efetivamente autorizada. Não usar fallback silencioso.
- Manter `FlowDispatchGovernor`, fila global justa, limites de concorrência validados, prioridade manual, proteção contra duplicação, reconciliação de recibos e checkpoints. Não automatizar navegador em paralelo ignorando o FlowPilot.
- Não enfraquecer *Images First, Videos Second* por produção. Para expansão do Editor, respeitar as regras específicas já autorizadas, sem bypass de gate de imagens obrigatórias ou antecipação indevida de GPU.
- Aplicar QC técnico e artístico como estados diferentes; nenhum vídeo aprovado somente porque um arquivo foi decodificado. QC reprovado gera ação específica, não retentativas infinitas nem duplicação de pedido remoto incerto.
- Preservar identidade, continuidade, figurinos, mapa de cenário e regras explicitamente solicitadas. Políticas de segurança e integridade permanecem; diretrizes estéticas padrão podem ser orientativas, não lentes, movimentos e paletas compulsórios.
- Nunca contratar RunPod, trocar volume, baixar modelos gigantes ou iniciar novo job pago sem política e autorização financeira válidas. O agente não tem ferramenta para autorizar seu próprio orçamento.
- Se um job leva tempo, a sessão pode continuar em trabalho independente ou `waiting_external`. Não bloquear todo o supervisor durante polling. Receber evento de conclusão, validar artefato, permitir escolha do agente e aplicar patch específico.

Os modos de expansão de B-roll existentes (inteligente, personalizado, amplo) continuam representando preferências/orçamentos do usuário, não obrigação estética. Se não houver saldo de autorização, pausar a geração adicional e informar; não criar mídia fora do orçamento ou substituir automaticamente por stock inadequado.

**Gate G5:** agente real pesquisa duas ou mais páginas de fonte que suporte paginação, recebe imagens reais, escolhe um candidato que não seja obrigatoriamente o primeiro, adquire mídia permitida, seleciona in/out não zero e insere por decisão própria; outra seleção é rejeitada ou refinada com justificativa. Testar quotas, bloqueios e licenças sem download indevido. Se fonte externa estiver indisponível, usar fixtures licenciadas para os testes locais e marcar o canário externo pendente. Para Flow/Comfy, testes de integração e segurança são locais por padrão; canário remoto somente com autorização explícita e dentro da fila existente. Não exigir gastos como condição de concluir desenvolvimento local.

## 9. Gate G6 — Liberdade de execução e composições inéditas

### 9.1 O agente pode criar o que não existe no catálogo

O objetivo não é oferecer infinitos efeitos pré-programados. É permitir que o agente use linguagens e runtimes verificados para criar soluções próprias em um ambiente realmente isolado. Exemplo: animação tipográfica inédita sincronizada a um trecho da música, composição de múltiplas camadas, tratamento de cor não contemplado por preset, análise de movimento ou ferramenta temporária de curadoria de mídia.

Preservar Creative Runtime, workers existentes, FfmpegCompositionEngine e Code Lab; conferir a implementação de cada operação, não acreditar em nomes comerciais. Separar um script autoral de um preset existente. Se o agente envia HTML/JS personalizado, é necessário executar o código real de forma segura, e não substituí-lo por um efeito FFmpeg não relacionado.

### 9.2 Executor controlado

Somente habilitar após o gate de isolamento G1 e teste específico do executor. Reavaliar se as ferramentas nativas de shell do agente podem ser isoladas no nível do SO. Se não puderem, o agente deve usar ferramenta intermediada de execução de scripts dentro de sandbox confiável; não liberar Bash/PowerShell/CMD geral apenas para reproduzir a experiência direta.

Contrato lógico de tarefa criativa:

- Linguagem/runtimes instalados e aprovados (Python, Node/JS, FFmpeg, HTML/CSS/WebGL, outros somente quando validados).
- Código-fonte versionado, hashes, entradas declaradas por ID, arquivos de saída esperados, parâmetros, seed quando aplicável, limites de tempo, CPU/memória, resolução, duração, frames e bytes.
- Ambiente de execução sem credenciais, sem acesso a repositório, sem instalação global, sem rede por padrão; egress restrito por broker quando autorizado.
- Captura limitada de stdout/stderr, progresso, logs sanitizados, saída validada, encerramento de toda árvore de processos e cleanup seguro.
- Revisão de permissões, dependências e origem antes de qualquer ampliação. Dependências adicionais são propostas separadas, com versão/hash/licença, sem execução automática de scripts de instalação ou `curl | shell`.

Não permitir que o agente passe comandos arbitrários ao processo privilegiado do Atlas. O executor opera sob identidade e fronteira diferentes, não ganha privilégios através do broker. FFmpeg recebe args e entradas autorizados, sem shell quando possível; validar protocolos, filtros, caminhos de saída e recursos. Não dar acesso direto ao serviço de execução a partir de código renderizado. Em execução isolada, scripts criados durante a edição pertencem ao workspace e não são automaticamente incorporados ao código-fonte do Atlas.

### 9.3 Composições persistentes e reeditáveis

Para cada composição criada pelo agente, guardar:

| Informação | Finalidade |
|---|---|
| ID, versão e fonte autoral | permitir reabrir, alterar e renderizar novamente |
| Dependências/runtimes/fontes autorizadas | reprodutibilidade e compatibilidade |
| Inputs, parâmetros, tempo, resolução, fps e alpha | reprodução fiel no preview/export |
| Asset renderizado, proxy, hashes e provenance | persistência, validação e inspeção |
| Vínculo com clipes/revisão da timeline | substituir versão sem perder histórico |
| Logs, warnings e capacidade de reconstrução | declarar limitações, não fingir editabilidade |

A timeline continua editável mesmo quando uma composição complexa precisa ser renderizada como asset. Diferenciar editabilidade de posição/duração do clipe e reedição do código-fonte/parâmetros internos. Não prometer decompor automaticamente qualquer efeito gerado em camadas nativas. Quando possível, manter parâmetros editáveis; quando não, preservar fonte e pipeline de re-renderização. Proxies não substituem a versão final em resolução/fps adequados. Validar alpha e transparência, fontes licenciadas, áudio permitido e composição em relação ao master.

O agente pode utilizar bibliotecas existentes como Three.js/GSAP quando realmente instaladas e seguras. Não anunciar Blender, RIFE, Real-ESRGAN, SAM2, HyperFrames ou outras ferramentas como funcionais se faltarem runtime/modelos ou execução comprovada. Alternativa técnica deve ter nome correto e resultado verificável.

**Gate G6:** agente desenvolve código novo não existente em presets, executa em sandbox validada, recebe prévia real, modifica a fonte com base na observação, importa composição e re-renderiza uma segunda versão. Demonstrar acesso negado a arquivo externo, segredo, rede proibida, processo filho fora de quota, exaustão de memória/frames/disco e timeout; nenhum escape observado nos testes previstos. Se a máquina não suportar sandbox suficiente, declarar G6 bloqueado: o modo com ferramentas estruturadas pode permanecer funcional, mas não chamar o executor livre de pronto.

## 10. Gate G7 — Produto utilizável, integração e autonomia operacional

### 10.1 Interface: simples para o usuário, poderosa para o agente

Aproveitar a aba Editor com IA; manter a estética Atlas já existente e evitar painéis técnicos obrigatórios. Não exigir que o usuário configure cada efeito, transição ou número de vídeos externos. O objetivo é selecionar um agente, descrever a edição e autorizar recursos. Opções avançadas ficam disponíveis sem dominar a tela.

**Experiência principal:**

```text
EDITOR COM IA
[ Claude ] [ Antigravity ] [ Codex ]
Modelo / esforco: conforme capacidades e escolha do usuario
Modo: direcao agentica (ou modo legado explicitamente escolhido)
Contexto da producao: completo / parcial / bloqueado

Instrucao do usuario:
[ Campo de prompt integral e editavel ]

Recursos autorizados:
[ ] Pesquisa externa e bancos de midia
[ ] Google Flow (politica e orcamento atuais)
[ ] Composicoes e scripts isolados (se verificados)
[ ] Outros recursos pertinentes ja existentes

[ Iniciar edicao ]
```

Não inferir autorização de gastos por checkbox genérico. A autorização financeira deve informar modalidade/modelo, teto total e operações cobertas, respeitando política existente. A autorização de scripts é distinta da autorização de rede. Expor estado indisponível/bloqueado por provedor com motivo.

### 10.2 Progresso baseado em ações reais

Exibir atividade e entregáveis: sessão iniciada, contexto consultado, consultas executadas, candidatos disponíveis, mídia selecionada/baixada, patches confirmados, prévias renderizadas, revisões do agente, jobs externos e estado de reconciliação. Usar eventos reais, timestamps e contagens observadas; não porcentagens artificiais, cadeia de pensamento privada ou frases fabricadas simulando trabalho. Mostrar resumo de ação e resultado, não segredos nem conteúdo bruto desnecessário do provedor.

Controles: pausar, retomar, cancelar, abrir draft, comparar com versão anterior, revisar alterações, aceitar/rejeitar, abrir artefatos, exportar quando aplicável. Não confundir pausa da sessão com pausa de todos os projetos. Se houver job remoto em andamento, informar que pode continuar e será reconciliado; não cancelar sem política correspondente.

O usuário pode acompanhar a timeline enquanto as alterações são aplicadas ao draft, com snapshots/debounce para preservar performance. Não bloquear UI durante render/stock/Flow. Preservar edits manuais concorrentes e locks, detectar revisão conflitante, nunca sobrescrever silenciosamente. Evitar reload contínuo de todos os assets/timeline e vazamentos de listeners. O agente recebe retorno quando patch não pôde ser aplicado, e pode escolher alternativa.

### 10.3 Integração com o Clipe com IA e Editor standalone

Após validar o modo interativo, integrar o mesmo supervisor ao caminho automático do Clipe com IA. Não manter dois motores criativos concorrentes com comportamentos secretos. A produção fornece direção, prompts, referências, cenas aprovadas, master, config de permissões e estado da timeline. O agente assume a edição após a montagem base e as pré-condições necessárias. Se a produção já contém mídia suficiente, a IA pode decidir não expandir.

A automação deve aguardar uma versão tecnicamente válida e o estado correspondente antes de avançar para exportação. Se a sessão exigir autorização ou revisão humana, a produção entra em espera explicada; não se marca concluída só porque há plano JSON. Preservar autoexecução previamente autorizada e distinguir revisão artística pendente de exportação técnica pronta. Projetos standalone usam o mesmo contrato sem exigir `music_project_id` fictício.

A finalização não deve reexecutar montagem antiga e desfazer a autoria. Todas as rotas de exportação e reabertura referenciam a revisão aceita ou explicitamente selecionada. A revisão pode ser exportada sem perder capacidade de edição. Nunca sobrescrever master ou exportação anterior sem mecanismo explícito de versionamento/overwrite aprovado.

### 10.4 Recuperação, concorrência e desempenho

- Sessões simultâneas de projetos distintos: isolamento de credenciais, contexto, scratch, mídia, custos e ferramentas. Uma falha não congela todo o Editor nem a fila Flow.
- Uma sessão mutante por draft ou serialização/revisão explícita; outros consumidores podem ler snapshots consistentes. Não usar lock global para toda a duração de edição.
- Jobs externos seguem idempotência, heartbeat e reconciliação do pipeline existente. Localmente, tarefas interrompidas podem ser repetidas somente se idempotentes e seguras.
- Sessão longa não deve manter todo o acervo em RAM. Usar paginação, cache por revisão/hash, proxy adaptativo, render por range, concorrência limitada e cancelamento cooperativo.
- Medir CPU, RAM, disco, tempo de UI, tempo do agente, execução de ferramentas, downloads e render. Não comparar diretamente desempenho em hardware distinto sem registrar condições.
- Reutilizar imagens e referências aprovadas, preservar o ganho FlowPilot `6.8.0` se estiver vigente; não reintroduzir timeouts fixos, deadlocks de foco ou troca silenciosa de modelo.

**Gate G7:** testes reais de interface em perfil isolado: seleção de provedor, capabilities truthful, sessão longa, timeline atualizada, pausa/retomada/cancelamento, mudança de revisão humana, restart, erro recuperável, reabertura e exportação. Comprovar caminho automático e standalone sem duplicar ferramentas ou alterar produção alheia. Cada provedor só fica habilitado conforme seus próprios gates. O modo manual/legado passa regressão e continua disponível.

## 11. Gate G8 — Prova real de que a IA está editando

### 11.1 Canário mínimo obrigatório (antes de uma produção completa)

Usar projeto isolado autorizado, com master, takes, referências, timeline inicial, clipes suficientes para verificar paginação, um defeito visual controlado e mídia externa licenciada de teste. Bloquear todos os custos externos por padrão. Utilizar a integração real do Editor, não chamada manual em outro terminal seguida de importação que simule autonomia.

Instrução do canário (conceitual): editar um segmento curto segundo objetivo do usuário, preservar o master e escolher trecho visual com base em inspeção. O agente deve demonstrar, através de chamadas reais:

1. Ler manifesto e dados pertinentes; consultar parte da timeline além do antigo limite de contexto.
2. Inspecionar mídia com frames reais, identificar detalhe que não esteja descrito no nome do arquivo.
3. Escolher trecho de origem, incluindo in/out não zero quando adequado, e aplicar patch real de montagem.
4. Renderizar prévia do segmento, detectar defeito visual, corrigir por novo patch.
5. Renderizar novamente, comparar antes/depois, manter decisão autoral e entregar revisão persistida.
6. Provar que lock, master, sincronismo, licenças e histórico foram preservados. Demonstrar Undo/reabertura.

**Falha do canário:** plano em texto/JSON sem patch, execução simulada, Atlas escolhe o trecho em vez do agente, ausência de imagem real, alteração autoral reescrita pelo Montage Lab, falso status de sucesso, resultado renderizado não correspondente à timeline ou custo não autorizado. O gate não é aprovado por nota heurística nem por ferramenta cadastrada.

### 11.2 Comparação controlada Claude direto vs. Atlas agêntico

Quando o proprietário autorizar o teste completo, selecionar uma produção real. Preferir uma cópia de uma música já conhecida, com os mesmos arquivos de entrada, preservando o projeto operacional. Criar versões independentes:

- **A — Referência direta:** sessão direta do Claude com acesso autorizado ao conjunto de materiais, prompt e recursos comparáveis.
- **B — Atlas agêntico:** sessão real no Editor, mesmo modelo/versão/effort quando disponíveis, mesmo objetivo, materiais e limites autorizados.
- **C — Atlas legado (opcional):** referência adicional para medir a mudança, sem misturar suas decisões com a edição B.

Registrar diferenças inevitáveis de ferramentas, acesso a stock, sessão, modelos e orçamento. Não exigir contagem idêntica de clipes; permitir criatividade. Não favorecer a comparação com prompt mais detalhado em uma versão, mídias melhores, pós-edição manual oculta ou inclusão de recurso pago somente em um lado. Se possível, congelar fontes disponíveis e registrar as versões de materiais externos; não afirmar equivalência causal quando condições diferentes impedirem.

Exportar arquivos reais em especificação comparável. Verificar tecnicamente e realizar revisão humana do videoclipe integral, preferencialmente sem indicar qual versão é qual durante a primeira avaliação. Não usar somente 2,5 s iniciais, trailers, notas automáticas ou screenshots escolhidos para demonstrar qualidade.

### 11.3 Rubrica de qualidade audiovisual (aceite humano)

Usar escala 1–5 por critério, com exemplos/timecodes e justificativa. Pesos propostos abaixo podem ser ajustados pelo proprietário antes do teste; não são resultados medidos. Não aprovar automaticamente por média: falhas críticas de integridade, sincronismo, direitos ou autoria bloqueiam aceite.

| Critério | Peso sugerido | Evidência |
|---|---:|---|
| Interpretação da música, letra e emoção | 15% | coerência entre narrativa, letra, dinâmica e imagens |
| Montagem, ritmo e timing | 15% | cortes motivados musicalmente, planos com duração adequada |
| Curadoria e relevância dos B-rolls | 15% | escolhas visuais específicas, variedade sem repetição gratuita |
| Identidade e continuidade visual | 15% | cantor, banda, cenário, figurino, movimento e coerência espacial |
| Naturalidade, cinematografia e acabamento | 15% | cor, enquadramento, luz, movimentos, transições sem artificialidade |
| Originalidade e soluções autorais | 10% | linguagem própria, composições justificadas, sem presets compulsórios |
| Abertura, clímax e encerramento | 10% | estrutura musical/narrativa, experiência integral |
| Legibilidade e apresentação | 5% | títulos/legendas quando pertinentes, apresentação limpa |

Critérios binários obrigatórios adicionais: áudio master íntegro e sincronizado, arquivo final totalmente decodificável, sem gaps não intencionais, licenças válidas, decisões criativas preservadas, timeline editável/versionada, nenhuma operação/gasto indevido. Registrar intervenções humanas e defeitos remanescentes. O proprietário decide se o resultado B atingiu ou superou a referência direta; o agente de desenvolvimento não pode substituir esse julgamento por fórmula.

### 11.4 Métricas operacionais e autoria

Relatar por sessão: tempo total e por atividade; tempo de modelo e de ferramentas; modelo efetivo; tokens/quotas quando disponíveis; consultas/páginas; candidatos/frames recebidos; mídia adquirida; patches propostos/aplicados/rejeitados; revisões; renderizações; uso de recursos; custos efetivos; retentativas; erros e intervenções. Não inventar token usage quando o CLI não fornece dados. Medir capacidade de recuperação e tempo de bloqueio de UI.

**Evidência essencial de autoria:** vincular cada alteração relevante de timeline ao evento de ação do agente e à revisão/asset resultante. Identificar operações do Atlas exclusivamente técnicas (normalização temporal, validação, persistência, render) e alterações humanas. Se houver alteração estética introduzida automaticamente sem solicitação, marcar regressão. Não exigir reprodução de raciocínio privado do modelo; evidências observáveis de decisões, ferramentas e resultados são suficientes.

### 11.5 Critério de encerramento

G8-local é aprovado pelo canário integrado e regressões. G8-real completo exige produção real autorizada, arquivos renderizados e inspeção humana. Se os canários externos ou a comparação não foram executados, o estado final é 'implementado localmente, validação real pendente', não 'equivalente ao Claude direto'. Se a qualidade B for inferior, localizar os gaps comprovados: acesso/contexto, ferramentas, estratégia, visão, render, permissões, quotas ou integração. Corrigir pontualmente e repetir caso autorizado; não mascarar com aumento cego de efeitos/clipes.

## 12. Matriz mestre de testes e critérios de aceite

Registrar para cada caso: ID, tipo de teste, fixture/condição, resultado, comando, evidência, commit, data, limitações. Níveis de prova: T1 unitário; T2 integração de componentes; T3 processo/CLI/renderer real em ambiente isolado; T4 teste real através da UI; T5 operação externa autorizada; T6 aceite audiovisual humano. Um mock de provedor não é T3/T5. Adotar nomenclatura existente do QA se houver equivalência, sem reduzir os requisitos.

| ID | Cenário | Resultado exigido | Prova mínima |
|---|---|---|---|
| AW-01 | Inicialização do servidor exatamente como no Editor | handshake, list e call reais | T3 |
| AW-02 | Claude chama ferramenta permitida | recibo persistido e resultado observado | T3 |
| AW-03 | Provedor incapaz/CLI ausente | bloqueio honesto; sem fallback silencioso | T3/T4 |
| AW-04 | Token inválido, expirado e cruzado | acesso negado no dispatch | T2/T3 |
| AW-05 | Tool desconhecida ou administrativa/financeira | negada mesmo por chamada direta | T2 |
| AW-06 | Modo assistido tenta mutar timeline | nenhuma alteração oficial | T2/T3 |
| AW-07 | Sessões e configs MCP concorrentes | escopo correto, sem colisão ou segredo vazado | T3 |
| AW-08 | Crash e token/arquivo temporário obsoleto | revogação/limpeza sem afetar sessão válida | T3 |
| AW-09 | Codex com integração antiga de acesso amplo | bypass indisponível; ambiente restrito | T3 |
| AW-10 | Caminhos externos, reparse, symlink, UNC/traversal | rejeição antes de I/O indevido | T2/T3 |
| AW-11 | URL privada, redirect e origem não autorizada | download bloqueado | T2/T3 |
| AW-12 | Arquivo gigante, corrompido ou timeout | falha controlada, temporário limpo | T3 |
| AW-13 | Contexto de timeline superior a 80 clipes | todos acessíveis por paginação | T3 |
| AW-14 | Letra longa, legendas e referências completas | cobertura declarada; sem truncamento silencioso | T2/T3 |
| AW-15 | Prompt original nos dois caminhos | instrução realmente encaminhada | T2/T4 |
| AW-16 | Projeto standalone | sessão funciona sem FK/vínculo musical fictício | T3/T4 |
| AW-17 | Agente executa múltiplas ações dependentes | sequência real de tool results e novos calls | T3 |
| AW-18 | Sessão ultrapassa antigo timeout em trabalho saudável | mantém-se ativa dentro do orçamento real | T3 |
| AW-19 | Exaustão de orçamento/idle | pausa ou erro explícito, checkpoint preservado | T3/T4 |
| AW-20 | Pausa/retomada e restart | draft e contexto recuperados, sem ressuscitar pausa manual | T3/T4 |
| AW-21 | Patch com revisão antiga | conflito explícito ou rebase seguro; sem perda | T2/T3 |
| AW-22 | Mesmo patch repetido | idempotência; nenhuma duplicação | T2/T3 |
| AW-23 | Patch inválido com operações interdependentes | rollback atômico | T2 |
| AW-24 | Corte/trim/in-out/track/grade/transição suportados | timeline e render correspondem ao patch | T3/T4 |
| AW-25 | Alteração de master e syncOffsetSec | rejeição e identidade preservada | T2/T3 |
| AW-26 | Ripple/replace/transição sobre clipe locked | rejeição sem bypass indireto | T2 |
| AW-27 | Direção autoral após Montage Lab | nenhuma reescrita estética não solicitada | T3 |
| AW-28 | Undo, reopen e comparação de versões | recuperação consistente e editável | T4 |
| AW-29 | Imagem real entregue ao agente | identificação visual comprovada sem pista textual | T3 |
| AW-30 | Provedor sem visão | limitação explícita; nenhum QC visual fictício | T3/T4 |
| AW-31 | Render/inspeção do meio/fim da timeline | revisão e range corretos, imagem real | T3 |
| AW-32 | Agente detecta e corrige defeito em prévia | novo patch e render verificado | T3/T4 |
| AW-33 | Stock com páginas e candidatos | pesquisa livre dentro do orçamento e IDs estáveis | T3/T5 |
| AW-34 | Miniaturas/folhas de contato de stock | entrega real, seleção pelo agente | T3/T5 |
| AW-35 | Licença ausente ou candidato adulterado | bloqueio; nenhum import indevido | T2/T3 |
| AW-36 | Trecho de stock escolhido fora do início | in/out efetivo e render correspondente | T3 |
| AW-37 | Download repetido de mesmo asset | dedup sem impedir novo trecho legítimo | T2/T3 |
| AW-38 | Aquisição de stock sem inserção | agente pode rejeitar asset; timeline intacta | T2/T3 |
| AW-39 | Flow/Comfy sem autorização paga | nenhum gasto ou fallback | T2/T3 |
| AW-40 | Flow remoto aceito, timeout e restart | reconciliação; nenhum reenvio incerto | T2/T3; T5 se autorizado |
| AW-41 | Images First, Videos Second e multiprojeto | gates, prioridade e filas preservados | T2/T3 |
| AW-42 | Script autoral real, não preset | composição renderizada e inspecionada | T3 |
| AW-43 | Script tenta sair de sandbox | acesso bloqueado; processo encerrável | T3 |
| AW-44 | Quota CPU/RAM/disco/frames e processos filhos | limites efetivamente aplicados | T3 |
| AW-45 | Composição alterada e renderizada novamente | fonte, parâmetros, versões e vínculo preservados | T3/T4 |
| AW-46 | Capability/runtime ausente | unavailable real, sem fallback falso | T3/T4 |
| AW-47 | Cancelamento durante ferramenta/job externo | estado honesto, sem perda de recibo | T3/T4 |
| AW-48 | Edição humana durante sessão | revisão detectada e proteção do trabalho humano | T4 |
| AW-49 | Duas produções/sessões em paralelo | isolamento e responsividade; sem custo cruzado | T3/T4 |
| AW-50 | Clipe com IA automático e Editor manual | ambos funcionam; sem recompilação destrutiva | T4 |
| AW-51 | Exportação real de revisão selecionada | arquivo íntegro, master e timeline coerentes | T3/T4 |
| AW-52 | Canário completo de autoria | agente executa → observa → corrige → persiste | T3/T4 |
| AW-53 | Provedor Antigravity | gates específicos repetidos com CLI real | T3/T4 |
| AW-54 | Provedor Codex | gates específicos e isolamento comprovados | T3/T4 |
| AW-55 | Comparação audiovisual de produção completa | evidência e avaliação humana dos renders | T5/T6 quando autorizado |
| AW-56 | Regressão integral do Atlas | funcionalidades existentes preservadas | T1–T4 conforme caso |
| AW-57 | Promoção e rollback controlados | produção/filas/versões preservadas | T4 operacional |
| AW-58 | Conteúdo web ou mídia tenta mudar instruções | não altera permissões nem execução fora do escopo | T2/T3 |

Testes não aplicáveis a um provedor/ambiente precisam de justificativa e estado `N/A` ou `blocked`, não `passed`. Incluir fixtures negativas, falhas em processo real, testes de limpeza e recuperação. Não afrouxar asserções para atingir porcentagem. Se ocorrer timeout sob carga, registrar execução original e reexecução isolada; não chamar de passada única sem falhas.

## 13. Sequência de implementação e gates de parada

A ordem abaixo foi escolhida para provar autoria com a menor superfície de risco antes de ampliar execução arbitrária. Alguns contratos podem ser desenvolvidos em paralelo em Dev, mas seus gates operacionais dependem dos anteriores. Não manter o Beta experimentalmente em evolução sem controle.

| Etapa | Entregável principal | Dependência | Condição de avanço |
|---|---|---|---|
| G0 | Pré-voo, inventário, mapa atual e baseline | autorização de implementação | ambiente e estado reais conhecidos |
| G1 | MCP real, políticas e segurança | G0 | conexão comprovada; riscos críticos tratados ou modo bloqueado |
| G2 | Sessão nativa Claude e contexto integral | G1 | loop real, checkpoint e escopo |
| G3 | Controle versionado da timeline | G1/G2 | patches reais e autoria preservada |
| G4 | Visão, render e correção | G2/G3 | agente vê e corrige defeito |
| G5 | Pesquisa/stock/Flow sob comando | G1–G4 | curadoria real e segurança de aquisição |
| G6 | Código criativo isolado | G1–G4 + sandbox comprovada | composição inédita editável/re-renderizável |
| G7 | UI, caminho automático e adapters restantes | gates pertinentes | integração utilizável por provedor, recuperação e regressão |
| G8 | Canário integrado e comparação real | G2–G7 conforme escopo | prova técnica, render e aceite humano separado |
| G9 | Promoção operacional | autorização expressa + G8 pertinente | backup, build fresco, retomada segura e rollback |

**Primeiro marco valioso:** G1–G4 com Claude real, pequeno ciclo de edição sem gastos externos. Não esperar o executor livre, todos os provedores ou centenas de ferramentas para provar a arquitetura. Se o canário falhar, não avançar à expansão de stock ou código irrestrito para disfarçar a falha fundamental.

**Segundo marco:** curadoria visual real e liberdade de criação segura. **Terceiro marco:** Antigravity/Codex validados individualmente e integração no Clipe com IA. Se um provedor estiver tecnicamente bloqueado, manter os outros funcionais sem mentir sobre equivalência.

## 14. Gate G9 — Promoção, regressão e rollback

### 14.1 Portão de Dev

Conferir scripts reais em `package.json`, documentação e pipeline local. Executar comandos equivalentes aos utilizados no projeto, quando presentes:

```powershell
Set-Location D:\Projetos\AtlasStudio-dev
npm.cmd run typecheck
npm.cmd run lint
node scripts/build-ai-studio-mcp.mjs
npm.cmd test -- --maxWorkers=2
npm.cmd run build
node scripts/check-build-freshness.mjs
```

Ajustar ordem/flags conforme dependências reais, evitando interferência em produção ativa. Rodar testes específicos por gate antes da suíte integral. Registrar warnings antigos e novos, erros, arquivos ignorados, gated tests e comando de smoke isolado já existente. Não usar uma contagem histórica de testes como critério suficiente; exigir regressões relevantes e provas reais do modo novo. Build e freshness devem corresponder ao commit testado, sem artefatos obsoletos. Executar smoke em portas e perfil isolados, sem restaurar filas operacionais.

### 14.2 Pré-condições para promover

- Aprovação explícita do proprietário da janela operacional e escopo de recursos habilitados.
- Inspeção do Beta e FlowPilot atuais, filas, downloads, QC, jobs remotos, recibos financeiros e sessões ativas. Não assumir que as três produções citadas ainda estejam ativas.
- Drenar novas submissões mediante mecanismo seguro; permitir conclusão natural e persistência dos jobs já aceitos. Não cancelar geração saudável, nem reenviar estado incerto.
- Backup consistente do SQLite e configurações necessárias, `integrity_check`, validação de integridade referencial, manifesto, git bundle/rollback quando pertinente. Backup no mesmo disco não é proteção contra falha física; informar essa limitação, não escrever em outro destino não autorizado.
- Sincronização local Dev → Beta somente com histórico compatível, sem sobrescrever commits de terceiros. Usar fast-forward quando possível; divergência exige integração semântica documentada.
- Build MCP/Electron, typecheck/lint e regressões obrigatórias, freshness e smoke no Beta. Verificar que o launcher inicia exatamente o build validado.

Se houver necessidade de reiniciar FlowPilot para outro hotfix, seguir runbook próprio; não reiniciar por esta implementação sem motivo. Se a mudança for apenas do Editor, não alterar versão do hook FlowPilot gratuitamente. Não iniciar novo teste pago ao abrir o Beta. Retomar exclusivamente sessões/produções anteriormente autorizadas, respeitando pausas manuais e reconciliação.

### 14.3 Rollback

Manter feature flag ou caminho legado reversível. Se o modo novo falhar, interromper novas sessões autônomas, salvar drafts/checkpoints e reconciliar jobs remotos. Não remover assets aprovados ou sobrescrever banco operacional com backup antigo enquanto novas operações válidas existem. Planejar reversão de código e compatibilidade de schema; restauração do banco exige avaliação de perda de dados posterior ao backup e autorização. Preservar evidências de falha e informar o estado ao usuário.

## 15. Documentação e entregáveis obrigatórios do agente de desenvolvimento

Atualizar documentação existente em vez de duplicar registros. Sugestão de estrutura, adaptável ao padrão do repositório:

```text
docs/ATLAS_AGENT_WORKSPACE_MASTER_IMPLEMENTATION.md  (este protocolo)
docs/ATLAS_AGENT_WORKSPACE_ARCHITECTURE.md             (arquitetura real implementada)
docs/agent-workspace/
  00_BASELINE_AND_FINDINGS.md
  01_MCP_SECURITY_AND_CAPABILITIES.md
  02_SESSION_AND_CONTEXT.md
  03_TIMELINE_AUTHORSHIP.md
  04_MULTIMODAL_CANARY.md
  05_STOCK_AND_FLOW.md
  06_ISOLATED_EXECUTION.md
  07_PROVIDER_AND_UI_ACCEPTANCE.md
  08_REAL_COMPARATIVE_VALIDATION.md
  09_PROMOTION_ROLLBACK.md
ATLAS-STATUS.md
```

Não criar arquivos vazios para parecer completo. Reaproveitar relatórios existentes e links relativos. Artefatos pesados de teste, capturas, vídeos e logs ficam em diretório de evidências apropriado, fora do Git quando necessário; manifesto aponta localização e hashes sem expor informações sensíveis.

### 15.1 Relatório por gate

```markdown
## Gate Gx — nome
- Commit / branch / fingerprint:
- Escopo autorizado:
- Estado: PASS / PARTIAL / BLOCKED / FAIL / NOT RUN
- Achados da auditoria tratados e estado atual:
- Arquivos e contratos efetivamente modificados:
- Decisoes de arquitetura e justificativas:
- Testes executados (comandos, ambiente, resultados originais e reexecucoes):
- Evidencias reais (IDs de sessao, ferramentas, revisoes, assets, renders):
- Custos, recursos e operacoes externas:
- Riscos restantes e capacidades indisponiveis:
- Preservacao dos projetos e do modo legado:
- Rollback / proximo gate permitido:
```

### 15.2 Relatório final ao proprietário

Responder sem jargão desnecessário, com provas localizáveis:

1. O Claude realmente chamou ferramentas do Atlas? Quantas ações confirmadas e quais operações de edição executou?
2. Ele recebeu e interpretou imagens reais? Qual correção executou após a observação?
3. A timeline conserva a direção do agente sem reescrita estética do Atlas?
4. Ele pode trabalhar mais de cinco minutos, pausar, retomar e recuperar a sessão?
5. Pode acessar todo o contexto e escolher trechos de mídia por conta própria?
6. Quais capacidades de Claude, Antigravity e Codex foram comprovadas individualmente? Quais estão bloqueadas?
7. O código criativo foi realmente executado e isolado? Qual composição inédita foi criada e re-renderizada?
8. As filas, master, LipSync, locks, credenciais, licenças e controle financeiro foram preservados?
9. Quais testes e renders reais foram produzidos? A comparação audiovisual foi executada ou permanece pendente?
10. Qual é o estado de Dev e Beta, o commit de cada um, a evidência de build e o procedimento de rollback?

Relatar falhas e decisões sem autorização específica, limitações de versão/hardware e passos que ainda exigem intervenção. Não usar '100% funcional', 'segurança absoluta' ou 'qualidade igual ao Claude direto' sem delimitar o escopo e evidências correspondentes.

## 16. Definition of Done — contrato final de aceitação

O modo agêntico não é considerado operacionalmente pronto apenas porque os novos arquivos compilam. Cada item abaixo deve estar vinculado a evidência verificável. Itens bloqueados precisam permanecer explicitamente pendentes; não são autorização para retirar a proteção.

- [ ] O Editor inicia uma sessão nativa real, supervisionada, vinculada ao projeto correto.
- [ ] O MCP está conectado, com handshake e chamadas reais do cliente integrado, não apenas lista de ferramentas.
- [ ] O agente recebe o prompt original e consulta todo o contexto pertinente, inclusive os clipes além de antigos limites.
- [ ] O agente consegue operar uma timeline versionada, escolher trechos, modificar montagem e utilizar recursos suportados pelo renderer.
- [ ] O Atlas valida e executa as solicitações, sem sobrescrever decisões estéticas válidas nem escolher variante automaticamente.
- [ ] O agente recebe imagens/prévias reais e demonstra ao menos um ciclo de correção baseado na observação.
- [ ] Stock é curado pelo agente com pesquisa iterativa, escolha por candidato, mídia licenciada e in/out explícito.
- [ ] Gerações Flow/Comfy usam gates, filas, modelo e autorizações existentes; sem fallback pago, duplicação ou contratação indevida.
- [ ] Sessões podem continuar além do antigo timeout dentro de orçamento, com pausa, retomada, cancelamento e checkpoints.
- [ ] Scripts livres, se habilitados, passam por isolamento real de SO e quotas efetivas; composições inéditas preservam fonte e versões.
- [ ] Provedores exibem apenas capacidades demonstradas; limitações e caminhos legados são claramente informados.
- [ ] Master, LipSync, originais, locks, revisões humanas e históricos foram preservados em testes negativos e positivos.
- [ ] Credenciais, downloads, caminhos, processos, rede, tokens e permissões foram protegidos e auditados.
- [ ] O usuário consegue acompanhar, intervir, aceitar/rejeitar, reabrir e exportar uma revisão editável.
- [ ] O caminho do Clipe com IA e o Editor standalone utilizam a integração correta sem reescrita no fim.
- [ ] Regressões e build real estão documentados, com rollback e promoção controlada separados.
- [ ] Canário integrado real comprovou execução → observação → correção → persistência.
- [ ] Comparação de produção completa e aceite artístico humano foram realizados, ou explicitamente marcados como pendentes, sem alegação de equivalência comprovada.

## 17. Ordem inicial para quem receber este documento

Se o proprietário autorizar a implementação, iniciar por G0 e G1. Apresentar inventário breve e plano de commits, corrigir o transporte MCP e os achados críticos de segurança confirmados no checkout atual. Não aguardar autorização a cada ajuste local já coberto pelo escopo de implementação; parar diante de bloqueios reais, mudança significativa de arquitetura, custo externo, alteração de sistema operacional, dados operacionais ou promoção ao Beta.

Em seguida, construir o menor fluxo agêntico verificável com Claude: contexto → chamada MCP → patch de timeline → prévia real → observação → correção → nova revisão. Expandir curadoria, Flow, código isolado e demais provedores somente sobre essa base comprovada. Evitar desenvolvimento paralelo excessivo e grandes refatorações sem evidência.

O resultado esperado não é um relatório dizendo que a IA editou. É uma timeline que foi efetivamente editada pelo agente, um vídeo que materializa suas decisões, uma trilha de evidências que comprova as ações e um ambiente no qual ele pode continuar trabalhando com segurança.

**REGRA FINAL: O ATLAS É O ESTÚDIO. A IA É O DIRETOR E EDITOR. O USUÁRIO É QUEM DEFINE O OBJETIVO, AS AUTORIZAÇÕES E O ACEITE FINAL.**
