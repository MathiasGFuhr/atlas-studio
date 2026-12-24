/** Precise state of the 48 MCP tools and 69 legacy chat actions. Pure data: nothing here grants execution.
 * `by` names typed Neural actions and is validated against NEURAL_ACTION_SPECS by the catalogue. */
export type CoverageRow = {
  /** Typed Neural actions that deliver the equivalent effect. */
  by?: readonly string[]
  /** Direct Neural reads that deliver the equivalent (bounded) information. */
  read?: readonly string[]
  /** Served by the reviewed editor patch, which has its own plan and native confirmation. */
  review?: true
  /** What must be true (action/read) or, when blocked, the exact technical reason. */
  why: string
  pre?: string
}
const PROJECT = 'Projeto de propriedade comprovada'
const IDLE = 'Produção sua, sem pausa, geração ou lote em aberto'
const STATUS = ['studio_status'] as const
const act = (by: string | readonly string[], why: string, pre = PROJECT): CoverageRow => ({ by: typeof by === 'string' ? [by] : by, why, pre })
const read = (why: string, by: readonly string[] = STATUS, pre = PROJECT): CoverageRow => ({ read: by, why, pre })
const no = (why: string): CoverageRow => ({ why })

export const MCP_COVERAGE: Readonly<Record<string, CoverageRow>> = {
  get_project: read('Resumo numérico e booleano do projeto.', ['get_project'], 'Contexto de projeto autorizado'),
  get_timeline: read('Resumo compacto da timeline.', ['get_timeline'], 'Contexto autorizado e Editor único do projeto'),
  get_visual_dependency_graph: read('Estado agregado das referências e cenas.', ['get_visual_dependency_graph'], 'Contexto autorizado e produção única do projeto'),
  list_artists: read('O Neural mostra só o cantor do projeto escolhido. A lista original inclui canais sem dono comprovado.'),
  get_artist_references: read('O Neural informa se há perfil de identidade. A ferramenta original devolve nomes e caminhos das fotos.'),
  get_artist_history: read('O Neural informa quantas produções suas existem em outros projetos do cantor. A ferramenta original traz textos desses projetos.'),
  get_storyboard_and_assets: read('Contagem de cenas, prompts e mídias. A ferramenta original grava vínculos ao montar o dossiê.'),
  get_full_lyrics_and_captions: read('Contagem de legendas; o texto pode ser exportado. A ferramenta original devolve letra completa e caminhos.'),
  timeline_list_snapshots: read('Contagem de versões salvas; as três mais recentes aparecem como opção de retorno.'),
  timeline_validate: read('Resumo de espaços sem mídia e prontidão. Não confere os arquivos no disco, como a ferramenta original.'),
  timeline_apply_patch: { review: true, why: 'Trava, fades, visual, cor, corte na batida, movimento na mesma faixa e trim. No Chat Neural, até 48 em um pacote só, com antes/depois, uma confirmação e um desfazer. Patch livre não é aceito.', pre: 'Editor único do projeto e confirmação nativa' },
  timeline_rollback: act('rollback_editor_timeline', 'Volta para uma versão salva e guarda a atual.', IDLE),
  prepare_editor_placeholder_timeline: act('assemble_editor_timeline', 'Monta a timeline com as mídias já prontas; cenas sem mídia ficam por preencher.', IDLE + ', com storyboard e pasta vinculada'),
  render_timeline_proxy: act('export_local_preview', 'Prévia MP4 local pela exportação oficial do Atlas.', IDLE + ', com Editor e pasta vinculados'),
  approve_concept_for_planning: act('approve_creative_concept', 'Registra a escolha do conceito, sem iniciar IA.', 'Produção passo a passo, sem conceito aprovado e com estrutura musical confirmada'),
  save_storyboard_scenes: act('update_scene_prompt', 'Altera o prompt de uma cena por vez. Substituir o storyboard inteiro não é aceito: a ferramenta recebe um conteúdo livre.', 'Produção sua, sem geração ou lote em aberto'),
  flow_generate_image: act(['generate_flow_reference', 'generate_reference_batch', 'generate_scene_frames'], 'Gera imagens pela fila do Google Flow com custo conhecido.', 'Produção elegível, cotação e limite de créditos confirmados'),
  flow_generate_broll: act('generate_broll', 'Gera B-roll pela fila oficial.', 'Cenas elegíveis, cotação e limite confirmados'),
  comfy_generate_lipsync: act('generate_lipsync', 'Gera LipSync pela fila do ComfyUI.', 'Cenas elegíveis, GPU disponível e orçamento autorizado'),
  runpod_start: act('rent_lipsync_gpu', 'Aluga GPU com preço, tempo e gasto máximos.', 'Limites definidos por você e confirmação nativa'),
  reconcile_external_job: act('reconcile_external_job', 'Consulta a situação real de uma solicitação incerta.', 'Solicitação incerta de uma produção sua'),
  analyze_music_track: no('Além de ler a faixa, analisa o arquivo de áudio local a partir de caminhos legados e aceita faixa de outro projeto como alternativa.'),
  get_music_intelligence_study: no('A leitura cria ou migra tabelas de relatório no banco, portanto não é uma consulta isolada.'),
  validate_music_segments: no('Procura a faixa por ID sem exigir que ela seja do projeto e cria tabelas de relatório ao ler.'),
  reanalyze_music_segment: no('Recebe só faixa e trecho, sem conta nem projeto, e regrava o estudo sem controle de versão.'),
  align_lyrics: no('Lê transcrições em arquivos da pasta do projeto e grava legendas sem versão anterior para desfazer.'),
  preview_cut_plan: no('A prévia pode corrigir a duração da faixa no banco, portanto não é uma consulta isolada.'),
  create_audio_cuts: no('Recebe uma lista livre de cortes e grava arquivos WAV; não há seleção de cortes já revisados por ID.'),
  save_research_sources: no('Recebe endereços e textos livres de pesquisa. O Neural tem pesquisa na web própria, com consentimento separado.'),
  save_text_artifact: no('Recebe nome de arquivo e conteúdo livres e grava na pasta do projeto.'),
  save_control_artifact: no('Recebe um artefato de controle em JSON livre, sem campos que você possa revisar.'),
  save_creative_concept: no('Recebe um conceito completo em JSON livre. Conceitos são criados na tela da produção com a sua assinatura de IA.'),
  save_visual_bible: no('Substitui a Bíblia Visual com JSON livre e altera as referências que dependem dela.'),
  init_visual_dependency_graph: no('Escolhe fotos do cantor pelos arquivos existentes no disco e recria o grafo de referências.'),
  lock_reference: no('Aprovar uma referência exige ver a imagem. A confirmação nativa do Neural mostra apenas texto.'),
  record_pilot_qc_acceptance: no('Registra que uma pessoa aprovou o piloto. A confirmação nativa não mostra o vídeo a ser avaliado.'),
  list_memory_items: no('As memórias já têm tela própria no Neural, com conta e consentimento validados. O catálogo não abre uma segunda rota.'),
  record_feedback_memory: no('O registro de preferência já tem fluxo próprio no Neural, com origem e consentimento. O catálogo não abre uma segunda rota.'),
  review_memory_item: no('Confirmar ou rejeitar uma memória já é feito na biblioteca do Neural, uma a uma.'),
  check_creative_originality: no('Avalia um conceito enviado como texto livre e compara com outros projetos; não aceita um conceito salvo por ID.'),
  validate_scene_prompts: no('Avalia cenas enviadas como texto livre e carrega perfis de outros cantores; não aceita uma produção por ID.'),
  audit_timeline_originality: no('Compara com um histórico em arquivo separado por cantor, sem conta do dono, e resolve o Editor por vínculo aproximado.'),
  get_production_context_manifest: no('Reúne letra, prompts e arquivos em um só documento, sem limite de campos para o Neural.'),
  get_editorial_reservations: no('Lê reservas em um arquivo JSON da pasta do projeto, sem conta nem versão.'),
  update_editorial_reservation_status: no('Grava o arquivo de reservas e a timeline em etapas separadas, sem controle de versão.'),
  extract_frames: no('Cria arquivos de quadros e aceita caminho de vídeo como entrada.'),
  create_contact_sheet: no('Cria uma folha de quadros em arquivo e aceita caminho de vídeo como entrada.'),
  inspect_render: no('Cria quadros em arquivo e aceita caminho de vídeo como entrada. As exportações do Neural já conferem o arquivo final.'),
}

