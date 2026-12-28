import { describe, expect, it, vi } from 'vitest'
import { saveFocusedFieldOnClose } from './saveFocusedFieldOnClose'

describe('fechar a janela com um campo em foco', () => {
  it('tira o foco do campo, para o salvamento de saída rodar', () => {
    const target = new EventTarget()
    const blur = vi.fn()
    const stop = saveFocusedFieldOnClose(Object.assign(target, { document: { activeElement: { blur } } }))
    target.dispatchEvent(new Event('beforeunload'))
    expect(blur).toHaveBeenCalledTimes(1)
    stop()
    target.dispatchEvent(new Event('beforeunload'))
    expect(blur).toHaveBeenCalledTimes(1)
  })
})
