# Desenvolvimento local do Atlas Studio

Abra `C:\Projetos\AtlasStudio-dev` e use a branch `codex/desenvolvimento-local`. Este repositório independente concentra o desenvolvimento de Claude Code, Codex, Antigravity e editores convencionais. Confira a pasta e a branch com `git rev-parse --show-toplevel` e `git branch --show-current`.

## Antes de editar

Leia a seção de consolidação no início de ATLAS-STATUS.md. As seções datadas seguintes descrevem experiências, builds e decisões da época. O documento mestre registra a arquitetura dos especialistas, do broker e do editor. [Estado, decisões e recuperação](ATLAS-STATUS.md) · [Documento mestre](docs/ATLAS_AI_STUDIO_DOCUMENTO_MESTRE.md)

- **Google Flow.** Respeite o modelo e a modalidade escolhidos e os erros efetivamente devolvidos pelo provedor. O saldo global pode incluir uso de outras aplicações. A telemetria distingue crédito confirmado, estimado e variação externa. A configuração padrão mantém uma raia. O plano de orçamento obrigatório por produção foi superado pela simplificação.
- **Autonomia e multiprojeto.** A aprovação do conceito é o ponto de decisão artística no modo autônomo. Preserve a pausa explícita, a reconciliação por evidência, o isolamento dos jobs por produção e a autorização de custo RunPod. A escolha de finalização distingue revisão no editor e exportação automática.
- **LipSync.** O padrão é LTX-2.3 HQ-A (1600 × 896). LTX-2.3 Original (1280 × 704) continua selecionável. Preserve a abertura de produções legadas e suas mídias. LTX-2.5 ficou apenas como referência histórica.
- **Editor.** A migração v71 guarda a montagem original da IA e identifica edições manuais. Preserve o restauro da montagem e a reexportação da timeline editada.
- **Abertura.** “A Primeira Nota” e a Sala de Estreia têm aprovação em perfil logado no commit `a9bebc8`. Preserve o primeiro acesso por usuário, o replay nas configurações e o comportamento com movimento reduzido. [Registro de aprovação](docs/cinematic/STATUS.md)
- **Qualidade visual (Impeccable).** O **Impeccable** (`v4.13.0`, fora do runtime do app) está configurado no projeto em `.agents/skills/impeccable/` com o contexto do Atlas em [PRODUCT.md](PRODUCT.md), [DESIGN.md](DESIGN.md) e `.impeccable/config.json`. **A identidade visual original do Atlas Studio (“A Primeira Nota” + “Atlas Noir” / Visual Renaissance) prevalece sempre sobre recomendações genéricas da ferramenta** (`Inter` e `Instrument Serif` estão dispensadas de `overused-font`). Use `$impeccable <audit|critique|polish|typeset|harden|distill|adapt>` no Codex (ou `/impeccable` em agentes compatíveis com `.agents/skills/`) e `.\.agents\skills\impeccable\scripts\impeccable.cmd detect --changed` antes de fechar mudanças de UI. Para o hook pós-edição do Codex (`.codex/hooks.json`, local/ignorado pelo Git), aprove uma vez via `/hooks`. [Guia de uso](docs/IMPECCABLE_GUIDE.md) · [Primeira avaliação visual](docs/IMPECCABLE_VISUAL_AUDIT_2026-12-02.md)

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
