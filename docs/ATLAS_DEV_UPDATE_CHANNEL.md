# Atlas Studio Dev — canal de atualização

O canal Dev instalado para Windows é independente do Atlas Studio estável. O workflow
`.github/workflows/release-atlas-dev.yml` valida e empacota cada push à branch
`codex/flow-mcp-persistente` como um pré-lançamento numerado `2.0.42-dev.N`
(ou uma base superior quando o código avançar). Não altera a tag estável.

A primeira migração do launcher é uma instalação manual do novo **Atlas Studio Dev**.
Feche o piloto antigo antes de instalar. Se houver projetos em um perfil personalizado,
faça backup e confirme o caminho antes de abrir a nova instalação. O Dev procura o banco
existente do piloto nos diretórios históricos D:/C: Projetos/AtlasStudio-Piloto/user-data
e depois no perfil Atlas Studio Dev do AppData. Não seleciona o perfil Atlas Studio estável.

A instalação tem identificador próprio, atalho próprio e cache do auto-updater separado.
Os builds seguintes são verificados cerca de 10 segundos após abrir, a cada cinco minutos
durante o uso e no retorno de foco com limitação de frequência. O download começa
automaticamente após validar a versão, o manifesto e o artefato do canal Dev.
A instalação ocorre ao fechar normalmente o aplicativo, sem reinício automático no meio do trabalho.

O CI verifica testes, build, manifesto dev.yml, SHA-512 do instalador, blockmap,
configuração do canal e abertura do executável empacotado com perfil descartável.
Publica apenas quando todos os portões passam; o usuário não deve instalar artefatos
de builds falhos. Não sobrescreve pré-releases já publicadas.
