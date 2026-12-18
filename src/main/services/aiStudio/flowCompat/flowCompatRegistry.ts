/**
 * Atlas Flow Compatibility Engine — registro versionado de regras de compatibilidade e capacidades.
 *
 * Fonte única de verdade (sem dependências de Electron/Node) usada tanto pelo hook ESM que corrige o FlowPilot
 * quanto pelo motor de diagnóstico, pela validação e pela telemetria. Cada revisão é CUMULATIVA: `selector-vN`
 * contém todas as regras introduzidas em revisões anteriores.
 */

export const FLOW_COMPAT_REVISIONS = ['selector-v5', 'selector-v6', 'selector-v7', 'selector-v8', 'selector-v9', 'selector-v10'] as const
export type FlowCompatRevision = (typeof FLOW_COMPAT_REVISIONS)[number]
export const LATEST_FLOW_COMPAT_REVISION: FlowCompatRevision = 'selector-v10'
/** Versão canônica única do hook ESM de compatibilidade/concorrência (compartilhada entre hooks e register). */
export const FLOWPILOT_COMPAT_HOOK_VERSION = '6.18.0'
/** Variável de ambiente que seleciona a revisão ativa no processo do FlowPilot (rollback sem recompilar). */
export const FLOW_COMPAT_REVISION_ENV = 'ATLAS_FLOWPILOT_COMPAT_REVISION'

export type FlowCapabilityId =
  | 'session'
  | 'navigation'
  | 'prompt_entry'
  | 'agent_mode_control'
  | 'generation_submit'
  | 'settings_panel'
  | 'model_selection'
  | 'output_format'
  | 'output_count'
  | 'cost_quote'
  | 'reference_upload'
  | 'ingredient_selection'
  | 'results_download'
  | 'overlay_hygiene'

export interface FlowCompatRuleDefinition {
  ruleId: string
  module:
    | 'selectors.js'
    | 'navigation.js'
    | 'references.js'
    | 'prompt.js'
    | 'overlays.js'
    | 'cleanup.js'
    | 'http.js'
    | 'settings-apply.js'
    | 'models.js'
    | 'real-driver.js'
    | 'queue.js'
    | 'download.js'
  introducedIn: FlowCompatRevision
  capability: FlowCapabilityId
  description: string
  /** Evidência objetiva que justificou a regra (diagnóstico, log ou fixture). */
  evidence: string
}

