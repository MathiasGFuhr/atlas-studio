# Cobertura do Atlas Neural

Gerado a partir do catálogo. Não edite à mão. Para atualizar, no PowerShell e na raiz do repositório:

```powershell
$env:ATLAS_UPDATE_NEURAL_COVERAGE="1"; npx.cmd vitest run src/main/services/neural/NeuralCapabilityCatalog.test.ts; Remove-Item Env:ATLAS_UPDATE_NEURAL_COVERAGE
```

As ferramentas originais nunca são executadas pelo Neural. “Disponível por ação” indica um equivalente próprio, com revisão e confirmação nativa. O equivalente pode ser mais restrito que a ferramenta original; a coluna de detalhe diz onde.

A coluna de teste é relativa a `src/main/services/neural/`. Os testes usam bancos temporários e provedores simulados; não comprovam execução em provedor real.

| Origem | Disponível por ação | Consulta | Bloqueada |
|---|---|---|---|
| Ferramentas MCP | 11 | 10 | 27 |
| Ações do chat legado | 21 | 11 | 37 |
| Atlas Neural | 47 | 5 | 0 |

## Ferramentas MCP

| Ferramenta | Estado | Atendida por | Detalhe ou motivo | Pré-condições | Custo no Neural | Teste |
|---|---|---|---|---|---|---|
| `get_project` | Consulta | `get_project` | Resumo numérico e booleano do projeto. | Contexto de projeto autorizado | Sem custo externo | `NeuralProjectContextService.test.ts` |
| `list_artists` | Consulta | `studio_status` | O Neural mostra só o cantor do projeto escolhido. A lista original inclui canais sem dono comprovado. | Projeto de propriedade comprovada | Sem custo externo | `families/studio.test.ts` |
| `get_artist_references` | Consulta | `studio_status` | O Neural informa se há perfil de identidade. A ferramenta original devolve nomes e caminhos das fotos. | Projeto de propriedade comprovada | Sem custo externo | `families/studio.test.ts` |
| `get_artist_history` | Consulta | `studio_status` | O Neural informa quantas produções suas existem em outros projetos do cantor. A ferramenta original traz textos desses projetos. | Projeto de propriedade comprovada | Sem custo externo | `families/studio.test.ts` |
| `analyze_music_track` | Bloqueada | — | Além de ler a faixa, analisa o arquivo de áudio local a partir de caminhos legados e aceita faixa de outro projeto como alternativa. | — | — | — |
| `save_research_sources` | Bloqueada | — | Recebe endereços e textos livres de pesquisa. O Neural tem pesquisa na web própria, com consentimento separado. | — | — | — |
| `list_memory_items` | Bloqueada | — | As memórias já têm tela própria no Neural, com conta e consentimento validados. O catálogo não abre uma segunda rota. | — | — | — |
| `record_feedback_memory` | Bloqueada | — | O registro de preferência já tem fluxo próprio no Neural, com origem e consentimento. O catálogo não abre uma segunda rota. | — | — | — |
| `review_memory_item` | Bloqueada | — | Confirmar ou rejeitar uma memória já é feito na biblioteca do Neural, uma a uma. | — | — | — |
| `approve_concept_for_planning` | Disponível por ação | `approve_creative_concept` | Registra a escolha do conceito, sem iniciar IA. | Produção passo a passo, sem conceito aprovado e com estrutura musical confirmada | Sem custo externo | `families/studio.test.ts` |
| `save_text_artifact` | Bloqueada | — | Recebe nome de arquivo e conteúdo livres e grava na pasta do projeto. | — | — | — |
| `save_storyboard_scenes` | Disponível por ação | `update_scene_prompt` | Altera o prompt de uma cena por vez. Substituir o storyboard inteiro não é aceito: a ferramenta recebe um conteúdo livre. | Produção sua, sem geração ou lote em aberto | Sem custo externo | `families/studio.test.ts` |
| `prepare_editor_placeholder_timeline` | Disponível por ação | `assemble_editor_timeline` | Monta a timeline com as mídias já prontas; cenas sem mídia ficam por preencher. | Produção sua, sem pausa, geração ou lote em aberto, com storyboard e pasta vinculada | Sem custo externo | `families/studio.test.ts` |
| `align_lyrics` | Bloqueada | — | Lê transcrições em arquivos da pasta do projeto e grava legendas sem versão anterior para desfazer. | — | — | — |
| `preview_cut_plan` | Bloqueada | — | A prévia pode corrigir a duração da faixa no banco, portanto não é uma consulta isolada. | — | — | — |
| `create_audio_cuts` | Bloqueada | — | Recebe uma lista livre de cortes e grava arquivos WAV; não há seleção de cortes já revisados por ID. | — | — | — |
| `check_creative_originality` | Bloqueada | — | Avalia um conceito enviado como texto livre e compara com outros projetos; não aceita um conceito salvo por ID. | — | — | — |
| `save_creative_concept` | Bloqueada | — | Recebe um conceito completo em JSON livre. Conceitos são criados na tela da produção com a sua assinatura de IA. | — | — | — |
| `save_visual_bible` | Bloqueada | — | Substitui a Bíblia Visual com JSON livre e altera as referências que dependem dela. | — | — | — |
| `lock_reference` | Bloqueada | — | Aprovar uma referência exige ver a imagem. A confirmação nativa do Neural mostra apenas texto. | — | — | — |
| `validate_scene_prompts` | Bloqueada | — | Avalia cenas enviadas como texto livre e carrega perfis de outros cantores; não aceita uma produção por ID. | — | — | — |
| `save_control_artifact` | Bloqueada | — | Recebe um artefato de controle em JSON livre, sem campos que você possa revisar. | — | — | — |
| `get_timeline` | Consulta | `get_timeline` | Resumo compacto da timeline. | Contexto autorizado e Editor único do projeto | Sem custo externo | `NeuralProjectContextService.test.ts` |
| `timeline_apply_patch` | Disponível por ação | Revisão do Editor | Trava, fades, visual, cor, corte na batida, movimento na mesma faixa e trim. No Chat Neural, até 48 em um pacote só, com antes/depois, uma confirmação e um desfazer. Patch livre não é aceito. | Editor único do projeto e confirmação nativa | Sem custo externo | `NeuralActionPlan.test.ts` |
| `timeline_validate` | Consulta | `studio_status` | Resumo de espaços sem mídia e prontidão. Não confere os arquivos no disco, como a ferramenta original. | Projeto de propriedade comprovada | Sem custo externo | `families/studio.test.ts` |
| `init_visual_dependency_graph` | Bloqueada | — | Escolhe fotos do cantor pelos arquivos existentes no disco e recria o grafo de referências. | — | — | — |
| `get_visual_dependency_graph` | Consulta | `get_visual_dependency_graph` | Estado agregado das referências e cenas. | Contexto autorizado e produção única do projeto | Sem custo externo | `NeuralProjectContextService.test.ts` |
| `record_pilot_qc_acceptance` | Bloqueada | — | Registra que uma pessoa aprovou o piloto. A confirmação nativa não mostra o vídeo a ser avaliado. | — | — | — |
| `flow_generate_image` | Disponível por ação | `generate_flow_reference`, `generate_reference_batch`, `generate_scene_frames` | Gera imagens pela fila do Google Flow com custo conhecido. | Produção elegível, cotação e limite de créditos confirmados | Pode consumir créditos ou dinheiro | `NeuralProductionEngine.test.ts`, `families/media.test.ts` |
| `flow_generate_broll` | Disponível por ação | `generate_broll` | Gera B-roll pela fila oficial. | Cenas elegíveis, cotação e limite confirmados | Pode consumir créditos ou dinheiro | `families/media.test.ts` |
| `comfy_generate_lipsync` | Disponível por ação | `generate_lipsync` | Gera LipSync pela fila do ComfyUI. | Cenas elegíveis, GPU disponível e orçamento autorizado | Pode consumir créditos ou dinheiro | `families/media.test.ts` |
| `runpod_start` | Disponível por ação | `rent_lipsync_gpu` | Aluga GPU com preço, tempo e gasto máximos. | Limites definidos por você e confirmação nativa | Pode consumir créditos ou dinheiro | `families/gpuLease.test.ts` |
| `reconcile_external_job` | Disponível por ação | `reconcile_external_job` | Consulta a situação real de uma solicitação incerta. | Solicitação incerta de uma produção sua | Sem custo externo | `families/queue.test.ts` |
| `get_music_intelligence_study` | Bloqueada | — | A leitura cria ou migra tabelas de relatório no banco, portanto não é uma consulta isolada. | — | — | — |
| `validate_music_segments` | Bloqueada | — | Procura a faixa por ID sem exigir que ela seja do projeto e cria tabelas de relatório ao ler. | — | — | — |
| `reanalyze_music_segment` | Bloqueada | — | Recebe só faixa e trecho, sem conta nem projeto, e regrava o estudo sem controle de versão. | — | — | — |
| `get_production_context_manifest` | Bloqueada | — | Reúne letra, prompts e arquivos em um só documento, sem limite de campos para o Neural. | — | — | — |
| `get_editorial_reservations` | Bloqueada | — | Lê reservas em um arquivo JSON da pasta do projeto, sem conta nem versão. | — | — | — |
| `update_editorial_reservation_status` | Bloqueada | — | Grava o arquivo de reservas e a timeline em etapas separadas, sem controle de versão. | — | — | — |
| `get_storyboard_and_assets` | Consulta | `studio_status` | Contagem de cenas, prompts e mídias. A ferramenta original grava vínculos ao montar o dossiê. | Projeto de propriedade comprovada | Sem custo externo | `families/studio.test.ts` |
| `get_full_lyrics_and_captions` | Consulta | `studio_status` | Contagem de legendas; o texto pode ser exportado. A ferramenta original devolve letra completa e caminhos. | Projeto de propriedade comprovada | Sem custo externo | `families/studio.test.ts` |
| `timeline_list_snapshots` | Consulta | `studio_status` | Contagem de versões salvas; as três mais recentes aparecem como opção de retorno. | Projeto de propriedade comprovada | Sem custo externo | `families/studio.test.ts` |
| `timeline_rollback` | Disponível por ação | `rollback_editor_timeline` | Volta para uma versão salva e guarda a atual. | Produção sua, sem pausa, geração ou lote em aberto | Sem custo externo | `families/studio.test.ts` |
| `extract_frames` | Bloqueada | — | Cria arquivos de quadros e aceita caminho de vídeo como entrada. | — | — | — |
| `create_contact_sheet` | Bloqueada | — | Cria uma folha de quadros em arquivo e aceita caminho de vídeo como entrada. | — | — | — |
| `audit_timeline_originality` | Bloqueada | — | Compara com um histórico em arquivo separado por cantor, sem conta do dono, e resolve o Editor por vínculo aproximado. | — | — | — |
| `render_timeline_proxy` | Disponível por ação | `export_local_preview` | Prévia MP4 local pela exportação oficial do Atlas. | Produção sua, sem pausa, geração ou lote em aberto, com Editor e pasta vinculados | Sem custo externo | `families/studio.test.ts` |
| `inspect_render` | Bloqueada | — | Cria quadros em arquivo e aceita caminho de vídeo como entrada. As exportações do Neural já conferem o arquivo final. | — | — | — |

