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
| 3 takes | Live Director: blocos de canto a partir de 15 s oferecem Sustentado, Aproximação ou Presença no palco sobre a mesma imagem (só muda o prompt; nada é gerado). Testado em unidade; **botões não conferidos na tela** e nenhum vídeo real gerado com elas. |
| exportação | A janela de exportação avisa trechos sem imagem (tela preta) e canto fora de sincronia, sem bloquear. Conferido no app. |
| fechar | Fechar o app logo após editar (menos de 0,8 s) perdia a última edição da timeline. Reproduzido no app, corrigido e reconferido (excluir clipe → fechar → reabrir). |
| montagem IA | Montagem local: fade final no plano que encerra o vídeo; corte de aproximação na marcação musical, variando quando não há. Roteiro da IA conectada ganhou o critério editorial (corte por frase, sem quantidades). Só testes com dados sintéticos. |
| fechar | Campos que salvam ao perder o foco (ex.: textos do Live Director) perdiam o que foi digitado ao fechar o app. O foco agora sai antes. Mecanismo reproduzido e reconferido no app com um campo de teste; a tela do Live Director não foi exercitada. |

Conferido sem achar falha: corte do áudio por cena do Preview (busca em MP3 VBR/AAC sintéticos com erro máximo de 25 ms), montagem do Preview no Editor (`start` da cena, `inPoint` 0) e mistura de transições na exportação (lidas no código).

## Validação pelo aplicativo (dados de teste, Electron real em tela virtual)

- `npm run build` e `check-build-freshness` (`fresh: true`); o app inicia sem erros no console.
- Projeto no Editor com mídia sintética em caminho com espaços e acentos: importação, montagem com dissolve, buraco e take deslocado, reabertura do app, exportação 720p e conferência de 6 quadros e do áudio do MP4. Tudo conforme a timeline.
- Login: o cadastro exige o Supabase (bloqueado na rede); a sessão foi simulada só no roteiro de teste, no processo principal.
- O `boot-check.mjs` oficial procura `electron.exe` e não roda no Linux.

Suíte completa após a proteção do banco: 3.758 verdes, 27 falhas (mesma quantidade e módulos de ambiente da linha de base).

## Pendências e próximo passo

- Atlas Preview e Live Director na tela: restritos à estação autorizada (a checagem não foi contornada). O painel “Conferir as imagens” foi visto isolado, com os estilos do app e dados de teste; os botões de take do Live Director não foram vistos.


- Próximo: avaliar a montagem com IA real e música real.
- Três opções geradas e comparadas lado a lado (custo de GPU) não foram implementadas: a escolha é feita antes de gerar.
- Sem acesso aqui: Windows, Flow, RunPod/ComfyUI, contas de IA e mídia real do usuário.


## Rodada 2 · três takes no Live Director

Corrigido:
- Regerar uma cena criava `N 1.mp4`, mas a montagem usava o `N.mp4` antigo e o take novo se empilhava na timeline.
- Downloads simultâneos da mesma cena podiam gravar no mesmo arquivo.

Feito: painel “Takes por cena” (etapa Vídeos e LipSync) com comparação lado a lado, “Gerar 3 takes” (3 gerações, com confirmação), escolha salva no plano e aplicada na timeline.

**Takes realmente gerados por modelo: nenhum.** Vistos lado a lado: três vídeos sintéticos, no painel renderizado isolado, fora do app.

Caso de teste pendente (Windows + RunPod, estação autorizada):
1. Abra um show com uma cena cantada de 20 a 25 s e imagem aprovada. Prepare a Camada A e gere só o lote normal.
2. Em “Takes por cena”, clique “Gerar 3 takes” nessa cena. Esperado: 3 jobs; arquivos `lipsync/N 1.mp4`, `N 2.mp4`, `N 3.mp4`; `N.mp4` intacto.
3. “Assistir juntos”. Confira mesma imagem inicial, boca visível e três movimentos diferentes.
4. Clique “Usar este” no 2º take, abra o Editor: o clipe da cena usa esse arquivo, no mesmo instante, sem segundo clipe empilhado.
5. Monte a timeline de novo e reabra o app: a escolha permanece. Exporte e confira o lip sync do trecho.