export const FLOW_COMPAT_RULES: readonly FlowCompatRuleDefinition[] = [
  {
    ruleId: 'selectors.ingredientChipsNoPlusCollision',
    module: 'selectors.js',
    introducedIn: 'selector-v5',
    capability: 'ingredient_selection',
    description: 'Evita que o botão "+" (Add ingredients) seja confundido com os chips de ingredientes anexados.',
    evidence: 'PoC-4A: colisão entre addIngredientsButton e ingredientChips.',
  },
  {
    ruleId: 'references.setFilesTimeout60s',
    module: 'references.js',
    introducedIn: 'selector-v5',
    capability: 'reference_upload',
    description: 'Timeout de 60 s no seletor de arquivos (upload de referências 4K).',
    evidence: 'PoC-4A: timeouts de upload CDP.',
  },
  {
    ruleId: 'references.clearSearchBeforeUploadCount',
    module: 'references.js',
    introducedIn: 'selector-v5',
    capability: 'reference_upload',
    description: 'Limpa a busca do painel antes de contar assets, evitando contagem enganosa.',
    evidence: 'PoC-4A.',
  },
  {
    ruleId: 'references.closePopoverOnAutoAttach',
    module: 'references.js',
    introducedIn: 'selector-v5',
    capability: 'overlay_hygiene',
    description: 'Fecha o popover de seleção quando o asset já foi anexado automaticamente.',
    evidence: 'PoC-4A.',
  },
  {
    ruleId: 'references.closeMultiSelectPopoverFallback',
    module: 'references.js',
    introducedIn: 'selector-v5',
    capability: 'overlay_hygiene',
    description: 'Fecha deterministicamente o popover multi-seleção (div.add-menu-popover-container).',
    evidence: 'PoC-4A.',
  },
  {
    ruleId: 'overlays.dismissResidualPopoversAndDialogs',
    module: 'overlays.js',
    introducedIn: 'selector-v5',
    capability: 'overlay_hygiene',
    description: 'Dispensa popovers e diálogos residuais.',
    evidence: 'PoC-4A.',
  },
  {
    ruleId: 'cleanup.safeResidualJobDraftReset',
    module: 'cleanup.js',
    introducedIn: 'selector-v5',
    capability: 'prompt_entry',
    description: 'Limpa com segurança rascunhos residuais do job no composer.',
    evidence: 'PoC-4A.',
  },
  {
    ruleId: 'http.compatHeader',
    module: 'http.js',
    introducedIn: 'selector-v5',
    capability: 'session',
    description: 'Expõe o cabeçalho x-atlas-flowpilot-compat com a revisão ativa.',
    evidence: 'Telemetria de compatibilidade.',
  },
  {
    ruleId: 'http.healthTelemetryPayload',
    module: 'http.js',
    introducedIn: 'selector-v5',
    capability: 'session',
    description: 'Inclui a telemetria atlasCompat em GET /health.',
    evidence: 'Telemetria de compatibilidade.',
  },
  {
    ruleId: 'selectors.agentToggleFlowAgentLabel',
    module: 'selectors.js',
    introducedIn: 'selector-v6',
    capability: 'agent_mode_control',
    description:
      'O interruptor do modo agente passou a se chamar "Flow Agent" (dentro de flow-agent-mode-switch); o seletor v5 exigia o nome exato "Agent". Reconhece o botão por estrutura (flow-agent-mode-switch) OU por nome semântico /^(flow )?agent$/i.',
    evidence:
      'Diagnóstico de 26/11/2026 (projeto 859f5d9d…): button[aria-label="Flow Agent"][aria-pressed=true] em flow-agent-mode-switch; composer clássico oculto.',
  },
  {
    ruleId: 'settingsApply.ensureClassicComposerFailClosed',
    module: 'settings-apply.js',
    introducedIn: 'selector-v6',
    capability: 'agent_mode_control',
    description:
      'Se o composer de agente está visível e o estado do interruptor não pôde ser lido, interrompe com agent_mode_on em vez de seguir em silêncio (o autoteste v5 reportava agent-mode-off como OK por engano).',
    evidence: 'Autoteste de 26/11/2026: agent-mode-off=ok com o modo agente ligado (falso positivo).',
  },
  {
    ruleId: 'realDriver.stabilizeGridAfterReferenceUpload',
    module: 'real-driver.js',
    introducedIn: 'selector-v6',
    capability: 'results_download',
    description:
      'Aguarda os uploads de ingredientes assentarem no grid principal do projeto antes de snapshotResults, impedindo que waitForResults capture o próprio arquivo enviado (JPEG sem menu 4K) em vez da imagem gerada.',
    evidence:
      'Execução PoC-4B ref-01 v2 (26/11/2026): upload 780900b9… entrou no topo do grid após snapshotResults e antes da mídia gerada 5aeb04ba….',
  },
  {
    ruleId: 'realDriver.projectLanesConcurrency',
    module: 'real-driver.js',
    introducedIn: 'selector-v6',
    capability: 'results_download',
    description:
      'Uma aba por projeto Flow (raia) e trava global só no trecho configurar→anexar→preencher→enviar; até três gerações de imagem entre projetos e download independente por ID. Uma raia quando o hook é incompatível ou a configuração pede 1.',
    evidence:
      'Linha de base 01/12/2026 (docs/PIPELINE_PERFORMANCE_BASELINE_2026-12-01.md): fila interna 62 s > geração 51 s; 1 imagem/80 s para 4 produções; um Veo segurou a aba por 31 min.',
  },
  {
    ruleId: 'queue.laneScheduler',
    module: 'queue.js',
    introducedIn: 'selector-v6',
    capability: 'results_download',
    description:
      'Agendador do FlowPilot inicia jobs de projetos diferentes em paralelo (mesmo projeto em série; sem projeto/novo projeto exclusivos), limitado ao máximo efetivo do driver.',
    evidence: 'Mesma linha de base: 71 FLOW_SESSION_BUSY e 37 min somados de espera na fila interna do FlowPilot.',
  },
  {
    ruleId: 'selectors.modelDropdownNoAspectRatioCollision',
    module: 'selectors.js',
    introducedIn: 'selector-v6',
    capability: 'model_selection',
    description:
      'No modo Imagem, o Google Flow adicionou um dropdown de proporção (flow-aspect-ratio-menu / "Aspect ratio: 16:9") acima do dropdown de modelo ("Select model family"), ambos com arrow_drop_down. Prioriza o seletor semântico do modelo e exclui explicitamente o botão de proporção.',
    evidence:
      'Diagnóstico ao vivo de 03/12/2026: GET /models retornou as 14 proporções ("8:1 Wide banner" .. "1:1 Profile") no lugar de Nano Banana Pro / 2 Lite / 2.1.',
  },
  {
    ruleId: 'settingsApply.aspectRatioMenuDropdown',
    module: 'settings-apply.js',
    introducedIn: 'selector-v6',
    capability: 'output_format',
    description:
      'Seleciona a proporção da imagem pelo novo dropdown flow-aspect-ratio-menu ("16:9 Widescreen", "9:16 Stories", etc.) no modo Imagem quando os chips crop_* clássicos não estão presentes, mantendo compatibilidade total com os chips no modo Vídeo.',
    evidence:
      'Diagnóstico ao vivo de 03/12/2026: no modo Imagem os chips ratioChip (crop_16_9) foram substituídos por flow-aspect-ratio-menu.',
  },
  {
    ruleId: 'models.aspectRatioMenuDiscovery',
    module: 'models.js',
    introducedIn: 'selector-v6',
    capability: 'output_format',
    description:
      'Descobre as proporções disponíveis via flow-aspect-ratio-menu em discoverModels no modo Imagem quando os chips crop_* clássicos estão ausentes.',
    evidence:
      'Diagnóstico ao vivo de 03/12/2026: GET /models retornava ratios: [] no modo Imagem após migração para flow-aspect-ratio-menu.',
  },
  {
    ruleId: 'references.strictIdentityAndPointerAttach',
    module: 'references.js',
    introducedIn: 'selector-v6',
    capability: 'ingredient_selection',
    description:
      'Aguarda estabilização do item no popover/diálogo, usa clique real de ponteiro (sem fallback el.click()), confirma individualmente quantidade + identidade canônica de cada ingrediente com retentativas limitadas, impede duplicatas e aborta fail-closed sem avançar se qualquer anexo falhar.',
    evidence:
      'BUG-FLOW-MULTIREF-ATTACH-01 (07/12/2026, job 20261207-173605913-3d8c): 9 ingredientes enviados, apenas 6 anexados (opções sem asset-item-active ignoraram el.click() e pickFrame fechou o popover sem confirmar attachedConfirmed).',
  },
  {
    ruleId: 'navigation.openHomeProjectsTab',
    module: 'navigation.js',
    introducedIn: 'selector-v7',
    capability: 'navigation',
    description:
      'Na nova home do Google Flow (dez/2026), abre a aba "Projects" quando a página inicial carrega em "Quick Flows", expondo o grid de projetos (flow-projects-grid) e o botão "New project" antes de listar/criar projetos.',
    evidence:
      'Diagnóstico ao vivo de 15/12/2026 em flow.google.com/?hl=en: home abriu em Quick Flows com GET /projects=[] e timeout em "New project"; clicar na aba Projects expõe flow-projects-grid intacto.',
  },
  {
    ruleId: 'overlays.dismissWalkthroughShield',
    module: 'overlays.js',
    introducedIn: 'selector-v7',
    capability: 'overlay_hygiene',
    description:
      'Dispensa automaticamente o tutorial interativo flow-agent-centric-walkthrough (.walkthrough-click-shield) clicando em "Skip" antes de interagir com a página do projeto.',
    evidence:
      'Diagnóstico ao vivo de 15/12/2026: walkthrough 1/5 ("We\'ve made some powerful updates to Google Flow!") interceptou pointer events no projeto até clicar em Skip.',
  },
  {
    ruleId: 'settingsApply.disableNewFlowAgentInSettings',
    module: 'settings-apply.js',
    introducedIn: 'selector-v7',
    capability: 'agent_mode_control',
    description:
      'Quando o novo Flow Agent em tela cheia (flow-creative-agent-prompt-box) oculta o switch clássico, abre Settings do Flow e desliga "Use the new Flow Agent" no perfil do FlowPilot; se permanecer ativo, interrompe fail-closed com agent_mode_on.',
    evidence:
      'Diagnóstico ao vivo de 15/12/2026: toggle "Use the new Flow Agent" em Settings → General substituiu flow-agent-mode-switch no composer do projeto.',
  },
  {
    ruleId: 'references.verifiedBatchUpload',
    module: 'references.js',
    introducedIn: 'selector-v8',
    capability: 'reference_upload',
    description: 'Agrupa arquivos novos consecutivos quando o seletor real aceita múltiplos arquivos; confirma nomes, identidades e ordem antes da geração, com fallback individual quando não suportado.',
    evidence: 'Testes simulados determinísticos de seis referências, seleção simples, reuso, auto-anexo e identidade.',
  },
  {
    ruleId: 'references.reuseConfirmedOptions',
    module: 'references.js',
    introducedIn: 'selector-v9',
    capability: 'ingredient_selection',
    description: 'Reutiliza opção de referência já confirmada pelo ID no mesmo projeto, evita busca redundante e espera por decodificação de miniatura já identificada, preservando confirmação individual e clique real.',
    evidence: 'Revisão de desempenho: busca e estabilização repetidas em cada referência; teste de reuso por identidade e fallback.',
  },
  {
    ruleId: 'prompt.verifiedSingleInput',
    module: 'prompt.js',
    introducedIn: 'selector-v9',
    capability: 'prompt_entry',
    description: 'Insere todo o prompt de uma vez em editor clássico vazio e sem chips, conferindo o texto final; preserva escritor original quando necessário.',
    evidence: 'Teste de preenchimento rápido verificado e fallback para interface ambígua ou conteúdo divergente.',
  },
  {
    ruleId: 'download.verifyFree1080p',
    module: 'download.js',
    introducedIn: 'selector-v10',
    capability: 'results_download',
    description: 'Confere o item de download Full HD sem preço antes do clique automático; não interfere com downloads explícitos.',
    evidence: 'Menu de download Veo: 720p original, 1080p enhanced, 4K com créditos.',
  },
]

