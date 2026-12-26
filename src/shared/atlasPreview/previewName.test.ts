import { expect, it } from 'vitest'
import { previewName } from './contracts'

it('junta projeto e música só quando os nomes são diferentes', () => {
  expect(previewName('Joelhos da Minha Mãe', 'joelhos da minha mãe ')).toBe('Joelhos da Minha Mãe')
  expect(previewName('Clipe', 'Master')).toBe('Clipe · Master')
})
