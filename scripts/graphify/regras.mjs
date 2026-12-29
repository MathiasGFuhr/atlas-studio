// Regras locais e determinísticas que dão nome aos módulos do Atlas a partir do caminho do arquivo.
// Para criar ou renomear um módulo, edite MODULOS e REGRAS. A primeira regra que casar vence.

export const MODULOS = {
  editor: 'Editor e timeline',
  'ai-studio': 'Clipe com IA (AI Studio)',
  flow: 'Google Flow',
  lipsync: 'LipSync e ComfyUI',
  runpod: 'GPU RunPod',
  neural: 'Atlas Neural',
  'live-director': 'Live Director',
  'atlas-preview': 'Atlas Preview',
  'motor-criativo': 'Motor criativo',
  'creative-runtime': 'Runtime criativo',
  shorts: 'Shorts e cortes',
  musica: 'Música e áudio',
  voz: 'Voz',
  agentes: 'Agentes de IA',
  'modelos-gratuitos': 'Modelos gratuitos',
  chat: 'Chat com IA',
  equipe: 'Chat da equipe',
  producao: 'Projetos e publicação',
  canais: 'Canais, agenda e tarefas',
  prompts: 'Biblioteca de prompts',
  inicio: 'Início',
  financeiro: 'Financeiro',
  custo: 'Política de custo',
  dados: 'Banco de dados',
  midia: 'Mídia e arquivos',
  conta: 'Conta, segurança e atualização',
  configuracoes: 'Configurações e ambiente',
  abertura: 'Abertura cinematográfica',
  'interface-base': 'Interface base',
  plataforma: 'Plataforma Electron e contratos gerais',
  ferramentas: 'Scripts e build',
  documentacao: 'Documentação',
  'sem-regra': 'Sem regra (classificar)',
}

export const CAMADAS = {
  interface: 'Interface',
  ponte: 'Ponte IPC',
  principal: 'Processo principal',
  compartilhado: 'Contratos compartilhados',
  apoio: 'Extensão, recursos e scripts',
}

export const CATEGORIAS = {
  producao: 'Produção',
  teste: 'Teste',
  documentacao: 'Documentação',
  ferramenta: 'Ferramenta e configuração',
  externo: 'Dependência externa',
}

/** Módulos em que um erro gasta dinheiro, perde dados ou fecha acesso. */
export const AREAS_SENSIVEIS = {
  flow: 'consome créditos do Google Flow',
  runpod: 'aluga GPU paga',
  custo: 'autoriza gasto',
  dados: 'grava o banco do usuário',
  conta: 'controla acesso e atualização',
  plataforma: 'todas as telas dependem da ponte e da inicialização',
}

