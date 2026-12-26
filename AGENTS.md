# Desenvolvimento local do Atlas Studio

Abra `C:\Projetos\AtlasStudio-dev` e use a branch `codex/desenvolvimento-local`. Este repositório independente concentra o desenvolvimento de Claude Code, Codex, Antigravity e editores convencionais. Confira a pasta e a branch com `git rev-parse --show-toplevel` e `git branch --show-current`.

## Antes de editar

> **Regra permanente (índice de contexto):** Antes de implementar, consulte o índice de `docs/CONTEXTO_ATLAS.md` e leia somente as seções relacionadas à tarefa. Confirme os detalhes no código. Ao concluir, revise o diff da tarefa e atualize apenas as seções afetadas por mudanças de arquitetura, caminhos, comandos, integrações ou comportamento. Se a documentação continuar correta, pule a edição. Substitua informações antigas quando elas mudarem.

Leia a seção de consolidação no início de ATLAS-STATUS.md. As seções datadas seguintes descrevem experiências, builds e decisões da época. O documento mestre registra a arquitetura dos especialistas, do broker e do editor. [Estado, decisões e recuperação](ATLAS-STATUS.md) · [Documento mestre](docs/ATLAS_AI_STUDIO_DOCUMENTO_MESTRE.md)

- **Google Flow.** Respeite o modelo e a modalidade escolhidos e os erros efetivamente devolvidos pelo provedor. O saldo global pode incluir uso de outras aplicações. A telemetria distingue crédito confirmado, estimado e variação externa. A configuração padrão mantém uma raia. O plano de orçamento obrigatório por produção foi superado pela simplificação.
- **Autonomia e multiprojeto.** A aprovação do conceito é o ponto de decisão artística no modo autônomo. Preserve a pausa explícita, a reconciliação por evidência, o isolamento dos jobs por produção e a autorização de custo RunPod. A escolha de finalização distingue revisão no editor e exportação automática.
- **LipSync.** O padrão é LTX-2.3 HQ-A (1600 × 896). LTX-2.3 Original (1280 × 704) continua selecionável. Preserve a abertura de produções legadas e suas mídias. LTX-2.5 ficou apenas como referência histórica.
- **Editor.** A migração v71 guarda a montagem original da IA e identifica edições manuais. Preserve o restauro da montagem e a reexportação da timeline editada.
- **Abertura.** “Mergulho” substituiu “A Primeira Nota” em 07/12/2026, a pedido, e leva à mesma Sala de Estreia (fluxo aprovado no commit `a9bebc8`). Preserve o primeiro acesso por usuário, o replay nas configurações e o comportamento com movimento reduzido. [Registro de aprovação](docs/cinematic/STATUS.md)
- **Qualidade visual (Impeccable + Taste Skill).** O estúdio combina duas skills complementares fora do runtime em `.agents/skills/`:
  - **Impeccable** (`.agents/skills/impeccable/`, `v4.13.0`): **consistência, usabilidade, acessibilidade WCAG AA e acabamento** contra [PRODUCT.md](PRODUCT.md), [DESIGN.md](DESIGN.md) e `.impeccable/config.json` (`Archivo` nas telas de trabalho; `Instrument Serif` só na abertura). Use `$impeccable <audit|critique|polish|typeset|harden|distill|adapt>` no Codex (ou `/impeccable`) e `.\.agents\skills\impeccable\scripts\impeccable.cmd detect --changed` antes de fechar mudanças de UI; aprove `.codex/hooks.json` uma vez via `/hooks` se quiser o hook pós-edição local. [Guia Impeccable](docs/IMPECCABLE_GUIDE.md) · [Auditoria inicial](docs/IMPECCABLE_VISUAL_AUDIT_2026-12-02.md)
  - **Taste Skill** (`.agents/skills/design-taste-frontend/`, baseado em `Leonxlnx/taste-skill@2.5.1`, MIT): **originalidade, composição, criatividade, direção artística e impacto visual** para software profissional de produção audiovisual em Electron — **nunca transformar telas em landing pages**. Use `$design-taste-frontend` no Codex (ou `/design-taste-frontend`) em conjunto com o Impeccable nas áreas prioritárias (Dashboard, Hub de projetos, Biblioteca de artistas, Conceitos criativos, Bíblia Visual, Storyboard e Navegação). **A identidade Luz ambiente ([DESIGN.md](DESIGN.md), aprovada em 7 de dezembro de 2026) prevalece sempre sobre recomendações genéricas; ela substitui o Atlas Noir nas telas de trabalho. A abertura “A Primeira Nota” conserva a identidade própria. Ordem dos módulos: [plano mestre](docs/PARTITURA_PLANO_MESTRE.md).** [Guia Taste Skill](docs/TASTE_SKILL_GUIDE.md) · [Avaliação criativa inicial](docs/TASTE_CREATIVE_EVALUATION_2026-12-02.md)

