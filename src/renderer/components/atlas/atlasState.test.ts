import { describe, expect, it } from 'vitest'
import {
  ATLAS_MEDIA_COPY,
  ATLAS_TONE_CLASSES,
  humanizeErrorMessage,
  resolveMediaState,
  toneFromLegacy,
  type AtlasTone,
} from './atlasState'

describe('Atlas Noir — tons', () => {
  it('converte o "warning" antigo em "attention" e mantém os demais', () => {
    expect(toneFromLegacy('warning')).toBe('attention')
    expect(toneFromLegacy('danger')).toBe('danger')
    expect(toneFromLegacy('active')).toBe('active')
  })

  it('o ouro (gold) é exclusivo do tom de marca e nunca aparece em alerta', () => {
    const tones = Object.keys(ATLAS_TONE_CLASSES) as AtlasTone[]
    for (const tone of tones) {
      const classes = Object.values(ATLAS_TONE_CLASSES[tone]).join(' ')
      if (tone === 'brand') expect(classes).toMatch(/gold/)
      else expect(classes).not.toMatch(/gold/)
    }
    expect(Object.values(ATLAS_TONE_CLASSES.attention).join(' ')).toMatch(/caution/)
  })
})

describe('Atlas Noir — estado de mídia', () => {
  it('distingue "nunca gerada" de "arquivo sumiu do disco"', () => {
    expect(resolveMediaState({ src: null })).toBe('not-generated')
    expect(resolveMediaState({ src: '' })).toBe('not-generated')
    expect(resolveMediaState({ src: 'C:/x/ref.png', failed: true, missingOnDisk: true })).toBe('missing-file')
    expect(ATLAS_MEDIA_COPY['not-generated'].title).not.toBe(ATLAS_MEDIA_COPY['missing-file'].title)
  })

  it('cobre geração, carregamento, falha e pronto', () => {
    expect(resolveMediaState({ src: undefined, generating: true })).toBe('generating')
    expect(resolveMediaState({ src: 'a.png', loading: true })).toBe('loading')
    expect(resolveMediaState({ src: 'a.png', failed: true })).toBe('error')
    expect(resolveMediaState({ src: 'a.png' })).toBe('ready')
  })
})

describe('Atlas Noir — mensagens de erro', () => {
  it('remove prefixos técnicos e códigos internos', () => {
    expect(
      humanizeErrorMessage("[infra/Provedor] Referência 'ref-01' não encontrada no motor de geração."),
    ).toBe("Referência 'ref-01' não encontrada no motor de geração.")
    expect(humanizeErrorMessage('FLOW_RATE_LIMITED: o Google Flow pediu uma pausa')).toBe('O Google Flow pediu uma pausa')
    expect(humanizeErrorMessage('[a][b]   texto   com   espaços')).toBe('Texto com espaços')
  })

  it('usa a mensagem padrão quando não há texto útil', () => {
    expect(humanizeErrorMessage(null)).toBe('Algo não saiu como esperado.')
    expect(humanizeErrorMessage('[infra] ', 'Falhou')).toBe('Falhou')
  })
})
