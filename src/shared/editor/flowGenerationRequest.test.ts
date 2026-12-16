import { describe, expect, it } from 'vitest'
import { confirmsFlowGeneration, statesSceneAmount, wantsFlowGeneration } from './flowGenerationRequest'
import { suggestConversationMode } from './editorConversation'

describe('Pedido de geração no Flow pelo chat', () => {
  it.each([
    'crie cenas b-roll da plateia',
    'cria 3 vídeos da banda no flow',
    'Crie a imagem e anime a imagem da plateia',
    'Faça um vídeo com plano aberto do palco',
    'quero que você crie os B-rolls do refrão',
  ])('gera: %s', (text) => {
    expect(wantsFlowGeneration(text)).toBe(true)
    expect(suggestConversationMode(text)).toBe('execute')
  })

  it.each([
    'Crie o plano de 3 B-rolls no Flow para o refrão',
    'Planeje cenas da plateia',
    'ele cria os vídeos no flow?',
    'Me dê ideias de cenas para criar',
    'Crie as cenas, mas sem gerar os vídeos ainda',
    'não crie vídeos agora',
    'corte a cena do refrão',
    'crie uma abertura elegante',
    '',
  ])('não gera: %s', (text) => {
    expect(wantsFlowGeneration(text)).toBe(false)
  })

  it('confirma só com mensagem curta e afirmativa', () => {
    for (const text of ['pode gerar', 'Pode criar os vídeos!', 'gera tudo', 'ok, pode enviar', 'sim, crie as cenas no flow']) {
      expect(confirmsFlowGeneration(text), text).toBe(true)
    }
    for (const text of ['não pode gerar', 'ok', 'pode gerar?', 'pode criar uma abertura', 'crie 3 cenas novas da banda', 'gerar custa quanto']) {
      expect(confirmsFlowGeneration(text), text).toBe(false)
    }
    expect(statesSceneAmount('crie 12 cenas')).toBe(true)
    expect(statesSceneAmount('crie cenas da plateia')).toBe(false)
  })
})