## Mapa do código (Graphify local)

Use primeiro o índice em `graphify-out/atlas/`. Ele roda no computador, sem IA e sem custo, e vale para todos os agentes (Claude Code, Codex, Antigravity). Execute os comandos na raiz do repositório. [Guia do mapa](docs/MAPA_DO_CODIGO.md)

**Antes de investigar um bug, modificar código ou analisar dependências, siga esta ordem:**

1. **Resumo:** leia `graphify-out/atlas/RESUMO.md` (módulos, dependências de mão dupla, componentes críticos). Uma vez por sessão basta.
2. **Revisão:** rode `node scripts/graphify/mapa.mjs estado`. Ele lê o `estado.json`, mostra o commit indexado e compara com o disco. Se houver `ATENÇÃO`, ou se a pasta não existir, rode `node scripts/graphify/mapa.mjs atualizar`.
3. **Módulos e arquivos:** `node scripts/graphify/mapa.mjs modulo ID` lista os arquivos centrais e os vizinhos (sem ID, lista os módulos). Para símbolos: `graphify def Classe.metodo` e `graphify outline ARQUIVO`.
4. **Dependências e canais IPC:** `node scripts/graphify/mapa.mjs impacto ARQUIVO` mostra dependentes, canais IPC, telas alcançadas e risco. Use `--todos` só quando a lista cortada fizer falta. Para uma função: `graphify callers Classe.metodo` · `graphify callees NOME` · `graphify importers ARQUIVO`.
5. **Código-fonte:** leia só os trechos necessários; com `arquivo:linha` em mãos, só aquele trecho. `ComfyLipsyncExecutionService.ts` e `AiStudioProductionOrchestrator.ts` nunca devem ser lidos inteiros.
6. **Testes:** rode os "Testes diretos" indicados pelo `impacto` e escolha entre os indiretos conforme o risco. Depois de editar, rode `node scripts/graphify/mapa.mjs atualizar` e `node scripts/graphify/mapa.mjs impacto --diff`. Isso não substitui a validação completa abaixo quando ela for exigida.

- **Nunca carregue inteiros no contexto** o `graphify-out/graph.json` nem o `graphify-out/atlas/indice.json`. O mesmo vale para `agrupamento.json`, `comunidades.json`, `mapa.html` e os arquivos de `visoes/`. São JSON de uma linha só: `cat`, `Read` ou um `rg` comum devolvem o arquivo todo. Use os comandos acima.
- **Confirme no código-fonte** o que for importante para a decisão. O mapa indica onde olhar; o código continua sendo a fonte da verdade.
- **Limites:** resposta vazia não prova que algo não existe. `graphify tests` deixa passar testes e `callers` pode omitir chamadas dentro de testes, callbacks e canais IPC. Antes de apagar, renomear ou mudar uma assinatura, confirme com busca de texto. Evite `graphify query`: devolve listas longas e vagas.
- `mapa.mjs atualizar` já executa o `graphify update . --no-cluster`; não é preciso rodar os dois. Não instale os hooks do Graphify nem envie o repositório à versão em nuvem sem pedido do usuário.

## Ferramentas de programação (Graphify + Superpowers + ECC)

Servem para programar o Atlas e não entram no aplicativo. Cada uma tem um papel: o **Graphify** (seção acima) mostra onde mexer e o que pode quebrar; o **Superpowers** define o processo (`brainstorming`, `systematic-debugging`, `test-driven-development`, `verification-before-completion`); o **ECC** entra com as revisões especializadas abaixo. No Claude Code, use os itens do ECC quando a situação aparecer, sem esperar o usuário pedir. O usuário autorizou o uso destes agentes.

| Situação | ECC | Tipo |
|---|---|---|
| Mudança em Google Flow, LipSync, RunPod, filas ou gravação no banco; falha sem mensagem | `ecc:silent-failure-hunter` | agente |
| Mudança relevante em `.ts` (serviços, IPC, contratos) | `ecc:typescript-reviewer` | agente |
| Mudança relevante em `.tsx` ou hooks | `ecc:react-reviewer` | agente |
| Login, segredos, atualização automática, preload/IPC, execução de comandos ou gasto de crédito/GPU | `ecc:security-reviewer` | agente |
| Bug corrigido | `ecc:ai-regression-testing` | skill |
| Botão ou fluxo que não termina no estado esperado; refatoração de estado compartilhado | `ecc:click-path-audit` | skill |
| Travamento na timeline, na prévia ou em listas longas | `ecc:react-performance` | skill |
| Novas repetições, tempos limite ou mensagens de erro | `ecc:error-handling` | skill |

