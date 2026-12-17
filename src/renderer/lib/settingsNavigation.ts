import type { AppSettings } from '@shared/types'

export const SETTINGS_TABS = [
  { id: 'geral', label: 'Geral', title: 'Conta e preferências', description: 'Seu perfil e os tutoriais do Atlas.' },
  { id: 'producao', label: 'Projetos e pastas', title: 'Projetos e armazenamento', description: 'Organize suas pastas e escolha o idioma padrão das produções.' },
  { id: 'ia', label: 'Assistentes de IA', title: 'Assistentes de IA', description: 'Conecte suas contas e defina os modelos de cada assistente.' },
  { id: 'editor', label: 'Editor e direção', title: 'Editor e direção', description: 'Preferências de edição e recursos criativos locais.' },
  { id: 'flow', label: 'Atlas Flow', title: 'Atlas Flow', description: 'Conexão para geração e modelos de imagens.' },
  { id: 'lipsync', label: 'Lipsync e GPU', title: 'Lipsync e GPU', description: 'Configuração de processamento e infraestrutura na nuvem.' },
  { id: 'bancos-de-midia', label: 'Bancos de mídia', title: 'Bibliotecas de mídia', description: 'Gerencie fontes externas e seu acervo pessoal.' },
  { id: 'atualizacoes', label: 'Atualizações', title: 'Versão e atualizações', description: 'Consulte a versão instalada e gerencie as atualizações do Atlas.' },
  { id: 'diagnostico', label: 'Diagnóstico', title: 'Diagnóstico do sistema', description: 'Acompanhe os processos internos e as opções de suporte técnico.' },
] as const

export type SettingsTabId = typeof SETTINGS_TABS[number]['id']

const LEGACY_SECTIONS: Record<string, SettingsTabId> = {
  integracoes: 'ia',
  sistema: 'atualizacoes',
  avancado: 'lipsync',
  comfy: 'lipsync',
  'creative-toolkit': 'editor',
}

function resolveSection(value?: string | null): SettingsTabId | undefined {
  if (!value) return undefined
  const id = value.replace(/^#/, '')
  if (SETTINGS_TABS.some((tab) => tab.id === id)) return id as SettingsTabId
  return Object.hasOwn(LEGACY_SECTIONS, id) ? LEGACY_SECTIONS[id] : undefined
}

/** Compatível com os atalhos de IA, atualizações, diagnóstico legado e #comfy. */
export function resolveSettingsTab(section?: string | null, hash?: string): SettingsTabId {
  return resolveSection(section) ?? resolveSection(hash) ?? 'geral'
}

/** Navegação circular para abas, inclusive Home/End e orientações horizontal/vertical. */
export function nextSettingsTabIndex(index: number, count: number, key: string): number | null {
  if (!count) return null
  switch (key) {
    case 'Home': return 0
    case 'End': return count - 1
    case 'ArrowLeft':
    case 'ArrowUp': return (index + count - 1) % count
    case 'ArrowRight':
    case 'ArrowDown': return (index + 1) % count
    default: return null
  }
}

export function settingsDraftPatch(baseline: AppSettings | null, draft: AppSettings): Partial<AppSettings> {
  const patch: Partial<AppSettings> = {}
  for (const key of Object.keys(draft) as (keyof AppSettings)[]) {
    if (key === 'notificationReadKeys') continue
    if (!baseline || JSON.stringify(draft[key]) !== JSON.stringify(baseline[key])) {
      ;(patch as Record<string, unknown>)[key] = draft[key]
    }
  }
  return patch
}

/** Um salvamento imediato em outra aba não descarta as edições pendentes de outras preferências. */
export function mergeSavedSettingsDraft(
  baseline: AppSettings | null,
  draft: AppSettings | null,
  saved: AppSettings,
  committedKeys: readonly (keyof AppSettings)[],
): AppSettings {
  if (!baseline || !draft) return { ...saved }
  const patch = settingsDraftPatch(baseline, draft)
  for (const key of committedKeys) delete patch[key]
  return { ...saved, ...patch }
}
