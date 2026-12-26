# Checkpoint da varredura autônoma (26/12/2026)

Ambiente: contêiner Linux na nuvem (`/home/user/atlas-studio`), branch `claude/busy-archimedes-tijumx`. Commits locais, sem push nem publicação.

## Linha de base (antes das mudanças)

- `npm run typecheck`: sem erros.
- `vitest` completo: 3.677 verdes, 66 falhas. Com o `ffmpeg-static` trocado pelo FFmpeg do sistema (o do pacote Linux não tem `drawtext`), restam 27, todas de ambiente: Chrome headless e Python de visão ausentes, caminhos `C:\`, hash calculado sobre arquivo com CRLF e árvore de processos do Linux.

## Corrigido e verificado (dados de teste, sem gerações reais)

| Commit | O que mudou |
| --- | --- |
| `5a06bbd` | O Canto/Banda escolhido no editor de música era ignorado pelo Atlas Preview, Flow e Live Director. |
| `9248c72` | Planos do cantor passam a seguir a parte da música, variando entre projetos. |
| `1c019ca` | Conferência de imagens: repetidas (local) e rosto/pose/boca (IA, por botão). |

## Pendências e próximo passo

- Próximo: sincronismo labial na montagem e exportação (cortes, deslocamento, velocidade, transições).
- Sem acesso aqui: Windows, Flow, RunPod/ComfyUI, contas de IA e mídia real do usuário.
