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
| âncora | Takes de cantor/coro do Preview guardam onde ficam na música: o chat de IA não os desloca e a timeline avisa “Fora de sincronia” (aviso conferido no app). Montagens entregues antes disso não têm o campo. |
| banco | Arquivo do banco vazio, cortado ou inválido agora é recusado com instrução de restaurar o backup. Antes, um arquivo vazio abria como banco novo, sem aviso, e o backup rotativo passaria a guardar o vazio. |

Conferido sem achar falha: corte do áudio por cena do Preview (busca em MP3 VBR/AAC sintéticos com erro máximo de 25 ms), montagem do Preview no Editor (`start` da cena, `inPoint` 0) e mistura de transições na exportação (lidas no código).

## Validação pelo aplicativo (dados de teste, Electron real em tela virtual)

- `npm run build` e `check-build-freshness` (`fresh: true`); o app inicia sem erros no console.
- Projeto no Editor com mídia sintética em caminho com espaços e acentos: importação, montagem com dissolve, buraco e take deslocado, reabertura do app, exportação 720p e conferência de 6 quadros e do áudio do MP4. Tudo conforme a timeline.
- Login: o cadastro exige o Supabase (bloqueado na rede); a sessão foi simulada só no roteiro de teste, no processo principal.
- O `boot-check.mjs` oficial procura `electron.exe` e não roda no Linux.

## Pendências e próximo passo

- Próximo: recuperação de filas e tarefas presas após erro, cancelamento e reinício; depois, montagem da IA e conferência de imagens na interface.
- Sem acesso aqui: Windows, Flow, RunPod/ComfyUI, contas de IA e mídia real do usuário.