// As regras por nome vêm antes das regras por pasta: aiStudio/ guarda GPU, LipSync e Flow juntos.
const REGRAS = [
  [/\.md$/, 'documentacao'],
  [/^docs\//, 'documentacao'],
  [/^(scripts|build)\//, 'ferramentas'],
  [/^mocks\//, 'interface-base'],
  [/^extensions\//, 'flow'],
  [/^resources\/(creative-runtime)\//, 'creative-runtime'],
  [/^resources\//, 'lipsync'],
  [/^src\/main\/db\/|repositories\/(settings|generationRun)/i, 'dados'],
  [/costPolicy|costReservation/i, 'custo'],
  [/^src\/main\/(boot|index|e2eMain|buildIdentity|paths|splash)|^src\/preload\/|ipc\/(handlers|ipcRegistration)|^src\/shared\/types\.|processSupervisor|services\/(process|logging|diagnostics)\/|InternalProcessMonitor|^src\/test\//, 'plataforma'],
  [/services\/neural\/|shared\/neural\/|components\/neural\/|neuralHandlers|AtlasNeuralPage/, 'neural'],
  [/liveDirector/i, 'live-director'],
  [/atlasPreview/i, 'atlas-preview'],
  [/services\/editor\/|shared\/editor\/|components\/editor\/|lib\/editor\/|editorHandlers|editorRepository|EditorPage|EditorProjectsPage|useEditor|editorShortsRuntime|editorExportStorage/, 'editor'],
  [/creativeEngine\//, 'motor-criativo'],
  [/creativeRuntime|CreativeToolkitCard|StockMediaSettings/, 'creative-runtime'],
  [/runpod|gpuRecovery|GpuRecovery|gpuTelemetry|Ltx23PodProvisioning|ltx25GpuQuote/i, 'runpod'],
  [/comfy|lipsync|ltx/i, 'lipsync'],
  [/flowPilot|\/Flow[A-Z]|\/flow[A-Z]|services\/flow\/|components\/flow\/|flowCompat|ManualFlow|manualFlow|remoteFlow|background4k/, 'flow'],
  [/shorts|makeShort|shortCaptions|shortFileName/i, 'shorts'],
  [/aiStudio|aiClip|artistIdentity|ArtistIdentity|AiClip|AiStudio/, 'ai-studio'],
  [/voice/i, 'voz'],
  [/quickPrompt|SavedPromptPicker|ImagePromptsForm|PromptsPage|promptEvents|promptRepository|libraryPromptLookup|scenePromptImport|supabaseSharedPrompt|HomePromptsCard/i, 'prompts'],
  [/teamChat|teamMessage|components\/team\//i, 'equipe'],
  [/finance/i, 'financeiro'],
  [/titleAnalysis|TitleScore|QualityScore|releasePackage|releaseStrategy|thumbnail(Engine|Type)|services\/production\/|components\/production\/|productionCenter|projectCatalog|ProjectCatalog|musicVideoProject|MusicPublication|MusicCovers|musicCover|ProjectsPage|ProjectDetail|ProjectEditor|ProjectFolder|projectRepository|ActiveProject|activeProject|services\/videos\/|projectEvents|videoEvents|GenerationProgress/, 'producao'],
  [/aiModels\/|aiModelsHandlers|aiModelUsage|components\/settings\/[Ff]reeModels|scripts\/(ai-models\/|prepare-ai-models)/, 'modelos-gratuitos'],
  [/services\/chat\/|shared\/chat\/|components\/chat\/|ChatPage|chatEvents|chatRepository|services\/actions\/|shared\/assistant/, 'chat'],
  [/services\/(agents|claude|codex|antigravity)\/|shared\/(agents|antigravity)\/|AntigravityLink|CodexLink|CodexOnboarding|useAgentModels|useAntigravity|useCodex|atlasAiStatus|AtlasAiStatus|AgentIntegration|ClaudeSettings|extractJson|adjustInstructions/, 'agentes'],
  [/services\/(audio|musicIntelligence)\/|shared\/(audio|musicIntelligence)\/|components\/music\/|music|Music|songLyrics|SongLyrics|decodeWav|Waveform|instrumentalChoices/, 'musica'],
  [/channel|Channel|tasks?\.|task[A-Z]|Task|idea|Idea|createMenu|CreateActions|NewMenuButton|notifications|NotificationBell/, 'canais'],
  [/components\/home\/|home[A-Z]|HomePage|worldClocks/, 'inicio'],
  [/services\/(media|storage)\/|mediaRange|fabClearance/, 'midia'],
  [/services\/(account|security|supabase|updates)\/|shared\/(account|updates|devUpdate)|AccountMenu|LoginPage|UpdatesSettings|SidebarUpdate|useAppUpdate|useOwnerStation|securityAndFoundation/, 'conta'],
  [/services\/(runtime|workspace)\/|components\/settings\/|SettingsPage|settings[A-Z]|localEnvironment|runtimeEnvironment|orkspaceCapabilities|lib\/environments/, 'configuracoes'],
  [/cinematic|Welcome|welcome|firstExperience/, 'abertura'],
  [/^src\/renderer\/|^src\/shared\/(userFacingError|layoutScale)|^index\.html/, 'interface-base'],
  [/^[^/]+\.(json|js|ts|mjs)$/, 'ferramentas'],
]

const semSufixoDeTeste = (p) => p.replace(/\.(integration|acceptance|policy)?\.?test(-support)?(?=\.[cm]?[jt]sx?$)/, '')

export function regraDeModulo(caminho) {
  const p = semSufixoDeTeste(caminho)
  return REGRAS.find(([re]) => re.test(p))?.[1] ?? null
}
export const moduloDe = (caminho) => regraDeModulo(caminho) ?? 'sem-regra'
export const nomeDeModulo = (id) => MODULOS[id] ?? id

export function categoriaDe(caminho) {
  if (/\.test(-support)?\.[cm]?[jt]sx?$|^src\/test\/|TestDb\.ts$|TestFixture\.ts$|\/__(tests|fixtures)__\//.test(caminho)) return 'teste'
  if (/\.md$|^docs\//.test(caminho)) return 'documentacao'
  if (/^(src|extensions|resources)\//.test(caminho) && !/tsconfig[^/]*\.json$/.test(caminho)) return 'producao'
  return 'ferramenta'
}

export function camadaDe(caminho) {
  if (/^src\/renderer\//.test(caminho)) return 'interface'
  if (/^src\/(preload|main\/ipc)\//.test(caminho)) return 'ponte'
  if (/^src\/main\//.test(caminho)) return 'principal'
  if (/^src\/shared\//.test(caminho)) return 'compartilhado'
  return 'apoio'
}

/** Pelo nome do arquivo: testes escritos para impedir a volta de uma falha. */
export const testeDeRegressao = (caminho) =>
  /regress|recovery|resilien|hardening|guard|integrity|circuitBreaker|antiLoop|isolation|liveness|stability|stress|soak|revocation|definitive|protection|deadline|busyReuse/i.test(caminho.split('/').pop())