## Ações do chat legado

| Ferramenta | Estado | Atendida por | Detalhe ou motivo | Pré-condições | Custo no Neural | Teste |
|---|---|---|---|---|---|---|
| `list_projects` | Bloqueada | — | Lista projetos sem conferir a conta. No Neural, o seletor já mostra apenas os projetos de propriedade comprovada. | — | — | — |
| `get_project` | Consulta | `studio_status` | Situação do projeto escolhido, em contagens. | Projeto de propriedade comprovada | Sem custo externo | `families/studio.test.ts` |
| `create_project` | Bloqueada | — | Um projeto novo ainda não tem produção nem cantor vinculados à sua conta, então a propriedade não pode ser comprovada. | — | — | — |
| `update_project` | Disponível por ação | `update_project_details` | Nome e descrição. Trocar cantor ou pasta não é aceito. | Projeto de propriedade comprovada | Sem custo externo | `families/studio.test.ts` |
| `open_project` | Bloqueada | — | Só devolve um endereço de tela para o projeto; a confirmação de ações do Neural não controla a navegação do aplicativo. | — | — | — |
| `delete_project` | Bloqueada | — | Exclusão permanente de projeto e registros ligados a ele, sem lixeira nem versão para restaurar. | — | — | — |
| `create_project_folder` | Bloqueada | — | Cria pastas no disco; ações do Neural não escolhem nem criam caminhos. | — | — | — |
| `link_project_folder` | Bloqueada | — | Exige escolher um caminho no computador; ações do Neural não carregam caminhos. | — | — | — |
| `open_project_folder` | Bloqueada | — | Abre o Explorador do Windows pelo sistema, fora do controle de efeito e recibo do Neural. | — | — | — |
| `delete_project_files` | Bloqueada | — | Apaga arquivos do disco sem lixeira nem versão para restaurar. | — | — | — |
| `list_channels` | Bloqueada | — | Lista canais sem conferir a conta. No Neural, só o cantor do projeto escolhido é considerado. | — | — | — |
| `get_channel` | Consulta | `studio_status` | Informa se o cantor do projeto tem perfil e outras produções suas. | Projeto de propriedade comprovada | Sem custo externo | `families/studio.test.ts` |
| `create_channel` | Bloqueada | — | Um canal novo não tem perfil de cantor ligado à sua conta, então a propriedade não pode ser comprovada. | — | — | — |
| `update_channel` | Disponível por ação | `update_channel_details` | Nome e descrição locais. O endereço do YouTube não muda. | Cantor do projeto com propriedade comprovada | Sem custo externo | `families/studio.test.ts` |
| `open_channel` | Bloqueada | — | Só devolve um endereço de tela para o canal; a confirmação de ações do Neural não controla a navegação do aplicativo. | — | — | — |
| `delete_channel` | Bloqueada | — | Exclusão permanente de canal, agenda e prompts ligados a ele, sem lixeira nem versão para restaurar. | — | — | — |
| `list_tasks` | Consulta | `studio_status` | Contagem de tarefas do projeto e do cantor. Tarefas sem vínculo não têm dono registrado e ficam de fora. | Projeto de propriedade comprovada | Sem custo externo | `families/studio.test.ts` |
| `get_task` | Disponível por ação | `update_project_task`, `set_project_task_status` | A tarefa aparece nas opções com os valores atuais. | Tarefa vinculada ao projeto ou ao cantor dele | Sem custo externo | `families/studio.test.ts` |
| `create_task` | Disponível por ação | `create_project_task` | Cria tarefa já vinculada ao projeto. | Projeto de propriedade comprovada | Sem custo externo | `families/studio.test.ts` |
| `update_task` | Disponível por ação | `update_project_task` | Edita título, descrição, prazo e prioridade. | Tarefa vinculada ao projeto ou ao cantor dele | Sem custo externo | `families/studio.test.ts` |
| `complete_task` | Disponível por ação | `set_project_task_status` | Marca como concluída; pode ser reaberta. | Tarefa vinculada ao projeto ou ao cantor dele | Sem custo externo | `families/studio.test.ts` |
| `reopen_task` | Disponível por ação | `set_project_task_status` | Volta a tarefa concluída para pendente. | Tarefa vinculada ao projeto ou ao cantor dele | Sem custo externo | `families/studio.test.ts` |
| `delete_task` | Bloqueada | — | Exclusão permanente de tarefa, sem lixeira nem versão para restaurar. | — | — | — |
| `list_quick_prompts` | Consulta | `studio_status` | Contagem de prompts exclusivos do projeto. Prompts globais não têm dono registrado. | Projeto de propriedade comprovada | Sem custo externo | `families/studio.test.ts` |
| `get_quick_prompt` | Disponível por ação | `update_project_prompt` | O prompt aparece nas opções com o texto atual. | Prompt exclusivo do projeto | Sem custo externo | `families/studio.test.ts` |
| `save_quick_prompt` | Disponível por ação | `save_project_prompt`, `update_project_prompt` | Cria ou edita prompt exclusivo do projeto. | Projeto de propriedade comprovada | Sem custo externo | `families/studio.test.ts` |
| `create_quick_prompt` | Disponível por ação | `save_project_prompt` | Cria prompt exclusivo do projeto. | Projeto de propriedade comprovada | Sem custo externo | `families/studio.test.ts` |
| `update_quick_prompt` | Disponível por ação | `update_project_prompt` | Edita nome e texto do prompt. | Prompt exclusivo do projeto e não compartilhado | Sem custo externo | `families/studio.test.ts` |
| `delete_quick_prompt` | Bloqueada | — | Exclusão permanente de prompt, sem lixeira nem versão para restaurar. | — | — | — |
| `favorite_quick_prompt` | Disponível por ação | `favorite_project_prompt` | Marca ou desmarca como favorito. | Prompt exclusivo do projeto | Sem custo externo | `families/studio.test.ts` |
| `list_team_people` | Bloqueada | — | Consulta pessoas no serviço remoto da equipe; são dados de terceiros, fora do projeto. | — | — | — |
| `list_team_online` | Bloqueada | — | Consulta a presença de outras pessoas no serviço remoto da equipe. | — | — | — |
| `list_team_conversations` | Bloqueada | — | Lê conversas privadas da equipe no serviço remoto, sem vínculo com o projeto. | — | — | — |
| `list_team_messages` | Bloqueada | — | Lê mensagens de outras pessoas no serviço remoto da equipe. | — | — | — |
| `send_team_message` | Bloqueada | — | Envia mensagem em seu nome a outras pessoas e não pode ser desfeito pelo Atlas. | — | — | — |
| `get_studio_overview` | Consulta | `studio_status` | Panorama do projeto escolhido. O resumo original mistura todos os projetos, sem conferir a conta. | Projeto de propriedade comprovada | Sem custo externo | `families/studio.test.ts` |
| `open_screen` | Bloqueada | — | Só devolve um endereço de tela para uma tela do Atlas; a confirmação de ações do Neural não controla a navegação do aplicativo. | — | — | — |
| `list_tracks` | Consulta | `studio_status` | Contagem de faixas e legendas do projeto. | Projeto de propriedade comprovada | Sem custo externo | `families/studio.test.ts` |
| `get_track` | Disponível por ação | `rename_project_track` | A faixa aparece nas opções pelo nome. | Faixa vinculada ao projeto | Sem custo externo | `families/studio.test.ts` |
| `open_track` | Bloqueada | — | Só devolve um endereço de tela para a faixa; a confirmação de ações do Neural não controla a navegação do aplicativo. | — | — | — |
| `rename_track` | Disponível por ação | `rename_project_track` | Muda o nome no Atlas; o arquivo não muda. | Faixa vinculada ao projeto | Sem custo externo | `families/studio.test.ts` |
| `import_track` | Bloqueada | — | Depende de escolher um arquivo no computador; ações do Neural não carregam caminhos. | — | — | — |
| `delete_track` | Bloqueada | — | Exclusão permanente de faixa, cortes e legendas, sem lixeira nem versão para restaurar. | — | — | — |
| `list_shorts` | Consulta | `studio_status` | Contagem de Shorts, cortes e exportações do projeto. | Projeto de propriedade comprovada | Sem custo externo | `families/studio.test.ts` |
| `get_short` | Disponível por ação | `rename_short_project`, `update_short_copy` | O Short e seus primeiros cortes aparecem nas opções. | Short vinculado ao projeto | Sem custo externo | `families/studio.test.ts` |
| `open_short` | Bloqueada | — | Só devolve um endereço de tela para o Short; a confirmação de ações do Neural não controla a navegação do aplicativo. | — | — | — |
| `rename_short` | Disponível por ação | `rename_short_project` | Muda o nome do projeto de Shorts. | Short vinculado ao projeto e fora de análise | Sem custo externo | `families/studio.test.ts` |
| `update_short_clip` | Disponível por ação | `update_short_copy` | Edita título e descrição de um corte. | Short vinculado ao projeto e fora de análise | Sem custo externo | `families/studio.test.ts` |
| `import_short` | Bloqueada | — | Depende de escolher um vídeo no computador; ações do Neural não carregam caminhos. | — | — | — |
| `delete_short` | Bloqueada | — | Exclusão permanente de projeto de Shorts e seus cortes, sem lixeira nem versão para restaurar. | — | — | — |
| `list_videos` | Consulta | `studio_status`, `publication_status` | Contagem da agenda local do projeto. | Projeto de propriedade comprovada | Sem custo externo | `families/studio.test.ts`, `NeuralProductionEngine.test.ts` |
| `get_video` | Consulta | `publication_status` | Agenda local do projeto, sem dados de outros canais. | Projeto de propriedade comprovada | Sem custo externo | `NeuralProductionEngine.test.ts` |
| `open_video` | Bloqueada | — | Só devolve um endereço de tela para a agenda; a confirmação de ações do Neural não controla a navegação do aplicativo. | — | — | — |
| `create_video` | Disponível por ação | `schedule_video`, `schedule_short` | Cria a entrada na agenda local. Não envia ao YouTube. | Cantor comprovado e data válida | Sem custo externo | `NeuralProductionEngine.test.ts` |
| `update_video` | Disponível por ação | `schedule_video`, `schedule_short`, `set_calendar_video_stage` | Título, data e etapa. Marcar como publicado não é aceito sem prova da publicação. | Vídeo da agenda deste projeto | Sem custo externo | `NeuralProductionEngine.test.ts`, `families/studio.test.ts` |
| `delete_video` | Bloqueada | — | Exclusão permanente de entrada da agenda, sem lixeira nem versão para restaurar. | — | — | — |
| `list_lipsync_refs` | Consulta | `studio_status` | Contagem de referências de LipSync do projeto. | Projeto de propriedade comprovada | Sem custo externo | `families/studio.test.ts` |
| `update_lipsync_ref` | Disponível por ação | `update_lipsync_ref_text` | Nome, prompt e letra. Imagem e áudio não mudam. | Referência vinculada ao projeto | Sem custo externo | `families/studio.test.ts` |
| `delete_lipsync_ref` | Bloqueada | — | Exclusão permanente de referência de LipSync, sem lixeira nem versão para restaurar. | — | — | — |
| `list_channel_prompts` | Consulta | `studio_status` | Contagem de prompts do cantor do projeto. | Projeto de propriedade comprovada | Sem custo externo | `families/studio.test.ts` |
| `save_channel_prompt` | Disponível por ação | `create_channel_prompt`, `update_channel_prompt` | Cria ou edita prompt do cantor. | Cantor do projeto com propriedade comprovada | Sem custo externo | `families/studio.test.ts` |
| `delete_channel_prompt` | Bloqueada | — | Exclusão permanente de prompt do cantor, sem lixeira nem versão para restaurar. | — | — | — |
| `list_prompt_tabs` | Bloqueada | — | As abas de prompts são compartilhadas pela instalação e não registram conta nem projeto. | — | — | — |
| `create_prompt_tab` | Bloqueada | — | Cria uma aba para toda a instalação, sem conta nem projeto que comprove o dono. | — | — | — |
| `add_world_clock` | Bloqueada | — | Altera uma preferência da instalação inteira, sem vínculo com projeto ou conta. | — | — | — |
| `remove_world_clock` | Bloqueada | — | Altera uma preferência da instalação inteira, sem vínculo com projeto ou conta. | — | — | — |
| `create_team_group` | Bloqueada | — | Cria grupo remoto e adiciona outras pessoas em seu nome. | — | — | — |
| `get_current_view` | Bloqueada | — | Depende da tela aberta na conversa legada; o Neural recebe o projeto de um seletor validado. | — | — | — |
| `get_current_project` | Bloqueada | — | Deduz o projeto pela tela aberta; o Neural exige projeto escolhido e propriedade comprovada. | — | — | — |