Risco conhecido, não alterado: ao preparar outra fila, o lote normal reaproveita `N.mp4` existente pelo número, mesmo com prompt ou imagem novos (evita pagar duas vezes, mas pode trazer vídeo antigo).

## Rodada 2 · dois clipes até o MP4 (dados sintéticos)

Balada (preset cinematográfico) e festa (preset dinâmico), 24 s cada, canto e instrumental alternados, montagem local (sem IA conectada), exportados a 720p pelo app. “Boca” = clarão no instante de cada bipe do áudio mestre.

Achados e correções:
- Todo trecho que começava entre dois quadros (ex.: após um corte de aproximação) saía 33 ms adiantado. Corrigido: desvio 0 ms nos 15 bipes (antes, 5 estavam em -33 ms).
- “festa” recebia vinhetas de culto (o padrão de “fé” casava com qualquer “fe”). Corrigido.
- O diretor nunca recebia o nome do cantor do canal e escrevia “Atlas Studio” no vídeo. Corrigido.

Não corrigido:
- A vinheta de encerramento traz o texto fixo “GRATIDÃO” nos dois clipes.
- No lower third, nome do artista e título da música quase se tocam.

Direção e ritmo: cada preset usou grade e transições próprias. Os cortes de aproximação caíram em pontos diferentes. Julgamento artístico com imagem e música reais não foi feito.

## Falhas da suíte: base x HEAD

Base f570ff3 e HEAD, mesma máquina, mesmas dependências, `--maxWorkers=2`, comparação por arquivo, nome e primeira linha do erro: as mesmas 27 nos dois, nenhuma nova e nenhuma a menos. Só duas mensagens diferem, pelo caminho da pasta.

## Rodada 2 · varredura de perda de dados e exportação

- Corrigido: a ação de chat “apagar arquivos do projeto” apagava a pasta inteira de forma irreversível, mesmo sendo Downloads/Documentos ou compartilhada. Agora vai para a Lixeira e recusa esses casos.
- Conferido sem falha: FFmpeg encerrado ao fechar o app; exportação grava em arquivo parcial; limite de tempo de no mínimo 15 min; banco e planos do Preview/Live Director gravados por troca atômica; backup automático compactado e verificado.
- Importação no app: vídeo vazio, vídeo cortado sem índice e texto renomeado como .mp3 são recusados com mensagem; nome com emoji e apóstrofo importa e exporta.
- **Pendente:** vídeo fragmentado truncado é aceito com a duração do cabeçalho e o trecho que falta sai preto, sem aviso. Reproduzir: `ffmpeg -f lavfi -i testsrc2=s=640x360:d=3 -pix_fmt yuv420p -movflags frag_keyframe+empty_moov inteiro.mp4`, corte o arquivo pela metade, importe, coloque na timeline e exporte. Falta: medir a duração real dos pacotes na importação e avisar (sem recusar).

## Validações que este ambiente não permite

- **Windows:** abrir o show em pasta com acento e espaço, exportar, fechar no meio da exportação e conferir que não sobra `ffmpeg.exe` nem MP4 incompleto. Apagar arquivos de um projeto pelo chat e conferir a Lixeira.
- **Flow:** em uma montagem do Preview, gerar imagens das cenas e rodar “Procurar repetidas” e “Revisar rosto e pose com IA”; conferir se os apontamentos batem com as imagens.
- **IA conectada:** no mesmo projeto, rodar “Editar com IA” com Claude ou Codex nos presets cinematográfico e dinâmico; conferir cortes por frase, canto sem dissolve longo e desvio de boca no MP4.
