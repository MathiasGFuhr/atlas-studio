import { describe, expect, it } from 'vitest'
import type { AppSettings } from '@shared/types'
import { SETTINGS_TABS, mergeSavedSettingsDraft, nextSettingsTabIndex, resolveSettingsTab, settingsDraftPatch } from './settingsNavigation'

describe('navegação de Configurações', () => {
  it('resolve cada aba e preserva links legados do Atlas', () => {
    for (const { id } of SETTINGS_TABS) expect(resolveSettingsTab(id)).toBe(id)
    expect(resolveSettingsTab('integracoes')).toBe('ia')
    expect(resolveSettingsTab('sistema')).toBe('atualizacoes')
    expect(resolveSettingsTab('avancado')).toBe('lipsync')
    expect(resolveSettingsTab(null, '#comfy')).toBe('lipsync')
    expect(resolveSettingsTab(null, '#creative-toolkit')).toBe('editor')
    expect(resolveSettingsTab('atualizacoes', '#comfy')).toBe('atualizacoes')
    expect(resolveSettingsTab('unknown')).toBe('geral')
    expect(resolveSettingsTab('__proto__')).toBe('geral')
  })

  it('permite avançar, voltar e ir ao começo/fim com o teclado', () => {
    expect(nextSettingsTabIndex(2, 9, 'ArrowDown')).toBe(3)
    expect(nextSettingsTabIndex(0, 9, 'ArrowUp')).toBe(8)
    expect(nextSettingsTabIndex(8, 9, 'ArrowRight')).toBe(0)
    expect(nextSettingsTabIndex(4, 9, 'Home')).toBe(0)
    expect(nextSettingsTabIndex(4, 9, 'End')).toBe(8)
    expect(nextSettingsTabIndex(4, 9, 'Tab')).toBeNull()
  })

  const baseline = { accountName: 'Alex', projectsRoot: 'D:/Projetos', autoCheckUpdates: true, developerDiagnosticsMode: false, notificationReadKeys: [] } as unknown as AppSettings
  it('não inclui chaves de notificação em alterações pendentes', () => {
    const draft = { ...baseline, accountName: 'Alex Novo', notificationReadKeys: ['notice'] }
    expect(settingsDraftPatch(baseline, draft)).toEqual({ accountName: 'Alex Novo' })
  })
  it('preserva alterações em nome e pastas ao salvar uma opção imediata de outra aba', () => {
    const draft = { ...baseline, accountName: 'Alex Novo', projectsRoot: 'E:/Música', autoCheckUpdates: false }
    const saved = { ...baseline, autoCheckUpdates: false, developerDiagnosticsMode: true }
    const merged = mergeSavedSettingsDraft(baseline, draft, saved, ['autoCheckUpdates'])
    expect(merged).toEqual({ ...saved, accountName: 'Alex Novo', projectsRoot: 'E:/Música' })
    expect(settingsDraftPatch(saved, merged)).toEqual({ accountName: 'Alex Novo', projectsRoot: 'E:/Música' })
  })
  it('deixa como salvo o campo cujo valor já foi confirmado', () => {
    const draft = { ...baseline, projectsRoot: 'E:/Música', autoCheckUpdates: false }
    const saved = { ...baseline, autoCheckUpdates: false }
    expect(settingsDraftPatch(saved, mergeSavedSettingsDraft(baseline, draft, saved, ['autoCheckUpdates']))).toEqual({projectsRoot: 'E:/Música'})
  })
})
