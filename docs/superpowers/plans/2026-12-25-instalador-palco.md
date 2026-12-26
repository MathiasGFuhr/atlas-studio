# Instalador "Palco" Implementation Plan

**Goal:** instalação e atualização cinematográficas por cima do instalador NSIS atual.
**Architecture:** `preInit` do NSIS abre `AtlasPalco.exe`; o palco roda o mesmo instalador com `/S --palco=<pasta>`, mede `WriteTransferCount` e abre o Atlas no fim.
**Tech Stack:** NSIS (electron-builder), C# 5 / .NET 4.x, OpenGL 3.3, winmm, numpy (só para gerar a trilha).
**Spec:** docs/superpowers/specs/2026-12-25-instalador-palco-design.md

## Contrato
- Palco: `--instalador --versao --pasta --subpasta --exe --anterior --ipc [--atualizar]`.
- Saída: `0` concluído, `2` cancelado, outro valor = usar o assistente clássico.
- Arquivos em `--ipc`: `filho` (PID do instalador silencioso), `fechando`, `pronto`.

## Review Focus
- Palco morre no meio da cópia: o instalador externo espera o silencioso acabar e abre o Atlas ou cai no assistente.
- Sem OpenGL 3.3 ou sem áudio: assistente clássico / segue mudo.
- Pasta escolhida sem subpasta do Atlas: acrescentar, porque a desinstalação apaga a pasta inteira.
- Disco cheio: avisar antes de começar.
- Caixa de mensagem do instalador silencioso atrás da tela cheia: recuar o palco.

## Tarefas
- [x] 1. Marca, fontes estáticas e trilha em camadas (`scripts/installer/palco/recursos`)
- [x] 2. Compilador `scripts/installer/build-palco.cjs` + teste das novidades e da compilação
- [x] 3. Palco: OpenGL, cenas, textos, som, controle do instalador
- [x] 4. NSIS: `preInit`, sinais e retorno ao assistente; `afterPack`
- [x] 5. Instalador de teste com outro `appId` e outro nome; instalação, atualização, falhas
- [x] 6. `docs/CONTEXTO_ATLAS.md` e revisão do diff
