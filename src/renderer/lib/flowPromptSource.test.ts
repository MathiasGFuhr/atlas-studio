import { describe, expect, it } from 'vitest'
import {
  canAutoImportFlowSource,
  readFlowSource,
  writeFlowSource,
  writeLipsyncProjectId,
  type FlowStorageLike,
} from './flowPromptSource'

function createMemoryStorage(initial: Record<string, string> = {}): FlowStorageLike {
  const map = new Map<string, string>(Object.entries(initial))
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value)
    },
    removeItem: (key) => {
      map.delete(key)
    },
  }
}

describe('flowPromptSource — isolamento de Prompts Flow por projeto', () => {
  it('mantém documentos de direção totalmente separados entre projetos', () => {
    const storage = createMemoryStorage()
    writeFlowSource('1- Prompt do Emmanuel', 'proj-emmanuel', storage)
    writeFlowSource('1- Prompt do Born Is The King', 'proj-born', storage)

    expect(readFlowSource('proj-emmanuel', storage)).toBe('1- Prompt do Emmanuel')
    expect(readFlowSource('proj-born', storage)).toBe('1- Prompt do Born Is The King')
    expect(readFlowSource('proj-outro', storage)).toBe('')

    // Limpar um projeto não afeta o outro.
    writeFlowSource('', 'proj-emmanuel', storage)
    expect(readFlowSource('proj-emmanuel', storage)).toBe('')
    expect(readFlowSource('proj-born', storage)).toBe('1- Prompt do Born Is The King')
  })

  it('busca automaticamente apenas quando o roteiro ainda não foi escolhido', () => {
    const storage = createMemoryStorage()
    expect(canAutoImportFlowSource('a', storage)).toBe(true)
    writeFlowSource('1- Editado manualmente', 'a', storage)
    expect(canAutoImportFlowSource('a', storage)).toBe(false)
    expect(canAutoImportFlowSource('b', storage)).toBe(true)
    writeFlowSource('', 'a', storage)
    expect(readFlowSource('a', storage)).toBe('')
    expect(canAutoImportFlowSource('a', storage)).toBe(false)
    expect(canAutoImportFlowSource('b', storage)).toBe(true)
    writeFlowSource('1- Recuperado da pasta', 'a', storage)
    expect(readFlowSource('a', storage)).toBe('1- Recuperado da pasta')
  })

  it('migra texto legado global uma única vez apenas para o último projeto ativo no Lipsync', () => {
    const storage = createMemoryStorage({
      'atlas.flow.prompts.source': '1- Prompt legado',
    })
    writeLipsyncProjectId('proj-antigo', storage)

    // Outro projeto NÃO recebe o texto legado de proj-antigo.
    expect(readFlowSource('proj-novo', storage)).toBe('')
    // proj-antigo recebe e remove a chave global legada.
    expect(readFlowSource('proj-antigo', storage)).toBe('1- Prompt legado')
    expect(storage.getItem('atlas.flow.prompts.source')).toBeNull()
  })
})
