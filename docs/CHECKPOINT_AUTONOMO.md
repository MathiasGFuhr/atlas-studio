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
| sincronismo | Trocar o quadro provisório pelo take agora segue a posição do clipe: metade dividida ou quadro aparado continua a frase (antes recomeçava); take que não cobre o trecho não é adiantado. |
| âncora | Takes de cantor/coro do Preview guardam onde ficam na música: o chat de IA não os desloca e a timeline avisa “Fora de sincronia” (aviso visual ainda não conferido no app). Montagens entregues antes disso não têm o campo. |

Conferido sem achar falha: corte do áudio por cena do Preview (busca em MP3 VBR/AAC sintéticos com erro máximo de 25 ms), montagem do Preview no Editor (`start` da cena, `inPoint` 0) e mistura de transições na exportação (lidas no código).

## Pendências e próximo passo

- Próximo: validação no Electron (build, inicialização, aviso na timeline, exportação e reabertura com mídia de teste); depois, recuperação de filas e montagem da IA.
- Sem acesso aqui: Windows, Flow, RunPod/ComfyUI, contas de IA e mídia real do usuário.