const NAV = (what: string) => no(`Só devolve um endereço de tela para ${what}; a confirmação de ações do Neural não controla a navegação do aplicativo.`)
const GONE = (what: string) => no(`Exclusão permanente de ${what}, sem lixeira nem versão para restaurar.`)
export const LEGACY_COVERAGE: Readonly<Record<string, CoverageRow>> = {
  list_projects: no('Lista projetos sem conferir a conta. No Neural, o seletor já mostra apenas os projetos de propriedade comprovada.'),
  get_project: read('Situação do projeto escolhido, em contagens.'),
  create_project: no('Um projeto novo ainda não tem produção nem cantor vinculados à sua conta, então a propriedade não pode ser comprovada.'),
  update_project: act('update_project_details', 'Nome e descrição. Trocar cantor ou pasta não é aceito.'),
  open_project: NAV('o projeto'),
  delete_project: GONE('projeto e registros ligados a ele'),
  create_project_folder: no('Cria pastas no disco; ações do Neural não escolhem nem criam caminhos.'),
  link_project_folder: no('Exige escolher um caminho no computador; ações do Neural não carregam caminhos.'),
  open_project_folder: no('Abre o Explorador do Windows pelo sistema, fora do controle de efeito e recibo do Neural.'),
  delete_project_files: no('Apaga arquivos do disco sem lixeira nem versão para restaurar.'),
  list_channels: no('Lista canais sem conferir a conta. No Neural, só o cantor do projeto escolhido é considerado.'),
  get_channel: read('Informa se o cantor do projeto tem perfil e outras produções suas.'),
  create_channel: no('Um canal novo não tem perfil de cantor ligado à sua conta, então a propriedade não pode ser comprovada.'),
  update_channel: act('update_channel_details', 'Nome e descrição locais. O endereço do YouTube não muda.', 'Cantor do projeto com propriedade comprovada'),
  open_channel: NAV('o canal'),
  delete_channel: GONE('canal, agenda e prompts ligados a ele'),
  list_tasks: read('Contagem de tarefas do projeto e do cantor. Tarefas sem vínculo não têm dono registrado e ficam de fora.'),
  get_task: act(['update_project_task', 'set_project_task_status'], 'A tarefa aparece nas opções com os valores atuais.', 'Tarefa vinculada ao projeto ou ao cantor dele'),
  create_task: act('create_project_task', 'Cria tarefa já vinculada ao projeto.'),
  update_task: act('update_project_task', 'Edita título, descrição, prazo e prioridade.', 'Tarefa vinculada ao projeto ou ao cantor dele'),
  complete_task: act('set_project_task_status', 'Marca como concluída; pode ser reaberta.', 'Tarefa vinculada ao projeto ou ao cantor dele'),
  reopen_task: act('set_project_task_status', 'Volta a tarefa concluída para pendente.', 'Tarefa vinculada ao projeto ou ao cantor dele'),
  delete_task: GONE('tarefa'),
  list_quick_prompts: read('Contagem de prompts exclusivos do projeto. Prompts globais não têm dono registrado.'),
  get_quick_prompt: act('update_project_prompt', 'O prompt aparece nas opções com o texto atual.', 'Prompt exclusivo do projeto'),
  save_quick_prompt: act(['save_project_prompt', 'update_project_prompt'], 'Cria ou edita prompt exclusivo do projeto.'),
  create_quick_prompt: act('save_project_prompt', 'Cria prompt exclusivo do projeto.'),
  update_quick_prompt: act('update_project_prompt', 'Edita nome e texto do prompt.', 'Prompt exclusivo do projeto e não compartilhado'),
  delete_quick_prompt: GONE('prompt'),
  favorite_quick_prompt: act('favorite_project_prompt', 'Marca ou desmarca como favorito.', 'Prompt exclusivo do projeto'),
  list_team_people: no('Consulta pessoas no serviço remoto da equipe; são dados de terceiros, fora do projeto.'),
  list_team_online: no('Consulta a presença de outras pessoas no serviço remoto da equipe.'),
  list_team_conversations: no('Lê conversas privadas da equipe no serviço remoto, sem vínculo com o projeto.'),
  list_team_messages: no('Lê mensagens de outras pessoas no serviço remoto da equipe.'),
  send_team_message: no('Envia mensagem em seu nome a outras pessoas e não pode ser desfeito pelo Atlas.'),
  create_team_group: no('Cria grupo remoto e adiciona outras pessoas em seu nome.'),
  get_studio_overview: read('Panorama do projeto escolhido. O resumo original mistura todos os projetos, sem conferir a conta.'),
  open_screen: NAV('uma tela do Atlas'),
  list_tracks: read('Contagem de faixas e legendas do projeto.'),
  get_track: act('rename_project_track', 'A faixa aparece nas opções pelo nome.', 'Faixa vinculada ao projeto'),
  open_track: NAV('a faixa'),
  rename_track: act('rename_project_track', 'Muda o nome no Atlas; o arquivo não muda.', 'Faixa vinculada ao projeto'),
  import_track: no('Depende de escolher um arquivo no computador; ações do Neural não carregam caminhos.'),
  delete_track: GONE('faixa, cortes e legendas'),
  list_shorts: read('Contagem de Shorts, cortes e exportações do projeto.'),
  get_short: act(['rename_short_project', 'update_short_copy'], 'O Short e seus primeiros cortes aparecem nas opções.', 'Short vinculado ao projeto'),
  open_short: NAV('o Short'),
  rename_short: act('rename_short_project', 'Muda o nome do projeto de Shorts.', 'Short vinculado ao projeto e fora de análise'),
  update_short_clip: act('update_short_copy', 'Edita título e descrição de um corte.', 'Short vinculado ao projeto e fora de análise'),
  import_short: no('Depende de escolher um vídeo no computador; ações do Neural não carregam caminhos.'),
  delete_short: GONE('projeto de Shorts e seus cortes'),
  list_videos: read('Contagem da agenda local do projeto.', ['studio_status', 'publication_status']),
  get_video: read('Agenda local do projeto, sem dados de outros canais.', ['publication_status']),
  open_video: NAV('a agenda'),
  create_video: act(['schedule_video', 'schedule_short'], 'Cria a entrada na agenda local. Não envia ao YouTube.', 'Cantor comprovado e data válida'),
  update_video: act(['schedule_video', 'schedule_short', 'set_calendar_video_stage'], 'Título, data e etapa. Marcar como publicado não é aceito sem prova da publicação.', 'Vídeo da agenda deste projeto'),
  delete_video: GONE('entrada da agenda'),
  list_lipsync_refs: read('Contagem de referências de LipSync do projeto.'),
  update_lipsync_ref: act('update_lipsync_ref_text', 'Nome, prompt e letra. Imagem e áudio não mudam.', 'Referência vinculada ao projeto'),
  delete_lipsync_ref: GONE('referência de LipSync'),
  list_channel_prompts: read('Contagem de prompts do cantor do projeto.'),
  save_channel_prompt: act(['create_channel_prompt', 'update_channel_prompt'], 'Cria ou edita prompt do cantor.', 'Cantor do projeto com propriedade comprovada'),
  delete_channel_prompt: GONE('prompt do cantor'),
  list_prompt_tabs: no('As abas de prompts são compartilhadas pela instalação e não registram conta nem projeto.'),
  create_prompt_tab: no('Cria uma aba para toda a instalação, sem conta nem projeto que comprove o dono.'),
  add_world_clock: no('Altera uma preferência da instalação inteira, sem vínculo com projeto ou conta.'),
  remove_world_clock: no('Altera uma preferência da instalação inteira, sem vínculo com projeto ou conta.'),
  get_current_view: no('Depende da tela aberta na conversa legada; o Neural recebe o projeto de um seletor validado.'),
  get_current_project: no('Deduz o projeto pela tela aberta; o Neural exige projeto escolhido e propriedade comprovada.'),
}

/** Orchestrator steps outside the two registries that call a language model with the owner's subscription. */
export const AI_STEPS_NOT_EXPOSED: ReadonlyArray<readonly [step: string, method: string]> = [
  ['Gerar conceitos criativos', 'generateCreativeConcepts'],
  ['Gerar mapa de cobertura', 'generateCoverageMap'],
  ['Direção de arte e Bíblia Visual', 'runArtDirection'],
  ['Planejar storyboard', 'planStoryboardAutomatically'],
]
export const AI_STEPS_REASON = 'Consomem a assinatura de IA do dono. O caminho atual não informa a cota antes de começar, não aceita um limite de uso e pode repetir a chamada sozinho em caso de falha. Sem cotação e sem teto, o Neural não oferece a ação; use a tela da produção.'