## Ações e consultas do Atlas Neural

| Ferramenta | Estado | Atendida por | Detalhe ou motivo | Pré-condições | Custo no Neural | Teste |
|---|---|---|---|---|---|---|
| `generation_status` | Consulta | `generation_status` | Contagem de jobs e reservas reais vinculados ao projeto; sem geração. | Projeto de propriedade comprovada | Sem custo externo | `NeuralProductionEngine.test.ts` |
| `runpod_status` | Consulta | `runpod_status` | Vínculos locais, jobs, tarifas históricas, incertezas; não é consulta ao provedor. | Projeto de propriedade comprovada | Sem custo externo | `NeuralRunPodTools.test.ts` |
| `runpod_budget_plan` | Consulta | `runpod_budget_plan` | Simulação de compute pela tarifa salva; não aluga GPU nem garante custo. | Projeto de propriedade comprovada | Sem custo externo | `NeuralRunPodTools.test.ts` |
| `publication_status` | Consulta | `publication_status` | Rascunhos, agenda, exportações elegíveis; não publica remotamente. | Projeto de propriedade comprovada | Sem custo externo | `NeuralProductionEngine.test.ts` |
| `studio_status` | Consulta | `studio_status` | Contagens de tarefas, faixas, Shorts, prompts, agenda, storyboard e Editor do projeto; sem IDs nem caminhos. | Projeto de propriedade comprovada | Sem custo externo | `families/studio.test.ts` |
| `generate_flow_reference` | Disponível por ação | `generate_flow_reference` | Somente cenário raiz novo e elegível. Cotação atual de 0 crédito, sem upload ou fallback pago; pode haver cobrança externa inesperada. Confirmação nativa. | Projeto de propriedade comprovada e confirmação nativa | Pode consumir créditos ou dinheiro | `NeuralProductionEngine.test.ts` |
| `save_publication_draft` | Disponível por ação | `save_publication_draft` | Rascunho local de projeto/cantor comprovado, revisão e confirmação. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `NeuralProductionEngine.test.ts` |
| `schedule_video` | Disponível por ação | `schedule_video` | Agenda local do vídeo; não é upload ou publicação externa. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `NeuralProductionEngine.test.ts` |
| `schedule_short` | Disponível por ação | `schedule_short` | Agenda local de Short exportado e aprovado, vínculo verificado. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `NeuralProductionEngine.test.ts` |
| `authorize_production_budget` | Disponível por ação | `authorize_production_budget` | Grava o teto RunPod da produção não autônoma; não contrata GPU nem gera mídia. Somente o dono altera o valor. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/media.test.ts` |
| `generate_reference_batch` | Disponível por ação | `generate_reference_batch` | Lote canônico de referências somente na modalidade gratuita confirmada do Flow; revisão humana das imagens. | Projeto de propriedade comprovada e confirmação nativa | Pode consumir créditos ou dinheiro | `families/media.test.ts` |
| `generate_scene_frames` | Disponível por ação | `generate_scene_frames` | Imagens do storyboard, em lote ou uma cena, somente na modalidade gratuita confirmada do Flow. | Projeto de propriedade comprovada e confirmação nativa | Pode consumir créditos ou dinheiro | `families/media.test.ts` |
| `generate_broll` | Disponível por ação | `generate_broll` | Vídeos B-roll com frame aprovado: gratuitos, ou pagos dentro dos tetos de créditos que só o dono define. Sem upscale pago. | Projeto de propriedade comprovada e confirmação nativa | Pode consumir créditos ou dinheiro | `families/media.test.ts` |
| `generate_lipsync` | Disponível por ação | `generate_lipsync` | LipSync pela fila canônica: ComfyUI próprio ou GPU RunPod temporária dentro do teto aprovado pelo dono. | Projeto de propriedade comprovada e confirmação nativa | Pode consumir créditos ou dinheiro | `families/media.test.ts` |
| `pause_production` | Disponível por ação | `pause_production` | Pausa a produção e suas filas; o que já foi enviado ao provedor pode terminar e ser cobrado. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/queue.test.ts` |
| `resume_production` | Disponível por ação | `resume_production` | Retoma lotes e filas pausados. Exige teto de GPU já autorizado quando há trabalho de GPU, e Flow restrito a modalidades gratuitas. | Projeto de propriedade comprovada e confirmação nativa | Pode consumir créditos ou dinheiro | `families/queue.test.ts` |
| `cancel_pending_jobs` | Disponível por ação | `cancel_pending_jobs` | Cancela o que aguarda nas filas da produção; o que já foi enviado pode terminar e ser cobrado. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/queue.test.ts` |
| `pause_reference_batch` | Disponível por ação | `pause_reference_batch` | Pausa novos envios do lote de referências. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/queue.test.ts` |
| `resume_reference_batch` | Disponível por ação | `resume_reference_batch` | Retoma o lote de referências pausado, somente com Flow restrito a modalidades gratuitas. | Projeto de propriedade comprovada e confirmação nativa | Sem cobrança, com limite de uso | `families/queue.test.ts` |
| `cancel_reference_batch` | Disponível por ação | `cancel_reference_batch` | Cancela o restante do lote de referências; as aprovadas ficam. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/queue.test.ts` |
| `pause_scene_frame_batch` | Disponível por ação | `pause_scene_frame_batch` | Pausa novos envios do lote de frames e B-roll. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/queue.test.ts` |
| `resume_scene_frame_batch` | Disponível por ação | `resume_scene_frame_batch` | Retoma o lote de frames e B-roll pausado, somente com Flow restrito a modalidades gratuitas. | Projeto de propriedade comprovada e confirmação nativa | Sem cobrança, com limite de uso | `families/queue.test.ts` |
| `cancel_scene_frame_batch` | Disponível por ação | `cancel_scene_frame_batch` | Cancela o restante do lote de frames e B-roll; as mídias aprovadas ficam. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/queue.test.ts` |
| `set_comfy_queue_priority` | Disponível por ação | `set_comfy_queue_priority` | Muda somente a ordem de um lote que ainda aguarda na fila do ComfyUI; não inicia GPU. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/queue.test.ts` |
| `cancel_comfy_queue_item` | Disponível por ação | `cancel_comfy_queue_item` | Cancela um lote do ComfyUI que ainda não começou, com produção e dono comprovados. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/queue.test.ts` |
| `reconcile_external_job` | Disponível por ação | `reconcile_external_job` | Registra o desfecho de um envio incerto apenas com mídia, job e custo já comprovados no Atlas; nunca aceita desfecho informado. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/queue.test.ts` |
| `rent_lipsync_gpu` | Disponível por ação | `rent_lipsync_gpu` | Aluga 1 GPU RunPod exclusiva de uma produção, com tarifa consultada antes do envio, teto de compute e parada remota no provedor. Armazenamento, rede e tributos ficam fora do teto. Confirmação nativa. | Projeto de propriedade comprovada e confirmação nativa | Pode consumir créditos ou dinheiro | `families/gpuLease.test.ts` |
| `adjust_gpu_lease` | Disponível por ação | `adjust_gpu_lease` | Encurta ou estende uma GPU alugada pelo Neural, sempre dentro do teto já aprovado. O novo prazo é relido no provedor. | Projeto de propriedade comprovada e confirmação nativa | Pode consumir créditos ou dinheiro | `families/gpuLease.test.ts` |
| `terminate_gpu_lease` | Disponível por ação | `terminate_gpu_lease` | Exclui um Pod temporário comprovadamente exclusivo desta produção e sem job ativo; o encerramento é relido no provedor. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/gpuLease.test.ts` |
| `create_project_task` | Disponível por ação | `create_project_task` | Cria tarefa vinculada ao projeto comprovado. Reversível: pode ser editada ou concluída. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/studio.test.ts` |
| `update_project_task` | Disponível por ação | `update_project_task` | Edita tarefa vinculada ao projeto ou ao cantor dele. Valores anteriores ficam na revisão. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/studio.test.ts` |
| `set_project_task_status` | Disponível por ação | `set_project_task_status` | Conclui ou reabre tarefa vinculada ao projeto ou ao cantor dele. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/studio.test.ts` |
| `save_project_prompt` | Disponível por ação | `save_project_prompt` | Cria prompt exclusivo deste projeto em Meus prompts, sem aba nem publicação. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/studio.test.ts` |
| `update_project_prompt` | Disponível por ação | `update_project_prompt` | Edita prompt exclusivo deste projeto. O texto anterior fica na revisão. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/studio.test.ts` |
| `favorite_project_prompt` | Disponível por ação | `favorite_project_prompt` | Marca ou desmarca como favorito um prompt exclusivo deste projeto. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/studio.test.ts` |
| `create_channel_prompt` | Disponível por ação | `create_channel_prompt` | Cria prompt no cantor comprovado deste projeto. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/studio.test.ts` |
| `update_channel_prompt` | Disponível por ação | `update_channel_prompt` | Edita prompt do cantor comprovado deste projeto. O texto anterior fica na revisão. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/studio.test.ts` |
| `update_project_details` | Disponível por ação | `update_project_details` | Altera nome e descrição do projeto. Não muda cantor, pasta nem arquivos. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/studio.test.ts` |
| `update_channel_details` | Disponível por ação | `update_channel_details` | Altera nome e descrição do canal local do cantor comprovado. Não altera o YouTube. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/studio.test.ts` |
| `rename_project_track` | Disponível por ação | `rename_project_track` | Renomeia no Atlas uma faixa vinculada ao projeto. O arquivo de áudio não muda. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/studio.test.ts` |
| `rename_short_project` | Disponível por ação | `rename_short_project` | Renomeia projeto de Shorts vinculado ao projeto. O vídeo não muda. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/studio.test.ts` |
| `update_short_copy` | Disponível por ação | `update_short_copy` | Edita título e descrição de um corte de Shorts do projeto. Tempos e mídia não mudam. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/studio.test.ts` |
| `set_calendar_video_stage` | Disponível por ação | `set_calendar_video_stage` | Muda a etapa local de um vídeo da agenda do projeto. Não marca como publicado e não envia ao YouTube. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/studio.test.ts` |
| `update_lipsync_ref_text` | Disponível por ação | `update_lipsync_ref_text` | Edita textos de uma referência de LipSync do projeto. Imagem, áudio e projeto não mudam. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/studio.test.ts` |
| `update_scene_prompt` | Disponível por ação | `update_scene_prompt` | Altera um prompt do storyboard com a produção parada. Não gera nem aprova mídia. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/studio.test.ts` |
| `approve_creative_concept` | Disponível por ação | `approve_creative_concept` | Registra a escolha do conceito em produção passo a passo. Não inicia direção de arte, IA ou geração paga. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/studio.test.ts` |
| `export_captions_file` | Disponível por ação | `export_captions_file` | Grava as legendas revisadas na pasta de legendas do projeto. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/studio.test.ts` |
| `assemble_editor_timeline` | Disponível por ação | `assemble_editor_timeline` | Monta a timeline nativa com as mídias já existentes. Guarda versão anterior e preserva edições manuais. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/studio.test.ts` |
| `restore_ai_timeline` | Disponível por ação | `restore_ai_timeline` | Restaura a montagem original da IA. Guarda antes uma versão da timeline atual para desfazer. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/studio.test.ts` |
| `rollback_editor_timeline` | Disponível por ação | `rollback_editor_timeline` | Volta a timeline para uma versão salva, com controle de revisão. A versão atual também é salva. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/studio.test.ts` |
| `export_local_preview` | Disponível por ação | `export_local_preview` | Renderiza prévia MP4 local pela timeline do Editor. Usa CPU/GPU deste computador, sem provedor externo. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/studio.test.ts` |
| `export_final_video` | Disponível por ação | `export_final_video` | Renderiza o MP4 final local com o controle de qualidade do Atlas. Exige timeline completa e aprovada; não publica. | Projeto de propriedade comprovada e confirmação nativa | Sem custo externo | `families/studio.test.ts` |

## Etapas de IA não oferecidas

Consomem a assinatura de IA do dono. O caminho atual não informa a cota antes de começar, não aceita um limite de uso e pode repetir a chamada sozinho em caso de falha. Sem cotação e sem teto, o Neural não oferece a ação; use a tela da produção.

- Gerar conceitos criativos (`generateCreativeConcepts`)
- Gerar mapa de cobertura (`generateCoverageMap`)
- Direção de arte e Bíblia Visual (`runArtDirection`)
- Planejar storyboard (`planStoryboardAutomatically`)
