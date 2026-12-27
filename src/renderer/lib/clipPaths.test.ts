import { describe, expect, it } from 'vitest'
import { liveClipPath, previewClipPath } from './clipPaths'

describe('caminhos do clipe', () => {
  it('abre a montagem que já existe ou o criador com a música escolhida', () => {
    expect(previewClipPath({ id: 'a', channelId: 'c1' }, 'p1')).toBe('/atlas-preview?cantor=channel%3Ac1&preview=p1&producao=a')
    expect(previewClipPath({ id: 'a', channelId: 'c1' }, null)).toBe('/atlas-preview?cantor=channel%3Ac1&musica=a&producao=a')
  })
  it('abre o show do projeto no Live Director', () => {
    expect(liveClipPath({ id: 'a', channelId: 'c1' })).toBe('/live-director?cantor=channel%3Ac1&show=a')
  })
})
