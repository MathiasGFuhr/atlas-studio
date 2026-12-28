import { describe, expect, it } from 'vitest'
import { auditSandboxScriptSafety } from '../../../shared/creativeRuntime/sandboxAndDeps'
import { HyperFramesCatalogService } from './HyperFramesCatalogService'

const service = new HyperFramesCatalogService()
const SUNG = [{ text: 'Teu', start: 0.2, end: 0.6 }, { text: 'amor', start: 0.6, end: 1.2, emphasis: true }]

function composeOk(input: Parameters<typeof service.compose>[0]) {
  const res = service.compose(input)
  if (!res.ok) throw new Error(`${res.code}: ${res.message}`)
  return res
}

function expectRefusal(input: Parameters<typeof service.compose>[0], code: string) {
  const res = service.compose(input)
  expect(res.ok).toBe(false)
  if (!res.ok) expect(res.code).toBe(code)
  return res.ok ? '' : res.message
}

describe('HyperFramesCatalogService', () => {
  it('monta todas as peças offline, dentro do limite e aprovadas pelo sandbox', () => {
    const pieces = service.search({})
    expect(pieces.length).toBeGreaterThanOrEqual(75)
    for (const piece of pieces) {
      const { htmlSource } = composeOk({ pieceId: piece.id, variables: piece.category === 'lyrics' ? { words: SUNG } : {} })
      expect(auditSandboxScriptSafety('html_css_svg', htmlSource), piece.id).toEqual({ safe: true, violations: [] })
      expect(htmlSource, piece.id).not.toMatch(/(?:src|href)=["']https?:|url\(["']?https?:|cdn\.jsdelivr/)
      expect(htmlSource, piece.id).not.toMatch(/\{\{[\w:]+\}\}/)
    }
  })

  it('encontra peças em português, sem depender de acento', () => {
    expect(service.search({ query: 'refrao' }).map((p) => p.id)).toContain('headline-slam')
    expect(service.search({ query: 'nome do cantor discreto' })[0]?.category).toBe('lower_third')
    expect(service.search({ category: 'background' }).every((p) => p.category === 'background')).toBe(true)
    expect(service.search({ orientation: 'vertical' }).every((p) => p.orientations.includes('vertical'))).toBe(true)
    expect(service.search({ query: 'xyzinexistente' })).toEqual([])
  })

  it('escapa aspas, acentos e fechamento de script', () => {
    const evil = `Coração "d'Ele" </script><b>`
    const lower = composeOk({ pieceId: 'lt-clean-bar', variables: { name: evil } }).htmlSource
    expect(lower).toContain('Coração &quot;d&#39;Ele&quot; &lt;/script&gt;&lt;b&gt;')
    expect(lower).not.toContain(evil)
    for (const pieceId of ['hw-title', 'per-word-rise']) {
      const html = composeOk({ pieceId, variables: { text: evil } }).htmlSource
      expect(html).not.toContain('</script><b>')
      expect(html).toContain('\\u003c/script>')
    }
  })

  it('não interpreta marcas nem padrões de substituição vindos do texto', () => {
    const html = composeOk({ pieceId: 'lt-clean-bar', variables: { name: '{{html:role}} $& $1', role: 'Fé' } }).htmlSource
    expect(html).toContain('{{html:role}} $&amp; $1')
  })

  it('recusa valores inválidos dizendo o que é aceito', () => {
    expect(expectRefusal({ pieceId: 'nao-existe' }, 'HYPERFRAMES_PIECE_NOT_FOUND')).toContain('hyperframes_catalog')
    expect(expectRefusal({ pieceId: 'lt-clean-bar', variables: { titulo: 'x' } }, 'HYPERFRAMES_INVALID_VARIABLE')).toContain('name')
    expect(expectRefusal({ pieceId: 'lt-clean-bar', variables: { accentColor: 'red;}' } }, 'HYPERFRAMES_INVALID_VARIABLE')).toContain('#RRGGBB')
    expect(expectRefusal({ pieceId: 'lt-clean-bar', variables: { fontFamily: 'Comic Sans' } }, 'HYPERFRAMES_INVALID_VARIABLE')).toContain('Montserrat')
    expectRefusal({ pieceId: 'lt-clean-bar', variables: { name: 'a'.repeat(500) } }, 'HYPERFRAMES_INVALID_VARIABLE')
    expectRefusal({ pieceId: 'lt-clean-bar', variables: { name: '   ' } }, 'HYPERFRAMES_INVALID_VARIABLE')
    expectRefusal({ pieceId: 'lt-neon-border', variables: { glow: 99 } }, 'HYPERFRAMES_INVALID_VARIABLE')
  })

  it('recusa formato vertical em peça só horizontal e indica alternativa', () => {
    const message = expectRefusal({ pieceId: 'lt-clean-bar', width: 1080, height: 1920 }, 'HYPERFRAMES_ORIENTATION_UNSUPPORTED')
    expect(message).toContain('vertical')
    expect(composeOk({ pieceId: 'per-word-rise', width: 1080, height: 1920 }).ok).toBe(true)
  })

  it('respeita duração mínima e máxima e usa a padrão quando ausente', () => {
    expect(composeOk({ pieceId: 'lt-clean-bar' }).durationSec).toBe(5)
    expect(composeOk({ pieceId: 'lt-clean-bar', durationSec: 9 }).durationSec).toBe(9)
    expect(expectRefusal({ pieceId: 'lt-clean-bar', durationSec: 0.5 }, 'HYPERFRAMES_DURATION_OUT_OF_RANGE')).toContain('1.95')
    expectRefusal({ pieceId: 'lt-clean-bar', durationSec: 60 }, 'HYPERFRAMES_DURATION_OUT_OF_RANGE')
  })

  it('reduz o quadro só nas peças de luz difusa, mantendo a proporção', () => {
    expect(composeOk({ pieceId: 'aurora-drift' })).toMatchObject({ width: 960, height: 540 })
    expect(composeOk({ pieceId: 'aurora-drift', width: 1080, height: 1920 })).toMatchObject({ width: 540, height: 960 })
    expect(composeOk({ pieceId: 'lt-clean-bar' })).toMatchObject({ width: 1920, height: 1080 })
  })

  it('recebe a letra cantada e ajusta a duração ao fim da última palavra', () => {
    const words = [{ text: 'Tu', start: 0, end: 0.4 }, { text: 'és', start: 0.4, end: 0.8 }, { text: '</script>', start: 1, end: 6, emphasis: true }]
    const res = composeOk({ pieceId: 'caption-kinetic-slam', variables: { words } })
    expect(res.durationSec).toBe(6.6)
    expect(res.htmlSource).toContain('"text":"\\u003c/script>"')
    expect(service.search({ query: 'letra cantada karaokê' })[0]?.category).toBe('lyrics')
  })

  it('aceita a frase inteira da legenda e distribui as palavras dentro do tempo dela', () => {
    const { htmlSource } = composeOk({ pieceId: 'caption-kinetic-slam', variables: { words: [{ text: 'Teu amor me encontrou', start: 1, end: 3, emphasis: 'amor' }] } })
    const list = JSON.parse(htmlSource.match(/var WORDS = (\[.*?\]);/)![1]!) as Array<{ text: string; start: number; end: number; emphasis?: boolean }>
    expect(list.map((w) => w.text)).toEqual(['Teu', 'amor', 'me', 'encontrou'])
    expect(list[0]!.start).toBe(1)
    expect(list[3]!.end).toBe(3)
    expect(list.map((w) => Boolean(w.emphasis))).toEqual([false, true, false, false])
    expect(list.every((w, i) => i === 0 || w.start >= list[i - 1]!.start)).toBe(true)
  })

  it('recusa letra com tempos impossíveis e explica o motivo', () => {
    const bad = (words: unknown, durationSec?: number) => expectRefusal({ pieceId: 'caption-highlight', variables: { words }, durationSec }, 'HYPERFRAMES_INVALID_VARIABLE')
    expect(bad([])).toContain('words')
    expect(bad([{ text: 'a', start: 1, end: 1 }])).toContain('item 1')
    expect(bad([{ text: 'a', start: 1, end: 2 }, { text: 'b', start: 0, end: 0.5 }])).toContain('item 2')
    expect(bad([{ text: 'a', start: 0, end: 5 }], 3)).toContain('3')
    bad([{ text: ' ', start: 0, end: 1 }])
    bad([{ text: 'a', start: '0', end: 1 }])
    bad('Teu amor')
  })

  it('exige os tempos reais: não renderiza letra de exemplo', () => {
    expect(expectRefusal({ pieceId: 'caption-highlight' }, 'HYPERFRAMES_WORDS_REQUIRED')).toContain('get_full_lyrics_and_captions')
  })

  it('define o papel de composição pela categoria', () => {
    expect(composeOk({ pieceId: 'lt-clean-bar' })).toMatchObject({ compositionRole: 'title_overlay', transparentBackground: true })
    expect(composeOk({ pieceId: 'snow' })).toMatchObject({ compositionRole: 'effect_overlay', transparentBackground: true })
    expect(composeOk({ pieceId: 'aurora-drift' })).toMatchObject({ compositionRole: 'full_frame', transparentBackground: false })
  })
})