- **Proporção:** em ajuste pequeno (texto, estilo, uma linha), dispense os agentes. Nos demais, chame só os que correspondem ao diff e passe a eles os arquivos alterados e o `impacto`. Confirme cada achado no código antes de corrigir.
- **Prioridade em conflito:** pedido do usuário → este arquivo → Superpowers → ECC. Não use os fluxos do ECC que repetem o Superpowers (`tdd-workflow`, `plan`, `verification-loop`) nem o `change-impact`, já coberto pelo `mapa.mjs impacto`.
- **Adaptação ao Atlas:** ignore exemplos de Next.js, servidor web e PostgreSQL; aqui são Electron, React com Vite e SQLite. Mantenha os comandos da seção de validação. Não instale dependências nem rode `npm audit fix` por sugestão dessas ferramentas. Em repetições automáticas, preserve a autorização de custo e nunca reenvie uma geração paga de resultado incerto.
- **Visual:** continuam valendo só Impeccable, Taste Skill e [DESIGN.md](DESIGN.md).
- **Outros agentes:** o ECC está instalado no Claude Code. Onde ele ou o Superpowers não existirem, siga a tabela como lista de revisão, sem instalar nada.

## Validação local no Windows

Em um checkout novo, gere primeiro o bundle do broker com `node scripts/build-ai-studio-mcp.mjs`. Os testes de concorrência executam esse arquivo em processos Node separados. Na raiz canônica, use `npm.cmd run typecheck`, `npm.cmd test -- --maxWorkers=2`, `npm.cmd run build` e `node scripts/check-build-freshness.mjs`. O Vitest cria um SQLite e um workspace temporários por worker. A cópia local das dependências corresponde ao ambiente do checkout unificado. O comando de build gera os bundles em `dist` e `dist-electron`.

Para o smoke do aplicativo, abra um PowerShell separado na raiz canônica e execute o bloco abaixo. O script cria o perfil de login descartável e encerra a instância que iniciou. Confira que `usableMs` é numérico, que a primeira tela permite entrar e que `errors` está vazio. Use uma porta local livre.

```powershell
$env:ATLAS_WORKSPACE_ROOT = Join-Path ([IO.Path]::GetTempPath()) ("atlas-smoke-" + [guid]::NewGuid())
$env:ATLAS_DISABLE_INPROCESS_BROKER = '1'
$env:VITEST = 'true'
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
node scripts/cinematic/preview/boot-check.mjs (Get-Location).Path 19486
```

O perfil de teste inibe a partida automática do FlowPilot e a restauração das filas de produção. As quatro produções pausadas dependem de autorização do usuário para retomar. O launcher histórico `scripts/launch-beta-pilot.*` se destina ao piloto existente. O escopo desta base é desenvolvimento local. Publicação, instalação oficial, novas gerações pagas e o redesign Visual Renaissance ficam fora desta consolidação.

## Procedimento padrão de atualização Dev → Beta Unificado

- **Base canônica única:** novas funcionalidades e correções devem entrar primeiro em `C:\Projetos\AtlasStudio-dev` (`codex/desenvolvimento-local`). O Beta Unificado (`C:\Projetos\AtlasStudio-wt-unified`, branch `integ/beta-unified`) deve ser mantido como uma versão validada e sincronizada dessa base, sem acumular dezenas de commits pendentes.
- **Sincronização local (sem `git push`):** feche o Beta, faça backup consistente do SQLite se houver migração nova, execute em `C:\Projetos\AtlasStudio-wt-unified`: `git fetch "C:\Projetos\AtlasStudio-dev" codex/desenvolvimento-local` seguido de `git merge FETCH_HEAD`. Se ocorrer qualquer hotfix diretamente no Beta, traga-o de volta para `C:\Projetos\AtlasStudio-dev` imediatamente (`git fetch "C:\Projetos\AtlasStudio-wt-unified" integ/beta-unified` + `git merge`) para manter divergência funcional zero.
- **Portão obrigatório antes de abrir o Beta:** `npm.cmd run typecheck` (0 erros) → `node scripts/build-ai-studio-mcp.mjs` → `npm.cmd run build` → `node scripts/check-build-freshness.mjs` (`"fresh": true`) → smoke isolado com `boot-check.mjs`. Antes de reiniciar o FlowPilot para carregar novos hooks, inspecione `http://127.0.0.1:47820/health` e `%LOCALAPPDATA%\FlowPilot\jobs` para não interromper gerações saudáveis ou incertas.
