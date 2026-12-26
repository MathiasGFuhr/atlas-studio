import { describe, expect, it } from 'vitest'
import type { PreviewAutomaticConfig } from '../../../shared/atlasPreview/contracts'
import type { PreviewVoiceSnapshot } from '../../../shared/atlasPreview/voices'
import { buttonNames, voicesBlock } from './voicesView'

const solo: PreviewAutomaticConfig = { formation: 'solo', secondaryChannelId: null, withBand: true, presentation: 'show', audience: true, brief: '', engine: 'flow' }
const duo: PreviewAutomaticConfig = { ...solo, formation: 'duo', secondaryChannelId: 'c2' }
const v: PreviewVoiceSnapshot = { previewId: 'p', secondaryChannelId: 'c2', status: 'idle', source: null, pitchChecked: false, turns: [], error: null }

describe('quem canta libera a criação das imagens', () => {
  it('solo só espera a escuta em andamento; dupla espera a lista confirmada para os mesmos cantores', () => {
    expect(voicesBlock(solo, null)).toBeNull()
    for (const status of ['idle', 'failed', 'review', 'confirmed'] as const) expect(voicesBlock(solo, { ...v, secondaryChannelId: null, status })).toBeNull()
    expect(voicesBlock(solo, { ...v, secondaryChannelId: null, status: 'listening' })).toBe('O Atlas ainda está ouvindo onde a plateia canta.')
    expect(voicesBlock(duo, null)).toBe('Falta descobrir quem canta cada trecho.')
    expect(voicesBlock(duo, v)).toBe('Falta descobrir quem canta cada trecho.')
    expect(voicesBlock(duo, { ...v, status: 'failed' })).toBe('Falta descobrir quem canta cada trecho.')
    expect(voicesBlock(duo, { ...v, status: 'listening' })).toBe('O Antigravity ainda está ouvindo a música.')
    expect(voicesBlock(duo, { ...v, status: 'review' })).toBe('Confira quem canta cada trecho.')
    expect(voicesBlock(duo, { ...v, status: 'confirmed' })).toBeNull()
    expect(voicesBlock(duo, { ...v, status: 'confirmed', secondaryChannelId: 'outro' })).toBe('O segundo cantor mudou. Ouça a música de novo.')
  })
  it('os botões usam o primeiro nome quando ele basta', () => {
    expect(buttonNames('Daniel de Jesus', 'Livia Serafim')).toEqual({ primary: 'Daniel', secondary: 'Livia' })
    expect(buttonNames('João Lima', 'João Souza')).toEqual({ primary: 'João Lima', secondary: 'João Souza' })
  })
})