export function revisionIndex(revision: string): number {
  return (FLOW_COMPAT_REVISIONS as readonly string[]).indexOf(revision)
}

export function isKnownFlowCompatRevision(revision: string): revision is FlowCompatRevision {
  return revisionIndex(revision) >= 0
}

export function isRuleActiveInRevision(rule: FlowCompatRuleDefinition, revision: FlowCompatRevision): boolean {
  return revisionIndex(rule.introducedIn) <= revisionIndex(revision)
}

export function rulesForRevision(revision: FlowCompatRevision): FlowCompatRuleDefinition[] {
  return FLOW_COMPAT_RULES.filter((r) => isRuleActiveInRevision(r, revision))
}

export function resolveActiveFlowCompatRevision(
  env: Record<string, string | undefined> = typeof process !== 'undefined' ? process.env : {},
): FlowCompatRevision {
  const requested = env[FLOW_COMPAT_REVISION_ENV]?.trim()
  return requested && isKnownFlowCompatRevision(requested) ? requested : LATEST_FLOW_COMPAT_REVISION
}

/** Capacidades exigidas para gerar IMAGENS no Flow (qualquer ausência interrompe a geração). */
export const REQUIRED_CAPABILITIES_FOR_IMAGE_GENERATION: readonly FlowCapabilityId[] = [
  'session',
  'navigation',
  'prompt_entry',
  'agent_mode_control',
  'generation_submit',
  'settings_panel',
  'model_selection',
  'output_count',
  'reference_upload',
  'ingredient_selection',
]

/** Mapeia cada verificação do `/selftest` do FlowPilot às capacidades que ela comprova. */
export const SELFTEST_CHECK_TO_CAPABILITIES: Record<string, FlowCapabilityId[]> = {
  'signed-in': ['session'],
  project: ['navigation'],
  'agent-mode-off': ['agent_mode_control'],
  'selector:promptBox': ['prompt_entry'],
  'selector:submitButton': ['generation_submit'],
  'selector:settingsTrigger': ['settings_panel'],
  'references-entry': ['reference_upload', 'ingredient_selection'],
  'settings-popover': ['settings_panel', 'output_format', 'output_count'],
  'credit-line': ['cost_quote'],
  'model-menu': ['model_selection'],
  'overlays-closed': ['overlay_hygiene'],
}
